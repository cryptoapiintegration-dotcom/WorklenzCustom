import { test as base, expect, request as playwrightRequest } from '@playwright/test';
import type { Browser, BrowserContext, BrowserContextOptions, Page, TestInfo } from '@playwright/test';
import path from 'node:path';
import { ApiClient } from './api';
import { API_URL, APP_URL, PASSWORD, runId } from './env';

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

/** A real user created through the signup + account-setup API, with its own session. */
export interface Actor {
  name: string;
  email: string;
  password: string;
  userId: string;
  teamId: string;
  teamMemberId: string;
  /** API client bound to this user's session (separate cookie jar, same server session). */
  api: ApiClient;
  /** Session cookies, reused to open authenticated browser contexts without UI login. */
  storageState: StorageState;
  /** Project created by the account-setup call. */
  seedProjectId: string;
  seedTaskName: string;
}

export interface Workspace {
  owner: Actor;
  /** Second user, added to the owner's team (accepts the invitation immediately). */
  member: Actor;
}

interface Fixtures {
  /** Per-test client address sent as X-Forwarded-For (auto fixture). */
  clientIdentity: string;
  /** Creates a user with its own team/organization. */
  createActor: (label: string) => Promise<Actor>;
  /** Owner + a member of the owner's team. */
  workspace: Workspace;
  /** Opens an authenticated page for `actor` (session cookies preloaded, cookie banner disabled). */
  openAs: (
    actor: Actor,
    options?: Pick<BrowserContextOptions, 'viewport' | 'hasTouch' | 'isMobile' | 'serviceWorkers'>,
  ) => Promise<Page>;
}

/** Pre-seeds cookie consent so the banner never covers the UI under test (as scripts/test-e2e.js does). */
export async function disableCookieBanner(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('worklenz_cookie_consent', JSON.stringify({ analytics: true, timestamp: Date.now() }));
    } catch {
      // storage not available on about:blank
    }
  });
}

/**
 * The backend has a global rate limiter (1000 requests/minute per client IP, `trust proxy` = 1) and every
 * request of the suite comes from 127.0.0.1. Each test therefore presents its own client address through
 * `X-Forwarded-For`, so parallel workers do not exhaust one shared bucket and answer 429.
 */
let clientIp = '10.0.0.1';
let testSequence = 0;

/**
 * Browsers cannot add `X-Forwarded-For` themselves (the backend's CORS preflight does not allow the header),
 * so it is attached to the API requests at the network layer, after the preflight.
 */
export async function presentClientIp(context: BrowserContext): Promise<void> {
  const ip = clientIp;
  await context.route(`${API_URL}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }),
  );
}

export async function newAppContext(
  browser: Browser,
  options: Pick<BrowserContextOptions, 'viewport' | 'hasTouch' | 'isMobile' | 'serviceWorkers'> & {
    storageState?: StorageState;
    theme?: 'light' | 'dark';
  } = {},
): Promise<BrowserContext> {
  const { theme, ...contextOptions } = options;
  const context = await browser.newContext({
    baseURL: APP_URL,
    ...contextOptions,
    viewport: contextOptions.viewport ?? { width: 1280, height: 800 },
  });
  await disableCookieBanner(context);
  await presentClientIp(context);
  if (theme) {
    await context.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
  }
  return context;
}

/** Per worker process; keeps e-mails unique across all tests of a worker. */
let actorSequence = 0;

function slugOf(testInfo: TestInfo): string {
  return path.basename(testInfo.file).replace(/\.spec\.ts$/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
}

export const test = base.extend<Fixtures>({
  clientIdentity: [
    async ({}, use, testInfo) => {
      testSequence += 1;
      clientIp = `10.${testInfo.workerIndex + 1}.${Math.floor(testSequence / 250)}.${(testSequence % 250) + 1}`;
      await use(clientIp);
    },
    { auto: true },
  ],

  createActor: async ({}, use, testInfo) => {
    const contexts: Array<{ dispose: () => Promise<void> }> = [];

    await use(async (label: string) => {
      actorSequence += 1;
      const counter = actorSequence;
      const unique = `${runId()}.w${testInfo.workerIndex}.${slugOf(testInfo)}.${label}${counter}`.toLowerCase();
      const email = `e2e.${unique}@example.test`;
      const name = `E2E ${label[0].toUpperCase()}${label.slice(1)} ${counter}`;

      // Playwright pools sockets per worker process, and the backend closes idle ones after 5 s: a request sent
      // at that moment fails with "socket hang up". A connection per request leaves nothing to reuse.
      const requestContext = await playwrightRequest.newContext({
        baseURL: API_URL,
        extraHTTPHeaders: { 'x-forwarded-for': clientIp, connection: 'close' },
      });
      contexts.push(requestContext);
      const api = new ApiClient(requestContext);

      // Signup is CSRF-exempt and answers with a redirect; the session cookie is what matters.
      const signup = await requestContext.post('/secure/signup', {
        data: { name, email, password: PASSWORD },
        maxRedirects: 0,
      });
      if (signup.status() >= 400) throw new Error(`Signup failed: HTTP ${signup.status()} ${await signup.text()}`);

      const afterSignup = await api.session();
      if (!afterSignup.authenticated) {
        throw new Error(`Signup for ${email} did not authenticate the session (duplicate or rejected e-mail?)`);
      }

      const seedProjectName = `Seed ${label} ${unique.slice(-24)}`;
      const seedTaskName = `Seed task ${label}`;
      await api.must('POST', '/api/v1/settings/setup', {
        team_name: `E2E team ${label} ${unique.slice(-24)}`,
        project_name: seedProjectName,
        tasks: [seedTaskName],
        team_members: [],
      });

      const session = await api.session();
      expect(session.authenticated, 'signup should leave the user authenticated').toBe(true);
      expect(session.user.my_setup_completed, 'account setup should be completed').toBe(true);

      const projects = await api.listProjects();
      const seedProject = projects.find((project) => project.name === seedProjectName);
      if (!seedProject) throw new Error('Seed project from account setup not found');

      return {
        name,
        email,
        password: PASSWORD,
        userId: session.user.id as string,
        teamId: session.user.team_id as string,
        teamMemberId: session.user.team_member_id as string,
        api,
        storageState: await requestContext.storageState(),
        seedProjectId: seedProject.id,
        seedTaskName,
      } satisfies Actor;
    });

    await Promise.all(contexts.map((context) => context.dispose()));
  },

  workspace: async ({ createActor }, use) => {
    const owner = await createActor('owner');
    const member = await createActor('member');

    // Add the member to the owner's team and accept the invitation as the member.
    await owner.api.must('POST', '/api/v1/team-members', { emails: [member.email], is_admin: false });
    await member.api.must('PUT', '/api/v1/teams/activate', { id: owner.teamId });

    await use({ owner, member });
  },

  openAs: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    // The SPA keeps its own copy of the session in localStorage (written by /auth/authenticating),
    // so cookies alone are not enough to count as "logged in". Do that handshake once per actor
    // and cache the resulting storageState (cookies + localStorage).
    const browserStates = new Map<Actor, StorageState>();

    await use(async (actor, options) => {
      let state = browserStates.get(actor);
      if (!state) {
        const bootstrap = await newAppContext(browser, { storageState: actor.storageState });
        const bootstrapPage = await bootstrap.newPage();
        await bootstrapPage.goto('/auth/authenticating');
        await expect(bootstrapPage).toHaveURL(/\/worklenz\/(home|projects)/);
        state = await bootstrap.storageState();
        await bootstrap.close();
        browserStates.set(actor, state);
      }
      const context = await newAppContext(browser, { storageState: state, ...options });
      contexts.push(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
  },

  // Every page of every test gets the cookie banner pre-dismissed.
  context: async ({ context }, use) => {
    await disableCookieBanner(context);
    await presentClientIp(context);
    await use(context);
  },
});

export { expect };

/**
 * Helpers for the data the SSO login flow keeps in the server-side session next to the
 * openid-client PKCE/state/nonce data: invitation context and the post-login return URL.
 * Everything coming from the query string is untrusted and is sanitised before it is stored.
 */

/** Session key under which the (sanitised) invitation/return context is stored. */
export const OIDC_CONTEXT_SESSION_KEY = "oidc_ctx";

const MAX_RETURN_TO_LENGTH = 2048;
const MAX_LABEL_LENGTH = 200;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export interface IOidcContext {
  team: string | null;
  teamMember: string | null;
  teamName: string | null;
  project: string | null;
  returnTo: string | null;
}

const plainString = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== "string") return null;
  if (!value || value.length > maxLength || CONTROL_CHARS.test(value)) return null;
  return value;
};

const uuidString = (value: unknown): string | null => {
  const candidate = plainString(value, 36);
  return candidate && UUID_PATTERN.test(candidate) ? candidate : null;
};

/** Returns the path when it is a safe same-origin relative path, otherwise null. */
export const sanitizeReturnTo = (value: unknown): string | null => {
  const candidate = plainString(value, MAX_RETURN_TO_LENGTH);
  if (!candidate) return null;
  if (!candidate.startsWith("/")) return null; // also rejects any scheme, e.g. https:, javascript:
  if (candidate.startsWith("//") || candidate.startsWith("/\\")) return null;
  return candidate;
};

/** Builds the session context from untrusted query parameters (anything that is not a string is ignored). */
export const buildOidcContext = (query: Record<string, unknown> | undefined): IOidcContext => {
  const source = query || {};
  const team = uuidString(source.team);
  const teamMember = uuidString(source.teamMember);
  return {
    // `team` alone is enough to switch an existing user's active team; registration pairs it
    // with `teamMember` (see handleOidcLogin) because a lone id would make it fail.
    team,
    teamMember,
    teamName: plainString(source.teamName, MAX_LABEL_LENGTH),
    project: plainString(source.project, MAX_LABEL_LENGTH),
    returnTo: sanitizeReturnTo(source.returnTo),
  };
};

/** Reads the stored context (re-validating it) and removes it from the session. */
export const takeOidcContext = (session: Record<string, any> | undefined): IOidcContext => {
  const stored = session?.[OIDC_CONTEXT_SESSION_KEY];
  if (session) delete session[OIDC_CONTEXT_SESSION_KEY];
  return buildOidcContext(stored && typeof stored === "object" ? stored : undefined);
};

/**
 * Resolves the post-login redirect. A valid `returnTo` is resolved against the frontend origin taken
 * from LOGIN_SUCCESS_REDIRECT; anything invalid falls back to LOGIN_SUCCESS_REDIRECT itself.
 */
export const resolveReturnTo = (returnTo: unknown, successRedirect: string | undefined): string => {
  const fallback = successRedirect || "/";
  const safePath = sanitizeReturnTo(returnTo);
  if (!safePath) return fallback;

  let origin: string;
  try {
    origin = new URL(fallback).origin;
  } catch {
    // LOGIN_SUCCESS_REDIRECT is not absolute, so the frontend shares our origin and a relative path is fine.
    return safePath;
  }

  try {
    const resolved = new URL(safePath, origin);
    return resolved.origin === origin ? resolved.href : fallback;
  } catch {
    return fallback;
  }
};

/** LOGIN_FAILURE_REDIRECT plus a stable ?error=<code>; no internals ever go into the URL. */
export const buildOidcFailureRedirect = (failureRedirect: string | undefined, code: string): string => {
  const base = failureRedirect || "/";
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}error=${encodeURIComponent(code)}`;
};

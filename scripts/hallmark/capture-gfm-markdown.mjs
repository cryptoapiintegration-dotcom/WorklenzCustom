#!/usr/bin/env node
/**
 * Runs Hallmark static + render-tier Floor checks (--scope component) and captures
 * 8-width screenshots (light & dark themes) for DescriptionEditor and RichCommentEditor.
 *
 * Usage:
 *   HALLMARK_PUPPETEER=/tmp/hallmark-tools \
 *   NODE_PATH=/tmp/hallmark-tools/node_modules \
 *   node scripts/hallmark/capture-gfm-markdown.mjs \
 *     --hallmark-dir /tmp/hallmark \
 *     --out-dir /tmp/hallmark-artifacts
 */

import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const HALLMARK_WIDTHS = [320, 375, 414, 768, 1024, 1280, 1440, 1920];
const THEMES = ['light', 'dark'];
const PORT = Number(process.env.HALLMARK_PORT || '4183');
const CHROME_PATH =
  process.env.CHROME_PATH ||
  process.env.CHROMIUM_PATH ||
  process.env.PUPPETEER_EXECUTABLE_PATH ||
  '/usr/bin/chromium';

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const REPO_ROOT = resolve(process.cwd());
const FRONTEND_DIR = join(REPO_ROOT, 'worklenz-frontend');
const HALLMARK_DIR = resolve(getArg('--hallmark-dir', '/tmp/hallmark'));
const SLOPLINT_PATH = join(HALLMARK_DIR, 'skills', 'hallmark', 'scripts', 'sloplint.mjs');
const OUT_DIR = resolve(getArg('--out-dir', '/tmp/hallmark-artifacts'));
const SCREENSHOTS_DIR = join(OUT_DIR, 'screenshots');

mkdirSync(SCREENSHOTS_DIR, { recursive: true });

const HARNESS_HTML = join(FRONTEND_DIR, 'hallmark-gfm-markdown.html');
const HARNESS_TSX = join(FRONTEND_DIR, 'src', '__hallmark_gfm_entry.tsx');
const VITE_BIN = join(FRONTEND_DIR, 'node_modules', '.bin', 'vite');

const harnessHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>GFM Markdown Editors Hallmark Preview</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__hallmark_gfm_entry.tsx"></script>
  </body>
</html>
`;

const harnessTsxContent = `import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, Typography } from 'antd';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import './index.css';
import { getThemeConfig } from './config/theme.config';
import enCommon from '../public/locales/en/common.json';
import enTaskDrawer from '../public/locales/en/task-drawer/task-drawer.json';
import DescriptionEditor from './components/task-drawer/shared/info-tab/description-editor';
import { RichCommentEditor } from './components/common/rich-comment-editor/RichCommentEditor';
import { SocketProvider } from './socket/socketContext';

const params = new URLSearchParams(window.location.search);
const themeMode = params.get('theme') === 'dark' ? 'dark' : 'light';
const initialMode = params.get('mode') || '';

const sampleDescriptionHtml = [
  '<h2>GFM Release Specification</h2>',
  '<p>Supports <strong>bold</strong>, <em>italic</em>, <del>strike</del>, <code>inline_code()</code> and <span data-type="mention" class="mention" data-id="u1" data-label="Alice Chen">@Alice Chen</span>.</p>',
  '<blockquote><p>Verify light and dark theme tokens across all 8 widths.</p></blockquote>',
  '<ul data-type="taskList" class="rich-task-list">',
  '<li data-type="taskItem" data-checked="true" class="rich-task-item is-checked"><label contenteditable="false"><input type="checkbox" disabled checked="checked" /></label><div class="rich-task-item-content"><p>TipTap 3 migration</p></div></li>',
  '<li data-type="taskItem" data-checked="false" class="rich-task-item"><label contenteditable="false"><input type="checkbox" disabled /></label><div class="rich-task-item-content"><p>Hallmark 8-width verification</p></div></li>',
  '</ul>',
  '<pre class="rich-code-block"><code>npm run lint &amp;&amp; npm run build</code></pre>',
  '<table class="rich-table"><thead><tr><th>Component</th><th>Editor</th><th>Status</th></tr></thead><tbody><tr><td>DescriptionEditor</td><td>TipTap 3</td><td>Ready</td></tr><tr><td>RichCommentEditor</td><td>TipTap 3</td><td>Ready</td></tr></tbody></table>',
  '<hr />',
].join('');

const sampleCommentHtml = '<p>Looks good <span data-type="mention" class="mention" data-id="u2" data-label="Bob Rivera">@Bob Rivera</span>! Added <code>GFM</code> table support.</p>';

const store = configureStore({
  reducer: {
    themeReducer: (state = { mode: themeMode }) => state,
  },
});

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  resources: {
    en: {
      common: enCommon,
      'task-drawer/task-drawer': enTaskDrawer,
    },
  },
  interpolation: { escapeValue: false },
});

const bgLayout = themeMode === 'dark' ? '#141414' : '#f5f5f5';
document.body.style.backgroundColor = bgLayout;
document.documentElement.setAttribute('data-theme', themeMode);
document.documentElement.classList.toggle('dark', themeMode === 'dark');

const App = () => {
  const [commentValue, setCommentValue] = useState(sampleCommentHtml);

  React.useEffect(() => {
    const expandTimer = window.setTimeout(() => {
      const readMoreBtn = document.querySelector(
        '[data-testid="hallmark-description-section"] .description-read-more-btn'
      );
      if (readMoreBtn instanceof HTMLElement) {
        readMoreBtn.click();
      }
    }, 20);

    if (!initialMode) {
      return () => window.clearTimeout(expandTimer);
    }
    const timer = window.setTimeout(() => {
      const editPreview = document.querySelector(
        '[data-testid="hallmark-description-edit-section"] .description-editor-preview'
      );
      if (editPreview instanceof HTMLElement) {
        editPreview.click();
      }
      if (initialMode === 'markdown' || initialMode === 'preview') {
        window.setTimeout(() => {
          const modeButtons = Array.from(
            document.querySelectorAll(
              '[data-testid="hallmark-description-edit-section"] .description-editor-mode-tab'
            )
          );
          const mdBtn = modeButtons.find(btn => btn.textContent?.trim() === 'Markdown');
          if (mdBtn instanceof HTMLElement) {
            mdBtn.click();
          }
          if (initialMode === 'preview') {
            window.setTimeout(() => {
              const previewBtn = document.querySelector(
                '[data-testid="hallmark-description-edit-section"] .description-editor-preview-btn'
              );
              if (previewBtn instanceof HTMLElement) {
                previewBtn.click();
              }
            }, 50);
          }
        }, 50);
      }
    }, 50);
    return () => {
      window.clearTimeout(expandTimer);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <Provider store={store}>
      <I18nextProvider i18n={i18n}>
        <SocketProvider>
          <ConfigProvider theme={getThemeConfig(themeMode)}>
            <div style={{ minHeight: '100vh', background: bgLayout, padding: 16 }}>
              <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
                <section data-testid="hallmark-description-section">
                  <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
                    Task Description Preview (Expanded GFM Markdown)
                  </Typography.Title>
                  <DescriptionEditor
                    description={sampleDescriptionHtml}
                    taskId="00000000-0000-4000-8000-000000000001"
                    parentTaskId={null}
                    projectId="00000000-0000-4000-8000-000000000010"
                  />
                </section>

                <section data-testid="hallmark-description-edit-section">
                  <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
                    Task Description Editor (Active Visual Mode)
                  </Typography.Title>
                  <DescriptionEditor
                    description={sampleDescriptionHtml}
                    taskId="00000000-0000-4000-8000-000000000002"
                    parentTaskId={null}
                    projectId="00000000-0000-4000-8000-000000000010"
                  />
                </section>

                <section data-testid="hallmark-comment-section">
                  <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
                    Task Comment Editor (GFM Markdown)
                  </Typography.Title>
                  <RichCommentEditor
                    value={commentValue}
                    onChange={change => setCommentValue(change.html)}
                    themeMode={themeMode}
                    mentionOptions={[
                      { id: 'u1', name: 'Alice Chen' },
                      { id: 'u2', name: 'Bob Rivera' },
                    ]}
                    ariaLabel="Task comment"
                  />
                </section>
              </div>
            </div>
          </ConfigProvider>
        </SocketProvider>
      </I18nextProvider>
    </Provider>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`;

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

const CHROME_WRAPPER_PATH = join(tmpdir(), `hallmark-chrome-${process.pid}.sh`);

function runSloplint(sloplintArgs) {
  const res = spawnSync(process.execPath, [SLOPLINT_PATH, ...sloplintArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      CHROME_PATH: CHROME_WRAPPER_PATH,
      PUPPETEER_EXECUTABLE_PATH: CHROME_WRAPPER_PATH,
      HALLMARK_PUPPETEER: process.env.HALLMARK_PUPPETEER || '/tmp/hallmark-tools',
    },
    maxBuffer: 20 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function stopProcessGroup(proc) {
  if (!proc || proc.killed) return;
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  proc.stdout?.destroy();
  proc.stderr?.destroy();
}

async function run() {
  writeFileSync(
    CHROME_WRAPPER_PATH,
    `#!/usr/bin/env sh\nexec "${CHROME_PATH}" --no-sandbox --disable-setuid-sandbox "$@"\n`,
    'utf8'
  );
  chmodSync(CHROME_WRAPPER_PATH, 0o755);
  writeFileSync(HARNESS_HTML, harnessHtmlContent, 'utf8');
  writeFileSync(HARNESS_TSX, harnessTsxContent, 'utf8');

  const viteProc = spawn(
    VITE_BIN,
    ['--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: FRONTEND_DIR,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_ENV: 'development' },
    }
  );

  let browser;
  try {
    const baseUrl = `http://127.0.0.1:${PORT}/hallmark-gfm-markdown.html`;
    await waitForServer(baseUrl);

    const descTsxTarget = join(
      FRONTEND_DIR,
      'src',
      'components',
      'task-drawer',
      'shared',
      'info-tab',
      'description-editor.tsx'
    );
    const descCssTarget = join(
      FRONTEND_DIR,
      'src',
      'components',
      'task-drawer',
      'shared',
      'info-tab',
      'description-editor.css'
    );
    const commentDirTarget = join(
      FRONTEND_DIR,
      'src',
      'components',
      'common',
      'rich-comment-editor'
    );

    const staticRes = runSloplint([
      descTsxTarget,
      descCssTarget,
      commentDirTarget,
      '--scope',
      'component',
      '--genre',
      'modern-minimal',
    ]);
    console.log(staticRes.stdout);
    if (staticRes.stderr) console.error(staticRes.stderr);

    const renderStates = [
      { key: 'renderStatus', query: 'theme=light' },
      { key: 'renderDarkStatus', query: 'theme=dark' },
      { key: 'renderEditStatus', query: 'theme=light&mode=edit' },
      { key: 'renderMarkdownStatus', query: 'theme=light&mode=markdown' },
      { key: 'renderPreviewStatus', query: 'theme=light&mode=preview' },
    ];
    const renderResults = {};
    for (const state of renderStates) {
      const res = runSloplint([
        descTsxTarget,
        descCssTarget,
        commentDirTarget,
        '--scope',
        'component',
        '--genre',
        'modern-minimal',
        '--render',
        '--url',
        `${baseUrl}?${state.query}`,
      ]);
      console.log(res.stdout);
      if (res.stderr) console.error(res.stderr);
      renderResults[state.key] = res.status;
    }

    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const overflowIssues = [];
    for (const themeMode of THEMES) {
      const page = await browser.newPage();
      page.on('pageerror', err => console.error('[pageerror]', err.message));
      page.on('console', msg => {
        if (msg.type() === 'error') console.error('[console.error]', msg.text());
      });
      await page.setViewport({ width: HALLMARK_WIDTHS[0], height: 900, deviceScaleFactor: 1 });
      await page.goto(`${baseUrl}?theme=${themeMode}`, {
        waitUntil: 'domcontentloaded',
        timeout: 120000,
      });
      await page.waitForSelector('[data-testid="hallmark-description-section"]', {
        timeout: 90000,
      });
      await page.waitForSelector('[data-testid="hallmark-description-edit-section"]', {
        timeout: 90000,
      });
      await page.waitForSelector('[data-testid="hallmark-comment-section"]', {
        timeout: 90000,
      });

      // Expand the collapsed DescriptionEditor preview and open the second one in Visual edit mode
      await page.evaluate(() => {
        const readMoreBtn = document.querySelector(
          '[data-testid="hallmark-description-section"] .description-read-more-btn'
        );
        if (readMoreBtn instanceof HTMLElement) {
          readMoreBtn.click();
        }
        const editPreview = document.querySelector(
          '[data-testid="hallmark-description-edit-section"] .description-editor-preview'
        );
        if (editPreview instanceof HTMLElement) {
          editPreview.click();
        }
      });
      await page.waitForSelector(
        '[data-testid="hallmark-description-edit-section"] .description-editor-toolbar',
        { timeout: 30000 }
      );
      await page.evaluate(() => {
        const surface = document.querySelector(
          '[data-testid="hallmark-description-edit-section"] .description-editor-surface'
        );
        if (surface instanceof HTMLElement) {
          surface.scrollTop = 0;
        }
      });

      for (const width of HALLMARK_WIDTHS) {
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await new Promise(r => setTimeout(r, 250));

        const overflow = await page.evaluate(() => {
          const docOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth;
          return {
            docOverflow,
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          };
        });

        if (overflow.docOverflow) {
          overflowIssues.push({ themeMode, width, ...overflow });
        }

        const outPath = join(SCREENSHOTS_DIR, `gfm-markdown-${themeMode}-${width}.png`);
        await page.screenshot({ path: outPath, fullPage: true });
      }
      await page.close();
    }

    if (overflowIssues.length > 0) {
      console.error('Horizontal overflow detected:', JSON.stringify(overflowIssues, null, 2));
      process.exitCode = 1;
    }

    if (staticRes.status !== 0 || Object.values(renderResults).some(status => status !== 0)) {
      process.exitCode = 1;
    }

    writeFileSync(
      join(OUT_DIR, 'summary.json'),
      JSON.stringify(
        {
          widths: HALLMARK_WIDTHS,
          themes: THEMES,
          staticStatus: staticRes.status,
          ...renderResults,
          overflowIssues,
        },
        null,
        2
      ),
      'utf8'
    );
  } finally {
    if (browser) await browser.close();
    stopProcessGroup(viteProc);
    rmSync(HARNESS_HTML, { force: true });
    rmSync(HARNESS_TSX, { force: true });
    rmSync(CHROME_WRAPPER_PATH, { force: true });
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});

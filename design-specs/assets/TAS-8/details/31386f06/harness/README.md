QA harness for TAS-29 (PR #50 head 31386f062f228068a3174327974ee152b2d7680d). Independent of e2e/icon-centering.mjs.
Real TaskDrawer / sidebars / sub-task table on vite (HTTP API mocked via puppeteer request interception). Mounting reuses __qa_entry.tsx + qa-harness.html from ../2a93f864/harness and e2e/surfaces-harness.html from the PR.
Measures: icon box centre vs container border-box centre, and pixel ink (screenshot at 3x with and without the glyph, bbox of changed pixels) vs container centre.

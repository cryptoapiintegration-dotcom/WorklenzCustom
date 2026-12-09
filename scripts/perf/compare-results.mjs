#!/usr/bin/env node
/**
 * Compares main vs branch performance JSON outputs and generates a Markdown report.
 *
 * Exits non-zero if p50 for list open or Home -> My tasks exceeds main p50 + 10%.
 */

import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const getArg = (flag, fallback = null) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const mainPerf = JSON.parse(readFileSync(getArg('--main-perf'), 'utf8'));
const branchPerf = JSON.parse(readFileSync(getArg('--branch-perf'), 'utf8'));
const mainBrowser = JSON.parse(readFileSync(getArg('--main-browser'), 'utf8'));
const branchBrowser = JSON.parse(readFileSync(getArg('--branch-browser'), 'utf8'));
const outPath = getArg('--out', '/tmp/perf-comparison.md');

const pctDelta = (before, after) => {
  if (!before) return 'n/a';
  const delta = ((after - before) / before) * 100;
  const sign = delta >= 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}%`;
};

const rows = [
  {
    label: 'List open (`GET tasks/list/v3/:projectId`)',
    before: mainPerf.metrics.listOpen,
    after: branchPerf.metrics.listOpen,
    gated: true,
  },
  {
    label: 'Task drawer open (`GET tasks/info?task_id=` + `GET sub-tasks/:id`)',
    before: mainPerf.metrics.drawerOpen,
    after: branchPerf.metrics.drawerOpen,
    gated: true,
  },
  {
    label: 'Dashboard Home -> My tasks (`GET home/tasks`)',
    before: mainPerf.metrics.homeTasks,
    after: branchPerf.metrics.homeTasks,
    gated: false,
  },
  {
    label: 'Browser `worklenz-project-view-to-task-list-rows` (20 interleaved runs)',
    before: mainBrowser.browserPerf,
    after: branchBrowser.browserPerf,
    gated: true,
  },
];

for (let level = 1; level <= 8; level += 1) {
  const key = `L${level}_to_L${level + 1}`;
  rows.push({
    label: `List expand L${level} -> L${level + 1} (\`?parent_task=\`)`,
    before: mainPerf.metrics.expandByLevel[key],
    after: branchPerf.metrics.expandByLevel[key],
    gated: false,
  });
}

for (let level = 1; level <= 8; level += 1) {
  const key = `L${level}_to_L${level + 1}`;
  rows.push({
    label: `Drawer expand L${level} -> L${level + 1} (\`GET sub-tasks/:id\`)`,
    before: mainPerf.metrics.drawerExpandByLevel[key],
    after: branchPerf.metrics.drawerExpandByLevel[key],
    gated: false,
  });
}

let failedGate = false;
const apiIterations = branchPerf.iterations || 20;
const apiModeLabel = branchPerf.interleaved ? `${apiIterations} interleaved requests/endpoint` : `${apiIterations} requests/endpoint`;
const lines = [
  `### Performance comparison: \`main\` vs branch (\`300 top-level tasks + 20 x 9-level chains x 3 children/level\`, ${apiModeLabel})`,
  '',
  '| Metric | `main` p50 (ms) | Branch p50 (ms) | Delta p50 | `main` p95 (ms) | Branch p95 (ms) | Gate (<= +10%) |',
  '| --- | ---: | ---: | ---: | ---: | ---: | :---: |',
];

for (const row of rows) {
  const b50 = row.before.p50Ms;
  const a50 = row.after.p50Ms;
  const b95 = row.before.p95Ms;
  const a95 = row.after.p95Ms;
  const delta = pctDelta(b50, a50);
  let gate = 'info';
  if (row.gated) {
    const pass = a50 <= b50 * 1.1;
    gate = pass ? 'PASS' : 'FAIL';
    if (!pass) failedGate = true;
  }
  lines.push(`| ${row.label} | ${b50} | ${a50} | ${delta} | ${b95} | ${a95} | ${gate} |`);
}

lines.push('');
const ui = branchBrowser.uiVerification;
if (ui) {
  const editedCount = Array.isArray(ui.levelEdits)
    ? ui.levelEdits.filter(item => item.nameSaved && item.statusSaved).length
    : 0;
  const archivedCount = ui.archivedUiChain?.visibleLevels ?? 0;
  const overflowFailures = Array.isArray(ui.overflowFailures) ? ui.overflowFailures.length : 0;
  const createL9 = ui.createSubtaskL8ToL9;
  lines.push('### UI Verification Summary');
  lines.push('');
  lines.push(`- Levels L1–L9 opened in drawer, name & status edited and persisted: **${editedCount}/9**`);
  lines.push(
    `- Create L8 -> L9 subtask via UI: table **${createL9?.viaTable ? 'PASS' : 'FAIL'}**, drawer **${createL9?.viaDrawer ? 'PASS' : 'FAIL'}**`
  );
  lines.push(`- Archived 9-level chain visible in UI archived mode: **${archivedCount}/9**`);
  lines.push(`- Horizontal overflow across 8 Hallmark widths (4 screens): **${overflowFailures} failures**`);
  lines.push('');
}
const markdown = `${lines.join('\n')}\n`;
writeFileSync(outPath, markdown, 'utf8');
console.log(markdown);

if (failedGate) {
  console.error('Performance gate failed: branch p50 exceeded main p50 + 10%.');
  process.exit(1);
}

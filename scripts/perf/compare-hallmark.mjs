#!/usr/bin/env node
/**
 * Runs Hallmark `sloplint --tier floor --scope app --render` on both main and branch
 * rendered HTML snapshots and fails if the branch introduces ANY new Floor FAIL
 * (compared by screen, rule, and normalized element/selector signature).
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const getArg = (flag, fallback = null) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const SLOPLINT_PATH = getArg('--sloplint');
const MAIN_HTML_DIR = getArg('--main-html-dir');
const BRANCH_HTML_DIR = getArg('--branch-html-dir');
const OUT_MD = getArg('--out-md', '/tmp/perf-artifacts/hallmark-diff.md');
const OUT_TXT = getArg('--out-txt', '/tmp/perf-artifacts/hallmark-render-diff.txt');

if (!SLOPLINT_PATH || !MAIN_HTML_DIR || !BRANCH_HTML_DIR) {
  console.error('Usage: compare-hallmark.mjs --sloplint <path> --main-html-dir <dir> --branch-html-dir <dir>');
  process.exit(2);
}

function runSloplintRender(dir) {
  const proc = spawnSync(
    process.execPath,
    [SLOPLINT_PATH, '--tier', 'floor', '--scope', 'app', '--render', dir],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  if (proc.error) {
    throw proc.error;
  }
  const output = `${proc.stdout || ''}\n${proc.stderr || ''}`;
  // sloplint exits 0 (clean) or 1 (findings present); any other code or missing summary is a tool crash
  if (!/sloplint:\s+/.test(output)) {
    throw new Error(`sloplint failed unexpectedly on ${dir} (status=${proc.status}):\n${output.slice(0, 1000)}`);
  }
  return output;
}

function normalizeMessage(msg) {
  return msg
    .replace(/\s*\|\s*fix:.*$/, '')
    .replace(/\.css-[a-z0-9]+/gi, '.css-HASH')
    .replace(/_([a-zA-Z0-9-]+)_[a-z0-9]{5}_(\d+)/g, '_$1_HASH_$2')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, 'UUID')
    .trim();
}

function parseSloplintOutput(output) {
  const findings = [];
  const byScreen = new Map();
  const byRule = new Map();
  let currentScreen = null;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    if (!line.startsWith(' ') && line.endsWith('.html')) {
      currentScreen = basename(line.trim());
      if (!byScreen.has(currentScreen)) byScreen.set(currentScreen, 0);
      continue;
    }
    const match = line.match(/^\s+FAIL\s+([^\s]+)\s+:\d+\s+(.+)$/);
    if (match && currentScreen) {
      const rule = match[1];
      const normalized = normalizeMessage(match[2]);
      const signature = `${currentScreen}::${rule}::${normalized}`;
      findings.push({ screen: currentScreen, rule, normalized, raw: line.trim(), signature });
      byScreen.set(currentScreen, (byScreen.get(currentScreen) || 0) + 1);
      byRule.set(rule, (byRule.get(rule) || 0) + 1);
    }
  }

  return { findings, byScreen, byRule };
}

const mainOut = runSloplintRender(MAIN_HTML_DIR);
const branchOut = runSloplintRender(BRANCH_HTML_DIR);

const mainParsed = parseSloplintOutput(mainOut);
const branchParsed = parseSloplintOutput(branchOut);

const mainSignatures = new Set(mainParsed.findings.map(f => f.signature));
const seenNew = new Set();
const newFailures = [];
for (const f of branchParsed.findings) {
  if (!mainSignatures.has(f.signature) && !seenNew.has(f.signature)) {
    seenNew.add(f.signature);
    newFailures.push(f);
  }
}

const screens = Array.from(
  new Set([...mainParsed.byScreen.keys(), ...branchParsed.byScreen.keys()])
).sort();
const rules = Array.from(
  new Set([...mainParsed.byRule.keys(), ...branchParsed.byRule.keys()])
).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const md = [
  '### Hallmark Floor (`sloplint --tier floor --scope app --render`): `main` vs branch',
  '',
  `- Total Floor FAIL (pre-existing AntD / legacy baseline): \`main\` = **${mainParsed.findings.length}**, branch = **${branchParsed.findings.length}**`,
  `- New Floor FAIL introduced by PR (by screen + rule + element): **${newFailures.length}** (${newFailures.length === 0 ? 'PASS' : 'FAIL'})`,
  '',
  '#### By Screen',
  '',
  '| Screen | `main` FAIL | Branch FAIL | New FAIL |',
  '| --- | ---: | ---: | ---: |',
];

for (const screen of screens) {
  const m = mainParsed.byScreen.get(screen) || 0;
  const b = branchParsed.byScreen.get(screen) || 0;
  const n = newFailures.filter(f => f.screen === screen).length;
  md.push(`| \`${screen}\` | ${m} | ${b} | ${n} |`);
}

md.push('');
md.push('#### By Rule');
md.push('');
md.push('| Rule | `main` FAIL | Branch FAIL | New FAIL |');
md.push('| --- | ---: | ---: | ---: |');
for (const rule of rules) {
  const m = mainParsed.byRule.get(rule) || 0;
  const b = branchParsed.byRule.get(rule) || 0;
  const n = newFailures.filter(f => f.rule === rule).length;
  md.push(`| \`${rule}\` | ${m} | ${b} | ${n} |`);
}

if (newFailures.length > 0) {
  md.push('');
  md.push('#### New Floor FAIL Introduced by Branch');
  md.push('');
  for (const f of newFailures.slice(0, 50)) {
    md.push(`- \`${f.screen}\` rule \`${f.rule}\`: ${f.normalized}`);
  }
}

md.push('');
const markdown = `${md.join('\n')}\n`;
writeFileSync(OUT_MD, markdown, 'utf8');

const txt = [
  '=== MAIN sloplint --render ===',
  mainOut.trim(),
  '',
  '=== BRANCH sloplint --render ===',
  branchOut.trim(),
  '',
  `=== DIFF SUMMARY: main=${mainParsed.findings.length}, branch=${branchParsed.findings.length}, new=${newFailures.length} ===`,
  ...newFailures.map(f => `NEW [${f.screen}] rule ${f.rule}: ${f.normalized}`),
  '',
].join('\n');
writeFileSync(OUT_TXT, txt, 'utf8');

console.log(markdown);

if (newFailures.length > 0) {
  console.error(`Hallmark Floor diff gate FAILED: ${newFailures.length} new Floor FAIL finding(s) not present on main.`);
  process.exit(1);
}

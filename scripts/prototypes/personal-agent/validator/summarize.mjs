// Summarises the JSON that the Personal Agent Protocol's validator prints with
// `check --json` (slice p32-6b; see README.md in this folder): the counts by
// check group (the part of the check id before the first dot) and verdict, the
// counts by the validator's own milestones, and one line per check with its
// id, milestone, level, verdict and message. It reads the file only; it
// contacts nothing.
//
// Usage: node summarize.mjs <check-output.json> [--all]
//   Without --all, skipped checks are counted but not listed one by one.

import { readFileSync } from 'node:fs';

const [file, flag] = process.argv.slice(2);
if (!file) {
  console.error('usage: node summarize.mjs <check-output.json> [--all]');
  process.exit(2);
}
const data = JSON.parse(readFileSync(file, 'utf8'));
const results = data.results ?? [];
const verdicts = ['pass', 'fail', 'warn', 'skip'];

const byGroup = new Map();
for (const result of results) {
  const group = result.id.split('.')[0];
  if (!byGroup.has(group)) byGroup.set(group, Object.fromEntries(verdicts.map((v) => [v, 0])));
  byGroup.get(group)[result.status] += 1;
}

const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const message = (result) =>
  oneLine(
    result.status === 'pass'
      ? result.summary ?? ''
      : result.status === 'skip'
        ? result.reason ?? ''
        : [result.got && `Got: ${result.got}`, result.expected && `Expected: ${result.expected}`, result.cause && `Cause: ${result.cause}`]
            .filter(Boolean)
            .join(' | '),
  );

console.log(`Target: ${data.target}`);
for (const note of data.notes ?? []) console.log(`Note: ${oneLine(note)}`);
console.log('');
console.log('By group (id prefix): pass / fail / warn / skip, total');
let total = Object.fromEntries(verdicts.map((v) => [v, 0]));
for (const [group, counts] of byGroup) {
  for (const v of verdicts) total[v] += counts[v];
  console.log(`  ${group.padEnd(14)} ${verdicts.map((v) => counts[v]).join(' / ')}, ${verdicts.reduce((n, v) => n + counts[v], 0)}`);
}
console.log(`  ${'all'.padEnd(14)} ${verdicts.map((v) => total[v]).join(' / ')}, ${results.length}`);
console.log('');
console.log("By the validator's milestones (its own summary):");
for (const [milestone, counts] of Object.entries(data.summary ?? {})) {
  console.log(`  ${milestone.padEnd(14)} ${verdicts.map((v) => counts[v]).join(' / ')}`);
}
console.log('');
for (const result of results) {
  if (result.status === 'skip' && flag !== '--all') continue;
  const marks = [result.inconclusive ? 'inconclusive' : '', ...(result.notes ?? []).map((n) => `note: ${oneLine(n)}`)].filter(Boolean);
  console.log(`${result.status.toUpperCase().padEnd(4)} ${result.id} [${result.milestone}, ${result.level}] ${message(result)}${marks.length ? ` {${marks.join('; ')}}` : ''}`);
}
if (flag !== '--all') console.log(`(${total.skip} skipped checks not listed; add --all to list them with their reasons.)`);

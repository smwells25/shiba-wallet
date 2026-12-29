// A helper for the flow suites (not a suite): bringing a screen's flow record
// up to date from a later tree when, and only when, what the screen DOES is
// unchanged and only what it DRAWS has changed.
//
// A flow record (fixtures/<screen>-trace-before.json) holds, per scenario, the
// trace of the screen run under Node by its table on flow-trace.mjs: every
// call, every state set, the alerts and timers, and after each view a 'view'
// event (its headers, its buttons, the renders it took) and a 'drawn' event
// (every element and its props). The record is taken once, with each suite's
// `--record`, from the tree before the flow was separated, and `--record`
// refuses every later tree. A change of the layout alone (the same steps, in
// the same order, with the same arguments, the same buttons and the same
// renders, but other elements drawn) is made with the two modes here, which a
// suite offers next to `--record`:
//
//   --re-record      Runs every scenario of the tree. Writes the record only
//                    when the tree has the flow file, the scenarios are the
//                    same set as the record's, and, scenario by scenario,
//                    every event other than 'drawn' (and the headers of a
//                    'view', which move with the layout) equals the record's.
//                    Prints every view whose drawing changed. Otherwise it
//                    writes nothing, prints the first difference and exits 1.
//   --add-scenarios  Adds scenarios that are new in the table to the record,
//                    run on the screen code the record was taken from (so a
//                    new scenario has a "before" too). Writes only when the
//                    tree has the flow file, no recorded scenario is gone,
//                    every recorded scenario gives its recorded trace in full
//                    (its drawing included), at least one scenario is new,
//                    and no new scenario ends in an error. Prints the
//                    scenarios added.
//
// Either way the record is written in the form `--record` writes (one event
// per line), so a difference reads as a line of a diff. Any check of what the
// change means for a person (which lines moved, which were folded) is the
// layout's own suite's; this helper only guarantees that no step changed.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const json = (v) => JSON.stringify(v);

/** A trace without what the layout alone may change: the 'drawn' events, and the headers of each 'view'. */
export function stepsOf(trace) {
  return trace
    .filter((e) => e[0] !== 'drawn')
    .map((e) => {
      if (e[0] !== 'view' || e[1] === null || typeof e[1] !== 'object') return e;
      const { headers, ...rest } = e[1];
      void headers;
      return ['view', rest];
    });
}

/** The first difference between two lists of events, as text; '' when they are the same. */
export function firstEventDifference(want, got) {
  const n = Math.max(want.length, got.length);
  for (let i = 0; i < n; i += 1) {
    if (json(want[i]) !== json(got[i])) return `event ${i}: recorded ${json(want[i]) ?? '(none)'}, now ${json(got[i]) ?? '(none)'}`;
  }
  return '';
}

/** Each 'drawn' event of `now` that differs from the record's at the same place: { scenario, view, first }. */
function changedDrawings(name, want, got) {
  const drawnOf = (t) => t.filter((e) => e[0] === 'drawn').map((e) => e[1]);
  const a = drawnOf(want);
  const b = drawnOf(got);
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (json(a[i]) === json(b[i])) continue;
    const x = a[i] ?? [];
    const y = b[i] ?? [];
    let k = 0;
    while (k < Math.max(x.length, y.length) && json(x[k]) === json(y[k])) k += 1;
    out.push({ scenario: name, view: i, first: `element ${k}: recorded ${json(x[k]) ?? '(none)'}, now ${json(y[k]) ?? '(none)'}` });
  }
  return out;
}

/**
 * Whether `traces` (by scenario name, in the table's order) may replace
 * `record` (the record's scenarios, by name). `mode` is 're-record' or
 * 'add-scenarios'. Returns { ok: true, changed, added } or { ok: false,
 * problem }. Pure: it reads and writes nothing.
 */
export function reRecordDecision(record, traces, mode) {
  const recorded = Object.keys(record);
  const now = Object.keys(traces);
  const gone = recorded.filter((n) => !(n in traces));
  const added = now.filter((n) => !(n in record));
  if (gone.length > 0) return { ok: false, problem: `scenario gone from the table: ${gone[0]}` };
  if (mode === 're-record') {
    if (added.length > 0) return { ok: false, problem: `scenario not in the record: ${added[0]} (a new scenario is added with --add-scenarios, on the screen code the record was taken from)` };
    const changed = [];
    for (const name of recorded) {
      const d = firstEventDifference(stepsOf(record[name]), stepsOf(traces[name]));
      if (d) return { ok: false, problem: `a step differs in "${name}": ${d}` };
      changed.push(...changedDrawings(name, record[name], traces[name]));
    }
    return { ok: true, changed, added: [] };
  }
  if (mode === 'add-scenarios') {
    if (added.length === 0) return { ok: false, problem: 'no scenario of the table is new' };
    for (const name of recorded) {
      const d = firstEventDifference(record[name], traces[name]);
      if (d) return { ok: false, problem: `a recorded scenario does not give its recorded trace: "${name}": ${d}` };
    }
    const broken = added.find((n) => traces[n].some((e) => e[0] === 'error'));
    if (broken) return { ok: false, problem: `a new scenario could not be run: "${broken}": ${json(traces[broken].find((e) => e[0] === 'error'))}` };
    return { ok: true, changed: [], added };
  }
  return { ok: false, problem: `unknown mode ${mode}` };
}

/** The record's text, in the form `--record` writes it (one event per line). */
export function recordText(traces) {
  const body = Object.entries(traces).map(([name, t]) => `  ${json(name)}: [\n${t.map((e) => `   ${json(e)}`).join(',\n')}\n  ]`).join(',\n');
  return `{\n "scenarios": {\n${body}\n }\n}\n`;
}

/**
 * The command of a flow suite: when `argv` holds --re-record or
 * --add-scenarios, does it and exits the process; otherwise returns. `who` is
 * the suite's name; `fixtureFile` the record's path; `flowFile` the flow
 * module's path inside `appRoot`; `tracesOf()` runs every scenario of the
 * tree and returns the traces by name.
 */
export async function reRecordCommand({ argv, who, fixtureFile, flowFile, appRoot, tracesOf }) {
  const mode = argv.includes('--re-record') ? 're-record' : argv.includes('--add-scenarios') ? 'add-scenarios' : null;
  if (mode === null) return;
  if (argv.includes('--re-record') && argv.includes('--add-scenarios')) {
    console.error(`${who}: refused: --re-record and --add-scenarios are separate changes of the record; nothing written`);
    process.exit(1);
  }
  if (!existsSync(join(appRoot, flowFile))) {
    console.error(`${who}: refused: this tree has no ${flowFile}; before the flow was separated the record is taken with --record; nothing written`);
    process.exit(1);
  }
  const record = JSON.parse(readFileSync(fixtureFile, 'utf8')).scenarios;
  const traces = await tracesOf();
  const decision = reRecordDecision(record, traces, mode);
  if (!decision.ok) {
    console.error(`${who}: refused: ${decision.problem}; nothing written`);
    process.exit(1);
  }
  for (const c of decision.changed) console.log(`  drawn differently: "${c.scenario}", view ${c.view}: ${c.first.slice(0, 400)}`);
  for (const n of decision.added) console.log(`  scenario added: "${n}"`);
  writeFileSync(fixtureFile, recordText(traces));
  console.log(`${who}: ${mode}: ${decision.changed.length} view(s) drawn differently, ${decision.added.length} scenario(s) added; wrote ${Object.keys(traces).length} scenarios to ${fixtureFile}`);
  process.exit(0);
}

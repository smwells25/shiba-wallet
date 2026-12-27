// Entirely OFFLINE: the smart-account module's submission funnel, its lane
// guard and the planning of parallel sends live in src/wallet/aa-submit.ts,
// and src/wallet/aa.ts exports them again, so that every module and check
// that imports '../wallet/aa.ts' keeps working. The move is meant to change
// nothing at all, so this suite shows, against a record of aa.ts taken
// before the move (fixtures/aa-split-before.json):
//
//   1. aa.ts exports exactly the names it exported before, each of the same
//      kind; a moved name is the declaration in aa-submit.ts (exportOrigin and
//      findExported), every other name is still aa.ts's own;
//   2. no declaration exists twice: a moved name is declared only in
//      aa-submit.ts and named nowhere in aa.ts except where aa.ts imports it,
//      aa-submit.ts declares nothing that was not moved, and aa.ts nothing new;
//      the declarations keep their order in each file;
//   3. every declaration, moved or not, has its text from before (normalized:
//      comments and spacing are the printer's), and each name either file
//      imports is the same export of the same file that aa.ts imported under
//      that name before, so imports are the only statements that differ;
//   4. every piece of module-level state (a Set, Map, WeakMap or WeakSet made
//      at load time) exists once, and the moved state is reached by aa.ts's
//      code only through aa-submit.ts's functions: loaded under Node, every
//      moved value aa.ts exports is the very object aa-submit.ts exports, a
//      recorder registered through aa.ts is the one the funnel and the guard
//      read, and the lane registered beside a quote stays aa.ts's;
//   5. there is no import cycle at run time: aa-submit.ts imports only types
//      from aa.ts (`import type`, which Node's type stripping and the
//      bundle's Babel transform both erase; shown with each), no other file
//      of the app imports aa-submit.ts, and the order in which Node evaluates
//      the app's modules when it loads aa.ts is the order before the move with
//      aa-submit.ts added just before aa.ts (traced in a child process).
//
// Each rule is shown to catch a planted mutant. A mutant that cannot be built
// (its anchor is gone) is a FAIL line, never a silent pass.
//
// Changes made on purpose after the move are named, one by one, in the lists
// CHANGED_AFTER_THE_MOVE below (an export or a declaration added, a piece of
// module state added, the text of a declaration changed, each with what
// changed and why). The rules allow exactly those: a listed change of text is
// given as the edits that turn the text now back into the text before, so
// every other character of a listed declaration is still checked against the
// record; and a listed change that is no longer in the code is reported too.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-aa-split.mjs
//
// The fixture was taken from the tree before the move with
//   node scripts/check-aa-split.mjs --record <the app folder of that tree>
// which reads only that folder; running it again on a checkout of the same
// commit gives the same file.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource, createSourceQuery } from './source-query.mjs';
import { declarationText, exportOrigin, exportedNames, importTargets } from './moved-code.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'aa-split-before.json');
const AA = 'src/wallet/aa.ts';
const SUB = 'src/wallet/aa-submit.ts';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
const sha = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Every top-level declaration that moved from aa.ts to aa-submit.ts, in
 * aa.ts's order. The two that aa.ts did not export but still calls are
 * exported by aa-submit.ts's closing `export { ... }` clause (FOR_AA).
 */
const MOVED = [
  'ethCall',
  'AaOperationKind', 'AaOperationResend', 'AaSendMeta', 'AaOperationSentEvent', 'AaOperationSentListener', 'operationSentListeners',
  'addAaOperationSentListener', 'notifyAaOperationSent', 'AaOperationBase', 'AaBroadcastRecordState', 'AaBroadcastRecorder',
  'broadcastRecorders', 'RecorderState', 'addAaBroadcastRecorder', 'settleAaOperationIncluded', 'GAS_STAND_IN_MEMORY',
  'gasStandInHashes', 'rememberGasStandIn', 'aaGasStandInUsed', 'AaSubmission', 'submitWithPendingRecord',
  'AaLaneContext', 'GET_NONCE_SIGNATURE', 'readLaneSequence', 'aaBundleLaneKey', 'aaLaneOf', 'phoneRecordsOnLane',
  'phoneRecordsWhere', 'checkAaLaneFree', 'readRecordStates', 'readPhoneOperationStates', 'shortUserOpHash',
  'AaLaneBusyError', 'isAaLaneBusyError', 'assertAaLaneFree',
  'AaResendPin', 'AaSendScreenLanes', 'AaQuoteRootLane', 'AaLaneRefusalReason', 'AaLaneRefusalError',
  'isAaLaneRefusalError', 'aaResendNeedsSameWay', 'AaQuoteResendPin', 'resendPinForRoute', 'assertResendPinBeforeSigning',
  'resendPinSignGuard', 'rootLaneClassesOf', 'planAaQuoteLanes', 'DroppedOnLane', 'droppedPlaceTaken',
  'aaQuoteDroppedNotice', 'rootLaneSignGuard',
];
const MOVED_SET = new Set(MOVED);
const FOR_AA = ['ethCall', 'planAaQuoteLanes'];

/**
 * CHANGED_AFTER_THE_MOVE: what changed on purpose in the two files after the
 * move, by name. Everything not named here is held to the record of aa.ts
 * before the move by the rules below.
 *
 * The lane decision: submitWithPendingRecord (the funnel every smart-account
 * submission goes through) requires the lane guard's answer for the
 * operation, which only assertAaLaneFree makes and the funnel accepts once,
 * so no caller can submit without the guard having run for it.
 */
/** Exports aa.ts gained: name → the declaration's file, its kind (exportOrigin), and why. */
const ADDED_EXPORTS = {
  AaLaneDecision: { file: SUB, kind: 'interface', why: 'the type of the lane guard\'s answer, which callers hold between the guard and the funnel (cold-aa.ts declares a variable of it)' },
};
/** Top-level declarations that did not exist in aa.ts before: name → its file and why. */
const ADDED_DECLARATIONS = {
  AaLaneDecision: { file: SUB, why: 'the lane guard\'s answer that the funnel requires' },
  laneDecisions: { file: SUB, why: 'the answers assertAaLaneFree made that no submission has used yet (module state, below)' },
  readLane: { file: SUB, why: 'the guard\'s reads and verdict together with the records\' states, shared by checkAaLaneFree and assertAaLaneFree so the guard reads once' },
};
/** Module-level state that did not exist before: name → the file that makes it, once. */
const ADDED_STATE = {
  laneDecisions: SUB,
};
/**
 * Declarations whose text changed: name → why, and the edits [now, before]
 * that turn the normalized text now (moved-code.mjs declarationText) back
 * into the text before the move. Each `now` must be found in the text, and
 * the text with every edit undone must have the recorded sha256.
 */
const CHANGED_TEXT = {
  submitWithPendingRecord: {
    why: 'takes the lane decision as its second argument and refuses, before anything is recorded, one that assertAaLaneFree did not make or that was used before',
    edits: [
      ['base: AaOperationBase, lane: AaLaneDecision, submit:', 'base: AaOperationBase, submit:'],
      ["{ if (!laneDecisions.delete(lane)) throw new Error(t('aa.lanes.wrongPlace')); let announced", '{ let announced'],
    ],
  },
  checkAaLaneFree: {
    why: 'its reads and verdict moved into readLane, which assertAaLaneFree shares; it answers the verdict as before',
    edits: [
      ['{ return (await readLane(lane, nowMs)).verdict; }',
        "{ const records = await phoneRecordsOnLane(lane); if (records.length === 0) return { kind: 'free' }; return laneVerdict(await readRecordStates(lane, records, nowMs)); }"],
    ],
  },
  assertAaLaneFree: {
    why: 'resolves with the lane decision (and the records it read as dropped) instead of nothing; refuses exactly as before',
    edits: [
      ["Promise<AaLaneDecision> { const { verdict, states } = await readLane(lane, options.nowMs ?? Date.now()); if (verdict.kind !== 'free') { throw new AaLaneBusyError(verdict.kind, verdict.record.userOpHash, options.signed === true, verdict.record.nonce ?? null); } const decision: AaLaneDecision = Object.freeze({ chain: lane.chain, sender: lane.sender, key: lane.key, droppedOnLane: Object.freeze(states .filter((s) => s.state === 'dropped' && recordLaneNonce(s.record) !== null) .map((s) => ({ userOpHash: s.record.userOpHash.toLowerCase(), nonce: BigInt(s.record.nonce!) }))), }); laneDecisions.add(decision); return decision; }",
        "Promise<void> { const verdict = await checkAaLaneFree(lane, options.nowMs ?? Date.now()); if (verdict.kind === 'free') return; throw new AaLaneBusyError(verdict.kind, verdict.record.userOpHash, options.signed === true, verdict.record.nonce ?? null); }"],
    ],
  },
  sendAa: {
    why: 'keeps the guard\'s answer and hands it to the funnel',
    edits: [
      ['refuseUsedQuote(quote); const laneDecision = await assertAaLaneFree(', 'refuseUsedQuote(quote); await assertAaLaneFree('],
      ['...aaReserveField(quote), }, laneDecision, (beforeSend) =>', '...aaReserveField(quote), }, (beforeSend) =>'],
    ],
  },
};

// ---------------------------------------------------------------------------
// Reading a file's top-level statements
// ---------------------------------------------------------------------------

/** The names a top-level statement declares (functions, classes, interfaces, type aliases, variables). */
function declared(st) {
  if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) return [st.name.text];
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.filter((d) => ts.isIdentifier(d.name)).map((d) => d.name.text);
  return [];
}

/** The declared names of a file in order, one entry per statement (a name declared twice appears twice). */
function declarationOrder(q, rel) {
  return q.parse(rel).statements.flatMap((st) => declared(st));
}

/** The names of the module-level state a file makes at load time: a top-level `let`/`var`, or a variable initialized with `new`. */
function stateNames(q, rel) {
  const out = [];
  for (const st of q.parse(rel).statements) {
    if (!ts.isVariableStatement(st)) continue;
    const mutable = (st.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== ts.NodeFlags.Const;
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name)) continue;
      if (mutable || (d.initializer && ts.isNewExpression(d.initializer))) out.push(d.name.text);
    }
  }
  return out;
}

/** The statements of a file that are neither a declaration nor an import or export statement. */
function otherStatements(q, rel) {
  return q.parse(rel).statements.filter((st) => declared(st).length === 0 && !ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)).map((st) => `${rel}:${q.lineOf(st)}`);
}

// ---------------------------------------------------------------------------
// The order in which Node evaluates the app's modules (a child process)
// ---------------------------------------------------------------------------

const TRACE_CHILD = `
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { appRoot, entry, overridesFile } = JSON.parse(process.env.AA_SPLIT_TRACE);
const overrides = overridesFile ? JSON.parse(readFileSync(overridesFile, 'utf8')) : {};
const order = [];
globalThis.__aaSplitOrder = order;
const srcUrl = pathToFileURL(appRoot + '/src/').href;
registerHooks({
  load(url, context, nextLoad) {
    const r = nextLoad(url, context);
    if (!url.startsWith(srcUrl) || !/\\.tsx?$/.test(url)) return r;
    const rel = relative(appRoot, fileURLToPath(url)).split(sep).join('/');
    const source = Object.hasOwn(overrides, rel) ? overrides[rel] : String(r.source);
    return { ...r, source: 'globalThis.__aaSplitOrder.push(' + JSON.stringify(rel) + ');' + source };
  },
});
await import(pathToFileURL(appRoot + '/' + entry).href);
process.stdout.write('\\nAA_SPLIT_ORDER ' + JSON.stringify(order) + '\\n');
`;

const SCRATCH = join(HERE, `.mutants-aa-split-${process.pid}`);
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
let overrideCount = 0;

/**
 * The app files under src/ in the order Node evaluates them when it loads
 * `entry` from `appRoot` (each file records itself when its body starts,
 * which in an ES module is after every module it imports). `overrides` maps a
 * path to the text Node is given instead of the file's. Throws on a failure.
 */
function evaluationOrder(appRoot, entry, overrides = null) {
  let overridesFile = null;
  if (overrides) {
    mkdirSync(SCRATCH, { recursive: true });
    overrideCount += 1;
    overridesFile = join(SCRATCH, `overrides-${overrideCount}.json`);
    writeFileSync(overridesFile, JSON.stringify(overrides));
  }
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', TRACE_CHILD], {
    cwd: appRoot,
    env: { ...process.env, AA_SPLIT_TRACE: JSON.stringify({ appRoot, entry, overridesFile }) },
    encoding: 'utf8',
    timeout: 120000,
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('AA_SPLIT_ORDER '));
  if (r.status !== 0 || !line) throw new Error(`the trace of ${entry} failed (exit ${r.status}): ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`);
  return JSON.parse(line.slice('AA_SPLIT_ORDER '.length));
}

// ---------------------------------------------------------------------------
// Recording the fixture (only on the tree before the move)
// ---------------------------------------------------------------------------

function record(appRoot) {
  const q = createSourceQuery({ root: appRoot });
  const exportsBefore = {};
  for (const name of exportedNames(q, AA)) exportsBefore[name] = exportOrigin(q, AA, name).kind;
  const declarations = [];
  for (const name of declarationOrder(q, AA)) declarations.push([name, sha(declarationText(q, AA, name))]);
  const fixture = {
    _source: 'Recorded from src/wallet/aa.ts before the submission funnel moved to src/wallet/aa-submit.ts (commit 6594166), by `node scripts/check-aa-split.mjs --record <the app folder of that tree>`. declarations: every top-level declaration in file order, with the sha256 of its normalized text (moved-code.mjs declarationText); imports: importTargets; evaluationOrder: the app files Node evaluates when it loads aa.ts, in order.',
    exports: exportsBefore,
    declarations,
    state: stateNames(q, AA),
    imports: Object.fromEntries(importTargets(q, AA)),
    evaluationOrder: evaluationOrder(appRoot, AA),
  };
  writeFileSync(FIXTURE_FILE, `${JSON.stringify(fixture, null, 1)}\n`);
  console.log(`recorded ${Object.keys(exportsBefore).length} exports, ${declarations.length} declarations, ${fixture.state.length} pieces of state, ${fixture.evaluationOrder.length} evaluated files into ${FIXTURE_FILE}`);
}

if (process.argv[2] === '--record') {
  if (!process.argv[3]) throw new Error('usage: node scripts/check-aa-split.mjs --record <app folder of the tree before the move>');
  record(resolve(process.argv[3]));
  process.exit(0);
}

const BEFORE = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
const BEFORE_DECLARED = BEFORE.declarations.map(([n]) => n);
const homeOf = (name) => (MOVED_SET.has(name) ? SUB : Object.hasOwn(ADDED_DECLARATIONS, name) ? ADDED_DECLARATIONS[name].file : AA);

// ---------------------------------------------------------------------------
// The rules, each a function of a source query so that it can run on a mutant
// ---------------------------------------------------------------------------

/** Rule 1: the names aa.ts exports, their kinds, and the declaration each reaches. */
function exportProblems(q) {
  const out = [];
  const now = exportedNames(q, AA);
  const before = Object.keys(BEFORE.exports).sort();
  const lost = before.filter((n) => !now.includes(n));
  const added = now.filter((n) => !before.includes(n) && !Object.hasOwn(ADDED_EXPORTS, n));
  if (lost.length > 0) out.push(`aa.ts no longer exports ${lost.join(', ')}`);
  if (added.length > 0) out.push(`aa.ts now also exports ${added.join(', ')}`);
  // The listed additions: exported, from the listed file, of the listed kind, and the same binding as that file's.
  for (const [name, { file, kind }] of Object.entries(ADDED_EXPORTS)) {
    if (!now.includes(name)) {
      out.push(`${name} is listed as an export aa.ts gained, but aa.ts does not export it`);
      continue;
    }
    const origin = exportOrigin(q, AA, name);
    if (origin === null || origin.rel !== file || origin.kind !== kind) out.push(`aa.ts exports ${name} from ${json(origin)}, not the ${kind} listed in ${file}`);
    else if (!same(origin, exportOrigin(q, file, name))) out.push(`aa.ts's ${name} is not ${file}'s ${name}`);
  }
  for (const name of before) {
    if (lost.includes(name)) continue;
    const origin = exportOrigin(q, AA, name);
    const home = homeOf(name);
    if (origin === null || origin.rel !== home) {
      out.push(`aa.ts exports ${name} from ${json(origin)}, not from the declaration in ${home}`);
      continue;
    }
    if (origin.kind !== BEFORE.exports[name]) out.push(`${name} is a ${origin.kind}, it was a ${BEFORE.exports[name]}`);
    if (home === SUB && !same(origin, exportOrigin(q, SUB, name))) out.push(`aa.ts's ${name} is not aa-submit.ts's ${name}`);
  }
  return out;
}

/** Rule 1b: for every exported function, findExported through aa.ts finds the function findFunction finds in its home. */
function functionProblems(q) {
  const out = [];
  for (const [name, kind] of Object.entries(BEFORE.exports)) {
    if (kind !== 'function') continue;
    try {
      const viaAa = q.findExported(AA, name);
      const own = q.findFunction(homeOf(name), name);
      if (viaAa.node !== own.node) out.push(`findExported(aa.ts, ${name}) reaches ${viaAa.rel}:${viaAa.line}, not ${own.rel}:${own.line}`);
    } catch (e) {
      out.push(`${name}: ${e && e.message}`);
    }
  }
  return out;
}

/** Rule 2: each declaration exists once, in its home, in the order it had. */
function copyProblems(q) {
  const out = [];
  const inAa = declarationOrder(q, AA);
  const inSub = declarationOrder(q, SUB);
  const count = (list, n) => list.filter((x) => x === n).length;
  for (const name of new Set([...BEFORE_DECLARED, ...inAa, ...inSub])) {
    const expected = count(BEFORE_DECLARED, name);
    if (expected === 0 && Object.hasOwn(ADDED_DECLARATIONS, name)) {
      // A listed addition: declared once, in its listed file only.
      const file = ADDED_DECLARATIONS[name].file;
      const [here, there] = file === SUB ? [inSub, inAa] : [inAa, inSub];
      if (count(here, name) !== 1 || count(there, name) !== 0) out.push(`${name}, listed as added in ${file}, is declared ${count(here, name)} times there and ${count(there, name)} times in the other file`);
      continue;
    }
    if (expected === 0) {
      out.push(`${name} is declared in ${inAa.includes(name) ? 'aa.ts' : 'aa-submit.ts'} but was not declared in aa.ts before`);
      continue;
    }
    const home = homeOf(name);
    const [here, there] = home === SUB ? [inSub, inAa] : [inAa, inSub];
    if (count(here, name) !== expected) out.push(`${name} is declared ${count(here, name)} times in ${home} (${expected} before)`);
    if (count(there, name) > 0) out.push(`${name} is also declared in ${home === SUB ? AA : SUB} (a second copy)`);
  }
  for (const [name, { file }] of Object.entries(ADDED_DECLARATIONS)) {
    if (!inAa.includes(name) && !inSub.includes(name)) out.push(`${name} is listed as a declaration added in ${file}, but neither file declares it`);
  }
  const order = (list, keep) => list.filter((n) => keep(n));
  if (!same(order(inSub, (n) => MOVED_SET.has(n)), order(BEFORE_DECLARED, (n) => MOVED_SET.has(n)))) out.push('aa-submit.ts declares the moved names in another order than aa.ts did');
  if (!same(order(inAa, (n) => !MOVED_SET.has(n) && !Object.hasOwn(ADDED_DECLARATIONS, n)), order(BEFORE_DECLARED, (n) => !MOVED_SET.has(n)))) out.push('aa.ts declares its remaining names in another order than before');
  out.push(...[...otherStatements(q, AA), ...otherStatements(q, SUB)].map((w) => `${w} is a statement that is neither a declaration nor an import or export`));
  // A moved name that aa.ts did not export is named in aa.ts only where aa.ts imports it.
  const aaImports = new Set(q.imports(AA).map((i) => i.local));
  const ids = q.namesIn(AA).identifiers;
  for (const name of MOVED) {
    if (name in BEFORE.exports || aaImports.has(name)) continue;
    if (ids.has(name)) out.push(`aa.ts names ${name}, which moved to aa-submit.ts and is not imported`);
  }
  // aa-submit.ts's own export clauses name only moved declarations that aa.ts imports.
  for (const st of q.parse(SUB).statements) {
    if (!ts.isExportDeclaration(st)) continue;
    if (st.moduleSpecifier) out.push(`aa-submit.ts exports again from ${st.moduleSpecifier.getText()}`);
    else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) if (!FOR_AA.includes(el.name.text)) out.push(`aa-submit.ts's export clause names ${el.name.text}`);
    }
  }
  return out;
}

/**
 * Rule 3a: every declaration has its text from before; one listed in
 * CHANGED_TEXT has it once its listed edits are undone (each edit must be
 * found in the text now).
 */
function textProblems(q) {
  const out = [];
  for (const [name, hash] of BEFORE.declarations) {
    let now;
    try {
      now = declarationText(q, homeOf(name), name);
    } catch (e) {
      out.push(String(e.message));
      continue;
    }
    if (Object.hasOwn(CHANGED_TEXT, name)) {
      let undone = now;
      let missing = false;
      for (const [after, before] of CHANGED_TEXT[name].edits) {
        if (!undone.includes(after)) {
          out.push(`the change listed for ${name} is not in its text: ${after.slice(0, 80)}`);
          missing = true;
          continue;
        }
        undone = undone.replace(after, before);
      }
      if (!missing && sha(undone) !== hash) out.push(`${name} in ${homeOf(name)} differs from its text before the move beyond the changes listed for it`);
      continue;
    }
    if (sha(now) !== hash) out.push(`${name} in ${homeOf(name)} differs from its text before the move`);
  }
  for (const name of Object.keys(CHANGED_TEXT)) {
    if (!BEFORE_DECLARED.includes(name)) out.push(`${name} is listed as changed but was not declared before`);
  }
  return out;
}

/** Rule 3b: every name either file imports is what aa.ts imported under that name before (or, in aa.ts, a moved name from aa-submit.ts). */
function importProblems(q) {
  const out = [];
  const now = { [AA]: importTargets(q, AA), [SUB]: importTargets(q, SUB) };
  for (const [local, target] of now[SUB]) {
    if (target.startsWith(`${AA}#`)) {
      if (!BEFORE_DECLARED.includes(local) || MOVED_SET.has(local)) out.push(`aa-submit.ts imports ${local} from aa.ts, which does not declare it`);
      continue;
    }
    if (target !== BEFORE.imports[local]) out.push(`aa-submit.ts imports ${local} as ${target}; aa.ts imported it as ${BEFORE.imports[local] ?? 'nothing'}`);
  }
  for (const [local, target] of now[AA]) {
    if (target === BEFORE.imports[local]) continue;
    if (MOVED_SET.has(local) && target === `${SUB}#${local}`) continue;
    out.push(`aa.ts imports ${local} as ${target}; before the move it was ${BEFORE.imports[local] ?? 'not imported'}`);
  }
  for (const local of Object.keys(BEFORE.imports)) {
    if (!now[AA].has(local) && !now[SUB].has(local)) out.push(`${local}, which aa.ts imported before, is imported by neither file`);
  }
  return out;
}

/** Rule 4a: every piece of module state exists once, in the file of the code that uses it. */
function stateProblems(q) {
  const out = [];
  const inAa = stateNames(q, AA);
  const inSub = stateNames(q, SUB);
  for (const name of BEFORE.state) {
    const home = homeOf(name);
    const n = (home === SUB ? inSub : inAa).filter((x) => x === name).length;
    if (n !== 1) out.push(`the state ${name} is made ${n} times in ${home}`);
  }
  for (const [name, file] of Object.entries(ADDED_STATE)) {
    const n = (file === SUB ? inSub : inAa).filter((x) => x === name).length;
    const elsewhere = (file === SUB ? inAa : inSub).filter((x) => x === name).length;
    if (n !== 1 || elsewhere !== 0) out.push(`the state ${name}, listed as added in ${file}, is made ${n} times there and ${elsewhere} times in the other file`);
  }
  for (const name of [...inAa, ...inSub]) {
    if (Object.hasOwn(ADDED_STATE, name)) continue;
    if (!BEFORE.state.includes(name)) out.push(`${name} is new module state`);
    else if (inAa.includes(name) && inSub.includes(name)) out.push(`the state ${name} is made in both files`);
  }
  return out;
}

/** Rule 5a: aa-submit.ts takes only types from aa.ts, as whole `import type` statements, and nothing else in the app imports it. */
function cycleProblems(q) {
  const out = [];
  for (const st of q.parse(SUB).statements) {
    if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) || !st.moduleSpecifier) continue;
    if (q.resolveModule(SUB, st.moduleSpecifier.text) !== AA) continue;
    const typeOnly = ts.isImportDeclaration(st) ? Boolean(st.importClause?.isTypeOnly) : st.isTypeOnly;
    if (!typeOnly) out.push(`aa-submit.ts:${q.lineOf(st)} loads aa.ts at run time (${st.getText().slice(0, 60)}…)`);
  }
  if (q.importClosure(SUB).files.includes(AA)) out.push('the run-time import closure of aa-submit.ts contains aa.ts');
  for (const rel of q.scanTree('src')) {
    if (rel === AA || rel === SUB) continue;
    for (const i of q.imports(rel)) if (q.resolveModule(rel, i.module) === SUB) out.push(`${rel}:${i.line} imports aa-submit.ts directly`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1-3. The names, the declarations and the imports
// ---------------------------------------------------------------------------

/** Runs `fn` and turns a throw into one problem, so a rule never ends the suite. */
function guarded(fn) {
  try {
    return fn();
  } catch (e) {
    return [`the rule threw: ${e && e.message}`];
  }
}

/** A query of the tree with one file's text changed; null (and a FAIL line) when the anchor is gone. */
function overlayMutant(label, rel, from, to) {
  const text = appSource.text(rel);
  if (!text.includes(from)) {
    check(`…mutant could be built: ${label}`, false, `mutation anchor not found in ${rel}: ${from.slice(0, 80)}`);
    return null;
  }
  return appSource.withOverlay({ [rel]: text.replace(from, to) });
}

/** A mutant check: `rule` must report, on the mutant tree, a problem that matches `expected` (the part of the rule the mutant aims at). */
function caught(label, rule, expected, q) {
  if (q === null) return;
  const problems = guarded(() => rule(q));
  check(`…mutant caught: ${label}`, problems.some((p) => expected.test(p)), problems.length === 0 ? 'the rule reported nothing' : `reported only: ${problems.join('; ')}`);
}

console.log('check-aa-split: the names aa.ts exports, the declarations and the imports');
{
  const q = appSource;
  const before = Object.keys(BEFORE.exports).length;
  const movedExported = MOVED.filter((n) => n in BEFORE.exports).length;
  const e = guarded(() => exportProblems(q));
  check(`aa.ts exports exactly the ${before} names it exported before (fixture of 6594166), each of its kind, and the ${Object.keys(ADDED_EXPORTS).length} listed additions (${Object.keys(ADDED_EXPORTS).join(', ')}); the ${movedExported} moved ones are aa-submit.ts's declarations, the other ${before - movedExported} aa.ts's own`,
    e.length === 0, e.join('; '));
  const f = guarded(() => functionProblems(q));
  const fnCount = Object.values(BEFORE.exports).filter((k) => k === 'function').length;
  check(`findExported through aa.ts reaches, for each of the ${fnCount} exported functions, the function findFunction finds in its file`, f.length === 0, f.join('; '));
  const c = guarded(() => copyProblems(q));
  check(`each of the ${BEFORE.declarations.length} declarations exists once, in its file (${MOVED.length} in aa-submit.ts), in its earlier order, and so does each of the ${Object.keys(ADDED_DECLARATIONS).length} listed additions (${Object.keys(ADDED_DECLARATIONS).join(', ')}); aa.ts names no moved private name it does not import`,
    c.length === 0, c.join('; '));
  const t = guarded(() => textProblems(q));
  check(`every declaration, moved or not, has its text from before the move (sha256 of the normalized text); the ${Object.keys(CHANGED_TEXT).length} listed as changed (${Object.keys(CHANGED_TEXT).join(', ')}) have it once their listed edits are undone`, t.length === 0, t.join('; '));
  const i = guarded(() => importProblems(q));
  check('every name aa.ts and aa-submit.ts import is the export aa.ts imported under that name before (or a moved name from aa-submit.ts), and no earlier import is lost',
    i.length === 0, i.join('; '));
  const s = guarded(() => stateProblems(q));
  check(`each of the ${BEFORE.state.length} pieces of module state is made once, in one file: ${BEFORE.state.map((n) => `${n} (${homeOf(n) === SUB ? 'aa-submit.ts' : 'aa.ts'})`).join(', ')}; and the listed addition${Object.keys(ADDED_STATE).length === 1 ? '' : 's'} ${Object.entries(ADDED_STATE).map(([n, f]) => `${n} (${f === SUB ? 'aa-submit.ts' : 'aa.ts'})`).join(', ')}`,
    s.length === 0, s.join('; '));
  const y = guarded(() => cycleProblems(q));
  check('aa-submit.ts takes only types from aa.ts (whole `import type` statements), its run-time closure does not contain aa.ts, and no other app file imports it',
    y.length === 0, y.join('; '));

  // The mutants: overlays of one or two files.
  const aaText = q.text(AA);
  const subText = q.text(SUB);
  caught('a name dropped from aa.ts\'s re-export (assertAaLaneFree)', exportProblems, /no longer exports assertAaLaneFree/,
    overlayMutant('dropped name', AA, '  assertAaLaneFree,\n  AaLaneRefusalError,\n  isAaLaneRefusalError,\n  aaResendNeedsSameWay,\n', '  AaLaneRefusalError,\n  isAaLaneRefusalError,\n  aaResendNeedsSameWay,\n'));
  {
    // A copy of shortUserOpHash in another module, and aa.ts exporting that one: same text, wrong declaration.
    const decl = /\/\*\*[^]*?\*\/\nexport function shortUserOpHash[^]*?\n}\n/.exec(subText)?.[0];
    const m = decl ? overlayMutant('wrong module', AA, '  readPhoneOperationStates,\n  shortUserOpHash,\n', '  readPhoneOperationStates,\n') : null;
    if (decl && m) {
      const wrong = m.withOverlay({ 'src/wallet/aa-wrong.ts': decl, [AA]: m.text(AA).replace("} from './aa-submit.ts';", "} from './aa-submit.ts';\nexport { shortUserOpHash } from './aa-wrong.ts';") });
      caught('a name re-exported from the wrong module (shortUserOpHash from a copy in aa-wrong.ts)', exportProblems, /exports shortUserOpHash from .*aa-wrong/, wrong);
      check('…and that mutant keeps the text of the declaration (only the origin rule can see it)', guarded(() => textProblems(wrong)).length === 0);
    } else if (!decl) check('…mutant could be built: wrong module', false, 'shortUserOpHash not found in aa-submit.ts');
  }
  {
    const copy = `\n${declarationText(q, SUB, 'submitWithPendingRecord').replace(/^export /, '')}\n`;
    const m = q.withOverlay({ [AA]: `${aaText}${copy}` });
    caught('a moved function left behind as a second copy in aa.ts (submitWithPendingRecord)', copyProblems, /submitWithPendingRecord is also declared in src\/wallet\/aa\.ts/, m);
  }
  caught('a piece of module state duplicated in aa.ts (its own broadcastRecorders)', stateProblems, /broadcastRecorders is made in both files|state broadcastRecorders/,
    q.withOverlay({ [AA]: `${aaText}\nconst broadcastRecorders = new Set<AaBroadcastRecorder>();\n` }));
  caught('a moved private name used in aa.ts without being imported (gasStandInHashes, inside aaGasEstimateField)', copyProblems, /aa\.ts names gasStandInHashes/,
    overlayMutant('private name', AA, "  return source === 'pre-checked' ? { gasEstimate: 'pre-checked' } : {};", "  void gasStandInHashes;\n  return source === 'pre-checked' ? { gasEstimate: 'pre-checked' } : {};"));
  caught('a moved declaration changed on the way (the stand-in memory 64 to 65)', textProblems, /GAS_STAND_IN_MEMORY in src\/wallet\/aa-submit\.ts differs/,
    overlayMutant('changed text', SUB, 'const GAS_STAND_IN_MEMORY = 64;', 'const GAS_STAND_IN_MEMORY = 65;'));
  caught('a declaration that stayed changed on the way (setAaFactory\'s feature check removed)', textProblems, /setAaFactory in src\/wallet\/aa\.ts differs/,
    overlayMutant('changed staying text', AA, "  assertFeatureAllowed('simple-account', chainId);\n", ''));
  {
    // shortUserOpHash moved below isAaLaneBusyError: the same declarations in another order.
    const a = /\/\*\*[^]*?\*\/\nexport function shortUserOpHash[^]*?\n}\n/.exec(subText)?.[0];
    const anchor = "/** True for the guard's refusal";
    if (!a || !subText.includes(anchor)) check('…mutant could be built: two moved declarations swapped', false, 'shortUserOpHash or isAaLaneBusyError not found in aa-submit.ts');
    else {
      const swapped = subText.replace(a, '').replace(anchor, `${a}\n${anchor}`);
      caught('two moved declarations swapped (shortUserOpHash after the guard\'s error)', copyProblems, /moved names in another order/, q.withOverlay({ [SUB]: swapped }));
    }
  }
  caught('aa-submit.ts taking t from another module than aa.ts did', importProblems, /aa-submit\.ts imports t as/,
    overlayMutant('import target', SUB, "import { t } from '../i18n/index.ts';", "import { t } from '../i18n/en.ts';"));
  caught('aa-submit.ts loading aa.ts at run time (`import {` instead of `import type {`)', cycleProblems, /loads aa\.ts at run time/,
    overlayMutant('value import', SUB, "import type { AaClientBundle, AaSendQuote } from './aa.ts';", "import { type AaClientBundle, type AaSendQuote } from './aa.ts';"));
  caught('another file importing aa-submit.ts directly (sessions.ts)', cycleProblems, /sessions\.ts:\d+ imports aa-submit\.ts directly/,
    overlayMutant('direct import', 'src/wallet/sessions.ts', "from './aa.ts';", "from './aa.ts';\nimport { shortUserOpHash as _s } from './aa-submit.ts';"));
  caught('a statement that runs at load time added to aa-submit.ts', copyProblems, /neither a declaration nor an import/, q.withOverlay({ [SUB]: `${subText}\nbroadcastRecorders.clear();\n` }));

  // The lists of changes made on purpose allow those changes only.
  caught('an unlisted change inside a declaration listed as changed (submitWithPendingRecord forgetting records it did not create)', textProblems,
    /submitWithPendingRecord in src\/wallet\/aa-submit\.ts differs from its text before the move beyond the changes listed/,
    overlayMutant('unlisted change in a listed declaration', SUB, "        if (state !== 'created') continue;\n", "        if (state === 'failed') continue;\n"));
  caught('a listed change no longer in the code (sendAa not handing its lane decision to the funnel)', textProblems, /the change listed for sendAa is not in its text/,
    overlayMutant('listed change gone', AA, '      laneDecision,\n      (beforeSend) =>\n        client.sendCalls(owner, quote.calls, fees, {', '      (beforeSend) =>\n        client.sendCalls(owner, quote.calls, fees, {'));
  caught('an unlisted declaration and module state added to aa-submit.ts (a second registry of lane decisions)', copyProblems, /shadowDecisions is declared in aa-submit\.ts but was not declared in aa\.ts before/,
    q.withOverlay({ [SUB]: `${subText}\nconst shadowDecisions = new WeakSet<object>();\n` }));
  caught('…the same mutant, seen by the state rule', stateProblems, /shadowDecisions is new module state/,
    q.withOverlay({ [SUB]: `${subText}\nconst shadowDecisions = new WeakSet<object>();\n` }));
  caught('an unlisted export added to aa.ts (a value of its own)', exportProblems, /aa\.ts now also exports extraExportedName/,
    q.withOverlay({ [AA]: `${aaText}\nexport const extraExportedName = 1;\n` }));
  caught('a listed export no longer exported (AaLaneDecision dropped from aa.ts\'s type re-export)', exportProblems, /AaLaneDecision is listed as an export aa\.ts gained, but aa\.ts does not export it/,
    overlayMutant('listed export gone', AA, '  AaLaneContext,\n  AaLaneDecision,\n', '  AaLaneContext,\n'));
  caught('a listed addition declared in the wrong file (readLane in aa.ts as well)', copyProblems, /readLane, listed as added in src\/wallet\/aa-submit\.ts, is declared 1 times there and 1 times in the other file/,
    q.withOverlay({ [AA]: `${aaText}\nfunction readLane(): void {}\n` }));
}

// ---------------------------------------------------------------------------
// 4. One instance of the state, loaded under Node
// ---------------------------------------------------------------------------

const LANE_CHAIN = 'eip155:11155111';
const SENDER = '0x1111111111111111111111111111111111111111';
const OWNER = '0x2222222222222222222222222222222222222222';

/** What a loaded pair (aa.ts, aa-submit.ts) shows about its state; [] when the state is one. */
async function runtimeProblems(aa, sub) {
  const out = [];
  const values = MOVED.filter((n) => n in BEFORE.exports && typeof sub[n] !== 'undefined');
  for (const n of values) if (aa[n] !== sub[n]) out.push(`aa.ts's ${n} is not aa-submit.ts's`);
  for (const n of MOVED.filter((x) => x in BEFORE.exports && ['function', 'class', 'variable'].includes(BEFORE.exports[x]))) {
    if (typeof sub[n] === 'undefined') out.push(`aa-submit.ts does not export the value ${n} at run time`);
  }
  const calls = [];
  const record = { kind: 'userop', chain: LANE_CHAIN, userOpHash: '0xaa00', sender: SENDER, owner: OWNER, sentAt: Date.now() };
  // The funnel requires the lane guard's answer: asked through aa.ts before the recorder below lists anything, so the
  // lane is free and nothing is read; the funnel of aa-submit.ts must accept it (one registry of answers).
  const offline = async () => {
    throw new Error('offline');
  };
  let decision = null;
  try {
    decision = await aa.assertAaLaneFree({ chain: LANE_CHAIN, sender: SENDER, key: 0n, node: offline, bundler: offline });
  } catch (e) {
    out.push(`the guard through aa.ts refused a lane on which nothing is recorded: ${e && e.message}`);
  }
  const off = aa.addAaBroadcastRecorder({
    record: async (e) => {
      calls.push(`record ${e.userOpHash}`);
      return 'created';
    },
    forget: async () => undefined,
    settle: async (k) => {
      calls.push(`settle ${k.userOpHash}`);
    },
    pending: async () => [record],
  });
  const heard = [];
  const offSent = aa.addAaOperationSentListener((e) => {
    heard.push(e.userOpHash);
  });
  try {
    const base = { chain: LANE_CHAIN, sender: SENDER, owner: OWNER, bundler: async () => null, kind: 'send', resend: null };
    const answer = await sub.submitWithPendingRecord(base, decision, async (beforeSend) => {
      await beforeSend({ nonce: 7n }, '0xaa00');
      return { userOpHash: '0xAA01', gasEstimateSource: 'pre-checked' };
    }).catch((e) => {
      out.push(`aa-submit.ts's funnel refused the lane decision made through aa.ts: ${e && e.message}`);
      return null;
    });
    if (answer !== null && answer?.accepted !== 'answer') out.push(`the funnel answered ${json(answer)}`);
    if (!calls.includes('record 0xaa00')) out.push(`a recorder registered through aa.ts was not called by aa-submit.ts's funnel (${json(calls)})`);
    if (aa.aaGasStandInUsed('0xaa01') !== true) out.push('the stand-in the funnel remembered is not seen by aa.ts\'s aaGasStandInUsed');
    await aa.settleAaOperationIncluded(LANE_CHAIN, '0xaa01');
    if (!calls.includes('settle 0xaa01')) out.push('settleAaOperationIncluded through aa.ts did not reach the recorder');
    sub.notifyAaOperationSent({ ...base, userOpHash: '0xaa02', sentAt: 1 });
    if (!heard.includes('0xaa02')) out.push('a listener registered through aa.ts did not hear aa-submit.ts\'s notifyAaOperationSent');
    const failing = async () => {
      throw new Error('offline');
    };
    const states = await aa.readPhoneOperationStates({ node: failing, bundler: failing, sender: SENDER }, ['0xAA00']);
    if (states.length !== 1 || states[0].record !== record) out.push(`the guard's reads through aa.ts do not see the recorder's records (${json(states)})`);
    const quote = {};
    const lane = { chain: LANE_CHAIN, sender: SENDER, key: 0n, node: failing, bundler: failing };
    aa.registerAaQuoteLane(quote, lane);
    if (aa.aaQuoteLane(quote) !== lane) out.push('the lane registered beside a quote is not found again');
  } catch (e) {
    out.push(`threw: ${e && e.message}`);
  } finally {
    off();
    offSent();
  }
  return out;
}

console.log('check-aa-split: one instance of the state, loaded under Node');
{
  let aa = null;
  let sub = null;
  try {
    aa = await import('../src/wallet/aa.ts');
    sub = await import('../src/wallet/aa-submit.ts');
  } catch (e) {
    check('aa.ts and aa-submit.ts load under Node', false, String(e && e.message));
  }
  if (aa && sub) {
    const p = await runtimeProblems(aa, sub);
    check('every moved value aa.ts exports is aa-submit.ts\'s own object; a recorder and a listener registered through aa.ts are the ones the funnel, the stand-in memory, settle and the guard\'s reads use; a lane decision made through aa.ts is one the funnel accepts; a quote\'s lane stays aa.ts\'s',
      p.length === 0, p.join('; '));

    const loader = mutantLoader({ root: APP_ROOT, tag: 'aa-split' });
    /** aa.ts loaded with its aa-submit.ts replaced by a mutant copy (both written by the loader). */
    const pairWith = async (pairs) => {
      const m = await loader.mutate(SUB, pairs);
      const url = pathToFileURL(join(loader.dir, `m${loader.count}-aa-submit.ts`)).href;
      const text = readFileSync(join(APP_ROOT, AA), 'utf8');
      const hits = text.split("'./aa-submit.ts'").length - 1;
      const a = await loader.mutate(AA, Array.from({ length: hits }, () => ["'./aa-submit.ts'", `'${url}'`]));
      return { aa: a, sub: m };
    };
    const runtimeMutant = async (label, pairs) => {
      let problems;
      try {
        const pair = await pairWith(pairs);
        problems = await runtimeProblems(pair.aa, pair.sub);
      } catch (e) {
        check(`…mutant could be built: ${label}`, false, String(e && e.message));
        return;
      }
      check(`…mutant caught: ${label}`, problems.length > 0, 'nothing reported');
    };
    await runtimeMutant('the recorder registry kept twice (registration into a second set the funnel never reads)', [
      ['const broadcastRecorders = new Set<AaBroadcastRecorder>();', 'const broadcastRecorders = new Set<AaBroadcastRecorder>();\nconst shadowRecorders = new Set<AaBroadcastRecorder>();'],
      ['  broadcastRecorders.add(recorder);', '  shadowRecorders.add(recorder);'],
    ]);
    await runtimeMutant('the stand-in memory kept twice (aaGasStandInUsed reading a second set)', [
      ['const gasStandInHashes = new Set<string>();', 'const gasStandInHashes = new Set<string>();\nconst shadowHashes = new Set<string>();'],
      ['gasStandInHashes.has(userOpHash.toLowerCase())', 'shadowHashes.has(userOpHash.toLowerCase())'],
    ]);
    await runtimeMutant('the lane decisions kept twice (assertAaLaneFree adding to a second set the funnel never reads)', [
      ['const laneDecisions = new WeakSet<AaLaneDecision>();', 'const laneDecisions = new WeakSet<AaLaneDecision>();\nconst shadowDecisions = new WeakSet<AaLaneDecision>();'],
      ['  laneDecisions.add(decision);', '  shadowDecisions.add(decision);'],
    ]);
    await runtimeMutant('the guard reading its records from a second registry', [
      ['const broadcastRecorders = new Set<AaBroadcastRecorder>();', 'const broadcastRecorders = new Set<AaBroadcastRecorder>();\nconst shadowRecorders = new Set<AaBroadcastRecorder>();'],
      ['  for (const recorder of [...broadcastRecorders]) {\n    if (!recorder.pending) continue;', '  for (const recorder of [...shadowRecorders]) {\n    if (!recorder.pending) continue;'],
    ]);
  }
}

// ---------------------------------------------------------------------------
// 5. No cycle at run time: the order Node evaluates the modules, and the
//    bundle's transform
// ---------------------------------------------------------------------------

console.log('check-aa-split: the order of evaluation under Node, and the bundle\'s transform');
{
  const expected = [...BEFORE.evaluationOrder];
  expected.splice(expected.indexOf(AA), 0, SUB);
  const orderProblems = (overrides) => {
    const now = evaluationOrder(APP_ROOT, AA, overrides);
    return same(now, expected) ? [] : [`order now: ${now.join(', ')}`];
  };
  const o = guarded(() => orderProblems(null));
  check(`Node evaluates the same ${BEFORE.evaluationOrder.length} app files in the same order as before when it loads aa.ts, with aa-submit.ts added just before aa.ts`, o.length === 0, o.join('; '));
  const alone = guarded(() => {
    const files = evaluationOrder(APP_ROOT, SUB);
    return files.includes(AA) ? [`loading aa-submit.ts alone evaluates aa.ts: ${files.join(', ')}`] : [];
  });
  check('loading aa-submit.ts alone under Node does not evaluate aa.ts (no cycle at run time)', alone.length === 0, alone.join('; '));

  const aaText = appSource.text(AA);
  const subText = appSource.text(SUB);
  const firstImport = aaText.indexOf('import {');
  const importLine = /\nimport \{[^}]*\} from '\.\/aa-submit\.ts';\n/.exec(aaText)?.[0];
  if (firstImport < 0 || !importLine) check('…mutant could be built: aa-submit.ts imported first', false, 'the import of aa-submit.ts was not found in aa.ts');
  else {
    const moved = aaText.replace(importLine, '\n');
    const early = `${moved.slice(0, firstImport)}${importLine.slice(1)}${moved.slice(firstImport)}`;
    const r = guarded(() => orderProblems({ [AA]: early }));
    check('…mutant caught: aa.ts importing aa-submit.ts first (aa-submit.ts\'s modules evaluated earlier)', r.length > 0, 'the order did not change');
  }
  {
    const from = "import type { AaClientBundle, AaSendQuote } from './aa.ts';";
    if (!subText.includes(from)) check('…mutant could be built: aa-submit.ts loading aa.ts', false, 'anchor not found');
    else {
      const r = guarded(() => {
        const files = evaluationOrder(APP_ROOT, SUB, { [SUB]: subText.replace(from, "import { type AaClientBundle, type AaSendQuote } from './aa.ts';") });
        return files.includes(AA) ? ['aa.ts evaluated'] : [];
      });
      check('…mutant caught: `import { type … }` from aa.ts, which Node keeps as a load of aa.ts', r.length > 0, 'aa.ts was not evaluated');
    }
  }

  // The bundle: the Babel transform Expo applies to the app's code (babel-preset-expo, called as Metro calls it).
  let transform = null;
  try {
    const require = createRequire(join(APP_ROOT, 'package.json'));
    const babel = require('@babel/core');
    const preset = require.resolve('babel-preset-expo', { paths: [require.resolve('expo/package.json')] });
    transform = (rel, text) => babel.transformSync(text, {
      filename: join(APP_ROOT, rel), babelrc: false, configFile: false, presets: [preset], sourceType: 'module',
      caller: { name: 'metro', bundler: 'metro', platform: 'android' },
    }).code;
  } catch (e) {
    check('the bundle\'s Babel transform (babel-preset-expo) can be loaded', false, String(e && e.message));
  }
  if (transform) {
    const requires = (code) => [...code.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
    const bundleProblems = (sub, aa) => {
      const out = [];
      const subReq = requires(transform(SUB, sub));
      if (subReq.some((r) => /(^|\/)aa\.ts$/.test(r))) out.push(`aa-submit.ts requires ${subReq.join(', ')}`);
      const aaReq = requires(transform(AA, aa)).filter((r) => r.startsWith('.'));
      if (aaReq[aaReq.length - 1] !== './aa-submit.ts') out.push(`aa.ts's relative requires end with ${aaReq.slice(-2).join(', ')}, not ./aa-submit.ts`);
      return out;
    };
    const b = guarded(() => bundleProblems(subText, aaText));
    check('in the bundle\'s transform aa-submit.ts requires nothing from aa.ts, and aa.ts requires aa-submit.ts after every other app module', b.length === 0, b.join('; '));
    const from = 'export function shortUserOpHash(hash: string): string {\n  return';
    if (!subText.includes(from)) check('…mutant could be built: a value taken from aa.ts', false, 'anchor not found');
    else {
      const mutant = `import { aaAccountTypeLabel } from './aa.ts';\n${subText.replace(from, 'export function shortUserOpHash(hash: string): string {\n  void aaAccountTypeLabel;\n  return')}`;
      const r = guarded(() => bundleProblems(mutant, aaText));
      check('…mutant caught: aa-submit.ts using a value of aa.ts (the bundle would require aa.ts)', r.length > 0, 'nothing reported');
    }
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

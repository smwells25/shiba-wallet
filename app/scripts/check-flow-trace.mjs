// Entirely OFFLINE: the suite of flow-trace.mjs, the helper that runs a
// screen under Node with a stand-in React and records what it does.
//
//   1. A small made-up screen (flow-trace-probe.mjs: its two files are texts,
//      under a root folder that does not exist, so no app file is read) run
//      through the helper, rule by rule: state kept per hook in call order; a state set
//      during a render rendered again at once; a set outside a render
//      rendered once, later; effects after the render, only when their
//      dependencies changed, the old cleanup first, a child's before its
//      parent's; a render on a macrotask, after every settled promise; an
//      import without a stand-in refused (and the other refusals of the
//      loader); the naming of state variables; the steps of a scenario and
//      the view recorded after each; React Navigation's hooks (useNavigation
//      and useFocusEffect) and the focus step, on a second made-up screen
//      that takes no props.
//   2. The recorder of the arguments a step passes to its effects.
//   3. The rule that a world keeps confusable values apart, and the worlds of
//      the tables built on the helper (the Swap screen's today).
//   4. Broken copies of flow-trace.mjs, each of which must fail at least one
//      check of 1 to 3 (the battery), with an unchanged copy beside them as
//      the control.
//
// A mutant that cannot be built (its anchor not found exactly once, or a copy
// that does not load) is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-flow-trace.mjs

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import * as REAL from './flow-trace.mjs';
import * as SWAP from './swap-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));

/**
 * The battery: every check of sections 1 to 3 run against the module `ft`,
 * as rows [name, ok, detail]. The real helper must pass every row; each
 * broken copy must fail at least one.
 */
async function battery(ft) {
  const rows = await probeRows(ft);
  const row = (name, ok, detail = '') => rows.push([name, Boolean(ok), detail]);
  const attempt = async (name, fn) => {
    try {
      await fn();
      row(`${name}: the checks ran to the end`, true);
    } catch (e) {
      row(`${name}: the checks ran to the end`, false, `threw: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // 2. The recorder of arguments.
  await attempt('the recorder', async () => {
    const rec = ft.recordArguments();
    const QUOTE = { id: 'quote' };
    const prepare = rec.effect('prepare', { names: ['url', 'owner', 'options'], answer: (url) => `prepared via ${url}` });
    const sign = rec.effect('sign', { names: ['chain', 'expect'], answer: new Error('key unavailable'), sync: true });
    const send = rec.effect('send', { answer: { txid: '0x1' } });
    const a = await prepare('https://node.example', '0xA', { quote: QUOTE, outflows: [{ token: '0xT', amount: 5n }] });
    const b = await prepare('https://other.example', '0xB', {});
    let thrown = null;
    try {
      sign('eip155:1', '0xA');
    } catch (e) {
      thrown = e;
    }
    const rejected = await rec.effect('late', { answer: new Error('late failure') })().then(() => null, (e) => e);
    const sent = await send('0xraw');
    row('recorder: an effect answers with its value, a function of the arguments, or an Error thrown (rejected when asynchronous)',
      a === 'prepared via https://node.example' && b === 'prepared via https://other.example' && thrown?.message === 'key unavailable' &&
        rejected?.message === 'late failure' && sent.txid === '0x1', json([a, b, thrown?.message, rejected?.message, sent]));
    row('recorder: the calls in order, counted per effect',
      json(rec.names()) === json(['prepare', 'prepare', 'sign', 'late', 'send']) && json(rec.log.map((c) => c.call)) === json([0, 1, 0, 0, 0]), json(rec.log));
    row('recorder: an argument by its name, by its position, and in a later call',
      rec.value('prepare', 'owner') === '0xA' && rec.value('prepare', '#1') === '0xA' && rec.value('prepare', 'owner', 1) === '0xB' && rec.value('sign', 'expect') === '0xA' && rec.value('send', '#0') === '0xraw',
      json([rec.value('prepare', 'owner'), rec.value('prepare', '#1'), rec.value('prepare', 'owner', 1)]));
    row('recorder: an option inside an argument by its path, an array item by its index, an object by identity',
      rec.value('prepare', 'options.outflows.0.amount') === 5n && rec.value('prepare', 'options.outflows.0.token') === '0xT' && rec.value('prepare', 'options.quote') === QUOTE,
      json(rec.value('prepare', 'options.outflows')));
    row('recorder: a path through an inherited property (toString, constructor, hasOwnProperty) answers NOT_PASSED, never what the object inherits',
      rec.value('prepare', 'options.toString') === ft.NOT_PASSED && rec.value('prepare', 'options.constructor') === ft.NOT_PASSED &&
        rec.value('prepare', 'options.quote.hasOwnProperty') === ft.NOT_PASSED,
      String(rec.value('prepare', 'options.constructor')));
    row('recorder: a path that names nothing passed answers NOT_PASSED, never undefined',
      rec.value('prepare', 'options.missing') === ft.NOT_PASSED && rec.value('prepare', 'nobody') === ft.NOT_PASSED && rec.value('prepare', 'owner', 2) === ft.NOT_PASSED &&
        rec.value('send', '#1') === ft.NOT_PASSED && rec.value('never', '#0') === ft.NOT_PASSED, '');
    const entries = rec.entries().filter((e) => e.effect === 'prepare' && e.call === 0).map((e) => [e.at, e.value]);
    row('recorder: entries lists every value passed down to the leaves, by position',
      json(entries) === json([['#0', 'https://node.example'], ['#1', '0xA'], ['#2.quote.id', 'quote'], ['#2.outflows.0.token', '0xT'], ['#2.outflows.0.amount', 5n]]), json(entries));
    const ok = rec.problems([{ effect: 'prepare', at: 'owner', value: '0xA' }, { effect: 'prepare', at: 'options.quote', value: QUOTE }, { effect: 'prepare', at: 'url', value: 'https://other.example', call: 1 }]);
    row('recorder: expectations that hold give no problem', ok.length === 0, ok.join('; '));
    const bad = rec.problems([
      { effect: 'prepare', at: 'owner', value: '0xB' },
      { effect: 'prepare', at: 'options.quote', value: { id: 'quote' } },
      { effect: 'prepare', at: 'options.missing', value: undefined },
      { effect: 'prepare', at: 'owner', value: '0xA', call: 2 },
      { effect: 'prepare', at: 'options.outflows.0.amount', value: 5 },
    ]);
    row('recorder: a problem line names the effect, the call, the argument and both values; a missing argument and a missing call are problems even when undefined is expected; 5 is not 5n; an equal copy is not the object passed',
      json(bad) === json([
        'prepare, call 1, owner: expected "0xB", got "0xA"',
        'prepare, call 1, options.quote: expected {"id":"quote"}, got {"id":"quote"}',
        'prepare, call 1, options.missing: expected undefined, but no such argument was passed',
        'prepare, call 3, owner: expected "0xA", but prepare was called 2 time(s)',
        'prepare, call 1, options.outflows.0.amount: expected 5, got 5n',
      ]), json(bad));
    let twice = false;
    try {
      rec.effect('prepare', {});
    } catch {
      twice = true;
    }
    row('recorder: an effect made twice under one name is refused', twice, '');
  });

  // 3. The rule on confusable values.
  await attempt('the confusable rule', async () => {
    const groups = {
      address: { owner: '0xAbC1', prepared: '0xabc2', spender: '0xDEF3' },
      endpoint: { node: 'https://node.example/rpc', session: 'https://bundle.example/rpc' },
      amount: { sold: 25n, balance: 1000n, fee: null },
      chainId: { active: 'eip155:11155111', key: 'eip155:1' },
    };
    row('confusable: a world whose roles are all apart has no problem', ft.confusableProblems(groups).length === 0, json(ft.confusableProblems(groups)));
    let p = ft.confusableProblems({ ...groups, address: { ...groups.address, prepared: '0xABC1' } });
    row('confusable: two addresses equal in another letter case are named', json(p) === json(['the same address for owner and prepared: "0xAbC1"']), json(p));
    p = ft.confusableProblems({ ...groups, endpoint: { node: 'https://node.example/rpc', session: 'https://NODE.example/rpc/' } });
    row('confusable: two endpoints equal but for a trailing "/" and letter case are named', json(p) === json(['the same endpoint for node and session: "https://node.example/rpc"']), json(p));
    p = ft.confusableProblems({ ...groups, amount: { sold: 25n, balance: 25, fee: 1n } });
    row('confusable: two amounts equal as numbers (25n and 25) are named', json(p) === json(['the same amount for sold and balance: 25n']), json(p));
    p = ft.confusableProblems({ ...groups, chainId: { active: 'eip155:1', key: 'eip155:1', other: 'eip155:1' } });
    row('confusable: every equal pair of a kind is named, once each', json(p) === json(['the same chainId for active and key: "eip155:1"', 'the same chainId for active and other: "eip155:1"', 'the same chainId for key and other: "eip155:1"']), json(p));
    p = ft.confusableProblems({ address: { owner: '0xA' }, amount: { owner: '0xA' } });
    row('confusable: values of two different kinds are not compared', p.length === 0, json(p));
    p = ft.confusableProblems({ amount: { sold: { value: 1n } } });
    row('confusable: a role whose value is not a plain value is a problem', json(p) === json(['amount sold is not a plain value: {"value":"1n"}']), json(p));
    const alikeGroups = { address: { owner: '0xA', signer: '0xa', spender: '0xB' } };
    p = ft.confusableProblems(alikeGroups, [['address.signer', 'address.owner', 'the signer is the owner key by design']]);
    row('confusable: a pair listed as alike, with a reason, is not a problem', p.length === 0, json(p));
    p = ft.confusableProblems(alikeGroups, [['address.owner', 'address.spender', 'listed by mistake'], ['address.owner', 'address.signer', '']]);
    row('confusable: a listed pair that differs, and a listed pair with no reason, are problems',
      json(p) === json(['the pair address.owner and address.spender is listed as alike, but their values differ', 'the pair address.owner and address.signer is listed as alike without a reason']), json(p));
    p = ft.confusableProblems({ address: { owner: '0xA', spender: '0xB' } }, [['address.owner', 'address.gone', 'a role that left']]);
    row('confusable: a listed pair naming a role the world does not declare is a problem', json(p) === json(['the pair address.owner and address.gone is listed as alike, but address.gone is not a role of this world']), json(p));
    p = ft.confusableProblems({ address: { owner: '0xA', signer: null } }, [['address.owner', 'address.signer', 'the signer is the owner key by design']]);
    row('confusable: a listed pair with a role absent from this world (null) is not compared', p.length === 0, json(p));
    const table = { defaults: { url: 'https://node.example/rpc' }, confusables: (w) => ({ endpoint: { node: w.url, session: w.session } }) };
    p = ft.scenarioConfusableProblems(table, {
      apart: { world: { session: 'https://bundle.example' }, steps: [] },
      'same at start': { world: { session: 'https://node.example/rpc' }, steps: [] },
      'same after a step': { steps: [{ press: 'x' }, { world: { session: 'https://node.example/rpc/' } }] },
    });
    row("confusable over a table's scenarios: each world checked at its start and after each step that changes it, named by scenario and step",
      json(p) === json(['same at start, at its start: the same endpoint for node and session: "https://node.example/rpc"', 'same after a step, after step 2: the same endpoint for node and session: "https://node.example/rpc"']), json(p));
    p = ft.scenarioConfusableProblems({ defaults: { a: '0x1' }, confusables: (w) => ({ address: { one: w.a, two: '0x1' } }) }, { s1: { steps: [] }, s2: { steps: [] } });
    row("confusable over a table's scenarios: a problem of the defaults is named once, for every scenario", json(p) === json(['every scenario: the same address for one and two: "0x1"']), json(p));
  });
  await attempt("the tables' worlds", async () => {
    const p = ft.scenarioConfusableProblems(SWAP.SWAP_WORLD_RULE, SWAP.scenarios());
    row("the Swap screen's world keeps apart its addresses, endpoints, amounts and chain ids, in every scenario", p.length === 0, p.join('; '));
  });
  return rows;
}

// ---------------------------------------------------------------------------
// 1 to 3 on the real helper
// ---------------------------------------------------------------------------

console.log('check-flow-trace: 1 to 3, the stand-in React, the loader, the recorder of arguments and the rule on confusable values, on flow-trace.mjs');
const REAL_ROWS = await battery(REAL);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

// ---------------------------------------------------------------------------
// 4. Broken copies of flow-trace.mjs
// ---------------------------------------------------------------------------

console.log('\ncheck-flow-trace: 4. broken copies of flow-trace.mjs (each must fail at least one check of 1 to 3)');
const HELPER = 'flow-trace.mjs';
const HELPER_TEXT = readFileSync(join(HERE, HELPER), 'utf8');
const MUTANTS = [
  // The stand-in React.
  ['state per hook in call order: the hook cursor not reset at each render', '      inst.cursor = 0;\n      inst.pendingEffects = [];\n', '      inst.pendingEffects = [];\n'],
  ['state per hook in call order: after the first render every hook reads the next slot', '      inst.cursor = 0;\n      inst.pendingEffects = [];\n', '      inst.cursor = inst.hooks.length > 0 ? 1 : 0;\n      inst.pendingEffects = [];\n'],
  ['effects run during the render instead of after it', 'if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) inst.pendingEffects.push(() => {', 'if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) ((f) => f())(() => {'],
  ["the parent's effects before its children's", 'for (const run of [...childEffects, ...root.pendingEffects]) run();', 'for (const run of [...root.pendingEffects, ...childEffects]) run();'],
  ['the old cleanup after the new effect', "        if (typeof slot.cleanup === 'function') slot.cleanup();\n        slot.cleanup = fn();\n", "        const old = slot.cleanup;\n        slot.cleanup = fn();\n        if (typeof old === 'function') old();\n"],
  ['the old cleanup never run', "        if (typeof slot.cleanup === 'function') slot.cleanup();\n", ''],
  ['effects run after every render, their dependencies ignored', 'if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) inst.pendingEffects.push(', 'if (true) inst.pendingEffects.push('],
  ['a render on a microtask instead of a macrotask', '      setImmediate(() => {\n        scheduled = false;\n', '      queueMicrotask(() => {\n        scheduled = false;\n'],
  ['a state set during a render asks for a later render instead of rendering again at once', '    if (env.React.isRendering(inst)) {\n      inst.renderAgain = true;\n      return;\n    }\n', ''],
  ['a state set during a render is not rendered again', '      if (!inst.renderAgain) return out;\n', '      return out;\n'],
  ['useMemo computed again at every render', 'if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: make(), ran: true });', 'Object.assign(slot, { deps, value: make(), ran: true });'],
  ['useCallback gives a new function at every render', 'if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: fn, ran: true });', 'Object.assign(slot, { deps, value: fn, ran: true });'],
  ['a function given as the initial state is not called', "value: typeof initial === 'function' ? initial() : initial", 'value: initial'],
  // The loader, the naming and the runner.
  ['an import without a stand-in accepted at load', 'if (!mod) throw new Error(`no stand-in for the module ${key} (imported by ${rel})`);', 'if (!mod) continue;'],
  ['a name the stand-in lacks accepted', 'for (const name of imp.names) if (!(name in mod)) throw', 'for (const name of imp.names) if (false) throw'],
  ["a file of the screen's folder taken for a stand-in", '(table.screenFolder !== null && rel.startsWith(table.screenFolder))', 'false'],
  ['a state variable named after its setter', 'edits.push([n.initializer.getStart(sf), n.initializer.getEnd(), first.name.text]);', 'edits.push([n.initializer.getStart(sf), n.initializer.getEnd(), second.name.getText(sf)]);'],
  ['a set recorded with the value before the set', "      set(next);\n      world.trace.push(['set', name, shown(slot.value)]);\n", "      world.trace.push(['set', name, shown(slot.value)]);\n      set(next);\n"],
  ["the scenario's route not handed to the screen", 'const props = scenario.route === undefined ? { navigation } : { navigation, route: scenario.route };', 'const props = { navigation };'],
  ['navigation.goBack not recorded', "goBack: () => world.trace.push(['call', 'navigation.goBack', []]),", 'goBack: () => {},'],
  ['a closed screen whose cleanups do not run', "            const cleanup = slot.cleanup;\n            slot.cleanup = undefined;\n            cleanup();\n", "            slot.cleanup = undefined;\n"],
  ['a closed screen still rendered', '      if (!open) return;\n      env.countRender();', '      env.countRender();'],
  ['a render that throws on a later task swallowed', '        } catch (e) {\n          env.renderFailed(e);\n        }\n      });', '        } catch {\n          // swallowed\n        }\n      });'],
  ['a scenario not ended by a render that threw', "      await settle();\n      if (renderStopped()) return world.trace;\n      view(before);", '      await settle();\n      view(before);'],
  ['a closed screen not closed (the step only recorded)', "          world.trace.push(['unmount']);\n          env.unmount();\n", "          world.trace.push(['unmount']);\n"],
  ['a disabled button pressed', "          if (b.props.disabled) world.trace.push(['disabled', step.press]);\n          else b.props.onPress();\n", '          b.props.onPress();\n'],
  ["a context's new value renders nothing", 'env.requestRender = () => stateChanged({});', 'env.requestRender = () => {};'],
  ['the renders of a step not counted', '        renders: env.renders() - rendersBefore,\n', '        renders: 1,\n'],
  ['children kept by their name only, not by their place', 'const key = `${path}/${node.type.name}`;', 'const key = node.type.name;'],
  ['a title, id or label found twice is acted on', 'if (list.length !== 1) throw', 'if (list.length < 1) throw'],
  ["the scenario's world laid under the table's defaults", '    ...structuredClone(defaults ?? {}),\n    ...structuredClone(scenarioWorld ?? {}),\n', '    ...structuredClone(scenarioWorld ?? {}),\n    ...structuredClone(defaults ?? {}),\n'],
  ["the world's defaults left out", '    ...structuredClone(defaults ?? {}),\n', ''],
  ['a failure set by the world ignored', '      if (f) return new Error(', '      if (false) return new Error('],
  // React Navigation's hooks and the focus step.
  ['useFocusEffect: the effect not run when the screen mounts focused', '        if (navigation.isFocused()) {\n          cleanup = callback();\n          isFocused = true;\n        }\n', ''],
  ['useFocusEffect: a blur does not run the cleanup', '          if (cleanup !== undefined) cleanup();\n          cleanup = undefined;\n', '          cleanup = undefined;\n'],
  ['useFocusEffect: a focus after a blur does not run the effect again', '          cleanup = callback();\n          isFocused = true;\n        });', '          isFocused = true;\n        });'],
  ["useFocusEffect: the effect's identity ignored (an effect of the navigation only)", '      }, [effect, navigation]);', '      }, [navigation]);'],
  ["useFocusEffect: its own cleanup does not run the effect's cleanup", '        return () => {\n          if (cleanup !== undefined) cleanup();\n          unsubscribeFocus();', '        return () => {\n          unsubscribeFocus();'],
  ['useNavigation gives another object than the navigation prop', 'useNavigation: () => env.navigation,', 'useNavigation: () => ({ ...env.navigation }),'],
  ['a focus step that does not change the focus', '          focused = step.focus;\n', ''],
  ['a focus step that calls no listener', "          for (const fn of [...listeners[step.focus ? 'focus' : 'blur']]) fn();\n", ''],
  ['a focus step that changes nothing accepted', "          if (focused === step.focus) throw new Error(`the screen is already ${focused ? 'focused' : 'left'}`);\n", ''],
  ['a focus or blur listener never removed', 'return () => listeners[event].delete(fn);', 'return () => {};'],
  // The recorder of arguments.
  ['recorder: arguments named from the second position', 'const i = (namesOf.get(effect) ?? []).indexOf(head);', 'const i = (namesOf.get(effect) ?? []).indexOf(head) + 1;'],
  ['recorder: calls counted across effects', 'const call = counts.get(name) ?? 0;', 'const call = log.length;'],
  ['recorder: an inherited property read as an option', '!Object.hasOwn(v, k)) return NOT_PASSED;', '!(k in v)) return NOT_PASSED;'],
  ['recorder: a missing option answered as undefined', "if (v === NOT_PASSED || v === null || typeof v !== 'object' || !Object.hasOwn(v, k)) return NOT_PASSED;", "if (v === NOT_PASSED || v === null || typeof v !== 'object') return undefined;"],
  ['recorder: values compared loosely', 'else if (!Object.is(got, value))', 'else if (got != value)'],
  ['recorder: an Error answer returned instead of thrown', '        if (answer instanceof Error) throw answer;\n', ''],
  ['recorder: entries stop at the arguments', '        if ((isPlainObject(v) || Array.isArray(v)) && !seen.has(v)) {', '        if (false) {'],
  // The rule on confusable values.
  ['confusable: addresses compared in their letter case', 'address: (v) => String(v).toLowerCase(),', 'address: (v) => String(v),'],
  ['confusable: endpoints compared with their trailing "/"', "endpoint: (v) => String(v).toLowerCase().replace(/\\/+$/, ''),", 'endpoint: (v) => String(v),'],
  ['confusable: only neighbouring roles compared', 'for (let j = i + 1; j < present.length; j += 1) {', 'for (let j = i + 1; j < Math.min(i + 2, present.length); j += 1) {'],
  ['confusable: a listed pair accepted in one order only', " || (a === `${kind}.${rb}` && b === `${kind}.${ra}`));", ');'],
  ['confusable: a stale alike pair not reported', "    else if (declared.get(a) !== declared.get(b)) out.push(`the pair ${a} and ${b} is listed as alike, but their values differ`);\n", ''],
  ['confusable: a listed pair compared when one of its roles is absent', '    else if (!declared.has(a) || !declared.has(b)) continue;\n', ''],
  ['confusable: a step that changes the world not checked', "      points.push([`after step ${i + 1}`, structuredClone(world)]);\n", ''],
];
const flowMutants = mutantLoader({ root: HERE, tag: 'flow-trace' });
/** Runs the battery on a copy of the helper with [from, to] applied; returns the failing rows, or a row saying why the copy was not built. */
async function batteryOnCopy(pairs) {
  let mod;
  try {
    mod = await flowMutants.mutate(HELPER, pairs);
  } catch (e) {
    return [[`the copy was not built: ${e instanceof Error ? e.message : String(e)}`, false, 'not built']];
  }
  const timeout = new Promise((r) => setTimeout(() => r([['the battery did not finish within 60 seconds', false, 'timeout']]), 60000));
  const rows = await Promise.race([battery(mod).catch((e) => [[`the battery threw: ${e.message}`, false, 'threw']]), timeout]);
  return rows.filter(([, ok]) => !ok);
}
/** The names of the rows that hold on the real helper: a broken copy is caught only by one of these. */
const HOLDING = new Set(REAL_ROWS.filter(([, ok]) => ok).map(([n]) => n));
{
  const control = await batteryOnCopy([]);
  check('an unchanged copy of the helper beside the broken ones passes every check of the battery', control.length === 0, control.map(([n]) => n).join('; '));
}
let caught = 0;
for (const [label, from, to] of MUTANTS) {
  const occurrences = HELPER_TEXT.split(from).length - 1;
  if (occurrences !== 1) {
    check(`MUTANT (${label}) is caught: not built, its anchor occurs ${occurrences} times in ${HELPER}`, false, from.slice(0, 120));
    continue;
  }
  const all = await batteryOnCopy([[from, to]]);
  const notBuilt = all.find(([, , d]) => d === 'not built');
  const failures = all.filter(([n, , d]) => HOLDING.has(n) || d === 'timeout' || d === 'threw');
  if (notBuilt) {
    check(`MUTANT (${label}) is caught`, false, notBuilt[0]);
    continue;
  }
  if (failures.length > 0) caught += 1;
  check(`MUTANT (${label}) is caught`, failures.length > 0, failures.length > 0 ? '' : 'every check of the battery held');
  if (failures.length > 0) console.log(`         by: ${failures[0][0]}`);
}
check(`all ${MUTANTS.length} broken copies were caught`, caught === MUTANTS.length, `${caught} caught`);

console.log(`\ncheck-flow-trace: ${passed} passed, ${failed} failed (${MUTANTS.length} mutants)`);
process.exit(failed === 0 ? 0 : 1);

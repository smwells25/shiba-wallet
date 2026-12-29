// A helper for check-flow-trace.mjs and check-swap-flow.mjs (not a suite):
// a small made-up screen run through flow-trace.mjs, and the checks of the
// helper's stand-in React and loader that it makes possible, as rows.
//
// The screen's two files are texts here, under a root folder that does not
// exist, so no app file is read. probeRows(ft) runs the checks against the
// module `ft` (the real flow-trace.mjs, or a broken copy of it) and returns
// them as [name, ok, detail]; it never throws (a check that throws is a
// failing row). The rules, one by one: state kept per hook in call order; a
// state set during a render rendered again at once; a set outside a render
// rendered once, later; effects after the render, only when their
// dependencies changed, the old cleanup first, a child's before its parent's;
// a render on a macrotask, after every settled promise; an import without a
// stand-in refused (and the loader's other refusals); the naming of state
// variables; the steps of a scenario and the view recorded after each; a
// scenario's route handed to the screen; navigation.goBack recorded; a
// screen closed (every cleanup run, nothing rendered after, a later set still
// recorded); a render that throws on a later task ending the scenario with an
// error event; and, on a second made-up screen that takes no props, React
// Navigation's hooks (useNavigation, useFocusEffect) and the focus step.
//
// check-flow-trace.mjs runs these rows with its own and plants broken copies
// of the helper; check-swap-flow.mjs runs them before it holds the Swap
// screen to its record, which rests on these rules.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));

// ---------------------------------------------------------------------------
// The made-up screen
// ---------------------------------------------------------------------------

/** A root folder that does not exist: every file of the probe is a text below. */
const PROBE_ROOT = join(HERE, 'fixtures', 'flow-trace-probe-no-such-folder');
const SCREEN = 'src/screens/ProbeScreen.tsx';
const CHILD = 'src/screens/probe/Child.tsx';
const SCREEN_TEXT = `import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Button, TextField } from '../components';
import { ask, log } from '../probe-effects';
import { Child, Counter } from './probe/Child';

export function ProbeScreen({ navigation, route }) {
  const [first, setFirst] = useState('a');
  const renders = useRef(0);
  const [second, setSecond] = useState(() => 'b');
  const [count, setCount] = useState(0);
  const [dep, setDep] = useState(1);
  const [other, setOther] = useState(0);
  renders.current += 1;
  log('render', first, second, count, dep, other, renders.current);
  if (other === 99) throw new Error('broken render');
  if (count === 1) setCount(2);
  useEffect(() => {
    log('effect', dep);
    return () => log('cleanup', dep);
  }, [dep]);
  useEffect(() => {
    log('every render');
  });
  const tenfold = useMemo(() => {
    log('memo', dep);
    return dep * 10;
  }, [dep]);
  const onDep = useCallback(() => dep, [dep]);
  return (
    <View>
      <Text accessibilityRole="header">{\`first \${first}\`}</Text>
      <Text accessibilityRole="header">{\`second \${second}\`}</Text>
      <Text accessibilityRole="header">{\`count \${count}\`}</Text>
      <Text>{\`tenfold \${tenfold} other \${other}\`}</Text>
      <Text>{\`route \${route === undefined ? 'none' : route.params.from}\`}</Text>
      <Child dep={dep} onDep={onDep} />
      <Counter label="left" />
      <Counter label="right" />
      <Button title="Set second" onPress={() => setSecond('B')} />
      <Button title="Count" onPress={() => setCount(1)} />
      <Button title="Dep" onPress={() => setDep((d) => d + 1)} />
      <Button title="Two sets" onPress={() => { setFirst('x'); setOther(1); }} />
      <Button title="Microtask" onPress={async () => { setFirst('m'); await Promise.resolve(); setOther(2); }} />
      <Button title="Macrotask" onPress={async () => { setFirst('t'); await new Promise((r) => setImmediate(r)); setOther(3); }} />
      <Button title="Ask" onPress={async () => { try { setOther(await ask(first)); } catch (e) { setOther(-1); } }} />
      <Button title="Break" onPress={async () => { await new Promise((r) => setImmediate(r)); setOther(99); }} />
      <Button title="Lose" onPress={() => { void Promise.reject(new Error('lost')); }} />
      <Button title="Back" onPress={() => navigation.goBack()} />
      <Button title="Disabled" disabled onPress={() => log('pressed while disabled')} />
      <Button title="Twin" onPress={() => log('twin pressed', 1)} />
      <Button title="Twin" onPress={() => log('twin pressed', 2)} />
      <TextField field={{ id: 'name' }} onChangeText={(text) => setFirst(text)} />
      <TextField field={{ id: 'twin' }} onChangeText={(text) => log('twin typed', 1, text)} />
      <TextField field={{ id: 'twin' }} onChangeText={(text) => log('twin typed', 2, text)} />
      <Switch accessibilityLabel="Toggle" onValueChange={(on) => setOther(on ? 1 : 0)} />
      <Switch accessibilityLabel="Twin" onValueChange={(on) => log('twin turned', 1, on)} />
      <Switch accessibilityLabel="Twin" onValueChange={(on) => log('twin turned', 2, on)} />
    </View>
  );
}
`;
const CHILD_TEXT = `import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { log, note } from '../../probe-effects';

export function Child({ dep, onDep }) {
  const [own] = useState('child');
  useEffect(() => {
    log('child effect', dep, onDep());
  }, [dep, onDep]);
  return <Text accessibilityRole="header">{\`\${own} \${dep}\`}</Text>;
}

/** Drawn at two places by the screen: each place keeps its own state and effects. */
export function Counter({ label }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    note('counter effect', label, n);
  }, [label, n]);
  return (
    <View>
      <Text>{\`\${label} \${n}\`}</Text>
      <Switch accessibilityLabel={\`Bump \${label}\`} onValueChange={() => setN(n + 1)} />
    </View>
  );
}
`;
/** A second made-up screen that takes no props and reaches its navigation through React Navigation's hooks. */
const HOOKED = 'src/screens/HookedProbeScreen.tsx';
const HOOKED_TEXT = `import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Button } from '../components';
import { seen } from '../probe-effects';

export function HookedProbeScreen(props) {
  const navigation = useNavigation();
  const [dep, setDep] = useState(1);
  useFocusEffect(
    useCallback(() => {
      seen('focus effect', dep);
      return () => seen('focus cleanup', dep);
    }, [dep]),
  );
  return (
    <View>
      <Text accessibilityRole="header">{\`dep \${dep}\`}</Text>
      <Button title="Dep" onPress={() => setDep((d) => d + 1)} />
      <Button title="Same navigation" onPress={() => seen('same navigation', navigation === props.navigation)} />
      <Button title="Back" onPress={() => navigation.goBack()} />
    </View>
  );
}
`;
/** A module of the app that the probe has no stand-in for (it resolves, so the refusal is about the stand-in). */
const VAULT = 'src/wallet/storage.ts';

/** The probe's table on the module `ft` (the real helper or a broken copy). */
function probeTable(ft, extra = {}) {
  return {
    appRoot: PROBE_ROOT,
    screenFile: SCREEN,
    screenFolder: 'src/screens/probe/',
    component: 'ProbeScreen',
    defaults: { mood: 'calm' },
    files: { [SCREEN]: SCREEN_TEXT, [CHILD]: CHILD_TEXT, [VAULT]: 'export const readPhrase = () => null;\n' },
    makeStandIns(world, env) {
      const { push, sync, async_ } = ft.standInKit(world);
      env.changeWallet = (changes) => {
        push(['wallet', ft.shown(changes)]);
        env.requestRender();
      };
      return {
        react: env.React.react,
        'react/jsx-runtime': env.React.jsxRuntime,
        'react-native': { Switch: 'Switch', Text: 'Text', View: 'View' },
        'src/components.ts': { Button: 'Button', TextField: 'TextField' },
        'src/probe-effects.ts': { log: sync('log'), note: sync('note'), seen: sync('seen'), ask: async_('ask', () => (world.mood === 'calm' ? 7 : -7)) },
        '@react-navigation/native': ft.navigationHooks(env),
      };
    },
    ...extra,
  };
}
/** The table of the made-up screen that uses React Navigation's hooks. */
const hookedTable = (ft) => ({ ...probeTable(ft), screenFile: HOOKED, screenFolder: null, component: 'HookedProbeScreen', files: { [HOOKED]: HOOKED_TEXT } });
// The probe's stand-ins are keyed by the paths its relative imports resolve to; those files exist only as texts.
const PROBE_MODULE_TEXTS = { 'src/components.ts': 'export {};\n', 'src/probe-effects.ts': 'export {};\n' };
const withModules = (table) => ({ ...table, files: { ...table.files, ...PROBE_MODULE_TEXTS } });

/** The events of a trace of one kind ('call', 'set', 'view', ...). */
const kind = (trace, k) => trace.filter((e) => e[0] === k);
/** The calls of the stand-in log, as their arguments. */
const logs = (trace) => trace.filter((e) => e[0] === 'call' && e[1] === 'log').map((e) => e[2]);
/** The events after the last ['press'|'type'|'toggle'|'wallet'] event, the last step's own. */
const lastStep = (trace) => {
  let at = -1;
  trace.forEach((e, i) => {
    if (['press', 'type', 'toggle', 'wallet', 'disabled'].includes(e[0])) at = i;
  });
  return trace.slice(at);
};
const views = (trace) => kind(trace, 'view').map((e) => e[1]);

/**
 * The checks of the stand-in React and the loader of flow-trace.mjs, run
 * against the module `ft`, as rows [name, ok, detail].
 */
export async function probeRows(ft) {
  const rows = [];
  const row = (name, ok, detail = '') => rows.push([name, Boolean(ok), detail]);
  const attempt = async (name, fn) => {
    try {
      await fn();
      row(`${name}: the checks ran to the end`, true);
    } catch (e) {
      row(`${name}: the checks ran to the end`, false, `threw: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  let probe;
  try {
    probe = ft.flowTrace(withModules(probeTable(ft)));
    row("flowTrace accepts the probe's table", true);
  } catch (e) {
    row("flowTrace accepts the probe's table", false, `threw: ${e instanceof Error ? e.message : String(e)}`);
    return rows;
  }
  const run = (steps, world, overlay = null, onView = null) => probe.runScenario({ world, steps }, { overlay, onView });

  // 1. The stand-in React and the loader.
  await attempt('the mount', async () => {
    const t = await run([]);
    row('mount: one render, the state at its initial values (a function initial value called)',
      json(logs(t)[0]) === json(['render', 'a', 'b', 0, 1, 0, 1]) && json(views(t)[0]?.headers) === json(['first a', 'second b', 'count 0', 'child 1']) && views(t)[0]?.renders === 1,
      json(t));
    row("mount: effects after the render, the child's before its parent's, the parent's in call order",
      json(logs(t).map((l) => l[0])) === json(['render', 'memo', 'child effect', 'effect', 'every render']), json(logs(t)));
    row('mount: the view names the headers and the buttons, a disabled one marked',
      json(views(t)[0]?.buttons) === json(['Set second', 'Count', 'Dep', 'Two sets', 'Microtask', 'Macrotask', 'Ask', 'Break', 'Lose', 'Back', 'Disabled (disabled)', 'Twin', 'Twin']), json(views(t)[0]));
    row('the probe reads no file: its root folder does not exist', !existsSync(PROBE_ROOT), PROBE_ROOT);
    row("mount: the screen's own files compiled, the screen first, its folder's file next",
      json(probe.screenFilesLoaded()) === json([SCREEN, CHILD]), json(probe.screenFilesLoaded()));
  });
  await attempt('state per hook', async () => {
    const t = await run([{ press: 'Set second' }]);
    const step = lastStep(t);
    row('state is kept per hook in call order: a set of the second state changes that one only, in the next render',
      json(kind(step, 'set')) === json([['set', 'second', 'B']]) && json(logs(step)[0]) === json(['render', 'a', 'B', 0, 1, 0, 2]) &&
        json(views(step)[0]?.headers) === json(['first a', 'second B', 'count 0', 'child 1']),
      json(step));
    const sets = kind(await run([{ press: 'Dep' }, { press: 'Dep' }]), 'set');
    row('a set is recorded by its state variable with the value after the set; a function given to a set is applied',
      json(sets) === json([['set', 'dep', 2], ['set', 'dep', 3]]), json(sets));
  });
  await attempt('a set during a render', async () => {
    const t = await run([{ press: 'Count' }]);
    const step = lastStep(t);
    row('a set during a render renders the component again at once: one render of the step, two calls of the function',
      json(logs(step).filter((l) => l[0] === 'render').map((l) => l.slice(0, 4))) === json([['render', 'a', 'b', 1], ['render', 'a', 'b', 2]]) &&
        json(kind(step, 'set')) === json([['set', 'count', 1], ['set', 'count', 2]]) && views(step)[0]?.renders === 1 &&
        views(step)[0]?.headers[2] === 'count 2',
      json(step));
  });
  await attempt('sets outside a render', async () => {
    let step = lastStep(await run([{ press: 'Two sets' }]));
    row('two sets in one handler: both recorded before one render, later',
      json(step.map((e) => (e[0] === 'call' ? e[2][0] : e[0]))) === json(['press', 'set', 'set', 'render', 'every render', 'view']) && views(step)[0]?.renders === 1,
      json(step));
    step = lastStep(await run([{ press: 'Microtask' }]));
    row('a render on a macrotask: a set after an await of a settled promise lands in the same render',
      json(kind(step, 'set')) === json([['set', 'first', 'm'], ['set', 'other', 2]]) && logs(step).filter((l) => l[0] === 'render').length === 1 && views(step)[0]?.renders === 1,
      json(step));
    step = lastStep(await run([{ press: 'Macrotask' }]));
    row('a render on a macrotask: a set after a task is another render, between the two sets',
      json(step.map((e) => (e[0] === 'call' ? e[2][0] : e[0]))) === json(['press', 'set', 'render', 'every render', 'set', 'render', 'every render', 'view']) && views(step)[0]?.renders === 2,
      json(step));
  });
  await attempt('effects and their dependencies', async () => {
    let step = lastStep(await run([{ press: 'Dep' }]));
    row("a dependency changed: the render, then the child's effect, then the old cleanup before the new effect",
      json(logs(step).map((l) => l.slice(0, 2))) === json([['render', 'a'], ['memo', 2], ['child effect', 2], ['cleanup', 1], ['effect', 2], ['every render']]),
      json(logs(step)));
    step = lastStep(await run([{ press: 'Set second' }]));
    row('no dependency changed: no cleanup, no effect with dependencies, no memo computed again (an effect without dependencies runs)',
      json(logs(step).map((l) => l[0])) === json(['render', 'every render']), json(logs(step)));
    row("the child's effect sees the memo's callback as the same function while its dependency holds",
      json(logs(lastStep(await run([{ press: 'Dep' }]))).find((l) => l[0] === 'child effect')) === json(['child effect', 2, 2]), '');
  });
  await attempt('hooks per place', async () => {
    const notes = (trace) => trace.filter((e) => e[0] === 'call' && e[1] === 'note').map((e) => e[2]);
    const shownTexts = [];
    const t = await run([{ toggle: 'Bump left', value: true }, { toggle: 'Bump right', value: true }, { toggle: 'Bump left', value: true }], undefined, null,
      (els) => shownTexts.push(els.filter((e) => e.type === 'Text' && /^(left|right) /.test(ft.textOf(e))).map((e) => ft.textOf(e))));
    row('one component at two places keeps state per place: a set at one place changes that place only',
      json(shownTexts) === json([['left 0', 'right 0'], ['left 1', 'right 0'], ['left 1', 'right 1'], ['left 2', 'right 1']]) &&
        json(kind(t, 'set')) === json([['set', 'n', 1], ['set', 'n', 1], ['set', 'n', 2]]),
      json(shownTexts));
    row('one component at two places keeps effects per place: each runs on its own mount and on its own change only',
      json(notes(t)) === json([['counter effect', 'left', 0], ['counter effect', 'right', 0], ['counter effect', 'left', 1], ['counter effect', 'right', 1], ['counter effect', 'left', 2]]),
      json(notes(t)));
  });
  await attempt('the steps', async () => {
    let t = await run([{ type: 'name', text: 'zed' }, { toggle: 'Toggle', value: true }]);
    row('a step types into a field by its id and turns a switch by its label, each recorded',
      json(t.filter((e) => ['type', 'toggle', 'set'].includes(e[0]))) === json([['type', 'name', 'zed'], ['set', 'first', 'zed'], ['toggle', 'Toggle', true], ['set', 'other', 1]]), json(t));
    t = await run([{ press: 'Disabled' }]);
    row('a disabled button is not pressed: the step is recorded as disabled and its handler never runs',
      json(lastStep(t)[0]) === json(['disabled', 'Disabled']) && !logs(t).some((l) => l[0] === 'pressed while disabled') && views(lastStep(t))[0]?.renders === 0, json(lastStep(t)));
    t = await run([{ press: 'No such button' }, { press: 'Dep' }]);
    row('a missing button ends the scenario with an error event, never a pass',
      json(t.at(-1)) === json(['error', 'the button "No such button": 0 found']) && !t.some((e) => e[0] === 'set'), json(t.slice(-2)));
    const twins = [
      ['a button title that two buttons carry', { press: 'Twin' }, 'the button "Twin": 2 found', 'twin pressed'],
      ['a field id that two fields carry', { type: 'twin', text: 'x' }, 'the field "twin": 2 found', 'twin typed'],
      ['a switch label that two switches carry', { toggle: 'Twin', value: true }, 'the switch "Twin": 2 found', 'twin turned'],
    ];
    for (const [what, step, error, handler] of twins) {
      t = await run([step, { press: 'Dep' }]);
      row(`${what} ends the scenario with the named error, and nothing is pressed, typed or turned`,
        json(t.at(-1)) === json(['error', error]) && !logs(t).some((l) => l[0] === handler) && !t.some((e) => e[0] === 'set'), json(t.slice(-2)));
    }
    t = await run([{ jump: true }]);
    row('a step of no known kind ends the scenario with an error event', t.at(-1)?.[0] === 'error' && /no known kind/.test(t.at(-1)?.[1]), json(t.at(-1)));
    t = await run([{ press: 'Ask' }, { world: { fails: { ask: ['ask failed'] } } }, { press: 'Ask' }], { returns: { ask: [5] } });
    row("the world answers the stand-ins (a scenario's answer, then a failure set by a step) and the calls are recorded with their arguments",
      json(t.filter((e) => e[0] === 'set' || (e[0] === 'call' && e[1] === 'ask'))) === json([['call', 'ask', ['a']], ['set', 'other', 5], ['call', 'ask', ['a']], ['set', 'other', -1]]), json(t));
    t = await run([{ press: 'Ask' }]);
    row("a scenario's world starts from the table's defaults (the stand-in answers from them when the scenario gives no answer)",
      json(kind(t, 'set')) === json([['set', 'other', 7]]), json(kind(t, 'set')));
    t = await run([{ press: 'Ask' }], { mood: 'stormy' });
    row("a scenario's own value wins over the table's default of the same name",
      json(kind(t, 'set')) === json([['set', 'other', -7]]), json(kind(t, 'set')));
    t = await run([{ wallet: { activeAccount: null } }]);
    row("a change of the wallet's context is recorded and renders the screen again",
      json(lastStep(t)[0]) === json(['wallet', { activeAccount: null }]) && views(lastStep(t))[0]?.renders === 1, json(lastStep(t)));
    const noWallet = ft.flowTrace(withModules(probeTable(ft, { makeStandIns: (world, env) => { const m = probeTable(ft).makeStandIns(world, env); delete env.changeWallet; return m; } })));
    t = await noWallet.runScenario({ steps: [{ wallet: {} }] });
    row("a change of the wallet's context on a table with no wallet is an error event", t.at(-1)?.[0] === 'error' && /no wallet context/.test(t.at(-1)?.[1]), json(t.at(-1)));
    t = await run([{ press: 'Lose' }]);
    row('a rejection nobody handles is recorded in the trace', t.some((e) => json(e) === json(['unhandled rejection', 'lost'])), json(lastStep(t)));
    const routeShown = async (scenario) => {
      let shownText = null;
      await probe.runScenario(scenario, { onView: (els) => { shownText = els.filter((e) => e.type === 'Text' && /^route /.test(ft.textOf(e))).map((e) => ft.textOf(e)); } });
      return json(shownText);
    };
    const withRoute = await routeShown({ route: { params: { from: 'the list' } }, steps: [] });
    const withoutRoute = await routeShown({ steps: [] });
    row("a scenario's route is handed to the screen as its route prop; a scenario without one gives the screen no route",
      withRoute === json(['route the list']) && withoutRoute === json(['route none']), `${withRoute} ${withoutRoute}`);
    t = await run([{ press: 'Back' }]);
    row('navigation.goBack is recorded as a call when the screen calls it',
      json(lastStep(t).filter((e) => e[0] === 'call' && e[1].startsWith('navigation.'))) === json([['call', 'navigation.goBack', []]]), json(lastStep(t)));
    t = await run([{ unmount: true }, { press: 'Dep' }]);
    const closedAt = t.findIndex((e) => e[0] === 'unmount');
    const afterClose = closedAt < 0 ? [] : t.slice(closedAt);
    row("a step closes the screen: recorded, every effect's cleanup run once, nothing rendered after it, and a set made after it still recorded",
      closedAt > 0 && json(logs(afterClose)) === json([['cleanup', 1]]) && json(kind(afterClose, 'set')) === json([['set', 'dep', 2]]) &&
        views(afterClose).every((v) => v.renders === 0) && views(afterClose).length === 2,
      json(afterClose));
    t = await run([{ press: 'Break' }, { press: 'Count' }]);
    row("a render that throws on a later task ends the scenario with an error event; the steps after it are not done",
      json(t.at(-1)) === json(['error', 'render: broken render']) && !t.some((e) => json(e) === json(['press', 'Count'])), json(t.slice(-3)));
    let last = [];
    await run([], undefined, null, (els) => { last = els; });
    row('onView is given every element of the rendered tree, the made-up child expanded into its Text',
      last.some((e) => e.type === 'Text' && ft.textOf(e) === 'child 1') && last.some((e) => e.type === 'Button' && e.props.title === 'Count'), String(last.length));
  });
  await attempt("React Navigation's hooks", async () => {
    const hooked = ft.flowTrace(withModules(hookedTable(ft)));
    const runHooked = (steps) => hooked.runScenario({ steps });
    const seenOf = (trace) => trace.filter((e) => e[0] === 'call' && e[1] === 'seen').map((e) => e[2]);
    const after = (trace, event) => {
      const at = trace.findIndex((e) => json(e) === json(event));
      return at < 0 ? null : trace.slice(at);
    };
    let t = await runHooked([]);
    row('a screen without props mounts focused: its focus effect runs once, after the render',
      json(seenOf(t)) === json([['focus effect', 1]]) && views(t)[0]?.headers[0] === 'dep 1' && views(t)[0]?.renders === 1, json(t));
    t = await runHooked([{ press: 'Same navigation' }, { press: 'Back' }]);
    row("useNavigation gives the same navigation object a screen with props gets as its navigation prop, and its goBack is recorded",
      json(seenOf(t).slice(1)) === json([['same navigation', true]]) && t.some((e) => json(e) === json(['call', 'navigation.goBack', []])), json(t));
    t = await runHooked([{ focus: false }]);
    let step = after(t, ['focus', false]);
    row("a focus step that leaves the screen is recorded and runs the focus effect's cleanup, with no render",
      step !== null && json(seenOf(step)) === json([['focus cleanup', 1]]) && views(step)[0]?.renders === 0, json(step));
    t = await runHooked([{ focus: false }, { focus: true }]);
    step = after(t, ['focus', true]);
    row('a focus step that comes back runs the focus effect again', step !== null && json(seenOf(step)) === json([['focus effect', 1]]), json(step));
    t = await runHooked([{ press: 'Dep' }]);
    row("a new focus effect while focused: the old cleanup, then the new effect, after the render",
      json(seenOf(t).slice(1)) === json([['focus cleanup', 1], ['focus effect', 2]]), json(t));
    t = await runHooked([{ focus: false }, { press: 'Dep' }, { focus: true }]);
    row('a new focus effect while the screen is left does not run until the screen is focused again, and then only the new one',
      json(seenOf(t).slice(1)) === json([['focus cleanup', 1], ['focus effect', 2]]) && json(seenOf(after(t, ['focus', true]) ?? [])) === json([['focus effect', 2]]), json(t));
    t = await runHooked([{ press: 'Dep' }, { focus: false }]);
    row("after a new focus effect a blur runs only the new effect's cleanup (the old listeners are gone)",
      json(seenOf(after(t, ['focus', false]) ?? [])) === json([['focus cleanup', 2]]), json(t));
    t = await runHooked([{ unmount: true }]);
    row("closing a focused screen runs its focus effect's cleanup", json(seenOf(after(t, ['unmount']) ?? [])) === json([['focus cleanup', 1]]), json(t));
    t = await runHooked([{ focus: false }, { unmount: true }]);
    row('closing a screen that was left runs no cleanup again', json(seenOf(after(t, ['unmount']) ?? [])) === json([]), json(t));
    t = await runHooked([{ focus: true }]);
    const t2 = await runHooked([{ focus: false }, { focus: false }]);
    row('a focus step that changes nothing (focused twice, or left twice) ends the scenario with an error event',
      json(t.at(-1)) === json(['error', 'the screen is already focused']) && json(t2.at(-1)) === json(['error', 'the screen is already left']), json([t.at(-1), t2.at(-1)]));
  });
  await attempt('the loader', async () => {
    const firstEvent = async (line) => (await run([], undefined, { [SCREEN]: `${line}\n${SCREEN_TEXT}` }))[0];
    let e = await firstEvent("import { readPhrase } from '../wallet/storage';");
    row('an import of an app module that has no stand-in is refused when the files are loaded',
      json(e) === json(['error', `load: no stand-in for the module ${VAULT} (imported by ${SCREEN})`]), json(e));
    e = await firstEvent("import SecureStore from 'expo-secure-store';");
    row('an import of a package that has no stand-in is refused', json(e) === json(['error', `load: no stand-in for the module expo-secure-store (imported by ${SCREEN})`]), json(e));
    e = await firstEvent("import { notThere } from '../probe-effects';");
    row('a name the stand-in does not have is refused', json(e) === json(['error', `load: the stand-in for src/probe-effects.ts has no notThere (imported by ${SCREEN})`]), json(e));
    e = await firstEvent("import * as everything from '../probe-effects';");
    row('a namespace import is refused', e?.[0] === 'error' && /as a namespace/.test(e?.[1]), json(e));
    e = await firstEvent("import { x } from '../no-such-module';");
    row('an import that does not resolve is refused', json(e) === json(['error', `load: ${SCREEN} imports ../no-such-module, which does not resolve`]), json(e));
    e = (await run([], undefined, { [CHILD]: `import { readPhrase } from '../../wallet/storage';\n${CHILD_TEXT}` }))[0];
    row("an import without a stand-in in a file of the screen's folder is refused too",
      json(e) === json(['error', `load: no stand-in for the module ${VAULT} (imported by ${CHILD})`]), json(e));
    e = (await run([], undefined, { [SCREEN]: SCREEN_TEXT.replace('export function ProbeScreen', 'export function OtherScreen') }))[0];
    row('a screen file that does not export the named component is refused', json(e) === json(['error', `load: ${SCREEN} exports no ProbeScreen function`]), json(e));
    e = (await run([], undefined, { [SCREEN]: `${SCREEN_TEXT}\nconst broken = ;\n` }))[0];
    row('a screen file that does not compile is refused', e?.[0] === 'error' && e[1].startsWith(`load: ${SCREEN} does not compile`), json(e));
    const bad = [
      ['no screen file', { screenFile: undefined }],
      ['a screen folder without a trailing "/"', { screenFolder: 'src/screens/probe' }],
      ['no component name', { component: '' }],
      ['no stand-ins', { makeStandIns: null }],
    ];
    for (const [what, change] of bad) {
      let refused = false;
      try {
        ft.flowTrace({ ...probeTable(ft), ...change });
      } catch {
        refused = true;
      }
      row(`flowTrace refuses a table with ${what}`, refused, '');
    }
  });
  await attempt('state naming', async () => {
    const text = ft.namedStateText('x.tsx', 'const [value, setValue] = useState(1);\nconst [a] = useState(2);\nconst [, setB] = React.useState(3);\nconst [c, setC] = React.useState(4);\n');
    row('namedStateText names each [x, setX] = useState(...) by its state variable, and leaves the others',
      text === 'const [value, setValue] = __traceNamed("value", useState(1));\nconst [a] = useState(2);\nconst [, setB] = React.useState(3);\nconst [c, setC] = __traceNamed("c", React.useState(4));\n', text);
    row('shown: bigints, functions, tagged objects, errors and sorted keys',
      json(ft.shown({ b: 2n, a: () => 1, t: { __tag: 'x' }, e: new Error('no'), u: undefined })) === json({ a: 'ƒ', b: '2n', e: { error: 'no' }, t: '#x', u: '‹undefined›' }), json(ft.shown({ b: 2n })));
  });
  return rows;
}

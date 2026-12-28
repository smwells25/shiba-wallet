// Entirely OFFLINE: the self-test of scripts/screen-parts.mjs, the helper that
// lets a check ask about one screen over all of its files (the route file, its
// views file and the files under its own folder), so that the check keeps
// holding when the screen is split up.
//
// The checks run against small source texts written below (in-memory trees
// made with createSourceQuery({ files })), so they say what the helper does
// and not what the app holds. The fixture plants a screen split three ways (a
// route file, a views file, a folder with a nested file), a folder whose name
// only starts like the screen's, a second screen whose name only starts like
// it, a file elsewhere that a part must never be taken from, a function
// defined in two parts, a handler wrapped in useCallback, calls written with
// different spacing, member and dotted calls, destructured declarations,
// every form of condition guardsOf reads, and a second screen ("Shop") drawn
// from section components, with gates written four ways, for composedText,
// partHolding and gateBefore. A second tree holds a screen ("Desk") that is an
// index of sub-screens, each a route of its own in App.tsx, for subScreens,
// subScreensReached and composedText over sub-screens.
//
// Then the helper itself is mutated: each mutant is a copy of screen-parts.mjs
// with one rule broken, imported from a scratch folder that is removed on
// exit, and the same checks are run against it silently; a mutant counts as
// caught only when the check written for that rule fails.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-screen-parts.mjs

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';
import * as real from './screen-parts.mjs';

// ---------------------------------------------------------------------------
// The fixture: one screen ("Pay") split over three kinds of part
// ---------------------------------------------------------------------------

const ROUTE = 'src/screens/PayScreen.tsx';
const VIEWS = 'src/screens/PayViews.tsx';
const FLOW = 'src/screens/pay/flow.ts';
const NESTED = 'src/screens/pay/deep/part.tsx';

const FILES = {
  [ROUTE]: `import React, { useCallback, useState } from 'react';
import { PayConfirm } from './PayViews';
import { checkFloor } from './pay/flow';

export function PayScreen() {
  const [busy, setBusy] = useState(false);
  const [amountText, setAmountText] = useState<string>('');
  const limit = 10;
  const onPay = useCallback(async () => {
    try {
      checkFloor( amount,
        limit  +  1 );
      const auth = await requireLocalAuth(  'Approve'  );
      await signWith(auth, quote);
    } catch (e) {
      setBusy(false);
      return;
    } finally {
      setBusy(false);
    }
  }, []);
  const onMax = async () => {
    await vault.read('a');
    await other.read('b');
    await keys.requireLocalAuth('Max');
  };
  if (busy  &&  ready) {
    setBusy(false);
  } else {
    setAmountText('');
  }
  return (
    <>
      {busy ? <Spinner /> : <Warn show={amountText === ''} />}
      {ready && <Warn show={true} />}
      {done || <Warn show={false} />}
      <PayConfirm />
    </>
  );
}
`,
  [VIEWS]: `export function PayConfirm() {
  const { a, b } = useThing();
  let empty;
  return <Warn show={a} label="views" />;
}
export function twice() {
  return 1;
}
`,
  [FLOW]: `export function checkFloor(amount: bigint, limit: number) {
  if (amount < limit) throw new Error('below');
}
export function twice() {
  return 2;
}
`,
  [NESTED]: `export function deepPart() {
  return <Warn show={null} />;
}
`,
  // Only starts like the screen's folder (payExtra, not pay): never a part.
  'src/screens/payExtra/other.ts': `export function notAPart() {
  return signWith(1, 2);
}
`,
  // Only starts like the screen's name (Payment, not Pay): never a part.
  'src/screens/PaymentScreen.tsx': `export function PaymentScreen() {
  return <Warn show={1} />;
}
`,
  // A file elsewhere: never a part.
  'src/components/Elsewhere.tsx': `export function onPay() {
  return signWith(3, 4);
}
`,
  // A screen ("Shop") drawn from section components, one of them in its own folder: composedText, partHolding and
  // gateBefore are asked about it.
  'src/screens/ShopScreen.tsx': `import { ShopHeader } from './shop/ShopHeader';

export function ShopScreen() {
  const onBuy = async () => {
    const auth = await requireLocalAuth('Buy');
    if (!auth.ok) {
      show(auth.message);
      return;
    }
    await buy();
  };
  const onLoose = async () => {
    const auth = await requireLocalAuth('Loose');
    if (!auth.ok) show(auth.message);
    await buy();
  };
  const onLate = async () => {
    await buy();
    const auth = await requireLocalAuth('Late');
    if (!auth.ok) return;
  };
  const onMaybe = async () => {
    if (risky) {
      const auth = await requireLocalAuth('Maybe');
      if (!auth.ok) {
        return;
      }
    }
    await buy();
  };
  const onInner = async () => {
    void (async () => {
      const auth = await requireLocalAuth('Inner');
      if (!auth.ok) return;
    })();
    await buy();
  };
  return (
    <ScrollView>
      <ShopHeader title="Shop" />
      <Text>between</Text>
      <ShopList />
      <External />
    </ScrollView>
  );
}

function ShopList() {
  return busy ? null : <Text>list</Text>;
}
`,
  'src/screens/shop/ShopHeader.tsx': `export function ShopHeader({ title }: { title: string }) {
  const headerOnly = 1;
  const writtenTwice = 1;
  return (
    <View>
      <Text>{title}</Text>
    </View>
  );
}
`,
  'src/screens/shop/util.ts': `export const writtenTwice = 2;
`,
  // A screen with nothing split out.
  'src/screens/PlainScreen.tsx': `export function PlainScreen() {
  function twiceInOne() {}
  function twiceInOne() {}
  return null;
}
`,
};

// A second tree: a screen ("Desk") that is an index of sub-screens, each a route of its own registered in App.tsx
// and written in the screen's folder, for subScreens, subScreensReached and composedText over sub-screens. Beside
// them: routes whose component is the route file itself, another screen's, one from outside the screens, one
// imported as a type only, a sub-screen imported under another local name, a sub-screen reached only from another
// sub-screen (by push), one named only through a variable, and a section drawn in two places.
const DESK_FILES = {
  'App.tsx': `import { DeskScreen } from './src/screens/DeskScreen';
import { DeskToolsScreen } from './src/screens/desk/DeskToolsScreen';
import { DeskDeepScreen as Deep } from './src/screens/desk/DeskDeepScreen';
import { DeskLostScreen } from './src/screens/desk/DeskLostScreen';
import type { DeskTypeScreen } from './src/screens/desk/DeskTypeScreen';
import { OtherScreen } from './src/screens/other/OtherScreen';
import { OutsideScreen } from './src/components/OutsideScreen';

export function App() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="Desk" component={DeskScreen} />
      <Stack.Screen name="DeskTools" component={DeskToolsScreen} />
      <Stack.Screen name="Other" component={OtherScreen} />
      <Stack.Screen name="DeskDeep" component={Deep} options={{ title: 'Deep' }} />
      <Stack.Screen name="DeskType" component={DeskTypeScreen} />
      <Stack.Screen name="Outside" component={OutsideScreen} />
      <Stack.Screen name="DeskLost" component={DeskLostScreen} />
    </Stack.Navigator>
  );
}
`,
  'src/screens/DeskScreen.tsx': `import { Shared } from './desk/sections';

export function DeskScreen({ navigation }) {
  const lost = 'DeskLost';
  return (
    <ScrollView>
      <Front />
      <Shared />
      <Row onPress={() => navigation.navigate('DeskTools')} />
      <Row onPress={() => navigation.navigate(lost)} />
    </ScrollView>
  );
}

function Front() {
  return <Text>front</Text>;
}
`,
  'src/screens/desk/DeskToolsScreen.tsx': `import { Shared, ToolA, ToolB } from './sections';

export function DeskToolsScreen({ navigation }) {
  return (
    <View>
      <ToolA />
      <ToolB />
      <Shared />
      <Row onPress={() => navigation.push('DeskDeep')} />
    </View>
  );
}
`,
  'src/screens/desk/sections.tsx': `export function ToolA() {
  return <Text>tool a</Text>;
}

export function ToolB() {
  return <Text>tool b</Text>;
}

export function Shared() {
  return <Text>shared</Text>;
}
`,
  'src/screens/desk/DeskDeepScreen.tsx': `export function DeskDeepScreen() {
  return <View><Text>deep</Text></View>;
}
`,
  'src/screens/desk/DeskLostScreen.tsx': `export function DeskLostScreen() {
  return <View><Text>lost</Text></View>;
}
`,
  'src/screens/desk/DeskTypeScreen.tsx': `export function DeskTypeScreen() {
  return <View><Text>type</Text></View>;
}
`,
  'src/screens/desk/helpers.ts': `export function notAScreen() {
  return 1;
}
`,
  'src/screens/other/OtherScreen.tsx': `export function OtherScreen() {
  return <View />;
}
`,
  'src/components/OutsideScreen.tsx': `export function OutsideScreen() {
  return <View />;
}
`,
};

// ---------------------------------------------------------------------------
// The checks, written once and run against the helper or a mutant of it
// ---------------------------------------------------------------------------

const throwsWith = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re.test(String(e && e.message));
  }
};

async function runChecks(lib, report) {
  const q = createSourceQuery({ files: FILES });
  const guard = (name, fn) => {
    let ok = false;
    let detail = '';
    try {
      ok = fn() === true;
    } catch (e) {
      detail = `threw: ${String(e && e.message)}`;
    }
    report(name, ok, detail);
  };
  const parts = () => lib.screenParts(q, 'Pay');

  guard('SCREENS_DIR: the route screens live in src/screens', () => lib.SCREENS_DIR === 'src/screens');

  // screenParts
  guard('screenParts: the route file comes first', () => parts()[0] === ROUTE);
  guard('screenParts: the views file is a part, right after the route file', () => parts()[1] === VIEWS);
  guard('screenParts: every file under the parts folder, nested ones too', () => parts().includes(FLOW) && parts().includes(NESTED) && parts().length === 4);
  guard('screenParts: the parts folder is the name with its first letter in lower case, and only that folder', () =>
    !parts().some((p) => p.includes('payExtra') || p.includes('Payment') || p.startsWith('src/components/')));
  guard('screenParts: a screen with nothing split out is its route file alone', () => JSON.stringify(lib.screenParts(q, 'Plain')) === JSON.stringify(['src/screens/PlainScreen.tsx']));
  guard('screenParts: a missing route file throws', () => throwsWith(() => lib.screenParts(q, 'Gone'), /no route file src\/screens\/GoneScreen\.tsx/));
  guard('screenParts: a name that is not a screen name throws', () =>
    throwsWith(() => lib.screenParts(q, 'pay'), /not a screen name/) && throwsWith(() => lib.screenParts(q, '../Pay'), /not a screen name/));
  guard('screenParts: on the app, Send and Home have their route files', () =>
    lib.screenParts(appSource, 'Send')[0] === 'src/screens/SendScreen.tsx' && lib.screenParts(appSource, 'Home')[0] === 'src/screens/HomeScreen.tsx');

  // partsText
  guard('partsText: every part\'s text, joined by a blank line', () =>
    lib.partsText(q, parts()) === [FILES[ROUTE], FILES[VIEWS], FILES[NESTED], FILES[FLOW]].join('\n\n'));

  // callSites and callsUnder
  guard('callSites: a call in any part, with its file and line', () => {
    const route = lib.callSites(q, parts(), 'checkFloor');
    const views = lib.callSites(q, parts(), 'useThing');
    return route.length === 1 && route[0].rel === ROUTE && route[0].line === 11 && views.length === 1 && views[0].rel === VIEWS && views[0].line === 2;
  });
  guard('callSites: arguments are normalized (spacing and line breaks do not matter)', () => {
    const [c] = lib.callSites(q, parts(), 'checkFloor');
    return JSON.stringify(c.args) === JSON.stringify(['amount', 'limit + 1']) && c.text === 'checkFloor(amount, limit + 1)';
  });
  guard('callSites: a plain name also matches a member call', () => {
    const calls = lib.callSites(q, parts(), 'requireLocalAuth');
    return calls.length === 2 && calls.map((c) => c.args.join()).join('|') === "'Approve'|'Max'";
  });
  guard('callSites: a dotted name matches only that whole callee', () => {
    const calls = lib.callSites(q, parts(), 'vault.read');
    return calls.length === 1 && calls[0].args.join() === "'a'";
  });
  guard('callSites: within names the nearest named function (through useCallback too)', () =>
    lib.callSites(q, parts(), 'signWith')[0]?.within === 'onPay' && lib.callSites(q, parts(), 'vault.read')[0]?.within === 'onMax' &&
      lib.callSites(q, parts(), 'useThing')[0]?.within === 'PayConfirm');
  guard('callSites: never a call from a file that is not a part', () => lib.callSites(q, parts(), 'signWith').length === 1);
  guard('callsUnder: the calls under one function only', () => {
    const fn = lib.functionIn(q, parts(), 'onMax');
    return lib.callsUnder(q, fn, 'requireLocalAuth').length === 1 && lib.callsUnder(q, fn, 'signWith').length === 0 &&
      lib.callsUnder(q, fn.node, 'requireLocalAuth').length === 1;
  });

  // functionIn
  guard('functionIn: a function in a part that is not the route file', () => lib.functionIn(q, parts(), 'checkFloor').rel === FLOW);
  guard('functionIn: a function wrapped in useCallback', () => lib.functionIn(q, parts(), 'onPay').rel === ROUTE);
  guard('functionIn: a missing function throws', () => throwsWith(() => lib.functionIn(q, parts(), 'nowhere'), /function nowhere not found in/));
  guard('functionIn: a function defined in two parts throws, naming both', () =>
    throwsWith(() => lib.functionIn(q, parts(), 'twice'), /is defined in src\/screens\/PayViews\.tsx:\d+ and src\/screens\/pay\/flow\.ts:\d+/));
  guard('functionIn: an error other than "not found" is passed on (a function defined twice in one part)', () =>
    throwsWith(() => lib.functionIn(q, ['src/screens/PlainScreen.tsx'], 'twiceInOne'), /defined 2 times|twice|more than once/i) &&
      !throwsWith(() => lib.functionIn(q, ['src/screens/PlainScreen.tsx'], 'twiceInOne'), /not found in/));

  // elementsIn
  guard('elementsIn: elements of every part, route file first', () => {
    const shows = lib.elementsIn(q, parts(), 'Warn').map((e) => `${e.rel === ROUTE ? 'R' : e.rel === VIEWS ? 'V' : 'N'}:${e.text('show')}`);
    return shows.join(' ') === "R:amountText === '' R:true R:false V:a N:null";
  });

  // declarationsIn
  guard('declarationsIn: a plain name, with its normalized initializer', () => {
    const d = lib.declarationsIn(q, parts(), 'limit');
    return d.length === 1 && d[0].init === '10' && d[0].rel === ROUTE;
  });
  guard('declarationsIn: a destructuring pattern written normalized', () => {
    const d = lib.declarationsIn(q, parts(), '[amountText, setAmountText]');
    return d.length === 1 && d[0].init === "useState<string>('')" && lib.declarationsIn(q, parts(), '{ a, b }').length === 1;
  });
  guard('declarationsIn: the initializer is normalized', () => lib.declarationsIn(q, parts(), 'auth')[0]?.init === "await requireLocalAuth('Approve')");
  guard('declarationsIn: no initializer is null', () => lib.declarationsIn(q, parts(), 'empty')[0]?.init === null);

  // branchesIn
  guard('branchesIn: the condition is compared normalized, with both branches', () => {
    const b = lib.branchesIn(q, lib.functionIn(q, parts(), 'PayScreen'), 'busy && ready');
    return b.length === 1 && b[0].else !== null && q.normalized(b[0].then) === '{ setBusy(false); }';
  });
  guard('branchesIn: a condition that is not there gives none', () => lib.branchesIn(q, q.parse(ROUTE), 'busy || ready').length === 0);
  guard('branchesIn: no else branch is null', () => {
    const [b] = lib.branchesIn(q, lib.functionIn(q, parts(), 'checkFloor'), 'amount < limit');
    return Boolean(b) && b.else === null;
  });

  // guardsOf
  const warn = (show) => lib.elementsIn(q, parts(), 'Warn').find((e) => e.text('show') === show);
  guard('guardsOf: an if statement and ?: give then for the first branch and else for the second', () => {
    const spinner = lib.elementsIn(q, parts(), 'Spinner')[0];
    const g1 = lib.guardsOf(q, spinner.node)[0];
    const g2 = lib.guardsOf(q, warn("amountText === ''").node)[0];
    const [ifBranch] = lib.branchesIn(q, q.parse(ROUTE), 'busy && ready');
    const inElse = lib.callsUnder(q, ifBranch.else, 'setAmountText')[0];
    const g3 = lib.guardsOf(q, inElse.node)[0];
    return g1.condition === 'busy' && g1.branch === 'then' && g2.condition === 'busy' && g2.branch === 'else' &&
      g3.condition === 'busy && ready' && g3.branch === 'else';
  });
  guard('guardsOf: && and || give their left side, then and else', () => {
    const a = lib.guardsOf(q, warn('true').node)[0];
    const o = lib.guardsOf(q, warn('false').node)[0];
    return a.condition === 'ready' && a.branch === 'then' && o.condition === 'done' && o.branch === 'else';
  });
  guard('guardsOf: innermost first, up to the top of the file', () => {
    const [call] = lib.callSites(q, [FLOW], 'Error');
    const gs = lib.guardsOf(q, call.node);
    return gs.length === 1 && gs[0].condition === 'amount < limit' && gs[0].branch === 'then';
  });
  guard('guardsOf: a node in a condition is not under it', () => {
    const [b] = lib.branchesIn(q, q.parse(ROUTE), 'busy && ready');
    const ternary = lib.elementsIn(q, parts(), 'Spinner')[0].node.parent;
    return lib.guardsOf(q, b.node.expression).length === 0 && ts.isConditionalExpression(ternary) && lib.guardsOf(q, ternary.condition).length === 0;
  });

  // catchAround
  guard('catchAround: the catch block of the try around a call', () => {
    const [sign] = lib.callSites(q, parts(), 'signWith');
    const block = lib.catchAround(sign.node);
    return block !== null && q.normalized(block) === '{ setBusy(false); return; }';
  });
  guard('catchAround: a node in the catch block itself, or with no try around it, has none', () => {
    const fn = lib.functionIn(q, parts(), 'onPay');
    const inCatch = lib.callsUnder(q, fn, 'setBusy')[0];
    const [floor] = lib.callSites(q, [FLOW], 'Error');
    return lib.catchAround(inCatch.node) === null && lib.catchAround(floor.node) === null;
  });

  // firstCallIndex and inOrder
  guard('firstCallIndex: the position among the function\'s calls, -1 when absent', () => {
    const fn = lib.functionIn(q, parts(), 'onPay');
    return lib.firstCallIndex(q, fn, 'checkFloor') >= 0 && lib.firstCallIndex(q, fn, 'checkFloor') < lib.firstCallIndex(q, fn, 'signWith') &&
      lib.firstCallIndex(q, fn, 'nowhere') === -1;
  });
  guard('inOrder: the order of the first calls', () => {
    const fn = lib.functionIn(q, parts(), 'onPay');
    return lib.inOrder(q, fn, ['checkFloor', 'requireLocalAuth', 'signWith']) && !lib.inOrder(q, fn, ['signWith', 'requireLocalAuth']) &&
      !lib.inOrder(q, fn, ['checkFloor', 'nowhere']);
  });

  // mutantTree
  const LOST = /^mutant could not be built: its anchor text is no longer in src\/screens\/pay\/flow\.ts; re-anchor the mutant, the check above is what protects/;
  const reasonOf = (edits, tree = q) => lib.mutantTree(tree, edits).reason ?? '';
  const thenOfFloor = (qq) => lib.branchesIn(qq, lib.functionIn(qq, lib.screenParts(qq, 'Pay'), 'checkFloor'), 'amount < limit')[0]?.then ?? null;
  guard('mutantTree: a literal edit changes one file in one place, the original query untouched', () => {
    const { tree, reason } = lib.mutantTree(q, [[FLOW, 'amount < limit', 'amount > limit']]);
    return reason === undefined && tree.text(FLOW) === FILES[FLOW].replace('amount < limit', 'amount > limit') && q.text(FLOW) === FILES[FLOW] && tree.text(ROUTE) === q.text(ROUTE);
  });
  guard('mutantTree: a lost anchor gives a reason in plain words that names the file, and no tree (it does not throw)', () => {
    const r = lib.mutantTree(q, [[FLOW, 'not there', 'x']]);
    return r.tree === undefined && LOST.test(r.reason ?? '');
  });
  guard('mutantTree: an anchor found twice gives a reason (the place is not certain)', () => /occurs 3 times in src\/screens\/PayScreen\.tsx/.test(reasonOf([[ROUTE, 'setBusy(false);', 'x']])));
  guard('mutantTree: "all" changes every occurrence', () => {
    const { tree } = lib.mutantTree(q, [[ROUTE, 'setBusy(false);', 'void 0;', 'all']]);
    return Boolean(tree) && tree.text(ROUTE) === FILES[ROUTE].replaceAll('setBusy(false);', 'void 0;') && LOST.test(reasonOf([[FLOW, 'not there', 'x', 'all']]));
  });
  guard('mutantTree: a node edit replaces exactly the node\'s own text (from its first token to its end)', () => {
    const { tree } = lib.mutantTree(q, [{ node: thenOfFloor(q), to: 'return;', what: 'the throw' }]);
    return Boolean(tree) && tree.text(FLOW) === FILES[FLOW].replace("throw new Error('below');", 'return;');
  });
  guard('mutantTree: `to` may be a function of the node\'s text and the node', () => {
    const { tree } = lib.mutantTree(q, [{ node: thenOfFloor(q), to: (text, node) => (ts.isThrowStatement(node) ? text.replace('below', 'above') : text), what: 'the throw' }]);
    return Boolean(tree) && tree.text(FLOW) === FILES[FLOW].replace("'below'", "'above'");
  });
  guard('mutantTree: `node` may be a function of the tree giving several nodes, and node and literal edits to one file are placed on its original text', () => {
    const { tree } = lib.mutantTree(q, [
      { node: (qq) => lib.elementsIn(qq, lib.screenParts(qq, 'Pay'), 'Warn').filter((e) => e.rel === ROUTE).map((e) => e.node.tagName), to: 'Note', what: 'the Warn tags' },
      [ROUTE, 'const limit = 10;', 'const limit = 11;'],
    ]);
    return Boolean(tree) && tree.text(ROUTE) === FILES[ROUTE].replaceAll('<Warn ', '<Note ').replace('const limit = 10;', 'const limit = 11;');
  });
  guard('mutantTree: a node the check no longer locates (null, none, or a locator that throws) gives a reason naming what was looked for', () => {
    const found = /^mutant could not be built: the check no longer finds the Warn notice/;
    return found.test(reasonOf([{ node: null, to: 'x', what: 'the Warn notice' }])) && found.test(reasonOf([{ node: () => [], to: 'x', what: 'the Warn notice' }])) &&
      /no longer finds the Warn notice \(gone\)/.test(reasonOf([{ node: () => { throw new Error('gone'); }, to: 'x', what: 'the Warn notice' }]));
  });
  guard('mutantTree: edits that overlap give a reason', () => /two of its edits overlap in src\/screens\/pay\/flow\.ts/.test(reasonOf([[FLOW, 'amount < limit', 'x'], [FLOW, 'if (amount < limit)', 'y']])));
  guard('mutantTree: edits that change nothing give a reason', () => /leave src\/screens\/pay\/flow\.ts unchanged/.test(reasonOf([[FLOW, 'limit', 'limit', 'all']])));
  guard('mutantTree: edits that leave a file that does not parse give a reason', () => /leave src\/screens\/pay\/flow\.ts with a syntax error/.test(reasonOf([[FLOW, "throw new Error('below');", "throw new Error('below';"]])));
  guard('mutantTree: a node located in another text of the file gives a reason', () => {
    const other = q.withOverlay({ [FLOW]: `${FILES[FLOW]}// changed\n` });
    return /not the one this tree holds/.test(reasonOf([{ node: thenOfFloor(q), to: 'return;', what: 'the throw' }], other));
  });
  guard('mutantTree: a file that does not exist gives a reason', () => /the file src\/screens\/pay\/none\.ts no longer exists/.test(reasonOf([['src/screens/pay/none.ts', 'a', 'b']])));

  // removed
  guard('removed: nothing for a statement or a JSX child, null for an expression; the mutant still parses', () => {
    const confirm = lib.elementsIn(q, parts(), 'PayConfirm')[0].element;
    const spinner = lib.elementsIn(q, parts(), 'Spinner')[0].element;
    const statement = thenOfFloor(q);
    const built = lib.mutantTree(q, [{ node: spinner, to: lib.removed }, { node: confirm, to: lib.removed }]);
    return lib.removed('', statement) === '' && lib.removed('', confirm) === '' && lib.removed('', spinner) === 'null' &&
      Boolean(built.tree) && built.tree.text(ROUTE).includes('{busy ? null : <Warn');
  });

  // mutantCaught
  const flip = [[FLOW, 'amount < limit', 'amount > limit']];
  const flipped = (t) => t.text(FLOW).includes('amount > limit');
  guard('mutantCaught: a mutant built and caught is [true, \'\']', () => JSON.stringify(lib.mutantCaught(q, flip, flipped)) === '[true,""]');
  guard('mutantCaught: a lost anchor is a failed check with the reason, not an exception', () => {
    const [ok, detail] = lib.mutantCaught(q, [[FLOW, 'not there', 'x']], () => true);
    return ok === false && LOST.test(detail);
  });
  guard('mutantCaught: a mutant the check does not catch is a failed check that says so', () => {
    const [ok, detail] = lib.mutantCaught(q, flip, () => false);
    return ok === false && /did not catch it/.test(detail);
  });
  guard('mutantCaught: a check that throws on the mutant is a failed check with the message', () => {
    const [ok, detail] = lib.mutantCaught(q, flip, () => { throw new Error('boom'); });
    return ok === false && /the check threw on the mutant: boom/.test(detail);
  });
  // isScreenPart, partHolding
  guard('isScreenPart: the route file, the views file and every .ts / .tsx file under the folder, nested ones too', () =>
    ['src/screens/ShopScreen.tsx', 'src/screens/ShopViews.tsx', 'src/screens/shop/a.ts', 'src/screens/shop/deep/b.tsx'].every((rel) => lib.isScreenPart('Shop', rel)));
  guard('isScreenPart: never a folder or a screen that only starts like it, a type declaration or another kind of file', () =>
    !['src/screens/shopExtra/a.ts', 'src/screens/ShoppingScreen.tsx', 'src/screens/shop/a.d.ts', 'src/screens/shop/a.json', 'src/components/shop/a.ts'].some((rel) => lib.isScreenPart('Shop', rel)));
  const shopParts = () => lib.screenParts(q, 'Shop');
  guard('partHolding: the one part that holds the text', () => lib.partHolding(q, shopParts(), 'const headerOnly = 1;') === 'src/screens/shop/ShopHeader.tsx');
  guard('partHolding: the route file when no part, or more than one, holds it', () =>
    lib.partHolding(q, shopParts(), 'not written anywhere') === 'src/screens/ShopScreen.tsx' && lib.partHolding(q, shopParts(), 'writtenTwice') === 'src/screens/ShopScreen.tsx');

  // composedText, readScreen
  const composed = () => lib.readScreen(q, 'Shop', 'ScrollView');
  guard('composedText: each section\'s JSX follows its element, in the order the root draws them', () => {
    const text = composed();
    const at = ['<ShopHeader title="Shop" />', '<View>\n      <Text>{title}</Text>', '<Text>between</Text>', '<ShopList />', '{busy ? null : <Text>list</Text>}', '<External />']
      .map((x) => text.indexOf(x));
    return at.every((i) => i >= 0) && at.every((i, k) => k === 0 || at[k - 1] < i);
  });
  guard('composedText: each section\'s JSX is in the reading once, taken out where it is written', () => {
    const text = composed();
    return text.split('<Text>{title}</Text>').length === 2 && text.split('<Text>list</Text>').length === 2 &&
      text.split(lib.DRAWN_IN_SCREEN).length === 3 && text.includes('const headerOnly = 1;');
  });
  guard('composedText: a component from elsewhere is left as written', () => composed().includes('<External />\n    </ScrollView>'));
  guard('composedText: a missing root element throws', () => throwsWith(() => lib.readScreen(q, 'Shop', 'FlatList'), /no <FlatList> element in ShopScreen/));

  // subScreens, subScreensReached, and composedText over sub-screens (a second tree: "Desk", an index with sub-screens)
  const d = createSourceQuery({ files: DESK_FILES });
  const deskRead = () => lib.readScreen(d, 'Desk', 'ScrollView');
  guard('subScreens: the routes the routes file registers whose component is written in a part other than the route file, in their order', () =>
    JSON.stringify(lib.subScreens(d, 'Desk')) === JSON.stringify([
      { route: 'DeskTools', component: 'DeskToolsScreen', rel: 'src/screens/desk/DeskToolsScreen.tsx' },
      { route: 'DeskDeep', component: 'DeskDeepScreen', rel: 'src/screens/desk/DeskDeepScreen.tsx' },
      { route: 'DeskLost', component: 'DeskLostScreen', rel: 'src/screens/desk/DeskLostScreen.tsx' },
    ]));
  guard('subScreens: never the route file itself, a component written in another screen\'s folder or outside the screens, or one imported as a type only', () =>
    lib.subScreens(d, 'Desk').every((s) => !['Desk', 'Other', 'Outside', 'DeskType'].includes(s.route)) && lib.subScreens(d, 'Other').length === 1 &&
      lib.subScreens(d, 'Deskop').length === 0);
  guard('subScreens: the component is named as the part defines it, also when the routes file imports it under another name', () =>
    lib.subScreens(d, 'Desk').find((s) => s.route === 'DeskDeep')?.component === 'DeskDeepScreen');
  guard('subScreens: a tree without the routes file has none', () => lib.subScreens(q, 'Shop').length === 0);
  guard('subScreensReached: a sub-screen is reached through a navigate or push call of a reached place, the route component first', () => {
    const r = lib.subScreensReached(d, 'Desk');
    return JSON.stringify(r.reached) === JSON.stringify(['DeskTools', 'DeskDeep']);
  });
  guard('subScreensReached: a route named only through a variable, or opened by nobody, is unreached', () =>
    JSON.stringify(lib.subScreensReached(d, 'Desk').unreached) === JSON.stringify(['DeskLost']));
  guard('composedText: a sub-screen\'s sections are written out after their elements in the sub-screen\'s file, and taken out where they are written', () => {
    const text = deskRead();
    const tools = text.indexOf('export function DeskToolsScreen');
    const at = ['<ToolA />', '<Text>tool a</Text>', '<ToolB />', '<Text>tool b</Text>'].map((x) => text.indexOf(x, tools));
    return tools >= 0 && at.every((i) => i > tools) && at.every((i, k) => k === 0 || at[k - 1] < i) &&
      text.split('<Text>tool a</Text>').length === 2 && text.split('<Text>tool b</Text>').length === 2;
  });
  guard('composedText: the route component\'s own sections are still written out after their elements', () => {
    const text = deskRead();
    return text.indexOf('<Text>front</Text>') > text.indexOf('<Front />') && text.indexOf('<Front />') >= 0 && text.split('<Text>front</Text>').length === 2;
  });
  guard('composedText: a section drawn in two places has its JSX after each element and is taken out where it is written once', () => {
    const text = deskRead();
    return text.split('<Text>shared</Text>').length === 3 && text.split(lib.DRAWN_IN_SCREEN).length - 1 === 4 &&
      text.includes(`export function Shared() {\n  return ${lib.DRAWN_IN_SCREEN};\n}`);
  });
  guard('composedText: a sub-screen that returns no element throws', () =>
    throwsWith(() => lib.composedText(d, lib.screenParts(d, 'Desk'), { component: 'DeskScreen', root: 'ScrollView', subScreens: ['notAScreen'] }), /the sub-screen notAScreen returns no element/));

  // gateBefore
  const buyIn = (fnName) => {
    const fn = lib.functionIn(q, shopParts(), fnName).node;
    return lib.callsUnder(q, fn, 'buy')[0].node;
  };
  guard('gateBefore: a gate kept, read and refused with a return before the call passes, with its arguments and statement', () => {
    const g = lib.gateBefore(q, buyIn('onBuy'), 'requireLocalAuth');
    return g.problems.length === 0 && JSON.stringify(g.args) === JSON.stringify(["'Buy'"]) && ts.isVariableStatement(g.holder) && ts.isIfStatement(g.refusal);
  });
  guard('gateBefore: a refusal that does not leave the function is a problem', () =>
    lib.gateBefore(q, buyIn('onLoose'), 'requireLocalAuth').problems.some((p) => /does not leave the function/.test(p)));
  guard('gateBefore: a gate after the call is a problem', () =>
    lib.gateBefore(q, buyIn('onLate'), 'requireLocalAuth').problems.some((p) => /no call of requireLocalAuth before/.test(p)));
  guard('gateBefore: a gate under a condition is accepted, and its holder is the if around it', () => {
    const g = lib.gateBefore(q, buyIn('onMaybe'), 'requireLocalAuth');
    return g.problems.length === 0 && ts.isIfStatement(g.holder) && g.holder.expression.getText() === 'risky';
  });
  guard('gateBefore: a gate in a function written inside the call\'s function is no gate', () =>
    lib.gateBefore(q, buyIn('onInner'), 'requireLocalAuth').problems.some((p) => /no call of requireLocalAuth before the call in the function around it \(1 in a function inside it/.test(p)));

  guard('mutantCaught: only true counts as caught', () => lib.mutantCaught(q, flip, () => 'yes')[0] === false && lib.mutantCaught(q, flip, () => 1)[0] === false);
}

console.log('check-screen-parts: the helper on in-memory trees');
await runChecks(real, (name, ok, detail) => check(name, ok, detail));

// ---------------------------------------------------------------------------
// Mutants of the helper: each one must make the check written for its rule fail
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = readFileSync(join(HERE, 'screen-parts.mjs'), 'utf8');
const MUTANT_DIR = join(HERE, `.mutants-screen-parts-${process.pid}`);
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
let mutantCount = 0;

async function helperMutant(from, to) {
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-screen-parts.mjs`);
  writeFileSync(file, HELPER.replace(from, to));
  return import(pathToFileURL(file).href);
}

// [label, the start of the check that must fail, anchor, replacement]
const MUTANTS = [
  ['the views file left out', 'screenParts: the views file', '  if (q.exists(views)) parts.push(views);\n', ''],
  ['the parts folder left out', 'screenParts: every file under the parts folder',
    '  for (const rel of q.scanTree(`${SCREENS_DIR}/${partsFolderName(name)}`)) if (!parts.includes(rel)) parts.push(rel);\n', ''],
  ['the parts folder named with the capital letter', 'screenParts: every file under the parts folder',
    '  return name.charAt(0).toLowerCase() + name.slice(1);', '  return name;'],
  ['a missing route file accepted', 'screenParts: a missing route file throws', '  if (!q.exists(route)) throw', '  if (false) throw'],
  ['any name accepted', 'screenParts: a name that is not a screen name', "if (typeof name !== 'string' || !/^[A-Z][A-Za-z0-9]*$/.test(name))", "if (typeof name !== 'string')"],
  ['partsText of the route file alone', 'partsText:', "  return parts.map((rel) => q.text(rel)).join('\\n\\n');", '  return q.text(parts[0]);'],
  ['callSites of the route file alone', 'callSites: a call in any part', '  return parts.flatMap((rel) => callsUnder(q, q.parse(rel), callee)', '  return parts.slice(0, 1).flatMap((rel) => callsUnder(q, q.parse(rel), callee)'],
  ['arguments as written', 'callSites: arguments are normalized', '[...c.node.arguments].map((a) => q.normalized(a))', '[...c.node.arguments].map((a) => a.getText())'],
  ['a dotted name matched by its last part', 'callSites: a dotted name', 'if (dotted ? c.name !== callee : c.callee !== callee) continue;', "if (c.callee !== callee.split('.').pop()) continue;"],
  ['within not followed through useCallback', 'callSites: within names', 'while (up && (ts.isCallExpression(up) ||', 'while (up && (false ||'],
  ['a function in two parts accepted', 'functionIn: a function defined in two parts', '  if (found.length > 1) throw', '  if (found.length > 99) throw'],
  ['a missing function accepted', 'functionIn: a missing function throws', '  if (found.length === 0) throw', '  if (found.length < 0) throw'],
  ['every lookup error read as "not found"', 'functionIn: an error other than', "      if (!/ not found in /.test(String(e && e.message))) throw e;\n", ''],
  ['elementsIn of the route file alone', 'elementsIn: elements of every part', '  return parts.flatMap((rel) => q.jsxElements(rel, tag));', '  return q.jsxElements(parts[0], tag);'],
  ['initializers as written', 'declarationsIn: the initializer is normalized', 'init: n.initializer ? q.normalized(n.initializer) : null', 'init: n.initializer ? n.initializer.getText() : null'],
  ['conditions compared as written', 'branchesIn: the condition is compared normalized', 'if (ts.isIfStatement(n) && q.normalized(n.expression) === condition)', 'if (ts.isIfStatement(n) && n.expression.getText() === condition)'],
  ['the else branch of an if read as then', 'guardsOf: an if statement', "branch: child === p.thenStatement ? 'then' : 'else' });", "branch: 'then' });"],
  ['|| not read', 'guardsOf: && and ||', "      else if (op === ts.SyntaxKind.BarBarToken) out.push({ condition: q.normalized(p.left), branch: 'else' });\n", ''],
  ['a condition read as guarding itself', 'guardsOf: a node in a condition', '} else if (ts.isConditionalExpression(p) && child !== p.condition) {', '} else if (ts.isConditionalExpression(p)) {'],
  ['an if condition read as guarding itself', 'guardsOf: a node in a condition', 'if (ts.isIfStatement(p) && child !== p.expression) {', 'if (ts.isIfStatement(p)) {'],
  ['the catch block found from inside the catch block', 'catchAround: a node in the catch block', 'if (ts.isTryStatement(p) && child === p.tryBlock)', 'if (ts.isTryStatement(p))'],
  ['inOrder without the order', 'inOrder: the order', '  return at.every((i) => i >= 0) && at.every((i, k) => k === 0 || at[k - 1] < i);', '  return at.every((i) => i >= 0);'],
  ['a lost anchor not reported', 'mutantTree: a lost anchor', '      if (at.length === 0) return', '      if (at.length < 0) return'],
  ['an anchor found twice accepted', 'mutantTree: an anchor found twice', "      if (mode !== 'all' && at.length > 1) return", '      if (false) return'],
  ['"all" changing the first occurrence only', 'mutantTree: "all" changes every occurrence', '      for (const i of at) place(rel, i, i + from.length, to);', '      for (const i of at.slice(0, 1)) place(rel, i, i + from.length, to);'],
  ['a node\'s span taken with its leading trivia', 'mutantTree: a node edit replaces exactly', '  return [node.getStart(node.getSourceFile()), node.end];', '  return [node.pos, node.end];'],
  ['`to` never called', 'mutantTree: `to` may be a function', "place(rel, start, end, typeof to === 'function' ? to(old, node) : to);", 'place(rel, start, end, String(to));'],
  ['a locator never called', 'mutantTree: `node` may be a function', "      if (typeof found === 'function') {", '      if (false) {'],
  ['a node not located accepted', 'mutantTree: a node the check no longer locates', '      if (nodes.length === 0) return', '      if (nodes.length < 0) return'],
  ['overlapping edits accepted', 'mutantTree: edits that overlap', '      if (list[k].start < list[k - 1].end) return', '      if (false) return'],
  ['an unchanged file accepted', 'mutantTree: edits that change nothing', '    if (text === q.text(rel)) return', '    if (false) return'],
  ['a mutant that does not parse accepted', 'mutantTree: edits that leave a file that does not parse', '    if (errors !== null && errors.length >', '    if (false && errors.length >'],
  ['a node from another text accepted', 'mutantTree: a node located in another text', '        if (!q.exists(rel) || q.text(rel) !== sf.text) return', '        if (!q.exists(rel)) return'],
  ['a statement removed as null', 'removed: nothing for a statement', '  if (ts.isStatement(node) || (p &&', '  if ((p &&'],
  ['a lost anchor counted as caught', 'mutantCaught: a lost anchor', '  if (built.reason) return [false, built.reason];', "  if (built.reason) return [true, ''];"],
  ['a throw in the check let through', 'mutantCaught: a check that throws', '    return [false, `the check threw on the mutant: ${e && e.message}`];', '    throw e;'],
  ['a folder that only starts like the screen\'s counted', 'isScreenPart: never a folder', '  const folder = `${SCREENS_DIR}/${partsFolderName(name)}/`;', '  const folder = `${SCREENS_DIR}/${partsFolderName(name)}`;'],
  ['the first of several holders taken', 'partHolding: the route file when', '  return holders.length === 1 ? holders[0] : parts[0];', '  return holders[0] ?? parts[0];'],
  ['a section\'s JSX left where it is written as well', 'composedText: each section\'s JSX is in the reading once', '      edit(def.rel, body.node.getStart(defSf), body.node.end, DRAWN_IN_SCREEN);\n', ''],
  ['a section\'s JSX put before its element', 'composedText: each section\'s JSX follows its element', '      edit(host, child.end, child.end, body.text);', '      edit(host, child.getStart(sf), child.getStart(sf), body.text);'],
  ['the route file counted as a sub-screen', 'subScreens: the routes the routes file registers', '    if (rel === null || rel === route || !isScreenPart(name, rel)) continue;', '    if (rel === null || !isScreenPart(name, rel)) continue;'],
  ['a component from outside the screen\'s parts counted as a sub-screen', 'subScreens: never the route file itself', '    if (rel === null || rel === route || !isScreenPart(name, rel)) continue;', '    if (rel === null || rel === route) continue;'],
  ['a type-only import counted as a sub-screen', 'subScreens: never the route file itself', '    const imported = q.imports(ROUTES_FILE).find((i) => i.local === component.text && !i.typeOnly);', '    const imported = q.imports(ROUTES_FILE).find((i) => i.local === component.text);'],
  ['the routes file\'s local name taken for the component', 'subScreens: the component is named as the part defines it', '    out.push({ route: routeName.text, component: imported.imported, rel });', '    out.push({ route: routeName.text, component: component.text, rel });'],
  ['push not followed', 'subScreensReached: a sub-screen is reached', "  for (const callee of ['navigate', 'push']) {", "  for (const callee of ['navigate']) {"],
  ['a sub-screen\'s own calls not followed', 'subScreensReached: a sub-screen is reached', '      queue.push(functionIn(q, [sub.rel], sub.component).node);\n', ''],
  ['every registered sub-screen counted as reached', 'subScreensReached: a route named only through a variable', '  return { reached: subs.filter((s) => reached.has(s.route)).map((s) => s.route), unreached: subs.filter((s) => !reached.has(s.route))', '  return { reached: subs.map((s) => s.route), unreached: subs.filter(() => false)'],
  ['a route named through a variable followed', 'subScreensReached: a route named only through a variable', '      if (first && ts.isStringLiteralLike(first)) out.push(first.text);', "      if (first) out.push(ts.isStringLiteralLike(first) ? first.text : 'DeskLost');"],
  ['a sub-screen\'s sections not written out', 'composedText: a sub-screen\'s sections are written out', '    writeOut(sub.rel, body.node);\n', ''],
  ['a section drawn in two places taken out twice', 'composedText: a section drawn in two places', '    if (start !== end && list.some((e) => e.start === start && e.end === end)) return;\n', ''],
  ['a sub-screen that returns no element accepted', 'composedText: a sub-screen that returns no element throws', '    if (body === null || !(ts.isJsxElement(body.node) ||', '    if (false && !(ts.isJsxElement(body.node) ||'],
  ['readScreen without the sub-screens', 'composedText: a sub-screen\'s sections are written out', '  return composedText(q, screenParts(q, name), { component: `${name}Screen`, root, subScreens: subScreens(q, name).map((s) => s.component) });', '  return composedText(q, screenParts(q, name), { component: `${name}Screen`, root });'],
  ['a refusal that goes on accepted', 'gateBefore: a refusal that does not leave', '  if (!exit || !(ts.isReturnStatement(exit) || ts.isThrowStatement(exit))) out.problems.push', '  if (false) out.problems.push'],
  ['a gate after the call accepted', 'gateBefore: a gate after the call', '  const before = callsUnder(q, fn, gate).filter((c) => c.node.end <= node.getStart());', '  const before = callsUnder(q, fn, gate);'],
  ['a gate in an inner function accepted', 'gateBefore: a gate in a function written inside', '  const own = before.filter((c) => functionAround(c.node) === fn);', '  const own = before;'],
  ['any truthy answer counted as caught', 'mutantCaught: only true counts', '    const caught = isCaught(built.tree) === true;', '    const caught = Boolean(isCaught(built.tree));'],
];

console.log('');
console.log('check-screen-parts: mutants of the helper');
for (const [label, expected, from, to] of MUTANTS) {
  // A mutation that was not made proves nothing: a missing anchor fails here, and so does one written more than once.
  const places = HELPER.split(from).length - 1;
  if (places !== 1) {
    check(`mutant caught: ${label}`, false, `mutation anchor ${places === 0 ? 'not found' : `found ${places} times`} in screen-parts.mjs: ${from}`);
    continue;
  }
  const failing = [];
  let loadError = null;
  try {
    const lib = await helperMutant(from, to);
    await runChecks(lib, (name, ok) => {
      if (!ok) failing.push(name);
    });
  } catch (e) {
    loadError = String(e && e.message);
  }
  check(`mutant caught: ${label} (by "${expected}…")`, loadError === null && failing.some((name) => name.startsWith(expected)),
    loadError !== null ? `the mutant did not run: ${loadError}` : `failing: ${JSON.stringify(failing)}`);
}

console.log('');
console.log(`check-screen-parts: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

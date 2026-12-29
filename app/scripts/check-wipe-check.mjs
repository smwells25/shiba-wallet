// Entirely OFFLINE: the owner's device check before "Wipe wallet from this
// device" in Settings.
//
// The last confirmation of the wipe hands three effects to
// src/screens/settings/wipe-flow.ts wipeAfterDeviceCheck: the device check
// (requireLocalAuth with the wipe's own reason sentence and a target that
// opens no secret), the wipe itself, and what a refused check says. This
// suite shows:
//
//   1. by behaviour, with stand-ins for the device check: the check is asked
//      first, with the reason it is given; the wipe runs only after it passed
//      (also when the device has no check to show: { ok: true, gated:
//      false }); a cancelled check and a failed check each call only
//      `refused`, and with the wallet's real wipe lists (./wipe-harness.mjs)
//      as the wipe on an in-memory store, nothing in the store is written or
//      removed; a check that throws wipes nothing;
//   2. by behaviour of the real key vault (src/wallet/storage.ts): the
//      target the flow hands to the device check opens nothing, reads and
//      writes no secure-store item and shows no prompt, whatever approval
//      target is set, while the default target would open the phrase;
//   3. by the structure of the Settings screen's parts (./screen-parts.mjs):
//      the wallet's `wipe` is called in one place only, inside the wipe step
//      handed to wipeAfterDeviceCheck, and never handed on as a value; that
//      step is handed to nothing else; every call of the flow passes the
//      device check, the refusal handler and the wipe's own reason
//      sentence; the device check calls requireLocalAuth with the reason it
//      is given and the flow's target; and neither the refusal handler nor
//      the flow can reach a function that writes or removes stored data;
//      each import is read as the file it resolves to, so a part written
//      anywhere in the screen's folder (a sub-screen of its own) is held to
//      the same modules;
//   3b. the wipe step calls the wallet's wipe and does nothing else: the
//      revealed recovery phrase is the state of the Accounts and backup
//      sub-screen alone, and the Danger zone's route is opened only by the
//      index, so that sub-screen is unmounted before the wipe can be reached;
//   3d. the dialogs, by structure over the same parts: every call of the flow
//      is the onPress of the destructive "Wipe wallet" button of the "Are you
//      absolutely sure?" dialog, which is opened only by the destructive
//      "Continue" button of the "Wipe wallet?" dialog, each dialog with a
//      cancel button that does nothing;
//   3c. across the whole app (every file under src, App.tsx and index.ts):
//      Settings is the only file that takes `wipe` from useWallet(), under
//      any name; no file reads a wipe member of the context or the context
//      itself, and every useWallet() is destructured so the scan sees each
//      member taken; wipeBothWallets and deleteMnemonic are called only in
//      the wallet context's wipe, and removePhrase and the imported keys'
//      removeAll only in their listed places;
//   3e. the sub-screens: the wipe is taken from useWallet() only by the
//      Danger zone's sub-screen, the recovery phrase only by the Accounts and
//      backup sub-screen and the app lock's section; the reveal's capture
//      block, its dialog and its device check; every Settings route is
//      registered in the branch App.tsx draws while a wallet exists; and no
//      route or navigator sets getId or UNSTABLE_routeNamesChangeBehavior;
//   4. the reason sentence and the refusal's sentences, in English and in
//      the Spanish draft.
//
// Each rule is shown to fail on a mutant: the wipe before the prompt, the
// prompt's result not read, a second path to the wipe without the prompt,
// the cancelled case removing a stored item, the device check faked, the
// reason sentence swapped, the target that opens the phrase, the flow or the
// device check taken from another module, each dialog skipped, renamed or
// left without its cancel button, and each rule of the sub-screens broken.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wipe-check.mjs

import { posix } from 'node:path';
import ts from 'typescript';
import { check, failed, mutantLoader, memoryStore, passed } from './harness.mjs';
import { APP_ROOT, appSource, blindSpotKey, reachAudit } from './source-query.mjs';
import { functionIn, isScreenPart, mutantCaught, partHolding, removed, screenParts, subScreens } from './screen-parts.mjs';
import { runWipeList, wipeCallOrder, wipeMemStore } from './wipe-harness.mjs';
import * as flow from '../src/screens/settings/wipe-flow.ts';
import { createKeyVault } from '../src/wallet/storage.ts';
import { addAccount } from '../src/wallet/accounts.ts';
import { addContact } from '../src/wallet/contacts.ts';

const FLOW = 'src/screens/settings/wipe-flow.ts';
const BIOMETRIC = 'src/wallet/biometric.ts';
const SETTINGS = 'src/screens/SettingsScreen.tsx';
const REASON_ID = 'settings.wipe.checkReason';
const loader = mutantLoader({ root: APP_ROOT, tag: 'wipe-check' });

/** A flow module, or the reason it could not be loaded (a lost anchor is a failed check, never an uncaught error). */
async function flowMutant(pairs) {
  try {
    return { mod: await loader.mutate(FLOW, pairs) };
  } catch (e) {
    return { reason: `mutant could not be built: ${e && e.message}` };
  }
}

// ---------------------------------------------------------------------------
// 1. The flow, by behaviour
// ---------------------------------------------------------------------------

/** Runs `run` (a module's wipeAfterDeviceCheck) with a device check that answers `answer`; records every effect in order. */
async function runFlow(run, answer, { wipe = async () => undefined } = {}) {
  const log = [];
  let result;
  let error = null;
  try {
    result = await run('the reason', {
      requireAuth: async (reason) => {
        log.push(`check:${reason}`);
        if (answer instanceof Error) throw answer;
        return answer;
      },
      wipe: async () => {
        log.push('wipe');
        await wipe();
      },
      refused: (message) => log.push(`refused:${message}`),
    });
  } catch (e) {
    error = e;
  }
  return { log, result, error };
}

const PASSED = { ok: true, gated: true };
const NO_CHECK_ON_DEVICE = { ok: true, gated: false };
const CANCELLED = { ok: false, message: 'Authentication cancelled.' };
const FAILED = { ok: false, message: 'Authentication failed (lockout).' };

/** The flow's behaviour as a list of problems (empty when every case holds); used for the real module and its mutants. */
async function flowProblems(run) {
  const problems = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ok = await runFlow(run, PASSED);
  if (!same(ok.log, ['check:the reason', 'wipe']) || ok.result !== 'wiped') problems.push(`passed check: ${JSON.stringify(ok.log)} ${ok.result}`);
  const none = await runFlow(run, NO_CHECK_ON_DEVICE);
  if (!same(none.log, ['check:the reason', 'wipe']) || none.result !== 'wiped') problems.push(`no check on the device: ${JSON.stringify(none.log)} ${none.result}`);
  for (const [name, answer] of [['cancelled', CANCELLED], ['failed', FAILED]]) {
    const r = await runFlow(run, answer);
    if (!same(r.log, ['check:the reason', `refused:${answer.message}`]) || r.result !== 'refused') problems.push(`${name} check: ${JSON.stringify(r.log)} ${r.result}`);
  }
  const thrown = await runFlow(run, new Error('the prompt broke'));
  if (thrown.log.includes('wipe') || thrown.error === null) problems.push(`a check that throws: ${JSON.stringify(thrown.log)}`);
  return problems;
}

console.log('check-wipe-check: the last step of the wipe, by behaviour (src/screens/settings/wipe-flow.ts)');
{
  const problems = await flowProblems(flow.wipeAfterDeviceCheck);
  check('the device check is asked first, with the reason given; the wipe runs only after it passed (also where the device shows no check: gated false); a cancelled or failed check calls only `refused` with its message; a check that throws wipes nothing',
    problems.length === 0, problems.join('; '));

  // The same with the wallet's real wipe lists (read from the wallet provider's wipe, useWipe.ts, by ./wipe-harness.mjs) on an in-memory store.
  const order = wipeCallOrder(appSource.text('src/wallet/wallet-provider/useWipe.ts'));
  const seeded = async () => {
    const seed = memoryStore();
    await addAccount('Second', seed);
    await addContact('eip155:1', 'Alice', `0x${'a1'.repeat(20)}`, { store: seed });
    return wipeMemStore([...seed.map]);
  };
  const snapshot = (store) => JSON.stringify([...store.map].sort());
  const storeCase = async (run, answer) => {
    const store = await seeded();
    const before = snapshot(store);
    const r = await runFlow(run, answer, { wipe: () => runWipeList(order.plain, store) });
    return { store, before, after: snapshot(store), r };
  };
  check('…the wipe lists were read from the wallet provider\'s wipe (useWipe.ts)', order !== null && order.plain.length > 0, String(order && order.plain.length));
  const passedCase = order ? await storeCase(flow.wipeAfterDeviceCheck, PASSED) : null;
  check('a passed check: the real wipe lists run and remove the seeded records',
    passedCase !== null && passedCase.r.result === 'wiped' && passedCase.store.removals.length > 0 && passedCase.store.map.size < JSON.parse(passedCase.before).length,
    passedCase ? `${passedCase.r.result} removals ${passedCase.store.removals.length}` : 'no wipe lists');
  for (const [name, answer] of [['cancelled', CANCELLED], ['failed', FAILED]]) {
    const c = order ? await storeCase(flow.wipeAfterDeviceCheck, answer) : null;
    check(`a ${name} check: nothing in the store is written or removed, and the records are exactly as before`,
      c !== null && c.r.result === 'refused' && c.store.writes.length === 0 && c.store.removals.length === 0 && c.after === c.before,
      c ? `writes ${c.store.writes.length}, removals ${c.store.removals.length}` : 'no wipe lists');
  }

  // Mutants of the flow: each must make the behaviour check above fail.
  const flowMutants = [
    ['MA1 the wipe before the prompt',
      [['  const auth = await steps.requireAuth(reason);\n', '  await steps.wipe();\n  const auth = await steps.requireAuth(reason);\n'],
        ['    return \'refused\';\n  }\n  await steps.wipe();\n', '    return \'refused\';\n  }\n']]],
    ['MA2 the prompt\'s result not read', [['  if (!auth.ok) {', '  if (auth === null) {']]],
    ['MA3 the refused case still wipes', [["    steps.refused(auth.message);\n", "    steps.refused(auth.message);\n    await steps.wipe();\n"]]],
  ];
  for (const [name, pairs] of flowMutants) {
    const m = await flowMutant(pairs);
    check(`${name}: built`, Boolean(m.mod), m.reason ?? '');
    const caught = m.mod ? (await flowProblems(m.mod.wipeAfterDeviceCheck)).length > 0 : false;
    check(`${name}: caught`, caught);
  }
  // The cancelled case removing ONE stored item, by behaviour: the refusal branch removes one record through the wipe
  // lists' first reset only, so the store check (not only the order check) has to see it.
  {
    const m = await flowMutant([["    steps.refused(auth.message);\n", "    steps.refused(auth.message);\n    await (globalThis.__removeOne ?? (async () => undefined))();\n"]]);
    check('MA4 the cancelled case removes one stored item: built', Boolean(m.mod), m.reason ?? '');
    let caught = false;
    if (m.mod && order) {
      const store = await seeded();
      const before = snapshot(store);
      const key = [...store.map.keys()][0];
      globalThis.__removeOne = async () => store.removeItem(key);
      try {
        await runFlow(m.mod.wipeAfterDeviceCheck, CANCELLED, { wipe: () => runWipeList(order.plain, store) });
      } finally {
        delete globalThis.__removeOne;
      }
      caught = !(store.writes.length === 0 && store.removals.length === 0 && snapshot(store) === before);
    }
    check('MA4 the cancelled case removes one stored item: caught by the store check', caught);
  }
}

// ---------------------------------------------------------------------------
// 2. The target handed to the device check opens nothing (the real key vault)
// ---------------------------------------------------------------------------

/** An expo-secure-store stand-in that logs every read, write, removal and system prompt. */
function recordingBackend() {
  const items = new Map();
  const log = [];
  const id = (key, opts) => `${opts?.keychainService ?? 'default'}|${key}`;
  return {
    items,
    log,
    whenUnlockedThisDeviceOnly: 5,
    canUseBiometricAuthentication: () => true,
    async getItemAsync(key, opts) {
      log.push(`get ${key}`);
      const rec = items.get(id(key, opts));
      if (!rec) return null;
      if (rec.auth) log.push(`prompt ${opts?.authenticationPrompt}`);
      return rec.value;
    },
    async setItemAsync(key, value, opts) {
      log.push(`set ${key}`);
      if (opts?.requireAuthentication) log.push(`prompt ${opts.authenticationPrompt}`);
      items.set(id(key, opts), { value, auth: Boolean(opts?.requireAuthentication) });
    },
    async deleteItemAsync(key, opts) {
      log.push(`delete ${key}`);
      items.delete(id(key, opts));
    },
  };
}

// The public BIP-39 test phrase (eleven "abandon" and "about"), built at run time.
const PHRASE = `${Array(11).fill('abandon').join(' ')} about`;

/** What opening the vault with `target` does: the gate's answer and every secure-store call, on a vault in each state. */
async function targetProblems(target) {
  const problems = [];
  const cases = [
    ['a standard phrase, automatic protection on', { policy: 'automatic' }, false, { kind: 'phrase' }],
    ['a protected phrase', {}, true, { kind: 'phrase' }],
    ['a protected phrase, an imported account active', {}, true, { kind: 'imported', slot: 0 }],
  ];
  for (const [name, options, protect, active] of cases) {
    const backend = recordingBackend();
    const vault = createKeyVault(backend, options);
    await vault.saveNewPhrase(PHRASE);
    if (protect) await vault.upgrade();
    vault.setApprovalTarget(active);
    backend.log.length = 0;
    const before = JSON.stringify([...backend.items]);
    const gate = await vault.openPhraseForApproval('Approve wiping the wallet from this device', target);
    if (gate.kind !== 'fallback' || backend.log.length > 0 || JSON.stringify([...backend.items]) !== before) {
      problems.push(`${name}: ${gate.kind}, ${JSON.stringify(backend.log)}`);
    }
  }
  return problems;
}

console.log('check-wipe-check: the target of the device check opens no secret (src/wallet/storage.ts, the real vault)');
{
  check('the flow\'s target is { kind: \'none\' }, frozen', JSON.stringify(flow.WIPE_CHECK_TARGET) === '{"kind":"none"}' && Object.isFrozen(flow.WIPE_CHECK_TARGET));
  const problems = await targetProblems(flow.WIPE_CHECK_TARGET);
  check('with it the vault answers "fallback" (the device\'s own prompt) and reads, writes and removes no secure-store item and shows no system prompt: a standard phrase under automatic protection, a protected phrase, an imported account active',
    problems.length === 0, problems.join('; '));
  // Why the target matters: the default one opens the phrase (a read and a system prompt), or moves it first (writes).
  const defaultProblems = await targetProblems(undefined);
  check('…while the default target would read the vault, prompt, or move the phrase into protected storage first (3 of 3 cases)', defaultProblems.length === 3, defaultProblems.join('; '));
  const m = await flowMutant([["Object.freeze({ kind: 'none' })", "Object.freeze({ kind: 'phrase' })"]]);
  check('MA5 the target that opens the phrase: built', Boolean(m.mod), m.reason ?? '');
  check('MA5 the target that opens the phrase: caught', m.mod ? (await targetProblems(m.mod.WIPE_CHECK_TARGET)).length > 0 : false);
}

// ---------------------------------------------------------------------------
// 3. The Settings screen: one path to the wipe, through the device check
// ---------------------------------------------------------------------------

/** Every identifier `name` in `sf` that is a use (not a declaration, a property name, a member name or an import). */
function usesIn(sf, name) {
  const out = [];
  const visit = (n) => {
    if (ts.isTypeNode(n) || ts.isImportDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (ts.isIdentifier(n) && n.text === name) {
      const p = n.parent;
      const declaration = (ts.isVariableDeclaration(p) || ts.isBindingElement(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p)) && p.name === n;
      const propertyName = (ts.isPropertyAssignment(p) && p.name === n) || (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isBindingElement(p) && p.propertyName === n);
      if (!declaration && !propertyName) out.push(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** The nearest named function around a node ('const x = (...) => ...' or a declaration), or null. */
function enclosingFunctionName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) return p.parent.name.text;
  }
  return null;
}

/** For an identifier used as a property value: { property, call } when the object is an argument of a call of `callee`. */
function propertyOfCallArgument(node, callee) {
  const prop = node.parent;
  if (!ts.isPropertyAssignment(prop) || prop.initializer !== node) return null;
  const obj = prop.parent;
  const call = obj.parent;
  if (!ts.isObjectLiteralExpression(obj) || !call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== callee) return null;
  return { property: prop.name.getText(prop.getSourceFile()), call };
}

/** The calls of `callee` (a plain name) in a file. */
function plainCalls(sf, callee) {
  const out = [];
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === callee) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** The import of `name` in a file: the module it comes from, or null. */
function importedFrom(q, rel, name) {
  return q.imports(rel).find((i) => i.local === name && !i.typeOnly)?.module ?? null;
}

/** The file the import of `name` in a file resolves to (whichever file of the screen imports it, from wherever), or the module as written when it resolves to no file of the app. */
function importedFile(q, rel, name) {
  const module = importedFrom(q, rel, name);
  return module === null ? null : q.resolveModule(rel, module) ?? module;
}

/** Problems with the wipe's path in Settings (empty when every rule holds). */
function settingsWipeProblems(q) {
  const problems = [];
  const parts = screenParts(q, 'Settings');
  const files = parts.map((rel) => ({ rel, sf: q.parse(rel) }));
  // (a) The context's wipe: destructured from useWallet(), then only ever called, and only inside wipeNow.
  let fromContext = 0;
  for (const { sf } of files) {
    const visit = (n) => {
      if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === 'wipe' && !n.propertyName) {
        const decl = n.parent.parent;
        if (ts.isVariableDeclaration(decl) && decl.initializer && ts.isCallExpression(decl.initializer) && decl.initializer.expression.getText(sf) === 'useWallet') fromContext += 1;
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  if (fromContext !== 1) problems.push(`the wallet's wipe is taken from useWallet() ${fromContext} times (expected once)`);
  for (const { rel, sf } of files) {
    for (const use of usesIn(sf, 'wipe')) {
      const line = sf.getLineAndCharacterOfPosition(use.getStart(sf)).line + 1;
      const called = ts.isCallExpression(use.parent) && use.parent.expression === use;
      if (!called) problems.push(`${rel}:${line} the wallet's wipe is handed on as a value`);
      else if (enclosingFunctionName(use) !== 'wipeNow') problems.push(`${rel}:${line} the wallet's wipe is called outside wipeNow (in ${enclosingFunctionName(use)})`);
    }
  }
  // (b) wipeNow is handed only to wipeAfterDeviceCheck, as its wipe step, and is never called directly.
  let wipeNowHanded = 0;
  for (const { rel, sf } of files) {
    for (const use of usesIn(sf, 'wipeNow')) {
      const line = sf.getLineAndCharacterOfPosition(use.getStart(sf)).line + 1;
      const at = propertyOfCallArgument(use, 'wipeAfterDeviceCheck');
      if (at && at.property === 'wipe') wipeNowHanded += 1;
      else problems.push(`${rel}:${line} wipeNow is used other than as the wipe step of wipeAfterDeviceCheck`);
    }
  }
  if (wipeNowHanded === 0) problems.push('wipeNow is not handed to wipeAfterDeviceCheck');
  // (c) Every call of the flow: the real flow module, the wipe's reason sentence, the device check and the refusal handler.
  let flowCalls = 0;
  for (const { rel, sf } of files) {
    for (const call of plainCalls(sf, 'wipeAfterDeviceCheck')) {
      flowCalls += 1;
      const line = sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1;
      const from = importedFile(q, rel, 'wipeAfterDeviceCheck');
      if (from !== FLOW) problems.push(`${rel}:${line} wipeAfterDeviceCheck does not come from ${FLOW} (${from})`);
      const reason = call.arguments[0]?.getText(sf).replace(/\s+/g, ' ');
      if (reason !== `t('${REASON_ID}')`) problems.push(`${rel}:${line} the reason sentence is ${reason}, not t('${REASON_ID}')`);
      const obj = call.arguments[1];
      const props = {};
      if (obj && ts.isObjectLiteralExpression(obj)) {
        for (const p of obj.properties) if (ts.isPropertyAssignment(p)) props[p.name.getText(sf)] = p.initializer.getText(sf);
      }
      if (props.requireAuth !== 'wipeDeviceCheck') problems.push(`${rel}:${line} requireAuth is ${props.requireAuth}, not wipeDeviceCheck`);
      if (props.refused !== 'onWipeRefused') problems.push(`${rel}:${line} refused is ${props.refused}, not onWipeRefused`);
      if (props.wipe !== 'wipeNow') problems.push(`${rel}:${line} the wipe step is ${props.wipe}, not wipeNow`);
    }
  }
  if (flowCalls === 0) problems.push('wipeAfterDeviceCheck is never called in Settings');
  // (d) The device check: requireLocalAuth from wallet/biometric with the reason it was given and the flow's target.
  try {
    const def = functionIn(q, parts, 'wipeDeviceCheck');
    const sf = def.node.getSourceFile();
    const param = def.node.parameters?.[0]?.name.getText(sf);
    const calls = plainCalls(def.node, 'requireLocalAuth');
    const args = calls.map((c) => c.arguments.map((a) => a.getText(sf)));
    if (calls.length !== 1 || args[0][0] !== param || args[0][1] !== 'WIPE_CHECK_TARGET') problems.push(`wipeDeviceCheck calls requireLocalAuth as ${JSON.stringify(args)} (expected one call with (${param}, WIPE_CHECK_TARGET))`);
    const rel = def.rel;
    if (importedFile(q, rel, 'requireLocalAuth') !== BIOMETRIC) problems.push(`requireLocalAuth comes from ${importedFile(q, rel, 'requireLocalAuth')}`);
    if (importedFile(q, rel, 'WIPE_CHECK_TARGET') !== FLOW) problems.push(`WIPE_CHECK_TARGET comes from ${importedFile(q, rel, 'WIPE_CHECK_TARGET')}`);
  } catch (e) {
    problems.push(`the device check wipeDeviceCheck: ${e && e.message}`);
  }
  return problems;
}

/** Names that write or remove stored data (by their last part): what a refused check must never reach. */
const WRITES = /^(removeItem|setItem|multiRemove|multiSet|mergeItem|clear|deleteItemAsync|setItemAsync|removeStoreItem|writeStoreItem|deleteSecureItem|writeSecureItem|wipe|wipeNow|deleteMnemonic|removePhrase|removeAll|(reset|wipe|forget|delete|remove|save|write)[A-Z]\w*)$/;
const writes = (name) => WRITES.test(String(name).split('.').pop());

// The not-followed places of each audit, each read: Alert.alert is react-native's dialog; the three i18n places are
// the template's own string methods and String(); the flow's three are its parameter's members, the effects Settings
// passes in (checked by rule (c) above).
const REFUSED_BLIND = [
  'Alert.alert (package import react-native)',
  'Object.prototype.hasOwnProperty.call (member of an unknown object: global)',
  'String (unknown binding: global)',
  'template.replace (member of an unknown object: parameter)',
];
const FLOW_BLIND = [
  'steps.refused (member of an unknown object: parameter)',
  'steps.requireAuth (member of an unknown object: parameter)',
  'steps.wipe (member of an unknown object: parameter)',
];

// The handler's `t` is the one useI18n() hands out. Where the file also imports the i18n module's `t`, reach follows
// that name into the module (the three i18n places above); where it does not, the binding is a not-followed place
// of its own. Either way the module's `t` is also audited by itself, and useI18n is checked to hand out exactly
// that `t`, so the handler's real `t` is covered whichever way reach resolves the name.
const T_FROM_HOOK = 't (unknown binding: variable from useI18n .t)';
const I18N = 'src/i18n/index.ts';
const I18N_HOOK = 'src/i18n/useI18n.ts';
const I18N_T_BLIND = REFUSED_BLIND.slice(1);

/** Problems with "useI18n() hands out the i18n module's own t" (empty when it does). */
function hookTProblems(q) {
  const problems = [];
  const imported = q.imports(I18N_HOOK).find((i) => i.local === 't' && !i.typeOnly);
  if (!imported || imported.imported !== 't' || !/^\.\/index(\.ts)?$/.test(imported.module)) problems.push(`useI18n.ts does not import t from ./index (${JSON.stringify(imported ?? null)})`);
  const fn = functionIn(q, [I18N_HOOK], 'useI18n').node;
  const returns = [];
  const visit = (n) => {
    if (ts.isReturnStatement(n)) returns.push(n);
    if (!ts.isFunctionLike(n) || n === fn) ts.forEachChild(n, visit);
  };
  visit(fn);
  const props = returns.length === 1 && returns[0].expression && ts.isObjectLiteralExpression(returns[0].expression) ? returns[0].expression.properties : null;
  const tProps = props ? props.filter((p) => p.name && p.name.getText() === 't') : [];
  if (returns.length !== 1 || !props) problems.push('useI18n does not end in one object literal return');
  else if (tProps.length !== 1 || !ts.isShorthandPropertyAssignment(tProps[0])) problems.push(`useI18n's returned t is ${tProps.map((p) => p.getText()).join(', ') || 'missing'}, not the shorthand t`);
  if (props && props.some((p) => ts.isSpreadAssignment(p))) problems.push('useI18n spreads into its returned object');
  return problems;
}

function refusedAudit(q) {
  const def = functionIn(q, screenParts(q, 'Settings'), 'onWipeRefused');
  const result = q.reach(def.rel, 'onWipeRefused');
  const viaHook = result.notFollowed.some((e) => blindSpotKey(e) === T_FROM_HOOK);
  const audit = reachAudit(result, { forbidden: writes, expected: viaHook ? [REFUSED_BLIND[0], T_FROM_HOOK] : REFUSED_BLIND });
  const tAudit = reachAudit(q.reach(I18N, 't'), { forbidden: writes, expected: I18N_T_BLIND });
  const hook = hookTProblems(q);
  audit.ok = audit.ok && tAudit.ok && hook.length === 0;
  audit.hitText = [audit.hitText, tAudit.hitText && `(the i18n module's t) ${tAudit.hitText}`].filter(Boolean).join('; ');
  audit.blindText = [audit.blindText, tAudit.blindText && `(the i18n module's t) ${tAudit.blindText}`, ...hook].filter(Boolean).join('; ');
  const shows = ['settings.wipe.notWiped.title', 'settings.wipe.notWiped.body'].every((id) => def.node.getText().includes(`'${id}'`));
  return { audit, shows, viaHook };
}
function flowAudit(q) {
  // The flow's own steps are parameters; `steps.wipe` is the one wipe it may call, after the check.
  const result = q.reach(FLOW, 'wipeAfterDeviceCheck');
  return reachAudit(result, { forbidden: (n) => n !== 'steps.wipe' && writes(n), expected: FLOW_BLIND });
}

console.log('check-wipe-check: Settings reaches the wipe only through the device check (screen parts of Settings)');
{
  const q = appSource;
  let problems;
  try {
    problems = settingsWipeProblems(q);
  } catch (e) {
    problems = [`the rule threw: ${e && e.message}`];
  }
  check('the wallet\'s wipe is called once, inside the wipe step handed to wipeAfterDeviceCheck, never handed on; every call of the flow passes the wipe\'s reason, wipeDeviceCheck and onWipeRefused; wipeDeviceCheck calls requireLocalAuth(reason, WIPE_CHECK_TARGET)',
    problems.length === 0, problems.join('; '));
  let refused;
  try {
    refused = refusedAudit(q);
  } catch (e) {
    refused = { audit: { ok: false, hitText: '', blindText: `the audit threw: ${e && e.message}` }, shows: false };
  }
  check('the refusal handler (onWipeRefused) reaches nothing that writes or removes stored data, and shows the refusal\'s title and sentence',
    refused.audit.ok && refused.shows, `${refused.audit.hitText} ${refused.audit.blindText}`);
  let fa;
  try {
    fa = flowAudit(q);
  } catch (e) {
    fa = { ok: false, hitText: '', blindText: `the audit threw: ${e && e.message}` };
  }
  check('the flow itself (wipeAfterDeviceCheck) reaches nothing that writes or removes stored data except the wipe step it is given',
    fa.ok, `${fa.hitText} ${fa.blindText}`);

  const settingsCaught = (t) => settingsWipeProblems(t).length > 0;
  // A literal edit placed in whichever part of the Settings screen holds its anchor, so the mutants follow
  // the wipe's code if it is moved between the screen's files (a lost anchor is still a failed check).
  const S = (from, to) => [partHolding(q, screenParts(q, 'Settings'), from), from, to];
  const lastButton = "                    void wipeAfterDeviceCheck(t('settings.wipe.checkReason'), {\n                      requireAuth: wipeDeviceCheck,\n                      wipe: wipeNow,\n                      refused: onWipeRefused,\n                    }),";
  const screenMutants = [
    ['MS1 a second path: the wipe called directly when there are no records to export', [S("        if (!text) {\n          confirmWipe();", "        if (!text) {\n          void wipe();")]],
    ['MS2 a second path: the wipe step called directly after a failed records read', [S('      () => confirmWipe(),\n    );\n  };', '      () => void wipeNow(),\n    );\n  };')]],
    ['MS3 the last button wipes without the flow', [S(lastButton, '                    void wipeNow(),')]],
    ['MS4 the wallet\'s wipe handed on as a value (the last button\'s wipe step)', [S('                      wipe: wipeNow,\n', '                      wipe: wipe,\n')]],
    ['MS5 the device check faked', [S('                      requireAuth: wipeDeviceCheck,\n', '                      requireAuth: async () => ({ ok: true, gated: false }),\n')]],
    ['MS6 the reason sentence swapped', [S("void wipeAfterDeviceCheck(t('settings.wipe.checkReason'), {", "void wipeAfterDeviceCheck(t('settings.wipe.title'), {")]],
    ['MS7 the device check without the flow\'s target', [S('requireLocalAuth(reason, WIPE_CHECK_TARGET)', 'requireLocalAuth(reason)')]],
    ['MS8 the device check asked with another sentence', [S('requireLocalAuth(reason, WIPE_CHECK_TARGET)', "requireLocalAuth('Reveal recovery phrase', WIPE_CHECK_TARGET)")]],
  ];
  for (const [name, edits] of screenMutants) {
    check(`${name}: caught`, ...mutantCaught(q, edits, settingsCaught));
  }
  // Each wipe import taken from another module: the rule reads the file the import resolves to, wherever the
  // importing part is written (a part in src/screens/settings/ imports the flow as './wipe-flow'). The import
  // edited is the one of the part that uses it: the part that calls the flow, and the part that defines the
  // device check (another part may import the same name for another use, as the reveal does requireLocalAuth).
  const flowCaller = (t) => screenParts(t, 'Settings').find((r) => plainCalls(t.parse(r), 'wipeAfterDeviceCheck').length > 0) ?? null;
  const checkHolder = (t) => functionIn(t, screenParts(t, 'Settings'), 'wipeDeviceCheck').rel;
  const importOf = (t, name, rel) => {
    if (!rel) return null;
    let found = null;
    for (const st of t.parse(rel).statements) {
      if (ts.isImportDeclaration(st) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings) &&
        st.importClause.namedBindings.elements.some((e) => e.name.text === name)) found = st.moduleSpecifier;
    }
    return found;
  };
  for (const [name, edits] of [
    ['MS14 the flow taken from another module', [{ node: (t) => importOf(t, 'wipeAfterDeviceCheck', flowCaller(t)), to: (old) => `${old.slice(0, -1)}-copy${old.slice(-1)}`, what: 'the module the flow is imported from' }]],
    ['MS15 the device check taken from another module', [{ node: (t) => importOf(t, 'requireLocalAuth', checkHolder(t)), to: "'../wallet/biometric-copy'", what: 'the module requireLocalAuth is imported from' }]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, settingsCaught));
  }
  // The cancelled case removing one stored item, in the screen: the refusal handler deletes a record. The import and
  // the statement are placed in whichever part defines the handler, the import's path written from that part.
  const refusalHandler = (t) => functionIn(t, screenParts(t, 'Settings'), 'onWipeRefused');
  /** The import path of an app file (`target`, without its extension) written from the file `rel`. */
  const pathFrom = (rel, target) => {
    const spec = posix.relative(posix.dirname(rel), target);
    return spec.startsWith('.') ? spec : `./${spec}`;
  };
  const addedToRefusal = (importText, statement) => [
    { node: (t) => t.parse(refusalHandler(t).rel).statements[0], to: (old, n) => `${importText(n.getSourceFile().fileName)}\n${old}`, what: 'the first statement of the file that defines onWipeRefused' },
    { node: (t) => refusalHandler(t).node.body.statements[0], to: (old) => `${statement}\n    ${old}`, what: 'the first statement of onWipeRefused' },
  ];
  for (const [name, edits] of [
    ['MS9 the refusal handler removes one stored item (a reset function of the wallet)',
      addedToRefusal((rel) => `import { resetContacts } from '${pathFrom(rel, 'src/wallet/contacts')}';`, 'void resetContacts();')],
    ['MS10 the refusal handler removes one stored item (the storage module directly)',
      addedToRefusal(() => "import AsyncStorage from '@react-native-async-storage/async-storage';", "void AsyncStorage.removeItem('shiba-wallet.contacts.v1');")],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, (t) => !refusedAudit(t).audit.ok));
  }
  // The handler's `t` (useI18n's) changed: handed out as another function, or the i18n module's t removing a record.
  for (const [name, edits] of [
    ['MS12 useI18n hands out another function as t', [[I18N_HOOK, '  return { language, t, tx, localize };', '  return { language, t: tx as typeof t, tx, localize };']]],
    ['MS13 the i18n module\'s t removes one stored item', [
      [I18N, 'export function t(id: StringId, params?: Params): string {\n', "export function t(id: StringId, params?: Params): string {\n  void AsyncStorage.removeItem('shiba-wallet.contacts.v1');\n"],
    ]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, (t) => !refusedAudit(t).audit.ok));
  }
  // The flow removing one stored item on refusal through a module of the wallet: the audit of the flow sees it.
  check('MS11 the flow removes one stored item when the check is refused (an imported reset): caught', ...mutantCaught(q, [
    [FLOW, "import type { ApprovalTarget } from '../../wallet/storage.ts';", "import type { ApprovalTarget } from '../../wallet/storage.ts';\nimport { resetContacts } from '../../wallet/contacts.ts';"],
    [FLOW, '    steps.refused(auth.message);\n', '    steps.refused(auth.message);\n    await resetContacts();\n'],
  ], (t) => !flowAudit(t).ok));
}

// ---------------------------------------------------------------------------
// 3b. The wipe step: the wallet's wipe and nothing else. It no longer hides the
// revealed recovery phrase first, because the phrase's state lives in a
// sub-screen that is unmounted before the Danger zone can be opened from the
// index: the reveal's state is declared once, in the Accounts and backup
// sub-screen; the Danger zone's sub-screen declares none; and the Danger
// zone's route is opened only by the index, never from Accounts and backup.
// ---------------------------------------------------------------------------

const ACCOUNTS_SUB = 'src/screens/settings/SettingsAccountsScreen.tsx';
const DANGER_SUB = 'src/screens/settings/SettingsDangerScreen.tsx';
const DANGER_ROUTE = 'SettingsDanger';

/** The nearest function declaration around a node (a screen's own function), or null. */
function declaredFunctionAround(node) {
  for (let p = node.parent; p; p = p.parent) if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
  return null;
}

/**
 * Every place in the app's code (src, App.tsx, index.ts) that writes the Danger zone's route name as a string, as
 * '<file> <what>': the route's registration ('App.tsx Stack.Screen name'), an entry of a list ('<file> list'), or a
 * navigate or push call ('<file> <function> navigate'); anything else as '<file>:<line> <the text around it>'.
 */
function dangerRouteNamings(q) {
  const out = [];
  for (const rel of [...q.scanTree('src'), ...['App.tsx', 'index.ts'].filter((f) => q.exists(f))]) {
    const sf = q.parse(rel);
    const visit = (n) => {
      if (ts.isStringLiteralLike(n) && n.text === DANGER_ROUTE) {
        const p = n.parent;
        if (ts.isJsxAttribute(p) && p.name.getText(sf) === 'name' && p.parent.parent.tagName.getText(sf) === 'Stack.Screen') out.push(`${rel} Stack.Screen name`);
        else if (ts.isArrayLiteralExpression(p)) out.push(`${rel} list`);
        else if (ts.isCallExpression(p) && p.arguments[0] === n && /\.(navigate|push)$/.test(p.expression.getText(sf))) out.push(`${rel} ${declaredFunctionAround(p)} ${p.expression.getText(sf).split('.').pop()}`);
        else out.push(`${rel}:${q.lineOf(n)} ${p.getText(sf).replace(/\s+/g, ' ').slice(0, 60)}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out.sort();
}
const DANGER_ROUTE_NAMINGS = [
  'App.tsx Stack.Screen name',
  'src/screens/SettingsScreen.tsx SettingsScreen navigate',
  'src/wallet/watch-only.ts list',
  'src/wallet/watch-only.ts list',
];

/** Problems with Settings' wipe step and the reveal's state it no longer touches (empty when every rule holds). */
function wipeStepProblems(q) {
  const problems = [];
  const parts = screenParts(q, 'Settings');
  // The phrase on screen is the `revealed` state; setRevealed is its one setter, declared in Accounts and backup only.
  const pairs = [];
  for (const rel of parts) {
    const sf = q.parse(rel);
    const visit = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) && n.initializer && ts.isCallExpression(n.initializer)) {
        const names = n.name.elements.map((e) => (ts.isBindingElement(e) ? e.name.getText(sf) : ''));
        if (names.includes('setRevealed') || names.includes('revealed')) {
          if (names[0] === 'revealed' && names[1] === 'setRevealed' && /^useState\b/.test(n.initializer.expression.getText(sf))) pairs.push(`${rel} ${declaredFunctionAround(n)}`);
          else problems.push(`the revealed state is declared as ${n.getText(sf).slice(0, 80)} in ${rel}`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  if (JSON.stringify(pairs) !== JSON.stringify([`${ACCOUNTS_SUB} SettingsAccountsScreen`])) {
    problems.push(`the revealed phrase's state ([revealed, setRevealed] = useState) is declared in ${JSON.stringify(pairs)} (expected once, in ${ACCOUNTS_SUB} SettingsAccountsScreen)`);
  }
  const def = functionIn(q, parts, 'wipeNow');
  if (def.rel !== DANGER_SUB) problems.push(`wipeNow is written in ${def.rel}, not ${DANGER_SUB}`);
  const fn = def.node;
  const sf = fn.getSourceFile();
  if (!fn.body || !ts.isBlock(fn.body)) {
    problems.push('wipeNow has no block body');
    return problems;
  }
  const statements = fn.body.statements.map((s) => s.getText(sf).replace(/\s+/g, ' '));
  const want = ['await wipe();'];
  if (JSON.stringify(statements) !== JSON.stringify(want)) problems.push(`wipeNow's statements are ${JSON.stringify(statements)}, not ${JSON.stringify(want)} (the wallet's wipe, nothing else)`);
  if ((fn.parameters ?? []).length !== 0) problems.push('wipeNow takes parameters');
  // The Danger zone's route: opened by the index alone (Accounts and backup never opens it).
  const namings = dangerRouteNamings(q);
  if (JSON.stringify(namings) !== JSON.stringify(DANGER_ROUTE_NAMINGS)) problems.push(`the Danger zone's route is written at ${JSON.stringify(namings)}, not only ${JSON.stringify(DANGER_ROUTE_NAMINGS)}`);
  if (namings.some((x) => x.startsWith(ACCOUNTS_SUB))) problems.push('Accounts and backup names the Danger zone\'s route');
  return problems;
}

console.log('check-wipe-check: the wipe step calls the wallet\'s wipe and nothing else; the recovery phrase it no longer hides is the state of the Accounts and backup sub-screen, unmounted before the index can open the Danger zone');
{
  const q = appSource;
  let problems;
  try {
    problems = wipeStepProblems(q);
  } catch (e) {
    problems = [`the rule threw: ${e && e.message}`];
  }
  check('the step handed to the flow as `wipe` (wipeNow, in the Danger zone sub-screen) is exactly: await wipe(); the revealed phrase\'s state is declared once, in the Accounts and backup sub-screen, none in the Danger zone sub-screen; only the index opens the Danger zone\'s route',
    problems.length === 0, problems.join('; '));
  const stepCaught = (t) => wipeStepProblems(t).length > 0;
  const STEP = '  const wipeNow = async () => {\n    await wipe();\n  };';
  for (const [name, edits] of [
    ['MW1 the revealed state declared in the Danger zone sub-screen too', [[DANGER_SUB, '  const { appPinOn } = usePrefs();\n', '  const { appPinOn } = usePrefs();\n  const [revealed, setRevealed] = React.useState<string | null>(null);\n  void revealed;\n  void setRevealed;\n']]],
    ['MW2 Accounts and backup navigates to the Danger zone\'s route', [[ACCOUNTS_SUB, "onImportKey={() => navigation.navigate('ImportKey')}", "onImportKey={() => navigation.navigate('SettingsDanger')}"]]],
    ['MW3 the wipe step does something else as well (a stored record removed first)', [[DANGER_SUB, STEP, '  const wipeNow = async () => {\n    await AsyncStorage.removeItem(\'shiba-wallet.contacts.v1\');\n    await wipe();\n  };']]],
    ['MW4 the wipe step does not wait for the wipe', [[DANGER_SUB, STEP, '  const wipeNow = async () => {\n    void wipe();\n  };']]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, stepCaught));
  }
}

// ---------------------------------------------------------------------------
// 3d. The two dialogs before the device check
// ---------------------------------------------------------------------------

/** The button object a function sits in as its onPress, and the Alert.alert call whose button list holds it: { button, dialog } or null. */
function buttonAround(fn) {
  const prop = fn && fn.parent;
  const button = prop && prop.parent;
  const list = button && button.parent;
  const dialog = list && list.parent;
  if (!prop || !ts.isPropertyAssignment(prop) || prop.name.getText() !== 'onPress' || prop.initializer !== fn) return null;
  if (!ts.isObjectLiteralExpression(button) || !ts.isArrayLiteralExpression(list) || !ts.isCallExpression(dialog)) return null;
  if (dialog.expression.getText() !== 'Alert.alert' || dialog.arguments[2] !== list) return null;
  return { button, dialog };
}

/** A property of a button object, as written (spacing read as one space), or null. */
const buttonProperty = (button, name) => {
  const p = button.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText() === name);
  return p ? p.initializer.getText().replace(/\s+/g, ' ') : null;
};

/**
 * Problems with the dialogs before the wipe's device check (empty when they hold): every call of
 * wipeAfterDeviceCheck in the parts of Settings is the onPress of the destructive "Wipe wallet" button of the
 * "Are you absolutely sure?" dialog, and that dialog is opened only as the onPress of the destructive "Continue"
 * button of the "Wipe wallet?" dialog; each of the two dialogs also has a cancel button that does nothing.
 */
function wipeDialogProblems(q) {
  const problems = [];
  const DIALOGS = [
    { title: "tx('Are you absolutely sure?')", button: "tx('Wipe wallet')", cancel: "tx('Keep my wallet')" },
    { title: "tx('Wipe wallet?')", button: "tx('Continue')", cancel: "tx('Cancel')" },
  ];
  let calls = 0;
  for (const rel of screenParts(q, 'Settings')) {
    for (const call of plainCalls(q.parse(rel), 'wipeAfterDeviceCheck')) {
      calls += 1;
      const line = q.lineOf(call);
      let fn = call.parent;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      for (const [k, want] of DIALOGS.entries()) {
        const at = buttonAround(fn);
        const step = k === 0 ? 'the flow' : 'the last dialog';
        if (!at) {
          problems.push(`${rel}:${line} ${step} is not opened as the onPress of a button of an Alert.alert dialog`);
          break;
        }
        if (q.normalized(at.dialog.arguments[0]) !== want.title) problems.push(`${rel}:${line} ${step} is opened from the dialog ${q.normalized(at.dialog.arguments[0])}, not ${want.title}`);
        if (buttonProperty(at.button, 'text') !== want.button || buttonProperty(at.button, 'style') !== "'destructive'") {
          problems.push(`${rel}:${line} ${step} is opened by the button ${buttonProperty(at.button, 'text')} (style ${buttonProperty(at.button, 'style')}), not the destructive ${want.button}`);
        }
        const cancels = at.dialog.arguments[2].elements.filter((b) => ts.isObjectLiteralExpression(b) && buttonProperty(b, 'style') === "'cancel'");
        if (cancels.length !== 1 || buttonProperty(cancels[0], 'text') !== want.cancel || buttonProperty(cancels[0], 'onPress') !== null) {
          problems.push(`${rel}:${line} the dialog ${want.title} has no cancel button ${want.cancel} that does nothing`);
        }
        // The next step out: the function the dialog's own call is written in.
        fn = at.dialog.parent;
        while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
        if (k === 1) {
          // The "Are you absolutely sure?" dialog must be opened nowhere else: one call of Alert.alert with its title in the parts.
          const sure = screenParts(q, 'Settings').flatMap((r) => plainCallsOf(q.parse(r), 'Alert.alert')).filter((c) => q.normalized(c.arguments[0] ?? c) === DIALOGS[0].title);
          if (sure.length !== 1) problems.push(`the dialog ${DIALOGS[0].title} is opened ${sure.length} times in Settings (once expected)`);
        }
      }
    }
  }
  if (calls === 0) problems.push('wipeAfterDeviceCheck is never called in Settings');
  return problems;
}

/** The calls of a dotted callee ('Alert.alert') in a file. */
function plainCallsOf(sf, callee) {
  const out = [];
  const visit = (n) => {
    if (ts.isCallExpression(n) && n.expression.getText(sf) === callee) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

console.log('check-wipe-check: the device check is reached only through the two dialogs (screen parts of Settings)');
{
  const q = appSource;
  let problems;
  try {
    problems = wipeDialogProblems(q);
  } catch (e) {
    problems = [`the rule threw: ${e && e.message}`];
  }
  check('every call of the flow is the onPress of the destructive "Wipe wallet" button of the "Are you absolutely sure?" dialog, opened only by the destructive "Continue" button of the "Wipe wallet?" dialog; each dialog has a cancel button that does nothing',
    problems.length === 0, problems.join('; '));
  const dialogCaught = (t) => wipeDialogProblems(t).length > 0;
  const S = (from, to) => [partHolding(q, screenParts(q, 'Settings'), from), from, to];
  const flowCall = (t) => screenParts(t, 'Settings').flatMap((r) => plainCalls(t.parse(r), 'wipeAfterDeviceCheck'))[0] ?? null;
  const fnAround = (n) => {
    let fn = n && n.parent;
    while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
    return fn;
  };
  /** The button of the dialog `steps` levels out from the flow's call (0: "Wipe wallet", 1: "Continue"). */
  const buttonOut = (t, steps) => {
    let fn = fnAround(flowCall(t));
    let at = null;
    for (let k = 0; k <= steps; k++) {
      at = buttonAround(fn);
      if (!at) return null;
      fn = fnAround(at.dialog);
    }
    return at;
  };
  const prop = (at, name) => at?.button.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText() === name)?.initializer ?? null;
  for (const [name, edits] of [
    ['MD1 the second dialog skipped (the first dialog\'s Continue starts the flow itself)', [{
      node: (t) => prop(buttonOut(t, 1), 'onPress'),
      // The Continue button's onPress becomes the Wipe wallet button's: the flow's call, without the dialog between.
      to: (_old, n) => {
        let inner = null;
        const visit = (m) => {
          if (!inner && ts.isCallExpression(m) && m.expression.getText() === 'wipeAfterDeviceCheck') inner = fnAround(m);
          ts.forEachChild(m, visit);
        };
        visit(n);
        return inner ? inner.getText() : 'null';
      },
      what: 'the onPress of the Continue button',
    }]],
    ['MD2 the flow started from the cancel button\'s words ("Keep my wallet")', [{ node: (t) => prop(buttonOut(t, 0), 'text'), to: "tx('Keep my wallet')", what: 'the text of the Wipe wallet button' }]],
    ['MD3 the last button no longer destructive', [{ node: (t) => prop(buttonOut(t, 0), 'style'), to: "'default'", what: 'the style of the Wipe wallet button' }]],
    ['MD4 the second dialog asked under another title', [{ node: (t) => buttonOut(t, 0)?.dialog.arguments[0] ?? null, to: "tx('Wipe now?')", what: 'the title of the last dialog' }]],
    ['MD5 the last dialog without its cancel button', [{
      node: (t) => buttonOut(t, 0)?.dialog.arguments[2].elements.find((b) => ts.isObjectLiteralExpression(b) && b.getText().includes("style: 'cancel'")) ?? null,
      to: "{ text: tx('Keep my wallet'), style: 'default', onPress: () => undefined }", what: 'the cancel button of the last dialog',
    }]],
    ['MD6 the first dialog asked under another title', [{ node: (t) => buttonOut(t, 1)?.dialog.arguments[0] ?? null, to: "tx('Continue?')", what: 'the title of the first dialog' }]],
    ['MD7 the last dialog opened a second time (by the records export, without the first dialog)', [S("                Share.share({ message: text, title: 'Recovery records' }).then(\n                  () => confirmWipe(),",
      "                Share.share({ message: text, title: 'Recovery records' }).then(\n                  () => Alert.alert(tx('Are you absolutely sure?'), '', []),")]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, dialogCaught));
  }
}

// ---------------------------------------------------------------------------
// 3c. The whole app: Settings is the only way to the wallet's wipe
// ---------------------------------------------------------------------------

/** The app's code files, as source-query's own scans read them: everything under src, App.tsx and index.ts. */
const appFiles = (q) => [...q.scanTree('src'), ...['App.tsx', 'index.ts'].filter((f) => q.exists(f))];

/** The nearest named function around a node: a declaration, `const x = () => …`, or `const x = useCallback(() => …)`. */
function namedFunctionAround(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p) || ts.isMethodDeclaration(p)) {
      if (ts.isMethodDeclaration(p) && p.name) return p.name.getText(p.getSourceFile());
      let up = p.parent;
      if (up && ts.isCallExpression(up)) up = up.parent;
      if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
      if (up && ts.isPropertyAssignment(up)) return up.name.getText(up.getSourceFile());
    }
  }
  return null;
}

// The calls that remove the recovery phrase or run a whole wipe list, and every place each may be called today (file,
// the named function around the call). A call anywhere else is a second way to the wipe that the device check does not
// see, and fails. removePhrase and the imported keys' removeAll have two more callers that are not the wipe:
// storage.ts's own wrappers (deleteMnemonic and the imported-key vault's removeAll), and the wallet provider's
// removeDecoyWallet (in its lock hook, useLockActions.ts), which removes the second wallet of the duress design behind the
// current app PIN. The wallet provider's wipe is written in its hook useWipe.ts, which WalletContext.tsx calls once.
const PROVIDER_WIPE = 'src/wallet/wallet-provider/useWipe.ts';
const PROVIDER_LOCK = 'src/wallet/wallet-provider/useLockActions.ts';
const REMOVERS = {
  wipeBothWallets: [`${PROVIDER_WIPE} wipe`],
  deleteMnemonic: [`${PROVIDER_WIPE} wipe`],
  removePhrase: [`${PROVIDER_LOCK} removeDecoyWallet`, 'src/wallet/duress.ts wipeBothWallets', 'src/wallet/storage.ts deleteMnemonic'],
  removeAll: [`${PROVIDER_LOCK} removeDecoyWallet`, `${PROVIDER_WIPE} wipe`, 'src/wallet/duress.ts wipeBothWallets', 'src/wallet/storage.ts removeAll'],
};

/** Problems with the routes to the wallet's wipe across the app (empty when Settings' one binding is the only one). */
function appWipeRouteProblems(q) {
  const problems = [];
  const bindings = [];
  const members = [];
  const removerCalls = Object.fromEntries(Object.keys(REMOVERS).map((k) => [k, []]));
  const useWipeCalls = [];
  for (const rel of appFiles(q)) {
    const sf = q.parse(rel);
    const at = (n) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
    const visit = (n) => {
      // (a) `wipe` taken by destructuring, under its own name or another (`{ wipe: w }`).
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const key = n.propertyName ? n.propertyName.getText(sf) : n.name.getText(sf);
        if (key === 'wipe' || key === "'wipe'" || key === '"wipe"') {
          const decl = n.parent.parent;
          const from = ts.isVariableDeclaration(decl) && decl.initializer ? decl.initializer.getText(sf) : '(not a variable)';
          bindings.push({ where: at(n), rel, text: n.getText(sf), from });
        }
      }
      // (b) `x.wipe` or `x['wipe']`, read or called.
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'wipe') members.push({ where: at(n), text: n.getText(sf) });
      if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === 'wipe') members.push({ where: at(n), text: n.getText(sf) });
      // (c) Every useWallet() result is destructured, so (a) sees each member a file takes; a whole value could be
      // handed on, and its wipe read where this scan does not look.
      if (ts.isCallExpression(n) && n.expression.getText(sf) === 'useWallet') {
        const p = n.parent;
        if (!(ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name) && p.initializer === n)) problems.push(`${at(n)} a whole useWallet() value (${p.getText(sf).replace(/\s+/g, ' ').slice(0, 60)}): the scan cannot follow it`);
      }
      // (d) The context object itself: only its own module may read it (useWallet).
      if (ts.isIdentifier(n) && n.text === 'WalletContext' && rel !== 'src/wallet/WalletContext.tsx' && !ts.isImportSpecifier(n.parent) && !ts.isImportClause(n.parent)) {
        problems.push(`${at(n)} reads WalletContext directly`);
      }
      if (ts.isCallExpression(n) && n.expression.getText(sf) === 'useContext' && n.arguments[0]?.getText(sf) === 'WalletContext' && namedFunctionAround(n) !== 'useWallet') {
        problems.push(`${at(n)} useContext(WalletContext) outside useWallet`);
      }
      // (d2) The wipe's hook: called only by the provider, which takes its wipe from it (see (a)).
      if (ts.isCallExpression(n) && n.expression.getText(sf) === 'useWipe') useWipeCalls.push(`${rel} ${namedFunctionAround(n)}`);
      if (ts.isIdentifier(n) && n.text === 'useWipe' && !(ts.isCallExpression(n.parent) && n.parent.expression === n) &&
        !(ts.isFunctionDeclaration(n.parent) && n.parent.name === n) && !ts.isImportSpecifier(n.parent)) {
        problems.push(`${at(n)} useWipe is handed on as a value`);
      }
      // (e) The removers: their calls, by file and the named function around them.
      if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const last = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
        if (last && Object.hasOwn(REMOVERS, last)) removerCalls[last].push(`${rel} ${namedFunctionAround(n)}`);
      }
      // A remover handed on as a value (not called) could be called anywhere.
      if (ts.isIdentifier(n) && Object.hasOwn(REMOVERS, n.text) && ['wipeBothWallets', 'deleteMnemonic'].includes(n.text)) {
        const p = n.parent;
        const called = ts.isCallExpression(p) && p.expression === n;
        const named = ((ts.isFunctionDeclaration(p) || ts.isVariableDeclaration(p)) && p.name === n) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isPropertyAccessExpression(p);
        if (!called && !named) problems.push(`${at(n)} ${n.text} is handed on as a value`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  // Once app-wide, in one of the Settings screen's parts (screen-parts.mjs), as { wipe } = useWallet().
  const okBinding = (b) => isScreenPart('Settings', b.rel) && b.text === 'wipe' && b.from === 'useWallet()';
  // The provider composes its value from hooks: it takes the wipe once from useWipe, its only caller (d2).
  const providerBinding = (b) => b.rel === 'src/wallet/WalletContext.tsx' && b.text === 'wipe' && /^useWipe\(/.test(b.from);
  const composed = bindings.filter(providerBinding);
  if (composed.length !== 1) problems.push(`the provider takes its wipe from useWipe ${composed.length} times (expected once, in src/wallet/WalletContext.tsx)`);
  if (JSON.stringify(useWipeCalls) !== JSON.stringify(['src/wallet/WalletContext.tsx WalletProvider'])) problems.push(`useWipe is called in ${JSON.stringify(useWipeCalls)}, not only in WalletContext.tsx's WalletProvider`);
  bindings.splice(0, bindings.length, ...bindings.filter((b) => !providerBinding(b)));
  if (bindings.length !== 1 || !okBinding(bindings[0])) problems.push(`the wallet's wipe is taken at ${JSON.stringify(bindings.map((b) => `${b.where} ${b.text} = ${b.from}`))} (expected once, in a part of the Settings screen such as ${SETTINGS}, as { wipe } = useWallet())`);
  const okMembers = members.filter((m) => !(m.where.startsWith(`${FLOW}:`) && m.text === 'steps.wipe'));
  if (okMembers.length > 0) problems.push(`a wipe member is read at ${JSON.stringify(okMembers.map((m) => `${m.where} ${m.text}`))}`);
  if (members.length - okMembers.length !== 1) problems.push(`the flow's own steps.wipe is read ${members.length - okMembers.length} times (expected once)`);
  for (const [name, want] of Object.entries(REMOVERS)) {
    const got = [...new Set(removerCalls[name])].sort();
    if (JSON.stringify(got) !== JSON.stringify([...want].sort())) problems.push(`${name} is called in ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
  }
  return problems;
}

console.log('check-wipe-check: across the app, Settings is the only file that takes the wallet\'s wipe, and the wipe is the only caller of what removes the phrase');
{
  const q = appSource;
  let problems;
  try {
    problems = appWipeRouteProblems(q);
  } catch (e) {
    problems = [`the rule threw: ${e && e.message}`];
  }
  check('no file under src or App.tsx but Settings takes `wipe` from useWallet() (by any name) or reads a wipe member, every useWallet() is destructured, nothing else reads WalletContext; wipeBothWallets and deleteMnemonic are called only in the wallet provider\'s wipe (useWipe.ts, whose hook only WalletContext.tsx calls), and removePhrase and the imported keys\' removeAll only in their listed places',
    problems.length === 0, problems.join('; '));
  check('…the scan reads no JavaScript file it cannot see under src (scriptsNotScanned is empty)', q.scriptsNotScanned('src').length === 0, q.scriptsNotScanned('src').join(', '));
  const routeCaught = (t) => appWipeRouteProblems(t).length > 0;
  // The other screen of the mutants: the welcome screen, which takes one member of the context today.
  const OTHER = 'src/screens/WelcomeScreen.tsx';
  const HOOK = '  const { beginCreate } = useWallet();\n';
  for (const [name, edits] of [
    ['MR1 another screen takes `wipe` from useWallet() and calls it', [[OTHER, HOOK, '  const { beginCreate, wipe } = useWallet();\n  void wipe();\n']]],
    ['MR2 another screen takes it under another name', [[OTHER, HOOK, '  const { beginCreate, wipe: removeEverything } = useWallet();\n  void removeEverything();\n']]],
    ['MR3 another screen keeps the whole context value and calls its wipe', [[OTHER, HOOK, `${HOOK}  const wallet = useWallet();\n  void wallet.wipe();\n`]]],
    ['MR4 another screen reads the context itself', [[OTHER, HOOK, `${HOOK}  void useContext(WalletContext)?.wipe();\n`]]],
    ['MR5 another screen removes the recovery phrase itself', [[OTHER, HOOK, `${HOOK}  void deleteMnemonic();\n`]]],
    ['MR6 another function of the wallet context runs the both-wallets wipe', [[PROVIDER_LOCK, '  const removeDecoyWallet = useCallback(async () => {\n', '  const removeDecoyWallet = useCallback(async () => {\n    await wipeBothWallets(undefined as never);\n']]],
    ['MR7 the duress removal also removes the real wallet\'s phrase', [[PROVIDER_LOCK, '    await vault.removePhrase();\n    await vault.deletePublicAccounts(ALL_CACHE_INDICES);\n', '    await vault.removePhrase();\n    await deleteMnemonic();\n    await vault.deletePublicAccounts(ALL_CACHE_INDICES);\n']]],
    ['MR9 another screen calls the wipe\'s hook itself', [[OTHER, HOOK, `${HOOK}  void useWipe(undefined as never);\n`]]],
    ['MR10 the provider takes the wipe from its hook twice', [['src/wallet/WalletContext.tsx', '  const { wipe } = useWipe({', '  const { wipe: wipeAgain } = useWipe(undefined as never);\n  void wipeAgain;\n  const { wipe } = useWipe({']]],
    // A second taker inside the Settings screen itself (one of its section components, wherever that is
    // written): the rule wants exactly one taker app-wide, not one per file.
    ['MR8 a section of Settings takes `wipe` from useWallet() as well', [{
      node: (t) => functionIn(t, screenParts(t, 'Settings'), 'LanguageSection').node.body.statements[0],
      to: (old) => `const { wipe: alsoWipe } = useWallet();\n  void alsoWipe;\n  ${old}`,
      what: 'the first statement of LanguageSection',
    }]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, routeCaught));
  }
}

// ---------------------------------------------------------------------------
// 3e. The sub-screens of Settings: who takes the wipe and the phrase, the
// reveal, and how the routes are registered
// ---------------------------------------------------------------------------

// The functions that take each member from useWallet(), as '<file> <function>'. The wipe has one taker, the Danger
// zone's sub-screen; the recovery phrase has two, the Accounts and backup sub-screen (the reveal) and the app lock's
// section (its check of the phrase before an app PIN or passphrase is set).
const TAKERS = {
  wipe: [`${DANGER_SUB} SettingsDangerScreen`],
  revealMnemonic: ['src/screens/settings/AppPinSection.tsx AppPinSection', `${ACCOUNTS_SUB} SettingsAccountsScreen`],
};
// The screen-capture block of the revealed phrase, as the Accounts and backup sub-screen writes it: set while a phrase
// is revealed, released by the effect's cleanup when it is hidden or the sub-screen unmounts.
const CAPTURE_EFFECT = "useEffect(() => { if (revealed) { preventScreenCaptureAsync('seed-reveal').catch(() => { }); return () => { allowScreenCaptureAsync('seed-reveal').catch(() => { }); }; } return undefined; }, [revealed])";
// The reveal's dialog and the first two statements of its "Show it" button: the device check on the phrase, and the
// return when it was refused.
const REVEAL_DIALOG = { title: "tx('Show recovery phrase?')", button: "tx('Show it')", cancel: "tx('Cancel')" };
const REVEAL_GATE = [
  "const auth = await requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' });",
  "if (!auth.ok) { Alert.alert(tx('Not revealed'), auth.message); return; }",
];
// Names that would let the navigator keep a screen of the wallet once the wallet is gone (a route's own id, or the
// navigator's handling of route names that change), which the routes below rely on not being there.
const NAVIGATOR_KEEPERS = ['getId', 'UNSTABLE_routeNamesChangeBehavior'];

/** Problems with the sub-screens' rules, by rule (each list empty when its rule holds). */
function subScreenProblems(q) {
  const out = { takers: [], capture: [], reveal: [], branch: [], keepers: [] };
  const files = [...q.scanTree('src'), ...['App.tsx', 'index.ts'].filter((f) => q.exists(f))];
  const taken = Object.fromEntries(Object.keys(TAKERS).map((k) => [k, []]));
  for (const rel of files) {
    const sf = q.parse(rel);
    const visit = (n) => {
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const key = (n.propertyName ?? n.name).getText(sf).replace(/^['"]|['"]$/g, '');
        const decl = n.parent.parent;
        if (Object.hasOwn(TAKERS, key) && ts.isVariableDeclaration(decl) && decl.initializer?.getText(sf) === 'useWallet()') taken[key].push(`${rel} ${declaredFunctionAround(n)}`);
      }
      // The phrase's member is read only by the wallet provider's own files.
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'revealMnemonic' && !rel.startsWith('src/wallet/wallet-provider/') && rel !== 'src/wallet/WalletContext.tsx') {
        out.takers.push(`${rel}:${q.lineOf(n)} reads ${n.getText(sf)}`);
      }
      if (ts.isIdentifier(n) && NAVIGATOR_KEEPERS.includes(n.text)) out.keepers.push(`${rel}:${q.lineOf(n)} ${n.text}`);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  for (const [key, want] of Object.entries(TAKERS)) {
    const got = [...taken[key]].sort();
    if (JSON.stringify(got) !== JSON.stringify(want)) out.takers.push(`${key} is taken from useWallet() in ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
  }
  // The capture block: one effect of Accounts and backup's function, exactly as written above, its two calls taken
  // from expo-screen-capture.
  const accounts = functionIn(q, [ACCOUNTS_SUB], 'SettingsAccountsScreen').node;
  const effects = [];
  const visitEffects = (n) => {
    if (ts.isCallExpression(n) && n.expression.getText() === 'useEffect' && n.getText().includes('ScreenCaptureAsync')) effects.push(q.normalized(n));
    ts.forEachChild(n, visitEffects);
  };
  visitEffects(accounts);
  if (JSON.stringify(effects) !== JSON.stringify([CAPTURE_EFFECT])) out.capture.push(`the capture effects of Accounts and backup are ${JSON.stringify(effects)}, not [${CAPTURE_EFFECT}]`);
  for (const name of ['preventScreenCaptureAsync', 'allowScreenCaptureAsync']) {
    if (importedFrom(q, ACCOUNTS_SUB, name) !== 'expo-screen-capture') out.capture.push(`${name} comes from ${importedFrom(q, ACCOUNTS_SUB, name)}`);
  }
  // The reveal: Accounts and backup calls revealMnemonic once, as the "Show it" button of the reveal's dialog, after
  // the device check on the phrase; the dialog has a cancel button that does nothing.
  const reveals = plainCalls(q.parse(ACCOUNTS_SUB), 'revealMnemonic');
  if (reveals.length !== 1) out.reveal.push(`revealMnemonic is called ${reveals.length} times in ${ACCOUNTS_SUB} (once expected)`);
  for (const call of reveals) {
    let fn = call.parent;
    while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
    const at = buttonAround(fn);
    if (!at) {
      out.reveal.push(`${ACCOUNTS_SUB}:${q.lineOf(call)} the reveal is not the onPress of a button of an Alert.alert dialog`);
      continue;
    }
    if (q.normalized(at.dialog.arguments[0]) !== REVEAL_DIALOG.title) out.reveal.push(`the reveal is opened from the dialog ${q.normalized(at.dialog.arguments[0])}, not ${REVEAL_DIALOG.title}`);
    if (buttonProperty(at.button, 'text') !== REVEAL_DIALOG.button || buttonProperty(at.button, 'style') !== "'destructive'") {
      out.reveal.push(`the reveal is opened by the button ${buttonProperty(at.button, 'text')} (style ${buttonProperty(at.button, 'style')}), not the destructive ${REVEAL_DIALOG.button}`);
    }
    const cancels = at.dialog.arguments[2].elements.filter((b) => ts.isObjectLiteralExpression(b) && buttonProperty(b, 'style') === "'cancel'");
    if (cancels.length !== 1 || buttonProperty(cancels[0], 'text') !== REVEAL_DIALOG.cancel || buttonProperty(cancels[0], 'onPress') !== null) {
      out.reveal.push(`the dialog ${REVEAL_DIALOG.title} has no cancel button ${REVEAL_DIALOG.cancel} that does nothing`);
    }
    const first = fn.body && ts.isBlock(fn.body) ? fn.body.statements.slice(0, 2).map((st) => q.normalized(st)) : [];
    if (JSON.stringify(first) !== JSON.stringify(REVEAL_GATE)) out.reveal.push(`the "Show it" button begins with ${JSON.stringify(first)}, not the device check on the phrase ${JSON.stringify(REVEAL_GATE)}`);
  }
  // The routes: Settings and each of its sub-screens is registered in the branch App.tsx draws while a wallet exists
  // (the other side of `status === 'no-wallet' ? … : …`), so a completed wipe, which sets 'no-wallet', removes every one.
  const app = q.parse('App.tsx');
  const branches = [];
  const visitApp = (n) => {
    if (ts.isConditionalExpression(n) && q.normalized(n.condition) === "status === 'no-wallet'") branches.push(n);
    ts.forEachChild(n, visitApp);
  };
  visitApp(app);
  const settingsRoutes = ['Settings', ...subScreens(q, 'Settings').map((x) => x.route)];
  if (branches.length !== 1) out.branch.push(`App.tsx has ${branches.length} conditions status === 'no-wallet' (one expected)`);
  else {
    const inWalletBranch = [];
    const visitBranch = (n) => {
      if (ts.isJsxAttribute(n) && n.name.getText(app) === 'name' && n.initializer && ts.isStringLiteral(n.initializer) && n.parent.parent.tagName.getText(app) === 'Stack.Screen') inWalletBranch.push(n.initializer.text);
      ts.forEachChild(n, visitBranch);
    };
    visitBranch(branches[0].whenFalse);
    const outside = settingsRoutes.filter((r) => !inWalletBranch.includes(r));
    if (outside.length > 0) out.branch.push(`registered outside the branch drawn while a wallet exists: ${outside.join(', ')}`);
    if (subScreens(q, 'Settings').length !== 11) out.branch.push(`Settings has ${subScreens(q, 'Settings').length} sub-screens registered (11 expected)`);
    const everywhere = [];
    const visitAll = (n) => {
      if (ts.isJsxAttribute(n) && n.name.getText(app) === 'name' && n.initializer && ts.isStringLiteral(n.initializer) && settingsRoutes.includes(n.initializer.text)) everywhere.push(n.initializer.text);
      ts.forEachChild(n, visitAll);
    };
    visitAll(app);
    if (everywhere.length !== settingsRoutes.length) out.branch.push(`the Settings routes are registered ${everywhere.length} times in App.tsx (${settingsRoutes.length} expected, each once)`);
  }
  return out;
}

console.log('check-wipe-check: the sub-screens of Settings (who takes the wipe and the phrase, the reveal, the routes)');
{
  const q = appSource;
  let problems;
  try {
    problems = subScreenProblems(q);
  } catch (e) {
    const threw = [`the rule threw: ${e && e.message}`];
    problems = { takers: threw, capture: threw, reveal: threw, branch: threw, keepers: threw };
  }
  check('the wallet\'s wipe is taken from useWallet() only by the Danger zone sub-screen\'s function; the recovery phrase (revealMnemonic) only by the Accounts and backup sub-screen\'s function and the app lock\'s section, and no other file reads it as a member',
    problems.takers.length === 0, problems.takers.join('; '));
  check('the revealed phrase\'s screen-capture block is the one effect of Accounts and backup on [revealed]: set while a phrase is revealed, released by its cleanup (when it is hidden or the sub-screen unmounts)',
    problems.capture.length === 0, problems.capture.join('; '));
  check('Accounts and backup reveals the phrase only from the destructive "Show it" button of the "Show recovery phrase?" dialog, which has a cancel button that does nothing, and only after the device check on the phrase passed',
    problems.reveal.length === 0, problems.reveal.join('; '));
  check('Settings and each of its 11 sub-screens is registered once, in the branch App.tsx draws while a wallet exists, so the wipe (status \'no-wallet\') removes them all',
    problems.branch.length === 0, problems.branch.join('; '));
  check('no route and no navigator of the app sets getId or UNSTABLE_routeNamesChangeBehavior (either could keep a screen of the wallet after the wipe)',
    problems.keepers.length === 0, problems.keepers.join('; '));

  const caughtBy = (rule) => (t) => subScreenProblems(t)[rule].length > 0;
  const INDEX = 'src/screens/SettingsScreen.tsx';
  const DANGER_LINE = "            <Stack.Screen name=\"SettingsDanger\" component={SettingsDangerScreen} options={{ title: tx('Danger zone') }} />\n";
  const revealCall = (t) => plainCalls(t.parse(ACCOUNTS_SUB), 'revealMnemonic')[0] ?? null;
  const revealButton = (t) => {
    let fn = revealCall(t)?.parent;
    while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
    return fn ? { fn, at: buttonAround(fn) } : null;
  };
  for (const [name, rule, edits] of [
    ['MT1 the index takes `wipe` as well', 'takers', [[INDEX, '  const { activeAccount, accountListUnreadable } = useWallet();', '  const { activeAccount, accountListUnreadable, wipe } = useWallet();\n  void wipe;']]],
    ['MT2 the index takes `wipe` instead of the Danger zone sub-screen', 'takers', [
      [INDEX, '  const { activeAccount, accountListUnreadable } = useWallet();', '  const { activeAccount, accountListUnreadable, wipe } = useWallet();\n  void wipe;'],
      [DANGER_SUB, '  const { wipe, accountList } = useWallet();', '  const { accountList } = useWallet();'],
    ]],
    ['MT3 the Danger zone sub-screen takes the recovery phrase', 'takers', [[DANGER_SUB, '  const { wipe, accountList } = useWallet();', '  const { wipe, accountList, revealMnemonic } = useWallet();\n  void revealMnemonic;']]],
    ['MT4 the capture block not released (the cleanup dropped)', 'capture', [[ACCOUNTS_SUB, "      preventScreenCaptureAsync('seed-reveal').catch(() => {});\n      return () => {\n        allowScreenCaptureAsync('seed-reveal').catch(() => {});\n      };\n", "      preventScreenCaptureAsync('seed-reveal').catch(() => {});\n"]]],
    ['MT5 the capture block not set', 'capture', [[ACCOUNTS_SUB, "      preventScreenCaptureAsync('seed-reveal').catch(() => {});\n      return () => {", '      return () => {']]],
    ['MT6 the capture block not following the revealed phrase (its dependency dropped)', 'capture', [[ACCOUNTS_SUB, '    return undefined;\n  }, [revealed]);', '    return undefined;\n  }, []);']]],
    ['MT7 the reveal\'s dialog skipped (its "Show it" action run at once)', 'reveal', [{
      node: (t) => revealButton(t)?.at?.dialog ?? null,
      to: (_old, n) => `void (${n.arguments[2].elements[1].properties.find((p) => p.name.getText() === 'onPress').initializer.getText()})()`,
      what: 'the reveal\'s dialog',
    }]],
    ['MT8 the reveal\'s dialog without its cancel button', 'reveal', [{
      node: (t) => revealButton(t)?.at?.dialog.arguments[2].elements.find((b) => ts.isObjectLiteralExpression(b) && b.getText().includes("style: 'cancel'")) ?? null,
      to: "{ text: tx('Cancel'), style: 'default', onPress: () => undefined }", what: 'the cancel button of the reveal\'s dialog',
    }]],
    ['MT9 the reveal\'s device check skipped', 'reveal', [{ node: (t) => (revealButton(t)?.fn.body.statements.slice(0, 2) ?? []), to: removed, what: 'the device check of the "Show it" button' }]],
    ['MT10 the Danger zone registered in the branch drawn with no wallet', 'branch', [
      ['App.tsx', DANGER_LINE, ''],
      ['App.tsx', "              options={{ title: tx('Import') }}\n            />\n          </>\n", `              options={{ title: tx('Import') }}\n            />\n${DANGER_LINE}          </>\n`],
    ]],
    ['MT11 a sub-screen registered twice (once more after the branches)', 'branch', [['App.tsx', '        </Stack.Navigator>', `        ${DANGER_LINE.trim()}\n        </Stack.Navigator>`]]],
    ['MT12 the Danger zone\'s route given its own id', 'keepers', [['App.tsx', DANGER_LINE, DANGER_LINE.replace(' />\n', ' getId={() => \'danger\'} />\n')]]],
    ['MT13 the navigator given UNSTABLE_routeNamesChangeBehavior', 'keepers', [['App.tsx', '<Stack.Navigator screenLayout={watchOnlyScreenLayout}>', '<Stack.Navigator screenLayout={watchOnlyScreenLayout} UNSTABLE_routeNamesChangeBehavior="lastUnhandled">']]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, caughtBy(rule)));
  }
}

// ---------------------------------------------------------------------------
// 4. The sentences, in English and in the Spanish draft
// ---------------------------------------------------------------------------

console.log('check-wipe-check: the reason sentence and the refusal, in both languages');
{
  const WANT = {
    'settings.wipe.checkReason': ['Approve wiping the wallet from this device', 'Aprueba borrar la billetera de este dispositivo'],
    'settings.wipe.notWiped.title': ['Not wiped', 'No se borró'],
    'settings.wipe.notWiped.body': ['{reason} Nothing was removed: the wallet and its records are still on this device.',
      '{reason} No se eliminó nada: la billetera y sus registros siguen en este dispositivo.'],
  };
  // catalogEntry, not catalogText: a missing Spanish entry must not pass by falling back to English.
  const wrong = Object.entries(WANT).filter(([id, [en, es]]) => {
    const entry = appSource.catalogEntry(id);
    return entry.en !== en || entry.es !== es;
  });
  check('the wipe\'s reason sentence and the refusal\'s title and sentence (English exact; Spanish draft exact)', wrong.length === 0, wrong.map(([id]) => id).join(', '));
  check('…the reason given to the device check is the wipe\'s own, not the reveal\'s or a send\'s', appSource.catalogText(REASON_ID, 'en') !== 'Reveal recovery phrase');
}

console.log(`\ncheck-wipe-check: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

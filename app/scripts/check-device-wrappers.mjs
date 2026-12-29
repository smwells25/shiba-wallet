// Entirely OFFLINE: the clipboard and the file system behind one wrapper each
// (src/wallet/clipboard.ts for expo-clipboard, src/wallet/file-system.ts for
// expo-file-system), and every call the app makes to the two packages.
//
//   1. the trace covers every file that imports a wrapper or a package
//      (device-call-trace.mjs IMPORTERS), and every such file imports the
//      wrapper, not the package. That only the wrapper imports its package is
//      the rule of check-key-import.mjs (the clipboard) and
//      check-records-backup.mjs (the file system), each with its mutants.
//   2. each wrapper gives the package's own functions, classes and object,
//      and only the names the app uses.
//   3. the record: every unit of those files that uses the clipboard or the
//      file system, run in every world and with each device call in turn
//      failing, and the copied key's sessions on the two views that copy a
//      key, are the same as in fixtures/device-calls.tsv, which was recorded
//      on the tree before the wrappers existed (each of the files imported
//      its package itself). The same row means the same calls, with the same
//      arguments, in the same order, and the same handling of their failures.
//   4. the copied key's clearing, as behaviour: what the clipboard is given,
//      and when, on each view, for each session (device-call-trace.mjs
//      KEY_SESSIONS), against the outline written here.
//   5. mutants, in the wrappers and in the call sites: each must change the
//      record.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import {
  CLIPBOARD_PACKAGE,
  FILE_SYSTEM_PACKAGE,
  IMPORTERS,
  KEY_SESSIONS,
  KEY_VIEWS,
  WRAPPER_OF,
  createTracer,
  keySessionOutline,
  keySessionSteps,
  rowLine,
} from './device-call-trace.mjs';

const FIXTURE = join(APP_ROOT, 'scripts', 'fixtures', 'device-calls.tsv');

// ---------------------------------------------------------------------------
// 1. The files the trace covers.

console.log('check-device-wrappers: the files that use the clipboard or the file system');
{
  const q = appSource;
  const files = [...q.scanTree('src'), ...['App.tsx', 'index.ts'].filter((f) => q.exists(f))];
  const wrappers = Object.values(WRAPPER_OF);
  const users = new Map();
  for (const f of files) {
    for (const load of q.loadsOf(f)) {
      const target = load.module.startsWith('.') ? q.resolveModule(f, load.module) : null;
      const pkg = Object.keys(WRAPPER_OF).find((p) => load.module === p || load.module.startsWith(`${p}/`))
        ?? Object.keys(WRAPPER_OF).find((p) => target === WRAPPER_OF[p]);
      if (!pkg) continue;
      if (!users.has(f)) users.set(f, []);
      users.get(f).push({ pkg, through: target ?? load.module });
    }
  }
  const traced = [...users.keys()].filter((f) => !wrappers.includes(f)).sort();
  check(`the trace covers every file that loads a wrapper or a package (${IMPORTERS.length} files)`,
    JSON.stringify(traced) === JSON.stringify([...IMPORTERS].sort()), JSON.stringify(traced));
  const direct = traced.filter((f) => users.get(f).some((u) => u.through === u.pkg || u.through.startsWith(`${u.pkg}/`)));
  check('each of them loads the wrapper, none the package itself', direct.length === 0, JSON.stringify(direct));
  for (const [pkg, wrapper] of Object.entries(WRAPPER_OF)) {
    const loads = q.loadsOf(wrapper);
    check(`${wrapper} loads ${pkg} and nothing else`, loads.length === 1 && loads[0].module === pkg, JSON.stringify(loads.map((l) => l.module)));
  }
}

// ---------------------------------------------------------------------------
// 2. The wrappers give the package's own objects.

console.log('check-device-wrappers: each wrapper gives the package\'s own objects');
{
  const tracer = createTracer({ root: APP_ROOT });
  const world = { device: () => undefined, deviceEvent: () => undefined, spec: {}, fsSeq: { D: 0, F: 0 } };
  const clipboard = tracer.clipboardStandIn(world);
  const viaClipboard = tracer.loadWrapper(WRAPPER_OF[CLIPBOARD_PACKAGE], CLIPBOARD_PACKAGE, clipboard);
  const clipboardNames = Object.keys(viaClipboard).filter((k) => k !== '__esModule').sort();
  check('the clipboard wrapper gives getStringAsync and setStringAsync, and nothing else',
    JSON.stringify(clipboardNames) === JSON.stringify(['getStringAsync', 'setStringAsync']), JSON.stringify(clipboardNames));
  check('each is expo-clipboard\'s own function', clipboardNames.every((k) => viaClipboard[k] === clipboard[k]));
  const fileSystem = tracer.fileSystemStandIn(world);
  const viaFileSystem = tracer.loadWrapper(WRAPPER_OF[FILE_SYSTEM_PACKAGE], FILE_SYSTEM_PACKAGE, fileSystem);
  const fileSystemNames = Object.keys(viaFileSystem).filter((k) => k !== '__esModule').sort();
  check('the file-system wrapper gives Directory, File and Paths, and nothing else',
    JSON.stringify(fileSystemNames) === JSON.stringify(['Directory', 'File', 'Paths']), JSON.stringify(fileSystemNames));
  check('each is expo-file-system\'s own class or object', fileSystemNames.every((k) => viaFileSystem[k] === fileSystem[k]));
  // The importers use only these names: a namespace import of the clipboard
  // wrapper reaches nothing else, and the file-system names are imported by name.
  const used = new Set();
  for (const rel of IMPORTERS) {
    const text = readFileSync(join(APP_ROOT, rel), 'utf8');
    for (const m of text.matchAll(/\bClipboard\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) used.add(`Clipboard.${m[1]}`);
  }
  check('the files use Clipboard.getStringAsync and Clipboard.setStringAsync only',
    JSON.stringify([...used].sort()) === JSON.stringify(['Clipboard.getStringAsync', 'Clipboard.setStringAsync']), JSON.stringify([...used]));
}

// ---------------------------------------------------------------------------
// 3. The record, against the one taken before the wrappers.

async function recordOf(tracer, files, { sessions = true } = {}) {
  const rows = [];
  for (const rel of files) rows.push(...(await tracer.traceFile(rel)));
  if (sessions) rows.push(...(await tracer.traceSessions()).filter((r) => files.includes(r.file)));
  return rows.map(rowLine);
}

console.log('check-device-wrappers: every call, against the record taken before the wrappers');
const tracer = createTracer({ root: APP_ROOT });
const now = await recordOf(tracer, IMPORTERS);
{
  const before = readFileSync(FIXTURE, 'utf8').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
  const keyOf = (line) => line.split('\t').slice(0, 3).join('\t');
  const beforeByKey = new Map(before.map((l) => [keyOf(l), l]));
  const nowByKey = new Map(now.map((l) => [keyOf(l), l]));
  check(`the record has as many rows as before (${before.length})`, now.length === before.length, `now ${now.length}`);
  check('no row is new and none is missing', before.every((l) => nowByKey.has(keyOf(l))) && now.every((l) => beforeByKey.has(keyOf(l))),
    JSON.stringify([...beforeByKey.keys()].filter((k) => !nowByKey.has(k)).concat([...nowByKey.keys()].filter((k) => !beforeByKey.has(k))).slice(0, 5)));
  for (const rel of IMPORTERS) {
    const mine = before.filter((l) => l.startsWith(`${rel}\t`));
    const differ = mine.filter((l) => nowByKey.get(keyOf(l)) !== l).map(keyOf);
    check(`${rel}: its ${mine.length} rows are the same as before (every call, its arguments and order, every failure's handling)`,
      mine.length > 0 && differ.length === 0, JSON.stringify(differ.slice(0, 3)));
  }
  check('the record is the same, row for row and in order', JSON.stringify(now) === JSON.stringify(before));
}

// ---------------------------------------------------------------------------
// 4. The copied key's clearing, as behaviour.

/** What the clipboard is given, and when, in each session (the key being KEY). */
const EXPECTED_OUTLINE = {
  'copied, then 60 seconds pass': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY)', 'timer t1 set +60000', 'store told: true',
    '(clock +59999)', '(clock +1)', 'timer t1 fired @60000', 'clipboard.setStringAsync("")', 'store told: false',
    '(store)', 'useSyncExternalStore → false',
    '(close)', '(clock +120000)'],
  'copied, then the view closes after 30 seconds': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY)', 'timer t1 set +60000', 'store told: true',
    '(clock +30000)',
    '(close)', 'timer t1 cleared', 'clipboard.setStringAsync("")', 'store told: false',
    '(store)', 'useSyncExternalStore → false', '(clock +120000)'],
  'copied twice, 30 seconds apart': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY)', 'timer t1 set +60000', 'store told: true',
    '(clock +30000)',
    '(copy)', 'timer t1 cleared', 'clipboard.setStringAsync(KEY)', 'timer t2 set +60000', 'store told: true',
    '(clock +30000)', '(clock +29999)', '(clock +1)', 'timer t2 fired @90000', 'clipboard.setStringAsync("")', 'store told: false',
    '(close)'],
  'the copy fails': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY) ✗', '(clock +120000)',
    '(store)', 'useSyncExternalStore → false',
    '(close)'],
  'the overwrite after 60 seconds fails': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY)', 'timer t1 set +60000', 'store told: true',
    '(clock +60000)', 'timer t1 fired @60000', 'clipboard.setStringAsync("") ✗', 'store told: false',
    '(store)', 'useSyncExternalStore → false',
    '(close)'],
  'the overwrite on closing fails': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY)', 'timer t1 set +60000', 'store told: true',
    '(clock +1000)',
    '(close)', 'timer t1 cleared', 'clipboard.setStringAsync("") ✗', 'store told: false',
    '(store)', 'useSyncExternalStore → false', '(clock +120000)'],
  // As it is today: the failed second copy cancels the first copy's timer and
  // schedules none, so the first copy stays on the clipboard (and the mark
  // stays) until the view closes.
  'a second copy fails after a first one succeeded': [
    '(store)', 'useSyncExternalStore → false',
    '(copy)', 'clipboard.setStringAsync(KEY)', 'timer t1 set +60000', 'store told: true',
    '(clock +1000)',
    '(copy)', 'timer t1 cleared', 'clipboard.setStringAsync(KEY) ✗', '(clock +120000)',
    '(store)', 'useSyncExternalStore → true',
    '(close)', 'clearTimeout(t1)', 'clipboard.setStringAsync("")', 'store told: false', 'store told: false',
    '(store)', 'useSyncExternalStore → false'],
};

console.log('check-device-wrappers: the copied key\'s clearing, as behaviour');
check('an outline is written for every session', KEY_SESSIONS.every(([name]) => EXPECTED_OUTLINE[name])
  && Object.keys(EXPECTED_OUTLINE).length === KEY_SESSIONS.length);
for (const view of KEY_VIEWS) {
  const key = Object.values(view.locals)[0];
  for (const [name, failAt, steps] of KEY_SESSIONS) {
    const events = await tracer.runSteps(view.file, { failAt, exists: false }, keySessionSteps(view, steps), { locals: view.locals });
    const outline = keySessionOutline(events, view);
    const want = EXPECTED_OUTLINE[name].map((e) => e.replace('(KEY)', `(${JSON.stringify(key)})`));
    check(`${view.file}: ${name}`, JSON.stringify(outline) === JSON.stringify(want), JSON.stringify(outline));
  }
}

// ---------------------------------------------------------------------------
// 5. Mutants: each must change the record.

const CLIPBOARD_WRAPPER = WRAPPER_OF[CLIPBOARD_PACKAGE];
const FILE_SYSTEM_WRAPPER = WRAPPER_OF[FILE_SYSTEM_PACKAGE];
const wrapperText = (rel, body) => `${readFileSync(join(APP_ROOT, rel), 'utf8').replace(/^export \{[^}]*\} from '[^']+';\n/m, '')}${body}`;
const usersOf = (pkg) => IMPORTERS.filter((rel) => tracer.packagesOf(rel).includes(pkg));

const MUTANTS = [
  ['the clipboard wrapper trims what it copies', CLIPBOARD_WRAPPER, null, wrapperText(CLIPBOARD_WRAPPER, `import * as Pkg from 'expo-clipboard';
export const getStringAsync = Pkg.getStringAsync;
export const setStringAsync = (text: string) => Pkg.setStringAsync(text.trim());
`)],
  ['the clipboard wrapper adds an option to every copy', CLIPBOARD_WRAPPER, null, wrapperText(CLIPBOARD_WRAPPER, `import * as Pkg from 'expo-clipboard';
export const getStringAsync = Pkg.getStringAsync;
export const setStringAsync = (text: string) => Pkg.setStringAsync(text, { inputFormat: Pkg.StringFormat?.PLAIN_TEXT });
`)],
  ['the clipboard wrapper does not pass the empty string on (a copied key would stay)', CLIPBOARD_WRAPPER, null, wrapperText(CLIPBOARD_WRAPPER, `import * as Pkg from 'expo-clipboard';
export const getStringAsync = Pkg.getStringAsync;
export const setStringAsync = (text: string) => (text === '' ? Promise.resolve(true) : Pkg.setStringAsync(text));
`)],
  ['the clipboard wrapper swallows a failed read', CLIPBOARD_WRAPPER, null, wrapperText(CLIPBOARD_WRAPPER, `import * as Pkg from 'expo-clipboard';
export const getStringAsync = () => Pkg.getStringAsync().catch(() => '');
export const setStringAsync = Pkg.setStringAsync;
`)],
  ['the clipboard wrapper swallows a failed copy', CLIPBOARD_WRAPPER, null, wrapperText(CLIPBOARD_WRAPPER, `import * as Pkg from 'expo-clipboard';
export const getStringAsync = Pkg.getStringAsync;
export const setStringAsync = (text: string) => Pkg.setStringAsync(text).catch(() => false);
`)],
  ['the file-system wrapper\'s File does not delete', FILE_SYSTEM_WRAPPER, null, wrapperText(FILE_SYSTEM_WRAPPER, `import { Directory, File as PkgFile, Paths } from 'expo-file-system';
export class File extends PkgFile {
  delete(): void {}
}
export { Directory, Paths };
`)],
  ['the file-system wrapper writes under the documents directory', FILE_SYSTEM_WRAPPER, null, wrapperText(FILE_SYSTEM_WRAPPER, `import { Directory, File, Paths as PkgPaths } from 'expo-file-system';
export const Paths = { cache: PkgPaths.document, document: PkgPaths.document };
export { Directory, File };
`)],
  ['the file-system wrapper drops the options of Directory.create', FILE_SYSTEM_WRAPPER, null, wrapperText(FILE_SYSTEM_WRAPPER, `import { Directory as PkgDirectory, File, Paths } from 'expo-file-system';
export class Directory extends PkgDirectory {
  create(): void {
    super.create();
  }
}
export { File, Paths };
`)],
  ['the file-system wrapper swallows a failed read', FILE_SYSTEM_WRAPPER, null, wrapperText(FILE_SYSTEM_WRAPPER, `import { Directory, File as PkgFile, Paths } from 'expo-file-system';
export class File extends PkgFile {
  text(): Promise<string> {
    return super.text().catch(() => '');
  }
}
export { Directory, Paths };
`)],
  ['the imported key\'s view no longer empties a pending copy when it closes', 'src/components/ImportedKeyReveal.tsx',
    [['      void keyClipboard.clearNow().catch(() => undefined);\n', '']]],
  ['the imported key is copied without the helper that clears it', 'src/components/ImportedKeyReveal.tsx',
    [['keyClipboard.copy(privateKey)', 'Clipboard.setStringAsync(privateKey)']]],
  ['the subscription key\'s copy is cleared after 120 seconds', 'src/components/SubscriptionKeyHandover.tsx',
    [['createClipboardAutoClear({ setString: (text) => Clipboard.setStringAsync(text) })',
      'createClipboardAutoClear({ setString: (text) => Clipboard.setStringAsync(text), delayMs: 120_000 })']]],
  ['the subscription key\'s view no longer empties a pending copy when it closes', 'src/components/SubscriptionKeyHandover.tsx',
    [['      void keyClipboard.clearNow().catch(() => undefined);\n', '']]],
  ['the subscription key file is created without overwrite', 'src/components/SubscriptionKeyHandover.tsx',
    [['    file.create({ overwrite: true });', '    file.create();']]],
  ['Receive copies the address in lower case', 'src/screens/ReceiveScreen.tsx',
    [['await Clipboard.setStringAsync(account.address);', 'await Clipboard.setStringAsync(account.address.toLowerCase());']]],
  ['Import key "Clear clipboard" writes a space', 'src/screens/ImportKeyScreen.tsx', [["Clipboard.setStringAsync('')", "Clipboard.setStringAsync(' ')"]]],
  ['Send marks the address copied before copying it', 'src/screens/SendScreen.tsx',
    [['await Clipboard.setStringAsync(aaAddressInfo.address);\n                  setAaAddressCopied(true);',
      'setAaAddressCopied(true);\n                  await Clipboard.setStringAsync(aaAddressInfo.address);']]],
  ['the watch-address paste is no longer trimmed', 'src/components/AccountsSection.tsx', [['setWatchAddress(text.trim());', 'setWatchAddress(text);']]],
  ['the proof screen\'s paste no longer turns a failure into an empty text', 'src/screens/ProveOwnershipScreen.tsx',
    [["await Clipboard.getStringAsync().catch(() => '')", 'await Clipboard.getStringAsync()']]],
  ['the payment request link\'s copy is no longer awaited', 'src/components/PaymentRequestViews.tsx',
    [['await Clipboard.setStringAsync(built!.uri);', 'void Clipboard.setStringAsync(built!.uri);']]],
  ['the recovery text\'s copy is trimmed', 'src/components/RecoveryViews.tsx',
    [['void Clipboard.setStringAsync(text).then(', 'void Clipboard.setStringAsync(text.trim()).then(']]],
  ['a failed share no longer deletes the record file at once', 'src/components/RecordFileActions.tsx',
    [['  } catch (e) {\n    deleteQuietly(file);\n    throw e;', '  } catch (e) {\n    throw e;']]],
  ['the records backup deletes the picked file on Android too', 'src/screens/RecordsBackupSection.tsx',
    [['    if (copyToCacheDirectory) {', '    if (true || copyToCacheDirectory) {']]],
];

console.log('check-device-wrappers: mutants in the wrappers and the call sites');
const nowByFile = (files) => now.filter((l) => files.some((f) => l.startsWith(`${f}\t`)));
for (const [what, rel, pairs, whole] of MUTANTS) {
  let text = readFileSync(join(APP_ROOT, rel), 'utf8');
  let applied = true;
  if (whole !== undefined) text = whole;
  else {
    for (const [from, to] of pairs) {
      if (!text.includes(from)) applied = false;
      text = text.replace(from, to);
    }
  }
  const files = rel === CLIPBOARD_WRAPPER ? usersOf(CLIPBOARD_PACKAGE) : rel === FILE_SYSTEM_WRAPPER ? usersOf(FILE_SYSTEM_PACKAGE) : [rel];
  let caught = false;
  let why = applied ? 'the record did not change' : 'the mutant\'s anchor is not in the file';
  if (applied) {
    try {
      const mutated = await recordOf(createTracer({ root: APP_ROOT, overlay: { [rel]: text } }), files);
      caught = JSON.stringify(mutated) !== JSON.stringify(nowByFile(files));
    } catch (e) {
      why = `the trace threw: ${e && e.message}`;
    }
  }
  check(`mutant caught (${files.length} file${files.length === 1 ? '' : 's'} traced): ${what}`, applied && caught, caught ? '' : why);
}

console.log(`\ncheck-device-wrappers: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

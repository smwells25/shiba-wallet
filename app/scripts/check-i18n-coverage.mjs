// Phase 29 item 5, slice p29-K: the standing check that every user-facing English literal of the screens and
// components goes through the string accessor (app/src/i18n/index.ts: t, tx, localize, <T>) or is on the one
// allow-list, scripts/fixtures/i18n-coverage-allow.json, with its reason.
//
// What it proves:
//   - the source scan (scripts/i18n-coverage-scan.mjs) finds no literal outside the accessor that the allow-list does
//     not name by file and exact text;
//   - no allow-list entry is stale (each names a text the scan still finds in that file), none is listed twice, and
//     each reason is one of the reasons the fixture explains; an entry "pinned by check-X" names a suite that exists
//     and reads that file (which text it pins was found by migrating the text and watching that suite fail);
//   - every text a `<T>{…}</T>` expression can render — a string literal, or a string constant exported by another
//     module, in any branch of a conditional — is an English table entry, so <T> really translates it;
//   - every header title App.tsx gives a route (options={{ title: … }}) is tx('…') of an English entry, or one of the
//     few literals listed in APP_TITLE_LITERALS below with its reason; a literal pinned by an older suite is listed
//     only when that suite pins it in App.tsx and the route's own screen sets its title through the accessor, so the
//     header the user sees is translated anyway (slice p29-N);
//   - no screen sets its header title to a bare constant (navigation.setOptions({ title: SOME_CONSTANT })): the three
//     screens that did (Connections, Inheritance, Cold signing) were the English headers the device pass p29-emu2
//     found, and they now pass the constant through localize (slice p29-N);
//   - every App.tsx route has a header title: a title option, a hidden header, or a title its screen sets through
//     navigation.setOptions. A route with none shows its route name, which is how the Contacts header stayed
//     "Contacts" in Spanish (device pass p29-emu3; slice p29-Q);
//   - the mutants below are caught: a planted JSX text, a planted text attribute, a planted Alert, a planted template,
//     a <T>{CONSTANT}</T> whose constant is not an entry, a removed allow-list entry and a stale one, an App.tsx title
//     left as a bare literal, a screen title set to a bare constant, the Contacts route without its title and a
//     screen that stops setting the title its route relies on; and a planted text wrapped in <T> (the
//     negative control) is not reported.
//
// What it cannot see (so a clean run is not proof that every screen is in Spanish):
//   - sentences built inside functions and returned (a helper in the screen file, or a wallet or config module that
//     builds a sentence and returns it, such as the alert rule of the Price alerts screen): a return value is not
//     judged;
//   - text held in a local variable or constant of the screen file and rendered later, and an exported constant used
//     inside a template literal;
//   - the message of an error thrown with `new Error('…')` and later shown through `e.message`;
//   - text that reaches a screen through a prop of an unusual name, or through navigation params;
//   - files outside app/src/screens and app/src/components (src/components.tsx, src/ui; of App.tsx only the route titles,
//     and whether each route has one, are read), and header titles a screen builds in a variable or a function
//     (SendScreen's, Solana token send's);
//   - a text the allow-list names: an entry "pinned by check-X" stays English until that pin is revisited (the four
//     Contacts form texts the device pass p29-emu3 heard in English were such entries until slice p29-Q);
//   - whether the Spanish is right: every Spanish string is an unreviewed draft.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { scanApp, coverageFiles } from './i18n-coverage-scan.mjs';
import { checkFailuresOnStdout as check, failed, passed } from './harness.mjs';
import { WC_SHEET_FILES } from './wc-sheet-source.mjs';
import * as I from '../src/i18n/index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
let mutants = 0;
let mutantsCaught = 0;
function caught(name, wasCaught) {
  mutants += 1;
  if (wasCaught) mutantsCaught += 1;
  check(`mutant caught: ${name}`, wasCaught);
}

const isEntry = (text) => I.idOfEnglish(text) !== null || I.localizeIn('es', text) !== text;
const ALLOW = JSON.parse(readFileSync(join(HERE, 'fixtures', 'i18n-coverage-allow.json'), 'utf8'));
const REASON = /^(prompt title|shared or stored text|brand|symbol|same in Spanish|technical|localized where shown|pinned by check-[a-z0-9-]+|not migrated in p29-K)$/;
const reasonKey = (r) => (r.startsWith('pinned by check-') ? 'pinned by check-…' : r);
const keyOf = (file, text) => `${file}\u0000${text}`;

/**
 * The file an allow-list entry names for a finding: its own file, except that the connected-app approval sheet is one
 * unit, its file and the files of its folder (wc-sheet-source.mjs), named by its file, as before it was split.
 */
const SHEET_FILE = WC_SHEET_FILES[0];
const allowFileOf = (file) => (WC_SHEET_FILES.includes(file) ? SHEET_FILE : file);

/** The scan's findings that the allow-list does not name, and the allow-list entries that name nothing. */
function problems(findings, entries) {
  const allowed = new Set(entries.map(([file, text]) => keyOf(file, text)));
  const found = new Set(findings.map((f) => keyOf(allowFileOf(f.file), f.text)));
  return {
    unlisted: findings.filter((f) => !allowed.has(keyOf(allowFileOf(f.file), f.text))),
    stale: entries.filter(([file, text]) => !found.has(keyOf(file, text))),
  };
}

console.log('check-i18n-coverage: the source scan of src/screens and src/components against the one allow-list');
const files = coverageFiles(APP);
const findings = scanApp(APP, isEntry);
const { unlisted, stale } = problems(findings, ALLOW.entries);
check(`the scan reads ${files.length} files and finds ${findings.length} literals outside the accessor, every one on the allow-list`,
  files.length > 50 && unlisted.length === 0,
  unlisted.slice(0, 5).map((f) => `${f.file}:${f.line} [${f.where}] ${JSON.stringify(f.text)}`).join('; '));
check(`no allow-list entry is stale (each of the ${ALLOW.entries.length} still names a text the scan finds in that file)`, stale.length === 0,
  stale.slice(0, 5).map(([file, text]) => `${file} ${JSON.stringify(text)}`).join('; '));
{
  const keys = ALLOW.entries.map(([file, text]) => keyOf(file, text));
  check('no allow-list entry is listed twice, and each is [file, exact text, reason]',
    new Set(keys).size === keys.length && ALLOW.entries.every((e) => e.length === 3 && e.every((x) => typeof x === 'string' && x.length > 0)));
  const badReason = ALLOW.entries.filter(([, , r]) => !REASON.test(r) || !(reasonKey(r) in ALLOW.reasons));
  check('every reason is one the fixture explains', badReason.length === 0, badReason.slice(0, 3).map((e) => e.join(' | ')).join('; '));
  // A device prompt title is the only thing the "prompt title" reason may cover, and every device prompt title found
  // is on the list with that reason.
  const promptKeys = new Set(findings.filter((f) => f.where === 'device prompt').map((f) => keyOf(f.file, f.text)));
  const promptEntries = ALLOW.entries.filter(([, , r]) => r === 'prompt title');
  check(`the ${promptEntries.length} "prompt title" entries are exactly the device prompts' titles the scan finds`,
    promptEntries.length === promptKeys.size && promptEntries.every(([file, text]) => promptKeys.has(keyOf(file, text))));
  // A "pinned by check-X" entry names a suite that exists and reads that file (it names the file). Which source text
  // the suite pins (an exact string, or a regular expression over the source) was found when the slice migrated the
  // text and that suite failed; the text was then put back as it was.
  const pinBad = ALLOW.entries.filter(([file, , r]) => {
    const m = /^pinned by (check-[a-z0-9-]+)$/.exec(r);
    if (!m) return false;
    const suite = join(HERE, `${m[1]}.mjs`);
    return !existsSync(suite) || !readFileSync(suite, 'utf8').includes(file.split('/').pop());
  });
  check('every "pinned by check-X" entry names an existing suite that reads that file', pinBad.length === 0,
    pinBad.slice(0, 5).map((e) => e.join(' | ')).join('; '));
  const counts = {};
  for (const [, , r] of ALLOW.entries) counts[r] = (counts[r] ?? 0) + 1;
  const byKey = {};
  for (const [r, n] of Object.entries(counts)) byKey[reasonKey(r)] = (byKey[reasonKey(r)] ?? 0) + n;
  console.log(`  …the allow-list by reason: ${Object.entries(byKey).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(', ')}`);
  check('the allow-list holds fewer entries than the 1,773 literals the scan found at c6e0446', ALLOW.entries.length < 1773);
}

// Every text a <T>{…}</T> expression can render is an English entry. The leaves of the expression (through
// parentheses and both branches of a conditional) are string literals, or identifiers imported by name from another
// module whose exported value is a string; any other leaf (a call, a local variable) is counted and not resolved.
async function tExpressionProblems(override = {}) {
  const bad = [];
  let resolved = 0;
  let unresolved = 0;
  const moduleCache = new Map();
  for (const file of files) {
    const src = override[file] ?? readFileSync(join(APP, file), 'utf8');
    if (!src.includes('<T>{')) continue;
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const imports = new Map();
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
      const spec = st.moduleSpecifier.text;
      for (const el of st.importClause.namedBindings.elements) imports.set(el.name.text, { spec, name: (el.propertyName ?? el.name).text });
    }
    const leaves = (e) => {
      if (ts.isParenthesizedExpression(e)) return leaves(e.expression);
      if (ts.isConditionalExpression(e)) return [...leaves(e.whenTrue), ...leaves(e.whenFalse)];
      return [e];
    };
    const visits = [];
    (function visit(n) {
      if (ts.isJsxElement(n) && n.openingElement.tagName.getText(sf) === 'T') {
        for (const c of n.children) if (ts.isJsxExpression(c) && c.expression) visits.push(...leaves(c.expression));
      }
      ts.forEachChild(n, visit);
    })(sf);
    for (const leaf of visits) {
      let value = null;
      if (ts.isStringLiteral(leaf) || ts.isNoSubstitutionTemplateLiteral(leaf)) value = leaf.text;
      else if (ts.isIdentifier(leaf) && imports.has(leaf.text)) {
        const { spec, name } = imports.get(leaf.text);
        if (spec.startsWith('.')) {
          const base = join(APP, dirname(file), spec);
          const path = ['', '.ts', '.tsx'].map((x) => `${base}${x}`).find((p) => existsSync(p) && /\.tsx?$/.test(p));
          if (path) {
            if (!moduleCache.has(path)) moduleCache.set(path, await import(pathToFileURL(path).href).catch(() => null));
            const v = moduleCache.get(path)?.[name];
            if (typeof v === 'string') value = v;
          }
        }
      }
      if (value === null) {
        unresolved += 1;
        continue;
      }
      // Punctuation alone (Tokens' "." at the end of a sentence) has nothing to translate.
      if (!/[A-Za-z]{2,}/.test(value)) continue;
      resolved += 1;
      if (!isEntry(value)) bad.push(`${file}: ${leaf.getText(sf)}`);
    }
  }
  return { bad, resolved, unresolved };
}
{
  const { bad, resolved, unresolved } = await tExpressionProblems();
  check(`every text a <T>{…}</T> expression renders is an English entry (${resolved} literals and imported constants resolved; ${unresolved} other leaves, such as calls, not resolved)`,
    bad.length === 0, bad.slice(0, 5).join('; '));
  // That the scan reads the screens is shown by two probes rather than by how many screens still use the form (the
  // screens now ask the string table by key, t('…'), for sentences they used to show as <T>{CONSTANT}</T>): a copy of
  // one screen that shows a constant imported from a wallet module whose value is an English entry must add exactly
  // one resolved text and nothing to report, and a copy that shows an imported constant whose value is no entry must
  // be reported.
  const PROBE_FILE = 'src/screens/WelcomeScreen.tsx';
  const probeOriginal = readFileSync(join(APP, PROBE_FILE), 'utf8');
  const probe = (importLine, name) =>
    `${probeOriginal}\n${importLine}\nexport function ScanProbe() {\n  return <Text><T>{${name}}</T></Text>;\n}\n`;
  const known = await tExpressionProblems({
    [PROBE_FILE]: probe("import { SUBSCRIPTION_KEY_WARNING as PROBE_ENTRY } from '../wallet/subscriptions';", 'PROBE_ENTRY'),
  });
  check('the scan resolves a probe that shows an imported constant whose value is an English entry (one more resolved, nothing reported)',
    known.resolved === resolved + 1 && known.unresolved === unresolved && known.bad.length === bad.length,
    `resolved ${resolved} -> ${known.resolved}, unresolved ${unresolved} -> ${known.unresolved}, reported ${known.bad.length}`);
  const unknown = await tExpressionProblems({
    [PROBE_FILE]: probe("import { USEROP_DROPPED_SENTENCE as PROBE_NOT_AN_ENTRY } from '../wallet/pending-transactions';", 'PROBE_NOT_AN_ENTRY'),
  });
  check('the scan reports a probe that shows an imported constant whose value is no English entry',
    unknown.bad.length === bad.length + 1 && unknown.bad.some((b) => b === `${PROBE_FILE}: PROBE_NOT_AN_ENTRY`),
    unknown.bad.slice(0, 3).join('; '));
}

// Slice p29-N: the header titles. The device pass p29-emu2 saw most App.tsx titles in English: App.tsx is outside the
// scan, and its literal titles never went through the accessor (the headers that did show Spanish were the routes
// whose screen sets its own title through it).
console.log('check-i18n-coverage: header titles (App.tsx and navigation.setOptions)');
// The App.tsx route titles that stay literals, by route: the reason, and for "pinned by check-X" the screen file that
// sets the title the user sees through the accessor.
const APP_TITLE_LITERALS = {
  'Shiba Wallet': { reason: 'brand' },
  NFT: { reason: 'same in Spanish' },
  'Bridge (test networks)': { reason: 'pinned by check-bridge', screen: 'src/screens/BridgeScreen.tsx' },
  'Send with an off-line signer': { reason: 'pinned by check-cold-signing', screen: 'src/screens/ColdSignScreen.tsx' },
  'Lend (test networks)': { reason: 'pinned by check-lending', screen: 'src/screens/LendScreen.tsx' },
  Inbox: { reason: 'pinned by check-inbox', screen: 'src/screens/InboxScreen.tsx' },
};
/** Every `title:` of an object literal in App.tsx: [kind, text] where kind is 'tx', 'literal' or 'other'. */
function appTitles(src) {
  const sf = ts.createSourceFile('App.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out = [];
  (function visit(n) {
    if (ts.isPropertyAssignment(n) && n.name.getText(sf) === 'title' && ts.isObjectLiteralExpression(n.parent)) {
      const v = n.initializer;
      if (ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v)) out.push(['literal', v.text]);
      else if (ts.isCallExpression(v) && v.expression.getText(sf) === 'tx' && v.arguments.length === 1 && ts.isStringLiteral(v.arguments[0])) out.push(['tx', v.arguments[0].text]);
      else out.push(['other', v.getText(sf)]);
    }
    ts.forEachChild(n, visit);
  })(sf);
  return out;
}
const SET_TITLE_ACCESSOR = /navigation\.setOptions\(\{ title: [^\n]*\b(?:t|tx|localize)\(/;
function appTitleProblems(src, read = (f) => readFileSync(join(APP, f), 'utf8')) {
  const bad = [];
  for (const [kind, text] of appTitles(src)) {
    if (kind === 'tx') {
      if (!isEntry(text)) bad.push(`tx('${text}') is not an English entry`);
    } else if (kind === 'literal') {
      const listed = APP_TITLE_LITERALS[text];
      if (!listed) bad.push(`'${text}' is a bare literal`);
      else if (listed.screen) {
        const suite = listed.reason.replace('pinned by ', '');
        if (!read(`scripts/${suite}.mjs`).includes(`title: '${text}'`) && !read(`scripts/${suite}.mjs`).includes(`title: \\'${text}\\'`)) bad.push(`'${text}': ${suite} does not pin it`);
        if (!SET_TITLE_ACCESSOR.test(read(listed.screen))) bad.push(`'${text}': ${listed.screen} does not set its title through the accessor`);
      }
    } else bad.push(`title: ${text}`);
  }
  return bad;
}
/** Screens that set their header title to a bare constant (an upper-case name, not passed through the accessor). */
function bareTitleConstants(overrides = {}) {
  const bad = [];
  for (const file of coverageFiles(APP)) {
    const src = overrides[file] ?? readFileSync(join(APP, file), 'utf8');
    for (const m of src.matchAll(/navigation\.setOptions\(\{ title: ([A-Z][A-Z0-9_]*) \}\)/g)) bad.push(`${file}: ${m[1]}`);
  }
  return bad;
}
// Slice p29-Q: a route that App.tsx gives no title option shows its route name as the header (React Navigation's
// default), whatever the language. The Contacts header read "Contacts" with Spanish active (device pass p29-emu3):
// its route had no title and its screen sets none, and the title checks above only read the titles that are there.
// A route passes when its options give a title or hide the header, or when the screen file it renders sets a title
// through navigation.setOptions (that title is judged by the scan and by bareTitleConstants).
const SCREEN_SETS_TITLE = /navigation\.setOptions\(\{\s*title\b/;
/** The App.tsx routes whose header would show the bare route name: [route name, screen file or null]. */
function untitledRoutes(src, read = (f) => readFileSync(join(APP, f), 'utf8')) {
  const sf = ts.createSourceFile('App.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const files = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
    const spec = st.moduleSpecifier.text;
    if (!spec.startsWith('./src/screens/')) continue;
    for (const el of st.importClause.namedBindings.elements) files.set(el.name.text, `${spec.slice(2)}.tsx`);
  }
  const out = [];
  (function visit(n) {
    const opening = ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n) ? n : null;
    if (opening && opening.tagName.getText(sf) === 'Stack.Screen') {
      const attr = (name) => opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === name);
      const nameAttr = attr('name');
      const route = nameAttr?.initializer && ts.isStringLiteral(nameAttr.initializer) ? nameAttr.initializer.text : '(unnamed)';
      const options = attr('options')?.initializer?.getText(sf) ?? '';
      const component = attr('component')?.initializer;
      const file = component && ts.isJsxExpression(component) && component.expression ? files.get(component.expression.getText(sf)) ?? null : null;
      const titled = /\btitle\s*:/.test(options) || /\bheaderShown\s*:\s*false\b/.test(options);
      if (!titled && (file === null || !existsSync(join(APP, file)) || !SCREEN_SETS_TITLE.test(read(file)))) out.push([route, file]);
    }
    ts.forEachChild(n, visit);
  })(sf);
  return out;
}
const appSrc = readFileSync(join(APP, 'App.tsx'), 'utf8');
{
  const untitled = untitledRoutes(appSrc);
  const routeCount = (appSrc.match(/<Stack\.Screen\b/g) ?? []).length;
  check(`slice p29-Q: every one of the ${routeCount} App.tsx routes has a header title (a title option, a hidden header, or a title its screen sets), so no header shows a bare route name`,
    routeCount >= 40 && untitled.length === 0, untitled.map(([r, f]) => `${r} (${f ?? 'no screen file found'})`).join('; '));
  check('slice p29-Q: the Contacts route\'s title is tx(\'Contacts\'), the English entry whose Spanish is the Settings section\'s name',
    appSrc.includes('<Stack.Screen name="Contacts" component={ContactsScreen} options={{ title: tx(\'Contacts\') }} />') && I.localizeIn('es', 'Contacts') !== 'Contacts');
}
{
  const titles = appTitles(appSrc);
  const bad = appTitleProblems(appSrc);
  check(`every App.tsx route title is tx() of an English entry or a listed literal (${titles.filter(([k]) => k === 'tx').length} through tx, ${titles.filter(([k]) => k === 'literal').length} listed literals)`,
    titles.length >= 30 && bad.length === 0 && Object.values(APP_TITLE_LITERALS).every((l) => REASON.test(l.reason)), bad.join('; '));
  check('…every listed literal is still an App.tsx title (none is stale)', Object.keys(APP_TITLE_LITERALS).every((x) => titles.some(([k, t]) => k === 'literal' && t === x)));
  const bare = bareTitleConstants();
  check('no screen sets its header title to a bare constant (each goes through t, tx or localize)', bare.length === 0, bare.join('; '));
}

// Mutants: the same checks, run on planted copies of one screen and on broken copies of the allow-list.
console.log('check-i18n-coverage: mutants');
{
  const FILE = 'src/screens/WelcomeScreen.tsx';
  const original = readFileSync(join(APP, FILE), 'utf8');
  const plant = (jsx) => `${original}\nexport function PlantedMutant(props: { n: number }) {\n  return ${jsx};\n}\n`;
  const unlistedWith = (jsx) => problems(scanApp(APP, isEntry, { [FILE]: plant(jsx) }), ALLOW.entries).unlisted.filter((f) => f.file === FILE);
  caught('a planted JSX text outside <T> is reported', unlistedWith('<Text>A planted sentence nobody translated.</Text>').some((f) => f.text === 'A planted sentence nobody translated.'));
  caught('a planted text attribute (an accessibility label) is reported', unlistedWith('<View accessibilityLabel="A planted spoken label" />').some((f) => f.text === 'A planted spoken label'));
  caught('a planted Alert title is reported', unlistedWith("<Button title=\"x\" onPress={() => Alert.alert('A planted alert title', 'x')} />").some((f) => f.text === 'A planted alert title'));
  caught('a planted template literal is reported', unlistedWith('<Text>{`A planted ${props.n} template`}</Text>').some((f) => f.where.includes('text')));
  check('negative control: the same planted sentence inside <T> is not reported', unlistedWith('<Text><T>A planted sentence nobody translated.</T></Text>').length === 0);
  const plantedT = (await tExpressionProblems({ [FILE]: plant("<Text><T>{props.n > 1 ? 'Planted and not an entry' : 'Close'}</T></Text>") })).bad;
  caught('a <T>{…}</T> whose text is not an English entry is reported (and its other branch, an entry, is not)',
    plantedT.length === 1 && plantedT[0].includes('Planted and not an entry'));
  // Slice p29-L migrated the last "not migrated" entry, so the mutant removes the first entry of any reason when none
  // is left with that one; removing any listed entry must make the scan report its text again.
  const someEntry = ALLOW.entries.find(([, , r]) => r === 'not migrated in p29-K') ?? ALLOW.entries[0];
  caught('an allow-list entry removed: its text is reported again',
    problems(findings, ALLOW.entries.filter((e) => e !== someEntry)).unlisted.some((f) => f.file === someEntry[0] && f.text === someEntry[1]));
  caught('a stale allow-list entry (a text the scan does not find) is refused',
    problems(findings, [...ALLOW.entries, [FILE, 'A text that is not in this file', 'not migrated in p29-K']]).stale.length === 1);
}
// Slice p29-N: the header-title mutants.
{
  caught('an App.tsx title left as a bare literal is reported (Portfolio)',
    appTitleProblems(appSrc.replace("options={{ title: tx('Portfolio') }}", "options={{ title: 'Portfolio' }}")).some((x) => x.includes("'Portfolio' is a bare literal")));
  caught('an App.tsx title through tx() of a text that is not an entry is reported',
    appTitleProblems(appSrc.replace("tx('Portfolio')", "tx('Portfolio overview')")).some((x) => x.includes('Portfolio overview')));
  caught('a pinned App.tsx literal whose screen sets its title without the accessor is reported (Bridge)',
    appTitleProblems(appSrc, (f) => {
      const s = readFileSync(join(APP, f), 'utf8');
      return f === 'src/screens/BridgeScreen.tsx' ? s.replace("navigation.setOptions({ title: tx('Bridge (test networks)') });", "navigation.setOptions({ title: 'Bridge (test networks)' });") : s;
    }).some((x) => x.includes('BridgeScreen.tsx does not set')));
  const conn = 'src/screens/ConnectionsScreen.tsx';
  caught('a screen title set to a bare constant again is reported (Connections)',
    bareTitleConstants({ [conn]: readFileSync(join(APP, conn), 'utf8').replace('setOptions({ title: localize(CONNECTIONS_SCREEN_TITLE) })', 'setOptions({ title: CONNECTIONS_SCREEN_TITLE })') }).includes(`${conn}: CONNECTIONS_SCREEN_TITLE`));
}
// Slice p29-Q: the untitled-route mutants.
{
  caught('the Contacts route without its title option again is reported (its header would read "Contacts" in Spanish)',
    untitledRoutes(appSrc.replace(" options={{ title: tx('Contacts') }} />", ' />')).some(([r]) => r === 'Contacts'));
  caught('a route without a title option whose screen stops setting its title is reported (Tokens)',
    untitledRoutes(appSrc, (f) => {
      const s = readFileSync(join(APP, f), 'utf8');
      return f === 'src/screens/TokensScreen.tsx' ? s.replace('navigation.setOptions({ title: `Tokens', 'navigation.setOptions({ headerRight: `Tokens') : s;
    }).some(([r]) => r === 'Tokens'));
}
check(`at least six mutants, all caught (${mutantsCaught} of ${mutants})`, mutants >= 6 && mutantsCaught === mutants);

console.log(`\ncheck-i18n-coverage: ${passed} passed, ${failed} failed (${mutants} mutants)`);
if (failed > 0) process.exit(1);

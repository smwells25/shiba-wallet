#!/usr/bin/env node
// A static check that a removable module can really be removed.
//
// A removable module (for now only the phase 31 demonstration, whose design
// document says how it is removed) lives in a few "places": folders and
// files that are deleted whole when the module is removed. Every other line
// in the repository that refers to the module must sit between a pair of
// marker comments, so that removing the module means deleting its places and
// its marked blocks, and nothing else:
//
//   // demo:agent-purchase begin
//   ... lines that refer to the module ...
//   // demo:agent-purchase end
//
// (`#` instead of `//` in YAML and shell files, `<!--` in HTML.) A block may
// not be nested in another block of the same module, and must be closed.
//
// This check fails when a file outside a module's places, outside a marked
// block of that module:
//  - imports from one of the places (a relative import that resolves into
//    one, in any of the forms import, export ... from, import() and
//    require());
//  - imports by name, from the engine package, anything one of the module's
//    engine files exports (for example a protocol module's factory), or uses
//    such a name through a namespace import of the engine;
//  - names one of the places at all (a path or file name in any text, for
//    example a suite registered in the runner);
// and when a module's markers are unbalanced.
//
// What it does not check: Markdown and plain-text documents (the project's
// records describe the module by name and are edited by hand when it is
// removed), binary files, and git-ignored files (it lists the files with
// `git ls-files`, so node_modules, build output and local secrets are never
// read).
//
// The check is NOT part of any module: it stays when a module is removed and
// must still pass then. Its list of modules below is itself inside the
// module's markers, so a removal deletes the entry with everything else.
//
// Its own tests run first, on an in-memory copy of the tree (nothing on disk
// is changed): violations planted in the copy are caught, and the copy with a
// module's places and marked blocks deleted passes.
//
// Usage, from anywhere: node scripts/ci/check-removable-modules.mjs
// It prints one line per check and ends with "N passed, M failed".

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SELF = 'scripts/ci/check-removable-modules.mjs';

/** The engine package's name, and the files through which its index is reached by a relative path. */
const ENGINE_PACKAGE = '@shiba-wallet/chains-evm';
const ENGINE_INDEX_FILES = ['packages/chains-evm/src/index', 'packages/chains-evm/dist/index'];

/**
 * The removable modules.
 *  marker      the word in the marker comments
 *  places      folders (ending in "/") and files deleted whole on removal
 *  names       strings that name the module's places; any occurrence in a
 *              file outside the places and outside a marked block fails
 *  engineFiles files of the module whose exported names may not be imported
 *              from the engine outside a marked block
 */
const MODULES = [
  // demo:agent-purchase begin
  {
    marker: 'demo:agent-purchase',
    places: [
      'demo/agent-purchase/',
      'app/src/demo/agent-purchase/',
      'packages/chains-evm/src/agent-payments/personal-agent.ts',
      'packages/chains-evm/src/agent-payments/x402-exact.ts',
      'packages/chains-evm/test/agent-payments-personal-agent.test.ts',
      'packages/chains-evm/test/agent-payments-x402-exact.test.ts',
      'packages/chains-evm/test/agent-payments-helpers.ts',
      'app/scripts/check-agent-purchase-app.mjs',
      'docs/PERSONAL_AGENT_DEMO.md',
    ],
    names: [
      'demo/agent-purchase',
      'agent-payments/personal-agent',
      'agent-payments/x402-exact',
      'agent-payments-personal-agent',
      'agent-payments-x402-exact',
      'agent-payments-helpers',
      'PERSONAL_AGENT_DEMO',
      'check-agent-purchase-app',
      // The app's feature id, which is also in its string ids. (Its Settings
      // switch, with the string ids settings.agentDemo.* and the component
      // AgentPurchaseDemoSwitch, was removed in slice p32-7b.)
      'agent-purchase-demo',
    ],
    engineFiles: ['packages/chains-evm/src/agent-payments/personal-agent.ts', 'packages/chains-evm/src/agent-payments/x402-exact.ts'],
  },
  // demo:agent-purchase end
];

// ---------------------------------------------------------------------------
// Reading the tree
// ---------------------------------------------------------------------------

const SKIPPED_EXTENSIONS = new Set(['.md', '.txt', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.ttf', '.otf', '.woff', '.woff2', '.jar', '.keystore', '.hex', '.zip', '.gz']);
/** Never read, even if a mistake in .gitignore lists them: local secrets and private records. */
const NEVER_READ = ['.dev-wallet/', 'docs/private/', '.local/'];

function isSkipped(file) {
  return SKIPPED_EXTENSIONS.has(path.extname(file).toLowerCase()) || NEVER_READ.some((p) => file.startsWith(p));
}

/** The repository's tracked and untracked-but-not-ignored text files, as a Map of path to text. */
function readTree(root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const files = new Map();
  for (const file of [...new Set(listed)].sort()) {
    if (isSkipped(file)) continue;
    const full = path.join(root, file);
    let bytes;
    try {
      if (!fs.statSync(full).isFile()) continue;
      bytes = fs.readFileSync(full);
    } catch {
      continue; // Listed but deleted in the working tree.
    }
    if (bytes.subarray(0, 8000).includes(0)) continue; // Binary.
    files.set(file, bytes.toString('utf8'));
  }
  return files;
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

function inPlaces(module, file) {
  return module.places.some((place) => (place.endsWith('/') ? file.startsWith(place) : file === place));
}

/** Same as inPlaces, for a path that may lack its extension or carry a .js for a .ts. */
function resolvesIntoPlaces(module, resolved) {
  const bare = resolved.replace(/\.(m?[jt]sx?|cjs)$/, '');
  return module.places.some((place) => (place.endsWith('/') ? `${resolved}/`.startsWith(place) : place.replace(/\.(m?[jt]sx?|cjs)$/, '') === bare));
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function markerPattern(marker) {
  return new RegExp(`^\\s*(?://|#|<!--|/\\*)\\s*${escapeRegExp(marker)}\\s+(begin|end)\\b`);
}

/**
 * The marked blocks of one file for one module: a Set of covered line
 * numbers (1-based, the marker lines included) and the marker problems.
 */
function markedLines(text, marker) {
  const pattern = markerPattern(marker);
  const covered = new Set();
  const problems = [];
  let open = null;
  text.split('\n').forEach((line, index) => {
    const lineNo = index + 1;
    const m = line.match(pattern);
    if (m?.[1] === 'begin') {
      if (open !== null) problems.push({ line: lineNo, rule: 'marker', detail: `a "${marker} begin" inside the block opened on line ${open}` });
      else open = lineNo;
    }
    if (open !== null) covered.add(lineNo);
    if (m?.[1] === 'end') {
      if (open === null) problems.push({ line: lineNo, rule: 'marker', detail: `a "${marker} end" with no block open` });
      else covered.add(lineNo);
      open = null;
    }
  });
  if (open !== null) problems.push({ line: open, rule: 'marker', detail: `the "${marker} begin" on line ${open} is never closed` });
  return { covered, problems };
}

/** The names an engine file exports (export function / const / class / interface / type / enum, and export { ... }). */
export function exportedNames(text) {
  const names = new Set();
  for (const m of text.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  return names;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

function resolveRelative(file, specifier) {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
}

function isEngineSpecifier(file, specifier) {
  if (specifier === ENGINE_PACKAGE) return true;
  if (!specifier.startsWith('.')) return false;
  const bare = resolveRelative(file, specifier).replace(/\.(m?[jt]s)$/, '');
  return ENGINE_INDEX_FILES.includes(bare) || ENGINE_INDEX_FILES.some((index) => `${bare}/index` === index);
}

/** Every module specifier a file names: [{ specifier, index }]. */
function specifiersOf(text) {
  const found = [];
  const patterns = [
    /\b(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g,
    /\bimport\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
  ];
  for (const pattern of patterns) for (const m of text.matchAll(pattern)) found.push({ specifier: m[2], index: m.index });
  return found;
}

/** Named bindings taken from a specifier: [{ names, specifier, index }]. */
function namedBindingsOf(text) {
  const found = [];
  const split = (list) =>
    list
      .split(',')
      .map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+|\s*:\s*/)[0].trim())
      .filter(Boolean);
  for (const m of text.matchAll(/\b(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2/g)) {
    found.push({ names: split(m[1]), specifier: m[3], index: m.index });
  }
  for (const m of text.matchAll(/\{([^}]*)\}\s*=\s*(?:await\s+)?(?:import|require)\s*\(\s*(['"])([^'"]+)\2\s*\)/g)) {
    found.push({ names: split(m[1]), specifier: m[3], index: m.index });
  }
  return found;
}

/** Namespace imports: [{ alias, specifier }]. */
function namespacesOf(text) {
  const found = [];
  for (const m of text.matchAll(/\bimport\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])([^'"]+)\2/g)) found.push({ alias: m[1], specifier: m[3] });
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:import|require)\s*\(\s*(['"])([^'"]+)\2\s*\)/g)) found.push({ alias: m[1], specifier: m[3] });
  return found;
}

/**
 * Scans a tree (a Map of path to text) for one module. `identifiers` are the
 * names the module's engine files export; by default they are read from the
 * tree itself. Answers the violations: [{ file, line, rule, detail }].
 */
export function scan(files, module, identifiers = moduleIdentifiers(files, module)) {
  const violations = [];
  for (const [file, text] of files) {
    if (inPlaces(module, file)) continue;
    const { covered, problems } = markedLines(text, module.marker);
    for (const p of problems) violations.push({ file, ...p });
    const outside = (line) => !covered.has(line);
    const lines = text.split('\n');

    lines.forEach((line, index) => {
      if (!outside(index + 1)) return;
      const name = module.names.find((n) => line.includes(n));
      if (name) violations.push({ file, line: index + 1, rule: 'names a place', detail: `"${name}" outside a marked block` });
    });

    for (const { specifier, index } of specifiersOf(text)) {
      if (!specifier.startsWith('.')) continue;
      const line = lineOf(text, index);
      if (outside(line) && resolvesIntoPlaces(module, resolveRelative(file, specifier))) {
        violations.push({ file, line, rule: 'imports from a place', detail: `"${specifier}" outside a marked block` });
      }
    }

    if (identifiers.size === 0) continue;
    for (const { names, specifier, index } of namedBindingsOf(text)) {
      if (!isEngineSpecifier(file, specifier)) continue;
      const line = lineOf(text, index);
      const hits = names.filter((n) => identifiers.has(n));
      if (hits.length && outside(line)) violations.push({ file, line, rule: "imports the module's engine names", detail: `${hits.join(', ')} from "${specifier}" outside a marked block` });
    }
    for (const { alias, specifier } of namespacesOf(text)) {
      if (!isEngineSpecifier(file, specifier)) continue;
      for (const m of text.matchAll(new RegExp(`\\b${escapeRegExp(alias)}\\s*\\.\\s*([A-Za-z_$][\\w$]*)`, 'g'))) {
        const line = lineOf(text, m.index);
        if (identifiers.has(m[1]) && outside(line)) violations.push({ file, line, rule: "uses the module's engine names", detail: `${alias}.${m[1]} outside a marked block` });
      }
    }
  }
  return violations;
}

/** The names a module's engine files export, read from the tree. */
export function moduleIdentifiers(files, module) {
  const names = new Set();
  for (const file of module.engineFiles) {
    const text = files.get(file);
    if (text !== undefined) for (const name of exportedNames(text)) names.add(name);
  }
  return names;
}

/** A copy of the tree with the module removed: its places deleted and its marked blocks cut out. */
export function removeModule(files, module) {
  const left = new Map();
  for (const [file, text] of files) {
    if (inPlaces(module, file)) continue;
    const { covered } = markedLines(text, module.marker);
    left.set(file, covered.size ? text.split('\n').filter((_, i) => !covered.has(i + 1)).join('\n') : text);
  }
  return left;
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ok    ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`);
  }
}
const show = (violations) => violations.map((v) => `${v.file}:${v.line} ${v.rule}: ${v.detail}`).join('\n        ');

// The check's own tests on a small invented module, so that they do not
// depend on any real module being present.
console.log("The check's own tests, on an invented module in memory");
{
  const widget = {
    marker: 'demo:example-widget',
    places: ['widget/', 'lib/engine/src/widget.ts'],
    names: ['widget/', 'engine/src/widget'],
    engineFiles: ['lib/engine/src/widget.ts'],
  };
  const begin = `// ${widget.marker} begin`;
  const end = `// ${widget.marker} end`;
  const tree = new Map([
    ['widget/run.mjs', "import { makeWidget } from '../lib/engine/src/widget.ts';\n"],
    ['lib/engine/src/widget.ts', 'export function makeWidget() {}\nexport const WIDGET_SIZE = 3;\nexport interface WidgetShape { a: 1 }\n'],
    ['lib/engine/src/index.ts', `export * from './core.js';\n${begin}\nexport * from './widget.js';\n${end}\n`],
    ['lib/engine/src/core.ts', 'export function parseThing() {}\n'],
    ['app/main.ts', `import { parseThing } from '${ENGINE_PACKAGE}';\n${begin}\nimport { makeWidget } from '${ENGINE_PACKAGE}';\nmakeWidget();\n${end}\n`],
    ['app/local.ts', 'function makeWidget() {}\nmakeWidget();\n'],
    ['ci/suites.mjs', `export const S = {\n  ${begin}\n  'widget/check.mjs': 1,\n  ${end}\n};\n`],
    ['.github/ci.yml', `steps:\n  # ${widget.marker} begin\n  - run: node widget/run.mjs\n  # ${widget.marker} end\n`],
  ]);
  const ids = moduleIdentifiers(tree, widget);
  check('the names a module file exports are read from it (function, const, interface)', [...ids].sort().join(',') === 'WIDGET_SIZE,WidgetShape,makeWidget', [...ids].join(','));
  check('a tree whose every mention is marked passes', scan(tree, widget).length === 0, show(scan(tree, widget)));
  check('a function of the same name defined locally, not imported from the engine, is not flagged', !scan(tree, widget).some((v) => v.file === 'app/local.ts'));

  const planted = (file, text) => scan(new Map([...tree, [file, text]]), widget);
  const cases = [
    ['a new file importing from a place by a relative path', 'app/new.ts', "import x from '../widget/run.mjs';\n", 'imports from a place'],
    ['a dynamic import() of a place', 'app/new.ts', "const w = await import('../widget/run.mjs');\n", 'imports from a place'],
    ['a require() of a place without its extension', 'app/new.cjs', "const w = require('../lib/engine/src/widget');\n", 'imports from a place'],
    ['an engine file importing a place by its .js name', 'lib/engine/src/core.ts', "export { makeWidget } from './widget.js';\n", 'imports from a place'],
    ["a named import of the module's engine function from the engine package", 'app/new.ts', `import { parseThing, makeWidget as mw } from '${ENGINE_PACKAGE}';\n`, "imports the module's engine names"],
    ["a type-only import of the module's interface", 'app/new.ts', `import type { WidgetShape } from '${ENGINE_PACKAGE}';\n`, "imports the module's engine names"],
    ['a destructured dynamic import from the engine', 'app/new.mjs', `const { WIDGET_SIZE } = await import('${ENGINE_PACKAGE}');\n`, "imports the module's engine names"],
    ['a namespace import used for a module name', 'app/new.ts', `import * as engine from '${ENGINE_PACKAGE}';\nengine.parseThing();\nengine.makeWidget();\n`, "uses the module's engine names"],
    ["a relative import of the engine's index for a module name", 'packages-like/x.ts', "import { makeWidget } from '../lib/engine/src/index.js';\n", null],
    ['a path naming a place in a runner table, unmarked', 'ci/other.mjs', "export const T = { 'widget/check.mjs': 1 };\n", 'names a place'],
    ['a block that is never closed', 'app/new.ts', `${begin}\nconst a = 1;\n`, 'marker'],
    ['an end with no begin', 'app/new.ts', `const a = 1;\n${end}\n`, 'marker'],
    ['a block nested in another', 'app/new.ts', `${begin}\n${begin}\n${end}\n${end}\n`, 'marker'],
  ];
  for (const [what, file, text, rule] of cases) {
    const found = planted(file, text);
    if (rule === null) {
      // Not the engine's index under this invented layout: shows that only the engine's own index counts.
      check(`not flagged: ${what} (the invented engine is not at the real engine's path)`, found.length === 0, show(found));
    } else {
      check(`caught: ${what}`, found.some((v) => v.file === file && v.rule === rule), show(found) || 'nothing found');
    }
  }
  const stripped = new Map(tree);
  stripped.set('ci/suites.mjs', tree.get('ci/suites.mjs').replace(`  ${begin}\n`, '').replace(`  ${end}\n`, ''));
  check('caught: the runner table with its markers deleted', scan(stripped, widget).some((v) => v.file === 'ci/suites.mjs' && v.rule === 'names a place'));
  const otherMarker = new Map(tree);
  otherMarker.set('ci/suites.mjs', tree.get('ci/suites.mjs').replaceAll(widget.marker, 'demo:another-module'));
  check("caught: a mention marked with another module's marker", scan(otherMarker, widget).some((v) => v.file === 'ci/suites.mjs'));

  const removed = removeModule(tree, widget);
  check('with the places and the marked blocks deleted in memory, the tree passes', scan(removed, widget, ids).length === 0, show(scan(removed, widget, ids)));
  check('  and the deletion took exactly the places and the marked lines', !removed.has('widget/run.mjs') && !removed.has('lib/engine/src/widget.ts') && removed.get('app/main.ts') === `import { parseThing } from '${ENGINE_PACKAGE}';\n` && removed.get('app/local.ts') === tree.get('app/local.ts'));
  const leftover = new Map(removed);
  leftover.set('app/main.ts', `${removed.get('app/main.ts')}import { makeWidget } from '${ENGINE_PACKAGE}';\n`);
  check('caught after removal: a leftover import of a removed engine name (names taken from the full tree)', scan(leftover, widget, ids).some((v) => v.file === 'app/main.ts'));
}

// The real tree.
const tree = readTree(ROOT);
console.log(`\nThe repository (${tree.size} text files read through git ls-files; documents and binaries are not scanned)`);
check('the tree was read (a sanity check: at least 100 files)', tree.size >= 100, String(tree.size));
for (const module of MODULES) {
  const ids = moduleIdentifiers(tree, module);
  const found = scan(tree, module, ids);
  check(`${module.marker}: nothing outside its places refers to it except in marked blocks`, found.length === 0, show(found));
  const markedFiles = [...tree].filter(([file, text]) => !inPlaces(module, file) && markedLines(text, module.marker).covered.size > 0).map(([file]) => file);
  console.log(`        (${ids.size} engine names watched; marked blocks in: ${markedFiles.join(', ') || 'none'})`);

  const removed = removeModule(tree, module);
  const after = scan(removed, module, ids);
  check(`${module.marker}: with its places and marked blocks deleted in memory, the tree passes`, after.length === 0 && [...removed.keys()].every((f) => !inPlaces(module, f)), show(after));

  // Violations planted in a copy of the real tree.
  const [someName] = [...ids].sort();
  const planted = [];
  if (someName) {
    planted.push(['a named import of one of its engine names into the engine seam', 'packages/chains-evm/src/agent-payments/registry.ts', (t) => `import { ${someName} } from '${ENGINE_PACKAGE}';\n${t}`, "imports the module's engine names"]);
  }
  const [firstPlace] = module.places;
  planted.push([`a new app file importing from ${firstPlace}`, 'app/src/wallet/planted.ts', () => `import x from '../../../${firstPlace}x.mjs';\n`, 'imports from a place']);
  for (const file of markedFiles) {
    planted.push([`${file} with its markers deleted`, file, (t) => t.split('\n').filter((l) => !markerPattern(module.marker).test(l)).join('\n'), null]);
  }
  for (const [what, file, change, rule] of planted) {
    const copy = new Map(tree);
    copy.set(file, change(tree.get(file) ?? ''));
    const hit = scan(copy, module, ids).filter((v) => v.file === file && (rule === null || v.rule === rule));
    check(`${module.marker}: caught in a copy of the tree: ${what}`, hit.length > 0, 'nothing found');
  }
}
if (MODULES.length === 0) console.log('  (no removable module is registered)');

console.log(`\ncheck-removable-modules: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;

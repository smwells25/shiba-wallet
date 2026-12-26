#!/usr/bin/env node
/**
 * Checks of the pre-commit secret scanner's recovery-phrase rule
 * (scripts/githooks/secret-scan.mjs, rule `mnemonic`).
 *
 * The scanner is run as it is run by the hook and by CI, as a program of its
 * own, here with `--files` over files written to a temporary folder outside
 * the repository. Every phrase used here is made at run time from random
 * bytes (or is the published all-zero test vector), is never written into
 * the repository and never protects anything. The child process is always
 * started under the offline guard (scripts/ci/offline-guard.mjs), so the
 * scanner cannot read a `.dev-wallet` folder from here, however this check
 * itself was started.
 *
 * What is pinned:
 *  - a complete phrase with a valid checksum is always reported, in any
 *    letter case, also when its words repeat (the checksum rule is not
 *    narrowed by the distinct-words rule);
 *  - the published test vector (entropy of one repeated byte) is accepted;
 *  - a phrase with one word changed, and a part of a longer phrase, are
 *    reported although no checksum holds;
 *  - program text that repeats the same few list words (the two false
 *    refusals of phase 34) is not reported;
 *  - twelve DIFFERENT list words in program text are still reported;
 *  - the boundary of the distinct-words rule: 9 different words in 12 are
 *    reported, 8 are not;
 *  - a digit, an underscore or a word outside the list breaks a run.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entropyToMnemonic, generateMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCANNER = path.join(HERE, 'secret-scan.mjs');
const GUARD = path.resolve(HERE, '..', 'ci', 'offline-guard.mjs');
const REPO = path.resolve(HERE, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'check-secret-scan-'));

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `\n     ${String(detail).split('\n').join('\n     ')}` : ''}`);
  }
}

/**
 * Scans the named texts in one run of the scanner. Returns
 * { code, byFile: Map(name -> [finding lines]), output }. The scanner's
 * findings never print a value, only where it is and how it starts.
 */
function scan(cases) {
  const files = [];
  for (const [name, text] of Object.entries(cases)) {
    const file = path.join(TMP, name);
    fs.writeFileSync(file, text);
    files.push(file);
  }
  const env = { ...process.env, NODE_OPTIONS: `--import=${GUARD}` };
  const r = spawnSync(process.execPath, [SCANNER, '--files', ...files], { cwd: REPO, env, encoding: 'utf8' });
  const output = `${r.stdout}${r.stderr}`;
  const byFile = new Map(Object.keys(cases).map((n) => [n, []]));
  for (const line of output.split('\n')) {
    for (const name of byFile.keys()) if (line.includes(`/${name}:`) || line.includes(`${path.sep}${name}:`)) byFile.get(name).push(line);
  }
  for (const f of files) fs.rmSync(f);
  return { code: r.status, byFile, output };
}

const distinctIn = (words) => new Set(words).size;
/** A fresh random phrase of `strength` bits whose words are all different (asked again otherwise; 12 random words repeat about 3 times in 100). */
function freshPhrase(strength) {
  for (;;) {
    const words = generateMnemonic(wordlist, strength).split(' ');
    if (distinctIn(words) === words.length) return words;
  }
}
/** Whether any 12, 15, 18, 21 or 24 words in a row of `words` are a phrase with a valid checksum (which happens by chance: once in 16 for 12 words). */
const anyValidWindow = (words) =>
  [12, 15, 18, 21, 24].some((len) => {
    for (let start = 0; start + len <= words.length; start += 1) if (validateMnemonic(words.slice(start, start + len).join(' '), wordlist)) return true;
    return false;
  });
/** Makes word lists with `make` until one holds no valid phrase, so that only the rule without a checksum can report it. */
function withoutChecksum(make) {
  for (;;) {
    const words = make();
    if (!anyValidWindow(words)) return words;
  }
}

const twelve = freshPhrase(128);
const twentyFour = freshPhrase(256);
// A valid 12-word phrase whose words repeat heavily: the eleven bits of one word (number 1000 of the list)
// written eleven times, then seven zero bits, are 128 bits of entropy whose phrase is that word eleven
// times and a last word that carries the checksum. Its bytes are not one repeated byte, which is what the
// scanner accepts as a published test vector.
const repeatingBits = `${(1000).toString(2).padStart(11, '0').repeat(11)}0000000`;
const repeating = entropyToMnemonic(Uint8Array.from({ length: 16 }, (_, i) => parseInt(repeatingBits.slice(i * 8, i * 8 + 8), 2)), wordlist).split(' ');
// A phrase with one word changed for another list word, so that no checksum holds any more.
const typo = withoutChecksum(() => {
  const w = freshPhrase(128);
  w[5] = wordlist.find((x) => !w.includes(x));
  return w;
});
// Thirteen words out of the middle of a 24-word phrase.
const part = withoutChecksum(() => freshPhrase(256).slice(3, 16));
// Twelve list words of which exactly `n` are different: the first n of a fresh phrase, then the first repeated.
const withDistinct = (n) => withoutChecksum(() => {
  const w = freshPhrase(128);
  return [...w.slice(0, n), ...Array(12 - n).fill(w[0])];
});
const eight = withDistinct(8);
const nine = withDistinct(9);
// Eighteen list words: six times one word, then twelve of which nine are different.
const nineInside = withoutChecksum(() => {
  const w = freshPhrase(128);
  return [...Array(6).fill(w[0]), ...w.slice(0, 9), w[0], w[0], w[0]];
});

check('setup: the phrases are what the cases need', validateMnemonic(twelve.join(' '), wordlist) && validateMnemonic(twentyFour.join(' '), wordlist) && validateMnemonic(repeating.join(' '), wordlist) && distinctIn(repeating) <= 2 && distinctIn(typo) === 12 && part.length === 13 && distinctIn(eight) === 8 && distinctIn(nine) === 9 && nineInside.length === 18, `${distinctIn(repeating)} ${distinctIn(eight)} ${distinctIn(nine)}`);

// The two lines of program text that the rule refused in phase 34 (2026-12-26), as they stood.
const REFUSED_1 = "const raceArgs = (dir, step = 'race-1', extra = []) => ['--run-dir', dir, '--owner-key', owner.file, '--agent-key', agent.file, '--step', step, '--owner-tip', '1000000000', '--agent-tip', '100000000', ...extra];";
const REFUSED_2 = 'const ctx = { owner: state.owner, agent: state.agent, account: state.account, index: state.index };';
const listWordsOf = (text) => (text.match(/[A-Za-z]+/g) ?? []).map((w) => w.toLowerCase()).filter((w) => wordlist.includes(w));
check('setup: each refused line holds 12 list words or more, few of them different', listWordsOf(REFUSED_1).length >= 12 && listWordsOf(REFUSED_2).length >= 12);

const cases = {
  'valid-12.txt': `backup: ${twelve.join(' ')}\n`,
  'valid-24.txt': `${twentyFour.join(' ')}\n`,
  'valid-upper.txt': `${twelve.join(' ').toUpperCase()}\n`,
  'valid-array.js': `const words = [${twelve.map((w) => `'${w}'`).join(', ')}];\n`,
  'valid-lines.txt': `${twelve.join('\n')}\n`,
  'valid-repeating.txt': `${repeating.join(' ')}\n`,
  'vector.txt': `${'abandon '.repeat(11)}about\n`,
  'typo.txt': `${typo.join(' ')}\n`,
  'part.txt': `${part.join(' ')}\n`,
  'refused-1.js': `${REFUSED_1}\n`,
  'refused-2.js': `${REFUSED_2}\n`,
  'code-distinct.js': `const names = [${typo.map((w) => `'--${w}'`).join(', ')}];\n`,
  'eight.txt': `${eight.join(' ')}\n`,
  'nine.txt': `${nine.join(' ')}\n`,
  'nine-inside.txt': `${nineInside.join(' ')}\n`,
  'digit.txt': `${typo.slice(0, 6).join(' ')} 7 ${typo.slice(6).join(' ')}\n`,
  'underscore.txt': `${typo.slice(0, 6).join(' ')} _ ${typo.slice(6).join(' ')}\n`,
  'not-listed.txt': `${typo.slice(0, 6).join(' ')} zzzz ${typo.slice(6).join(' ')}\n`,
  'eleven.txt': `${typo.slice(0, 11).join(' ')}\n`,
  'plain.txt': 'Nothing here is a secret: only a sentence about owners, keys and files.\n',
};
const r = scan(cases);
const found = (name) => r.byFile.get(name);
const reported = (name, pattern) => found(name).length > 0 && found(name).every((l) => /\[mnemonic\]/.test(l)) && (!pattern || found(name).some((l) => pattern.test(l)));
const clean = (name) => found(name).length === 0;

check('the scanner refuses when something is found', r.code === 1, r.output);
check('a complete 12-word phrase is reported as valid', reported('valid-12.txt', /valid 12-word BIP-39 phrase/), found('valid-12.txt').join('\n'));
check('a complete 24-word phrase is reported as valid', reported('valid-24.txt', /valid 24-word BIP-39 phrase/), found('valid-24.txt').join('\n'));
check('a phrase in capitals is reported', reported('valid-upper.txt', /valid 12-word/));
check('a phrase written as a quoted list is reported', reported('valid-array.js', /valid 12-word/));
check('a phrase written one word a line is reported', reported('valid-lines.txt', /valid 12-word/));
check('a valid phrase whose words repeat is still reported: the checksum rule is not narrowed', reported('valid-repeating.txt', /valid 12-word/), found('valid-repeating.txt').join('\n'));
check('the published test vector is accepted', clean('vector.txt'), found('vector.txt').join('\n'));
check('a phrase with one word changed is reported without a checksum', reported('typo.txt', /12 consecutive BIP-39 wordlist words/), found('typo.txt').join('\n'));
check('thirteen words out of a longer phrase are reported', reported('part.txt', /13 consecutive BIP-39 wordlist words/), found('part.txt').join('\n'));
check('the first refused line of phase 34 (option names and their values) is not reported', clean('refused-1.js'), found('refused-1.js').join('\n'));
check('the second refused line of phase 34 (fields copied from a state object) is not reported', clean('refused-2.js'), found('refused-2.js').join('\n'));
check('twelve different list words in program text are still reported', reported('code-distinct.js', /12 consecutive/), found('code-distinct.js').join('\n'));
check('the boundary: 8 different words in 12 are not reported', clean('eight.txt'), found('eight.txt').join('\n'));
check('the boundary: 9 different words in 12 are reported', reported('nine.txt', /12 consecutive/), found('nine.txt').join('\n'));
check('a longer run is reported when any 12 words in a row of it hold 9 different ones', reported('nine-inside.txt', /18 consecutive/), found('nine-inside.txt').join('\n'));
check('a digit between the words breaks the run', clean('digit.txt'), found('digit.txt').join('\n'));
check('an underscore between the words breaks the run', clean('underscore.txt'), found('underscore.txt').join('\n'));
check('a word outside the list breaks the run', clean('not-listed.txt'), found('not-listed.txt').join('\n'));
check('eleven list words are not reported', clean('eleven.txt'), found('eleven.txt').join('\n'));
check('ordinary text is not reported', clean('plain.txt'), found('plain.txt').join('\n'));
check('no finding prints a whole phrase', !r.output.includes(twelve.slice(0, 3).join(' ')) && !r.output.includes(twentyFour.slice(0, 3).join(' ')), 'the output holds three words of a phrase in a row');

// A scan with nothing to find exits 0 and says how many files it read.
const ok = scan({ 'refused-1.js': `${REFUSED_1}\n`, 'refused-2.js': `${REFUSED_2}\n`, 'vector.txt': `${'abandon '.repeat(11)}about\n` });
check('a scan with nothing to find exits 0', ok.code === 0 && /secret-scan: clean — 3 file\(s\)/.test(ok.output), ok.output);
check('under the offline guard the scanner saw no .dev-wallet folder', /no local \.dev-wallet/.test(ok.output), ok.output);

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;

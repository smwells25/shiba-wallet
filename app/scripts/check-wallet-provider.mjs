// The wallet provider (WalletProvider in src/wallet/WalletContext.tsx and the
// hooks it is composed of under src/wallet/wallet-provider/), OFFLINE, by
// behaviour: the provider is run under Node by ./wallet-provider-trace.mjs in
// every scenario that helper lists, and its record (every call into the key
// vault, the account store and the other stand-ins, every store read and
// write, every effect and cleanup, the sequence of hooks, every change of the
// context value by identity, every result and every error) is compared with
// the record taken on the tree before the provider was split into hooks
// (fixtures/wallet-provider-record.json: each scenario's number of lines and
// the SHA-256 of its lines). The same record, scenario by scenario, means the
// split changed none of what the record holds.
//
// Pinned here:
//  - the provider's files are exactly the ones wallet-provider-source.mjs
//    lists, and the trace loads exactly those;
//  - every scenario runs, none fails to run, and each one's record is the
//    record of before, byte for byte;
//  - mutants of the provider, each of which must change the record of a named
//    scenario: two loads at launch swapped, a reconcile write left out, a
//    prompt key exchanged, the wipe's order changed, a member of the context
//    value made unstable, an effect's dependency dropped; and a control (a
//    comment added) that must change nothing.
//
// What the record cannot show is said in wallet-provider-trace.mjs.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wallet-provider.mjs
//
// No device, no network.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT } from './source-query.mjs';
import { WALLET_PROVIDER_FILES, walletProviderFileProblems } from './wallet-provider-source.mjs';
import { providerFiles, providerScenarios, runScenario, traceLines } from './wallet-provider-trace.mjs';

const APP = APP_ROOT;
const FIXTURE = JSON.parse(readFileSync(join(APP, 'scripts', 'fixtures', 'wallet-provider-record.json'), 'utf8'));
const digest = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex');
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
const json = JSON.stringify;

// ---------------------------------------------------------------------------
console.log('check-wallet-provider: the provider\'s files');
// ---------------------------------------------------------------------------
check('every file under src/wallet/wallet-provider/ is listed in wallet-provider-source.mjs, and every listed file exists',
  walletProviderFileProblems().length === 0, walletProviderFileProblems().join('; '));
check('the trace loads exactly the listed files (the context\'s file and the folder of its hooks)',
  json([...providerFiles(APP)].sort()) === json([...WALLET_PROVIDER_FILES].sort()), json(providerFiles(APP)));

// ---------------------------------------------------------------------------
console.log('check-wallet-provider: the record, scenario by scenario, against the record of before');
// ---------------------------------------------------------------------------
const scenarios = await providerScenarios(APP);
const byName = new Map(scenarios.map((sc) => [sc.name, sc]));
const wanted = new Map(FIXTURE.scenarios.map(([name, count, sha]) => [name, { count, sha }]));
check(`the scenarios are the ${FIXTURE.scenarios.length} of the record of before, in its order`,
  json(scenarios.map((sc) => sc.name)) === json(FIXTURE.scenarios.map(([name]) => name)), json(scenarios.map((sc) => sc.name)));
const all = [];
for (const sc of scenarios) {
  const lines = traceLines(sc.name, await runScenario(APP, sc));
  all.push(...lines);
  const want = wanted.get(sc.name);
  const ran = !lines.some((l) => l.startsWith('["run failed"'));
  check(`${sc.name}: ran, and its record (${lines.length} lines) is the record of before`,
    ran && want !== undefined && lines.length === want.count && digest(lines) === want.sha,
    want === undefined ? 'not in the record of before' : `${lines.length} lines (before: ${want.count}), sha256 ${digest(lines).slice(0, 16)}… (before: ${want.sha.slice(0, 16)}…)`);
}
check(`the whole record (${all.length} lines) is the record of before`, all.length === FIXTURE.whole[0] && digest(all) === FIXTURE.whole[1],
  `${all.length} lines (before: ${FIXTURE.whole[0]})`);

// ---------------------------------------------------------------------------
console.log('check-wallet-provider: mutants of the provider, each caught by the record of a named scenario');
// ---------------------------------------------------------------------------
/** The overlay that replaces `from` (written once in the file) with `to`, or null when `from` is not there exactly once. */
const overlayOf = (rel, from, to) => {
  const text = read(rel);
  return text.split(from).length === 2 ? { [rel]: text.replace(from, to) } : null;
};
/**
 * Whether the overlay changes the record of the named scenario: { changed, why }. A scenario that does not finish
 * within MUTANT_WAIT_MS (a step that waits for something the mutant never does) is a change too, and says so.
 */
const MUTANT_WAIT_MS = 30_000;
const changes = async (overlay, name) => {
  let timer = null;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), MUTANT_WAIT_MS);
  });
  const trace = await Promise.race([runScenario(APP, byName.get(name), overlay), late]);
  clearTimeout(timer);
  if (trace === null) return { changed: true, why: `the scenario did not finish within ${MUTANT_WAIT_MS / 1000} s` };
  const lines = traceLines(name, trace);
  const want = wanted.get(name);
  const changed = lines.length !== want.count || digest(lines) !== want.sha;
  return { changed, why: changed ? `${lines.length} lines (before: ${want.count}), another digest` : 'the record did not change' };
};
const LAUNCH = 'src/wallet/wallet-provider/useLaunchLoader.ts';
const ROWS = 'src/wallet/wallet-provider/rows.ts';
const SIGNING = 'src/wallet/wallet-provider/signing.ts';
const WIPE = 'src/wallet/wallet-provider/useWipe.ts';
const ACTIONS = 'src/wallet/wallet-provider/useAccountActions.ts';
const STANDARD = 'cold start with a wallet in standard storage, then the account actions';
const MUTANTS = [
  ['two loads at launch swapped: the account list read before the phrase (standard storage)', STANDARD, overlayOf(LAUNCH,
    "          const mnemonic = await readPhrase(t('prompt.wallet.loadAccounts'));\n          if (cancelled) return;\n          if (!mnemonic || !isValidMnemonic(mnemonic)) {\n            setStatus('no-wallet');\n            return;\n          }\n          const { state, imported } = await loadListAtLaunch();\n",
    "          const { state, imported } = await loadListAtLaunch();\n          const mnemonic = await readPhrase(t('prompt.wallet.loadAccounts'));\n          if (cancelled) return;\n          if (!mnemonic || !isValidMnemonic(mnemonic)) {\n            setStatus('no-wallet');\n            return;\n          }\n")],
  ['a reconcile write left out: the multisig store no longer reconciled into the stored account list', 'import a wallet over an interrupted wipe (an imported key and a multisig left)', overlayOf(ROWS,
    '  if (next.changed) await reconcileStoredMultisigAccounts(entries).catch(() => undefined);\n', '')],
  ['a prompt key exchanged: an imported key read for signing with the reveal\'s prompt', 'imported keys and watch-only accounts', overlayOf(SIGNING,
    'importedKeyVault.read(importedSlotOf(index), PROMPTS.importedKeySign)', 'importedKeyVault.read(importedSlotOf(index), PROMPTS.importedKeyReveal)')],
  ['the wipe\'s order changed: the public cache deleted before the phrase', 'the wipe, no app PIN', overlayOf(WIPE,
    '    await deleteMnemonic();\n    // The public account cache (addresses only) goes with the wallet.\n    await deletePublicAccounts(ALL_CACHE_INDICES);\n',
    '    // The public account cache (addresses only) goes with the wallet.\n    await deletePublicAccounts(ALL_CACHE_INDICES);\n    await deleteMnemonic();\n')],
  ['a member of the context value made unstable: switchAccount made again at every render', STANDARD, overlayOf(ACTIONS,
    '        commitAccounts(await setActiveAccount(index));\n      }),\n    [serialized, ensureDerived, commitAccounts],\n',
    '        commitAccounts(await setActiveAccount(index));\n      }),\n    [serialized, ensureDerived, commitAccounts, {}],\n')],
  ['an effect\'s dependency dropped: the launch effect no longer runs again when a reload is asked for', 'an app PIN at launch: wrong, then the app PIN, then the lock actions', overlayOf(LAUNCH,
    '  }, [commitAccounts, loadRequest, awaitingPinRef,', '  }, [commitAccounts, awaitingPinRef,')],
];
{
  // First, so that no mutant's run (one that does not finish is left behind) can touch it.
  const control = { [WIPE]: `// A comment, nothing else.\n${read(WIPE)}` };
  const c = await changes(control, 'the wipe, no app PIN');
  check('control: a comment added to the wipe\'s file changes nothing in the record of "the wipe, no app PIN"', !c.changed, c.why);
}
for (const [what, scenario, overlay] of MUTANTS) {
  let caught = false;
  let why = 'the anchor of the mutant is not in the file exactly once';
  if (overlay !== null) {
    try {
      const r = await changes(overlay, scenario);
      caught = r.changed;
      why = r.why;
    } catch (e) {
      why = `threw: ${e && e.message}`;
    }
  }
  check(`mutant caught: ${what} (by "${scenario}")`, caught, why);
  if (caught) console.log(`       ${why}`);
}

console.log(`\ncheck-wallet-provider: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

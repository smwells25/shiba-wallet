// Entirely OFFLINE: what the removal of a user-added network forgets
// (removeCustomNetwork and CHAIN_DATA_REMOVERS in
// src/wallet/custom-networks.ts), held against every store the app declares.
//
//   1. Every key of STORE_KEYS (src/wallet/store-keys.ts) is classified
//      below: forgotten by named removers, kept on purpose (a record of
//      something that exists on the chain itself, as the removal's
//      confirmation says), switched by the removal itself, or not kept per
//      user-added network. A key declared later without a class fails a
//      named line, and so does a remover the table does not name or a name
//      that is no remover. The removers are a static list whose modules are
//      loaded by import() when a removal runs, so none of them depends on
//      having been loaded before.
//   2. By behaviour, on the seed (fixtures/network-removal-seed.json): after
//      the removal no key classified as forgotten or switched still names the
//      removed network, and the other networks' entries are still there.
//   3. The record (network-removal-trace.mjs): every store call of a removal,
//      in order, in each world and with each store call in turn failing, is
//      the same as fixtures/network-removal-calls.tsv, recorded on the tree
//      before this check existed.
//   4. Mutants of custom-networks.ts (a remover left out, two swapped, one
//      given another network's id, a failure handled otherwise) each change
//      the record, while an unchanged copy does not; a key added to
//      STORE_KEYS and a remover dropped each fail the named lines of 1.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { LINEA, customNetworksCopyText, removalRecord, removalRowLine, removalSeed } from './network-removal-trace.mjs';
import * as seam from '../src/wallet/store-keys.ts';
import * as cn from '../src/wallet/custom-networks.ts';
import { loadPrefs } from '../src/config/prefs.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');

// ---------------------------------------------------------------------------
// 1. Every declared store, classified.

/**
 * What the removal of a user-added network does to each declared store:
 *   { forgottenBy: [remover ids] }  the removers that delete the network's share;
 *   { switched: why }               changed by removeCustomNetwork itself;
 *   { kept: why }                   per network, and kept on purpose;
 *   { notForgotten: why }           may name a user-added network, and is not forgotten today;
 *   { notPerNetwork: why }          holds nothing per user-added network.
 */
const STORE_CLASSES = {
  accounts: { notPerNetwork: 'the account list; addresses are per chain family, not per network' },
  contacts: { forgottenBy: ['contacts'] },
  tokens: { notPerNetwork: 'Ethereum mainnet\'s tracked tokens (a built-in network)' },
  tokensPerChain: { forgottenBy: ['tokens'] },
  txNotes: { forgottenBy: ['notes'] },
  sessions: { kept: 'session keys and subscriptions: grants installed on the chain' },
  multisig: { kept: 'multi-signature accounts: contracts on the chain' },
  recoveryRecords: { kept: 'guardian records: set on the chain' },
  recoveryProgress: { kept: 'a guardian recovery in progress: on the chain' },
  inheritance: { kept: 'inheritance records: set on the chain' },
  passkeys: { kept: 'passkey details: signers installed on the chain' },
  spendingPolicies: { forgottenBy: ['spending'] },
  spendingHistory: { forgottenBy: ['spending'] },
  pendingTx: { notForgotten: 'transactions and operations sent, each with its chain' },
  browserConnections: { forgottenBy: ['browser'] },
  wcSmartBindings: { forgottenBy: ['walletconnect'] },
  wcCalls: { forgottenBy: ['walletconnect'] },
  wcUsed: { notPerNetwork: 'whether WalletConnect was ever used' },
  aaConfig: { forgottenBy: ['aa'] },
  priceAlerts: { notPerNetwork: 'alerts on priced assets; a user-added network has no prices' },
  notifications: { notForgotten: 'reminder bookkeeping; seen takeover proposals name their chain' },
  bridgeTransfers: { notPerNetwork: 'Circle CCTP transfers, between the networks of its fixed domain table' },
  inbox: { notForgotten: 'the log of what the wallet told the user; an entry may name a chain' },
  handlePending: { notPerNetwork: 'wallet handle registrations, on Sepolia only' },
  prefs: { switched: 'the active choice goes back to Ethereum mainnet' },
  rpcEndpoints: { forgottenBy: ['endpoint'] },
  customNetworks: { switched: 'the list of user-added networks itself' },
  wcConfig: { notPerNetwork: 'WalletConnect\'s device settings' },
  priceConfig: { notPerNetwork: 'the price source\'s settings' },
  swapConfig: { notPerNetwork: 'swap settings; a user-added network has no swaps' },
  blockbook: { notPerNetwork: 'Bitcoin and Dogecoin endpoints' },
  evmIndexer: { forgottenBy: ['history-indexer'] },
  nftIndexer: { forgottenBy: ['nft-indexer'] },
  language: { notPerNetwork: 'the app language' },
  mnemonic: { notPerNetwork: 'the recovery phrase' },
  protectedMnemonic: { notPerNetwork: 'the recovery phrase' },
  vaultMeta: { notPerNetwork: 'the key vault\'s own record' },
  publicAccount: { notPerNetwork: 'public addresses per account, by chain family' },
  sessionKey: { kept: 'session keys: grants installed on the chain' },
  protectedSessionKey: { kept: 'session keys: grants installed on the chain' },
  importedKeysMeta: { notPerNetwork: 'imported keys' },
  importedKey: { notPerNetwork: 'imported keys' },
  protectedImportedKey: { notPerNetwork: 'imported keys' },
  appLock: { notPerNetwork: 'the app-lock PIN record' },
};

/** The problems of the table against a STORE_KEYS and a list of removers (empty = none). */
function classificationProblems(storeKeys, removers) {
  const problems = { unclassified: [], stale: [], unknownRemovers: [], unnamedRemovers: [] };
  for (const key of Object.keys(storeKeys)) if (!STORE_CLASSES[key]) problems.unclassified.push(key);
  for (const key of Object.keys(STORE_CLASSES)) if (!(key in storeKeys)) problems.stale.push(key);
  const ids = removers.map((r) => r.id);
  const named = new Set(Object.values(STORE_CLASSES).flatMap((c) => c.forgottenBy ?? []));
  for (const id of named) if (!ids.includes(id)) problems.unknownRemovers.push(id);
  for (const id of ids) if (!named.has(id)) problems.unnamedRemovers.push(id);
  return problems;
}

const KEYS_LINE = 'every key of STORE_KEYS is classified for the removal of a user-added network, and every class names a key';
const REMOVERS_LINE = 'every remover the table names is in CHAIN_DATA_REMOVERS, and every remover there is named by a key';

console.log('check-network-removal: every declared store, classified');
{
  const p = classificationProblems(seam.STORE_KEYS, cn.CHAIN_DATA_REMOVERS);
  check(KEYS_LINE, p.unclassified.length === 0 && p.stale.length === 0, JSON.stringify(p));
  check(REMOVERS_LINE, p.unknownRemovers.length === 0 && p.unnamedRemovers.length === 0, JSON.stringify(p));
  check('each class is exactly one of forgotten, switched, kept, not forgotten, not per network',
    Object.values(STORE_CLASSES).every((c) => Object.keys(c).length === 1 && ['forgottenBy', 'switched', 'kept', 'notForgotten', 'notPerNetwork'].includes(Object.keys(c)[0])));
  check('the removers run in the order the confirmation names them (the static list)',
    JSON.stringify(cn.CHAIN_DATA_REMOVERS.map((r) => r.id)) ===
      JSON.stringify(['tokens', 'endpoint', 'aa', 'history-indexer', 'nft-indexer', 'contacts', 'notes', 'spending', 'browser', 'walletconnect']));
  // Each remover loads its module when it runs, by import() of a fixed name, inside its own function.
  const text = readFileSync(join(APP, 'src', 'wallet', 'custom-networks.ts'), 'utf8');
  const list = text.slice(text.indexOf('export const CHAIN_DATA_REMOVERS'), text.indexOf('];', text.indexOf('export const CHAIN_DATA_REMOVERS')));
  const loads = [...list.matchAll(/await import\('([^']+)'\)/g)].map((m) => m[1]);
  check('each remover loads its store\'s module by import() of a fixed name when it runs',
    JSON.stringify(loads) === JSON.stringify(['./tokens.ts', '../config/networks.ts', './aa.ts', './indexer.ts', './nfts.ts', './contacts.ts',
      './notes.ts', './spending-policy.ts', './browser-sites.ts', './walletconnect.ts']), JSON.stringify(loads));
}

// ---------------------------------------------------------------------------
// 2. By behaviour, on the seed.

console.log('check-network-removal: what a removal leaves, on the seed');
{
  const seed = removalSeed(APP);
  const map = new Map(Object.entries(seed));
  const store = { map, async getItem(k) { return map.has(k) ? map.get(k) : null; }, async setItem(k, v) { map.set(k, v); }, async removeItem(k) { map.delete(k); } };
  const keysOf = (cls) => Object.entries(STORE_CLASSES).filter(([, c]) => cls(c)).map(([k]) => seam.STORE_KEYS[k]);
  const holding = (decl, text) => [...map].filter(([k, v]) => (decl.match === 'exact' ? k === decl.name : k.startsWith(decl.name)) && `${k} ${v}`.includes(text));
  const forgotten = keysOf((c) => c.forgottenBy);
  const seededFor = forgotten.filter((d) => holding(d, LINEA).length > 0).map((d) => d.name);
  check('the seed holds Linea Sepolia data in every store classified as forgotten', seededFor.length === forgotten.length,
    JSON.stringify(forgotten.map((d) => d.name).filter((n) => !seededFor.includes(n))));
  const sepoliaBefore = forgotten.filter((d) => holding(d, 'eip155:11155111').length > 0).map((d) => d.name);
  await loadPrefs(store);
  const report = await cn.removeCustomNetwork(LINEA, { store });
  check('the removal succeeds on the seed', report.networkRemoved && report.failed.length === 0, JSON.stringify(report));
  const left = [...forgotten, ...keysOf((c) => c.switched)].filter((d) => holding(d, LINEA).length > 0).map((d) => d.name);
  check('afterwards no forgotten or switched store names Linea Sepolia', left.length === 0, JSON.stringify(left));
  const sepoliaAfter = forgotten.filter((d) => holding(d, 'eip155:11155111').length > 0).map((d) => d.name);
  check('the stores that held Sepolia data still do', JSON.stringify(sepoliaAfter) === JSON.stringify(sepoliaBefore) && sepoliaBefore.length >= 8,
    JSON.stringify({ sepoliaBefore, sepoliaAfter }));
}

// ---------------------------------------------------------------------------
// 3. The record, against the one taken before.

console.log('check-network-removal: every store call of a removal, against the record taken before');
const FIXTURE = join(HERE, 'fixtures', 'network-removal-calls.tsv');
const now = (await removalRecord({ root: APP })).map(removalRowLine);
{
  const before = readFileSync(FIXTURE, 'utf8').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
  check(`the record has as many rows as before (${before.length})`, now.length === before.length, `now ${now.length}`);
  const differ = before.filter((l, i) => now[i] !== l).map((l) => l.split('\t')[0]);
  check('every world\'s store calls, their arguments, their order and the outcome are the same as before', differ.length === 0, JSON.stringify(differ.slice(0, 3)));
}

// ---------------------------------------------------------------------------
// 4. Mutants.

console.log('check-network-removal: mutants');
const MUTANT_DIR = join(HERE, `.mutants-network-removal-${process.pid}`);
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
let copies = 0;
async function customNetworksMutant(pairs) {
  let text = readFileSync(join(APP, 'src', 'wallet', 'custom-networks.ts'), 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    text = text.replace(from, to);
  }
  mkdirSync(MUTANT_DIR, { recursive: true });
  copies += 1;
  const file = join(MUTANT_DIR, `m${copies}-custom-networks.ts`);
  writeFileSync(file, customNetworksCopyText(APP, text));
  return pathToFileURL(file).href;
}

const CONTACTS_REMOVER = `  {
    id: 'contacts',
    label: 'contacts',
    async remove(chain, store) {
      const { forgetContactsForNetwork } = await import('./contacts.ts');
      return forgetContactsForNetwork(chain, store);
    },
  },
`;
const TOKENS_REMOVER = `  {
    id: 'tokens',
    label: 'tracked tokens',
    async remove(chain, store) {
      const { forgetTokensForChain } = await import('./tokens.ts');
      return (await forgetTokensForChain(chain, store)) ? 1 : 0;
    },
  },
`;
const ENDPOINT_REMOVER = `  {
    id: 'endpoint',
    label: 'endpoint override',
    async remove(chain, store) {
      const { resetEndpoint } = await import('../config/networks.ts');
      return (await resetEndpoint(chain, { store })) ? 1 : 0;
    },
  },
`;
const RECORD_MUTANTS = [
  ['the contacts remover left out', [[CONTACTS_REMOVER, '']]],
  ['the tokens and endpoint removers swapped', [[TOKENS_REMOVER + ENDPOINT_REMOVER, ENDPOINT_REMOVER + TOKENS_REMOVER]]],
  ['the contacts remover given another network\'s id', [['return forgetContactsForNetwork(chain, store);', "return forgetContactsForNetwork('eip155:137', store);"]]],
  ['the notes remover given another network\'s id', [['const mine = book.notes.filter((n) => n.network === chain);', "const mine = book.notes.filter((n) => n.network === 'eip155:11155111');"]]],
  ['a failed remover counted as untouched', [['        report.failed.push({ id: remover.id, label: remover.label, reason: detailOf(e) });', '        report.untouched.push(remover.id);']]],
  ['the removal stopping at the first failed remover', [['        report.failed.push({ id: remover.id, label: remover.label, reason: detailOf(e) });', '        report.failed.push({ id: remover.id, label: remover.label, reason: detailOf(e) });\n        break;']]],
  ['the network removed from the list although a remover failed', [['    if (report.failed.length === 0) {\n      const latest', '    if (true) {\n      const latest']]],
];

{
  const control = await removalRecord({ root: APP, customNetworksUrl: await customNetworksMutant([]) });
  check('an unchanged copy of custom-networks.ts gives the same record (so a mutant\'s difference is its own)',
    JSON.stringify(control.map(removalRowLine)) === JSON.stringify(now));
  for (const [what, pairs] of RECORD_MUTANTS) {
    let caught = false;
    let why = 'the record did not change';
    try {
      const rows = await removalRecord({ root: APP, customNetworksUrl: await customNetworksMutant(pairs) });
      caught = JSON.stringify(rows.map(removalRowLine)) !== JSON.stringify(now);
    } catch (e) {
      why = `threw: ${e && e.message}`;
    }
    check(`mutant caught by the record: ${what}`, caught, caught ? '' : why);
  }
  // A remover dropped from the list fails the removers' named line.
  const dropped = await import(await customNetworksMutant([[CONTACTS_REMOVER, '']]));
  const p = classificationProblems(seam.STORE_KEYS, dropped.CHAIN_DATA_REMOVERS);
  check(`mutant caught: the contacts remover dropped fails the line "${REMOVERS_LINE}"`, p.unknownRemovers.join() === 'contacts', JSON.stringify(p));
  // A store key declared without a class fails the keys' named line.
  const mutants = mutantLoader({ root: APP, tag: 'network-removal-keys' });
  const newKey = await mutants.mutate('src/wallet/store-keys.ts', [[
    "  wcUsed: declare('shiba-wallet.wc-used.v1', 'wallet'),\n",
    "  wcUsed: declare('shiba-wallet.wc-used.v1', 'wallet'),\n  exampleStore: declare('shiba-wallet.example-store.v1', 'wallet'),\n"]]);
  const q = classificationProblems(newKey.STORE_KEYS, cn.CHAIN_DATA_REMOVERS);
  check(`mutant caught: a new store key without a class fails the line "${KEYS_LINE}"`, q.unclassified.join() === 'exampleStore', JSON.stringify(q));
}

console.log(`\ncheck-network-removal: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

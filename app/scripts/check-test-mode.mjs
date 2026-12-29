// Entirely OFFLINE: the store and the rules of the one test mode (phase 36,
// slice 36-29, first patch; docs/OPEN_ITEMS.md H-28). The first patch adds
// the stored answer to the test-mode question and the rules built on it, and
// nothing in the app writes that answer yet, so every wallet must read
// exactly what it read before. This suite shows that, and holds each rule.
//
// What is stored: the preference record (src/config/prefs.ts,
// "shiba-wallet.prefs.v1") gains one field, `testMode` ('on', 'off' or
// 'later'; absent when the question was never answered). The three old
// fields (testNetwork, solanaDevnet, bitcoinSignet) stay the only source of
// every network. The effective mode (prefs.ts testModeOf) is 'on' only when
// the stored answer is 'on' AND all three are on test networks, 'off' only
// when the answer is 'off' AND all three are on main networks, and otherwise
// "not chosen" (null).
//
//   1. The fixture. fixtures/test-mode-states-before.json holds the stored
//      records of every state a wallet can be in (one store per state), and
//      what the tree before this slice read from each: the result of
//      loadPrefs, the network of each slot, every endpoint getEndpoint,
//      getAllEndpoints and peekEndpointHealth resolve, and the text of
//      src/config/prefs.ts. The list of states in the fixture must be the
//      list this suite builds.
//   2. Before and after, per state: everything read now equals what was read
//      before, field for field, with two differences and no others: loadPrefs
//      also returns `testMode` when, and only when, the record stores one of
//      the three answers; and where the effective mode is 'on', Dogecoin
//      resolves to no endpoint. Records that nothing in the app writes yet
//      (those with a stored answer) are in the list so that the rules are
//      held for them too.
//   3. The record's state (readPrefsRecord: absent, readable or unreadable),
//      beside loadPrefs, whose result it does not change.
//   4. The stored answer: kept only when it is one of the three values.
//   5. The effective mode of every state.
//   6. The answers (saveTestModeAnswer, which nothing calls yet): from each
//      state, the record written, the networks read after, one write, the
//      other preferences unchanged, the read-back.
//   7. A downgrade: a record written by an answer, read by the prefs.ts of
//      the tree before (kept in the fixture), gives the same networks; a
//      record that tree rewrites reads as not chosen.
//   8. The scope of the network setters (saveNetworkChoice, which the four
//      setters of src/wallet/PrefsContext.tsx call): refused across the mode
//      in 'on' and 'off', and, where the mode is not chosen (every wallet in
//      this patch), the record written is exactly what savePrefs of the tree
//      before wrote, for every state and every change.
//   9. The removal and the reset of the chosen custom network
//      (src/wallet/custom-networks.ts): Ethereum Sepolia in 'on', Ethereum
//      mainnet (null) in every other state, as before.
//  10. Dogecoin in 'on' (src/config/networks.ts).
//  11. When the question may be shown (testModeQuestionShown, a pure rule
//      that nothing draws yet).
//  12. The Dogecoin mainnet demonstration (scripts/testnet/doge-mainnet-demo.mjs)
//      cannot be reached by the mode: send.ts loads neither prefs.ts nor
//      networks.ts, the two functions the demonstration calls keep their
//      parameters, and its import line names exports that exist.
//  13. Planted mutations, each caught by the named row it must fail.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-test-mode.mjs
//
// The fixture is recorded from the tree BEFORE this slice (commit 81dd425),
// in a worktree made by .local/helpers/mkwt.sh (it needs that tree's
// node_modules), with this file from the tree after:
//
//   node scripts/check-test-mode.mjs --record <app folder of that tree> [--out <file>]
//
// Without --out it writes fixtures/test-mode-states-before.json; with --out it
// writes the given file instead, so that a recording can be compared with
// the fixture kept in the repository.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const REPO = join(APP, '..');
const FIXTURE_FILE = join(HERE, 'fixtures', 'test-mode-states-before.json');

// No request may leave the process: every endpoint below is an override or a
// stored Blockbook URL, so nothing is probed. A call of fetch is a failure.
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  throw new Error('check-test-mode: no request may be made');
};

// ---------------------------------------------------------------------------
// The states
// ---------------------------------------------------------------------------

const PREFS_KEY = 'shiba-wallet.prefs.v1';
const CUSTOM_KEY = 'shiba-wallet.custom-networks.v1';
const RPC_KEY = 'shiba-wallet.rpc-endpoints.v1';
const BLOCKBOOK_KEY = 'shiba-wallet.blockbook.v1';

const EVM_SLOT = 'eip155:1';
const BTC_SLOT = 'bip122:000000000019d6689c085ae165831e93';
const DOGE_SLOT = 'bip122:1a91e3dace36e2be3bf030a65679fe82';
const SOL_SLOT = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SLOTS = [EVM_SLOT, BTC_SLOT, DOGE_SLOT, SOL_SLOT];
const BTC_SIGNET = 'bip122:00000008819873e925422c1ff0f99f7c';
const SOL_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';

const SEPOLIA = 'eip155:11155111';
const BASE_SEPOLIA = 'eip155:84532';
/** A custom TEST network (Linea Sepolia is on the allow-list of public test chains). */
const LINEA = 'eip155:59141';
/** A custom MAIN network. */
const POLYGON = 'eip155:137';
/** A custom network id that is not registered. */
const UNREGISTERED = 'eip155:424242';

/** Ethereum Sepolia's network and every test profile, the two custom networks. */
const EVM_TEST_IDS = new Set([SEPOLIA, BASE_SEPOLIA, 'eip155:421614', 'eip155:560048', 'eip155:11155420', LINEA]);

const CUSTOM_RECORD = JSON.stringify({
  version: 1,
  networks: [
    { chainId: '59141', name: 'Linea Sepolia', rpcUrl: 'https://rpc.linea-sepolia.example', nativeSymbol: 'ETH', nativeDecimals: 18, explorerUrl: 'https://sepolia.lineascan.example', testnet: true, blockTimeMs: 12000, addedAt: '2026-10-10T12:00:00.000Z' },
    { chainId: '137', name: 'Polygon PoS', rpcUrl: 'https://polygon-rpc.example.org', nativeSymbol: 'POL', nativeDecimals: 18, explorerUrl: null, testnet: false, blockTimeMs: 12000, addedAt: '2026-10-10T12:00:00.000Z' },
  ],
});

/** An override for every network a state can reach, so no default candidate is ever probed. */
const OVERRIDES = JSON.stringify(Object.fromEntries(
  [EVM_SLOT, ...EVM_TEST_IDS, POLYGON, BTC_SLOT, BTC_SIGNET, SOL_SLOT, SOL_DEVNET].map((id) => [id, `https://node.example.org/${id.replace(/[^A-Za-z0-9]/g, '-')}`]),
));

const DOGE_CONFIG = JSON.stringify({ [DOGE_SLOT]: { url: 'https://doge-blockbook.example.org', apiKey: 'placeholder-api-key', verifiedAt: '2026-12-01T00:00:00.000Z' } });

/** The other preferences, all away from their defaults, so that an answer that touched them would show. */
const OTHERS = { hideAmounts: true, autoLockMs: 60000, showFiat: false, screenProtection: false, notifications: true };

/** A full record as savePrefs writes it, with `extra` fields appended. */
function fullRecord(testNetwork, solanaDevnet, bitcoinSignet, extra = {}) {
  return JSON.stringify({ testNetwork, sepolia: testNetwork !== null, ...OTHERS, solanaDevnet, bitcoinSignet, ...extra });
}

/**
 * Every state, in a fixed order: { id, note, prefs (the stored string, or
 * absent for no record), doge (false when no Blockbook endpoint is stored),
 * throws (true when reading the record fails) }.
 */
function buildStates() {
  const states = [];
  const add = (id, note, prefs, opts = {}) => states.push({ id, note, ...(prefs === undefined ? {} : { prefs }), doge: opts.doge ?? true, throws: opts.throws ?? false });
  const kinds = [['M', null, 'Ethereum mainnet'], ['CM', POLYGON, 'a custom main network'], ['T', SEPOLIA, 'Ethereum Sepolia'], ['CT', LINEA, 'a custom test network']];
  for (const [k, net, label] of kinds) {
    for (const sol of [false, true]) {
      for (const btc of [false, true]) {
        add(`S-${k}-sol${sol ? 1 : 0}-btc${btc ? 1 : 0}`, `${label}, Solana ${sol ? 'devnet' : 'mainnet'}, Bitcoin ${btc ? 'signet' : 'mainnet'}; no answer stored`, fullRecord(net, sol, btc));
      }
    }
  }
  add('T2-base-sepolia', 'Base Sepolia, Solana devnet, Bitcoin signet; no answer', fullRecord(BASE_SEPOLIA, true, true));
  add('T2-base-sepolia-main', 'Base Sepolia, Solana and Bitcoin on mainnet; no answer', fullRecord(BASE_SEPOLIA, false, false));
  add('S-M-no-doge', 'all main, no Dogecoin endpoint stored; no answer', fullRecord(null, false, false), { doge: false });
  add('none', 'no preference record at all', undefined);
  add('empty-object', 'an empty record', '{}');
  add('legacy-sepolia-only', 'a record from before testNetwork: only sepolia: true', '{"sepolia":true}');
  add('unknown-id-sepolia-true', 'an id this build does not know, sepolia true', '{"testNetwork":"eip155:999999999","sepolia":true}');
  add('unknown-id-sepolia-false', 'an id this build does not know, sepolia false', '{"testNetwork":"eip155:999999999","sepolia":false}');
  add('custom-unregistered', 'a custom id that is not registered, sepolia true, Solana devnet', JSON.stringify({ testNetwork: UNREGISTERED, sepolia: true, solanaDevnet: true }));
  add('damaged-json', 'a record that is not JSON', '{"testNetwork": "eip155:1115');
  add('empty-string', 'an empty stored value', '');
  add('json-array', 'JSON that is not an object', '[]');
  add('json-null', 'JSON null', 'null');
  add('storage-throws', 'the store throws when the record is read', undefined, { throws: true });
  // With a stored answer. Nothing in the app writes one in this patch.
  add('mode-on-T', "answer 'on', Ethereum Sepolia, Solana devnet, Bitcoin signet", fullRecord(SEPOLIA, true, true, { testMode: 'on' }));
  add('mode-on-T2', "answer 'on', Base Sepolia, Solana devnet, Bitcoin signet", fullRecord(BASE_SEPOLIA, true, true, { testMode: 'on' }));
  add('mode-on-CT', "answer 'on', a custom test network, Solana devnet, Bitcoin signet", fullRecord(LINEA, true, true, { testMode: 'on' }));
  add('mode-on-T-no-doge', "answer 'on', all test, no Dogecoin endpoint stored", fullRecord(SEPOLIA, true, true, { testMode: 'on' }), { doge: false });
  add('mode-on-custom-unregistered', "answer 'on', an unregistered custom id with sepolia true (reads as Ethereum Sepolia), Solana devnet, Bitcoin signet", JSON.stringify({ testNetwork: UNREGISTERED, sepolia: true, solanaDevnet: true, bitcoinSignet: true, testMode: 'on' }));
  add('mode-on-evm-main', "answer 'on' contradicted: Ethereum mainnet", fullRecord(null, true, true, { testMode: 'on' }));
  add('mode-on-evm-custom-main', "answer 'on' contradicted: a custom main network", fullRecord(POLYGON, true, true, { testMode: 'on' }));
  add('mode-on-sol-main', "answer 'on' contradicted: Solana mainnet", fullRecord(SEPOLIA, false, true, { testMode: 'on' }));
  add('mode-on-btc-main', "answer 'on' contradicted: Bitcoin mainnet", fullRecord(SEPOLIA, true, false, { testMode: 'on' }));
  add('mode-on-CT-sol-main', "answer 'on' contradicted: a custom test network with Solana mainnet", fullRecord(LINEA, false, true, { testMode: 'on' }));
  add('mode-off-M', "answer 'off', all main", fullRecord(null, false, false, { testMode: 'off' }));
  add('mode-off-CM', "answer 'off', a custom main network, Solana and Bitcoin main", fullRecord(POLYGON, false, false, { testMode: 'off' }));
  add('mode-off-evm-test', "answer 'off' contradicted: Ethereum Sepolia", fullRecord(SEPOLIA, false, false, { testMode: 'off' }));
  add('mode-off-sol-devnet', "answer 'off' contradicted: Solana devnet", fullRecord(null, true, false, { testMode: 'off' }));
  add('mode-off-btc-signet', "answer 'off' contradicted: Bitcoin signet", fullRecord(null, false, true, { testMode: 'off' }));
  add('mode-later-S1', "answer 'later', all main", fullRecord(null, false, false, { testMode: 'later' }));
  add('mode-later-S5', "answer 'later', Ethereum Sepolia, Solana and Bitcoin main", fullRecord(SEPOLIA, false, false, { testMode: 'later' }));
  add('mode-later-S8', "answer 'later', all test", fullRecord(SEPOLIA, true, true, { testMode: 'later' }));
  add('mode-later-CT', "answer 'later', a custom test network, Solana and Bitcoin main", fullRecord(LINEA, false, false, { testMode: 'later' }));
  add('mode-invalid-yes', "a stored answer that is not one of the three: 'yes', all test", fullRecord(SEPOLIA, true, true, { testMode: 'yes' }));
  add('mode-invalid-ON', "a stored answer that is not one of the three: 'ON', all test", fullRecord(SEPOLIA, true, true, { testMode: 'ON' }));
  add('mode-invalid-true', 'a stored answer that is not one of the three: true, all test', fullRecord(SEPOLIA, true, true, { testMode: true }));
  add('mode-invalid-null', 'a stored answer that is not one of the three: null, all main', fullRecord(null, false, false, { testMode: null }));
  add('mode-invalid-number', 'a stored answer that is not one of the three: 1, all test', fullRecord(SEPOLIA, true, true, { testMode: 1 }));
  return states;
}

/** A store for a state, counting the writes per key. */
function storeFor(state, opts = {}) {
  const map = new Map([[CUSTOM_KEY, CUSTOM_RECORD], [RPC_KEY, OVERRIDES]]);
  if (state.doge) map.set(BLOCKBOOK_KEY, DOGE_CONFIG);
  if (state.prefs !== undefined) map.set(PREFS_KEY, state.prefs);
  const writes = [];
  return {
    map,
    writes,
    async getItem(k) {
      if (state.throws && k === PREFS_KEY) throw new Error('storage unavailable');
      return map.has(k) ? map.get(k) : null;
    },
    async setItem(k, v) {
      writes.push(k);
      if (opts.dropWrites && k === PREFS_KEY) return;
      if (opts.failWrites && k === PREFS_KEY) throw new Error('write failed');
      map.set(k, v);
    },
    async removeItem(k) {
      writes.push(`remove ${k}`);
      map.delete(k);
    },
  };
}

// ---------------------------------------------------------------------------
// What a tree reads from a store
// ---------------------------------------------------------------------------

const endpointView = (e) => (e === undefined ? null : { forChainId: e.forChainId, network: e.network.chainId, url: e.url, isOverride: e.isOverride, headers: e.headers ? Object.keys(e.headers).sort() : [], ignoredReason: e.ignoredReason ?? null });

async function loadTree(appRoot) {
  const url = (rel) => pathToFileURL(join(appRoot, rel)).href;
  return {
    prefs: await import(url('src/config/prefs.ts')),
    networks: await import(url('src/config/networks.ts')),
    defaults: await import(url('src/config/defaults.ts')),
    evm: await import(url('src/config/evm-chain.ts')),
  };
}

async function observe(tree, state) {
  const store = storeFor(state);
  const prefs = await tree.prefs.loadPrefs(store);
  const getEndpoint = {};
  for (const slot of SLOTS) getEndpoint[slot] = endpointView(await tree.networks.getEndpoint(slot, { store }));
  const all = (await tree.networks.getAllEndpoints({ store })).map(endpointView);
  const peek = (await tree.networks.peekEndpointHealth({ store })).map((p) => ({ slot: p.slot, networkChainId: p.networkChainId, overrideUrl: p.overrideUrl, choice: p.choice }));
  const active = tree.defaults.resolveActiveNetworks(prefs.testNetwork, prefs.solanaDevnet, prefs.bitcoinSignet).map((a) => [a.slot, a.network.chainId]);
  return {
    loadPrefs: prefs,
    loadPrefsKeys: Object.keys(prefs),
    evmTestnet: tree.evm.evmProfileFor(prefs.testNetwork).testnet,
    active,
    getEndpoint,
    all,
    peek,
    writes: store.writes.length,
  };
}

async function record(appRoot, out) {
  const tree = await loadTree(appRoot);
  const states = buildStates();
  const observed = {};
  for (const s of states) observed[s.id] = await observe(tree, s);
  if (fetchCalls !== 0) throw new Error(`the recording made ${fetchCalls} request(s); refused`);
  const basePrefsSource = readFileSync(join(appRoot, 'src', 'config', 'prefs.ts'), 'utf8');
  const fixture = {
    _source: 'Recorded from the tree before slice 36-29 (commit 81dd425) by `node scripts/check-test-mode.mjs --record <app folder of that tree>`, run with this suite from the tree after. states: the stored records of every state, one store per state (the custom networks, the endpoint overrides and the Dogecoin Blockbook endpoint are the same in every store; see storeFor). observed: what that tree read from each store. basePrefsSource: that tree\'s src/config/prefs.ts, loaded by the downgrade rows.',
    states,
    observed,
    basePrefsSha256: createHash('sha256').update(basePrefsSource).digest('hex'),
    basePrefsSource,
  };
  writeFileSync(out, `${JSON.stringify(fixture, null, 1)}\n`);
  console.log(`recorded ${states.length} states from ${appRoot} into ${out}`);
}

if (process.argv[2] === '--record') {
  if (!process.argv[3]) throw new Error('usage: node scripts/check-test-mode.mjs --record <app folder of the tree before slice 36-29> [--out <file>]');
  const outAt = process.argv.indexOf('--out');
  await record(resolve(process.argv[3]), outAt > 0 ? resolve(process.argv[outAt + 1]) : FIXTURE_FILE);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------

const FIXTURE = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
const STATES = buildStates();
const byId = new Map(STATES.map((s) => [s.id, s]));
const state = (id) => {
  const s = byId.get(id);
  if (!s) throw new Error(`no state ${id}`);
  return s;
};
const json = (v) => JSON.stringify(v);
const EN = (await import(pathToFileURL(join(APP, 'src', 'i18n', 'en.ts')).href)).en;

const REAL = {
  ...(await loadTree(APP)),
  custom: await import(pathToFileURL(join(APP, 'src', 'wallet', 'custom-networks.ts')).href),
  sendText: readFileSync(join(APP, 'src', 'wallet', 'send.ts'), 'utf8'),
  prefsContextText: readFileSync(join(APP, 'src', 'wallet', 'PrefsContext.tsx'), 'utf8'),
};
const { appSource } = await import('./source-query.mjs');
REAL.sendQuery = appSource;

const loader = mutantLoader({ root: APP, tag: 'test-mode' });
const prefsText = readFileSync(join(APP, 'src', 'config', 'prefs.ts'), 'utf8');
// The prefs.ts of the tree before, as a module beside the real one (its
// relative imports reach the real files).
const BASE_PREFS = await loader.mutate('src/config/prefs.ts', [[prefsText, FIXTURE.basePrefsSource]]);

/** The stored answer, as the rule reads it: one of the three, else none. */
const VALID = new Set(['on', 'off', 'later']);
function storedAnswer(s) {
  if (s.prefs === undefined) return undefined;
  try {
    const p = JSON.parse(s.prefs);
    return p && typeof p === 'object' && !Array.isArray(p) && VALID.has(p.testMode) ? p.testMode : undefined;
  } catch {
    return undefined;
  }
}

/** The effective mode, computed here from what the tree before read, not by the code under test. */
function expectedMode(s) {
  const before = FIXTURE.observed[s.id];
  const answer = storedAnswer(s);
  const p = before.loadPrefs;
  if (answer === 'on' && before.evmTestnet && p.solanaDevnet && p.bitcoinSignet) return 'on';
  if (answer === 'off' && !before.evmTestnet && !p.solanaDevnet && !p.bitcoinSignet) return 'off';
  return null;
}

const NO_DOGE = (forChainId) => ({ forChainId, network: DOGE_SLOT, url: null, isOverride: false, headers: [], ignoredReason: null });

/** What must be read now: the record before, with the two differences of this patch. */
function expectedAfter(s) {
  const before = structuredClone(FIXTURE.observed[s.id]);
  const answer = storedAnswer(s);
  if (answer !== undefined) {
    before.loadPrefs.testMode = answer;
    before.loadPrefsKeys.push('testMode');
  }
  if (expectedMode(s) === 'on') {
    before.getEndpoint[DOGE_SLOT] = NO_DOGE(DOGE_SLOT);
    before.all = before.all.map((e) => (e.network === DOGE_SLOT ? NO_DOGE(e.forChainId) : e));
    before.peek = before.peek.map((p) => (p.networkChainId === DOGE_SLOT ? { ...p, overrideUrl: null, choice: null } : p));
  }
  return before;
}

/** The differences between two observations, as text (empty when they are equal). */
function differences(a, b) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (json(a[k]) !== json(b[k])) out.push(`${k}: ${json(a[k])} ≠ ${json(b[k])}`);
  }
  return out;
}

/**
 * Every row is a function of an environment (the modules and texts it
 * checks), so that a mutant can be run through the row it must fail.
 * A row answers [ok, detail].
 */
const ROWS = new Map();
const row = (name, fn) => {
  if (ROWS.has(name)) throw new Error(`two rows named ${name}`);
  ROWS.set(name, fn);
};

// 1. The fixture -------------------------------------------------------------

row('the fixture holds exactly the states this suite builds, in the same order, with the same stored records', async () => {
  return [json(FIXTURE.states) === json(STATES), `${FIXTURE.states.length} in the fixture, ${STATES.length} built`];
});
row('the fixture keeps the prefs.ts of the tree before, unaltered (its sha256)', async () => {
  return [createHash('sha256').update(FIXTURE.basePrefsSource).digest('hex') === FIXTURE.basePrefsSha256, FIXTURE.basePrefsSha256];
});
row('the prefs.ts of the tree before has no testMode (the record was taken before this slice)', async () => {
  return [!FIXTURE.basePrefsSource.includes('testMode'), ''];
});

// 2. Before and after ----------------------------------------------------------

for (const s of STATES) {
  row(`state ${s.id} (${s.note}): everything read is what the tree before read, but for the stored answer${expectedMode(s) === 'on' ? " and Dogecoin's endpoint in 'on'" : ''}`, async (env) => {
    const now = await observe(env, s);
    const diff = differences(now, expectedAfter(s));
    return [diff.length === 0, diff.join('; ')];
  });
}
row('the states with no stored answer read exactly as before: loadPrefs, every network and every endpoint, with no extra field', async (env) => {
  const bad = [];
  for (const s of STATES.filter((x) => storedAnswer(x) === undefined)) {
    const diff = differences(await observe(env, s), FIXTURE.observed[s.id]);
    if (diff.length > 0) bad.push(`${s.id}: ${diff.join('; ')}`);
  }
  return [bad.length === 0, bad.join(' | ')];
});
row("loadPrefs's fields equal today's for every record without a stored answer (no testMode key, not even undefined)", async (env) => {
  const bad = [];
  for (const s of STATES.filter((x) => storedAnswer(x) === undefined)) {
    const keys = Object.keys(await env.prefs.loadPrefs(storeFor(s)));
    if (json(keys) !== json(FIXTURE.observed[s.id].loadPrefsKeys)) bad.push(`${s.id}: ${json(keys)}`);
  }
  return [bad.length === 0, bad.join(' | ')];
});
row('reading a state writes nothing', async (env) => {
  const bad = [];
  for (const s of STATES) {
    const store = storeFor(s);
    await env.prefs.loadPrefs(store);
    await env.networks.getAllEndpoints({ store });
    if (store.writes.length > 0) bad.push(`${s.id}: ${store.writes.join(', ')}`);
  }
  return [bad.length === 0, bad.join(' | ')];
});

// 3. The record's state ---------------------------------------------------------

const RECORD_STATE = {
  none: 'absent',
  'damaged-json': 'unreadable',
  'empty-string': 'unreadable',
  'json-array': 'unreadable',
  'json-null': 'unreadable',
  'storage-throws': 'unreadable',
};
for (const [id, want] of Object.entries(RECORD_STATE)) {
  row(`readPrefsRecord: state ${id} is ${want}`, async (env) => {
    const r = await env.prefs.readPrefsRecord(storeFor(state(id)));
    return [r.record === want, r.record];
  });
}
row('readPrefsRecord: every other state is readable', async (env) => {
  const bad = [];
  for (const s of STATES.filter((x) => !(x.id in RECORD_STATE))) {
    const r = await env.prefs.readPrefsRecord(storeFor(s));
    if (r.record !== 'readable') bad.push(`${s.id}: ${r.record}`);
  }
  return [bad.length === 0, bad.join(', ')];
});
row('readPrefsRecord gives, for every state, exactly the preferences loadPrefs gives', async (env) => {
  const bad = [];
  for (const s of STATES) {
    const a = await env.prefs.readPrefsRecord(storeFor(s));
    const b = await env.prefs.loadPrefs(storeFor(s));
    if (json(a.prefs) !== json(b) || json(Object.keys(a.prefs)) !== json(Object.keys(b))) bad.push(s.id);
  }
  return [bad.length === 0, bad.join(', ')];
});

// 4. The stored answer -------------------------------------------------------------

for (const id of ['mode-invalid-yes', 'mode-invalid-ON', 'mode-invalid-true', 'mode-invalid-null', 'mode-invalid-number']) {
  row(`state ${id}: an answer that is not one of the three reads as absent`, async (env) => {
    const p = await env.prefs.loadPrefs(storeFor(state(id)));
    return [!Object.hasOwn(p, 'testMode'), json(p)];
  });
}
for (const [id, want] of [['mode-on-sol-main', 'on'], ['mode-off-evm-test', 'off'], ['mode-later-S5', 'later']]) {
  row(`state ${id}: the stored answer '${want}' is kept, even where the networks contradict it`, async (env) => {
    const p = await env.prefs.loadPrefs(storeFor(state(id)));
    return [p.testMode === want, json(p.testMode)];
  });
}
row('an answer survives a later save of another preference (savePrefs keeps it)', async (env) => {
  const store = storeFor(state('mode-on-T'));
  await env.prefs.savePrefs({ hideAmounts: false }, store);
  const p = JSON.parse(store.map.get(PREFS_KEY));
  return [p.testMode === 'on' && p.hideAmounts === false, json(p)];
});

// 5. The effective mode ----------------------------------------------------------------

for (const s of STATES) {
  const want = expectedMode(s);
  row(`testModeOf: state ${s.id} reads as ${want === null ? 'not chosen' : `'${want}'`}`, async (env) => {
    const got = env.prefs.testModeOf(await env.prefs.loadPrefs(storeFor(s)));
    return [got === want, json(got)];
  });
}

// 6. The answers -------------------------------------------------------------------------

/** The states an answer is checked from: every readable state without a stored answer. */
const ANSWER_FROM = STATES.filter((s) => storedAnswer(s) === undefined && !(s.id in RECORD_STATE) && !s.id.startsWith('mode-invalid'));

/** The networks an answer must leave, computed here from the record before (section 2.2 of the plan). */
function answerTriple(s, answer) {
  const before = FIXTURE.observed[s.id];
  const p = before.loadPrefs;
  if (answer === 'on') return { testNetwork: before.evmTestnet ? p.testNetwork : SEPOLIA, solanaDevnet: true, bitcoinSignet: true };
  if (answer === 'off') return { testNetwork: p.testNetwork !== null && !before.evmTestnet ? p.testNetwork : null, solanaDevnet: false, bitcoinSignet: false };
  return { testNetwork: p.testNetwork, solanaDevnet: p.solanaDevnet, bitcoinSignet: p.bitcoinSignet };
}
const EVM_NETWORK_OF = (testNetwork) => (testNetwork === null ? EVM_SLOT : testNetwork);

for (const answer of ['on', 'off', 'later']) {
  for (const s of ANSWER_FROM) {
    row(`answer '${answer}' from state ${s.id}: one write, the record and the networks of the rule, the other preferences unchanged`, async (env) => {
      const store = storeFor(s);
      const result = await env.prefs.saveTestModeAnswer(answer, store);
      const stored = JSON.parse(store.map.get(PREFS_KEY));
      const want = answerTriple(s, answer);
      const before = FIXTURE.observed[s.id].loadPrefs;
      const problems = [];
      if (result.saved !== true) problems.push('not reported saved');
      if (json(store.writes) !== json([PREFS_KEY])) problems.push(`writes ${json(store.writes)}`);
      if (stored.testMode !== answer) problems.push(`testMode ${json(stored.testMode)}`);
      for (const k of ['testNetwork', 'solanaDevnet', 'bitcoinSignet']) if (stored[k] !== want[k]) problems.push(`${k} ${json(stored[k])}, wanted ${json(want[k])}`);
      if (stored.sepolia !== (stored.testNetwork !== null)) problems.push('sepolia not derived');
      for (const k of ['hideAmounts', 'autoLockMs', 'showFiat', 'screenProtection', 'notifications']) if (stored[k] !== before[k]) problems.push(`${k} changed`);
      const mode = env.prefs.testModeOf(await env.prefs.loadPrefs(store));
      if (mode !== (answer === 'later' ? null : answer)) problems.push(`effective mode ${json(mode)}`);
      const evm = await env.networks.getEndpoint(EVM_SLOT, { store });
      const btc = await env.networks.getEndpoint(BTC_SLOT, { store });
      const sol = await env.networks.getEndpoint(SOL_SLOT, { store });
      const doge = await env.networks.getEndpoint(DOGE_SLOT, { store });
      if (evm.network.chainId !== EVM_NETWORK_OF(want.testNetwork)) problems.push(`EVM on ${evm.network.chainId}`);
      if (btc.network.chainId !== (want.bitcoinSignet ? BTC_SIGNET : BTC_SLOT)) problems.push(`Bitcoin on ${btc.network.chainId}`);
      if (sol.network.chainId !== (want.solanaDevnet ? SOL_DEVNET : SOL_SLOT)) problems.push(`Solana on ${sol.network.chainId}`);
      const dogeWanted = answer === 'on' || !s.doge ? null : 'https://doge-blockbook.example.org';
      if (doge.url !== dogeWanted) problems.push(`Dogecoin url ${json(doge.url)}`);
      return [problems.length === 0, problems.join('; ')];
    });
  }
}
row("answer 'on' from T2-base-sepolia keeps Base Sepolia (a test network already chosen is kept)", async (env) => {
  const store = storeFor(state('T2-base-sepolia-main'));
  await env.prefs.saveTestModeAnswer('on', store);
  return [JSON.parse(store.map.get(PREFS_KEY)).testNetwork === BASE_SEPOLIA, store.map.get(PREFS_KEY)];
});
row("answer 'on' from S-M-sol0-btc0 writes Bitcoin signet", async (env) => {
  const store = storeFor(state('S-M-sol0-btc0'));
  await env.prefs.saveTestModeAnswer('on', store);
  return [JSON.parse(store.map.get(PREFS_KEY)).bitcoinSignet === true, store.map.get(PREFS_KEY)];
});
row("answer 'off' from S-CM-sol1-btc1 keeps Polygon (a main network the user added is kept)", async (env) => {
  const store = storeFor(state('S-CM-sol1-btc1'));
  await env.prefs.saveTestModeAnswer('off', store);
  return [JSON.parse(store.map.get(PREFS_KEY)).testNetwork === POLYGON, store.map.get(PREFS_KEY)];
});
row("answer 'later' (a dismissal) is written", async (env) => {
  const store = storeFor(state('S-T-sol0-btc0'));
  const r = await env.prefs.saveTestModeAnswer('later', store);
  return [JSON.parse(store.map.get(PREFS_KEY)).testMode === 'later' && r.saved === true, store.map.get(PREFS_KEY)];
});
row('a write the store drops is reported not saved, with the preferences as read back', async (env) => {
  const s = state('S-T-sol0-btc0');
  const store = storeFor(s, { dropWrites: true });
  const r = await env.prefs.saveTestModeAnswer('on', store);
  return [r.saved === false && r.prefs.solanaDevnet === false && r.prefs.testMode === undefined && store.map.get(PREFS_KEY) === s.prefs, json(r)];
});
row('a write that throws rejects and leaves the record as it was', async (env) => {
  const s = state('S-T-sol0-btc0');
  const store = storeFor(s, { failWrites: true });
  let threw = false;
  try {
    await env.prefs.saveTestModeAnswer('on', store);
  } catch {
    threw = true;
  }
  return [threw && store.map.get(PREFS_KEY) === s.prefs, ''];
});

// 7. A downgrade -----------------------------------------------------------------------

row('a record written by any answer, read by the prefs.ts of the tree before, gives the networks the answer wrote', async (env) => {
  const bad = [];
  for (const answer of ['on', 'off', 'later']) {
    for (const s of ANSWER_FROM) {
      const store = storeFor(s);
      await env.prefs.saveTestModeAnswer(answer, store);
      const now = await env.prefs.loadPrefs(store);
      const old = await BASE_PREFS.loadPrefs(store);
      for (const k of ['testNetwork', 'solanaDevnet', 'bitcoinSignet', 'sepolia', ...Object.keys(OTHERS)]) if (now[k] !== old[k]) bad.push(`${answer} from ${s.id}: ${k}`);
      if (Object.hasOwn(old, 'testMode')) bad.push(`${answer} from ${s.id}: the old tree reads a testMode`);
    }
  }
  return [bad.length === 0, bad.join(', ')];
});
row('a record the tree before rewrites (any saved preference) loses the answer and reads as not chosen, on the same networks', async (env) => {
  const store = storeFor(state('S-M-sol0-btc0'));
  await env.prefs.saveTestModeAnswer('on', store);
  const answered = await env.prefs.loadPrefs(store);
  await BASE_PREFS.savePrefs({ hideAmounts: false }, store);
  const after = await env.prefs.loadPrefs(store);
  const same = ['testNetwork', 'solanaDevnet', 'bitcoinSignet'].every((k) => after[k] === answered[k]);
  return [!Object.hasOwn(after, 'testMode') && env.prefs.testModeOf(after) === null && same, json(after)];
});

// 8. The scope of the network setters ----------------------------------------------------------

const CHANGES = [
  { testNetwork: null }, { testNetwork: SEPOLIA }, { testNetwork: BASE_SEPOLIA }, { testNetwork: POLYGON }, { testNetwork: LINEA },
  { solanaDevnet: true }, { solanaDevnet: false }, { bitcoinSignet: true }, { bitcoinSignet: false }, { sepolia: true }, { sepolia: false },
];

async function outcome(fn) {
  try {
    await fn();
    return { ok: true };
  } catch (e) {
    return { threw: e?.name ?? String(e) };
  }
}

/** One change through saveNetworkChoice: { refused, error, stored }. */
async function tryChange(env, s, change) {
  const store = storeFor(s);
  let error = null;
  try {
    await env.prefs.saveNetworkChoice(change, store);
  } catch (e) {
    error = e;
  }
  return { error, stored: store.map.get(PREFS_KEY), store };
}

const SCOPE_CASES = [
  ['mode-on-T', { testNetwork: null }, false, "in 'on' the EVM choice cannot go to Ethereum mainnet"],
  ['mode-on-T', { testNetwork: POLYGON }, false, "in 'on' the EVM choice cannot go to a custom main network"],
  ['mode-on-T', { testNetwork: BASE_SEPOLIA }, true, "in 'on' the EVM choice can go to another test network (Bridge's switch)"],
  ['mode-on-T', { testNetwork: LINEA }, true, "in 'on' the EVM choice can go to a custom test network"],
  ['mode-on-CT', { testNetwork: SEPOLIA }, true, "in 'on' the EVM choice can go from a custom test network to Ethereum Sepolia"],
  ['mode-on-T', { solanaDevnet: false }, false, "in 'on' Solana cannot go to mainnet"],
  ['mode-on-T', { bitcoinSignet: false }, false, "in 'on' Bitcoin cannot go to mainnet"],
  ['mode-on-T', { sepolia: false }, false, "in 'on' the old Sepolia switch cannot go to mainnet"],
  ['mode-on-T', { sepolia: true }, true, "in 'on' the old Sepolia switch on keeps the test network"],
  ['mode-on-T', { solanaDevnet: true }, true, "in 'on' Solana devnet may be chosen again"],
  ['mode-off-M', { testNetwork: SEPOLIA }, false, "in 'off' the EVM choice cannot go to Ethereum Sepolia"],
  ['mode-off-M', { testNetwork: LINEA }, false, "in 'off' the EVM choice cannot go to a custom test network"],
  ['mode-off-M', { testNetwork: POLYGON }, true, "in 'off' the EVM choice can go to a custom main network"],
  ['mode-off-CM', { testNetwork: null }, true, "in 'off' the EVM choice can go back to Ethereum mainnet"],
  ['mode-off-M', { solanaDevnet: true }, false, "in 'off' Solana cannot go to devnet"],
  ['mode-off-M', { bitcoinSignet: true }, false, "in 'off' Bitcoin cannot go to signet"],
  ['mode-off-M', { sepolia: true }, false, "in 'off' the old Sepolia switch cannot go to a test network"],
];
for (const [id, change, allowed, name] of SCOPE_CASES) {
  row(name, async (env) => {
    const s = state(id);
    const r = await tryChange(env, s, change);
    if (allowed) {
      const mode = env.prefs.testModeOf(await env.prefs.loadPrefs(r.store));
      return [r.error === null && mode === expectedMode(s), `${r.error?.name ?? 'saved'}; mode ${json(mode)}`];
    }
    return [r.error instanceof env.prefs.TestModeScopeError && r.stored === s.prefs, `${r.error?.name ?? 'saved'}; ${r.stored}`];
  });
}
row("the refusal is a TestModeScopeError whose message is the entry bridge.networkNotChanged (patch B gives it words of its own)", async (env) => {
  const r = await tryChange(env, state('mode-on-T'), { testNetwork: null });
  const e = r.error;
  return [e instanceof env.prefs.TestModeScopeError && e instanceof Error && e.name === 'TestModeScopeError' && e.message === EN['bridge.networkNotChanged'], `${e?.name}: ${e?.message}`];
});
row('networkChoiceAllowed agrees with saveNetworkChoice on every state and every change', async (env) => {
  const bad = [];
  for (const s of STATES.filter((x) => !(x.id in RECORD_STATE))) {
    const current = await env.prefs.loadPrefs(storeFor(s));
    for (const change of CHANGES) {
      const r = await tryChange(env, s, change);
      if (env.prefs.networkChoiceAllowed(current, change) !== (r.error === null)) bad.push(`${s.id} ${json(change)}`);
    }
  }
  return [bad.length === 0, bad.slice(0, 10).join(', ')];
});
row("where the mode is not chosen, saveNetworkChoice writes, for every state and every change, exactly what savePrefs of the tree before wrote (but the stored answer, which the tree before drops)", async (env) => {
  const bad = [];
  for (const s of STATES.filter((x) => expectedMode(x) === null)) {
    for (const change of CHANGES) {
      const a = storeFor(s);
      const b = storeFor(s);
      const ra = await outcome(() => env.prefs.saveNetworkChoice(change, a));
      const rb = await outcome(() => BASE_PREFS.savePrefs(change, b));
      const sa = a.map.get(PREFS_KEY);
      const sb = b.map.get(PREFS_KEY);
      const strip = (text) => {
        if (text === undefined) return undefined;
        const p = JSON.parse(text);
        delete p.testMode;
        return JSON.stringify(p);
      };
      const answer = storedAnswer(s);
      const sameText = answer === undefined ? sa === sb : strip(sa) === sb && JSON.parse(sa).testMode === answer;
      if (json(ra) !== json(rb) || !sameText) bad.push(`${s.id} ${json(change)}: ${json(ra)} ${sa} | ${json(rb)} ${sb}`);
    }
  }
  return [bad.length === 0, bad.slice(0, 5).join(' || ')];
});
const SETTERS = [
  ['setSepolia', 'setSepolia: (on) => patchNetworks({ sepolia: on }),'],
  ['setTestNetwork', 'setTestNetwork: (network) => patchNetworks({ testNetwork: network }),'],
  ['setSolanaDevnet', 'setSolanaDevnet: (on) => patchNetworks({ solanaDevnet: on }),'],
  ['setBitcoinSignet', 'setBitcoinSignet: (on) => patchNetworks({ bitcoinSignet: on }),'],
];
for (const [name, line] of SETTERS) {
  row(`PrefsContext.tsx: ${name} saves through patchNetworks`, async (env) => [env.prefsContextText.includes(line), line]);
}
row('PrefsContext.tsx: patchNetworks saves through saveNetworkChoice, and no network field is saved through the plain patch', async (env) => {
  const t = env.prefsContextText;
  const plain = /patch\(\{\s*(testNetwork|sepolia|solanaDevnet|bitcoinSignet)\b/.test(t);
  return [t.includes('const next = await saveNetworkChoice(update);') && !plain, plain ? 'a network field goes through patch' : ''];
});

// 9. The removal and the reset of the chosen custom network ---------------------------------------

async function removeIn(env, id, caip2) {
  const store = storeFor(state(id));
  const report = await env.custom.removeCustomNetwork(caip2, { store, removers: [] });
  const after = await env.prefs.loadPrefs(store);
  return { report, after, mode: env.prefs.testModeOf(after) };
}
async function resetIn(env, id) {
  const store = storeFor(state(id));
  await env.custom.resetCustomNetworks(store);
  const after = await env.prefs.loadPrefs(store);
  return { after, mode: env.prefs.testModeOf(after) };
}

row("removal of the chosen custom test network in 'on': the choice becomes Ethereum Sepolia, switchedToSepolia true, switchedToMainnet false, still 'on'", async (env) => {
  const r = await removeIn(env, 'mode-on-CT', LINEA);
  return [r.after.testNetwork === SEPOLIA && r.report.switchedToSepolia === true && r.report.switchedToMainnet === false && r.mode === 'on' && r.report.networkRemoved, json(r)];
});
row('describeRemoval says nothing of a switch to Ethereum Sepolia: owed by the second patch of 36-29', async (env) => {
  const r = await removeIn(env, 'mode-on-CT', LINEA);
  const text = env.custom.describeRemoval('Linea Sepolia', r.report);
  const without = env.custom.describeRemoval('Linea Sepolia', { ...r.report, switchedToSepolia: undefined });
  return [r.report.switchedToSepolia === true && text === without && !text.includes('Ethereum Sepolia') && !text.includes(EN['settings.custom.removed.mainnet']), text];
});
for (const id of ['S-CT-sol0-btc0', 'S-CT-sol0-btc1', 'S-CT-sol1-btc0', 'S-CT-sol1-btc1', 'mode-later-CT', 'mode-on-CT-sol-main']) {
  row(`removal of the chosen custom test network in state ${id} (not 'on'): Ethereum mainnet, switchedToMainnet true, switchedToSepolia absent, today's sentence`, async (env) => {
    const r = await removeIn(env, id, LINEA);
    const text = env.custom.describeRemoval('Linea Sepolia', r.report);
    return [r.after.testNetwork === null && r.report.switchedToMainnet === true && !r.report.switchedToSepolia && !Object.hasOwn(r.report, 'switchedToSepolia') && text.includes(EN['settings.custom.removed.mainnet']), json(r.report)];
  });
}
row("removal of the chosen custom main network in 'off': Ethereum mainnet, switchedToMainnet true, still 'off'", async (env) => {
  const r = await removeIn(env, 'mode-off-CM', POLYGON);
  return [r.after.testNetwork === null && r.report.switchedToMainnet === true && !Object.hasOwn(r.report, 'switchedToSepolia') && r.mode === 'off', json(r)];
});
row("removal of a custom network that is not the choice in 'on' changes no choice", async (env) => {
  const r = await removeIn(env, 'mode-on-CT', POLYGON);
  return [r.after.testNetwork === LINEA && r.report.switchedToMainnet === false && !Object.hasOwn(r.report, 'switchedToSepolia') && r.mode === 'on', json(r)];
});
row("reset of the custom networks while a custom test network is chosen in 'on': Ethereum Sepolia, still 'on'", async (env) => {
  const r = await resetIn(env, 'mode-on-CT');
  return [r.after.testNetwork === SEPOLIA && r.mode === 'on', json(r)];
});
for (const id of ['S-CT-sol0-btc0', 'S-CT-sol1-btc1', 'mode-later-CT', 'mode-on-CT-sol-main', 'mode-off-CM', 'S-CM-sol1-btc1']) {
  row(`reset of the custom networks in state ${id} (not 'on'): Ethereum mainnet, as before`, async (env) => {
    const r = await resetIn(env, id);
    return [r.after.testNetwork === null, json(r)];
  });
}

// 10. Dogecoin in 'on' ----------------------------------------------------------------------------

row('Dogecoin is the only Blockbook network, on its own slot', async (env) => {
  const bb = env.defaults.DEFAULT_NETWORKS.filter((n) => n.kind === 'blockbook');
  return [bb.length === 1 && bb[0].chainId === DOGE_SLOT, json(bb.map((n) => n.chainId))];
});
for (const id of ['mode-on-T', 'mode-on-CT', 'mode-on-T-no-doge', 'mode-on-custom-unregistered']) {
  row(`in 'on' (${id}) getEndpoint, getAllEndpoints and peekEndpointHealth give Dogecoin no endpoint, no API key header`, async (env) => {
    const store = storeFor(state(id));
    const one = await env.networks.getEndpoint(DOGE_SLOT, { store });
    const all = (await env.networks.getAllEndpoints({ store })).find((e) => e.forChainId === DOGE_SLOT);
    const peek = (await env.networks.peekEndpointHealth({ store })).find((p) => p.slot === DOGE_SLOT);
    const none = (e) => e && e.url === null && e.isOverride === false && e.headers === undefined && e.network.chainId === DOGE_SLOT;
    return [none(one) && none(all) && peek.overrideUrl === null, json({ one: endpointView(one), all: endpointView(all), peek })];
  });
}
for (const id of ['S-T-sol1-btc1', 'mode-later-S8', 'mode-off-M', 'mode-on-sol-main', 'mode-invalid-ON']) {
  row(`not 'on' (${id}): Dogecoin resolves to its stored Blockbook endpoint, with its header`, async (env) => {
    const store = storeFor(state(id));
    const one = await env.networks.getEndpoint(DOGE_SLOT, { store });
    const all = (await env.networks.getAllEndpoints({ store })).find((e) => e.forChainId === DOGE_SLOT);
    const ok = (e) => e.url === 'https://doge-blockbook.example.org' && e.isOverride === true && e.headers !== undefined;
    return [ok(one) && ok(all), json(endpointView(one))];
  });
}

// 11. When the question may be shown ------------------------------------------------------------------

const SHOWN = { prefsReady: true, unlocked: true, hasWallet: true, record: 'readable', testMode: undefined };
const QUESTION_CASES = [
  [{}, true, 'the question is shown once the preferences are read, unlocked, with a wallet, and no answer stored'],
  [{ record: 'absent' }, true, 'the question is shown when there is no preference record'],
  [{ record: 'unreadable' }, false, 'the question is not shown over a record that exists and cannot be read'],
  [{ testMode: 'later' }, false, "the question is not shown after 'later'"],
  [{ testMode: 'on' }, false, "the question is not shown after 'on'"],
  [{ testMode: 'off' }, false, "the question is not shown after 'off'"],
  [{ unlocked: false }, false, 'the question is not shown while the app is locked'],
  [{ prefsReady: false }, false, 'the question is not shown before the preferences are read'],
  [{ hasWallet: false }, false, 'the question is not shown without a wallet'],
];
for (const [over, want, name] of QUESTION_CASES) {
  row(name, async (env) => {
    const got = env.prefs.testModeQuestionShown({ ...SHOWN, ...over });
    return [got === want, json(got)];
  });
}

// 12. The Dogecoin mainnet demonstration -----------------------------------------------------------------

const DEMO_TEXT = readFileSync(join(REPO, 'scripts', 'testnet', 'doge-mainnet-demo.mjs'), 'utf8');
const paramsOf = (text, fn) => {
  const m = new RegExp(`export async function ${fn}\\(([^)]*)\\)`).exec(text);
  return m ? m[1].split(',').map((p) => p.trim().split(/[:=\s]/)[0]).filter(Boolean) : null;
};
row('send.ts loads neither prefs.ts nor networks.ts, statically or by a dynamic import in what it loads', async (env) => {
  const c = env.sendQuery.importClosure('src/wallet/send.ts');
  const named = (f) => /(^|\/)config\/(prefs|networks)(\.ts)?$/.test(f.replace(/\.tsx?$/, '')) || /config\/(prefs|networks)\.ts$/.test(f);
  const hits = [...c.files.filter(named), ...c.dynamic.filter((d) => /(prefs|networks)(\.ts)?$/.test(d.spec)).map((d) => `${d.rel}: import(${d.spec})`)];
  return [hits.length === 0 && c.files[0] === 'src/wallet/send.ts', hits.join(', ')];
});
row('prepareUtxoSend keeps its parameters: url, network, fromAddress, to, amount, options', async (env) => {
  const p = paramsOf(env.sendText, 'prepareUtxoSend');
  return [json(p) === json(['url', 'network', 'fromAddress', 'to', 'amount', 'options']), json(p)];
});
row('sendUtxo keeps its parameters: url, chainId, signer, quote, options', async (env) => {
  const p = paramsOf(env.sendText, 'sendUtxo');
  return [json(p) === json(['url', 'chainId', 'signer', 'quote', 'options']), json(p)];
});
row("the demonstration's import line names DOGECOIN_CHAIN_ID, prepareUtxoSend and sendUtxo from send.ts, and send.ts exports the three", async () => {
  const line = "import { DOGECOIN_CHAIN_ID, prepareUtxoSend, sendUtxo } from '../../app/src/wallet/send.ts';";
  const send = await import(pathToFileURL(join(APP, 'src', 'wallet', 'send.ts')).href);
  return [DEMO_TEXT.includes(line) && typeof send.DOGECOIN_CHAIN_ID === 'string' && typeof send.prepareUtxoSend === 'function' && typeof send.sendUtxo === 'function', ''];
});
row('the demonstration imports neither prefs.ts nor networks.ts and calls no getEndpoint', async () => {
  return [!/config\/(prefs|networks)/.test(DEMO_TEXT) && !/getEndpoint\(/.test(DEMO_TEXT), ''];
});

// ---------------------------------------------------------------------------
// Run the rows
// ---------------------------------------------------------------------------

async function runRow(name, env) {
  const fn = ROWS.get(name);
  if (!fn) throw new Error(`no row named ${name}`);
  try {
    return await fn(env);
  } catch (e) {
    return [false, `threw ${e?.name}: ${e?.message}`];
  }
}

console.log('check-test-mode: the store and the rules of the one test mode (slice 36-29, first patch)');
for (const name of ROWS.keys()) {
  const [ok, detail] = await runRow(name, REAL);
  check(name, ok, detail);
}
check('no request was made', fetchCalls === 0, `${fetchCalls} call(s) of fetch`);

// ---------------------------------------------------------------------------
// 13. Mutants, each caught by the named row
// ---------------------------------------------------------------------------

console.log('\ncheck-test-mode: 13. planted mutations, each caught by the named row');

const { customNetworksCopyText } = await import('./network-removal-trace.mjs');
let customCopies = 0;
async function customMutant(pairs) {
  let text = readFileSync(join(APP, 'src', 'wallet', 'custom-networks.ts'), 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`mutation anchor not found in custom-networks.ts: ${from}`);
    text = text.replace(from, to);
  }
  // A copy in the loader's folder of mutants (removed when the process exits).
  mkdirSync(loader.dir, { recursive: true });
  customCopies += 1;
  const file = join(loader.dir, `cn${customCopies}-custom-networks.ts`);
  writeFileSync(file, customNetworksCopyText(APP, text));
  return import(pathToFileURL(file).href);
}

const prefsMutant = async (pairs) => ({ ...REAL, prefs: await loader.mutate('src/config/prefs.ts', pairs) });
const networksMutant = async (pairs) => ({ ...REAL, networks: await loader.mutate('src/config/networks.ts', pairs) });

const MUTANTS = [
  ['testModeOf ignoring the networks', () => prefsMutant([['if (prefs.testMode === \'on\' && evmChoiceIsTest(prefs.testNetwork) && prefs.solanaDevnet && prefs.bitcoinSignet) return \'on\';', "if (prefs.testMode === 'on') return 'on';"]]),
    "testModeOf: state mode-on-sol-main reads as not chosen"],
  ["the answer 'on' not writing Bitcoin signet", () => prefsMutant([["      bitcoinSignet: true,\n      testMode: 'on',", "      testMode: 'on',"]]),
    "answer 'on' from S-M-sol0-btc0 writes Bitcoin signet"],
  ["the answer 'on' writing Ethereum Sepolia over a test network already chosen", () => prefsMutant([['testNetwork: evmChoiceIsTest(current.testNetwork) ? current.testNetwork : (EVM_SEPOLIA.caip2 as TestNetworkId)', 'testNetwork: EVM_SEPOLIA.caip2 as TestNetworkId']]),
    "answer 'on' from T2-base-sepolia keeps Base Sepolia (a test network already chosen is kept)"],
  ["the answer 'off' dropping a custom main network", () => prefsMutant([['testNetwork: current.testNetwork !== null && !evmChoiceIsTest(current.testNetwork) ? current.testNetwork : null', 'testNetwork: null']]),
    "answer 'off' from S-CM-sol1-btc1 keeps Polygon (a main network the user added is kept)"],
  ["the removal in 'on' falling back to Ethereum mainnet", () => customMutant([["savePrefs({ testNetwork: EVM_SEPOLIA.caip2 as TestNetworkId }, store);\n      switchedToSepolia = true;", 'savePrefs({ testNetwork: null }, store);\n      switchedToSepolia = true;']]).then((custom) => ({ ...REAL, custom })),
    "removal of the chosen custom test network in 'on': the choice becomes Ethereum Sepolia, switchedToSepolia true, switchedToMainnet false, still 'on'"],
  ["the removal in 'on' reporting a switch to mainnet", () => customMutant([['switchedToSepolia = true;', 'switchedToSepolia = true;\n      switchedToMainnet = true;']]).then((custom) => ({ ...REAL, custom })),
    "removal of the chosen custom test network in 'on': the choice becomes Ethereum Sepolia, switchedToSepolia true, switchedToMainnet false, still 'on'"],
  ["the reset in 'on' falling back to Ethereum mainnet", () => customMutant([["testNetwork: onBefore ? (EVM_SEPOLIA.caip2 as TestNetworkId) : null", 'testNetwork: null']]).then((custom) => ({ ...REAL, custom })),
    "reset of the custom networks while a custom test network is chosen in 'on': Ethereum Sepolia, still 'on'"],
  ['the setters allowing a change of scope', () => prefsMutant([['if (!networkChoiceAllowed(current, patch)) throw new TestModeScopeError();', '']]),
    "in 'on' the EVM choice cannot go to Ethereum mainnet"],
  ['the scope rule refusing a change before the answer', () => prefsMutant([['if (mode === null) return true;', "if (mode === null) return patch.testNetwork === undefined;"]]),
    "where the mode is not chosen, saveNetworkChoice writes, for every state and every change, exactly what savePrefs of the tree before wrote (but the stored answer, which the tree before drops)"],
  ["Dogecoin resolving in 'on'", () => networksMutant([["return network.kind === 'blockbook' && testModeOf(prefs) === 'on';", 'return false;']]),
    "in 'on' (mode-on-T) getEndpoint, getAllEndpoints and peekEndpointHealth give Dogecoin no endpoint, no API key header"],
  ["Dogecoin given no endpoint where the mode is not chosen", () => networksMutant([["return network.kind === 'blockbook' && testModeOf(prefs) === 'on';", "return network.kind === 'blockbook' && testModeOf(prefs) !== 'off';"]]),
    "not 'on' (S-T-sol1-btc1): Dogecoin resolves to its stored Blockbook endpoint, with its header"],
  ["the question shown after 'later'", () => prefsMutant([["input.testMode === undefined", "input.testMode !== 'on' && input.testMode !== 'off'"]]),
    "the question is not shown after 'later'"],
  ["the dismissal not written", () => prefsMutant([["if (answer === 'later') return { testMode: 'later' };", 'if (answer === \'later\') return {};']]),
    "answer 'later' (a dismissal) is written"],
  ['the question drawn while locked', () => prefsMutant([['input.prefsReady && input.unlocked &&', 'input.prefsReady &&']]),
    'the question is not shown while the app is locked'],
  ['the question drawn over a record that cannot be read', () => prefsMutant([["input.record !== 'unreadable' &&", '']]),
    'the question is not shown over a record that exists and cannot be read'],
  ['the read-back skipped', () => prefsMutant([['const saved = answer === \'later\' ? back.prefs.testMode === \'later\' : testModeOf(back.prefs) === answer;', 'const saved = true;']]),
    'a write the store drops is reported not saved, with the preferences as read back'],
  ['send.ts importing prefs.ts', async () => ({ ...REAL, sendQuery: appSource.withOverlay({ 'src/wallet/send.ts': `import { loadPrefs } from '../config/prefs';\nvoid loadPrefs;\n${REAL.sendText}` }) }),
    'send.ts loads neither prefs.ts nor networks.ts, statically or by a dynamic import in what it loads'],
  ['a mode parameter added to prepareUtxoSend', async () => ({ ...REAL, sendText: REAL.sendText.replace('  options: UtxoBackendOptions = {},\n): Promise<UtxoSendQuote> {', '  options: UtxoBackendOptions = {},\n  testMode: string | null = null,\n): Promise<UtxoSendQuote> {') }),
    'prepareUtxoSend keeps its parameters: url, network, fromAddress, to, amount, options'],
  ['a stored answer that is not one of the three kept', () => prefsMutant([["return value === 'on' || value === 'off' || value === 'later' ? value : undefined;", 'return value as TestModeAnswer;']]),
    "state mode-invalid-ON: an answer that is not one of the three reads as absent"],
  ['loadPrefs always returning a testMode key', () => prefsMutant([['...(testMode === undefined ? {} : { testMode }),', 'testMode,']]),
    "loadPrefs's fields equal today's for every record without a stored answer (no testMode key, not even undefined)"],
  ['an unreadable record told as absent', () => prefsMutant([["return { prefs: { ...DEFAULT_PREFS }, record: 'unreadable' };\n  }\n}", "return { prefs: { ...DEFAULT_PREFS }, record: 'absent' };\n  }\n}"]]),
    'readPrefsRecord: state damaged-json is unreadable'],
  ['PrefsContext: setTestNetwork through the plain patch', async () => ({ ...REAL, prefsContextText: REAL.prefsContextText.replace('setTestNetwork: (network) => patchNetworks({ testNetwork: network }),', 'setTestNetwork: (network) => patch({ testNetwork: network }),') }),
    'PrefsContext.tsx: setTestNetwork saves through patchNetworks'],
];

for (const [what, build, rowName] of MUTANTS) {
  if (!ROWS.has(rowName)) {
    check(`mutant caught: ${what} (row "${rowName}")`, false, 'no such row');
    continue;
  }
  let env;
  try {
    env = await build();
  } catch (e) {
    check(`mutant caught: ${what} (row "${rowName}")`, false, `the mutant could not be built: ${e.message}`);
    continue;
  }
  // Caught only when the row fails on what it checks, not because it threw.
  const [ok, detail] = await runRow(rowName, env);
  check(`mutant caught: ${what} (row "${rowName}")`, ok === false && !String(detail).startsWith('threw '), String(detail));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

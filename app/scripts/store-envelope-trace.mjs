// A helper for check-store-envelope.mjs (not a suite): the stores that keep a
// record in a versioned envelope (a version field spelled `version` or `v`), each
// driven through its own exported functions against a recording stand-in for
// AsyncStorage, as a trace that can be compared byte for byte.
//
// For every store listed in STORES the trace holds:
//
//   writes     the exact text the store writes for at least two different
//              states, from nothing stored, through its own save functions;
//   scenarios  for each stored text below, what each of the store's read
//              functions answers, and what each of its save functions does
//              after it (its answer or the error it threw, the storage left
//              behind and every call the store made to the storage, in
//              order):
//                absent, storage-fails (the read rejects), empty-text,
//                not-json, json-null, json-array, json-string, json-number,
//                version-0, version-2, version-string ("1"), version-missing,
//                version-null, other-spelling (the version under the other
//                spelling), both-spellings, extra-field, field-<f>-wrong and
//                field-<f>-missing for each body field f, any wrong shapes
//                the store lists itself, and valid-<n> for each text of
//                `writes` (a record written by the store itself).
//
// The texts of the scenarios are made from the texts of `writes`. When a
// recorded trace is given, they are made from the recorded texts, so that the
// tree after a change reads exactly the records the tree before wrote.
//
// The clock is fixed while a store is traced (Date.now and `new Date()`), so a
// trace does not depend on the time it was taken.

import { mnemonicToSeed, evmKeyProvider } from '@shiba-wallet/core';
import {
  KERNEL_WEBAUTHN_VALIDATOR,
  ensOwnedResolverSalt,
  predictVerifiableProxyAddress,
  serializeSessionKeyGrant,
} from '@shiba-wallet/chains-evm';
import { KERNEL_ACCOUNT_0, OWNER_0, TEST_MNEMONIC } from './fakes-kernel.mjs';
import { multisigAccountId } from '../src/wallet/account-ids.ts';

/** The fixed time of every trace (2026-12-01T00:00:00.000Z). */
export const TRACE_NOW_MS = 1_796_083_200_000;

// ---------------------------------------------------------------------------
// The recording stand-in for AsyncStorage
// ---------------------------------------------------------------------------

/**
 * An in-memory store that records every call: ['get', key], ['set', key,
 * value], ['remove', key]. With `failReads`, every getItem rejects (after
 * being recorded). With `removable: false` it has no removeItem, as some
 * stores' resets treat differently.
 */
export function tracingStore(initial = {}, { failReads = false, removable = true } = {}) {
  const map = new Map(Object.entries(initial));
  const calls = [];
  const store = {
    map,
    calls,
    async getItem(k) {
      calls.push(['get', k]);
      if (failReads) throw new Error('the stand-in storage refused the read');
      return map.has(k) ? map.get(k) : null;
    },
    async setItem(k, v) {
      calls.push(['set', k, v]);
      map.set(k, v);
    },
  };
  if (removable) {
    store.removeItem = async (k) => {
      calls.push(['remove', k]);
      map.delete(k);
    };
  }
  return store;
}

/** The store's contents as a plain object, keys sorted. */
function contents(store) {
  return Object.fromEntries([...store.map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// ---------------------------------------------------------------------------
// Turning answers into comparable values
// ---------------------------------------------------------------------------

/** A value as JSON-safe data: bigints, undefined, functions, Maps, Sets and errors spelled out. */
export function plain(value) {
  const seen = new WeakSet();
  const walk = (v) => {
    if (v === undefined) return { undefined: true };
    if (typeof v === 'bigint') return { bigint: v.toString() };
    if (typeof v === 'function') return { function: v.name || '(anonymous)' };
    if (typeof v === 'number' && !Number.isFinite(v)) return { number: String(v) };
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) return { cycle: true };
    seen.add(v);
    if (v instanceof Error) return { error: v.name, message: v.message };
    if (v instanceof Map) return { map: [...v.entries()].map(([k, x]) => [walk(k), walk(x)]) };
    if (v instanceof Set) return { set: [...v.values()].map(walk) };
    if (Array.isArray(v)) return v.map(walk);
    const out = {};
    for (const k of Object.keys(v)) out[k] = walk(v[k]);
    return out;
  };
  return walk(value);
}

/** Runs `fn`; its answer, or what it threw, as plain data. */
async function outcome(fn) {
  try {
    return { answer: plain(await fn()) };
  } catch (e) {
    return { threw: plain(e instanceof Error ? e : new Error(String(e))) };
  }
}

// ---------------------------------------------------------------------------
// A fixed clock
// ---------------------------------------------------------------------------

const RealDate = Date;

class FixedDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(TRACE_NOW_MS);
    else super(...args);
  }
  static now() {
    return TRACE_NOW_MS;
  }
}

// Random bytes (crypto.getRandomValues, which a store may use for an id) are
// a fixed sequence that starts again at every step of a trace.
let randomCounter = 0;
function resetRandom() {
  randomCounter = 0;
}
function fixedRandomValues(bytes) {
  for (let i = 0; i < bytes.length; i += 1) {
    randomCounter = (randomCounter + 1) % 251;
    bytes[i] = randomCounter;
  }
  return bytes;
}

async function withFixedClock(fn) {
  globalThis.Date = FixedDate;
  Object.defineProperty(globalThis.crypto, 'getRandomValues', { value: fixedRandomValues, configurable: true, writable: true });
  resetRandom();
  try {
    return await fn();
  } finally {
    globalThis.Date = RealDate;
    delete globalThis.crypto.getRandomValues;
  }
}

// ---------------------------------------------------------------------------
// The scenarios of one key
// ---------------------------------------------------------------------------

const OTHER_SPELLING = { version: 'v', v: 'version' };

/** An object with `first` as its first field, then `rest` in its order. */
function withFirst(first, value, rest) {
  return { [first]: value, ...rest };
}

/**
 * The stored texts of every scenario of one key: [name, text | null |
 * { failReads: true }]. `validTexts` are the texts the store wrote (or, when
 * replaying, the texts recorded from the tree before); the first one is the
 * model for the variants.
 */
export function scenarioTexts(key, validTexts) {
  const field = key.versionField;
  const other = OTHER_SPELLING[field];
  const model = JSON.parse(validTexts[0]);
  const { [field]: version, ...body } = model;
  const out = [
    ['absent', null],
    ['storage-fails', { failReads: true }],
    ['empty-text', ''],
    ['not-json', `{"${field}":${JSON.stringify(version)},`],
    // A record the store wrote, behind a byte-order mark: JSON.parse refuses
    // it, and nothing may repair the text before it is parsed.
    ['byte-order-mark', `\ufeff${validTexts[0]}`],
    ['json-null', 'null'],
    ['json-array', JSON.stringify([model])],
    ['json-string', JSON.stringify(validTexts[0])],
    ['json-number', '1'],
    ['version-0', JSON.stringify(withFirst(field, 0, body))],
    ['version-2', JSON.stringify(withFirst(field, 2, body))],
    ['version-string', JSON.stringify(withFirst(field, String(version), body))],
    ['version-missing', JSON.stringify(body)],
    ['version-null', JSON.stringify(withFirst(field, null, body))],
    ['other-spelling', JSON.stringify(withFirst(other, version, body))],
    ['both-spellings', JSON.stringify({ [field]: version, [other]: version, ...body })],
    ['extra-field', JSON.stringify({ ...model, extra: true })],
  ];
  for (const f of Object.keys(body)) {
    out.push([`field-${f}-wrong`, JSON.stringify({ ...model, [f]: 'wrong' })]);
    const { [f]: _gone, ...without } = model;
    out.push([`field-${f}-missing`, JSON.stringify(without)]);
  }
  for (const [name, make] of key.wrongShapes ?? []) out.push([`shape-${name}`, JSON.stringify(make(model))]);
  validTexts.forEach((t, i) => out.push([`valid-${i + 1}`, t]));
  return out;
}

/** A store holding one scenario's text under the key (plus the store's fixed other contents). */
function scenarioStore(def, key, text, options = {}) {
  const initial = { ...(def.alongside ?? {}) };
  let failReads = false;
  if (text !== null && typeof text === 'object') failReads = true;
  else if (text !== null) initial[key.name] = text;
  return tracingStore(initial, { failReads, ...options });
}

// ---------------------------------------------------------------------------
// Tracing one store
// ---------------------------------------------------------------------------

/**
 * The trace of one store with its module `mod` (the real module, or a mutant
 * copy). `recorded` is the store's trace from the record, whose written texts
 * are then the texts the scenarios read; without it, the texts written now
 * are used.
 */
export async function traceStore(def, mod, recorded = null) {
  return withFixedClock(async () => {
    if (def.before) await def.before(mod);
    const trace = { writes: {}, scenarios: {} };
    // 1. What the store writes, from nothing stored, state by state.
    for (const key of def.keys) {
      resetRandom();
      const store = tracingStore({ ...(def.alongside ?? {}) });
      const steps = [];
      for (const [label, fn] of key.writes) {
        const result = await outcome(() => fn(mod, store));
        steps.push({ step: label, ...result, stored: store.map.has(key.name) ? store.map.get(key.name) : null });
      }
      // A reset on a store that cannot delete keys writes the empty record.
      if (key.reset) {
        const flat = tracingStore({ [key.name]: steps[steps.length - 1].stored ?? '' }, { removable: false });
        const result = await outcome(() => key.reset(mod, flat));
        steps.push({ step: 'reset on a store without removeItem', ...result, stored: flat.map.has(key.name) ? flat.map.get(key.name) : null, calls: flat.calls });
        const removable = tracingStore({ [key.name]: steps[steps.length - 2].stored ?? '' });
        const result2 = await outcome(() => key.reset(mod, removable));
        steps.push({ step: 'reset on a store with removeItem', ...result2, stored: removable.map.has(key.name) ? removable.map.get(key.name) : null, calls: removable.calls });
      }
      trace.writes[key.name] = steps;
    }
    // 2. Every stored text: what each read answers, what each save does after it.
    for (const key of def.keys) {
      const recordedSteps = recorded?.writes?.[key.name];
      const source = recordedSteps ?? trace.writes[key.name];
      const validTexts = source
        .filter((s) => !s.step.startsWith('reset') && typeof s.stored === 'string')
        .map((s) => s.stored)
        .filter((t, i, all) => all.indexOf(t) === i);
      if (validTexts.length < 2) throw new Error(`${def.name} ${key.name}: fewer than two different texts were written`);
      const perKey = {};
      for (const [name, text] of scenarioTexts(key, validTexts)) {
        const scenario = { text: text !== null && typeof text === 'object' ? '(the read rejects)' : text, reads: {}, saves: {} };
        for (const [label, fn] of def.reads) {
          if (def.before) await def.before(mod);
          resetRandom();
          const store = scenarioStore(def, key, text);
          const result = await outcome(() => fn(mod, store));
          scenario.reads[label] = { ...result, calls: store.calls };
        }
        for (const [label, fn] of def.saves) {
          if (def.before) await def.before(mod);
          resetRandom();
          const store = scenarioStore(def, key, text);
          const result = await outcome(() => fn(mod, store));
          scenario.saves[label] = { ...result, after: contents(store), calls: store.calls };
        }
        perKey[name] = scenario;
      }
      trace.scenarios[key.name] = perKey;
    }
    return trace;
  });
}

// ---------------------------------------------------------------------------
// Fixed data
// ---------------------------------------------------------------------------

const ADDRESS_A = '0x00000000000000000000000000000000000000A1';
const ADDRESS_B = '0x00000000000000000000000000000000000000b2';
const seed = mnemonicToSeed(TEST_MNEMONIC);
const S0 = evmKeyProvider.deriveAccount(seed, 0, 0).address;
const S5 = evmKeyProvider.deriveAccount(seed, 0, 5).address;
const S6 = evmKeyProvider.deriveAccount(seed, 0, 6).address;
const SEPOLIA = 'eip155:11155111';
const MAINNET = 'eip155:1';
const hash = (byte) => '0x' + byte.repeat(32);

const KEY = (name, versionField, writes, extra = {}) => ({ name, versionField, writes, ...extra });

// The handle store: a record whose commitment is the one its own fields
// give (the store's strict parse recomputes it), for an owner whose resolver
// is the conventional one.
function handleRecord(mod, { signer, label, createdAt }) {
  const owner = signer;
  const resolver = predictVerifiableProxyAddress(owner, ensOwnedResolverSalt(owner));
  const record = {
    v: 1,
    chain: SEPOLIA,
    signer,
    owner,
    ownerKind: 'regular',
    label,
    name: `${label}.eth`,
    resolver,
    deploysResolver: true,
    duration: '31536000',
    total: '5000000',
    // 32 leading zero digits: a value no one would take for a real secret.
    secret: '0x' + '0'.repeat(32) + '5a'.repeat(16),
    commitment: hash('00'),
    setsReverse: true,
    recordTx: null,
    createdAt,
  };
  record.commitment = mod.planFromPending(record).commitment;
  return record;
}

const POLICY_SCOPE = { chain: SEPOLIA, owner: S0 };
const SCAN_ENTRY = {
  startBlock: '100',
  scannedThrough: '200',
  startsAtInstall: true,
  lastCheckedAt: 1_796_000_000,
  found: [],
};

// ---------------------------------------------------------------------------
// The stores
// ---------------------------------------------------------------------------

/**
 * Each store: `name`, `rel` (its module under app/), `keys` (each with its
 * storage key `name`, its `versionField`, its `writes` as [label, (mod,
 * store) => …] from nothing stored, an optional `reset` and optional
 * `wrongShapes`), `reads` and `saves` as [label, (mod, store) => …], an
 * optional `before(mod)` that clears the module's own state, and optional
 * `alongside` contents every store starts with.
 */
export const STORES = [
  {
    name: 'contacts',
    rel: 'src/wallet/contacts.ts',
    keys: [
      KEY('shiba-wallet.contacts.v1', 'version', [
        ['add a contact on Ethereum', (m, s) => m.addContact(MAINNET, 'Alice', ADDRESS_A, { store: s, now: () => new Date(TRACE_NOW_MS) })],
        ['add a contact on Sepolia', (m, s) => m.addContact(SEPOLIA, 'Bob', ADDRESS_B, { store: s, now: () => new Date(TRACE_NOW_MS + 1000) })],
        ['rename the first', (m, s) => m.renameContact(MAINNET, ADDRESS_A, 'Alice Two', s)],
      ], {
        reset: (m, s) => m.resetContacts(s),
        wrongShapes: [['networks-array', (o) => ({ ...o, networks: [] })], ['networks-null', (o) => ({ ...o, networks: null })]],
      }),
    ],
    reads: [
      ['loadContacts(Ethereum)', (m, s) => m.loadContacts(MAINNET, s)],
      ['loadContacts(Sepolia)', (m, s) => m.loadContacts(SEPOLIA, s)],
    ],
    saves: [
      ['addContact', (m, s) => m.addContact(MAINNET, 'Carol', ADDRESS_B, { store: s, now: () => new Date(TRACE_NOW_MS + 2000) })],
      ['deleteContact', (m, s) => m.deleteContact(MAINNET, ADDRESS_A, s)],
    ],
  },
  {
    name: 'notes',
    rel: 'src/wallet/notes.ts',
    keys: [
      KEY('shiba-wallet.tx-notes.v1', 'version', [
        ['a note on a transaction', (m, s) => m.saveNote(SEPOLIA, { txid: hash('11') }, 'Rent', { store: s })],
        ['a note on an operation', (m, s) => m.saveNote(SEPOLIA, { userOpHash: hash('22') }, 'Gift', { store: s })],
        ['the first note removed', (m, s) => m.saveNote(SEPOLIA, { txid: hash('11') }, '', { store: s })],
      ], {
        reset: (m, s) => m.wipeTransactionNotes(s),
        wrongShapes: [['networks-array', (o) => ({ ...o, networks: [] })]],
      }),
    ],
    reads: [['loadNotes', (m, s) => m.loadNotes(s)]],
    saves: [
      ['saveNote', (m, s) => m.saveNote(SEPOLIA, { txid: hash('33') }, 'Lunch', { store: s })],
      ['linkUserOperation', (m, s) => m.linkUserOperation(SEPOLIA, hash('22'), hash('44'), s)],
      ['resetNotes', (m, s) => m.resetNotes(s)],
    ],
  },
  {
    name: 'inheritance (the takeover scan)',
    rel: 'src/wallet/inheritance.ts',
    alongside: {},
    keys: [
      KEY('shiba-wallet.inheritance.v1', 'version', [
        // The scan state is written by the scan itself (which needs a node);
        // the writes here start from a stored state the store accepts.
        ['seed two accounts\' scan states', async (_m, s) => {
          await s.setItem('shiba-wallet.inheritance.v1', JSON.stringify({ version: 1, entries: { [`${SEPOLIA}|${KERNEL_ACCOUNT_0.toLowerCase()}`]: SCAN_ENTRY, [`${SEPOLIA}|${ADDRESS_B.toLowerCase()}`]: { ...SCAN_ENTRY, startBlock: '300' } } }));
        }],
        ['clear one account\'s scan state', (m, s) => m.clearTakeoverScanState(SEPOLIA, ADDRESS_B.toLowerCase(), s)],
        ['clear the other\'s', (m, s) => m.clearTakeoverScanState(SEPOLIA, KERNEL_ACCOUNT_0.toLowerCase(), s)],
      ], {
        reset: (m, s) => m.resetTakeoverScanStates(s),
        wrongShapes: [['entries-array', (o) => ({ ...o, entries: [] })], ['entries-null', (o) => ({ ...o, entries: null })]],
      }),
    ],
    reads: [
      ['getTakeoverScanState', (m, s) => m.getTakeoverScanState(SEPOLIA, KERNEL_ACCOUNT_0.toLowerCase(), s)],
      ['listFoundTakeoverApprovals', (m, s) => m.listFoundTakeoverApprovals(s)],
    ],
    saves: [['clearTakeoverScanState', (m, s) => m.clearTakeoverScanState(SEPOLIA, ADDRESS_B.toLowerCase(), s)]],
  },
  {
    name: 'price alerts',
    rel: 'src/wallet/price-alerts.ts',
    keys: [
      KEY('shiba-wallet.price-alerts.v1', 'version', [
        ['follow two assets', (m, s) => m.updatePriceAlerts((b) => ({ book: m.addToWatchlist(m.addToWatchlist(b, m.WATCHABLE_ASSETS[0].id), m.WATCHABLE_ASSETS[1].id), result: null }), s)],
        ['an alert', (m, s) => m.updatePriceAlerts((b) => m.addAlert(b, { assetId: m.WATCHABLE_ASSETS[0].id, direction: 'above', threshold: '100000', quote: null, nowMs: TRACE_NOW_MS }), s)],
      ], {
        reset: (m, s) => m.resetPriceAlerts(s),
        wrongShapes: [['watchlist-object', (o) => ({ ...o, watchlist: {} })]],
      }),
    ],
    reads: [['loadPriceAlerts', (m, s) => m.loadPriceAlerts(s)]],
    saves: [['updatePriceAlerts (follow an asset)', (m, s) => m.updatePriceAlerts((b) => ({ book: m.addToWatchlist(b, m.WATCHABLE_ASSETS[2].id), result: 'done' }), s)]],
  },
  {
    name: 'pending transactions',
    rel: 'src/wallet/pending-transactions.ts',
    keys: [
      KEY('shiba-wallet.pending-tx.v1', 'version', [
        ['a sent transaction', (m, s) => m.recordPendingTransaction(pendingTx('11', '7'), s, TRACE_NOW_MS)],
        ['a second one', (m, s) => m.recordPendingTransaction(pendingTx('12', '8'), s, TRACE_NOW_MS)],
        ['the first forgotten', (m, s) => m.forgetPendingTransaction({ chain: SEPOLIA, hash: hash('11') }, s, TRACE_NOW_MS)],
      ], {
        reset: (m, s) => m.resetPendingRegistry(s),
        wrongShapes: [['records-object', (o) => ({ ...o, records: {} })]],
      }),
    ],
    reads: [
      ['loadPendingRegistry', (m, s) => m.loadPendingRegistry(s)],
      ['parseRegistry of the stored text', async (m, s) => m.parseRegistry(await s.getItem('shiba-wallet.pending-tx.v1'))],
    ],
    saves: [
      ['recordPendingTransaction', (m, s) => m.recordPendingTransaction(pendingTx('13', '9'), s, TRACE_NOW_MS)],
      ['forgetPendingRecordsOfSender', (m, s) => m.forgetPendingRecordsOfSender(s, S0)],
    ],
  },
  {
    name: 'handle (prepared registrations, spelled v)',
    rel: 'src/wallet/handle.ts',
    keys: [
      KEY('shiba-wallet.handle-pending.v1', 'v', [
        ['a prepared registration', (m, s) => m.savePendingHandle(s, handleRecord(m, { signer: S0, label: 'shibafixture', createdAt: 1 }))],
        ['a second account\'s', (m, s) => m.savePendingHandle(s, handleRecord(m, { signer: S5, label: 'shibafixturetwo', createdAt: 2 }))],
        ['the first forgotten', (m, s) => m.forgetPendingHandle(s, S0)],
      ], {
        reset: (m, s) => m.resetPendingHandles(s),
        wrongShapes: [['pending-object', (o) => ({ ...o, pending: {} })]],
      }),
    ],
    reads: [['loadPendingHandles', (m, s) => m.loadPendingHandles(s)]],
    saves: [
      ['savePendingHandle', (m, s) => m.savePendingHandle(s, handleRecord(m, { signer: S6, label: 'shibafixturethree', createdAt: 3 }))],
      ['forgetPendingHandle', (m, s) => m.forgetPendingHandle(s, S5)],
    ],
  },
  {
    name: 'accounts',
    rel: 'src/wallet/accounts.ts',
    keys: [
      KEY('shiba-wallet.accounts.v1', 'version', [
        ['add an account', (m, s) => m.addAccount('Savings', s)],
        ['rename account 0', (m, s) => m.renameAccount(0, 'Main', s)],
        ['add a watch-only account', (m, s) => m.addWatchOnlyAccountEntry(ADDRESS_A, 'Watched', s)],
      ], {
        reset: (m, s) => m.resetAccounts(s),
        wrongShapes: [['accounts-object', (o) => ({ ...o, accounts: {} })]],
      }),
    ],
    reads: [['loadAccounts', (m, s) => m.loadAccounts(s)]],
    saves: [
      ['addAccount', (m, s) => m.addAccount(null, s)],
      ['renameAccount', (m, s) => m.renameAccount(0, 'Renamed', s)],
      ['resetUnreadableAccounts', (m, s) => m.resetUnreadableAccounts(s)],
    ],
  },
  {
    name: 'recovery records and recoveries in progress',
    rel: 'src/wallet/recovery.ts',
    keys: [
      KEY('shiba-wallet.recovery-records.v1', 'version', [
        ['a recovery record', (m, s) => m.saveRecoveryMetadata(m.rebuildRecoveryRecord({ chainId: 11155111n, account: KERNEL_ACCOUNT_0, originalOwner: OWNER_0, index: 0, recordedAt: 1 }), s, { now: 10 })],
        ['marked exported', (m, s) => m.markRecordExported(SEPOLIA, KERNEL_ACCOUNT_0, s, 20)],
      ], {
        reset: (m, s) => m.resetRecoveryRecords(s),
        wrongShapes: [['entries-array', (o) => ({ ...o, entries: [] })], ['entries-null', (o) => ({ ...o, entries: null })]],
      }),
      KEY('shiba-wallet.recovery-progress.v1', 'version', [
        ['a recovery started', (m, s) => m.saveRecoveryProgress(m.draftRecoveryProgress(SEPOLIA, 0, S5, 5), s)],
        ['a second one', (m, s) => m.saveRecoveryProgress(m.draftRecoveryProgress(SEPOLIA, 1, S6, 6), s)],
        ['the first forgotten', (m, s) => m.removeRecoveryProgress(SEPOLIA, S5, s)],
      ], {
        wrongShapes: [['entries-array', (o) => ({ ...o, entries: [] })]],
      }),
    ],
    reads: [
      ['loadRecoveryRecords', (m, s) => m.loadRecoveryRecords(s)],
      ['loadRecoveryProgressList', (m, s) => m.loadRecoveryProgressList(s)],
    ],
    saves: [
      ['saveRecoveryMetadata', (m, s) => m.saveRecoveryMetadata(m.rebuildRecoveryRecord({ chainId: 11155111n, account: KERNEL_ACCOUNT_0, originalOwner: OWNER_0, index: 0, recordedAt: 2 }), s, { now: 30 })],
      ['saveRecoveryProgress', (m, s) => m.saveRecoveryProgress(m.draftRecoveryProgress(SEPOLIA, 2, S0, 7), s)],
      ['removeRecoveryProgress', (m, s) => m.removeRecoveryProgress(SEPOLIA, S6, s)],
      ['wipeRecoveryData', (m, s) => m.wipeRecoveryData(s, tracingStore())],
    ],
  },
  {
    name: 'spending limits and their history',
    rel: 'src/wallet/spending-policy.ts',
    before: async (m) => {
      await m.flushSpendingWrites();
    },
    keys: [
      KEY('shiba-wallet.spending-policies.v1', 'version', [
        ['a limit', (m, s) => m.saveSpendingPolicy(POLICY_SCOPE, policyInput(m, 1000n), [], { store: s, now: 100 })],
        ['a second limit', (m, s) => m.saveSpendingPolicy(POLICY_SCOPE, { ...policyInput(m, 2000n), windowSeconds: 3600 }, [], { store: s, now: 101 })],
      ], {
        reset: (m, s) => m.resetSpendingLimits(s),
        wrongShapes: [
          ['entries-null', (o) => ({ ...o, entries: null })],
          ['entries-array-of-one', (o) => ({ ...o, entries: [1] })],
          // An empty array has always read as no entries at all.
          ['entries-empty-array', (o) => ({ ...o, entries: [] })],
        ],
      }),
      KEY('shiba-wallet.spending-history.v1', 'version', [
        ['a limit and a spend', async (m, s) => {
          await m.saveSpendingPolicy(POLICY_SCOPE, policyInput(m, 1000n), [], { store: s, now: 100 });
          return m.recordAcceptedSpend({ scope: POLICY_SCOPE, spender: S0, calls: [{ to: ADDRESS_A, value: 5n }], fee: 0n, ref: hash('31'), store: s, now: 110 });
        }],
        ['a second spend', (m, s) => m.recordAcceptedSpend({ scope: POLICY_SCOPE, spender: S0, calls: [{ to: ADDRESS_A, value: 7n }], fee: 0n, ref: hash('32'), store: s, now: 120 })],
      ], {
        wrongShapes: [['entries-null', (o) => ({ ...o, entries: null })], ['entries-empty-array', (o) => ({ ...o, entries: [] })]],
      }),
    ],
    reads: [
      ['listSpendingPolicies', (m, s) => m.listSpendingPolicies(POLICY_SCOPE, s)],
      ['listSpendingScopes', (m, s) => m.listSpendingScopes(s)],
      ['listSpendRecords', (m, s) => m.listSpendRecords(POLICY_SCOPE, s)],
      ['spendingHistoryDamaged', (m, s) => m.spendingHistoryDamaged(s)],
    ],
    saves: [
      ['saveSpendingPolicy', async (m, s) => {
        try {
          return await m.saveSpendingPolicy(POLICY_SCOPE, { ...policyInput(m, 3000n), windowSeconds: 7200 }, [], { store: s, now: 130 });
        } finally {
          await m.flushSpendingWrites();
        }
      }],
      ['recordAcceptedSpend', async (m, s) => {
        try {
          return await m.recordAcceptedSpend({ scope: POLICY_SCOPE, spender: S0, calls: [{ to: ADDRESS_A, value: 9n }], fee: 0n, ref: hash('33'), store: s, now: 140 });
        } finally {
          await m.flushSpendingWrites();
        }
      }],
    ],
  },
  {
    name: 'multisig accounts',
    rel: 'src/wallet/multisig.ts',
    keys: [
      KEY('shiba-wallet.multisig.v1', 'version', [
        ['a multisig', (m, s) => m.createMultisigRecord({ chain: SEPOLIA, config: MULTISIG_CONFIG, localSigner: S0, now: 1 }, s)],
        ['renamed', (m, s) => m.renameMultisigRecord(multisigAccountId(0), 'Team', s)],
      ], {
        reset: (m, s) => m.resetMultisigRecords(s),
        wrongShapes: [['records-object', (o) => ({ ...o, records: {} })], ['cosigned-object', (o) => ({ ...o, cosigned: {} })]],
      }),
    ],
    reads: [
      ['listMultisigRecords', (m, s) => m.listMultisigRecords(undefined, s)],
      ['multisigListEntries', (m, s) => m.multisigListEntries(s)],
    ],
    saves: [['createMultisigRecord', (m, s) => m.createMultisigRecord({ chain: SEPOLIA, config: MULTISIG_CONFIG, localSigner: S0, name: 'Second', now: 2 }, s)]],
  },
];


STORES.push(
  {
    name: 'sessions',
    rel: 'src/wallet/sessions.ts',
    keys: [
      KEY('shiba-wallet.sessions.v1', 'version', [
        ['a session', (m, s) => m.saveSessionRecord(sessionRecord(m, '0x0000a001', 'Shop'), s)],
        ['a second session', (m, s) => m.saveSessionRecord(sessionRecord(m, '0x0000a002', 'Game'), s)],
      ], {
        reset: (m, s) => m.resetSessions(s),
        wrongShapes: [['records-array', (o) => ({ ...o, records: [] })], ['records-null', (o) => ({ ...o, records: null })]],
      }),
    ],
    reads: [
      ['loadSessions', (m, s) => m.loadSessions(s)],
      ['loadSessionsFor', (m, s) => m.loadSessionsFor(SEPOLIA, KERNEL_ACCOUNT_0, s)],
    ],
    saves: [['saveSessionRecord', (m, s) => m.saveSessionRecord(sessionRecord(m, '0x0000a003', 'Bank'), s)]],
  },
  {
    name: 'passkeys',
    rel: 'src/wallet/passkeys.ts',
    keys: [
      KEY('shiba-wallet.passkeys.v1', 'version', [
        ['a passkey', (m, s) => m.savePasskeyRecord(passkeyRecord(KERNEL_ACCOUNT_0, OWNER_0, 0, 'installing'), s)],
        ['its install confirmed', (m, s) => m.savePasskeyRecord(passkeyRecord(KERNEL_ACCOUNT_0, OWNER_0, 0, 'installed'), s)],
        ['a second account\'s', (m, s) => m.savePasskeyRecord(passkeyRecord(ADDRESS_A, S5, 1, 'installing'), s)],
      ], {
        reset: (m, s) => m.resetPasskeys(s),
        wrongShapes: [['records-array', (o) => ({ ...o, records: [] })]],
      }),
    ],
    reads: [
      ['loadPasskeys', (m, s) => m.loadPasskeys(s)],
      ['passkeyRecordForOwner', (m, s) => m.passkeyRecordForOwner(SEPOLIA, OWNER_0, s)],
    ],
    saves: [['savePasskeyRecord', (m, s) => m.savePasskeyRecord(passkeyRecord(ADDRESS_B, S6, 2, 'installing'), s)]],
  },
);

// A manual session on Sepolia whose grant the store's own reader accepts.
function sessionRecord(m, permissionId, label) {
  const grant = m.buildManualGrant({
    sessionKey: '0x' + '11'.repeat(20),
    drafts: [{ target: ADDRESS_A, selector: '', valueCapEth: '0.001' }],
    expirySeconds: 3600,
    gasBudgetEth: '',
    now: 1_796_000_000,
  });
  return {
    chain: SEPOLIA,
    account: KERNEL_ACCOUNT_0,
    owner: OWNER_0,
    accountIndex: 0,
    accountKind: 'kernel-v3.3',
    permissionId,
    policyCount: 2,
    grant: serializeSessionKeyGrant(grant),
    label,
    source: 'manual',
    dappUrl: null,
    createdAt: 1_796_000_000_000,
    installMode: 'explicit',
    keyHeld: true,
    installUserOpHash: null,
    revokeUserOpHash: null,
    localStatus: 'installed',
  };
}

// A passkey whose public key is the point of P-256 with x = 0 (on the curve,
// as the store's reader checks: y is the square root of the curve's b), for a
// configured relying party.
function passkeyRecord(account, owner, accountIndex, localStatus) {
  return {
    chain: SEPOLIA,
    account,
    owner,
    accountIndex,
    credentialId: 'AQIDBAUGBwg',
    rpId: 'wallet.example.org',
    publicKey: {
      x: '0x' + '0'.repeat(64),
      y: '0x66485c780e2f83d72433bd5d84a06bb6541c2af31dae871728bf856a174f93f4',
    },
    validator: KERNEL_WEBAUTHN_VALIDATOR.address,
    usePrecompiled: false,
    backupEligible: true,
    createdAt: 1_796_000_000_000,
    installUserOpHash: null,
    removeUserOpHash: null,
    localStatus,
  };
}

function pendingTx(byte, nonce) {
  return {
    kind: 'tx',
    chain: SEPOLIA,
    hash: hash(byte),
    nonce,
    from: S0.toLowerCase(),
    to: ADDRESS_A.toLowerCase(),
    value: '1',
    data: '0x',
    maxFeePerGas: '2000000000',
    maxPriorityFeePerGas: '1000000000',
    gasLimit: '21000',
    sentAt: TRACE_NOW_MS,
    action: 'send',
    replaces: null,
  };
}

function policyInput(m, cap) {
  return {
    token: m.NATIVE_TOKEN,
    symbol: 'ETH',
    decimals: 18,
    cap,
    windowSeconds: 86400,
    allowOverride: false,
    countFees: false,
  };
}

const MULTISIG_CONFIG = {
  signers: [
    { address: S0, weight: 1 },
    { address: S5, weight: 1 },
    { address: S6, weight: 1 },
  ],
  threshold: 2,
  delaySeconds: 0,
};

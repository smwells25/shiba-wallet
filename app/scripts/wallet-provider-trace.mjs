// A helper for check-wallet-provider.mjs (not a suite): the wallet provider
// (WalletProvider in src/wallet/WalletContext.tsx, with the hooks it is
// composed of) run under Node, a scenario of calls made on the context value
// it gives, and everything it does recorded as a trace.
//
// Node cannot render a React provider, so the provider's own code runs with
// everything around it replaced:
//
//   - The provider's files are compiled from source with the app's
//     TypeScript: src/wallet/WalletContext.tsx and every file under
//     src/wallet/wallet-provider/ (the hooks the provider is composed of).
//     Every other module they load is either the real module (the pure ones
//     and the account store, below) or a stand-in that records each call.
//     An import of a module that is on neither list, or of a name a module
//     does not have, is refused when the files are loaded, never guessed.
//   - React is a stand-in of its own (createReactStandIn below), with React's
//     rules for one component: hooks kept per call position; a state set
//     during a render renders again at once; a set outside a render to a
//     value that is not the current one (Object.is) asks for one render,
//     batched, on a macrotask; at each commit, the layout effects whose
//     dependencies changed run (every cleanup of the commit first, then
//     every new effect, in the order the hooks are called), then, on a later
//     macrotask and before any next render, the passive effects in the same
//     way. Unmounting runs every cleanup, layout first.
//   - The account store (src/wallet/accounts.ts) is the real module working
//     on a store in memory that records every read and write; every call the
//     provider makes into it is recorded too. The key vault
//     (src/wallet/storage.ts), the PIN record, the duress wallet, the
//     listeners and every reset of the wipe are stand-ins over a world: they
//     record each call with its arguments, answer from the world, and fail
//     when the world says so.
//
// The trace of a scenario holds, in order: every call into a stand-in or the
// account store, with its arguments; every read and write of the store in
// memory; every effect run and cleanup, by its position among the hooks and
// the text of its function; the sequence of hooks the provider calls (once,
// and again whenever it changes); at every commit, the members of the
// context value that changed since the last commit, each object and function
// by an identity number (so a member that stays the same object shows no
// change, and a new object shows a new number); and each step's result or
// what it threw. A recovery phrase and a private key never appear as text:
// each is shown by a name of its own.
//
// What the trace cannot show: React's own scheduling beyond the rules above,
// the native side, and the stand-ins' modules themselves (each is checked by
// its own suite).

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

/** The provider's own files: the context's file and the folder of its hooks. */
export const PROVIDER_FILE = 'src/wallet/WalletContext.tsx';
export const PROVIDER_FOLDER = 'src/wallet/wallet-provider/';

const NOW_MS = Date.parse('2026-12-01T12:00:00Z');

// Secrets of the worlds, built at run time and shown by name only.
const WORDS = (first, last) => [...Array(11).fill(first), last].join(' ');
export const PHRASE_A = WORDS('abandon', 'about');
export const PHRASE_B = WORDS('zoo', 'wrong');
export const KEY_1 = `0x${'11'.repeat(32)}`;
export const KEY_2 = `0x${'22'.repeat(32)}`;
const SECRET_NAMES = new Map([
  [PHRASE_A, '‹phrase A›'],
  [PHRASE_B, '‹phrase B›'],
  [KEY_1, '‹key 1›'],
  [KEY_1.slice(2), '‹key 1 bytes›'],
  [KEY_2, '‹key 2›'],
]);
// A phrase as a person may type it (other case, other spaces) is shown by name too.
const AS_TYPED = new Map([
  [PHRASE_A, '‹phrase A, as typed›'],
  [PHRASE_B, '‹phrase B, as typed›'],
]);

// ---------------------------------------------------------------------------
// Values as the trace shows them
// ---------------------------------------------------------------------------

/** A value as plain data; objects and functions by identity when `ids` is given. */
function shownWith(ids) {
  const show = (v, depth = 0) => {
    if (v === undefined) return '‹undefined›';
    if (typeof v === 'string') return SECRET_NAMES.get(v) ?? AS_TYPED.get(v.trim().toLowerCase().replace(/\s+/g, ' ')) ?? v;
    if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
    if (typeof v === 'bigint') return `${v}n`;
    if (v instanceof Uint8Array) return `‹${v.length} bytes›`;
    if (typeof v === 'function') return ids ? `ƒ#${ids(v)}` : 'ƒ';
    if (v instanceof Error) return { error: v.message };
    if (typeof v === 'object' && typeof v.__tag === 'string') return `#${v.__tag}`;
    if (depth > 6) return '…';
    const body = Array.isArray(v)
      ? v.map((x) => show(x, depth + 1))
      : Object.fromEntries(Object.keys(v).sort().map((k) => [k, show(v[k], depth + 1)]));
    return ids && depth === 0 ? { id: ids(v), value: body } : body;
  };
  return show;
}
const shown = shownWith(null);

// ---------------------------------------------------------------------------
// The React stand-in
// ---------------------------------------------------------------------------

function effectLabel(fn) {
  // The compiled text, with an imported name written as the source writes it
  // ("(0, rows_1.derivePublic)(…)" and "rows_1.EVM_SLOT" as "derivePublic(…)" and
  // "EVM_SLOT"), so a function that moved to another module reads the same.
  const text = String(fn)
    .replace(/\(0, [\w$]+_\d+\.([\w$]+)\)/g, '$1')
    .replace(/\b[\w$]+_\d+\.([\w$]+)/g, '$1')
    .replace(/\s+/g, ' ');
  return `${text.slice(0, 70)}… [${createHash('sha256').update(text).digest('hex').slice(0, 12)}]`;
}

/**
 * React for one component instance, with the rules in this file's header.
 * `onSet(slotName)` is told of every state set made outside a render.
 */
function createReactStandIn(push) {
  let current = null;
  const inst = { hooks: [], cursor: 0, renderAgain: false, layout: [], passive: [], kinds: [] };
  let scheduled = false;
  let passivePending = false;
  let rendersAsked = 0;
  let render = null;

  const hookOf = (kind, init) => {
    if (current !== inst) throw new Error('a hook was called outside a render');
    const i = inst.cursor;
    inst.cursor += 1;
    inst.kinds.push(kind);
    if (!(i in inst.hooks)) inst.hooks[i] = { kind, ...init() };
    if (inst.hooks[i].kind !== kind) throw new Error(`hook ${i} was a ${inst.hooks[i].kind} and is now a ${kind}`);
    return [inst.hooks[i], i];
  };
  const depsChanged = (a, b) => a === undefined || b === undefined || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
  const scheduleRender = () => {
    if (scheduled) return;
    scheduled = true;
    rendersAsked += 1;
    setImmediate(() => {
      scheduled = false;
      render();
    });
  };
  const effect = (kind) => (fn, deps) => {
    const [slot, i] = hookOf(kind, () => ({ deps: undefined, cleanup: undefined, ran: false }));
    inst.kinds[inst.kinds.length - 1] = `${kind} ${effectLabel(fn)}`;
    if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) {
      (kind === 'useLayoutEffect' ? inst.layout : inst.passive).push({ slot, i, fn, deps });
    }
  };
  const react = {
    createContext: (defaultValue) => ({ __tag: 'WalletContext', Provider: { __tag: 'WalletContext.Provider' }, defaultValue }),
    useContext: () => {
      throw new Error('useContext is not called by the provider');
    },
    useState(initial) {
      const [slot] = hookOf('useState', () => ({ value: typeof initial === 'function' ? initial() : initial }));
      if (!slot.set) {
        slot.set = (next) => {
          const value = typeof next === 'function' ? next(slot.value) : next;
          if (current === inst) {
            slot.value = value;
            inst.renderAgain = true;
            return;
          }
          if (Object.is(value, slot.value)) return;
          slot.value = value;
          scheduleRender();
        };
      }
      return [slot.value, slot.set];
    },
    useRef(initial) {
      return hookOf('useRef', () => ({ current: initial }))[0];
    },
    useEffect: effect('useEffect'),
    useLayoutEffect: effect('useLayoutEffect'),
    useCallback(fn, deps) {
      const [slot] = hookOf('useCallback', () => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: fn, ran: true });
      return slot.value;
    },
    useMemo(make, deps) {
      const [slot] = hookOf('useMemo', () => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: make(), ran: true });
      return slot.value;
    },
  };
  react.default = react;
  const runEffects = (list, kind) => {
    // Every cleanup of the commit first, then every new effect, in hook order.
    for (const e of list) {
      if (typeof e.slot.cleanup === 'function') {
        push(['cleanup', kind, e.i]);
        e.slot.cleanup();
        e.slot.cleanup = undefined;
      }
    }
    for (const e of list) {
      push(['effect', kind, e.i]);
      const out = e.fn();
      e.slot.cleanup = typeof out === 'function' ? out : undefined;
      e.slot.deps = e.deps;
      e.slot.ran = true;
    }
  };
  let pendingPassive = [];
  const flushPassive = () => {
    if (!passivePending) return;
    passivePending = false;
    const list = pendingPassive;
    pendingPassive = [];
    runEffects(list, 'passive');
  };
  /** Renders the component (and again while it sets its own state during the render), then commits. */
  const renderWith = (fn, props, onCommit) => {
    render = () => {
      flushPassive();
      for (let round = 0; ; round += 1) {
        if (round > 50) throw new Error('the provider set its state during every render (more than 50 in a row)');
        inst.cursor = 0;
        inst.layout = [];
        inst.passive = [];
        inst.kinds = [];
        inst.renderAgain = false;
        current = inst;
        let out;
        try {
          out = fn(props);
        } finally {
          current = null;
        }
        if (inst.renderAgain) continue;
        onCommit(out, inst.kinds);
        runEffects(inst.layout, 'layout');
        if (inst.passive.length > 0) {
          pendingPassive = inst.passive;
          passivePending = true;
          setImmediate(flushPassive);
        }
        return;
      }
    };
    render();
  };
  const unmount = () => {
    flushPassive();
    for (const kind of ['useLayoutEffect', 'useEffect']) {
      inst.hooks.forEach((slot, i) => {
        if (slot.kind === kind && typeof slot.cleanup === 'function') {
          push(['cleanup', kind === 'useLayoutEffect' ? 'layout' : 'passive', i]);
          slot.cleanup();
          slot.cleanup = undefined;
        }
      });
    }
  };
  return {
    react,
    jsxRuntime: { jsx: (type, props, key) => ({ type, props: props ?? {}, key }), jsxs: (type, props, key) => ({ type, props: props ?? {}, key }), Fragment: { __tag: 'Fragment' } },
    renderWith,
    unmount,
    busy: () => scheduled || passivePending,
    rendersAsked: () => rendersAsked,
  };
}

// ---------------------------------------------------------------------------
// The world and the stand-ins
// ---------------------------------------------------------------------------

/** A store in memory that records every read and write (the app's AsyncStorage). */
function recordingStore(push, tag, initial = {}) {
  const map = new Map(Object.entries(initial));
  const quiet = { on: false };
  return {
    __tag: tag,
    map,
    quiet,
    async getItem(key) {
      const v = map.has(key) ? map.get(key) : null;
      if (!quiet.on) push(['store', tag, 'get', key, v === null ? null : v]);
      return v;
    },
    async setItem(key, value) {
      if (!quiet.on) push(['store', tag, 'set', key, value]);
      map.set(key, value);
    },
    async removeItem(key) {
      if (!quiet.on) push(['store', tag, 'remove', key]);
      map.delete(key);
    },
  };
}

/** The index of each exported function's `store` parameter, read from the module's source. */
function storeParamIndexes(appRoot, rel) {
  const text = readFileSync(join(appRoot, rel), 'utf8');
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const out = {};
  for (const st of sf.statements) {
    if (!ts.isFunctionDeclaration(st) || !st.name) continue;
    if (!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const i = st.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === 'store');
    if (i >= 0) out[st.name.text] = i;
  }
  return out;
}

const REAL_MODULES = ['account-ids', 'chains', 'imported-keys', 'watch-only', 'bitcoin-signet', 'phrase-input'];

/** The real modules a run uses, loaded once per app root. */
const REAL_CACHE = new Map();
async function realModules(appRoot) {
  if (!REAL_CACHE.has(appRoot)) {
    const load = (rel) => import(pathToFileURL(join(appRoot, rel)).href);
    const out = {};
    for (const m of REAL_MODULES) out[`src/wallet/${m}.ts`] = await load(`src/wallet/${m}.ts`);
    out.accounts = await load('src/wallet/accounts.ts');
    out.pin = await load('src/wallet/pin.ts');
    out.duress = await load('src/wallet/duress.ts');
    out.core = await import('@shiba-wallet/core');
    out.storeParams = storeParamIndexes(appRoot, 'src/wallet/accounts.ts');
    REAL_CACHE.set(appRoot, out);
  }
  return REAL_CACHE.get(appRoot);
}

/**
 * The stand-ins of one run, by the module's path from the app root, over a
 * world: { modules, env } where env holds the listeners the provider
 * registered and the world's state.
 */
function makeStandIns(world, push, real) {
  world.fails ??= {};
  const fails = world.fails;
  const failure = (name) => {
    const list = fails[name];
    if (Array.isArray(list) && list.length > 0) {
      const f = list.shift();
      if (f) return new Error(typeof f === 'string' ? f : `${name} failed`);
    }
    return null;
  };
  const rec = (name, impl = () => undefined) => async (...args) => {
    push(['call', name, args.map((a) => shown(a))]);
    const err = failure(name);
    if (err) throw err;
    return impl(...args);
  };
  const recSync = (name, impl = () => undefined) => (...args) => {
    push(['call', name, args.map((a) => shown(a))]);
    const err = failure(name);
    if (err) throw err;
    return impl(...args);
  };
  const tagged = (tag) => ({ __tag: tag });
  const env = { listeners: {}, world };

  // The app's AsyncStorage: a recorded store in memory, also the account store's.
  const store = recordingStore(push, 'AsyncStorage', world.store ?? {});
  env.store = store;

  // ---- the key vault (src/wallet/storage.ts)
  const vault = {
    location: world.location ?? 'none',
    phrase: world.phrase ?? null,
    cache: new Map(Object.entries(world.publicCache ?? {}).map(([k, v]) => [Number(k), v])),
    keys: (world.importedKeys ?? []).map((k) => ({ ...k })),
    damagedKeys: world.importedKeysDamaged === true,
  };
  env.vault = vault;
  const promptTag = (group) => new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? tagged(`${group}.${key}`) : undefined) });
  const importedKeyVault = {
    __tag: 'importedKeyVault',
    list: rec('importedKeyVault.list', () => ({ keys: vault.keys.map(({ slot, address }) => ({ slot, address })), damaged: vault.damagedKeys })),
    save: rec('importedKeyVault.save', (hex, address) => {
      const slot = [0, 1, 2, 3, 4, 5, 6, 7].find((s) => !vault.keys.some((k) => k.slot === s));
      vault.keys.push({ slot, address, hex });
      return { info: { slot, address }, protectionDetail: null };
    }),
    read: rec('importedKeyVault.read', (slot) => {
      const k = vault.keys.find((x) => x.slot === slot);
      if (!k) throw new Error('That imported key is not on this phone.');
      return k.hex;
    }),
    remove: rec('importedKeyVault.remove', (slot) => {
      vault.keys = vault.keys.filter((k) => k.slot !== slot);
    }),
    removeAll: rec('importedKeyVault.removeAll', () => {
      vault.keys = [];
    }),
  };
  const profileVault = (profile) => ({
    __tag: `vault:${profile.id ?? profile}`,
    importedKeys: { removeAll: rec(`vault:${profile.id ?? profile}.importedKeys.removeAll`) },
    sessionKeys: tagged(`vault:${profile.id ?? profile}.sessionKeys`),
    removePhrase: rec(`vault:${profile.id ?? profile}.removePhrase`),
    deletePublicAccounts: rec(`vault:${profile.id ?? profile}.deletePublicAccounts`),
  });
  const storage = {
    appSecureBackend: recSync('appSecureBackend', () => tagged('appSecureBackend')),
    bindSecureStore: recSync('bindSecureStore'),
    createProfileVault: recSync('createProfileVault', (profile) => profileVault(profile)),
    deriveRecordsBackupKey: rec('deriveRecordsBackupKey', () => new Uint8Array(32)),
    RECORDS_BACKUP_PROMPTS: promptTag('RECORDS_BACKUP_PROMPTS'),
    deleteMnemonic: rec('deleteMnemonic', () => {
      vault.phrase = null;
      vault.location = 'none';
    }),
    deletePublicAccounts: rec('deletePublicAccounts', (indices) => {
      for (const i of indices) vault.cache.delete(i);
    }),
    dropPhraseTicket: recSync('dropPhraseTicket'),
    importedKeyVault,
    loadPublicAccount: rec('loadPublicAccount', (index) => vault.cache.get(index) ?? null),
    nativeSecureStoreBackend: recSync('nativeSecureStoreBackend', () => tagged('nativeSecureStoreBackend')),
    phraseLocation: rec('phraseLocation', () => vault.location),
    PROMPTS: promptTag('PROMPTS'),
    readPhrase: rec('readPhrase', () => vault.phrase),
    saveNewPhrase: rec('saveNewPhrase', (m) => {
      vault.phrase = m;
      vault.location = 'standard';
    }),
    savePublicAccount: rec('savePublicAccount', (index, entries) => {
      vault.cache.set(index, entries);
    }),
    sessionKeyVault: tagged('sessionKeyVault'),
    setApprovalTarget: recSync('setApprovalTarget'),
    upgradePhraseProtectionIfAutomatic: rec('upgradePhraseProtectionIfAutomatic', () => ({ state: 'standard' })),
  };

  // ---- the account store: the real module on the store in memory, each call recorded
  const accounts = {};
  for (const [name, value] of Object.entries(real.accounts)) {
    if (typeof value !== 'function' || !(name in real.storeParams)) {
      accounts[name] = value;
      continue;
    }
    const at = real.storeParams[name];
    accounts[name] = async (...args) => {
      push(['call', `accounts.${name}`, args.map((a) => shown(a))]);
      const err = failure(`accounts.${name}`);
      if (err) throw err;
      const full = [...args];
      while (full.length < at) full.push(undefined);
      if (full.length === at) full.push(store);
      return value(...full);
    };
  }

  // ---- the PIN record and the duress wallet
  const pinWorld = world.pin ?? { record: null };
  env.pinWorld = pinWorld;
  const holders = (name, initial) => {
    let v = initial;
    return { get: recSync(`${name}.get`, () => v), set: recSync(`${name}.set`, (x) => (v = x)) };
  };
  const pin = {
    ...real.pin,
    attemptPin: rec('attemptPin', (_backend, typed, _d, slot) => {
      if (pinWorld.record === 'damaged') throw new real.pin.PinRecordDamagedError();
      if (!pinWorld.record) return { kind: 'no-pin' };
      const slots = slot ? [slot] : ['primary', 'duress'];
      const hit = slots.find((s) => pinWorld.record[s] === typed);
      if (hit) return { kind: 'opened', slot: hit, lock: pinWorld.record.kind };
      return { kind: 'wrong', fails: 1, until: NOW_MS + 30_000, lock: pinWorld.record.kind };
    }),
    clearDuressSlot: rec('clearDuressSlot', () => {
      if (pinWorld.record && typeof pinWorld.record === 'object') delete pinWorld.record.duress;
    }),
    deletePinRecord: rec('deletePinRecord', () => {
      pinWorld.record = null;
    }),
    readPinRecord: rec('readPinRecord', () => {
      if (pinWorld.record === 'damaged') throw new real.pin.PinRecordDamagedError();
      return pinWorld.record ? { kind: pinWorld.record.kind } : null;
    }),
    setAppPin: rec('setAppPin', (_b, typed, _d, kind) => {
      pinWorld.record = { kind: kind ?? 'pin', primary: typed };
    }),
    setLockSlots: rec('setLockSlots', (_b, kind, app, duress) => {
      pinWorld.record = { kind, primary: app, ...(duress ? { duress } : {}) };
    }),
    setPinSlot: rec('setPinSlot', (_b, slot, typed) => {
      pinWorld.record = { ...pinWorld.record, [slot]: typed };
    }),
  };
  const decoy = { exists: world.decoyExists === true };
  const duress = {
    ...real.duress,
    appLockKind: holders('appLockKind', 'pin'),
    appPinPresence: holders('appPinPresence', false),
    decoyWalletExists: rec('decoyWalletExists', () => decoy.exists),
    profileForSlot: recSync('profileForSlot', (slot) => real.duress.profileForSlot(slot)),
    removeProfileRecords: rec('removeProfileRecords'),
    setUpDecoyWallet: rec('setUpDecoyWallet', () => {
      decoy.exists = true;
    }),
    wipeBothWallets: rec('wipeBothWallets', async (args) => {
      // As ./duress.ts runs it: each profile's vault and records, then the PIN record.
      for (const profile of [real.duress.DECOY_STORE_PROFILE, { id: 'primary' }]) {
        const v = args.vaultFor(profile);
        await v.importedKeys.removeAll();
        await args.resetRecords(profileStore(profile.id), v).catch((e) => push(['caught', 'resetRecords', e.message]));
        await v.removePhrase();
        await v.deletePublicAccounts(args.publicAccountIndices);
      }
    }),
  };

  // ---- the listeners
  const profileStores = new Map();
  const profileStore = (id) => {
    if (!profileStores.has(id)) profileStores.set(id, recordingStore(push, `store:${id}`));
    return profileStores.get(id);
  };
  const listener = (name) =>
    recSync(name, (fn) => {
      env.listeners[name] = fn;
      return recSync(`${name}:remove`);
    });
  const storeKeys = {
    AsyncStorage: store,
    activeStoreProfile: recSync('activeStoreProfile', () => env.activeProfile ?? { id: 'primary', keyPrefix: '' }),
    profileBoundStore: recSync('profileBoundStore', (_s, profile) => profileStore(profile.id)),
    setActiveStoreProfile: recSync('setActiveStoreProfile', (p) => {
      env.activeProfile = p;
    }),
  };
  const resets = (names) => Object.fromEntries(names.map((n) => [n, rec(n)]));
  const modules = {
    react: null, // set by the run
    'react/jsx-runtime': null,
    'react-native': {
      AppState: {
        addEventListener: recSync('AppState.addEventListener', (_kind, fn) => {
          env.listeners.appState = fn;
          return { remove: recSync('AppState.subscription.remove') };
        }),
      },
    },
    'expo-secure-store': tagged('SecureStore'),
    '@shiba-wallet/core': {
      createMnemonic: recSync('createMnemonic', () => world.created ?? PHRASE_B),
      isValidMnemonic: real.core.isValidMnemonic,
      mnemonicToSeed: real.core.mnemonicToSeed,
    },
    'src/wallet/storage.ts': storage,
    'src/wallet/store-keys.ts': storeKeys,
    'src/wallet/pin.ts': pin,
    'src/wallet/duress.ts': duress,
    'src/wallet/accounts.ts': accounts,
    'src/wallet/biometric.ts': { requireLocalAuth: tagged('requireLocalAuth') },
    'src/wallet/sessions.ts': resets(['forgetAllSessions']),
    'src/wallet/aa.ts': {
      addAaBroadcastRecorder: listener('addAaBroadcastRecorder'),
      addAaOperationSentListener: listener('addAaOperationSentListener'),
      addAaSentListener: listener('addAaSentListener'),
      clearAllEip7702Owners: rec('clearAllEip7702Owners'),
    },
    'src/wallet/recovery.ts': { recoveryRecordListener: recSync('recoveryRecordListener', () => tagged('recoveryRecordListener')), wipeRecoveryData: rec('wipeRecoveryData') },
    'src/wallet/browser-sites.ts': resets(['forgetBrowserConnections']),
    'src/wallet/notes.ts': resets(['wipeTransactionNotes']),
    'src/wallet/pending-transactions.ts': {
      forgetPendingRecordsOfSender: rec('forgetPendingRecordsOfSender', () => ({ state: 'done', removed: 0 })),
      pendingUserOpBroadcastRecorder: recSync('pendingUserOpBroadcastRecorder', () => tagged('pendingUserOpBroadcastRecorder')),
      pendingUserOpRecorder: recSync('pendingUserOpRecorder', () => tagged('pendingUserOpRecorder')),
      resetPendingRegistry: rec('resetPendingRegistry'),
    },
    'src/wallet/walletconnect.ts': resets(['walletConnectFollowProfile']),
    'src/wallet/bridge.ts': resets(['resetBridgeTransfers']),
    'src/wallet/inbox.ts': resets(['wipeInbox']),
    'src/wallet/price-alerts.ts': resets(['resetPriceAlerts']),
    'src/wallet/handle.ts': resets(['resetPendingHandles']),
    'src/wallet/insights.ts': { forgetInsightSnapshots: recSync('forgetInsightSnapshots') },
    'src/wallet/PrefsContext.tsx': { usePrefs: () => env.prefs },
    'src/i18n/index.ts': { t: (key) => `‹t:${key}›` },
    'src/wallet/contacts.ts': resets(['resetContacts']),
    'src/wallet/tokens.ts': resets(['resetTrackedTokens']),
    'src/wallet/inheritance.ts': resets(['resetTakeoverScanStates']),
    'src/wallet/multisig.ts': {
      addMultisigStoreListener: listener('addMultisigStoreListener'),
      multisigListEntries: rec('multisigListEntries', () => env.multisig ?? []),
      resetMultisigRecords: rec('resetMultisigRecords'),
    },
    'src/wallet/passkeys.ts': resets(['resetPasskeys']),
    'src/wallet/spending-policy.ts': {
      installSpendingRecorder: recSync('installSpendingRecorder', () => recSync('installSpendingRecorder:remove')),
      resetSpendingLimits: rec('resetSpendingLimits'),
    },
  };
  for (const m of REAL_MODULES) modules[`src/wallet/${m}.ts`] = real[`src/wallet/${m}.ts`];
  env.prefs = { bitcoinSignet: world.bitcoinSignet === true };
  env.multisig = world.multisig ?? [];
  return { modules, env };
}

// ---------------------------------------------------------------------------
// Loading the provider's files
// ---------------------------------------------------------------------------

function resolveRel(rel, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(rel), spec));
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (exists(c)) return c;
  return null;
}

/** The value imports of a file: [{ spec, names, namespace }]. */
function valueImportsOf(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
    const clause = st.importClause;
    if (clause?.isTypeOnly) continue;
    const entry = { spec: st.moduleSpecifier.text, names: [], namespace: false };
    const nb = clause?.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) entry.namespace = true;
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) entry.names.push((el.propertyName ?? el.name).text);
    out.push(entry);
  }
  return out;
}

/** The provider's own files under `appRoot` (with `overlay` texts by path in place of files; null: no such file). */
export function providerFiles(appRoot, overlay = {}) {
  const out = [PROVIDER_FILE];
  const dir = join(appRoot, PROVIDER_FOLDER);
  if (existsSync(dir)) for (const f of readdirSync(dir).sort()) if (/\.tsx?$/.test(f)) out.push(`${PROVIDER_FOLDER}${f}`);
  for (const [rel, text] of Object.entries(overlay)) if (rel.startsWith(PROVIDER_FOLDER) && text !== null && !out.includes(rel)) out.push(rel);
  return out.filter((rel) => overlay[rel] !== null);
}

const COMPILED = new Map();
function compiled(rel, text) {
  const key = `${rel}\0${text}`;
  if (!COMPILED.has(key)) {
    COMPILED.set(key, ts.transpileModule(text, {
      fileName: rel,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }));
  }
  return COMPILED.get(key);
}

function loadProvider(appRoot, modules, overlay) {
  const own = new Set(providerFiles(appRoot, overlay));
  const textOf = (rel) => (Object.hasOwn(overlay, rel) ? overlay[rel] : readFileSync(join(appRoot, rel), 'utf8'));
  const exists = (rel) => (Object.hasOwn(overlay, rel) ? overlay[rel] !== null : existsSync(join(appRoot, rel)) && statSync(join(appRoot, rel)).isFile());
  const keyOf = (rel, spec) => (spec.startsWith('.') ? resolveRel(rel, spec, exists) : spec);
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const text = textOf(rel);
    for (const imp of valueImportsOf(rel, text)) {
      const key = keyOf(rel, imp.spec);
      if (key === null) throw new Error(`${rel} imports ${imp.spec}, which does not resolve`);
      if (own.has(key)) continue;
      const mod = modules[key];
      if (!mod) throw new Error(`no stand-in for the module ${key} (imported by ${rel})`);
      for (const name of imp.names) if (!(name in mod)) throw new Error(`the stand-in for ${key} has no ${name} (imported by ${rel})`);
    }
    const out = compiled(rel, text);
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) throw new Error(`${rel} does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
    const module = { exports: {} };
    cache.set(rel, module);
    const requireFrom = (spec) => {
      const key = keyOf(rel, spec);
      if (key !== null && own.has(key)) return load(key);
      const mod = modules[key];
      if (!mod) throw new Error(`no stand-in for the module ${spec} (required by ${rel})`);
      return mod.__tag ? mod : { __esModule: true, default: mod.default ?? mod, ...mod };
    };
    // eslint-disable-next-line no-new-func
    new Function('require', 'module', 'exports', out.outputText)(requireFrom, module, module.exports);
    return module.exports;
  };
  return { exports: load(PROVIDER_FILE), files: [...own] };
}

// ---------------------------------------------------------------------------
// A scenario
// ---------------------------------------------------------------------------

const turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Runs one scenario on the tree at `appRoot` (with `overlay` texts in place of
 * files) and returns its trace. A scenario is { name, world, steps }: each step
 * is ['call', member, ...args] (the member of the context value called with the
 * arguments, its result awaited), ['fire', listener, ...args] (a listener the
 * provider registered called), ['prefs', changes] (the preferences the provider
 * reads change, and it renders again), ['world', fn] (fn(env) changes the
 * world) or ['unmount'].
 */
export async function runScenario(appRoot, scenario, overlay = {}) {
  const real = await realModules(appRoot);
  const trace = [];
  const push = (e) => trace.push(e);
  const world = structuredClone(scenario.world ?? {});
  const { modules, env } = makeStandIns(world, push, real);
  const R = createReactStandIn(push);
  modules.react = R.react;
  modules['react/jsx-runtime'] = R.jsxRuntime;
  const realNow = Date.now;
  Date.now = () => NOW_MS;
  const idMap = new Map();
  const ids = (v) => {
    if (!idMap.has(v)) idMap.set(v, idMap.size + 1);
    return idMap.get(v);
  };
  const showId = shownWith(ids);
  let last = null;
  let lastKinds = null;
  let value = null;
  let commits = 0;
  // A promise the provider starts and does not wait for, rejected: recorded where it happens.
  const unhandled = (reason) => push(['unhandled rejection', reason instanceof Error ? reason.message : String(reason)]);
  process.on('unhandledRejection', unhandled);
  try {
    push(['load']);
    const { exports } = loadProvider(appRoot, modules, overlay);
    if (typeof exports.WalletProvider !== 'function') throw new Error(`${PROVIDER_FILE} exports no WalletProvider`);
    const onCommit = (out, kinds) => {
      commits += 1;
      if (JSON.stringify(kinds) !== JSON.stringify(lastKinds)) {
        push(['hooks', kinds]);
        lastKinds = kinds;
      }
      value = out?.props?.value;
      const now = Object.fromEntries(Object.keys(value ?? {}).map((k) => [k, showId(value[k])]));
      const changed = { '‹value›': `#${ids(value)}` };
      if (last && last['‹value›'] === changed['‹value›']) delete changed['‹value›'];
      for (const [k, v] of Object.entries(now)) if (!last || JSON.stringify(last[k]) !== JSON.stringify(v)) changed[k] = v;
      if (last) for (const k of Object.keys(last)) if (!(k in now)) changed[k] = '‹gone›';
      push(['commit', commits, changed]);
      last = { ...now, '‹value›': `#${ids(value)}` };
    };
    push(['mount']);
    R.renderWith(exports.WalletProvider, { children: null }, onCommit);
    const settle = async () => {
      let idle = 0;
      while (idle < 4) {
        await turn();
        idle = R.busy() ? 0 : idle + 1;
      }
    };
    await settle();
    for (const step of scenario.steps ?? []) {
      const [kind, ...rest] = step;
      if (kind === 'call') {
        const [member, ...args] = rest;
        push(['step', member, args.map((a) => shown(a))]);
        const fn = value?.[member];
        try {
          const out = await fn(...args);
          push(['result', member, showId(out)]);
        } catch (e) {
          push(['threw', member, e instanceof Error ? `${e.name}: ${e.message}` : String(e)]);
        }
      } else if (kind === 'fire') {
        const [name, ...args] = rest;
        push(['fire', name, args.map((a) => shown(a))]);
        const out = env.listeners[name](...args);
        if (out && typeof out.then === 'function') await out.catch((e) => push(['threw', name, e.message]));
      } else if (kind === 'prefs') {
        push(['prefs', rest[0]]);
        env.prefs = { ...env.prefs, ...rest[0] };
        R.renderWith(exports.WalletProvider, { children: null }, onCommit);
      } else if (kind === 'world') {
        push(['world', rest[1] ?? 'changed']);
        rest[0](env);
      } else if (kind === 'unmount') {
        push(['unmount']);
        R.unmount();
      } else {
        throw new Error(`unknown step ${kind}`);
      }
      await settle();
    }
    push(['end', { commits, rendersAsked: R.rendersAsked() }]);
  } catch (e) {
    push(['run failed', e instanceof Error ? e.message : String(e)]);
  } finally {
    Date.now = realNow;
    process.off('unhandledRejection', unhandled);
  }
  return trace;
}

/** A trace as lines of text: one event per line, the scenario's name first. */
export function traceLines(name, trace) {
  return [`## ${name}`, ...trace.map((e) => JSON.stringify(e))];
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

/** A plain store in memory, for building a world's stored records with the real account store. */
function plainStore() {
  const map = new Map();
  return {
    map,
    getItem: async (k) => (map.has(k) ? map.get(k) : null),
    setItem: async (k, v) => void map.set(k, v),
    removeItem: async (k) => void map.delete(k),
  };
}

/** The address facts of the worlds, from the real modules of `appRoot`. */
async function facts(appRoot) {
  const real = await realModules(appRoot);
  const signet = real['src/wallet/bitcoin-signet.ts'];
  const ids = real['src/wallet/account-ids.ts'];
  const seed = real.core.mnemonicToSeed(PHRASE_A);
  const rows = (i) => real.accounts.deriveChainAccounts(seed, i);
  const cacheOf = (i, withSignet = true) => [
    ...rows(i).map(({ chainId, address, path }) => ({ chainId, address, path })),
    ...(withSignet ? [signet.signetCacheEntry(signet.deriveSignetAddress(seed, i))] : []),
  ];
  const evm = (i) => rows(i).find((c) => c.chainId === 'eip155:1').address;
  const parse = real['src/wallet/imported-keys.ts'].parsePrivateKeyInput;
  const key1 = parse(KEY_1).address;
  const key2 = parse(KEY_2).address;
  const btc0 = rows(0).find((c) => !c.chainId.startsWith('eip155:') && /bip122/.test(c.chainId))?.chainId ?? null;
  return { real, ids, cacheOf, evm, key1, key2, btc0, A: real.accounts };
}

/** Stored records built with the real account store: `build(A, store)` runs on an empty store. */
async function storeOf(A, build) {
  const st = plainStore();
  await build(A, st);
  return Object.fromEntries(st.map);
}

const WIPE_STEPS = [
  'importedKeyVault.removeAll', 'forgetAllSessions', 'wipeRecoveryData', 'resetPasskeys', 'resetSpendingLimits',
  'forgetBrowserConnections', 'wipeTransactionNotes', 'resetMultisigRecords', 'resetPendingRegistry', 'resetPriceAlerts',
  'resetBridgeTransfers', 'wipeInbox', 'resetPendingHandles', 'forgetInsightSnapshots', 'resetContacts', 'resetTrackedTokens',
  'resetTakeoverScanStates', 'clearAllEip7702Owners', 'deleteMnemonic', 'deletePublicAccounts', 'accounts.resetAccounts',
];
const WIPE_WITH_PIN_STEPS = [
  'wipeBothWallets', 'vault:decoy.importedKeys.removeAll', 'forgetAllSessions', 'wipeRecoveryData', 'resetPasskeys', 'resetSpendingLimits',
  'forgetBrowserConnections', 'wipeTransactionNotes', 'resetMultisigRecords', 'resetPendingRegistry', 'resetPriceAlerts',
  'resetBridgeTransfers', 'wipeInbox', 'resetPendingHandles', 'forgetInsightSnapshots', 'resetContacts', 'resetTrackedTokens',
  'resetTakeoverScanStates', 'clearAllEip7702Owners', 'accounts.resetAccounts', 'vault:decoy.removePhrase', 'dropPhraseTicket',
];

/** Every scenario of the record, for the tree at `appRoot`: [{ name, world, steps }]. */
export async function providerScenarios(appRoot) {
  const F = await facts(appRoot);
  const { A, ids } = F;
  const sign = (chain, address) => ['call', 'signWith', chain, address, async (account) => `signed by ${account.address}`];
  const imported0 = ids.importedAccountId(0);
  const watch0 = ids.watchOnlyAccountId(0);
  const multisig0 = ids.multisigAccountId(0);
  const multisigAddress = '0x000000000000000000000000000000000000dEaD';
  const watchAddress = '0x00000000219ab540356cBB839Cbe05303d7705Fa';
  const twoAccounts = await storeOf(A, async (a, st) => {
    await a.addAccount('Savings', st);
  });
  const mixed = await storeOf(A, async (a, st) => {
    await a.addAccount('Savings', st);
    await a.addImportedAccountEntry(0, 'Cold', st);
    await a.addWatchOnlyAccountEntry(watchAddress, 'Watched', st);
  });
  const withMultisig = await storeOf(A, async (a, st) => {
    await a.reconcileStoredMultisigAccounts([{ id: multisig0, address: multisigAddress, name: 'Multisig 1' }], st);
  });
  const multisigEntry = { id: multisig0, address: multisigAddress, name: 'Multisig 1', label: 'Multisig 1 (2-of-3)', chain: 'eip155:11155111', localSigner: F.evm(0) };
  const unreadable = { 'shiba-wallet.accounts.v1': JSON.stringify({ version: 99, accounts: [] }) };
  const cache01 = { 0: F.cacheOf(0), 1: F.cacheOf(1) };
  const pinRecord = { kind: 'pin', primary: '135790', duress: '246802' };
  const wallet = { location: 'standard', phrase: PHRASE_A };
  const accountSteps = [
    ['call', 'addAccount', 'Spending'],
    ['call', 'switchAccount', 2],
    ['call', 'renameAccount', 2, 'Daily'],
    ['call', 'hideAccount', 2],
    ['call', 'switchAccount', 0],
    ['call', 'hideAccount', 2],
    ['call', 'unhideAccount', 2],
    ['call', 'accountForEvmAddress', F.evm(0)],
    ['call', 'accountForEvmAddress', watchAddress],
  ];
  const out = [
    { name: 'cold start with no wallet', world: { location: 'none' }, steps: [['unmount']] },
    { name: 'cold start, secure storage unavailable', world: { location: 'none', fails: { phraseLocation: [true] } }, steps: [] },
    {
      name: 'cold start with a wallet in standard storage, then the account actions',
      world: { ...wallet, store: twoAccounts },
      steps: [
        ...accountSteps,
        sign('eip155:1', F.evm(0)),
        sign('eip155:1', F.evm(1)),
        sign('eip155:999999', F.evm(0)),
        ['call', 'revealMnemonic'],
        ['fire', 'appState', 'inactive'],
        ['fire', 'appState', 'background'],
        ['call', 'deriveRecordsBackupKey', new Uint8Array(16), 'export'],
        ['unmount'],
      ],
    },
    {
      name: 'cold start with a wallet in standard storage, the phrase unreadable',
      world: { ...wallet, phrase: null, store: twoAccounts },
      steps: [['call', 'revealMnemonic']],
    },
    {
      name: 'cold start, protected storage, every account in the cache',
      world: { location: 'protected', phrase: PHRASE_A, store: twoAccounts, publicCache: cache01 },
      steps: [['call', 'switchAccount', 1], sign('eip155:1', F.evm(1)), ['call', 'addAccount', null], ['call', 'importPrivateKey', KEY_1, null]],
    },
    {
      name: 'cold start, protected storage, one account missing from the cache',
      world: { location: 'protected', phrase: PHRASE_A, store: twoAccounts, publicCache: { 0: F.cacheOf(0) } },
      steps: [['call', 'switchAccount', 1]],
    },
    {
      name: 'cold start, protected storage, one account missing and the prompt cancelled',
      world: { location: 'protected', phrase: PHRASE_A, store: twoAccounts, publicCache: { 0: F.cacheOf(0, false) }, fails: { readPhrase: ['The prompt was cancelled.'] } },
      steps: [['call', 'switchAccount', 1], ['prefs', { bitcoinSignet: true }], ['call', 'deriveBitcoinSignetAddresses'], ['prefs', { bitcoinSignet: false }]],
    },
    {
      name: 'cold start with an account list this version cannot read',
      world: { ...wallet, store: unreadable, importedKeys: [{ slot: 0, address: F.key1, hex: KEY_1 }], multisig: [multisigEntry] },
      steps: [['call', 'addAccount', null], ['fire', 'addMultisigStoreListener'], ['call', 'resetAccountList'], ['call', 'resetAccountList']],
    },
    {
      name: 'imported keys and watch-only accounts',
      world: { ...wallet, store: mixed, importedKeys: [{ slot: 0, address: F.key1, hex: KEY_1 }] },
      steps: [
        ['call', 'switchAccount', imported0],
        sign('eip155:1', F.key1),
        sign('eip155:1', F.evm(0)),
        ...(F.btc0 ? [sign(F.btc0, F.key1)] : []),
        ['call', 'revealImportedKey', imported0],
        ['call', 'removeImportedAccount', imported0],
        ['call', 'switchAccount', watch0],
        sign('eip155:1', watchAddress),
        ['call', 'switchAccount', 0],
        ['call', 'removeImportedAccount', imported0],
        ['call', 'removeWatchOnly', watch0],
        ['call', 'importPrivateKey', KEY_2, 'Hot'],
        ['call', 'importPrivateKey', KEY_2, null],
        ['call', 'importPrivateKey', 'not a key', null],
        ['call', 'addWatchOnly', watchAddress, 'Watched again'],
        ['call', 'addWatchOnly', F.evm(0), null],
        ['call', 'addWatchOnly', F.key2, null],
      ],
    },
    {
      name: 'a multisig account, then its record removed (the refresh)',
      world: { ...wallet, store: withMultisig, multisig: [multisigEntry] },
      steps: [
        ['call', 'switchAccount', multisig0],
        sign('eip155:11155111', multisigAddress),
        ['call', 'addWatchOnly', multisigAddress, null],
        ['fire', 'addMultisigStoreListener'],
        ['world', (env) => void (env.multisig = []), 'the multisig record removed'],
        ['fire', 'addMultisigStoreListener'],
      ],
    },
    {
      name: 'create a wallet, then import one',
      world: { location: 'none' },
      steps: [
        ['call', 'confirmCreate'],
        ['call', 'beginCreate'],
        ['call', 'cancelCreate'],
        ['call', 'beginCreate'],
        ['call', 'confirmCreate'],
        ['call', 'importExisting', 'not a phrase'],
        ['call', 'importExisting', `  ${PHRASE_A.toUpperCase()} `],
      ],
    },
    {
      name: 'import a wallet over an interrupted wipe (an imported key and a multisig left)',
      world: { location: 'none', importedKeys: [{ slot: 0, address: F.key1, hex: KEY_1 }], multisig: [multisigEntry], fails: { 'accounts.resetAccounts': [true] } },
      steps: [['call', 'importExisting', PHRASE_A]],
    },
    {
      name: 'an app PIN at launch: wrong, then the app PIN, then the lock actions',
      world: { ...wallet, store: twoAccounts, pin: { record: { kind: 'pin', primary: '135790' } } },
      steps: [
        ['call', 'unlockWithPin', '000000'],
        ['call', 'unlockWithPin', '135790'],
        ['call', 'changeAppPin', '000000', '111111'],
        ['call', 'changeAppPin', '135790', '111111'],
        ['call', 'duressPinSet'],
        ['call', 'addDuressPin', '111111', '111111', PHRASE_A],
        ['call', 'addDuressPin', '111111', '222222', PHRASE_A],
        ['call', 'duressPinSet'],
        ['call', 'changeDuressPin', '111111', '333333'],
        ['call', 'switchAppLockKind', '111111', 'phr', 'a long passphrase', null],
        ['call', 'switchAppLockKind', '111111', 'phr', 'a long passphrase', 'another long one'],
        ['call', 'removeDuressPin', '111111'],
        ['call', 'turnOffAppPin', '111111'],
        ['call', 'turnOffAppPin', 'a long passphrase'],
        ['call', 'turnOnAppPin', '444444'],
        ['call', 'turnOnAppPin', 'a passphrase again', 'phr'],
      ],
    },
    {
      name: 'the duress PIN opens the second wallet',
      world: { ...wallet, store: twoAccounts, pin: { record: pinRecord }, decoyExists: true },
      steps: [
        ['call', 'unlockWithPin', '246802'],
        ['call', 'turnOffAppPin', '246802'],
        ['call', 'addDuressPin', '246802', '111111', PHRASE_A],
        ['call', 'removeDuressPin', '246802'],
        ['call', 'switchAppLockKind', '246802', 'pin', '123123', null],
        ['call', 'duressPinSet'],
        ['call', 'unlockWithPin', '135790'],
      ],
    },
    {
      name: 'the duress PIN opens the second wallet, the two calls it does not wait for failing',
      world: { ...wallet, store: twoAccounts, pin: { record: pinRecord }, decoyExists: true, fails: { walletConnectFollowProfile: [true], resetBridgeTransfers: [true] } },
      steps: [['call', 'unlockWithPin', '246802']],
    },
    { name: 'the PIN record cannot be read at launch', world: { ...wallet, pin: { record: 'damaged' } }, steps: [['call', 'unlockWithPin', '135790']] },
    { name: 'the wipe, no app PIN', world: { ...wallet, store: mixed, importedKeys: [{ slot: 0, address: F.key1, hex: KEY_1 }], publicCache: cache01 }, steps: [['call', 'wipe'], ['call', 'wipe']] },
    ...WIPE_STEPS.map((step) => ({ name: `the wipe, no app PIN, ${step} fails`, world: { ...wallet, store: twoAccounts, fails: { [step]: [true] } }, steps: [['call', 'wipe']] })),
    { name: 'the wipe with an app PIN', world: { ...wallet, store: twoAccounts, pin: { record: pinRecord }, decoyExists: true }, steps: [['call', 'unlockWithPin', '135790'], ['call', 'wipe']] },
    ...WIPE_WITH_PIN_STEPS.map((step) => ({
      name: `the wipe with an app PIN, ${step} fails`,
      world: { ...wallet, store: twoAccounts, pin: { record: pinRecord } },
      steps: [
        ['call', 'unlockWithPin', '135790'],
        ['world', (env) => void (env.world.fails[step] = [true]), `${step} fails from here`],
        ['call', 'wipe'],
      ],
    })),
  ];
  return out;
}

/** The whole record of a tree: every scenario's trace, as lines. */
export async function providerRecord(appRoot, overlay = {}) {
  const lines = [];
  for (const sc of await providerScenarios(appRoot)) lines.push(...traceLines(sc.name, await runScenario(appRoot, sc, overlay)));
  return lines;
}

// Phase 4 items 5 + 6 checks, entirely OFFLINE: the auto-lock state
// machine (src/wallet/lock.ts), the preference store and privacy mask
// (src/config/prefs.ts), the active-EVM-chain profiles and their pinned
// Sepolia constants (src/config/evm-chain.ts, src/config/defaults.ts),
// active-chain switching through the real prepareEvmSend/sendEvm
// machinery against a fake JSON-RPC node behind global fetch (a Sepolia
// quote passes with chain id 11155111 and refuses 1, and vice versa in
// mainnet mode), explorer-link overrides, the WalletConnect namespace /
// request-routing parameterization, and the AA prefill verify-before-save
// under the Sepolia store key. No network request leaves the process,
// nothing is broadcast.
//
// Like check-aa.mjs, it imports the actual TypeScript modules the app
// runs via Node's native type stripping. Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-devmode.mjs
//
// The signing key used by the sendEvm leg derives from the standard
// BIP-39 test mnemonic ("abandon ... about"), public knowledge.

import { evmKeyProvider, mnemonicToSeed, toChecksumAddress } from '@shiba-wallet/core';
import { ENTRYPOINT_V07, encodeFunctionCall, toBytes, toHex } from '@shiba-wallet/chains-evm';
import { INITIAL_LOCK_STATE, reduceLock } from '../src/wallet/lock.ts';
import { en as EN_TABLE } from '../src/i18n/en.ts';
import { contrastRatio, darkTheme, lightTheme, relativeLuminance } from '../src/theme-palette.ts';
import {
  AUTO_LOCK_CHOICES,
  DEFAULT_PREFS,
  loadPrefs,
  maskAmount,
  savePrefs,
} from '../src/config/prefs.ts';
import {
  EVM_ARBITRUM_SEPOLIA,
  EVM_BASE_SEPOLIA,
  EVM_HOODI,
  EVM_MAINNET,
  EVM_OP_SEPOLIA,
  l1CostInGasNote,
  multisigNetworkVerified,
  EVM_PROFILES,
  EVM_SEPOLIA,
  EVM_TEST_PROFILES,
  evmProfileByCaip2,
  evmProfileFor,
  isTestProfileId,
} from '../src/config/evm-chain.ts';
import {
  BASE_SEPOLIA_NETWORK,
  DEFAULT_NETWORKS,
  TEST_EVM_NETWORKS,
  SEPOLIA_NETWORK,
  networkDefaultFor,
  resolveActiveNetworks,
} from '../src/config/defaults.ts';
import { EVM_CHAIN_ID, maxEvmSend, prepareEvmSend, sendEvm } from '../src/wallet/send.ts';
import { explorerTxUrl } from '../src/wallet/history.ts';
import {
  WcRequestRejection,
  WC_ERRORS,
  buildWalletNamespaces,
  describeChain,
  describeProposal,
  modeMismatchMessage,
  parseTypedDataV4,
  parseWcRequest,
} from '../src/wallet/walletconnect.ts';
import { getAaConfig, setAaFactory } from '../src/wallet/aa.ts';
import { getIndexerConfig, setIndexerUrl } from '../src/wallet/indexer.ts';
import { getNftIndexerConfig } from '../src/wallet/nfts.ts';
import { CONTACT_NETWORK_IDS, addContact, listContacts, validateContactAddress } from '../src/wallet/contacts.ts';
import {
  LOOPBACK_HOSTS,
  assertSecureEndpointUrl,
} from '../src/config/endpoint-url.ts';
import {
  getAllEndpoints,
  getEndpoint,
  resetEndpoint,
  setEndpointOverride,
} from '../src/config/networks.ts';
import { check, failed, passed } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { isScreenPart, partsText, readScreen, screenParts } from './screen-parts.mjs';
import { WC_SHEET_FILES, wcSheetText } from './wc-sheet-source.mjs';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const INSECURE_ENDPOINT_MESSAGE = EN_TABLE['settings.insecureEndpoint'];

async function checkRejects(name, promiseFn, messagePattern) {
  try {
    const value = await promiseFn();
    check(name, false, `expected a rejection, got ${JSON.stringify(value)}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, messagePattern.test(message), `error was: ${message}`);
  }
}

function memoryStore() {
  const mem = new Map();
  return {
    getItem: async (key) => (mem.has(key) ? mem.get(key) : null),
    setItem: async (key, value) => {
      mem.set(key, value);
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Lock state machine (src/wallet/lock.ts)
// ---------------------------------------------------------------------------

console.log('lock state machine:');

const MIN = 60_000;
const at = (type, status, now) => ({ type, status, now });

{
  // backgrounded -> threshold reached -> locked
  let s = INITIAL_LOCK_STATE;
  s = reduceLock(s, at('app-state', 'background', 1_000), MIN);
  check('background records the away-moment', s.backgroundedAt === 1_000 && !s.locked);
  s = reduceLock(s, at('app-state', 'active', 1_000 + MIN), MIN);
  check('active at exactly the threshold locks', s.locked === true);
  check('active clears the away-moment', s.backgroundedAt === null);
  s = reduceLock(s, { type: 'unlock' }, MIN);
  check('unlock clears the lock', s.locked === false && s.backgroundedAt === null);
}
{
  // under the threshold -> not locked
  let s = INITIAL_LOCK_STATE;
  s = reduceLock(s, at('app-state', 'background', 5_000), MIN);
  s = reduceLock(s, at('app-state', 'active', 5_000 + MIN - 1), MIN);
  check('active just under the threshold does not lock', s.locked === false);
  check('under-threshold return still clears the timer', s.backgroundedAt === null);
}
{
  // iOS 'inactive' counts as going away; flapping keeps the EARLIEST moment
  let s = INITIAL_LOCK_STATE;
  s = reduceLock(s, at('app-state', 'inactive', 10_000), MIN);
  check("'inactive' starts the away-timer", s.backgroundedAt === 10_000);
  s = reduceLock(s, at('app-state', 'background', 40_000), MIN);
  check('later background keeps the earliest away-moment', s.backgroundedAt === 10_000);
  s = reduceLock(s, at('app-state', 'active', 10_000 + MIN), MIN);
  check('lock measures from the earliest away-moment', s.locked === true);
}
{
  // threshold off -> never locks
  let s = INITIAL_LOCK_STATE;
  s = reduceLock(s, at('app-state', 'background', 0), null);
  s = reduceLock(s, at('app-state', 'active', 10 * MIN), null);
  check('auto-lock off never locks', s.locked === false && s.backgroundedAt === null);
}
{
  // locked stays locked across further app-state churn until unlock
  let s = { locked: true, backgroundedAt: null };
  s = reduceLock(s, at('app-state', 'background', 100), MIN);
  s = reduceLock(s, at('app-state', 'active', 200), MIN);
  check('a short round-trip while locked stays locked', s.locked === true);
}
{
  // backwards clock never locks
  let s = INITIAL_LOCK_STATE;
  s = reduceLock(s, at('app-state', 'background', 1_000_000), MIN);
  s = reduceLock(s, at('app-state', 'active', 0), MIN);
  check('a backwards clock does not lock', s.locked === false);
}

// ---------------------------------------------------------------------------
// 1b. Lock on launch (F-77(b); docs/DURESS_WALLET.md 5.2 Stage 0)
// ---------------------------------------------------------------------------
// With auto-lock on the wallet STARTS locked; with it off it starts unlocked.
// The component's render is simulated with the same pure functions LockGate
// calls while rendering (reconcileLockGate, then lockGateView on the result),
// over every order in which the three launch inputs can arrive, and the
// source pins below hold LockGate to exactly that use. Mutants of lock.ts are
// written to a temporary directory and must each fail.
{
  const lockMod = await import('../src/wallet/lock.ts');
  // The auto-lock hints of an app lock live only in the string table; Settings asks for them by key.
  const { en: EN_TABLE } = await import('../src/i18n/en.ts');
  const { readFileSync: readLockFs, writeFileSync: writeLockFs, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: joinPath } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  // lock.ts imports the string module by a relative path; its mutant copies (written elsewhere) import the same module by its URL.
  const LOCK_I18N_IMPORT = "import { t } from '../i18n/index.ts';";
  const lockFile = readLockFs(new globalThis.URL('../src/wallet/lock.ts', import.meta.url), 'utf8');
  if (lockFile.split(LOCK_I18N_IMPORT).length !== 2) throw new Error('lock.ts: the import of the string module was not found once');
  const lockSource = lockFile.replace(LOCK_I18N_IMPORT, `import { t } from '${new globalThis.URL('../src/i18n/index.ts', import.meta.url).href}';`);
  const mutantDir = mkdtempSync(joinPath(tmpdir(), 'shiba-lock-mutants-'));
  let mutantCount = 0;
  const lockMutant = async (from, to) => {
    if (!lockSource.includes(from)) throw new Error(`lock.ts mutation anchor missing: ${from}`);
    mutantCount += 1;
    const file = joinPath(mutantDir, `lock-${mutantCount}.ts`);
    writeLockFs(file, lockSource.replace(from, to));
    return import(pathToFileURL(file).href);
  };

  console.log('\nlock on launch:');
  const LAUNCH_HINT = "Auto-lock is on, so the wallet starts locked. Your keys never left the device's secure storage.";
  const BACKGROUND_HINT = "The app locked itself after being in the background. Your keys never left the device's secure storage.";
  const base = { walletStatus: 'loading', prefsReady: false, autoLockMs: null, available: null };

  // Every order of the three asynchronous arrivals at launch: the wallet's
  // status ('ready'), the stored preferences (with the stored threshold) and
  // the device's biometric answer. Returns the view of every render.
  const ARRIVALS = ['wallet', 'prefs', 'device'];
  const permutations = (xs) => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])));
  const launch = (mod, { stored, device = true, wallet = 'ready' }, order) => {
    let inputs = { ...base };
    let gate = mod.INITIAL_LOCK_GATE_STATE;
    const frames = [];
    const render = () => {
      gate = mod.reconcileLockGate(gate, inputs);
      frames.push({ inputs: { ...inputs }, view: mod.lockGateView(gate, inputs), gate });
    };
    render();
    for (const step of order) {
      if (step === 'wallet') inputs = { ...inputs, walletStatus: wallet };
      if (step === 'prefs') inputs = { ...inputs, prefsReady: true, autoLockMs: stored };
      if (step === 'device') inputs = { ...inputs, available: device };
      render();
    }
    return { frames, gate, inputs, final: frames[frames.length - 1].view };
  };
  const everyOrder = (mod, opts) => permutations(ARRIVALS).map((order) => ({ order, ...launch(mod, opts, order) }));

  // The properties every correct gate has; mutants must break at least one.
  const lockOnLaunchHolds = (mod) => {
    const on = everyOrder(mod, { stored: 60_000 });
    const neverScreensOn = on.every((r) => r.frames.every((f) => f.inputs.walletStatus !== 'ready' || f.view !== 'screens'));
    const endsLocked = on.every((r) => r.final === 'lock' && r.gate.startedLocked === true);
    // The first render that knows both the wallet and the stored choice is
    // the lock screen, whether or not the device has answered yet.
    const firstKnownIsLock = on.every((r) => {
      const f = r.frames.find((x) => x.inputs.walletStatus === 'ready' && x.inputs.prefsReady);
      return f?.view === 'lock';
    });
    const five = everyOrder(mod, { stored: 300_000 }).every((r) => r.final === 'lock');
    return { neverScreensOn, endsLocked, firstKnownIsLock, five };
  };
  const unlockedWhenOffHolds = (mod) => {
    const off = everyOrder(mod, { stored: null });
    const endsScreens = off.every((r) => r.final === 'screens');
    const neverLock = off.every((r) => r.frames.every((f) => f.view !== 'lock'));
    // Off: the screens show as soon as wallet and preferences are known,
    // without waiting for the device's answer.
    const noWaitForDevice = off.every((r) => {
      const f = r.frames.find((x) => x.inputs.walletStatus === 'ready' && x.inputs.prefsReady);
      return f?.view === 'screens';
    });
    return { endsScreens, neverLock, noWaitForDevice };
  };
  const all = (o) => Object.values(o).every(Boolean);

  {
    const d = lockMod.launchLockDecision;
    check('decision: still loading → pending', d({ ...base }) === 'pending');
    check('decision: no wallet (onboarding) → unlocked, whatever the stored choice',
      d({ ...base, walletStatus: 'no-wallet' }) === 'unlocked' && d({ ...base, walletStatus: 'no-wallet', prefsReady: true, autoLockMs: 60_000 }) === 'unlocked');
    check('decision: wallet loaded but preferences not read yet → pending (never a guess)', d({ ...base, walletStatus: 'ready' }) === 'pending');
    check('decision: auto-lock off → unlocked', d({ ...base, walletStatus: 'ready', prefsReady: true, autoLockMs: null, available: true }) === 'unlocked');
    check('decision: auto-lock 1 min / 5 min → locked, whatever the device has answered so far',
      [60_000, 300_000].every((ms) => [null, true, false].every((available) => d({ ...base, walletStatus: 'ready', prefsReady: true, autoLockMs: ms, available }) === 'locked')));
    const armed = lockMod.lockGateArmed;
    check('armed: fails closed while the device has not answered; disarmed when it says no biometrics',
      armed({ ...base, walletStatus: 'ready', prefsReady: true, autoLockMs: 60_000, available: null }) === true &&
        armed({ ...base, walletStatus: 'ready', prefsReady: true, autoLockMs: 60_000, available: false }) === false &&
        armed({ ...base, walletStatus: 'ready', prefsReady: true, autoLockMs: null, available: true }) === false &&
        armed({ ...base, walletStatus: 'no-wallet', prefsReady: true, autoLockMs: 60_000, available: true }) === false);
    check('INITIAL_LOCK_STATE (auto-lock off, and after a disarm) is still unlocked', INITIAL_LOCK_STATE.locked === false && INITIAL_LOCK_STATE.backgroundedAt === null);
  }

  {
    const onProps = lockOnLaunchHolds(lockMod);
    check('auto-lock on: no render shows the screens once the wallet is loaded, in all 6 arrival orders', onProps.neverScreensOn);
    check('auto-lock on: every launch ends on the lock screen with the launch sentence', onProps.endsLocked);
    check('auto-lock on: the first render that knows the wallet and the stored choice IS the lock screen (even before the device answers)', onProps.firstKnownIsLock);
    check('auto-lock 5 min: also starts locked (any duration)', onProps.five);
    const first = launch(lockMod, { stored: 60_000 }, []);
    // Everything known at the very first render (the fastest launch).
    let g = lockMod.reconcileLockGate(lockMod.INITIAL_LOCK_GATE_STATE, { walletStatus: 'ready', prefsReady: true, autoLockMs: 60_000, available: null });
    check('auto-lock on: with every input known at mount, the FIRST render is the lock screen',
      lockMod.lockGateView(g, { walletStatus: 'ready', prefsReady: true, autoLockMs: 60_000, available: null }) === 'lock' && g.lock.locked === true && first.frames[0].view === 'screens');
    const offProps = unlockedWhenOffHolds(lockMod);
    check('auto-lock off: every launch ends on the screens, unlocked, in all 6 arrival orders', offProps.endsScreens);
    check('auto-lock off: the lock screen never appears at launch', offProps.neverLock);
    check('auto-lock off: the screens show as soon as wallet and preferences are known (no wait for the device)', offProps.noWaitForDevice);
    check('while the stored choice is unknown, a loaded wallet sits under the neutral cover (not the screens, not the lock)',
      launch(lockMod, { stored: null }, ['wallet']).final === 'cover' && launch(lockMod, { stored: 60_000 }, ['wallet', 'device']).final === 'cover');
    check('no biometrics on the device: the gate stays inert (unlocked), as before',
      everyOrder(lockMod, { stored: 60_000, device: false }).every((r) => r.final === 'screens' && r.gate.lock.locked === false));
    const onboarding = launch(lockMod, { stored: 60_000, wallet: 'no-wallet' }, ['wallet', 'prefs', 'device']);
    let created = { ...onboarding.inputs, walletStatus: 'ready' };
    const afterCreate = lockMod.reconcileLockGate(onboarding.gate, created);
    check('onboarding is never covered, and a wallet created in this session is not locked at once (the user is present)',
      onboarding.frames.every((f) => f.view === 'screens') && lockMod.lockGateView(afterCreate, created) === 'screens');

    // After the launch lock: AppState events and the unlock.
    const on = launch(lockMod, { stored: 60_000 }, ['prefs', 'device', 'wallet']);
    g = on.gate;
    const inp = on.inputs;
    g = lockMod.applyLockGateEvent(g, at('app-state', 'active', 1_000), 60_000);
    g = lockMod.applyLockGateEvent(g, at('app-state', 'background', 2_000), 60_000);
    g = lockMod.applyLockGateEvent(g, at('app-state', 'active', 2_500), 60_000);
    check('the launch lock survives AppState changes (only the unlock lifts it)', lockMod.lockGateView(g, inp) === 'lock');
    check('the lock screen sentence at launch is the launch sentence', lockMod.lockScreenHint(g.startedLocked) === LAUNCH_HINT);
    g = lockMod.applyLockGateEvent(g, { type: 'unlock' }, 60_000);
    check('unlock → the screens, the launch flag cleared', lockMod.lockGateView(g, inp) === 'screens' && g.startedLocked === false && g.launched === true);
    check('…and reconciling again does not re-lock (the launch decision is taken once)', lockMod.reconcileLockGate(g, inp) === g);
    g = lockMod.applyLockGateEvent(g, at('app-state', 'background', 10_000), 60_000);
    g = lockMod.applyLockGateEvent(g, at('app-state', 'active', 70_000), 60_000);
    check('a later background lock still works, with the background sentence (unchanged)',
      lockMod.lockGateView(g, inp) === 'lock' && lockMod.lockScreenHint(g.startedLocked) === BACKGROUND_HINT);
    const disarmed = lockMod.reconcileLockGate(on.gate, { ...inp, available: false });
    check('a launch lock lifts if the device turns out unable to prompt (inert gate, as before)',
      lockMod.lockGateView(disarmed, { ...inp, available: false }) === 'screens' && disarmed.lock.locked === false);
    check('reconcile returns the same object when nothing changes (safe to call while rendering)',
      lockMod.reconcileLockGate(on.gate, inp) === on.gate);
  }

  // The unlock: one device check, no approval-target override.
  {
    const calls = [];
    const fake = (outcome) => async (...args) => {
      calls.push(args);
      return outcome;
    };
    const ok = await lockMod.attemptUnlock(fake({ ok: true, gated: true }));
    check('unlock: exactly ONE device check, titled "Unlock Shiba Wallet", with no target argument',
      ok.unlocked === true && calls.length === 1 && calls[0].length === 1 && calls[0][0] === 'Unlock Shiba Wallet' && EN_TABLE['prompt.lock.unlock'] === 'Unlock Shiba Wallet', JSON.stringify(calls));
    const cancelled = await lockMod.attemptUnlock(fake({ ok: false, message: 'Authentication cancelled.' }));
    check('unlock: a cancel keeps the lock and shows the device check\'s message', cancelled.unlocked === false && cancelled.message === 'Authentication cancelled.');
    const ungated = await lockMod.attemptUnlock(fake({ ok: true, gated: false }));
    check('unlock: a pass without a prompt (biometrics vanished) still lifts the lock (unchanged)', ungated.unlocked === true);

    // With the real key vault behind it: the target WalletContext set for
    // the active account decides what the check opens. A watch-only or
    // multisig account (target none) opens NOTHING; a phrase account reads
    // the secure store (the comparison is meaningful).
    const { createKeyVault } = await import('../src/wallet/storage.ts');
    const { approvalTargetFor } = await import('../src/wallet/account-ids.ts');
    const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const countingBackend = () => {
      const items = new Map();
      const counts = { get: 0 };
      const key = (k, o) => `${o?.keychainService ?? 'default'}|${k}`;
      return {
        counts,
        whenUnlockedThisDeviceOnly: 5,
        async getItemAsync(k, o) { counts.get += 1; return items.has(key(k, o)) ? items.get(key(k, o)) : null; },
        async setItemAsync(k, v, o) { items.set(key(k, o), v); },
        async deleteItemAsync(k, o) { items.delete(key(k, o)); },
        canUseBiometricAuthentication: () => false,
      };
    };
    const unlockReads = async (mod, accountId) => {
      const backend = countingBackend();
      const vault = createKeyVault(backend, { policy: 'off' });
      await vault.saveNewPhrase(TEST_MNEMONIC);
      vault.setApprovalTarget(approvalTargetFor(accountId));
      backend.counts.get = 0;
      let deviceChecks = 0;
      // The first step of requireLocalAuth (wallet/biometric.ts): the vault
      // gate with the caller's arguments passed through unchanged.
      const auth = async (prompt, ...rest) => {
        deviceChecks += 1;
        await vault.openPhraseForApproval(prompt, ...rest);
        return { ok: true, gated: true };
      };
      const result = await mod.attemptUnlock(auth);
      return { unlocked: result.unlocked, reads: backend.counts.get, deviceChecks };
    };
    const WATCH = 0xc0000000;
    const MULTISIG = 0xd0000000;
    const w = await unlockReads(lockMod, WATCH);
    const m = await unlockReads(lockMod, MULTISIG);
    const p = await unlockReads(lockMod, 0);
    check('unlock while a watch-only account is active: ZERO secure-store reads (the phrase is not opened)', w.unlocked && w.reads === 0 && w.deviceChecks === 1, JSON.stringify(w));
    check('unlock while a multisig is active: ZERO secure-store reads', m.unlocked && m.reads === 0 && m.deviceChecks === 1, JSON.stringify(m));
    check('…while a phrase account\'s unlock reads the secure store (unchanged)', p.unlocked && p.reads >= 1 && p.deviceChecks === 1, JSON.stringify(p));

    const phraseOverride = await lockMutant("  const outcome = await auth(t('prompt.lock.unlock'));", "  const outcome = await (auth as any)(t('prompt.lock.unlock'), { kind: 'phrase' });");
    const mw = await unlockReads(phraseOverride, WATCH);
    check('mutant caught: an unlock that forces the phrase target opens the phrase for a watch-only account', mw.reads >= 1, JSON.stringify(mw));
    const twice = await lockMutant("  const outcome = await auth(t('prompt.lock.unlock'));", "  await auth(t('prompt.lock.unlock'));\n  const outcome = await auth(t('prompt.lock.unlock'));");
    const tw = await unlockReads(twice, 0);
    check('mutant caught: an unlock that asks the device twice', tw.deviceChecks === 2);
  }

  // Mutants of the launch rule.
  {
    const DECISION = "  return inputs.autoLockMs !== null ? 'locked' : 'unlocked';";
    const startsUnlocked = await lockMutant(DECISION, "  return 'unlocked';");
    check('mutant caught: starting UNLOCKED with auto-lock on (the old behaviour)', !all(lockOnLaunchHolds(startsUnlocked)), JSON.stringify(lockOnLaunchHolds(startsUnlocked)));
    const alwaysLockedSrc = lockSource
      .replace(DECISION, "  return 'locked';")
      .replace('inputs.walletStatus === \'ready\' && inputs.autoLockMs !== null && inputs.available !== false', "inputs.walletStatus === 'ready' && inputs.available !== false");
    check('mutation anchors present (always-locked mutant)', alwaysLockedSrc !== lockSource && (alwaysLockedSrc.match(/return 'locked';/g) ?? []).length === 1);
    mutantCount += 1;
    const alwaysFile = joinPath(mutantDir, `lock-${mutantCount}.ts`);
    writeLockFs(alwaysFile, alwaysLockedSrc);
    const alwaysLocked = await import(pathToFileURL(alwaysFile).href);
    check('mutant caught: starting LOCKED with auto-lock off (lock whatever the setting)', !all(unlockedWhenOffHolds(alwaysLocked)), JSON.stringify(unlockedWhenOffHolds(alwaysLocked)));
    const stuckCover = await lockMutant(DECISION, "  return inputs.autoLockMs !== null ? 'locked' : 'pending';");
    check('mutant caught: a launch with auto-lock off that stays covered', !all(unlockedWhenOffHolds(stuckCover)));
    const noPrefsWait = await lockMutant("  if (!inputs.prefsReady) return 'pending';\n", '');
    check('mutant caught: deciding before the stored choice is read (the wallet-before-preferences race shows Home)',
      !all(lockOnLaunchHolds(noPrefsWait)), JSON.stringify(lockOnLaunchHolds(noPrefsWait)));
    const noCover = await lockMutant("  if (!state.launched) return inputs.walletStatus === 'ready' ? 'cover' : 'screens';", "  if (!state.launched) return 'screens';");
    check('mutant caught: no cover while the decision is pending (a frame of the screens)', !all(lockOnLaunchHolds(noCover)));
    const needsDevice = await lockMutant('inputs.available !== false;', 'inputs.available === true;');
    check('mutant caught: waiting for the device\'s answer before showing the lock (fails open meanwhile)', !all(lockOnLaunchHolds(needsDevice)));
    const sticky = await lockMutant('    return { launched: true, lock, startedLocked: false };', '    return { ...state, lock: LAUNCH_LOCKED_STATE };');
    const sg = sticky.applyLockGateEvent(launch(sticky, { stored: 60_000 }, ['wallet', 'prefs', 'device']).gate, { type: 'unlock' }, 60_000);
    check('mutant caught: an unlock that does not lift the launch lock', sticky.lockGateView(sg, { walletStatus: 'ready', prefsReady: true, autoLockMs: 60_000, available: true }) === 'lock');
  }
  rmSync(mutantDir, { recursive: true, force: true });

  // LockGate must apply exactly those functions, while rendering.
  {
    const gateSrc = readLockFs(new globalThis.URL('../src/components/LockGate.tsx', import.meta.url), 'utf8');
    const renderPin = (src) => {
      const reconcileAt = src.indexOf('  const reconciled = reconcileLockGate(gate, inputs);\n  if (reconciled !== gate) setGate(reconciled);\n');
      const firstEffectAfter = src.indexOf('useEffect(', reconcileAt);
      const lastEffectBefore = src.lastIndexOf('useEffect(', reconcileAt);
      const closeBefore = src.lastIndexOf('}, [autoLockMs]);', reconcileAt);
      return reconcileAt > 0 && firstEffectAfter > reconcileAt && closeBefore > lastEffectBefore &&
        src.includes('const inputs: LockGateInputs = { walletStatus: status, prefsReady, autoLockMs, available };') &&
        src.includes('const { autoLockMs, ready: prefsReady } = usePrefs();') &&
        src.includes('useState<boolean | null>(null);') &&
        src.includes('const view = lockGateView(reconciled, inputs);') &&
        src.includes("const locked = view !== 'screens';") &&
        src.includes('const lockValue = React.useMemo(() => ({ locked }), [locked]);') &&
        /\{locked \? \(\s*view === 'lock' \? \(\s*<View[^>]*>\s*<Text[^>]*>(?:<T>)?Shiba Wallet is locked(?:<\/T>)?<\/Text>\s*<Text[^>]*>\s*(?:<T>)?\{lockScreenHint\(reconciled\.startedLocked\)\}/.test(src) &&
        src.includes('applyLockGateEvent(prev, { type: \'app-state\', status: nextStatus, now: Date.now() }, autoLockMs)') &&
        src.includes("applyLockGateEvent(prev, { type: 'unlock' }, autoLockMs)") &&
        src.includes('const outcome = await attemptUnlock(requireLocalAuth);') &&
        !/requireLocalAuth\(/.test(src) &&
        !src.includes('INITIAL_LOCK_STATE');
    };
    check('LockGate: decides while rendering (not in an effect), from the wallet status, the stored preferences and the device answer', renderPin(gateSrc));
    const oldRule = gateSrc.replace("const locked = view !== 'screens';", 'const locked = armed && reconciled.lock.locked;');
    check('mutant caught: the old "locked = armed && lock.locked" rule (no cover, no hold before the decision)', oldRule !== gateSrc && !renderPin(oldRule));
    const inEffect = gateSrc.replace('  const reconciled = reconcileLockGate(gate, inputs);\n  if (reconciled !== gate) setGate(reconciled);\n',
      '  const reconciled = gate;\n  useEffect(() => {\n    setGate((g) => reconcileLockGate(g, inputs));\n  });\n');
    check('mutant caught: deciding in an effect (one committed frame of the screens first)', inEffect !== gateSrc && !renderPin(inEffect));
    const directPrompt = gateSrc.replace('const outcome = await attemptUnlock(requireLocalAuth);', "const outcome = await attemptUnlock((p) => requireLocalAuth(p, { kind: 'phrase' }));");
    check('mutant caught: the lock screen overriding the approval target', directPrompt !== gateSrc && !renderPin(directPrompt));
    const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
    check('Settings: the auto-lock hint says the wallet also starts locked while auto-lock is on',
      /While auto-lock is on,\s+the wallet also starts locked every time\s+it is opened afresh\s+\(after it was closed, swiped away or stopped\s+by the system\)\./.test(settingsSrc));
    // Pass p20b finding 1: the hint promised "your device passcode as the
    // system fallback", but while the approval target (the recovery phrase,
    // or the active imported key) is in biometric-protected storage the
    // unlock prompt is that item's own system prompt, which has no passcode
    // fallback (biometric.ts requireLocalAuth returns as soon as
    // openPhraseForApproval reports 'authenticated'); only the ordinary
    // prompt (standard storage, watch-only, multisig) offers the passcode.
    const autoLockHint = (src) => {
      // Phase 22 item 6: the sentence may sit in a <T> (the string-table marker).
      const m = /<Text[^>]*>\s*(?:<T>\s*)?(When the app has been in the background at least this long[^<]*)(?:<\/T>\s*)?<\/Text>/.exec(src);
      return m ? m[1].replace(/&apos;/g, "'").replace(/\s+/g, ' ').trim() : '';
    };
    const lockHintTrue = (src) => {
      const hint = autoLockHint(src);
      return hint.includes("locks behind the same biometric prompt as sending. While your recovery phrase (or the active account's imported key) is protected by biometrics, that prompt accepts only biometrics; otherwise your device passcode is offered as a fallback.") &&
        !hint.includes('system fallback');
    };
    check('Settings: the auto-lock hint says the passcode fallback exists only when the active secret is not biometric-protected', lockHintTrue(settingsSrc));
    const biometricSrc = readLockFs(new globalThis.URL('../src/wallet/biometric.ts', import.meta.url), 'utf8');
    check('…which is what requireLocalAuth does: an opened protected secret ends the gate before the ordinary prompt',
      /const vault = await openPhraseForApproval\(promptMessage, target\);\s+if \(vault\.kind === 'authenticated'\) return \{ ok: true, gated: true \};/.test(biometricSrc) &&
        biometricSrc.indexOf("vault.kind === 'authenticated'") < biometricSrc.indexOf('disableDeviceFallback: false'));
    const oldHint = settingsSrc.replace(/locks behind the same biometric prompt as sending\.[\s\S]*?offered as a fallback\./,
      'locks behind the same biometric prompt as sending (with your\n              device passcode as the system fallback).');
    check('mutant caught: the old "device passcode as the system fallback" hint', oldHint !== settingsSrc && !lockHintTrue(oldHint));
    // Phase 21 item 4: the control's title covers both a return from the
    // background and a fresh start (its hint above says both); the old
    // title named only the background case (retitled in 651ee5d).
    const autoLockTitleOk = (src) =>
      /<Text style=\{\[styles\.toggleLabel, \{ color: theme\.text \}\]\}>\s*(?:<T>)?Auto-lock(?:<\/T>)?\s*<\/Text>\s*<View style=\{styles\.endpointButtons\}>\s*\{AUTO_LOCK_CHOICES\.map/.test(src) &&
      !src.includes('Auto-lock after returning from background');
    // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    check('wiring: Settings: the auto-lock control is titled "Auto-lock" (not "…after returning from background")', autoLockTitleOk(settingsSrc));
    const oldTitle = settingsSrc.replace(/(<Text style=\{\[styles\.toggleLabel, \{ color: theme\.text \}\]\}>\s*(?:<T>)?)Auto-lock((?:<\/T>)?\s*<\/Text>\s*<View style=\{styles\.endpointButtons\}>)/, '$1Auto-lock after returning from background$2');
    // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    check('wiring: mutant caught: the old background-only title', oldTitle !== settingsSrc && !autoLockTitleOk(oldTitle));
    // Pass p21f finding 5: with the app PIN on, the lock is the PIN pad, not
    // the device prompt, so the hint must not say "the same biometric prompt
    // as sending" then; without a PIN the sentence above stays word for word.
    const PIN_HINT =
      "When the app has been in the background at least this long, it locks behind the app PIN pad: it opens again only " +
      "after you type your 6-digit PIN; the device's own fingerprint, face or passcode prompt does not unlock it while the PIN " +
      'is on (sending and signing still ask for that prompt). The wallet also starts locked every time it is opened afresh (after it was ' +
      'closed, swiped away or stopped by the system). Screen state is kept — locking never discards what you were doing.';
    check('Settings: the auto-lock hint with the app PIN on, exactly (the PIN pad; no "same biometric prompt as sending")',
      EN_TABLE['settings.autoLock.hintWithPin'] === PIN_HINT && !PIN_HINT.includes('biometric prompt as sending'));
    // Phase 22 polish: with a passphrase as the app lock the same hint names
    // the passphrase; the PIN sentence above stays word for word.
    const PASSPHRASE_HINT =
      'When the app has been in the background at least this long, it locks behind the app passphrase: it opens again only ' +
      "after you type your passphrase; the device's own fingerprint, face or passcode prompt does not unlock it while the " +
      'passphrase is on (sending and signing still ask for that prompt). The wallet also starts locked every time it is opened ' +
      'afresh (after it was closed, swiped away or stopped by the system). Screen state is kept — locking never discards what you were doing.';
    check('Settings: the auto-lock hint with an app passphrase, exactly (names the passphrase; no "PIN", no "same biometric prompt as sending")',
      EN_TABLE['settings.autoLock.hintWithPassphrase'] === PASSPHRASE_HINT && !/\bPIN\b/.test(PASSPHRASE_HINT) && !PASSPHRASE_HINT.includes('biometric prompt as sending'));
    const LOCK_HINT_EXPR = String.raw`\{settingsLockKind === 'phr' \? t\('settings\.autoLock\.hintWithPassphrase'\) : t\('settings\.autoLock\.hintWithPin'\)\}`;
    const hintVariants = (src) =>
      new RegExp(String.raw`\{appPinOn \? \(\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>(?:<T>)?` + LOCK_HINT_EXPR + String.raw`(?:<\/T>)?<\/Text>\s*\) : \(\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\s*(?:<T>\s*)?When the app has been in the background at least this long`).test(src) &&
      src.includes("const settingsLockKind = React.useSyncExternalStore(appLockKind.subscribe, appLockKind.get);") &&
      // The accessor's import is read in whichever part of the Settings screen draws the hint, so its relative depth may vary.
      /import \{ t \} from '(?:\.\.\/)+i18n\/index';/.test(src);
    check('Settings: the PIN or passphrase variant (by the lock\'s kind) while the app lock is on, the unchanged biometric sentence otherwise (all captured)',
      hintVariants(settingsSrc) && lockHintTrue(settingsSrc));
    const noPinVariant = settingsSrc.replace(new RegExp(String.raw`\{appPinOn \? \(\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>(?:<T>)?` + LOCK_HINT_EXPR + String.raw`(?:<\/T>)?<\/Text>\s*\) : \(`), '{(');
    check('mutant caught: the biometric sentence shown while the app PIN is on', noPinVariant !== settingsSrc && !hintVariants(noPinVariant));
    const pinOnlyVariant = settingsSrc.replace("settingsLockKind === 'phr' ? t('settings.autoLock.hintWithPassphrase') : t('settings.autoLock.hintWithPin')", "t('settings.autoLock.hintWithPin')");
    check('mutant caught (polish): the PIN hint shown whatever the lock\'s kind (a passphrase lock saying "PIN")', pinOnlyVariant !== settingsSrc && !hintVariants(pinOnlyVariant));
  }
}

// ---------------------------------------------------------------------------
// 2. Preference store + privacy mask (src/config/prefs.ts)
// ---------------------------------------------------------------------------

console.log('preferences:');

{
  const store = memoryStore();
  const initial = await loadPrefs(store);
  check(
    'empty store yields the defaults',
    JSON.stringify(initial) === JSON.stringify(DEFAULT_PREFS),
  );
  const saved = await savePrefs({ sepolia: true, hideAmounts: true, autoLockMs: 60_000 }, store);
  check('savePrefs returns the merged state', saved.sepolia && saved.hideAmounts && saved.autoLockMs === 60_000);
  const reloaded = await loadPrefs(store);
  check('round-trip persists all three prefs', reloaded.sepolia && reloaded.hideAmounts && reloaded.autoLockMs === 60_000);
  const patched = await savePrefs({ sepolia: false }, store);
  check('partial patch keeps the other prefs', !patched.sepolia && patched.hideAmounts && patched.autoLockMs === 60_000);
}
{
  const store = memoryStore();
  await store.setItem('shiba-wallet.prefs.v1', '{not json');
  const prefs = await loadPrefs(store);
  check('corrupt JSON falls back to defaults', JSON.stringify(prefs) === JSON.stringify(DEFAULT_PREFS));
}
{
  const store = memoryStore();
  await store.setItem(
    'shiba-wallet.prefs.v1',
    JSON.stringify({ sepolia: 'yes', hideAmounts: 1, autoLockMs: 12_345 }),
  );
  const prefs = await loadPrefs(store);
  check('wrong-typed fields are sanitized to defaults', !prefs.sepolia && !prefs.hideAmounts);
  check('an autoLockMs outside the choices is rejected', prefs.autoLockMs === null);
}
check('auto-lock choices are off / 1 min / 5 min', JSON.stringify(AUTO_LOCK_CHOICES.map((c) => c.ms)) === JSON.stringify([null, 60_000, 300_000]));
check("maskAmount hides as ••••", maskAmount('1.2345', true) === '••••');
check('maskAmount passes through when visible', maskAmount('1.2345', false) === '1.2345');

// ---------------------------------------------------------------------------
// 3. Active-chain profiles and pinned Sepolia constants
// ---------------------------------------------------------------------------

console.log('evm chain profiles:');

check('evmProfileFor(false) is mainnet', evmProfileFor(false) === EVM_MAINNET);
check('evmProfileFor(true) is Sepolia', evmProfileFor(true) === EVM_SEPOLIA);
check('mainnet caip2 / chain id', EVM_MAINNET.caip2 === 'eip155:1' && EVM_MAINNET.chainIdDecimal === '1');
check('mainnet caip2 equals send.ts EVM_CHAIN_ID', EVM_MAINNET.caip2 === EVM_CHAIN_ID);
check(
  'sepolia caip2 / chain id 11155111',
  EVM_SEPOLIA.caip2 === 'eip155:11155111' && EVM_SEPOLIA.chainIdDecimal === '11155111',
);
check('sepolia is flagged testnet, mainnet is not', EVM_SEPOLIA.testnet && !EVM_MAINNET.testnet);
check("sepolia amounts are labeled 'test ETH'", EVM_SEPOLIA.displaySymbol === 'test ETH');
check(
  'sepolia RPC is the verified publicnode endpoint',
  EVM_SEPOLIA.defaultRpcUrl === 'https://ethereum-sepolia-rpc.publicnode.com',
);
check(
  'mainnet default RPC matches DEFAULT_NETWORKS (no drift)',
  EVM_MAINNET.defaultRpcUrl === DEFAULT_NETWORKS.find((n) => n.chainId === 'eip155:1').defaultUrl,
);
check(
  'mainnet default RPC candidate list matches DEFAULT_NETWORKS (no drift)',
  EVM_MAINNET.defaultRpcUrls === DEFAULT_NETWORKS.find((n) => n.chainId === 'eip155:1').defaultUrls,
);
check('mainnet explorer base', EVM_MAINNET.explorerTxBase === 'https://etherscan.io/tx/');
check('sepolia explorer base', EVM_SEPOLIA.explorerTxBase === 'https://sepolia.etherscan.io/tx/');

// AA prefill: pinned values, checksummed exactly as the engine computes.
const prefill = EVM_SEPOLIA.aaPrefill;
const checksum = (addr) => toChecksumAddress(toBytes(addr.toLowerCase()));
check('mainnet has no AA prefill', EVM_MAINNET.aaPrefill === null);
check(
  'sepolia AA prefill factory equals the pinned verified address',
  prefill.factory === '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985',
);
check('prefill factory is valid EIP-55', checksum(prefill.factory) === prefill.factory);
check(
  'sepolia AA prefill implementation equals the pinned verified address',
  prefill.implementation.toLowerCase() === '0x68641de71cfea5a5d0d29712449ee254bb1400c2',
);
check('prefill implementation is valid EIP-55', checksum(prefill.implementation) === prefill.implementation);
check("prefill entry point equals the engine's ENTRYPOINT_V07", prefill.entryPoint === ENTRYPOINT_V07);

// Slot resolution (the pure half of config/networks.ts).
{
  const mainnet = resolveActiveNetworks(false);
  const sepolia = resolveActiveNetworks(true);
  check('mainnet mode: EVM slot serves eip155:1', mainnet.find((e) => e.slot === 'eip155:1').network.chainId === 'eip155:1');
  const evmSlot = sepolia.find((e) => e.slot === 'eip155:1');
  check('sepolia mode: EVM slot serves eip155:11155111', evmSlot.network.chainId === 'eip155:11155111');
  check('sepolia slot id stays eip155:1 (accounts/routes unchanged)', evmSlot.slot === 'eip155:1');
  check('sepolia network default URL follows the profile', evmSlot.network.defaultUrl === EVM_SEPOLIA.defaultRpcUrl);
  check('sepolia network candidate list follows the profile', evmSlot.network.defaultUrls === EVM_SEPOLIA.defaultRpcUrls);
  check('SEPOLIA_NETWORK is derived from the profile', SEPOLIA_NETWORK.chainId === EVM_SEPOLIA.caip2 && SEPOLIA_NETWORK.symbol === EVM_SEPOLIA.displaySymbol);
  const untouched = ['bip122:000000000019d6689c085ae165831e93', 'bip122:1a91e3dace36e2be3bf030a65679fe82', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'];
  check(
    'non-EVM slots are identical in both modes',
    untouched.every(
      (id) =>
        mainnet.find((e) => e.slot === id).network === sepolia.find((e) => e.slot === id).network,
    ),
  );
}

// ---------------------------------------------------------------------------
// 4. Active-chain switching through the real send machinery (fake node)
// ---------------------------------------------------------------------------

console.log('send-flow chain switching (fake JSON-RPC node):');

const GWEI = 1000000000n;
const FROM = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const TO = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const URL = 'http://offline.fake/rpc';

let scenario = { chainId: '0x1' };
let lastRawTx = null;
let oracleCalls = 0;

function rpcResult(method, params) {
  switch (method) {
    case 'eth_chainId':
      return scenario.chainId;
    case 'eth_getBalance':
      return '0x' + (10n ** 18n).toString(16); // 1 ETH
    case 'eth_getTransactionCount':
      return '0x5';
    case 'eth_getBlockByNumber':
      return { baseFeePerGas: '0x' + GWEI.toString(16) };
    case 'eth_maxPriorityFeePerGas':
      return '0x' + GWEI.toString(16);
    case 'eth_estimateGas':
      return '0x5208'; // 21000
    case 'eth_call':
      // The OP-stack GasPriceOracle predeploy (send.ts asks it on Base
      // Sepolia only): getL1Fee(bytes) 0x49948e0e → 1000 wei,
      // getOperatorFee(uint256) 0x275aedd2 → 0. scripts/check-base.mjs
      // covers the fee math in depth.
      if (params[0].to?.toLowerCase() === '0x420000000000000000000000000000000000000f') {
        oracleCalls += 1;
        return '0x' + (params[0].data.startsWith('0x49948e0e') ? 1000n : 0n).toString(16).padStart(64, '0');
      }
      return '0x';
    case 'eth_sendRawTransaction':
      lastRawTx = params[0];
      return '0x' + 'ab'.repeat(32);
    default:
      throw { code: -32601, message: `unexpected method ${method}` };
  }
}

globalThis.fetch = async (_url, init) => {
  const { method, params, id } = JSON.parse(init.body);
  let body;
  try {
    body = { jsonrpc: '2.0', id, result: rpcResult(method, params) };
  } catch (e) {
    body = { jsonrpc: '2.0', id, error: { code: e.code ?? -32000, message: e.message } };
  }
  return { ok: true, json: async () => body };
};

// Sepolia node (0xaa36a7 = 11155111)
scenario = { chainId: '0xaa36a7' };
const sepoliaQuote = await prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_SEPOLIA.caip2);
check('sepolia-mode quote accepts a Sepolia node', sepoliaQuote.chainId === 11155111n);
await checkRejects(
  'mainnet-mode (default) quote refuses a Sepolia node',
  () => prepareEvmSend(URL, FROM, TO, 1000n),
  /chain id 11155111, expected 1/,
);

// Mainnet node (0x1)
scenario = { chainId: '0x1' };
const mainnetQuote = await prepareEvmSend(URL, FROM, TO, 1000n);
check('mainnet-mode quote accepts a mainnet node', mainnetQuote.chainId === 1n);
await checkRejects(
  'sepolia-mode quote refuses a mainnet node',
  () => prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_SEPOLIA.caip2),
  /chain id 1, expected 11155111/,
);

// sendEvm explorer link follows the active profile.
const seed = mnemonicToSeed(
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
);
const signer = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);

scenario = { chainId: '0xaa36a7' };
{
  const sent = await sendEvm(URL, signer, sepoliaQuote, EVM_SEPOLIA.explorerTxBase);
  check(
    'sendEvm links to sepolia.etherscan.io in test mode',
    sent.explorerUrl === `https://sepolia.etherscan.io/tx/${sent.txid}`,
  );
  check('sendEvm broadcast a raw transaction', typeof lastRawTx === 'string' && lastRawTx.startsWith('0x02'));
}
scenario = { chainId: '0x1' };
{
  const sent = await sendEvm(URL, signer, mainnetQuote);
  check(
    'sendEvm default keeps the etherscan.io link',
    sent.explorerUrl === `https://etherscan.io/tx/${sent.txid}`,
  );
}

// Explorer helper override (Activity screen path).
const TXID = '0x' + 'cd'.repeat(32);
check('explorerTxUrl default stays etherscan.io', explorerTxUrl('eip155:1', TXID) === `https://etherscan.io/tx/${TXID}`);
check(
  'explorerTxUrl override goes to sepolia.etherscan.io',
  explorerTxUrl('eip155:1', TXID, EVM_SEPOLIA.explorerTxBase) === `https://sepolia.etherscan.io/tx/${TXID}`,
);
check('explorerTxUrl null override yields no link', explorerTxUrl('eip155:1', TXID, null) === null);
check(
  'explorerTxUrl leaves Bitcoin untouched',
  explorerTxUrl('bip122:000000000019d6689c085ae165831e93', TXID, EVM_SEPOLIA.explorerTxBase) ===
    `https://blockstream.info/tx/${TXID}`,
);

// ---------------------------------------------------------------------------
// 5. WalletConnect parameterization (namespace + routing follow the mode)
// ---------------------------------------------------------------------------

console.log('walletconnect chain parameterization:');

const WALLET = signer.address;

function signEvent(chainId, message = '0x68656c6c6f') {
  return {
    id: 1,
    topic: 'topic',
    params: { chainId, request: { method: 'personal_sign', params: [message, WALLET] } },
  };
}

{
  const parsed = parseWcRequest(signEvent('eip155:11155111'), WALLET, EVM_SEPOLIA.caip2);
  check('sepolia-mode accepts an eip155:11155111 request', parsed.kind === 'personal_sign');
}
{
  let error = null;
  try {
    parseWcRequest(signEvent('eip155:11155111'), WALLET);
  } catch (e) {
    error = e;
  }
  check(
    'mainnet-mode declines an eip155:11155111 request with UNSUPPORTED_CHAINS',
    error instanceof WcRequestRejection && error.code === WC_ERRORS.unsupportedChains.code,
  );
}
{
  let error = null;
  try {
    parseWcRequest(signEvent('eip155:1'), WALLET, EVM_SEPOLIA.caip2);
  } catch (e) {
    error = e;
  }
  check(
    'sepolia-mode declines an eip155:1 request with UNSUPPORTED_CHAINS',
    error instanceof WcRequestRejection && error.code === WC_ERRORS.unsupportedChains.code,
  );
}

{
  // Namespace construction against the real @walletconnect/utils builder.
  const proposalParams = {
    id: 7,
    requiredNamespaces: {
      eip155: {
        chains: ['eip155:11155111'],
        methods: ['personal_sign', 'eth_sendTransaction'],
        events: ['accountsChanged', 'chainChanged'],
      },
    },
    optionalNamespaces: {},
  };
  const namespaces = buildWalletNamespaces(proposalParams, WALLET, [EVM_SEPOLIA.caip2]);
  const accounts = namespaces.eip155?.accounts ?? [];
  check(
    'approved namespace carries eip155:11155111 accounts',
    JSON.stringify(accounts) === JSON.stringify([`eip155:11155111:${WALLET}`]),
  );
  let mainnetBuildFailed = false;
  try {
    buildWalletNamespaces(proposalParams, WALLET); // mainnet-only wallet
  } catch {
    mainnetBuildFailed = true;
  }
  check('mainnet-mode cannot approve a sepolia-only proposal', mainnetBuildFailed);

  const summary = describeProposal({ id: 7, params: proposalParams }, [EVM_SEPOLIA.caip2]);
  check('describeProposal (sepolia mode) finds nothing unsupported', summary.unsupportedRequired.length === 0);
  const summaryMainnet = describeProposal({ id: 7, params: proposalParams });
  check(
    'describeProposal (mainnet mode) flags eip155:11155111 as unsupported',
    JSON.stringify(summaryMainnet.unsupportedRequired) === JSON.stringify(['eip155:11155111']),
  );
}

{
  // Typed-data domain chain policy follows the active chain.
  const typedData = JSON.stringify({
    types: { Mail: [{ name: 'contents', type: 'string' }] },
    primaryType: 'Mail',
    domain: { name: 'App', chainId: 11155111 },
    message: { contents: 'hi' },
  });
  const parsed = parseTypedDataV4(typedData, EVM_SEPOLIA.caip2);
  check('typed data for chain 11155111 signs in sepolia mode', parsed.digest.length === 32 && parsed.domain.chainId === 11155111n);
  let refused = false;
  try {
    parseTypedDataV4(typedData);
  } catch {
    refused = true;
  }
  check('typed data for chain 11155111 is refused in mainnet mode', refused);
}

// ---------------------------------------------------------------------------
// 6. AA prefill: verify-before-save under the Sepolia key, no mode mixing
// ---------------------------------------------------------------------------

console.log('aa prefill (sepolia key, verified before save):');

{
  const store = memoryStore();
  const impl = prefill.implementation;
  const sel = (signature) => toHex(encodeFunctionCall(signature, []));
  const pad32 = (address) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  // Fake Sepolia node transport implementing exactly the verifyAaFactory
  // reads (eth_getCode + accountImplementation() + entryPoint()).
  const fakeNode = async (method, params) => {
    if (method === 'eth_getCode') {
      const [address] = params;
      if (same(address, prefill.factory)) return '0x6001';
      if (same(address, impl)) return '0x6002';
      return '0x';
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, prefill.factory) && data === sel('accountImplementation()')) return pad32(impl);
      if (same(to, impl) && data === sel('entryPoint()')) return pad32(ENTRYPOINT_V07);
      throw new Error(`unexpected eth_call to ${to} data ${data}`);
    }
    throw new Error(`unexpected method ${method}`);
  };

  const verification = await setAaFactory(
    EVM_SEPOLIA.caip2,
    prefill.factory,
    'https://offline.fake/sepolia',
    { store, transportFor: () => fakeNode },
  );
  check(
    'saving the prefill re-runs verification and reports the pinned implementation',
    verification.implementation === impl,
  );
  const sepoliaConfig = await getAaConfig(EVM_SEPOLIA.caip2, store);
  check('factory persisted under the sepolia key', sepoliaConfig.factory === prefill.factory);
  check('implementation recorded from the chain, not asserted', sepoliaConfig.factoryImplementation === impl);
  const mainnetConfig = await getAaConfig('eip155:1', store);
  check('mainnet AA config stays untouched (no mode mixing)', mainnetConfig.factory === null && mainnetConfig.bundlerUrl === null);
}

// ---------------------------------------------------------------------------
// Endpoint URL rule (src/config/endpoint-url.ts): https:// only, plain
// http:// only for loopback development hosts; the RPC override setter
// applies it before storing anything.
// ---------------------------------------------------------------------------
console.log('\nendpoint URL rule (https only, loopback http for development):');
{
  check(
    'refusal sentence is the documented one',
    INSECURE_ENDPOINT_MESSAGE ===
      'Endpoints must use https:// (plain http:// is accepted only for localhost or 10.0.2.2 during development).',
  );
  check(
    'loopback list is exactly localhost, 127.0.0.1, ::1, 10.0.2.2',
    JSON.stringify(LOOPBACK_HOSTS) === JSON.stringify(['localhost', '127.0.0.1', '::1', '10.0.2.2']),
  );
  const accepted = [
    [' https://rpc.example/v2/KEY/ ', 'https://rpc.example/v2/KEY'],
    ['HTTPS://rpc.example', 'https://rpc.example'],
    ['https://rpc.example:8443/path?x=1', 'https://rpc.example:8443/path?x=1'],
    ['http://localhost:8545', 'http://localhost:8545'],
    ['http://LOCALHOST:8545/', 'http://LOCALHOST:8545'],
    ['http://127.0.0.1:8545', 'http://127.0.0.1:8545'],
    ['http://[::1]:8545', 'http://[::1]:8545'],
    ['http://10.0.2.2:8545', 'http://10.0.2.2:8545'],
    ['http://user:pass@localhost:8545', 'http://user:pass@localhost:8545'],
  ];
  for (const [input, expected] of accepted) {
    let got;
    try {
      got = assertSecureEndpointUrl(input);
    } catch (e) {
      got = `threw: ${e.message}`;
    }
    check(`accepted: ${JSON.stringify(input)}`, got === expected, String(got));
  }
  const refusedHttp = [
    'http://rpc.example',
    'http://192.168.1.20:8545',
    'http://10.0.2.3:8545',
    'http://127.0.0.2:8545',
    'http://localhost.example.com',
    'http://localhost@rpc.example',
    'http://[::2]:8545',
    'ftp://rpc.example',
    'ws://localhost:8545',
    'rpc.example',
    'not-a-url',
    '',
  ];
  for (const input of refusedHttp) {
    let message = null;
    try {
      assertSecureEndpointUrl(input);
    } catch (e) {
      message = e.message;
    }
    check(`refused with the https sentence: ${JSON.stringify(input)}`, message === INSECURE_ENDPOINT_MESSAGE, String(message));
  }
  const refusedMalformed = ['https://', 'https:///path', 'https://rpc.example:99999', 'https://rpc .example', 'https://[::1'];
  for (const input of refusedMalformed) {
    let message = null;
    try {
      assertSecureEndpointUrl(input);
    } catch (e) {
      message = e.message;
    }
    check(
      `malformed https URL refused with its own message: ${JSON.stringify(input)}`,
      message !== null && message !== INSECURE_ENDPOINT_MESSAGE,
      String(message),
    );
  }

  // setEndpointOverride (config/networks.ts) stores nothing for an http URL.
  const store = memoryStore();
  let message = null;
  try {
    await setEndpointOverride('eip155:1', 'http://rpc.example', { store });
  } catch (e) {
    message = e.message;
  }
  check('RPC override: plain http:// refused with the https sentence', message === INSECURE_ENDPOINT_MESSAGE, String(message));
  check('RPC override: nothing stored after the refusal', (await store.getItem('shiba-wallet.rpc-endpoints.v1')) === null);
  await setEndpointOverride('eip155:1', 'https://rpc.example/', { store });
  await setEndpointOverride('bip122:000000000019d6689c085ae165831e93', 'http://10.0.2.2:3002/api', { store });
  const stored = JSON.parse((await store.getItem('shiba-wallet.rpc-endpoints.v1')) ?? '{}');
  check(
    'RPC override: https saved normalized, loopback http (10.0.2.2) saved',
    stored['eip155:1'] === 'https://rpc.example' &&
      stored['bip122:000000000019d6689c085ae165831e93'] === 'http://10.0.2.2:3002/api',
    JSON.stringify(stored),
  );
}

// ---------------------------------------------------------------------------
// Load-time https rule for RPC overrides (phase 10 item 5): an override
// stored before setEndpointOverride refused plain http:// is NOT used — the
// chain resolves to its verified defaults as if no override existed — the
// reason is reported on the endpoint for Settings, the stored value stays
// until "Reset to default", and nothing is ever requested from it.
// ---------------------------------------------------------------------------
console.log('\n== RPC override load-time https rule ==');
{
  const realFetch = globalThis.fetch;
  const seen = [];
  // Answers the default-candidate probe (eth_chainId 0x1, Esplora genesis,
  // Solana genesis) for any URL, recording every request.
  globalThis.fetch = async (url, init) => {
    seen.push(String(url));
    const body = init?.body ? JSON.parse(init.body) : null;
    const result = body?.method === 'eth_chainId' ? '0x1' : body?.method === 'getGenesisHash' ? '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' : null;
    if (body) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }), text: async () => '' };
    return { ok: true, status: 200, json: async () => ({}), text: async () => '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f' };
  };
  try {
    const store = memoryStore();
    const legacy = JSON.stringify({ 'eip155:1': 'http://rpc.example' });
    await store.setItem('shiba-wallet.rpc-endpoints.v1', legacy);
    const mainnetDefaults = DEFAULT_NETWORKS.find((n) => n.chainId === 'eip155:1').defaultUrls;
    const ep = await getEndpoint('eip155:1', { store });
    check(
      'stored plain http:// override is not used: the chain resolves to a verified default',
      ep?.isOverride === false && mainnetDefaults.includes(ep?.url),
      JSON.stringify({ url: ep?.url, isOverride: ep?.isOverride }),
    );
    check('the refusal reason reaches the endpoint for Settings', ep?.ignoredReason === INSECURE_ENDPOINT_MESSAGE, String(ep?.ignoredReason));
    check('nothing was requested from the ignored URL', !seen.some((u) => u.startsWith('http://rpc.example')), seen.join(', '));
    check('the stored value is left in storage', (await store.getItem('shiba-wallet.rpc-endpoints.v1')) === legacy);
    const all = await getAllEndpoints({ store });
    check(
      'getAllEndpoints: only the affected chain carries the reason',
      all.filter((e) => e.ignoredReason !== undefined).map((e) => e.network.chainId).join(',') === 'eip155:1',
    );
    await resetEndpoint('eip155:1', { store });
    const reset = await getEndpoint('eip155:1', { store });
    check('Reset to default removes the ignored value and its reason', reset?.ignoredReason === undefined && JSON.parse((await store.getItem('shiba-wallet.rpc-endpoints.v1')) ?? '{}')['eip155:1'] === undefined);

    await store.setItem('shiba-wallet.rpc-endpoints.v1', JSON.stringify({ 'eip155:1': 'http://10.0.2.2:8545', 'bip122:000000000019d6689c085ae165831e93': 'https://esplora.example/api/' }));
    const loop = await getEndpoint('eip155:1', { store });
    check('stored loopback http://10.0.2.2 override is still used', loop?.isOverride === true && loop?.url === 'http://10.0.2.2:8545' && loop?.ignoredReason === undefined);
    const btc = await getEndpoint('bip122:000000000019d6689c085ae165831e93', { store });
    check('stored https override is used exactly as stored', btc?.isOverride === true && btc?.url === 'https://esplora.example/api/' && btc?.ignoredReason === undefined);
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ---------------------------------------------------------------------------
// Phase 10 item 3: the second test profile (Base Sepolia, eip155:84532), the
// Developer test-network choice and its migration from the old boolean, and
// mode isolation between the two test networks across every per-chain store
// (endpoints, send chain-id checks, WalletConnect, AA, indexer, contacts).
// ---------------------------------------------------------------------------
console.log('\n== Base Sepolia profile and the test-network choice ==');
{
  const B = EVM_BASE_SEPOLIA;
  check('Base Sepolia: CAIP-2 eip155:84532, chain id 84532', B.caip2 === 'eip155:84532' && B.chainIdDecimal === '84532');
  check('Base Sepolia: label, testnet flag, test ETH', B.label === 'Base Sepolia' && B.testnet === true && B.displaySymbol === 'test ETH');
  check('Base Sepolia: explorer sepolia.basescan.org/tx/', B.explorerTxBase === 'https://sepolia.basescan.org/tx/');
  check(
    'Base Sepolia: the three verified keyless RPC candidates, publicnode first',
    JSON.stringify(B.defaultRpcUrls) === JSON.stringify([
      'https://base-sepolia-rpc.publicnode.com',
      'https://sepolia.base.org',
      'https://base-sepolia-testnet.api.pocket.network',
    ]) && B.defaultRpcUrl === B.defaultRpcUrls[0],
  );
  check('Base Sepolia: the transaction-submission-only sequencer URL is not a candidate', !B.defaultRpcUrls.some((u) => u.includes('sequencer')));
  check('Base Sepolia: no SimpleAccount pre-fill (not verified there); Kernel v3.3 verified', B.aaPrefill === null && B.kernelV33Verified === true);
  check('Base Sepolia: flagged as paying an L1 data fee (OP-stack); Ethereum profiles are not', B.l1DataFee === true && !EVM_SEPOLIA.l1DataFee && !EVM_MAINNET.l1DataFee);
  check('Base Sepolia: banner and mode wording name Base Sepolia', B.bannerText?.includes('Base Sepolia') && B.modeLabel === 'Base Sepolia test mode');
  check('mainnet has no banner; Sepolia keeps its wording', EVM_MAINNET.bannerText === null && EVM_SEPOLIA.modeLabel === 'Sepolia test mode');
  check('test profiles listed Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi, OP Sepolia', EVM_TEST_PROFILES.map((p) => p.caip2).join() === 'eip155:11155111,eip155:84532,eip155:421614,eip155:560048,eip155:11155420');
  check('EVM_PROFILES = mainnet + test profiles', EVM_PROFILES.length === 1 + EVM_TEST_PROFILES.length && EVM_PROFILES[0] === EVM_MAINNET);
  check('evmProfileFor(Base Sepolia id) / (Sepolia id) / null', evmProfileFor('eip155:84532') === B && evmProfileFor('eip155:11155111') === EVM_SEPOLIA && evmProfileFor(null) === EVM_MAINNET);
  check('evmProfileFor: an unknown id stays on a test network (Sepolia), never mainnet', evmProfileFor('eip155:999') === EVM_SEPOLIA);
  check('evmProfileByCaip2 finds all three and nothing else', evmProfileByCaip2('eip155:84532') === B && evmProfileByCaip2('eip155:1') === EVM_MAINNET && evmProfileByCaip2('eip155:8453') === undefined);
  check('isTestProfileId', isTestProfileId('eip155:84532') && isTestProfileId('eip155:11155111') && !isTestProfileId('eip155:1') && !isTestProfileId(null));

  // Network entries.
  check('BASE_SEPOLIA_NETWORK is derived from the profile', BASE_SEPOLIA_NETWORK.chainId === B.caip2 && BASE_SEPOLIA_NETWORK.defaultUrls === B.defaultRpcUrls && BASE_SEPOLIA_NETWORK.symbol === B.displaySymbol && BASE_SEPOLIA_NETWORK.kind === 'evm-jsonrpc' && BASE_SEPOLIA_NETWORK.decimals === 18);
  check('networkDefaultFor knows both test networks', networkDefaultFor('eip155:84532') === BASE_SEPOLIA_NETWORK && networkDefaultFor('eip155:11155111') === SEPOLIA_NETWORK);
  const baseMode = resolveActiveNetworks('eip155:84532');
  const mainnetMode = resolveActiveNetworks(null);
  const evmSlot = baseMode.find((e) => e.slot === 'eip155:1');
  check('Base Sepolia mode: the EVM slot (id stays eip155:1) serves eip155:84532', evmSlot.network === BASE_SEPOLIA_NETWORK);
  check('Base Sepolia mode: Bitcoin, Dogecoin (Blockbook) and Solana are unchanged', baseMode.filter((e) => e.slot !== 'eip155:1').every((e) => e.network === mainnetMode.find((m) => m.slot === e.slot).network));
  check('resolveActiveNetworks(true) is still Sepolia (legacy callers)', resolveActiveNetworks(true).find((e) => e.slot === 'eip155:1').network === SEPOLIA_NETWORK);
}

console.log('\n== preference migration: the old boolean and the new choice ==');
{
  check('default: mainnet (testNetwork null, sepolia false)', DEFAULT_PREFS.testNetwork === null && DEFAULT_PREFS.sepolia === false);
  const legacy = async (raw) => {
    const store = memoryStore();
    await store.setItem('shiba-wallet.prefs.v1', JSON.stringify(raw));
    return loadPrefs(store);
  };
  let p = await legacy({ sepolia: true, hideAmounts: true, autoLockMs: null, showFiat: true });
  check('old install with sepolia:true and no testNetwork reads as Sepolia', p.testNetwork === 'eip155:11155111' && p.sepolia === true && p.hideAmounts === true);
  p = await legacy({ sepolia: false });
  check('old install with sepolia:false reads as mainnet', p.testNetwork === null && p.sepolia === false);
  p = await legacy({ testNetwork: 'eip155:84532', sepolia: true });
  check('stored Base Sepolia choice reads back', p.testNetwork === 'eip155:84532' && p.sepolia === true);
  p = await legacy({ testNetwork: 'eip155:84532', sepolia: false });
  check('the choice wins over a contradicting boolean (sepolia re-derived)', p.testNetwork === 'eip155:84532' && p.sepolia === true);
  p = await legacy({ testNetwork: null, sepolia: true });
  check('an explicit null choice means mainnet', p.testNetwork === null && p.sepolia === false);
  p = await legacy({ testNetwork: 'eip155:999', sepolia: true });
  check('an unknown stored id with sepolia:true stays in test mode (Sepolia)', p.testNetwork === 'eip155:11155111' && p.sepolia === true);
  p = await legacy({ testNetwork: 'eip155:1' });
  check('a stored mainnet id is not a test network: mainnet', p.testNetwork === null && p.sepolia === false);

  const store = memoryStore();
  let s = await savePrefs({ testNetwork: 'eip155:84532' }, store);
  check('choosing Base Sepolia sets the flag', s.testNetwork === 'eip155:84532' && s.sepolia === true);
  check('…and persists both fields', JSON.parse(await store.getItem('shiba-wallet.prefs.v1')).testNetwork === 'eip155:84532');
  s = await savePrefs({ sepolia: true }, store);
  check('the old setter (sepolia:true) keeps the chosen Base Sepolia', s.testNetwork === 'eip155:84532');
  s = await savePrefs({ sepolia: false }, store);
  check('the old setter (sepolia:false) returns to mainnet', s.testNetwork === null && s.sepolia === false);
  s = await savePrefs({ sepolia: true }, store);
  check('the old setter (sepolia:true) from mainnet picks Sepolia', s.testNetwork === 'eip155:11155111');
  s = await savePrefs({ testNetwork: 'eip155:84532', sepolia: false }, store);
  check('a patch with both fields: the choice wins', s.testNetwork === 'eip155:84532' && s.sepolia === true);
  s = await savePrefs({ testNetwork: null }, store);
  check('choosing Off returns to mainnet', s.testNetwork === null && s.sepolia === false);
  s = await savePrefs({ hideAmounts: false }, store);
  check('an unrelated patch keeps the choice', s.testNetwork === null);
}

console.log('\n== endpoints follow the choice; overrides never cross test networks ==');
{
  const prior = globalThis.fetch;
  const requested = [];
  // Every URL containing "base" answers as Base Sepolia, everything else as
  // Ethereum Sepolia; nothing leaves the process.
  globalThis.fetch = async (url, init) => {
    requested.push(String(url));
    const body = JSON.parse(init.body);
    const result = body.method === 'eth_chainId' ? (String(url).includes('base') ? '0x14a34' : '0xaa36a7') : null;
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }), text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) };
  };
  try {
    const store = memoryStore();
    await savePrefs({ testNetwork: 'eip155:84532' }, store);
    const ep = await getEndpoint('eip155:1', { store });
    check('Base Sepolia mode: the Ethereum slot resolves to eip155:84532', ep?.forChainId === 'eip155:1' && ep?.network.chainId === 'eip155:84532');
    check('…through the first default candidate (chain id verified)', ep?.url === 'https://base-sepolia-rpc.publicnode.com' && ep?.isOverride === false && ep?.defaultChoice?.healthy === true);
    check('…and asking for eip155:84532 directly works too', (await getEndpoint('eip155:84532', { store }))?.network.chainId === 'eip155:84532');
    check('…while Ethereum Sepolia is NOT reachable in Base Sepolia mode', (await getEndpoint('eip155:11155111', { store })) === undefined);

    await setEndpointOverride('eip155:11155111', 'https://sepolia-override.example', { store });
    const noLeak = await getEndpoint('eip155:1', { store });
    check('a Sepolia override does not apply in Base Sepolia mode', noLeak?.isOverride === false && noLeak?.url === 'https://base-sepolia-rpc.publicnode.com');
    await setEndpointOverride('eip155:84532', 'https://base-override.example', { store });
    const own = await getEndpoint('eip155:1', { store });
    check('a Base Sepolia override applies in Base Sepolia mode', own?.isOverride === true && own?.url === 'https://base-override.example');
    await savePrefs({ testNetwork: 'eip155:11155111' }, store);
    const sep = await getEndpoint('eip155:1', { store });
    check('switching to Sepolia uses the Sepolia override, not the Base one', sep?.network.chainId === 'eip155:11155111' && sep?.url === 'https://sepolia-override.example');
    await savePrefs({ testNetwork: null }, store);
    const main = await getEndpoint('eip155:1', { store });
    check('Off: mainnet ignores both test overrides', main?.network.chainId === 'eip155:1' && main?.isOverride === false);
    const all = await getAllEndpoints({ store });
    check('getAllEndpoints in mainnet mode lists no test network', !all.some((e) => e.network.testnet || e.network.chainId === 'eip155:84532' || e.network.chainId === 'eip155:11155111'));
    check('no request reached an override URL while it was not active', !requested.some((u) => u.includes('override.example')));
  } finally {
    globalThis.fetch = prior;
  }
}

console.log('\n== send-flow chain-id checks between the two test networks ==');
{
  scenario = { chainId: '0x14a34' };
  oracleCalls = 0;
  const baseQuote = await prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_BASE_SEPOLIA.caip2);
  check('Base Sepolia-mode quote accepts a Base Sepolia node', baseQuote.chainId === 84532n);
  check(
    'Base Sepolia-mode quote asks the GasPriceOracle and adds the L1 data fee reserve (1000 + 50%)',
    oracleCalls === 2 && baseQuote.opStack?.l1DataFee === 1500n && baseQuote.fee === 21000n * 3n * GWEI + 1500n,
  );
  scenario = { chainId: '0xaa36a7' };
  oracleCalls = 0;
  const sepNoOracle = await prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_SEPOLIA.caip2);
  check('Sepolia-mode quote makes no oracle call and has no L1 data fee', oracleCalls === 0 && sepNoOracle.opStack === undefined && sepNoOracle.fee === 21000n * 3n * GWEI);
  scenario = { chainId: '0x14a34' };
  await checkRejects('Sepolia-mode quote refuses a Base Sepolia node', () => prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_SEPOLIA.caip2), /chain id 84532, expected 11155111/);
  await checkRejects('mainnet-mode quote refuses a Base Sepolia node', () => prepareEvmSend(URL, FROM, TO, 1000n), /chain id 84532, expected 1\b/);
  scenario = { chainId: '0xaa36a7' };
  await checkRejects('Base Sepolia-mode quote refuses a Sepolia node', () => prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_BASE_SEPOLIA.caip2), /chain id 11155111, expected 84532/);
  scenario = { chainId: '0x14a34' };
  const sent = await sendEvm(URL, signer, baseQuote, EVM_BASE_SEPOLIA.explorerTxBase);
  check('sendEvm on Base Sepolia links to sepolia.basescan.org', sent.explorerUrl === `https://sepolia.basescan.org/tx/${sent.txid}`);
  check('explorerTxUrl override goes to sepolia.basescan.org', explorerTxUrl('eip155:1', TXID, EVM_BASE_SEPOLIA.explorerTxBase) === `https://sepolia.basescan.org/tx/${TXID}`);
  scenario = { chainId: '0x1' };
}

console.log('\n== WalletConnect follows the Base Sepolia profile ==');
{
  const BASE = EVM_BASE_SEPOLIA.caip2;
  check('Base Sepolia mode accepts an eip155:84532 request', parseWcRequest(signEvent(BASE), WALLET, BASE).kind === 'personal_sign');
  const declined = (event, active) => {
    try {
      parseWcRequest(event, WALLET, active);
      return false;
    } catch (e) {
      return e instanceof WcRequestRejection && e.code === WC_ERRORS.unsupportedChains.code;
    }
  };
  check('Sepolia mode declines an eip155:84532 request (UNSUPPORTED_CHAINS)', declined(signEvent(BASE), EVM_SEPOLIA.caip2));
  check('Base Sepolia mode declines an eip155:11155111 request', declined(signEvent('eip155:11155111'), BASE));
  check('Base Sepolia mode declines an eip155:1 request', declined(signEvent('eip155:1'), BASE));
  const proposal = {
    id: 9,
    requiredNamespaces: {},
    optionalNamespaces: { eip155: { chains: ['eip155:1', 'eip155:11155111', BASE, 'eip155:8453'], methods: ['personal_sign'], events: ['chainChanged'] } },
  };
  const ns = buildWalletNamespaces(proposal, WALLET, [BASE]);
  check('approved namespace carries ONLY eip155:84532 accounts in Base Sepolia mode', JSON.stringify(ns.eip155?.accounts) === JSON.stringify([`${BASE}:${WALLET}`]) && JSON.stringify(ns.eip155?.chains) === JSON.stringify([BASE]));
  check('describeChain names Base Sepolia; Sepolia wording unchanged', describeChain(BASE) === 'Base Sepolia (test network)' && describeChain('eip155:11155111') === 'Ethereum Sepolia (test network)' && describeChain('eip155:8453') === 'eip155:8453');
  check(
    'mode-mismatch sentence for a Base Sepolia dApp in Sepolia mode',
    modeMismatchMessage(BASE, 'eip155:11155111', 'connect') ===
      'This dApp asked for Base Sepolia (test network); the wallet is in Sepolia test mode. Turn on Base Sepolia test mode in Settings → Developer to connect.',
  );
  check(
    'mode-mismatch sentence for a Sepolia dApp is unchanged',
    modeMismatchMessage('eip155:11155111', 'eip155:1', 'connect') ===
      'This dApp asked for Ethereum Sepolia (test network); the wallet is in mainnet mode. Turn on Sepolia test mode in Settings → Developer to connect.',
  );
  const typed = JSON.stringify({ types: { Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'App', chainId: 84532 }, message: { contents: 'hi' } });
  check('typed data for chain 84532 signs in Base Sepolia mode', parseTypedDataV4(typed, BASE).domain.chainId === 84532n);
  let refused = false;
  try {
    parseTypedDataV4(typed, EVM_SEPOLIA.caip2);
  } catch {
    refused = true;
  }
  check('typed data for chain 84532 is refused in Sepolia mode', refused);
}

console.log('\n== per-chain stores keyed by CAIP-2: AA, history indexer, contacts ==');
{
  const BASE = EVM_BASE_SEPOLIA.caip2;
  const store = memoryStore();
  // A SimpleAccount save under the Sepolia key leaves Base Sepolia empty.
  const sel = (signature) => toHex(encodeFunctionCall(signature, []));
  const pad32 = (address) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const fakeSimpleNode = (chainIdHex) => async (method, params) => {
    if (method === 'eth_chainId') return chainIdHex;
    if (method === 'eth_getCode') return same(params[0], prefill.factory) || same(params[0], prefill.implementation) ? '0x6001' : '0x';
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, prefill.factory) && data === sel('accountImplementation()')) return pad32(prefill.implementation);
      if (same(to, prefill.implementation) && data === sel('entryPoint()')) return pad32(ENTRYPOINT_V07);
    }
    throw new Error(`unexpected ${method}`);
  };
  await setAaFactory(EVM_SEPOLIA.caip2, prefill.factory, 'https://offline.fake/sepolia', { store, transportFor: () => fakeSimpleNode('0xaa36a7') });
  const baseAa = await getAaConfig(BASE, store);
  check('AA: a Sepolia save leaves the Base Sepolia config empty', baseAa.chain === BASE && baseAa.factory === null && baseAa.bundlerUrl === null && baseAa.factoryVerifiedAt === null);

  // History indexer: verify-before-save checks eth_chainId against the key.
  const indexerStore = memoryStore();
  await checkRejects(
    'indexer: a Sepolia endpoint is refused for the Base Sepolia key',
    () => setIndexerUrl(BASE, 'https://indexer.example', WALLET, { store: indexerStore, transportFor: () => async (m) => (m === 'eth_chainId' ? '0xaa36a7' : null) }),
    /chain id 11155111, expected 84532/,
  );
  await checkRejects(
    'indexer: a Base Sepolia endpoint is refused for the Sepolia key',
    () => setIndexerUrl(EVM_SEPOLIA.caip2, 'https://indexer.example', WALLET, { store: indexerStore, transportFor: () => async (m) => (m === 'eth_chainId' ? '0x14a34' : null) }),
    /chain id 84532, expected 11155111/,
  );
  check('indexer: nothing persisted by the refusals', (await getIndexerConfig(BASE, indexerStore)).url === null && (await getIndexerConfig(EVM_SEPOLIA.caip2, indexerStore)).url === null);
  check('NFT indexer: Base Sepolia starts unconfigured', (await getNftIndexerConfig(BASE, memoryStore())).url === null);

  // Contacts: Base Sepolia is a contact network of its own.
  const contactStore = memoryStore();
  check('contacts: eip155:84532 is a contact network', CONTACT_NETWORK_IDS.includes(BASE));
  check('contacts: EVM addresses validate on Base Sepolia (EIP-55 stored)', validateContactAddress(BASE, '0x000000000000000000000000000000000000dead').ok === true);
  await addContact(BASE, 'Burn', '0x000000000000000000000000000000000000dEaD', { store: contactStore });
  check('contacts: saved under Base Sepolia only', (await listContacts(BASE, contactStore)).length === 1 && (await listContacts(EVM_SEPOLIA.caip2, contactStore)).length === 0 && (await listContacts('eip155:1', contactStore)).length === 0);
  check('contacts: Base mainnet (8453) is still not a contact network', validateContactAddress('eip155:8453', '0x000000000000000000000000000000000000dead').ok === false);

  // Blockbook (Dogecoin) is not affected and still refuses plain overrides.
  await checkRejects('Blockbook chains still refuse a plain RPC override', () => setEndpointOverride('bip122:1a91e3dace36e2be3bf030a65679fe82', 'https://doge.example', { store: memoryStore() }), /Blockbook/);
}

// D1 (phase 11 item 6): text on filled controls meets WCAG 2.2 SC 1.4.3
// "Contrast (Minimum)", 4.5:1 for normal-size text (button labels are 16 px
// semibold, not large text), computed from the exact theme values.
console.log('theme contrast (D1):');
{
  check('luminance helper: white = 1, black = 0', relativeLuminance('#ffffff') === 1 && relativeLuminance('#000000') === 0);
  check('ratio helper: black on white = 21:1', Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-9);
  const before = contrastRatio('#ffffff', '#f0942f');
  check('the finding reproduced: white on the old dark-mode primary was about 2.3:1', before > 2.2 && before < 2.4, before.toFixed(2));
  const pairs = [
    ['dark primary button label (onAccent on accent)', darkTheme.onAccent, darkTheme.accent],
    ['dark selected chip / type button (same primary fill)', darkTheme.onAccent, darkTheme.accent],
    ['dark destructive button label (onDanger on danger)', darkTheme.onDanger, darkTheme.danger],
    ['dark "test networks only" chip and TESTNET badge', darkTheme.onTestnetFill, darkTheme.testnetFill],
    ['dark secondary button label (accent on background)', darkTheme.accent, darkTheme.background],
    ['dark secondary button label (accent on card)', darkTheme.accent, darkTheme.card],
    ['dark Mainnet badge text (onDangerSurface on dangerSurface)', darkTheme.onDangerSurface, darkTheme.dangerSurface],
  ];
  for (const [name, fg, bg] of pairs) {
    const ratio = contrastRatio(fg, bg);
    check(`${name} >= 4.5:1`, ratio >= 4.5, `${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
  }
  check('dark accent kept (only the text on it changed)', darkTheme.accent === '#f0942f');
  check('dark palette kept as phase 11 left it (TESTNET fill and danger unchanged)',
    darkTheme.testnetFill === '#e07800' && darkTheme.danger === '#ef5350' && darkTheme.onTestnetFill === '#101216');
}

// Phase 12 item 4: light mode to WCAG 2.2 SC 1.4.3 as well. White text
// stays on the fills; the two oranges are darkened (hue kept, HSL lightness
// lowered) so that both white text ON them and orange text on the light
// background and cards reach 4.5:1.
console.log('theme contrast (light mode, phase 12 item 4):');
{
  const hue = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (d === 0) return 0;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  const oldAccent = contrastRatio('#ffffff', '#d97a1a');
  const oldTestnet = contrastRatio('#ffffff', '#e07800');
  check('the finding reproduced: white on the old light accent #d97a1a was about 3.1:1', oldAccent > 3.0 && oldAccent < 3.2, oldAccent.toFixed(2));
  check('the finding reproduced: white on the old TESTNET orange #e07800 was about 3.1:1', oldTestnet > 3.0 && oldTestnet < 3.1, oldTestnet.toFixed(2));
  const pairs = [
    ['light primary button / selected chip label (onAccent on accent)', lightTheme.onAccent, lightTheme.accent],
    ['light accent text on background (links, secondary buttons)', lightTheme.accent, lightTheme.background],
    ['light accent text on card (links inside cards)', lightTheme.accent, lightTheme.card],
    ['light TESTNET badge (onTestnetFill on testnetFill)', lightTheme.onTestnetFill, lightTheme.testnetFill],
    ['light TESTNET orange text on background (network lines)', lightTheme.testnetFill, lightTheme.background],
    ['light TESTNET orange text on card', lightTheme.testnetFill, lightTheme.card],
    ['light destructive button label (onDanger on danger)', lightTheme.onDanger, lightTheme.danger],
    ['light Mainnet badge (danger on dangerSurface)', lightTheme.danger, lightTheme.dangerSurface],
    ['light Mainnet badge text (onDangerSurface on dangerSurface)', lightTheme.onDangerSurface, lightTheme.dangerSurface],
    ['light warning text on warningSurface', lightTheme.warningText, lightTheme.warningSurface],
    ['light muted text on background', lightTheme.textMuted, lightTheme.background],
    ['light success text on background', lightTheme.success, lightTheme.background],
  ];
  for (const [name, fg, bg] of pairs) {
    const ratio = contrastRatio(fg, bg);
    check(`${name} >= 4.5:1`, ratio >= 4.5, `${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
  }
  check('light oranges keep their hue (accent ~30°, TESTNET ~32°, within 1°)',
    Math.abs(hue(lightTheme.accent) - hue('#d97a1a')) < 1 && Math.abs(hue(lightTheme.testnetFill) - hue('#e07800')) < 1,
    `${hue(lightTheme.accent).toFixed(1)}° / ${hue(lightTheme.testnetFill).toFixed(1)}°`);
  check('light oranges are darker than before (relative luminance lower)',
    relativeLuminance(lightTheme.accent) < relativeLuminance('#d97a1a') && relativeLuminance(lightTheme.testnetFill) < relativeLuminance('#e07800'));
  check('light fills still carry white text', lightTheme.onAccent === '#ffffff' && lightTheme.onTestnetFill === '#ffffff' && lightTheme.onDanger === '#ffffff');
}

// The token for text on the danger surface (the main-network badge's text).
// In the light palette it is `danger` (4.92:1 on the light danger surface).
// In the dark palette `danger` on the danger surface is about 4.32:1, below
// 4.5:1, so the token has a lighter red of its own there (#f26d6a, about
// 5.14:1). The rules are asked of the palettes and of altered copies of them.
console.log('theme contrast (the main-network badge text token):');
{
  /** The token's rules for a light and a dark palette: [what, holds, detail]. */
  const tokenRules = (light, dark) => {
    const ratio = contrastRatio(dark.onDangerSurface, dark.dangerSurface);
    return [
      ['light onDangerSurface has the value of danger', light.onDangerSurface === light.danger, `${light.onDangerSurface} / ${light.danger}`],
      ['dark onDangerSurface on dangerSurface >= 4.5:1', ratio >= 4.5, `${dark.onDangerSurface} on ${dark.dangerSurface}: ${ratio.toFixed(2)}:1`],
    ];
  };
  for (const [what, holds, detail] of tokenRules(lightTheme, darkTheme)) check(what, holds, detail);
  const caught = (light, dark) => tokenRules(light, dark).some(([, holds]) => !holds);
  check('…mutant caught: the light token given a colour other than danger',
    caught({ ...lightTheme, onDangerSurface: '#b71c1c' }, darkTheme));
  check('…mutant caught: the dark token back at danger\'s value (#ef5350, about 4.32:1)',
    caught(lightTheme, { ...darkTheme, onDangerSurface: '#ef5350' }));
  check('…mutant caught: the dark token on a lighter danger surface that brings it below 4.5:1',
    caught(lightTheme, { ...darkTheme, dangerSurface: '#5a2a2a' }));
  check('…mutant caught: the dark pair of the list above fails for the old value (#ef5350 on the dark danger surface is below 4.5:1)',
    contrastRatio('#ef5350', darkTheme.dangerSurface) < 4.5);
}

// The colours of the notice tones that are new (src/ui/Notice.tsx; the
// warning tone is WarningBox's and is held above): a danger notice's body is
// the text colour on the danger surface and its glyph the danger colour on
// that surface; an info notice's body is the text colour on a card. Body
// text is held to 4.5:1 (WCAG 2.2 SC 1.4.3); the glyph, a graphic that is
// hidden from a screen reader, to 3:1 (SC 1.4.11). The rules are asked of
// both palettes and of altered copies of them.
console.log('theme contrast (the danger and info notice tones):');
{
  /** The rules for one palette: [what, holds, detail]. */
  const noticeToneRules = (name, t) => {
    const body = contrastRatio(t.text, t.dangerSurface);
    const glyph = contrastRatio(t.danger, t.dangerSurface);
    const info = contrastRatio(t.text, t.card);
    return [
      [`${name} danger notice body (text on dangerSurface) >= 4.5:1`, body >= 4.5, `${t.text} on ${t.dangerSurface}: ${body.toFixed(2)}:1`],
      [`${name} danger notice glyph (danger on dangerSurface) >= 3:1`, glyph >= 3, `${t.danger} on ${t.dangerSurface}: ${glyph.toFixed(2)}:1`],
      [`${name} info notice body (text on card) >= 4.5:1`, info >= 4.5, `${t.text} on ${t.card}: ${info.toFixed(2)}:1`],
    ];
  };
  for (const [name, t] of [['light', lightTheme], ['dark', darkTheme]]) {
    for (const [what, holds, detail] of noticeToneRules(name, t)) check(what, holds, detail);
  }
  // A mutant is caught only when the rule it names (by the start of its words) fails.
  const caught = (t, rule) => noticeToneRules('altered', t).some(([what, holds]) => what.startsWith(`altered ${rule}`) && !holds);
  check('…mutant caught: a dark danger surface light enough to bring the danger notice body below 4.5:1 (#c06868, about 3.33:1)',
    caught({ ...darkTheme, dangerSurface: '#c06868' }, 'danger notice body'));
  check('…mutant caught: a light danger colour too pale for the glyph on the danger surface (#f4a0a0, about 1.77:1)',
    caught({ ...lightTheme, danger: '#f4a0a0' }, 'danger notice glyph'));
  check('…mutant caught: the light text colour as pale as the dark palette\'s muted text, on a white card (#9aa3b0, about 2.55:1)',
    caught({ ...lightTheme, text: '#9aa3b0' }, 'info notice body'));
}

// The TESTNET badges and network lines take their colours from the theme
// (no hard-coded orange or white) in the screens this check owns. Swap,
// Sessions and the WalletConnect sheet are tracked separately.
console.log('theme tokens in screens (phase 12 item 4):');
{
  const { readFileSync } = await import('node:fs');
  const files = [
    '../src/screens/PasskeyScreen.tsx',
    '../src/screens/UpgradeAccountScreen.tsx',
    '../src/components/RecoveryViews.tsx',
    '../src/screens/GuardiansScreen.tsx',
    '../src/screens/RecoverAccountScreen.tsx',
    '../src/screens/ApproveRecoveryScreen.tsx',
    '../src/screens/OwnerRotationScreen.tsx',
    '../src/screens/NftsScreen.tsx',
    '../src/screens/ActivityScreen.tsx',
    '../src/screens/ApprovalsScreen.tsx',
  ];
  for (const f of files) {
    const src = readFileSync(new globalThis.URL(f, import.meta.url), 'utf8');
    check(`${f.split('/').pop()}: no hard-coded TESTNET orange`, !/#e07800|#a85a00/i.test(src));
  }
  // Phase 12 rehearsal finding 6: the app-wide TESTNET banner in App.tsx was
  // still white on #e07800 (2.3:1 in dark mode).
  {
    const app = readFileSync(new globalThis.URL('../App.tsx', import.meta.url), 'utf8');
    const banner = app.slice(app.indexOf('function TestnetBanner'), app.indexOf('function Root'));
    check('App.tsx TESTNET banner: no hard-coded orange or white anywhere in the file',
      !/#e07800|#a85a00/i.test(app) && !/'#ffffff'|'#fff'|'white'/i.test(app));
    check('App.tsx TESTNET banner: background theme.testnetFill, text theme.onTestnetFill',
      /backgroundColor: theme\.testnetFill/.test(banner) && /color: theme\.onTestnetFill/.test(banner) && /const theme = useTheme\(\);/.test(banner));
    // The Settings gear's touch target is at least 48 by 48 dp (Android's
    // minimum), with its glyph centred; hitSlop stays as it was.
    const gearOk = (src) => {
      const at = src.indexOf("accessibilityLabel={tx('Settings')}");
      const end = at < 0 ? -1 : src.indexOf('<Text', at);
      // The gear's props: from its name to the glyph's Text inside it.
      const tag = end < 0 ? '' : src.slice(at, end);
      const style = /\n  gear: \{ ([^}]*) \},/.exec(src)?.[1] ?? '';
      const size = (k) => Number(new RegExp(`\\b${k}: (\\d+)`).exec(style)?.[1] ?? 0);
      return tag.includes('style={styles.gear}') && tag.includes('hitSlop={8}') && size('minWidth') >= 48 && size('minHeight') >= 48 &&
        style.includes("alignItems: 'center'") && style.includes("justifyContent: 'center'");
    };
    check('App.tsx Settings gear: a touch target of at least 48 by 48 dp, the glyph centred, hitSlop 8 kept', gearOk(app));
    check('…mutant caught: the gear without its style (back to the glyph\'s size)', !gearOk(app.replace('                    style={styles.gear}\n', '')));
    check('…mutant caught: the gear 44 dp high', !gearOk(app.replace('gear: { minWidth: 48, minHeight: 48,', 'gear: { minWidth: 48, minHeight: 44,')));
  }
  // The three screens draw the shared badge (src/ui/NetworkBadge.tsx), which
  // holds the colours, so the colours are read there and each screen is held
  // to drawing that badge.
  const badgeColours = (src) => /backgroundColor: theme\.testnetFill, borderColor: theme\.testnetFill/.test(src) && /color: theme\.onTestnetFill/.test(src);
  const sharedBadge = readFileSync(new globalThis.URL('../src/ui/NetworkBadge.tsx', import.meta.url), 'utf8');
  check('src/ui/NetworkBadge.tsx (the shared badge): TESTNET badge uses testnetFill / onTestnetFill', badgeColours(sharedBadge));
  check('…mutant caught: the shared badge with the old hard-coded orange',
    !badgeColours(sharedBadge.replace('backgroundColor: theme.testnetFill, borderColor: theme.testnetFill', "backgroundColor: '#e07800', borderColor: '#e07800'")));
  const drawsSharedBadge = (src) => /^import \{ NetworkBadge \} from '\.\.\/ui\/NetworkBadge';$/m.test(src) && /<NetworkBadge look=\{/.test(src) && !/function NetworkBadge\(/.test(src);
  for (const f of ['../src/screens/PasskeyScreen.tsx', '../src/screens/UpgradeAccountScreen.tsx', '../src/components/RecoveryViews.tsx']) {
    const src = readFileSync(new globalThis.URL(f, import.meta.url), 'utf8');
    check(`${f.split('/').pop()}: TESTNET badge is the shared NetworkBadge (its colours above)`, drawsSharedBadge(src));
  }
  check('…mutant caught: a screen with a badge of its own again instead of the shared one',
    !drawsSharedBadge(readFileSync(new globalThis.URL('../src/screens/PasskeyScreen.tsx', import.meta.url), 'utf8')
      .replace("import { NetworkBadge } from '../ui/NetworkBadge';\n", '')
      .replace('function Row(', 'function NetworkBadge({ label }: { label: string }) {\n  return <Text>{label}</Text>;\n}\n\nfunction Row(')));
}


// Phase 14 item 3: the third test profile, Arbitrum Sepolia (eip155:421614),
// an Arbitrum Nitro rollup whose layer-1 cost is folded into gas (not an
// OP-stack chain), and the rule that nothing assumes a number of test
// networks.
console.log('\n== Arbitrum Sepolia profile (third test network) ==');
{
  const A = EVM_ARBITRUM_SEPOLIA;
  check('Arbitrum Sepolia: CAIP-2 eip155:421614, chain id 421614', A.caip2 === 'eip155:421614' && A.chainIdDecimal === '421614');
  check('Arbitrum Sepolia: label, testnet flag, test ETH, Arbiscan', A.label === 'Arbitrum Sepolia' && A.testnet === true && A.displaySymbol === 'test ETH' && A.explorerTxBase === 'https://sepolia.arbiscan.io/tx/');
  check('Arbitrum Sepolia: the three verified keyless RPC candidates, publicnode first',
    A.defaultRpcUrls.join() === 'https://arbitrum-sepolia-rpc.publicnode.com,https://sepolia-rollup.arbitrum.io/rpc,https://arb-sepolia-testnet.api.pocket.network' &&
      A.defaultRpcUrl === A.defaultRpcUrls[0] && A.defaultRpcUrls.every((u) => u.startsWith('https://')));
  check('Arbitrum Sepolia: the send-only sequencer URL is not a candidate', !A.defaultRpcUrls.some((u) => u.includes('sequencer')));
  check('Arbitrum Sepolia: NOT an OP-stack chain (no L1-data-fee oracle path); L1 cost is in the gas', A.l1DataFee === false && A.l1CostInGas === true &&
    !EVM_BASE_SEPOLIA.l1CostInGas && !EVM_SEPOLIA.l1CostInGas && !EVM_MAINNET.l1CostInGas);
  check('Arbitrum Sepolia: Kernel v3.3 verified, no SimpleAccount pre-fill, no swaps', A.kernelV33Verified === true && A.aaPrefill === null && A.swapsOffered === false);
  check('Arbitrum Sepolia: banner and mode wording', A.bannerText === 'TESTNET — Arbitrum Sepolia test mode is on. Amounts are test ETH, not real funds.' && A.modeLabel === 'Arbitrum Sepolia test mode');
  check('Arbitrum Sepolia: listed third; evmProfileFor / evmProfileByCaip2 / isTestProfileId know it; Arbitrum One does not exist here',
    EVM_TEST_PROFILES[2] === A && evmProfileFor('eip155:421614') === A && evmProfileByCaip2('eip155:421614') === A && isTestProfileId('eip155:421614') &&
      evmProfileByCaip2('eip155:42161') === undefined && !isTestProfileId('eip155:42161'));
  const row = networkDefaultFor('eip155:421614');
  check('its network row is derived from the profile (no hand-written list to forget)', row?.chainId === A.caip2 && row.defaultUrls === A.defaultRpcUrls && row.symbol === 'test ETH' && row.kind === 'evm-jsonrpc' &&
    row.note === 'Arbitrum Sepolia test network — balances and sends here are test ETH, not real funds.');
  check('TEST_EVM_NETWORKS follows EVM_TEST_PROFILES one to one; the older rows are unchanged',
    TEST_EVM_NETWORKS.map((n) => n.chainId).join() === EVM_TEST_PROFILES.map((p) => p.caip2).join() && TEST_EVM_NETWORKS[0] === SEPOLIA_NETWORK && TEST_EVM_NETWORKS[1] === BASE_SEPOLIA_NETWORK);
  const arbMode = resolveActiveNetworks('eip155:421614');
  check('Arbitrum Sepolia mode: the EVM slot (eip155:1) serves eip155:421614; other chains unchanged',
    arbMode.find((e) => e.slot === 'eip155:1')?.network === row && arbMode.filter((e) => e.slot !== 'eip155:1').every((e) => e.network === resolveActiveNetworks(null).find((m) => m.slot === e.slot).network));
  const store = memoryStore();
  let p = await savePrefs({ testNetwork: 'eip155:421614' }, store);
  check('choosing Arbitrum Sepolia persists and sets the test flag', p.testNetwork === 'eip155:421614' && p.sepolia === true && JSON.parse(await store.getItem('shiba-wallet.prefs.v1')).testNetwork === 'eip155:421614');
  p = await loadPrefs(store);
  check('…and reads back', p.testNetwork === 'eip155:421614');
  check('the Settings note for Arbitrum says the L1 cost is inside the gas estimate and names the swap limit',
    l1CostInGasNote(A) === 'Arbitrum Sepolia is a layer-2 network that charges for publishing its data on Ethereum as extra gas, not as a separate fee: the network’s own gas estimate already includes it, so the max network fee on the confirm screen covers the whole cost, and Max leaves exactly that. The estimate can move with Ethereum’s fees; if it rises before the transaction is included, the network refuses it and nothing is charged. Swaps are not offered here (0x does not support Arbitrum Sepolia).');

  // The EOA quote and Max on Arbitrum: gas × max fee from eth_estimateGas (which includes the L1 part), no oracle call.
  scenario = { chainId: '0x66eee' };
  oracleCalls = 0;
  const q = await prepareEvmSend(URL, FROM, TO, 1000n, undefined, A.caip2);
  check('Arbitrum Sepolia-mode quote accepts an Arbitrum Sepolia node', q.chainId === 421614n);
  check('…makes NO GasPriceOracle call and adds no L1 data fee: fee = estimated gas × max fee', oracleCalls === 0 && q.opStack === undefined && q.fee === 21000n * 3n * GWEI);
  const max = await maxEvmSend(URL, FROM, TO);
  check('Max (chain from the node) = balance − estimated gas × max fee, no oracle call', max === 10n ** 18n - 21000n * 3n * GWEI && oracleCalls === 0, `${max}`);
  await checkRejects('Arbitrum Sepolia-mode quote refuses a Base Sepolia node', async () => {
    scenario = { chainId: '0x14a34' };
    return prepareEvmSend(URL, FROM, TO, 1000n, undefined, A.caip2);
  }, /chain id 84532, expected 421614/);
  scenario = { chainId: '0x66eee' };
  await checkRejects('Base Sepolia-mode quote refuses an Arbitrum Sepolia node', () => prepareEvmSend(URL, FROM, TO, 1000n, undefined, EVM_BASE_SEPOLIA.caip2), /chain id 421614, expected 84532/);
  const sent = await sendEvm(URL, signer, q, A.explorerTxBase);
  check('sendEvm on Arbitrum Sepolia links to sepolia.arbiscan.io', sent.explorerUrl === `https://sepolia.arbiscan.io/tx/${sent.txid}`);
  scenario = { chainId: '0x1' };

  // WalletConnect names it from the profile table.
  check('WalletConnect: describeChain names Arbitrum Sepolia; requests for it are accepted only in its mode',
    describeChain('eip155:421614') === 'Arbitrum Sepolia (test network)' &&
      parseWcRequest(signEvent('eip155:421614'), WALLET, 'eip155:421614').kind === 'personal_sign' &&
      (() => { try { parseWcRequest(signEvent('eip155:421614'), WALLET, EVM_BASE_SEPOLIA.caip2); return false; } catch (e) { return e instanceof WcRequestRejection; } })());
  check('WalletConnect: mode-mismatch sentence for an Arbitrum Sepolia dApp in mainnet mode',
    modeMismatchMessage('eip155:421614', 'eip155:1', 'connect') ===
      'This dApp asked for Arbitrum Sepolia (test network); the wallet is in mainnet mode. Turn on Arbitrum Sepolia test mode in Settings → Developer to connect.',
    modeMismatchMessage('eip155:421614', 'eip155:1', 'connect'));

  // No source in the owned files assumes how many test networks exist.
  const { readFileSync: readFs } = await import('node:fs');
  const read = (rel) => readFs(new globalThis.URL(rel, import.meta.url), 'utf8');
  const settings = readScreen(appSource, 'Settings', 'ScrollView');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings → Developer text is built from the profiles (no hand-written network list)',
    // Phase 23 item 8 (fourth pass): the builder moved to custom-networks.ts
    // (developerTestNetworkHint, through the string table); Settings renders it.
    settings.includes('{developerTestNetworkHint()}') && !settings.includes('Sepolia (chain id 11155111) or Base Sepolia') && !settings.includes('between\n          the two test networks') &&
      !read('../src/wallet/custom-networks.ts').includes('Sepolia (chain id 11155111) or Base Sepolia'));
  check('readiness hints are built from the profiles', !read('../src/config/readiness.ts').includes("'Turn on a test network (Ethereum Sepolia or Base Sepolia)"));
}

// Phase 18 item 1: the fourth and fifth test profiles, Hoodi (eip155:560048,
// a layer 1 network with NO Kernel v3.3 deployment) and OP Sepolia
// (eip155:11155420, OP-stack, Kernel verified on-chain), and the testnet
// smoke scripts' offline refusals for the chains where they cannot run.
console.log('\n== Hoodi and OP Sepolia profiles (phase 18) ==');
{
  const H = EVM_HOODI;
  const O = EVM_OP_SEPOLIA;
  check('Hoodi: CAIP-2 eip155:560048, chain id 560048, label, test ETH', H.caip2 === 'eip155:560048' && H.chainIdDecimal === '560048' && H.label === 'Hoodi' && H.testnet === true && H.displaySymbol === 'test ETH');
  check('Hoodi: the verified keyless RPC candidates in order (publicnode, ethPandaOps, 0xRPC)',
    H.defaultRpcUrls.join() === 'https://ethereum-hoodi-rpc.publicnode.com,https://rpc.hoodi.ethpandaops.io,https://0xrpc.io/hoodi' &&
      H.defaultRpcUrl === H.defaultRpcUrls[0] && H.defaultRpcUrls.every((u) => u.startsWith('https://')));
  check('Hoodi: the rejected 1RPC endpoint is not a candidate', !H.defaultRpcUrls.some((u) => u.includes('1rpc.io')));
  check('Hoodi: explorer hoodi.etherscan.io/tx/', H.explorerTxBase === 'https://hoodi.etherscan.io/tx/');
  check('Hoodi: NO Kernel v3.3 (kernelV33Verified false), no SimpleAccount pre-fill, no swaps', H.kernelV33Verified === false && H.aaPrefill === null && H.swapsOffered === false);
  check('Hoodi: a layer 1 network (no L1 data fee, no L1 cost in gas)', H.l1DataFee === false && H.l1CostInGas === false);
  check('Hoodi: banner and mode wording', H.bannerText === 'TESTNET — Hoodi test mode is on. Amounts are test ETH, not real funds.' && H.modeLabel === 'Hoodi test mode');
  check('OP Sepolia: CAIP-2 eip155:11155420, chain id 11155420, label, test ETH', O.caip2 === 'eip155:11155420' && O.chainIdDecimal === '11155420' && O.label === 'OP Sepolia' && O.testnet === true && O.displaySymbol === 'test ETH');
  check('OP Sepolia: the verified keyless RPC candidates in order (publicnode, sepolia.optimism.io, Pocket)',
    O.defaultRpcUrls.join() === 'https://optimism-sepolia-rpc.publicnode.com,https://sepolia.optimism.io,https://op-sepolia-testnet.api.pocket.network' &&
      O.defaultRpcUrl === O.defaultRpcUrls[0]);
  check('OP Sepolia: the rejected dRPC and BlockReq endpoints are not candidates', !O.defaultRpcUrls.some((u) => u.includes('drpc.org') || u.includes('blockreq')));
  check('OP Sepolia: explorer sepolia-optimism.etherscan.io/tx/ (the registry’s EIP-3091 explorer)', O.explorerTxBase === 'https://sepolia-optimism.etherscan.io/tx/');
  check('OP Sepolia: OP-stack (L1 data fee, not L1 cost in gas)', O.l1DataFee === true && O.l1CostInGas === false);
  check('OP Sepolia: Kernel v3.3 verified, no SimpleAccount pre-fill, no swaps', O.kernelV33Verified === true && O.aaPrefill === null && O.swapsOffered === false);
  check('OP Sepolia: banner and mode wording', O.bannerText === 'TESTNET — OP Sepolia test mode is on. Amounts are test ETH, not real funds.' && O.modeLabel === 'OP Sepolia test mode');
  check('both listed after Arbitrum Sepolia (Hoodi fourth, OP Sepolia fifth); evmProfileFor / evmProfileByCaip2 / isTestProfileId know them',
    EVM_TEST_PROFILES[3] === H && EVM_TEST_PROFILES[4] === O &&
      evmProfileFor('eip155:560048') === H && evmProfileFor('eip155:11155420') === O &&
      evmProfileByCaip2('eip155:560048') === H && evmProfileByCaip2('eip155:11155420') === O &&
      isTestProfileId('eip155:560048') && isTestProfileId('eip155:11155420') &&
      evmProfileByCaip2('eip155:10') === undefined && !isTestProfileId('eip155:10') && !isTestProfileId('eip155:17000'));
  for (const P of [H, O]) {
    const row = networkDefaultFor(P.caip2);
    check(`${P.label}: its network row is derived from the profile`, row?.chainId === P.caip2 && row.defaultUrls === P.defaultRpcUrls && row.symbol === 'test ETH' &&
      row.kind === 'evm-jsonrpc' && row.decimals === 18 && row.note === `${P.label} test network — balances and sends here are test ETH, not real funds.`);
    const mode = resolveActiveNetworks(P.caip2);
    check(`${P.label} mode: the EVM slot (eip155:1) serves ${P.caip2}; other chains unchanged`,
      mode.find((e) => e.slot === 'eip155:1')?.network === row && mode.filter((e) => e.slot !== 'eip155:1').every((e) => e.network === resolveActiveNetworks(null).find((m) => m.slot === e.slot).network));
    const store = memoryStore();
    let p = await savePrefs({ testNetwork: P.caip2 }, store);
    check(`choosing ${P.label} persists (prefs.testNetwork accepts it) and sets the test flag`, p.testNetwork === P.caip2 && p.sepolia === true && JSON.parse(await store.getItem('shiba-wallet.prefs.v1')).testNetwork === P.caip2);
    p = await loadPrefs(store);
    check(`…and reads back as ${P.label}`, p.testNetwork === P.caip2 && evmProfileFor(p.testNetwork) === P);
  }
  check('TEST_EVM_NETWORKS still follows EVM_TEST_PROFILES one to one', TEST_EVM_NETWORKS.map((n) => n.chainId).join() === EVM_TEST_PROFILES.map((p) => p.caip2).join());

  // Send flow: Hoodi has no oracle; OP Sepolia asks it (check-base.mjs pins the math).
  scenario = { chainId: '0x88bb0' };
  oracleCalls = 0;
  const hq = await prepareEvmSend(URL, FROM, TO, 1000n, undefined, H.caip2);
  check('Hoodi-mode quote: chain 560048, no oracle call, fee = gas × max fee', hq.chainId === 560048n && oracleCalls === 0 && hq.opStack === undefined && hq.fee === 21000n * 3n * GWEI);
  await checkRejects('Hoodi-mode quote refuses a Sepolia node', async () => {
    scenario = { chainId: '0xaa36a7' };
    return prepareEvmSend(URL, FROM, TO, 1000n, undefined, H.caip2);
  }, /chain id 11155111, expected 560048 \(Hoodi\)/);
  scenario = { chainId: '0xaa37dc' };
  oracleCalls = 0;
  const oq = await prepareEvmSend(URL, FROM, TO, 1000n, undefined, O.caip2);
  check('OP Sepolia-mode quote: chain 11155420, asks the GasPriceOracle, adds the reserve (1000 + 50%)',
    oq.chainId === 11155420n && oracleCalls === 2 && oq.opStack?.l1DataFee === 1500n && oq.fee === 21000n * 3n * GWEI + 1500n);
  await checkRejects('OP Sepolia-mode quote refuses a Base Sepolia node', async () => {
    scenario = { chainId: '0x14a34' };
    return prepareEvmSend(URL, FROM, TO, 1000n, undefined, O.caip2);
  }, /chain id 84532, expected 11155420 \(OP Sepolia\)/);
  scenario = { chainId: '0x1' };

  // WalletConnect names both from the profile table.
  check('WalletConnect: describeChain and the mode-mismatch sentence for both',
    describeChain('eip155:560048') === 'Hoodi (test network)' && describeChain('eip155:11155420') === 'OP Sepolia (test network)' &&
      modeMismatchMessage('eip155:560048', 'eip155:1', 'connect') ===
        'This dApp asked for Hoodi (test network); the wallet is in mainnet mode. Turn on Hoodi test mode in Settings → Developer to connect.' &&
      modeMismatchMessage('eip155:11155420', 'eip155:84532', 'use this connection') ===
        'This dApp asked for OP Sepolia (test network); the wallet is in Base Sepolia test mode. Turn on OP Sepolia test mode in Settings → Developer to use this connection.');
  check('WalletConnect: requests for Hoodi / OP Sepolia are accepted only in their own mode',
    parseWcRequest(signEvent('eip155:560048'), WALLET, 'eip155:560048').kind === 'personal_sign' &&
      parseWcRequest(signEvent('eip155:11155420'), WALLET, 'eip155:11155420').kind === 'personal_sign' &&
      (() => { try { parseWcRequest(signEvent('eip155:11155420'), WALLET, 'eip155:560048'); return false; } catch (e) { return e instanceof WcRequestRejection; } })());

  // The Kernel pre-fill and the multisig link follow kernelV33Verified.
  const { aaKernelPrefillFor, KERNEL_PREFILL } = await import('../src/wallet/aa.ts');
  const { upgradeActionsOffered } = await import('../src/wallet/delegation.ts');
  check('Kernel pre-fill: none on Hoodi, the pinned factory on OP Sepolia', aaKernelPrefillFor('eip155:560048') === null && aaKernelPrefillFor('eip155:11155420') === KERNEL_PREFILL.factory);
  check('Multisig link: hidden on Hoodi (no verified Kernel), offered on OP Sepolia', !multisigNetworkVerified(H) && multisigNetworkVerified(O));
  check('EIP-7702 upgrade: not offered on Hoodi before or after the delegate read finds no code; offered on OP Sepolia',
    !upgradeActionsOffered({ kernelV33Verified: H.kernelV33Verified, delegateDeployed: undefined }) &&
      !upgradeActionsOffered({ kernelV33Verified: H.kernelV33Verified, delegateDeployed: false }) &&
      upgradeActionsOffered({ kernelV33Verified: O.kernelV33Verified, delegateDeployed: undefined }));

  // The testnet smoke scripts refuse Hoodi (and token-gas refuses OP Sepolia) before any network request.
  const { spawnSync } = await import('node:child_process');
  const repo = new globalThis.URL('../../', import.meta.url).pathname;
  const run = (script, env) => spawnSync(process.execPath, [`scripts/testnet/${script}`], {
    cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000, // inherits the CI offline guard
  });
  const ks = run('kernel-smoke.mjs', { CHAIN_ID: '560048', KERNEL_SMOKE_DRY_RUN: '1' });
  check('kernel-smoke: CHAIN_ID=560048 (dry run) refuses plainly, exit 2, before any request',
    ks.status === 2 && ks.stderr.trim() ===
      'Kernel v3.3 is not deployed on Hoodi: the KernelFactory 0x2577507b78c2008Ff367261CB6285d44ba5eF2E9 and the Kernel implementation ' +
        '0xd6CEDDe84be40893d153Be9d467CD6aD37875b28 have no code there (read 2026-10-11 UTC; app/src/config/evm-chain.ts EVM_HOODI), so no ' +
        'Kernel account can be deployed and this smoke cannot run on chain 560048. Nothing was read, signed or sent.' && ks.stdout === '',
    `${ks.status} ${ks.stderr}`);
  const tgH = run('token-gas-smoke.mjs', { CHAIN_ID: '560048' });
  const tgO = run('token-gas-smoke.mjs', { CHAIN_ID: '11155420' });
  check('token-gas-smoke: Hoodi and OP Sepolia refused plainly, exit 2, before any request',
    tgH.status === 2 && tgH.stderr.startsWith('Hoodi: Kernel v3.3 is not deployed there') && tgH.stderr.includes('Nothing was read, signed or sent.') &&
      tgO.status === 2 && tgO.stderr.startsWith('OP Sepolia: Circle documents its EntryPoint v0.7 paymaster for Arbitrum Sepolia and Base Sepolia only') &&
      tgO.stderr.includes('Nothing was read, signed or sent.'),
    `${tgH.status} ${tgH.stderr} | ${tgO.status} ${tgO.stderr}`);
  const { readFileSync: readSrc } = await import('node:fs');
  const ksSrc = readSrc(new globalThis.URL('../../scripts/testnet/kernel-smoke.mjs', import.meta.url), 'utf8');
  const fundSrc = readSrc(new globalThis.URL('../../scripts/testnet/fund.mjs', import.meta.url), 'utf8');
  check('kernel-smoke CHAINS: OP Sepolia uses the profile’s first candidate; fund.mjs allows both test chains',
    ksSrc.includes(`'11155420': { name: 'OP Sepolia', rpc: '${O.defaultRpcUrls[0]}' }`) && ksSrc.includes(`rpc: '${H.defaultRpcUrls[0]}'`) &&
      fundSrc.includes('const ALLOWED_TEST_CHAINS = [11155111n, 84532n, 421614n, 560048n, 11155420n];'));
}

// ---------------------------------------------------------------------------
// Phase 14 emulator pass: the lock screen hides the screens from screen
// readers (finding 6), and copy built from the profile table (finding 7).
// ---------------------------------------------------------------------------
{
  const { readFileSync: readFs } = await import('node:fs');
  const read = (rel) => readFs(new globalThis.URL(rel, import.meta.url), 'utf8');
  console.log('\n# lock screen accessibility (LockGate.tsx, source)');
  // The screens must sit inside ONE always-rendered wrapper whose two
  // documented props hide it while locked: importantForAccessibility
  // "no-hide-descendants" (Android) and accessibilityElementsHidden (iOS).
  // Always rendered, so locking never remounts the screens. Since the
  // in-app browser live pass (a full uiautomator dump, which includes views
  // that are not important for accessibility, still listed the browser bar
  // and the web view's nodes under the lock), the wrapper is ALSO
  // display: 'none' while locked: native INVISIBLE on Android, hidden on
  // iOS, so nothing under the lock is reported at all.
  const lockHidesScreens = (src) =>
    /<View\s+style=\{locked \? styles\.hiddenWhileLocked : styles\.fill\}\s+importantForAccessibility=\{locked \? 'no-hide-descendants' : 'auto'\}\s+accessibilityElementsHidden=\{locked\}\s*>\s*\{children\}\s*<\/View>/.test(src) &&
    /hiddenWhileLocked: \{\s*flex: 1,\s*display: 'none',\s*\}/.test(src) &&
    (src.match(/\{children\}/g) ?? []).length === 1 &&
    !/locked \?\s*\(?\s*<View[^>]*>\s*\{children\}/.test(src);
  const lockSrc = read('../src/components/LockGate.tsx');
  check('LockGate: the screens are hidden from accessibility while locked, on Android and iOS, without unmounting', lockHidesScreens(lockSrc));
  const noAndroid = lockSrc.replace("importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}", '');
  const noIos = lockSrc.replace('accessibilityElementsHidden={locked}', '');
  const remounting = lockSrc.replace(/<View\s+style=\{locked \? styles\.hiddenWhileLocked : styles\.fill\}\s+importantForAccessibility[\s\S]*?\{children\}\s*<\/View>/, "{locked ? <View importantForAccessibility='no-hide-descendants' accessibilityElementsHidden>{children}</View> : children}");
  const noDisplayNone = lockSrc.replace('style={locked ? styles.hiddenWhileLocked : styles.fill}', 'style={styles.fill}');
  check('mutation: dropping the Android prop is caught', noAndroid !== lockSrc && !lockHidesScreens(noAndroid));
  check('mutation: dropping the iOS prop is caught', noIos !== lockSrc && !lockHidesScreens(noIos));
  check('mutation: wrapping only while locked (remounts the screens) is caught', remounting !== lockSrc && !lockHidesScreens(remounting));
  check('mutation: dropping the display: none while locked is caught', noDisplayNone !== lockSrc && !lockHidesScreens(noDisplayNone));
  check('LockGate: the lock overlay itself stays outside the hidden wrapper',
    lockSrc.indexOf('{children}') < lockSrc.indexOf('Shiba Wallet is locked') &&
      /\{children\}\s*<\/View>\s*\{locked \? \(/.test(lockSrc));

  console.log('\n# copy built from the profile table');
  const { testNetworkLabelsOr } = await import('../src/wallet/walletconnect.ts');
  // Slice p29-P: Settings joins the names through its own screen-only joiner (the "or" through the string table);
  // walletconnect.ts testNetworkLabelsOr stays English for the dApp. In English the two are the same text.
  const { testNetworkLabelsShown } = await import('../src/wallet/custom-networks.ts');
  const { EVM_MAINNET: MAIN } = await import('../src/config/evm-chain.ts');
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings WalletConnect blurb names every profile (built from the table)',
    // Phase 23 item 8: the sentence comes from the string table, its English unchanged.
    settingsSrc.includes("t('settings.wc.intro', { mainnet: EVM_MAINNET.label, testNetworks: testNetworkLabelsShown() })") &&
      EN_TABLE['settings.wc.intro'] === 'Lets external dApps connect to this wallet on the active EVM chain ({mainnet} mainnet, or {testNetworks} while test mode is on).' &&
      !settingsSrc.includes('(Ethereum mainnet, or Sepolia while test mode is on)') &&
      testNetworkLabelsShown() === testNetworkLabelsOr() &&
      `${MAIN.label} mainnet, or ${testNetworkLabelsShown()} while test mode is on` ===
        'Ethereum mainnet, or Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi or OP Sepolia while test mode is on');
  check('Settings Backup text: no "every account in the list above" claim while watch-only addresses or multisigs are listed',
    settingsSrc.includes("{!keylessListed\n              ? tx('One recovery phrase backs up ALL of your accounts") &&
      settingsSrc.includes('const keylessListed = watchOnlyAccounts.length > 0 || multisigAccounts.length > 0;') &&
      settingsSrc.includes('that this wallet holds a key for') &&
      settingsSrc.includes('Watch-only addresses have no key in this wallet, so the recovery phrase does not back them up'));
  // Phase 16 browser re-check finding: the Settings button that opens the
  // Connections screen read "Open connections" while the screen is titled
  // "Connected apps"; the label now equals the title.
  const connSrc = read('../src/screens/ConnectionsScreen.tsx');
  const connectedTitle = /export const CONNECTIONS_SCREEN_TITLE = '([^']+)';/.exec(connSrc)?.[1];
  const buttonToConnections = /<Button\s+title="([^"]+)"\s+variant="secondary"\s+onPress=\{\(\) => navigation\.navigate\('Connections'\)\}\s*\/>/.exec(settingsSrc)?.[1];
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings: the button that opens the Connections screen carries the screen\'s title ("Connected apps")',
    connectedTitle === 'Connected apps' && buttonToConnections === connectedTitle && !settingsSrc.includes('Open connections'),
    `${buttonToConnections} vs ${connectedTitle}`);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings Apps blurb names that button by its new label',
    settingsSrc.replace(/\s+/g, ' ').includes('(open it with the &quot;Connected apps&quot; button in the WalletConnect section above, or with &quot;Manage connections&quot; in Apps)'));
  const sendSrc = partsText(appSource, screenParts(appSource, 'Send'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Send: the recipient placeholder offers ENS names only where the profile looks them up',
    sendSrc.includes('const namesOffered = route.params.chainId === EVM_CHAIN_ID && nameRegistry.ok;') &&
      sendSrc.includes('placeholder={localize(sendRecipientPlaceholder({ namesOffered, ethereum: Boolean(token || nftMode), symbol: account.symbol }))}') &&
      !/'Ethereum address or ENS name'|address or ENS name`/.test(sendSrc));
  const { ensRegistryFor, sendRecipientPlaceholder } = await import('../src/wallet/ens-names.ts');
  // Pass p20c finding 19: "ETH address or ENS name" was cut to "ETH address
  // or ENS ı" at phone width; the placeholder is now short enough for one
  // line beside the Scan and Contacts buttons and the long text is a hint
  // line under the row (and the field's accessibility hint).
  check('Send: the recipient placeholders are short (at most 19 characters) and name ENS only where names are offered (exact)',
    sendRecipientPlaceholder({ namesOffered: true, ethereum: false, symbol: 'ETH' }) === '0x… or ENS name' &&
      sendRecipientPlaceholder({ namesOffered: false, ethereum: true, symbol: 'ETH' }) === 'Ethereum address' &&
      sendRecipientPlaceholder({ namesOffered: false, ethereum: false, symbol: 'ETH' }) === 'ETH address' &&
      ['0x… or ENS name', 'Ethereum address', 'ETH address'].every((t) => t.length <= 19));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('Send: the long text is the hint line under the recipient row, shown only where names are offered (exact)',
    EN_TABLE['send.recipient.namesHint'] === 'Enter an Ethereum address (0x…) or an ENS name such as nick.eth.' &&
      /\{namesOffered \? \(\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\{t\('send\.recipient\.namesHint'\)\}<\/Text>\s*\) : null\}/.test(sendSrc) &&
      sendSrc.includes("namesOffered ? t('send.recipient.namesHint') : undefined,"));
  check('…which is false on Base Sepolia, Arbitrum Sepolia, Hoodi and OP Sepolia (no ENS contracts there), true on mainnet and Sepolia',
    EVM_PROFILES.map((p) => `${p.caip2}=${ensRegistryFor(p).ok}`).join(',') ===
      'eip155:1=true,eip155:11155111=true,eip155:84532=false,eip155:421614=false,eip155:560048=false,eip155:11155420=false');
  const homeSrc = read('../src/screens/HomeScreen.tsx');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home: the EVM row is titled with the active profile’s label; other rows keep their own names',
    homeSrc.includes('const title = isEvm ? evmChain.label : item.name;') &&
      homeSrc.includes('<Text style={[styles.chainName, { color: theme.text }]}>{title}</Text>') &&
      !homeSrc.includes('{item.name}</Text>'));
}

// Phase 18 emulator finding 7: the Developer hint said the smart-account
// path runs on every test network, Hoodi included (no Kernel v3.3 there).
// Phase 23 item 8 (fourth pass): the builder moved from a SettingsScreen.tsx
// constant to custom-networks.ts developerTestNetworkHint(profiles), built
// at render time through the string table; it is called here with the real
// profile table and with a changed one.
console.log('\n# Developer hint: the smart-account clause follows kernelV33Verified');
{
  const { readFileSync: readFs } = await import('node:fs');
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  const { developerTestNetworkHint } = await import('../src/wallet/custom-networks.ts');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the hint builder is custom-networks.ts developerTestNetworkHint, and SettingsScreen.tsx renders it and keeps no copy of the builder',
    typeof developerTestNetworkHint === 'function' && settingsSrc.includes('{developerTestNetworkHint()}') &&
      !settingsSrc.includes('const DEVELOPER_TEST_NETWORK_HINT') && !/function listJoin\(/.test(settingsSrc));
  const hintFor = (profiles) => developerTestNetworkHint(profiles);
  const hint = hintFor(EVM_TEST_PROFILES);
  const clause = /as does the smart-account path on ([^(]+) \(the test networks where the Kernel v3\.3 contracts were verified\)/.exec(hint);
  check('the clause names exactly the Kernel-verified test networks (exact)',
    clause?.[1] === 'Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia and OP Sepolia', clause?.[1] ?? hint);
  check('Hoodi is NOT named in the smart-account clause', clause !== null && !clause[0].includes('Hoodi'));
  check('…while the hint still lists Hoodi among the test networks (chain id 560048)', hint.includes('Hoodi (chain id 560048)'));
  check('the old "WalletConnect and the smart-account path all run against the chosen network" is gone',
    !hint.includes('the smart-account path all run') && hint.includes('balances, sends and WalletConnect run against the chosen network'));
  // Table-driven: a profile table where Hoodi had Kernel v3.3 would name it.
  const flipped = EVM_TEST_PROFILES.map((p) => (p.caip2 === 'eip155:560048' ? { ...p, kernelV33Verified: true } : p));
  const flippedClause = /smart-account path on ([^(]+) \(/.exec(hintFor(flipped))?.[1] ?? '';
  check('mutation: with Hoodi marked Kernel-verified the clause would name it (the clause is built from the table)',
    flippedClause.includes('Hoodi'), flippedClause);
}

// ---------------------------------------------------------------------------
// Pass p20c (TalkBack and dark mode, 2026-10-14): the app-wide patterns.
// Every rule below is a scan over app/src (comments removed) with an empty
// allow-list, plus an in-suite mutant showing the scan catches the old shape.
// ---------------------------------------------------------------------------
console.log('\n# pass p20c: app-wide accessibility and dark-mode patterns');
{
  const { readFileSync: readFs, readdirSync, statSync } = await import('node:fs');
  const root = new globalThis.URL('../src/', import.meta.url).pathname;
  const walk = (d) => readdirSync(d).flatMap((f) => {
    const full = `${d}/${f}`;
    return statSync(full).isDirectory() ? walk(full) : /\.tsx$/.test(f) ? [full] : [];
  });
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
  // The Settings screen's parts are read as ONE entry under the route file's
  // name, in the order the screen draws them (readScreen), so the per-file
  // scans below (a stylesheet's uppercase styles, the field() callers) see
  // the screen whole wherever its sections and styles are written. The
  // connected-app approval sheet is read the same way, as ONE entry under its
  // file's name: the file and the files of its folder (wc-sheet-source.mjs).
  const files = [
    ...walk(root.replace(/\/$/, ''))
      .map((f) => ({ f: f.slice(root.length), src: stripComments(readFs(f, 'utf8')) }))
      .filter(({ f }) => !isScreenPart('Settings', `src/${f}`) && !WC_SHEET_FILES.includes(`src/${f}`)),
    { f: 'screens/SettingsScreen.tsx', src: stripComments(readScreen(appSource, 'Settings', 'ScrollView')) },
    { f: 'components/WcApprovalSheet.tsx', src: stripComments(wcSheetText()) },
  ];
  // The opening tag of every <Name …> element (brace depth aware).
  const tags = (src, name) => {
    const out = [];
    const re = new RegExp(`<${name}\\b`, 'g');
    let m;
    while ((m = re.exec(src))) {
      let i = m.index + name.length + 1;
      let depth = 0;
      for (; i < src.length; i++) {
        const c = src[i];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (c === '>' && depth === 0) break;
      }
      out.push(src.slice(m.index, i + 1));
    }
    return out;
  };

  // The looks shared by several screens' text fields (a .ts file, which the
  // walk above leaves out).
  const textFieldLooksSrc = stripComments(readFs(`${root}ui/text-field-looks.ts`, 'utf8'));
  // The shared text field (ui/TextField.tsx) draws a field's label and its
  // input from one field label: the label <Text> spreads `field.label` and
  // draws the children in the muted colour with the look's label style, the
  // <TextInput> spreads `field.input` (held by scripts/check-ui-fields.mjs,
  // prop by prop, with mutants). So a <TextField field={X}> is read here as
  // the pair it draws: a caption tied to X with the look's label style and
  // the children as its text, and an input spreading X.input.
  // The value of a prop of an opening tag: "…", '…' or {…} (brace depth aware).
  const propOf = (tag, name) => {
    const m = new RegExp(`\\s${name}=`).exec(tag);
    if (!m) return null;
    const i = m.index + m[0].length;
    if (tag[i] === '"' || tag[i] === "'") return tag.slice(i, tag.indexOf(tag[i], i + 1) + 1);
    if (tag[i] !== '{') return null;
    let d = 0;
    for (let j = i; j < tag.length; j++) { if (tag[j] === '{') d++; else if (tag[j] === '}' && --d === 0) return tag.slice(i + 1, j).trim(); }
    return null;
  };
  // Every <TextField …>children</TextField> of a source: its opening tag, its
  // field expression, its look and its children (trimmed source text).
  const textFields = (src) => tags(src, 'TextField').map((open) => {
    const at = src.indexOf(open) + open.length;
    const end = src.indexOf('</TextField>', at);
    return { open, field: propOf(open, 'field'), look: propOf(open, 'look'), children: end < 0 ? null : src.slice(at, end).trim() };
  });
  // The label style of a look `look` named in `src`: its own constant, or one
  // another file of the app exports, named as `src` imports its stylesheet
  // (`recoveryLayout as styles`, `confirmStyles as styles`).
  const lookLabelOf = (src, look) => {
    const local = new RegExp(`const ${look}: TextFieldLook = \\{ label: (\\w+)\\.(\\w+),`).exec(src);
    if (local) return `${local[1]}.${local[2]}`;
    for (const other of [...files.map((x) => x.src), textFieldLooksSrc]) {
      const m = new RegExp(`export const ${look}: TextFieldLook = \\{ label: (\\w+)\\.(\\w+),`).exec(other);
      if (!m) continue;
      const alias = new RegExp(`\\b${m[1]} as (\\w+)\\b`).exec(src);
      return `${alias ? alias[1] : m[1]}.${m[2]}`;
    }
    return null;
  };
  // True when `src` draws the caption of field `e` (source text of the field
  // label) with the label style `style` (or any `styles.` entry when null)
  // and `{e.text}` as its text: as a <Text> spreading e.label, or as a
  // TextField given `field={e}`.
  const captionDrawn = (src, e, style = null) => {
    const text = style === null ? `<Text {...${e}.label} style={[styles.` : `<Text {...${e}.label} style={[${style}, { color: theme.textMuted }]}>{${e}.text}</Text>`;
    if (src.includes(text) && src.includes(`{${e}.text}`)) return true;
    return textFields(src).some((x) => x.field === e && x.children === `{${e}.text}` &&
      (style === null ? (lookLabelOf(src, x.look) ?? '').startsWith('styles.') : lookLabelOf(src, x.look) === style));
  };
  // True when `src` gives field `e`'s input to a TextInput (spreading
  // e.input) or to a TextField (field={e}).
  const inputGiven = (src, e) => src.includes(`{...${e}.input}`) || textFields(src).some((x) => x.field === e);
  check('…the reading of the shared text field: a TextField is read as the caption it draws (its look\'s label style, its children) and the input it gives the field to (synthetic file)',
    (() => {
      const sample = "const LOOK: TextFieldLook = { label: styles.hint, input: styles.input, fill: null };\n<TextField look={LOOK} theme={theme} field={f}>\n  {f.text}\n</TextField>";
      return captionDrawn(sample, 'f', 'styles.hint') && captionDrawn(sample, 'f') && inputGiven(sample, 'f') &&
        !captionDrawn(sample, 'f', 'styles.label') && !captionDrawn(sample.replace('{f.text}', '{g.text}'), 'f') && !inputGiven(sample, 'g') &&
        !captionDrawn(sample.replace('field={f}', 'field={g}'), 'f');
    })());

  // (1) Every TextInput is named through ui/field-labels.tsx: useFieldLabels
  // (".input}", which also ties it to its visible label with
  // accessibilityLabelledBy on Android) or fieldA11y (no visible label).
  // A bare accessibilityLabel on a TextInput is refused: TalkBack read the
  // placeholder or value instead of it (finding 1).
  // Pass p20d finding 1: fieldA11y counts only WITH a labelId (a label view
  // to be "labelled by"); a field without a visible label gets a
  // HiddenFieldLabel through useFieldLabels instead.
  // A TextField is named by the field label it is given (field={…}), which
  // its input spreads; it may not be given an accessibilityLabel of its own.
  const inputProblems = (all) => all.flatMap(({ f, src }) => [
    ...tags(src, 'TextInput').filter((t) => !/\.input\}|\.\.\.fieldA11y\([^)]*labelId/.test(t) || /\baccessibilityLabel=/.test(t)).map(() => f),
    ...tags(src, 'TextField').filter((t) => propOf(t, 'field') === null || /\baccessibilityLabel=/.test(t)).map(() => f),
  ]);
  const inputCount = files.reduce((n, { src }) => n + tags(src, 'TextInput').length + tags(src, 'TextField').length, 0);
  check('finding 1: every TextInput and TextField in app/src is named through useFieldLabels or fieldA11y, none with a bare accessibilityLabel (allow-list empty)',
    inputProblems(files).length === 0 && inputCount >= 65, `${inputCount} inputs; problems: ${inputProblems(files).join(', ')}`);
  check('…mutant caught: a TextInput named only by its placeholder',
    inputProblems([...files, { f: 'mutant.tsx', src: '<TextInput value={x} placeholder="0.001" />' }]).length === 1);
  check('…mutant caught: a TextField given no field label',
    inputProblems([...files, { f: 'mutant.tsx', src: '<TextField look={LOOK} theme={theme} value={x}>\n{caption}\n</TextField>' }]).length === 1);
  check('…mutant caught: a TextField given a bare accessibilityLabel besides its field',
    inputProblems([...files, { f: 'mutant.tsx', src: "<TextField look={LOOK} theme={theme} field={f} accessibilityLabel=\"Fee budget\">\n{f.text}\n</TextField>" }]).length === 1);
  check('…mutant caught: a TextInput with the old bare accessibilityLabel',
    inputProblems([...files, { f: 'mutant.tsx', src: '<TextInput value={x} accessibilityLabel="Fee budget" />' }]).length === 1);
  check('…mutant caught (p20d finding 1): a TextInput named by fieldA11y with no label view to point at',
    inputProblems([...files, { f: 'mutant.tsx', src: "<TextInput {...fieldA11y('Alert price')} value={x} />" }]).length === 1);
  // Every fieldA11y call outside ui/field-labels.tsx (where useFieldLabels calls it
  // with its nativeID) names a labelId: on Android a field with a placeholder
  // is named only by the view it is labelled by.
  const fieldA11yProblems = (all) => all.flatMap(({ f, src }) =>
    f === 'ui/field-labels.tsx' ? [] : [...src.matchAll(/\bfieldA11y\(/g)].filter((m) => !/^fieldA11y\([^)]*labelId/.test(src.slice(m.index))).map(() => f));
  check('p20d finding 1: no fieldA11y call in app/src lacks a labelId — every field is labelled by a visible or hidden label view (allow-list empty)',
    fieldA11yProblems(files).length === 0, fieldA11yProblems(files).join(', '));
  check('…mutant caught: a label-less fieldA11y call (the old Price-alerts field)',
    fieldA11yProblems([...files, { f: 'mutant.tsx', src: '{...fieldA11y(`Alert price for ${asset.symbol} in US dollars`)}' }]).length === 1);
  // Every fieldLabel(KEY, …).input has its fieldLabel(KEY, …).label in the
  // same file, so the field is "labelled by" a visible label that exists.
  const pairProblems = (all) => all.flatMap(({ f, src }) => {
    const keys = (suffix) => [...src.matchAll(new RegExp(`fieldLabel\\(\\s*('[^']*'|\`[^\`]*\`),(?:(?!fieldLabel\\()[^])*?\\)\\.${suffix}\\}`, 'g'))].map((m) => m[1]);
    // A HiddenFieldLabel (p20d finding 1) is a label view too.
    const hidden = [...src.matchAll(/<HiddenFieldLabel field=\{fieldLabel\(\s*('[^']*'|`[^`]*`),/g)].map((m) => m[1]);
    // (A TextField spreads neither: the piece ties its label to its input.)
    const labels = new Set([...keys('label'), ...hidden]);
    return keys('input').filter((k) => !labels.has(k)).map((k) => `${f} ${k}`);
  });
  check('…every fieldLabel(key).input has a fieldLabel(key).label on a visible label in the same file',
    pairProblems(files).length === 0, pairProblems(files).join(', '));
  // The field-label helpers, the Button and switchColors live in src/ui
  // (components.tsx exports them again); switch-colors.ts is a .ts file,
  // which the walk above leaves out, so it is read by itself.
  const fieldLabelsSrc = files.find((x) => x.f === 'ui/field-labels.tsx').src;
  const buttonSrc = files.find((x) => x.f === 'ui/Button.tsx').src;
  const switchColorsSrc = stripComments(readFs(`${root}ui/switch-colors.ts`, 'utf8'));
  check('…the helpers: fieldA11y sets accessibilityLabel (+ labelledBy and hint when given); useFieldLabels gives the label a useId nativeID and the input accessibilityLabelledBy to it (source)',
    fieldLabelsSrc.includes('accessibilityLabel: label,') &&
      fieldLabelsSrc.includes("...(opts.labelId !== undefined ? { accessibilityLabelledBy: opts.labelId } : {}),") &&
      fieldLabelsSrc.includes('const base = useId();') && fieldLabelsSrc.includes('const nativeID = `field-${base}-${key}`;') &&
      fieldLabelsSrc.includes('input: fieldA11y(label, { labelId: nativeID, ...(hint !== undefined ? { hint } : {}) }),'));
  const pairMutant = files.map((x) => (x.f === 'screens/ImportKeyScreen.tsx' ? { ...x, src: x.src.replace("{...fieldLabel('key', 'Ethereum private key').label} ", '') } : x));
  check('…mutant caught: a labelled field whose visible label lost its nativeID', pairProblems(pairMutant).length === 1);
  // Phase 22: no screen uses HiddenFieldLabel any more (the last four paste
  // boxes got visible captions), so the pair rule's hidden-label branch is
  // shown on a synthetic file; the component stays for future use.
  const hiddenPair = { f: 'mutant.tsx', src: "<View>\n<HiddenFieldLabel field={fieldLabel('x', 'X')} />\n<TextInput {...fieldLabel('x', 'X').input} />\n</View>" };
  check('…a HiddenFieldLabel still counts as the label view of the field it names (synthetic file)',
    pairProblems([...files, hiddenPair]).length === 0);
  check('…mutant caught (p20d finding 1): a field whose hidden label view was dropped',
    pairProblems([...files, { ...hiddenPair, src: hiddenPair.src.replace(/<HiddenFieldLabel[^\n]*\n/, '') }]).length === 1);
  // The paste box is a TextField, which ties its caption by construction; the
  // mutant draws it as a caption and an input again, the caption without the
  // field's nativeID.
  const pasteCaptionMutant = files.map((x) => (x.f === 'screens/MultisigScreen.tsx' ? { ...x, src: x.src.replace("<TextField\n          look={recoveryCardFieldLook}\n          theme={theme}\n          field={fieldLabel('record-paste', 'Paste the multisig record')}",
    "<Text style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('record-paste', 'Paste the multisig record').text}</Text>\n        <TextInput\n          {...fieldLabel('record-paste', 'Paste the multisig record').input}") } : x));
  check('…mutant caught (phase 22): a paste box whose visible caption lost its nativeID', pairProblems(pasteCaptionMutant).length === 1);
  const captionMutant = files.map((x) => (x.f === 'screens/ConnectionsScreen.tsx' ? { ...x, src: x.src.replace("<Text {...fieldLabel('pairing-link', 'WalletConnect pairing link').label}", '<Text') } : x));
  check('…mutant caught (p21b finding 1): a field whose visible caption lost its nativeID', pairProblems(captionMutant).length === 1);

  // Pass p20d finding 1: the hidden label view. It must exist as a native
  // view for Android's nativeID lookup, so it is not display "none", not
  // opacity 0 and not of zero size; hidden by a 1×1 clip and transparent text.
  {
    const { HIDDEN_FIELD_LABEL_STYLE: hiddenStyle } = await import('../src/a11y.ts');
    check('p20d finding 1 / p21e finding B2a: HIDDEN_FIELD_LABEL_STYLE is 1×1, clipped, transparent text, IN the layout flow (no absolute position — a node inside the field’s bounds was read after the field), never opacity 0 or display none (exact)',
      JSON.stringify(hiddenStyle) === JSON.stringify({ width: 1, height: 1, overflow: 'hidden', color: 'transparent' }));
    check('…mutant caught (p21e finding B2a): the style absolutely positioned again',
      JSON.stringify({ position: 'absolute', ...hiddenStyle }) !== JSON.stringify({ width: 1, height: 1, overflow: 'hidden', color: 'transparent' }));
    // Pass p21a finding 1b made the 1×1 hidden label importantForAccessibility
    // "no"; pass p21b found that TalkBack 14.2 then no longer reads it as the
    // field's name ("Name. Edit box" instead of "…for Contact name"). So the
    // label keeps the DEFAULT importance (a swipe stop) and its
    // accessibilityLabel is the field's own name, so the stop reads as the
    // field's caption; still hidden from VoiceOver (accessibilityElementsHidden).
    const hiddenComponentOk = (src) =>
      /export function HiddenFieldLabel\(\{ field \}: \{ field: FieldLabel \}\) \{\s*return \(\s*<Text \{\.\.\.field\.label\} accessibilityLabel=\{field\.text\} accessibilityElementsHidden style=\{HIDDEN_FIELD_LABEL_STYLE\}>\s*\{field\.text\}\s*<\/Text>/.test(src) &&
      !/export function HiddenFieldLabel[^]*?importantForAccessibility[^]*?<\/Text>/.test(src);
    check('p21b finding 1: HiddenFieldLabel spreads the field label (its nativeID), keeps the DEFAULT importance on Android (no importantForAccessibility — TalkBack does not read a not-important labelling node), speaks the field’s own name as its accessibilityLabel, is hidden from VoiceOver, and draws field.text with that style (source)',
      hiddenComponentOk(fieldLabelsSrc));
    check('…mutant caught (p21b finding 1): the hidden label with importantForAccessibility "no" again (the field loses its name under TalkBack)',
      !hiddenComponentOk(fieldLabelsSrc.replace(' accessibilityLabel={field.text} accessibilityElementsHidden', ' accessibilityLabel={field.text} importantForAccessibility="no" accessibilityElementsHidden')));
    check('…mutant caught (p21b finding 1): the hidden label without the field’s name as its spoken label',
      !hiddenComponentOk(fieldLabelsSrc.replace(' accessibilityLabel={field.text} accessibilityElementsHidden', ' accessibilityElementsHidden')));
    // The hidden style is drawn ONLY by HiddenFieldLabel, so every hidden
    // label in app/src carries the props above (no hand-rolled copy).
    const styleUsers = files.filter(({ f, src }) => f !== 'a11y.ts' && /HIDDEN_FIELD_LABEL_STYLE\b/.test(src.replace(/^import\b[^;]*HIDDEN_FIELD_LABEL_STYLE[^;]*;/gm, '')));
    check('…HIDDEN_FIELD_LABEL_STYLE is applied only inside HiddenFieldLabel (ui/field-labels.tsx), once',
      styleUsers.length === 1 && styleUsers[0].f === 'ui/field-labels.tsx' &&
        (fieldLabelsSrc.match(/style=\{HIDDEN_FIELD_LABEL_STYLE\}/g) ?? []).length === 1,
      styleUsers.map((x) => x.f).join(', '));
    check('…mutant caught: a hand-rolled hidden label elsewhere (default importance, a swipe stop)',
      [...files, { f: 'mutant.tsx', src: '<Text nativeID={id} style={HIDDEN_FIELD_LABEL_STYLE}>Name</Text>' }]
        .filter(({ f, src }) => f !== 'a11y.ts' && /HIDDEN_FIELD_LABEL_STYLE\b/.test(src.replace(/^import\b[^;]*HIDDEN_FIELD_LABEL_STYLE[^;]*;/gm, ''))).length === 2);
    // Every <HiddenFieldLabel field={fn(KEY, …)} /> is followed DIRECTLY by
    // the <TextInput> it names, whose first prop spreads fn(KEY, …).input:
    // if a screen reader ever reaches the label, it is next to its field.
    const hiddenOrderProblems = (all) => all.flatMap(({ f, src }) => {
      if (f === 'ui/field-labels.tsx') return [];
      const out = [];
      const re = /<HiddenFieldLabel\s+field=\{(\w+)\(\s*('[^']*'|`[^`]*`),[^]*?\/>/g;
      let m;
      while ((m = re.exec(src))) {
        const rest = src.slice(m.index + m[0].length);
        const next = /^\s*<TextInput\s+\{\.\.\.(\w+)\(\s*('[^']*'|`[^`]*`),/.exec(rest);
        if (!next || next[1] !== m[1] || next[2] !== m[2]) out.push(`${f} ${m[2]}`);
        // Pass p21b / p21e finding B2a: the label is the FIRST child of a
        // PLAIN View (no style: no gap, no row direction) holding it and the
        // field, so in the layout flow it is a 1×1 line directly ABOVE the
        // field — before it in the view tree and on screen, never inside
        // the field's bounds (where TalkBack read it after the field).
        const before = src.slice(0, m.index).replace(/\s*\{\/\*[^]*?\*\/\}\s*$/, '');
        if (!/<View>\s*$/.test(before)) out.push(`${f} ${m[2]} (not the first child of a plain View)`);
        // …and the field is the View's LAST child: nothing between or after
        // them inside the wrapper.
        const field = /^\s*<TextInput\b(?:(?!\/>)[^])*\/>\s*<\/View>/.exec(rest);
        if (!field) out.push(`${f} ${m[2]} (the wrapper holds more than the label and its field)`);
      }
      return out;
    });
    const hiddenCount = files.reduce((n, { f, src }) => n + (f === 'ui/field-labels.tsx' ? 0 : (src.match(/<HiddenFieldLabel\b/g) ?? []).length), 0);
    check('p21a finding 1b / p21b finding 1: every HiddenFieldLabel call site renders the label as the first child of a plain View, IMMEDIATELY before the TextInput it names (same key), none elsewhere (source scan of app/src; since phase 22 no call site is left, which is accepted — the component is kept for future use)',
      hiddenOrderProblems(files).length === 0, `${hiddenCount} call sites; problems: ${hiddenOrderProblems(files).join(', ')}`);
    // The order rule itself, on a synthetic well-formed site and its mutants
    // (the real sites it was written for are gone since phase 22).
    const goodHidden = "<View>\n  <HiddenFieldLabel field={fieldLabel('a', 'A')} />\n  <TextInput {...fieldLabel('a', 'A').input} value={x} />\n</View>\n<Button title=\"Next\" />";
    const hiddenSite = (src) => [{ f: 'mutant.tsx', src }];
    check('…a well-formed hidden label site passes the order rule (synthetic file)', hiddenOrderProblems(hiddenSite(goodHidden)).length === 0);
    // Pass p21b: 24 fields got a small VISIBLE caption, spreading the field's
    // .label and drawing its .text, in the file named. Phase 22 (the
    // Chairperson's decision of 2026-10-19): the four paste boxes that kept a
    // hidden caption (its text equalled the placeholder, so TalkBack said the
    // name twice) show the same text as a visible caption with a short
    // placeholder, and no longer use HiddenFieldLabel.
    const pasteBoxes = [
      ['components/RecoveryViews.tsx', "fieldLabel('paste', label)", 'placeholder={placeholder}'],
      ['screens/MultisigScreen.tsx', "fieldLabel('approval-paste', 'Paste a co-signer’s approval (or a 65-byte signature from another wallet)')", "placeholder={tx('Approval text or a 0x… signature')}"],
      ['screens/MultisigScreen.tsx', "fieldLabel('record-paste', 'Paste the multisig record')", "placeholder={tx('Record text')}"],
      ['screens/MultisigScreen.tsx', "fieldLabel('request-paste', 'Paste the multisig signing request')", "placeholder={tx('Request text')}"],
    ];
    const pasteBoxProblems = (all) => pasteBoxes.filter(([f, e, ph]) => {
      const src = all.find((x) => x.f === f)?.src ?? '';
      const at = src.indexOf(`{...${e}.input}`);
      const tag = at >= 0 ? src.slice(at, src.indexOf('/>', at)) : (textFields(src).find((x) => x.field === e)?.open ?? '');
      return src.includes(`<HiddenFieldLabel field={${e}} />`) || !tag.includes(ph);
    }).map(([f, e]) => `${f} ${e}`);
    check('phase 22: the four paste boxes no longer use HiddenFieldLabel and carry their short placeholders (exact)',
      pasteBoxProblems(files).length === 0, pasteBoxProblems(files).join(', '));
    check('…mutant caught (phase 22): a paste box with its hidden caption back',
      pasteBoxProblems(files.map((x) => (x.f === 'screens/MultisigScreen.tsx'
        ? { ...x, src: x.src.replace("<TextField\n          look={recoveryCardFieldLook}\n          theme={theme}\n          field={fieldLabel('request-paste'", "<HiddenFieldLabel field={fieldLabel('request-paste', 'Paste the multisig signing request')} />\n        <TextField\n          look={recoveryCardFieldLook}\n          theme={theme}\n          field={fieldLabel('request-paste'") }
        : x))).length === 1);
    const pasteCallers = [
      ['screens/RecoverAccountScreen.tsx', 'label="Paste a guardian\'s approval (or a 65-byte signature from another wallet)"', 'placeholder="Approval text or a 0x… signature"'],
      ['screens/RecoverAccountScreen.tsx', 'label="Paste or scan the recovery record"', 'placeholder="Record text (JSON)"'],
      ['screens/ApproveRecoveryScreen.tsx', 'label="Paste the recovery request"', 'placeholder="Request text"'],
      ['screens/GuardiansScreen.tsx', 'label="Paste a recovery request or a proposal id (0x…)"', 'placeholder="Request text or a 0x… id"'],
      ['screens/InheritanceScreen.tsx', 'label="Paste a takeover request or its id (0x…)"', 'placeholder="Request text or a 0x… id"'],
      ['screens/MultisigScreen.tsx', 'label="Ethereum address"', 'placeholder="0x…"'],
    ];
    const pasteOrScanTags = files.flatMap(({ f, src }) => tags(src, 'PasteOrScan').map((t) => ({ f, t })));
    check('phase 22: every PasteOrScan caller passes the caption it had before as `label` and a short `placeholder` (exact; 6 callers)',
      pasteOrScanTags.length === 6 &&
        pasteCallers.every(([f, l, ph]) => pasteOrScanTags.some((x) => x.f === f && x.t.includes(l) && x.t.includes(ph))),
      `${pasteOrScanTags.length} callers`);
    // Phase 23 item 8 (the third localisation pass; the item-8c follow-up):
    // PasteOrScan's Scan button speaks "Scan QR code: <scanLabel>" when a
    // caller passes one, else the caption; the multisig co-signer cards pass
    // "Co-signer N, Ethereum address" (each card's caption is "Ethereum
    // address", so the number would otherwise be lost), the other callers none.
    const rvSrc = files.find((x) => x.f === 'components/RecoveryViews.tsx').src;
    const scanLabelProblems = (rv, tagsList) => {
      const out = [];
      if (!/scanLabel\?: string;/.test(rv) || !rv.includes("accessibilityLabel={`${localize('Scan QR code')}: ${localize(scanLabel ?? label)}`}")) out.push('PasteOrScan does not speak scanLabel ?? label');
      const withScan = tagsList.filter((x) => /\sscanLabel=/.test(x.t));
      if (withScan.length !== 1 || withScan[0].f !== 'screens/MultisigScreen.tsx' || !withScan[0].t.includes("scanLabel={t('multisig.cosigner.scanLabel', { n: i + 1 })}")) out.push('only the co-signer card passes the numbered scanLabel');
      return out;
    };
    check('phase 23 item 8 (third pass): the Scan button speaks scanLabel when given (the co-signer card: "Co-signer N, Ethereum address"), the caption otherwise (source)',
      scanLabelProblems(rvSrc, pasteOrScanTags).length === 0 && EN_TABLE['multisig.cosigner.scanLabel'] === 'Co-signer {n}, Ethereum address',
      scanLabelProblems(rvSrc, pasteOrScanTags).join('; '));
    check('…mutant caught (third pass): the spoken label ignoring scanLabel (every card "Scan QR code: Ethereum address" again)',
      scanLabelProblems(rvSrc.replace('localize(scanLabel ?? label)', 'localize(label)'), pasteOrScanTags).length === 1);
    check('…mutant caught (third pass): the co-signer card without its scanLabel',
      scanLabelProblems(rvSrc, pasteOrScanTags.map((x) => ({ ...x, t: x.t.replace(/\s+scanLabel=\{t\('multisig\.cosigner\.scanLabel', \{ n: i \+ 1 \}\)\}/, '') }))).length === 1);
    const captioned = [
      ['components/Contacts.tsx', "fieldLabel('contact-name', 'Contact name')"],
      ['screens/ContactsScreen.tsx', 'fieldLabel(`rename-${contact.address}`, `New name for ${contact.name}`)'],
      ['screens/ContactsScreen.tsx', "fieldLabel('contact-name', 'Contact name')"],
      // Slice p29-Q: the caption through the string table (send.aa.addressLabel, its English "{label} address" unchanged).
      ['screens/ContactsScreen.tsx', "fieldLabel('contact-address', t('send.aa.addressLabel', { label: addNetwork?.network.label ?? '' }))"],
      ['components/AccountsSection.tsx', "fieldLabel(`account-name-${account.index}`, 'Account name')"],
      ['components/AccountsSection.tsx', "fieldLabel('new-account-name', 'New account name (optional)')"],
      ['components/AccountsSection.tsx', "fieldLabel('watch-address', 'Ethereum address to watch')"],
      ['components/AccountsSection.tsx', "fieldLabel('watch-name', 'Name for the watched address')"],
      // Phase 23 item 8: the caption through the string table (its English
      // "{network} endpoint URL" unchanged, scripts/check-i18n.mjs).
      ['screens/SettingsScreen.tsx', "fieldLabel('endpoint-url', t('settings.endpoint.urlCaption', { network: network.label }))"],
      ['screens/TokensScreen.tsx', "fieldLabel('token-contract', 'Token contract address')"],
      ['screens/TokensScreen.tsx', "fieldLabel('token-symbol', 'Token symbol')"],
      ['screens/TokensScreen.tsx', "fieldLabel('token-name', 'Token name (optional)')"],
      ['screens/RecoverAccountScreen.tsx', "fieldLabel('op-hash', 'UserOperation or transaction hash, optional')"],
      ['screens/RecoverAccountScreen.tsx', "fieldLabel('lost-account', 'Lost account address')"],
      ['screens/RecoverAccountScreen.tsx', "fieldLabel('original-owner', 'Original owner address, optional')"],
      ['screens/ConnectionsScreen.tsx', "fieldLabel('pairing-link', 'WalletConnect pairing link')"],
      ['screens/ImportScreen.tsx', "fieldLabel('phrase', 'Recovery phrase')"],
      ['screens/MultisigScreen.tsx', "fieldLabel('multisig-name', 'Name (optional)')"],
      ['screens/MultisigScreen.tsx', "fieldLabel('op-recipient', 'Recipient address')"],
      // Phase 23 item 8 (third pass): the caption through the string table (its English "Amount in {symbol}" unchanged).
      ['screens/MultisigScreen.tsx', "fieldLabel('op-amount', t('multisig.field.amountIn', { symbol: symbolFor(asset) }))"],
      ['screens/SwapScreen.tsx', "fieldLabel('custom-slippage', 'Custom maximum slippage in basis points')"],
      // Phase 28 item 5: the caption through the string table (its English "Custom window length in {unit}" unchanged).
      ['screens/SpendingLimitsScreen.tsx', "fieldLabel('custom-window', t('limits.customLength', { unit: localize(customUnit) }))"],
      ['screens/DcaViews.tsx', "field('custom-period', 'Custom period length')"],
      ['screens/SessionsScreen.tsx', "fieldLabel('custom-period', 'Custom period length')"],
      ...pasteBoxes.map(([f, e]) => [f, e]),
    ];
    const captionMissing = captioned.filter(([f, e]) => !captionDrawn(files.find((x) => x.f === f)?.src ?? '', e));
    check('p21b finding 1 / phase 22: all 28 fields that had a hidden label now show a visible caption tied to the field (source)',
      captioned.length === 28 && captionMissing.length === 0 && EN_TABLE['send.aa.addressLabel'] === '{label} address', captionMissing.map(([f, e]) => `${f} ${e}`).join(', '));
    check('…mutant caught: a hidden label moved away from its field (above a button)',
      hiddenOrderProblems(hiddenSite(goodHidden.replace("  <TextInput", '  <Button title="Scan" />\n  <TextInput'))).length >= 1);
    check('…mutant caught (p21b finding 1): a hidden label that is not the first child of its own View (positioned at a far-away parent’s top-left)',
      hiddenOrderProblems(hiddenSite(goodHidden.replace('<View>\n', '<Text>Intro</Text>\n'))).some((p) => /'a'.*not the first child/.test(p)));
    check('…mutant caught (p21e finding B2a): a hidden label inside a styled View (a gap or row would move it off the line above its field)',
      hiddenOrderProblems(hiddenSite(goodHidden.replace('<View>', '<View style={styles.stack}>'))).some((p) => /'a'.*plain View/.test(p)));
    check('…mutant caught (p21e finding B2a): something else inside the label’s wrapper after the field',
      hiddenOrderProblems(hiddenSite(goodHidden.replace('value={x} />\n</View>', 'value={x} />\n  {errorBox}\n</View>'))).some((p) => /'a'.*more than the label/.test(p)));
    check('…mutant caught: a hidden label naming another field than the one after it',
      hiddenOrderProblems([...files, { f: 'mutant.tsx', src: "<View>\n<HiddenFieldLabel field={fieldLabel('a', 'A')} />\n<TextInput {...fieldLabel('b', 'B').input} />\n</View>" }]).length === 1);
    const priceSrc = files.find((x) => x.f === 'screens/PriceAlertsScreen.tsx').src;
    check('…the Price-alerts price field has a VISIBLE label it is labelled by: "Alert price for <asset> (US dollars)" (source)',
      // Slice p29-P: the caption comes from the string table; its English is the caption pinned here before.
      priceSrc.includes("const priceField = fieldLabel('price', t('priceAlerts.field.alertPriceFor', { symbol: asset.symbol }));") &&
        EN_TABLE['priceAlerts.field.alertPriceFor'] === 'Alert price for {symbol} (US dollars)' &&
        captionDrawn(priceSrc, 'priceField', 'styles.hint') && inputGiven(priceSrc, 'priceField'));
    const grouped = [
      ['screens/GuardiansScreen.tsx', 'fieldLabel(`guardian-${i}-label`, `Guardian ${i + 1} label (optional)`)'],
      ['screens/GuardiansScreen.tsx', 'fieldLabel(`guardian-${i}-weight`, `Guardian ${i + 1} weight`)'],
      ['screens/InheritanceScreen.tsx', 'fieldLabel(`heir-${i}-label`, `Heir ${i + 1} label (optional)`)'],
      ['screens/InheritanceScreen.tsx', 'fieldLabel(`heir-${i}-weight`, `Heir ${i + 1} weight`)'],
      ['screens/MultisigScreen.tsx', "fieldLabel(`cosigner-${i}-weight`, 'Weight')"],
      // Phase 23 item 8: the two captions through the string table, English unchanged.
      ['screens/SessionsScreen.tsx', "fieldLabel(`call-${i}-function`, t('sessions.call.function', { n: i + 1 }))"],
      ['screens/SessionsScreen.tsx', "fieldLabel(`call-${i}-cap`, t('sessions.call.cap', { n: i + 1, symbol }))"],
    ];
    check('…the grouped guardian / heir / co-signer label-and-weight fields and the session-call function and cap fields have visible labels (source)',
      grouped.every(([f, call]) => {
        const src = files.find((x) => x.f === f).src;
        return captionDrawn(src, call, 'styles.hint') && inputGiven(src, call);
      }));
    // Phase 22: no field's placeholder repeats its caption. TalkBack reads
    // an empty field's placeholder as if it were the value, then the caption
    // the field is labelled by, so a placeholder equal to the caption makes
    // it say the field's name twice. For every TextInput with a placeholder,
    // the caption is the label argument of the fieldLabel / field / fieldA11y
    // call (or of the variable holding one) it spreads; the two are compared
    // after lower-casing and dropping everything but letters, digits and "$"
    // (so "hash, optional" and "hash (optional)" count as equal). String and
    // template literals anywhere in either expression are compared with each
    // other; two plain expressions are equal when their source text is. A
    // component that passes both through (PasteOrScan, AaField, Settings'
    // custom-network field()) is checked at each caller.
    {
      // Top-level arguments of the call whose "(" is at s[open].
      const callArgs = (s, open) => {
        const args = [];
        let depth = 0;
        let start = open + 1;
        for (let i = open; i < s.length; i++) {
          const c = s[i];
          if (c === '"' || c === "'" || c === '`') {
            for (i++; i < s.length && s[i] !== c; i++) {
              if (s[i] === '\\') i++;
              else if (c === '`' && s[i] === '$' && s[i + 1] === '{') {
                let d = 0;
                for (i++; i < s.length; i++) { if (s[i] === '{') d++; else if (s[i] === '}' && --d === 0) break; }
              }
            }
          } else if ('([{'.includes(c)) depth++;
          else if (')]}'.includes(c)) {
            depth--;
            if (depth === 0) { args.push(s.slice(start, i).trim()); return args; }
          } else if (c === ',' && depth === 1) { args.push(s.slice(start, i).trim()); start = i + 1; }
        }
        return null;
      };
      const literals = (expr) => [...expr.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
      // Localisation (phase 22 item 6, the polish follow-up): a caption or a
      // placeholder may now go through the string accessor. tx('…') and
      // localize('…') carry the English itself (read as a literal above, and
      // the literal must be an entry of the English table); t('id') carries
      // an id, which is resolved to its English through app/src/i18n/en.ts,
      // so a placeholder t('activity.note.field') is compared as "Note
      // (private, this phone only)", not as the id.
      const accessorTexts = (expr) => {
        const out = [];
        for (const m of expr.matchAll(/\b(t|tx|localize)\(\s*'((?:[^'\\]|\\.)*)'/g)) {
          if (m[1] === 't') out.push((Object.hasOwn(EN_TABLE, m[2]) ? EN_TABLE[m[2]] : null) ?? `<unknown string id ${m[2]}>`);
          else out.push(m[2]);
        }
        return out;
      };
      const texts = (expr) => [...new Set([...literals(expr).filter((x) => !Object.hasOwn(EN_TABLE, x)), ...accessorTexts(expr)])];
      const norm = (t) => t.toLowerCase().replace(/[^a-z0-9$]/g, '');
      // Pass p22a: a placeholder whose every word is already a word of the
      // caption repeats it too — the co-signer weight field ("Weight" under
      // the caption "Co-signer 1 weight", "Weight" since phase 23 item 8) was read "1. Edit box. Weight for
      // Co-signer 1 weight": once filled, TalkBack read the value, then the
      // placeholder (the EditText's hint, ReactEditText.kt :563–568), then
      // the caption it is labelled by. Words are compared lower-cased, split
      // on everything but letters, digits and "$".
      // Phase 23 item 8 (third pass): an interpolation (`${…}` in a template
      // literal, `{name}` in a table entry) is a value, not a word of the
      // name, so a caption through t('…', { symbol }) and a placeholder built
      // from a template are compared on their words alone.
      const words = (t) => t.replace(/\$\{[^}]*\}|\{[A-Za-z][A-Za-z0-9]*\}/g, ' ').toLowerCase().split(/[^a-z0-9$]+/).filter(Boolean);
      const same = (a, b) => {
        const la = texts(a);
        const lb = texts(b);
        if (la.length === 0 && lb.length === 0) return a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
        return la.some((x) => norm(x) !== '' && lb.some((y) => {
          if (norm(x) === norm(y)) return true;
          const capWords = new Set(words(x));
          // A web-address example ("https://…" under "RPC endpoint (https)")
          // shows a format, not the field's name, and is left alone.
          if (y.includes('://')) return false;
          const phWords = words(y);
          return phWords.length > 0 && phWords.every((w) => capWords.has(w));
        }));
      };
      // The value of a JSX prop: "…", '…' or {…} (brace depth aware).
      const prop = (tag, name) => {
        const m = new RegExp(`\\s${name}=`).exec(tag);
        if (!m) return null;
        let i = m.index + m[0].length;
        if (tag[i] === '"' || tag[i] === "'") return tag.slice(i, tag.indexOf(tag[i], i + 1) + 1);
        if (tag[i] !== '{') return null;
        let d = 0;
        for (let j = i; j < tag.length; j++) { if (tag[j] === '{') d++; else if (tag[j] === '}' && --d === 0) return tag.slice(i + 1, j).trim(); }
        return null;
      };
      // The caption of a TextInput: the label argument it spreads (of a
      // TextField: the label argument of the field it is given).
      const caption = (src, tag) => {
        const given = /^<TextField\b/.test(tag) ? propOf(tag, 'field') : null;
        if (given !== null) {
          const callAt = /^(\w+)\(/.exec(given);
          if (callAt) return callArgs(given, callAt[0].length - 1)?.[callAt[1] === 'fieldA11y' ? 0 : 1] ?? null;
          const def = /^\w+$/.test(given) ? new RegExp(`const ${given} = (\\w+)\\(`).exec(src) : null;
          return def ? callArgs(src, def.index + def[0].length - 1)?.[1] ?? null : null;
        }
        const call = /\{\.\.\.\s*(\w+)\(/.exec(tag);
        if (call) {
          const args = callArgs(tag, call.index + call[0].length - 1);
          return args?.[call[1] === 'fieldA11y' ? 0 : 1] ?? null;
        }
        const v = /\{\.\.\.\s*(\w+)\.input\s*\}/.exec(tag);
        if (!v) return null;
        const def = new RegExp(`const ${v[1]} = (\\w+)\\(`).exec(src);
        return def ? callArgs(src, def.index + def[0].length - 1)?.[1] ?? null : null;
      };
      const placeholderProblems = (all) => all.flatMap(({ f, src }) => {
        const out = [];
        for (const t of [...tags(src, 'TextInput'), ...tags(src, 'TextField')]) {
          const ph = prop(t, 'placeholder');
          if (ph === null) continue;
          const cap = caption(src, t);
          if (cap === null) out.push(`${f}: a TextInput with a placeholder whose caption could not be found`);
          else if (same(cap, ph)) out.push(`${f}: placeholder ${ph} repeats the caption ${cap}`);
        }
        for (const name of ['PasteOrScan', 'AaField']) {
          for (const t of tags(src, name)) {
            const l = prop(t, 'label');
            const ph = prop(t, 'placeholder');
            if (l !== null && ph !== null && same(l, ph)) out.push(`${f}: <${name}> placeholder ${ph} repeats its label ${l}`);
          }
        }
        if (f === 'screens/SettingsScreen.tsx') {
          for (const m of src.matchAll(/\{field\(/g)) {
            const args = callArgs(src, m.index + m[0].length - 1) ?? [];
            if (args.length >= 3 && same(args[1], args[2])) out.push(`${f}: field(${args[0]}) placeholder ${args[2]} repeats its label ${args[1]}`);
          }
        }
        return out;
      });
      const inputsWithPlaceholder = files.reduce((n, { src }) => n + [...tags(src, 'TextInput'), ...tags(src, 'TextField')].filter((t) => prop(t, 'placeholder') !== null).length, 0);
      check('phase 22: no field’s placeholder repeats its caption, ignoring case and punctuation (source scan of every TextInput with a placeholder in app/src, plus the PasteOrScan, AaField and custom-network field() callers; allow-list empty)',
        placeholderProblems(files).length === 0 && inputsWithPlaceholder >= 60,
        `${inputsWithPlaceholder} fields with a placeholder; ${placeholderProblems(files).join('; ')}`);
      const withFile = (f, from, to) => files.map((x) => (x.f === f ? { ...x, src: x.src.replace(from, to) } : x));
      check('…mutant caught (phase 22): a Multisig paste box whose placeholder is its caption again',
        placeholderProblems(withFile('screens/MultisigScreen.tsx', "placeholder={tx('Record text')}", "placeholder={tx('Paste the multisig record')}")).length === 1);
      check('…mutant caught (phase 22): PasteOrScan using its caption as the placeholder again',
        placeholderProblems(withFile('components/RecoveryViews.tsx', 'placeholder={placeholder}', 'placeholder={label}')).length === 1);
      check('…mutant caught (phase 22): a PasteOrScan caller whose placeholder repeats its label',
        placeholderProblems(withFile('screens/ApproveRecoveryScreen.tsx', 'placeholder="Request text"', 'placeholder="Paste the recovery request"')).length === 1);
      check('…mutant caught (phase 22): a placeholder that differs from its caption only in punctuation ("hash (optional)" against "hash, optional")',
        placeholderProblems(withFile('screens/RecoverAccountScreen.tsx', 'placeholder="0x…"', 'placeholder="UserOperation or transaction hash (optional)"')).length === 1);
      check('…mutant caught (phase 22): a template placeholder equal to its template caption (the old Contacts address field)',
        // Slice p29-Q: the placeholder through tx() (its English unchanged), so the anchor is the new source.
        placeholderProblems(withFile('screens/ContactsScreen.tsx', "placeholder={tx('Paste or type the address')}", "placeholder={`${addNetwork?.network.label ?? ''} address`}")).length === 1);
      check('…mutant caught (phase 22): a caption held in a variable whose placeholder repeats it',
        placeholderProblems(withFile('screens/PriceAlertsScreen.tsx', "placeholder={tx('For example 3000')}", 'placeholder={`Alert price for ${asset.symbol} (US dollars)`}')).length === 1);
// Not wiring pins (decided for an index of Settings), this mutant and the others of these scans written on text
// of Settings (the AA field's placeholder, the https example, the Privacy switch row, the AA field label, the
// named titles): they show that the app-wide scans read Settings. Their anchors are text of a section, which an
// index moves unchanged, and a lost anchor fails the mutant.
      check('…mutant caught (phase 22): a Settings field() whose placeholder repeats its label',
        placeholderProblems(withFile('screens/SettingsScreen.tsx', "{field('rpcUrl', 'RPC endpoint (https)', 'https://…', 'url')}", "{field('rpcUrl', 'RPC endpoint (https)', 'RPC endpoint (https)', 'url')}")).length === 1);
      check('…mutant caught (phase 22): an AaField whose placeholder repeats its label',
        placeholderProblems(withFile('screens/SettingsScreen.tsx', "placeholder={tx('32-character id from dashboard.reown.com')}", "placeholder={tx('Reown / WalletConnect project id')}")).length === 1);
      // The localised Activity note field (the polish follow-up): its caption
      // is a literal, its placeholder goes through tx(); both sides are read.
      const activity = files.find((x) => x.f === 'screens/ActivityScreen.tsx').src;
      const noteTag = [...tags(activity, 'TextInput'), ...tags(activity, 'TextField')].find((t) => /fieldLabel\('note'/.test(t));
      check('…the Activity note field is in the scan: caption "Note (private, this phone only)", placeholder tx(\'For example: rent for October\') read as its English, an entry of the table',
        noteTag !== undefined && texts(caption(activity, noteTag) ?? '').includes('Note (private, this phone only)') &&
          JSON.stringify(texts(prop(noteTag, 'placeholder') ?? '')) === JSON.stringify(['For example: rent for October']) &&
          EN_TABLE['activity.note.placeholder'] === 'For example: rent for October');
      check('…mutant caught (p22a): the co-signer weight field\'s placeholder "Weight" again (every word already in its caption, "Co-signer N weight" then, "Weight" since phase 23 item 8)',
        placeholderProblems(withFile('screens/MultisigScreen.tsx', "keyboardType=\"number-pad\"\n            >\n              {fieldLabel(`cosigner-${i}-weight`, 'Weight').text}",
          "keyboardType=\"number-pad\"\n              placeholder=\"Weight\"\n            >\n              {fieldLabel(`cosigner-${i}-weight`, 'Weight').text}")).length === 1);
      check('…mutant caught (p22a): the Contacts name field\'s placeholder "Name" again (a word of its caption "Contact name")',
        // Slice p29-Q: the placeholder through tx() (its English unchanged), so the anchor is the new source.
        placeholderProblems(withFile('screens/ContactsScreen.tsx', "placeholder={tx('For example Alice')}", 'placeholder="Name"')).length === 1);
      check('…mutant caught (p22a): the multisig amount placeholder `Amount (<coin>)` again under the caption `Amount in <coin>`',
        placeholderProblems(withFile('screens/MultisigScreen.tsx', '          placeholder="0.0"\n', '          placeholder={`Amount (${symbolFor(asset)})`}\n')).length === 1);
      check('…and a web-address example is not flagged although "https" is a word of its caption (Settings\' "https://…" under "RPC endpoint (https)")',
        placeholderProblems(files).every((x) => !x.includes('https://')) && files.find((x) => x.f === 'screens/SettingsScreen.tsx').src.includes("{field('rpcUrl', 'RPC endpoint (https)', 'https://…', 'url')}"));
      check('…mutant caught (polish): the Activity note placeholder through tx() equal to its caption',
        placeholderProblems(withFile('screens/ActivityScreen.tsx', "placeholder={tx('For example: rent for October')}", "placeholder={tx('Note (private, this phone only)')}")).length === 1);
      check('…mutant caught (polish): the Activity note placeholder through t(\'id\') whose English is its caption (resolved through the English table)',
        placeholderProblems(withFile('screens/ActivityScreen.tsx', "placeholder={tx('For example: rent for October')}", "placeholder={t('activity.note.field')}")).length === 1);
      check('…and a t(\'id\') placeholder whose English differs from the caption is not flagged (no false alarm from the id itself)',
        placeholderProblems(withFile('screens/ActivityScreen.tsx', "placeholder={tx('For example: rent for October')}", "placeholder={t('activity.note.placeholder')}")).length === 0);
    }
  }

  // Pass p20d finding 4: a switch row whose visible text is exactly the
  // switch's accessibilityLabel hides that text from screen readers, so the
  // label is spoken once (by the switch, with its state).
  // Phase 22 item 6: the string-table forms read as what they show — a
  // label `{tx('X')}` / `{localize(X)}` as the label X, and `<T>X</T>` as X.
  const plainI18n = (src) => src
    .replace(/<T>([^<]*)<\/T>/g, '$1')
    .replace(/accessibilityLabel=\{tx\('([^']*)'\)\}/g, 'accessibilityLabel="$1"')
    .replace(/accessibilityLabel=\{localize\(([A-Za-z_]+)\)\}/g, 'accessibilityLabel={$1}');
  const switchRowProblems = (all) => all.map((x) => ({ ...x, src: plainI18n(x.src) })).flatMap(({ f, src }) => {
    const out = [];
    for (const sw of tags(src, 'Switch')) {
      const lab = /accessibilityLabel=(\{[^}]*\}|"[^"]*")/.exec(sw)?.[1];
      if (!lab) continue;
      const content = lab.startsWith('"') ? lab.slice(1, -1) : lab;
      const at = src.indexOf(sw);
      const win = src.slice(Math.max(0, at - 500), at + sw.length + 500);
      for (const m of win.matchAll(/<Text\b((?:[^>{]|\{[^}]*\})*)>([^<]*)<\/Text>/g)) {
        if (m[2].trim().replace(/\s+/g, ' ') === content && !(m[1].includes('importantForAccessibility="no"') && m[1].includes('accessibilityElementsHidden'))) out.push(`${f} ${content}`);
      }
    }
    return out;
  });
  const switchLabelCount = files.map((x) => ({ ...x, src: plainI18n(x.src) })).reduce((n, { src }) => n + tags(src, 'Switch').filter((sw) => {
    const lab = /accessibilityLabel=(\{[^}]*\}|"[^"]*")/.exec(sw)?.[1];
    if (!lab) return false;
    const content = lab.startsWith('"') ? lab.slice(1, -1) : lab;
    const at = src.indexOf(sw);
    return [...src.slice(Math.max(0, at - 500), at + sw.length + 500).matchAll(/<Text\b(?:[^>{]|\{[^}]*\})*>([^<]*)<\/Text>/g)].some((m) => m[1].trim().replace(/\s+/g, ' ') === content);
  }).length, 0);
  check('p20d finding 4: every switch row whose visible text repeats the switch label hides that text from screen readers (allow-list empty)',
    switchRowProblems(files).length === 0 && switchLabelCount >= 12, `${switchLabelCount} rows; problems: ${switchRowProblems(files).join(', ')}`);
  const settingsHidden = '<Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>';
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …the Privacy switch row (the one the pass heard twice) is one of them (source)', files.find((x) => x.f === 'screens/SettingsScreen.tsx').src.includes(settingsHidden));
  // The mutant edits the Privacy row by its label, not the first row of that look, so it holds whatever the order
  // in which the screen's parts are read (an index of sub-screens reads them in another order).
  const privacyRow = new RegExp(`${settingsHidden.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*\\{t\\('settings\\.screenProtection\\.switch'\\)\\})`);
  check('…mutant caught: the Privacy switch label spoken again',
    switchRowProblems(files.map((x) => (x.f === 'screens/SettingsScreen.tsx' ? { ...x, src: x.src.replace(privacyRow, '<Text style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>$1') } : x))).length === 1 &&
      privacyRow.test(files.find((x) => x.f === 'screens/SettingsScreen.tsx').src));

  // Pass p20d finding 5: text drawn with textTransform 'uppercase' is spoken
  // from its own case ("0x API key", not "0X API KEY"): every Text using an
  // uppercase-transform style carries an accessibilityLabel (or is hidden).
  const upperProblems = (all) => all.flatMap(({ f, src }) => {
    const sheet = src.slice(src.indexOf('StyleSheet.create('));
    const names = [...sheet.matchAll(/\n {2}(\w+): \{([^}]*)\}/g)].filter((m) => m[2].includes("textTransform: 'uppercase'")).map((m) => m[1]);
    if (names.length === 0) return [];
    return tags(src, 'Text').filter((t) => names.some((n) => new RegExp(`styles\\.${n}\\b`).test(t)) && !/\baccessibilityLabel=/.test(t) && !t.includes('importantForAccessibility="no"')).map(() => f);
  });
  const upperCount = files.reduce((n, { src }) => {
    const sheet = src.slice(src.indexOf('StyleSheet.create('));
    const names = [...sheet.matchAll(/\n {2}(\w+): \{([^}]*)\}/g)].filter((m) => m[2].includes("textTransform: 'uppercase'")).map((m) => m[1]);
    return n + tags(src, 'Text').filter((t) => names.some((nm) => new RegExp(`styles\\.${nm}\\b`).test(t))).length;
  }, 0);
  // The shared label-and-value row (src/ui/DetailRow.tsx) draws its label
  // with its look's label style and gives that Text the screen's
  // `labelSpoken`. A DetailRow whose look draws the label in capitals (a
  // shared look of src/ui/detail-row-looks.ts, or a screen's own look whose
  // label is an uppercase entry of its stylesheet) passes labelSpoken with an
  // accessibilityLabel, and the piece spreads labelSpoken on its label.
  const upperEntries = (sheet) => [...sheet.matchAll(/\n {2}(\w+): \{([^}]*)\}/g)].filter((m) => m[2].includes("textTransform: 'uppercase'")).map((m) => m[1]);
  const labelIsOneOf = (body, names) => names.some((n) => new RegExp(`label: styles\\.${n}\\b`).test(body));
  const sharedUpperLooks = (looksSrc) => {
    const at = looksSrc.indexOf('export const detailRowLooks');
    const upper = upperEntries(looksSrc.slice(looksSrc.indexOf('StyleSheet.create('), at));
    return [...looksSrc.slice(at).matchAll(/\n {2}(\w+): \{([^}]*)\}/g)].filter((m) => labelIsOneOf(m[2], upper)).map((m) => `detailRowLooks.${m[1]}`);
  };
  const LOOKS_SRC = stripComments(readFs(`${root}ui/detail-row-looks.ts`, 'utf8'));
  const upperRowTags = ({ src }, looksSrc) => {
    const upper = upperEntries(src.slice(src.indexOf('StyleSheet.create(')));
    const ownLooks = [...src.matchAll(/const (\w+): DetailRowLook = \{([^}]*)\}/g)].filter((m) => labelIsOneOf(m[2], upper)).map((m) => m[1]);
    const looks = [...sharedUpperLooks(looksSrc), ...ownLooks];
    return tags(src, 'DetailRow').filter((t) => looks.some((l) => t.includes(`look={${l}}`)));
  };
  const upperRowProblems = (all, looksSrc = LOOKS_SRC) => [
    ...all.flatMap((x) => upperRowTags(x, looksSrc).filter((t) => !/labelSpoken=\{\{ accessibilityLabel: /.test(t)).map(() => x.f)),
    ...(/<Text \{\.\.\.labelSpoken\} style=\{\[look\.label, /.test(all.find((x) => x.f === 'ui/DetailRow.tsx')?.src ?? '') ? [] : ['ui/DetailRow.tsx does not give labelSpoken to its label']),
  ];
  const upperRowCount = files.reduce((n, x) => n + upperRowTags(x, LOOKS_SRC).length, 0);
  check('p20d finding 5: every Text drawn in capitals by textTransform carries an accessibilityLabel in its own case (allow-list empty), and so does every shared row drawn with a capitals label',
    upperProblems(files).length === 0 && upperRowProblems(files).length === 0 && upperCount + upperRowCount >= 29,
    `${upperCount} texts and ${upperRowCount} shared rows; problems: ${[...upperProblems(files), ...upperRowProblems(files)].join(', ')}`);
  const withSrc = (f, from, to) => files.map((x) => (x.f === f ? { ...x, src: x.src.replace(from, to) } : x));
  check('…mutant caught: a shared row with a shared capitals look (the Swap confirm) without its spoken label',
    upperRowProblems(withSrc('screens/SwapScreen.tsx', 'labelSpoken={{ accessibilityLabel: localized(label) }}', '')).length === 1);
  check('…mutant caught: a shared row with a screen\'s own capitals look (Prove ownership) without its spoken label',
    upperRowProblems(withSrc('screens/ProveOwnershipScreen.tsx', 'labelSpoken={{ accessibilityLabel: shownLabel }}', '')).length === 1);
  check('…mutant caught: the shared row not giving labelSpoken to its label',
    upperRowProblems(withSrc('ui/DetailRow.tsx', '<Text {...labelSpoken} style={[look.label, ', '<Text style={[look.label, ')).length === 1);
  check('…mutant caught: the shared strong look\'s label without capitals is no longer a capitals look (the rule reads the look file)',
    upperRowTags(files.find((x) => x.f === 'screens/SwapScreen.tsx'), LOOKS_SRC).length === 1 &&
      upperRowTags(files.find((x) => x.f === 'screens/SwapScreen.tsx'), LOOKS_SRC.replace("strongLabel: { fontSize: typeScale.caption.fontSize, textTransform: 'uppercase', letterSpacing: 0.5 }", 'strongLabel: { fontSize: typeScale.caption.fontSize }')).length === 0);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …the 0x API key label (and every Account Abstraction field label) is spoken "0x API key", not "0X API KEY" (source)',
    files.find((x) => x.f === 'screens/SettingsScreen.tsx').src.includes("<Text accessibilityLabel={localize(label)} {...fieldLabel('aa', label).label} style={[styles.aaFieldLabel, { color: theme.textMuted }]}>{localize(label)}</Text>"));
  check('…mutant caught: the AA field label without its spoken label',
    upperProblems(files.map((x) => (x.f === 'screens/SettingsScreen.tsx' ? { ...x, src: x.src.replace("<Text accessibilityLabel={localize(label)} {...fieldLabel('aa', label).label}", "<Text {...fieldLabel('aa', label).label}") } : x))).length === 1);

  // (2) Section titles are headings: every Text drawn with a title style
  // carries accessibilityRole="header" (or is hidden because the screen's
  // header bar already says it).
  const TITLE_STYLE = /styles\.(sectionTitle|cardTitle|modalTitle|title|stepTitle|subTitle|heading|successTitle|previewTitle|summaryTitle|smartTitle|noticeTitle|groupTitle|callTitle)\b/;
  const headingProblems = (all) => all.flatMap(({ f, src }) =>
    tags(src, 'Text').filter((t) => TITLE_STYLE.test(t) && !t.includes('accessibilityRole="header"') && !t.includes('importantForAccessibility="no"')).map(() => f));
  const headingCount = files.reduce((n, { src }) => n + tags(src, 'Text').filter((t) => TITLE_STYLE.test(t)).length, 0);
  check('finding 2: every title-styled Text in app/src is a heading (allow-list empty)',
    headingProblems(files).length === 0 && headingCount >= 190, `${headingCount} titles; problems: ${headingProblems(files).join(', ')}`);
  check('…mutant caught: a section title without the heading role',
    headingProblems([...files, { f: 'mutant.tsx', src: '<Text style={[styles.sectionTitle, { color: theme.text }]}>Privacy</Text>' }]).length === 1);
  // Phase 22 item 6: a title may carry the string-table marker <T>…</T> inside its Text.
  const named = (f, text) => {
    const src = files.find((x) => x.f === f).src;
    return src.includes(text) || src.includes(text.replace(/>([^<>]+)<\/Text>$/, '><T>$1</T></Text>'));
  };
  check('…the titles the pass named are headings (lock screen, switcher, Apps, Staking, Settings Privacy / Swaps / Developer)',
    named('components/LockGate.tsx', '<Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Shiba Wallet is locked</Text>') &&
      named('components/AccountSwitcher.tsx', '<Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>Accounts</Text>') &&
      named('screens/BrowserScreen.tsx', '<Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t(\'browser.title.appsOnNetwork\', { network: describeChain(evmChain.caip2) })}</Text>') &&
      named('screens/StakingScreen.tsx', '<Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>Lido</Text>') &&
      named('screens/StakingScreen.tsx', '<Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}>What to do</Text>') &&
      named('screens/StakingViews.tsx', '<Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>Your staking balances</Text>') &&
      named('screens/SettingsScreen.tsx', '<Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{SCREEN_PROTECTION_TITLE}</Text>') &&
      named('screens/SettingsScreen.tsx', '<Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>Swaps</Text>') &&
      named('screens/SettingsScreen.tsx', '<Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>Developer</Text>'));
  // Pass p22a finding 4: inside Developer, "Networks you added" (just below
  // the PIN-cost card) was not a heading while its neighbours were; it and
  // "Test network" are sub-headings now (drawn in the toggle-label style,
  // which the title-style scan above does not cover).
  // Phase 23 item 8: both through the string table (<T>), English unchanged.
  const devSubHeadings = (src) =>
    src.includes('<Text accessibilityRole="header" style={[styles.toggleLabel, { color: theme.text }]}><T>Networks you added</T></Text>') &&
    src.includes('<Text accessibilityRole="header" style={[styles.toggleLabel, { color: theme.text }]}><T>Test network</T></Text>');
  const settingsSrcForHeadings = files.find((x) => x.f === 'screens/SettingsScreen.tsx').src;
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: p22a finding 4: Settings → Developer\'s "Test network" and "Networks you added" are headings (source)', devSubHeadings(settingsSrcForHeadings));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: "Networks you added" without the heading role',
    !devSubHeadings(settingsSrcForHeadings.replace('<Text accessibilityRole="header" style={[styles.toggleLabel, { color: theme.text }]}><T>Networks you added', '<Text style={[styles.toggleLabel, { color: theme.text }]}><T>Networks you added')));

  // (14) Every Switch takes its colours from switchColors(theme): the off
  // track is the palette's controlBorder, not the platform default that
  // nearly vanished on the dark background.
  const switchProblems = (all) => all.flatMap(({ f, src }) =>
    tags(src, 'Switch').filter((t) => !t.startsWith('<Switch {...switchColors(theme)}')).map(() => f));
  const switchCount = files.reduce((n, { src }) => n + tags(src, 'Switch').length, 0);
  check('finding 14: every Switch in app/src spreads switchColors(theme) (allow-list empty)',
    switchProblems(files).length === 0 && switchCount >= 25, `${switchCount} switches; problems: ${switchProblems(files).join(', ')}`);
  check('…mutant caught: a Switch with the platform colours', switchProblems([...files, { f: 'mutant.tsx', src: '<Switch value={on} onValueChange={setOn} />' }]).length === 1);
  check('…switchColors: off track controlBorder, on track accent, thumb switchThumb, iOS background controlBorder (source)',
    switchColorsSrc.includes('trackColor: { false: theme.controlBorder, true: theme.accent },') && switchColorsSrc.includes('thumbColor: theme.switchThumb,') &&
      switchColorsSrc.includes('ios_backgroundColor: theme.controlBorder,'));

  // (14, 18) The control token: WCAG 2.2 SC 1.4.11 asks 3:1 for the parts
  // of a control a person must find (a field's outline, a switch's track).
  for (const [name, t] of [['light', lightTheme], ['dark', darkTheme]]) {
    const bg = contrastRatio(t.controlBorder, t.background);
    const card = contrastRatio(t.controlBorder, t.card);
    check(`findings 14 and 18 (${name}): controlBorder ${t.controlBorder} is at least 3:1 against the background and a card`,
      bg >= 3 && card >= 3, `${bg.toFixed(2)}:1 / ${card.toFixed(2)}:1`);
    const old = contrastRatio(t.border, t.background);
    check(`…(${name}) the old border token was far below that (the faint price-field border the pass saw)`, old < 1.5, `${old.toFixed(2)}:1`);
    const thumb = contrastRatio(t.switchThumb, t.controlBorder);
    check(`…(${name}) the white thumb stands out from the off track at 3:1 or more`, thumb >= 3, `${thumb.toFixed(2)}:1`);
  }
  // (18) Every text field's outline uses controlBorder: no TextInput draws
  // theme.border, and every shared input style is built with controlBorder.
  const borderProblems = (all) => all.flatMap(({ f, src }) => [
    ...tags(src, 'TextInput').filter((t) => /borderColor: theme\.border\b/.test(t)).map(() => `${f} (tag)`),
    ...[...src.matchAll(/const (?:input|inputStyle) = \[[^\]]*\]/g)].filter((m) => !m[0].includes('theme.controlBorder')).map(() => `${f} (style)`),
  ]);
  check('finding 18: every text field outline in app/src uses controlBorder (allow-list empty)', borderProblems(files).length === 0, borderProblems(files).join(', '));
  check('…mutant caught: a field drawn with the old faint border',
    borderProblems([...files, { f: 'mutant.tsx', src: 'const inputStyle = [styles.input, { color: theme.text, borderColor: theme.border }];' }]).length === 1);

  // (16) Coin badges: the label colour is chosen per fill by textOnFill.
  const { textOnFill, TEXT_ON_LIGHT_FILL } = await import('../src/theme-palette.ts');
  const { CHAINS } = await import('../src/wallet/chains.ts');
  for (const c of CHAINS) {
    const r = contrastRatio(textOnFill(c.accent), c.accent);
    check(`finding 16: the ${c.symbol} badge label on ${c.accent} is at least 4.5:1 (fixed fill, so in both themes)`, r >= 4.5, `${textOnFill(c.accent)}: ${r.toFixed(2)}:1`);
  }
  const btc = CHAINS.find((c) => c.symbol === 'BTC').accent;
  const doge = CHAINS.find((c) => c.symbol === 'DOGE').accent;
  check('…the finding reproduced: white on BTC and DOGE was 2.30:1 and 2.39:1; both now take the dark label',
    contrastRatio('#ffffff', btc).toFixed(2) === '2.30' && contrastRatio('#ffffff', doge).toFixed(2) === '2.39' &&
      textOnFill(btc) === TEXT_ON_LIGHT_FILL && textOnFill(doge) === TEXT_ON_LIGHT_FILL);
  const homeSrc = files.find((x) => x.f === 'screens/HomeScreen.tsx').src;
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …Home draws both badge kinds with textOnFill and the badge style no longer forces white (source)',
    homeSrc.includes('<Text style={[styles.badgeText, { color: textOnFill(item.accent) }]}>{badgeSymbol(item.symbol)}</Text>') &&
      homeSrc.includes('<Text style={[styles.badgeText, { color: textOnFill(c.accent) }]}>{c.symbol}</Text>') &&
      !/badgeText: \{\s*color: '#ffffff'/.test(homeSrc));

  // (20) The Developer chips: one minimum height, the label centred both ways.
  const settings = files.find((x) => x.f === 'screens/SettingsScreen.tsx').src;
  const chip = settings.slice(settings.indexOf('  choiceChip: {'), settings.indexOf('  },', settings.indexOf('  choiceChip: {')));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: finding 20: Developer chips keep flexBasis 40% / minWidth 140 and gain minHeight 56 with the label centred vertically (source)',
    chip.includes("flexBasis: '40%',") && chip.includes('minWidth: 140,') && chip.includes('minHeight: 56,') && chip.includes("justifyContent: 'center',"));
  check('…and a wrapped button label is centred horizontally (ui/Button.tsx buttonLabel textAlign center)',
    /buttonLabel: \{[^}]*textAlign: 'center',/.test(buttonSrc));

  // (11) Settings' Edit buttons name what they edit.
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: finding 11: the AA-field Edit button is spoken "Edit the <field>", so the 0x key reads "Edit the 0x API key" (source)',
    // Phase 23 item 8: the three labels come from the string table; their
    // English is the earlier text (scripts/check-i18n.mjs pins the entries).
    settings.includes("accessibilityLabel={t('settings.field.editLabel', { what: localize(label) })}") && settings.includes('label="0x API key"') &&
      settings.includes("accessibilityLabel={t('settings.endpoint.editLabel', { network: network.label })}") &&
      settings.includes("accessibilityLabel={t('settings.blockbook.editLabel', { network: network.label })}") &&
      EN_TABLE['settings.field.editLabel'] === 'Edit the {what}' && EN_TABLE['settings.endpoint.editLabel'] === 'Edit the {network} endpoint' &&
      EN_TABLE['settings.blockbook.editLabel'] === 'Edit the {network} Blockbook endpoint');
}

// Phase 23 item 2: the Android navigation bar follows the colour scheme
// (pass p20c finding 15). src/wallet/navigation-bar.ts is driven here with an
// injected native layer; App.tsx and the module's own loader are checked in
// source. What only a device shows (the scrim colour, the buttons) is listed
// as unverified in docs/DEVICE_BUILDS.md.
{
  const NB = await import('../src/wallet/navigation-bar.ts');
  const { readFileSync: readNb } = await import('node:fs');
  const readApp = (rel) => readNb(new globalThis.URL(`../${rel}`, import.meta.url), 'utf8');
  check('navigation bar: dark mode asks for light buttons on a dark bar, light mode for dark buttons on a light bar (NavigationBarModule.kt line 127: "dark" = light background)',
    NB.navigationBarStyleFor(true) === 'light' && NB.navigationBarStyleFor(false) === 'dark');
  const calls = [];
  const logs = [];
  const fake = { setStyle: async (style) => { calls.push(style); } };
  const r1 = await NB.applyNavigationBarStyle(async () => fake, true, (l) => logs.push(l));
  const r2 = await NB.applyNavigationBarStyle(async () => fake, false, (l) => logs.push(l));
  check('navigation bar: each scheme is applied once through the native setStyle, nothing logged',
    r1 === 'applied' && r2 === 'applied' && JSON.stringify(calls) === JSON.stringify(['light', 'dark']) && logs.length === 0);
  const r3 = await NB.applyNavigationBarStyle(async () => null, true, (l) => logs.push(l));
  check('navigation bar: a release build without the module is "unavailable", silently', r3 === 'unavailable' && logs.length === 0);
  // Pass p23-build finding 3: in a development bundle 'unavailable' writes one
  // line too (it was silent, so the pass could not tell it from 'applied');
  // off Android nothing is attempted and nothing is logged.
  const devLogs = [];
  const r3d = await NB.applyNavigationBarStyle(async () => null, true, (l) => devLogs.push(l), { dev: true });
  const r3i = await NB.applyNavigationBarStyle(async () => NB.NAVIGATION_BAR_NOT_ANDROID, true, (l) => devLogs.push(l), { dev: true });
  check('navigation bar: in a development bundle "unavailable" is ONE log line; off Android it is "not-android" with nothing logged',
    r3d === 'unavailable' && r3i === 'not-android' && devLogs.length === 1 &&
      devLogs[0] === 'Navigation bar style not applied: neither the native module ShibaNavigationBar nor ExpoNavigationBar was found in this build.', JSON.stringify(devLogs));
  let threw = false;
  let r4;
  let r5;
  try {
    r4 = await NB.applyNavigationBarStyle(async () => ({ setStyle: async () => { throw new Error('setStyle rejected\nsecond line'); } }), true, (l) => logs.push(l));
    r5 = await NB.applyNavigationBarStyle(async () => { throw new Error('module load failed'); }, false, (l) => logs.push(l));
  } catch {
    threw = true;
  }
  check('navigation bar: a rejected setStyle or a failed load is "failed" with exactly one one-line log each, never a throw',
    !threw && r4 === 'failed' && r5 === 'failed' && logs.length === 2 && logs.every((l) => !l.includes('\n')) &&
      logs[0] === 'Navigation bar style not applied: setStyle rejected' && logs[1] === 'Navigation bar style not applied: module load failed', JSON.stringify(logs));
  // Every attempt's outcome is recorded for Settings → Developer, with a count
  // (a scheme change must add one), and the line says which it was.
  NB.resetNavigationBarStyleOutcome();
  const seen = [];
  const unsubscribe = NB.subscribeNavigationBarStyleOutcome(() => seen.push(NB.navigationBarStyleOutcome()));
  const before = NB.navigationBarOutcomeLine(NB.navigationBarStyleOutcome());
  await NB.applyNavigationBarStyle(async () => fake, false, () => undefined);
  const afterLight = NB.navigationBarOutcomeLine(NB.navigationBarStyleOutcome());
  await NB.applyNavigationBarStyle(async () => fake, true, () => undefined);
  const afterDark = NB.navigationBarOutcomeLine(NB.navigationBarStyleOutcome());
  await NB.applyNavigationBarStyle(async () => null, true, () => undefined);
  const afterMissing = NB.navigationBarOutcomeLine(NB.navigationBarStyleOutcome());
  await NB.applyNavigationBarStyle(async () => ({ setStyle: async () => { throw new Error('no current activity\nstack'); } }), false, () => undefined);
  const failedOutcome = NB.navigationBarStyleOutcome();
  const afterFailed = NB.navigationBarOutcomeLine(failedOutcome);
  await NB.applyNavigationBarStyle(async () => NB.NAVIGATION_BAR_NOT_ANDROID, false, () => undefined);
  const afterIos = NB.navigationBarOutcomeLine(NB.navigationBarStyleOutcome());
  unsubscribe();
  check('navigation bar: each attempt is recorded and announced to subscribers, with its attempt number and the style asked for',
    seen.length === 5 && seen.map((o) => o.attempts).join(',') === '1,2,3,4,5' && seen.map((o) => o.result).join(',') === 'applied,applied,unavailable,failed,not-android' &&
      seen.map((o) => o.style).join(',') === 'dark,light,light,dark,dark' && failedOutcome.detail === 'no current activity', JSON.stringify(seen));
  check('navigation bar: the Settings → Developer line, exactly, for each outcome (none off Android)',
    before === 'Navigation bar style: not applied yet in this session.' &&
      afterLight === 'Navigation bar style: setStyle("dark") of expo-navigation-bar succeeded (attempt 1 in this session; "dark" asks for dark buttons, "light" for light ones). The app\'s own module is not in this build, and on Android 14 this call was seen to have no effect once the status bar style is set.' &&
      afterDark === 'Navigation bar style: setStyle("light") of expo-navigation-bar succeeded (attempt 2 in this session; "dark" asks for dark buttons, "light" for light ones). The app\'s own module is not in this build, and on Android 14 this call was seen to have no effect once the status bar style is set.' &&
      afterMissing === 'Navigation bar style: unavailable, neither the app\'s ShibaNavigationBar module nor the ExpoNavigationBar native module was found in this build (attempt 3 in this session).' &&
      afterFailed === 'Navigation bar style: failed: no current activity (attempt 4 in this session).' && afterIos === null,
    JSON.stringify([before, afterLight, afterDark, afterMissing, afterFailed, afterIos]));
  const nbSrc = readApp('src/wallet/navigation-bar.ts');
  const loader = nbSrc.slice(nbSrc.indexOf('export async function loadNavigationBarNative'));
  const androidOnly = (src) => {
    const l = src.slice(src.indexOf('export async function loadNavigationBarNative'));
    const guard = l.indexOf("if (Platform.OS !== 'android') return NAVIGATION_BAR_NOT_ANDROID;");
    const lookup = l.indexOf('return pickNavigationBarNative((name) => requireOptionalNativeModule(name));');
    const pick = src.slice(src.indexOf('export function pickNavigationBarNative'), src.indexOf('function reactNative()'));
    return guard > 0 && lookup > guard && l.indexOf("await import('expo')") > guard &&
      pick.includes("if (local && typeof local.setNavigationBarAppearance === 'function') {") &&
      pick.includes("if (nav && typeof nav.setStyle === 'function') {") && /\n  return null;\n\}/.test(pick);
  };
  check('navigation bar: the loader returns NAVIGATION_BAR_NOT_ANDROID off Android before touching expo, and looks the module up with requireOptionalNativeModule (null, no throw, when absent)',
    androidOnly(nbSrc) && loader.length > 0);
  check('navigation bar: the failure path catches everything in applyNavigationBarStyle (one try / catch around load and setStyle)',
    /const style = navigationBarStyleFor\(dark\);[\s\S]{0,200}try \{\n\s+const native = await load\(\);[\s\S]*?await native\.setNavigationBarAppearance\(lightBarFor\(style\)\);[\s\S]*?await native\.setStyle\(style\);[\s\S]*?\} catch \(e\) \{/.test(nbSrc));
  // expo-navigation-bar's own entry throws at import when its native module
  // is missing (src/ExpoNavigationBar.android.ts, requireNativeModule), so no
  // app file may import the package itself.
  const { readdirSync: listNb, statSync: statNb } = await import('node:fs');
  const srcFiles = [];
  const walkNb = (dir) => {
    for (const name of listNb(new globalThis.URL(`../${dir}`, import.meta.url))) {
      const rel = `${dir}/${name}`;
      if (statNb(new globalThis.URL(`../${rel}`, import.meta.url)).isDirectory()) walkNb(rel);
      else if (/\.tsx?$/.test(name)) srcFiles.push(rel);
    }
  };
  walkNb('src');
  const appSources = [readApp('App.tsx'), ...srcFiles.map(readApp)];
  check(`navigation bar: no file (App.tsx and ${srcFiles.length} files under src) imports the expo-navigation-bar package (its entry throws when the native module is missing)`,
    appSources.every((src) => !/from 'expo-navigation-bar'|import\('expo-navigation-bar'\)|require\('expo-navigation-bar'\)/.test(src)));
  const app = readApp('App.tsx');
  const mounted = (src) =>
    src.includes('          <StatusBar style="auto" />\n          <NavigationBarStyle />\n') &&
    /function NavigationBarStyle\(\) \{\n\s+const theme = useTheme\(\);\n\s+React\.useEffect\(\(\) => \{\n(?:\s+\/\/[^\n]*\n)*\s+void applyNavigationBarStyle\(loadNavigationBarNative, theme\.dark, undefined, \{ dev: __DEV__ \}\);\n\s+\}, \[theme\.dark\]\);\n\s+return null;\n\}/.test(src);
  check('navigation bar: App.tsx mounts NavigationBarStyle beside the StatusBar component, applying the style at launch and on every scheme change (effect keyed on theme.dark)',
    mounted(app));
  const pkg = JSON.parse(readApp('package.json'));
  const bundled = JSON.parse(readApp('node_modules/expo/bundledNativeModules.json'));
  check('navigation bar: expo-navigation-bar is the version Expo SDK 57 pins (expo/bundledNativeModules.json)',
    pkg.dependencies['expo-navigation-bar'] === bundled['expo-navigation-bar'] && bundled['expo-navigation-bar'] === '~57.0.3', `${pkg.dependencies['expo-navigation-bar']} vs ${bundled['expo-navigation-bar']}`);
  // In-suite mutants, each must fail the check it targets.
  check('mutant caught: the component no longer mounted', !mounted(app.replace('          <NavigationBarStyle />\n', '')));
  check('mutant caught: the style applied only at launch (effect not keyed on the scheme)', !mounted(app.replace('}, [theme.dark]);\n  return null;\n}\n\n/**\n * Persistent orange', '}, []);\n  return null;\n}\n\n/**\n * Persistent orange')));
  check('mutant caught: the Android guard removed from the loader', !androidOnly(nbSrc.replace("if (Platform.OS !== 'android') return NAVIGATION_BAR_NOT_ANDROID;", '')));
  check('mutant caught (p23-build): the component no longer passes __DEV__ (a missing module would be silent again)',
    !mounted(app.replace('theme.dark, undefined, { dev: __DEV__ });', 'theme.dark);')));
  // Settings → Developer shows the line from the recorded outcome (pass p23-build finding 3).
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  const shown = (src) =>
    src.includes('const navigationBarOutcome = React.useSyncExternalStore(subscribeNavigationBarStyleOutcome, navigationBarStyleOutcome);') &&
    src.includes('const navigationBarLine = navigationBarOutcomeLine(navigationBarOutcome);') &&
    /\{pinCostMeasurementOffered\(evmChain\.caip2\) \? <PinCostMeasurement \/> : null\}\n(?:\s+\{\/\*[\s\S]*?\*\/\}\n)?\s+\{navigationBarLine !== null \? \(\n\s+<Text style=\{\[styles\.hint, \{ color: theme\.text \}\]\}>\{navigationBarLine\}<\/Text>\n\s+\) : null\}/.test(src);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: navigation bar: Settings → Developer shows the last attempt\'s line under the PIN hashing measurement, re-rendered after every attempt', shown(settingsSrc));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: mutant caught (p23-build): the Developer line not rendered', !shown(settingsSrc.replace('{navigationBarLine !== null ? (', '{false ? (')));

  // Pass p23-navbar: the wallet's own local module (app/modules/shiba-navigation-bar)
  // sets the bar's appearance through the platform API, which Android honours
  // after React Native's StatusBar has made the window APPEARANCE_CONTROLLED;
  // expo-navigation-bar's setStyle stays only as the fallback (Expo Go cannot
  // carry a local module). Every outcome now names the path that ran.
  // (1) The fallback order: the local module first, expo-navigation-bar only without it.
  const lookups = [];
  const localCalls = [];
  const expoCalls = [];
  const fakeLocal = { setNavigationBarAppearance: async (light) => { localCalls.push(light); return 'platform-api'; } };
  const fakeExpo = { setStyle: async (style) => { expoCalls.push(style); } };
  const both = NB.pickNavigationBarNative((name) => { lookups.push(name); return name === 'ShibaNavigationBar' ? fakeLocal : name === 'ExpoNavigationBar' ? fakeExpo : null; });
  const expoOnly = NB.pickNavigationBarNative((name) => (name === 'ExpoNavigationBar' ? fakeExpo : null));
  const localWithoutFunction = NB.pickNavigationBarNative((name) => (name === 'ShibaNavigationBar' ? {} : name === 'ExpoNavigationBar' ? fakeExpo : null));
  const neither = NB.pickNavigationBarNative(() => null);
  await both?.setNavigationBarAppearance?.(true);
  await expoOnly?.setStyle?.('dark');
  check('navigation bar (p23-navbar): the local ShibaNavigationBar module is chosen when the build has it, expo-navigation-bar only without it (or without its function), null with neither',
    NB.LOCAL_NAVIGATION_BAR_MODULE === 'ShibaNavigationBar' && NB.EXPO_NAVIGATION_BAR_MODULE === 'ExpoNavigationBar' &&
      typeof both.setNavigationBarAppearance === 'function' && both.setStyle === undefined && lookups.join(',') === 'ShibaNavigationBar' &&
      typeof expoOnly.setStyle === 'function' && expoOnly.setNavigationBarAppearance === undefined &&
      typeof localWithoutFunction.setStyle === 'function' && neither === null &&
      JSON.stringify(localCalls) === '[true]' && JSON.stringify(expoCalls) === '["dark"]', JSON.stringify({ lookups, localCalls, expoCalls }));
  const prefersLocal = (src) => {
    const pick = src.slice(src.indexOf('export function pickNavigationBarNative'), src.indexOf('function reactNative()'));
    const apply = src.slice(src.indexOf('export async function applyNavigationBarStyle'), src.indexOf('export function pickNavigationBarNative'));
    const localLookup = pick.indexOf('lookup(LOCAL_NAVIGATION_BAR_MODULE)');
    const expoLookup = pick.indexOf('lookup(EXPO_NAVIGATION_BAR_MODULE)');
    const localCall = apply.indexOf("typeof native.setNavigationBarAppearance === 'function'");
    const expoCall = apply.indexOf("typeof native.setStyle === 'function'");
    return localLookup > 0 && expoLookup > localLookup && localCall > 0 && expoCall > localCall;
  };
  check('navigation bar (p23-navbar): in source, the lookup and the call both try the local module before expo-navigation-bar', prefersLocal(nbSrc));
  check('mutant caught (p23-navbar): expo-navigation-bar looked up before the local module',
    !prefersLocal(nbSrc.replace('lookup(LOCAL_NAVIGATION_BAR_MODULE)', 'lookup(EXPO_NAVIGATION_BAR_MODULE_FIRST)').replace('lookup(EXPO_NAVIGATION_BAR_MODULE)', 'lookup(LOCAL_NAVIGATION_BAR_MODULE)').replace('lookup(EXPO_NAVIGATION_BAR_MODULE_FIRST)', 'lookup(EXPO_NAVIGATION_BAR_MODULE)')));
  // A native layer offering both functions: only the local one is called, with
  // light = true in light mode (dark buttons on a light bar) and false in dark mode.
  const bothCalls = [];
  const bothNative = { setNavigationBarAppearance: async (light) => { bothCalls.push(`local:${light}`); return 'platform-api'; }, setStyle: async (style) => { bothCalls.push(`expo:${style}`); } };
  await NB.applyNavigationBarStyle(async () => bothNative, false, () => undefined);
  await NB.applyNavigationBarStyle(async () => bothNative, true, () => undefined);
  check('navigation bar (p23-navbar): with both functions only the local one runs; light mode asks for a light bar (light = true), dark mode for a dark one',
    bothCalls.join(',') === 'local:true,local:false' && NB.lightBarFor('dark') === true && NB.lightBarFor('light') === false, bothCalls.join(','));
  check('mutant caught (p23-navbar): the light-bar argument inverted', !/export function lightBarFor\(style: NavigationBarButtonStyle\): boolean \{\n\s+return style === 'dark';\n\}/.test(nbSrc.replace("return style === 'dark';", "return style === 'light';")) &&
    /export function lightBarFor\(style: NavigationBarButtonStyle\): boolean \{\n\s+return style === 'dark';\n\}/.test(nbSrc));
  // (2) The outcome's new field: which path ran, and the line naming it.
  NB.resetNavigationBarStyleOutcome();
  const answering = (answer) => async () => ({ setNavigationBarAppearance: async () => answer });
  const pathRows = [];
  const pathLogs = [];
  for (const [load, dark] of [[answering('platform-api'), true], [answering('compat-flag'), false], [answering('unsupported'), true], [answering('surprise'), false],
    [async () => fakeExpo, true], [async () => null, false], [async () => ({ setNavigationBarAppearance: async () => { throw new Error('The window has no insets controller yet\nstack'); } }), true]]) {
    const r = await NB.applyNavigationBarStyle(load, dark, (l) => pathLogs.push(l));
    const o = NB.navigationBarStyleOutcome();
    pathRows.push({ r, result: o.result, path: o.path, detail: o.detail, line: NB.navigationBarOutcomeLine(o) });
  }
  check('navigation bar (p23-navbar): each outcome records which path ran (platform API, compat flag, expo-navigation-bar) and null when nothing was set',
    pathRows.map((x) => `${x.result}/${x.path}`).join(',') ===
      'applied/platform-api,applied/compat-flag,unsupported/null,failed/null,applied/expo-navigation-bar,unavailable/null,failed/null' &&
      pathRows[3].detail === 'the ShibaNavigationBar module answered "surprise"' && pathRows[6].detail === 'The window has no insets controller yet' &&
      pathLogs.length === 2 && pathLogs.every((l) => !l.includes('\n')), JSON.stringify(pathRows));
  check('navigation bar (p23-navbar): the Settings → Developer line names the path, exactly',
    pathRows[0].line === 'Navigation bar style: "light" set through the platform API, WindowInsetsController.setSystemBarsAppearance (attempt 1 in this session; "dark" asks for dark buttons, "light" for light ones).' &&
      pathRows[1].line === 'Navigation bar style: "dark" set through the compat flag SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR, which Android 8 to 11 read (attempt 2 in this session; "dark" asks for dark buttons, "light" for light ones).' &&
      pathRows[2].line === 'Navigation bar style: not changed, Android 7 has no light navigation-bar appearance (attempt 3 in this session).' &&
      pathRows[3].line === 'Navigation bar style: failed: the ShibaNavigationBar module answered "surprise" (attempt 4 in this session).' &&
      pathRows[4].line.startsWith('Navigation bar style: setStyle("light") of expo-navigation-bar succeeded (attempt 5 in this session;'),
    JSON.stringify(pathRows.map((x) => x.line)));
  const recordsPath = (src) =>
    /lastOutcome = Object\.freeze\(\{ result, style, path, detail, attempts: /.test(src) &&
    /if \(answer === 'platform-api' \|\| answer === 'compat-flag'\) \{\n\s+result = 'applied';\n\s+path = answer;/.test(src) &&
    /result = 'applied';\n\s+path = 'expo-navigation-bar';/.test(src) &&
    src.includes("if (outcome.path === 'platform-api') return t('settings.navBar.appliedPlatform'") &&
    src.includes("if (outcome.path === 'compat-flag') return t('settings.navBar.appliedCompat'");
  check('navigation bar (p23-navbar): in source, the path is stored with every outcome and chooses the line', recordsPath(nbSrc));
  check('mutant caught (p23-navbar): the platform-API path not recorded', !recordsPath(nbSrc.replace('        path = answer;\n', '')));
  // (3) The local module itself: linked from app/modules, Android only, the
  // platform API on API 31 and up (React Native's own switch point for its
  // status bar), on the main thread; its JavaScript name is the one looked up.
  const moduleConfig = JSON.parse(readApp('modules/shiba-navigation-bar/expo-module.config.json'));
  const kotlin = readApp('modules/shiba-navigation-bar/android/src/main/java/expo/modules/shibanavigationbar/ShibaNavigationBarModule.kt');
  const gradle = readApp('modules/shiba-navigation-bar/android/build.gradle');
  const moduleOk = (kt) =>
    JSON.stringify(moduleConfig) === JSON.stringify({ platforms: ['android'], android: { modules: ['expo.modules.shibanavigationbar.ShibaNavigationBarModule'] } }) &&
    kt.includes('class ShibaNavigationBarModule : Module()') && kt.includes(`Name("${NB.LOCAL_NAVIGATION_BAR_MODULE}")`) &&
    kt.includes('AsyncFunction("setNavigationBarAppearance") { light: Boolean ->') &&
    kt.includes('if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {') &&
    kt.includes('val bit = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS') && kt.includes('controller.setSystemBarsAppearance(if (light) bit else 0, bit)') &&
    kt.includes('if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {') && kt.includes('return@AsyncFunction "compat-flag"') && kt.includes('return@AsyncFunction "unsupported"') &&
    kt.includes('}.runOnQueue(Queues.MAIN)') &&
    gradle.includes("id 'expo-module-gradle-plugin'") && gradle.includes('namespace "expo.modules.shibanavigationbar"') && gradle.includes("versionName '1.0.0'") &&
    !/\bdependencies\s*\{/.test(gradle);
  check('navigation bar (p23-navbar): the local module is Android only, named ShibaNavigationBar, uses setSystemBarsAppearance on API 31 and up (the navigation-bar bit only) and the compat flag on API 26-30, on the main thread, with no extra dependency', moduleOk(kotlin));
  check('mutant caught (p23-navbar): the module renamed away from the name the app looks up', !moduleOk(kotlin.replace('Name("ShibaNavigationBar")', 'Name("ShibaNavBar")')));
}

// Phase 28 item 2: Settings → Developer carries the "Use Bitcoin signet" switch after the Solana devnet one, labelled
// by its visible text once (the switch's own label), with its off and on notes from the string table.
{
  const { readFileSync } = await import('node:fs');
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  const ok = (src) =>
    src.includes('accessibilityLabel={bitcoinSignetText.switchLabel()}') && src.includes('accessibilityState={{ checked: bitcoinSignet }}') &&
    src.includes('onValueChange={(v) => void setBitcoinSignet(v)}') && src.indexOf('setBitcoinSignet(v)') > src.indexOf('setSolanaDevnet(v)') &&
    src.includes('{bitcoinSignet ? bitcoinSignetText.onNote() : bitcoinSignetText.offNote()}');
// Not a wiring pin (decided for an index of Settings): the switch must call its own setter, not the Solana one;
// the order is inside DeveloperSection, which an index moves whole, and the reading covers every part of Settings.
  check('phase 28: the Bitcoin signet switch in Settings → Developer, after Solana devnet, with its notes (source)', ok(settingsSrc));
  check('mutant caught (phase 28): the switch wired to the Solana setter', !ok(settingsSrc.replace('onValueChange={(v) => void setBitcoinSignet(v)}', 'onValueChange={(v) => void setSolanaDevnet(v)}')));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

import { AsyncStorage, readStoreItem, writeStoreItem, STORE_KEYS, type KeyValueStore } from '../wallet/store-keys.ts';
// Explicit .ts extension: scripts/check-devmode.mjs loads this module under
// Node's type stripping, which resolves relative specifiers literally.
import { EVM_SEPOLIA, evmProfileFor, isCustomNetworkId, isTestProfileId, type EvmNetworkChoice, type TestNetworkId } from './evm-chain.ts';
import { ensureCustomNetworksLoaded } from '../wallet/custom-networks.ts';
import { t } from '../i18n/index.ts';

/**
 * App preferences (phase 4, items 5 + 6; phase 6, item 2; phase 10, item
 * 3): the developer test-network choice, the balance-privacy toggle, the
 * auto-lock threshold,
 * the fiat-display toggle and the app-wide screen protection (phase 17). All of them are
 * plain configuration, not secrets, so they live in AsyncStorage like the
 * endpoint overrides (config/networks.ts) — never in the secure store,
 * which holds only the mnemonic (wallet/storage.ts).
 *
 * Every function takes an injectable KeyValueStore so
 * scripts/check-devmode.mjs can exercise the exact store logic under Node
 * with an in-memory map (the aa.ts / tokens.ts pattern). Corrupt JSON or
 * unavailable storage falls back to the defaults without overwriting the
 * stored value.
 */

/** The store type, declared once in wallet/store-keys.ts (wallet/prices.ts imports it from here). */
export type { KeyValueStore };

/** Device-wide (shared by every wallet on the phone): wallet/store-keys.ts. */
const PREFS_KEY = STORE_KEYS.prefs.name;

export interface AppPrefs {
  /**
   * The Developer network choice (phase 10, item 3; feature 33): null =
   * Ethereum mainnet everywhere, otherwise the CAIP-2 id of the test profile
   * in use (config/evm-chain.ts EVM_TEST_PROFILES) or of a network the user
   * added (wallet/custom-networks.ts). The field keeps its old name; a
   * custom network may be a MAIN network — whether the active network is a
   * test network is the profile's `testnet` flag (evmProfileFor), never this
   * field.
   */
  testNetwork: EvmNetworkChoice | null;
  /**
   * Always equal to `testNetwork !== null`: true while the EVM slot is on any
   * network other than Ethereum mainnet. The name dates from phase 4, when
   * Sepolia was the only other network; it is kept (and still stored) so
   * installs from before `testNetwork` keep working. Migration: a stored
   * `sepolia: true` without `testNetwork` reads as Sepolia. It does NOT mean
   * "test funds" once a custom main network is chosen; screens that say
   * "test" read evmChain.testnet.
   */
  sepolia: boolean;
  /** Mask all displayed amounts as •••• (item 5.2). */
  hideAmounts: boolean;
  /**
   * Auto-lock threshold in milliseconds, or null for off (item 5.1). The
   * app locks behind the biometric gate when it returns from background
   * after at least this long. Only meaningful on devices where
   * localAuthAvailable() is true — Settings hides the option otherwise.
   */
  autoLockMs: number | null;
  /**
   * Show fiat (USD) values next to crypto amounts (phase 6, item 2).
   * Default ON. Prices come from CoinGecko (wallet/prices.ts); turning this
   * off stops every price request — the price hook checks it before any
   * network call, so with it off CoinGecko is never contacted.
   */
  showFiat: boolean;
  /**
   * App-wide screen protection (phase 17 item 0; the Chairperson's decision
   * of 2026-10-10). Default ON: the whole app is protected from screenshots,
   * screen recording and the app-switcher preview (wallet/screen-protection.ts
   * applies it). Turning it off releases only the app-wide protection; the
   * screens that show the recovery phrase or a private key keep their own.
   * Any stored value that is not a boolean reads as ON.
   */
  screenProtection: boolean;
  /**
   * Local reminders (phase 17 item 2; wallet/notifications.ts). Default OFF:
   * a notification is an opt-in. Only an explicit stored `true` reads as on.
   */
  notifications: boolean;
  /**
   * The Solana slot on DEVNET instead of mainnet (phase 24 item 1; Settings →
   * Developer → "Use Solana devnet"). Default OFF, and only an explicit stored
   * `true` reads as on, so nobody's Solana row moves without a choice. While
   * it is on, the Solana row, its sends, its history and its tracked tokens
   * all use Solana devnet (config/defaults.ts SOLANA_DEVNET_NETWORK). It is
   * separate from `testNetwork`, which chooses only the EVM network.
   */
  solanaDevnet: boolean;
  /**
   * The Bitcoin slot on SIGNET instead of mainnet (phase 28 item 2; Settings
   * → Developer → "Use Bitcoin signet"). Default OFF, and only an explicit
   * stored `true` reads as on, as for `solanaDevnet`. While it is on, the
   * Bitcoin row, its address (BIP-84 with coin type 1, m/84'/1'/N'/0/0),
   * receive, sends, history and Max all use Bitcoin signet
   * (config/defaults.ts BITCOIN_SIGNET_NETWORK). Dogecoin is not affected.
   */
  bitcoinSignet: boolean;
  /**
   * The answer to the test-mode question (phase 36, slice 36-29;
   * docs/OPEN_ITEMS.md H-28): 'on' (test networks everywhere), 'off' (main
   * networks everywhere) or 'later' (dismissed, every chain stays where it
   * was). Absent when the question was never answered, and absent from the
   * result whenever the stored value is not one of the three, so a record
   * without an answer reads exactly as it read before the field existed.
   *
   * The answer does not choose a network by itself: `testNetwork`,
   * `solanaDevnet` and `bitcoinSignet` stay the only source of every
   * network, for this build and for an older one. What the answer means is
   * testModeOf below: it counts only while the three agree with it.
   * Nothing in the app writes it yet (the first patch of the slice).
   */
  testMode?: TestModeAnswer;
}

/** An answer to the test-mode question. */
export type TestModeAnswer = 'on' | 'off' | 'later';

export const DEFAULT_PREFS: AppPrefs = {
  testNetwork: null,
  sepolia: false,
  hideAmounts: false,
  autoLockMs: null,
  showFiat: true,
  screenProtection: true,
  notifications: false,
  solanaDevnet: false,
  bitcoinSignet: false,
};

/** The selectable auto-lock thresholds: off, 1 minute, 5 minutes. */
export const AUTO_LOCK_CHOICES: { label: string; ms: number | null }[] = [
  { label: 'Off', ms: null },
  { label: '1 min', ms: 60_000 },
  { label: '5 min', ms: 300_000 },
];

function sanitize(parsed: unknown): AppPrefs {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ...DEFAULT_PREFS };
  }
  const p = parsed as Record<string, unknown>;
  const autoLockOk =
    p.autoLockMs === null || AUTO_LOCK_CHOICES.some((c) => c.ms === p.autoLockMs);
  const testNetwork = sanitizeTestNetwork(p);
  const testMode = sanitizeTestMode(p.testMode);
  return {
    testNetwork,
    sepolia: testNetwork !== null,
    hideAmounts:
      typeof p.hideAmounts === 'boolean' ? p.hideAmounts : DEFAULT_PREFS.hideAmounts,
    autoLockMs: autoLockOk ? (p.autoLockMs as number | null) : DEFAULT_PREFS.autoLockMs,
    showFiat: typeof p.showFiat === 'boolean' ? p.showFiat : DEFAULT_PREFS.showFiat,
    screenProtection:
      typeof p.screenProtection === 'boolean' ? p.screenProtection : DEFAULT_PREFS.screenProtection,
    notifications: p.notifications === true,
    solanaDevnet: p.solanaDevnet === true,
    bitcoinSignet: p.bitcoinSignet === true,
    // Only a valid answer adds the field: a record without one keeps exactly
    // the fields it had before the field existed.
    ...(testMode === undefined ? {} : { testMode }),
  };
}

/** A stored answer to the test-mode question, or undefined for anything that is not one of the three. */
function sanitizeTestMode(value: unknown): TestModeAnswer | undefined {
  return value === 'on' || value === 'off' || value === 'later' ? value : undefined;
}

/**
 * The network choice from stored (or patched) preferences:
 *  - a recognised test profile id in `testNetwork` wins;
 *  - so does the id of a REGISTERED custom network (feature 33; loadPrefs
 *    hydrates the registry before this runs, so a stored custom choice is
 *    recognised); the id of a custom network that is no longer registered
 *    is treated like any other unknown id below;
 *  - `testNetwork: null` means mainnet;
 *  - otherwise (no `testNetwork` field — an install from before Base Sepolia
 *    existed — or an id this build does not know) the legacy boolean
 *    decides: `sepolia: true` → Sepolia, anything else → mainnet. A damaged
 *    id therefore never moves a test-mode user onto mainnet while the
 *    stored boolean still says test mode.
 */
function sanitizeTestNetwork(p: Record<string, unknown>): EvmNetworkChoice | null {
  if (isTestProfileId(p.testNetwork)) return p.testNetwork;
  if (isCustomNetworkId(p.testNetwork)) return p.testNetwork;
  if (p.testNetwork === null) return null;
  return p.sepolia === true ? (EVM_SEPOLIA.caip2 as TestNetworkId) : null;
}

/**
 * Loads the preferences, falling back to defaults on any storage problem.
 *
 * It first makes sure the custom-network registry (config/evm-chain.ts) is
 * hydrated from the same store (wallet/custom-networks.ts
 * ensureCustomNetworksLoaded: read once per store, then kept in step by
 * that module's own writes), so a stored custom-network choice is
 * recognised here and every caller that resolves the active network from
 * these preferences — evmProfileFor, config/networks.ts, wallet/tokens.ts —
 * already sees the custom profiles. This is the single read path.
 */
export async function loadPrefs(store: KeyValueStore = AsyncStorage): Promise<AppPrefs> {
  return (await readPrefsRecord(store)).prefs;
}

/**
 * Whether the stored preference record is absent (nothing stored: a new
 * install, or a phone where no preference was ever saved), readable, or
 * unreadable (stored but failing to read: the store threw, the value is
 * empty, is not JSON, or is JSON that is not an object). In every
 * unreadable case loadPrefs falls back to the defaults, that is, main
 * networks everywhere; the test-mode question is not shown over such a
 * record (testModeQuestionShown).
 */
export type PrefsRecordState = 'absent' | 'readable' | 'unreadable';

/**
 * loadPrefs with the state of the record beside it. `prefs` is exactly what
 * loadPrefs returns for the same store (loadPrefs is this function's
 * `prefs`), so telling the three states apart changes no caller's result.
 */
export async function readPrefsRecord(
  store: KeyValueStore = AsyncStorage,
): Promise<{ prefs: AppPrefs; record: PrefsRecordState }> {
  await ensureCustomNetworksLoaded(store);
  try {
    const raw = await readStoreItem(store, PREFS_KEY);
    if (raw === null) return { prefs: { ...DEFAULT_PREFS }, record: 'absent' };
    if (raw === '') return { prefs: { ...DEFAULT_PREFS }, record: 'unreadable' };
    const parsed = JSON.parse(raw) as unknown;
    const isRecord = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
    return { prefs: sanitize(parsed), record: isRecord ? 'readable' : 'unreadable' };
  } catch {
    return { prefs: { ...DEFAULT_PREFS }, record: 'unreadable' };
  }
}

/** The stored preferences with `patch` applied, as savePrefs writes them. */
function mergePrefs(current: AppPrefs, patch: Partial<AppPrefs>): AppPrefs {
  const merged: Record<string, unknown> = { ...current, ...patch };
  if (patch.testNetwork === undefined && typeof patch.sepolia === 'boolean') {
    // A boolean-only patch (the original Sepolia toggle's setter): off means
    // mainnet; on keeps the test network already chosen, else Sepolia.
    merged.testNetwork = patch.sepolia ? (current.testNetwork ?? EVM_SEPOLIA.caip2) : null;
  }
  // When both are given, testNetwork wins and `sepolia` is re-derived from it.
  return sanitize(merged);
}

/** Merges a partial update into the stored preferences and returns the result. */
export async function savePrefs(
  patch: Partial<AppPrefs>,
  store: KeyValueStore = AsyncStorage,
): Promise<AppPrefs> {
  const current = await loadPrefs(store);
  const next = mergePrefs(current, patch);
  await writeStoreItem(store, PREFS_KEY, JSON.stringify(next));
  return next;
}

// ---------------------------------------------------------------------------
// The one test mode (phase 36, slice 36-29; docs/OPEN_ITEMS.md H-28)
// ---------------------------------------------------------------------------

/** True when the EVM choice is a test network (a test profile, or a network the user added that counts as one). */
export function evmChoiceIsTest(choice: EvmNetworkChoice | null): boolean {
  return evmProfileFor(choice).testnet;
}

/**
 * The effective test mode: 'on' only when the stored answer is 'on' AND the
 * EVM choice, Solana and Bitcoin are all on test networks; 'off' only when
 * the answer is 'off' AND all three are on main networks; otherwise null,
 * "not chosen": no answer, 'later', or an answer the stored networks
 * contradict (an older build changed a switch). Only the effective mode is
 * acted on, so a chain is never read on a network other than the one the
 * three stored fields name.
 */
export function testModeOf(
  prefs: Pick<AppPrefs, 'testMode' | 'testNetwork' | 'solanaDevnet' | 'bitcoinSignet'>,
): 'on' | 'off' | null {
  if (prefs.testMode === 'on' && evmChoiceIsTest(prefs.testNetwork) && prefs.solanaDevnet && prefs.bitcoinSignet) return 'on';
  if (prefs.testMode === 'off' && !evmChoiceIsTest(prefs.testNetwork) && !prefs.solanaDevnet && !prefs.bitcoinSignet) return 'off';
  return null;
}

/**
 * What an answer writes, from the current preferences:
 *  - 'on': the EVM choice is kept when it is a test network, else Ethereum
 *    Sepolia; Solana devnet; Bitcoin signet;
 *  - 'off': the EVM choice is kept when it is a main network the user
 *    added, else Ethereum mainnet (null); Solana and Bitcoin on mainnet;
 *  - 'later': the answer alone; every chain stays where it was.
 */
export function testModeAnswerPatch(current: AppPrefs, answer: TestModeAnswer): Partial<AppPrefs> {
  if (answer === 'later') return { testMode: 'later' };
  if (answer === 'on') {
    return {
      testNetwork: evmChoiceIsTest(current.testNetwork) ? current.testNetwork : (EVM_SEPOLIA.caip2 as TestNetworkId),
      solanaDevnet: true,
      bitcoinSignet: true,
      testMode: 'on',
    };
  }
  return {
    testNetwork: current.testNetwork !== null && !evmChoiceIsTest(current.testNetwork) ? current.testNetwork : null,
    solanaDevnet: false,
    bitcoinSignet: false,
    testMode: 'off',
  };
}

/**
 * Saves an answer to the test-mode question: ONE write of the whole record
 * (the answer and the three network fields together), then the record is
 * read back. `saved` is true only when the record read back carries the
 * answer: for 'on' and 'off', when its effective mode is that answer. When
 * it is false, `prefs` is what the store holds, and the networks are what
 * it says. A write that throws rejects, and the record is as it was.
 * Nothing in the app calls this yet (the first patch of slice 36-29).
 */
export async function saveTestModeAnswer(
  answer: TestModeAnswer,
  store: KeyValueStore = AsyncStorage,
): Promise<{ saved: boolean; prefs: AppPrefs }> {
  const current = await loadPrefs(store);
  await savePrefs(testModeAnswerPatch(current, answer), store);
  const back = await readPrefsRecord(store);
  const saved = answer === 'later' ? back.prefs.testMode === 'later' : testModeOf(back.prefs) === answer;
  return { saved, prefs: back.prefs };
}

/** The fields that choose a network: what the network setters of wallet/PrefsContext.tsx save. */
export type NetworkChoicePatch = Partial<Pick<AppPrefs, 'testNetwork' | 'sepolia' | 'solanaDevnet' | 'bitcoinSignet'>>;

/**
 * Refusal of a network change that would leave the chosen test mode.
 * The message is, for now, the existing entry "The network was not
 * changed": this refusal cannot be reached until the question can be
 * answered, and the second patch of slice 36-29 gives it words of its own.
 */
export class TestModeScopeError extends Error {
  constructor() {
    super(t('bridge.networkNotChanged'));
    this.name = 'TestModeScopeError';
  }
}

/**
 * The scope rule: while the effective mode is 'on' or 'off', a change of a
 * network field is allowed only when the mode stays what it is (in 'on',
 * from one test network to another, as Bridge's switch does; in 'off', among
 * the main networks). While the mode is not chosen, every change is allowed,
 * exactly as before the mode existed.
 */
export function networkChoiceAllowed(current: AppPrefs, patch: NetworkChoicePatch): boolean {
  const mode = testModeOf(current);
  if (mode === null) return true;
  return testModeOf(mergePrefs(current, patch)) === mode;
}

/**
 * Saves a network change under the scope rule: throws TestModeScopeError
 * (writing nothing) when networkChoiceAllowed refuses it; otherwise it is
 * savePrefs, and where the mode is not chosen it writes exactly what
 * savePrefs writes.
 */
export async function saveNetworkChoice(
  patch: NetworkChoicePatch,
  store: KeyValueStore = AsyncStorage,
): Promise<AppPrefs> {
  const current = await loadPrefs(store);
  if (!networkChoiceAllowed(current, patch)) throw new TestModeScopeError();
  return savePrefs(patch, store);
}

/**
 * Whether the test-mode question may be shown: once the preferences are
 * read, while the app is not locked, with a wallet, over a record that is
 * absent or readable (never over one that cannot be read, whose networks
 * are the defaults' and not the user's), and only while no answer is
 * stored. So it is asked once: 'later', 'on' and 'off' each end it. Nothing
 * draws the question yet (the second patch of slice 36-29).
 */
export function testModeQuestionShown(input: {
  prefsReady: boolean;
  unlocked: boolean;
  hasWallet: boolean;
  record: PrefsRecordState;
  testMode: TestModeAnswer | undefined;
}): boolean {
  return input.prefsReady && input.unlocked && input.hasWallet && input.record !== 'unreadable' && input.testMode === undefined;
}

/**
 * Balance-privacy mask (item 5.2): every amount display goes through this
 * helper so the masked form is uniform. The symbol/ticker next to an
 * amount stays visible — hiding WHICH asset a row is would make the list
 * unusable; hiding HOW MUCH is the point.
 */
export function maskAmount(display: string, hidden: boolean): string {
  return hidden ? '••••' : display;
}

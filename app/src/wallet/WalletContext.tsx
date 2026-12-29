import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import type { DerivedAccount } from '@shiba-wallet/core';
import {
  bindSecureStore,
  deriveRecordsBackupKey as deriveRecordsBackupKeyInVault,
  RECORDS_BACKUP_PROMPTS,
  nativeSecureStoreBackend,
  readPhrase,
} from './storage';
import { IMPORTED_NAME_SUFFIX, WATCH_ONLY_NAME_SUFFIX } from './account-ids';
import { requireLocalAuth } from './biometric';
import type { LockKind, PinCountdown, PinSlot } from './pin';
import type { ForgetSenderOutcome } from './pending-transactions';
import { usePrefs } from './PrefsContext';
import { t } from '../i18n/index';
import { withBitcoinSignetRow, type SignetAddress } from './bitcoin-signet';
import type { AccountsState, ChainAccount } from './accounts';
import { useWalletListeners } from './wallet-provider/useWalletListeners';
import { useLaunchLoader } from './wallet-provider/useLaunchLoader';
import { useLockActions } from './wallet-provider/useLockActions';
import { useWalletCreation } from './wallet-provider/useWalletCreation';
import { useAccountActions } from './wallet-provider/useAccountActions';
import { useCommitAccounts, useSigning } from './wallet-provider/signing';
import { useWipe } from './wallet-provider/useWipe';
import { EVM_SLOT, cachePublic, derivePublic, derivedIndices } from './wallet-provider/rows';

export type { ChainAccount } from './accounts';

// The one place the native secure-store module is handed to ./storage.ts,
// which owns every read and write of key material (see its header). Done at
// module load so the vault exists before any screen (e.g. the Sessions
// screen's sessionKeyVault) can use it.
bindSecureStore(nativeSecureStoreBackend(SecureStore));

export type WalletStatus = 'loading' | 'no-wallet' | 'ready';

/** One account of the wallet as the UI lists it (public data only). */
export interface AccountView {
  /**
   * Derivation index (docs/ARCHITECTURE.md ADR D8) for an account from the
   * recovery phrase; for an imported account, its id in the imported range
   * (./account-ids.ts), which is not a derivation index.
   */
  index: number;
  /**
   * The name every screen shows. For an imported account it always ends in
   * IMPORTED_NAME_SUFFIX (" (imported key)"), so no screen can show the
   * account without saying where its key came from (ADR D9).
   */
  name: string;
  /** The name as stored (what Rename edits). */
  storedName: string;
  hidden: boolean;
  /** True for an account whose key was imported: the recovery phrase does NOT back it up. */
  imported: boolean;
  /**
   * True for a watch-only account (feature 10): an address with NO key in
   * this wallet. Such an account is never in `accountList` (only in
   * `watchOnlyAccounts`), can be the active account, and every signing path
   * refuses it.
   */
  watchOnly: boolean;
  /**
   * True for a multi-signature account (feature 24; listed since phase 18
   * item 3): a Kernel account no single key of this wallet controls. Like a
   * watch-only account it is never in `accountList` (only in
   * `multisigAccounts`), can be the active account, and every signing path
   * refuses it; its operations are built on the Multisig screen.
   */
  multisig: boolean;
  /**
   * For a multisig account: its record's network, this wallet's signer for
   * it and its shape label; null for every other account. `name` is the
   * shape label too ("Multisig 2 (2-of-3)").
   */
  multisigInfo: MultisigAccountInfo | null;
  /**
   * The account's EVM address (m/44'/60'/0'/0/index for a phrase account,
   * the imported key's address otherwise), or null if not known yet.
   */
  evmAddress: string | null;
}

/** What the account views know about a multisig account (public data from its record). */
export interface MultisigAccountInfo {
  /** CAIP-2 network the record belongs to; the Multisig screen builds its operations only there. */
  chain: string;
  /** This wallet's signer for it (a recovery-phrase account's EVM address). */
  localSigner: string;
  /** "Multisig 2 (2-of-3)". */
  label: string;
}

/** What importPrivateKey did. */
export interface ImportKeyResult {
  account: AccountView;
  /** Set when the key could not be put in biometric-protected storage although the phrase is (platform words). */
  protectionDetail: string | null;
}

interface WalletContextValue {
  status: WalletStatus;
  /**
   * The ACTIVE account's addresses on the launch chains; empty until
   * status is 'ready'. Every screen reads its addresses from here, so an
   * account switch re-targets balances, receive, send, activity, swap
   * and WalletConnect at once.
   */
  accounts: ChainAccount[];
  /**
   * Phase 28 item 2: true while "Use Bitcoin signet" is on and the active
   * recovery-phrase account's signet address is not known on this phone yet
   * (its Bitcoin row is then left out of `accounts`).
   */
  bitcoinSignetPending: boolean;
  /**
   * Works out every listed phrase account's missing Bitcoin signet address
   * from one opening of the phrase (one device prompt when it is protected);
   * resolves to how many were added. Rejects with the phrase error when the
   * prompt is cancelled or the phrase cannot be opened.
   */
  deriveBitcoinSignetAddresses: () => Promise<number>;
  /** The active account (possibly a watch-only one); null until status is 'ready'. */
  activeAccount: AccountView | null;
  /**
   * Every account this wallet holds a KEY for (recovery-phrase and imported
   * accounts), ascending by index, hidden ones included. Watch-only
   * accounts are deliberately NOT in this list: every caller that treats
   * this list as "your own accounts" (the risk card, own-address labels,
   * WalletConnect bindings, guardians and owner changes) must never count
   * an address the wallet cannot sign for. They are in `watchOnlyAccounts`.
   */
  accountList: AccountView[];
  /** The watch-only accounts (feature 10), ascending by id; no key exists for any of them. */
  watchOnlyAccounts: AccountView[];
  /**
   * The multi-signature accounts (feature 24), ascending by id, one per
   * record of the multisig store; no single key of this wallet signs for
   * any of them, so they are never in `accountList`.
   */
  multisigAccounts: AccountView[];
  /**
   * True when the account list saved on this phone cannot be read by this
   * version of the app (./accounts.ts `unreadable`): the lists above are
   * then the first account plus what launch rebuilt (imported keys and
   * multisigs), every change to the list is refused, and Settings → Accounts
   * offers "Reset account list". False until the list is loaded.
   */
  accountListUnreadable: boolean;
  /**
   * Removes a saved account list that cannot be read and loads the list
   * again as launch does (the imported keys and multisigs reconciled back in
   * and saved). The screen must have asked for a confirmation that says what
   * a reset loses. A list that can be read is left alone and false is
   * returned; true when the saved list was removed.
   */
  resetAccountList: () => Promise<boolean>;
  /** The account (from `accountList`, never a watch-only one) whose EVM address this is, or null. */
  accountForEvmAddress: (address: string) => AccountView | null;
  /** Makes a visible account the active one (persisted). */
  switchAccount: (index: number) => Promise<void>;
  /** Creates the next account (never reusing an index); does not switch. */
  addAccount: (name?: string | null) => Promise<AccountView>;
  renameAccount: (index: number, name: string) => Promise<void>;
  /**
   * Adds a watch-only account for an EVM address (feature 10): validated by
   * the send flow's validateRecipient, refused when it is already one of
   * this wallet's accounts or already watched. Stores public data only.
   * Does not switch to it.
   */
  addWatchOnly: (address: string, name?: string | null) => Promise<AccountView>;
  /**
   * Removes a non-active watch-only account (nothing secret is deleted) and,
   * since phase 26 item 4, its entries in the pending list (best effort; the
   * outcome is returned so the screen can name a failure).
   */
  removeWatchOnly: (index: number) => Promise<ForgetSenderOutcome>;
  /** Hides a non-active account other than the first; keys are unaffected. */
  hideAccount: (index: number) => Promise<void>;
  unhideAccount: (index: number) => Promise<void>;
  /**
   * Validates an EVM private key (engine code), refuses one already in the
   * wallet, stores it through ./storage.ts and adds an "Imported N"
   * account. Does not switch to it. The caller must clear its own copy of
   * the input afterwards.
   */
  importPrivateKey: (input: string, name?: string | null) => Promise<ImportKeyResult>;
  /**
   * Deletes an imported account's key from this phone and removes the
   * account. The screen must have asked for an explicit confirmation that
   * states the consequence. The active account cannot be removed. Since
   * phase 26 item 4 its entries in the pending list are forgotten too (best
   * effort; the outcome is returned so the screen can name a failure).
   */
  removeImportedAccount: (index: number) => Promise<ForgetSenderOutcome>;
  /**
   * Reads an imported account's private key for display (Settings), after
   * the caller's requireLocalAuth gate for that key. null when it could not
   * be opened (the error message is thrown instead when there is one).
   */
  revealImportedKey: (index: number) => Promise<string>;
  /**
   * Mnemonic generated by beginCreate and not yet persisted. Held only in
   * memory while the user completes the backup flow.
   */
  pendingMnemonic: string | null;
  /** Generates a fresh mnemonic for the create-wallet flow (not persisted yet). */
  beginCreate: () => void;
  /** Discards a pending mnemonic without persisting it. */
  cancelCreate: () => void;
  /** Persists the pending mnemonic after the backup quiz and unlocks the wallet. */
  confirmCreate: () => Promise<void>;
  /** Validates and persists a user-supplied mnemonic, then unlocks the wallet. */
  importExisting: (mnemonic: string) => Promise<void>;
  /** Reads the mnemonic back from secure storage (Settings reveal). */
  revealMnemonic: () => Promise<string | null>;
  /**
   * Re-derives the ACTIVE account's signing key for one chain and hands it
   * to fn for the duration of one signing operation. `expectAddress` is
   * the address the operation was prepared for (the confirm screen's
   * "From"): if the active account's key does not control exactly that
   * address — e.g. the account was switched after the quote — nothing is
   * signed and the call throws. Keys are never kept resident: the seed is
   * zeroed before this resolves, and the DerivedAccount (whose sign
   * closure captures the private key) must not be stored by callers.
   */
  signWith: <T>(
    chainId: string,
    expectAddress: string,
    fn: (account: DerivedAccount) => Promise<T>,
  ) => Promise<T>;
  /** Deletes the mnemonic from secure storage and resets to onboarding. */
  wipe: () => Promise<void>;
  /**
   * APP PIN (duress wallet Stage 2; ./pin.ts, ./duress.ts). True from launch
   * until a PIN is accepted when an app PIN is set: nothing of either wallet
   * is loaded before then (the PIN decides which wallet opens).
   */
  awaitingPin: boolean;
  /**
   * Checks a PIN typed on the lock screen. On success the wallet the PIN
   * belongs to is open when this resolves (reloaded through the storage seam
   * when it is not the one already open). The message is the same words
   * whichever wallet a PIN would open. A wrong PIN that starts a wait, and
   * a PIN refused because a wait runs, also return the wait's stamped end
   * (`countdown`), which the lock screen's PinPad counts down.
   */
  unlockWithPin: (pin: string) => Promise<{ ok: true } | { ok: false; message: string; countdown?: PinCountdown }>;
  /**
   * Which PIN slot opened this session (memory only; null without an app
   * PIN). Settings uses it to act on the open wallet's own PIN; no screen
   * renders it.
   */
  pinSessionSlot: PinSlot | null;
  /** Changes whenever a PIN opened a different wallet (LockGate remounts the screens on it). */
  profileKey: number;
  /** Turns the app lock on (Settings, after the backup check): a PIN, or a passphrase when `kind` is "phr". */
  turnOnAppPin: (pin: string, kind?: LockKind) => Promise<void>;
  /**
   * Switches the app lock between a PIN and a passphrase
   * (docs/DURESS_WALLET.md section 8.2.7): checks the current secret, then
   * rewrites BOTH slots in one write with the new app secret and — when a
   * duress secret exists — the new duress secret of the same kind. Only the
   * real wallet can; under the second wallet the steps end with the neutral
   * sentence.
   */
  switchAppLockKind: (currentSecret: string, kind: LockKind, nextAppSecret: string, nextDuressSecret: string | null) => Promise<void>;
  /** Changes the open wallet's PIN after checking its current PIN. */
  changeAppPin: (currentPin: string, nextPin: string) => Promise<void>;
  /** Turns the app PIN off after checking the current PIN (and removes a duress PIN and its wallet). */
  turnOffAppPin: (currentPin: string) => Promise<void>;
  /** True when a duress PIN is set and this session can know it (the real wallet); no prompt. */
  duressPinSet: () => Promise<boolean>;
  /**
   * Adds a duress PIN: checks the app PIN, derives the second wallet from
   * `realPhrase` (BIP-85 index 0), stores it in the second profile, then
   * sets the duress slot. The caller read the phrase through the approval
   * gate and drops it afterwards.
   */
  addDuressPin: (currentPin: string, duressPin: string, realPhrase: string) => Promise<void>;
  changeDuressPin: (currentPin: string, nextDuressPin: string) => Promise<void>;
  removeDuressPin: (currentPin: string) => Promise<void>;
  /**
   * RECORDS BACKUP (feature 47; ./records-backup.ts): the encryption key of
   * one records-backup file, derived from the open wallet's recovery phrase
   * behind ONE device prompt (./storage.ts deriveRecordsBackupKey). Refused
   * before any read or prompt unless the active account comes from the
   * phrase. The phrase and the seed never leave the vault's function; the
   * caller zeroes the returned key after use.
   */
  deriveRecordsBackupKey: (salt: Uint8Array, purpose: 'export' | 'import') => Promise<Uint8Array>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<WalletStatus>('loading');
  const [accountsState, setAccountsState] = useState<AccountsState | null>(null);
  // Public data only (see derivePublic); keyed by account index.
  const [derived, setDerived] = useState<Record<number, ChainAccount[]>>({});
  const [pendingMnemonic, setPendingMnemonic] = useState<string | null>(null);
  // Facts per multisig account id (record network, signer, shape label).
  const [multisigInfo, setMultisigInfo] = useState<Record<number, MultisigAccountInfo>>({});
  // Phase 28 item 2: each phrase account's Bitcoin signet address, from the
  // public cache or derived with the other addresses (./bitcoin-signet.ts).
  // An account missing here has no known signet address yet.
  const [signet, setSignet] = useState<Record<number, SignetAddress>>({});
  const { bitcoinSignet } = usePrefs();
  // App PIN (duress wallet Stage 2): whether the launch waits for a PIN,
  // which slot opened this session (memory only), a key that changes when
  // a PIN opened a different wallet, and the load requests the PIN unlock
  // makes (the launch effect below runs again for each).
  const [awaitingPin, setAwaitingPin] = useState(false);
  const awaitingPinRef = useRef(false);
  const [pinSessionSlot, setPinSessionSlot] = useState<PinSlot | null>(null);
  const pinSessionSlotRef = useRef<PinSlot | null>(null);
  const [profileKey, setProfileKey] = useState(0);
  const [loadRequest, setLoadRequest] = useState(0);
  const loadWaiters = useRef<(() => void)[]>([]);
  // The multisig store listener reconciles only while a wallet is open.
  const statusRef = useRef<WalletStatus>('loading');
  useLayoutEffect(() => {
    statusRef.current = status;
  });

  // Signing's view of the active account and the approval gate's target
  // (./wallet-provider/signing.ts).
  const { activeIndexRef, accountsRef, commitAccounts } = useCommitAccounts({ setAccountsState });

  // Account-store mutations run one at a time (rapid taps must not lose
  // updates between the store's read and write).
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const serialized = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(task, task);
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  // The listeners registered once (./wallet-provider/useWalletListeners.ts).
  useWalletListeners();

  // The launch loader and the reload a PIN unlock asks for
  // (./wallet-provider/useLaunchLoader.ts).
  const { reloadWallet } = useLaunchLoader({
    loadRequest,
    setLoadRequest,
    loadWaiters,
    awaitingPinRef,
    setAwaitingPin,
    setStatus,
    setDerived,
    setSignet,
    setMultisigInfo,
    commitAccounts,
  });

  // The app lock and the open profile (./wallet-provider/useLockActions.ts).
  const {
    setSessionSlot,
    unlockWithPin,
    turnOnAppPin,
    changeAppPin,
    turnOffAppPin,
    duressPinSet,
    addDuressPin,
    changeDuressPin,
    switchAppLockKind,
    removeDuressPin,
  } = useLockActions({ setPinSessionSlot, pinSessionSlotRef, awaitingPinRef, setAwaitingPin, setProfileKey, reloadWallet });

  // Creating, importing and revealing the phrase (./wallet-provider/useWalletCreation.ts).
  const { beginCreate, cancelCreate, confirmCreate, importExisting, revealMnemonic } = useWalletCreation({
    pendingMnemonic,
    setPendingMnemonic,
    setMultisigInfo,
    setDerived,
    setSignet,
    commitAccounts,
    setStatus,
  });

  // The account actions (./wallet-provider/useAccountActions.ts).
  const {
    signetRef,
    switchAccount,
    resetAccountList,
    addAccount,
    renameAccount,
    hideAccount,
    unhideAccount,
    importPrivateKey,
    removeImportedAccount,
    addWatchOnly,
    removeWatchOnly,
  } = useAccountActions({
    derived,
    signet,
    setDerived,
    setSignet,
    multisigInfo,
    setMultisigInfo,
    serialized,
    commitAccounts,
    statusRef,
    accountsRef,
  });

  // The two calls that open a key (./wallet-provider/signing.ts).
  const { revealImportedKey, signWith } = useSigning({ activeIndexRef });

  // "Remove wallet" (./wallet-provider/useWipe.ts).
  const { wipe } = useWipe({
    commitAccounts,
    setSessionSlot,
    setDerived,
    setSignet,
    setMultisigInfo,
    setPendingMnemonic,
    setProfileKey,
    setStatus,
  });

  // Accounts the wallet holds a key for. Watch-only and multi-signature
  // accounts are filtered out here on purpose (see the `accountList` doc
  // comment above).
  const accountList = useMemo<AccountView[]>(
    () =>
      (accountsState?.accounts ?? []).filter((a) => !a.watchOnly && !a.multisig).map((a) => ({
        index: a.index,
        name: a.imported ? `${a.name}${IMPORTED_NAME_SUFFIX}` : a.name,
        storedName: a.name,
        hidden: a.hidden,
        imported: a.imported === true,
        watchOnly: false,
        multisig: false,
        multisigInfo: null,
        evmAddress: derived[a.index]?.find((c) => c.chainId === EVM_SLOT)?.address ?? null,
      })),
    [accountsState, derived],
  );

  // Watch-only accounts (feature 10): the name always ends in
  // WATCH_ONLY_NAME_SUFFIX, and the address comes from the account store.
  const watchOnlyAccounts = useMemo<AccountView[]>(
    () =>
      (accountsState?.accounts ?? [])
        .filter((a) => a.watchOnly)
        .map((a) => ({
          index: a.index,
          name: `${a.name}${WATCH_ONLY_NAME_SUFFIX}`,
          storedName: a.name,
          hidden: false,
          imported: false,
          watchOnly: true,
          multisig: false,
          multisigInfo: null,
          evmAddress: a.address ?? null,
        })),
    [accountsState],
  );

  // Multi-signature accounts (feature 24): named as every screen names them
  // ("Multisig 2 (2-of-3)", from the record), the address from the account
  // store (mirrored from the multisig store).
  const multisigAccounts = useMemo<AccountView[]>(
    () =>
      (accountsState?.accounts ?? [])
        .filter((a) => a.multisig)
        .map((a) => {
          const info = multisigInfo[a.index] ?? null;
          return {
            index: a.index,
            name: info?.label ?? a.name,
            storedName: a.name,
            hidden: false,
            imported: false,
            watchOnly: false,
            multisig: true,
            multisigInfo: info,
            evmAddress: a.address ?? null,
          };
        }),
    [accountsState, multisigInfo],
  );

  // The mark of a saved list this version cannot read (./accounts.ts), for
  // the notice and the reset in Settings → Accounts.
  const accountListUnreadable = accountsState?.unreadable === true;

  const activeIndex = accountsState?.activeIndex ?? 0;
  const activeAccount = useMemo(
    () =>
      accountsState
        ? (accountList.find((a) => a.index === activeIndex) ??
          watchOnlyAccounts.find((a) => a.index === activeIndex) ??
          multisigAccounts.find((a) => a.index === activeIndex) ??
          null)
        : null,
    [accountsState, accountList, watchOnlyAccounts, multisigAccounts, activeIndex],
  );
  // Phase 28 item 2: with "Use Bitcoin signet" on, the Bitcoin row carries
  // the active account's signet address, or is left out while that address
  // is not known yet (bitcoinSignetPending); with it off, exactly the
  // derived rows (./bitcoin-signet.ts withBitcoinSignetRow).
  const signetView = useMemo(
    () => withBitcoinSignetRow(derived[activeIndex] ?? [], bitcoinSignet, signet[activeIndex]),
    [derived, activeIndex, bitcoinSignet, signet],
  );
  const accounts = signetView.rows;
  const bitcoinSignetPending = signetView.pending;

  // Phase 28 item 2: works out the Bitcoin signet address of every listed
  // recovery-phrase account (hidden ones included) whose address is not on
  // this phone yet, from ONE opening of the phrase (one device prompt when
  // it is protected), and stores them in the public cache beside the other
  // addresses. Nothing is signed. Returns how many were added.
  const deriveBitcoinSignetAddresses = useCallback(
    () =>
      serialized(async () => {
        const state = accountsRef.current;
        if (!state) return 0;
        const indices = derivedIndices(state).filter((i) => signetRef.current[i] === undefined);
        if (indices.length === 0) return 0;
        const mnemonic = await readPhrase(t('prompt.signet.derive'));
        if (!mnemonic) throw new Error('No wallet found in secure storage');
        const added: Record<number, SignetAddress> = {};
        const rows = derivePublic(mnemonic, indices, added);
        // The launch-chain rows just derived are the cached ones again (the
        // same phrase); they are written back together with the signet entry.
        await cachePublic(rows, added);
        setSignet((prev) => ({ ...prev, ...added }));
        signetRef.current = { ...signetRef.current, ...added };
        return Object.keys(added).length;
      }),
    [serialized, accountsRef, signetRef],
  );

  // Searches `accountList` only: a watched address is never "one of your
  // accounts" (WalletConnect labels and bindings, recovery screens).
  const accountForEvmAddress = useCallback(
    (address: string) => {
      const lower = address.toLowerCase();
      return accountList.find((a) => a.evmAddress?.toLowerCase() === lower) ?? null;
    },
    [accountList],
  );

  // Records backup (feature 47): one device prompt opens the phrase for this
  // derivation only (target 'phrase', whatever the active account's own
  // approval target is); see ./storage.ts deriveRecordsBackupKey.
  const deriveRecordsBackupKey = useCallback(
    (salt: Uint8Array, purpose: 'export' | 'import') =>
      deriveRecordsBackupKeyInVault({
        activeAccountId: activeIndexRef.current,
        prompt: RECORDS_BACKUP_PROMPTS[purpose],
        salt,
        gate: requireLocalAuth,
      }),
    [activeIndexRef],
  );

  const value = useMemo<WalletContextValue>(
    () => ({
      status,
      accounts,
      bitcoinSignetPending,
      deriveBitcoinSignetAddresses,
      activeAccount,
      accountList,
      watchOnlyAccounts,
      multisigAccounts,
      accountListUnreadable,
      resetAccountList,
      accountForEvmAddress,
      switchAccount,
      addAccount,
      addWatchOnly,
      removeWatchOnly,
      renameAccount,
      hideAccount,
      unhideAccount,
      importPrivateKey,
      removeImportedAccount,
      revealImportedKey,
      pendingMnemonic,
      beginCreate,
      cancelCreate,
      confirmCreate,
      importExisting,
      revealMnemonic,
      signWith,
      wipe,
      awaitingPin,
      unlockWithPin,
      pinSessionSlot,
      profileKey,
      turnOnAppPin,
      changeAppPin,
      turnOffAppPin,
      duressPinSet,
      addDuressPin,
      changeDuressPin,
      removeDuressPin,
      switchAppLockKind,
      deriveRecordsBackupKey,
    }),
    [
      status,
      accounts,
      bitcoinSignetPending,
      deriveBitcoinSignetAddresses,
      activeAccount,
      accountList,
      watchOnlyAccounts,
      multisigAccounts,
      accountListUnreadable,
      resetAccountList,
      accountForEvmAddress,
      switchAccount,
      addAccount,
      addWatchOnly,
      removeWatchOnly,
      renameAccount,
      hideAccount,
      unhideAccount,
      importPrivateKey,
      removeImportedAccount,
      revealImportedKey,
      pendingMnemonic,
      beginCreate,
      cancelCreate,
      confirmCreate,
      importExisting,
      revealMnemonic,
      signWith,
      wipe,
      awaitingPin,
      unlockWithPin,
      pinSessionSlot,
      profileKey,
      turnOnAppPin,
      changeAppPin,
      turnOffAppPin,
      duressPinSet,
      addDuressPin,
      changeDuressPin,
      removeDuressPin,
      switchAppLockKind,
      deriveRecordsBackupKey,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider');
  return ctx;
}

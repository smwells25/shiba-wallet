// The account actions of the wallet provider: switching, adding, renaming,
// hiding, importing and removing accounts, the multisig refresh and the
// reset of an unreadable list, each with its reconcile and save. Moved from
// WalletContext.tsx unchanged and called in the same place.
// The state setters and refs it receives from the provider are listed in its
// dependency arrays too; each keeps one identity for the provider's life, so
// no callback is made again and no effect runs again because of them.
import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { importedKeyVault, loadPublicAccount, readPhrase, type ImportedKeyInfo } from '../storage';
import {
  IMPORTED_NAME_SUFFIX,
  WATCH_ONLY_NAME_SUFFIX,
  defaultImportedName,
  importedAccountId,
  importedSlotOf,
  isImportedAccountId,
  isMultisigAccountId,
  isWatchOnlyAccountId,
} from '../account-ids';
import { checkWatchAddress, type KnownAccount } from '../watch-only';
import { duplicateImportError, parsePrivateKeyInput } from '../imported-keys';
import { AsyncStorage } from '../store-keys';
import { forgetPendingRecordsOfSender, type ForgetSenderOutcome } from '../pending-transactions';
import { t } from '../../i18n/index';
import { signetAddressFromCache, type SignetAddress } from '../bitcoin-signet';
import { addMultisigStoreListener } from '../multisig';
import {
  MAX_IMPORTED_ACCOUNTS,
  addAccount as addAccountToStore,
  addImportedAccountEntry,
  addWatchOnlyAccountEntry,
  removeWatchOnlyAccountEntry,
  reconcileImportedAccounts,
  reconcileStoredImportedAccounts,
  removeImportedAccountEntry,
  sanitizeAccountName,
  hideAccount as hideAccountInStore,
  loadAccounts,
  renameAccount as renameAccountInStore,
  resetUnreadableAccounts,
  setActiveAccount,
  unhideAccount as unhideAccountInStore,
  type AccountsState,
  type ChainAccount,
} from '../accounts';
import { derivePublic, EVM_SLOT, hydratePublic, cachePublic, importedRows, importedRowsFrom, derivedIndices, watchOnlyRows, watchOnlyRowsFrom, multisigRowsFrom, multisigInfoFrom, withStoredMultisigs, loadAccountsWithImported } from './rows';
import type { AccountView, ImportKeyResult, MultisigAccountInfo, WalletStatus } from '../WalletContext';

export function useAccountActions({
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
}: {
  derived: Record<number, ChainAccount[]>;
  signet: Record<number, SignetAddress>;
  setDerived: Dispatch<SetStateAction<Record<number, ChainAccount[]>>>;
  setSignet: Dispatch<SetStateAction<Record<number, SignetAddress>>>;
  multisigInfo: Record<number, MultisigAccountInfo>;
  setMultisigInfo: Dispatch<SetStateAction<Record<number, MultisigAccountInfo>>>;
  serialized: <T>(task: () => Promise<T>) => Promise<T>;
  commitAccounts: (state: AccountsState | null) => void;
  statusRef: RefObject<WalletStatus>;
  accountsRef: RefObject<AccountsState | null>;
}) {
  // Mirror of `derived` for the async account actions below. It is updated
  // after every commit (refs must not be written while rendering); a layout
  // effect runs before any passive effect or later event can read it.
  // ensureDerived also writes it directly so a caller sees fresh entries
  // before the state update has rendered.
  const derivedRef = useRef(derived);
  useLayoutEffect(() => {
    derivedRef.current = derived;
  });
  const signetRef = useRef(signet);
  useLayoutEffect(() => {
    signetRef.current = signet;
  });

  /** Derives public data for indices not derived yet (e.g. after an add). */
  const ensureDerived = useCallback(async (indices: number[]) => {
    // Imported accounts come from the vault's public record, never from the phrase.
    const importedMissing = indices.filter((i) => isImportedAccountId(i) && derivedRef.current[i] === undefined);
    if (importedMissing.length > 0) {
      const list = await importedKeyVault.list();
      const rows = importedRowsFrom(list.keys.filter((k) => importedMissing.includes(importedAccountId(k.slot))));
      setDerived((prev) => ({ ...prev, ...rows }));
      derivedRef.current = { ...derivedRef.current, ...rows };
    }
    // Watch-only accounts come from the account store (their address is all
    // the wallet knows), never from the phrase or the imported-key vault.
    const watchMissing = indices.filter((i) => isWatchOnlyAccountId(i) && derivedRef.current[i] === undefined);
    if (watchMissing.length > 0) {
      const all = watchOnlyRowsFrom(await loadAccounts());
      const rows: Record<number, ChainAccount[]> = {};
      for (const i of watchMissing) if (all[i]) rows[i] = all[i];
      setDerived((prev) => ({ ...prev, ...rows }));
      derivedRef.current = { ...derivedRef.current, ...rows };
    }
    // Multisig accounts come from the account store too (their address,
    // mirrored from the multisig store), never from the phrase.
    const multisigMissing = indices.filter((i) => isMultisigAccountId(i) && derivedRef.current[i] === undefined);
    if (multisigMissing.length > 0) {
      const all = multisigRowsFrom(await loadAccounts());
      const rows: Record<number, ChainAccount[]> = {};
      for (const i of multisigMissing) if (all[i]) rows[i] = all[i];
      setDerived((prev) => ({ ...prev, ...rows }));
      derivedRef.current = { ...derivedRef.current, ...rows };
    }
    let missing = indices.filter(
      (i) => !isImportedAccountId(i) && !isWatchOnlyAccountId(i) && !isMultisigAccountId(i) && derivedRef.current[i] === undefined,
    );
    if (missing.length === 0) return;
    // The public cache first (no prompt), then the phrase for the rest.
    const cached: Record<number, ChainAccount[]> = {};
    const signetFound: Record<number, SignetAddress> = {};
    for (const index of missing) {
      const entries = await loadPublicAccount(index);
      const rows = hydratePublic(entries);
      if (rows) cached[index] = rows;
      const sig = rows ? signetAddressFromCache(entries) : null;
      if (sig) signetFound[index] = sig;
    }
    missing = missing.filter((i) => cached[i] === undefined);
    let fresh: Record<number, ChainAccount[]> = {};
    if (missing.length > 0) {
      const mnemonic = await readPhrase(t('prompt.wallet.newAccount'));
      if (!mnemonic) throw new Error('No wallet found in secure storage');
      fresh = derivePublic(mnemonic, missing, signetFound);
      await cachePublic(fresh, signetFound);
    }
    Object.assign(fresh, cached);
    setSignet((prev) => ({ ...prev, ...signetFound }));
    setDerived((prev) => ({ ...prev, ...fresh }));
    derivedRef.current = { ...derivedRef.current, ...fresh };
  }, [setDerived, setSignet]);
  const switchAccount = useCallback(
    (index: number) =>
      serialized(async () => {
        await ensureDerived([index]);
        commitAccounts(await setActiveAccount(index));
      }),
    [serialized, ensureDerived, commitAccounts],
  );

  // The multisig store changed (a create, import, rename, removal or an
  // operation's progress on the Multisig screen): bring the account list and
  // the multisig rows in step. Public data only; no prompt. A removed
  // multisig that was active hands over to Account 1 (reconcile).
  const refreshMultisigAccounts = useCallback(
    () =>
      serialized(async () => {
        if (statusRef.current !== 'ready') return;
        // A stored list this version cannot read is never saved, so the
        // imported keys that launch reconciled into it exist only in the list
        // held in memory: start from that one, or they would drop out of the
        // list until the next launch.
        const stored = await loadAccounts();
        const from = stored.unreadable && accountsRef.current?.unreadable ? accountsRef.current : stored;
        const { state, entries } = await withStoredMultisigs(from);
        if (statusRef.current !== 'ready') return;
        const info = multisigInfoFrom(entries);
        setMultisigInfo((prev) => (JSON.stringify(prev) === JSON.stringify(info) ? prev : info));
        if (JSON.stringify(state) === JSON.stringify(accountsRef.current)) return;
        const rows = multisigRowsFrom(state);
        setDerived((prev) => {
          const next: Record<number, ChainAccount[]> = {};
          for (const [key, value] of Object.entries(prev)) {
            if (!isMultisigAccountId(Number(key))) next[Number(key)] = value;
          }
          return { ...next, ...rows };
        });
        const kept: Record<number, ChainAccount[]> = {};
        for (const [key, value] of Object.entries(derivedRef.current)) {
          if (!isMultisigAccountId(Number(key))) kept[Number(key)] = value;
        }
        derivedRef.current = { ...kept, ...rows };
        commitAccounts(state);
      }),
    [serialized, commitAccounts, accountsRef, setDerived, setMultisigInfo, statusRef],
  );
  useEffect(() => addMultisigStoreListener(() => void refreshMultisigAccounts().catch(() => undefined)), [refreshMultisigAccounts]);

  // "Reset account list" (Settings → Accounts), offered only while the
  // stored list cannot be read: the stored record is removed
  // (accounts.ts resetUnreadableAccounts, which reads it again and leaves a
  // readable one alone), then the list is loaded as launch loads it, with
  // the imported keys and multisigs reconciled back in and saved. No key is
  // touched and no prompt is shown. Recovery-phrase accounts other than the
  // first are not in the list before or after (they were never listed while
  // it could not be read), so their rows are kept as they are; the rows of
  // imported, watch-only and multisig accounts are replaced by the reloaded
  // ones. Resolves to true when the record was removed.
  const resetAccountList = useCallback(
    () =>
      serialized(async (): Promise<boolean> => {
        const removed = await resetUnreadableAccounts();
        const { state, imported, entries } = await loadAccountsWithImported();
        const rows = { ...imported, ...watchOnlyRowsFrom(state), ...multisigRowsFrom(state) };
        const phraseRowsOf = (all: Record<number, ChainAccount[]>) => {
          const kept: Record<number, ChainAccount[]> = {};
          for (const [key, value] of Object.entries(all)) {
            const index = Number(key);
            if (!isImportedAccountId(index) && !isWatchOnlyAccountId(index) && !isMultisigAccountId(index)) kept[index] = value;
          }
          return kept;
        };
        setMultisigInfo(multisigInfoFrom(entries));
        setDerived((prev) => ({ ...phraseRowsOf(prev), ...rows }));
        derivedRef.current = { ...phraseRowsOf(derivedRef.current), ...rows };
        commitAccounts(state);
        return removed;
      }),
    [serialized, commitAccounts, setDerived, setMultisigInfo],
  );

  const addAccount = useCallback(
    (name: string | null = null) =>
      serialized(async () => {
        const { state, account } = await addAccountToStore(name);
        await ensureDerived([account.index]);
        commitAccounts(state);
        const evmAddress =
          derivedRef.current[account.index]?.find((c) => c.chainId === EVM_SLOT)?.address ?? null;
        return {
          index: account.index,
          name: account.name,
          storedName: account.name,
          hidden: account.hidden,
          imported: false,
          watchOnly: false,
          multisig: false,
          multisigInfo: null,
          evmAddress,
        };
      }),
    [serialized, ensureDerived, commitAccounts],
  );

  const renameAccount = useCallback(
    (index: number, name: string) =>
      serialized(async () => {
        commitAccounts(await renameAccountInStore(index, name));
      }),
    [serialized, commitAccounts],
  );

  const hideAccount = useCallback(
    (index: number) =>
      serialized(async () => {
        commitAccounts(await hideAccountInStore(index));
      }),
    [serialized, commitAccounts],
  );

  const unhideAccount = useCallback(
    (index: number) =>
      serialized(async () => {
        await ensureDerived([index]);
        commitAccounts(await unhideAccountInStore(index));
      }),
    [serialized, ensureDerived, commitAccounts],
  );

  const importPrivateKey = useCallback(
    (input: string, name: string | null = null) =>
      serialized(async (): Promise<ImportKeyResult> => {
        const parsed = parsePrivateKeyInput(input);
        if (!parsed.ok) throw new Error(parsed.error);
        // The name is checked before anything is stored.
        let cleanName: string | null = null;
        if (name !== null && name.trim() !== '') {
          const validation = sanitizeAccountName(name);
          if (!validation.ok) throw new Error(validation.error);
          cleanName = validation.name;
        }
        const state = await loadAccounts();
        if (state.accounts.filter((a) => a.imported).length >= MAX_IMPORTED_ACCOUNTS) {
          throw new Error(`This wallet already holds the maximum of ${MAX_IMPORTED_ACCOUNTS} imported keys.`);
        }
        // Every listed phrase account (hidden ones included) must be known to
        // refuse a key that is already in the wallet; the public cache
        // usually has them, otherwise the phrase is opened once.
        const phraseIndices = derivedIndices(state);
        if (phraseIndices.some((i) => derivedRef.current[i] === undefined)) {
          const cached: Record<number, ChainAccount[]> = {};
          // Slice p29-I: each account filled in here also gets its Bitcoin
          // signet address, read from the cache entry or derived with the
          // other addresses, as at launch and in ensureDerived. Before, this
          // was the one derivation without it, so after a start-up whose
          // prompt was cancelled the "Work out the signet address" card could
          // show for an account whose address this call had just derived.
          const signetFound: Record<number, SignetAddress> = {};
          const missing: number[] = [];
          for (const index of phraseIndices) {
            if (derivedRef.current[index] !== undefined) continue;
            const entries = await loadPublicAccount(index);
            const rows = hydratePublic(entries);
            if (rows) cached[index] = rows;
            else missing.push(index);
            const sig = rows ? signetAddressFromCache(entries) : null;
            if (sig) signetFound[index] = sig;
          }
          if (missing.length > 0) {
            const mnemonic = await readPhrase(t('prompt.wallet.checkImport'));
            if (!mnemonic) throw new Error('No wallet found in secure storage');
            const fresh = derivePublic(mnemonic, missing, signetFound);
            Object.assign(cached, fresh);
          }
          setSignet((prev) => ({ ...prev, ...signetFound }));
          signetRef.current = { ...signetRef.current, ...signetFound };
          setDerived((prev) => ({ ...prev, ...cached }));
          derivedRef.current = { ...derivedRef.current, ...cached };
        }
        const list = await importedKeyVault.list();
        const existing = [
          ...state.accounts
            .filter((a) => !a.imported && !a.watchOnly && !a.multisig)
            .map((a) => ({
              name: a.name,
              imported: false,
              evmAddress: derivedRef.current[a.index]?.find((c) => c.chainId === EVM_SLOT)?.address ?? null,
            })),
          ...list.keys.map((k) => ({
            name: `${state.accounts.find((a) => a.index === importedAccountId(k.slot))?.name ?? 'an imported account'}${IMPORTED_NAME_SUFFIX}`,
            imported: true,
            evmAddress: k.address,
          })),
          // A watched address (feature 10) is refused too: the watch-only
          // entry must be removed first, so one address is never listed as
          // both an account the wallet signs for and one it only watches.
          ...state.accounts
            .filter((a) => a.watchOnly)
            .map((a) => ({
              name: `${a.name}${WATCH_ONLY_NAME_SUFFIX}`,
              imported: false,
              watchOnly: true,
              evmAddress: a.address ?? null,
            })),
        ];
        const duplicate = duplicateImportError(parsed.address, existing);
        if (duplicate) throw new Error(duplicate);
        const saved = await importedKeyVault.save(parsed.hex, parsed.address);
        // The key is stored. Listing it cannot be allowed to fail the import:
        // if writing the named entry fails, the default entry ("Imported N")
        // is added by reconciliation instead (and again at the next launch).
        const nextState = await addImportedAccountEntry(saved.info.slot, cleanName)
          .then((r) => r.state)
          .catch(async () => reconcileStoredImportedAccounts((await importedKeyVault.list()).keys.map((k) => k.slot)))
          .catch(async () => reconcileImportedAccounts(await loadAccounts(), [...list.keys.map((k) => k.slot), saved.info.slot]).state);
        const rows = { [importedAccountId(saved.info.slot)]: importedRows(saved.info) };
        setDerived((prev) => ({ ...prev, ...rows }));
        derivedRef.current = { ...derivedRef.current, ...rows };
        commitAccounts(nextState);
        const id = importedAccountId(saved.info.slot);
        const storedName = nextState.accounts.find((a) => a.index === id)?.name ?? defaultImportedName(saved.info.slot);
        return {
          account: {
            index: id,
            storedName,
            name: `${storedName}${IMPORTED_NAME_SUFFIX}`,
            hidden: false,
            imported: true,
            watchOnly: false,
            multisig: false,
            multisigInfo: null,
            evmAddress: saved.info.address,
          },
          protectionDetail: saved.protectionDetail,
        };
      }),
    [serialized, commitAccounts, setDerived, setSignet],
  );

  /**
   * The EVM addresses of every account that remains in `state` (phase 26
   * item 4: a removed account's pending-list entries are kept when another
   * account has the same address). Public data only, no prompt: watched and
   * multisig entries carry their address, imported keys their record's, a
   * phrase account its derived or cached row (one not known yet is skipped —
   * the same known gap as addWatchOnly's check).
   */
  const remainingEvmAddresses = useCallback(async (state: AccountsState): Promise<string[]> => {
    const list = await importedKeyVault.list().catch(() => ({ keys: [] as ImportedKeyInfo[], damaged: true }));
    const out: string[] = [];
    for (const a of state.accounts) {
      if (a.watchOnly || a.multisig) {
        if (a.address) out.push(a.address);
        continue;
      }
      if (a.imported) {
        const info = list.keys.find((k) => importedAccountId(k.slot) === a.index);
        if (info) out.push(info.address);
        continue;
      }
      let rows: ChainAccount[] | undefined = derivedRef.current[a.index];
      if (rows === undefined) rows = hydratePublic(await loadPublicAccount(a.index).catch(() => null)) ?? undefined;
      const evm = rows?.find((c) => c.chainId === EVM_SLOT)?.address;
      if (evm) out.push(evm);
    }
    return out;
  }, []);

  const removeImportedAccount = useCallback(
    (index: number) =>
      serialized(async () => {
        const slot = importedSlotOf(index);
        const state = await loadAccounts();
        if (state.activeIndex === index) {
          const name = state.accounts.find((a) => a.index === index)?.name ?? 'This account';
          throw new Error(`${name}${IMPORTED_NAME_SUFFIX} is the active account. Switch to another account first.`);
        }
        // The address the key controls, read before the key is deleted
        // (public data from the imported-key record; no prompt).
        const removedAddress =
          (await importedKeyVault.list().catch(() => ({ keys: [] as ImportedKeyInfo[], damaged: true }))).keys.find((k) => k.slot === slot)
            ?.address ?? null;
        // The key first, then the list entry: a failed delete keeps the
        // account listed, so the user can see the key is still there.
        await importedKeyVault.remove(slot);
        const next = await removeImportedAccountEntry(index).catch(async () =>
          reconcileStoredImportedAccounts((await importedKeyVault.list()).keys.map((k) => k.slot)),
        );
        setDerived((prev) => {
          const copy = { ...prev };
          delete copy[index];
          return copy;
        });
        commitAccounts(next);
        // Phase 26 item 4: its pending-list entries go with it (best effort,
        // after the removal; kept when another account has the same address).
        if (removedAddress === null) {
          return { state: 'failed', message: 'The address of the removed key could not be read.' } as ForgetSenderOutcome;
        }
        return forgetPendingRecordsOfSender(AsyncStorage, removedAddress, { stillHeldBy: await remainingEvmAddresses(next) });
      }),
    [serialized, commitAccounts, remainingEvmAddresses, setDerived],
  );

  const addWatchOnly = useCallback(
    (address: string, name: string | null = null) =>
      serialized(async (): Promise<AccountView> => {
        // The name is checked before anything is stored.
        let cleanName: string | null = null;
        if (name !== null && name.trim() !== '') {
          const validation = sanitizeAccountName(name);
          if (!validation.ok) throw new Error(validation.error);
          cleanName = validation.name;
        }
        const state = await loadAccounts();
        // Every account the wallet holds a key for, hidden ones included,
        // with the address it is known by (the public cache or the
        // imported-key record; no prompt). A phrase account whose address is
        // not known yet is looked up in the public cache first; one that is
        // in neither is skipped (the same known gap as the key import:
        // checking it would need the phrase).
        const list = await importedKeyVault.list().catch(() => ({ keys: [] as ImportedKeyInfo[], damaged: true }));
        const known: KnownAccount[] = [];
        for (const a of state.accounts) {
          if (a.watchOnly) {
            known.push({ name: `${a.name}${WATCH_ONLY_NAME_SUFFIX}`, evmAddress: a.address ?? null, kind: 'watch-only' });
            continue;
          }
          if (a.multisig) {
            known.push({ name: multisigInfo[a.index]?.label ?? a.name, evmAddress: a.address ?? null, kind: 'multisig' });
            continue;
          }
          if (a.imported) {
            const info = list.keys.find((k) => importedAccountId(k.slot) === a.index);
            known.push({ name: `${a.name}${IMPORTED_NAME_SUFFIX}`, evmAddress: info?.address ?? null, kind: 'imported' });
            continue;
          }
          let rows: ChainAccount[] | undefined = derivedRef.current[a.index];
          if (rows === undefined) rows = hydratePublic(await loadPublicAccount(a.index)) ?? undefined;
          known.push({
            name: a.name,
            evmAddress: rows?.find((c) => c.chainId === EVM_SLOT)?.address ?? null,
            kind: 'phrase',
          });
        }
        const checked = checkWatchAddress(address, known);
        if (!checked.ok) throw new Error(checked.error);
        const { state: next, account } = await addWatchOnlyAccountEntry(checked.address, cleanName);
        const rows = { [account.index]: watchOnlyRows(checked.address) };
        setDerived((prev) => ({ ...prev, ...rows }));
        derivedRef.current = { ...derivedRef.current, ...rows };
        commitAccounts(next);
        return {
          index: account.index,
          storedName: account.name,
          name: `${account.name}${WATCH_ONLY_NAME_SUFFIX}`,
          hidden: false,
          imported: false,
          watchOnly: true,
          multisig: false,
          multisigInfo: null,
          evmAddress: checked.address,
        };
      }),
    [serialized, commitAccounts, multisigInfo, setDerived],
  );

  const removeWatchOnly = useCallback(
    (index: number) =>
      serialized(async () => {
        // Nothing secret exists for a watch-only account: only its list
        // entry (public data) is deleted.
        const removedAddress = (await loadAccounts()).accounts.find((a) => a.index === index && a.watchOnly)?.address ?? null;
        const next = await removeWatchOnlyAccountEntry(index);
        setDerived((prev) => {
          const copy = { ...prev };
          delete copy[index];
          return copy;
        });
        commitAccounts(next);
        // Phase 26 item 4: its pending-list entries (cold-signed sends and
        // its smart account's operations) go with it, best effort; kept when
        // another account has the same address.
        if (removedAddress === null) {
          return { state: 'failed', message: 'The address of the removed account could not be read.' } as ForgetSenderOutcome;
        }
        return forgetPendingRecordsOfSender(AsyncStorage, removedAddress, { stillHeldBy: await remainingEvmAddresses(next) });
      }),
    [serialized, commitAccounts, remainingEvmAddresses, setDerived],
  );

  return { signetRef, switchAccount, resetAccountList, addAccount, renameAccount, hideAccount, unhideAccount, importPrivateKey, removeImportedAccount, addWatchOnly, removeWatchOnly };
}

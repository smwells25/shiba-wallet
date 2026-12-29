// The wallet provider's launch loader (and the reload a PIN unlock asks
// for), moved from WalletContext.tsx unchanged and called in the same place.
// The state setters and refs it receives from the provider are listed in its
// dependency arrays too; each keeps one identity for the provider's life, so
// no callback is made again and no effect runs again because of them.
import { useCallback, useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { isValidMnemonic } from '@shiba-wallet/core';
import { appSecureBackend, loadPublicAccount, phraseLocation, readPhrase } from '../storage';
import { readPinRecord } from '../pin';
import { appLockKind, appPinPresence } from '../duress';
import { t } from '../../i18n/index';
import { signetAddressFromCache, type SignetAddress } from '../bitcoin-signet';
import type { AccountsState, ChainAccount } from '../accounts';
import { derivePublic, hydratePublic, cachePublic, derivedIndices, watchOnlyRowsFrom, multisigRowsFrom, multisigInfoFrom, loadAccountsWithImported } from './rows';
import type { MultisigAccountInfo, WalletStatus } from '../WalletContext';

export function useLaunchLoader({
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
}: {
  loadRequest: number;
  setLoadRequest: Dispatch<SetStateAction<number>>;
  loadWaiters: RefObject<(() => void)[]>;
  awaitingPinRef: RefObject<boolean>;
  setAwaitingPin: Dispatch<SetStateAction<boolean>>;
  setStatus: Dispatch<SetStateAction<WalletStatus>>;
  setDerived: Dispatch<SetStateAction<Record<number, ChainAccount[]>>>;
  setSignet: Dispatch<SetStateAction<Record<number, SignetAddress>>>;
  setMultisigInfo: Dispatch<SetStateAction<Record<number, MultisigAccountInfo>>>;
  commitAccounts: (state: AccountsState | null) => void;
}) {
  // On launch, check secure storage for an existing wallet.
  //  - Standard storage: read the phrase (no prompt) and derive, as before.
  //  - Protected storage: draw the accounts from the public cache, so the
  //    app starts without a biometric prompt; only an account missing from
  //    the cache needs the phrase (one system prompt).
  useEffect(() => {
    let cancelled = false;
    // The list as launch loads it (module level, shared with
    // resetAccountList); the multisig facts are kept as it reads them.
    const loadListAtLaunch = async () => {
      const { state, imported, entries } = await loadAccountsWithImported();
      setMultisigInfo(multisigInfoFrom(entries));
      return { state, imported };
    };
    (async () => {
      try {
        if (loadRequest === 0) {
          // APP PIN first (./pin.ts): when one is set, NOTHING of either
          // wallet is read before the lock screen has checked a PIN, because
          // the PIN decides which wallet (storage profile) opens. A record
          // that cannot be read counts as set (fail closed).
          let pinOn: boolean;
          try {
            const lockRecord = await readPinRecord(appSecureBackend());
            pinOn = lockRecord !== null;
            // The lock screen draws the pad or the passphrase field from the
            // record's kind, read here with the record and before any wallet.
            if (lockRecord) appLockKind.set(lockRecord.kind);
          } catch {
            pinOn = true;
          }
          if (cancelled) return;
          appPinPresence.set(pinOn);
          if (pinOn) {
            awaitingPinRef.current = true;
            setAwaitingPin(true);
            return;
          }
        } else {
          // A PIN opened a wallet (./duress.ts profileForSlot set the active
          // profile before this run): drop the other wallet's state first.
          setStatus('loading');
          setDerived({});
          setSignet({});
          setMultisigInfo({});
          commitAccounts(null);
        }
        const location = await phraseLocation();
        if (cancelled) return;
        if (location === 'none') {
          setStatus('no-wallet');
          return;
        }
        if (location === 'standard') {
          const mnemonic = await readPhrase(t('prompt.wallet.loadAccounts'));
          if (cancelled) return;
          if (!mnemonic || !isValidMnemonic(mnemonic)) {
            setStatus('no-wallet');
            return;
          }
          const { state, imported } = await loadListAtLaunch();
          if (cancelled) return;
          const freshSignet: Record<number, SignetAddress> = {};
          const fresh = derivePublic(mnemonic, derivedIndices(state), freshSignet);
          setDerived({ ...fresh, ...imported, ...watchOnlyRowsFrom(state), ...multisigRowsFrom(state) });
          setSignet(freshSignet);
          commitAccounts(state);
          setStatus('ready');
          void cachePublic(fresh, freshSignet);
          return;
        }
        const { state, imported } = await loadListAtLaunch();
        if (cancelled) return;
        const fromCache: Record<number, ChainAccount[]> = {
          ...imported,
          ...watchOnlyRowsFrom(state),
          ...multisigRowsFrom(state),
        };
        const missing: number[] = [];
        const signetFromCache: Record<number, SignetAddress> = {};
        for (const index of derivedIndices(state)) {
          const entries = await loadPublicAccount(index);
          const rows = hydratePublic(entries);
          if (rows) fromCache[index] = rows;
          else missing.push(index);
          const sig = rows ? signetAddressFromCache(entries) : null;
          if (sig) signetFromCache[index] = sig;
        }
        if (missing.length > 0) {
          // Rare (the cache is written whenever addresses are derived). If
          // the prompt is cancelled or the phrase cannot be opened, the
          // wallet still opens with the cached accounts; a missing one is
          // derived again when it is next switched to.
          try {
            const mnemonic = await readPhrase(t('prompt.wallet.loadAccounts'));
            if (mnemonic && isValidMnemonic(mnemonic)) {
              const freshSignet: Record<number, SignetAddress> = {};
              const fresh = derivePublic(mnemonic, missing, freshSignet);
              Object.assign(fromCache, fresh);
              Object.assign(signetFromCache, freshSignet);
              void cachePublic(fresh, freshSignet);
            }
          } catch {
            // Shown later: signing reports why the phrase cannot be opened.
          }
        }
        if (cancelled) return;
        setDerived(fromCache);
        setSignet(signetFromCache);
        commitAccounts(state);
        setStatus('ready');
      } catch {
        // Secure storage unavailable (e.g. locked device edge case): fall
        // back to onboarding rather than crash. Nothing is deleted.
        if (!cancelled) setStatus('no-wallet');
      } finally {
        if (!cancelled) {
          const waiters = loadWaiters.current;
          loadWaiters.current = [];
          for (const w of waiters) w();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [commitAccounts, loadRequest, awaitingPinRef, loadWaiters, setAwaitingPin, setDerived, setMultisigInfo, setSignet, setStatus]);

  /** Runs the launch load again (for the active profile) and resolves when it finished. */
  const reloadWallet = useCallback(
    () =>
      new Promise<void>((resolve) => {
        loadWaiters.current.push(resolve);
        setLoadRequest((n) => n + 1);
      }),
    [loadWaiters, setLoadRequest],
  );

  return { reloadWallet };
}

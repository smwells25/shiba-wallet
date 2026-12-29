// Creating, importing and revealing the recovery phrase in the wallet
// provider, moved from WalletContext.tsx unchanged and called in the same place.
// The state setters and refs it receives from the provider are listed in its
// dependency arrays too; each keeps one identity for the provider's life, so
// no callback is made again and no effect runs again because of them.
import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { createMnemonic, isValidMnemonic } from '@shiba-wallet/core';
import {
  deletePublicAccounts,
  importedKeyVault,
  readPhrase,
  saveNewPhrase,
  upgradePhraseProtectionIfAutomatic,
  type ImportedKeyInfo,
} from '../storage';
import { t } from '../../i18n/index';
import type { SignetAddress } from '../bitcoin-signet';
import { normaliseRecoveryPhrase } from '../phrase-input';
import {
  reconcileStoredImportedAccounts,
  defaultAccountsState,
  resetAccounts,
  type AccountsState,
  type ChainAccount,
} from '../accounts';
import { derivePublic, cachePublic, importedRowsFrom, multisigRowsFrom, multisigInfoFrom, withStoredMultisigs, ALL_CACHE_INDICES } from './rows';
import type { MultisigAccountInfo, WalletStatus } from '../WalletContext';

export function useWalletCreation({
  pendingMnemonic,
  setPendingMnemonic,
  setMultisigInfo,
  setDerived,
  setSignet,
  commitAccounts,
  setStatus,
}: {
  pendingMnemonic: string | null;
  setPendingMnemonic: Dispatch<SetStateAction<string | null>>;
  setMultisigInfo: Dispatch<SetStateAction<Record<number, MultisigAccountInfo>>>;
  setDerived: Dispatch<SetStateAction<Record<number, ChainAccount[]>>>;
  setSignet: Dispatch<SetStateAction<Record<number, SignetAddress>>>;
  commitAccounts: (state: AccountsState | null) => void;
  setStatus: Dispatch<SetStateAction<WalletStatus>>;
}) {
  const beginCreate = useCallback(() => {
    // 128 bits = 12 words. Entropy comes from crypto.getRandomValues via the
    // expo-crypto polyfill installed in src/polyfills.ts.
    setPendingMnemonic(createMnemonic(128));
  }, [setPendingMnemonic]);

  const cancelCreate = useCallback(() => {
    setPendingMnemonic(null);
  }, [setPendingMnemonic]);

  const activate = useCallback(
    async (mnemonic: string) => {
      // Standard storage first, then (policy 'automatic') the move into
      // biometric-protected storage: the two-step order means a cancelled
      // or refused protection prompt can never cost the phrase. Android
      // shows two system prompts here (protected write + read-back check),
      // iOS one (the read-back). Any outcome other than success leaves the
      // wallet working from standard storage, and Settings shows why.
      await saveNewPhrase(mnemonic);
      // A cache left by a previous wallet must never label this one.
      await deletePublicAccounts(ALL_CACHE_INDICES);
      const freshSignet: Record<number, SignetAddress> = {};
      const fresh = derivePublic(mnemonic, [0], freshSignet);
      await cachePublic(fresh, freshSignet);
      await upgradePhraseProtectionIfAutomatic();
      // A new or imported wallet starts with the default list (Account 1 =
      // index 0). Further accounts of an imported phrase reappear with
      // their original keys when added again, because indices are handed
      // out in order.
      const reset = await resetAccounts().catch(() => defaultAccountsState());
      // Imported keys are not part of any phrase. A wipe deletes them, so
      // normally there are none here; any left on this phone (an interrupted
      // wipe) are listed again rather than silently deleted, because the
      // phrase cannot bring them back.
      const list = await importedKeyVault.list().catch(() => ({ keys: [] as ImportedKeyInfo[], damaged: true }));
      const withImported =
        list.damaged || list.keys.length === 0
          ? reset
          : await reconcileStoredImportedAccounts(list.keys.map((k) => k.slot)).catch(() => reset);
      // Multisig records are public bookkeeping; a wipe removes them, so
      // normally there are none here. Any left (an interrupted wipe) are
      // listed again, as on the Multisig screen.
      const { state, entries } = await withStoredMultisigs(withImported);
      setMultisigInfo(multisigInfoFrom(entries));
      setDerived({ ...fresh, ...importedRowsFrom(list.keys), ...multisigRowsFrom(state) });
      setSignet(freshSignet);
      commitAccounts(state);
      setPendingMnemonic(null);
      setStatus('ready');
    },
    [commitAccounts, setDerived, setMultisigInfo, setPendingMnemonic, setSignet, setStatus],
  );

  const confirmCreate = useCallback(async () => {
    if (!pendingMnemonic) {
      throw new Error('No wallet creation in progress');
    }
    await activate(pendingMnemonic);
  }, [pendingMnemonic, activate]);

  const importExisting = useCallback(
    async (raw: string) => {
      // The shared rule for a typed phrase (./phrase-input.ts); the BIP-39
      // check itself stays with the engine (@scure/bip39 validateMnemonic).
      const mnemonic = normaliseRecoveryPhrase(raw);
      if (!isValidMnemonic(mnemonic)) {
        throw new Error('Invalid BIP-39 mnemonic (bad word or checksum)');
      }
      await activate(mnemonic);
    },
    [activate],
  );

  // Uses the phrase the Settings approval prompt just opened (no second
  // prompt). Returns null when it cannot be opened (cancelled, or the
  // protected copy became unreadable — Settings' storage-protection row
  // then explains the latter).
  const revealMnemonic = useCallback(async () => {
    try {
      return await readPhrase(t('prompt.phrase.reveal'));
    } catch {
      return null;
    }
  }, []);

  return { beginCreate, cancelCreate, confirmCreate, importExisting, revealMnemonic };
}

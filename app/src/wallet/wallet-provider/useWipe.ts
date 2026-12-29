// "Remove wallet" in the wallet provider. The body is moved from
// WalletContext.tsx as one block: its statements, their order and what
// each failure does are unchanged, and it is called in the same place.
// The state setters and refs it receives from the provider are listed in its
// dependency arrays too; each keeps one identity for the provider's life, so
// no callback is made again and no effect runs again because of them.
import { useCallback, type Dispatch, type SetStateAction } from 'react';
import {
  appSecureBackend,
  createProfileVault,
  deleteMnemonic,
  deletePublicAccounts,
  dropPhraseTicket,
  importedKeyVault,
  sessionKeyVault,
} from '../storage';
import { AsyncStorage, type RemovableKeyValueStore } from '../store-keys';
import type { PinSlot } from '../pin';
import { appPinPresence, wipeBothWallets, type ProfileVault, type SweepableStore } from '../duress';
import { forgetAllSessions } from '../sessions';
import { clearAllEip7702Owners } from '../aa';
import { wipeRecoveryData } from '../recovery';
import { forgetBrowserConnections } from '../browser-sites';
import { wipeTransactionNotes } from '../notes';
import { resetPendingRegistry } from '../pending-transactions';
import { resetBridgeTransfers } from '../bridge';
import { wipeInbox } from '../inbox';
import { resetPriceAlerts } from '../price-alerts';
import { resetPendingHandles } from '../handle';
import { forgetInsightSnapshots } from '../insights';
import type { SignetAddress } from '../bitcoin-signet';
import { resetContacts } from '../contacts';
import { resetTrackedTokens } from '../tokens';
import { resetTakeoverScanStates } from '../inheritance';
import { resetMultisigRecords } from '../multisig';
import { resetPasskeys } from '../passkeys';
import { resetSpendingLimits } from '../spending-policy';
import { resetAccounts, type AccountsState, type ChainAccount } from '../accounts';
import { ALL_CACHE_INDICES } from './rows';
import type { MultisigAccountInfo, WalletStatus } from '../WalletContext';

export function useWipe({
  commitAccounts,
  setSessionSlot,
  setDerived,
  setSignet,
  setMultisigInfo,
  setPendingMnemonic,
  setProfileKey,
  setStatus,
}: {
  commitAccounts: (state: AccountsState | null) => void;
  setSessionSlot: (slot: PinSlot | null) => void;
  setDerived: Dispatch<SetStateAction<Record<number, ChainAccount[]>>>;
  setSignet: Dispatch<SetStateAction<Record<number, SignetAddress>>>;
  setMultisigInfo: Dispatch<SetStateAction<Record<number, MultisigAccountInfo>>>;
  setPendingMnemonic: Dispatch<SetStateAction<string | null>>;
  setProfileKey: Dispatch<SetStateAction<number>>;
  setStatus: Dispatch<SetStateAction<WalletStatus>>;
}) {
  const wipe = useCallback(async () => {
    // With an app PIN (duress wallet Stage 2): "Remove wallet" removes BOTH
    // wallets, whichever is open, every per-wallet record of both storage
    // profiles and the PIN record (./duress.ts wipeBothWallets;
    // docs/DURESS_WALLET.md section 7.3). The same resets as below run for
    // each wallet, through stores and vaults bound to its profile.
    if (appPinPresence.get()) {
      const resetRecords = async (store: RemovableKeyValueStore, vault: ProfileVault) => {
        await forgetAllSessions(store, vault.sessionKeys).catch(() => undefined);
        await wipeRecoveryData(store).catch(() => undefined);
        await resetPasskeys(store).catch(() => undefined);
        await resetSpendingLimits(store).catch(() => undefined);
        await forgetBrowserConnections(store).catch(() => undefined);
        await wipeTransactionNotes(store).catch(() => undefined);
        await resetMultisigRecords(store).catch(() => undefined);
        await resetPendingRegistry(store).catch(() => undefined);
        await resetPriceAlerts(store).catch(() => undefined);
        await resetBridgeTransfers(store).catch(() => undefined);
        await wipeInbox(store).catch(() => undefined);
        await resetPendingHandles(store).catch(() => undefined);
        // The risk overview's in-memory readings (phase 25 item 2) go with the
        // wallet so a re-import in the same process never shows an old reading.
        forgetInsightSnapshots();
        await resetContacts(store).catch(() => undefined);
        await resetTrackedTokens(store).catch(() => undefined);
        await resetTakeoverScanStates(store).catch(() => undefined);
        await clearAllEip7702Owners(store).catch(() => undefined);
        await resetAccounts(store).catch(() => undefined);
      };
      await wipeBothWallets({
        store: AsyncStorage as unknown as SweepableStore,
        backend: appSecureBackend(),
        vaultFor: (profile) => createProfileVault(profile),
        resetRecords,
        publicAccountIndices: ALL_CACHE_INDICES,
      });
      dropPhraseTicket();
      setDerived({});
      setSignet({});
      setMultisigInfo({});
      commitAccounts(null);
      setPendingMnemonic(null);
      setSessionSlot(null);
      setProfileKey((k) => k + 1);
      setStatus('no-wallet');
      return;
    }
    // Imported private keys (feature 12) first: if deleting them fails, the
    // wipe stops before anything else is removed, so an imported key can
    // never outlive the wallet it belongs to unnoticed.
    await importedKeyVault.removeAll();
    // Session keys (phase 8 item 2) are key material too: delete them from
    // secure storage with the list (best-effort; on-chain grants are not
    // affected — the Sessions screen warns about that before a wipe).
    await forgetAllSessions(AsyncStorage, sessionKeyVault).catch(() => undefined);
    // Recovery records, recoveries in progress and recovered-account
    // attachments are local bookkeeping (no key material); they go with the
    // wallet. Nothing on-chain changes. Settings offers the record export
    // before this runs.
    await wipeRecoveryData(AsyncStorage).catch(() => undefined);
    // Passkey details (phase 8 item 3) are public metadata only (the private
    // key lives in the platform authenticator); they go with the wallet. An
    // installed passkey stays installed on-chain — Settings says so.
    await resetPasskeys(AsyncStorage).catch(() => undefined);
    // Spending limits and their record are per-address settings of this
    // wallet; they go with it.
    await resetSpendingLimits(AsyncStorage).catch(() => undefined);
    // In-app browser connections (feature 79) are public per-site records of
    // this wallet's accounts; they go with it (WalletConnectContext also
    // clears the bridge's memory when the status becomes 'no-wallet').
    await forgetBrowserConnections(AsyncStorage).catch(() => undefined);
    await wipeTransactionNotes(AsyncStorage).catch(() => undefined);
    await resetMultisigRecords(AsyncStorage).catch(() => undefined);
    // The pending-transaction registry holds only hashes, nonces and fees
    // of this wallet's own broadcasts; a wipe forgets them with the rest.
    await resetPendingRegistry(AsyncStorage).catch(() => undefined);
    // The price-alert watchlist holds only asset ids and thresholds; a
    // wipe forgets it with the rest (CTO, phase 20 item 1).
    await resetPriceAlerts(AsyncStorage).catch(() => undefined);
    // Bridge transfers (./bridge.ts) are public records of this wallet's
    // sends; a wipe forgets them with the rest.
    await resetBridgeTransfers(AsyncStorage).catch(() => undefined);
    await wipeInbox(AsyncStorage).catch(() => undefined);
    await resetPendingHandles(AsyncStorage).catch(() => undefined);
    forgetInsightSnapshots(); // the risk overview's in-memory readings (phase 25 item 2)
    // Contacts, tracked-token lists, the takeover-scan bookkeeping and the
    // EIP-7702 upgrade marks are this wallet's records too (declared
    // 'wallet' in store-keys.ts); a wipe forgets them with the rest (pass
    // p23-build finding 1: a contact survived the wipe).
    // scripts/check-storage-seam.mjs fails when a wallet-scoped key is
    // neither reset here and in resetRecords above nor listed there with the
    // reason it is cleared another way or kept.
    await resetContacts(AsyncStorage).catch(() => undefined);
    await resetTrackedTokens(AsyncStorage).catch(() => undefined);
    await resetTakeoverScanStates(AsyncStorage).catch(() => undefined);
    // The EIP-7702 upgrade marks name this wallet's addresses (aa-config);
    // the endpoint fields of that record stay as device settings.
    await clearAllEip7702Owners(AsyncStorage).catch(() => undefined);
    await deleteMnemonic();
    // The public account cache (addresses only) goes with the wallet.
    await deletePublicAccounts(ALL_CACHE_INDICES);
    await resetAccounts().catch(() => undefined);
    setDerived({});
    setSignet({});
    setMultisigInfo({});
    commitAccounts(null);
    setPendingMnemonic(null);
    setStatus('no-wallet');
  }, [commitAccounts, setSessionSlot, setDerived, setMultisigInfo, setPendingMnemonic, setProfileKey, setSignet, setStatus]);

  return { wipe };
}

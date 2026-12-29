// The app lock and the open profile (duress wallet Stage 2) of the wallet
// provider, moved from WalletContext.tsx unchanged and called in the same place.
// The state setters and refs it receives from the provider are listed in its
// dependency arrays too; each keeps one identity for the provider's life, so
// no callback is made again and no effect runs again because of them.
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { appSecureBackend, createProfileVault, dropPhraseTicket } from '../storage';
import { AsyncStorage, activeStoreProfile, profileBoundStore, setActiveStoreProfile } from '../store-keys';
import {
  attemptPin,
  clearDuressSlot,
  deletePinRecord,
  isNearCopy,
  notUsableMessage,
  pinRefusalMessage,
  pinCountdownOf,
  readPinRecord,
  sameLockSecret,
  setAppPin,
  setLockSlots,
  setPinSlot,
  PIN_DAMAGED_MESSAGE,
  PinRecordDamagedError,
  lockCheckFailedMessage,
  type LockKind,
  type PinCountdown,
  type PinSlot,
} from '../pin';
import {
  DECOY_STORE_PROFILE,
  DURESS_MUST_DIFFER,
  PIN_ACTION_NOT_COMPLETED,
  appLockKind,
  appPinPresence,
  decoyWalletExists,
  profileForSlot,
  removeProfileRecords,
  setUpDecoyWallet,
  type ProfileVault,
  type SweepableStore,
} from '../duress';
import { forgetAllSessions } from '../sessions';
import { walletConnectFollowProfile } from '../walletconnect';
import { resetBridgeTransfers } from '../bridge';
import { ALL_CACHE_INDICES } from './rows';

export function useLockActions({
  setPinSessionSlot,
  pinSessionSlotRef,
  awaitingPinRef,
  setAwaitingPin,
  setProfileKey,
  reloadWallet,
}: {
  setPinSessionSlot: Dispatch<SetStateAction<PinSlot | null>>;
  pinSessionSlotRef: RefObject<PinSlot | null>;
  awaitingPinRef: RefObject<boolean>;
  setAwaitingPin: Dispatch<SetStateAction<boolean>>;
  setProfileKey: Dispatch<SetStateAction<number>>;
  reloadWallet: () => Promise<void>;
}) {
  const setSessionSlot = useCallback((slot: PinSlot | null) => {
    pinSessionSlotRef.current = slot;
    setPinSessionSlot(slot);
  }, [pinSessionSlotRef, setPinSessionSlot]);

  const unlockWithPin = useCallback(
    async (pin: string): Promise<{ ok: true } | { ok: false; message: string; countdown?: PinCountdown }> => {
      let outcome;
      try {
        outcome = await attemptPin(appSecureBackend(), pin);
      } catch (e) {
        // The lock's own word: "The PIN could not be checked. Try again." or
        // the passphrase form (the kind is the device fact read at launch).
        return { ok: false, message: e instanceof PinRecordDamagedError ? PIN_DAMAGED_MESSAGE : lockCheckFailedMessage(appLockKind.get()) };
      }
      if (outcome.kind !== 'opened') {
        const message = pinRefusalMessage(outcome, Date.now());
        const countdown = pinCountdownOf(outcome);
        return countdown ? { ok: false, message, countdown } : { ok: false, message };
      }
      const profile = profileForSlot(outcome.slot);
      const switching = awaitingPinRef.current || activeStoreProfile().id !== profile.id;
      setSessionSlot(outcome.slot);
      if (switching) {
        // The other wallet's opened secret must never serve this one.
        dropPhraseTicket();
        setActiveStoreProfile(profile);
        // The SDK keeps one client per wallet (./walletconnect.ts): the other
        // wallet's stops listening to the relay while this one is open.
        void walletConnectFollowProfile(profile);
        // The Bridge screen's list in memory belongs to the other wallet.
        void resetBridgeTransfers();
        setProfileKey((k) => k + 1);
        await reloadWallet();
      }
      awaitingPinRef.current = false;
      setAwaitingPin(false);
      return { ok: true };
    },
    [reloadWallet, setSessionSlot, awaitingPinRef, setAwaitingPin, setProfileKey],
  );

  /** The current PIN of the OPEN wallet (Settings); throws the lock screen's sentence otherwise. */
  const checkSessionPin = useCallback(async (pin: string): Promise<PinSlot> => {
    const slot = pinSessionSlotRef.current ?? 'primary';
    const outcome = await attemptPin(appSecureBackend(), pin, {}, slot);
    if (outcome.kind !== 'opened') throw new Error(pinRefusalMessage(outcome, Date.now()));
    return slot;
  }, [pinSessionSlotRef]);

  const turnOnAppPin = useCallback(
    async (pin: string, kind: LockKind = 'pin') => {
      await setAppPin(appSecureBackend(), pin, {}, kind);
      setSessionSlot('primary');
      appLockKind.set(kind);
      appPinPresence.set(true);
    },
    [setSessionSlot],
  );

  /** Whether a duress secret is the app secret again (a PIN) or a near copy of it (a passphrase), for the lock's kind. */
  const duressTooClose = useCallback(async (appSecret: string, duressSecret: string): Promise<string | null> => {
    const kind = (await readPinRecord(appSecureBackend()))?.kind ?? 'pin';
    if (kind === 'pin') return sameLockSecret('pin', appSecret, duressSecret) ? DURESS_MUST_DIFFER : null;
    return isNearCopy(appSecret, duressSecret) ? notUsableMessage('phr') : null;
  }, []);

  const changeAppPin = useCallback(
    async (currentPin: string, nextPin: string) => {
      const slot = await checkSessionPin(currentPin);
      await setPinSlot(appSecureBackend(), slot, nextPin);
    },
    [checkSessionPin],
  );

  const decoyVault = useCallback((): ProfileVault => createProfileVault(DECOY_STORE_PROFILE), []);

  /** Removes the second wallet's keys and every record of its profile (the real wallet's are not touched). */
  const removeDecoyWallet = useCallback(async () => {
    const vault = decoyVault();
    await vault.importedKeys.removeAll();
    await forgetAllSessions(profileBoundStore(AsyncStorage, DECOY_STORE_PROFILE), vault.sessionKeys).catch(() => undefined);
    await vault.removePhrase();
    await vault.deletePublicAccounts(ALL_CACHE_INDICES);
    await removeProfileRecords(AsyncStorage as unknown as SweepableStore, DECOY_STORE_PROFILE);
  }, [decoyVault]);

  const turnOffAppPin = useCallback(
    async (currentPin: string) => {
      const slot = await checkSessionPin(currentPin);
      // Opened by the duress PIN: the PIN is not removed here, because doing
      // so would leave the real wallet without its PIN (rule 4 of
      // docs/DURESS_WALLET.md section 1.2). The sentence says nothing about
      // which wallet is open (section 7.9).
      if (slot !== 'primary') throw new Error(PIN_ACTION_NOT_COMPLETED);
      if (await decoyWalletExists(decoyVault())) await removeDecoyWallet();
      await deletePinRecord(appSecureBackend());
      appPinPresence.set(false);
      appLockKind.set('pin');
      setSessionSlot(null);
    },
    [checkSessionPin, decoyVault, removeDecoyWallet, setSessionSlot],
  );

  const duressPinSet = useCallback(async () => {
    if (pinSessionSlotRef.current !== 'primary') return false;
    return decoyWalletExists(decoyVault());
  }, [decoyVault, pinSessionSlotRef]);

  const addDuressPin = useCallback(
    async (currentPin: string, duressPin: string, realPhrase: string) => {
      const slot = await checkSessionPin(currentPin);
      // Only the real wallet can add one (section 7.1); under the second
      // wallet the steps run the same way and end with a neutral sentence.
      if (slot !== 'primary') throw new Error(PIN_ACTION_NOT_COMPLETED);
      // Checked BEFORE the second wallet is set up, in the lock's own form.
      const tooClose = await duressTooClose(currentPin, duressPin);
      if (tooClose) throw new Error(tooClose);
      await setUpDecoyWallet(realPhrase, decoyVault());
      await setPinSlot(appSecureBackend(), 'duress', duressPin);
    },
    [checkSessionPin, decoyVault, duressTooClose],
  );

  const changeDuressPin = useCallback(
    async (currentPin: string, nextDuressPin: string) => {
      const slot = await checkSessionPin(currentPin);
      if (slot !== 'primary') throw new Error(PIN_ACTION_NOT_COMPLETED);
      const tooClose = await duressTooClose(currentPin, nextDuressPin);
      if (tooClose) throw new Error(tooClose);
      await setPinSlot(appSecureBackend(), 'duress', nextDuressPin);
    },
    [checkSessionPin, duressTooClose],
  );

  const switchAppLockKind = useCallback(
    async (currentSecret: string, kind: LockKind, nextAppSecret: string, nextDuressSecret: string | null) => {
      const slot = await checkSessionPin(currentSecret);
      // Only the real wallet can rewrite both slots; under the second wallet
      // the steps run the same way and end with the neutral sentence
      // (docs/DURESS_WALLET.md section 8.2.7).
      if (slot !== 'primary') throw new Error(PIN_ACTION_NOT_COMPLETED);
      // A second wallet without a duress secret of the new kind would be
      // left with no way to open it: refuse rather than orphan it.
      const decoy = await decoyWalletExists(decoyVault());
      if (decoy !== (nextDuressSecret !== null)) throw new Error('The duress secret must be chosen again together with the app lock. Nothing was changed.');
      await setLockSlots(appSecureBackend(), kind, nextAppSecret, nextDuressSecret);
      appLockKind.set(kind);
    },
    [checkSessionPin, decoyVault],
  );

  const removeDuressPin = useCallback(
    async (currentPin: string) => {
      const slot = await checkSessionPin(currentPin);
      if (slot !== 'primary') throw new Error(PIN_ACTION_NOT_COMPLETED);
      await clearDuressSlot(appSecureBackend());
      await removeDecoyWallet();
    },
    [checkSessionPin, removeDecoyWallet],
  );

  return { setSessionSlot, unlockWithPin, turnOnAppPin, changeAppPin, turnOffAppPin, duressPinSet, addDuressPin, changeDuressPin, switchAppLockKind, removeDuressPin };
}

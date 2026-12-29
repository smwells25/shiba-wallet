// The listeners the wallet provider registers once for its whole life,
// moved from WalletContext.tsx unchanged and called in the same place.
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { dropPhraseTicket } from '../storage';
import { AsyncStorage } from '../store-keys';
import { addAaBroadcastRecorder, addAaOperationSentListener, addAaSentListener } from '../aa';
import { recoveryRecordListener } from '../recovery';
import { pendingUserOpBroadcastRecorder, pendingUserOpRecorder } from '../pending-transactions';
import { installSpendingRecorder } from '../spending-policy';

export function useWalletListeners() {
  // Recovery records (phase 8 item 4): a Kernel v3.3 account's record is
  // started on its first accepted smart-account operation, whichever screen
  // sent it (aa.ts notifies after the bundler accepted; public data only).
  useEffect(() => addAaSentListener(recoveryRecordListener(AsyncStorage)), []);

  // Stuck-operation coverage (phase 20 item 3): every smart-account
  // operation the bundler accepted — from Send, Swap, Staking, Sessions
  // (installs, revokes, payments, swaps), WalletConnect and the in-app
  // browser, multisig submits — is recorded in the pending registry, so
  // Activity shows its status and "Check status". Registered once here.
  useEffect(() => addAaOperationSentListener(pendingUserOpRecorder(AsyncStorage)), []);
  // Phase 23 item 8: the same registry lists each operation BEFORE it is
  // handed to the bundler (a bundler that never answers leaves it listed)
  // and removes it again when the bundler refuses it.
  useEffect(() => addAaBroadcastRecorder(pendingUserOpBroadcastRecorder(AsyncStorage)), []);

  // App-enforced spending limits (phase 12 item 3): record what left the
  // account, but only after the node (sendEvm) or the bundler (sendAa)
  // accepted the send; failed sends are never recorded.
  useEffect(() => installSpendingRecorder(AsyncStorage), []);

  // A phrase held by the approval gate (./storage.ts) never outlives the
  // app's time in the foreground. Only 'background' counts: iOS reports
  // 'inactive' while its own Face ID prompt is up, and dropping the phrase
  // that prompt just opened would only cause a second prompt.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') dropPhraseTicket();
    });
    return () => sub.remove();
  }, []);
}

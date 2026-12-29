// The spending limit's gate before a send (the decision itself is in
// spending-policy.ts): the limit's refusal and its question, asked as alerts
// before the device prompt. components/SpendingPolicyViews.tsx re-exports both
// functions for the screens that import them from there.

import { Alert } from 'react-native';
import { requireLocalAuth } from './biometric';
import {
  evaluateBeforeSigning,
  spendingBlockAlertText,
  spendingInputForQuote,
  type Outflow,
  type SpendingCheck,
} from './spending-policy';
import type { EvmSendQuote } from './send';
import type { Erc20SendQuote } from './send-erc20';
import type { NftSendQuote } from './send-nft';
import type { AaSendQuote } from './aa';
import { localize, t, tx } from '../i18n/index';

/**
 * Screen side of the app-enforced spending policy (wallet/spending-policy.ts).
 *
 * spendingGateForQuote is the one call every EVM confirm step makes AFTER
 * its eth_call (or bundler-estimate) gate and BEFORE its biometric gate. It
 * resolves true when the send may go on to that biometric gate:
 *  - no limit for this account and network, or the send fits: true;
 *  - over a limit: an alert naming the token, the cap, the window and what
 *    is already spent; "Send anyway" is offered only when every exceeded
 *    limit was set up with "allow override" (default off), and the send then
 *    still passes the screen's own biometric gate. On the passkey path,
 *    which has no app-level gate of its own, `authenticateOverride` makes the
 *    override itself ask for the device check;
 *  - stored limits unreadable: an alert and false (fail closed).
 */
export async function spendingGateForQuote(args: {
  chain: string;
  /** The account's own EOA (signer / smart-account owner). */
  owner: string;
  /** The EOA the quote was prepared for (ignored for smart-account quotes). */
  from: string;
  quote: EvmSendQuote | Erc20SendQuote | NftSendQuote | AaSendQuote;
  /** The quote's endpoint, used for the preview simulation. */
  url: string | null;
  /** Outflows the caller knows beyond the calls (the swap's sell amount). */
  quoteOutflows?: Outflow[];
  authenticateOverride?: boolean;
}): Promise<boolean> {
  let check: SpendingCheck;
  try {
    const input = spendingInputForQuote(args.quote, args.from);
    check = await evaluateBeforeSigning({
      scope: { chain: args.chain, owner: args.owner },
      spender: input.spender,
      calls: input.calls,
      fee: input.fee,
      url: args.url,
      ...(args.quoteOutflows ? { quoteOutflows: args.quoteOutflows } : {}),
    });
  } catch (e) {
    Alert.alert(t('limits.unreadable.title'), t('limits.checkFailed', { reason: e instanceof Error ? e.message : String(e) }));
    return false;
  }
  return confirmSpendingCheck(check, { authenticateOverride: args.authenticateOverride === true });
}

/** The alert half of the gate (exported for screens that build the check themselves). */
export function confirmSpendingCheck(
  check: SpendingCheck,
  options: { authenticateOverride?: boolean } = {},
): Promise<boolean> {
  if (check.status === 'no-policy' || check.status === 'allowed') return Promise.resolve(true);
  if (check.status === 'unreadable') {
    Alert.alert(localize(check.title), localize(check.message));
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress: () => void }[] = [
      { text: check.overrideAllowed ? tx('Cancel') : tx('OK'), style: 'cancel', onPress: () => resolve(false) },
    ];
    if (check.overrideAllowed) {
      buttons.push({
        text: tx('Send anyway'),
        style: 'destructive',
        onPress: () => {
          if (!options.authenticateOverride) {
            resolve(true);
            return;
          }
          void requireLocalAuth(t('prompt.spending.over')).then((auth) => {
            if (!auth.ok) Alert.alert(tx('Not sent'), auth.message);
            resolve(auth.ok);
          });
        },
      });
    }
    // Pass p28-emu1 finding 5: a hard refusal closes "Nothing was signed." like the Solana one (spending-policy.ts).
    const alert = spendingBlockAlertText(check);
    Alert.alert(alert.title, alert.message, buttons, {
      cancelable: true,
      onDismiss: () => resolve(false),
    });
  });
}

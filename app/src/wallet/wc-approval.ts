// What the connected-app approval sheet (components/WcApprovalSheet.tsx) and
// the WalletConnect provider (WalletConnectContext.tsx) both use: the state of
// a request's quote, the choices the sheet hands the provider, and the rule
// that decides whether a quoted request may be approved. Nothing here draws.

import type { KernelPermissionInstall, SessionKeyGrant } from '@shiba-wallet/chains-evm';
import type { EvmSendQuote } from './send';
import type { AaAccountType, AaClientBundle, AaSendQuote } from './aa';

export type TxQuoteState =
  | { status: 'loading' }
  /**
   * Regular-account transaction: `url` is the endpoint that produced the
   * quote (after any failover); the preview, the risk checks and the send
   * all use it. `note` is set after an automatic re-quote at approval time
   * (WC_REQUOTED_NOTE).
   */
  | { status: 'ready'; quote: EvmSendQuote; url: string; from: string; note?: string }
  /**
   * Smart-account session (phase 7): the transaction or ERC-5792 batch
   * quoted as ONE UserOperation. Reaching this state means the bundler's
   * gas estimate (its simulation of the whole operation) passed — the AA
   * path's pre-flight gate.
   */
  | { status: 'ready-aa'; quote: AaSendQuote; bundle: AaClientBundle; url: string; owner: string }
  /**
   * ERC-7715 permission request (phase 8 item 2): the explicit, root-signed
   * session install for `grant` (possibly narrowed by the user), quoted as
   * ONE UserOperation — the bundler estimate passed.
   */
  | {
      status: 'ready-permission';
      quote: AaSendQuote;
      bundle: AaClientBundle;
      url: string;
      owner: string;
      install: KernelPermissionInstall;
      grant: SessionKeyGrant;
    }
  | { status: 'error'; message: string };

/** What the proposal sheet offers when a verified smart account exists. */
export interface SmartAccountOption {
  address: string;
  accountType: AaAccountType;
  signsMessages: boolean;
}

/** How the user chose to connect a proposal. */
export type ConnectAs = 'eoa' | 'smart';

/**
 * Who signs a message request on a Kernel smart-account session (phase 8
 * item 3): the owner key (default) or this device's passkey installed on
 * that smart account.
 */
export type MessageSigner = 'owner' | 'passkey';

/** Loads the ACTIVE chain's verified smart-account bundle for an account index. */
export type AaBundleLoader = (
  accountIndex: number,
) => Promise<{ bundle: AaClientBundle; url: string } | null>;

/**
 * Approve-gate for a transaction request, shared by the sheet's button
 * state and the provider's approve handler (defense in depth: the handler
 * refuses even if a stale render let the press through).
 */
export function txApprovalAllowed(txQuote: TxQuoteState | null, overrideSimulation: boolean): boolean {
  // Smart-account path: a ready quote means the bundler's estimate (its
  // simulation of the whole operation) passed; there is no override.
  if (txQuote?.status === 'ready-aa' || txQuote?.status === 'ready-permission') return true;
  if (txQuote?.status !== 'ready') return false;
  return txQuote.quote.simulation.ok || overrideSimulation;
}

/**
 * The Bridge screen's flow, apart from its layout and from React.
 *
 * The screen moves test ETH (LayerZero through Stargate) or USDC (Circle
 * CCTP) from the active test network, the SOURCE, to another test network,
 * the DESTINATION. It quotes every provider the user can choose, prepares the
 * transfer for its confirm (the regular account's transaction, with the exact
 * USDC approval as a first transaction when one is needed, or one operation
 * of the smart account), sends it, keeps a record of it, follows the record
 * on both networks, and from a stored record sends the step that completes a
 * transfer on the destination network: CCTP's mint, or Stargate's delivery
 * transaction (its retry), each from the regular account while the
 * destination is the active network. Which account pays for the transfer
 * comes in as one input, `payer` ('regular' or 'smart').
 *
 * Each step that has an effect is a function here that RECEIVES its effects
 * (the endpoint reads, the quote and the preparations, the stored transfers,
 * the tracking, the spending limits, the device prompt, the signature and the
 * sends), returns an outcome, and presents nothing: the hook in
 * useBridgeFlow.ts binds these steps to the screen's state, supplies the real
 * effects and hands the message of each outcome to the screen's presenter.
 * `progress` is how a step reports what it has started while it is still
 * running, so that the screen can show it at that moment.
 *
 * Every step keeps the order of its gates as the screen had them: on the
 * regular account the endpoint the quote was prepared through must still be
 * the one the wallet uses and the pre-flight simulation must have passed; on
 * the smart account the endpoint is compared first and the bundler's fee
 * floor checked next; then the spending limits (not for the approval, which
 * moves nothing); the device prompt after them; the signature last. When a
 * gate refuses, nothing is signed or sent. A device prompt that throws is not
 * caught here: the step rejects, as the screen's handlers did.
 * scripts/check-bridge-flow.mjs runs each step with recording fakes and holds
 * the whole screen to a record of what it did before this module existed.
 *
 * This file imports types only: it loads nothing of React Native, storage,
 * the key vault or the network, so the checks load it under Node as it is.
 */
import type { DerivedAccount } from '@shiba-wallet/core';
import type { JsonRpcTransport } from '@shiba-wallet/chains-evm';
import type { EvmSendQuote, SendResult, sendEvm } from '../../wallet/send.ts';
import type { AaClientBundle, AaSendQuote, checkAaQuoteBeforeApproval, sendAa, waitForAaReceipt } from '../../wallet/aa.ts';
import type { LocalAuthOutcome } from '../../wallet/biometric.ts';
import type { PrePromptStep } from '../../wallet/pre-prompt-guard.ts';
import type { UsableEndpoint, callWithFailover } from '../../config/networks.ts';
import type { waitForAllowance } from '../../wallet/swap.ts';
import type {
  BridgePlan,
  BridgeReaders,
  BridgeTransferRecord,
  bridgeCheckErrorText,
  bridgeConfirmModel,
  bridgeNeedsApproval,
  broadcastStamped,
  prepareBridgeAa,
  prepareBridgeApprove,
  prepareBridgeMint,
  prepareBridgeRetry,
  prepareBridgeSend,
  quoteBridge,
  recordBridgeTransfer,
  trackBridgeTransfer,
  trackedPatch,
  updateBridgeTransfer,
  withBridgeQuoteDeadline,
} from '../../wallet/bridge.ts';
import type { ProviderRowQuote } from '../BridgeViews.tsx';

/** The views of the Bridge screen, one at a time. */
export type BridgePhase = 'form' | 'preparing' | 'approve' | 'approving' | 'confirm' | 'sending' | 'aa-confirm' | 'aa-sending' | 'success';

/** Which account pays for the transfer and signs it: the regular account, or the smart account (one operation). */
export type BridgePayer = 'regular' | 'smart';

/** Who receives the transfer on the destination network (USDC may go to the smart account). */
export type BridgeRecipientKind = 'regular' | 'smart-account';

/**
 * The phase each outcome and each progress report leads to. A return to the
 * form always goes through the hook's backToForm, which also drops the plan
 * and its quotes; an outcome that presents a message over the view it is in
 * changes no phase.
 */
export const BRIDGE_PHASE_AFTER = {
  /** Every return to the form that drops what was prepared, and Done on the success view. */
  back: 'form',
  /** Review: the quote and its preparation, then the confirm of the payer's path (the approval first when USDC needs one). */
  review: { preparing: 'preparing', 'aa-ready': 'aa-confirm', approve: 'approve', main: 'confirm' },
  /** The regular account's exact approval (USDC, step 1 of 2). */
  approve: { signing: 'approving', 'burn-quoted': 'confirm', failed: 'approve' },
  /** The regular account's transfer. */
  send: { signing: 'sending', sent: 'success', failed: 'confirm' },
  /** The transfer as one smart-account operation. */
  smartSend: { signing: 'aa-sending', sent: 'success' },
} as const satisfies { back: BridgePhase } & Record<'review' | 'approve' | 'send' | 'smartSend', Record<string, BridgePhase>>;

/** The signature as the wallet gives it: the key of `expectAddress` exists only inside `use`. */
export type SignWith = <T>(chainId: string, expectAddress: string, use: (signer: DerivedAccount) => Promise<T>) => Promise<T>;

/** The spending-limit check before the device prompt (components/SpendingPolicyViews.tsx). */
export type SpendingGate = (args: { chain: string; owner: string; from: string; quote: EvmSendQuote | AaSendQuote; url: string | null }) => Promise<boolean>;

/** The comparison of the endpoint a quote was prepared through with the one the wallet uses now: a sentence when they differ, else null. */
export type EndpointProblem = (pinned: string) => Promise<string | null>;

// ---------------------------------------------------------------------------
// Following a stored transfer
// ---------------------------------------------------------------------------

/**
 * Asks where one recorded transfer is and stores the answer (or the error,
 * as plain text) on the record. A transfer already being checked is
 * skipped, so the 15-second timer and "Check now" never overlap.
 */
export async function checkBridgeRecord(
  record: BridgeTransferRecord,
  readers: BridgeReaders,
  inFlight: Set<string>,
  busy: (id: string, on: boolean) => void,
  effects: {
    trackBridgeTransfer: typeof trackBridgeTransfer;
    updateBridgeTransfer: typeof updateBridgeTransfer;
    trackedPatch: typeof trackedPatch;
    bridgeCheckErrorText: typeof bridgeCheckErrorText;
    now: () => number;
  },
): Promise<void> {
  const { trackBridgeTransfer, updateBridgeTransfer, trackedPatch, bridgeCheckErrorText, now } = effects;
  if (inFlight.has(record.id)) return;
  inFlight.add(record.id);
  busy(record.id, true);
  try {
    const status = await trackBridgeTransfer(record, readers);
    // The status, and a CCTP transfer's checked attested message, so a restart can offer the mint again.
    updateBridgeTransfer(record.id, trackedPatch(record, status, now()));
  } catch (e) {
    // This wallet's own refusals are shown whole; only node and endpoint
    // errors are cut to their first sentence (pass p23-cctp-recheck).
    updateBridgeTransfer(record.id, { checkedAt: now(), checkError: bridgeCheckErrorText(e) });
  } finally {
    inFlight.delete(record.id);
    busy(record.id, false);
  }
}

/**
 * What a smart-account operation's receipt changes on its record: a reverted
 * operation is the transfer failed (with the bundle transaction), an included
 * one gives the record its bundle transaction; null when there is nothing to
 * change. `revertedDetail` is the record's sentence for a reverted operation.
 */
export function receiptPatch(
  summary: { success: boolean | null; txHash: string | null },
  now: number,
  revertedDetail: string,
): Partial<Omit<BridgeTransferRecord, 'id'>> | null {
  if (summary.success === false) {
    return { sourceTxHash: summary.txHash, checkedAt: now, status: { state: 'failed', detail: revertedDetail } };
  }
  if (summary.txHash) return { sourceTxHash: summary.txHash };
  return null;
}

/** The smart-account operation's receipt, waited for after the success view is shown. */
export async function waitForOperation(
  input: { bundle: AaClientBundle; userOpHash: string },
  effects: { waitForAaReceipt: typeof waitForAaReceipt },
): Promise<{ kind: 'found'; summary: { success: boolean | null; txHash: string | null } } | { kind: 'timeout' }> {
  const { waitForAaReceipt } = effects;
  let summary: { success: boolean | null; txHash: string | null };
  try {
    ({ summary } = await waitForAaReceipt(input.bundle, input.userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }));
  } catch {
    return { kind: 'timeout' };
  }
  return { kind: 'found', summary };
}

/**
 * The transfer list forgotten (the list stored on this phone could not be
 * read), then read again: whether it is still read-only. A failure of either
 * leaves it read-only.
 */
export async function resetTransfers(effects: { resetBridgeTransfers: () => Promise<void>; loadBridgeTransfers: () => Promise<{ readOnly: boolean }> }): Promise<boolean> {
  const { resetBridgeTransfers, loadBridgeTransfers } = effects;
  try {
    await resetBridgeTransfers();
    const r = await loadBridgeTransfers();
    return r.readOnly;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Quoting
// ---------------------------------------------------------------------------

/** What a quote is asked for: the form's choices, the payer, and the accounts of the moment. */
export interface QuoteInput {
  /** The source network (the active one). */
  caip2: string;
  /** The destination network's chain id, or null when none is chosen. */
  chosenDestination: number | null;
  payer: BridgePayer;
  recipientKind: BridgeRecipientKind;
  /** The regular account (the sender on the regular path, the smart account's owner, the recipient unless the smart account is). */
  owner: string;
  /** The smart-account session of this render, or null. */
  bundle: AaClientBundle | null;
  /** The network's coin as the screen names it. */
  symbol: string;
}

export interface QuoteEffects {
  resolveAaSender: (bundle: AaClientBundle, owner: string) => Promise<string>;
  quoteBridge: typeof quoteBridge;
  /** The readers for the adapters: the given endpoint for the active network, the built-in defaults elsewhere. */
  readersFor: (sourceUrl: string | null) => BridgeReaders;
  /** This wallet's refusal (wallet/bridge.ts BridgeRefusal), whose sentence is shown as it is. */
  refusal: (message: string) => Error;
}

/** Quotes one provider for the form's choices through the endpoint `sourceUrl` (no send path involved). */
export async function quotePlan(input: QuoteInput & { amount: bigint; provider: string; sourceUrl: string }, effects: QuoteEffects): Promise<BridgePlan> {
  const { resolveAaSender, quoteBridge, readersFor, refusal } = effects;
  const { caip2, chosenDestination, payer, recipientKind, owner, bundle, symbol, amount, provider, sourceUrl } = input;
  if (chosenDestination === null) throw refusal('Choose the network to send to.');
  // The smart account's address (the sender, or the USDC recipient when chosen).
  const smartAddress = bundle && (payer === 'smart' || recipientKind === 'smart-account') ? await resolveAaSender(bundle, owner) : null;
  if (recipientKind === 'smart-account' && smartAddress === null) throw refusal('The smart account could not be read just now; go back and try again.');
  // Test ETH always goes to the regular account; USDC to the regular account or the chosen smart account.
  const recipient = recipientKind === 'smart-account' && smartAddress !== null ? smartAddress : owner;
  if (payer === 'smart' && bundle && smartAddress !== null) {
    return quoteBridge({
      caip2,
      destinationChainId: chosenDestination,
      providerId: provider,
      amount,
      sender: smartAddress,
      senderKind: 'smart-account',
      recipient,
      recipientKind,
      nativeSymbol: symbol,
      readers: readersFor(sourceUrl),
    });
  }
  return quoteBridge({
    caip2,
    destinationChainId: chosenDestination,
    providerId: provider,
    amount,
    sender: owner,
    senderKind: 'regular',
    recipient,
    recipientKind,
    nativeSymbol: symbol,
    readers: readersFor(sourceUrl),
  });
}

export type RowQuotesOutcome = { kind: 'quoted'; byProvider: Record<string, ProviderRowQuote | string> } | { kind: 'failed'; error: unknown };

/**
 * Get quotes: every selectable provider row quoted through the endpoint the
 * wallet uses now (with failover), each bounded by the quote deadline; a row
 * that fails keeps its error's sentence as its warning.
 */
export async function quoteRows(
  input: { rowIds: readonly string[]; quote: (amount: bigint, provider: string, sourceUrl: string) => Promise<BridgePlan>; amount: bigint },
  effects: {
    currentEndpoint: () => Promise<UsableEndpoint>;
    callWithFailover: typeof callWithFailover;
    withBridgeQuoteDeadline: typeof withBridgeQuoteDeadline;
    bridgeConfirmModel: typeof bridgeConfirmModel;
    describeError: (e: unknown) => string;
  },
): Promise<RowQuotesOutcome> {
  const { currentEndpoint, callWithFailover, withBridgeQuoteDeadline, bridgeConfirmModel, describeError } = effects;
  const { rowIds, quote, amount } = input;
  const byProvider: Record<string, ProviderRowQuote | string> = {};
  try {
    const start = await currentEndpoint();
    for (const id of rowIds) {
      try {
        // Bounded (pass p28-emu3): a row that does not answer in time shows the timeout sentence as its warning.
        const { value } = await withBridgeQuoteDeadline(callWithFailover(start, (ep) => quote(amount, id, ep.url)));
        const model = bridgeConfirmModel(value);
        byProvider[id] = { fee: model.feeLines.map((f) => `${f.value}`).join(' + '), arrives: `${model.arrives}.` };
      } catch (e) {
        byProvider[id] = describeError(e);
      }
    }
    return { kind: 'quoted', byProvider };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

export type ReviewOutcome =
  | { kind: 'aa-ready'; plan: BridgePlan; quote: AaSendQuote; url: string }
  | { kind: 'eoa-ready'; plan: BridgePlan; quote: EvmSendQuote; step: 'approve' | 'main'; endpoint: UsableEndpoint; switched: boolean }
  | { kind: 'failed'; error: unknown };

/**
 * Review: the chosen provider quoted and the transfer prepared for its
 * confirm. From the smart account, through the session's node: the plan,
 * then one operation of its calls. From the regular account, through the
 * endpoint the wallet uses now (with failover): the plan, then the exact
 * USDC approval when one is needed and not already in place, else the
 * transfer itself. Each is bounded by the quote deadline.
 */
export async function reviewTransfer(
  input: {
    payer: BridgePayer;
    amount: bigint;
    provider: string;
    owner: string;
    /** The smart-account session and the node URL it was made with (the smart path). */
    bundle: AaClientBundle | null;
    bundleUrl: string | null;
    quote: (amount: bigint, provider: string, sourceUrl: string) => Promise<BridgePlan>;
  },
  effects: {
    currentEndpoint: () => Promise<UsableEndpoint>;
    callWithFailover: typeof callWithFailover;
    withBridgeQuoteDeadline: typeof withBridgeQuoteDeadline;
    transportFor: (url: string) => JsonRpcTransport;
    bridgeNeedsApproval: typeof bridgeNeedsApproval;
    prepareBridgeApprove: typeof prepareBridgeApprove;
    prepareBridgeSend: typeof prepareBridgeSend;
    prepareBridgeAa: typeof prepareBridgeAa;
  },
): Promise<ReviewOutcome> {
  const { currentEndpoint, callWithFailover, withBridgeQuoteDeadline, transportFor, bridgeNeedsApproval, prepareBridgeApprove, prepareBridgeSend, prepareBridgeAa } = effects;
  const { amount, provider, owner, quote } = input;
  if (input.payer === 'smart') {
    try {
      const bundle = input.bundle;
      const aaUrl = input.bundleUrl;
      if (!bundle || !aaUrl) throw new Error('The smart-account session expired; go back and try again.');
      // Bounded (pass p28-emu3): only the race's result is used, so an answer after the deadline is dropped.
      const prepared = await withBridgeQuoteDeadline(
        (async () => {
          const p = await quote(amount, provider, aaUrl);
          return { p, q: await prepareBridgeAa(bundle, owner, p) };
        })(),
      );
      return { kind: 'aa-ready', plan: prepared.p, quote: prepared.q, url: aaUrl };
    } catch (error) {
      return { kind: 'failed', error };
    }
  }
  try {
    const start = await currentEndpoint();
    // Bounded (pass p28-emu3), as on the smart-account path.
    const outcome = await withBridgeQuoteDeadline(callWithFailover(start, async (ep) => {
      const p = await quote(amount, provider, ep.url);
      // USDC through CCTP: step 1 is the exact approval, unless an unused approval of at least the amount is
      // already in place; the burn's pre-flight can pass only after it.
      if (p.approval && (await bridgeNeedsApproval(transportFor(ep.url), p))) {
        return { p, q: await prepareBridgeApprove(ep.url, owner, p), step: 'approve' as const };
      }
      return { p, q: await prepareBridgeSend(ep.url, owner, p), step: 'main' as const };
    }));
    return { kind: 'eoa-ready', plan: outcome.value.p, quote: outcome.value.q, step: outcome.value.step, endpoint: outcome.endpoint, switched: outcome.switched };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// Sending from the regular account
// ---------------------------------------------------------------------------

/** What a confirm of the regular account sends: the plan, its quote and the endpoint it was prepared through. */
export interface AccountConfirm {
  plan: BridgePlan | null;
  eoaQuote: EvmSendQuote | null;
  quotedUrl: string | null;
}

export type ApproveOutcome =
  | { kind: 'nothing' }
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'simulation-failed'; reason: string }
  | { kind: 'not-approved'; message: string }
  /** The approval was sent but the allowance did not appear in time. */
  | { kind: 'not-confirmed'; txid: string }
  /** The approval took effect; the burn quoted after it. */
  | { kind: 'burn-quoted'; burn: EvmSendQuote }
  | { kind: 'failed'; error: unknown };

/**
 * The regular account's USDC step 1 of 2: the exact approval, then the burn
 * quoted once it is confirmed. As on the Staking screen, the approval itself
 * moves nothing, so the spending limits are checked on the burn. The
 * signature is asked for the account the quote was prepared from; the wait
 * and the burn's quote are for the owner of the moment.
 */
export async function approveFromAccount(
  input: AccountConfirm & { owner: string; preparedFrom: string | null; keyChain: string; explorerTxBase: string },
  effects: {
    endpointProblem: EndpointProblem;
    /** The device prompt's title for the approval of a plan, in the app's language. */
    promptTitle: (plan: BridgePlan) => string;
    requireLocalAuth: (title: string) => Promise<LocalAuthOutcome>;
    signWith: SignWith;
    sendEvm: typeof sendEvm;
    waitForAllowance: typeof waitForAllowance;
    prepareBridgeSend: typeof prepareBridgeSend;
  },
  progress: (p: { kind: 'signing' } | { kind: 'approval-sent'; txid: string }) => void,
): Promise<ApproveOutcome> {
  const { endpointProblem, promptTitle, requireLocalAuth, signWith, sendEvm, waitForAllowance, prepareBridgeSend } = effects;
  const { quotedUrl, eoaQuote, plan, owner } = input;
  if (!quotedUrl || !eoaQuote || !plan?.approval) return { kind: 'nothing' };
  const approval = plan.approval;
  const approveUrl = quotedUrl;
  const changed = await endpointProblem(approveUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };
  const auth = await requireLocalAuth(promptTitle(plan));
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) => sendEvm(approveUrl, signer, eoaQuote, input.explorerTxBase));
    progress({ kind: 'approval-sent', txid: sent.txid });
    const confirmed = await waitForAllowance(approveUrl, approval.token, owner, approval.spender, approval.amount);
    if (!confirmed) return { kind: 'not-confirmed', txid: sent.txid };
    const burn = await prepareBridgeSend(approveUrl, owner, plan);
    return { kind: 'burn-quoted', burn };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

export type SendOutcome =
  | { kind: 'nothing' }
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'simulation-failed'; reason: string }
  /** The spending limits refused it (they say why themselves). */
  | { kind: 'over-limit' }
  | { kind: 'not-approved'; message: string }
  | { kind: 'sent'; sent: SendResult; record: BridgeTransferRecord }
  | { kind: 'failed'; error: unknown };

/**
 * The regular account's transfer: one transaction (value = amount +
 * messaging fee for test ETH; the burn for USDC), through the endpoint it was
 * prepared through, signed for the account it was prepared from; the sent
 * time is stamped where the broadcast returns (pass p21b, finding 8), and the
 * transfer is recorded at once.
 */
export async function sendFromAccount(
  input: AccountConfirm & { owner: string; preparedFrom: string | null; caip2: string; keyChain: string; explorerTxBase: string },
  effects: {
    endpointProblem: EndpointProblem;
    spendingGateForQuote: SpendingGate;
    /** The device prompt's title for a plan, in the app's language. */
    promptTitle: (plan: BridgePlan) => string;
    requireLocalAuth: (title: string) => Promise<LocalAuthOutcome>;
    signWith: SignWith;
    broadcastStamped: typeof broadcastStamped;
    sendEvm: typeof sendEvm;
    recordBridgeTransfer: typeof recordBridgeTransfer;
  },
  progress: (p: { kind: 'signing' }) => void,
): Promise<SendOutcome> {
  const { endpointProblem, spendingGateForQuote, promptTitle, requireLocalAuth, signWith, broadcastStamped, sendEvm, recordBridgeTransfer } = effects;
  const { quotedUrl, eoaQuote, plan, owner } = input;
  if (!quotedUrl || !eoaQuote || !plan) return { kind: 'nothing' };
  const sendUrl = quotedUrl;
  const changed = await endpointProblem(sendUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };
  const withinLimits = await spendingGateForQuote({ chain: input.caip2, owner, from: input.preparedFrom ?? owner, quote: eoaQuote, url: sendUrl });
  if (!withinLimits) return { kind: 'over-limit' };
  const auth = await requireLocalAuth(promptTitle(plan));
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const { value: sent, sentAt } = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) =>
      broadcastStamped(() => sendEvm(sendUrl, signer, eoaQuote, input.explorerTxBase)),
    );
    const record = recordBridgeTransfer(plan, { sourceTxHash: sent.txid, userOpHash: null, sentAt });
    return { kind: 'sent', sent, record };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// Sending as one smart-account operation
// ---------------------------------------------------------------------------

export type SmartSendOutcome =
  | { kind: 'nothing' }
  | { kind: 'endpoint-changed'; message: string }
  /** The bundler's fee floor rose since the quote (the quote, for the sentence that says why). */
  | { kind: 'fee-floor'; error: unknown; quote: AaSendQuote }
  | { kind: 'over-limit' }
  | { kind: 'not-approved'; message: string }
  /** Submitted: the operation, the record it left, and the session to wait for its receipt with. */
  | { kind: 'sent'; userOpHash: string; record: BridgeTransferRecord; bundle: AaClientBundle }
  | { kind: 'failed'; error: unknown; quote: AaSendQuote };

/**
 * The smart account: the same call as one operation, under the pre-prompt
 * guard (phase 27 item 2): the bundler check ('bundler', the guard's first
 * stage) and then the spending checks ('final') before the device prompt,
 * and the "approved" stage right after it (afterDeviceApproval).
 */
export async function sendFromSmartAccount(
  input: {
    plan: BridgePlan | null;
    aaQuote: AaSendQuote | null;
    bundle: AaClientBundle | null;
    /** The node URL the session was made with (null when none). */
    bundleUrl: string | null;
    /** The screen's node URL for the active network, for the spending limits when the session has none. */
    url: string | null;
    owner: string;
    preparedFrom: string | null;
    caip2: string;
    keyChain: string;
  },
  effects: {
    endpointProblem: EndpointProblem;
    checkAaQuoteBeforeApproval: typeof checkAaQuoteBeforeApproval;
    spendingGateForQuote: SpendingGate;
    promptTitle: (plan: BridgePlan) => string;
    requireLocalAuth: (title: string) => Promise<LocalAuthOutcome>;
    afterDeviceApproval: (step: PrePromptStep) => Promise<void>;
    signWith: SignWith;
    broadcastStamped: typeof broadcastStamped;
    sendAa: typeof sendAa;
    recordBridgeTransfer: typeof recordBridgeTransfer;
  },
  step: PrePromptStep,
  progress: (p: { kind: 'signing' }) => void,
): Promise<SmartSendOutcome> {
  const { endpointProblem, checkAaQuoteBeforeApproval, spendingGateForQuote, promptTitle, requireLocalAuth, afterDeviceApproval, signWith, broadcastStamped, sendAa, recordBridgeTransfer } = effects;
  const { bundle, aaQuote, plan, owner } = input;
  if (!aaQuote || !plan || !bundle) return { kind: 'nothing' };
  const bundleUrl = input.bundleUrl;
  const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;
  if (changed) return { kind: 'endpoint-changed', message: changed };
  try {
    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);
  } catch (error) {
    return { kind: 'fee-floor', error, quote: aaQuote };
  }
  step('final');
  const withinLimits = await spendingGateForQuote({ chain: input.caip2, owner, from: owner, quote: aaQuote, url: bundleUrl ?? input.url });
  if (!withinLimits) return { kind: 'over-limit' };
  const auth = await requireLocalAuth(promptTitle(plan));
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  await afterDeviceApproval(step);
  progress({ kind: 'signing' });
  try {
    const {
      value: { userOpHash },
      sentAt,
    } = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) => broadcastStamped(() => sendAa(bundle, signer, aaQuote, { kind: 'bridge' })));
    const record = recordBridgeTransfer(plan, { sourceTxHash: null, userOpHash, sentAt });
    return { kind: 'sent', userOpHash, record, bundle };
  } catch (error) {
    return { kind: 'failed', error, quote: aaQuote };
  }
}

// ---------------------------------------------------------------------------
// The destination step of a stored transfer: CCTP's mint, or Stargate's delivery
// ---------------------------------------------------------------------------

/** Which step completes a stored transfer on the destination network. */
export type RecordStepKind = 'mint' | 'retry';

/** A destination step's quote and the endpoint it was prepared through. */
export interface RecordStepQuote {
  q: EvmSendQuote;
  url: string;
}

export type PrepareRecordStepOutcome = { kind: 'quoted'; quote: RecordStepQuote } | { kind: 'failed'; error: unknown };

/**
 * The destination step of a stored transfer prepared from the regular
 * account of the moment, through the endpoint the wallet uses now (which
 * must serve the active network, the transfer's destination).
 */
export async function prepareRecordStep(
  input: { kind: RecordStepKind; record: BridgeTransferRecord; from: string },
  effects: {
    currentEndpoint: () => Promise<UsableEndpoint>;
    prepareBridgeMint: typeof prepareBridgeMint;
    prepareBridgeRetry: typeof prepareBridgeRetry;
  },
): Promise<PrepareRecordStepOutcome> {
  const { currentEndpoint, prepareBridgeMint, prepareBridgeRetry } = effects;
  try {
    const ep = await currentEndpoint();
    const q = input.kind === 'mint' ? await prepareBridgeMint(ep.url, input.from, input.record) : await prepareBridgeRetry(ep.url, input.from, input.record);
    return { kind: 'quoted', quote: { q, url: ep.url } };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

export type SendRecordStepOutcome =
  | { kind: 'nothing' }
  | { kind: 'simulation-failed'; reason: string }
  | { kind: 'not-approved'; message: string }
  | { kind: 'sent' }
  | { kind: 'failed'; error: unknown };

/**
 * The destination step sent: its pre-flight must have passed, then the
 * device prompt titled for it, then the signature of `from` (the regular
 * account of the moment) and the send through the endpoint of its quote; its
 * transaction is kept on the record at once.
 */
export async function sendRecordStep(
  input: { quote: RecordStepQuote | null; record: BridgeTransferRecord; from: string; keyChain: string; explorerTxBase: string; title: string },
  effects: {
    requireLocalAuth: (title: string) => Promise<LocalAuthOutcome>;
    signWith: SignWith;
    sendEvm: typeof sendEvm;
    updateBridgeTransfer: typeof updateBridgeTransfer;
  },
  progress: (p: { kind: 'signing' }) => void,
): Promise<SendRecordStepOutcome> {
  const { requireLocalAuth, signWith, sendEvm, updateBridgeTransfer } = effects;
  const { quote, record } = input;
  if (!quote) return { kind: 'nothing' };
  if (!quote.q.simulation.ok) return { kind: 'simulation-failed', reason: quote.q.simulation.reason };
  const auth = await requireLocalAuth(input.title);
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.keyChain, input.from, (signer) => sendEvm(quote.url, signer, quote.q, input.explorerTxBase || null));
    updateBridgeTransfer(record.id, { retryTxHash: sent.txid });
    return { kind: 'sent' };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

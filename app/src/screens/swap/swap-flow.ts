/**
 * The Swap screen's flow, apart from its layout and from React.
 *
 * The screen moves from the form to a quote's review, and from there either
 * to the approval of an allowance and then the swap, or to the swap at once,
 * from the regular account or as one smart-account operation. Each step that
 * has an effect is a function here that RECEIVES its effects (the endpoint
 * check, the device prompt, the signature, the send, the wait, the clock and
 * the preparations), returns an outcome, and presents nothing: the hook in
 * useSwapFlow.ts binds these steps to the screen's state, supplies the real
 * effects and shows the alert or notice of each outcome. `progress` is how a
 * step reports what it has started while it is still running (the signature,
 * a refresh), so that the screen can show it at that moment.
 *
 * Every step keeps the order of its gates: a quote older than 60 seconds is
 * refreshed and nothing is sent; the endpoint the quote was prepared through
 * must still be the one the wallet uses; the spending limits and, on the
 * smart-account path, the bundler's fee floor come next; the device prompt
 * after them; the signature last. When a gate refuses, nothing is signed or
 * sent. scripts/check-swap-flow.mjs runs each step with recording fakes and
 * holds the whole screen to a record of what it did before this module
 * existed.
 *
 * This file imports types only: it loads nothing of React Native, storage,
 * the key vault or the network, so the checks load it under Node as it is.
 */
import type { SwapQuote } from '@shiba-wallet/chains-evm';
import type { DerivedAccount, FungibleAsset } from '@shiba-wallet/core';
import type { EvmSendQuote, SendResult } from '../../wallet/send.ts';
import type { SwapQuoteView } from '../../wallet/swap.ts';
import type { AaClientBundle, AaSendQuote } from '../../wallet/aa.ts';
import type { LocalAuthOutcome } from '../../wallet/biometric.ts';
import type { PrePromptStep } from '../../wallet/pre-prompt-guard.ts';
import type { UsableEndpoint } from '../../config/networks.ts';

/** The views of the Swap screen, one at a time. */
export type SwapPhase =
  | 'form'
  | 'quoting'
  | 'review'
  | 'preparing'
  | 'approve'
  | 'approving'
  | 'confirm'
  | 'sending'
  | 'aa-confirm'
  | 'aa-sending'
  | 'success';

/** What is sold or bought: 'native' is the chain's own coin; a token comes from the tracked list. */
export type SwapAsset = 'native' | FungibleAsset;

/** A quote request that the 0x service answered without a quote. */
export type SwapQuoteFailure = Extract<SwapQuoteView['result'], { ok: false }>;

/**
 * The phase each outcome and each progress report leads to; null where the
 * screen stays in the phase it is in (an alert is shown over it, or nothing
 * happens because another part of the app already said why).
 */
export const SWAP_PHASE_AFTER = {
  /** A quote asked for from the form, or the review's "Refresh quote". */
  quote: { started: 'quoting', failed: 'form', quoted: 'review', threw: 'form' },
  /** The review's "Continue". */
  continue: {
    refreshing: 'quoting',
    'refresh-failed': 'form',
    refreshed: 'review',
    'refresh-threw': 'form',
    preparing: 'preparing',
    'smart-ready': 'aa-confirm',
    'smart-failed': 'review',
    'smart-session-expired': 'review',
    'approval-ready': 'approve',
    'swap-ready': 'confirm',
    'prepare-failed': 'review',
  },
  /** The approval of the allowance (step 1 of 2 of a token sale). */
  approve: {
    'endpoint-changed': 'review',
    'not-approved': null,
    signing: 'approving',
    broadcast: null,
    'not-confirmed': 'review',
    'requote-failed': 'form',
    'spender-changed': 'form',
    'swap-ready': 'confirm',
    failed: 'approve',
  },
  /** The swap from the regular account. */
  swap: {
    refreshing: 'preparing',
    'refresh-failed': 'form',
    refreshed: 'confirm',
    'refresh-threw': 'review',
    'endpoint-changed': 'review',
    'over-limit': null,
    'not-approved': null,
    signing: 'sending',
    sent: 'success',
    failed: 'confirm',
  },
  /** The swap as one smart-account operation. */
  smartSwap: {
    'session-expired': null,
    refreshing: 'preparing',
    'refresh-failed': 'form',
    refreshed: 'aa-confirm',
    'refresh-threw': 'review',
    'endpoint-changed': 'review',
    'floor-rose': 'review',
    'over-limit': null,
    'not-approved': null,
    signing: 'aa-sending',
    submitted: 'success',
    failed: 'review',
  },
} as const satisfies Record<string, Record<string, SwapPhase | null>>;

/** What a step reports while it runs. */
export type SwapProgress = { kind: 'started' } | { kind: 'refreshing' } | { kind: 'preparing' } | { kind: 'signing' } | { kind: 'broadcast'; txid: string };

/** The token sold, when it is not the chain's own coin. */
export interface SoldToken {
  token: string;
  symbol: string;
}

/** The signature as the wallet gives it: the key of `expectAddress` exists only inside `use`. */
export type SignWith = <T>(chainId: string, expectAddress: string, use: (signer: DerivedAccount) => Promise<T>) => Promise<T>;

/** The spending-limit check before the device prompt (components/SpendingPolicyViews.tsx). */
export type SpendingGate = (args: {
  chain: string;
  owner: string;
  from: string;
  quote: EvmSendQuote | AaSendQuote;
  url: string;
  quoteOutflows?: { token: string; amount: bigint }[];
}) => Promise<boolean>;

// ---------------------------------------------------------------------------
// A quote from the form or the review
// ---------------------------------------------------------------------------

export type QuoteOutcome = { kind: 'failed'; failure: SwapQuoteFailure } | { kind: 'quoted' } | { kind: 'threw'; error: unknown };

/**
 * Asks for a quote (`requote` keeps the view and the fee estimate). A request
 * that cannot be made yet (`requote` gives null) counts as quoted, as the
 * screen has always treated it.
 */
export async function requestQuote(effects: { requote: () => Promise<SwapQuoteView | null> }, progress: (p: SwapProgress) => void): Promise<QuoteOutcome> {
  progress({ kind: 'started' });
  try {
    const view = await effects.requote();
    if (view && !view.result.ok) return { kind: 'failed', failure: view.result };
    return { kind: 'quoted' };
  } catch (error) {
    return { kind: 'threw', error };
  }
}

// ---------------------------------------------------------------------------
// The review's "Continue"
// ---------------------------------------------------------------------------

export type ContinueOutcome =
  | { kind: 'refresh-failed'; failure: SwapQuoteFailure }
  | { kind: 'refreshed' }
  | { kind: 'refresh-threw'; error: unknown }
  | { kind: 'smart-ready'; prepared: AaSendQuote }
  | { kind: 'smart-session-expired' }
  | { kind: 'smart-failed'; error: unknown }
  | { kind: 'approval-ready'; prepared: EvmSendQuote; url: string }
  | { kind: 'swap-ready'; prepared: EvmSendQuote; url: string }
  | { kind: 'prepare-failed'; error: unknown };

/**
 * From the review to a confirm. A stale quote is refreshed and the person
 * stays on the review to see the new numbers. Otherwise the smart-account
 * path prepares one operation; the regular path checks the allowance of a
 * token sale (the chain's own coin needs no approval) and prepares either
 * the exact approval or the swap, both through one preparation on one
 * endpoint.
 */
export async function continueFromReview(
  input: {
    quote: SwapQuote;
    quotedAt: number;
    smart: boolean;
    owner: string;
    sold: SoldToken | null;
    caip2: string;
  },
  effects: {
    isQuoteStale: (quotedAt: number) => boolean;
    requote: () => Promise<SwapQuoteView | null>;
    bundle: () => AaClientBundle | null;
    markPreparedFrom: (address: string) => void;
    prepareAaSwap: (bundle: AaClientBundle, owner: string, sell: SoldToken | null, quote: SwapQuote) => Promise<AaSendQuote>;
    currentEndpoint: () => Promise<UsableEndpoint>;
    prepareVia: <T>(start: UsableEndpoint, operation: (ep: UsableEndpoint) => Promise<T>) => Promise<{ value: T; url: string }>;
    checkAllowance: (url: string, token: string, owner: string, spender: string, amount: bigint) => Promise<{ sufficient: boolean }>;
    prepareApproveSend: (url: string, owner: string, token: string, spender: string, amount: bigint, caip2: string) => Promise<EvmSendQuote>;
    prepareSwapSend: (url: string, owner: string, quote: SwapQuote, caip2: string) => Promise<EvmSendQuote>;
  },
  progress: (p: SwapProgress) => void,
): Promise<ContinueOutcome> {
  const { quote } = input;
  if (effects.isQuoteStale(input.quotedAt)) {
    progress({ kind: 'refreshing' });
    try {
      const view = await effects.requote();
      if (view && !view.result.ok) return { kind: 'refresh-failed', failure: view.result };
      return { kind: 'refreshed' };
    } catch (error) {
      return { kind: 'refresh-threw', error };
    }
  }
  progress({ kind: 'preparing' });
  if (input.smart) {
    try {
      const bundle = effects.bundle();
      if (!bundle) return { kind: 'smart-session-expired' };
      effects.markPreparedFrom(input.owner);
      const prepared = await effects.prepareAaSwap(bundle, input.owner, input.sold, quote);
      return { kind: 'smart-ready', prepared };
    } catch (error) {
      return { kind: 'smart-failed', error };
    }
  }
  try {
    const start = await effects.currentEndpoint();
    // The allowance check and the transaction it leads to come from the
    // same endpoint (one failover-wrapped preparation).
    const { value: next, url } = await effects.prepareVia(start, async (ep) => {
      if (input.sold) {
        const amount = quote.sellAmount;
        const { sufficient } = await effects.checkAllowance(ep.url, input.sold.token, input.owner, quote.transaction.to, amount);
        if (!sufficient) {
          // Exactly the sell amount: never an unlimited approval.
          const prepared = await effects.prepareApproveSend(ep.url, input.owner, input.sold.token, quote.transaction.to, amount, input.caip2);
          return { kind: 'approve' as const, prepared };
        }
      }
      const prepared = await effects.prepareSwapSend(ep.url, input.owner, quote, input.caip2);
      return { kind: 'swap' as const, prepared };
    });
    return next.kind === 'approve' ? { kind: 'approval-ready', prepared: next.prepared, url } : { kind: 'swap-ready', prepared: next.prepared, url };
  } catch (error) {
    return { kind: 'prepare-failed', error };
  }
}

// ---------------------------------------------------------------------------
// Step 1 of 2 of a token sale: the exact approval
// ---------------------------------------------------------------------------

export type ApproveOutcome =
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'not-approved'; message: string }
  | { kind: 'not-confirmed'; txid: string }
  | { kind: 'requote-failed'; failure: SwapQuoteFailure | null }
  | { kind: 'spender-changed' }
  | { kind: 'swap-ready'; prepared: EvmSendQuote; url: string }
  | { kind: 'failed'; error: unknown };

/**
 * Signs and broadcasts the exact approval, waits until the allowance shows on
 * the chain, then quotes again (the wait can take a while) and prepares the
 * swap with the fresh quote. Gates, in order: the endpoint the approval was
 * prepared through is still the wallet's (`endpointProblem`), then the device
 * prompt; only then the signature. An allowance not seen in time is never
 * treated as given, and a fresh quote that pulls through another contract
 * than the one just approved is not chained to another approval.
 *
 * A device prompt that throws is not caught here, as it never was.
 */
export async function approveAllowance(
  input: {
    quote: SwapQuote;
    approveQuote: EvmSendQuote;
    quotedUrl: string;
    owner: string;
    sold: SoldToken;
    chainId: string;
    caip2: string;
    explorerTxBase: string | undefined;
    /** The address the approval was prepared for, read when the signature is asked for. */
    expectedSigner: () => string | null;
  },
  effects: {
    endpointProblem: (pinnedUrl: string) => Promise<string | null>;
    requireLocalAuth: () => Promise<LocalAuthOutcome>;
    signWith: SignWith;
    sendEvm: (url: string, signer: DerivedAccount, quote: EvmSendQuote, explorerTxBase: string | undefined) => Promise<SendResult>;
    waitForAllowance: (
      pollUrl: () => Promise<string>,
      token: string,
      owner: string,
      spender: string,
      amount: bigint,
      options: { onPollError: (error: unknown, pollUrl: string | null) => void },
    ) => Promise<boolean>;
    allowancePollUrl: () => Promise<string>;
    onPollError: (error: unknown, pollUrl: string | null) => void;
    requote: () => Promise<SwapQuoteView | null>;
    currentEndpoint: () => Promise<UsableEndpoint>;
    prepareVia: <T>(start: UsableEndpoint, operation: (ep: UsableEndpoint) => Promise<T>) => Promise<{ value: T; url: string }>;
    prepareSwapSend: (url: string, owner: string, quote: SwapQuote, caip2: string) => Promise<EvmSendQuote>;
  },
  progress: (p: SwapProgress) => void,
): Promise<ApproveOutcome> {
  const { endpointProblem, requireLocalAuth, signWith, sendEvm } = effects;
  const { quote } = input;
  const approveUrl = input.quotedUrl;
  const changed = await endpointProblem(approveUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  const auth = await requireLocalAuth();
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.chainId, input.expectedSigner() ?? '', (signer) =>
      sendEvm(approveUrl, signer, input.approveQuote, input.explorerTxBase),
    );
    progress({ kind: 'broadcast', txid: sent.txid });
    // Polls follow the endpoint the wallet would use NOW: a default that
    // fails a poll is reported, so the next poll goes to a healthy one.
    const confirmed = await effects.waitForAllowance(
      effects.allowancePollUrl,
      input.sold.token,
      input.owner,
      quote.transaction.to,
      quote.sellAmount,
      { onPollError: effects.onPollError },
    );
    if (!confirmed) return { kind: 'not-confirmed', txid: sent.txid };
    // The wait can take a while, so the swap calldata is re-quoted rather
    // than reusing what was priced before the approval.
    const view = await effects.requote();
    if (!view || !view.result.ok) return { kind: 'requote-failed', failure: view && view.result.ok === false ? view.result : null };
    const fresh = view.result.quote;
    // The spender the person approved must be the one the new quote pulls
    // through: another approval is never chained silently.
    if (fresh.transaction.to.toLowerCase() !== quote.transaction.to.toLowerCase()) return { kind: 'spender-changed' };
    const start = await effects.currentEndpoint();
    const { value: prepared, url } = await effects.prepareVia(start, (ep) => effects.prepareSwapSend(ep.url, input.owner, fresh, input.caip2));
    return { kind: 'swap-ready', prepared, url };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The swap from the regular account
// ---------------------------------------------------------------------------

export type SwapOutcome =
  | { kind: 'refresh-failed'; failure: SwapQuoteFailure | null }
  | { kind: 'refreshed'; prepared: EvmSendQuote; url: string }
  | { kind: 'refresh-threw'; error: unknown }
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'over-limit' }
  | { kind: 'not-approved'; message: string }
  | { kind: 'sent'; result: SendResult }
  | { kind: 'failed'; error: unknown };

/**
 * Signs and broadcasts the 0x transaction. Gates, in order: a quote older
 * than 60 seconds is refreshed and prepared again, and NOT sent (the person
 * confirms the new numbers); the endpoint the quote was prepared through is
 * still the wallet's; the spending limits (the sell side); the device
 * prompt; then the signature.
 */
export async function swapFromAccount(
  input: {
    sendQuote: EvmSendQuote;
    quotedAt: number;
    quotedUrl: string;
    owner: string;
    sellAmount: bigint;
    sold: SoldToken | null;
    chainId: string;
    caip2: string;
    explorerTxBase: string | undefined;
    /** The address the swap was prepared for, read when it is needed. */
    preparedFrom: () => string | null;
  },
  effects: {
    isQuoteStale: (quotedAt: number) => boolean;
    requote: () => Promise<SwapQuoteView | null>;
    currentEndpoint: () => Promise<UsableEndpoint>;
    prepareVia: <T>(start: UsableEndpoint, operation: (ep: UsableEndpoint) => Promise<T>) => Promise<{ value: T; url: string }>;
    prepareSwapSend: (url: string, owner: string, quote: SwapQuote, caip2: string) => Promise<EvmSendQuote>;
    endpointProblem: (pinnedUrl: string) => Promise<string | null>;
    spendingGateForQuote: SpendingGate;
    requireLocalAuth: () => Promise<LocalAuthOutcome>;
    signWith: SignWith;
    sendEvm: (url: string, signer: DerivedAccount, quote: EvmSendQuote, explorerTxBase: string | undefined) => Promise<SendResult>;
  },
  progress: (p: SwapProgress) => void,
): Promise<SwapOutcome> {
  const { isQuoteStale, endpointProblem, spendingGateForQuote, requireLocalAuth, signWith, sendEvm } = effects;
  if (isQuoteStale(input.quotedAt)) {
    progress({ kind: 'refreshing' });
    try {
      const view = await effects.requote();
      if (!view || !view.result.ok) return { kind: 'refresh-failed', failure: view && view.result.ok === false ? view.result : null };
      const refreshed = view.result.quote;
      const start = await effects.currentEndpoint();
      const { value: prepared, url } = await effects.prepareVia(start, (ep) => effects.prepareSwapSend(ep.url, input.owner, refreshed, input.caip2));
      return { kind: 'refreshed', prepared, url };
    } catch (error) {
      return { kind: 'refresh-threw', error };
    }
  }
  const swapUrl = input.quotedUrl;
  const changed = await endpointProblem(swapUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  // App-enforced spending limits: the sell side, after the eth_call gate,
  // before the device prompt.
  const swapFrom = input.preparedFrom() ?? input.owner;
  const withinLimits = await spendingGateForQuote({
    chain: input.caip2,
    owner: swapFrom,
    from: swapFrom,
    quote: input.sendQuote,
    url: swapUrl,
    ...(input.sold === null ? {} : { quoteOutflows: [{ token: input.sold.token, amount: input.sellAmount }] }),
  });
  if (!withinLimits) return { kind: 'over-limit' };
  const auth = await requireLocalAuth();
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>
      sendEvm(swapUrl, signer, input.sendQuote, input.explorerTxBase),
    );
    return { kind: 'sent', result: sent };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The swap as one smart-account operation
// ---------------------------------------------------------------------------

export type SmartSwapOutcome =
  | { kind: 'session-expired' }
  | { kind: 'refresh-failed'; failure: SwapQuoteFailure | null }
  | { kind: 'refreshed'; prepared: AaSendQuote }
  | { kind: 'refresh-threw'; error: unknown; accountType: AaClientBundle['accountType'] }
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'floor-rose'; error: unknown }
  | { kind: 'over-limit' }
  | { kind: 'not-approved'; message: string }
  | { kind: 'submitted'; userOpHash: string; bundle: AaClientBundle }
  | { kind: 'failed'; error: unknown };

/**
 * Submits ONE UserOperation carrying the whole batch, under the pre-prompt
 * guard (`step`). Gates, in order: the smart-account session still exists;
 * a quote older than 60 seconds is refreshed (with the smart account as the
 * taker) and prepared again, and NOT sent; the node the bundle was built with
 * is still the wallet's; the bundler's fee floor (a floor that rose above the
 * reviewed fees sends the person back to the review); then the guard's
 * 'final' stage, the spending limits, the device prompt, the guard's
 * 'approved' stage, and the owner key's signature last.
 */
export async function swapFromSmartAccount(
  input: {
    aaQuote: AaSendQuote;
    quotedAt: number;
    owner: string;
    nodeUrl: string;
    sellAmount: bigint;
    sold: SoldToken | null;
    chainId: string;
    caip2: string;
    /** The owner address the operation was prepared for, read when it is needed. */
    preparedFrom: () => string | null;
  },
  effects: {
    bundle: () => AaClientBundle | null;
    bundleUrl: () => string | null;
    isQuoteStale: (quotedAt: number) => boolean;
    requote: () => Promise<SwapQuoteView | null>;
    markPreparedFrom: (address: string) => void;
    prepareAaSwap: (bundle: AaClientBundle, owner: string, sell: SoldToken | null, quote: SwapQuote) => Promise<AaSendQuote>;
    endpointProblem: (pinnedUrl: string) => Promise<string | null>;
    checkAaQuoteBeforeApproval: (bundler: AaClientBundle['bundler'], quote: AaSendQuote) => Promise<unknown>;
    spendingGateForQuote: SpendingGate;
    requireLocalAuth: () => Promise<LocalAuthOutcome>;
    afterDeviceApproval: (step: PrePromptStep) => Promise<void>;
    signWith: SignWith;
    sendAa: (bundle: AaClientBundle, signer: DerivedAccount, quote: AaSendQuote, options: { kind: 'swap' }) => Promise<{ userOpHash: string }>;
  },
  step: PrePromptStep,
  progress: (p: SwapProgress) => void,
): Promise<SmartSwapOutcome> {
  const { isQuoteStale, endpointProblem, checkAaQuoteBeforeApproval, spendingGateForQuote, requireLocalAuth, afterDeviceApproval, signWith, sendAa } = effects;
  const { aaQuote } = input;
  const bundle = effects.bundle();
  if (!bundle) return { kind: 'session-expired' };
  if (isQuoteStale(input.quotedAt)) {
    progress({ kind: 'refreshing' });
    try {
      const view = await effects.requote();
      if (!view || !view.result.ok) return { kind: 'refresh-failed', failure: view && view.result.ok === false ? view.result : null };
      effects.markPreparedFrom(input.owner);
      const prepared = await effects.prepareAaSwap(bundle, input.owner, input.sold, view.result.quote);
      return { kind: 'refreshed', prepared };
    } catch (error) {
      return { kind: 'refresh-threw', error, accountType: bundle.accountType };
    }
  }
  const bundleUrl = effects.bundleUrl();
  const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;
  if (changed) return { kind: 'endpoint-changed', message: changed };
  // The bundler's fee floor, BEFORE the spending-limit and device checks: a
  // floor that rose above the reviewed fees sends the person back to the
  // review, whose next step prepares a fresh operation, without having
  // approved anything.
  try {
    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);
  } catch (error) {
    return { kind: 'floor-rose', error };
  }
  step('final');
  // App-enforced spending limits: the batch's sell side, after the
  // bundler-estimate gate, before the device prompt.
  const withinLimits = await spendingGateForQuote({
    chain: input.caip2,
    owner: input.preparedFrom() ?? input.owner,
    from: input.preparedFrom() ?? input.owner,
    quote: aaQuote,
    url: bundleUrl ?? input.nodeUrl,
    ...(input.sold === null ? {} : { quoteOutflows: [{ token: input.sold.token, amount: input.sellAmount }] }),
  });
  if (!withinLimits) return { kind: 'over-limit' };
  const auth = await requireLocalAuth();
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  await afterDeviceApproval(step);
  progress({ kind: 'signing' });
  try {
    const { userOpHash } = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>
      sendAa(bundle, signer, aaQuote, { kind: 'swap' }),
    );
    return { kind: 'submitted', userOpHash, bundle };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

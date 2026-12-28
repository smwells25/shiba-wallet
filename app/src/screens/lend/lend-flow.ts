/**
 * The Lend screen's flow, apart from its layout and from React.
 *
 * The screen moves from the form to a review: on the regular account either
 * the exact approval of USDC and then the supply, or the supply or withdrawal
 * at once; on the smart account the whole plan as one operation. Which account
 * pays comes in as one input, `source` ('regular' or 'smart'). Each step that
 * has an effect is a function here that RECEIVES its effects (the endpoint
 * check, the spending limits, the device prompt, the signature, the send, the
 * wait and the preparations), returns an outcome, and presents nothing: the
 * hook in useLendFlow.ts binds these steps to the screen's state, supplies the
 * real effects and hands the message of each outcome to the screen's
 * presenter. `progress` is how a step reports what it has started while it is
 * still running (the preparation, the signature, the broadcast), so that the
 * screen can show it at that moment.
 *
 * Every step keeps the order of its gates as the screen had them: the
 * endpoint the review was prepared through must still be the one the wallet
 * uses; on the regular account the pre-flight simulation must have passed;
 * the spending limits and, on the smart account, the bundler's fee floor come
 * next; the device prompt after them; the signature last. When a gate
 * refuses, nothing is signed or sent. A device prompt that throws is not
 * caught here: the step rejects, as the screen's handlers did.
 * scripts/check-lend-flow.mjs runs each step with recording fakes and holds
 * the whole screen to a record of what it did before this module existed.
 *
 * This file imports types only: it loads nothing of React Native, storage,
 * the key vault or the network, so the checks load it under Node as it is.
 */
import type { DerivedAccount } from '@shiba-wallet/core';
import type { JsonRpcTransport } from '@shiba-wallet/chains-evm';
import type { EvmSendQuote, SendResult } from '../../wallet/send.ts';
import type { AaClientBundle, AaSendQuote } from '../../wallet/aa.ts';
import type { LocalAuthOutcome } from '../../wallet/biometric.ts';
import type { PrePromptStep } from '../../wallet/pre-prompt-guard.ts';
import type { UsableEndpoint } from '../../config/networks.ts';
import type { LendingAction, LendingEoaQuote, LendingPlan } from '../../wallet/lending.ts';

/** The views of the Lend screen, one at a time. */
export type LendPhase = 'form' | 'preparing' | 'approve' | 'approving' | 'confirm' | 'sending' | 'aa-confirm' | 'aa-sending' | 'success';

/** The account that pays and signs: the regular account (an EOA) or the smart account it owns. */
export type LendSource = 'regular' | 'smart';

/** The form's choices. */
export type Choice = 'supply' | 'withdraw';

/**
 * The phase each outcome and each progress report leads to; null where the
 * screen stays in the phase it is in (a message is presented over it, or
 * nothing happens because another part of the app already said why). 'form'
 * reached from a review always goes through the hook's backToForm, which also
 * drops the plan and the quotes.
 */
export const LEND_PHASE_AFTER = {
  /** A review's "Back", and every return to the form that drops what was prepared. */
  back: 'form',
  /** The form's "Review". */
  review: {
    'invalid-amount': null,
    preparing: 'preparing',
    'smart-ready': 'aa-confirm',
    'no-session': 'form',
    'smart-failed': 'form',
    'approval-ready': 'approve',
    'main-ready': 'confirm',
    failed: 'form',
  },
  /** The exact approval on the regular account (step 1 of 2). */
  approve: {
    'endpoint-changed': 'form',
    'simulation-failed': null,
    'not-approved': null,
    signing: 'approving',
    broadcast: null,
    'not-confirmed': 'form',
    'not-in-place': 'approve',
    'main-ready': 'confirm',
    failed: 'approve',
  },
  /** The supply or withdrawal on the regular account. */
  send: {
    'endpoint-changed': 'form',
    'simulation-failed': null,
    'over-limit': null,
    'not-approved': null,
    signing: 'sending',
    sent: 'success',
    failed: 'confirm',
  },
  /** The whole plan as one smart-account operation. */
  smartSend: {
    'endpoint-changed': 'form',
    'floor-rose': 'form',
    'over-limit': null,
    'not-approved': null,
    signing: 'aa-sending',
    submitted: 'success',
    failed: 'form',
  },
} as const satisfies { back: LendPhase } & Record<'review' | 'approve' | 'send' | 'smartSend', Record<string, LendPhase | null>>;

/** What a step reports while it runs. */
export type LendProgress = { kind: 'preparing' } | { kind: 'signing' } | { kind: 'broadcast'; txid: string };

/** The signature as the wallet gives it: the key of `expectAddress` exists only inside `use`. */
export type SignWith = <T>(chainId: string, expectAddress: string, use: (signer: DerivedAccount) => Promise<T>) => Promise<T>;

/** The spending-limit check before the device prompt (components/SpendingPolicyViews.tsx). */
export type SpendingGate = (args: {
  chain: string;
  owner: string;
  from: string;
  quote: EvmSendQuote | AaSendQuote;
  url: string | null;
  quoteOutflows?: { token: string; amount: bigint }[];
}) => Promise<boolean>;

/** Plans a lending action for a holder (wallet/lending.ts planLending). */
export type PlanLending = (node: JsonRpcTransport, caip2: string, holder: string, action: LendingAction) => Promise<LendingPlan>;

// ---------------------------------------------------------------------------
// The quote on the regular account
// ---------------------------------------------------------------------------

/** A plan and its quote on the regular account, and the endpoint URL they were prepared through. */
export interface RegularQuote {
  plan: LendingPlan;
  quote: EvmSendQuote;
  /** 'approve' when the quote is the exact approval the supply needs first. */
  step: LendingEoaQuote['step'];
  url: string;
}

/**
 * Plans the action for the regular account and quotes its main call (or the
 * approval it needs first), through the endpoint the wallet uses now, with the
 * shared failover rule: the whole preparation runs again on the next healthy
 * endpoint when a default one fails.
 */
export async function quoteRegular(
  input: { owner: string; caip2: string; action: LendingAction },
  effects: {
    currentEndpoint: () => Promise<UsableEndpoint>;
    prepareVia: <T>(start: UsableEndpoint, operation: (ep: UsableEndpoint) => Promise<T>) => Promise<{ value: T; url: string }>;
    transportFor: (url: string) => JsonRpcTransport;
    planLending: PlanLending;
    prepareLendingSend: (url: string, from: string, plan: LendingPlan) => Promise<LendingEoaQuote>;
  },
): Promise<RegularQuote> {
  const start = await effects.currentEndpoint();
  const { value, url } = await effects.prepareVia(start, async (ep) => {
    const plan = await effects.planLending(effects.transportFor(ep.url), input.caip2, input.owner, input.action);
    const prepared = await effects.prepareLendingSend(ep.url, input.owner, plan);
    return { plan, prepared };
  });
  return { plan: value.plan, quote: value.prepared.quote, step: value.prepared.step, url };
}

// ---------------------------------------------------------------------------
// The form's "Review"
// ---------------------------------------------------------------------------

export type ReviewOutcome =
  | { kind: 'smart-ready'; plan: LendingPlan; aaQuote: AaSendQuote }
  | { kind: 'no-session' }
  | { kind: 'smart-failed'; error: unknown }
  | { kind: 'approval-ready' }
  | { kind: 'main-ready' }
  | { kind: 'failed'; error: unknown };

/**
 * Prepares the review for the account that pays. On the smart account: the
 * plan for the smart account's address (resolved from the session) and one
 * operation prepared with the session, for the owner key that signs it, for
 * the account kind and set-up the screen read. On the regular account: the
 * plan and its quote through `quoteEoa`, which keeps them with the endpoint
 * they were prepared through and says whether the approval comes first.
 */
export async function reviewLending(
  input: {
    source: LendSource;
    owner: string;
    caip2: string;
    action: LendingAction;
    /** The smart account's kind and whether it is set up for this network, as the screen read them. */
    accountType: string | null;
    configured: boolean;
  },
  effects: {
    bundle: () => AaClientBundle | null;
    resolveAaSender: (bundle: AaClientBundle, owner: string) => Promise<string>;
    planLending: PlanLending;
    markPreparedFrom: (address: string) => void;
    prepareLendingAa: (bundle: AaClientBundle, owner: string, plan: LendingPlan, accountType: string | null, configured: boolean) => Promise<AaSendQuote>;
    quoteEoa: (action: LendingAction) => Promise<LendingEoaQuote['step']>;
  },
  progress: (p: LendProgress) => void,
): Promise<ReviewOutcome> {
  progress({ kind: 'preparing' });
  if (input.source === 'smart') {
    const bundle = effects.bundle();
    if (!bundle) return { kind: 'no-session' };
    try {
      const sender = await effects.resolveAaSender(bundle, input.owner);
      const plan = await effects.planLending(bundle.node, input.caip2, sender, input.action);
      effects.markPreparedFrom(input.owner);
      const aaQuote = await effects.prepareLendingAa(bundle, input.owner, plan, input.accountType, input.configured);
      return { kind: 'smart-ready', plan, aaQuote };
    } catch (error) {
      return { kind: 'smart-failed', error };
    }
  }
  try {
    const step = await effects.quoteEoa(input.action);
    return { kind: step === 'approve' ? 'approval-ready' : 'main-ready' };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The exact approval on the regular account
// ---------------------------------------------------------------------------

export type ApproveOutcome =
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'simulation-failed'; reason: string }
  | { kind: 'not-approved'; message: string }
  | { kind: 'not-confirmed'; txid: string }
  | { kind: 'not-in-place' }
  | { kind: 'main-ready' }
  | { kind: 'failed'; error: unknown };

/**
 * Step 1 of 2 on the regular account: the exact approval the supply needs.
 * The endpoint check and the pre-flight simulation, the device prompt, then
 * the signature by the key of the address the approval was prepared for and
 * the send through the endpoint it was prepared through; then the wait until
 * the allowance is in place, and the action quoted again (`quoteEoa`), which
 * must now be the supply itself ('not-in-place' when it is still the
 * approval).
 */
export async function approveExactly(
  input: {
    eoaQuote: EvmSendQuote;
    approval: NonNullable<LendingPlan['approval']>;
    action: LendingAction;
    quotedUrl: string;
    owner: string;
    chainId: string;
    explorerTxBase: string | undefined;
    /** The address the approval was prepared for, read when the signature is asked for. */
    preparedFrom: () => string | null;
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
    quoteEoa: (action: LendingAction) => Promise<LendingEoaQuote['step']>;
  },
  progress: (p: LendProgress) => void,
): Promise<ApproveOutcome> {
  const { endpointProblem, requireLocalAuth, signWith, sendEvm } = effects;
  const { eoaQuote, approval } = input;
  const approveUrl = input.quotedUrl;
  const changed = await endpointProblem(approveUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };
  const auth = await requireLocalAuth();
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>
      sendEvm(approveUrl, signer, eoaQuote, input.explorerTxBase),
    );
    progress({ kind: 'broadcast', txid: sent.txid });
    const confirmed = await effects.waitForAllowance(effects.allowancePollUrl, approval.token, input.owner, approval.spender, approval.amount, {
      onPollError: effects.onPollError,
    });
    if (!confirmed) return { kind: 'not-confirmed', txid: sent.txid };
    const step = await effects.quoteEoa(input.action);
    if (step !== 'main') return { kind: 'not-in-place' };
    return { kind: 'main-ready' };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The supply or withdrawal on the regular account
// ---------------------------------------------------------------------------

export type SendOutcome =
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'simulation-failed'; reason: string }
  | { kind: 'over-limit' }
  | { kind: 'not-approved'; message: string }
  | { kind: 'sent'; result: SendResult }
  | { kind: 'failed'; error: unknown };

/**
 * The main call on the regular account: the endpoint check and the pre-flight
 * simulation, the spending limits (the USDC leaving the account counted), the
 * device prompt, then the signature by the key of the address the call was
 * prepared for and the send through the endpoint it was prepared through.
 */
export async function sendFromAccount(
  input: {
    eoaQuote: EvmSendQuote;
    plan: Pick<LendingPlan, 'tokenOutflow'>;
    quotedUrl: string;
    owner: string;
    caip2: string;
    chainId: string;
    explorerTxBase: string | undefined;
    /** The address the call was prepared for, read when the limits and the signature are asked for. */
    preparedFrom: () => string | null;
  },
  effects: {
    endpointProblem: (pinnedUrl: string) => Promise<string | null>;
    spendingGateForQuote: SpendingGate;
    requireLocalAuth: () => Promise<LocalAuthOutcome>;
    signWith: SignWith;
    sendEvm: (url: string, signer: DerivedAccount, quote: EvmSendQuote, explorerTxBase: string | undefined) => Promise<SendResult>;
  },
  progress: (p: LendProgress) => void,
): Promise<SendOutcome> {
  const { endpointProblem, spendingGateForQuote, requireLocalAuth, signWith, sendEvm } = effects;
  const { eoaQuote, plan } = input;
  const sendUrl = input.quotedUrl;
  const changed = await endpointProblem(sendUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };
  const withinLimits = await spendingGateForQuote({
    chain: input.caip2,
    owner: input.owner,
    from: input.preparedFrom() ?? input.owner,
    quote: eoaQuote,
    url: sendUrl,
    ...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {}),
  });
  if (!withinLimits) return { kind: 'over-limit' };
  const auth = await requireLocalAuth();
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>
      sendEvm(sendUrl, signer, eoaQuote, input.explorerTxBase),
    );
    return { kind: 'sent', result: sent };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The whole plan as one smart-account operation
// ---------------------------------------------------------------------------

export type SmartSendOutcome =
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'floor-rose'; error: unknown }
  | { kind: 'over-limit' }
  | { kind: 'not-approved'; message: string }
  | { kind: 'submitted'; userOpHash: string }
  | { kind: 'failed'; error: unknown };

/**
 * The whole plan as one smart-account operation of the session `bundle`, run
 * under the pre-prompt guard (`step`): the endpoint of the session checked
 * (when it has one), the bundler's fee floor checked, the guard's "final"
 * stage, the spending limits (for the owner account, as the screen has always
 * asked them), the device prompt and the guard's "approved" stage drawn
 * (afterDeviceApproval), then the owner key signs (expectAddress = the owner
 * the operation was prepared for) and the operation is submitted as a
 * 'lending' operation.
 */
export async function sendFromSmartAccount(
  input: {
    bundle: AaClientBundle;
    /** The node URL the session was built from, or null; the endpoint check is asked only when there is one. */
    bundleUrl: string | null;
    aaQuote: AaSendQuote;
    plan: Pick<LendingPlan, 'tokenOutflow'>;
    owner: string;
    /** The node URL the screen shows, given to the spending limits when the session has no endpoint of its own. */
    nodeUrl: string | null;
    caip2: string;
    chainId: string;
    /** The owner address the operation was prepared for, read when the signature is asked for. */
    preparedFrom: () => string | null;
  },
  effects: {
    endpointProblem: (pinnedUrl: string) => Promise<string | null>;
    checkAaQuoteBeforeApproval: (bundler: AaClientBundle['bundler'], quote: AaSendQuote) => Promise<unknown>;
    spendingGateForQuote: SpendingGate;
    requireLocalAuth: () => Promise<LocalAuthOutcome>;
    afterDeviceApproval: (step: PrePromptStep) => Promise<void>;
    signWith: SignWith;
    sendAa: (bundle: AaClientBundle, signer: DerivedAccount, quote: AaSendQuote, meta: { kind: 'lending' }) => Promise<{ userOpHash: string }>;
  },
  step: PrePromptStep,
  progress: (p: LendProgress) => void,
): Promise<SmartSendOutcome> {
  const { endpointProblem, checkAaQuoteBeforeApproval, spendingGateForQuote, requireLocalAuth, afterDeviceApproval, signWith, sendAa } = effects;
  const { bundle, bundleUrl, aaQuote, plan } = input;
  const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;
  if (changed) return { kind: 'endpoint-changed', message: changed };
  try {
    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);
  } catch (error) {
    return { kind: 'floor-rose', error };
  }
  step('final');
  const withinLimits = await spendingGateForQuote({
    chain: input.caip2,
    owner: input.owner,
    from: input.owner,
    quote: aaQuote,
    url: bundleUrl ?? input.nodeUrl,
    ...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {}),
  });
  if (!withinLimits) return { kind: 'over-limit' };
  const auth = await requireLocalAuth();
  if (!auth.ok) return { kind: 'not-approved', message: auth.message };
  await afterDeviceApproval(step);
  progress({ kind: 'signing' });
  try {
    const { userOpHash } = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) => sendAa(bundle, signer, aaQuote, { kind: 'lending' }));
    return { kind: 'submitted', userOpHash };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * The Wallet handle screen's flow, apart from its layout and from React.
 *
 * The screen registers an ENS .eth name on Ethereum Sepolia in two steps with
 * the registrar's wait between them (prepare: the resolver, the exact USDC
 * approval and the commitment; then register and the reverse record), renews
 * a name this wallet holds, adds the smart account's sub-name and its own
 * reverse record, and sets an open USDC approval back to zero. Each thing it
 * sends is a Job: a single transaction from the regular account, or one
 * operation from the smart account. Which account pays comes in as one input,
 * the job's `path` ('eoa' or 'aa').
 *
 * Each step that has an effect is a function here that RECEIVES its effects
 * (the endpoint reads, the quotes and plans, the stored registrations, the
 * pre-flights, the spending limits, the device prompt, the signature, the
 * send and the waits), returns an outcome, and presents nothing: the hook in
 * useHandleFlow.ts binds these steps to the screen's state, supplies the real
 * effects and hands the message of each outcome to the screen's presenter.
 * `progress` is how a step reports what it has started while it is still
 * running, so that the screen can show it at that moment.
 *
 * Every step keeps the order of its gates as the screen had them: on the
 * regular account the endpoint the quote was prepared through must still be
 * the one the wallet uses and the pre-flight simulation must have passed; on
 * the smart account the bundler's fee floor is checked first; then, for a
 * registration, the progress and the register pre-flight read again (the
 * register gate), for a renewal the renewal's pre-flight read again (the
 * renewal gate); then the spending limits; the device prompt after them; the
 * signature last. When a gate refuses, nothing is signed or sent. A device
 * prompt that throws is not caught here: the step rejects, as the screen's
 * handlers did. scripts/check-handle-flow.mjs runs each step with recording
 * fakes and holds the whole screen to a record of what it did before this
 * module existed.
 *
 * This file imports types only: it loads nothing of React Native, storage,
 * the key vault or the network, so the checks load it under Node as it is.
 */
import type { DerivedAccount } from '@shiba-wallet/core';
import type { Call, JsonRpcTransport } from '@shiba-wallet/chains-evm';
import type { EvmSendQuote, prepareEvmSend, sendEvm } from '../../wallet/send.ts';
import type { AaClientBundle, AaSendQuote, checkAaQuoteBeforeApproval, prepareAaCalls, sendAa, waitForAaReceipt } from '../../wallet/aa.ts';
import type { LocalAuthOutcome } from '../../wallet/biometric.ts';
import type { PrePromptStep } from '../../wallet/pre-prompt-guard.ts';
import type { UsableEndpoint } from '../../config/networks.ts';
import type {
  HandleOwnerKind,
  HandleProgress,
  HandleQuote,
  HandleRenewalOutcome,
  HandleRenewalPlan,
  HandleRenewalQuote,
  OwnedHandle,
  PendingHandle,
  RegisterPreflight,
  RenewPreflight,
  gateRegister,
  gateRenewal,
  newHandlePlan,
  planHandleRenewal,
  quoteHandle,
  quoteHandleRenewal,
  readOwnedHandle,
  readProgressUntil,
  waitForTx,
} from '../../wallet/handle.ts';

/** The views of the Wallet handle screen, one at a time. */
export type HandlePhase = 'main' | 'checking' | 'review' | 'renew-review' | 'quoting' | 'tx-confirm' | 'tx-sending' | 'aa-confirm' | 'aa-sending' | 'success';

/** Where the main view scrolls to when it is next laid out (pass p23-handle finding 2). */
export type ScrollAnchor = 'notice' | 'card' | 'answer' | 'sub' | 'names';

/** One thing to send: a single transaction (regular account) or one operation (smart account). */
export interface Job {
  kind: 'prepare' | 'register' | 'reverse' | 'subname' | 'targetReverse' | 'revoke' | 'renewApprove' | 'renew';
  path: 'eoa' | 'aa';
  calls: Call[];
  /** The confirm screen's lines for these calls. */
  lines: string[];
  /** "Transaction i of n" for a regular account's step (null for a single operation). */
  position: { index: number; count: number } | null;
  /** The prompt title. */
  title: string;
  /** For prepare / register / reverse: the record the calls were built from. */
  record: PendingHandle | null;
  /** For a prepare call sent from a regular account: which call (0 record, 1 approval, 2 commit). */
  prepareIndex: number | null;
  /** The name the success view names (the handle, or the sub-name). */
  name: string;
  /** For 'revoke': whose approval is set to 0 (the regular or the smart account). */
  revokeOwner?: string;
  /**
   * For 'register': true when the register pre-flight (an eth_call of
   * register() from the owner — the smart account's own address for a
   * smart owner) passed just before this job was opened (pass p23-handle
   * finding 7: the smart-account review now says so too).
   */
  preflightOk?: boolean;
  /**
   * For 'renewApprove' / 'renew' (phase 26 item 1): the renewal these calls
   * belong to (wallet/handle.ts planHandleRenewal), and how the renewal's
   * pre-flight passed just before this job was opened.
   */
  renewal?: HandleRenewalPlan;
  preflightVia?: 'eth_call' | 'eth_simulateV1';
}

/** The USDC a job takes from the payer (register and renew), counted by the spending check and its notice. */
export function jobUsdcOutflow(j: Job): bigint | null {
  if (j.kind === 'register' && j.record) return BigInt(j.record.total);
  if (j.kind === 'renew' && j.renewal) return j.renewal.plan.total;
  return null;
}

/** The renewal being reviewed: the name, its quote and plan, the pre-flight read for the review, and the endpoint it was read through. */
export interface RenewalReview {
  owned: OwnedHandle;
  quoted: HandleRenewalQuote;
  plan: HandleRenewalPlan;
  preflight: RenewPreflight;
  url: string;
}

/** What an included step sent: its transaction, where to view it, and a smart account's operation hash. */
export interface HandleSent {
  txid: string;
  explorerUrl: string | null;
  userOpHash?: string;
}

/**
 * The phase each outcome and each progress report leads to. A return to the
 * main view always goes through the hook's backToMain, which also drops the
 * job and its quotes, sets where the main view scrolls to and reads the
 * chain again; an outcome that presents a message over the view it is in
 * changes no phase.
 */
export const HANDLE_PHASE_AFTER = {
  /** Every return to the main view that drops what was prepared. */
  back: 'main',
  /** The form's "Check the name and the fee". */
  check: { checking: 'checking', quoted: 'review', owned: 'main', refused: 'main' },
  /** "Renew for 28 days" on a name of "Your names". */
  renewReview: { checking: 'checking', ready: 'renew-review' },
  /** Quoting a job and opening its confirm. */
  quote: { quoting: 'quoting', 'aa-ready': 'aa-confirm', 'eoa-ready': 'tx-confirm' },
  /** A job sent from the regular account. */
  send: { signing: 'tx-sending' },
  /** A job sent as one smart-account operation. */
  smartSend: { signing: 'aa-sending' },
  /** A step read back as done: the registration, a renewal, a sub-name, a reverse record or a revoke. */
  done: 'success',
} as const satisfies { back: HandlePhase; done: HandlePhase } & Record<'check' | 'renewReview' | 'quote' | 'send' | 'smartSend', Record<string, HandlePhase>>;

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

/** The node transport every read and pre-flight goes through (wallet/simulation.ts simulationTransport, which keeps revert data). */
export type TransportFor = (url: string) => JsonRpcTransport;

// ---------------------------------------------------------------------------
// Quoting a job
// ---------------------------------------------------------------------------

export type QuoteJobOutcome =
  | { kind: 'aa-ready'; quote: AaSendQuote }
  | { kind: 'eoa-ready'; quote: EvmSendQuote; url: string }
  /** A smart-account job with no smart-account session. */
  | { kind: 'no-session' }
  /** A renewal batch that the session would send from another account than the payer. */
  | { kind: 'wrong-payer' }
  | { kind: 'failed'; error: unknown };

/**
 * Quotes one job for its confirm: one smart-account operation for the owner
 * (the USDC it takes declared for the preview), which must come from the
 * payer for a renewal; or one transaction of the regular account through the
 * endpoint the wallet uses now, which is kept with the quote.
 */
export async function quoteJob(
  input: { job: Job; owner: string; caip2: string; bundle: AaClientBundle | null; usdc: { address: string; symbol: string } },
  effects: {
    prepareAaCalls: typeof prepareAaCalls;
    currentEndpoint: () => Promise<UsableEndpoint>;
    prepareEvmSend: typeof prepareEvmSend;
  },
  progress: (p: { kind: 'quoting' }) => void,
): Promise<QuoteJobOutcome> {
  const { prepareAaCalls, currentEndpoint, prepareEvmSend } = effects;
  const { job, owner, bundle } = input;
  progress({ kind: 'quoting' });
  try {
    if (job.path === 'aa') {
      if (!bundle) return { kind: 'no-session' };
      const outflow = jobUsdcOutflow(job);
      const q = await prepareAaCalls(bundle, owner, job.calls, {
        displayTo: job.calls[0]!.to,
        ...(outflow !== null ? { tokenSpend: { contract: input.usdc.address, amount: outflow, symbol: input.usdc.symbol } } : {}),
      });
      // A renewal is paid by the account that holds the name: the batch must come from it.
      if (job.renewal && q.sender.toLowerCase() !== job.renewal.plan.payer.toLowerCase()) return { kind: 'wrong-payer' };
      return { kind: 'aa-ready', quote: q };
    }
    const start = await currentEndpoint();
    const call = job.calls[0]!;
    const q = await prepareEvmSend(start.url, owner, call.to, call.value, call.data, input.caip2);
    return { kind: 'eoa-ready', quote: q, url: start.url };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The gates before the signature
// ---------------------------------------------------------------------------

export type AuthorizeOutcome =
  | { kind: 'authorized' }
  /** The spending limits refused it (they say why themselves). */
  | { kind: 'over-limit' }
  /** The device prompt was refused or cancelled. */
  | { kind: 'not-approved'; message: string }
  /** The register or renewal gate stopped it before the prompt, with the sentence that says why. */
  | { kind: 'stopped'; gate: 'register' | 'renewal'; text: string }
  /** The register gate read the wait again (or a "too new" pre-flight) before the prompt. */
  | { kind: 'wait' };

export interface AuthorizeEffects {
  spendingGateForQuote: SpendingGate;
  requireLocalAuth: (title: string) => Promise<LocalAuthOutcome>;
  transportFor: TransportFor;
  gateRegister: typeof gateRegister;
  gateRenewal: typeof gateRenewal;
  readHandleProgress: (node: JsonRpcTransport, record: PendingHandle) => Promise<HandleProgress>;
  preflightRegister: (node: JsonRpcTransport, record: PendingHandle) => Promise<RegisterPreflight>;
  preflightRenewal: (node: JsonRpcTransport, payer: string, calls: readonly Call[]) => Promise<RenewPreflight>;
}

/**
 * The device check, and before it what a job's kind needs: a renewal's
 * pre-flight read again against the latest block (the renewal gate); a
 * registration's progress and register pre-flight read again (the register
 * gate); then, for every job, the spending limits (the USDC a register or a
 * renew takes counted) and the device prompt titled for the job.
 */
export async function authorizeJob(
  input: { job: Job; quote: EvmSendQuote | AaSendQuote; sendUrl: string; caip2: string; owner: string; usdcAddress: string },
  effects: AuthorizeEffects,
): Promise<AuthorizeOutcome> {
  const { spendingGateForQuote, requireLocalAuth, transportFor, gateRenewal, preflightRenewal, gateRegister, readHandleProgress, preflightRegister } = effects;
  const j = input.job;
  const prompt = { refused: null as string | null };
  const spendingAndPrompt = async () => {
    const outflow = jobUsdcOutflow(j);
    const withinLimits = await spendingGateForQuote({
      chain: input.caip2,
      owner: input.owner,
      from: input.owner,
      quote: input.quote,
      url: input.sendUrl,
      ...(outflow !== null ? { quoteOutflows: [{ token: input.usdcAddress, amount: outflow }] } : {}),
    });
    if (!withinLimits) return false;
    const auth = await requireLocalAuth(j.title);
    if (!auth.ok) prompt.refused = auth.message;
    return auth.ok;
  };
  const declined = (): AuthorizeOutcome => (prompt.refused === null ? { kind: 'over-limit' } : { kind: 'not-approved', message: prompt.refused });
  if (j.kind === 'renew' && j.renewal) {
    // The renewal's pre-flight (an eth_call of renew from the payer, or the
    // smart account's batch simulated in one block) runs again against the
    // latest block BEFORE the spending check and the device prompt.
    const payer = j.renewal.plan.payer;
    const node = transportFor(input.sendUrl);
    const gated = await gateRenewal({ name: j.name, preflight: () => preflightRenewal(node, payer, j.calls), authorize: spendingAndPrompt });
    if (gated.kind === 'authorized') return { kind: 'authorized' };
    if (gated.kind === 'stopped') return { kind: 'stopped', gate: 'renewal', text: gated.text };
    return declined();
  }
  if (j.kind !== 'register' || !j.record) return (await spendingAndPrompt()) ? { kind: 'authorized' } : declined();
  const rec = j.record;
  const node = transportFor(input.sendUrl);
  const outcome = await gateRegister({
    name: rec.name,
    progress: () => readHandleProgress(node, rec),
    preflight: () => preflightRegister(node, rec),
    authorize: spendingAndPrompt,
  });
  if (outcome.kind === 'authorized') return { kind: 'authorized' };
  if (outcome.kind === 'wait') return { kind: 'wait' };
  if (outcome.kind === 'stopped') return { kind: 'stopped', gate: 'register', text: outcome.text };
  return declined();
}

// ---------------------------------------------------------------------------
// Sending from the regular account
// ---------------------------------------------------------------------------

export type SendOutcome =
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'simulation-failed'; reason: string }
  | Exclude<AuthorizeOutcome, { kind: 'authorized' }>
  /** Sent, and waited for: what the wait says, the transaction, and the job as it now stands (a setAddress hash kept with its record). */
  | { kind: 'waited'; status: Awaited<ReturnType<typeof waitForTx>>; sent: HandleSent; doneJob: Job }
  | { kind: 'failed'; error: unknown };

/**
 * A job sent from the regular account: the endpoint the quote was prepared
 * through must still be the wallet's, the pre-flight simulation must have
 * passed, then the gates of authorizeJob; then the signature of the account
 * of the moment, the send through the endpoint of the quote, a setAddress
 * hash kept with its record at once (the resume path), and the wait.
 */
export async function sendFromAccount(
  input: {
    job: Job;
    eoaQuote: EvmSendQuote;
    quotedUrl: string;
    owner: string;
    caip2: string;
    /** The id the wallet's EVM key is kept under (EVM_CHAIN_ID), for the signature. */
    chainId: string;
    explorerTxBase: string | null | undefined;
    usdcAddress: string;
  },
  effects: AuthorizeEffects & {
    endpointProblem: (pinned: string) => Promise<string | null>;
    signWith: SignWith;
    sendEvm: typeof sendEvm;
    saveRecord: (record: PendingHandle) => Promise<void>;
    waitForTx: typeof waitForTx;
  },
  progress: (p: { kind: 'signing' }) => void,
): Promise<SendOutcome> {
  const { endpointProblem, signWith, sendEvm, saveRecord, waitForTx, transportFor } = effects;
  const { job, eoaQuote } = input;
  const sendUrl = input.quotedUrl;
  const changed = await endpointProblem(sendUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };
  const gate = await authorizeJob({ job, quote: eoaQuote, sendUrl, caip2: input.caip2, owner: input.owner, usdcAddress: input.usdcAddress }, effects);
  if (gate.kind !== 'authorized') return gate;
  progress({ kind: 'signing' });
  try {
    const sent = await signWith(input.chainId, input.owner, (signer) => sendEvm(sendUrl, signer, eoaQuote, input.explorerTxBase));
    // A setAddress on an existing resolver leaves no other trace a resume
    // could read, so its hash is kept with the record at once.
    let doneJob = job;
    if (job.kind === 'prepare' && job.prepareIndex === 0 && job.record && !job.record.deploysResolver) {
      const updated: PendingHandle = { ...job.record, recordTx: sent.txid };
      await saveRecord(updated).catch(() => undefined);
      doneJob = { ...job, record: updated };
    }
    const status = await waitForTx(transportFor(sendUrl), sent.txid);
    return { kind: 'waited', status, sent, doneJob };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// Sending as one smart-account operation
// ---------------------------------------------------------------------------

export type SmartSendOutcome =
  | { kind: 'floor-rose'; error: unknown }
  | Exclude<AuthorizeOutcome, { kind: 'authorized' }>
  /** Included: the bundle's transaction and the operation's hash. */
  | { kind: 'included'; txHash: string; userOpHash: string }
  /** The receipt says it failed, or carries no transaction: the hash to name. */
  | { kind: 'reverted'; hash: string }
  | { kind: 'failed'; error: unknown };

/**
 * A job sent as one smart-account operation, under the pre-prompt guard: the
 * bundler's fee floor, "final", the gates of authorizeJob, "approved" (the
 * screen has drawn it before anything is signed), then the signature of the
 * account of the moment, the submission as a "handle" operation and the wait
 * for its receipt.
 */
export async function sendFromSmartAccount(
  input: { job: Job; aaQuote: AaSendQuote; bundle: AaClientBundle; url: string; owner: string; caip2: string; chainId: string; usdcAddress: string },
  effects: AuthorizeEffects & {
    checkAaQuoteBeforeApproval: typeof checkAaQuoteBeforeApproval;
    afterDeviceApproval: (step: PrePromptStep) => Promise<void>;
    signWith: SignWith;
    sendAa: typeof sendAa;
    waitForAaReceipt: typeof waitForAaReceipt;
  },
  step: PrePromptStep,
  progress: (p: { kind: 'signing' }) => void,
): Promise<SmartSendOutcome> {
  const { checkAaQuoteBeforeApproval, afterDeviceApproval, signWith, sendAa, waitForAaReceipt } = effects;
  const { job, aaQuote, bundle } = input;
  try {
    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);
  } catch (error) {
    return { kind: 'floor-rose', error };
  }
  step('final');
  const gate = await authorizeJob({ job, quote: aaQuote, sendUrl: input.url, caip2: input.caip2, owner: input.owner, usdcAddress: input.usdcAddress }, effects);
  if (gate.kind !== 'authorized') return gate;
  await afterDeviceApproval(step);
  progress({ kind: 'signing' });
  try {
    const { userOpHash } = await signWith(input.chainId, input.owner, (signer) => sendAa(bundle, signer, aaQuote, { kind: 'handle' }));
    const { summary } = await waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 });
    if (summary.success === true && summary.txHash) return { kind: 'included', txHash: summary.txHash, userOpHash };
    return { kind: 'reverted', hash: summary.txHash ?? userOpHash };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// After an included step
// ---------------------------------------------------------------------------

/**
 * Whether the chain still shows the step `done` as not done: a prepare call
 * not yet counted, a register still ready or waiting, a reverse record still
 * to send.
 */
export function staleAfter(done: Job): (q: HandleProgress) => boolean {
  return (q) =>
    (done.kind === 'prepare' && q.kind === 'prepare' && (done.prepareIndex === null || q.next <= done.prepareIndex)) ||
    (done.kind === 'register' && (q.kind === 'ready' || q.kind === 'wait')) ||
    (done.kind === 'reverse' && q.kind === 'reverse');
}

export type ReadAfterStepOutcome = { kind: 'read'; progress: HandleProgress } | { kind: 'not-seen' } | { kind: 'failed'; error: unknown };

/**
 * After an included step of a registration: the progress read again until it
 * shows the step (a load-balanced endpoint can answer from a backend that has
 * not seen the block yet; handle.ts readProgressUntil bounds the wait).
 */
export async function readAfterStep(
  input: { done: Job; record: PendingHandle; url: string },
  effects: { transportFor: TransportFor; readProgressUntil: typeof readProgressUntil; readHandleProgress: (node: JsonRpcTransport, record: PendingHandle) => Promise<HandleProgress> },
): Promise<ReadAfterStepOutcome> {
  const { transportFor, readProgressUntil, readHandleProgress } = effects;
  const stale = staleAfter(input.done);
  const node = transportFor(input.url);
  try {
    const read = await readProgressUntil(() => readHandleProgress(node, input.record), stale);
    if (read.stale) return { kind: 'not-seen' };
    return { kind: 'read', progress: read.progress };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

export type AfterRenewalApprovalOutcome =
  | { kind: 'renew-ready'; renewCalls: Call[]; via: 'eth_call' | 'eth_simulateV1' }
  | { kind: 'refused'; preflight: Exclude<RenewPreflight, { kind: 'ok' }> }
  | { kind: 'failed'; error: unknown };

/**
 * After a renewal's approval was included (the regular account): the renew
 * transaction's eth_call pre-flight read again until it passes (while a
 * load-balanced endpoint has not caught up with the approval).
 */
export async function readAfterRenewalApproval(
  input: { plan: HandleRenewalPlan; url: string },
  effects: {
    transportFor: TransportFor;
    readProgressUntil: typeof readProgressUntil;
    preflightRenewal: (node: JsonRpcTransport, payer: string, calls: readonly Call[]) => Promise<RenewPreflight>;
  },
): Promise<AfterRenewalApprovalOutcome> {
  const { transportFor, readProgressUntil, preflightRenewal } = effects;
  const { plan } = input;
  const node = transportFor(input.url);
  const renewCalls = plan.sends[1]!;
  let read: { progress: RenewPreflight; stale: boolean };
  try {
    read = await readProgressUntil(() => preflightRenewal(node, plan.plan.payer, renewCalls), (pre) => pre.kind !== 'ok');
  } catch (error) {
    return { kind: 'failed', error };
  }
  if (read.progress.kind !== 'ok') return { kind: 'refused', preflight: read.progress };
  return { kind: 'renew-ready', renewCalls, via: read.progress.via };
}

export type RenewalResultOutcome = { kind: 'renewed'; outcome: HandleRenewalOutcome } | { kind: 'not-seen' } | { kind: 'failed'; error: unknown };

/** After the renewal itself was included: the new expiry read back from the registry, with the receipt's NameRenewed log. */
export async function readRenewalResult(
  input: { plan: HandleRenewalPlan; txid: string; url: string },
  effects: {
    transportFor: TransportFor;
    readProgressUntil: typeof readProgressUntil;
    readHandleRenewalResult: (node: JsonRpcTransport, plan: HandleRenewalPlan['plan'], txHash: string) => Promise<HandleRenewalOutcome>;
  },
): Promise<RenewalResultOutcome> {
  const { transportFor, readProgressUntil, readHandleRenewalResult } = effects;
  const node = transportFor(input.url);
  try {
    const read = await readProgressUntil(() => readHandleRenewalResult(node, input.plan.plan, input.txid), (o) => !o.result.extended);
    if (read.stale) return { kind: 'not-seen' };
    return { kind: 'renewed', outcome: read.progress };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The form, the review and the card
// ---------------------------------------------------------------------------

export type CheckNameOutcome = { kind: 'quoted'; quoted: HandleQuote } | { kind: 'owned'; owned: OwnedHandle } | { kind: 'refused'; error: unknown };

/**
 * "Check the name and the fee": the name quoted for its owner through the
 * endpoint the wallet uses now. A name that is not available may be one this
 * wallet already holds (a primary name can stop resolving once it has
 * expired); then it is that name, which joins "Your names".
 */
export async function checkName(
  input: { label: string; owner: string; ownerLabel: string; owners: { address: string; kind: HandleOwnerKind }[] },
  effects: { currentEndpoint: () => Promise<UsableEndpoint>; transportFor: TransportFor; quoteHandle: typeof quoteHandle; readOwnedHandle: typeof readOwnedHandle },
  progress: (p: { kind: 'checking' }) => void,
): Promise<CheckNameOutcome> {
  const { currentEndpoint, transportFor, quoteHandle, readOwnedHandle } = effects;
  progress({ kind: 'checking' });
  let checkUrl: string | null = null;
  try {
    const start = await currentEndpoint();
    checkUrl = start.url;
    const quoted = await quoteHandle(transportFor(start.url), { label: input.label, owner: input.owner, ownerLabel: input.ownerLabel });
    return { kind: 'quoted', quoted };
  } catch (error) {
    if ((error as { reason?: unknown } | null)?.reason === 'unavailable' && checkUrl) {
      try {
        const mine = await readOwnedHandle(transportFor(checkUrl), input.label, input.owners);
        if (mine) return { kind: 'owned', owned: mine };
      } catch {
        // The taken sentence stands.
      }
    }
    return { kind: 'refused', error };
  }
}

export type StoreRegistrationOutcome = { kind: 'stored'; record: PendingHandle } | { kind: 'failed'; error: unknown };

/** "Prepare": the registration planned, and its record (with the secret) stored BEFORE anything is quoted or sent. */
export async function storeRegistration(
  input: { quoted: HandleQuote; signer: string; ownerKind: HandleOwnerKind },
  effects: { newHandlePlan: typeof newHandlePlan; saveRecord: (record: PendingHandle) => Promise<void> },
): Promise<StoreRegistrationOutcome> {
  const { newHandlePlan, saveRecord } = effects;
  try {
    const { record } = newHandlePlan({ quoted: input.quoted, signer: input.signer, ownerKind: input.ownerKind });
    await saveRecord(record);
    return { kind: 'stored', record };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

export type NextStepOutcome =
  | { kind: 'progress'; progress: HandleProgress }
  /** The register pre-flight says "too new": a wait. */
  | { kind: 'recheck' }
  | { kind: 'refused'; preflight: Exclude<RegisterPreflight, { kind: 'ok' | 'too-new' }> }
  | { kind: 'failed'; error: unknown };

/**
 * The card's "Continue preparing", "Register" and "Send the reverse record":
 * where the prepared registration stands, read now; when it is ready to
 * register, the register pre-flight first, before anything is quoted.
 */
export async function nextStepOf(
  input: { record: PendingHandle; url: string },
  effects: {
    transportFor: TransportFor;
    readHandleProgress: (node: JsonRpcTransport, record: PendingHandle) => Promise<HandleProgress>;
    preflightRegister: (node: JsonRpcTransport, record: PendingHandle) => Promise<RegisterPreflight>;
  },
): Promise<NextStepOutcome> {
  const { transportFor, readHandleProgress, preflightRegister } = effects;
  try {
    const node = transportFor(input.url);
    const p = await readHandleProgress(node, input.record);
    if (p.kind === 'ready') {
      // Pre-flight before anything is quoted, too: a "too new" answer is a wait.
      const pre = await preflightRegister(node, input.record);
      if (pre.kind === 'too-new') return { kind: 'recheck' };
      if (pre.kind !== 'ok') return { kind: 'refused', preflight: pre };
    }
    return { kind: 'progress', progress: p };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

export type RenewalReviewOutcome = { kind: 'ready'; renewal: RenewalReview } | { kind: 'failed'; error: unknown };

/** "Renew for 28 days": the renewal quoted and planned for the account that holds the name, and pre-flighted, before its review opens. */
export async function reviewRenewal(
  input: { owned: OwnedHandle; payerLabel: string },
  effects: {
    currentEndpoint: () => Promise<UsableEndpoint>;
    transportFor: TransportFor;
    quoteHandleRenewal: typeof quoteHandleRenewal;
    planHandleRenewal: typeof planHandleRenewal;
    preflightRenewal: (node: JsonRpcTransport, payer: string, calls: readonly Call[]) => Promise<RenewPreflight>;
  },
  progress: (p: { kind: 'checking' }) => void,
): Promise<RenewalReviewOutcome> {
  const { currentEndpoint, transportFor, quoteHandleRenewal, planHandleRenewal, preflightRenewal } = effects;
  const o = input.owned;
  progress({ kind: 'checking' });
  try {
    const start = await currentEndpoint();
    const node = transportFor(start.url);
    const quoted = await quoteHandleRenewal(node, { label: o.label, payer: o.owner, payerLabel: input.payerLabel });
    const plan = planHandleRenewal(quoted, o.owner, o.ownerKind);
    // Before the first transaction renew alone would revert without the
    // approval, unless the registrar may already take the price: then an
    // eth_call of renew; else the approval and renew simulated together.
    const remaining = quoted.allowance >= quoted.quote.total ? [plan.plan.renew.calls[1]!] : plan.plan.renew.calls;
    const preflight = await preflightRenewal(node, o.owner, remaining);
    return { kind: 'ready', renewal: { owned: o, quoted, plan, preflight, url: start.url } };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

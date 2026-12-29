import { useRef, useState } from 'react';
import { ENS_V2_SEPOLIA, type EnsSubnamePlan } from '@shiba-wallet/chains-evm';
import { t, tx } from '../../i18n/index';
import { getEndpoint, type NetworkEndpoint, type UsableEndpoint } from '../../config/networks';
import { sanitizeEndpointMessage } from '../../config/endpoint-probe';
import { spendingGateForQuote } from '../../components/SpendingPolicyViews';
import { afterDeviceApproval, type PrePromptStep } from '../../wallet/pre-prompt-guard';
import { requireLocalAuth } from '../../wallet/biometric';
import { AsyncStorage } from '../../wallet/store-keys';
import { simulationTransport } from '../../wallet/simulation';
import { EVM_CHAIN_ID, QUOTE_ENDPOINT_CHANGED_TITLE, describeSendError, prepareEvmSend, quoteEndpointChange, sendEvm, type EvmSendQuote } from '../../wallet/send';
import { checkAaQuoteBeforeApproval, describeAaError, prepareAaCalls, sendAa, waitForAaReceipt, type AaClientBundle, type AaSendQuote } from '../../wallet/aa';
import {
  HANDLE_USDC,
  checkHandleLabel,
  checkHandleSubLabel,
  describeHandleError,
  describeRenewalError,
  forgetPendingHandle,
  formatUsdc,
  gateRegister,
  gateRenewal,
  handleCallLines,
  handlePromptTitle,
  newHandlePlan,
  planFromPending,
  planHandleRenewal,
  planHandleSubname,
  preflightRegister,
  preflightRenewal,
  quoteHandle,
  quoteHandleRenewal,
  readHandleProgress,
  readHandleRenewalResult,
  readOwnedHandle,
  readProgressUntil,
  refreshPrimaryNameUntil,
  renewPreflightSentence,
  renewalDoneSentence,
  resetPendingHandles,
  revokeRegistrarApprovalCall,
  savePendingHandle,
  waitForTx,
  type HandleOwnerKind,
  type HandleProgress,
  type HandleQuote,
  type HandleRenewalPlan,
  type OwnedHandle,
  type PendingHandle,
} from '../../wallet/handle';
import { primaryNames } from '../HandleViews';
import {
  HANDLE_PHASE_AFTER,
  checkName,
  nextStepOf,
  quoteJob,
  readAfterRenewalApproval,
  readAfterStep,
  readRenewalResult,
  reviewRenewal,
  sendFromAccount,
  sendFromSmartAccount,
  storeRegistration,
  type AuthorizeEffects,
  type AuthorizeOutcome,
  type HandlePhase,
  type HandleSent,
  type Job,
  type RenewalReview,
  type ScrollAnchor,
  type SignWith,
} from './handle-flow';

/**
 * The Wallet handle screen's flow state, kept with React: the phase, the
 * messages the views show, the name quoted and the job being confirmed with
 * its quote, the renewal being reviewed, the result of a step, and where the
 * main view scrolls to next. The steps that change it are bound by
 * bindHandleActions below; the views read it, and read what a review or a
 * confirm shows from one object, `review`.
 */
export function useHandleFlow() {
  const [phase, setPhase] = useState<HandlePhase>('main');
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [quoted, setQuoted] = useState<HandleQuote | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [eoaQuote, setEoaQuote] = useState<EvmSendQuote | null>(null);
  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  const [quotedUrl, setQuotedUrl] = useState<string | null>(null);
  // userOpHash: set when a smart account sent it (pass p26-emu2 finding 2: the success view shows it beside the bundle transaction).
  const [result, setResult] = useState<{ txid: string; explorerUrl: string | null; userOpHash?: string; title: string; body: string; anchor?: ScrollAnchor } | null>(null);
  // Pass p26-emu2 finding 8: the regular account's renewal approval, shown on the renew step and the success view.
  const [renewApproveTxid, setRenewApproveTxid] = useState<string | null>(null);
  const [subError, setSubError] = useState<string | null>(null);
  // Phase 26 item 1: the renewal being reviewed, and the names checked in
  // the form that turned out to be held by this wallet (this session only).
  const [renewal, setRenewal] = useState<RenewalReview | null>(null);
  const [knownLabels, setKnownLabels] = useState<string[]>([]);
  // Where the main view scrolls to when it is next laid out (pass p23-handle finding 2; the screen's onAnchorLayout).
  const pendingAnchor = useRef<{ anchor: ScrollAnchor; until: number | null } | null>(null);

  /**
   * What a review or a confirm shows, as one object: the name quoted for the
   * review, the renewal being reviewed, the job being confirmed and its quote
   * (the regular account's, with the endpoint it was prepared through, or the
   * smart account's), the renewal's approval transaction, and the notice of
   * the main view.
   */
  const review = { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice };

  return {
    phase,
    setPhase,
    formError,
    setFormError,
    setNotice,
    setQuoted,
    setJob,
    setEoaQuote,
    setAaQuote,
    setQuotedUrl,
    result,
    setResult,
    setRenewApproveTxid,
    subError,
    setSubError,
    setRenewal,
    knownLabels,
    setKnownLabels,
    pendingAnchor,
    review,
  };
}

export type HandleFlowState = ReturnType<typeof useHandleFlow>;

/** A button of a presented message (React Native's AlertButton, as the screen uses it). */
export interface PresentedButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

/** What the screen hands the steps: the account and network of the moment, what the screen has loaded, its form, and its presenter. */
export interface HandleScreenContext {
  /** The regular account's address, as the wallet gives it now. */
  address: string;
  /** The active account's name (the owner and payer labels). */
  activeAccountName: string | undefined;
  evmChain: { caip2: string; explorerTxBase: string };
  /** The network's coin as the screen names it (evmChain.displaySymbol). */
  symbol: string;
  /** The node URL the screen reads through (null when the endpoint serves another network or none is set). */
  url: string | null;
  /** The smart-account session of this render (null when the smart account is not offered), its kind, and its address once resolved. */
  bundle: AaClientBundle | null;
  aaType: AaClientBundle['accountType'] | null;
  shownSmartAddress: string | null;
  /** The prepared registration of this account, as stored. */
  record: PendingHandle | null;
  /** The regular account's primary .eth name (the parent of the smart account's sub-name), or null. */
  parentName: string | null;
  labelText: string;
  setLabelText: (text: string) => void;
  ownerKind: HandleOwnerKind;
  subLabel: string;
  setEndpoint: (endpoint: NetworkEndpoint) => void;
  /** Reads what the screen loads again (the stored registrations, the progress, the allowances, the names). */
  reload: () => void;
  signWith: SignWith;
  /** Every message the flow presents (an alert on the device) goes through this one function. */
  present: (...alert: [title: string, detail: string, buttons?: PresentedButton[]]) => void;
}

/**
 * The screen's handlers for one render: each runs a step of handle-flow.ts
 * with the real effects and maps its outcome to the phase that follows
 * (HANDLE_PHASE_AFTER) and to the message, notice or form error the screen
 * has always shown for it. Like the handlers it replaces, it is made again on
 * every render, so a handler reads the state of the render it was pressed in.
 */
export function bindHandleActions(flow: HandleFlowState, ctx: HandleScreenContext) {
  const {
    setPhase,
    setFormError,
    setNotice,
    setQuoted,
    setJob,
    setEoaQuote,
    setAaQuote,
    setQuotedUrl,
    setResult,
    setRenewApproveTxid,
    setSubError,
    setRenewal,
    setKnownLabels,
    pendingAnchor,
    review,
  } = flow;
  const { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl } = review;
  const { address, activeAccountName, evmChain, symbol, url, bundle, aaType, shownSmartAddress, record, parentName, labelText, setLabelText, ownerKind, subLabel, setEndpoint, reload, signWith, present } = ctx;
  const caip2 = evmChain.caip2;
  const AFTER = HANDLE_PHASE_AFTER;
  /** Moves to the phase an outcome leads to. */
  const go = (next: HandlePhase) => setPhase(next);

  // ------------------------------------------------------------ helpers
  const currentEndpoint = async (): Promise<UsableEndpoint> => {
    const fresh = await getEndpoint(EVM_CHAIN_ID);
    if (!fresh || fresh.url === null) throw new Error(t('handle.refusal.noBlock'));
    if (fresh.network.chainId !== caip2) throw new Error(t('handle.refusal.network', { network: fresh.network.label }));
    if (fresh.url !== url) setEndpoint(fresh);
    return { ...fresh, url: fresh.url };
  };
  const pinnedEndpointProblem = async (pinned: string): Promise<string | null> => {
    let now: string | null = null;
    try {
      now = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
    } catch {
      now = null;
    }
    return quoteEndpointChange(pinned, now);
  };
  const backToMain = (message: string | null, anchor: ScrollAnchor = message ? 'notice' : 'card') => {
    pendingAnchor.current = { anchor, until: null };
    setNotice(message);
    setRenewApproveTxid(null);
    setJob(null);
    setEoaQuote(null);
    setAaQuote(null);
    setPhase(AFTER.back);
    reload();
  };
  const ownerLabelOf = (owner: string, kind: HandleOwnerKind) =>
    kind === 'smart' ? `${t('receive.smart.label')} ${owner}` : `${activeAccountName ?? ''} ${owner}`.trim();
  const describeSendErrorText = (e: unknown) => {
    const { title, detail } = describeSendError(e, symbol, symbol);
    const clean = sanitizeEndpointMessage(detail);
    return clean === '' ? title : `${title}\n${clean}`;
  };
  /** The effects of the gates before the signature (handle-flow.ts authorizeJob). */
  const authorizeEffects: AuthorizeEffects = {
    spendingGateForQuote,
    requireLocalAuth,
    transportFor: simulationTransport,
    gateRegister,
    gateRenewal,
    readHandleProgress,
    preflightRegister,
    preflightRenewal,
  };
  /** A gate that did not authorize: the message it leaves, if any (the spending limits say why themselves). */
  const notAuthorized = (outcome: Exclude<AuthorizeOutcome, { kind: 'authorized' }>) => {
    switch (outcome.kind) {
      case 'over-limit':
        return;
      case 'not-approved':
        // Pass p27-emu2 finding 5: titled "Not sent" like Send, Staking, Swap, Bridge and Lend (it said "Back").
        present(tx('Not sent'), outcome.message);
        return;
      case 'stopped':
        if (outcome.gate === 'renewal') backToMain(outcome.text, 'names');
        else backToMain(outcome.text);
        return;
      case 'wait':
        backToMain(t('handle.card.recheck'));
        return;
    }
  };

  /** Quotes one job and opens its confirm screen. */
  const openJob = async (next: Job) => {
    const outcome = await quoteJob(
      { job: next, owner: address, caip2, bundle, usdc: HANDLE_USDC },
      { prepareAaCalls, currentEndpoint, prepareEvmSend },
      (p) => {
        go(AFTER.quote[p.kind]);
        setNotice(null);
      },
    );
    const failed = (e: unknown) => {
      const d = next.path === 'aa' && aaType ? describeAaError(e, { accountType: aaType, deployed: null }) : null;
      backToMain(d ? `${d.title}\n${d.detail}` : describeSendErrorText(e));
    };
    switch (outcome.kind) {
      case 'aa-ready':
        setAaQuote(outcome.quote);
        setJob(next);
        go(AFTER.quote['aa-ready']);
        return;
      case 'eoa-ready':
        setQuotedUrl(outcome.url);
        setEoaQuote(outcome.quote);
        setJob(next);
        go(AFTER.quote['eoa-ready']);
        return;
      case 'no-session':
        failed(new Error(t('handle.owner.smartUnavailable')));
        return;
      case 'wrong-payer':
        failed(new Error(t('handle.renew.smartUnavailable', { name: next.name })));
        return;
      case 'failed':
        failed(outcome.error);
        return;
    }
  };

  /** The next job for a prepared registration, from its progress. */
  const jobFor = (rec: PendingHandle, p: HandleProgress): Job | null => {
    const plan = planFromPending(rec);
    const smart = rec.ownerKind === 'smart';
    const path = smart ? 'aa' : 'eoa';
    if (p.kind === 'prepare') {
      const lines = handleCallLines(rec, 'prepare');
      if (smart) {
        return { kind: 'prepare', path, calls: plan.prepare.calls, lines, position: null, title: handlePromptTitle('prepare', { name: rec.name, smart }), record: rec, prepareIndex: null, name: rec.name };
      }
      return {
        kind: 'prepare', path, calls: [plan.prepare.calls[p.next]!], lines: [lines[p.next]!], position: { index: p.next + 1, count: 3 },
        title: handlePromptTitle('prepare', { name: rec.name, index: p.next + 1, count: 3 }), record: rec, prepareIndex: p.next, name: rec.name,
      };
    }
    if (p.kind === 'ready') {
      const lines = handleCallLines(rec, 'register');
      if (smart) {
        return { kind: 'register', path, calls: plan.register.calls, lines, position: null, title: handlePromptTitle('register', { name: rec.name, smart }), record: rec, prepareIndex: null, name: rec.name };
      }
      return {
        kind: 'register', path, calls: [plan.register.calls[0]!], lines: [lines[0]!], position: { index: 1, count: plan.register.calls.length },
        title: handlePromptTitle('register', { name: rec.name }), record: rec, prepareIndex: null, name: rec.name,
      };
    }
    if (p.kind === 'reverse') {
      const lines = handleCallLines(rec, 'register');
      const call = plan.register.calls[1];
      if (!call) return null;
      return {
        kind: 'reverse', path, calls: [call], lines: [lines[1]!], position: smart ? null : { index: 2, count: 2 },
        title: handlePromptTitle('reverse', { name: rec.name }), record: rec, prepareIndex: null, name: rec.name,
      };
    }
    return null;
  };

  // ------------------------------------------------------------ renewal
  // Phase 26 item 1: renewing a name this wallet holds, for 28 days, paid by
  // the account that holds it (wallet/handle.ts quoteHandleRenewal,
  // planHandleRenewal). A renewal needs no commit secret and no wait, so no
  // record is written to shiba-wallet.handle-pending.v1 for it.

  /** Quotes the renewal of `o` and opens its review (with the pre-flight read just now). */
  const onRenewReview = async (o: OwnedHandle) => {
    setNotice(null);
    if (o.ownerKind === 'smart' && !bundle) {
      backToMain(t('handle.renew.smartUnavailable', { name: o.name }), 'names');
      return;
    }
    const outcome = await reviewRenewal(
      { owned: o, payerLabel: ownerLabelOf(o.owner, o.ownerKind) },
      { currentEndpoint, transportFor: simulationTransport, quoteHandleRenewal, planHandleRenewal, preflightRenewal },
      (p) => go(AFTER.renewReview[p.kind]),
    );
    if (outcome.kind === 'failed') {
      backToMain(describeRenewalError(outcome.error, o.name), 'names');
      return;
    }
    setRenewal(outcome.renewal);
    go(AFTER.renewReview.ready);
  };

  /** From the review: the smart account's one batch, or the regular account's first transaction (the exact approval). */
  const onRenewContinue = async () => {
    if (!renewal) return;
    const { plan, owned: o, preflight } = renewal;
    setRenewal(null);
    if (plan.payerKind === 'smart') {
      await openJob({
        kind: 'renew', path: 'aa', calls: plan.sends[0]!, lines: plan.lines, position: null,
        title: handlePromptTitle('renew', { name: o.name, smart: true }), record: null, prepareIndex: null, name: o.name,
        renewal: plan, ...(preflight.kind === 'ok' ? { preflightVia: preflight.via } : {}),
      });
      return;
    }
    if (plan.plan.payer.toLowerCase() !== address.toLowerCase()) {
      backToMain(t('handle.renew.refusal.other', { name: o.name, detail: tx('the payer is not the active account') }), 'names');
      return;
    }
    await openJob({
      kind: 'renewApprove', path: 'eoa', calls: plan.sends[0]!, lines: [plan.lines[0]!], position: { index: 1, count: 2 },
      title: handlePromptTitle('renewApprove', { name: o.name }), record: null, prepareIndex: null, name: o.name, renewal: plan,
    });
  };

  /**
   * After a renewal's transaction was included: after the approval, the
   * renew transaction (once its eth_call pre-flight passes — read again
   * while a load-balanced endpoint has not caught up with the approval);
   * after renew, the new expiry read back from the registry with the
   * receipt's NameRenewed log.
   */
  const afterRenewalStep = async (done: Job, plan: HandleRenewalPlan, sent: HandleSent) => {
    if (!url) {
      backToMain(null, 'names');
      return;
    }
    const reads = { transportFor: simulationTransport, readProgressUntil };
    if (done.kind === 'renewApprove') {
      const read = await readAfterRenewalApproval({ plan, url }, { ...reads, preflightRenewal });
      if (read.kind === 'failed') {
        backToMain(describeRenewalError(read.error, done.name), 'names');
        return;
      }
      if (read.kind === 'refused') {
        backToMain(renewPreflightSentence(read.preflight, done.name), 'names');
        return;
      }
      setRenewApproveTxid(sent.txid);
      await openJob({
        kind: 'renew', path: 'eoa', calls: read.renewCalls, lines: [plan.lines[1]!], position: { index: 2, count: 2 },
        title: handlePromptTitle('renew', { name: done.name }), record: null, prepareIndex: null, name: done.name,
        renewal: plan, preflightVia: read.via,
      });
      return;
    }
    const read = await readRenewalResult({ plan, txid: sent.txid, url }, { ...reads, readHandleRenewalResult });
    if (read.kind === 'failed') {
      backToMain(describeRenewalError(read.error, done.name), 'names');
      return;
    }
    if (read.kind === 'not-seen') {
      backToMain(t('handle.renew.notSeen', { hash: sent.txid, name: done.name }), 'names');
      return;
    }
    try {
      setResult({ ...sent, title: t('handle.renew.success.title'), body: renewalDoneSentence(done.name, plan.plan, read.outcome), anchor: 'names' });
      go(AFTER.done);
      reload();
    } catch (e) {
      backToMain(describeRenewalError(e, done.name), 'names');
    }
  };

  /** After an included step: read the chain again and open what comes next. */
  const afterStep = async (done: Job, sent: HandleSent) => {
    if ((done.kind === 'renewApprove' || done.kind === 'renew') && done.renewal) {
      await afterRenewalStep(done, done.renewal, sent);
      return;
    }
    if (done.kind === 'subname' || done.kind === 'targetReverse' || done.kind === 'revoke') {
      // The smart account's own name was just set: read it again now (finding 1).
      if (done.kind === 'targetReverse' && shownSmartAddress) void refreshPrimaryNameUntil(primaryNames, caip2, shownSmartAddress, done.name);
      setResult({
        ...sent,
        title: t('handle.sent.title'),
        anchor: done.kind === 'revoke' ? 'card' : 'sub',
        body:
          done.kind === 'subname' ? t('handle.sub.done', { sub: done.name, target: shownSmartAddress ?? '' })
          : done.kind === 'targetReverse' ? t('handle.sub.reverseDone', { sub: done.name, target: shownSmartAddress ?? '' })
          // Pass p23-handle finding 9: the result, not the instruction.
          : t('handle.revoke.done', { who: done.revokeOwner ?? address }),
      });
      go(AFTER.done);
      return;
    }
    const rec = done.record;
    if (!rec || !url) {
      backToMain(null);
      return;
    }
    // A load-balanced endpoint can answer from a backend that has not seen
    // the block just mined yet: while the chain still shows the step that was
    // just included as not done, read again — every HANDLE_STEP_POLL_MS for
    // up to HANDLE_STEP_POLL_MAX_MS (handle.ts readProgressUntil; pass
    // p23-handle finding 3: it used to give up after 4 reads 4 s apart and
    // leave the card behind until Check now was tapped).
    const read = await readAfterStep({ done, record: rec, url }, { transportFor: simulationTransport, readProgressUntil, readHandleProgress });
    if (read.kind === 'not-seen') {
      backToMain(t('handle.tx.notSeen', { hash: sent.txid }));
      return;
    }
    if (read.kind === 'failed') {
      backToMain(describeHandleError(read.error, rec.name));
      return;
    }
    const p = read.progress;
    if (p.kind === 'done') {
      // Registered and shown for the owner: the secret has no use any more.
      await forgetPendingHandle(AsyncStorage, rec.signer).catch(() => undefined);
      setResult({ ...sent, title: t('handle.success.title'), body: t('handle.success.body', { name: rec.name, owner: rec.owner }), anchor: 'sub' });
      go(AFTER.done);
      reload();
      // Pass p23-handle finding 1: read the owner's primary name again now
      // (it used to be cleared here and read only on the next focus), so the
      // sub-name section appears without leaving the screen.
      void refreshPrimaryNameUntil(primaryNames, caip2, rec.owner, rec.name);
      return;
    }
    const next = p.kind === 'prepare' || p.kind === 'reverse' ? jobFor(rec, p) : null;
    if (next) {
      await openJob(next);
      return;
    }
    backToMain(null);
  };

  // ------------------------------------------------------------ sending
  /** A send or what came after it failed: the send's sentence, and back to the main view (a quote is used once). */
  const sendFailed = (e: unknown) => {
    const d = describeSendError(e, symbol, symbol);
    present(d.title, d.detail);
    backToMain(null);
  };
  const smartFailed = (e: unknown, q: AaSendQuote) => {
    const d = describeAaError(e, { accountType: q.accountType, deployed: q.deployed }) ?? describeSendError(e, symbol, symbol);
    present(d.title, d.detail);
    // A smart-account quote is used once (aa.ts claimQuoteForSubmission).
    backToMain(null);
  };

  const onEoaApprove = async () => {
    if (!job || !eoaQuote || !quotedUrl) return;
    const outcome = await sendFromAccount(
      { job, eoaQuote, quotedUrl, owner: address, caip2, chainId: EVM_CHAIN_ID, explorerTxBase: evmChain.explorerTxBase, usdcAddress: HANDLE_USDC.address },
      {
        ...authorizeEffects,
        endpointProblem: pinnedEndpointProblem,
        signWith,
        sendEvm,
        saveRecord: (r) => savePendingHandle(AsyncStorage, r),
        waitForTx,
      },
      (p) => go(AFTER.send[p.kind]),
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToMain(null);
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('send.simulation.failed', { reason: outcome.reason }));
        return;
      case 'waited': {
        const { status, sent, doneJob } = outcome;
        try {
          if (status === 'success') await afterStep(doneJob, sent);
          // Included with no receipt by the end of the wait: its outcome is not known, so the card reads the chain
          // again (Check now) rather than saying it is not included.
          else if (status === 'included') backToMain(t('handle.tx.notSeen', { hash: sent.txid }));
          else backToMain(status === 'reverted' ? t('handle.tx.reverted', { hash: sent.txid }) : t('handle.tx.timeout', { hash: sent.txid }));
        } catch (e) {
          sendFailed(e);
        }
        return;
      }
      case 'failed':
        sendFailed(outcome.error);
        return;
      default:
        notAuthorized(outcome);
    }
  };

  /**
   * A smart-account step (prepare, register, renew, reverse record), under
   * the pre-prompt guard (phase 27 item 2): from the tap until the handler
   * returns the Approve button is disabled and a second tap starts nothing;
   * the busy line shows while the bundler check ('bundler') and then the
   * pre-flight and spending checks ('final') run, before the device prompt.
   */
  const aaApproveGuarded = async (step: PrePromptStep) => {
    if (!job || !aaQuote || !bundle || !url) return;
    const q = aaQuote;
    const outcome = await sendFromSmartAccount(
      { job, aaQuote: q, bundle, url, owner: address, caip2, chainId: EVM_CHAIN_ID, usdcAddress: HANDLE_USDC.address },
      { ...authorizeEffects, checkAaQuoteBeforeApproval, afterDeviceApproval, signWith, sendAa, waitForAaReceipt },
      step,
      (p) => go(AFTER.smartSend[p.kind]),
    );
    switch (outcome.kind) {
      case 'floor-rose':
        smartFailed(outcome.error, q);
        return;
      case 'included': {
        const { txHash, userOpHash } = outcome;
        try {
          await afterStep(job, { txid: txHash, explorerUrl: evmChain.explorerTxBase ? `${evmChain.explorerTxBase}${txHash}` : null, userOpHash });
        } catch (e) {
          smartFailed(e, q);
        }
        return;
      }
      case 'reverted':
        backToMain(t('handle.tx.reverted', { hash: outcome.hash }));
        return;
      case 'failed':
        smartFailed(outcome.error, q);
        return;
      default:
        notAuthorized(outcome);
    }
  };

  // ------------------------------------------------------------ the form and the card
  const onCheck = async () => {
    setFormError(null);
    const check = checkHandleLabel(labelText);
    if (!check.ok) {
      setFormError(check.text);
      return;
    }
    const owner = ownerKind === 'smart' ? shownSmartAddress : address;
    if (!owner) {
      setFormError(t('handle.owner.smartUnavailable'));
      return;
    }
    // While the registrar is read the main view is replaced by a spinner (so
    // nothing else on it can be tapped meanwhile); a refusal brings the main
    // view back scrolled to the answer (finding 2), and the review opens as
    // its own screen at its top.
    const owners: { address: string; kind: HandleOwnerKind }[] = [{ address, kind: 'regular' }];
    if (shownSmartAddress) owners.push({ address: shownSmartAddress, kind: 'smart' });
    const outcome = await checkName(
      { label: check.label, owner, ownerLabel: ownerLabelOf(owner, ownerKind), owners },
      { currentEndpoint, transportFor: simulationTransport, quoteHandle, readOwnedHandle },
      (p) => go(AFTER.check[p.kind]),
    );
    switch (outcome.kind) {
      case 'quoted':
        setQuoted(outcome.quoted);
        go(AFTER.check.quoted);
        return;
      case 'owned': {
        // Phase 26 item 1: a name that is not available may be one this
        // wallet already holds; then it joins "Your names", where it can be renewed.
        const mine = outcome.owned;
        setKnownLabels((l) => (l.includes(mine.label) ? l : [...l, mine.label]));
        pendingAnchor.current = { anchor: 'answer', until: null };
        setFormError(t('handle.renew.typedOwned', { name: mine.name }));
        go(AFTER.check.owned);
        return;
      }
      case 'refused':
        pendingAnchor.current = { anchor: 'answer', until: null };
        setFormError(describeHandleError(outcome.error, check.name));
        go(AFTER.check.refused);
        return;
    }
  };

  const onPrepare = async () => {
    if (!quoted) return;
    // The record (with the secret) is stored BEFORE anything is sent.
    const stored = await storeRegistration({ quoted, signer: address, ownerKind }, { newHandlePlan, saveRecord: (r) => savePendingHandle(AsyncStorage, r) });
    if (stored.kind === 'failed') {
      backToMain(describeHandleError(stored.error, quoted.quote.name));
      return;
    }
    try {
      const rec = stored.record;
      setQuoted(null);
      setLabelText('');
      reload();
      const next = jobFor(rec, { kind: 'prepare', next: 0, done: 0 });
      if (next) await openJob(next);
    } catch (e) {
      backToMain(describeHandleError(e, quoted.quote.name));
    }
  };

  const onRegisterOrContinue = async () => {
    if (!record || !url) return;
    setNotice(null);
    const outcome = await nextStepOf({ record, url }, { transportFor: simulationTransport, readHandleProgress, preflightRegister });
    switch (outcome.kind) {
      case 'recheck':
        backToMain(t('handle.card.recheck'));
        return;
      case 'refused': {
        const pre = outcome.preflight;
        backToMain(pre.kind === 'failed' ? t('handle.preflight.failed', { reason: pre.reason }) : pre.kind === 'taken' ? t('handle.card.taken', { name: record.name }) : t('handle.card.expired', { name: record.name }));
        return;
      }
      case 'failed':
        backToMain(describeHandleError(outcome.error, record.name));
        return;
      case 'progress':
        try {
          const next = jobFor(record, outcome.progress);
          // The pre-flight above passed for a register job (both owners: it is an
          // eth_call of register() from record.owner, the smart account's own
          // address for a smart owner); the review says so (finding 7).
          if (next) await openJob(next.kind === 'register' ? { ...next, preflightOk: true } : next);
          else backToMain(null);
        } catch (e) {
          backToMain(describeHandleError(e, record.name));
        }
        return;
    }
  };

  const onForget = () => {
    if (!record) return;
    present(t('handle.forget.title'), t('handle.forget.body', { name: record.name, amount: formatUsdc(BigInt(record.total)) }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('handle.forget.confirm'),
        style: 'destructive',
        onPress: () => {
          void forgetPendingHandle(AsyncStorage, record.signer).then(
            () => backToMain(null),
            (e) => backToMain(describeHandleError(e)),
          );
        },
      },
    ]);
  };

  const onReset = () => {
    present(t('handle.button.reset'), t('handle.store.reset.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.reset'), style: 'destructive', onPress: () => void resetPendingHandles(AsyncStorage).then(() => backToMain(null), () => backToMain(null)) },
    ]);
  };

  const onRevoke = (owner: string, kind: HandleOwnerKind) => {
    void openJob({
      kind: 'revoke', path: kind === 'smart' ? 'aa' : 'eoa', calls: [revokeRegistrarApprovalCall()],
      lines: [t('handle.revoke.note', { who: owner })], position: null, title: handlePromptTitle('revoke', { name: '' }),
      record: null, prepareIndex: null, name: '', revokeOwner: owner,
    });
  };

  const subPlan = async (): Promise<EnsSubnamePlan | null> => {
    setSubError(null);
    const sub = checkHandleSubLabel(subLabel);
    if (!sub.ok) {
      setSubError(sub.text);
      return null;
    }
    if (!parentName || !shownSmartAddress || !url) {
      setSubError(t('handle.sub.unavailable'));
      return null;
    }
    try {
      return await planHandleSubname(simulationTransport(url), {
        parentLabel: parentName.slice(0, -'.eth'.length),
        subLabel: sub.label,
        owner: address,
        target: shownSmartAddress,
      });
    } catch (e) {
      setSubError(describeHandleError(e, parentName));
      return null;
    }
  };
  const onAddSubname = async () => {
    const plan = await subPlan();
    if (!plan || !shownSmartAddress) return;
    await openJob({
      kind: 'subname', path: 'eoa', calls: plan.step.calls,
      lines: [t('handle.sub.callLine', { sub: plan.name, target: shownSmartAddress, resolver: plan.step.calls[0]!.to })],
      position: null, title: handlePromptTitle('subname', { name: plan.name }), record: null, prepareIndex: null, name: plan.name,
    });
  };
  const onTargetReverse = async () => {
    const plan = await subPlan();
    if (!plan || !plan.targetReverseCall || !shownSmartAddress) return;
    await openJob({
      kind: 'targetReverse', path: 'aa', calls: [plan.targetReverseCall],
      lines: [t('handle.call.setName', { name: plan.name, owner: shownSmartAddress, reverse: ENS_V2_SEPOLIA.v1ReverseRegistrar })],
      position: null, title: handlePromptTitle('targetReverse', { name: plan.name }), record: null, prepareIndex: null, name: plan.name,
    });
  };

  return {
    backToMain,
    ownerLabelOf,
    onEoaApprove,
    aaApproveGuarded,
    onCheck,
    onPrepare,
    onRegisterOrContinue,
    onForget,
    onReset,
    onRevoke,
    onAddSubname,
    onTargetReverse,
    onRenewReview,
    onRenewContinue,
  };
}

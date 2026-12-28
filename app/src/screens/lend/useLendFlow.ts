import { useRef, useState } from 'react';
import { httpTransport as evmHttpTransport, readLendingPosition, type JsonRpcTransport, type LendingDeployment } from '@shiba-wallet/chains-evm';
import { t, tx, translateIn } from '../../i18n/index';
import { callWithFailover, getEndpoint, reportEndpointFailure, type NetworkEndpoint, type UsableEndpoint } from '../../config/networks';
import { sanitizeEndpointMessage } from '../../config/endpoint-probe';
import { spendingGateForQuote } from '../../components/SpendingPolicyViews';
import { afterDeviceApproval, type PrePromptStep } from '../../wallet/pre-prompt-guard';
import { requireLocalAuth } from '../../wallet/biometric';
import { parseUnits } from '../../wallet/balances';
import { EVM_CHAIN_ID, QUOTE_ENDPOINT_CHANGED_TITLE, quoteEndpointChange, sendEvm, type EvmSendQuote, type SendResult } from '../../wallet/send';
import { waitForAllowance } from '../../wallet/swap';
import { checkAaQuoteBeforeApproval, describeAaError, resolveAaSender, sendAa, waitForAaReceipt, type AaClientBundle, type AaSendQuote } from '../../wallet/aa';
import {
  LendingRefusal,
  describeLendingError,
  formatLending,
  lendingActionTitle,
  lendingOutcomeLines,
  lendingSimulationText,
  planLending,
  prepareLendingAa,
  prepareLendingSend,
  receiptLogsOf,
  waitForTransactionReceipt,
  type LendingAction,
  type LendingPlan,
} from '../../wallet/lending';
import {
  LEND_PHASE_AFTER,
  approveExactly,
  quoteRegular,
  reviewLending,
  sendFromAccount,
  sendFromSmartAccount,
  type Choice,
  type LendPhase,
  type LendSource,
  type SignWith,
} from './lend-flow';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The Lend screen's flow state, kept with React: the phase, the messages the
 * views show, the plan and quotes being reviewed, the results and what the
 * receipt says happened. The steps that change it are bound by
 * bindLendActions below; the views read it, and read what a review shows from
 * one object, `review`.
 */
export function useLendFlow() {
  const [phase, setPhase] = useState<LendPhase>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [plan, setPlan] = useState<LendingPlan | null>(null);
  const [eoaQuote, setEoaQuote] = useState<EvmSendQuote | null>(null);
  const [quotedUrl, setQuotedUrl] = useState<string | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);
  const [sentNetwork, setSentNetwork] = useState<string | null>(null);
  const [approveTxid, setApproveTxid] = useState<string | null>(null);
  // What the receipt says happened (lendingOutcomeLines), once it is read.
  const [outcome, setOutcome] = useState<{ state: 'waiting' | 'done' | 'timeout'; lines: string[] }>({ state: 'waiting', lines: [] });
  const preparedFrom = useRef<string | null>(null);
  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  const [aaResult, setAaResult] = useState<{
    userOpHash: string;
    receiptState: 'pending' | 'found' | 'timeout';
    success: boolean | null;
    txHash: string | null;
  } | null>(null);

  /**
   * What a review shows, as one object: the plan (the action, the amount, the
   * calls, the reserve as read and the USDC approval), the quote of the
   * regular account or of the smart account (the fee, the simulation, the
   * calls), the endpoint the regular quote was prepared through (the previews
   * and the risk warnings read through it), and the notice of a quote made
   * again.
   */
  const review = { plan, eoaQuote, aaQuote, quotedUrl, notice };

  return {
    phase,
    setPhase,
    formError,
    setFormError,
    setNotice,
    setPlan,
    setEoaQuote,
    setQuotedUrl,
    result,
    setResult,
    sentNetwork,
    setSentNetwork,
    approveTxid,
    setApproveTxid,
    outcome,
    setOutcome,
    preparedFrom,
    setAaQuote,
    aaResult,
    setAaResult,
    review,
  };
}

export type LendFlowState = ReturnType<typeof useLendFlow>;

/** What the screen hands the steps: its form, the active network and account, the paying account, and its presenter. */
export interface LendScreenContext {
  account: { address: string };
  evmChain: { caip2: string; explorerTxBase?: string };
  /** The network's coin as the screen names it (evmChain.displaySymbol). */
  symbol: string;
  /** The node URL the screen shows and the smart-account session was built from. */
  url: string | null;
  /** The account that pays: the smart account when its switch is on and it is offered, else the regular account. */
  source: LendSource;
  /** The smart-account session of this render, and the node URL it was built from (null when there is none). */
  aa: { bundle: AaClientBundle | null; url: string | null };
  /** The smart account's kind and whether it is set up for this network, as the screen read them. */
  aaType: AaClientBundle['accountType'] | null;
  aaConfigured: boolean;
  /** The lending market the screen offers. */
  deployment: LendingDeployment;
  choice: Choice;
  amountText: string;
  withdrawAll: boolean;
  setEndpoint: (endpoint: NetworkEndpoint | null) => void;
  signWith: SignWith;
  /** Every message the flow presents (an alert on the device) goes through this one function. */
  present: (title: string, detail: string) => void;
}

/**
 * The screen's handlers for one render: each runs a step of lend-flow.ts with
 * the real effects and maps its outcome to the phase that follows
 * (LEND_PHASE_AFTER) and to the message, notice or form error the screen has
 * always shown for it. Like the handlers it replaces, it is made again on
 * every render, so a handler reads the state of the render it was pressed in.
 */
export function bindLendActions(flow: LendFlowState, ctx: LendScreenContext) {
  const {
    setPhase,
    setFormError,
    setNotice,
    setPlan,
    setEoaQuote,
    setQuotedUrl,
    setResult,
    setSentNetwork,
    setApproveTxid,
    setOutcome,
    preparedFrom,
    setAaQuote,
    setAaResult,
    review,
  } = flow;
  const { plan, eoaQuote, aaQuote, quotedUrl } = review;
  const { account, evmChain, symbol, url, source, aa, aaType, aaConfigured, deployment, choice, amountText, withdrawAll, setEndpoint, signWith, present } = ctx;
  const caip2 = evmChain.caip2;
  const asset = deployment.asset;
  const AFTER = LEND_PHASE_AFTER;
  /** Moves to the phase an outcome leads to; null keeps the phase. */
  const go = (next: LendPhase | null) => {
    if (next !== null) setPhase(next);
  };

  /**
   * The node endpoint to prepare through, resolved NOW (failover elsewhere or
   * a Settings change may have moved it since this screen opened). The screen
   * follows it.
   */
  const currentEndpoint = async (): Promise<UsableEndpoint> => {
    const fresh = await getEndpoint(EVM_CHAIN_ID);
    if (!fresh || fresh.url === null) {
      setEndpoint(fresh ?? null);
      throw new Error(t('lend.refusal.noEndpoint'));
    }
    if (fresh.network.chainId !== caip2) throw new Error(t('lend.refusal.networkChanged'));
    if (fresh.url !== url) setEndpoint(fresh);
    return { ...fresh, url: fresh.url };
  };

  /** Prepares through `start` with the shared failover rule; the screen follows a switch. */
  const prepareVia = async <T,>(start: UsableEndpoint, operation: (ep: UsableEndpoint) => Promise<T>): Promise<{ value: T; url: string }> => {
    const outcome = await callWithFailover(start, operation);
    if (outcome.switched) setEndpoint(outcome.endpoint);
    return { value: outcome.value, url: outcome.endpoint.url };
  };

  /** Quote pinning before any signature: null when `pinned` is still the URL the wallet would use, else the refusal. */
  const pinnedEndpointProblem = async (pinned: string): Promise<string | null> => {
    let now: string | null = null;
    try {
      now = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
    } catch {
      now = null;
    }
    return quoteEndpointChange(pinned, now);
  };

  /** Each allowance poll asks the endpoint the wallet would use right now. */
  const allowancePollUrl = async (): Promise<string> => {
    const ep = await getEndpoint(EVM_CHAIN_ID);
    if (!ep || ep.url === null || ep.network.chainId !== caip2) throw new Error(t('lend.refusal.noEndpoint'));
    return ep.url;
  };

  const showError = (e: unknown) => {
    const { title, detail } = describeLendingError(e, symbol);
    present(title, detail);
  };

  const backToForm = (message: string, next: LendPhase = AFTER.back) => {
    setFormError(message);
    setPlan(null);
    setEoaQuote(null);
    setAaQuote(null);
    setPhase(next);
  };

  const errorLine = (e: unknown) => {
    const { title, detail } = describeLendingError(e, symbol);
    const clean = sanitizeEndpointMessage(detail) || detail;
    return title === t('lend.error.notQuoted') ? detail : `${title}\n${clean}`;
  };

  /** Plans and quotes the next regular-account step (the exact approve, or the main call), and keeps them for the review. */
  const quoteEoa = async (action: LendingAction): Promise<'approve' | 'main'> => {
    const quoted = await quoteRegular(
      { owner: account.address, caip2, action },
      {
        currentEndpoint,
        prepareVia,
        transportFor: evmHttpTransport,
        planLending,
        prepareLendingSend,
      },
    );
    preparedFrom.current = account.address;
    setQuotedUrl(quoted.url);
    setPlan(quoted.plan);
    setEoaQuote(quoted.quote);
    return quoted.step;
  };

  const onReview = async () => {
    setFormError(null);
    setNotice(null);
    let action: LendingAction;
    if (choice === 'withdraw' && withdrawAll) {
      action = { kind: 'withdraw', amount: 'all' };
    } else {
      let amount = 0n;
      try {
        amount = parseUnits(amountText, asset.decimals);
      } catch (e) {
        setFormError(errorText(e));
        go(AFTER.review['invalid-amount']);
        return;
      }
      action = choice === 'supply' ? { kind: 'supply', amount } : { kind: 'withdraw', amount };
    }
    const outcome = await reviewLending(
      { source, owner: account.address, caip2, action, accountType: aaType, configured: aaConfigured },
      {
        bundle: () => aa.bundle,
        resolveAaSender,
        planLending,
        markPreparedFrom: (address) => {
          preparedFrom.current = address;
        },
        prepareLendingAa,
        quoteEoa,
      },
      (p) => {
        if (p.kind === 'preparing') go(AFTER.review.preparing);
      },
    );
    switch (outcome.kind) {
      case 'smart-ready':
        setPlan(outcome.plan);
        setAaQuote(outcome.aaQuote);
        go(AFTER.review['smart-ready']);
        return;
      case 'no-session':
        // The session this render had is gone: said as the refusal it is.
        backToForm(errorLine(new LendingRefusal(t('lend.smart.expired'))), AFTER.review['no-session']);
        return;
      case 'smart-failed': {
        const e = outcome.error;
        const described = e instanceof LendingRefusal || !aaType ? null : describeAaError(e, { accountType: aaType, deployed: null });
        backToForm(described ? `${described.title}\n${described.detail}` : errorLine(e), AFTER.review['smart-failed']);
        return;
      }
      case 'approval-ready':
        go(AFTER.review['approval-ready']);
        return;
      case 'main-ready':
        go(AFTER.review['main-ready']);
        return;
      case 'failed':
        backToForm(errorLine(outcome.error), AFTER.review.failed);
        return;
    }
  };

  /** Reads what the receipt recorded and the position after it (the success view's lines). */
  const readOutcome = async (p: LendingPlan, readLogs: () => Promise<unknown>, positionNode: () => JsonRpcTransport) => {
    setOutcome({ state: 'waiting', lines: [] });
    const receipt = await readLogs();
    if (receipt === null) {
      setOutcome({ state: 'timeout', lines: [] });
      return;
    }
    let after: bigint | null = null;
    try {
      after = (await readLendingPosition(positionNode(), p.deployment, p.holder)).supplied;
    } catch {
      after = null;
    }
    setOutcome({ state: 'done', lines: lendingOutcomeLines(receiptLogsOf(receipt), p, after) });
  };

  /** Step 1 of 2 on the regular account: the exact approval. */
  const onApprove = async () => {
    if (!quotedUrl || !eoaQuote || !plan?.approval) return;
    const approval = plan.approval;
    const outcome = await approveExactly(
      {
        eoaQuote,
        approval,
        action: plan.action,
        quotedUrl,
        owner: account.address,
        chainId: EVM_CHAIN_ID,
        explorerTxBase: evmChain.explorerTxBase,
        preparedFrom: () => preparedFrom.current,
      },
      {
        endpointProblem: pinnedEndpointProblem,
        requireLocalAuth: () =>
          requireLocalAuth(
            translateIn('en', 'lend.prompt.approve', { amount: formatLending(approval.amount, deployment), symbol: approval.symbol }),
          ),
        signWith,
        sendEvm,
        waitForAllowance,
        allowancePollUrl,
        onPollError: (_error, pollUrl) => {
          if (pollUrl) reportEndpointFailure(caip2, pollUrl);
        },
        quoteEoa,
      },
      (p) => {
        if (p.kind === 'signing') go(AFTER.approve.signing);
        else if (p.kind === 'broadcast') setApproveTxid(p.txid);
      },
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm(t('lend.reviewAgain'), AFTER.approve['endpoint-changed']);
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('staking.preflightFailed', { reason: lendingSimulationText(outcome.reason) }));
        go(AFTER.approve['simulation-failed']);
        return;
      case 'not-approved':
        present(tx('Not approved'), outcome.message);
        go(AFTER.approve['not-approved']);
        return;
      case 'not-confirmed':
        backToForm(t('lend.approve.notTaken', { hash: outcome.txid }), AFTER.approve['not-confirmed']);
        return;
      case 'not-in-place':
        // The approval has not taken effect for the quote made again: said as the refusal it is.
        showError(new LendingRefusal(t('lend.approve.notInPlace')));
        go(AFTER.approve['not-in-place']);
        return;
      case 'main-ready':
        setNotice(t('lend.approve.notice'));
        go(AFTER.approve['main-ready']);
        return;
      case 'failed':
        showError(outcome.error);
        go(AFTER.approve.failed);
        return;
    }
  };

  /** The main call (supply or withdraw) on the regular account. */
  const onSend = async () => {
    if (!quotedUrl || !eoaQuote || !plan) return;
    const sendUrl = quotedUrl;
    const outcome = await sendFromAccount(
      {
        eoaQuote,
        plan,
        quotedUrl: sendUrl,
        owner: account.address,
        caip2,
        chainId: EVM_CHAIN_ID,
        explorerTxBase: evmChain.explorerTxBase,
        preparedFrom: () => preparedFrom.current,
      },
      {
        endpointProblem: pinnedEndpointProblem,
        spendingGateForQuote,
        requireLocalAuth: () => requireLocalAuth(lendingActionTitle(plan)),
        signWith,
        sendEvm,
      },
      (p) => {
        if (p.kind === 'signing') go(AFTER.send.signing);
      },
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm(t('lend.reviewAgain'), AFTER.send['endpoint-changed']);
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('staking.preflightFailed', { reason: lendingSimulationText(outcome.reason) }));
        go(AFTER.send['simulation-failed']);
        return;
      case 'over-limit':
        // The spending-limit check has already said why.
        go(AFTER.send['over-limit']);
        return;
      case 'not-approved':
        present(tx('Not sent'), outcome.message);
        go(AFTER.send['not-approved']);
        return;
      case 'sent': {
        const sent = outcome.result;
        setSentNetwork(caip2);
        setResult(sent);
        go(AFTER.send.sent);
        const node = evmHttpTransport(sendUrl);
        void readOutcome(plan, () => waitForTransactionReceipt(node, sent.txid), () => node);
        return;
      }
      case 'failed':
        showError(outcome.error);
        go(AFTER.send.failed);
        return;
    }
  };

  /**
   * The whole plan as one smart-account operation. The screen runs it under
   * the pre-prompt guard (phase 27 item 2): from the tap until the handler
   * returns the Approve button is disabled and a second tap starts nothing;
   * the busy line shows while the bundler check ('bundler') and the checks
   * after it ('final') run, before the device prompt.
   */
  const aaSendGuarded = async (step: PrePromptStep) => {
    const bundle = aa.bundle;
    if (!aaQuote || !plan || !bundle) return;
    const outcome = await sendFromSmartAccount(
      {
        bundle,
        bundleUrl: aa.url,
        aaQuote,
        plan,
        owner: account.address,
        nodeUrl: url,
        caip2,
        chainId: EVM_CHAIN_ID,
        preparedFrom: () => preparedFrom.current,
      },
      {
        endpointProblem: pinnedEndpointProblem,
        checkAaQuoteBeforeApproval,
        spendingGateForQuote,
        requireLocalAuth: () => requireLocalAuth(`${lendingActionTitle(plan)} from your smart account`),
        afterDeviceApproval,
        signWith,
        sendAa,
      },
      step,
      (p) => {
        if (p.kind === 'signing') go(AFTER.smartSend.signing);
      },
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm(t('lend.reviewAgain'), AFTER.smartSend['endpoint-changed']);
        return;
      case 'floor-rose': {
        const e = outcome.error;
        const d = describeAaError(e, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ?? describeLendingError(e, symbol);
        present(d.title, d.detail);
        backToForm(t('lend.reviewAgain'), AFTER.smartSend['floor-rose']);
        return;
      }
      case 'over-limit':
        // The spending-limit check has already said why.
        go(AFTER.smartSend['over-limit']);
        return;
      case 'not-approved':
        present(tx('Not sent'), outcome.message);
        go(AFTER.smartSend['not-approved']);
        return;
      case 'submitted': {
        const { userOpHash } = outcome;
        setSentNetwork(caip2);
        setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
        go(AFTER.smartSend.submitted);
        void readOutcome(
          plan,
          async () => {
            try {
              const { raw, summary } = await waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 });
              setAaResult((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'found', success: summary.success, txHash: summary.txHash } : prev));
              return raw;
            } catch {
              setAaResult((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'timeout' } : prev));
              return null;
            }
          },
          () => bundle.node,
        );
        return;
      }
      case 'failed': {
        const e = outcome.error;
        const d = describeAaError(e, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ?? describeLendingError(e, symbol);
        present(d.title, d.detail);
        // A smart-account quote is used once (aa.ts claimQuoteForSubmission).
        backToForm(t('lend.reviewAgain'), AFTER.smartSend.failed);
        return;
      }
    }
  };

  return { onReview, onApprove, onSend, aaSendGuarded, backToForm };
}

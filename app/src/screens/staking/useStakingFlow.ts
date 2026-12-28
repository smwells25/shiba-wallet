import { useRef, useState } from 'react';
import { formatAssetId } from '@shiba-wallet/core';
import { httpTransport as evmHttpTransport } from '@shiba-wallet/chains-evm';
import { t, tx } from '../../i18n/index';
import { callWithFailover, getEndpoint, reportEndpointFailure, type NetworkEndpoint, type UsableEndpoint } from '../../config/networks';
import { sanitizeEndpointMessage } from '../../config/endpoint-probe';
import { spendingGateForQuote } from '../../components/SpendingPolicyViews';
import { afterDeviceApproval, type PrePromptStep } from '../../wallet/pre-prompt-guard';
import { requireLocalAuth } from '../../wallet/biometric';
import { parseUnits } from '../../wallet/balances';
import { addToken, knownStakingTokensForChain, listTokens } from '../../wallet/tokens';
import {
  EVM_CHAIN_ID,
  QUOTE_ENDPOINT_CHANGED_TITLE,
  describeSendError,
  quoteEndpointChange,
  sendEvm,
  type EvmSendQuote,
  type SendResult,
} from '../../wallet/send';
import { waitForAllowance } from '../../wallet/swap';
import {
  checkAaQuoteBeforeApproval,
  describeAaError,
  resolveAaSender,
  sendAa,
  waitForAaReceipt,
  type AaClientBundle,
  type AaSendQuote,
} from '../../wallet/aa';
import {
  StakingRefusal,
  planStakingAction,
  prepareStakingAa,
  prepareStakingSend,
  stakingActionLabel,
  type StakingAction,
  type StakingPlan,
} from '../../wallet/staking';
import { exact18 } from '../StakingViews';
import {
  STAKING_PHASE_AFTER,
  actionFor,
  approveExactly,
  quoteRegular,
  reviewStaking,
  stakeFromAccount,
  stakeFromSmartAccount,
  type Choice,
  type SignWith,
  type StakingPhase,
  type StakingSource,
} from './staking-flow';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A refusal is shown as its own sentence; anything else in the send screens'
 * wording, with the network's own coin name (`symbol`: evmChain.displaySymbol,
 * "test ETH" on a test network — the 2026-10-11 re-check found "Not enough
 * ETH to cover this amount plus the network fee." on Sepolia).
 */
function describeStakingError(e: unknown, symbol: string): string {
  if (e instanceof StakingRefusal || (e as { name?: unknown } | null)?.name === 'FeatureNotAllowedError') return errorText(e);
  const { title, detail } = describeSendError(e, symbol, symbol);
  const clean = sanitizeEndpointMessage(detail);
  return clean === '' ? title : `${title}\n${clean}`;
}

/**
 * After a successful stake, wrap or unwrap, make sure the token the user now
 * holds is on the tracked list for this chain, so Home shows it. Known
 * staking tokens are deliberately not default-tracked (tokens.ts); tracking
 * one here is the cheap path the notes slice suggested. Duplicates and any
 * store error are ignored: the stake itself has already succeeded.
 */
async function trackReceivedStakingToken(chainCaip2: string, action: StakingAction): Promise<void> {
  const symbol =
    action.kind === 'stake' && action.protocol === 'lido' ? action.receive
    : action.kind === 'stake' && action.protocol === 'rocket-pool' ? 'rETH'
    : action.kind === 'wrap' ? 'wstETH'
    : action.kind === 'unwrap' ? 'stETH'
    : null;
  if (!symbol) return;
  const known = knownStakingTokensForChain(chainCaip2).find((t) => t.symbol === symbol);
  if (!known) return;
  try {
    // Only the asset fields: the stored list has a strict parser.
    await addToken({ kind: 'fungible', assetId: known.assetId, symbol: known.symbol, name: known.name, decimals: known.decimals });
  } catch {
    // already tracked, or the store refused: nothing to do
  }
}

/**
 * Whether stETH is on this chain's tracked token list now (Home lists only
 * tracked tokens), for the success note; null when the list cannot be read.
 */
async function isStethTracked(chainCaip2: string): Promise<boolean | null> {
  const steth = knownStakingTokensForChain(chainCaip2).find((t) => t.symbol === 'stETH');
  if (!steth) return false;
  try {
    const id = formatAssetId(steth.assetId).toLowerCase();
    return (await listTokens(chainCaip2)).some((t) => formatAssetId(t.assetId).toLowerCase() === id);
  } catch {
    return null;
  }
}

/**
 * The Staking screen's flow state, kept with React: the phase, the messages
 * the views show, the plan and quotes being reviewed and the results. The
 * steps that change it are bound by bindStakingActions below; the views read
 * it, and read what a review shows from one object, `review`.
 */
export function useStakingFlow() {
  const [phase, setPhase] = useState<StakingPhase>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [plan, setPlan] = useState<StakingPlan | null>(null);
  const [eoaQuote, setEoaQuote] = useState<EvmSendQuote | null>(null);
  const [quotedUrl, setQuotedUrl] = useState<string | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);
  // The network the transaction went out on, captured when it was sent, so
  // the private note is filed under that network even if the mode changes
  // while the success view is open (as on the Send and Swap screens).
  const [sentNetwork, setSentNetwork] = useState<string | null>(null);
  const [approveTxid, setApproveTxid] = useState<string | null>(null);
  // After a send whose plan involves stETH: is stETH tracked now (so Home
  // lists it)? null until known or when the list could not be read.
  const [stethTracked, setStethTracked] = useState<boolean | null>(null);
  // The EOA the quote was prepared for; signWith signs only for exactly it.
  const preparedFrom = useRef<string | null>(null);
  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  const [aaResult, setAaResult] = useState<{
    userOpHash: string;
    receiptState: 'pending' | 'found' | 'timeout';
    success: boolean | null;
    txHash: string | null;
  } | null>(null);

  /**
   * What a review shows, as one object: the plan (what leaves, what arrives,
   * the contract, its notes and the token approval), the quote of the regular
   * account or of the smart account (the fee, the simulation, the calls), the
   * endpoint the regular quote was prepared through (the previews and the risk
   * warnings read through it), and the notice of a quote made again.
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
    stethTracked,
    setStethTracked,
    preparedFrom,
    setAaQuote,
    aaResult,
    setAaResult,
    review,
  };
}

export type StakingFlowState = ReturnType<typeof useStakingFlow>;

/** What the screen hands the steps: its form, the active network and account, the paying account, and its presenter. */
export interface StakingScreenContext {
  account: { address: string };
  evmChain: { caip2: string; explorerTxBase?: string };
  /** The network's coin as the screen names it (evmChain.displaySymbol). */
  symbol: string;
  /** The node URL the screen shows and the smart-account session was built from. */
  url: string | null;
  /** The account that pays: the smart account when its switch is on and it is offered, else the regular account. */
  source: StakingSource;
  /** The smart-account session of this render, and the node URL it was built from (null when there is none). */
  aa: { bundle: AaClientBundle | null; url: string | null };
  aaType: AaClientBundle['accountType'] | null;
  choice: Choice;
  amountText: string;
  setEndpoint: (endpoint: NetworkEndpoint | null) => void;
  signWith: SignWith;
  /** Every message the flow presents (an alert on the device) goes through this one function. */
  present: (title: string, detail: string) => void;
}

/**
 * The screen's handlers for one render: each runs a step of staking-flow.ts
 * with the real effects and maps its outcome to the phase that follows
 * (STAKING_PHASE_AFTER) and to the message, notice or form error the screen
 * has always shown for it. Like the handlers it replaces, it is made again on
 * every render, so a handler reads the state of the render it was pressed in.
 */
export function bindStakingActions(flow: StakingFlowState, ctx: StakingScreenContext) {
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
    setStethTracked,
    preparedFrom,
    setAaQuote,
    setAaResult,
    review,
  } = flow;
  const { plan, eoaQuote, aaQuote, quotedUrl } = review;
  const { account, evmChain, symbol, url, source, aa, aaType, choice, amountText, setEndpoint, signWith, present } = ctx;
  const caip2 = evmChain.caip2;
  const AFTER = STAKING_PHASE_AFTER;
  /** Moves to the phase an outcome leads to; null keeps the phase. */
  const go = (next: StakingPhase | null) => {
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
      throw new Error('No Ethereum endpoint is configured. Set one in Settings → Network endpoints.');
    }
    if (fresh.network.chainId !== caip2) throw new Error('The network changed while this screen was open. Start again.');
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
    let current: string | null = null;
    try {
      current = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
    } catch {
      current = null;
    }
    return quoteEndpointChange(pinned, current);
  };

  /** Each allowance poll asks the endpoint the wallet would use right now. */
  const allowancePollUrl = async (): Promise<string> => {
    const ep = await getEndpoint(EVM_CHAIN_ID);
    if (!ep || ep.url === null || ep.network.chainId !== caip2) throw new Error('No usable endpoint for this network right now.');
    return ep.url;
  };

  const backToForm = (message: string, next: StakingPhase = AFTER.back) => {
    setFormError(message);
    setPlan(null);
    setEoaQuote(null);
    setAaQuote(null);
    setPhase(next);
  };

  /** Plans and quotes the main call (or its approval) on the regular account, and keeps them for the review. */
  const quoteEoa = async (action: StakingAction): Promise<'approve' | 'main'> => {
    const quoted = await quoteRegular(
      { owner: account.address, caip2, symbol, action },
      {
        currentEndpoint,
        prepareVia,
        transportFor: evmHttpTransport,
        planStakingAction,
        prepareStakingSend,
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
    let amount = 0n;
    if (choice !== 'claim') {
      try {
        amount = parseUnits(amountText, 18);
        if (amount <= 0n) throw new Error('Enter an amount greater than zero.');
      } catch (e) {
        setFormError(errorText(e));
        go(AFTER.review['invalid-amount']);
        return;
      }
    }
    const outcome = await reviewStaking(
      { source, owner: account.address, caip2, symbol, action: actionFor(choice, amount) },
      {
        bundle: () => aa.bundle,
        resolveAaSender,
        planStakingAction,
        markPreparedFrom: (address) => {
          preparedFrom.current = address;
        },
        prepareStakingAa,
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
      case 'smart-failed': {
        const e = outcome.error;
        const described = e instanceof StakingRefusal || !aaType ? null : describeAaError(e, { accountType: aaType, deployed: null });
        backToForm(described ? `${described.title}\n${described.detail}` : describeStakingError(e, symbol), AFTER.review['smart-failed']);
        return;
      }
      case 'approval-ready':
        go(AFTER.review['approval-ready']);
        return;
      case 'stake-ready':
        go(AFTER.review['stake-ready']);
        return;
      case 'failed': {
        const e = outcome.error;
        backToForm(describeStakingError(e, symbol), AFTER.review.failed);
        return;
      }
    }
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
        requireLocalAuth: () => requireLocalAuth(t('prompt.staking.approve', { amount: exact18(approval.amount), symbol: approval.symbol, contract: plan.contractLabel })),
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
        backToForm('Please review again.', AFTER.approve['endpoint-changed']);
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('staking.preflightFailed', { reason: outcome.reason }));
        go(AFTER.approve['simulation-failed']);
        return;
      case 'not-approved':
        present(tx('Not approved'), outcome.message);
        go(AFTER.approve['not-approved']);
        return;
      case 'not-confirmed':
        backToForm(
          `The approval was broadcast (transaction ${outcome.txid}) but has not taken effect yet. Nothing further was sent. ` +
            'Wait for it to confirm, then start again: the approval will already be in place.',
          AFTER.approve['not-confirmed'],
        );
        return;
      case 'stake-ready':
        setNotice(tx('Approval confirmed. The action was quoted again after the approval; these are the final numbers.'));
        go(AFTER.approve['stake-ready']);
        return;
      case 'failed': {
        const e = outcome.error;
        const { title, detail } = describeSendError(e, symbol, symbol);
        present(title, detail);
        go(AFTER.approve.failed);
        return;
      }
    }
  };

  /** The main call on the regular account. */
  const onSend = async () => {
    if (!quotedUrl || !eoaQuote || !plan) return;
    const outcome = await stakeFromAccount(
      {
        eoaQuote,
        plan,
        quotedUrl,
        owner: account.address,
        caip2,
        chainId: EVM_CHAIN_ID,
        explorerTxBase: evmChain.explorerTxBase,
        preparedFrom: () => preparedFrom.current,
      },
      {
        endpointProblem: pinnedEndpointProblem,
        spendingGateForQuote,
        requireLocalAuth: () => requireLocalAuth(stakingActionLabel(plan.action, symbol)),
        signWith,
        sendEvm,
      },
      (p) => {
        if (p.kind === 'signing') go(AFTER.stake.signing);
      },
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm('Please review again.', AFTER.stake['endpoint-changed']);
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('staking.preflightFailed', { reason: outcome.reason }));
        go(AFTER.stake['simulation-failed']);
        return;
      case 'over-limit':
        // The spending-limit check has already said why.
        go(AFTER.stake['over-limit']);
        return;
      case 'not-approved':
        present(tx('Not sent'), outcome.message);
        go(AFTER.stake['not-approved']);
        return;
      case 'sent': {
        setSentNetwork(caip2);
        setResult(outcome.result);
        setStethTracked(null);
        go(AFTER.stake.sent);
        const chainAtSend = evmChain.caip2;
        void trackReceivedStakingToken(chainAtSend, plan.action)
          .then(() => (plan.rebasing ? isStethTracked(chainAtSend) : null))
          .then(setStethTracked);
        return;
      }
      case 'failed': {
        const e = outcome.error;
        const { title, detail } = describeSendError(e, symbol, symbol);
        present(title, detail);
        go(AFTER.stake.failed);
        return;
      }
    }
  };

  /**
   * The whole plan as one smart-account operation, run by the screen under
   * the pre-prompt guard (`step`; phase 27 item 2, as on the Lend screen):
   * from the tap until the handler returns Approve and Back are disabled and
   * a second tap starts nothing; the busy line shows while the bundler check
   * ('bundler') and then the spending checks ('final') run, before the device
   * prompt.
   */
  const onAaSend = async (step: PrePromptStep) => {
    if (!aaQuote || !plan) return;
    const outcome = await stakeFromSmartAccount(
      {
        aaQuote,
        plan,
        owner: account.address,
        nodeUrl: url,
        caip2,
        chainId: EVM_CHAIN_ID,
        preparedFrom: () => preparedFrom.current,
      },
      {
        bundle: () => aa.bundle,
        bundleUrl: () => aa.url,
        endpointProblem: pinnedEndpointProblem,
        checkAaQuoteBeforeApproval,
        spendingGateForQuote,
        requireLocalAuth: () => requireLocalAuth(t('prompt.staking.fromSmart', { action: stakingActionLabel(plan.action, symbol) })),
        afterDeviceApproval,
        signWith,
        sendAa,
      },
      step,
      (p) => {
        if (p.kind === 'signing') go(AFTER.smartStake.signing);
      },
    );
    switch (outcome.kind) {
      case 'no-session':
        go(AFTER.smartStake['no-session']);
        return;
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm('Please review again.', AFTER.smartStake['endpoint-changed']);
        return;
      case 'floor-rose': {
        const e = outcome.error;
        const d = describeAaError(e, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ?? describeSendError(e, symbol, symbol);
        present(d.title, d.detail);
        backToForm('Please review again.', AFTER.smartStake['floor-rose']);
        return;
      }
      case 'over-limit':
        // The spending-limit check has already said why.
        go(AFTER.smartStake['over-limit']);
        return;
      case 'not-approved':
        present(tx('Not sent'), outcome.message);
        go(AFTER.smartStake['not-approved']);
        return;
      case 'submitted': {
        const { userOpHash, bundle } = outcome;
        setSentNetwork(caip2);
        setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
        setStethTracked(null);
        go(AFTER.smartStake.submitted);
        void trackReceivedStakingToken(evmChain.caip2, plan.action);
        void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
          ({ summary }) =>
            setAaResult((prev) =>
              prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'found', success: summary.success, txHash: summary.txHash } : prev,
            ),
          () => setAaResult((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'timeout' } : prev)),
        );
        return;
      }
      case 'failed': {
        const e = outcome.error;
        const d = describeAaError(e, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ?? describeSendError(e, symbol, symbol);
        present(d.title, d.detail);
        // A smart-account quote is used once (aa.ts claimQuoteForSubmission).
        backToForm('Please review again.', AFTER.smartStake.failed);
        return;
      }
    }
  };

  return { onReview, onApprove, onSend, onAaSend, backToForm };
}

import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import type { SwapQuote } from '@shiba-wallet/chains-evm';
import { t, tx } from '../../i18n/index';
import {
  callWithFailover,
  getEndpoint,
  reportEndpointFailure,
  withEndpoint,
  type NetworkEndpoint,
  type UsableEndpoint,
} from '../../config/networks';
import { spendingGateForQuote } from '../../components/SpendingPolicyViews';
import { requireLocalAuth } from '../../wallet/biometric';
import { parseUnits } from '../../wallet/balances';
import {
  EVM_CHAIN_ID,
  QUOTE_ENDPOINT_CHANGED_TITLE,
  describeSendError,
  quoteEndpointChange,
  sendEvm,
  type EvmSendQuote,
  type SendResult,
} from '../../wallet/send';
import {
  assertSellBalance,
  checkAllowance,
  describeSwapFailure,
  estimateSwapFee,
  fetchSwapQuote,
  isQuoteStale,
  prepareAaSwap,
  prepareApproveSend,
  prepareSwapSend,
  waitForAllowance,
  type SwapQuoteView,
} from '../../wallet/swap';
import {
  checkAaQuoteBeforeApproval,
  describeAaError,
  sendAa,
  waitForAaReceipt,
  type AaClientBundle,
  type AaSendQuote,
} from '../../wallet/aa';
import { afterDeviceApproval, type PrePromptStep } from '../../wallet/pre-prompt-guard';
import {
  SWAP_PHASE_AFTER,
  approveAllowance,
  continueFromReview,
  requestQuote,
  swapFromAccount,
  swapFromSmartAccount,
  type SignWith,
  type SoldToken,
  type SwapAsset,
  type SwapPhase,
} from './swap-flow';

/**
 * The Swap screen's flow state, kept with React: the phase, the messages the
 * views show, the quotes being reviewed and the results. The steps that
 * change it are bound by bindSwapActions below; the views read it.
 */
export function useSwapFlow() {
  const [phase, setPhase] = useState<SwapPhase>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [quoteView, setQuoteView] = useState<SwapQuoteView | null>(null);
  const [feeInfo, setFeeInfo] = useState<{
    zeroExGas: bigint | null;
    worstCaseFee: bigint | null;
  } | null>(null);
  const [approveQuote, setApproveQuote] = useState<EvmSendQuote | null>(null);
  const [approveTxid, setApproveTxid] = useState<string | null>(null);
  const [sendQuote, setSendQuote] = useState<EvmSendQuote | null>(null);
  // The endpoint URL the current approve or swap quote was prepared
  // through; it is signed and broadcast only through this URL, and only
  // while the wallet would still use it (send.ts quoteEndpointChange).
  const [quotedUrl, setQuotedUrl] = useState<string | null>(null);
  const [overrideSimulation, setOverrideSimulation] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  // The address the approve/swap transactions were prepared for (nonce,
  // balance, simulation). signWith refuses to sign unless the active
  // account's key controls exactly this address. On the smart-account path
  // this is the OWNER EOA (the key that signs the UserOperation).
  const preparedFrom = useRef<string | null>(null);
  // The same address as state, for display on the confirm screens (a ref
  // must not be read while rendering). Both are written together by
  // markPreparedFrom; the signing path keeps reading the ref.
  const [preparedFromShown, setPreparedFromShown] = useState<string | null>(null);
  const markPreparedFrom = (address: string) => {
    preparedFrom.current = address;
    setPreparedFromShown(address);
  };

  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  // The smart-account session the screen built, and the node URL it was built
  // with (its quotes come from it, so the send is pinned to it like the EOA
  // path). The screen sets both through setSmartSession; the steps read them
  // when they run, never while rendering.
  const aaBundle = useRef<AaClientBundle | null>(null);
  const aaBundleUrl = useRef<string | null>(null);
  const setSmartSession = useCallback((bundle: AaClientBundle | null, bundleUrl: string | null) => {
    aaBundle.current = bundle;
    aaBundleUrl.current = bundleUrl;
  }, []);
  const [aaResult, setAaResult] = useState<{
    userOpHash: string;
    receiptState: 'pending' | 'found' | 'timeout';
    success: boolean | null;
    txHash: string | null;
  } | null>(null);
  // CAIP-2 id of the network the swap was sent on, captured at sending so a
  // note typed on the success view is saved for that network even if the
  // active network changes while the view is open.
  const [sentNetwork, setSentNetwork] = useState<string | null>(null);

  return {
    phase,
    setPhase,
    formError,
    setFormError,
    notice,
    setNotice,
    quoteView,
    setQuoteView,
    feeInfo,
    setFeeInfo,
    approveQuote,
    setApproveQuote,
    approveTxid,
    setApproveTxid,
    sendQuote,
    setSendQuote,
    quotedUrl,
    setQuotedUrl,
    overrideSimulation,
    setOverrideSimulation,
    result,
    setResult,
    preparedFrom,
    preparedFromShown,
    markPreparedFrom,
    aaQuote,
    setAaQuote,
    aaBundle,
    aaBundleUrl,
    setSmartSession,
    aaResult,
    setAaResult,
    sentNetwork,
    setSentNetwork,
  };
}

export type SwapFlowState = ReturnType<typeof useSwapFlow>;

/** What the screen hands the steps: its form, the active network and account, and its own state outside the flow. */
export interface SwapScreenContext {
  account: { address: string };
  evmChain: { caip2: string; chainIdDecimal: string; displaySymbol: string; explorerTxBase?: string };
  /** The node URL the screen shows and the smart-account bundle was built from. */
  url: string | null;
  /** The 0x taker and balance holder: the smart account on the smart-account path. */
  holder: string | null;
  apiKey: string;
  sellAsset: SwapAsset;
  buyAsset: SwapAsset | null;
  amountText: string;
  sellDecimals: number;
  sellSymbol: string;
  buySymbol: string;
  sellBalance: bigint | null;
  /** The reviewed quote, when the last quote request gave one. */
  quote: SwapQuote | null;
  currentSlippageBps: () => number;
  addressOf: (a: SwapAsset) => string;
  aaActive: boolean;
  aaType: AaClientBundle['accountType'] | null;
  setEndpoint: (endpoint: NetworkEndpoint | null) => void;
  signWith: SignWith;
  /** The screen's full-precision amount (the device prompts show it). */
  exact: (amount: bigint, decimals: number) => string;
}

/**
 * The screen's handlers for one render: each runs a step of swap-flow.ts with
 * the real effects and maps its outcome to the phase that follows
 * (SWAP_PHASE_AFTER) and to the alert, notice or form error the screen has
 * always shown for it. Like the handlers it replaces, it is made again on
 * every render, so a handler reads the state of the render it was pressed in.
 */
export function bindSwapActions(flow: SwapFlowState, ctx: SwapScreenContext) {
  const {
    setPhase,
    setFormError,
    setNotice,
    quoteView,
    setQuoteView,
    setFeeInfo,
    approveQuote,
    setApproveQuote,
    setApproveTxid,
    sendQuote,
    setSendQuote,
    quotedUrl,
    setQuotedUrl,
    setOverrideSimulation,
    setResult,
    preparedFrom,
    markPreparedFrom,
    aaQuote,
    setAaQuote,
    aaBundle,
    aaBundleUrl,
    setAaResult,
    setSentNetwork,
  } = flow;
  const {
    account,
    evmChain,
    url,
    holder,
    apiKey,
    sellAsset,
    buyAsset,
    amountText,
    sellDecimals,
    sellSymbol,
    buySymbol,
    sellBalance,
    quote,
    currentSlippageBps,
    addressOf,
    aaActive,
    aaType,
    setEndpoint,
    signWith,
    exact,
  } = ctx;
  const AFTER = SWAP_PHASE_AFTER;
  /** Moves to the phase an outcome leads to; null keeps the phase. */
  const go = (next: SwapPhase | null) => {
    if (next !== null) setPhase(next);
  };
  const sold: SoldToken | null =
    sellAsset === 'native' ? null : { token: sellAsset.assetId.reference, symbol: sellAsset.symbol };

  const requote = async (): Promise<SwapQuoteView | null> => {
    if (!url || !buyAsset) return null;
    if (!holder) {
      throw new Error('The smart-account address is not resolved yet; try again in a moment.');
    }
    const amount = parseUnits(amountText, sellDecimals);
    const view = await fetchSwapQuote({
      apiKey,
      // ACTIVE chain id from the profile — 11155111 in Sepolia test mode.
      chainIdDecimal: evmChain.chainIdDecimal,
      sellToken: addressOf(sellAsset),
      buyToken: addressOf(buyAsset),
      sellAmount: amount,
      // The wallet address, or the smart account on the AA path (it holds
      // the sell asset and executes the call).
      taker: holder,
      slippageBps: currentSlippageBps(),
    });
    setQuoteView(view);
    if (view.result.ok) {
      const quoted = view.result.quote;
      try {
        const { value: fee } = await withEndpoint(EVM_CHAIN_ID, (ep) => estimateSwapFee(ep.url, quoted));
        setFeeInfo({ zeroExGas: fee.zeroExGas, worstCaseFee: fee.worstCaseFee });
      } catch {
        setFeeInfo(null);
      }
    } else {
      setFeeInfo(null);
    }
    return view;
  };

  /**
   * The node endpoint to prepare an approve or swap transaction through,
   * resolved NOW (failover elsewhere or a Settings change may have moved
   * it since this screen opened). The screen follows it.
   */
  const currentEndpoint = async (): Promise<UsableEndpoint> => {
    const fresh = await getEndpoint(EVM_CHAIN_ID);
    if (!fresh || fresh.url === null) {
      setEndpoint(fresh ?? null);
      throw new Error('No Ethereum endpoint is configured. Set one in Settings → Network endpoints.');
    }
    if (fresh.network.chainId !== evmChain.caip2) {
      throw new Error('The network changed while this screen was open. Start the swap again.');
    }
    if (fresh.url !== url) setEndpoint(fresh);
    return { ...fresh, url: fresh.url };
  };

  /**
   * Prepares through `start` with the shared failover rule; the whole
   * preparation runs again from scratch on the next healthy candidate when
   * a default endpoint fails. Returns the value and the URL that produced
   * it (the URL the transaction must later be sent through).
   */
  const prepareVia = async <T,>(
    start: UsableEndpoint,
    operation: (ep: UsableEndpoint) => Promise<T>,
  ): Promise<{ value: T; url: string }> => {
    const outcome = await callWithFailover(start, operation);
    if (outcome.switched) setEndpoint(outcome.endpoint);
    return { value: outcome.value, url: outcome.endpoint.url };
  };

  /**
   * Quote pinning before any signature: null when `pinned` is still the
   * URL the wallet would use, else the plain refusal to show.
   */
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
    if (!ep || ep.url === null || ep.network.chainId !== evmChain.caip2) {
      throw new Error('No usable Ethereum endpoint for this network right now.');
    }
    return ep.url;
  };

  const onGetQuote = async () => {
    if (!url) return;
    setFormError(null);
    setNotice(null);
    if (!buyAsset) {
      setFormError(tx('Pick an asset to receive.'));
      return;
    }
    let amount: bigint;
    let bps: number;
    try {
      amount = parseUnits(amountText, sellDecimals);
      if (amount <= 0n) throw new Error('Amount must be greater than zero');
      bps = currentSlippageBps();
      void bps;
      if (sellBalance !== null) assertSellBalance(amount, sellBalance, sellSymbol);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tx('Invalid input.'));
      return;
    }
    const outcome = await requestQuote({ requote }, () => go(AFTER.quote.started));
    switch (outcome.kind) {
      case 'failed':
        setFormError(describeSwapFailure(outcome.failure));
        go(AFTER.quote.failed);
        return;
      case 'quoted':
        go(AFTER.quote.quoted);
        return;
      case 'threw':
        setFormError(outcome.error instanceof Error ? outcome.error.message : tx('The quote request failed.'));
        go(AFTER.quote.threw);
        return;
    }
  };

  /** The review's "Refresh quote": a new quote with the same form. */
  const onRefreshQuote = () => {
    setNotice(null);
    setFormError(null);
    void requestQuote({ requote }, () => go(AFTER.quote.started)).then((outcome) => {
      if (outcome.kind === 'failed') {
        setFormError(describeSwapFailure(outcome.failure));
        go(AFTER.quote.failed);
      } else if (outcome.kind === 'threw') {
        setFormError(outcome.error instanceof Error ? outcome.error.message : tx('The quote refresh failed.'));
        go(AFTER.quote.threw);
      } else {
        go(AFTER.quote.quoted);
      }
    });
  };

  /**
   * Review → the execute pipeline. A stale quote is refreshed and the user
   * stays on review to see the new numbers; a fresh one proceeds to the
   * allowance check (token sells; native ETH needs no approval per the 0x
   * docs) and then to the standard send confirm.
   */
  const onContinue = async () => {
    if (!url || !quoteView || !quote) return;
    setNotice(null);
    /** A smart-account preparation that failed: the smart-account reason when there is one, else the send's. */
    const smartFailed = (e: unknown, next: SwapPhase | null) => {
      const { title, detail } =
        (aaType ? describeAaError(e, { accountType: aaType, deployed: null }) : null) ??
        describeSendError(e, sellSymbol, evmChain.displaySymbol);
      setFormError(`${title}\n${detail}`);
      go(next);
    };
    const outcome = await continueFromReview(
      { quote, quotedAt: quoteView.quotedAt, smart: aaActive, owner: account.address, sold, caip2: evmChain.caip2 },
      {
        isQuoteStale,
        requote,
        bundle: () => aaBundle.current,
        markPreparedFrom,
        prepareAaSwap,
        currentEndpoint,
        prepareVia,
        checkAllowance,
        prepareApproveSend,
        prepareSwapSend,
      },
      (p) => {
        if (p.kind === 'refreshing') go(AFTER.continue.refreshing);
        else if (p.kind === 'preparing') go(AFTER.continue.preparing);
      },
    );
    switch (outcome.kind) {
      case 'refresh-failed':
        setFormError(describeSwapFailure(outcome.failure));
        go(AFTER.continue['refresh-failed']);
        return;
      case 'refreshed':
        setNotice(tx('The quote was older than 60 seconds, so it was refreshed with current prices. Review the updated numbers before continuing.'));
        go(AFTER.continue.refreshed);
        return;
      case 'refresh-threw':
        setFormError(outcome.error instanceof Error ? outcome.error.message : tx('The quote refresh failed.'));
        go(AFTER.continue['refresh-threw']);
        return;
      case 'smart-ready':
        setAaQuote(outcome.prepared);
        go(AFTER.continue['smart-ready']);
        return;
      case 'smart-session-expired':
        smartFailed(new Error('Smart-account session expired; go back and quote again.'), AFTER.continue['smart-session-expired']);
        return;
      case 'smart-failed':
        smartFailed(outcome.error, AFTER.continue['smart-failed']);
        return;
      case 'approval-ready':
        markPreparedFrom(account.address);
        setQuotedUrl(outcome.url);
        setOverrideSimulation(false);
        setApproveQuote(outcome.prepared);
        go(AFTER.continue['approval-ready']);
        return;
      case 'swap-ready':
        markPreparedFrom(account.address);
        setQuotedUrl(outcome.url);
        setOverrideSimulation(false);
        setSendQuote(outcome.prepared);
        go(AFTER.continue['swap-ready']);
        return;
      case 'prepare-failed': {
        const { title, detail } = describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        setFormError(`${title}\n${detail}`);
        go(AFTER.continue['prepare-failed']);
        return;
      }
    }
  };

  /** Step 1 of 2 (token sells only): sign+broadcast the exact approve. */
  const onApprove = async () => {
    if (!quotedUrl || !approveQuote || !quote || sellAsset === 'native') return;
    const outcome = await approveAllowance(
      {
        quote,
        approveQuote,
        quotedUrl,
        owner: account.address,
        sold: { token: sellAsset.assetId.reference, symbol: sellAsset.symbol },
        chainId: EVM_CHAIN_ID,
        caip2: evmChain.caip2,
        explorerTxBase: evmChain.explorerTxBase,
        expectedSigner: () => preparedFrom.current,
      },
      {
        endpointProblem: pinnedEndpointProblem,
        requireLocalAuth: () => requireLocalAuth(
          t('prompt.swap.approve', { amount: exact(quote.sellAmount, sellDecimals), symbol: sellSymbol }),
        ),
        signWith,
        sendEvm,
        waitForAllowance,
        allowancePollUrl,
        onPollError: (_error, pollUrl) => {
          if (pollUrl) reportEndpointFailure(evmChain.caip2, pollUrl);
        },
        requote,
        currentEndpoint,
        prepareVia,
        prepareSwapSend,
      },
      (p) => {
        if (p.kind === 'signing') go(AFTER.approve.signing);
        else if (p.kind === 'broadcast') setApproveTxid(p.txid);
      },
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        setApproveQuote(null);
        go(AFTER.approve['endpoint-changed']);
        return;
      case 'not-approved':
        Alert.alert(tx('Not approved'), outcome.message);
        go(AFTER.approve['not-approved']);
        return;
      case 'not-confirmed':
        Alert.alert(
          tx('Approval not confirmed yet'),
          t('swap.approval.notConfirmed', { txid: outcome.txid }),
        );
        go(AFTER.approve['not-confirmed']);
        return;
      case 'requote-failed':
        setFormError(outcome.failure ? describeSwapFailure(outcome.failure) : tx('The post-approval quote failed.'));
        go(AFTER.approve['requote-failed']);
        return;
      case 'spender-changed':
        // The spender the user approved is not the one the new quote pulls
        // through — do not silently chain another approval.
        setFormError(tx('The refreshed quote uses a different swap contract than the one just approved. Start the swap again to review the new approval.'));
        go(AFTER.approve['spender-changed']);
        return;
      case 'swap-ready':
        markPreparedFrom(account.address);
        setQuotedUrl(outcome.url);
        setSendQuote(outcome.prepared);
        setOverrideSimulation(false);
        setNotice(tx('Approval confirmed. The quote was refreshed after the approval — these are the final numbers.'));
        go(AFTER.approve['swap-ready']);
        return;
      case 'failed': {
        const { title, detail } = describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        Alert.alert(title, detail);
        go(AFTER.approve.failed);
        return;
      }
    }
  };

  /** Final step: sign+broadcast the 0x transaction via the existing path. */
  const onSwap = async () => {
    if (!quotedUrl || !sendQuote || !quoteView || !quote) return;
    const outcome = await swapFromAccount(
      {
        sendQuote,
        quotedAt: quoteView.quotedAt,
        quotedUrl,
        owner: account.address,
        sellAmount: quote.sellAmount,
        sold,
        chainId: EVM_CHAIN_ID,
        caip2: evmChain.caip2,
        explorerTxBase: evmChain.explorerTxBase,
        preparedFrom: () => preparedFrom.current,
      },
      {
        isQuoteStale,
        requote,
        currentEndpoint,
        prepareVia,
        prepareSwapSend,
        endpointProblem: pinnedEndpointProblem,
        spendingGateForQuote,
        requireLocalAuth: () => requireLocalAuth(
          t('prompt.swap.swap', { amount: exact(quote.sellAmount, sellDecimals), sell: sellSymbol, buy: buySymbol }),
        ),
        signWith,
        sendEvm,
      },
      (p) => {
        if (p.kind === 'refreshing') go(AFTER.swap.refreshing);
        else if (p.kind === 'signing') go(AFTER.swap.signing);
      },
    );
    switch (outcome.kind) {
      case 'refresh-failed':
        setFormError(outcome.failure ? describeSwapFailure(outcome.failure) : tx('The quote refresh failed.'));
        go(AFTER.swap['refresh-failed']);
        return;
      case 'refreshed':
        markPreparedFrom(account.address);
        setQuotedUrl(outcome.url);
        setSendQuote(outcome.prepared);
        setOverrideSimulation(false);
        setNotice(tx('The quote was older than 60 seconds, so it was refreshed and re-checked. Review the updated numbers, then confirm again.'));
        go(AFTER.swap.refreshed);
        return;
      case 'refresh-threw': {
        const { title, detail } = describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        setFormError(`${title}\n${detail}`);
        go(AFTER.swap['refresh-threw']);
        return;
      }
      case 'endpoint-changed':
        Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        setSendQuote(null);
        go(AFTER.swap['endpoint-changed']);
        return;
      case 'over-limit':
        // The spending-limit check has already said why.
        go(AFTER.swap['over-limit']);
        return;
      case 'not-approved':
        Alert.alert(tx('Not sent'), outcome.message);
        go(AFTER.swap['not-approved']);
        return;
      case 'sent':
        setSentNetwork(evmChain.caip2);
        setResult(outcome.result);
        go(AFTER.swap.sent);
        return;
      case 'failed': {
        const { title, detail } = describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        Alert.alert(title, detail);
        go(AFTER.swap.failed);
        return;
      }
    }
  };

  /**
   * The swap as one smart-account operation, run by the screen under the
   * pre-prompt guard (`step`): a stale quote is refreshed (with the smart
   * account as taker) and re-prepared, and the user reviews again;
   * otherwise the bundler check, the spending limits and the device prompt,
   * then the owner key signs through signWith (expectAddress = the owner EOA
   * the operation was prepared for).
   */
  const onAaSwap = async (step: PrePromptStep) => {
    if (!url || !aaQuote || !quoteView || !quote) return;
    const outcome = await swapFromSmartAccount(
      {
        aaQuote,
        quotedAt: quoteView.quotedAt,
        owner: account.address,
        nodeUrl: url,
        sellAmount: quote.sellAmount,
        sold,
        chainId: EVM_CHAIN_ID,
        caip2: evmChain.caip2,
        preparedFrom: () => preparedFrom.current,
      },
      {
        bundle: () => aaBundle.current,
        bundleUrl: () => aaBundleUrl.current,
        isQuoteStale,
        requote,
        markPreparedFrom,
        prepareAaSwap,
        endpointProblem: pinnedEndpointProblem,
        checkAaQuoteBeforeApproval,
        spendingGateForQuote,
        requireLocalAuth: () => requireLocalAuth(
          t('prompt.swap.swapSmart', { amount: exact(quote.sellAmount, sellDecimals), sell: sellSymbol, buy: buySymbol }),
        ),
        afterDeviceApproval,
        signWith,
        sendAa,
      },
      step,
      (p) => {
        if (p.kind === 'refreshing') go(AFTER.smartSwap.refreshing);
        else if (p.kind === 'signing') go(AFTER.smartSwap.signing);
      },
    );
    switch (outcome.kind) {
      case 'session-expired':
        Alert.alert(tx('Not sent'), tx('Smart-account session expired; go back and quote again.'));
        go(AFTER.smartSwap['session-expired']);
        return;
      case 'refresh-failed':
        setFormError(outcome.failure ? describeSwapFailure(outcome.failure) : tx('The quote refresh failed.'));
        go(AFTER.smartSwap['refresh-failed']);
        return;
      case 'refreshed':
        setAaQuote(outcome.prepared);
        setNotice(tx('The quote was older than 60 seconds, so it was refreshed and re-estimated. Review the updated numbers, then confirm again.'));
        go(AFTER.smartSwap.refreshed);
        return;
      case 'refresh-threw': {
        const { title, detail } =
          describeAaError(outcome.error, { accountType: outcome.accountType, deployed: null }) ??
          describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        setFormError(`${title}\n${detail}`);
        go(AFTER.smartSwap['refresh-threw']);
        return;
      }
      case 'endpoint-changed':
        Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        setAaQuote(null);
        go(AFTER.smartSwap['endpoint-changed']);
        return;
      case 'floor-rose': {
        // The review's next step prepares a fresh operation with fresh fees.
        const { title, detail } =
          describeAaError(outcome.error, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ??
          describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        Alert.alert(title, detail);
        setAaQuote(null);
        go(AFTER.smartSwap['floor-rose']);
        return;
      }
      case 'over-limit':
        // The spending-limit check has already said why.
        go(AFTER.smartSwap['over-limit']);
        return;
      case 'not-approved':
        Alert.alert(tx('Not sent'), outcome.message);
        go(AFTER.smartSwap['not-approved']);
        return;
      case 'submitted': {
        const { userOpHash, bundle } = outcome;
        setSentNetwork(evmChain.caip2);
        setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
        go(AFTER.smartSwap.submitted);
        void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
          ({ summary }) =>
            setAaResult((prev) =>
              prev && prev.userOpHash === userOpHash
                ? { ...prev, receiptState: 'found', success: summary.success, txHash: summary.txHash }
                : prev,
            ),
          () =>
            setAaResult((prev) =>
              prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'timeout' } : prev,
            ),
        );
        return;
      }
      case 'failed': {
        const { title, detail } =
          describeAaError(outcome.error, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ??
          describeSendError(outcome.error, sellSymbol, evmChain.displaySymbol);
        Alert.alert(title, detail);
        // The smart-account quote went out once and is used up (aa.ts
        // claimQuoteForSubmission): back to the review, whose next step
        // prepares a fresh operation with fresh fees.
        setAaQuote(null);
        go(AFTER.smartSwap.failed);
        return;
      }
    }
  };

  return { onGetQuote, onRefreshQuote, onContinue, onApprove, onSwap, onAaSwap };
}

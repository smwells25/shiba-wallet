import { useEffect, useRef, useState } from 'react';
import { httpTransport as evmHttpTransport } from '@shiba-wallet/chains-evm';
import { callWithFailover, getEndpoint, type NetworkEndpoint, type UsableEndpoint } from '../../config/networks';
import { sanitizeEndpointMessage } from '../../config/endpoint-probe';
import type { TestNetworkId } from '../../config/evm-chain';
import { t, translateIn, tx } from '../../i18n/index';
import { spendingGateForQuote } from '../../components/SpendingPolicyViews';
import { afterDeviceApproval, type PrePromptStep } from '../../wallet/pre-prompt-guard';
import { requireLocalAuth } from '../../wallet/biometric';
import { AsyncStorage } from '../../wallet/store-keys';
import { parseUnits } from '../../wallet/balances';
import { waitForAllowance } from '../../wallet/swap';
import { EVM_CHAIN_ID, QUOTE_ENDPOINT_CHANGED_TITLE, describeSendError, quoteEndpointChange, sendEvm, type EvmSendQuote, type SendResult } from '../../wallet/send';
import {
  checkAaQuoteBeforeApproval,
  describeAaError,
  fetchUserOpReceipt,
  getAaConfig,
  resolveAaSender,
  sendAa,
  waitForAaReceipt,
  type AaAccountType,
  type AaClientBundle,
  type AaSendQuote,
} from '../../wallet/aa';
import {
  BRIDGE_TRACK_INTERVAL_MS,
  BridgeRefusal,
  broadcastStamped,
  bridgeApprovePromptTitle,
  bridgeAssetDecimals,
  bridgeCheckErrorText,
  bridgeConfirmModel,
  bridgeMintPromptTitle,
  bridgeNeedsApproval,
  bridgePromptTitle,
  bridgeRetryPromptTitle,
  bridgeTransferFinal,
  defaultChainTransport,
  listBridgeTransfers,
  loadBridgeTransfers,
  prepareBridgeAa,
  prepareBridgeApprove,
  prepareBridgeMint,
  prepareBridgeRetry,
  prepareBridgeSend,
  quoteBridge,
  recordBridgeTransfer,
  resetBridgeTransfers,
  trackBridgeTransfer,
  trackedPatch,
  updateBridgeTransfer,
  withBridgeQuoteDeadline,
  type BridgeAssetChoice,
  type BridgePlan,
  type BridgeReaders,
  type BridgeTransferRecord,
} from '../../wallet/bridge';
import type { ProviderRowQuote } from '../BridgeViews';
import {
  BRIDGE_PHASE_AFTER,
  approveFromAccount,
  checkBridgeRecord,
  prepareRecordStep,
  quotePlan,
  quoteRows,
  receiptPatch,
  resetTransfers,
  reviewTransfer,
  sendFromAccount,
  sendFromSmartAccount,
  sendRecordStep,
  waitForOperation,
  type BridgePayer,
  type BridgePhase,
  type BridgeRecipientKind,
  type RecordStepKind,
  type RecordStepQuote,
  type SignWith,
} from './bridge-flow';

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A refusal (this wallet's or the provider's own, shown verbatim) is its
 * own sentence; anything else in the send screens' wording with the
 * network's coin name.
 */
export function describeBridgeError(e: unknown, symbol: string): string {
  const name = (e as { name?: unknown } | null)?.name;
  if (e instanceof BridgeRefusal || name === 'BridgeRefusal' || name === 'FeatureNotAllowedError') return errorText(e);
  const { title, detail } = describeSendError(e, symbol, symbol);
  const clean = sanitizeEndpointMessage(detail);
  return clean === '' ? title : `${title}\n${clean}`;
}

/**
 * The readers the adapters need: the active network's endpoint for the
 * active network, the built-in default endpoints (with failover) for every
 * other network, and the configured bundler of the sending network for a
 * smart-account transfer whose bundle transaction is not known yet.
 */
export function bridgeReadersFor(activeChainIdDecimal: string, sourceUrl: string | null): BridgeReaders {
  return {
    transportFor: (chainId: number) =>
      sourceUrl !== null && String(chainId) === activeChainIdDecimal ? evmHttpTransport(sourceUrl) : defaultChainTransport(chainId),
    userOpReceipt: async ({ chainId, userOpHash }) => {
      const config = await getAaConfig(`eip155:${chainId}`);
      if (!config.bundlerUrl) throw new Error('No bundler is configured for that network any more, so the smart-account operation’s receipt cannot be read.');
      return fetchUserOpReceipt(config.bundlerUrl, userOpHash);
    },
  };
}

/** Whether tracking can ask about a record: it has a source transaction, or an operation to resolve it from. */
export function bridgeRecordTrackable(record: BridgeTransferRecord): boolean {
  return !bridgeTransferFinal(record) && (record.sourceTxHash !== null || record.userOpHash !== null);
}

/** The effects of a tracking read (bridge-flow.ts checkBridgeRecord). */
const TRACK_EFFECTS = { trackBridgeTransfer, updateBridgeTransfer, trackedPatch, bridgeCheckErrorText, now: () => Date.now() };

/**
 * Tracking: every 15 s while the screen is open, each transfer that is not
 * delivered or failed is asked again (one check per transfer at a time,
 * never overlapping), through the readers of the active network's endpoint
 * `url`. The effect depends on primitives only, so a re-render does not
 * restart the timer. Returns which transfers are being checked and "Check
 * now" for one transfer.
 */
export function useBridgeTracking(trackingOn: boolean, chainIdDecimal: string, url: string | null) {
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const checkingRef = useRef<Set<string>>(new Set());
  const markChecking = (id: string, busy: boolean) => setChecking((c) => ({ ...c, [id]: busy }));
  const checkTransfer = (record: BridgeTransferRecord) =>
    checkBridgeRecord(record, bridgeReadersFor(chainIdDecimal, url), checkingRef.current, markChecking, TRACK_EFFECTS);
  useEffect(() => {
    if (!trackingOn) return;
    const inFlight = checkingRef.current;
    const busy = (id: string, on: boolean) => setChecking((c) => ({ ...c, [id]: on }));
    const tick = () => {
      const readers = bridgeReadersFor(chainIdDecimal, url);
      for (const r of listBridgeTransfers()) {
        if (bridgeRecordTrackable(r)) void checkBridgeRecord(r, readers, inFlight, busy, TRACK_EFFECTS);
      }
    };
    tick();
    const timer = setInterval(tick, BRIDGE_TRACK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [trackingOn, chainIdDecimal, url]);
  return { checking, checkTransfer };
}

/** A smart-account transfer's result: its operation, and what its receipt said once waited for. */
export interface SmartResult {
  userOpHash: string;
  receiptState: 'pending' | 'found' | 'timeout';
  success: boolean | null;
  txHash: string | null;
}

/**
 * The Bridge screen's flow state, kept with React: the phase, the form's
 * error and its quotes, the plan being confirmed with its quote and the
 * endpoint it was prepared through, the approval's transaction and the
 * notice, the result of a send and the record it left. The steps that change
 * it are bound by bindBridgeActions below; the views read it, and read what a
 * confirm shows from one object, `review`.
 */
export function useBridgeFlow() {
  const [phase, setPhase] = useState<BridgePhase>('form');
  const [notice, setNotice] = useState<string | null>(null);
  const [approveTxid, setApproveTxid] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowQuotes, setRowQuotes] = useState<{ key: string; byProvider: Record<string, ProviderRowQuote | string> } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [plan, setPlan] = useState<BridgePlan | null>(null);
  const [eoaQuote, setEoaQuote] = useState<EvmSendQuote | null>(null);
  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  const [quotedUrl, setQuotedUrl] = useState<string | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);
  const [aaResult, setAaResult] = useState<SmartResult | null>(null);
  const [sentNetwork, setSentNetwork] = useState<string | null>(null);
  const [sentRecordId, setSentRecordId] = useState<string | null>(null);
  /** The regular account the plan was prepared from (the address its signature is asked for). */
  const preparedFrom = useRef<string | null>(null);

  /**
   * What a confirm shows, as one object: the plan, the regular account's
   * quote with the endpoint it was prepared through, or the smart account's
   * quote, the approval's transaction and the notice over the burn.
   */
  const review = { plan, eoaQuote, aaQuote, quotedUrl, notice, approveTxid };

  return {
    phase,
    setPhase,
    setNotice,
    setApproveTxid,
    formError,
    setFormError,
    rowQuotes,
    setRowQuotes,
    quoting,
    setQuoting,
    setPlan,
    setEoaQuote,
    setAaQuote,
    setQuotedUrl,
    result,
    setResult,
    aaResult,
    setAaResult,
    sentNetwork,
    setSentNetwork,
    sentRecordId,
    setSentRecordId,
    preparedFrom,
    review,
  };
}

export type BridgeFlowState = ReturnType<typeof useBridgeFlow>;

/** A button of a presented message (React Native's AlertButton, as the screen uses it). */
export interface PresentedButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

/** What the screen hands the steps: the account and networks of the moment, the form's choices, what it has loaded, and its presenter. */
export interface BridgeScreenContext {
  /** The regular account's address, as the wallet gives it now. */
  owner: string;
  /** The active (source) network. */
  evmChain: { caip2: string; chainIdDecimal: string; explorerTxBase: string };
  /** The network's coin as the screen names it (evmChain.displaySymbol). */
  symbol: string;
  /** The node URL the screen reads through (null when the endpoint serves another network or none is set). */
  url: string | null;
  /** Which account pays: the smart account when it is offered and switched on. */
  payer: BridgePayer;
  recipientKind: BridgeRecipientKind;
  /** The destination network's chain id, or null. */
  chosenDestination: number | null;
  /** The provider the user chose, or null. */
  chosenProvider: string | null;
  /** The provider rows that can be quoted. */
  selectableRowIds: string[];
  asset: BridgeAssetChoice;
  amountText: string;
  setAmountText: (text: string) => void;
  /** The form's choices the row quotes are kept for. */
  rowQuoteKey: string;
  /** The smart-account session of this render and the node URL it was made with (null when none). */
  bundle: AaClientBundle | null;
  bundleUrl: string | null;
  aaType: AaAccountType | null;
  setEndpoint: (endpoint: NetworkEndpoint | null) => void;
  setRecordsReadOnly: (readOnly: boolean) => void;
  /** The preference Settings → Developer writes (PrefsContext). */
  setTestNetwork: (target: TestNetworkId) => Promise<void>;
  signWith: SignWith;
  /** Every message the flow presents (an alert on the device) goes through this one function. */
  present: (...alert: [title: string, detail: string, buttons?: PresentedButton[]]) => void;
}

/**
 * The screen's handlers for one render: each runs a step of bridge-flow.ts
 * with the real effects and maps its outcome to the phase that follows
 * (BRIDGE_PHASE_AFTER) and to the message, notice or form error the screen
 * has always shown for it. Like the handlers it replaces, it is made again on
 * every render, so a handler reads the state of the render it was pressed in.
 */
export function bindBridgeActions(flow: BridgeFlowState, ctx: BridgeScreenContext) {
  const {
    setPhase,
    setNotice,
    setApproveTxid,
    setFormError,
    setRowQuotes,
    setQuoting,
    setPlan,
    setEoaQuote,
    setAaQuote,
    setQuotedUrl,
    setResult,
    setAaResult,
    setSentNetwork,
    setSentRecordId,
    preparedFrom,
    review,
  } = flow;
  const { plan, eoaQuote, aaQuote, quotedUrl } = review;
  const { owner, evmChain, symbol, url, payer, recipientKind, chosenDestination, chosenProvider, selectableRowIds, asset, amountText, setAmountText, rowQuoteKey, bundle, bundleUrl, aaType, setEndpoint, setRecordsReadOnly, setTestNetwork, signWith, present } = ctx;
  const caip2 = evmChain.caip2;
  const AFTER = BRIDGE_PHASE_AFTER;

  // ------------------------------------------------------------ helpers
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

  const pinnedEndpointProblem = async (pinned: string): Promise<string | null> => {
    let current: string | null = null;
    try {
      current = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
    } catch {
      current = null;
    }
    return quoteEndpointChange(pinned, current);
  };

  const backToForm = (message: string) => {
    setFormError(message === '' ? null : message);
    setNotice(null);
    setApproveTxid(null);
    setPlan(null);
    setEoaQuote(null);
    setAaQuote(null);
    setPhase(AFTER.back);
  };

  const parseAmount = (): bigint | null => {
    try {
      const amount = parseUnits(amountText, bridgeAssetDecimals(asset));
      if (amount <= 0n) throw new Error('Enter an amount greater than zero.');
      return amount;
    } catch (e) {
      setFormError(errorText(e));
      return null;
    }
  };

  /** Quotes one provider for the form's choices (bridge-flow.ts quotePlan) through the endpoint `sourceUrl`. */
  const quote = (amount: bigint, provider: string, sourceUrl: string) =>
    quotePlan(
      { caip2, chosenDestination, payer, recipientKind, owner, bundle, symbol, amount, provider, sourceUrl },
      { resolveAaSender, quoteBridge, readersFor: (u) => bridgeReadersFor(evmChain.chainIdDecimal, u), refusal: (message) => new BridgeRefusal(message) },
    );

  /** Makes the transfer's receiving network the active one, through the preference Settings → Developer writes. */
  const switchNetwork = (target: TestNetworkId) => {
    setTestNetwork(target).catch((e: unknown) => present(tx('The network was not changed'), errorText(e)));
  };

  const onResetTransfers = () => {
    present(tx('Reset the transfer list?'), tx('This forgets every bridge transfer listed on this phone. Nothing on the network changes.'), [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: tx('Reset'),
        style: 'destructive',
        onPress: () => {
          void resetTransfers({ resetBridgeTransfers: () => resetBridgeTransfers(AsyncStorage), loadBridgeTransfers: () => loadBridgeTransfers() }).then((readOnly) =>
            setRecordsReadOnly(readOnly),
          );
        },
      },
    ]);
  };

  // ------------------------------------------------------------ the form
  const onGetQuotes = async () => {
    setFormError(null);
    const amount = parseAmount();
    if (amount === null) return;
    setQuoting(true);
    const outcome = await quoteRows(
      { rowIds: selectableRowIds, quote, amount },
      { currentEndpoint, callWithFailover, withBridgeQuoteDeadline, bridgeConfirmModel, describeError: (e) => describeBridgeError(e, symbol) },
    );
    if (outcome.kind === 'quoted') setRowQuotes({ key: rowQuoteKey, byProvider: outcome.byProvider });
    else setFormError(describeBridgeError(outcome.error, symbol));
    setQuoting(false);
  };

  const onReview = async () => {
    setFormError(null);
    if (!chosenProvider) {
      setFormError('No provider can be chosen for this pair of networks.');
      return;
    }
    const amount = parseAmount();
    if (amount === null) return;
    setPhase(AFTER.review.preparing);
    const outcome = await reviewTransfer(
      { payer, amount, provider: chosenProvider, owner, bundle, bundleUrl, quote },
      { currentEndpoint, callWithFailover, withBridgeQuoteDeadline, transportFor: evmHttpTransport, bridgeNeedsApproval, prepareBridgeApprove, prepareBridgeSend, prepareBridgeAa },
    );
    switch (outcome.kind) {
      case 'aa-ready':
        preparedFrom.current = owner;
        setPlan(outcome.plan);
        setAaQuote(outcome.quote);
        setQuotedUrl(outcome.url);
        setPhase(AFTER.review['aa-ready']);
        return;
      case 'eoa-ready':
        if (outcome.switched) setEndpoint(outcome.endpoint);
        preparedFrom.current = owner;
        setQuotedUrl(outcome.endpoint.url);
        setPlan(outcome.plan);
        setEoaQuote(outcome.quote);
        setPhase(outcome.step === 'approve' ? AFTER.review.approve : AFTER.review.main);
        return;
      case 'failed': {
        if (payer === 'smart') {
          const described = outcome.error instanceof BridgeRefusal || !aaType ? null : describeAaError(outcome.error, { accountType: aaType, deployed: null });
          backToForm(described ? `${described.title}\n${described.detail}` : describeBridgeError(outcome.error, symbol));
          return;
        }
        backToForm(describeBridgeError(outcome.error, symbol));
      }
    }
  };

  // ------------------------------------------------------------ the regular account
  /** The regular account's USDC step 1 of 2: the exact approval, then the burn quoted once it is confirmed. */
  const onApprove = async () => {
    const outcome = await approveFromAccount(
      { plan, eoaQuote, quotedUrl, owner, preparedFrom: preparedFrom.current, keyChain: EVM_CHAIN_ID, explorerTxBase: evmChain.explorerTxBase },
      { endpointProblem: pinnedEndpointProblem, promptTitle: (p) => bridgeApprovePromptTitle(p, t), requireLocalAuth, signWith, sendEvm, waitForAllowance, prepareBridgeSend },
      (p) => {
        if (p.kind === 'signing') setPhase(AFTER.approve.signing);
        else setApproveTxid(p.txid);
      },
    );
    switch (outcome.kind) {
      case 'nothing':
        return;
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm('Please review again.');
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('staking.preflightFailed', { reason: outcome.reason }));
        return;
      case 'not-approved':
        present(tx('Not approved'), outcome.message);
        return;
      case 'not-confirmed':
        backToForm(t('bridge.approval.notConfirmed', { txid: outcome.txid }));
        return;
      case 'burn-quoted':
        setEoaQuote(outcome.burn);
        setNotice('Approval confirmed. The burn was quoted after the approval; these are its final numbers.');
        setPhase(AFTER.approve['burn-quoted']);
        return;
      case 'failed': {
        const { title, detail } = describeSendError(outcome.error, symbol, symbol);
        present(title, detail);
        setPhase(AFTER.approve.failed);
      }
    }
  };

  /** The regular account: one transaction, value = amount + messaging fee. */
  const onSend = async () => {
    const outcome = await sendFromAccount(
      { plan, eoaQuote, quotedUrl, owner, preparedFrom: preparedFrom.current, caip2, keyChain: EVM_CHAIN_ID, explorerTxBase: evmChain.explorerTxBase },
      { endpointProblem: pinnedEndpointProblem, spendingGateForQuote, promptTitle: (p) => bridgePromptTitle(p, t), requireLocalAuth, signWith, broadcastStamped, sendEvm, recordBridgeTransfer },
      () => setPhase(AFTER.send.signing),
    );
    switch (outcome.kind) {
      case 'nothing':
      case 'over-limit':
        return;
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm('Please review again.');
        return;
      case 'simulation-failed':
        present(tx('Not sent'), t('staking.preflightFailed', { reason: outcome.reason }));
        return;
      case 'not-approved':
        present(tx('Not sent'), outcome.message);
        return;
      case 'sent':
        setSentRecordId(outcome.record.id);
        setSentNetwork(caip2);
        setResult(outcome.sent);
        setPhase(AFTER.send.sent);
        return;
      case 'failed': {
        const { title, detail } = describeSendError(outcome.error, symbol, symbol);
        present(title, detail);
        setPhase(AFTER.send.failed);
      }
    }
  };

  // ------------------------------------------------------------ the smart account
  /** The smart account's operation's receipt, waited for after the success view is shown, and kept on the record. */
  const followReceipt = (operationBundle: AaClientBundle, userOpHash: string, record: BridgeTransferRecord) => {
    void waitForOperation({ bundle: operationBundle, userOpHash }, { waitForAaReceipt }).then((r) => {
      if (r.kind === 'timeout') {
        setAaResult((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'timeout' } : prev));
        return;
      }
      const { summary } = r;
      setAaResult((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'found', success: summary.success, txHash: summary.txHash } : prev));
      const patch = receiptPatch(summary, Date.now(), translateIn('en', 'bridge.userop.reverted'));
      if (patch) updateBridgeTransfer(record.id, patch);
    });
  };

  /** The smart account: the same call as one operation, under the pre-prompt guard (the screen runs it through prePrompt.guard). */
  const onAaSend = async (step: PrePromptStep) => {
    const outcome = await sendFromSmartAccount(
      { plan, aaQuote, bundle, bundleUrl, url, owner, preparedFrom: preparedFrom.current, caip2, keyChain: EVM_CHAIN_ID },
      {
        endpointProblem: pinnedEndpointProblem,
        checkAaQuoteBeforeApproval,
        spendingGateForQuote,
        promptTitle: (p) => bridgePromptTitle(p, t),
        requireLocalAuth,
        afterDeviceApproval,
        signWith,
        broadcastStamped,
        sendAa,
        recordBridgeTransfer,
      },
      step,
      () => setPhase(AFTER.smartSend.signing),
    );
    const describedAa = (e: unknown, q: AaSendQuote) => describeAaError(e, { accountType: q.accountType, deployed: q.deployed }) ?? describeSendError(e, symbol, symbol);
    switch (outcome.kind) {
      case 'nothing':
      case 'over-limit':
        return;
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        backToForm('Please review again.');
        return;
      case 'fee-floor': {
        const d = describedAa(outcome.error, outcome.quote);
        present(d.title, d.detail);
        backToForm('Please review again.');
        return;
      }
      case 'not-approved':
        present(tx('Not sent'), outcome.message);
        return;
      case 'sent':
        setSentRecordId(outcome.record.id);
        setSentNetwork(caip2);
        setAaResult({ userOpHash: outcome.userOpHash, receiptState: 'pending', success: null, txHash: null });
        setPhase(AFTER.smartSend.sent);
        followReceipt(outcome.bundle, outcome.userOpHash, outcome.record);
        return;
      case 'failed': {
        const d = describedAa(outcome.error, outcome.quote);
        present(d.title, d.detail);
        backToForm('Please review again.');
      }
    }
  };

  // ------------------------------------------------------------ the success view
  /** Done: the success view closed and the form ready for another transfer. */
  const onDone = () => {
    setResult(null);
    setAaResult(null);
    setSentNetwork(null);
    setSentRecordId(null);
    setPlan(null);
    setEoaQuote(null);
    setAaQuote(null);
    setAmountText('');
    setRowQuotes(null);
    setNotice(null);
    setApproveTxid(null);
    setPhase(AFTER.back);
  };

  return { currentEndpoint, backToForm, switchNetwork, onResetTransfers, onGetQuotes, onReview, onApprove, onSend, onAaSend, onDone };
}

// ---------------------------------------------------------------------------
// The destination step of a stored transfer (the mint and delivery panels)
// ---------------------------------------------------------------------------

/** A destination step's state: its quote, whether it is busy, and its error. */
export function useRecordStep() {
  const [quote, setQuote] = useState<RecordStepQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return { quote, setQuote, busy, setBusy, error, setError };
}

export type RecordStepState = ReturnType<typeof useRecordStep>;

/**
 * The regular account's balance on the active network while it is the
 * transfer's destination (null while unknown), read once per account and
 * endpoint: the mint panel says when there is no coin there to pay the mint.
 */
export function useMintBalance(onDestination: boolean, fromAddress: string, balanceUrl: string | null): bigint | null {
  const [balance, setBalance] = useState<bigint | null>(null);
  useEffect(() => {
    if (!onDestination || balanceUrl === null) return;
    let cancelled = false;
    evmHttpTransport(balanceUrl)('eth_getBalance', [fromAddress, 'latest'])
      .then(
        (b) => {
          if (!cancelled && typeof b === 'string' && /^0x[0-9a-fA-F]+$/.test(b)) setBalance(BigInt(b));
        },
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [onDestination, fromAddress, balanceUrl]);
  return balance;
}

/**
 * A panel's handlers for one render: prepare the destination step (mint or
 * delivery) of `record` from `fromAddress`, the regular account of the
 * moment; send it; and Back (the quote dropped).
 */
export function bindRecordStepActions(
  state: RecordStepState,
  ctx: {
    kind: RecordStepKind;
    record: BridgeTransferRecord;
    fromAddress: string;
    symbol: string;
    explorerTxBase: string;
    signWith: SignWith;
    currentEndpoint: () => Promise<UsableEndpoint>;
  },
) {
  const { quote, setQuote, setBusy, setError } = state;
  const { kind, record, fromAddress, symbol, explorerTxBase, signWith, currentEndpoint } = ctx;
  const prepare = async () => {
    setError(null);
    setBusy(true);
    const outcome = await prepareRecordStep({ kind, record, from: fromAddress }, { currentEndpoint, prepareBridgeMint, prepareBridgeRetry });
    if (outcome.kind === 'quoted') setQuote(outcome.quote);
    else setError(describeBridgeError(outcome.error, symbol));
    setBusy(false);
  };
  const send = async () => {
    const outcome = await sendRecordStep(
      { quote, record, from: fromAddress, keyChain: EVM_CHAIN_ID, explorerTxBase, title: kind === 'mint' ? bridgeMintPromptTitle(record) : bridgeRetryPromptTitle(record) },
      { requireLocalAuth, signWith, sendEvm, updateBridgeTransfer },
      () => setBusy(true),
    );
    switch (outcome.kind) {
      case 'nothing':
        return;
      case 'simulation-failed':
        setError(t('staking.preflightFailed', { reason: outcome.reason }));
        return;
      case 'not-approved':
        setError(outcome.message);
        return;
      case 'sent':
        setBusy(false);
        return;
      case 'failed': {
        const { title, detail } = describeSendError(outcome.error, symbol, symbol);
        setError(`${title} ${detail}`);
        setBusy(false);
      }
    }
  };
  const back = () => {
    setQuote(null);
    setError(null);
  };
  return { prepare, send, back };
}

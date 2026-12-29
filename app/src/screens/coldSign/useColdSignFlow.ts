import { useEffect, useRef, useState } from 'react';
import { formatAssetId, type FungibleAsset } from '@shiba-wallet/core';
import { randomBytes } from '@noble/hashes/utils.js';
import { COLD_USEROP_EXPIRED, type ColdUserOpRequest } from '@shiba-wallet/chains-evm';
import { spendingGateForQuote, confirmSpendingCheck } from '../../components/SpendingPolicyViews';
import { getEndpoint, withEndpoint } from '../../config/networks';
import type { EvmChainProfile } from '../../config/evm-chain';
import { t, tx } from '../../i18n/index';
import { formatUnits, parseUnits } from '../../wallet/balances';
import {
  EVM_CHAIN_ID,
  QUOTE_ENDPOINT_CHANGED_TITLE,
  ReplacementRefusedError,
  amountIsLastMax,
  checkReplacementBeforeApproval,
  consumeMinimumFeeRehearsal,
  describeSendError,
  maxEvmSendDetails,
  minimumFeeRehearsalArmed,
  minimumFeeRehearsalOf,
  prepareEvmReplacement,
  prepareEvmSend,
  quoteEndpointChange,
  sendEvmReplacementWithSignature,
  sendEvmWithSignature,
  validateRecipient,
  type LastMaxResult,
  type SendResult,
} from '../../wallet/send';
import { maxErc20Send, prepareErc20Send } from '../../wallet/send-erc20';
import { listTokens } from '../../wallet/tokens';
import { groupForHash, loadPendingRegistry, nonceGroups, replacementSpendingInput } from '../../wallet/pending-transactions';
import { evaluateBeforeSigning, recordAcceptedSpend, spendingInputForQuote } from '../../wallet/spending-policy';
import {
  coldOwnerAaRefusal,
  createColdOwnerAaClient,
  getAaConfig,
  maxAaErc20Send,
  maxAaSendDetails,
  waitForAaReceipt,
  type AaChainConfig,
  type AaClientBundle,
  type AaSendQuote,
} from '../../wallet/aa';
import {
  coldAaRequestExpired,
  describeColdAaError,
  prepareColdAaRequest,
  quoteColdAa,
  readColdAaAccount,
  submitColdAa,
  verifyColdAaSignature,
  watchColdAaExpiry,
  type ColdAaAccount,
} from '../../wallet/cold-aa';
import {
  buildColdSignRequest,
  coldSignBroadcastQuote,
  coldSignSummary,
  coldSignTxFromQuote,
  newColdSignRequestId,
  verifyColdSignSignature,
  type ColdSignRequest,
  type ColdSignVerified,
} from '../../wallet/cold-signing';
import type { SendRequestPrefill } from '../../wallet/payment-request';
import {
  COLD_SIGN_PHASE_AFTER,
  broadcastRegular,
  endpointChange,
  maxRegular,
  maxSmart,
  quoteReplacement,
  readSmartAccount,
  receiptApplied,
  reviewRegular,
  reviewSmart,
  showRegular,
  showSmart,
  smartBundle,
  submitSmart,
  waitForOperation,
  type ColdAaResult,
  type ColdQuote,
  type ColdSignPhase,
  type ColdSignReplace,
  type SmartLastMax,
} from './cold-sign-flow';

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * A failure as the screen shows it: a replacement refusal by its own
 * sentence, anything else as the Send screen words it — including, for a
 * broadcast of a minimum-fee rehearsal quote that the node refused as
 * underpriced, the rehearsal note the Send screen adds (describeSendError's
 * minimumFeeRehearsal option).
 */
export function describeColdError(
  e: unknown,
  sendSymbol: string,
  feeSymbol: string,
  options: { minimumFeeRehearsal?: boolean } = {},
): { title: string; detail: string } {
  if (e instanceof ReplacementRefusedError || (e as { name?: unknown } | null)?.name === 'ReplacementRefusedError') {
    return { title: tx('Not replaced'), detail: (e as Error).message };
  }
  const d = describeSendError(e, sendSymbol, feeSymbol, options);
  return { title: d.title, detail: d.detail };
}

/** What the screen hands the flow's state: the account and network of the moment and what the screen was opened with. */
export interface ColdSignFlowInput {
  /** The watched address (the account's Ethereum address), or null when there is none. */
  from: string | null;
  /** Why the active account cannot use this screen (coldSignAccountRefusal), or null. */
  refusal: string | null;
  /** The active network. */
  evmChain: Pick<EvmChainProfile, 'caip2' | 'chainIdDecimal'>;
  /** The network's coin as the screen names it. */
  symbol: string;
  /** The pending transaction to speed up or cancel, when the screen was opened for one. */
  replacing: ColdSignReplace | null;
  /** The token chosen where the screen was opened from, or null for the coin. */
  initialTokenId: string | null;
  /** A payment link's values, which only pre-fill the editable fields. */
  requestPrefill: SendRequestPrefill | null;
}

/**
 * The Cold sign screen's flow state, kept with React, and its effects in the
 * order the screen had them: the screen's title; the active network's
 * tracked tokens and smart-account settings; the smart account's reading
 * while its switch is on; the replacement's quote when the screen was opened
 * for one; the expiry of a checked smart-account signature. Every answer that
 * arrives late is applied only while it still belongs to what is shown (the
 * same network, the same account, the screen still open). The steps that
 * change the state on a press are bound by bindColdSignActions below.
 */
export function useColdSignFlow(input: ColdSignFlowInput) {
  const { from, refusal, evmChain, symbol, replacing, initialTokenId, requestPrefill } = input;
  const [phase, setPhase] = useState<ColdSignPhase>(replacing ? 'quoting' : 'form');
  const [tokens, setTokens] = useState<FungibleAsset[]>([]);
  const [tokenId, setTokenId] = useState<string | null>(initialTokenId);
  const token = tokenId ? (tokens.find((t) => formatAssetId(t.assetId) === tokenId) ?? null) : null;
  const [recipient, setRecipient] = useState(requestPrefill?.recipient ?? '');
  const [amountText, setAmountText] = useState(requestPrefill?.amountText ?? '');
  // The amount text Max last wrote (and for which address): Review passes
  // fromMax to prepareEvmSend only while the form still holds exactly it, as
  // on the Send screen (a fee rise lowers a Max amount with a note; a typed
  // amount is never changed).
  const lastMax = useRef<LastMaxResult | null>(null);
  const [maxBusy, setMaxBusy] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [quote, setQuote] = useState<ColdQuote | null>(null);
  const [quotedUrl, setQuotedUrl] = useState<string | null>(null);
  const [overrideSimulation, setOverrideSimulation] = useState(false);
  const [request, setRequest] = useState<ColdSignRequest | null>(null);
  const [verified, setVerified] = useState<ColdSignVerified | null>(null);
  const [signatureText, setSignatureText] = useState('');
  const [signatureError, setSignatureError] = useState<string | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);
  // The smart-account half: the watched owner's own Kernel v3.3 account,
  // quoted and confirmed as on the Send screen, its operation signed off-line
  // (wallet/cold-aa.ts). The bundle holds no key: its owner is an address on
  // every path.
  const [aaConfig, setAaConfig] = useState<AaChainConfig | null>(null);
  const [smartAccount, setSmartAccount] = useState(false);
  const [aaAccountState, setAaAccountState] = useState<{ key: string; account: ColdAaAccount | null; error: string | null } | null>(null);
  const aaBundle = useRef<AaClientBundle | null>(null);
  const lastAaMax = useRef<SmartLastMax | null>(null);
  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  const [aaRequest, setAaRequest] = useState<ColdUserOpRequest | null>(null);
  const [aaSignature, setAaSignature] = useState<string | null>(null);
  const [aaResult, setAaResult] = useState<ColdAaResult | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The active network's tracked tokens (the same list the Send screen reads).
  useEffect(() => {
    let cancelled = false;
    listTokens(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setTokens(list);
      },
      () => {
        if (!cancelled) setTokens([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2]);

  // The active network's smart-account settings (read only; the cold-owner
  // client never uses a saved paymaster).
  useEffect(() => {
    let cancelled = false;
    getAaConfig(evmChain.caip2).then(
      (c) => {
        if (!cancelled) setAaConfig(c);
      },
      () => {
        if (!cancelled) setAaConfig(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2]);
  const aaRefusal = aaConfig && from ? coldOwnerAaRefusal(aaConfig, from) : null;
  const aaOffered = aaConfig !== null && from !== null && aaRefusal === null && !replacing;
  const aaActive = aaOffered && smartAccount;
  // The smart account's address, deployment, balance and deposit, read while
  // the switch is on (node only, no bundler request).
  const aaAccountKey = aaActive && aaConfig && from ? `${evmChain.caip2}|${from}` : null;
  useEffect(() => {
    if (!aaAccountKey || !aaConfig || !from) return;
    let cancelled = false;
    void readSmartAccount(
      { config: aaConfig, owner: from, chainIdDecimal: evmChain.chainIdDecimal, keyChain: EVM_CHAIN_ID },
      { withEndpoint, createColdOwnerAaClient, readColdAaAccount },
    ).then((read) => {
      if (!cancelled) setAaAccountState({ key: aaAccountKey, ...read });
    });
    return () => {
      cancelled = true;
    };
  }, [aaAccountKey, aaConfig, from, evmChain.chainIdDecimal]);
  const aaAccountView = aaAccountState && aaAccountState.key === aaAccountKey ? aaAccountState : null;

  // Replacement mode: price the speed-up or cancellation of the pending
  // transaction with this hash, exactly as Activity's card does.
  const replaceHash = replacing?.hash ?? null;
  const replaceAction = replacing?.action ?? null;
  useEffect(() => {
    if (!replaceHash || !replaceAction || !from || refusal) return;
    let cancelled = false;
    void quoteReplacement(
      { target: { hash: replaceHash, action: replaceAction }, from, caip2: evmChain.caip2, keyChain: EVM_CHAIN_ID },
      { loadPendingRegistry, nonceGroups, groupForHash, getEndpoint, prepareEvmReplacement, refused: (message) => new ReplacementRefusedError(message) },
    ).then((outcome) => {
      if (cancelled) return;
      if (outcome.kind === 'quoted') {
        setQuote(outcome.quote);
        setQuotedUrl(outcome.url);
        setPhase(COLD_SIGN_PHASE_AFTER.replacement.quoted);
        return;
      }
      setError(describeColdError(outcome.error, symbol, symbol));
      setPhase(COLD_SIGN_PHASE_AFTER.replacement.failed);
    });
    return () => {
      cancelled = true;
    };
  }, [replaceHash, replaceAction, from, refusal, evmChain.caip2, symbol]);

  // A checked signature stops being usable when the request expires. Drop
  // the checked state then, so Submit is disabled and the expired sentence
  // shows without a re-paste (the engine's submission would refuse it
  // anyway, wallet/cold-aa.ts submitColdAa).
  useEffect(() => {
    if (phase !== 'aa-show' || !aaRequest || !aaSignature) return undefined;
    return watchColdAaExpiry(aaRequest, () => {
      setAaSignature(null);
      setSignatureError(COLD_USEROP_EXPIRED);
    });
  }, [phase, aaRequest, aaSignature]);

  /** The smart-account switch: the choice kept, the form's error cleared and the Max figure forgotten. */
  const onSmartAccountSwitch = (v: boolean) => {
    setSmartAccount(v);
    setError(null);
    lastAaMax.current = null;
  };

  return {
    phase,
    setPhase,
    tokens,
    tokenId,
    setTokenId,
    token,
    recipient,
    setRecipient,
    amountText,
    setAmountText,
    lastMax,
    maxBusy,
    setMaxBusy,
    scannerOpen,
    setScannerOpen,
    error,
    setError,
    quote,
    setQuote,
    quotedUrl,
    setQuotedUrl,
    overrideSimulation,
    setOverrideSimulation,
    request,
    setRequest,
    verified,
    setVerified,
    signatureText,
    setSignatureText,
    signatureError,
    setSignatureError,
    result,
    setResult,
    aaConfig,
    smartAccount,
    onSmartAccountSwitch,
    aaRefusal,
    aaOffered,
    aaActive,
    aaAccountView,
    aaBundle,
    lastAaMax,
    aaQuote,
    setAaQuote,
    aaRequest,
    setAaRequest,
    aaSignature,
    setAaSignature,
    aaResult,
    setAaResult,
    mounted,
  };
}

export type ColdSignFlowState = ReturnType<typeof useColdSignFlow>;

/** What the screen hands the steps: the watched address and the network of the moment, the coin's name, and its presenter. */
export interface ColdSignScreenContext {
  /** The watched address, as the wallet gives it now. */
  from: string;
  /** The active network. */
  evmChain: Pick<EvmChainProfile, 'caip2' | 'chainIdDecimal' | 'explorerTxBase'>;
  /** The network's coin as the screen names it (evmChain.displaySymbol). */
  symbol: string;
  /** Every message the flow presents (an alert on the device) goes through this one function. */
  present: (title: string, detail: string) => void;
}

/**
 * The screen's handlers for one render: each runs a step of cold-sign-flow.ts
 * with the real effects and maps its outcome to the phase that follows
 * (COLD_SIGN_PHASE_AFTER) and to the message or error the screen has always
 * shown for it. Like the handlers it replaces, it is made again on every
 * render, so a handler reads the state of the render it was pressed in. None
 * of them signs: the signature is the off-line signer's, checked here
 * against the stored request.
 */
export function bindColdSignActions(flow: ColdSignFlowState, ctx: ColdSignScreenContext) {
  const {
    setPhase,
    token,
    recipient,
    setAmountText,
    amountText,
    lastMax,
    setMaxBusy,
    setError,
    quote,
    setQuote,
    quotedUrl,
    setQuotedUrl,
    setOverrideSimulation,
    request,
    setRequest,
    verified,
    setVerified,
    setSignatureText,
    setSignatureError,
    setResult,
    aaConfig,
    aaActive,
    aaBundle,
    lastAaMax,
    aaQuote,
    setAaQuote,
    aaRequest,
    setAaRequest,
    aaSignature,
    setAaSignature,
    setAaResult,
    mounted,
  } = flow;
  const { from, evmChain, symbol, present } = ctx;
  const AFTER = COLD_SIGN_PHASE_AFTER;
  const decimals = token ? token.decimals : 18;
  const sendSymbol = token ? token.symbol : symbol;
  const fail = (e: unknown, sym: string) => setError(describeColdError(e, sym, symbol));
  const quotedEndpointChange = (pinned: string) => endpointChange(pinned, { getEndpoint, quoteEndpointChange, keyChain: EVM_CHAIN_ID });
  /** A form that cannot be reviewed, worded as the screen has always worded it. */
  const formRefused = (refusal: { kind: 'invalid-recipient'; detail: string } | { kind: 'invalid-amount'; error: unknown }) => {
    if (refusal.kind === 'invalid-recipient') setError({ title: tx('Check the recipient'), detail: refusal.detail });
    else setError({ title: tx('Check the amount'), detail: refusal.error instanceof Error ? refusal.error.message : tx('Invalid amount.') });
  };

  // ------------------------------------------- the smart-account half
  const aaContext = () => ({
    deployed: aaQuote?.deployed ?? null,
    sender: aaQuote?.sender ?? null,
    bundlerUrl: aaConfig?.bundlerUrl ?? null,
  });
  const aaBackToForm = () => {
    setAaQuote(null);
    setAaRequest(null);
    setAaSignature(null);
    aaBundle.current = null;
    setPhase(AFTER.back);
  };
  /** The cold-owner bundle on the given endpoint (cold-sign-flow.ts smartBundle). */
  const aaBundleFor = (nodeUrl: string): AaClientBundle =>
    smartBundle({ config: aaConfig, owner: from, chainIdDecimal: evmChain.chainIdDecimal, nodeUrl }, { createColdOwnerAaClient });

  // Review from the smart account: the Send screen's smart-account quote.
  const onAaReview = async () => {
    setError(null);
    if (!from) return;
    const outcome = await reviewSmart(
      { recipient, amountText, decimals, token, owner: from, caip2: evmChain.caip2, keyChain: EVM_CHAIN_ID, lastMax: () => lastAaMax.current },
      { validateRecipient, parseUnits, withEndpoint, bundleFor: aaBundleFor, quoteColdAa },
      () => setPhase(AFTER.smartReview.quoting),
    );
    switch (outcome.kind) {
      case 'invalid-recipient':
      case 'invalid-amount':
        formRefused(outcome);
        return;
      case 'quoted':
        if (!mounted.current) return;
        aaBundle.current = outcome.bundle;
        setAaQuote(outcome.quote);
        setQuotedUrl(outcome.url);
        setPhase(AFTER.smartReview.quoted);
        return;
      case 'failed': {
        if (!mounted.current) return;
        const d = describeColdAaError(outcome.error, 'quote', { deployed: null, bundlerUrl: aaConfig?.bundlerUrl ?? null });
        setError({ title: d.title, detail: d.detail });
        setPhase(AFTER.smartReview.failed);
      }
    }
  };

  // Max from the smart account, with the Send screen's smart-account rules. A
  // native Max amount is lowered at Review if the fee rose.
  const onAaMax = async () => {
    setError(null);
    lastAaMax.current = null;
    if (!from) return;
    setMaxBusy(true);
    const outcome = await maxSmart(
      { recipient, token, decimals, owner: from, keyChain: EVM_CHAIN_ID },
      { validateRecipient, withEndpoint, bundleFor: aaBundleFor, maxAaErc20Send, maxAaSendDetails, formatUnits },
    );
    if (!mounted.current) return;
    if (outcome.kind === 'max') {
      if (!token) lastAaMax.current = { text: outcome.text, owner: from, chain: evmChain.caip2, ...(outcome.reserved ? { reserved: outcome.reserved } : {}) };
      setAmountText(outcome.text);
    } else {
      const d = describeColdAaError(outcome.error, 'quote', { deployed: null, bundlerUrl: aaConfig?.bundlerUrl ?? null });
      setError({ title: d.title, detail: d.detail });
    }
    setMaxBusy(false);
  };

  // "Show for the off-line signer" from the smart account (the screen runs it
  // under the pre-prompt guard). The quote is used up here.
  const onAaShow = async () => {
    const bundle = aaBundle.current;
    if (!aaQuote || !quotedUrl || !bundle || !from) return;
    setError(null);
    const outcome = await showSmart(
      { bundle, quote: aaQuote, quotedUrl, owner: from, caip2: evmChain.caip2, nativeSymbol: symbol },
      { endpointChange: quotedEndpointChange, spendingGateForQuote, prepareColdAaRequest, nowSeconds },
      () => setPhase(AFTER.smartShow.preparing),
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        aaBackToForm();
        return;
      case 'over-limit':
        return;
      case 'built':
        if (!mounted.current) return;
        setAaRequest(outcome.request);
        setAaSignature(null);
        setSignatureText('');
        setSignatureError(null);
        setPhase(AFTER.smartShow.built);
        return;
      case 'failed': {
        if (!mounted.current) return;
        const d = describeColdAaError(outcome.error, 'prepare', aaContext());
        setError({ title: d.title, detail: d.detail });
        // The quote was used (or found stale): Review quotes again.
        aaBackToForm();
      }
    }
  };

  const onAaSignatureText = (text: string) => {
    if (!aaRequest) return;
    setSignatureError(null);
    try {
      verifyColdAaSignature(text, aaRequest, nowSeconds());
      setAaSignature(text);
    } catch (e) {
      setAaSignature(null);
      setSignatureError(e instanceof Error ? e.message : String(e));
    }
  };

  // The smart account's submission (the screen runs it under the pre-prompt
  // guard), then its receipt, waited for on the success view.
  const onAaSubmit = async () => {
    const bundle = aaBundle.current;
    if (!aaQuote || !aaRequest || !aaSignature || !bundle || !from) return;
    setError(null);
    const outcome = await submitSmart(
      { bundle, request: aaRequest, quote: aaQuote, signatureText: aaSignature, quotedUrl, owner: from, caip2: evmChain.caip2 },
      { coldAaRequestExpired, nowSeconds, endpointChange: quotedEndpointChange, submitColdAa, spendingInputForQuote, recordAcceptedSpend },
      () => setPhase(AFTER.smartSubmit.sending),
    );
    switch (outcome.kind) {
      case 'expired':
        // Refused before any request leaves the phone (the expiry watch may
        // not have run yet, e.g. right after a return from the background).
        setAaSignature(null);
        setSignatureError(COLD_USEROP_EXPIRED);
        return;
      case 'nothing':
        return;
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        aaBackToForm();
        return;
      case 'submitted': {
        if (!mounted.current) return;
        const { userOpHash } = outcome;
        setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
        setPhase(AFTER.smartSubmit.submitted);
        void waitForOperation({ bundle, userOpHash }, { waitForAaReceipt }).then((r) => setAaResult((prev) => receiptApplied(prev, userOpHash, r)));
        return;
      }
      case 'failed': {
        if (!mounted.current) return;
        const d = describeColdAaError(outcome.error, 'submit', aaContext());
        setError({ title: d.title, detail: d.detail });
        if (d.back) aaBackToForm();
        else setPhase(AFTER.smartSubmit.failed);
      }
    }
  };

  // ------------------------------------------------------------ the regular path
  const onReview = async () => {
    setError(null);
    const outcome = await reviewRegular(
      { recipient, amountText, decimals, token, from, caip2: evmChain.caip2, keyChain: EVM_CHAIN_ID, lastMax: () => lastMax.current },
      { validateRecipient, parseUnits, withEndpoint, prepareErc20Send, prepareEvmSend, amountIsLastMax, minimumFeeRehearsalArmed },
      () => setPhase(AFTER.review.quoting),
    );
    switch (outcome.kind) {
      case 'invalid-recipient':
      case 'invalid-amount':
        formRefused(outcome);
        return;
      case 'quoted':
        if (!mounted.current) return;
        setQuote(outcome.quote);
        setQuotedUrl(outcome.url);
        setOverrideSimulation(false);
        setPhase(AFTER.review.quoted);
        return;
      case 'failed':
        if (!mounted.current) return;
        fail(outcome.error, sendSymbol);
        setPhase(AFTER.review.failed);
    }
  };

  // Max, with the Send screen's own rule and functions; from the smart
  // account while its switch is on.
  const onMax = async () => {
    if (aaActive) return onAaMax();
    setError(null);
    lastMax.current = null;
    setMaxBusy(true);
    const outcome = await maxRegular(
      { recipient, token, decimals, from, keyChain: EVM_CHAIN_ID },
      { validateRecipient, withEndpoint, maxErc20Send, maxEvmSendDetails, formatUnits },
    );
    if (!mounted.current) return;
    if (outcome.kind === 'max') {
      if (!token) lastMax.current = { text: outcome.text, from, chainId: EVM_CHAIN_ID, ...(outcome.reserved ? { reserved: outcome.reserved } : {}) };
      setAmountText(outcome.text);
    } else {
      fail(outcome.error, sendSymbol);
    }
    setMaxBusy(false);
  };

  const onShow = async () => {
    if (!quote || !quotedUrl) return;
    setError(null);
    const outcome = await showRegular(
      { quote, quotedUrl, from, caip2: evmChain.caip2, nativeSymbol: symbol },
      {
        replacementSpendingInput,
        evaluateBeforeSigning,
        confirmSpendingCheck,
        spendingGateForQuote,
        coldSignTxFromQuote,
        coldSignSummary,
        buildColdSignRequest,
        newColdSignRequestId,
        randomBytes,
      },
    );
    switch (outcome.kind) {
      case 'spending-unchecked':
        present(tx('Spending limits could not be checked'), t('coldSign.nothingPrepared', { error: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) }));
        return;
      case 'over-limit':
        return;
      case 'built':
        setRequest(outcome.request);
        setVerified(null);
        setSignatureText('');
        setSignatureError(null);
        setPhase(AFTER.show.built);
        return;
      case 'failed':
        setError({ title: tx('The request could not be prepared'), detail: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) });
    }
  };

  const onSignatureText = (text: string) => {
    if (!request) return;
    setSignatureError(null);
    try {
      setVerified(verifyColdSignSignature(text, request));
    } catch (e) {
      setVerified(null);
      setSignatureError(e instanceof Error ? e.message : String(e));
    }
  };

  const onBroadcast = async () => {
    if (!quote || !quotedUrl || !verified || !request) return;
    setError(null);
    const outcome = await broadcastRegular(
      { quote, quotedUrl, from, caip2: evmChain.caip2, explorerTxBase: evmChain.explorerTxBase, signature: verified.signature },
      {
        endpointChange: quotedEndpointChange,
        loadPendingRegistry,
        nonceGroups,
        groupForHash,
        refused: (message) => new ReplacementRefusedError(message),
        checkReplacementBeforeApproval,
        sendEvmReplacementWithSignature,
        replacementSpendingInput,
        recordAcceptedSpend,
        sendEvmWithSignature,
        coldSignBroadcastQuote,
        consumeMinimumFeeRehearsal,
      },
      () => setPhase(AFTER.broadcast.sending),
    );
    switch (outcome.kind) {
      case 'endpoint-changed':
        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);
        setPhase(AFTER.broadcast['endpoint-changed']);
        setQuote(null);
        setRequest(null);
        setVerified(null);
        return;
      case 'sent':
        if (!mounted.current) return;
        setResult(outcome.sent);
        setPhase(AFTER.broadcast.sent);
        return;
      case 'failed':
        if (!mounted.current) return;
        setError(describeColdError(outcome.error, sendSymbol, symbol, { minimumFeeRehearsal: minimumFeeRehearsalOf(quote) !== null }));
        setPhase(AFTER.broadcast.failed);
    }
  };

  /** Back from the request to the review: the request and its checked signature dropped. */
  const onShowBack = () => {
    setRequest(null);
    setVerified(null);
    setPhase(AFTER.show.back);
  };

  return { onReview, onMax, onShow, onSignatureText, onBroadcast, onShowBack, onAaReview, onAaShow, onAaSignatureText, onAaSubmit, aaBackToForm };
}

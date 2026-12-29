/**
 * The Cold sign screen's flow, apart from its layout and from React.
 *
 * The screen prepares a send from a WATCH-ONLY account exactly as the Send
 * screen does, shows the unsigned transaction (or, from the watched owner's
 * smart account, the unsigned operation) as QR codes for an off-line signer,
 * takes the signature back by a scan or a paste, checks it against the
 * request kept here, and only then broadcasts it. With a replacement it does
 * the same to speed up or cancel the watched address's pending transaction.
 *
 * NOTHING IS SIGNED ON THE PHONE, on any path: no step here receives a
 * signer, the device prompt or anything that reads a key. The signature
 * always comes from the off-line signer, as text, and is checked by the
 * functions of wallet/cold-signing.ts and wallet/cold-aa.ts.
 *
 * Each step that has an effect is a function here that RECEIVES its effects
 * (the endpoint, the quotes, the pending registry, the spending limits, the
 * request builders, the sends and the submission), returns an outcome, and
 * presents nothing: the hook in useColdSignFlow.ts binds these steps to the
 * screen's state, supplies the real effects and hands the message of each
 * outcome to the screen's presenter. `progress` is how a step reports that it
 * has passed its gates and started its long request, so that the screen can
 * show it at that moment.
 *
 * Every step keeps the order of its gates as the screen had them. The regular
 * review: the recipient, then the amount, then the quote. Show: the spending
 * limits before the request exists. The broadcast: the endpoint the quote was
 * prepared through must still be the one the wallet uses; for a replacement
 * the transaction replaced must still be pending and the replacement checked
 * again before it is sent. The smart account's Show: the endpoint, then the
 * spending limits, then the request. Its submission: the expiry, then the
 * endpoint, then the submission. When a gate refuses, nothing is built or
 * sent. A spending check that throws on the regular path or on the smart
 * account's Show is not caught here: the step rejects, as the screen's
 * handlers did. scripts/check-cold-sign-flow.mjs runs each step with
 * recording fakes and holds the whole screen to a record of what it did
 * before this module existed.
 *
 * This file imports types only: it loads nothing of React Native, storage,
 * the key vault or the network, so the checks load it under Node as it is.
 */
import type { FungibleAsset } from '@shiba-wallet/core';
import type { ColdUserOpRequest } from '@shiba-wallet/chains-evm';
import type { UsableEndpoint, getEndpoint, withEndpoint } from '../../config/networks.ts';
import type { parseUnits, formatUnits } from '../../wallet/balances.ts';
import type {
  EvmReplacementQuote,
  EvmSendQuote,
  LastMaxResult,
  MaxEvmReservation,
  SendResult,
  amountIsLastMax,
  checkReplacementBeforeApproval,
  consumeMinimumFeeRehearsal,
  maxEvmSendDetails,
  minimumFeeRehearsalArmed,
  prepareEvmReplacement,
  prepareEvmSend,
  quoteEndpointChange,
  sendEvmReplacementWithSignature,
  sendEvmWithSignature,
  validateRecipient,
} from '../../wallet/send.ts';
import type { Erc20SendQuote, maxErc20Send, prepareErc20Send } from '../../wallet/send-erc20.ts';
import type { groupForHash, loadPendingRegistry, nonceGroups, replacementSpendingInput } from '../../wallet/pending-transactions.ts';
import type { evaluateBeforeSigning, recordAcceptedSpend, spendingInputForQuote } from '../../wallet/spending-policy.ts';
import type {
  AaChainConfig,
  AaClientBundle,
  AaSendQuote,
  MaxAaReservation,
  createColdOwnerAaClient,
  maxAaErc20Send,
  maxAaSendDetails,
  waitForAaReceipt,
} from '../../wallet/aa.ts';
import type { ColdAaAccount, coldAaRequestExpired, prepareColdAaRequest, quoteColdAa, readColdAaAccount, submitColdAa } from '../../wallet/cold-aa.ts';
import type {
  ColdSignRequest,
  buildColdSignRequest,
  coldSignBroadcastQuote,
  coldSignSummary,
  coldSignTxFromQuote,
  newColdSignRequestId,
} from '../../wallet/cold-signing.ts';
import type { confirmSpendingCheck, spendingGateForQuote } from '../../components/SpendingPolicyViews.tsx';

/**
 * The views of the Cold sign screen, one at a time. The aa-* phases are the
 * smart-account half (wallet/cold-aa.ts).
 */
export type ColdSignPhase =
  | 'form'
  | 'quoting'
  | 'review'
  | 'show'
  | 'sending'
  | 'success'
  | 'aa-review'
  | 'aa-preparing'
  | 'aa-show'
  | 'aa-sending'
  | 'aa-success';

/**
 * The phase each outcome and each progress report leads to. A return to the
 * form from the smart-account half always goes through the hook's
 * aaBackToForm, which also drops the quote, the request and the signature; an
 * outcome that presents a message over the view it is in changes no phase.
 */
export const COLD_SIGN_PHASE_AFTER = {
  /** Every return to the form. */
  back: 'form',
  /** The replacement's quote, made when the screen opens with one. */
  replacement: { quoted: 'review', failed: 'form' },
  /** Review on the regular path. */
  review: { quoting: 'quoting', quoted: 'review', failed: 'form' },
  /** Show for the off-line signer, and Back from it to the review. */
  show: { built: 'show', back: 'review' },
  /** The broadcast of the signed transaction. */
  broadcast: { 'endpoint-changed': 'form', sending: 'sending', sent: 'success', failed: 'show' },
  /** Review from the smart account. */
  smartReview: { quoting: 'quoting', quoted: 'aa-review', failed: 'form' },
  /** The smart account's Show for the off-line signer. */
  smartShow: { preparing: 'aa-preparing', built: 'aa-show' },
  /** The smart account's submission to the bundler (a failure that keeps the request stays on its view). */
  smartSubmit: { sending: 'aa-sending', submitted: 'aa-success', failed: 'aa-show' },
} as const satisfies { back: ColdSignPhase } & Record<
  'replacement' | 'review' | 'show' | 'broadcast' | 'smartReview' | 'smartShow' | 'smartSubmit',
  Record<string, ColdSignPhase>
>;

/** What the regular path signs off-line: a send of the coin or a token, or the replacement of a pending transaction. */
export type ColdQuote = EvmSendQuote | Erc20SendQuote | EvmReplacementQuote;

/** Whether a quote is the replacement of a pending transaction. */
export function isReplacement(q: ColdQuote | null): q is EvmReplacementQuote {
  return q !== null && q.kind === 'evm' && 'replacement' in q;
}

/** What the smart-account success view shows while the receipt is awaited (as the Send screen's). */
export interface ColdAaResult {
  userOpHash: string;
  receiptState: 'pending' | 'found' | 'timeout';
  success: boolean | null;
  txHash: string | null;
}

/** The figure Max last wrote for the smart account, and for which owner and network. */
export interface SmartLastMax {
  text: string;
  owner: string;
  chain: string;
  reserved?: MaxAaReservation;
}

/** The replacement the screen was opened for: the pending transaction's hash and what to do to it. */
export interface ColdSignReplace {
  hash: string;
  action: 'speed-up' | 'cancel';
}

/** The comparison of the endpoint a quote was prepared through with the one the wallet uses now: a sentence when they differ, else null. */
export type EndpointChange = (quotedUrl: string) => Promise<string | null>;

/** The asset of the form: the network's coin (null) or a tracked token. */
type FormToken = FungibleAsset | null;

// ---------------------------------------------------------------------------
// The endpoint a quote was prepared through
// ---------------------------------------------------------------------------

/**
 * Quote pinning, as on the Send screen: the sentence that says the endpoint
 * the wallet would use now is not the one `quotedUrl` came from, or null
 * while it still is. An endpoint that cannot be read counts as none.
 */
export async function endpointChange(
  quotedUrl: string,
  effects: { getEndpoint: typeof getEndpoint; quoteEndpointChange: typeof quoteEndpointChange; keyChain: string },
): Promise<string | null> {
  const { getEndpoint, quoteEndpointChange, keyChain } = effects;
  let currentUrl: string | null = null;
  try {
    currentUrl = (await getEndpoint(keyChain))?.url ?? null;
  } catch {
    currentUrl = null;
  }
  return quoteEndpointChange(quotedUrl, currentUrl);
}

// ---------------------------------------------------------------------------
// The form: recipient and amount
// ---------------------------------------------------------------------------

/** What Review reads from the form. */
export interface FormInput {
  recipient: string;
  amountText: string;
  /** The decimals of the asset sent (the coin's 18, or the token's). */
  decimals: number;
  token: FormToken;
}

/** A form that cannot be reviewed: the recipient's sentence, or the amount's error. */
export type FormRefusal = { kind: 'invalid-recipient'; detail: string } | { kind: 'invalid-amount'; error: unknown };

/** The recipient checked and the amount read, in that order, or the refusal of the first that fails. */
function checkForm(
  input: FormInput,
  effects: { validateRecipient: typeof validateRecipient; parseUnits: typeof parseUnits; keyChain: string },
): FormRefusal | { kind: 'ok'; to: string; amount: bigint } {
  const { validateRecipient, parseUnits, keyChain } = effects;
  const validation = validateRecipient(keyChain, input.recipient);
  if (!validation.ok) return { kind: 'invalid-recipient', detail: validation.error };
  let amount: bigint;
  try {
    amount = parseUnits(input.amountText, input.decimals);
    if (amount <= 0n) throw new Error('Enter an amount greater than zero.');
  } catch (error) {
    return { kind: 'invalid-amount', error };
  }
  return { kind: 'ok', to: validation.normalized, amount };
}

// ---------------------------------------------------------------------------
// The regular path
// ---------------------------------------------------------------------------

/**
 * The replacement's quote, made when the screen opens with one: the pending
 * transaction must still be listed for the watched address on the active
 * network, and is priced exactly as Activity's card does.
 */
export async function quoteReplacement(
  input: { target: ColdSignReplace; from: string; caip2: string; keyChain: string },
  effects: {
    loadPendingRegistry: typeof loadPendingRegistry;
    nonceGroups: typeof nonceGroups;
    groupForHash: typeof groupForHash;
    getEndpoint: typeof getEndpoint;
    prepareEvmReplacement: typeof prepareEvmReplacement;
    /** This wallet's refusal of a replacement (send.ts ReplacementRefusedError), whose sentence is shown as it is. */
    refused: (message: string) => Error;
  },
): Promise<{ kind: 'quoted'; quote: EvmReplacementQuote; url: string } | { kind: 'failed'; error: unknown }> {
  const { loadPendingRegistry, nonceGroups, groupForHash, getEndpoint, prepareEvmReplacement, refused } = effects;
  const { target, from, caip2, keyChain } = input;
  try {
    const reg = await loadPendingRegistry();
    const group = groupForHash(nonceGroups(reg.records, caip2, from), target.hash);
    if (!group) throw refused('This transaction is no longer listed as pending on this phone. Nothing was prepared.');
    const url = (await getEndpoint(keyChain))?.url ?? null;
    if (!url) throw new Error('No network endpoint is configured for this network.');
    const quote = await prepareEvmReplacement(url, group, target.action, caip2);
    return { kind: 'quoted', quote, url };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * Review on the regular path: the form checked, then the Send screen's quote
 * through the same endpoint and failover rule. `lastMax` reads the figure Max
 * last wrote at the moment it is needed; a native amount still equal to it
 * is quoted as a Max (lowered with a note if the fee rose).
 */
export async function reviewRegular(
  input: FormInput & { from: string; caip2: string; keyChain: string; lastMax: () => LastMaxResult | null },
  effects: {
    validateRecipient: typeof validateRecipient;
    parseUnits: typeof parseUnits;
    withEndpoint: typeof withEndpoint;
    prepareErc20Send: typeof prepareErc20Send;
    prepareEvmSend: typeof prepareEvmSend;
    amountIsLastMax: typeof amountIsLastMax;
    minimumFeeRehearsalArmed: typeof minimumFeeRehearsalArmed;
  },
  progress: () => void,
): Promise<FormRefusal | { kind: 'quoted'; quote: EvmSendQuote | Erc20SendQuote; url: string } | { kind: 'failed'; error: unknown }> {
  const { validateRecipient, parseUnits, withEndpoint, prepareErc20Send, prepareEvmSend, amountIsLastMax, minimumFeeRehearsalArmed } = effects;
  const { amountText, token, from, caip2, keyChain, lastMax } = input;
  const form = checkForm(input, { validateRecipient, parseUnits, keyChain });
  if (form.kind !== 'ok') return form;
  const { to, amount } = form;
  progress();
  try {
    // The Send screen's quotes, through the same endpoint and failover rule.
    const outcome = await withEndpoint<EvmSendQuote | Erc20SendQuote>(keyChain, (ep: UsableEndpoint) => {
      const last = lastMax();
      return token
        ? prepareErc20Send({
            url: ep.url,
            from,
            to,
            contract: token.assetId.reference,
            amount,
            symbol: token.symbol,
            decimals: token.decimals,
            chainCaip2: token.assetId.chainId,
          })
        : // Settings → Developer's one-shot minimum-fee rehearsal (test networks
          // only; prepareEvmSend ignores it elsewhere), so a cold-signed send
          // can be left pending to rehearse a cold-signed Speed up / Cancel.
          prepareEvmSend(ep.url, from, to, amount, undefined, caip2, {
            fromMax: amountIsLastMax(last, { text: amountText, from, chainId: keyChain }),
            // What Max reserved, so a lowered amount says why (send.ts maxAdjustmentReason).
            ...(amountIsLastMax(last, { text: amountText, from, chainId: keyChain }) && last?.reserved ? { maxReserved: last.reserved } : {}),
            ...(minimumFeeRehearsalArmed(caip2) ? { minimumFee: true } : {}),
          });
    });
    return { kind: 'quoted', quote: outcome.value, url: outcome.endpoint.url };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * Max on the regular path, with the Send screen's own rule and functions:
 * the coin's balance less the worst-case fee (send.ts maxEvmSendDetails), or
 * a token's full balance, refused when the coin cannot cover the fee
 * (send-erc20.ts maxErc20Send). The recipient, when valid, is used for the
 * estimate. Returns the amount as the form writes it and, for the coin, what
 * was reserved for the fee.
 */
export async function maxRegular(
  input: { recipient: string; token: FormToken; decimals: number; from: string; keyChain: string },
  effects: {
    validateRecipient: typeof validateRecipient;
    withEndpoint: typeof withEndpoint;
    maxErc20Send: typeof maxErc20Send;
    maxEvmSendDetails: typeof maxEvmSendDetails;
    formatUnits: typeof formatUnits;
  },
): Promise<{ kind: 'max'; text: string; reserved: MaxEvmReservation | null } | { kind: 'failed'; error: unknown }> {
  const { validateRecipient, withEndpoint, maxErc20Send, maxEvmSendDetails, formatUnits } = effects;
  const { recipient, token, decimals, from, keyChain } = input;
  try {
    const validation = validateRecipient(keyChain, recipient);
    const to = validation.ok ? validation.normalized : undefined;
    let max: bigint;
    let reserved: MaxEvmReservation | null = null;
    if (token) {
      max = (await withEndpoint(keyChain, (ep) => maxErc20Send(ep.url, from, token.assetId.reference, to, token.assetId.chainId))).value;
      if (max <= 0n) throw new Error(`Your ${token.symbol} balance is zero.`);
    } else {
      const details = (await withEndpoint(keyChain, (ep) => maxEvmSendDetails(ep.url, from, to))).value;
      max = details.amount;
      reserved = details.reserved;
    }
    if (max <= 0n) throw new Error('Balance is too small to cover the network fee.');
    return { kind: 'max', text: formatUnits(max, decimals, decimals), reserved };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * "Show for the off-line signer" on the regular path: the spending limits
 * first, BEFORE the request exists (the off-line signer signs what it is
 * shown) — for a replacement its fee, checked and confirmed as on Activity's
 * card; otherwise the Send screen's gate, whose throw is not caught — then
 * the request built and kept (wallet/cold-signing.ts).
 */
export async function showRegular(
  input: { quote: ColdQuote; quotedUrl: string; from: string; caip2: string; nativeSymbol: string },
  effects: {
    replacementSpendingInput: typeof replacementSpendingInput;
    evaluateBeforeSigning: typeof evaluateBeforeSigning;
    confirmSpendingCheck: typeof confirmSpendingCheck;
    spendingGateForQuote: typeof spendingGateForQuote;
    coldSignTxFromQuote: typeof coldSignTxFromQuote;
    coldSignSummary: typeof coldSignSummary;
    buildColdSignRequest: typeof buildColdSignRequest;
    newColdSignRequestId: typeof newColdSignRequestId;
    randomBytes: (n: number) => Uint8Array;
  },
): Promise<
  | { kind: 'spending-unchecked'; error: unknown }
  | { kind: 'over-limit' }
  | { kind: 'built'; request: ColdSignRequest }
  | { kind: 'failed'; error: unknown }
> {
  const {
    replacementSpendingInput,
    evaluateBeforeSigning,
    confirmSpendingCheck,
    spendingGateForQuote,
    coldSignTxFromQuote,
    coldSignSummary,
    buildColdSignRequest,
    newColdSignRequestId,
    randomBytes,
  } = effects;
  const { quote, quotedUrl, from, caip2, nativeSymbol } = input;
  let allowed: boolean;
  if (isReplacement(quote)) {
    const spend = replacementSpendingInput({ fee: quote.fee, from: quote.replacement.from });
    try {
      const check = await evaluateBeforeSigning({
        scope: { chain: caip2, owner: from },
        spender: spend.spender,
        calls: spend.calls,
        fee: spend.fee,
        url: null,
      });
      allowed = await confirmSpendingCheck(check);
    } catch (error) {
      return { kind: 'spending-unchecked', error };
    }
  } else {
    allowed = await spendingGateForQuote({ chain: caip2, owner: from, from, quote, url: quotedUrl });
  }
  if (!allowed) return { kind: 'over-limit' };
  try {
    const tx = coldSignTxFromQuote(quote);
    const summary = coldSignSummary({
      tx,
      from,
      nativeSymbol,
      ...(quote.kind === 'erc20' ? { token: { symbol: quote.symbol, decimals: quote.decimals } } : {}),
      fee: quote.fee,
      ...(isReplacement(quote) ? { replacement: { action: quote.replacement.recordedAction, replaces: quote.replacement.replaces } } : {}),
    });
    const request = buildColdSignRequest({ tx, from, summary, requestId: newColdSignRequestId((n) => randomBytes(n)) });
    return { kind: 'built', request };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * The broadcast of the transaction signed off-line, with the signature the
 * screen checked against its stored request. The endpoint first: the
 * broadcast goes out through the endpoint the quote came from, and only
 * while it is still the one the wallet would use. A replacement is then
 * checked again as Activity's card does (still pending, nonce unused, fees
 * still above every broadcast for this nonce) and recorded for the spending
 * limits once accepted. A minimum-fee rehearsal quote that was sent turns the
 * Developer option off.
 */
export async function broadcastRegular(
  input: { quote: ColdQuote; quotedUrl: string; from: string; caip2: string; explorerTxBase: string; signature: Parameters<typeof sendEvmWithSignature>[3] },
  effects: {
    endpointChange: EndpointChange;
    loadPendingRegistry: typeof loadPendingRegistry;
    nonceGroups: typeof nonceGroups;
    groupForHash: typeof groupForHash;
    refused: (message: string) => Error;
    checkReplacementBeforeApproval: typeof checkReplacementBeforeApproval;
    sendEvmReplacementWithSignature: typeof sendEvmReplacementWithSignature;
    replacementSpendingInput: typeof replacementSpendingInput;
    recordAcceptedSpend: typeof recordAcceptedSpend;
    sendEvmWithSignature: typeof sendEvmWithSignature;
    coldSignBroadcastQuote: typeof coldSignBroadcastQuote;
    consumeMinimumFeeRehearsal: typeof consumeMinimumFeeRehearsal;
  },
  progress: () => void,
): Promise<{ kind: 'endpoint-changed'; message: string } | { kind: 'sent'; sent: SendResult } | { kind: 'failed'; error: unknown }> {
  const {
    endpointChange,
    loadPendingRegistry,
    nonceGroups,
    groupForHash,
    refused,
    checkReplacementBeforeApproval,
    sendEvmReplacementWithSignature,
    replacementSpendingInput,
    recordAcceptedSpend,
    sendEvmWithSignature,
    coldSignBroadcastQuote,
    consumeMinimumFeeRehearsal,
  } = effects;
  const { quote, quotedUrl, from, caip2, explorerTxBase, signature } = input;
  const changed = await endpointChange(quotedUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  progress();
  try {
    let sent: SendResult;
    if (isReplacement(quote)) {
      const reg = await loadPendingRegistry();
      const group = groupForHash(nonceGroups(reg.records, caip2, from), quote.replacement.replaces);
      if (!group) throw refused('This transaction is no longer listed as pending on this phone. Nothing was sent.');
      await checkReplacementBeforeApproval(quotedUrl, quote, group);
      sent = await sendEvmReplacementWithSignature(quotedUrl, from, quote, signature, explorerTxBase);
      const spend = replacementSpendingInput({ fee: quote.fee, from: quote.replacement.from });
      void recordAcceptedSpend({
        scope: { chain: caip2, owner: from },
        spender: spend.spender,
        calls: spend.calls,
        fee: spend.fee,
        ref: sent.txid,
      });
    } else {
      sent = await sendEvmWithSignature(quotedUrl, from, coldSignBroadcastQuote(quote), signature, explorerTxBase);
    }
    consumeMinimumFeeRehearsal(quote);
    return { kind: 'sent', sent };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The smart-account path
// ---------------------------------------------------------------------------

/**
 * The cold-owner bundle of the watched owner's smart account on the given
 * node (refused before any request when the settings are not loaded:
 * wallet/aa.ts createColdOwnerAaClient). The bundle holds no key: its owner
 * is an address.
 */
export function smartBundle(
  input: { config: AaChainConfig | null; owner: string | null; chainIdDecimal: string; nodeUrl: string },
  effects: { createColdOwnerAaClient: typeof createColdOwnerAaClient },
): AaClientBundle {
  const { config, owner, chainIdDecimal, nodeUrl } = input;
  if (!config || !owner) throw new Error('Smart-account settings are not loaded.');
  return effects.createColdOwnerAaClient(config, { nodeUrl, chainId: BigInt(chainIdDecimal), ownerAddress: owner });
}

/** The smart account's address, deployment, balance and deposit, read through the node only (no bundler request). */
export async function readSmartAccount(
  input: { config: AaChainConfig; owner: string; chainIdDecimal: string; keyChain: string },
  effects: { withEndpoint: typeof withEndpoint; createColdOwnerAaClient: typeof createColdOwnerAaClient; readColdAaAccount: typeof readColdAaAccount },
): Promise<{ account: ColdAaAccount | null; error: string | null }> {
  const { withEndpoint, createColdOwnerAaClient, readColdAaAccount } = effects;
  const { config, owner, chainIdDecimal, keyChain } = input;
  try {
    const outcome = await withEndpoint(keyChain, (ep) =>
      readColdAaAccount(createColdOwnerAaClient(config, { nodeUrl: ep.url, chainId: BigInt(chainIdDecimal), ownerAddress: owner }), owner),
    );
    return { account: outcome.value, error: null };
  } catch (e) {
    return { account: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Review from the smart account: the form checked, then the Send screen's
 * smart-account quote (wallet/cold-aa.ts quoteColdAa). A native amount is
 * quoted as a Max only while the form still holds exactly the figure Max
 * wrote for this owner and network (the Send screen's rule, aa.ts fromMax).
 */
export async function reviewSmart(
  input: FormInput & { owner: string; caip2: string; keyChain: string; lastMax: () => SmartLastMax | null },
  effects: {
    validateRecipient: typeof validateRecipient;
    parseUnits: typeof parseUnits;
    withEndpoint: typeof withEndpoint;
    bundleFor: (nodeUrl: string) => AaClientBundle;
    quoteColdAa: typeof quoteColdAa;
  },
  progress: () => void,
): Promise<FormRefusal | { kind: 'quoted'; bundle: AaClientBundle; quote: AaSendQuote; url: string } | { kind: 'failed'; error: unknown }> {
  const { validateRecipient, parseUnits, withEndpoint, bundleFor, quoteColdAa } = effects;
  const { amountText, token, owner, caip2, keyChain, lastMax } = input;
  const form = checkForm(input, { validateRecipient, parseUnits, keyChain });
  if (form.kind !== 'ok') return form;
  const { to, amount } = form;
  const last = lastMax();
  const fromMax = last !== null && last.text === amountText && last.owner === owner && last.chain === caip2;
  progress();
  try {
    const outcome = await withEndpoint(keyChain, async (ep) => {
      const bundle = bundleFor(ep.url);
      const lastNow = lastMax();
      const quote = await quoteColdAa(
        bundle,
        owner,
        token
          ? {
              kind: 'erc20',
              token: {
                contract: token.assetId.reference,
                recipient: to,
                symbol: token.symbol,
                decimals: token.decimals,
                chainCaip2: token.assetId.chainId,
                amount,
              },
            }
          : {
              kind: 'native',
              to,
              amount,
              fromMax,
              // What Max reserved, so a lowered amount says why (aa.ts
              // prepareAaCalls option maxReserved, send.ts maxAdjustmentReason).
              ...(fromMax && lastNow?.reserved ? { maxReserved: lastNow.reserved } : {}),
            },
      );
      return { bundle, quote };
    });
    return { kind: 'quoted', bundle: outcome.value.bundle, quote: outcome.value.quote, url: outcome.endpoint.url };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * Max from the smart account, with the Send screen's smart-account rules
 * (aa.ts maxAaSendDetails: the balance less a 1-wei transfer's worst-case
 * fee, keeping what it reserved; maxAaErc20Send: the whole token balance
 * when the account's coin covers the fee).
 */
export async function maxSmart(
  input: { recipient: string; token: FormToken; decimals: number; owner: string; keyChain: string },
  effects: {
    validateRecipient: typeof validateRecipient;
    withEndpoint: typeof withEndpoint;
    bundleFor: (nodeUrl: string) => AaClientBundle;
    maxAaErc20Send: typeof maxAaErc20Send;
    maxAaSendDetails: typeof maxAaSendDetails;
    formatUnits: typeof formatUnits;
  },
): Promise<{ kind: 'max'; text: string; reserved: MaxAaReservation | undefined } | { kind: 'failed'; error: unknown }> {
  const { validateRecipient, withEndpoint, bundleFor, maxAaErc20Send, maxAaSendDetails, formatUnits } = effects;
  const { recipient, token, decimals, owner, keyChain } = input;
  try {
    const validation = validateRecipient(keyChain, recipient);
    const to = validation.ok ? validation.normalized : owner;
    const { amount: max, reserved } = (
      await withEndpoint(keyChain, async (ep): Promise<{ amount: bigint; reserved?: MaxAaReservation }> => {
        const bundle = bundleFor(ep.url);
        return token
          ? {
              amount: await maxAaErc20Send(bundle, owner, {
                contract: token.assetId.reference,
                recipient: to,
                symbol: token.symbol,
                decimals: token.decimals,
                chainCaip2: token.assetId.chainId,
              }),
            }
          : maxAaSendDetails(bundle, owner, to);
      })
    ).value;
    if (max <= 0n) throw new Error(token ? `The smart account's ${token.symbol} balance is zero.` : 'The smart account balance is too small to cover the network fee.');
    return { kind: 'max', text: formatUnits(max, decimals, decimals), reserved };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * The smart account's "Show for the off-line signer": the endpoint the quote
 * came from must still be the wallet's, then the spending limits (before the
 * request exists; a throw is not caught), then the engine prepares the
 * operation exactly as it would before a signature and builds the request
 * (wallet/cold-aa.ts prepareColdAaRequest). The quote is used up here.
 */
export async function showSmart(
  input: { bundle: AaClientBundle; quote: AaSendQuote; quotedUrl: string; owner: string; caip2: string; nativeSymbol: string },
  effects: {
    endpointChange: EndpointChange;
    spendingGateForQuote: typeof spendingGateForQuote;
    prepareColdAaRequest: typeof prepareColdAaRequest;
    nowSeconds: () => number;
  },
  progress: () => void,
): Promise<
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'over-limit' }
  | { kind: 'built'; request: ColdUserOpRequest }
  | { kind: 'failed'; error: unknown }
> {
  const { endpointChange, spendingGateForQuote, prepareColdAaRequest, nowSeconds } = effects;
  const { bundle, quote, quotedUrl, owner, caip2, nativeSymbol } = input;
  const changed = await endpointChange(quotedUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  const allowed = await spendingGateForQuote({ chain: caip2, owner, from: owner, quote, url: quotedUrl });
  if (!allowed) return { kind: 'over-limit' };
  progress();
  try {
    const request = await prepareColdAaRequest({ bundle, owner, quote, nowSeconds: nowSeconds(), nativeSymbol });
    return { kind: 'built', request };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * The smart account's submission: an expired request is refused before any
 * request leaves the phone; then the endpoint; then the engine re-checks the
 * signature against the STORED request, the expiry and the chain, the
 * bundler floor and signedFeeGuard, and only then sends the operation
 * (wallet/cold-aa.ts submitColdAa, which counts the spend before the
 * broadcast). Once the bundler accepted it the spend is recorded (found
 * already counted, so nothing is added twice).
 */
export async function submitSmart(
  input: { bundle: AaClientBundle; request: ColdUserOpRequest; quote: AaSendQuote; signatureText: string; quotedUrl: string | null; owner: string; caip2: string },
  effects: {
    coldAaRequestExpired: typeof coldAaRequestExpired;
    nowSeconds: () => number;
    endpointChange: EndpointChange;
    submitColdAa: typeof submitColdAa;
    spendingInputForQuote: typeof spendingInputForQuote;
    recordAcceptedSpend: typeof recordAcceptedSpend;
  },
  progress: () => void,
): Promise<
  | { kind: 'expired' }
  | { kind: 'nothing' }
  | { kind: 'endpoint-changed'; message: string }
  | { kind: 'submitted'; userOpHash: string }
  | { kind: 'failed'; error: unknown }
> {
  const { coldAaRequestExpired, nowSeconds, endpointChange, submitColdAa, spendingInputForQuote, recordAcceptedSpend } = effects;
  const { bundle, request, quote, signatureText, quotedUrl, owner, caip2 } = input;
  if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };
  if (!quotedUrl) return { kind: 'nothing' };
  const changed = await endpointChange(quotedUrl);
  if (changed) return { kind: 'endpoint-changed', message: changed };
  progress();
  try {
    const { userOpHash } = await submitColdAa({
      bundle,
      request,
      quote,
      signatureText,
      nowSeconds: nowSeconds(),
      // Counted before the broadcast (kept when the outcome is unknown).
      spend: { chain: caip2, owner, ...spendingInputForQuote(quote, owner) },
    });
    void recordAcceptedSpend({
      scope: { chain: caip2, owner },
      ...spendingInputForQuote(quote, owner),
      ref: userOpHash,
    });
    return { kind: 'submitted', userOpHash };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/** What waiting for the operation's receipt gave: the receipt's summary, or a time-out (any failure of the wait). */
export type ReceiptOutcome = { kind: 'found'; summary: { success: boolean | null; txHash: string | null } } | { kind: 'timeout' };

/** The operation's receipt, waited for after the success view is shown. */
export async function waitForOperation(
  input: { bundle: AaClientBundle; userOpHash: string },
  effects: { waitForAaReceipt: typeof waitForAaReceipt },
): Promise<ReceiptOutcome> {
  let summary: { success: boolean | null; txHash: string | null };
  try {
    ({ summary } = await effects.waitForAaReceipt(input.bundle, input.userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }));
  } catch {
    return { kind: 'timeout' };
  }
  return { kind: 'found', summary };
}

/**
 * The success view's result once a receipt wait ends: changed only while it
 * still shows the operation `userOpHash` (a late answer for another
 * operation changes nothing).
 */
export function receiptApplied(prev: ColdAaResult | null, userOpHash: string, outcome: ReceiptOutcome): ColdAaResult | null {
  if (!(prev && prev.userOpHash === userOpHash)) return prev;
  if (outcome.kind === 'timeout') return { ...prev, receiptState: 'timeout' };
  return { ...prev, receiptState: 'found', success: outcome.summary.success, txHash: outcome.summary.txHash };
}

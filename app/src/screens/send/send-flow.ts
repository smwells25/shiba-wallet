/**
 * The Send screen's send step, apart from its layout and from React.
 *
 * The Send screen (../SendScreen.tsx) prepares a quote on Review and shows
 * it on a confirm view; its Send button (or, for a smart-account quote, the
 * Approve button under the pre-prompt guard) runs `sendStep`. The step is the
 * same for every family (Ethereum and its test networks, a token, an NFT,
 * Bitcoin, Bitcoin signet, Dogecoin, Solana) and every source (the regular
 * account, an imported key, the smart account with the owner's key, with the
 * network fee in USDC, or signed with a passkey), and it runs its gates in
 * this order:
 *
 *   1. the quote's endpoint compared with the one the wallet would use now
 *      (a change refuses and asks for a fresh quote);
 *   2. for a smart-account quote, the bundler's check of the quote before
 *      any approval (a refusal quotes again);
 *   3. for an EVM send, the spending limits;
 *   4. for a passkey quote, the send itself (the platform's passkey prompt
 *      is its user verification; there is no device prompt and no key);
 *   5. otherwise the device prompt, then (smart account) the "approved"
 *      stage, then the wallet's signWith, inside which the send is made.
 *
 * The step RECEIVES everything it uses: the screen's values at the moment of
 * the press (the quote, the address and the endpoint it was prepared for,
 * the route's chain, the network profile, the smart-account bundle's ref),
 * and its effects (the wallet's signWith, the device prompt, the endpoint's
 * read, the senders, the spending gate, the state setters, the alert, the
 * stage function, the texts). It sets the screen's state through those
 * setters in the order the screen set it before this module existed.
 *
 * No key is read here. The key is opened only inside the wallet's signWith,
 * which the screen hands in, and signWith is called only after the device
 * prompt was approved. This file imports types only: it loads nothing of
 * React Native, the key vault, storage or the network, so the checks load it
 * under Node as it is (scripts/check-send-flow.mjs holds the whole screen to
 * a record of what it did before this module existed, and holds this file's
 * imports).
 */
import type { Dispatch, SetStateAction } from 'react';
import type { DerivedAccount } from '@shiba-wallet/core';
import type { TokenGasChargeAboveLimitError } from '@shiba-wallet/chains-evm';
import type { NetworkEndpoint, getEndpoint } from '../../config/networks.ts';
import type { EvmChainProfile } from '../../config/evm-chain.ts';
import type { t, tx } from '../../i18n/index.ts';
import type { requireLocalAuth } from '../../wallet/biometric.ts';
import type { utxoSignChainFor } from '../../wallet/bitcoin-signet.ts';
import type { isBroadcastOutcomeUnknown } from '../../wallet/broadcast-outcome.ts';
import type {
  SendQuote,
  SendResult,
  consumeMinimumFeeRehearsal,
  minimumFeeRehearsalOf,
  quoteEndpointChange,
  sendEvm,
  sendSol,
  sendUtxo,
} from '../../wallet/send.ts';
import type { Erc20SendQuote, sendErc20 } from '../../wallet/send-erc20.ts';
import type { NftSendParams, NftSendQuote, sendNft } from '../../wallet/send-nft.ts';
import type { invalidateNftCache } from '../../wallet/nfts.ts';
import type {
  AaChainConfig,
  AaClientBundle,
  AaGasEstimateSource,
  AaSendQuote,
  aaQuoteHasPrePromptEstimate,
  checkAaQuoteBeforeApproval,
  describeAaError,
  sendAa,
  sendApprovalPromptTitle,
  waitForAaReceipt,
} from '../../wallet/aa.ts';
import type { describeTokenGasError, tokenGasChargeFromReceipt } from '../../wallet/token-gas.ts';
import type { spendingGateForQuote } from '../../wallet/spending-gate.ts';
import type { recordAcceptedSpend, spendingInputForQuote } from '../../wallet/spending-policy.ts';
import type { invalidateAccountDelegation } from '../../wallet/delegation.ts';
import type { PasskeyBundle, sendPasskeyCalls } from '../../wallet/passkeys.ts';
import type { PrePromptStep, afterDeviceApproval } from '../../wallet/pre-prompt-guard.ts';
import type { userOpResendFor } from '../../wallet/pending-transactions.ts';

/** The quote on the confirm view, of any family. */
export type SendStepQuote = SendQuote | AaSendQuote | Erc20SendQuote | NftSendQuote;

/** The views the step moves the screen to. */
export type SendStepPhase = 'form' | 'confirm' | 'sending' | 'success';

/** What the smart-account success view shows, as the screen holds it. */
export type SendAaResult = {
  userOpHash: string;
  receiptState: 'pending' | 'found' | 'timeout';
  success: boolean | null;
  txHash: string | null;
  tokenGasCharge?: bigint | null;
};

/**
 * The wallet's signWith (wallet/WalletContext.tsx): it opens the key of the
 * active account for `chainId`, refuses unless that key controls exactly
 * `expectAddress`, and hands the signer to `fn` for one operation.
 */
export type SignWith = <T>(
  chainId: string,
  expectAddress: string,
  fn: (account: DerivedAccount) => Promise<T>,
) => Promise<T>;

/** The screen's values at the moment of the press. */
export interface SendStepInput {
  /** The quote on the confirm view (null when there is none). */
  quote: SendStepQuote | null;
  /** The address the quote was prepared for (the smart account's owner on that path). */
  quotedFrom: string | null;
  /** The endpoint URL the quote was prepared through. */
  quotedUrl: string | null;
  /** The route: the slot's chain id. */
  route: { params: { chainId: string } };
  /** The slot's endpoint as the screen last read it (its network names the UTXO and Solana network). */
  endpoint: NetworkEndpoint | null | undefined;
  /** The active EVM network's profile. */
  evmChain: Pick<EvmChainProfile, 'caip2' | 'displaySymbol' | 'explorerTxBase'>;
  /** The smart-account configuration (its bundler URL names the bundler in an error). */
  aaConfig: Pick<AaChainConfig, 'bundlerUrl'> | null;
  /** The smart-account bundle the quote was prepared with, read at each gate as the screen read it. */
  aaBundle: { readonly current: AaClientBundle | null };
  /** The active account (its index names the NFT gallery's cache). */
  activeAccount: { index: number } | null | undefined;
  /** The NFT's route parameters (its name is in the device prompt). */
  nftParams: Pick<NftSendParams, 'name'> | undefined;
  /** The amount's symbol and decimals, and the native coin's decimals. */
  symbol: string;
  decimals: number;
  nativeDecimals: number;
  /** The UTXO engine's backend options for the slot's endpoint. */
  utxoOptions: Parameters<typeof sendUtxo>[4];
}

/** Everything the step does that reaches outside it, handed in by the screen. */
export interface SendStepEffects {
  // The wallet and the device.
  signWith: SignWith;
  requireLocalAuth: typeof requireLocalAuth;
  afterDeviceApproval: typeof afterDeviceApproval;
  // The endpoint and the senders.
  getEndpoint: typeof getEndpoint;
  sendEvm: typeof sendEvm;
  sendErc20: typeof sendErc20;
  sendNft: typeof sendNft;
  sendSol: typeof sendSol;
  sendUtxo: typeof sendUtxo;
  checkAaQuoteBeforeApproval: typeof checkAaQuoteBeforeApproval;
  sendAa: typeof sendAa;
  sendPasskeyCalls: typeof sendPasskeyCalls;
  waitForAaReceipt: typeof waitForAaReceipt;
  // The spending limits, and the records kept after a send.
  spendingGateForQuote: typeof spendingGateForQuote;
  spendingInputForQuote: typeof spendingInputForQuote;
  recordAcceptedSpend: typeof recordAcceptedSpend;
  consumeMinimumFeeRehearsal: typeof consumeMinimumFeeRehearsal;
  invalidateNftCache: typeof invalidateNftCache;
  invalidateAccountDelegation: typeof invalidateAccountDelegation;
  resendFor: (q: AaSendQuote) => ReturnType<typeof userOpResendFor>;
  rememberUserOperation: (q: AaSendQuote, userOpHash: string, gasEstimateSource?: AaGasEstimateSource) => void;
  // What the step reads of a quote, a receipt or an error.
  quoteEndpointChange: typeof quoteEndpointChange;
  aaQuoteHasPrePromptEstimate: typeof aaQuoteHasPrePromptEstimate;
  utxoSignChainFor: typeof utxoSignChainFor;
  minimumFeeRehearsalOf: typeof minimumFeeRehearsalOf;
  tokenGasChargeFromReceipt: typeof tokenGasChargeFromReceipt;
  isBroadcastOutcomeUnknown: typeof isBroadcastOutcomeUnknown;
  TokenGasChargeAboveLimitError: typeof TokenGasChargeAboveLimitError;
  // The words: the prompt's title, the alerts' titles and the errors' descriptions.
  t: typeof t;
  tx: typeof tx;
  sendApprovalPromptTitle: typeof sendApprovalPromptTitle;
  QUOTE_ENDPOINT_CHANGED_TITLE: string;
  describeError: (e: unknown, minimumFeeRehearsal?: boolean) => { title: string; detail: string };
  describeAaError: typeof describeAaError;
  describeTokenGasError: typeof describeTokenGasError;
  // The screen.
  Alert: { alert: (title: string, message?: string) => void };
  onReview: () => Promise<void>;
  setPhase: (phase: SendStepPhase) => void;
  setQuote: (quote: null) => void;
  setQuotedUrl: (url: null) => void;
  setFormError: (error: string) => void;
  setResult: (result: SendResult) => void;
  setAaResult: Dispatch<SetStateAction<SendAaResult | null>>;
  setResendPinParam: (pin: null) => void;
}

/** The send step (see the header): from the press of Send or Approve to the success view or a refusal. */
export async function sendStep(input: SendStepInput, effects: SendStepEffects, step: PrePromptStep): Promise<void> {
  const {
    quote,
    quotedFrom,
    quotedUrl,
    route,
    endpoint,
    evmChain,
    aaConfig,
    aaBundle,
    activeAccount,
    nftParams,
    symbol,
    decimals,
    nativeDecimals,
    utxoOptions,
  } = input;
  const {
    signWith,
    requireLocalAuth,
    afterDeviceApproval,
    getEndpoint,
    sendEvm,
    sendErc20,
    sendNft,
    sendSol,
    sendUtxo,
    checkAaQuoteBeforeApproval,
    sendAa,
    sendPasskeyCalls,
    waitForAaReceipt,
    spendingGateForQuote,
    spendingInputForQuote,
    recordAcceptedSpend,
    consumeMinimumFeeRehearsal,
    invalidateNftCache,
    invalidateAccountDelegation,
    resendFor,
    rememberUserOperation,
    quoteEndpointChange,
    aaQuoteHasPrePromptEstimate,
    utxoSignChainFor,
    minimumFeeRehearsalOf,
    tokenGasChargeFromReceipt,
    isBroadcastOutcomeUnknown,
    TokenGasChargeAboveLimitError,
    t,
    tx,
    sendApprovalPromptTitle,
    QUOTE_ENDPOINT_CHANGED_TITLE,
    describeError,
    describeAaError,
    describeTokenGasError,
    Alert,
    onReview,
    setPhase,
    setQuote,
    setQuotedUrl,
    setFormError,
    setResult,
    setAaResult,
    setResendPinParam,
  } = effects;
  if (!quote || !quotedFrom || !quotedUrl) return;
  // Quote pinning: the quote is one endpoint's answer. If the wallet would
  // now use a different endpoint (failover elsewhere in the app, or a
  // Settings change), refuse and ask for a fresh quote — never patch it.
  let currentUrl: string | null = null;
  try {
    currentUrl = (await getEndpoint(route.params.chainId))?.url ?? null;
  } catch {
    currentUrl = null;
  }
  const endpointChanged = quoteEndpointChange(quotedUrl, currentUrl);
  if (endpointChanged) {
    Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, endpointChanged);
    setQuote(null);
    setQuotedUrl(null);
    setPhase('form');
    return;
  }
  const sendUrl = quotedUrl;
  if (quote.kind === 'aa') {
    // The bundler's fee floor is re-read BEFORE any device check or
    // passkey prompt (aa.ts checkAaQuoteBeforeApproval): when it rose
    // above the reviewed fees, the user is told so and Review quotes
    // again at once, without having approved anything. sendAa and
    // sendPasskeyCalls repeat the check at send time.
    const preBundle = aaBundle.current;
    // The busy line names the bundler's gas estimate only when
    // checkAaQuoteBeforeApproval really runs one: a quote prepareAaCalls
    // made, a passkey quote (which carries that estimate) and a USDC-fee
    // quote through ERC-7677. A Circle USDC-fee quote runs none, because
    // its paymaster stub needs an owner-signed permit, so its check reads
    // only the fee floor ('final').
    step(preBundle && aaQuoteHasPrePromptEstimate(quote) ? 'bundler' : 'final');
    if (preBundle) {
      try {
        await checkAaQuoteBeforeApproval(preBundle.bundler, quote);
      } catch (e) {
        const { title, detail } =
          describeAaError(e, {
            accountType: quote.accountType,
            deployed: quote.deployed,
            sender: quote.sender,
            bundlerUrl: aaConfig?.bundlerUrl ?? null,
          }) ?? describeError(e);
        Alert.alert(title, detail);
        setQuote(null);
        setQuotedUrl(null);
        setPhase('form');
        void onReview();
        return;
      }
    }
  }
  step('final');
  // App-enforced spending limits: after the eth_call or bundler-estimate
  // gate (the button stays disabled until it passed or was overridden) and
  // before the biometric gate. EVM sends only.
  if (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa') {
    const withinLimits = await spendingGateForQuote({
      chain: evmChain.caip2,
      owner: quotedFrom,
      from: quotedFrom,
      quote,
      url: sendUrl,
      authenticateOverride: quote.kind === 'aa' && quote.passkey === true,
    });
    if (!withinLimits) return;
  }
  if (quote.kind === 'aa' && quote.passkey) {
    // Passkey-signed: no app-level biometric gate and no owner key. The
    // platform passkey prompt that runs at submission IS the user
    // verification, and the validator rejects assertions without the UV
    // flag on-chain.
    const bundle = aaBundle.current as PasskeyBundle | null;
    if (!bundle?.passkey) {
      Alert.alert(tx('Not sent'), tx('Passkey session expired; go back and review again.'));
      return;
    }
    setPhase('sending');
    try {
      const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(
        bundle,
        quote,
        {
          chain: evmChain.caip2,
          sender: quote.sender,
          owner: quotedFrom,
          bundler: bundle.bundler,
          kind: 'send',
          resend: resendFor(quote),
        },
        // Counted before the broadcast (kept when the outcome is unknown).
        { chain: evmChain.caip2, owner: quotedFrom, ...spendingInputForQuote(quote, quotedFrom) },
      );
      // The "Send again" pin is used up by this send too (the passkey
      // quote holds it, as the owner path's does).
      setResendPinParam(null);
      // The passkey path bypasses sendAa's listeners: record the accepted
      // operation for the spending limits here (already counted before the
      // broadcast under the same hash, so nothing is added twice).
      void recordAcceptedSpend({
        scope: { chain: evmChain.caip2, owner: quotedFrom },
        ...spendingInputForQuote(quote, quotedFrom),
        ref: userOpHash,
      });
      setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
      rememberUserOperation(quote, userOpHash, gasEstimateSource);
      setPhase('success');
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
    } catch (e) {
      const { title, detail } =
        describeAaError(e, { accountType: 'kernel-v3.3', deployed: true }) ?? describeError(e);
      Alert.alert(title, detail);
      // A smart-account quote goes out at most once (aa.ts
      // claimQuoteForSubmission): back to the form, where Review quotes
      // again with fresh fees, instead of a confirm whose button would
      // re-send the old figures.
      setQuote(null);
      setQuotedUrl(null);
      setPhase('form');
    }
    return;
  }
  // Biometric gate: the final send confirmation requires local
  // authentication whenever the device has enrolled biometrics. The title
  // names the QUOTED amount, which is what gets signed: a Max amount the
  // quote lowered (maxAdjustment) differs from the form's text.
  const auth = await requireLocalAuth(
    // An NFT quote exists only in NFT mode (the EOA path), where the
    // route always carries the item's name; the token-id wording is a
    // type-level fallback only.
    quote.kind === 'nft'
      ? t(quote.standard === 'erc1155' ? 'prompt.send.nftCount' : 'prompt.send.nft', {
          count: quote.standard === 'erc1155' ? quote.amount.toString() : '',
          item: nftParams?.name ?? t('prompt.send.nftToken', { tokenId: quote.tokenId.toString(), contract: quote.contract }),
        })
      : quote.kind === 'aa'
        ? sendApprovalPromptTitle(quote, evmChain.displaySymbol, nativeDecimals)
        : sendApprovalPromptTitle(quote, symbol, decimals),
  );
  if (!auth.ok) {
    Alert.alert(tx('Not sent'), auth.message);
    return;
  }
  // A smart-account confirm shows the 'approved' line while the signing key
  // is prepared (pre-prompt-guard.ts afterDeviceApproval). A
  // regular-account confirm has no guard or line.
  if (quote.kind === 'aa') await afterDeviceApproval(step);
  setPhase('sending');
  try {
    if (quote.kind === 'aa') {
      const bundle = aaBundle.current;
      if (!bundle) {
        throw new Error('Smart-account session expired; go back and review again.');
      }
      const { userOpHash } = await signWith(route.params.chainId, quotedFrom, (signer) =>
        sendAa(bundle, signer, quote, { kind: 'send', resend: resendFor(quote) }),
      );
      // The "Send again" pin is used up by this send.
      setResendPinParam(null);
      setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
      setPhase('success');
      // Poll for the receipt in the background; the success screen shows
      // "bundling…" until it lands (or the poll times out — the op may
      // still be included later, the userOpHash stays the lookup key).
      void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
        ({ raw, summary }) => {
          // The operation carried the EIP-7702 upgrade: re-read the
          // account's status now that it is included.
          if (quote.eip7702?.upgrade) invalidateAccountDelegation(quote.sender);
          // USDC fee: the actual charge from the paymaster's event in the receipt.
          const tokenGasCharge = quote.tokenGas
            ? (tokenGasChargeFromReceipt(raw, {
                userOpHash,
                paymaster: quote.tokenGas.paymaster,
                token: quote.tokenGas.token,
                sender: quote.sender,
              })?.actualTokenNeeded ?? null)
            : undefined;
          setAaResult((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  receiptState: 'found',
                  success: summary.success,
                  txHash: summary.txHash,
                  ...(tokenGasCharge !== undefined ? { tokenGasCharge } : {}),
                }
              : prev,
          );
        },
        () =>
          setAaResult((prev) =>
            prev && prev.userOpHash === userOpHash
              ? { ...prev, receiptState: 'timeout' }
              : prev,
          ),
      );
      return;
    }
    // A UTXO send quoted on Bitcoin signet is signed with the signet key
    // (coin type 1; wallet/bitcoin-signet.ts utxoSignChainFor); the signer
    // check refuses unless that key controls exactly the quoted address.
    const signChainId = quote.kind === 'utxo' ? utxoSignChainFor(route.params.chainId, endpoint?.network.chainId) : route.params.chainId;
    const sent = await signWith(signChainId, quotedFrom, async (signer) => {
      // Token transfer: value 0, to = token contract, data = transfer
      // calldata — through the same sendEvm signing/broadcast path.
      if (quote.kind === 'erc20') return sendErc20(sendUrl, signer, quote);
      // NFT transfer: value 0, to = NFT contract, data = safeTransferFrom
      // calldata — through the same sendEvm signing/broadcast path.
      if (quote.kind === 'nft') return sendNft(sendUrl, signer, quote, evmChain.explorerTxBase);
      if (quote.kind === 'evm') return sendEvm(sendUrl, signer, quote, evmChain.explorerTxBase);
      if (quote.kind === 'sol') return sendSol(sendUrl, signer, quote, endpoint?.network.chainId);
      return sendUtxo(sendUrl, signChainId, signer, quote, utxoOptions);
    });
    setResult(sent);
    // One-shot: a minimum-fee rehearsal quote that was just sent turns the
    // Developer option off (a cancelled confirm never gets here).
    consumeMinimumFeeRehearsal(quote);
    // The gallery's cached list is stale once an NFT left the account.
    if (quote.kind === 'nft' && activeAccount) {
      invalidateNftCache(activeAccount.index, evmChain.caip2);
    }
    setPhase('success');
  } catch (e) {
    // USDC fee: the charge would now exceed the amount the user approved.
    // Nothing was signed above that amount and nothing was sent; back to
    // the form so Review shows the new worst case.
    if (quote.kind === 'aa' && quote.tokenGas && e instanceof TokenGasChargeAboveLimitError) {
      const described = describeTokenGasError(e, quote.tokenGas);
      setQuote(null);
      setQuotedUrl(null);
      setFormError(described ? `${described.title}\n${described.detail}` : e.message);
      setPhase('form');
      return;
    }
    const { title, detail } =
      (quote.kind === 'aa' && quote.tokenGas ? describeTokenGasError(e, quote.tokenGas) : null) ??
      (quote.kind === 'aa'
        ? describeAaError(e, {
            accountType: quote.accountType,
            deployed: quote.deployed,
            sender: quote.sender,
            bundlerUrl: aaConfig?.bundlerUrl ?? null,
          })
        : null) ?? describeError(e, minimumFeeRehearsalOf(quote) !== null);
    Alert.alert(title, detail);
    if (quote.kind === 'aa' || isBroadcastOutcomeUnknown(e)) {
      // The smart-account quote was used up by this attempt (a bundler
      // refusal, or the fee rose since the review): the retry must
      // re-quote, so return to the form rather than to a confirm whose
      // button would send the same figures again. The same for a regular
      // transaction whose broadcast got no answer in time: its quote is
      // never broadcast again (send.ts broadcastRecorded) and Activity's
      // pending list says what happened.
      setQuote(null);
      setQuotedUrl(null);
      setPhase('form');
      return;
    }
    setPhase('confirm');
  }
}

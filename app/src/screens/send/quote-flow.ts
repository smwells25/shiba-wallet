/**
 * The Send screen's quoting, apart from its layout and from React: the
 * Review (the quote the confirm view shows) and Max (the largest amount the
 * form can send), for every family and source.
 *
 * The Send screen (../SendScreen.tsx) runs `reviewStep` when Review is
 * pressed and `maxStep` when Max is pressed. Both RECEIVE everything they
 * use: the screen's values at the moment of the press (the endpoint, the
 * recipient's validation and name, the amount text, the token or NFT, the
 * smart-account choices, the Max records) and its effects (the endpoint's
 * resolution and failover, the quote and Max functions of each family, the
 * bundles, the state setters, the words). They set the screen's state
 * through those setters in the order the screen set it before this module
 * existed.
 *
 * Nothing here signs or asks the device: a quote is prepared, never sent
 * (the send is ./send-flow.ts). This file imports types only: it loads
 * nothing of React Native, the key vault, storage or the network, so the
 * checks load it under Node as it is (scripts/check-send-flow.mjs holds the
 * whole screen to a record of what it did before this module existed, and
 * holds this file's imports).
 */
import type { FungibleAsset } from '@shiba-wallet/core';
import type { NetworkEndpoint, UsableEndpoint, withEndpoint } from '../../config/networks.ts';
import type { EvmChainProfile } from '../../config/evm-chain.ts';
import type { tx } from '../../i18n/index.ts';
import type { utxoNetworkForEndpoint } from '../../wallet/bitcoin-signet.ts';
import type {
  LastMaxResult,
  MaxEvmReservation,
  SendQuote,
  amountIsLastMax,
  maxEvmSendDetails,
  maxSolSend,
  maxUtxoSend,
  minimumFeeRehearsalArmed,
  prepareEvmSend,
  prepareSolSend,
  prepareUtxoSend,
  repriceTokenQuoteAtMinimumFee,
  validateRecipient,
} from '../../wallet/send.ts';
import type { Erc20SendQuote, maxErc20Send, prepareErc20Send } from '../../wallet/send-erc20.ts';
import type { NftSendQuote, maxNft1155Send, parseNftAmount, prepareNftSend } from '../../wallet/send-nft.ts';
import type {
  AaChainConfig,
  AaClientBundle,
  AaResendPin,
  AaSendQuote,
  AaSendScreenLanes,
  LastAaMaxResult,
  aaErc20TransferCalls,
  aaResendNeedsSameWay,
  describeAaError,
  effectiveAaAccountType,
  maxAaErc20Send,
  maxAaSendDetails,
  prepareAaErc20Send,
  prepareAaSend,
  retitleQuoteFailure,
} from '../../wallet/aa.ts';
import type {
  describeTokenGasError,
  maxAaTokenGasErc20Send,
  maxAaTokenGasSend,
  prepareAaTokenGasErc20Send,
  prepareAaTokenGasSend,
} from '../../wallet/token-gas.ts';
import type { PasskeyBundle, maxPasskeySendDetails, passkeyLaneKey, preparePasskeyCalls } from '../../wallet/passkeys.ts';
import type { describeNameError, ensRegistryFor, recheckRecipientName } from '../../wallet/ens-names.ts';
import type { simulationTransport } from '../../wallet/simulation.ts';
import type { EnsNameView } from '../../components/PaymentRequestViews.tsx';

/** The quote the Review prepares, of any family. */
export type QuoteStepQuote = SendQuote | AaSendQuote | Erc20SendQuote | NftSendQuote;

/** The name the Review checked again, as the confirm view shows it. */
export type ReviewedName = { name: string; address: string; registryLabel: string };

/** The NFT of the route, parsed (null outside NFT mode or when the route's id is invalid). */
export type QuoteStepNft = {
  chainId: string;
  contract: string;
  tokenId: bigint;
  standard: Parameters<typeof prepareNftSend>[0]['standard'];
  indexedBalance: bigint;
};

/** A Max record of the screen (a React ref): read and written by the steps at the moment they run. */
export type MaxRecord<T> = { current: T | null };

/** The screen's values at the moment of the press, shared by the Review and Max. */
export interface QuoteStepValues {
  /** The slot's endpoint URL as the screen last read it (null while none is known). */
  url: string | null;
  /** The route: the slot's chain id. */
  route: { params: { chainId: string } };
  /** The account of the slot (its address quotes and owns the smart account). */
  account: { address: string };
  /** The recipient as validated (null while the field is empty or a name is not yet resolved). */
  validation: ReturnType<typeof validateRecipient> | null;
  /** The decimals the amount is read and written in (Max's). */
  decimals: number;
  /** The tracked token of token mode (null for the native coin). */
  token: FungibleAsset | null | undefined;
  /** The NFT of NFT mode. */
  nft: QuoteStepNft | null;
  /** The smart-account choices of the form: the smart account, the USDC fee, the passkey. */
  aaActive: boolean;
  tokenGasActive: boolean;
  passkeyActive: boolean;
  /** The smart account's type and configuration (they name the bundler in an error). */
  aaType: ReturnType<typeof effectiveAaAccountType> | null;
  aaConfig: Pick<AaChainConfig, 'bundlerUrl'> | null;
  /** The Max records: what Max last wrote on the regular, smart-account and USDC-fee paths. */
  lastEvmMax: MaxRecord<LastMaxResult>;
  lastAaMax: MaxRecord<LastAaMaxResult>;
  lastTokenGasMax: MaxRecord<LastMaxResult>;
}

/** The values only the Review reads (it reads no decimals of the screen's: a token's come with the token). */
export interface ReviewStepValues extends Omit<QuoteStepValues, 'decimals'> {
  /** The amount field's text. */
  amountText: string;
  /** The slot's network as the screen last read it. */
  network: NetworkEndpoint['network'] | undefined;
  /** The name in the recipient field, its lookup and the registry it was looked up in. */
  nameKey: string | null;
  nameView: EnsNameView | null;
  nameState: { key: string; view: EnsNameView; url: string | null } | null;
  nameRegistry: ReturnType<typeof ensRegistryFor>;
  /** The active EVM network's profile. */
  evmChain: Pick<EvmChainProfile, 'caip2'>;
  /** The smart-account bundle the send will use, written by the Review. */
  aaBundle: MaxRecord<AaClientBundle>;
  /** The EVM slot's chain id (names are looked up there). */
  EVM_CHAIN_ID: string;
}

/** Everything both steps do that reaches outside them, handed in by the screen. */
export interface QuoteStepEffects {
  // The endpoint, resolved now, and the failover rule of the screen.
  currentEndpoint: () => Promise<UsableEndpoint>;
  viaFailover: <T>(start: UsableEndpoint, operation: (ep: UsableEndpoint) => Promise<T>) => Promise<{ value: T; used: UsableEndpoint }>;
  utxoNetworkFor: (ep: NetworkEndpoint | null | undefined) => ReturnType<typeof utxoNetworkForEndpoint>;
  utxoOptionsFor: (ep: NetworkEndpoint | null | undefined) => Parameters<typeof prepareUtxoSend>[5];
  // The smart account's bundles and the "Send again" pin.
  buildAaBundle: (nodeUrl?: string | null) => AaClientBundle;
  buildPasskeyBundle: (nodeUrl?: string | null) => Promise<PasskeyBundle>;
  aaResendPin: () => AaResendPin | null;
  aaResendNeedsSameWay: typeof aaResendNeedsSameWay;
  passkeyLaneKey: typeof passkeyLaneKey;
  sendScreenLanes: () => AaSendScreenLanes;
  // The failure's words and where they are shown.
  showQuoteFailure: (described: { title: string; detail: string; technical?: string }) => void;
  retitleQuoteFailure: typeof retitleQuoteFailure;
  describeError: (e: unknown, minimumFeeRehearsal?: boolean) => { title: string; detail: string; technical?: string };
  describeAaError: typeof describeAaError;
  describeTokenGasError: typeof describeTokenGasError;
  // The screen's state.
  setFormError: (error: string | null) => void;
}

/** What only Max does, handed in by the screen. */
export interface MaxStepEffects extends QuoteStepEffects {
  // The figure written into the amount field.
  exact: (amount: bigint, decimals: number) => string;
  maxNft1155Send: typeof maxNft1155Send;
  maxAaTokenGasErc20Send: typeof maxAaTokenGasErc20Send;
  maxAaTokenGasSend: typeof maxAaTokenGasSend;
  maxAaErc20Send: typeof maxAaErc20Send;
  maxPasskeySendDetails: typeof maxPasskeySendDetails;
  maxAaSendDetails: typeof maxAaSendDetails;
  maxErc20Send: typeof maxErc20Send;
  maxEvmSendDetails: typeof maxEvmSendDetails;
  maxSolSend: typeof maxSolSend;
  maxUtxoSend: typeof maxUtxoSend;
  setMaxBusy: (busy: boolean) => void;
  setAmountText: (text: string) => void;
}

/** What only the Review does, handed in by the screen. */
export interface ReviewStepEffects extends QuoteStepEffects {
  // The "Send again" pin of the USDC-fee and passkey quotes.
  resendOption: () => { resendOf?: AaResendPin };
  // The name checked again.
  withEndpoint: typeof withEndpoint;
  simulationTransport: typeof simulationTransport;
  recheckRecipientName: typeof recheckRecipientName;
  describeNameError: typeof describeNameError;
  NAME_NOT_USABLE_SENTENCE: string;
  // The amount.
  parseAmount: () => bigint;
  parseNftAmount: typeof parseNftAmount;
  amountIsLastMax: typeof amountIsLastMax;
  // The quotes of each family.
  prepareNftSend: typeof prepareNftSend;
  prepareAaTokenGasErc20Send: typeof prepareAaTokenGasErc20Send;
  prepareAaTokenGasSend: typeof prepareAaTokenGasSend;
  preparePasskeyCalls: typeof preparePasskeyCalls;
  aaErc20TransferCalls: typeof aaErc20TransferCalls;
  prepareAaErc20Send: typeof prepareAaErc20Send;
  prepareAaSend: typeof prepareAaSend;
  prepareErc20Send: typeof prepareErc20Send;
  minimumFeeRehearsalArmed: typeof minimumFeeRehearsalArmed;
  repriceTokenQuoteAtMinimumFee: typeof repriceTokenQuoteAtMinimumFee;
  prepareEvmSend: typeof prepareEvmSend;
  prepareSolSend: typeof prepareSolSend;
  prepareUtxoSend: typeof prepareUtxoSend;
  // The words.
  tx: typeof tx;
  // The screen's state.
  setQuotedName: (name: ReviewedName | null) => void;
  setPhase: (phase: 'form' | 'quoting' | 'confirm') => void;
  setNameState: (state: { key: string; view: EnsNameView; url: string | null }) => void;
  setQuote: (quote: QuoteStepQuote) => void;
  setQuotedFrom: (address: string) => void;
  setQuotedUrl: (url: string) => void;
  setOverrideSimulation: (on: boolean) => void;
}

/** Max (see the header): the largest amount the form can send, written into the amount field, or the reason it cannot. */
export async function maxStep(input: QuoteStepValues, effects: MaxStepEffects): Promise<void> {
  const {
    url,
    route,
    account,
    validation,
    decimals,
    token,
    nft,
    aaActive,
    tokenGasActive,
    passkeyActive,
    aaType,
    aaConfig,
    lastEvmMax,
    lastAaMax,
    lastTokenGasMax,
  } = input;
  const {
    currentEndpoint,
    viaFailover,
    utxoNetworkFor,
    utxoOptionsFor,
    buildAaBundle,
    buildPasskeyBundle,
    aaResendPin,
    aaResendNeedsSameWay,
    passkeyLaneKey,
    sendScreenLanes,
    showQuoteFailure,
    retitleQuoteFailure,
    describeError,
    describeAaError,
    describeTokenGasError,
    setFormError,
    exact,
    maxNft1155Send,
    maxAaTokenGasErc20Send,
    maxAaTokenGasSend,
    maxAaErc20Send,
    maxPasskeySendDetails,
    maxAaSendDetails,
    maxErc20Send,
    maxEvmSendDetails,
    maxSolSend,
    maxUtxoSend,
    setMaxBusy,
    setAmountText,
  } = effects;
  if (!url) return;
  setMaxBusy(true);
  setFormError(null);
  lastEvmMax.current = null;
  lastAaMax.current = null;
  lastTokenGasMax.current = null;
  try {
    const start = await currentEndpoint();
    let max: bigint;
    // What the native EOA Max reserved for the fee (send.ts maxEvmSendDetails).
    let evmReserved: MaxEvmReservation | null = null;
    if (nft) {
      // ERC-1155 Max = the on-chain balance (gas is paid in ETH, so it
      // never reduces the number of copies). ERC-721 has no amount field.
      const { value: held } = await viaFailover(start, (ep) =>
        maxNft1155Send(ep.url, account.address, nft.contract, nft.tokenId),
      );
      if (held <= 0n) throw new Error('This account holds none of this item on-chain.');
      setAmountText(held.toString());
      return;
    }
    if (aaActive) {
      // Smart-account Max: full smart-account balance under sponsorship,
      // else balance minus the worst-case fee of a 1-wei probe. In
      // token mode: the smart account's full token balance, refused when
      // its ETH cannot cover the fee.
      if (!validation?.ok) {
        throw new Error('Enter a valid recipient first — the max depends on it.');
      }
      if (tokenGasActive) {
        // Network fee in USDC: native Max = the smart account's full ETH
        // balance (no ETH pays for gas); USDC Max = its USDC balance minus
        // the worst-case fee; another token's Max = its full balance.
        // A USDC-fee send goes out on lane 0 only.
        const sameWay = aaResendNeedsSameWay(aaResendPin(), 0n);
        if (sameWay) throw sameWay;
        const tbundle = buildAaBundle(start.url);
        if (token) {
          max = await maxAaTokenGasErc20Send(
            tbundle,
            account.address,
            {
              contract: token.assetId.reference,
              recipient: validation.normalized,
              symbol: token.symbol,
              decimals: token.decimals,
              chainCaip2: token.assetId.chainId,
            },
            { acceptsErc7677: true },
          );
          if (max <= 0n) {
            throw new Error(`The smart account's ${token.symbol} balance cannot cover the amount and the network fee.`);
          }
        } else {
          // The recipient is passed so the USDC-fee check prices the
          // transfer to it (token-gas.ts maxAaTokenGasSend); the amount is
          // still the whole ETH balance.
          max = await maxAaTokenGasSend(tbundle, account.address, { acceptsErc7677: true, to: validation.normalized });
          if (max <= 0n) throw new Error('The smart account holds no ETH to send.');
        }
        const tgText = exact(max, decimals);
        lastTokenGasMax.current = { text: tgText, from: account.address, chainId: route.params.chainId };
        setAmountText(tgText);
        return;
      }
      if (passkeyActive) {
        // Passkey path: the passkey's own quote (nonce key, stub, padding)
        // prices the fee; tokens use the full token balance.
        // A passkey send goes out on the passkey's own key only.
        const pbundle = await buildPasskeyBundle(start.url);
        const sameWay = aaResendNeedsSameWay(aaResendPin(), passkeyLaneKey(pbundle));
        if (sameWay) throw sameWay;
        const pkAccount = pbundle.passkey.record.account;
        if (token) {
          max = await maxAaErc20Send(pbundle, pkAccount, {
            contract: token.assetId.reference,
            recipient: validation.normalized,
            symbol: token.symbol,
            decimals: token.decimals,
            chainCaip2: token.assetId.chainId,
          });
          if (max <= 0n) throw new Error(`The smart account's ${token.symbol} balance is zero.`);
        } else {
          // A 1-wei probe to the real recipient, falling back to value 0
          // only when that fails (passkeys.ts maxPasskeySendDetails). The
          // passkey quote has no Max trim, so the reservation is not kept.
          max = (await maxPasskeySendDetails(pbundle, validation.normalized)).amount;
          if (max <= 0n) throw new Error('The smart account balance cannot cover the network fee.');
        }
        setAmountText(exact(max, decimals));
        return;
      }
      const bundle = buildAaBundle(start.url);
      if (token) {
        max = await maxAaErc20Send(
          bundle,
          account.address,
          {
            contract: token.assetId.reference,
            recipient: validation.normalized,
            symbol: token.symbol,
            decimals: token.decimals,
            chainCaip2: token.assetId.chainId,
          },
          { lanes: sendScreenLanes() },
        );
        if (max <= 0n) throw new Error(`The smart account's ${token.symbol} balance is zero.`);
      } else {
        const details = await maxAaSendDetails(bundle, account.address, validation.normalized, { lanes: sendScreenLanes() });
        max = details.amount;
        if (max <= 0n) throw new Error('The smart account balance cannot cover the network fee.');
        // What the smart-account Max reserved for the fee (aa.ts
        // maxAaSendDetails), so a lowered amount at Review says why.
        lastAaMax.current = {
          text: exact(max, decimals),
          from: account.address,
          chainId: route.params.chainId,
          reserved: details.reserved,
        };
      }
    } else if (token) {
      // Token max = the full token balance: the fee is paid in ETH, so
      // it never reduces the token amount. maxErc20Send refuses (with a
      // plain "Not enough ETH" error) when the ETH balance cannot cover
      // the worst-case fee for transferring that balance.
      max = (
        await viaFailover(start, (ep) =>
          maxErc20Send(
            ep.url,
            account.address,
            token.assetId.reference,
            validation?.ok ? validation.normalized : undefined,
            token.assetId.chainId,
          ),
        )
      ).value;
      if (max <= 0n) throw new Error(`Your ${token.symbol} balance is zero.`);
    } else if (start.network.kind === 'evm-jsonrpc') {
      const details = (
        await viaFailover(start, (ep) =>
          maxEvmSendDetails(ep.url, account.address, validation?.ok ? validation.normalized : undefined),
        )
      ).value;
      max = details.amount;
      evmReserved = details.reserved;
    } else if (start.network.kind === 'solana-jsonrpc') {
      max = (await viaFailover(start, (ep) => maxSolSend(ep.url, account.address))).value;
    } else {
      // UTXO max depends on the recipient's output size, so it needs a
      // valid recipient first.
      if (!validation?.ok) {
        throw new Error('Enter a valid recipient first — the max depends on it.');
      }
      const normalized = validation.normalized;
      const { value: swept } = await viaFailover(start, (ep) =>
        maxUtxoSend(ep.url, utxoNetworkFor(ep), account.address, normalized, utxoOptionsFor(ep)),
      );
      max = swept.amount;
    }
    if (max <= 0n) throw new Error('Balance is too small to cover the network fee.');
    const maxText = exact(max, decimals);
    if (!aaActive && !token && start.network.kind === 'evm-jsonrpc') {
      lastEvmMax.current = {
        text: maxText,
        from: account.address,
        chainId: route.params.chainId,
        ...(evmReserved ? { reserved: evmReserved } : {}),
      };
    }
    setAmountText(maxText);
  } catch (e) {
    showQuoteFailure(
      retitleQuoteFailure(
        (tokenGasActive ? describeTokenGasError(e) : null) ??
          (aaActive && aaType
            ? describeAaError(e, { accountType: aaType, deployed: null, bundlerUrl: aaConfig?.bundlerUrl ?? null })
            : null) ??
          describeError(e),
      ),
    );
  } finally {
    setMaxBusy(false);
  }
}

/** The Review (see the header): the name checked again, the amount read, the quote prepared and the confirm shown, or the reason it cannot be. */
export async function reviewStep(input: ReviewStepValues, effects: ReviewStepEffects): Promise<void> {
  const {
    url,
    route,
    account,
    validation,
    token,
    nft,
    aaActive,
    tokenGasActive,
    passkeyActive,
    aaType,
    aaConfig,
    lastEvmMax,
    lastAaMax,
    lastTokenGasMax,
    amountText,
    network,
    nameKey,
    nameView,
    nameState,
    nameRegistry,
    evmChain,
    aaBundle,
    EVM_CHAIN_ID,
  } = input;
  const {
    currentEndpoint,
    viaFailover,
    utxoNetworkFor,
    utxoOptionsFor,
    buildAaBundle,
    buildPasskeyBundle,
    aaResendPin,
    aaResendNeedsSameWay,
    passkeyLaneKey,
    sendScreenLanes,
    showQuoteFailure,
    retitleQuoteFailure,
    describeError,
    describeAaError,
    describeTokenGasError,
    setFormError,
    resendOption,
    withEndpoint,
    simulationTransport,
    recheckRecipientName,
    describeNameError,
    NAME_NOT_USABLE_SENTENCE,
    parseAmount,
    parseNftAmount,
    amountIsLastMax,
    prepareNftSend,
    prepareAaTokenGasErc20Send,
    prepareAaTokenGasSend,
    preparePasskeyCalls,
    aaErc20TransferCalls,
    prepareAaErc20Send,
    prepareAaSend,
    prepareErc20Send,
    minimumFeeRehearsalArmed,
    repriceTokenQuoteAtMinimumFee,
    prepareEvmSend,
    prepareSolSend,
    prepareUtxoSend,
    tx,
    setQuotedName,
    setPhase,
    setNameState,
    setQuote,
    setQuotedFrom,
    setQuotedUrl,
    setOverrideSimulation,
  } = effects;
  if (!url || !network) return;
  setFormError(null);
  setQuotedName(null);
  // A name: it must have resolved (the full address is on screen), and it
  // is resolved again now; a different answer stops the review and shows
  // the new address instead (ens-names.ts recheckRecipientName).
  let reviewedName: { name: string; address: string; registryLabel: string } | null = null;
  if (nameKey) {
    if (!nameView || nameView.status !== 'resolved' || !nameRegistry.ok) {
      // The refusal itself is already under the recipient field; repeating
      // it here would show the same sentence twice.
      setFormError(
        nameView?.status === 'refused'
          ? NAME_NOT_USABLE_SENTENCE
          : tx('Wait until the name has been looked up and its address is shown.'),
      );
      return;
    }
    const shown = nameView;
    const registryChainId = nameRegistry.chainId;
    setPhase('quoting');
    try {
      const { value: recheck } = await withEndpoint(EVM_CHAIN_ID, (ep) =>
        recheckRecipientName(
          simulationTransport(ep.url),
          { name: shown.name, address: shown.address, chainId: registryChainId },
          shown.registryLabel,
        ),
      );
      if (recheck.kind !== 'same') {
        setNameState({
          key: nameKey,
          url: nameState?.url ?? null,
          view:
            recheck.kind === 'changed'
              ? {
                  status: 'resolved',
                  name: recheck.resolution.name,
                  address: recheck.resolution.address,
                  registryLabel: shown.registryLabel,
                }
              : { status: 'refused', name: shown.name, message: recheck.message },
        });
        setFormError(recheck.message);
        setPhase('form');
        return;
      }
    } catch (e) {
      setFormError(describeNameError(e, shown.name, shown.registryLabel));
      setPhase('form');
      return;
    }
    // Back to the form state; the quote below sets 'quoting' again.
    setPhase('form');
    reviewedName = { name: shown.name, address: shown.address, registryLabel: shown.registryLabel };
  }
  if (!validation?.ok) {
    setFormError(validation ? validation.error : tx('Enter a recipient address.'));
    return;
  }
  let amount: bigint;
  try {
    amount = nft
      ? parseNftAmount(amountText, nft.standard, nft.indexedBalance)
      : parseAmount();
  } catch (e) {
    setFormError(e instanceof Error ? e.message : tx('Invalid amount.'));
    return;
  }
  setPhase('quoting');
  try {
    const start = await currentEndpoint();
    const recipientAddress = validation.normalized;
    let next: SendQuote | AaSendQuote | Erc20SendQuote | NftSendQuote;
    // The URL the quote comes from; the send must go out through it.
    let quoteUrl = start.url;
    if (nft) {
      // NFT mode: EOA path only, ACTIVE chain. The quote re-checks
      // ownership on-chain, checks the ETH balance against the fee, and
      // pre-flights the exact safeTransferFrom calldata via eth_call.
      const quoted = await viaFailover(start, (ep) =>
        prepareNftSend({
          url: ep.url,
          from: account.address,
          to: recipientAddress,
          contract: nft.contract,
          tokenId: nft.tokenId,
          standard: nft.standard,
          amount,
          expectedCaip2: evmChain.caip2,
          nftCaip2: nft.chainId,
        }),
      );
      next = quoted.value;
      quoteUrl = quoted.used.url;
    } else if (aaActive) {
      // Experimental ERC-4337 path: quote from the smart account through
      // the bundler estimate (see ../wallet/aa.ts) — a native transfer,
      // or in token mode ONE transfer call executed by the smart account
      // (no approve: the account moves its own tokens). The bundle is kept
      // for the send + receipt poll so all three use the same transports.
      // The smart-account paths are not failed over: their errors can come
      // from the bundler as well as the node, and charging a bundler
      // refusal to the node endpoint would be wrong. They quote through
      // the endpoint resolved just now and are pinned to it like the rest.
      // "Send again" of an operation that went out beside a
      // waiting one cannot take its place with a fee paid in USDC or with
      // the passkey signer (they never go out beside another), so it is
      // refused before any quote rather than risking both being included.
      // It is refused whenever the earlier operation's key is not
      // the one this route signs on (a USDC fee: lane 0; the passkey: its
      // own key, checked once its bundle is built below), and the quote
      // functions hold the pin themselves (its key and its nonce).
      const sameWay = tokenGasActive ? aaResendNeedsSameWay(aaResendPin(), 0n) : null;
      if (sameWay) throw sameWay;
      if (tokenGasActive) {
        // Network fee in USDC. Circle's paymaster is quoted WITHOUT a
        // bundler estimate (the estimation stub needs a permit signed by
        // the account, so estimation runs after the biometric gate); the
        // ERC-7677 source (Pimlico's paymaster) needs no permit, so its
        // quote runs the stub and the bundler estimate now. Either way the
        // confirm shows the worst case, which caps what can be charged.
        const tbundle = buildAaBundle(start.url);
        aaBundle.current = tbundle;
        const tgFromMax = amountIsLastMax(lastTokenGasMax.current, {
          text: amountText,
          from: account.address,
          chainId: route.params.chainId,
        });
        next = token
          ? await prepareAaTokenGasErc20Send(
              tbundle,
              account.address,
              {
                contract: token.assetId.reference,
                recipient: validation.normalized,
                amount,
                symbol: token.symbol,
                decimals: token.decimals,
                chainCaip2: token.assetId.chainId,
              },
              { fromMax: tgFromMax, acceptsErc7677: true, ...resendOption() },
            )
          : await prepareAaTokenGasSend(tbundle, account.address, validation.normalized, amount, {
              fromMax: tgFromMax,
              acceptsErc7677: true,
              ...resendOption(),
            });
        setQuotedName(reviewedName);
        setQuote(next);
        setQuotedFrom(account.address);
        setQuotedUrl(quoteUrl);
        setOverrideSimulation(false);
        setPhase('confirm');
        return;
      }
      if (passkeyActive) {
        // Passkey-signed operation from the SAME smart account: quoted with
        // the passkey nonce key and stub signature (passkeys.ts).
        const pbundle = await buildPasskeyBundle(start.url);
        const passkeySameWay = aaResendNeedsSameWay(aaResendPin(), passkeyLaneKey(pbundle));
        if (passkeySameWay) throw passkeySameWay;
        aaBundle.current = pbundle;
        next = token
          ? await preparePasskeyCalls(
              pbundle,
              aaErc20TransferCalls(token.assetId.reference, validation.normalized, amount),
              {
                tokenSpend: { contract: token.assetId.reference, amount, symbol: token.symbol },
                displayTo: validation.normalized,
                token: {
                  contract: token.assetId.reference,
                  recipient: validation.normalized,
                  amount,
                  symbol: token.symbol,
                  decimals: token.decimals,
                },
                ...resendOption(),
              },
            )
          : await preparePasskeyCalls(
              pbundle,
              [{ to: validation.normalized, value: amount, data: new Uint8Array(0) }],
              resendOption(),
            );
        setQuotedName(reviewedName);
        setQuote(next);
        setQuotedFrom(account.address);
        setQuotedUrl(quoteUrl);
        setOverrideSimulation(false);
        setPhase('confirm');
        return;
      }
      const bundle = buildAaBundle(start.url);
      aaBundle.current = bundle;
      next = token
        ? await prepareAaErc20Send(
            bundle,
            account.address,
            {
              contract: token.assetId.reference,
              recipient: validation.normalized,
              amount,
              symbol: token.symbol,
              decimals: token.decimals,
              chainCaip2: token.assetId.chainId,
            },
            { lanes: sendScreenLanes() },
          )
        : await prepareAaSend(bundle, account.address, validation.normalized, amount, {
            // The Send screen's own send may go out beside a waiting one.
            lanes: sendScreenLanes(),
            fromMax: amountIsLastMax(lastAaMax.current, {
              text: amountText,
              from: account.address,
              chainId: route.params.chainId,
            }),
            // What Max reserved, so a lowered amount says why (aa.ts
            // prepareAaCalls option maxReserved, send.ts maxAdjustmentReason).
            ...(amountIsLastMax(lastAaMax.current, {
              text: amountText,
              from: account.address,
              chainId: route.params.chainId,
            }) && lastAaMax.current?.reserved
              ? { maxReserved: lastAaMax.current.reserved }
              : {}),
          });
    } else if (token) {
      // ERC-20 token mode, EOA path. Quote checks the token balance,
      // checks the ETH balance against the fee, and pre-flights the
      // transfer calldata through eth_call.
      // Settings → Developer's minimum-fee rehearsal (test networks only,
      // one-shot): the token quote is re-priced at a max fee and a priority
      // fee of 1 wei, below the base fee (send.ts repriceTokenQuoteAtMinimumFee,
      // which returns the quote unchanged on any other network).
      const rehearse = minimumFeeRehearsalArmed(evmChain.caip2);
      const quoted = await viaFailover(start, async (ep) => {
        const tokenQuote = await prepareErc20Send({
          url: ep.url,
          from: account.address,
          to: recipientAddress,
          contract: token.assetId.reference,
          amount,
          symbol: token.symbol,
          decimals: token.decimals,
          chainCaip2: token.assetId.chainId,
        });
        return rehearse
          ? repriceTokenQuoteAtMinimumFee(ep.url, tokenQuote, { to: tokenQuote.contract, value: 0n, data: tokenQuote.data })
          : tokenQuote;
      });
      next = quoted.value;
      quoteUrl = quoted.used.url;
    } else if (start.network.kind === 'evm-jsonrpc') {
      // The endpoint's eth_chainId must match the ACTIVE EVM chain
      // (mainnet 1 / Sepolia 11155111) — the modes can never mix.
      const fromMax = amountIsLastMax(lastEvmMax.current, {
        text: amountText,
        from: account.address,
        chainId: route.params.chainId,
      });
      // minimumFee: Settings → Developer's one-shot rehearsal (prepareEvmSend
      // honours it only on a verified test network).
      const minimumFee = minimumFeeRehearsalArmed(evmChain.caip2);
      const quoted = await viaFailover(start, (ep) =>
        prepareEvmSend(ep.url, account.address, recipientAddress, amount, undefined, evmChain.caip2, {
          fromMax,
          // What Max reserved, so a lowered amount says why (send.ts maxAdjustmentReason).
          ...(fromMax && lastEvmMax.current?.reserved ? { maxReserved: lastEvmMax.current.reserved } : {}),
          ...(minimumFee ? { minimumFee } : {}),
        }),
      );
      next = quoted.value;
      quoteUrl = quoted.used.url;
    } else if (start.network.kind === 'solana-jsonrpc') {
      const quoted = await viaFailover(start, (ep) =>
        prepareSolSend(ep.url, account.address, recipientAddress, amount),
      );
      next = quoted.value;
      quoteUrl = quoted.used.url;
    } else {
      const quoted = await viaFailover(start, (ep) =>
        prepareUtxoSend(ep.url, utxoNetworkFor(ep), account.address, recipientAddress, amount, utxoOptionsFor(ep)),
      );
      next = quoted.value;
      quoteUrl = quoted.used.url;
    }
    setQuotedName(reviewedName);
    setQuote(next);
    setQuotedFrom(account.address);
    setQuotedUrl(quoteUrl);
    setOverrideSimulation(false);
    setPhase('confirm');
  } catch (e) {
    // Nothing has been signed or sent while a quote is prepared: the
    // generic failure title says so (retitleQuoteFailure).
    showQuoteFailure(
      retitleQuoteFailure(
        (tokenGasActive ? describeTokenGasError(e) : null) ??
          (aaActive && aaType
            ? describeAaError(e, { accountType: aaType, deployed: null, bundlerUrl: aaConfig?.bundlerUrl ?? null })
            : null) ??
          describeError(e),
      ),
    );
    setPhase('form');
  }
}

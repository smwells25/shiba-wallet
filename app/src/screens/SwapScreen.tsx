import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { typeScale } from '../theme-tokens';
import { ScrollView } from '../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { formatAssetId } from '@shiba-wallet/core';
import type { FungibleAsset } from '@shiba-wallet/core';
import type { SwapQuote } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, ImportedKeyNotice, WarningBox, screenStyle, switchColors, useFieldLabels } from '../components';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { localize, t, tx } from '../i18n/index';
import {
  callWithFailover,
  getEndpoint,
  reportEndpointFailure,
  withEndpoint,
  type NetworkEndpoint,
  type UsableEndpoint,
} from '../config/networks';
import { OfflineNotice, TechnicalDetail } from '../wallet/connectivity';
import { sanitizeEndpointMessage } from '../config/endpoint-probe';
import { useTheme, type Theme } from '../theme';
import { maskedSpokenProps } from '../a11y';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { RiskWarnings } from '../components/RiskWarnings';
import { SpendingPolicyNotice, spendingGateForQuote } from '../components/SpendingPolicyViews';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import {
  fetchNativeBalance,
  formatBalanceDisplay,
  formatUnits,
  parseUnits,
  spokenAmount,
} from '../wallet/balances';
import { fetchErc20Balance } from '../wallet/erc20';
import { listTokens } from '../wallet/tokens';
import {
  EVM_CHAIN_ID,
  QUOTE_ENDPOINT_CHANGED_TITLE,
  describeSendError,
  quoteEndpointChange,
  sendEvm,
  type EvmSendQuote,
  type SendResult,
} from '../wallet/send';
import {
  DEFAULT_SLIPPAGE_BPS,
  NATIVE_TOKEN_ADDRESS,
  SLIPPAGE_CHOICES_BPS,
  assertSellBalance,
  checkAllowance,
  describeSwapFailure,
  estimateSwapFee,
  fetchSwapQuote,
  getSwapConfig,
  impliedRate,
  isQuoteStale,
  prepareAaSwap,
  prepareApproveSend,
  prepareSwapSend,
  validateSlippageBps,
  waitForAllowance,
  type SwapConfig,
  type SwapQuoteView,
} from '../wallet/swap';
import {
  KERNEL_BUNDLER_NOTE,
  PREVIEW_AA_BATCH_NOTE,
  aaAccountTypeLabel,
  aaSenderLabel,
  createAaClientFromConfig,
  checkAaQuoteBeforeApproval,
  describeAaError,
  effectiveAaAccountType,
  getAaConfig,
  isAaConfigured,
  resolveAaSender,
  sendAa,
  waitForAaReceipt,
  type AaChainConfig,
  type AaClientBundle,
  type AaSendQuote,
} from '../wallet/aa';
import { PREVIEW_AA_NOTE } from '../wallet/simulation';
import { Eip7702QuoteNotice } from '../components/DelegationViews';
import { AaDepositNote } from '../components/AaDepositNote';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../components/TransactionNoteField';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../wallet/pre-prompt-guard';
import { usePrices } from '../wallet/usePrices';
import { fiatLine, formatFiat, nativePriceAssetId, tokenPriceAssetId } from '../wallet/prices';

type Props = NativeStackScreenProps<RootStackParamList, 'Swap'>;

type Phase =
  | 'form'
  | 'quoting'
  | 'review'
  | 'preparing'
  | 'approve'
  | 'approving'
  | 'confirm'
  | 'sending'
  | 'aa-confirm'
  | 'aa-sending'
  | 'success';

/** 'native' is the chain's own coin (ETH); tokens come from the tracked list. */
type SwapAsset = 'native' | FungibleAsset;

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** Full-precision base-unit display (never truncates a traded amount). */
function exact(amount: bigint, decimals: number): string {
  return formatUnits(amount, decimals, decimals);
}

/** Same confirm-screen badge as the send flow (mainnet warning / TESTNET). */
function NetworkBadge({ label, testnet, theme }: { label: string; testnet: boolean; theme: Theme }) {
  if (testnet) {
    return (
      <View style={[styles.badge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
        <Text style={[styles.badgeText, { color: theme.onTestnetFill }]}>
          {t('send.badge.testnet', { label })}
        </Text>
      </View>
    );
  }
  return (
    <View style={[styles.badge, { backgroundColor: theme.dangerSurface, borderColor: theme.danger }]}>
      <Text style={[styles.badgeText, { color: theme.danger }]}>{t('send.badge.mainnet', { label })}</Text>
    </View>
  );
}

/**
 * Swap flow (phase 5, item 1 — Tier 1 feature 34) on the engine's
 * SwapQuoteProvider seam: pick a sell and a buy asset (ETH or any tracked
 * ERC-20 on the ACTIVE chain), quote through 0x with the active chain id
 * and the wallet as taker, then execute the quoted {to, data, value}
 * through the EXISTING EVM send machinery (prepareEvmSend simulation gate,
 * biometric, sendEvm broadcast). ERC-20 sells get a two-step UX when the
 * 0x spender's allowance is short: an exact-amount approve first, through
 * the same machinery. Quotes older than ~60 s are refreshed — never acted
 * on — and the refresh is said out loud.
 *
 * SMART-ACCOUNT MODE (phase 7 item 2): with a verified AA configuration for
 * the active chain, a "Swap from smart account" toggle quotes with the
 * SMART ACCOUNT as the 0x taker and executes ONE UserOperation: for ERC-20
 * sells the atomic batch [approve(exact sell amount), swap], for native
 * sells [swap] (swap.ts aaSwapCalls). Balances are the smart account's;
 * the fee is the bundler's estimate, which is also the pre-flight gate.
 *
 * The whole feature is off with a plain explanation until a 0x API key is
 * verified and saved in Settings → Swaps.
 */
export function SwapScreen({ navigation }: Props) {
  const theme = useTheme();
  // The screen's texts go through the string table (phase 23 item 8).
  useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, signWith, activeAccount } = useWallet();
  const { evmChain, hideAmounts } = usePrefs();
  const account = accounts.find((a) => a.chainId === EVM_CHAIN_ID);

  const [endpoint, setEndpoint] = useState<NetworkEndpoint | null | undefined>(undefined);
  const [config, setConfig] = useState<SwapConfig | null | undefined>(undefined);
  const [tokens, setTokens] = useState<FungibleAsset[]>([]);

  const [phase, setPhase] = useState<Phase>('form');
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [sellAsset, setSellAsset] = useState<SwapAsset>('native');
  const [buyAsset, setBuyAsset] = useState<SwapAsset | null>(null);
  const [amountText, setAmountText] = useState('');
  const [slippageMode, setSlippageMode] = useState<'preset' | 'custom'>('preset');
  const [presetBps, setPresetBps] = useState<number>(DEFAULT_SLIPPAGE_BPS);
  const [customBpsText, setCustomBpsText] = useState('');
  const [sellBalance, setSellBalance] = useState<bigint | null>(null);
  // The sell-side balance read failed (shown as a sentence with Retry);
  // bumping sellBalanceTry re-runs the read.
  const [sellBalanceFailed, setSellBalanceFailed] = useState(false);
  // Sanitised text of the failed balance read, shown as a technical-detail
  // line under the plain sentence (same rule as the Activity screen).
  const [sellBalanceDetail, setSellBalanceDetail] = useState<string | null>(null);
  const [sellBalanceTry, setSellBalanceTry] = useState(0);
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

  // Smart-account mode (see the component comment).
  const [aaConfig, setAaConfig] = useState<AaChainConfig | null>(null);
  const [aaEnabled, setAaEnabled] = useState(false);
  const [aaSender, setAaSender] = useState<string | null>(null);
  const [aaQuote, setAaQuote] = useState<AaSendQuote | null>(null);
  const aaBundle = useRef<AaClientBundle | null>(null);
  // The node URL the smart-account bundle was built with (its quotes come
  // from it, so the send is pinned to it like the EOA path).
  const aaBundleUrl = useRef<string | null>(null);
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

  useEffect(() => {
    navigation.setOptions({ title: tx('Swap') });
  }, [navigation]);

  useEffect(() => {
    let cancelled = false;
    getEndpoint(EVM_CHAIN_ID).then(
      (e) => {
        if (!cancelled) setEndpoint(e ?? null);
      },
      () => {
        if (!cancelled) setEndpoint(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2]);

  useEffect(() => {
    let cancelled = false;
    getSwapConfig().then(
      (c) => {
        if (!cancelled) setConfig(c);
      },
      () => {
        if (!cancelled) setConfig(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Tracked tokens on the ACTIVE chain only: tokens are per chain since
  // phase 13 item 1, so this reads the active profile's own list (the
  // filter below stays as a second guard against another chain's entry).
  useEffect(() => {
    let cancelled = false;
    listTokens(evmChain.caip2).then(
      (list) => {
        if (cancelled) return;
        const active = list.filter((t) => t.assetId.chainId === evmChain.caip2);
        setTokens(active);
        // A token picked on another network (before a mode flip) never
        // stays selected: it is not an asset on this chain. This effect runs
        // only on mount and on a chain change, so the buy side is never kept
        // as the native coin here: if it was, the sell side was a token of
        // the previous chain and has just been reset to the native coin.
        const tokenOnThisChain = (a: SwapAsset | null) =>
          a !== null && a !== 'native' && a.assetId.chainId === evmChain.caip2;
        setSellAsset((prev) => (prev === 'native' || tokenOnThisChain(prev) ? prev : 'native'));
        setBuyAsset((prev) => (tokenOnThisChain(prev) ? prev : (active[0] ?? null)));
      },
      () => {
        if (!cancelled) setTokens([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2]);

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

  const url = endpoint?.url ?? null;
  // The EOA confirm screens' preview and risk checks read the URL the shown
  // quote came from; the smart-account confirm keeps `url`, which is the
  // URL its bundle was built from (a change rebuilds the bundle).
  const confirmUrl = quotedUrl ?? url;
  const aaAvailable =
    aaConfig !== null && isAaConfigured(aaConfig, account?.address) && url !== null;
  // 'kernel-7702' for an account upgraded with EIP-7702 (the account at its
  // own address), else the chain's configured type.
  const aaType = aaConfig ? effectiveAaAccountType(aaConfig, account?.address) : null;
  const aaActive = aaAvailable && aaEnabled;

  // Resolve the smart-account address when the toggle goes on: it is the
  // 0x taker and the holder whose balances count on this path. The toggle
  // handler clears the previous address; nothing is set synchronously here.
  useEffect(() => {
    if (!aaActive || !url || !aaConfig || !activeAccount || !account) {
      aaBundle.current = null;
      aaBundleUrl.current = null;
      return;
    }
    let cancelled = false;
    Promise.resolve()
      .then(() => {
        const bundle = createAaClientFromConfig(aaConfig, {
          nodeUrl: url,
          chainId: BigInt(evmChain.chainIdDecimal),
          accountIndex: activeAccount.index,
          ownerAddress: account.address,
        });
        aaBundle.current = bundle;
        aaBundleUrl.current = url;
        return resolveAaSender(bundle, account.address);
      })
      .then(
        (sender) => {
          if (!cancelled) setAaSender(sender);
        },
        (e) => {
          if (!cancelled) {
            setAaSender(null);
            setFormError(t('swap.error.resolveSmart', { error: e instanceof Error ? e.message : String(e) }));
          }
        },
      );
    return () => {
      cancelled = true;
    };
  }, [aaActive, url, aaConfig, activeAccount, account, evmChain.chainIdDecimal]);

  // The 0x taker and balance holder: the smart account on the AA path.
  const holder = aaActive ? aaSender : (account?.address ?? null);

  const symbolOf = (a: SwapAsset): string => (a === 'native' ? evmChain.displaySymbol : a.symbol);
  const decimalsOf = (a: SwapAsset): number => (a === 'native' ? 18 : a.decimals);
  const addressOf = (a: SwapAsset): string =>
    a === 'native' ? NATIVE_TOKEN_ADDRESS : a.assetId.reference;
  const assetKey = (a: SwapAsset): string => (a === 'native' ? 'native' : formatAssetId(a.assetId));

  // Sell-side balance, refreshed whenever the sell asset (or endpoint)
  // changes; used for the display line and the pre-quote refusal. The shown
  // balance is cleared while rendering as soon as one of its inputs changes
  // (React's "adjust state when a prop changes" pattern), so no frame ever
  // shows the previous asset's balance; the effect below then fetches the
  // new one.
  const [sellBalanceInputs, setSellBalanceInputs] = useState({ url, holder, sellAsset });
  if (
    sellBalanceInputs.url !== url ||
    sellBalanceInputs.holder !== holder ||
    sellBalanceInputs.sellAsset !== sellAsset
  ) {
    setSellBalanceInputs({ url, holder, sellAsset });
    setSellBalance(null);
    setSellBalanceFailed(false);
  }

  useEffect(() => {
    if (!url || !holder) return;
    let cancelled = false;
    void (async () => {
      try {
        // Resolved at call time with the shared failover rule, so a dead
        // default endpoint does not leave the balance line blank.
        const { value: balance } = await withEndpoint(EVM_CHAIN_ID, (ep) =>
          sellAsset === 'native'
            ? fetchNativeBalance('evm-jsonrpc', ep.url, holder)
            : fetchErc20Balance(ep.url, sellAsset.assetId.reference, holder),
        );
        if (!cancelled) setSellBalance(balance);
      } catch (err) {
        if (!cancelled) {
          setSellBalance(null);
          setSellBalanceFailed(true);
          const text = sanitizeEndpointMessage(err instanceof Error ? err.message : String(err));
          setSellBalanceDetail(text === '' ? null : text);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, holder, sellAsset, sellBalanceTry]);

  // Fiat values for the sell and buy amounts (phase 6 item 2). Ids are
  // derived against the ACTIVE chain, so in Sepolia test mode both are null
  // and nothing is priced or shown.
  const priceIdOf = (a: SwapAsset | null): string | null =>
    a === null
      ? null
      : a === 'native'
        ? nativePriceAssetId(EVM_CHAIN_ID, evmChain.caip2)
        : tokenPriceAssetId(a, evmChain.caip2);
  const sellPriceId = priceIdOf(sellAsset);
  const buyPriceId = priceIdOf(buyAsset);
  const { quotes: priceQuotes } = usePrices([sellPriceId, buyPriceId]);
  /** Secondary fiat line for an exact amount, or null (render nothing). */
  const fiatOf = (priceId: string | null, amount: bigint, amountDecimals: number) =>
    priceId
      ? fiatLine(
          formatFiat(priceQuotes.get(priceId), amount, amountDecimals, { hidden: hideAmounts }),
        )
      : null;

  if (!account) {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <Text style={{ color: theme.textMuted }}><T>No Ethereum account.</T></Text>
      </View>
    );
  }
  if (endpoint === undefined || config === undefined) {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  // ------------------------------------------------- feature off (no key)
  if (!config?.apiKey) {
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Swapping trades one asset for another directly from this wallet,
          priced by the 0x aggregator. It is off because no 0x API key is
          configured. Create a free key at dashboard.0x.org, then save it
          under Settings → Swaps — saving verifies the key with one live
          quote request. The key is stored only on this device and sent
          only to api.0x.org.</T>
        </Text>
        <Button title="Open Settings" onPress={() => navigation.navigate('Settings')} />
      </ScrollView>
    );
  }

  const apiKey = config.apiKey;
  const sellSymbol = symbolOf(sellAsset);
  const sellDecimals = decimalsOf(sellAsset);
  const quote: SwapQuote | null =
    quoteView && quoteView.result.ok ? quoteView.result.quote : null;
  const buySymbol = buyAsset ? symbolOf(buyAsset) : '';
  const buyDecimals = buyAsset ? decimalsOf(buyAsset) : 0;

  const currentSlippageBps = (): number =>
    slippageMode === 'custom' ? validateSlippageBps(customBpsText) : presetBps;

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
    setPhase('quoting');
    try {
      const view = await requote();
      if (view && !view.result.ok) {
        setFormError(describeSwapFailure(view.result));
        setPhase('form');
        return;
      }
      setPhase('review');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tx('The quote request failed.'));
      setPhase('form');
    }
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
    if (isQuoteStale(quoteView.quotedAt)) {
      setPhase('quoting');
      try {
        const view = await requote();
        if (view && !view.result.ok) {
          setFormError(describeSwapFailure(view.result));
          setPhase('form');
          return;
        }
        setNotice(tx('The quote was older than 60 seconds, so it was refreshed with current prices. Review the updated numbers before continuing.'));
        setPhase('review');
      } catch (e) {
        setFormError(e instanceof Error ? e.message : tx('The quote refresh failed.'));
        setPhase('form');
      }
      return;
    }
    setPhase('preparing');
    if (aaActive) {
      try {
        const bundle = aaBundle.current;
        if (!bundle) throw new Error('Smart-account session expired; go back and quote again.');
        markPreparedFrom(account.address);
        const prepared = await prepareAaSwap(
          bundle,
          account.address,
          sellAsset === 'native'
            ? null
            : { token: sellAsset.assetId.reference, symbol: sellAsset.symbol },
          quote,
        );
        setAaQuote(prepared);
        setPhase('aa-confirm');
      } catch (e) {
        const { title, detail } =
          (aaType ? describeAaError(e, { accountType: aaType, deployed: null }) : null) ??
          describeSendError(e, sellSymbol, evmChain.displaySymbol);
        setFormError(`${title}\n${detail}`);
        setPhase('review');
      }
      return;
    }
    try {
      const start = await currentEndpoint();
      // The allowance check and the transaction it leads to come from the
      // same endpoint (one failover-wrapped preparation).
      const { value: next, url: preparedUrl } = await prepareVia(start, async (ep) => {
        if (sellAsset !== 'native') {
          const amount = quote.sellAmount;
          const { sufficient } = await checkAllowance(
            ep.url,
            sellAsset.assetId.reference,
            account.address,
            quote.transaction.to,
            amount,
          );
          if (!sufficient) {
            const prepared = await prepareApproveSend(
              ep.url,
              account.address,
              sellAsset.assetId.reference,
              quote.transaction.to,
              amount, // exactly the sell amount — never unlimited
              evmChain.caip2,
            );
            return { kind: 'approve' as const, prepared };
          }
        }
        const prepared = await prepareSwapSend(ep.url, account.address, quote, evmChain.caip2);
        return { kind: 'swap' as const, prepared };
      });
      markPreparedFrom(account.address);
      setQuotedUrl(preparedUrl);
      setOverrideSimulation(false);
      if (next.kind === 'approve') {
        setApproveQuote(next.prepared);
        setPhase('approve');
        return;
      }
      setSendQuote(next.prepared);
      setPhase('confirm');
    } catch (e) {
      const { title, detail } = describeSendError(e, sellSymbol, evmChain.displaySymbol);
      setFormError(`${title}\n${detail}`);
      setPhase('review');
    }
  };

  /** Step 1 of 2 (token sells only): sign+broadcast the exact approve. */
  const onApprove = async () => {
    if (!quotedUrl || !approveQuote || !quote || sellAsset === 'native') return;
    const approveUrl = quotedUrl;
    const changed = await pinnedEndpointProblem(approveUrl);
    if (changed) {
      Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, changed);
      setApproveQuote(null);
      setPhase('review');
      return;
    }
    const auth = await requireLocalAuth(
      `Approve ${exact(quote.sellAmount, sellDecimals)} ${sellSymbol} for the swap contract`,
    );
    if (!auth.ok) {
      Alert.alert(tx('Not approved'), auth.message);
      return;
    }
    setPhase('approving');
    try {
      const sent = await signWith(EVM_CHAIN_ID, preparedFrom.current ?? '', (signer) =>
        sendEvm(approveUrl, signer, approveQuote, evmChain.explorerTxBase),
      );
      setApproveTxid(sent.txid);
      // Polls follow the endpoint the wallet would use NOW: a default that
      // fails a poll is reported, so the next poll goes to a healthy one.
      const confirmed = await waitForAllowance(
        allowancePollUrl,
        sellAsset.assetId.reference,
        account.address,
        quote.transaction.to,
        quote.sellAmount,
        {
          onPollError: (_error, pollUrl) => {
            if (pollUrl) reportEndpointFailure(evmChain.caip2, pollUrl);
          },
        },
      );
      if (!confirmed) {
        Alert.alert(
          tx('Approval not confirmed yet'),
          t('swap.approval.notConfirmed', { txid: sent.txid }),
        );
        setPhase('review');
        return;
      }
      // The wait can take a while, so the swap calldata is re-quoted
      // rather than reusing what was priced before the approval.
      const view = await requote();
      if (!view || !view.result.ok) {
        setFormError(
          view && view.result.ok === false
            ? describeSwapFailure(view.result)
            : tx('The post-approval quote failed.'),
        );
        setPhase('form');
        return;
      }
      const fresh = view.result.quote;
      if (fresh.transaction.to.toLowerCase() !== quote.transaction.to.toLowerCase()) {
        // The spender the user approved is not the one the new quote pulls
        // through — do not silently chain another approval.
        setFormError(tx('The refreshed quote uses a different swap contract than the one just approved. Start the swap again to review the new approval.'));
        setPhase('form');
        return;
      }
      const start = await currentEndpoint();
      const { value: prepared, url: preparedUrl } = await prepareVia(start, (ep) =>
        prepareSwapSend(ep.url, account.address, fresh, evmChain.caip2),
      );
      markPreparedFrom(account.address);
      setQuotedUrl(preparedUrl);
      setSendQuote(prepared);
      setOverrideSimulation(false);
      setNotice(tx('Approval confirmed. The quote was refreshed after the approval — these are the final numbers.'));
      setPhase('confirm');
    } catch (e) {
      const { title, detail } = describeSendError(e, sellSymbol, evmChain.displaySymbol);
      Alert.alert(title, detail);
      setPhase('approve');
    }
  };

  /** Final step: sign+broadcast the 0x transaction via the existing path. */
  const onSwap = async () => {
    if (!quotedUrl || !sendQuote || !quoteView || !quote) return;
    if (isQuoteStale(quoteView.quotedAt)) {
      setPhase('preparing');
      try {
        const view = await requote();
        if (!view || !view.result.ok) {
          setFormError(
            view && view.result.ok === false
              ? describeSwapFailure(view.result)
              : tx('The quote refresh failed.'),
          );
          setPhase('form');
          return;
        }
        const refreshed = view.result.quote;
        const start = await currentEndpoint();
        const { value: prepared, url: preparedUrl } = await prepareVia(start, (ep) =>
          prepareSwapSend(ep.url, account.address, refreshed, evmChain.caip2),
        );
        markPreparedFrom(account.address);
        setQuotedUrl(preparedUrl);
        setSendQuote(prepared);
        setOverrideSimulation(false);
        setNotice(tx('The quote was older than 60 seconds, so it was refreshed and re-checked. Review the updated numbers, then confirm again.'));
        setPhase('confirm');
      } catch (e) {
        const { title, detail } = describeSendError(e, sellSymbol, evmChain.displaySymbol);
        setFormError(`${title}\n${detail}`);
        setPhase('review');
      }
      return;
    }
    const swapUrl = quotedUrl;
    const changed = await pinnedEndpointProblem(swapUrl);
    if (changed) {
      Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, changed);
      setSendQuote(null);
      setPhase('review');
      return;
    }
    // App-enforced spending limits (phase 12 item 3): sell side, after the
    // eth_call gate, before the biometric gate.
    const swapFrom = preparedFrom.current ?? account.address;
    const withinLimits = await spendingGateForQuote({
      chain: evmChain.caip2,
      owner: swapFrom,
      from: swapFrom,
      quote: sendQuote,
      url: swapUrl,
      ...(sellAsset === 'native' ? {} : { quoteOutflows: [{ token: sellAsset.assetId.reference, amount: quote.sellAmount }] }),
    });
    if (!withinLimits) return;
    const auth = await requireLocalAuth(
      `Swap ${exact(quote.sellAmount, sellDecimals)} ${sellSymbol} for ${buySymbol}`,
    );
    if (!auth.ok) {
      Alert.alert(tx('Not sent'), auth.message);
      return;
    }
    setPhase('sending');
    try {
      const sent = await signWith(EVM_CHAIN_ID, preparedFrom.current ?? '', (signer) =>
        sendEvm(swapUrl, signer, sendQuote, evmChain.explorerTxBase),
      );
      setSentNetwork(evmChain.caip2);
      setResult(sent);
      setPhase('success');
    } catch (e) {
      const { title, detail } = describeSendError(e, sellSymbol, evmChain.displaySymbol);
      Alert.alert(title, detail);
      setPhase('confirm');
    }
  };

  /**
   * Smart-account execute: ONE UserOperation carrying the whole batch. A
   * stale quote is refreshed (with the smart account as taker) and
   * re-prepared, and the user reviews again; otherwise biometric gate, then
   * the owner key signs through signWith (expectAddress = the owner EOA the
   * operation was prepared for).
   */
  /**
   * The swap as one smart-account operation, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns Approve and Back are
   * disabled and a second tap starts nothing; the busy line shows while the
   * bundler check ('bundler') and then the spending checks ('final') run, before the
   * device prompt.
   */
  const onAaSwapTap = () => void prePrompt.guard.run((step) => onAaSwap(step));
  const onAaSwap = async (step: PrePromptStep) => {
    if (!url || !aaQuote || !quoteView || !quote) return;
    const bundle = aaBundle.current;
    if (!bundle) {
      Alert.alert(tx('Not sent'), tx('Smart-account session expired; go back and quote again.'));
      return;
    }
    if (isQuoteStale(quoteView.quotedAt)) {
      setPhase('preparing');
      try {
        const view = await requote();
        if (!view || !view.result.ok) {
          setFormError(
            view && view.result.ok === false
              ? describeSwapFailure(view.result)
              : tx('The quote refresh failed.'),
          );
          setPhase('form');
          return;
        }
        markPreparedFrom(account.address);
        const prepared = await prepareAaSwap(
          bundle,
          account.address,
          sellAsset === 'native'
            ? null
            : { token: sellAsset.assetId.reference, symbol: sellAsset.symbol },
          view.result.quote,
        );
        setAaQuote(prepared);
        setNotice(tx('The quote was older than 60 seconds, so it was refreshed and re-estimated. Review the updated numbers, then confirm again.'));
        setPhase('aa-confirm');
      } catch (e) {
        const { title, detail } =
          describeAaError(e, { accountType: bundle.accountType, deployed: null }) ??
          describeSendError(e, sellSymbol, evmChain.displaySymbol);
        setFormError(`${title}\n${detail}`);
        setPhase('review');
      }
      return;
    }
    const bundleUrl = aaBundleUrl.current;
    const changed = bundleUrl ? await pinnedEndpointProblem(bundleUrl) : null;
    if (changed) {
      Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, changed);
      setAaQuote(null);
      setPhase('review');
      return;
    }
    // The bundler's fee floor, BEFORE the spending-limit and device checks
    // (aa.ts checkAaQuoteBeforeApproval): a floor that rose above the
    // reviewed fees sends the user back to the review, whose next step
    // prepares a fresh operation, without having approved anything.
    try {
      await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);
    } catch (e) {
      const { title, detail } =
        describeAaError(e, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ??
        describeSendError(e, sellSymbol, evmChain.displaySymbol);
      Alert.alert(title, detail);
      setAaQuote(null);
      setPhase('review');
      return;
    }
    step('final');
    // App-enforced spending limits (phase 12 item 3): the batch's sell side,
    // after the bundler-estimate gate, before the biometric gate.
    const withinLimits = await spendingGateForQuote({
      chain: evmChain.caip2,
      owner: preparedFrom.current ?? account.address,
      from: preparedFrom.current ?? account.address,
      quote: aaQuote,
      url: bundleUrl ?? url,
      ...(sellAsset === 'native' ? {} : { quoteOutflows: [{ token: sellAsset.assetId.reference, amount: quote.sellAmount }] }),
    });
    if (!withinLimits) return;
    const auth = await requireLocalAuth(
      `Swap ${exact(quote.sellAmount, sellDecimals)} ${sellSymbol} for ${buySymbol} from your smart account`,
    );
    if (!auth.ok) {
      Alert.alert(tx('Not sent'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('aa-sending');
    try {
      const { userOpHash } = await signWith(EVM_CHAIN_ID, preparedFrom.current ?? '', (signer) =>
        sendAa(bundle, signer, aaQuote, { kind: 'swap' }),
      );
      setSentNetwork(evmChain.caip2);
      setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });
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
        describeAaError(e, { accountType: aaQuote.accountType, deployed: aaQuote.deployed }) ??
        describeSendError(e, sellSymbol, evmChain.displaySymbol);
      Alert.alert(title, detail);
      // The smart-account quote went out once and is used up (aa.ts
      // claimQuoteForSubmission): back to the review, whose next step
      // prepares a fresh operation with fresh fees.
      setAaQuote(null);
      setPhase('review');
    }
  };

  const inputStyle = [
    styles.input,
    { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
  ];

  // ------------------------------------------- success (smart account)
  if (phase === 'success' && aaResult) {
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}><T>Swap sent to bundler ✓</T></Text>
        {quote ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('swap.aa.selling', {
              sell: exact(quote.sellAmount, sellDecimals),
              sellSymbol,
              minBuy: exact(quote.minBuyAmount, buyDecimals),
              buySymbol,
            })}
          </Text>
        ) : null}
        <Text style={[styles.label, { color: theme.textMuted }]}><T>UserOperation hash</T></Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>
            {aaResult.userOpHash}
          </Text>
        </View>
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={aaResult.userOpHash} />
        {aaResult.receiptState === 'pending' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Bundling… waiting for the UserOperation receipt.</T>
            </Text>
          </View>
        ) : null}
        {aaResult.receiptState === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>No receipt yet. The operation may still be included — keep the
            UserOperation hash above to look it up later.</T>
          </Text>
        ) : null}
        {aaResult.receiptState === 'found' ? (
          aaResult.success === false ? (
            <WarningBox>
              The bundler reports the operation was included but reverted
              on-chain: none of the batch took effect, and the gas was still
              charged to the smart account.
            </WarningBox>
          ) : (
            <Text style={[styles.simulationOk, { color: theme.success }]}>
              {aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}
            </Text>
          )
        ) : null}
        {aaResult.txHash && evmChain.explorerTxBase ? (
          <Button
            title="View on block explorer"
            variant="secondary"
            onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${aaResult.txHash}`)}
          />
        ) : null}
        {sentNetwork ? (
          <TransactionNoteField network={sentNetwork} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} />
        ) : null}
        <Button title="Done" onPress={() => dismissKeyboardThenClose(() => navigation.popToTop())} />
      </ScrollView>
    );
  }

  // ------------------------------------ smart-account confirm (one batch)
  if ((phase === 'aa-confirm' || phase === 'aa-sending') && aaQuote && quote) {
    const batch = aaQuote.calls.length > 1;
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>
          {t('swap.aa.title', { type: localize(aaAccountTypeLabel(aaQuote.accountType)) })}
        </Text>
        {notice ? <Text style={[styles.notice, { color: theme.accent }]}>{notice}</Text> : null}
        <Row
          label="Owner account (signs)"
          value={activeAccount?.name ?? '—'}
          sub={account.address}
          theme={theme}
        />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <Row
          label={aaSenderLabel(aaQuote)}
          value={aaQuote.sender}
          mono
          theme={theme}
        />
        <Row
          label="You sell"
          value={`${exact(quote.sellAmount, sellDecimals)} ${sellSymbol}`}
          sub={fiatOf(sellPriceId, quote.sellAmount, sellDecimals)}
          theme={theme}
        />
        <Row
          label="You receive (estimated)"
          value={`${exact(quote.buyAmount, buyDecimals)} ${buySymbol}`}
          sub={fiatOf(buyPriceId, quote.buyAmount, buyDecimals)}
          theme={theme}
        />
        <Row
          label="Guaranteed minimum"
          value={`${exact(quote.minBuyAmount, buyDecimals)} ${buySymbol}`}
          sub={fiatOf(buyPriceId, quote.minBuyAmount, buyDecimals)}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {batch
            ? t('swap.aa.batch', { amount: exact(quote.sellAmount, sellDecimals), symbol: sellSymbol })
            : tx('One operation with a single call: the swap (selling the native coin needs no approval).')}
        </Text>
        {aaQuote.calls.map((c, i) => (
          <Row
            key={`${i}-${c.to}`}
            label={batch && i === 0
              ? t('swap.aa.callApprove', { n: i + 1, count: aaQuote.calls.length })
              : t('swap.aa.callSwap', { n: i + 1, count: aaQuote.calls.length })}
            value={c.to}
            sub={c.value > 0n
              ? t('swap.aa.calldataValue', { bytes: c.data.length, value: exact(c.value, 18), symbol: evmChain.displaySymbol })
              : t('swap.aa.calldata', { bytes: c.data.length })}
            mono
            theme={theme}
          />
        ))}
        {aaQuote.tokenSpend ? (
          <Row
            label={t('send.aa.row.smartBalance', { symbol: sellSymbol })}
            value={`${exact(aaQuote.tokenSpend.balance, sellDecimals)} ${sellSymbol}`}
            theme={theme}
          />
        ) : null}
        <Row
          label={t('send.aa.row.smartBalance', { symbol: evmChain.displaySymbol })}
          value={`${exact(aaQuote.senderBalance, 18)} ${evmChain.displaySymbol}`}
          theme={theme}
        />
        {aaQuote.eip7702 ? (
          <Eip7702QuoteNotice eip7702={aaQuote.eip7702} noun="swap" />
        ) : (
          <Row
            label="Deployment"
            value={aaQuote.deployed ? 'Already deployed' : 'Will deploy with this swap'}
            theme={theme}
          />
        )}
        {!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>{KERNEL_BUNDLER_NOTE}</T></Text>
        ) : null}
        <Row
          label={aaQuote.sponsored ? 'Network fee' : 'Max network fee (bundler estimate)'}
          value={
            aaQuote.sponsored
              ? 'Sponsored — you pay 0'
              : `${exact(aaQuote.fee, 18)} ${evmChain.displaySymbol}`
          }
          theme={theme}
        />
        <AaDepositNote
          fee={aaQuote.fee}
          deposit={aaQuote.deposit}
          sponsored={aaQuote.sponsored}
          symbol={evmChain.displaySymbol}
        />
        <BalanceChangePreview
          url={url}
          request={{
            from: aaQuote.sender,
            to: aaQuote.calls[0]!.to,
            value: aaQuote.calls[0]!.value,
            data: aaQuote.calls[0]!.data,
          }}
          batch={aaQuote.calls.map((c) => ({
            from: aaQuote.sender,
            to: c.to,
            value: c.value,
            data: c.data,
          }))}
          note={batch ? PREVIEW_AA_BATCH_NOTE : PREVIEW_AA_NOTE}
        />
        <RiskWarnings url={url} wallet={aaQuote.sender} to={aaQuote.calls[0]!.to} data={aaQuote.calls[0]!.data} transfersSubmittedByOthers={true} />
        <SpendingPolicyNotice
          owner={account.address}
          quote={aaQuote}
          from={preparedFromShown ?? account.address}
          {...(sellAsset === 'native' ? {} : { quoteOutflows: [{ token: sellAsset.assetId.reference, amount: quote.sellAmount }] })}
        />
        <Text style={[styles.simulationOk, { color: theme.success }]}>
          <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).</T>
        </Text>
        {phase === 'aa-sending' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Signing and submitting to the bundler…</T>
            </Text>
          </View>
        ) : (
          <>
            <Button
              title={t('swap.aa.swapButton', { sell: sellSymbol, buy: buySymbol })}
              onPress={onAaSwapTap}
              disabled={prePrompt.stage !== 'idle'}
            />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button title="Back" variant="secondary" onPress={() => setPhase('review')} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
      </ScrollView>
    );
  }

  // -------------------------------------------------------------- success
  if (phase === 'success' && result) {
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}><T>Swap sent ✓</T></Text>
        {quote ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('swap.sold', {
              sell: exact(quote.sellAmount, sellDecimals),
              sellSymbol,
              minBuy: exact(quote.minBuyAmount, buyDecimals),
              buySymbol,
            })}
          </Text>
        ) : null}
        {approveTxid ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('staking.success.approvalTx', { hash: approveTxid })}
          </Text>
        ) : null}
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Transaction id</T></Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>
            {result.txid}
          </Text>
        </View>
        {result.explorerUrl ? (
          <Button
            title="View on block explorer"
            variant="secondary"
            onPress={() => void Linking.openURL(result.explorerUrl!)}
          />
        ) : null}
        {sentNetwork ? <TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} /> : null}
        <Button title="Done" onPress={() => dismissKeyboardThenClose(() => navigation.popToTop())} />
      </ScrollView>
    );
  }

  // ------------------------------------------- approve (step 1 of 2) UI
  if ((phase === 'approve' || phase === 'approving') && approveQuote && quote) {
    const simulationFailed = !approveQuote.simulation.ok;
    const blocked = simulationFailed && !overrideSimulation;
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 1 of 2 — Approve</T></Text>
        <Row
          label="From account"
          value={activeAccount?.name ?? '—'}
          sub={preparedFromShown}
          theme={theme}
        />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('swap.approve.intro', { symbol: sellSymbol, amount: exact(quote.sellAmount, sellDecimals) })}
        </Text>
        <Row
          label="Approve amount"
          value={t('swap.approve.amountValue', { amount: exact(quote.sellAmount, sellDecimals), symbol: sellSymbol })}
          theme={theme}
        />
        <Row label="Token contract" value={approveQuote.to} mono theme={theme} />
        <Row label="Spender (swap contract)" value={quote.transaction.to} mono theme={theme} />
        <Row
          label={t('send.row.maxFeePaidIn', { symbol: evmChain.displaySymbol })}
          value={`${exact(approveQuote.fee, 18)} ${evmChain.displaySymbol}`}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('send.worstCase', { gwei: exact(approveQuote.maxFeePerGas, 9), gas: approveQuote.gasLimit.toString(), l1: '' })}
        </Text>

        <BalanceChangePreview
          url={confirmUrl}
          request={{
            from: account.address,
            to: approveQuote.to,
            value: approveQuote.amount,
            ...(approveQuote.data ? { data: approveQuote.data } : {}),
          }}
        />
        <RiskWarnings url={confirmUrl} wallet={account.address} to={approveQuote.to} data={approveQuote.data} transfersSubmittedByOthers={false} />

        {approveQuote.simulation.ok ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            <T>Pre-flight simulation passed (eth_call).</T>
          </Text>
        ) : (
          <View style={styles.simulationBlock}>
            <WarningBox>
              {t('send.simulation.failed', { reason: approveQuote.simulation.ok ? '' : approveQuote.simulation.reason })}
            </WarningBox>
            <View style={styles.overrideRow}>
              <Switch {...switchColors(theme)}
                accessibilityLabel={tx('Send anyway, although the pre-flight simulation failed')}
                value={overrideSimulation}
                onValueChange={setOverrideSimulation}
              />
              <Text style={[styles.overrideLabel, { color: theme.text }]}>
                <T>Send anyway (I understand it will probably fail)</T>
              </Text>
            </View>
          </View>
        )}

        {phase === 'approving' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {approveTxid
                ? t('swap.approve.broadcast', { txid: approveTxid.slice(0, 18) })
                : tx('Signing and broadcasting the approval…')}
            </Text>
          </View>
        ) : (
          <>
            <Button
              title={t('swap.approveButton', { symbol: sellSymbol })}
              onPress={() => void onApprove()}
              disabled={blocked}
            />
            <Button title="Back" variant="secondary" onPress={() => setPhase('review')} />
          </>
        )}
      </ScrollView>
    );
  }

  // -------------------------------------------- swap confirm (final step)
  if ((phase === 'confirm' || phase === 'sending') && sendQuote && quote) {
    const simulationFailed = !sendQuote.simulation.ok;
    const blocked = simulationFailed && !overrideSimulation;
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        {sellAsset !== 'native' ? (
          <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 2 of 2 — Swap</T></Text>
        ) : null}
        <Row
          label="From account"
          value={activeAccount?.name ?? '—'}
          sub={preparedFromShown}
          theme={theme}
        />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {notice ? (
          <Text style={[styles.notice, { color: theme.accent }]}>{notice}</Text>
        ) : null}
        <Row
          label="You sell"
          value={`${exact(quote.sellAmount, sellDecimals)} ${sellSymbol}`}
          sub={fiatOf(sellPriceId, quote.sellAmount, sellDecimals)}
          theme={theme}
        />
        <Row
          label="You receive (estimated)"
          value={`${exact(quote.buyAmount, buyDecimals)} ${buySymbol}`}
          sub={fiatOf(buyPriceId, quote.buyAmount, buyDecimals)}
          theme={theme}
        />
        <Row
          label="Guaranteed minimum"
          value={`${exact(quote.minBuyAmount, buyDecimals)} ${buySymbol}`}
          sub={fiatOf(buyPriceId, quote.minBuyAmount, buyDecimals)}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The guaranteed minimum is enforced by the swap transaction itself:
          if the market moves past your slippage setting, the transaction
          fails instead of filling for less.</T>
        </Text>
        <Row label="Swap contract" value={sendQuote.to} mono theme={theme} />
        <Row
          label={t('send.row.maxFeePaidIn', { symbol: evmChain.displaySymbol })}
          value={`${exact(sendQuote.fee, 18)} ${evmChain.displaySymbol}`}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('send.worstCase', { gwei: exact(sendQuote.maxFeePerGas, 9), gas: sendQuote.gasLimit.toString(), l1: '' })}
        </Text>
        {sellAsset === 'native' ? (
          <Row
            label="Total spent (worst case)"
            value={`${exact(sendQuote.total, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
        ) : null}

        <BalanceChangePreview
          url={confirmUrl}
          request={{
            from: account.address,
            to: sendQuote.to,
            value: sendQuote.amount,
            ...(sendQuote.data ? { data: sendQuote.data } : {}),
          }}
        />
        <RiskWarnings url={confirmUrl} wallet={account.address} to={sendQuote.to} data={sendQuote.data} transfersSubmittedByOthers={false} />
        <SpendingPolicyNotice
          owner={account.address}
          quote={sendQuote}
          from={preparedFromShown ?? account.address}
          {...(sellAsset === 'native' ? {} : { quoteOutflows: [{ token: sellAsset.assetId.reference, amount: quote.sellAmount }] })}
        />

        {sendQuote.simulation.ok ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            <T>Pre-flight simulation passed (eth_call).</T>
          </Text>
        ) : (
          <View style={styles.simulationBlock}>
            <WarningBox>
              {t('send.simulation.failed', { reason: sendQuote.simulation.ok ? '' : sendQuote.simulation.reason })}
            </WarningBox>
            <View style={styles.overrideRow}>
              <Switch {...switchColors(theme)}
                accessibilityLabel={tx('Send anyway, although the pre-flight simulation failed')}
                value={overrideSimulation}
                onValueChange={setOverrideSimulation}
              />
              <Text style={[styles.overrideLabel, { color: theme.text }]}>
                <T>Send anyway (I understand it will probably fail)</T>
              </Text>
            </View>
          </View>
        )}

        {phase === 'sending' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Signing and broadcasting…</T></Text>
          </View>
        ) : (
          <>
            <Button
              title={t('swap.swapButton', { sell: sellSymbol, buy: buySymbol })}
              onPress={() => void onSwap()}
              disabled={blocked}
            />
            <Button title="Back" variant="secondary" onPress={() => setPhase('review')} />
          </>
        )}
      </ScrollView>
    );
  }

  // ------------------------------------------------------ review (quote)
  if ((phase === 'review' || phase === 'preparing') && quoteView && quote && buyAsset) {
    return (
      <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        {notice ? (
          <Text style={[styles.notice, { color: theme.accent }]}>{notice}</Text>
        ) : null}
        {formError ? (
          <Text accessibilityLiveRegion="polite" style={[styles.fieldError, { color: theme.danger }]}>
            {formError}
          </Text>
        ) : null}
        <Row
          label="You sell"
          value={`${exact(quote.sellAmount, sellDecimals)} ${sellSymbol}`}
          sub={fiatOf(sellPriceId, quote.sellAmount, sellDecimals)}
          theme={theme}
        />
        <Row
          label="You receive (estimated)"
          value={`${exact(quote.buyAmount, buyDecimals)} ${buySymbol}`}
          sub={fiatOf(buyPriceId, quote.buyAmount, buyDecimals)}
          theme={theme}
        />
        <Row
          label="Guaranteed minimum"
          value={`${exact(quote.minBuyAmount, buyDecimals)} ${buySymbol}`}
          sub={fiatOf(buyPriceId, quote.minBuyAmount, buyDecimals)}
          theme={theme}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('swap.minimumNote', { bps: currentSlippageBps() })}
        </Text>
        <Row
          label="Rate"
          value={`1 ${sellSymbol} ≈ ${impliedRate(
            quote.sellAmount,
            quote.buyAmount,
            sellDecimals,
            buyDecimals,
          )} ${buySymbol}`}
          theme={theme}
        />
        {feeInfo ? (
          <Row
            label={t('swap.feeEstimate.label', { symbol: evmChain.displaySymbol })}
            value={
              feeInfo.worstCaseFee !== null && feeInfo.zeroExGas !== null
                ? t('swap.feeEstimate.value', { fee: exact(feeInfo.worstCaseFee, 18), symbol: evmChain.displaySymbol, gas: feeInfo.zeroExGas.toString() })
                : 'The quote carried no gas estimate; the exact fee is shown at the confirm step.'
            }
            theme={theme}
          />
        ) : null}
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          Our own worst-case fee — priced exactly like a regular send — is
          shown on the confirm screen before anything is signed.
          </T>
          {sellAsset !== 'native'
            ? ` ${t('swap.approvalFirst', { symbol: sellSymbol })}`
            : ''}
        </Text>

        {phase === 'preparing' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Checking allowance and preparing the transaction…</T>
            </Text>
          </View>
        ) : (
          <>
            <Button title="Continue" onPress={() => void onContinue()} />
            <Button
              title="Refresh quote"
              variant="secondary"
              onPress={() => {
                setNotice(null);
                setFormError(null);
                setPhase('quoting');
                void requote()
                  .then((view) => {
                    if (view && !view.result.ok) {
                      setFormError(describeSwapFailure(view.result));
                      setPhase('form');
                    } else {
                      setPhase('review');
                    }
                  })
                  .catch((e) => {
                    setFormError(e instanceof Error ? e.message : tx('The quote refresh failed.'));
                    setPhase('form');
                  });
              }}
            />
            <Button title="Back" variant="secondary" onPress={() => setPhase('form')} />
          </>
        )}
      </ScrollView>
    );
  }

  // ----------------------------------------------------------------- form
  const pickable: SwapAsset[] = ['native', ...tokens];
  const buyChoices = pickable.filter((a) => assetKey(a) !== assetKey(sellAsset));

  return (
    <ScrollView
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.networkLine, { color: evmChain.testnet ? theme.testnetFill : theme.textMuted }]}>
        {evmChain.label} · {evmChain.testnet ? tx('TESTNET') : tx('Mainnet')} · {t('swap.header.from', {
          from: aaActive
            ? t('swap.header.smartAccount', { address: aaSender ? `${aaSender.slice(0, 10)}…` : tx('(resolving…)') })
            : `${account.address.slice(0, 10)}…`,
        })}
      </Text>

      {aaAvailable && aaConfig ? (
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
          <View style={styles.overrideRow}>
            <Switch {...switchColors(theme)}
              accessibilityLabel={tx('Swap from smart account')}
              value={aaEnabled}
              onValueChange={(v) => {
                // The taker (and therefore the quote) changes with the path.
                setAaEnabled(v);
                setAaSender(null);
                setQuoteView(null);
                setAaQuote(null);
                setFormError(null);
              }}
            />
            <Text style={[styles.overrideLabel, { color: theme.text }]}>
              <T>Swap from smart account (experimental)</T>
            </Text>
          </View>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('swap.aa.hint', { type: localize(aaAccountTypeLabel(aaType ?? aaConfig.accountType)) })}
          </Text>
        </View>
      ) : null}

      <OfflineNotice />

      {!url ? (
        <WarningBox>Swapping unavailable — no configured Ethereum endpoint.</WarningBox>
      ) : null}

      {tokens.length === 0 ? (
        <WarningBox>
          {t('swap.noTokens', { network: evmChain.label }) + (evmChain.testnet ? ` ${tx('(Note: 0x\'s published supported-chain list covers mainnets only, so quotes may be refused on a test network.)')}` : '')}
        </WarningBox>
      ) : null}

      <Text style={[styles.label, { color: theme.textMuted }]}><T>You sell</T></Text>
      <View style={styles.choiceRow}>
        {pickable.map((a) => (
          <Button
            key={assetKey(a)}
            title={assetKey(a) === assetKey(sellAsset) ? `✓ ${symbolOf(a)}` : symbolOf(a)}
            variant={assetKey(a) === assetKey(sellAsset) ? 'primary' : 'secondary'}
            selected={assetKey(a) === assetKey(sellAsset)}
            onPress={() => {
              setSellAsset(a);
              setAmountText('');
              setFormError(null);
              // Keep the buy side valid: it must always differ from sell.
              setBuyAsset((prev) => {
                if (prev && assetKey(prev) !== assetKey(a)) return prev;
                return ['native' as SwapAsset, ...tokens].find((c) => assetKey(c) !== assetKey(a)) ?? null;
              });
            }}
            style={styles.choiceButton}
          />
        ))}
      </View>
      <Text
        accessibilityLabel={
          sellBalance !== null
            ? t('swap.balance.spoken', { amount: spokenAmount(formatBalanceDisplay(sellBalance, sellDecimals)), symbol: sellSymbol })
            : undefined
        }
        style={[styles.hint, { color: theme.textMuted }]}
      >
        {tx('Balance:')}{' '}
        {sellBalance !== null
          ? // formatBalanceDisplay: a non-zero dust balance reads
            // "< 0.000001", never "0" (phase 12 follow-up).
            `${formatBalanceDisplay(sellBalance, sellDecimals)} ${sellSymbol}`
          : sellBalanceFailed
            ? tx('could not be loaded right now.')
            : '…'}
      </Text>
      {sellBalanceFailed ? <TechnicalDetail text={sellBalanceDetail} /> : null}
      {sellBalanceFailed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tx('Retry loading the balance')}
          onPress={() => {
            setSellBalanceFailed(false);
            setSellBalanceDetail(null);
            setSellBalanceTry((n) => n + 1);
          }}
          hitSlop={8}
        >
          <Text style={[styles.hint, { color: theme.accent }]}><T>Retry</T></Text>
        </Pressable>
      ) : null}

      <Text style={[styles.label, { color: theme.textMuted }]}><T>You receive</T></Text>
      <View style={styles.choiceRow}>
        {buyChoices.map((a) => (
          <Button
            key={assetKey(a)}
            title={buyAsset && assetKey(a) === assetKey(buyAsset) ? `✓ ${symbolOf(a)}` : symbolOf(a)}
            variant={buyAsset && assetKey(a) === assetKey(buyAsset) ? 'primary' : 'secondary'}
            selected={buyAsset !== null && assetKey(a) === assetKey(buyAsset)}
            onPress={() => {
              setBuyAsset(a);
              setFormError(null);
            }}
            style={styles.choiceButton}
          />
        ))}
      </View>

      <Text {...fieldLabel('amount', t('send.field.amount', { symbol: sellSymbol })).label} style={[styles.label, { color: theme.textMuted }]}>{t('send.field.amount', { symbol: sellSymbol })}</Text>
      <TextInput
        {...fieldLabel('amount', t('send.field.amount', { symbol: sellSymbol })).input}
        value={amountText}
        onChangeText={(t) => {
          setAmountText(t);
          setFormError(null);
        }}
        placeholder="0.0"
        placeholderTextColor={theme.textMuted}
        keyboardType="decimal-pad"
        style={inputStyle}
      />

      <Text style={[styles.label, { color: theme.textMuted }]}><T>Max slippage</T></Text>
      <View style={styles.choiceRow}>
        {SLIPPAGE_CHOICES_BPS.map((bps) => (
          <Button
            key={bps}
            title={
              slippageMode === 'preset' && presetBps === bps
                ? `✓ ${bps / 100}%`
                : `${bps / 100}%`
            }
            variant={slippageMode === 'preset' && presetBps === bps ? 'primary' : 'secondary'}
            selected={slippageMode === 'preset' && presetBps === bps}
            onPress={() => {
              setSlippageMode('preset');
              setPresetBps(bps);
              setFormError(null);
            }}
            style={styles.choiceButton}
          />
        ))}
        <Button
          title={slippageMode === 'custom' ? '✓ Custom' : 'Custom'}
          variant={slippageMode === 'custom' ? 'primary' : 'secondary'}
          selected={slippageMode === 'custom'}
          onPress={() => {
            setSlippageMode('custom');
            setFormError(null);
          }}
          style={styles.choiceButton}
        />
      </View>
      {slippageMode === 'custom' ? (
        <>
          <Text {...fieldLabel('custom-slippage', 'Custom maximum slippage in basis points').label} style={[styles.label, { color: theme.textMuted }]}>{fieldLabel('custom-slippage', 'Custom maximum slippage in basis points').text}</Text>
          <TextInput
            {...fieldLabel('custom-slippage', 'Custom maximum slippage in basis points').input}
            value={customBpsText}
            onChangeText={(t) => {
              setCustomBpsText(t);
              setFormError(null);
            }}
            placeholder={tx('basis points, e.g. 75 (= 0.75%)')}
            placeholderTextColor={theme.textMuted}
            keyboardType="number-pad"
            style={inputStyle}
          />
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>100 bps = 1%. Allowed range: 1–1000 bps (0.01%–10%).</T>
          </Text>
        </>
      ) : null}

      {formError ? (
        <Text accessibilityLiveRegion="polite" style={[styles.fieldError, { color: theme.danger }]}>
            {formError}
          </Text>
      ) : null}

      {phase === 'quoting' ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>Fetching quote…</T></Text>
        </View>
      ) : (
        <Button
          title="Get quote"
          onPress={() => void onGetQuote()}
          disabled={!url || !buyAsset || tokens.length === 0}
        />
      )}

      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Quotes come from the 0x aggregator using your API key (Settings →
        Swaps). Nothing is signed or sent until you confirm on the next
        screens; a quote older than a minute is refreshed before anything
        executes.</T>
      </Text>
    </ScrollView>
  );
}

function Row({
  label,
  value,
  sub = null,
  mono: monoFont,
  theme,
}: {
  label: string;
  value: string;
  /** Secondary line under the value (the fiat value); nothing when null. */
  sub?: string | null;
  mono?: boolean;
  theme: ReturnType<typeof useTheme>;
}) {
  // A label, value or note that is an English table entry is shown in the
  // chosen language (phase 23 item 8); amounts and addresses pass unchanged.
  const { localize: localized } = useI18n();
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <Text accessibilityLabel={localized(label)} style={[styles.rowLabel, { color: theme.textMuted }]}>{localized(label)}</Text>
      <Text
        selectable
        style={[
          styles.rowValue,
          { color: theme.text },
          monoFont ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null,
        ]}
      >
        {localized(value)}
      </Text>
      {/* The fiat line is "≈ ••••" under Hide amounts: spoken "≈ (amount hidden)". */}
      {sub ? <Text {...maskedSpokenProps(localized(sub))} style={[styles.rowSub, { color: theme.textMuted }]}>{localized(sub)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 24,
    gap: 14,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 12,
  },
  networkLine: {
    fontSize: typeScale.footnote.fontSize,
  },
  label: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: typeScale.body.fontSize,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  choiceButton: {
    paddingHorizontal: 16,
  },
  fieldError: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 18,
  },
  notice: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
    fontWeight: '600',
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  badge: {
    borderRadius: 12,
    borderWidth: 1.5,
    padding: 12,
    alignItems: 'center',
  },
  badgeText: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '700',
  },
  stepTitle: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: typeScale.title3.fontWeight,
  },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 10,
    gap: 4,
  },
  rowLabel: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  rowValue: {
    fontSize: typeScale.bodyStrong.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
    fontVariant: ['tabular-nums'],
  },
  rowSub: {
    fontSize: typeScale.footnote.fontSize,
    fontVariant: ['tabular-nums'],
  },
  simulationOk: {
    fontSize: typeScale.callout.fontSize,
    fontWeight: '600',
  },
  simulationBlock: {
    gap: 10,
  },
  overrideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  overrideLabel: {
    fontSize: typeScale.callout.fontSize,
    flex: 1,
  },
  successTitle: {
    fontSize: typeScale.title1.fontSize,
    fontWeight: typeScale.title1.fontWeight,
    textAlign: 'center',
    marginTop: 8,
  },
  box: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  monoText: {
    fontFamily: mono,
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
});

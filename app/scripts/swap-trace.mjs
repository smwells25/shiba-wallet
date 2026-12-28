// A helper for check-swap-flow.mjs (not a suite): the Swap screen run under
// Node, its handlers pressed as a person would press them, and everything it
// does recorded as a trace.
//
// This file is the Swap screen's table on flow-trace.mjs, which runs a screen
// under Node and whose header says how (the stand-in React, the loader of the
// screen's files, the runner of scenarios). What is Swap's own is here:
//
//   - The screen's files: src/screens/SwapScreen.tsx and every file under
//     src/screens/swap/, compiled from source. Every other module the screen
//     loads is one of the stand-ins below, chosen by the module's resolved
//     path; an import without a stand-in is refused when the files are
//     loaded, never guessed.
//   - The stand-ins of the wallet, the network, the device prompt, the
//     signature, the alerts and the clock, which record each call with its
//     arguments (['call', name, args]) and answer from the scenario's world.
//   - The world's constants and defaults, and the roles of its values that a
//     step could pass in place of one another (SWAP_WORLD_RULE, held by
//     check-flow-trace.mjs to the rule that keeps them apart).
//   - The scenarios.

import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { flowTrace, shown, standInKit } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';

export { namedStateText, shown, textOf } from './flow-trace.mjs';

const appRequire = createRequire(join(APP_ROOT, 'package.json'));
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const TOKENS = await appModule('src/theme-tokens.ts');
const SEND = await appModule('src/wallet/send.ts');
const SWAP = await appModule('src/wallet/swap.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const CORE = await import(pathToFileURL(appRequire.resolve('@shiba-wallet/core')).href);

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/SwapScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/swap/';

// ---------------------------------------------------------------------------
// The stand-ins
// ---------------------------------------------------------------------------

const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const ZEROX = '0xDef1C0ded9bec7F1a1670819833240f027b25EfF';
const OTHER_ZEROX = '0x0000000000001fF3684f28c67538d4D072C22734';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const CAIP2 = 'eip155:11155111';
const NODE_URL = 'https://node.example/rpc';
export const WORLD_CONSTANTS = Object.freeze({ OWNER, SMART, ZEROX, OTHER_ZEROX, USDC, CAIP2, NODE_URL });

const TOKEN = Object.freeze({ assetId: { chainId: CAIP2, namespace: 'erc20', reference: USDC }, symbol: 'USDC', decimals: 6, name: 'USD Coin' });
const EVM_CHAIN = Object.freeze({
  caip2: CAIP2, chainIdDecimal: '11155111', displaySymbol: 'ETH', label: 'Ethereum Sepolia', testnet: true, explorerTxBase: 'https://explorer.example/tx/',
});

// The amounts the stand-ins answer with (named so that SWAP_WORLD_RULE can hold them apart).
const NATIVE_BALANCE = 5n * 10n ** 18n;
const TOKEN_BALANCE = 1000n * 10n ** 6n;
const PREPARED_FEE = 21n;
const PREPARED_MAX_FEE_PER_GAS = 3n;
const PREPARED_GAS_LIMIT = 7n;
const PREPARED_TOTAL = 28n;
const BUY_AMOUNT = 2500n * 10n ** 6n;
const MIN_BUY_AMOUNT = 2480n * 10n ** 6n;
const QUOTE_GAS = 260000n;
const ZERO_EX_GAS = 250000n;
const WORST_CASE_FEE = 750000n;
const AA_SENDER_BALANCE = 10n ** 18n;
const AA_FEE = 5n;

/** The theme: every colour is its own name. */
const THEME = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `theme.${key}` : undefined) });

/**
 * The fields of Swap's world besides the answers of the stand-ins (see
 * createWorld in flow-trace.mjs): `world.url` is the URL of the wallet's
 * Ethereum endpoint and `world.network` the CAIP-2 id of the network that
 * endpoint serves (the active network when absent); a step may change either,
 * as a Settings change made elsewhere would. `world.aa` says whether a smart
 * account is configured, `world.needsApproval` whether a token sale lacks
 * its allowance, `world.quotes` how each quote request is answered and
 * `world.pollError` whether the allowance poll reports a failed poll.
 */
const DEFAULTS = Object.freeze({ url: NODE_URL, aa: false });

function makeStandIns(world, env) {
  const { push, answer, failure, sync, async_ } = standInKit(world);
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  const evmQuote = (kind) => ({
    __tag: next(kind),
    to: kind === 'approve' ? USDC : ZEROX,
    amount: 0n,
    data: '0xdata',
    fee: PREPARED_FEE,
    maxFeePerGas: PREPARED_MAX_FEE_PER_GAS,
    gasLimit: PREPARED_GAS_LIMIT,
    total: PREPARED_TOTAL,
    simulation: { ok: true },
  });
  const signer = { __tag: 'signer', address: OWNER };
  const bundle = () => ({ __tag: 'bundle', accountType: 'kernel-v3.3', bundler: { __tag: 'bundler' } });
  const endpoint = () => ({ url: world.url, network: { chainId: world.network ?? CAIP2 } });

  let wallet = {
    accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OWNER }],
    activeAccount: { index: 0, name: 'Main account', imported: false },
    signWith: async (chainId, expect, fn) => {
      push(['call', 'signWith', [shown(chainId), shown(expect)]]);
      const err = failure('signWith');
      if (err) throw err;
      return fn(signer);
    },
  };
  const prefs = { evmChain: EVM_CHAIN, hideAmounts: false };
  const tag = (name) => name;
  const fieldLabel = (id, text) => ({ id, text, label: { nativeID: `label-${id}` }, input: { accessibilityLabelledBy: `label-${id}` } });

  const modules = {
    react: env.React.react,
    'react/jsx-runtime': env.React.jsxRuntime,
    'react-native': {
      ActivityIndicator: tag('ActivityIndicator'),
      Alert: { alert: sync('Alert.alert') },
      Linking: { openURL: async_('Linking.openURL') },
      Platform: { OS: 'android', select: (c) => c.android ?? c.default },
      Pressable: tag('Pressable'),
      StyleSheet: { create: (s) => s, hairlineWidth: 1 },
      Switch: tag('Switch'),
      Text: tag('Text'),
      View: tag('View'),
    },
    '@shiba-wallet/core': { formatAssetId: CORE.formatAssetId },
    'src/theme-tokens.ts': { layout: TOKENS.layout, typeScale: TOKENS.typeScale },
    'src/components.tsx': {
      Button: tag('Button'),
      ImportedKeyNotice: tag('ImportedKeyNotice'),
      WarningBox: tag('WarningBox'),
      screenStyle: () => ({ flex: 1 }),
      switchColors: () => ({}),
      useFieldLabels: () => fieldLabel,
    },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx },
    'src/config/networks.ts': {
      getEndpoint: async_('getEndpoint', endpoint),
      withEndpoint: async (chain, op) => {
        push(['call', 'withEndpoint', [shown(chain)]]);
        const err = failure('withEndpoint');
        if (err) throw err;
        return { value: await op(endpoint()), endpoint: endpoint() };
      },
      callWithFailover: async (start, op) => {
        push(['call', 'callWithFailover', [shown(start)]]);
        const err = failure('callWithFailover');
        if (err) throw err;
        return { value: await op(start), endpoint: start, switched: false };
      },
      reportEndpointFailure: sync('reportEndpointFailure'),
    },
    'src/wallet/connectivity.ts': { OfflineNotice: tag('OfflineNotice'), TechnicalDetail: tag('TechnicalDetail') },
    'src/config/endpoint-probe.ts': { sanitizeEndpointMessage: (s) => s },
    'src/theme.ts': { useTheme: () => THEME },
    'src/a11y.ts': { maskedSpokenProps: () => ({}) },
    'src/ui/DetailRow.tsx': { DetailRow: tag('DetailRow') },
    'src/ui/detail-row-looks.ts': { detailRowLooks: { strong: 'look.strong', plain: 'look.plain' } },
    'src/ui/NetworkBadge.tsx': { NetworkBadge: tag('NetworkBadge') },
    'src/ui/network-badge-looks.ts': { networkBadgeLooks: { banner: 'look.banner' } },
    'src/ui/SimulationOverride.tsx': { SimulationOverride: tag('SimulationOverride') },
    'src/ui/consent-switch-looks.ts': { consentSwitchLooks: { standard: 'look.standard' } },
    'src/ui/Screen.tsx': { Screen: tag('Screen') },
    'src/ui/TextField.tsx': { TextField: tag('TextField') },
    'src/components/BalanceChangePreview.tsx': { BalanceChangePreview: tag('BalanceChangePreview') },
    'src/components/RiskWarnings.tsx': { RiskWarnings: tag('RiskWarnings') },
    'src/components/SpendingPolicyViews.tsx': {
      SpendingPolicyNotice: tag('SpendingPolicyNotice'),
      spendingGateForQuote: async_('spendingGateForQuote', () => true),
    },
    'src/components/DelegationViews.tsx': { Eip7702QuoteNotice: tag('Eip7702QuoteNotice') },
    'src/components/AaDepositNote.tsx': { AaDepositNote: tag('AaDepositNote') },
    'src/components/TransactionNoteField.tsx': {
      NOTE_VIEW_SCROLL_PROPS: {},
      TransactionNoteField: tag('TransactionNoteField'),
      dismissKeyboardThenClose: (close) => {
        push(['call', 'dismissKeyboardThenClose', []]);
        close();
      },
    },
    'src/components/PrePromptCheckNote.tsx': {
      GasStandInNote: tag('GasStandInNote'),
      PrePromptCheckNote: tag('PrePromptCheckNote'),
      usePrePromptGuard: () => ({
        guard: {
          run: (guardedTask) => {
            push(['call', 'guard.run', []]);
            return guardedTask((stageName) => push(['call', 'step', [stageName]]));
          },
        },
        stage: 'idle',
      }),
    },
    'src/wallet/pre-prompt-guard.ts': { afterDeviceApproval: async_('afterDeviceApproval') },
    // A context's value is the same object from render to render, as the
    // providers keep it (a new object per render would re-run every effect
    // that depends on it).
    'src/wallet/WalletContext.tsx': { useWallet: () => wallet },
    'src/wallet/PrefsContext.tsx': { usePrefs: () => prefs },
    'src/wallet/biometric.ts': { requireLocalAuth: async_('requireLocalAuth', () => ({ ok: true, gated: true })) },
    'src/wallet/balances.ts': {
      fetchNativeBalance: async_('fetchNativeBalance', () => NATIVE_BALANCE),
      formatBalanceDisplay: BALANCES.formatBalanceDisplay,
      formatUnits: BALANCES.formatUnits,
      parseUnits: BALANCES.parseUnits,
      spokenAmount: BALANCES.spokenAmount,
    },
    'src/wallet/erc20.ts': { fetchErc20Balance: async_('fetchErc20Balance', () => TOKEN_BALANCE) },
    'src/wallet/tokens.ts': { listTokens: async_('listTokens', () => [TOKEN]) },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      describeSendError: sync('describeSendError', (e) => ({ title: `title of ${e instanceof Error ? e.message : String(e)}`, detail: `detail of ${e instanceof Error ? e.message : String(e)}` })),
      quoteEndpointChange: sync('quoteEndpointChange', () => null),
      sendEvm: async_('sendEvm', () => ({ __tag: next('sent'), txid: `0x${'ab'.repeat(32)}`, explorerUrl: 'https://explorer.example/tx/0xab' })),
    },
    'src/wallet/swap.ts': {
      DEFAULT_SLIPPAGE_BPS: SWAP.DEFAULT_SLIPPAGE_BPS,
      NATIVE_TOKEN_ADDRESS: SWAP.NATIVE_TOKEN_ADDRESS,
      SLIPPAGE_CHOICES_BPS: SWAP.SLIPPAGE_CHOICES_BPS,
      validateSlippageBps: SWAP.validateSlippageBps,
      impliedRate: SWAP.impliedRate,
      assertSellBalance: sync('assertSellBalance'),
      checkAllowance: async_('checkAllowance', () => ({ sufficient: !world.needsApproval })),
      describeSwapFailure: sync('describeSwapFailure', (r) => `the quote failed: ${r?.reason}`),
      estimateSwapFee: async_('estimateSwapFee', () => ({ zeroExGas: ZERO_EX_GAS, worstCaseFee: WORST_CASE_FEE })),
      fetchSwapQuote: async_('fetchSwapQuote', (args) => {
        const spec = (world.quotes ?? []).shift() ?? { ok: true };
        if (spec.throws) throw new Error(spec.throws);
        const n = (world.count += 1);
        const quote = {
          __tag: `quote${n}`,
          sellAmount: args.sellAmount,
          buyAmount: BUY_AMOUNT,
          minBuyAmount: MIN_BUY_AMOUNT,
          transaction: { to: spec.to ?? ZEROX, data: '0x1fff991f', value: 0n, gas: QUOTE_GAS },
        };
        const result = spec.ok === false ? { __tag: `failure${n}`, ok: false, reason: 'no-liquidity' } : { __tag: `result${n}`, ok: true, quote };
        return { __tag: `view${n}`, quotedAt: n * 1000, result };
      }),
      getSwapConfig: async_('getSwapConfig', () => ({ apiKey: 'test-key', verifiedAt: null })),
      isQuoteStale: sync('isQuoteStale', () => false),
      prepareAaSwap: async_('prepareAaSwap', (_b, _o, sell) => ({
        __tag: next('aaQuote'),
        calls: sell ? [{ to: USDC, data: '0xapprove', value: 0n }, { to: ZEROX, data: '0x1fff991f', value: 0n }] : [{ to: ZEROX, data: '0x1fff991f', value: 0n }],
        accountType: 'kernel-v3.3',
        sender: SMART,
        senderBalance: AA_SENDER_BALANCE,
        deployed: true,
        sponsored: false,
        fee: AA_FEE,
        deposit: 0n,
      })),
      prepareApproveSend: async_('prepareApproveSend', () => evmQuote('approve')),
      prepareSwapSend: async_('prepareSwapSend', () => evmQuote('swap')),
      waitForAllowance: async (pollUrl, ...rest) => {
        push(['call', 'waitForAllowance', rest.map((a) => shown(a))]);
        // One poll, as the wallet's wait makes it: the poll asks for the URL,
        // and a failed poll is reported through onPollError.
        const url = await pollUrl();
        push(['call', 'waitForAllowance.poll', [url]]);
        if (world.pollError) rest[rest.length - 1]?.onPollError?.(new Error('poll failed'), url);
        const err = failure('waitForAllowance');
        if (err) throw err;
        return answer('waitForAllowance', () => true, []);
      },
    },
    'src/wallet/aa.ts': {
      KERNEL_BUNDLER_NOTE: 'KERNEL_BUNDLER_NOTE',
      PREVIEW_AA_BATCH_NOTE: 'PREVIEW_AA_BATCH_NOTE',
      aaAccountTypeLabel: (type) => `type ${type}`,
      aaSenderLabel: () => 'Smart account',
      createAaClientFromConfig: sync('createAaClientFromConfig', bundle),
      checkAaQuoteBeforeApproval: async_('checkAaQuoteBeforeApproval'),
      describeAaError: sync('describeAaError', () => null),
      effectiveAaAccountType: (config) => config.accountType,
      getAaConfig: async_('getAaConfig', () => (world.aa ? { __tag: 'aaConfig', accountType: 'kernel-v3.3' } : null)),
      isAaConfigured: () => world.aa,
      resolveAaSender: async_('resolveAaSender', () => SMART),
      sendAa: async_('sendAa', () => ({ userOpHash: `0x${'0e'.repeat(32)}` })),
      waitForAaReceipt: async_('waitForAaReceipt', () => ({ summary: { success: true, txHash: `0x${'7a'.repeat(32)}` } })),
    },
    'src/wallet/simulation.ts': { PREVIEW_AA_NOTE: 'PREVIEW_AA_NOTE' },
    'src/wallet/usePrices.ts': { usePrices: () => ({ quotes: new Map() }) },
    'src/wallet/prices.ts': { fiatLine: (x) => x, formatFiat: () => null, nativePriceAssetId: () => null, tokenPriceAssetId: () => null },
  };
  /** A new value of the wallet's context, as its provider would give one: the screen renders again. */
  env.changeWallet = (changes) => {
    push(['wallet', shown(changes)]);
    wallet = { ...wallet, ...changes };
    env.requestRender();
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const SWAP_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'SwapScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs). `overlay` gives
 * texts by path in place of the screen's files; `onView`, when given, is
 * called with every element of the rendered tree each time a view is
 * recorded.
 */
export function runScenario(scenario, { overlay = null, onView = null } = {}) {
  return SWAP_FLOW.runScenario(scenario, { overlay, onView });
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return SWAP_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const ENGLISH = (key, params) => I18N.t(key, params);
const T = {
  getQuote: 'Get quote',
  cont: 'Continue',
  refresh: 'Refresh quote',
  back: 'Back',
  done: 'Done',
  approve: () => ENGLISH('swap.approveButton', { symbol: 'USDC' }),
  swapNative: () => ENGLISH('swap.swapButton', { sell: 'ETH', buy: 'USDC' }),
  swapToken: () => ENGLISH('swap.swapButton', { sell: 'USDC', buy: 'ETH' }),
  aaSwapNative: () => ENGLISH('swap.aa.swapButton', { sell: 'ETH', buy: 'USDC' }),
  aaSwapToken: () => ENGLISH('swap.aa.swapButton', { sell: 'USDC', buy: 'ETH' }),
  smartSwitch: () => I18N.tx('Swap from smart account'),
};
const REFUSED = { ok: false, message: 'Authentication failed.' };
const CANCELLED = Object.freeze({ ok: false, message: I18N.t('auth.cancelled') });
const ENDPOINT_MOVED = 'The node endpoint changed after this quote was prepared.';
/**
 * A network other than the active one: Base Sepolia, one the app offers. Not
 * Ethereum mainnet, whose id is also the one the wallet's EVM key and
 * endpoints are kept under (EVM_CHAIN_ID), so that a step passing one where
 * the other belongs is seen.
 */
const OTHER_NETWORK = 'eip155:84532';
/** The wallet's endpoint as the stand-in gives it when nothing changed. */
const ACTIVE_ENDPOINT = Object.freeze({ url: NODE_URL, network: Object.freeze({ chainId: CAIP2 }) });
/** The amounts a person types: the native coin's and the token's, with every decimal place used. */
const TYPED_NATIVE = '0.123456789012345678';
const TYPED_TOKEN = '25.000001';

/** The steps from the form to the review: a token or the native coin sold, an amount, a quote. */
const toReview = (sell) => [
  ...(sell === 'token' ? [{ press: 'USDC' }] : []),
  // Amounts with every decimal place used, so the prompt shows the exact amount.
  { type: 'amount', text: sell === 'token' ? TYPED_TOKEN : TYPED_NATIVE },
  { press: T.getQuote },
];
const toApprove = () => [...toReview('token'), { press: T.cont }];
const toConfirmNative = () => [...toReview('native'), { press: T.cont }];
const toAaConfirm = (sell) => [{ toggle: T.smartSwitch(), value: true }, ...toReview(sell), { press: T.cont }];

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const tokenWorld = (extra = {}) => ({ needsApproval: true, ...extra });
  const s = {
    // The form, the review and their own transitions.
    'form: the quote fails': { world: { quotes: [{ ok: false }] }, steps: toReview('native') },
    'form: the quote request throws': { world: { quotes: [{ throws: 'quote service down' }] }, steps: toReview('native') },
    'form: the amount is refused before any quote': { world: { fails: { assertSellBalance: ['The amount exceeds the balance.'] } }, steps: toReview('native') },
    'review: Refresh quote': { steps: [...toReview('native'), { press: T.refresh }] },
    'review: Refresh quote fails': { world: { quotes: [{}, { ok: false }] }, steps: [...toReview('native'), { press: T.refresh }] },
    'review: Refresh quote throws': { world: { quotes: [{}, { throws: 'refresh down' }] }, steps: [...toReview('native'), { press: T.refresh }] },
    'review: Back': { steps: [...toReview('native'), { press: T.back }] },
    'review: Continue with a stale quote refreshes it': { world: { returns: { isQuoteStale: [true] } }, steps: [...toReview('native'), { press: T.cont }] },
    'review: Continue with a stale quote whose refresh fails': { world: { returns: { isQuoteStale: [true] }, quotes: [{}, { ok: false }] }, steps: [...toReview('native'), { press: T.cont }] },
    'review: Continue with a stale quote whose refresh throws': { world: { returns: { isQuoteStale: [true] }, quotes: [{}, { throws: 'refresh down' }] }, steps: [...toReview('native'), { press: T.cont }] },
    'review: Continue, the preparation fails': { world: { fails: { prepareSwapSend: ['nonce read failed'] } }, steps: toConfirmNative() },
    'review: Continue, the allowance read fails': { world: tokenWorld({ fails: { checkAllowance: ['allowance read failed'] } }), steps: toApprove() },
    'review: Continue to the approval': { world: tokenWorld(), steps: toApprove() },
    'review: Continue, the allowance suffices': { world: { needsApproval: false }, steps: [...toReview('token'), { press: T.cont }] },
    // The wallet's endpoint now serves another network (changed in Settings while the screen was open).
    'review: Continue, the network changed while the screen was open': { steps: [...toReview('native'), { world: { network: OTHER_NETWORK }, press: T.cont }] },

    // The approval of the allowance (onApprove).
    'approve: Back': { world: tokenWorld(), steps: [...toApprove(), { press: T.back }] },
    'approve: the endpoint changed': { world: tokenWorld({ returns: { quoteEndpointChange: [ENDPOINT_MOVED] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote is too old (the approval does not check it)': { world: tokenWorld({ returns: { isQuoteStale: [false, true, true] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt refused': { world: tokenWorld({ returns: { requireLocalAuth: [REFUSED] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt cancelled': { world: tokenWorld({ returns: { requireLocalAuth: [CANCELLED] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt throws': { world: tokenWorld({ fails: { requireLocalAuth: ['prompt unavailable'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the signature fails': { world: tokenWorld({ fails: { signWith: ['key unavailable'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the send fails': { world: tokenWorld({ fails: { sendEvm: ['node refused the transaction'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the allowance not confirmed in time': { world: tokenWorld({ returns: { waitForAllowance: [false] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the wait fails': { world: tokenWorld({ fails: { waitForAllowance: ['poll failed'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote after the approval fails': { world: tokenWorld({ quotes: [{}, { ok: false }] }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote after the approval throws': { world: tokenWorld({ quotes: [{}, { throws: 'quote service down' }] }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the new quote uses another swap contract': { world: tokenWorld({ quotes: [{}, { to: OTHER_ZEROX }] }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the swap preparation after the approval fails': { world: tokenWorld({ fails: { prepareSwapSend: ['nonce read failed'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: success, a failed poll reported': { world: tokenWorld({ pollError: true }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the network changed while waiting for the allowance': { world: tokenWorld(), steps: [...toApprove(), { world: { network: OTHER_NETWORK }, press: T.approve() }] },
    // The endpoint check and the allowance poll still see the active network; the preparation of the swap does not.
    'approve: the network changed before the swap is prepared': {
      world: tokenWorld(),
      steps: [...toApprove(), { world: { returns: { getEndpoint: [ACTIVE_ENDPOINT, ACTIVE_ENDPOINT, { url: NODE_URL, network: { chainId: OTHER_NETWORK } }] } }, press: T.approve() }],
    },
    'approve then swap: success': { world: tokenWorld(), steps: [...toApprove(), { press: T.approve() }, { press: T.swapToken() }, { press: T.done }] },

    // The swap from the regular account (onSwap).
    'swap: Back': { steps: [...toConfirmNative(), { press: T.back }] },
    'swap: the endpoint changed': { world: { returns: { quoteEndpointChange: [ENDPOINT_MOVED] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old, refreshed and not sent': { world: { returns: { isQuoteStale: [false, true] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old and the refresh fails': { world: { returns: { isQuoteStale: [false, true] }, quotes: [{}, { ok: false }] }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old and the refresh throws': { world: { returns: { isQuoteStale: [false, true] }, fails: { prepareSwapSend: [false, 'nonce read failed'] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old and the network changed': { world: { returns: { isQuoteStale: [false, true] } }, steps: [...toConfirmNative(), { world: { network: OTHER_NETWORK }, press: T.swapNative() }] },
    'swap: the quote is too old, refreshed, then sent': { world: { returns: { isQuoteStale: [false, true, false] } }, steps: [...toConfirmNative(), { press: T.swapNative() }, { press: T.swapNative() }] },
    'swap: the spending limit refuses': { world: { returns: { spendingGateForQuote: [false] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: success': { steps: [...toConfirmNative(), { press: T.swapNative() }, { press: 'View on block explorer' }, { press: T.done }] },

    // The swap from the smart account (onAaSwap).
    'smart: the switch turned on and off': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }, { toggle: T.smartSwitch(), value: false }] },
    'smart: Continue, the preparation fails': { world: { aa: true, fails: { prepareAaSwap: ['bundler estimate failed'] } }, steps: toAaConfirm('native') },
    'smart: Continue, the preparation fails with a smart-account reason': { world: { aa: true, fails: { prepareAaSwap: ['AA21 didn\'t pay prefund'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'not enough for the fee' }] } }, steps: toAaConfirm('native') },
    'smart: Back': { world: { aa: true }, steps: [...toAaConfirm('native'), { press: T.back }] },
    'smart: the endpoint changed': { world: { aa: true, returns: { quoteEndpointChange: [ENDPOINT_MOVED] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the quote is too old, refreshed and not sent': { world: { aa: true, returns: { isQuoteStale: [false, true] } }, steps: [...toAaConfirm('token'), { press: T.aaSwapToken() }] },
    'smart: the quote is too old and the refresh fails': { world: { aa: true, returns: { isQuoteStale: [false, true] }, quotes: [{}, { ok: false }] }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the quote is too old and the refresh throws': { world: { aa: true, returns: { isQuoteStale: [false, true] }, fails: { prepareAaSwap: [false, 'bundler estimate failed'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the bundler\'s fee floor rose': { world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['fee floor rose'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: [...toAaConfirm('token'), { press: T.aaSwapToken() }] },
    'smart: the prompt refused': { world: { aa: true, returns: { requireLocalAuth: [REFUSED] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the prompt cancelled': { world: { aa: true, returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the signature fails': { world: { aa: true, fails: { signWith: ['key unavailable'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the submission fails': { world: { aa: true, fails: { sendAa: ['bundler refused'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the submission fails with a smart-account reason': { world: { aa: true, fails: { sendAa: ['AA25 invalid nonce'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'nonce' }] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: success, the receipt found': { world: { aa: true }, steps: [...toAaConfirm('token'), { press: T.aaSwapToken() }, { press: 'View on block explorer' }, { press: T.done }] },
    // The wallet's active account goes away (the context gives none until the wallet is ready again) while a
    // smart-account quote is on the screen: the screen drops its smart-account session.
    'smart: the active account goes away on the review, then Continue': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }, ...toReview('native'), { wallet: { activeAccount: null } }, { press: T.cont }] },
    'smart: the active account goes away on the confirm, then the swap': { world: { aa: true }, steps: [...toAaConfirm('native'), { wallet: { activeAccount: null } }, { press: T.aaSwapNative() }] },
    'smart: success, no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * Swap's world for the rule of confusableProblems (flow-trace.mjs): the
 * table's defaults, its roles by kind as a function of a world, and the pairs
 * that are the same on purpose. check-flow-trace.mjs applies the rule to every
 * scenario's world.
 *
 * The world has one account and one endpoint: the address a transaction was
 * prepared for is the owner's, and the endpoint a quote was prepared through
 * is the node's (and the smart-account session's), so the record cannot tell
 * those apart; section 3 of check-swap-flow.mjs runs each step with distinct
 * values for them. Amounts of zero (a transaction's value, a deposit) stand
 * for none and are not roles here.
 */
export const SWAP_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: {
      owner: OWNER,
      smartAccount: SMART,
      swapContract: ZEROX,
      otherSwapContract: OTHER_ZEROX,
      soldToken: USDC,
      nativeToken: SWAP.NATIVE_TOKEN_ADDRESS,
    },
    endpoint: { node: world.url, explorer: EVM_CHAIN.explorerTxBase },
    chainId: { activeNetwork: CAIP2, keyChain: SEND.EVM_CHAIN_ID, otherNetwork: OTHER_NETWORK },
    amount: {
      typedNative: BALANCES.parseUnits(TYPED_NATIVE, 18),
      typedToken: BALANCES.parseUnits(TYPED_TOKEN, TOKEN.decimals),
      nativeBalance: NATIVE_BALANCE,
      tokenBalance: TOKEN_BALANCE,
      preparedFee: PREPARED_FEE,
      preparedMaxFeePerGas: PREPARED_MAX_FEE_PER_GAS,
      preparedGasLimit: PREPARED_GAS_LIMIT,
      preparedTotal: PREPARED_TOTAL,
      buyAmount: BUY_AMOUNT,
      minBuyAmount: MIN_BUY_AMOUNT,
      quoteGas: QUOTE_GAS,
      zeroExGas: ZERO_EX_GAS,
      worstCaseFee: WORST_CASE_FEE,
      smartAccountBalance: AA_SENDER_BALANCE,
      smartAccountFee: AA_FEE,
    },
  }),
  alike: [],
});

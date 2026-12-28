// A helper for check-staking-flow.mjs (not a suite): the Staking screen run
// under Node, its handlers pressed as a person would press them, and
// everything it does recorded as a trace.
//
// This file is the Staking screen's table on flow-trace.mjs, which runs a
// screen under Node and whose header says how (the stand-in React, the loader
// of the screen's files, the runner of scenarios). What is Staking's own is
// here:
//
//   - The screen's files: src/screens/StakingScreen.tsx and every file under
//     src/screens/staking/, compiled from source. Every other module the
//     screen loads is one of the stand-ins below, chosen by the module's
//     resolved path; an import without a stand-in is refused when the files
//     are loaded, never guessed. StakingViews.tsx, the screen's presentational
//     pieces, is a stand-in too: its components are drawn as elements by name
//     with the props the screen hands them, and its exact18 is the real one.
//   - The stand-ins of the wallet, the network, the staking reads and
//     preparations, the device prompt, the signature, the alerts and the
//     token list, which record each call with its arguments (['call', name,
//     args]) and answer from the scenario's world. The pure pieces the screen
//     uses (the network profiles and the readiness gate of src/config, the
//     staking offer, the action labels and titles, the success notes, the
//     amount parser and formatter, the known staking tokens, the string
//     table) are the app's own functions, unrecorded.
//   - The world's constants and defaults, and the roles of its values that a
//     step could pass in place of one another (STAKING_WORLD_RULE, held to
//     the rule that keeps them apart by check-staking-flow.mjs).
//   - The scenarios, and `drawnOf`, the digest of what a view draws: every
//     element with its key and its props (styles, the theme and the looks
//     left out) and the text of each Text, so that a record holds what the
//     form, the reviews and the success views are given, the fee included.

import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { elementsOf, flowTrace, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';

export { shown, textOf };

const appRequire = createRequire(join(APP_ROOT, 'package.json'));
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const SEND = await appModule('src/wallet/send.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const STAKING = await appModule('src/wallet/staking.ts');
const TOKENS = await appModule('src/wallet/tokens.ts');
const READINESS = await appModule('src/config/readiness.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');
const A11Y = await appModule('src/a11y.ts');
const CORE = await import(pathToFileURL(appRequire.resolve('@shiba-wallet/core')).href);

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/StakingScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/staking/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

const SEPOLIA = 'eip155:11155111';
const HOODI = 'eip155:560048';
/** A test network on which the wallet offers no staking protocol (Base Sepolia). */
const NO_STAKING = 'eip155:84532';
/** Ethereum mainnet: refused by the readiness gate before anything is read. */
const MAINNET = 'eip155:1';
/**
 * A network other than the active one, served by the wallet's endpoint when a
 * scenario says so (OP Sepolia, one the app offers). Not Ethereum mainnet,
 * whose id is also the one the wallet's EVM key and endpoints are kept under
 * (EVM_CHAIN_ID), so that a step passing one where the other belongs is seen.
 */
const OTHER_NETWORK = 'eip155:11155420';

const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
/** The address the wallet's account has after a scenario changes it (an account switched while a review is open). */
const OTHER_OWNER = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const tokenOn = (caip2, symbol) => TOKENS.knownStakingTokensForChain(caip2).find((t) => t.symbol === symbol)?.assetId.reference ?? null;
const STETH = tokenOn(SEPOLIA, 'stETH');
const WSTETH = tokenOn(SEPOLIA, 'wstETH');
const HOODI_STETH = tokenOn(HOODI, 'stETH');
const RETH = tokenOn(HOODI, 'rETH');
/** Lido's withdrawal queue and Rocket Pool's deposit pool, as the plans of this world name them (made-up addresses). */
const QUEUE = '0x1583C7b3f4C3B008720E6BcE5726336b0aB25fdd';
const DEPOSIT_POOL = '0x320f3aAB9405e38b955178BBe75c477dECBA0C27';
const NODE_URL = 'https://node.example/rpc';
/** The endpoint the wallet uses after a scenario moves it (a Settings change or a failover elsewhere). */
const MOVED_URL = 'https://moved.example/rpc';
const HOODI_URL = 'https://hoodi.example/rpc';
const TX_HASH = `0x${'ab'.repeat(32)}`;
const APPROVE_TX_HASH = `0x${'cd'.repeat(32)}`;
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;

// The amounts the stand-ins answer with (named so that STAKING_WORLD_RULE can hold them apart).
const PREPARED_FEE = 21n;
const PREPARED_MAX_FEE_PER_GAS = 3n * 10n ** 9n;
const PREPARED_GAS_LIMIT = 7n;
const PREPARED_TOTAL_EXTRA = 28n;
const AA_SENDER_BALANCE = 10n ** 18n;
const AA_FEE = 5n;
const AA_DEPOSIT = 9n;
const STETH_BALANCE = 4n * 10n ** 15n;
const WSTETH_BALANCE = 3n * 10n ** 15n;
const WSTETH_IN_STETH = 33n * 10n ** 14n;
const RETH_BALANCE = 2n * 10n ** 15n;
const RETH_ETH_VALUE = 21n * 10n ** 14n;
const ROCKET_MINIMUM = 10n ** 16n;
const ROCKET_FEE = 5n * 10n ** 14n;
const LIDO_RECEIVE_ESTIMATE = 999n;
export const WORLD_CONSTANTS = Object.freeze({ OWNER, OTHER_OWNER, SMART, STETH, WSTETH, QUEUE, SEPOLIA, HOODI, OTHER_NETWORK, NODE_URL, MOVED_URL, HOODI_URL });

/** The theme: every colour is its own name. */
const THEME = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `theme.${key}` : undefined) });
/** The shared confirm stylesheet: every style is its own name. */
const STYLES = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `styles.${key}` : undefined) });

/** The network profile the wallet's preferences give for `caip2` (the app's own profiles). */
function profileOf(caip2) {
  const p = EVM_CHAINS.evmProfileByCaip2(caip2);
  if (!p) throw new Error(`staking-trace: no network profile for ${caip2}`);
  return Object.freeze({ caip2: p.caip2, chainIdDecimal: p.chainIdDecimal, displaySymbol: p.displaySymbol, label: p.label, testnet: p.testnet, explorerTxBase: p.explorerTxBase });
}

/**
 * The fields of Staking's world besides the answers of the stand-ins (see
 * createWorld in flow-trace.mjs):
 *
 *   chain        the active network of the wallet's preferences (Sepolia unless given)
 *   url          the URL of the wallet's Ethereum endpoint; null for none configured
 *   network      the network that endpoint serves (the active one when absent);
 *                a step may change either, as a Settings change made elsewhere would
 *   aa           whether a smart account is configured
 *   noAccount    the wallet has no Ethereum account
 *   short        per regular-account quote of a plan that needs an approval,
 *                whether the allowance is short (consumed one per quote; the
 *                first quote is short when the list is absent)
 *   simulationFails  the regular account's pre-flight simulation fails
 *   refuse       { function name: [messages] }: the next call throws a
 *                StakingRefusal with that message (consumed one per call)
 *   notAllowed   the same, with an error named FeatureNotAllowedError (the
 *                readiness gate's refusal)
 *   lido, rocket fields laid over the availability the reads give
 *   tracked      whether stETH is on the tracked token list
 *   pollError    whether the allowance poll reports a failed poll
 *   deployed, sponsored   the smart-account quote's
 *   receipt      what the receipt of a UserOperation says: { success, txHash }
 */
const DEFAULTS = Object.freeze({ chain: SEPOLIA, url: NODE_URL, aa: false });

function makeStandIns(world, env) {
  const { push, answer, failure, sync, async_ } = standInKit(world);
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  /** A stand-in that may throw a StakingRefusal from world.refuse, then records and answers as async_ does. */
  const refusing = (name, fallback) => {
    const inner = async_(name, fallback);
    return async (...args) => {
      const list = world.refuse?.[name];
      if (Array.isArray(list) && list.length > 0) {
        push(['call', name, args.map((a) => shown(a))]);
        throw new STAKING.StakingRefusal(list.shift());
      }
      const gated = world.notAllowed?.[name];
      if (Array.isArray(gated) && gated.length > 0) {
        push(['call', name, args.map((a) => shown(a))]);
        const e = new Error(gated.shift());
        e.name = 'FeatureNotAllowedError';
        throw e;
      }
      return inner(...args);
    };
  };
  const endpoint = () => ({ url: world.url, network: { chainId: world.network ?? world.chain } });
  const signer = { __tag: 'signer', address: OWNER };

  /** The plan of an action for `holder`, as planStakingAction would shape it (made-up calls; the real token addresses). */
  const planFor = (caip2, holder, action) => {
    const tag = next('plan');
    const hoodi = caip2 === HOODI;
    const steth = hoodi ? HOODI_STETH : STETH;
    const base = { __tag: tag, caip2, holder, action, notes: [`${tag}: a note of the plan.`], previewTokens: [], claim: undefined };
    const amount = action.amount ?? 0n;
    const call = (to, data, value) => ({ to, data, value });
    const withCalls = (p, calls) => ({ ...p, calls, main: calls[calls.length - 1] });
    switch (action.kind) {
      case 'stake':
        if (action.protocol === 'rocket-pool') {
          return withCalls({ ...base, protocol: 'rocket-pool', approval: null, youSend: { amount, symbol: 'test ETH', decimals: 18, approximate: false },
            youReceive: { amount: amount - 1n, symbol: 'rETH', decimals: 18, approximate: true }, contractLabel: 'Rocket Pool deposit pool',
            rebasing: false, tokenOutflow: null }, [call(DEPOSIT_POOL, '0xd0e30db0', amount)]);
        }
        return withCalls({ ...base, protocol: 'lido', approval: null, youSend: { amount, symbol: 'test ETH', decimals: 18, approximate: false },
          youReceive: { amount: LIDO_RECEIVE_ESTIMATE, symbol: action.receive, decimals: 18, approximate: true }, contractLabel: 'Lido stETH',
          rebasing: true, tokenOutflow: null }, [call(steth, '0xa1903eab', amount)]);
      case 'wrap':
        return withCalls({ ...base, protocol: 'lido', approval: { token: steth, spender: WSTETH, amount, symbol: 'stETH' },
          youSend: { amount, symbol: 'stETH', decimals: 18, approximate: false }, youReceive: { amount: LIDO_RECEIVE_ESTIMATE, symbol: 'wstETH', decimals: 18, approximate: true },
          contractLabel: 'Lido wstETH', rebasing: true, tokenOutflow: { token: steth, amount } }, [call(steth, '0x095ea7b3', 0n), call(WSTETH, '0xea598cb0', 0n)]);
      case 'unwrap':
        return withCalls({ ...base, protocol: 'lido', approval: null, youSend: { amount, symbol: 'wstETH', decimals: 18, approximate: false },
          youReceive: { amount: LIDO_RECEIVE_ESTIMATE, symbol: 'stETH', decimals: 18, approximate: true }, contractLabel: 'Lido wstETH',
          rebasing: true, tokenOutflow: { token: WSTETH, amount } }, [call(WSTETH, '0xde0e9a3e', 0n)]);
      case 'unstake':
        return withCalls({ ...base, protocol: 'lido', approval: { token: steth, spender: QUEUE, amount, symbol: 'stETH' },
          youSend: { amount, symbol: 'stETH', decimals: 18, approximate: false }, youReceive: null, contractLabel: 'Lido withdrawal queue',
          rebasing: true, tokenOutflow: { token: steth, amount } }, [call(steth, '0x095ea7b3', 0n), call(QUEUE, '0xd6681042', 0n)]);
      case 'claim':
        return withCalls({ ...base, protocol: 'lido', approval: null, youSend: null, youReceive: { amount: 6n * 10n ** 15n, symbol: 'test ETH', decimals: 18, approximate: false },
          contractLabel: 'Lido withdrawal queue', rebasing: false, tokenOutflow: null }, [call(QUEUE, '0xe3afe0a3', 0n)]);
      case 'burn':
        return withCalls({ ...base, protocol: 'rocket-pool', approval: null, youSend: { amount, symbol: 'rETH', decimals: 18, approximate: false },
          youReceive: { amount: amount + 1n, symbol: 'test ETH', decimals: 18, approximate: true }, contractLabel: 'Rocket Pool rETH',
          rebasing: false, tokenOutflow: { token: RETH, amount } }, [call(RETH, '0x42966c68', 0n)]);
      default:
        throw new Error(`staking-trace: no plan for ${action.kind}`);
    }
  };
  const evmQuote = (kind, plan) => {
    const to = kind === 'approve' ? plan.approval.token : plan.main.to;
    const amount = kind === 'approve' ? 0n : plan.main.value;
    return {
      __tag: next(kind),
      to,
      amount,
      data: kind === 'approve' ? '0x095ea7b3' : plan.main.data,
      fee: PREPARED_FEE,
      maxFeePerGas: PREPARED_MAX_FEE_PER_GAS,
      gasLimit: PREPARED_GAS_LIMIT,
      total: amount + PREPARED_TOTAL_EXTRA,
      simulation: world.simulationFails ? { ok: false, reason: 'execution reverted: STAKE_LIMIT' } : { ok: true },
    };
  };
  const bundle = (config, options) => ({
    __tag: next('bundle'),
    accountType: config.accountType,
    owner: options.ownerAddress,
    node: { __tag: 'bundleNode' },
    bundler: { __tag: 'bundler' },
  });
  const lidoAvailability = () => ({
    __tag: 'lido',
    problems: [],
    honestyLine: 'Lido on Sepolia is deprecated (stand-in honesty line).',
    stakeRefusal: null,
    unstakeRefusal: null,
    state: {},
    ...(world.lido ?? {}),
  });
  const rocketAvailability = () => ({
    __tag: 'rocket',
    depositRefusal: null,
    state: { minimumDeposit: ROCKET_MINIMUM, depositFee: ROCKET_FEE },
    ...(world.rocket ?? {}),
  });

  let wallet = world.noAccount
    ? { accounts: [], activeAccount: null }
    : { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OWNER }], activeAccount: { index: 0, name: 'Main account', imported: false } };
  wallet.signWith = async (chainId, expect, fn) => {
    push(['call', 'signWith', [shown(chainId), shown(expect)]]);
    const err = failure('signWith');
    if (err) throw err;
    return fn(signer);
  };
  let prefs = { evmChain: profileOf(world.chain), hideAmounts: false };
  const tag = (name) => name;
  const fieldLabel = (id, text) => ({ id, text, label: { nativeID: `label-${id}` }, input: { accessibilityLabelledBy: `label-${id}` } });

  const modules = {
    react: env.React.react,
    'react/jsx-runtime': env.React.jsxRuntime,
    'react-native': {
      ActivityIndicator: tag('ActivityIndicator'),
      Alert: { alert: sync('Alert.alert') },
      Linking: { openURL: async_('Linking.openURL') },
      Switch: tag('Switch'),
      Text: tag('Text'),
      View: tag('View'),
    },
    '@shiba-wallet/core': { formatAssetId: CORE.formatAssetId },
    '@shiba-wallet/chains-evm': { httpTransport: sync('httpTransport', (url) => ({ __tag: `node(${url})` })) },
    'src/a11y.ts': { spokenShortAddress: A11Y.spokenShortAddress },
    'src/components.tsx': {
      Button: tag('Button'),
      ImportedKeyNotice: tag('ImportedKeyNotice'),
      TestNetworksOnlyCard: tag('TestNetworksOnlyCard'),
      WarningBox: tag('WarningBox'),
      screenStyle: () => ({ flex: 1 }),
      switchColors: () => ({}),
      useFieldLabels: () => fieldLabel,
    },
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
    'src/config/readiness.ts': { readinessGate: READINESS.readinessGate },
    'src/config/endpoint-probe.ts': { sanitizeEndpointMessage: (s) => s },
    'src/theme.ts': { useTheme: () => THEME },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx },
    'src/components/BalanceChangePreview.tsx': { BalanceChangePreview: tag('BalanceChangePreview') },
    'src/components/RiskWarnings.tsx': { RiskWarnings: tag('RiskWarnings') },
    'src/components/SpendingPolicyViews.tsx': {
      SpendingPolicyNotice: tag('SpendingPolicyNotice'),
      spendingGateForQuote: async_('spendingGateForQuote', () => true),
    },
    'src/components/AaDepositNote.tsx': { AaDepositNote: tag('AaDepositNote') },
    'src/components/TransactionNoteField.tsx': {
      NOTE_VIEW_SCROLL_PROPS: { keyboardShouldPersistTaps: 'handled' },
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
    'src/wallet/balances.ts': { formatUnits: BALANCES.formatUnits, parseUnits: BALANCES.parseUnits },
    'src/wallet/tokens.ts': {
      addToken: async_('addToken'),
      knownStakingTokensForChain: TOKENS.knownStakingTokensForChain,
      listTokens: async_('listTokens', (chain) => (world.tracked ? TOKENS.knownStakingTokensForChain(chain).filter((x) => x.symbol === 'stETH') : [])),
    },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      describeSendError: sync('describeSendError', (e, ...rest) => ({
        title: `title of ${e instanceof Error ? e.message : String(e)}`,
        detail: `detail of ${e instanceof Error ? e.message : String(e)} (${rest.join(', ')})`,
      })),
      // The real comparison of the URL a quote was prepared through with the one the wallet would use now.
      quoteEndpointChange: sync('quoteEndpointChange', SEND.quoteEndpointChange),
      sendEvm: async_('sendEvm', (_url, _signer, quote) => ({
        __tag: next('sent'),
        txid: quote.data === '0x095ea7b3' ? APPROVE_TX_HASH : TX_HASH,
        explorerUrl: `https://explorer.example/tx/${quote.data === '0x095ea7b3' ? 'approval' : 'main'}`,
      })),
    },
    'src/wallet/swap.ts': {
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
      aaAccountTypeLabel: (type) => `type ${type}`,
      aaSenderLabel: () => 'Smart account',
      checkAaQuoteBeforeApproval: async_('checkAaQuoteBeforeApproval'),
      createAaClientFromConfig: sync('createAaClientFromConfig', bundle),
      describeAaError: sync('describeAaError', () => null),
      effectiveAaAccountType: (config) => config.accountType,
      getAaConfig: async_('getAaConfig', () => (world.aa ? { __tag: 'aaConfig', accountType: 'kernel-v3.3' } : null)),
      isAaConfigured: () => world.aa,
      resolveAaSender: async_('resolveAaSender', () => SMART),
      sendAa: async_('sendAa', () => ({ userOpHash: USER_OP_HASH })),
      waitForAaReceipt: async_('waitForAaReceipt', () => ({ summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) } })),
    },
    'src/wallet/staking.ts': {
      LIDO_RISK_STATEMENT: { __tag: 'LIDO_RISK_STATEMENT' },
      ROCKET_POOL_RISK_STATEMENT: { __tag: 'ROCKET_POOL_RISK_STATEMENT' },
      StakingRefusal: STAKING.StakingRefusal,
      planStakingAction: refusing('planStakingAction', (_node, caip2, holder, action) => planFor(caip2, holder, action)),
      prepareStakingAa: refusing('prepareStakingAa', (_bundle, _owner, plan) => ({
        __tag: next('aaQuote'),
        calls: plan.calls,
        accountType: 'kernel-v3.3',
        sender: SMART,
        senderBalance: AA_SENDER_BALANCE,
        deployed: world.deployed ?? true,
        sponsored: world.sponsored ?? false,
        fee: AA_FEE,
        deposit: AA_DEPOSIT,
      })),
      prepareStakingSend: refusing('prepareStakingSend', (_url, _from, plan) => {
        const short = plan.approval !== null && ((world.short ?? [true]).length === 0 ? false : (world.short ??= [true]).shift());
        return { step: short ? 'approve' : 'main', quote: evmQuote(short ? 'approve' : 'main', plan) };
      }),
      readLidoAvailability: async_('readLidoAvailability', (_node, caip2) => (STAKING.stakingOfferFor(caip2).lido ? lidoAvailability() : null)),
      readRocketPoolAvailability: async_('readRocketPoolAvailability', (_node, caip2) => (STAKING.stakingOfferFor(caip2).rocketPool ? rocketAvailability() : null)),
      readStakingBalances: async_('readStakingBalances', (_node, _caip2, holder, rocket) => ({
        __tag: `balances of ${holder}`,
        lido: { stETH: STETH_BALANCE, wstETH: WSTETH_BALANCE, wstETHInStETH: WSTETH_IN_STETH },
        requests: [],
        rETH: rocket ? RETH_BALANCE : null,
        rethEthValue: rocket ? RETH_ETH_VALUE : null,
        rethLock: null,
      })),
      stakingActionLabel: STAKING.stakingActionLabel,
      stakingActionTitle: STAKING.stakingActionTitle,
      stakingBalancesHolderLine: STAKING.stakingBalancesHolderLine,
      stakingOfferFor: STAKING.stakingOfferFor,
      stakingSuccessBalanceNote: STAKING.stakingSuccessBalanceNote,
    },
    'src/screens/StakingViews.tsx': {
      NetworkBadge: tag('NetworkBadge'),
      QuotedStatementCard: tag('QuotedStatementCard'),
      Row: tag('Row'),
      StakeOutcomeCard: tag('StakeOutcomeCard'),
      StakingBalancesCard: tag('StakingBalancesCard'),
      exact18: (amount) => BALANCES.formatUnits(amount, 18, 18),
    },
    'src/ui/confirm-styles.ts': { confirmStyles: STYLES, confirmContent: { __tag: 'confirmContent' } },
    'src/ui/Screen.tsx': { Screen: tag('Screen') },
    'src/ui/TextField.tsx': { TextField: tag('TextField') },
    'src/ui/text-field-looks.ts': { confirmFieldLook: { __tag: 'confirmFieldLook' } },
  };
  /**
   * A new value of the wallet's context, as its provider would give one: the
   * screen renders again. `changes.prefs`, when given, is laid over the
   * preferences instead (`prefs.chain` names the new active network by its id),
   * as a change made in Settings would give a new value of that context.
   */
  env.changeWallet = (changes) => {
    push(['wallet', shown(changes)]);
    const { prefs: prefChanges, ...walletChanges } = changes;
    if (prefChanges) {
      const { chain, ...rest } = prefChanges;
      prefs = { ...prefs, ...(chain ? { evmChain: profileOf(chain) } : {}), ...rest };
    }
    if (Object.keys(walletChanges).length > 0) wallet = { ...wallet, ...walletChanges };
    env.requestRender();
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const STAKING_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'StakingScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/** Props left out of a drawn element: how it looks, not what it is given. */
const LOOK_PROPS = new Set(['style', 'theme', 'look', 'placeholderTextColor', 'children']);

/**
 * What a view draws, as plain data: one entry per element, depth first, with
 * its type, its key when it has one, every prop but the looks above (shown as
 * flow-trace's `shown` shows a value), and the text of a Text, a T or a
 * WarningBox.
 */
export function drawnOf(els) {
  return els.map((e) => {
    const props = Object.fromEntries(Object.keys(e.props ?? {}).filter((k) => !LOOK_PROPS.has(k)).sort().map((k) => [k, shown(e.props[k])]));
    const entry = [String(e.type)];
    if (e.key !== undefined && e.key !== null) entry.push({ key: e.key });
    if (Object.keys(props).length > 0) entry.push(props);
    if (['Text', 'T', 'WarningBox'].includes(e.type)) entry.push(textOf(e));
    return entry;
  });
}

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs), with, right after
 * each ['view', …] event, a ['drawn', drawnOf(view)] event that holds what the
 * view draws. `overlay` gives texts by path in place of the screen's files.
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  const drawn = [];
  const trace = await STAKING_FLOW.runScenario(scenario, {
    overlay,
    onView: (els) => {
      drawn.push(drawnOf(els));
      if (onView) onView(els);
    },
  });
  const out = [];
  let k = 0;
  for (const e of trace) {
    out.push(e);
    if (e[0] === 'view') out.push(['drawn', drawn[k++]]);
  }
  return out;
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return STAKING_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const ENGLISH = (key, params) => I18N.t(key, params);
const SYMBOL = 'test ETH';
/** The amounts a person types, with every decimal place used, so a prompt shows the exact amount. */
const TYPED = '0.123456789012345678';
const TYPED_TOKEN = '0.002000000000000001';
const TYPED_ROCKET = '0.010000000000000007';
const action = {
  stakeSteth: (typed = TYPED) => ({ kind: 'stake', protocol: 'lido', receive: 'stETH', amount: BALANCES.parseUnits(typed, 18) }),
  stakeWsteth: () => ({ kind: 'stake', protocol: 'lido', receive: 'wstETH', amount: BALANCES.parseUnits(TYPED, 18) }),
  wrap: () => ({ kind: 'wrap', amount: BALANCES.parseUnits(TYPED_TOKEN, 18) }),
  unwrap: () => ({ kind: 'unwrap', amount: BALANCES.parseUnits(TYPED_TOKEN, 18) }),
  unstake: () => ({ kind: 'unstake', amount: BALANCES.parseUnits(TYPED_TOKEN, 18) }),
  claim: () => ({ kind: 'claim' }),
  rocket: () => ({ kind: 'stake', protocol: 'rocket-pool', amount: BALANCES.parseUnits(TYPED_ROCKET, 18) }),
  burn: () => ({ kind: 'burn', amount: BALANCES.parseUnits(TYPED_TOKEN, 18) }),
};
const T = {
  review: 'Review',
  back: 'Back',
  done: 'Done',
  tryAgain: 'Try again',
  explorer: 'View on block explorer',
  send: (a) => STAKING.stakingActionLabel(a, SYMBOL),
  smartSend: (a) => ENGLISH('staking.aa.button', { action: STAKING.stakingActionLabel(a, SYMBOL) }),
  approve: () => ENGLISH('swap.approveButton', { symbol: 'stETH' }),
  smartSwitch: () => I18N.tx('Use the smart account'),
  choice: {
    stakeWsteth: 'Stake → wstETH', wrap: 'Wrap stETH', unwrap: 'Unwrap wstETH', unstake: 'Unstake (request)', claim: 'Claim', rocket: 'Stake → rETH', burn: 'Redeem rETH',
  },
};
const REFUSED = Object.freeze({ ok: false, message: 'Authentication failed.' });
const CANCELLED = Object.freeze({ ok: false, message: I18N.t('auth.cancelled') });

/** The form's steps up to a press of Review: an optional choice, an amount (none for Claim), then Review. */
const toReview = (choice = null, typed = TYPED) => [
  ...(choice ? [{ press: choice }] : []),
  ...(choice === T.choice.claim ? [] : [{ type: 'amount', text: typed }]),
  { press: T.review },
];
const toConfirm = () => toReview();
const toApprove = () => toReview(T.choice.wrap, TYPED_TOKEN);
const toSmart = (choice = null, typed = TYPED) => [{ toggle: T.smartSwitch(), value: true }, ...toReview(choice, typed)];
/** The wallet's account changed to another address (another account chosen, or the wallet's accounts read again). */
const ACCOUNT_CHANGED = { wallet: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OTHER_OWNER }] } };

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const stake = action.stakeSteth();
  const wrap = action.wrap();
  const s = {
    // What the screen shows before a review.
    'form: Sepolia, mounted': { steps: [] },
    'form: a main network is refused by the readiness gate': { world: { chain: MAINNET }, steps: [] },
    'form: a test network with no staking protocol': { world: { chain: NO_STAKING }, steps: [] },
    'form: no Ethereum account': { world: { noAccount: true }, steps: [] },
    'form: the endpoint cannot be read': { world: { fails: { getEndpoint: ['storage unavailable'] } }, steps: [] },
    'form: Hoodi, Rocket Pool and no smart account': { world: { chain: HOODI, url: HOODI_URL, aa: true }, steps: [{ press: T.choice.rocket }] },
    'form: the staking contracts cannot be read, then Try again': { world: { fails: { readLidoAvailability: ['node down', 'node down'] } }, steps: [{ press: T.tryAgain }] },
    'form: Lido has staking paused, Review is disabled': { world: { lido: { stakeRefusal: 'Lido has staking paused on this network right now (read just now).' } }, steps: [{ type: 'amount', text: TYPED }, { press: T.review }] },
    'form: Lido\'s queue is paused, Unstake is refused': { world: { lido: { unstakeRefusal: STAKING.SEPOLIA_UNSTAKE_PAUSED } }, steps: [{ press: T.choice.unstake }, { press: T.review }] },
    'form: Rocket Pool deposits are off': { world: { chain: HOODI, url: HOODI_URL, rocket: { depositRefusal: 'Rocket Pool has deposits switched off on this network right now (read just now).' } }, steps: [{ press: T.choice.rocket }] },
    'form: no amount typed': { steps: [{ press: T.review }] },
    'form: an amount of zero': { steps: [{ type: 'amount', text: '0' }, { press: T.review }] },
    'form: an amount that does not parse, then another choice clears the error': { steps: [{ type: 'amount', text: '1.2.3' }, { press: T.review }, { press: T.choice.unwrap }] },

    // The review of the regular account (onReview).
    'regular: the plan is refused': { world: { refuse: { planStakingAction: ['Lido refuses this amount (stand-in refusal).'] } }, steps: toConfirm() },
    'regular: the preparation fails': { world: { fails: { prepareStakingSend: ['nonce read failed'] } }, steps: toConfirm() },
    'regular: the readiness gate refuses the preparation': { world: { notAllowed: { prepareStakingSend: ['Staking is offered only on test networks (stand-in refusal).'] } }, steps: toConfirm() },
    'regular: no endpoint is configured any more': { steps: [{ type: 'amount', text: TYPED }, { world: { url: null }, press: T.review }] },
    'regular: the network changed while the screen was open': { steps: [{ type: 'amount', text: TYPED }, { world: { network: OTHER_NETWORK }, press: T.review }] },
    'regular: the endpoint moved before the review': { steps: [{ type: 'amount', text: TYPED }, { world: { url: MOVED_URL }, press: T.review }] },
    'regular: Back': { steps: [...toConfirm(), { press: T.back }] },
    'regular: the pre-flight simulation fails, the button is disabled': { world: { simulationFails: true }, steps: [...toConfirm(), { press: T.send(stake) }] },

    // The stake from the regular account (onSend).
    'regular: the endpoint changed before the stake': { steps: [...toConfirm(), { world: { url: MOVED_URL }, press: T.send(stake) }] },
    'regular: the spending limit refuses': { world: { returns: { spendingGateForQuote: [false] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: the prompt throws': { world: { fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: success, stETH not tracked, then the explorer and Done': { steps: [...toConfirm(), { press: T.send(stake) }, { press: T.explorer }, { press: T.done }] },
    'regular: success, stETH tracked': { world: { tracked: true }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: success, the token list cannot be read': { world: { fails: { listTokens: ['store unavailable'] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: success, the token not added': { world: { fails: { addToken: ['already tracked'] } }, steps: [...toConfirm(), { press: T.send(stake) }] },
    'regular: success, Claim (nothing tracked, no stETH note)': { steps: [...toReview(T.choice.claim), { press: T.send(action.claim()) }] },
    'regular: the account changed between the review and the stake': { steps: [...toConfirm(), ACCOUNT_CHANGED, { press: T.send(stake) }] },
    'regular: the active network changed between the review and the stake': {
      steps: [...toConfirm(), { wallet: { prefs: { chain: HOODI } }, world: { url: HOODI_URL, chain: HOODI } }, { press: T.send(stake) }],
    },
    'regular: Hoodi, a Rocket Pool deposit': { world: { chain: HOODI, url: HOODI_URL }, steps: [...toReview(T.choice.rocket, TYPED_ROCKET), { press: T.send(action.rocket()) }] },

    // The exact approval and the action after it (onApprove, then onSend).
    'approve: Back': { steps: [...toApprove(), { press: T.back }] },
    'approve: the endpoint changed': { steps: [...toApprove(), { world: { url: MOVED_URL }, press: T.approve() }] },
    'approve: the pre-flight simulation fails, the button is disabled': { world: { simulationFails: true }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt throws': { world: { fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the allowance not confirmed in time': { world: { returns: { waitForAllowance: [false] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the wait fails': { world: { fails: { waitForAllowance: ['poll failed'] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the network changed while waiting for the allowance': { steps: [...toApprove(), { world: { network: OTHER_NETWORK }, press: T.approve() }] },
    'approve: a failed poll reported': { world: { pollError: true }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the allowance still short when quoted again': { world: { short: [true, true] }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote after the approval fails': { world: { fails: { prepareStakingSend: [false, 'nonce read failed'] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the account changed before the approval': { steps: [...toApprove(), ACCOUNT_CHANGED, { press: T.approve() }] },
    'approve then wrap: success, then Done': { steps: [...toApprove(), { press: T.approve() }, { press: T.send(wrap) }, { press: T.done }] },
    'approve then unstake: the spending limit refuses the request': {
      world: { returns: { spendingGateForQuote: [false] } }, steps: [...toReview(T.choice.unstake, TYPED_TOKEN), { press: T.approve() }, { press: T.send(action.unstake()) }],
    },

    // The smart account (onReview's smart path, then onAaSend under the pre-prompt guard).
    'smart: the switch turned on and off': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }, { toggle: T.smartSwitch(), value: false }] },
    'smart: the session cannot be set up': { world: { aa: true, fails: { createAaClientFromConfig: ['bad bundler URL', 'bad bundler URL', 'bad bundler URL', 'bad bundler URL'] } }, steps: toSmart() },
    'smart: the smart account cannot be resolved': { world: { aa: true, fails: { resolveAaSender: [false, 'bundler down'] } }, steps: toSmart() },
    'smart: the plan is refused': { world: { aa: true, refuse: { planStakingAction: ['Lido refuses this amount (stand-in refusal).'] } }, steps: toSmart() },
    'smart: the preparation fails': { world: { aa: true, fails: { prepareStakingAa: ['bundler estimate failed'] } }, steps: toSmart() },
    'smart: the preparation fails with a smart-account reason': {
      world: { aa: true, fails: { prepareStakingAa: ['AA21 didn\'t pay prefund'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'not enough for the fee' }] } }, steps: toSmart(),
    },
    'smart: Back': { world: { aa: true }, steps: [...toSmart(), { press: T.back }] },
    'smart: the endpoint changed': { world: { aa: true }, steps: [...toSmart(), { world: { url: MOVED_URL }, press: T.smartSend(stake) }] },
    'smart: the bundler\'s fee floor rose': { world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['fee floor rose'] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the bundler\'s fee floor rose, a smart-account reason': {
      world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['AA95 out of gas'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'the fee rose' }] } },
      steps: [...toSmart(), { press: T.smartSend(stake) }],
    },
    'smart: the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: [...toSmart(T.choice.wrap, TYPED_TOKEN), { press: T.smartSend(wrap) }] },
    'smart: the prompt refused': { world: { aa: true, returns: { requireLocalAuth: [REFUSED] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the prompt cancelled': { world: { aa: true, returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the prompt throws': { world: { aa: true, fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the signature fails': { world: { aa: true, fails: { signWith: ['key unavailable'] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the submission fails': { world: { aa: true, fails: { sendAa: ['bundler refused'] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the submission fails with a smart-account reason': {
      world: { aa: true, fails: { sendAa: ['AA25 invalid nonce'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'nonce' }] } }, steps: [...toSmart(), { press: T.smartSend(stake) }],
    },
    'smart: success, the receipt found, then the explorer and Done': { world: { aa: true }, steps: [...toSmart(), { press: T.smartSend(stake) }, { press: T.explorer }, { press: T.done }] },
    'smart: success, a wrap in one operation of two calls, not deployed yet': { world: { aa: true, deployed: false }, steps: [...toSmart(T.choice.wrap, TYPED_TOKEN), { press: T.smartSend(wrap) }] },
    'smart: success, sponsored': { world: { aa: true, sponsored: true }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: success, no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: success, the operation reverted on-chain': { world: { aa: true, receipt: { success: false } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: success, the receipt without a transaction hash': { world: { aa: true, receipt: { txHash: null } }, steps: [...toSmart(), { press: T.smartSend(stake) }] },
    'smart: the account changed between the review and the stake': { world: { aa: true }, steps: [...toSmart(), ACCOUNT_CHANGED, { press: T.smartSend(stake) }] },
    'smart: the active account goes away on the review': { world: { aa: true }, steps: [...toSmart(), { wallet: { activeAccount: null } }, { press: T.smartSend(stake) }] },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * Staking's world for the rule of confusableProblems (flow-trace.mjs): the
 * table's defaults, its roles by kind as a function of a world, and the pairs
 * that are the same on purpose.
 *
 * The smart-account session is built from the node URL the screen shows, so
 * the record cannot tell the two endpoints apart; check-staking-flow.mjs runs
 * each step with distinct values for them. A world whose active network is
 * Ethereum mainnet stops at the readiness gate before any step runs, so its
 * active network is not a role there (it is the id the wallet's EVM key is
 * kept under). A world whose endpoint has moved to MOVED_URL (or is Hoodi's)
 * has that URL as its node, so the other role of that URL is not a role there.
 * Amounts of zero (a transaction's value, a deposit) stand for
 * none and are not roles here.
 */
export const STAKING_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: {
      owner: OWNER,
      otherOwner: OTHER_OWNER,
      smartAccount: SMART,
      stETH: STETH,
      wstETH: WSTETH,
      hoodiStETH: HOODI_STETH,
      rETH: RETH,
      withdrawalQueue: QUEUE,
      depositPool: DEPOSIT_POOL,
    },
    endpoint: { node: world.url, moved: world.url === MOVED_URL ? null : MOVED_URL, hoodi: world.url === HOODI_URL ? null : HOODI_URL },
    chainId: {
      activeNetwork: world.chain === MAINNET ? null : world.chain,
      keyChain: SEND.EVM_CHAIN_ID,
      otherNetwork: OTHER_NETWORK,
      noStaking: world.chain === NO_STAKING ? null : NO_STAKING,
      hoodi: world.chain === HOODI ? null : HOODI,
    },
    amount: {
      typed: BALANCES.parseUnits(TYPED, 18),
      typedToken: BALANCES.parseUnits(TYPED_TOKEN, 18),
      typedRocket: BALANCES.parseUnits(TYPED_ROCKET, 18),
      preparedFee: PREPARED_FEE,
      preparedMaxFeePerGas: PREPARED_MAX_FEE_PER_GAS,
      preparedGasLimit: PREPARED_GAS_LIMIT,
      preparedTotalExtra: PREPARED_TOTAL_EXTRA,
      smartAccountBalance: AA_SENDER_BALANCE,
      smartAccountFee: AA_FEE,
      smartAccountDeposit: AA_DEPOSIT,
      stethBalance: STETH_BALANCE,
      wstethBalance: WSTETH_BALANCE,
      wstethInSteth: WSTETH_IN_STETH,
      rethBalance: RETH_BALANCE,
      rethEthValue: RETH_ETH_VALUE,
      rocketMinimum: ROCKET_MINIMUM,
      rocketFee: ROCKET_FEE,
      lidoReceiveEstimate: LIDO_RECEIVE_ESTIMATE,
    },
  }),
  alike: [],
});

export { elementsOf };

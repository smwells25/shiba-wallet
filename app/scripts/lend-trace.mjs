// A helper for check-lend-flow.mjs (not a suite): the Lend screen run under
// Node, its handlers pressed as a person would press them, and everything it
// does recorded as a trace.
//
// This file is the Lend screen's table on flow-trace.mjs, which runs a screen
// under Node and whose header says how (the stand-in React, the loader of the
// screen's files, the runner of scenarios). What is Lend's own is here:
//
//   - The screen's files: src/screens/LendScreen.tsx and every file under
//     src/screens/lend/, compiled from source. Every other module the screen
//     loads is one of the stand-ins below, chosen by the module's resolved
//     path; an import without a stand-in is refused when the files are loaded,
//     never guessed. LendViews.tsx and the two pieces the screen takes from
//     StakingViews.tsx are stand-ins too: their components are drawn as
//     elements by name with the props the screen hands them.
//   - The stand-ins of the network, the lending reads and preparations, the
//     receipt reads, the smart account, the device prompt and the sends,
//     which record each call with its arguments (['call', name, args]) and
//     answer from the scenario's world. Those the Staking screen's table uses
//     too (the views' pieces, the pre-prompt guard, the wallet's and the
//     preferences' contexts and the signature) are made by
//     evm-screen-stand-ins.mjs, whose header says what each does. The pure
//     pieces the screen uses (the readiness gate of src/config, the lending
//     offer and the refusals for an account and a smart account, the amount
//     parser and formatters, the action labels and titles, the calls in words,
//     the simulation's text, the string table) are the app's own functions,
//     unrecorded; the error describer and the reader of a receipt's logs are
//     the app's own functions too, recorded with their arguments.
//   - The world's constants and defaults, and the roles of its values that a
//     step could pass in place of one another (LEND_WORLD_RULE, held to the
//     rule that keeps them apart by check-lend-flow.mjs).
//   - The scenarios.

import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { elementsOf, flowTrace, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { THEME, contextStandIns, drawnOf, runWithDrawn, viewStandIns } from './evm-screen-stand-ins.mjs';

export { shown, textOf, drawnOf, elementsOf };

const appRequire = createRequire(join(APP_ROOT, 'package.json'));
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const SEND = await appModule('src/wallet/send.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const LENDING = await appModule('src/wallet/lending.ts');
const READINESS = await appModule('src/config/readiness.ts');
const EVM = await import(pathToFileURL(appRequire.resolve('@shiba-wallet/chains-evm')).href);

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/LendScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/lend/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

/** Arbitrum Sepolia: the one network lending is offered on (wallet/lending.ts LENDING_CHAIN). */
const ARBITRUM_SEPOLIA = LENDING.LENDING_CHAIN;
/** A test network on which the wallet offers no lending market (Ethereum Sepolia). */
const NO_MARKET = 'eip155:11155111';
/** Ethereum mainnet: refused by the readiness gate before anything is read. */
const MAINNET = 'eip155:1';
/**
 * A network other than the active one, served by the wallet's endpoint when a
 * scenario says so (OP Sepolia, one the app offers). Not Ethereum mainnet,
 * whose id is also the one the wallet's EVM key and endpoints are kept under
 * (EVM_CHAIN_ID), so that a step passing one where the other belongs is seen.
 */
const OTHER_NETWORK = 'eip155:11155420';

/**
 * The engine's deployment of Aave v3 on Arbitrum Sepolia, tagged so that the
 * trace names it rather than spelling out its fields wherever it is handed on
 * (its fields are the engine's pinned constants; the plan and the offer of
 * this world carry this copy).
 */
const DEPLOYMENT = Object.freeze({ ...EVM.LENDING_DEPLOYMENTS[ARBITRUM_SEPOLIA], __tag: 'Aave v3 on Arbitrum Sepolia' });
/** Circle's test USDC, Aave's Pool and the aToken, as the engine pins them. */
const USDC = DEPLOYMENT.asset.address;
const POOL = DEPLOYMENT.pool;
const A_TOKEN = DEPLOYMENT.aToken.address;
const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
/** The address the wallet's account has after a scenario changes it (an account switched while a review is open). */
const OTHER_OWNER = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const NODE_URL = 'https://node.example/rpc';
/** The endpoint the wallet uses after a scenario moves it (a Settings change or a failover elsewhere). */
const MOVED_URL = 'https://moved.example/rpc';
const TX_HASH = `0x${'ab'.repeat(32)}`;
const APPROVE_TX_HASH = `0x${'cd'.repeat(32)}`;
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;
/** The calldata the stand-in quotes carry: the approval's, a supply's and a withdrawal's selectors. */
const APPROVE_DATA = '0x095ea7b3';
const SUPPLY_DATA = '0x617ba037';
const WITHDRAW_DATA = '0x69328dec';
const bytesOf = (hex) => Uint8Array.from(hex.slice(2).match(/../g).map((b) => Number.parseInt(b, 16)));
/** One log of a receipt, as an endpoint returns it (the Pool's; its contents are the engine's to decode). */
const RECEIPT_LOG = Object.freeze({ address: POOL, topics: [`0x${'2b'.repeat(32)}`], data: '0x' });

// The amounts the stand-ins answer with (named so that LEND_WORLD_RULE can hold them apart).
const WALLET_USDC = 25_000_000n;
const SUPPLIED = 7_654_321n;
const SUPPLIED_AFTER = 8_888_889n;
const READ_BLOCK = 4_321n;
const PREPARED_FEE = 21n;
const PREPARED_MAX_FEE_PER_GAS = 3n * 10n ** 9n;
const PREPARED_GAS_LIMIT = 7n;
const PREPARED_TOTAL_EXTRA = 28n;
/** The regular account's fee in a world with `longFee`: more than six significant digits, so a confirm shortens it. */
const LONG_FEE = 123_456_789_012_345n;
const AA_SENDER_BALANCE = 10n ** 18n;
const AA_FEE = 5n;
const AA_DEPOSIT = 9n;
export const WORLD_CONSTANTS = Object.freeze({ OWNER, OTHER_OWNER, SMART, USDC, POOL, ARBITRUM_SEPOLIA, OTHER_NETWORK, NODE_URL, MOVED_URL });
/** The lent asset as the engine pins it (its symbol and decimals), for the checks that write its amounts exactly. */
export const ASSET = Object.freeze({ symbol: DEPLOYMENT.asset.symbol, decimals: DEPLOYMENT.asset.decimals });

/**
 * The fields of Lend's world besides the answers of the stand-ins (see
 * createWorld in flow-trace.mjs):
 *
 *   chain        the active network of the wallet's preferences (Arbitrum Sepolia unless given)
 *   url          the URL of the wallet's Ethereum endpoint; null for none configured
 *   network      the network that endpoint serves (the active one when absent);
 *                a step may change either, as a Settings change made elsewhere would
 *   aa           whether a smart account is configured
 *   aaType       its kind as the wallet reads it (Kernel v3.3 unless given)
 *   noAccount    the wallet has no account at all (no active account either)
 *   noEvmAccount the wallet has an active account but no Ethereum account
 *   watchOnly, multisig   the active account's
 *   short        per regular-account quote of a supply, whether the allowance
 *                is short (consumed one per quote; the first quote is short
 *                when the list is absent)
 *   simulationFails  the regular account's pre-flight simulation fails
 *   refuse       { function name: [messages] }: the next call throws a
 *                LendingRefusal with that message (consumed one per call)
 *   notAllowed   the same, with an error named FeatureNotAllowedError (the
 *                readiness gate's refusal)
 *   readErrorEmpty  the next read of the reserve fails with an empty message
 *   pollError    whether the allowance poll reports a failed poll
 *   deployed, sponsored   the smart-account quote's
 *   receipt      what the receipt of a UserOperation says: { success, txHash }
 *   longFee      the regular account's quotes carry LONG_FEE as their fee
 */
const DEFAULTS = Object.freeze({ chain: ARBITRUM_SEPOLIA, url: NODE_URL, aa: false });

function makeStandIns(world, env) {
  const kit = standInKit(world);
  const { push, answer, failure, sync, async_ } = kit;
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  /** A stand-in that may throw a LendingRefusal from world.refuse, then records and answers as async_ does. */
  const refusing = (name, fallback) => {
    const inner = async_(name, fallback);
    return async (...args) => {
      const list = world.refuse?.[name];
      if (Array.isArray(list) && list.length > 0) {
        push(['call', name, args.map((a) => shown(a))]);
        throw new LENDING.LendingRefusal(list.shift());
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

  /** The plan of an action for `holder`, as planLending would shape it (the engine's pinned addresses; made-up calldata). */
  const planFor = (caip2, holder, action) => {
    const supply = action.kind === 'supply';
    const all = action.kind === 'withdraw' && action.amount === 'all';
    const amount = all ? SUPPLIED : action.amount;
    const call = (to, data) => ({ to, value: 0n, data: bytesOf(data) });
    const calls = supply ? [call(USDC, APPROVE_DATA), call(POOL, SUPPLY_DATA)] : [call(POOL, WITHDRAW_DATA)];
    return {
      __tag: next('plan'),
      caip2,
      deployment: DEPLOYMENT,
      holder,
      action,
      quote: { action: action.kind, chain: caip2, account: holder, amount, all, calls, refusals: [], block: READ_BLOCK },
      state: { __tag: 'reserve read for the plan' },
      position: { __tag: `position of ${holder} read for the plan` },
      calls,
      main: calls[calls.length - 1],
      approval: supply ? { token: USDC, spender: POOL, amount, symbol: DEPLOYMENT.asset.symbol } : null,
      tokenOutflow: supply ? { token: USDC, amount } : null,
    };
  };
  const evmQuote = (kind, plan) => {
    const approve = kind === 'approve';
    return {
      __tag: next(kind),
      to: approve ? plan.approval.token : plan.main.to,
      amount: 0n,
      data: approve ? APPROVE_DATA : plan.action.kind === 'supply' ? SUPPLY_DATA : WITHDRAW_DATA,
      fee: world.longFee ? LONG_FEE : PREPARED_FEE,
      maxFeePerGas: PREPARED_MAX_FEE_PER_GAS,
      gasLimit: PREPARED_GAS_LIMIT,
      total: PREPARED_TOTAL_EXTRA,
      simulation: world.simulationFails ? { ok: false, reason: 'execution reverted: 51' } : { ok: true },
    };
  };
  const bundle = (config, options) => ({
    __tag: next('bundle'),
    accountType: config.accountType,
    owner: options.ownerAddress,
    node: { __tag: 'bundleNode' },
    bundler: { __tag: 'bundler' },
  });

  const wallet = world.noAccount
    ? { accounts: [], activeAccount: null }
    : {
        accounts: world.noEvmAccount ? [] : [{ chainId: SEND.EVM_CHAIN_ID, address: OWNER }],
        activeAccount: { index: 0, name: 'Main account', imported: false, watchOnly: world.watchOnly === true, ...(world.multisig ? { multisig: true } : {}) },
      };
  const tag = (name) => name;

  const modules = {
    ...viewStandIns(env, kit),
    ...contextStandIns(env, kit, { wallet, chain: world.chain, signer, who: 'lend-trace' }),
    '@shiba-wallet/chains-evm': {
      httpTransport: sync('httpTransport', (url) => ({ __tag: `node(${url})` })),
      readLendingPosition: async_('readLendingPosition', (_node, _deployment, holder) => ({ __tag: `position of ${holder} after`, supplied: SUPPLIED_AFTER })),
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
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx, translateIn: I18N.translateIn },
    'src/wallet/biometric.ts': { requireLocalAuth: async_('requireLocalAuth', () => ({ ok: true, gated: true })) },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      // The real comparison of the URL a quote was prepared through with the one the wallet would use now.
      quoteEndpointChange: sync('quoteEndpointChange', SEND.quoteEndpointChange),
      sendEvm: async_('sendEvm', (_url, _signer, quote) => ({
        __tag: next('sent'),
        txid: quote.data === APPROVE_DATA ? APPROVE_TX_HASH : TX_HASH,
        explorerUrl: `https://explorer.example/tx/${quote.data === APPROVE_DATA ? 'approval' : 'main'}`,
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
      getAaConfig: async_('getAaConfig', () => (world.aa ? { __tag: 'aaConfig', accountType: world.aaType ?? 'kernel-v3.3' } : null)),
      isAaConfigured: () => world.aa,
      resolveAaSender: async_('resolveAaSender', () => SMART),
      sendAa: async_('sendAa', () => ({ userOpHash: USER_OP_HASH })),
      waitForAaReceipt: async_('waitForAaReceipt', () => ({
        raw: { receipt: { logs: [RECEIPT_LOG] } },
        summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) },
      })),
    },
    'src/wallet/lending.ts': {
      LendingRefusal: LENDING.LendingRefusal,
      describeLendingError: sync('describeLendingError', LENDING.describeLendingError),
      formatLending: LENDING.formatLending,
      lendingAccountRefusal: LENDING.lendingAccountRefusal,
      lendingActionLabel: LENDING.lendingActionLabel,
      lendingActionTitle: LENDING.lendingActionTitle,
      lendingCallLines: LENDING.lendingCallLines,
      // The app's own offer, with the deployment it names replaced by this world's tagged copy of it.
      lendingOfferFor: (caip2) => {
        const offer = LENDING.lendingOfferFor(caip2);
        return offer.ok ? { ...offer, deployment: DEPLOYMENT } : offer;
      },
      lendingOutcomeLines: sync('lendingOutcomeLines', (logs, plan, after) => [
        `${logs.length} log(s) of the receipt described for ${plan.holder}; the position after: ${after === null ? 'not read' : after}`,
      ]),
      lendingSimulationText: LENDING.lendingSimulationText,
      lendingSmartAccountRefusal: LENDING.lendingSmartAccountRefusal,
      planLending: refusing('planLending', (_node, caip2, holder, action) => planFor(caip2, holder, action)),
      prepareLendingAa: refusing('prepareLendingAa', (_bundle, _owner, plan) => ({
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
      prepareLendingSend: refusing('prepareLendingSend', (_url, _from, plan) => {
        const short = plan.approval !== null && ((world.short ?? [true]).length === 0 ? false : (world.short ??= [true]).shift());
        return { step: short ? 'approve' : 'main', quote: evmQuote(short ? 'approve' : 'main', plan) };
      }),
      readLendingView: refusing('readLendingView', (_node, _caip2, holder) => {
        if (world.readErrorEmpty) {
          world.readErrorEmpty = false;
          throw new Error('');
        }
        return {
          deployment: DEPLOYMENT,
          state: { __tag: 'reserve' },
          position: { __tag: `position of ${holder}`, account: holder, block: READ_BLOCK, supplied: SUPPLIED, walletBalance: WALLET_USDC },
        };
      }),
      receiptLogsOf: sync('receiptLogsOf', LENDING.receiptLogsOf),
      waitForTransactionReceipt: async_('waitForTransactionReceipt', () => ({ transactionHash: TX_HASH, logs: [RECEIPT_LOG] })),
    },
    'src/screens/LendViews.tsx': {
      LendIntro: tag('LendIntro'),
      LendPositionCard: tag('LendPositionCard'),
      LendReserveCard: tag('LendReserveCard'),
    },
    'src/screens/StakingViews.tsx': {
      NetworkBadge: tag('NetworkBadge'),
      Row: tag('Row'),
    },
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const LEND_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'LendScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs), with, right after
 * each ['view', …] event, a ['drawn', drawnOf(view)] event that holds what the
 * view draws. `overlay` gives texts by path in place of the screen's files.
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  return runWithDrawn(LEND_FLOW, scenario, { overlay, onView });
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return LEND_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const ENGLISH = (key, params) => I18N.t(key, params);
const fmt = (units) => LENDING.formatLending(units, DEPLOYMENT);
/** The amounts a person types, with every decimal place of USDC used, so a prompt shows the exact amount. */
const TYPED = '1.234567';
const TYPED_WITHDRAW = '0.500001';
const typed = (text) => BALANCES.parseUnits(text, DEPLOYMENT.asset.decimals);
const action = {
  supply: () => ({ kind: 'supply', amount: typed(TYPED) }),
  withdraw: () => ({ kind: 'withdraw', amount: typed(TYPED_WITHDRAW) }),
  withdrawAll: () => ({ kind: 'withdraw', amount: 'all' }),
};
/** The words of a plan for `a`, as the screen's buttons say them. */
const label = (a) => LENDING.lendingActionLabel({ action: a, quote: { amount: a.amount === 'all' ? SUPPLIED : a.amount, all: a.amount === 'all' }, deployment: DEPLOYMENT });
const T = {
  review: 'Review',
  back: 'Back',
  done: 'Done',
  tryAgain: 'Try again',
  max: 'Max',
  explorer: 'View on block explorer',
  withdraw: ENGLISH('lend.choice.withdraw'),
  supply: ENGLISH('lend.choice.supply'),
  send: (a) => label(a),
  smartSend: (a) => ENGLISH('staking.aa.button', { action: label(a) }),
  approve: () => ENGLISH('lend.approve.button', { amount: fmt(typed(TYPED)), symbol: DEPLOYMENT.asset.symbol }),
  smartSwitch: () => I18N.tx('Use the smart account'),
  withdrawAllSwitch: () => ENGLISH('lend.withdrawAll'),
};
const REFUSED = Object.freeze({ ok: false, message: 'Authentication failed.' });
const CANCELLED = Object.freeze({ ok: false, message: I18N.t('auth.cancelled') });

/** The form's steps up to a press of Review: a supply of TYPED unless a withdrawal is asked for. */
const toReview = (kind = 'supply') => [
  ...(kind === 'supply' ? [] : [{ press: T.withdraw }]),
  ...(kind === 'withdrawAll' ? [{ toggle: T.withdrawAllSwitch(), value: true }] : [{ type: 'amount', text: kind === 'supply' ? TYPED : TYPED_WITHDRAW }]),
  { press: T.review },
];
/** To the confirm of the regular account: a withdrawal (one call, no approval). */
const toConfirm = () => toReview('withdraw');
/** To the approval of the regular account: a supply whose allowance is short (the world's default). */
const toApprove = () => toReview('supply');
const toSmart = (kind = 'supply') => [{ toggle: T.smartSwitch(), value: true }, ...toReview(kind)];
/** The wallet's account changed to another address (another account chosen, or the wallet's accounts read again). */
const ACCOUNT_CHANGED = { wallet: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OTHER_OWNER }] } };

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const supply = action.supply();
  const withdraw = action.withdraw();
  const s = {
    // What the screen shows before a review.
    'form: Arbitrum Sepolia, mounted': { steps: [] },
    'form: a main network is refused by the readiness gate': { world: { chain: MAINNET }, steps: [] },
    'form: a test network with no lending market': { world: { chain: NO_MARKET }, steps: [] },
    'form: no account at all': { world: { noAccount: true }, steps: [] },
    'form: no Ethereum account': { world: { noEvmAccount: true }, steps: [] },
    'form: a watch-only account is refused': { world: { watchOnly: true }, steps: [] },
    'form: a multi-signature account is refused': { world: { multisig: true }, steps: [] },
    'form: the endpoint cannot be read': { world: { fails: { getEndpoint: ['storage unavailable'] } }, steps: [] },
    'form: the endpoint serves another network': { world: { network: OTHER_NETWORK }, steps: [] },
    'form: the reserve cannot be read, Max is disabled, then Try again': {
      world: { fails: { readLendingView: ['node down', 'node down'] } }, steps: [{ press: T.max }, { press: T.tryAgain }],
    },
    'form: the reserve read is refused': { world: { refuse: { readLendingView: ['The reserve changed (stand-in refusal).'] } }, steps: [] },
    'form: the reserve read fails with no message': { world: { readErrorEmpty: true }, steps: [] },
    'form: Max fills the USDC held': { steps: [{ press: T.max }] },
    'form: Withdraw, then Withdraw all on and off': {
      steps: [{ press: T.withdraw }, { toggle: T.withdrawAllSwitch(), value: true }, { toggle: T.withdrawAllSwitch(), value: false }, { press: T.supply }],
    },
    'form: no amount typed': { steps: [{ press: T.review }] },
    'form: an amount that does not parse, then another choice clears the error': { steps: [{ type: 'amount', text: '1.2.3' }, { press: T.review }, { press: T.withdraw }] },
    'form: an amount of zero is planned as typed': { world: { refuse: { planLending: ['Enter an amount greater than zero (stand-in refusal).'] } }, steps: [{ type: 'amount', text: '0' }, { press: T.review }] },
    'form: the smart account is refused for an upgraded owner': { world: { aa: true, aaType: 'kernel-7702' }, steps: [] },
    'form: the smart account switched on: the reserve read for it': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }] },

    // The review of the regular account (onReview).
    'regular: the plan is refused': { world: { refuse: { planLending: ['Aave refuses this amount (stand-in refusal).'] } }, steps: toConfirm() },
    'regular: the preparation fails': { world: { fails: { prepareLendingSend: ['nonce read failed'] } }, steps: toConfirm() },
    'regular: the preparation fails with an Aave reason': { world: { fails: { prepareLendingSend: ['execution reverted: 51'] } }, steps: toConfirm() },
    'regular: the readiness gate refuses the preparation': { world: { notAllowed: { prepareLendingSend: ['Lending is offered only on test networks (stand-in refusal).'] } }, steps: toConfirm() },
    'regular: no endpoint is configured any more': { steps: [{ press: T.withdraw }, { type: 'amount', text: TYPED_WITHDRAW }, { world: { url: null }, press: T.review }] },
    'regular: the network changed while the screen was open': { steps: [{ press: T.withdraw }, { type: 'amount', text: TYPED_WITHDRAW }, { world: { network: OTHER_NETWORK }, press: T.review }] },
    'regular: the endpoint moved before the review': { steps: [{ press: T.withdraw }, { type: 'amount', text: TYPED_WITHDRAW }, { world: { url: MOVED_URL }, press: T.review }] },
    'regular: Back': { steps: [...toConfirm(), { press: T.back }] },
    'regular: the pre-flight simulation fails, the button is disabled': { world: { simulationFails: true }, steps: [...toConfirm(), { press: T.send(withdraw) }] },

    // The supply or withdrawal from the regular account (onSend).
    'regular: the endpoint changed before the withdrawal': { steps: [...toConfirm(), { world: { url: MOVED_URL }, press: T.send(withdraw) }] },
    'regular: the spending limit refuses the supply': { world: { short: [false], returns: { spendingGateForQuote: [false] } }, steps: [...toReview('supply'), { press: T.send(supply) }] },
    'regular: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: the prompt throws': { world: { fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: the send fails with an Aave reason': { world: { fails: { sendEvm: ['execution reverted: 32'] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: success, the receipt read, then the explorer and Done': { steps: [...toConfirm(), { press: T.send(withdraw) }, { press: T.explorer }, { press: T.done }] },
    'regular: success, no receipt in time': { world: { returns: { waitForTransactionReceipt: [null] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: success, the position after cannot be read': { world: { fails: { readLendingPosition: ['node down'] } }, steps: [...toConfirm(), { press: T.send(withdraw) }] },
    'regular: success, a supply whose allowance is in place': { world: { short: [false] }, steps: [...toReview('supply'), { press: T.send(supply) }] },
    'regular: success, withdraw all': { steps: [...toReview('withdrawAll'), { press: T.send(action.withdrawAll()) }] },
    'regular: the account changed between the review and the withdrawal': { steps: [...toConfirm(), ACCOUNT_CHANGED, { press: T.send(withdraw) }] },
    'regular: the active network changed on the review (the new one has no market)': { steps: [...toConfirm(), { wallet: { prefs: { chain: NO_MARKET } }, world: { chain: NO_MARKET } }] },

    // The exact approval and the supply after it (onApprove, then onSend).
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
    'approve: the quote after the approval fails': { world: { fails: { prepareLendingSend: [false, 'nonce read failed'] } }, steps: [...toApprove(), { press: T.approve() }] },
    'approve: the account changed before the approval': { steps: [...toApprove(), ACCOUNT_CHANGED, { press: T.approve() }] },
    'approve then supply: success, then Done': { steps: [...toApprove(), { press: T.approve() }, { press: T.send(supply) }, { press: T.done }] },
    'approve then supply: a fee of more than six significant digits on both steps, then Back': {
      world: { longFee: true }, steps: [...toApprove(), { press: T.approve() }, { press: T.back }],
    },
    'approve then supply: the spending limit refuses': {
      world: { returns: { spendingGateForQuote: [false] } }, steps: [...toApprove(), { press: T.approve() }, { press: T.send(supply) }],
    },

    // The smart account (onReview's smart path, then the operation under the pre-prompt guard).
    'smart: the switch turned on and off': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }, { toggle: T.smartSwitch(), value: false }] },
    'smart: the session cannot be set up, then Review': {
      world: { aa: true, fails: { createAaClientFromConfig: ['bad bundler URL', 'bad bundler URL', 'bad bundler URL', 'bad bundler URL', 'bad bundler URL', 'bad bundler URL'] } }, steps: toSmart(),
    },
    'smart: the smart account cannot be resolved': { world: { aa: true, fails: { resolveAaSender: [false, 'bundler down'] } }, steps: toSmart() },
    'smart: the plan is refused': { world: { aa: true, refuse: { planLending: ['Aave refuses this amount (stand-in refusal).'] } }, steps: toSmart() },
    'smart: the preparation is refused': { world: { aa: true, refuse: { prepareLendingAa: ['The smart account may not lend here (stand-in refusal).'] } }, steps: toSmart() },
    'smart: the preparation fails': { world: { aa: true, fails: { prepareLendingAa: ['bundler estimate failed'] } }, steps: toSmart() },
    'smart: the preparation fails with a smart-account reason': {
      world: { aa: true, fails: { prepareLendingAa: ['AA21 didn\'t pay prefund'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'not enough for the fee' }] } }, steps: toSmart(),
    },
    'smart: Back': { world: { aa: true }, steps: [...toSmart(), { press: T.back }] },
    'smart: the endpoint changed': { world: { aa: true }, steps: [...toSmart(), { world: { url: MOVED_URL }, press: T.smartSend(supply) }] },
    'smart: the bundler\'s fee floor rose': { world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['fee floor rose'] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the bundler\'s fee floor rose, a smart-account reason': {
      world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['AA95 out of gas'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'the fee rose' }] } },
      steps: [...toSmart(), { press: T.smartSend(supply) }],
    },
    'smart: the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the prompt refused': { world: { aa: true, returns: { requireLocalAuth: [REFUSED] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the prompt cancelled': { world: { aa: true, returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the prompt throws': { world: { aa: true, fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the signature fails': { world: { aa: true, fails: { signWith: ['key unavailable'] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the submission fails': { world: { aa: true, fails: { sendAa: ['bundler refused'] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the submission fails with a smart-account reason': {
      world: { aa: true, fails: { sendAa: ['AA25 invalid nonce'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'nonce' }] } }, steps: [...toSmart(), { press: T.smartSend(supply) }],
    },
    'smart: success, the receipt found, then the explorer and Done': { world: { aa: true }, steps: [...toSmart(), { press: T.smartSend(supply) }, { press: T.explorer }, { press: T.done }] },
    'smart: success, a withdrawal of one call, not deployed yet': { world: { aa: true, deployed: false }, steps: [...toSmart('withdraw'), { press: T.smartSend(withdraw) }] },
    'smart: success, withdraw all': { world: { aa: true }, steps: [...toSmart('withdrawAll'), { press: T.smartSend(action.withdrawAll()) }] },
    'smart: success, sponsored': { world: { aa: true, sponsored: true }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: success, no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: success, the operation reverted on-chain': { world: { aa: true, receipt: { success: false } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: success, the receipt without a transaction hash': { world: { aa: true, receipt: { txHash: null } }, steps: [...toSmart(), { press: T.smartSend(supply) }] },
    'smart: the account changed between the review and the operation': { world: { aa: true }, steps: [...toSmart(), ACCOUNT_CHANGED, { press: T.smartSend(supply) }] },
    'smart: the active account goes away on the review': { world: { aa: true }, steps: [...toSmart(), { wallet: { activeAccount: null } }] },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * Lend's world for the rule of confusableProblems (flow-trace.mjs): the
 * table's defaults, its roles by kind as a function of a world, and the pairs
 * that are the same on purpose.
 *
 * The smart-account session is built from the node URL the screen shows, so
 * the record cannot tell the two endpoints apart; check-lend-flow.mjs runs
 * each step with distinct values for them. A world whose active network is
 * Ethereum mainnet stops at the readiness gate before any step runs, so its
 * active network is not a role there (it is the id the wallet's EVM key is
 * kept under). A world whose endpoint has moved to MOVED_URL has that URL as
 * its node, so the other role of that URL is not a role there. Amounts of
 * zero (a transaction's value) stand for none and are not roles here.
 */
export const LEND_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: {
      owner: OWNER,
      otherOwner: OTHER_OWNER,
      smartAccount: SMART,
      usdc: USDC,
      pool: POOL,
      aToken: A_TOKEN,
    },
    endpoint: { node: world.url, moved: world.url === MOVED_URL ? null : MOVED_URL },
    chainId: {
      activeNetwork: world.chain === MAINNET ? null : world.chain,
      keyChain: SEND.EVM_CHAIN_ID,
      otherNetwork: OTHER_NETWORK,
      noMarket: world.chain === NO_MARKET ? null : NO_MARKET,
    },
    amount: {
      typed: typed(TYPED),
      typedWithdraw: typed(TYPED_WITHDRAW),
      walletUsdc: WALLET_USDC,
      supplied: SUPPLIED,
      suppliedAfter: SUPPLIED_AFTER,
      readBlock: READ_BLOCK,
      preparedFee: PREPARED_FEE,
      longFee: world.longFee ? LONG_FEE : null,
      preparedMaxFeePerGas: PREPARED_MAX_FEE_PER_GAS,
      preparedGasLimit: PREPARED_GAS_LIMIT,
      preparedTotalExtra: PREPARED_TOTAL_EXTRA,
      smartAccountBalance: AA_SENDER_BALANCE,
      smartAccountFee: AA_FEE,
      smartAccountDeposit: AA_DEPOSIT,
    },
  }),
  alike: [],
});

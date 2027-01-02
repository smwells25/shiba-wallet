// A helper for check-bridge-flow.mjs (not a suite): the Bridge screen run under
// Node, its handlers pressed as a person would press them, and everything it
// does recorded as a trace.
//
// This file is the Bridge screen's table on flow-trace.mjs, which runs a
// screen under Node and whose header says how (the stand-in React, the loader
// of the screen's files, the runner of scenarios). What is Bridge's own is
// here:
//
//   - The screen's files: src/screens/BridgeScreen.tsx and every file under
//     src/screens/bridge/, compiled from source. Every other module the screen
//     loads is one of the stand-ins below, chosen by the module's resolved
//     path; an import without a stand-in is refused when the files are loaded,
//     never guessed. BridgeViews.tsx and the pieces the screen takes from
//     StakingViews.tsx are stand-ins too: their components are drawn as
//     elements by name with the props the screen hands them. The one
//     exception is the provider row (ProviderRadioRow), drawn with a button
//     "Choose <provider>" inside it whose press is the row's onSelect, so that
//     a scenario can choose a provider as a person taps the row.
//   - Bridge is the first screen with two networks: the transfer leaves the
//     active (source) network and arrives on another (destination) one. The
//     stand-ins keep the two apart wherever the screen hands one of them on:
//     the readers the screen gives a quote or a tracking read are asked, by
//     the stand-in, for the transport of the source network and of the
//     destination network, and each answer is recorded (['call', 'transportFor',
//     [chain id, which transport]]); a smart-account operation's receipt is
//     asked for through the readers too. The node transport records its URL
//     and every request (['call', 'transport.request', [which, method, params]]).
//   - The stand-ins of the endpoint, the quote, the preparations, the stored
//     transfers, the tracking, the smart account, the device prompt, the
//     signature and the sends, which record each call with its arguments
//     (['call', name, args]) and answer from the scenario's world. The
//     preparations refuse, as the wallet's own do, a plan made for another
//     account or another network (prepareBridgeSend, prepareBridgeApprove,
//     prepareBridgeAa), so that a step that hands them the wrong one shows.
//     The stored transfers are kept in the world as the store keeps them, and
//     a change is announced to the screen's subscription at once. The pure
//     pieces of src/wallet/bridge.ts the screen uses for its form and its
//     panels (the offer, the provider rows and choice, the labels and titles,
//     the blockers and the switch target, the fee lines, the spoken text) are
//     the app's own functions, unrecorded; the confirm model, the mint call,
//     the retry call and their lines are stand-ins built from the plan or the
//     record (their own checks are in check-bridge.mjs), unrecorded. The
//     quote deadline and the stamp of the sent time are the app's own,
//     recorded when asked. The error describers are the app's own functions,
//     recorded with their arguments.
//   - Time: during a run the screen's timers are stand-ins. setTimeout records
//     ['timer', ms] and fires (on a later task) only as the world's `timers`
//     says; clearTimeout of a timer that has not fired records ['timer
//     cleared', ms]. setInterval records ['interval', ms] and fires as the
//     world's `intervals` says (once per count); clearInterval records
//     ['interval cleared', ms]. Date.now() is one fixed instant. All are put
//     back after the run.
//   - Alerts: Alert.alert records its arguments; an alert with buttons presses
//     the button the world's `alertPress` names next (one per alert), or none.
//   - The network switch the mint and delivery panels offer: setTestNetwork
//     records its target, then (unless the world says it fails) makes it the
//     active network, as the preference Settings writes does.
//   - One endpoint address for every network. The endpoint stand-in answers
//     the world's one `url` for whichever network is active, so when a step
//     changes the active network the new network's endpoint has the same
//     address as the old one's, unless the step also sets `url`. In the app
//     an endpoint chosen in Settings is stored under its own network's chain
//     id (src/config/networks.ts, resolveSlot) and its address is checked
//     only for https, not for the network it serves (setEndpointOverride), so
//     two networks answer at one address only when the person saved the same
//     address for both. This matters because a confirm's press compares only
//     the address the quote came from with the current one
//     (quoteEndpointChange in src/wallet/send.ts), not the quote's network:
//     with one address the compare passes, and a scenario shows what the
//     press does after it; a scenario named "(another URL)" gives the new
//     network MOVED_URL and shows the compare refusing. What each such press
//     does today is named in check-bridge-flow's TODAY'S BEHAVIOUR rows.
//   - The world's constants and defaults, and the roles of its values that a
//     step could pass in place of one another (BRIDGE_WORLD_RULE).
//   - The scenarios.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { elementsOf, flowTrace, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { STYLES, THEME, contextStandIns, drawnOf, runWithDrawn, viewStandIns } from './evm-screen-stand-ins.mjs';

export { shown, textOf, drawnOf, elementsOf };

const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const SEND = await appModule('src/wallet/send.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const B = await appModule('src/wallet/bridge.ts');
const READINESS = await appModule('src/config/readiness.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');
const WATCH = await appModule('src/wallet/watch-only.ts');
const A11Y = await appModule('src/a11y.ts');

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/BridgeScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/bridge/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

/** The test networks: Ethereum Sepolia is the active (source) network unless a scenario says otherwise. */
const SEPOLIA = 'eip155:11155111';
const ARBITRUM_SEPOLIA = 'eip155:421614';
const BASE_SEPOLIA = 'eip155:84532';
const OP_SEPOLIA = 'eip155:11155420';
/** Ethereum mainnet: refused by the readiness gate before anything is read (also the id the wallet's EVM key is kept under). */
const MAINNET = 'eip155:1';
const label = (caip2) => EVM_CHAINS.evmProfileByCaip2(caip2)?.label ?? caip2;
const decimal = (caip2) => Number(caip2.slice('eip155:'.length));

const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
/** The address the wallet's account has after a scenario changes it. */
const OTHER_OWNER = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
/** A smart account other than this wallet's (an operation prepared from another sender). */
const OTHER_SMART = '0x52908400098527886E0F7030069857D2E4169EE7';
/** The contracts a plan names (stand-ins: the plan's own checks are in check-bridge.mjs). */
const POOL = '0x9Cc7e185162Aa5D1425ee924D97a87A0a34A0706';
const DESTINATION_POOL = '0x6fddB6270F6c71f31B62AE0260cfa8E2e2d186E0';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const TOKEN_MESSENGER = '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA';
const MESSAGE_TRANSMITTER = '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275';
const NODE_URL = 'https://node.example/rpc';
/** The endpoint the wallet uses after a scenario moves it (a Settings change). */
const MOVED_URL = 'https://moved.example/rpc';
/** The endpoint a failover moves a quote to (callWithFailover). */
const FAILOVER_URL = 'https://failover.example/rpc';
const BUNDLER_URL = 'https://bundler.example/rpc';
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
/** The operation of a second smart-account send in one run. */
const SECOND_USER_OP_HASH = `0x${'0f'.repeat(32)}`;
/** The readiness gate's refusal as the scenarios throw it (two sentences, so that a cut to the first one shows). */
const NOT_ALLOWED_SENTENCE = 'Bridging is for test networks. Nothing was sent.';
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;
const SOURCE_TX_HASH = `0x${'5c'.repeat(32)}`;
const MINTED_TX_HASH = `0x${'3d'.repeat(32)}`;
/** The fixed instant Date.now() answers during a run. */
const NOW_MS = 1_795_000_000_000;
/** When a stored transfer was sent (before the app was closed). */
const SENT_AT = 1_794_990_000_000;

// The amounts (named so that BRIDGE_WORLD_RULE can hold them apart).
const NATIVE_TYPED = '0.0002';
const NATIVE_AMOUNT = 200_000_000_000_000n;
const USDC_TYPED = '1.5';
const USDC_AMOUNT = 1_500_000n;
const MESSAGING_FEE = 31_000_000_000n;
const EOA_FEE = 21_000_000_000n;
/**
 * The regular account's fee in a world with `longFee`, and the provider's fee
 * the confirm model's fee line then carries: more than six significant digits,
 * so a confirm shortens it.
 */
const LONG_FEE = 123_456_789_012_345n;
/**
 * The fees of an OP-stack sending network in a world with `opStack`, as
 * wallet/send.ts quotes them (OpStackFees): the oracle's estimate of the
 * layer 1 data fee, what the quote reserves for it (the estimate and half
 * again, L1_DATA_FEE_HEADROOM_PERCENT), and the worst-case operator fee. The
 * regular account's fee then includes the reserve and the operator fee.
 */
const L1_DATA_FEE_ESTIMATE = 4_000_000_000_000n;
const L1_DATA_FEE = 6_000_000_000_000n;
const OPERATOR_FEE = 700_000_000n;
/** Circle's fee in USDC (6 decimals) that the confirm model's fee line carries in a world with `usdcFee`, with its figure. */
const USDC_FEE = 1_234n;
/** What the confirm model says in a world with `modelNotes`: one note of the provider's adapter and a second recipient line, a warning. */
const MODEL_NOTE = 'The pool may hold the coin until someone sends a second transaction (stand-in note).';
const MODEL_RECIPIENT_WARNING = 'The recipient has contract code on the receiving network (stand-in warning).';
/** The confirm model's time line in every world. */
const TIME_LINE = 'About two minutes (stand-in).';
const MAX_FEE_PER_GAS = 1_000_000_000n;
const GAS_LIMIT = 21_000n;
const AA_FEE = 5_000_000_000n;
const AA_DEPOSIT = 9_000_000_000n;
const SMART_BALANCE = 70_000_000_000_000_000n;
/** The regular account's balance on the receiving network, as the mint panel reads it (hex, as the node answers). */
const DESTINATION_BALANCE = '0x2386f26fc10000';

// The calldata of the stand-in calls (each a selector-like word, so a call is named by what it does).
const DATA = Object.freeze({
  lzSend: '0xc7c7f5b3',
  approve: '0x095ea7b3',
  burn: '0x8e0250ee',
  mint: '0x57ecfd28',
  retry: '0x4b1d1eb5',
});

export const WORLD_CONSTANTS = Object.freeze({
  SEPOLIA, ARBITRUM_SEPOLIA, BASE_SEPOLIA, OP_SEPOLIA, MAINNET, OWNER, OTHER_OWNER, SMART, OTHER_SMART, POOL, DESTINATION_POOL, USDC, TOKEN_MESSENGER,
  MESSAGE_TRANSMITTER, NODE_URL, MOVED_URL, FAILOVER_URL, BUNDLER_URL, USER_OP_HASH, BUNDLE_TX_HASH, SOURCE_TX_HASH, MINTED_TX_HASH, NATIVE_AMOUNT, USDC_AMOUNT,
  MESSAGING_FEE, DATA, SENT_AT, NOW_MS, SECOND_USER_OP_HASH, NOT_ALLOWED_SENTENCE, LONG_FEE, MODEL_NOTE, MODEL_RECIPIENT_WARNING, TIME_LINE,
  EOA_FEE, L1_DATA_FEE_ESTIMATE, L1_DATA_FEE, OPERATOR_FEE, USDC_FEE, AA_FEE,
});

/** A transaction id per send, numbered in the order of the run. */
const txHash = (n) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;

// Where a stored transfer stands (wallet/bridge.ts BridgeTransferStatus; only the fields the screen reads).
const MINT_CALL = Object.freeze({ to: MESSAGE_TRANSMITTER, value: 0n, data: DATA.mint });
const RETRY_CALL = Object.freeze({ to: DESTINATION_POOL, value: 0n, data: DATA.retry });
const STATUS = Object.freeze({
  inFlight: { state: 'in-flight', detail: 'The transfer is on its way (stand-in).' },
  attested: { state: 'awaiting-destination-action', onChain: { status: 'attested' }, destinationCalls: [MINT_CALL], detail: 'Circle has attested the burn (stand-in).' },
  cached: { state: 'awaiting-destination-action', onChain: { status: 'cached' }, destinationCalls: [RETRY_CALL], detail: 'The coin waits in the pool (stand-in).' },
  delivered: { state: 'delivered', detail: 'Delivered (stand-in).' },
});

/**
 * A stored transfer (wallet/bridge.ts BridgeTransferRecord): USDC through
 * Circle CCTP or test ETH through LayerZero, from Ethereum Sepolia unless
 * given, sent by the regular account unless given.
 */
function recordOf({ usdc = true, source = SEPOLIA, destination = usdc ? BASE_SEPOLIA : ARBITRUM_SEPOLIA, sender = OWNER, senderKind = 'regular', recipient = sender, status = STATUS.inFlight, sourceTxHash = SOURCE_TX_HASH, userOpHash = null, retryTxHash = null, n = 1 } = {}) {
  return {
    id: `bridge-${SENT_AT}-${n}`,
    providerId: usdc ? 'cctp-v2' : 'layerzero-oft',
    providerLabel: usdc ? 'Circle CCTP (USDC)' : 'LayerZero (Stargate)',
    route: { sourceChainId: decimal(source), destinationChainId: decimal(destination) },
    sourceCaip2: source,
    sourceLabel: label(source),
    destinationCaip2: destination,
    destinationLabel: label(destination),
    amountIn: usdc ? USDC_AMOUNT : NATIVE_AMOUNT,
    recipient,
    sender,
    senderKind,
    sourceTxHash,
    userOpHash,
    destinationFromBlock: 7n,
    sentAt: SENT_AT,
    status,
    checkedAt: null,
    checkError: null,
    retryTxHash,
    attested: null,
  };
}

/**
 * The fields of Bridge's world besides the answers of the stand-ins (see
 * createWorld in flow-trace.mjs):
 *
 *   chain        the active network of the wallet's preferences (Ethereum Sepolia unless given);
 *                a network switch from a panel changes it
 *   url          the URL of the wallet's Ethereum endpoint; null for none configured
 *   network      the network that endpoint serves (the active one when absent)
 *   failoverTo   a URL callWithFailover moves a quote to (none unless given)
 *   aa           whether a smart account is configured; aaType its kind (Kernel v3.3 unless given)
 *   aaSender     the sender a smart-account quote names (the smart account unless given)
 *   bundlerUrl   the bundler the configuration names (BUNDLER_URL unless given; null for none)
 *   noAccount, noEvmAccount, watchOnly, multisig   the wallet's accounts, as Lend's table has them
 *   records      the stored transfers (recordOf); readOnly: the stored list could not be read
 *   needsApproval  whether the USDC approval is still needed (true unless given)
 *   balance      what the node answers for the regular account's balance (DESTINATION_BALANCE unless given)
 *   simulationFails  a regular account's pre-flight simulation fails
 *   longFee      the regular account's quotes carry LONG_FEE as their fee instead of EOA_FEE, and the
 *                confirm model's fee line is LONG_FEE in the network's coin, with its figure (otherwise
 *                the stand-in's fee line is the plan's messaging fee as a bare number, with no figure)
 *   modelNotes   the confirm model carries MODEL_NOTE as the adapter's note and MODEL_RECIPIENT_WARNING
 *                as a second recipient line (otherwise no note and one recipient line)
 *   opStack      the regular account's quotes are those of an OP-stack sending network: they carry the
 *                layer 1 data fee (L1_DATA_FEE_ESTIMATE, reserved as L1_DATA_FEE) and the operator fee
 *                (OPERATOR_FEE), and their fee includes both (otherwise no OP-stack fees)
 *   usdcFee      the confirm model's fee line is Circle's fee, USDC_FEE in USDC with 6 decimals, with its
 *                figure (in place of the fee line of `longFee` or the stand-in's bare number)
 *   sponsored    a smart-account quote is sponsored: no fee and no deposit, its total the amount alone
 *   notDeployed  a smart-account quote is for an account not deployed yet
 *   refuse       { function name: [messages] }: the next call throws a BridgeRefusal
 *   silent       { function name: calls }: that many of the next calls are recorded and never
 *                answered (a node that does not answer), so that a deadline's timer can end the wait
 *   notAllowed   { function name: [messages] }: the next call throws the readiness gate's refusal
 *                (an Error named FeatureNotAllowedError, as config/readiness.ts throws it)
 *   holdReceipts the number of smart-account receipts (waitForAaReceipt) held back, in order;
 *                releaseReceipts: how many of the held ones have been answered (a step raises it)
 *   receipt      what the receipt of a UserOperation says: { success, txHash }
 *   languageAtReceipt  the app's language set just before that receipt is answered ('en' or 'es';
 *                unchanged unless given), so that a check can tell a sentence the screen stores
 *                in English from one in the language of the moment (check-wallet-words.mjs);
 *                the language active before the run is restored after it
 *   timers       { ms: fires left (-1: always) } for setTimeout; intervals: { ms: fires left } for setInterval
 *   alertPress   the button text pressed on each alert that has buttons, in order
 */
const DEFAULTS = Object.freeze({
  chain: SEPOLIA,
  url: NODE_URL,
  aa: false,
  records: [],
  readOnly: false,
  timers: {},
  intervals: {},
});

/** The world of the run in progress (the timers' stand-ins record into it). */
let CURRENT_WORLD = null;

function makeStandIns(world, env) {
  CURRENT_WORLD = world;
  const kit = standInKit(world);
  const { push, answer, failure, sync, async_ } = kit;
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  /** A BridgeRefusal the stand-in `name` throws next (world.refuse), or null. */
  const refusal = (name) => {
    const list = world.refuse?.[name];
    if (Array.isArray(list) && list.length > 0) return new B.BridgeRefusal(list.shift());
    return null;
  };
  /** An asynchronous stand-in that may throw a refusal (above), then records and answers as async_ does. */
  const refusing = (name, fallback) => {
    const inner = async_(name, fallback);
    return async (...args) => {
      const e = refusal(name);
      if (e) {
        push(['call', name, args.map((a) => shown(a))]);
        throw e;
      }
      const gate = world.notAllowed?.[name];
      if (Array.isArray(gate) && gate.length > 0) {
        push(['call', name, args.map((a) => shown(a))]);
        throw Object.assign(new Error(gate.shift()), { name: 'FeatureNotAllowedError' });
      }
      if (world.silent?.[name] > 0) {
        world.silent[name] -= 1;
        push(['call', name, args.map((a) => shown(a))]);
        return new Promise(() => {});
      }
      return inner(...args);
    };
  };
  const networkOf = (chainId) => ({ chainId, label: label(chainId) });
  const endpoint = () => ({ url: world.url, network: networkOf(world.network ?? world.chain) });
  const signer = { __tag: 'signer', address: OWNER };
  const view = viewStandIns(env, kit);
  const tag = (name) => name;

  const wallet = world.noAccount
    ? { accounts: [], activeAccount: null }
    : {
        accounts: world.noEvmAccount ? [] : [{ chainId: SEND.EVM_CHAIN_ID, address: OWNER }],
        activeAccount: { index: 0, name: 'Main account', imported: false, watchOnly: world.watchOnly === true, ...(world.multisig ? { multisig: true } : {}) },
      };

  // The node transports: each a function that records its requests, named by which it is.
  const transport = (which) => {
    const fn = async (method, params) => {
      push(['call', 'transport.request', [which, method, shown(params)]]);
      const err = failure(`transport.request ${method}`);
      if (err) throw err;
      if (method === 'eth_getBalance') return answer('eth_getBalance', () => world.balance ?? DESTINATION_BALANCE, []);
      return null;
    };
    fn.which = which;
    return fn;
  };
  /** What a reader the screen handed on gives for the source and the destination network, recorded. */
  const probeReaders = (readers, sourceChainId, destinationChainId) => {
    for (const chainId of [sourceChainId, destinationChainId]) {
      const t = readers.transportFor(chainId);
      push(['call', 'transportFor', [chainId, typeof t === 'function' ? t.which ?? 'an unnamed transport' : shown(t)]]);
    }
  };

  // The stored transfers, kept in the world as the store keeps them; a change is announced at once.
  const listeners = new Set();
  const announce = () => {
    for (const l of [...listeners]) l();
  };
  const list = () => [...world.records].sort((a, b) => b.sentAt - a.sentAt);
  let recorded = 0;

  const bundle = (config, options) => ({
    __tag: next('bundle'),
    accountType: config.accountType,
    chainId: options.chainId,
    owner: options.ownerAddress,
    nodeUrl: options.nodeUrl,
    bundler: { __tag: 'bundler' },
  });
  /** The regular account's worst-case fee: with the OP-stack fees included in a world with `opStack`. */
  const regularFee = () => (world.longFee ? LONG_FEE : EOA_FEE) + (world.opStack ? L1_DATA_FEE + OPERATOR_FEE : 0n);
  const sourceFeeQuote = (to, value, data) => ({
    __tag: next('eoaQuote'),
    to,
    amount: value,
    data,
    fee: regularFee(),
    maxFeePerGas: MAX_FEE_PER_GAS,
    gasLimit: GAS_LIMIT,
    opStack: world.opStack ? { l1DataFeeEstimate: L1_DATA_FEE_ESTIMATE, l1DataFee: L1_DATA_FEE, operatorFee: OPERATOR_FEE, unsignedTxBytes: 120 } : null,
    total: regularFee() + value,
    simulation: world.simulationFails ? { ok: false, reason: 'execution reverted (stand-in)' } : { ok: true },
  });
  const refuseOtherAccount = (from, plan) => {
    if (plan.senderKind !== 'regular' || plan.sender.toLowerCase() !== from.toLowerCase()) {
      throw new B.BridgeRefusal('This quote was prepared for another account. Nothing was quoted.');
    }
  };

  const ctx = contextStandIns(env, kit, { wallet, chain: world.chain, signer, who: 'bridge-trace' });
  // The preferences with the switch of the test network (PrefsContext's setTestNetwork), the same object while the
  // preferences are.
  const basePrefs = ctx['src/wallet/PrefsContext.tsx'].usePrefs;
  const setTestNetwork = async (target) => {
    push(['call', 'setTestNetwork', [target]]);
    const err = failure('setTestNetwork');
    if (err) throw err;
    world.chain = target;
    env.changeWallet({ prefs: { chain: target } });
  };
  let lastBase = null;
  let lastPrefs = null;
  const usePrefs = () => {
    const b = basePrefs();
    if (b !== lastBase) {
      lastBase = b;
      lastPrefs = { ...b, setTestNetwork };
    }
    return lastPrefs;
  };

  /** The provider row: drawn by name, with a "Choose <provider>" button whose press is the row's onSelect. */
  function ProviderRadioRow(props) {
    const { onSelect, ...rest } = props;
    return { type: 'ProviderRadioRow', key: null, props: { ...rest, onSelect, children: [{ type: 'Button', key: null, props: { title: `Choose ${props.row.label}`, onPress: onSelect } }] } };
  }

  const modules = {
    ...view,
    'react-native': {
      ...view['react-native'],
      Alert: {
        alert: (...args) => {
          push(['call', 'Alert.alert', args.map((a) => shown(a))]);
          const buttons = args[2];
          if (Array.isArray(buttons) && Array.isArray(world.alertPress) && world.alertPress.length > 0) {
            const text = world.alertPress.shift();
            const b = buttons.find((x) => x.text === text);
            push(['alert button', text]);
            if (b && typeof b.onPress === 'function') b.onPress();
          }
        },
      },
    },
    ...ctx,
    'src/wallet/PrefsContext.tsx': { usePrefs },
    'src/a11y.ts': { spokenShortAddress: A11Y.spokenShortAddress, withShortAddresses: A11Y.withShortAddresses },
    '@shiba-wallet/chains-evm': { httpTransport: sync('httpTransport', (url) => transport(`node(${url})`)) },
    'src/config/networks.ts': {
      getEndpoint: async_('getEndpoint', endpoint),
      callWithFailover: async (start, op) => {
        push(['call', 'callWithFailover', [shown(start)]]);
        const err = failure('callWithFailover');
        if (err) throw err;
        const ep = world.failoverTo ? { ...start, url: world.failoverTo } : start;
        return { value: await op(ep), endpoint: ep, switched: ep !== start };
      },
    },
    'src/config/readiness.ts': { readinessGate: READINESS.readinessGate },
    'src/config/endpoint-probe.ts': { sanitizeEndpointMessage: (s) => s },
    'src/config/evm-chain.ts': { evmProfileByCaip2: EVM_CHAINS.evmProfileByCaip2 },
    'src/theme.ts': { useTheme: () => THEME },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx, translateIn: I18N.translateIn },
    'src/wallet/biometric.ts': { requireLocalAuth: async_('requireLocalAuth', () => ({ ok: true, gated: true })) },
    'src/wallet/store-keys.ts': { AsyncStorage: { __tag: 'AsyncStorage' } },
    'src/wallet/watch-only.ts': { multisigRouteRefusal: WATCH.multisigRouteRefusal, watchOnlyRouteRefusal: WATCH.watchOnlyRouteRefusal },
    'src/wallet/useOwnAddresses.ts': { useOwnEvmAddresses: () => [{ address: OWNER, label: 'Main account' }, { address: SMART, label: 'Smart account' }] },
    'src/wallet/swap.ts': { waitForAllowance: async_('waitForAllowance', () => true) },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      describeSendError: sync('describeSendError', SEND.describeSendError),
      // The real comparison of the URL a quote was prepared through with the one the wallet would use now.
      quoteEndpointChange: sync('quoteEndpointChange', SEND.quoteEndpointChange),
      sendEvm: async_('sendEvm', (_url, _signer, _quote, explorer) => {
        world.sent = (world.sent ?? 0) + 1;
        const txid = txHash(world.sent);
        return { txid, explorerUrl: explorer ? `${explorer}${txid}` : null };
      }),
    },
    'src/wallet/aa.ts': {
      aaAccountTypeLabel: (type) => `type ${type}`,
      aaSenderLabel: () => 'Smart account',
      checkAaQuoteBeforeApproval: async_('checkAaQuoteBeforeApproval'),
      createAaClientFromConfig: sync('createAaClientFromConfig', bundle),
      describeAaError: sync('describeAaError', () => null),
      effectiveAaAccountType: (config) => config.accountType,
      fetchUserOpReceipt: async_('fetchUserOpReceipt', () => ({ __tag: 'userOpReceipt' })),
      getAaConfig: async_('getAaConfig', () => ({ __tag: world.aa ? 'aaConfig' : 'aaConfig (none)', accountType: world.aaType ?? 'kernel-v3.3', bundlerUrl: world.bundlerUrl === undefined ? BUNDLER_URL : world.bundlerUrl })),
      isAaConfigured: () => world.aa,
      resolveAaSender: async_('resolveAaSender', () => SMART),
      sendAa: async_('sendAa', () => ({ userOpHash: USER_OP_HASH })),
      waitForAaReceipt: async_('waitForAaReceipt', () => {
        const answer = () => {
          if (world.languageAtReceipt) I18N.setActiveLanguage(world.languageAtReceipt);
          return { raw: { __tag: 'receipt' }, summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) } };
        };
        if (!(world.holdReceipts > 0)) return answer();
        // Held: answered once a step has released this many receipts (or never, when the run ends first).
        world.holdReceipts -= 1;
        world.receiptsHeld = (world.receiptsHeld ?? 0) + 1;
        const place = world.receiptsHeld;
        return new Promise((resolve) => {
          const poll = () => {
            if (world.runOver) return;
            if ((world.releaseReceipts ?? 0) >= place) resolve(answer());
            else setImmediate(poll);
          };
          poll();
        });
      }),
    },
    'src/wallet/bridge.ts': {
      // Constants, the refusal and the pure pieces of the form and the panels: the app's own.
      BRIDGE_ASSETS: B.BRIDGE_ASSETS,
      BRIDGE_TRACK_INTERVAL_MS: B.BRIDGE_TRACK_INTERVAL_MS,
      BridgeRefusal: B.BridgeRefusal,
      bridgeAmountHint: B.bridgeAmountHint,
      bridgeAmountPlaceholder: B.bridgeAmountPlaceholder,
      bridgeApprovePromptTitle: B.bridgeApprovePromptTitle,
      bridgeAssetDecimals: B.bridgeAssetDecimals,
      bridgeAssetLabel: B.bridgeAssetLabel,
      bridgeButtonsNeedProviderLine: B.bridgeButtonsNeedProviderLine,
      bridgeChoiceNote: B.bridgeChoiceNote,
      bridgeCheckErrorText: B.bridgeCheckErrorText,
      bridgeFormInputsShown: B.bridgeFormInputsShown,
      bridgeMintBlocker: B.bridgeMintBlocker,
      bridgeMintCallSpoken: B.bridgeMintCallSpoken,
      bridgeMintPromptTitle: B.bridgeMintPromptTitle,
      bridgeOfferFor: B.bridgeOfferFor,
      bridgePromptTitle: B.bridgePromptTitle,
      bridgeProviderChoiceHint: B.bridgeProviderChoiceHint,
      bridgeProviderRows: B.bridgeProviderRows,
      bridgeRetryBlocker: B.bridgeRetryBlocker,
      bridgeRetryPromptTitle: B.bridgeRetryPromptTitle,
      bridgeSourceFeeLines: B.bridgeSourceFeeLines,
      bridgeSpokenText: B.bridgeSpokenText,
      bridgeSwitchButtonTitle: B.bridgeSwitchButtonTitle,
      bridgeSwitchTarget: B.bridgeSwitchTarget,
      bridgeTransferFinal: B.bridgeTransferFinal,
      chosenBridgeProvider: B.chosenBridgeProvider,
      defaultBridgeAsset: B.defaultBridgeAsset,
      regularRecipientNote: B.regularRecipientNote,
      smartAccountRecipientNote: B.smartAccountRecipientNote,
      trackedPatch: B.trackedPatch,
      upgradedAccountRecipientNote: B.upgradedAccountRecipientNote,
      usdcRecipientNote: B.usdcRecipientNote,
      usdcSmartRecipientUnavailable: B.usdcSmartRecipientUnavailable,
      // The confirm model, the mint and retry calls and their lines: stand-ins built from the plan or the record.
      bridgeConfirmModel: (plan) => ({
        title: B.bridgePromptTitle(plan),
        callLines: plan.approval ? [`approve ${plan.approval.spender} for ${plan.approval.amount} (stand-in line)`, `burn on ${plan.call.to} (stand-in line)`] : [],
        youSend: `You send ${plan.quote.amountIn} ${plan.asset} from ${plan.sourceLabel} (stand-in line).`,
        arrives: `It arrives on ${plan.destinationLabel} (stand-in line).`,
        minimum: `At least ${plan.quote.amountIn} (stand-in line).`,
        feeLines: [
          world.usdcFee
            ? { label: 'Circle fee (stand-in)', value: `${BALANCES.formatUnits(USDC_FEE, 6, 6)} USDC`, note: 'The provider’s fee (stand-in).', figure: { amount: USDC_FEE, decimals: 6, symbol: 'USDC' } }
            : world.longFee
              ? { label: 'Messaging fee (stand-in)', value: `${BALANCES.formatUnits(LONG_FEE, 18, 18)} ${plan.nativeSymbol}`, note: 'The provider’s fee (stand-in).', figure: { amount: LONG_FEE, decimals: 18, symbol: plan.nativeSymbol } }
              : { label: 'Messaging fee (stand-in)', value: `${plan.messagingFee}`, note: 'The provider’s fee (stand-in).', figure: null },
        ],
        total: `${plan.call.value + plan.messagingFee} (stand-in total)`,
        timeLines: [TIME_LINE],
        trust: plan.trust,
        destinationStep: `Delivered on ${plan.destinationLabel} (stand-in).`,
        approvalLine: plan.approval ? `Exact approval of ${plan.approval.amount} (stand-in).` : 'No approval (stand-in).',
        pinnedSummary: [`recipient ${plan.recipient}`, `sender ${plan.sender}`],
        pinnedPool: `pinned contract ${plan.call.to}`,
        recipientLines: [`to ${plan.recipient} on ${plan.destinationLabel} (stand-in line)`, ...(world.modelNotes ? [MODEL_RECIPIENT_WARNING] : [])],
        notes: world.modelNotes ? [MODEL_NOTE] : [],
      }),
      bridgeMintCall: (r) => (r.providerId === 'cctp-v2' && r.status?.state === 'awaiting-destination-action' && r.status?.onChain?.status === 'attested' ? MINT_CALL : null),
      bridgeRetryCall: (r) => (r.providerId === 'layerzero-oft' && r.status?.state === 'awaiting-destination-action' && r.status?.onChain?.status !== 'attested' ? RETRY_CALL : null),
      bridgeMintCallLine: (r) => (r.providerId === 'cctp-v2' ? `receiveMessage on ${MESSAGE_TRANSMITTER} (${r.destinationLabel}), for ${r.recipient} (stand-in line)` : null),
      bridgeMintRecipientLine: (r, sending, own) => {
        if (r.recipient.toLowerCase() === sending.toLowerCase()) return null;
        const named = (a) => own.find((o) => o.address.toLowerCase() === a.toLowerCase())?.label ?? a;
        return `The mint pays ${named(r.recipient)} (${r.recipient}); ${named(sending)} (${sending}) pays the fee (stand-in line).`;
      },
      // The deadline of a quote and the stamp of the sent time: the app's own (on the timers above), recorded when asked.
      withBridgeQuoteDeadline: (work) => {
        push(['call', 'withBridgeQuoteDeadline', []]);
        return B.withBridgeQuoteDeadline(work);
      },
      broadcastStamped: (broadcast) => {
        push(['call', 'broadcastStamped', []]);
        return B.broadcastStamped(broadcast);
      },
      // The readers' default transport for a network other than the active one.
      defaultChainTransport: sync('defaultChainTransport', (chainId) => transport(`default(${chainId})`)),
      // The quote: a plan built from the request, after the readers are asked for both networks.
      quoteBridge: refusing('quoteBridge', (req) => {
        probeReaders(req.readers, decimal(req.caip2), req.destinationChainId);
        const usdc = req.providerId === 'cctp-v2';
        const destination = `eip155:${req.destinationChainId}`;
        const burn = { to: TOKEN_MESSENGER, value: 0n, data: DATA.burn };
        const lz = { to: POOL, value: req.amount + MESSAGING_FEE, data: DATA.lzSend };
        return {
          __tag: next('plan'),
          quote: { amountIn: req.amount, route: { sourceChainId: decimal(req.caip2), destinationChainId: req.destinationChainId } },
          providerId: req.providerId,
          providerLabel: usdc ? 'Circle CCTP (USDC)' : 'LayerZero (Stargate)',
          trust: { __tag: `trust of ${req.providerId}` },
          sourceCaip2: req.caip2,
          sourceLabel: label(req.caip2),
          destinationCaip2: destination,
          destinationLabel: label(destination),
          sender: req.sender,
          senderKind: req.senderKind,
          recipient: req.recipient,
          recipientKind: req.recipientKind,
          nativeSymbol: req.nativeSymbol,
          asset: usdc ? 'usdc' : 'native',
          call: usdc ? burn : lz,
          calls: usdc ? [{ to: USDC, value: 0n, data: DATA.approve }, burn] : [lz],
          approval: usdc ? { token: USDC, spender: TOKEN_MESSENGER, amount: req.amount } : null,
          messagingFee: usdc ? 0n : MESSAGING_FEE,
          destinationFromBlock: 7n,
          recipientCode: 'none',
          recipientDestinationUsdc: usdc ? 'held' : null,
        };
      }),
      bridgeNeedsApproval: async_('bridgeNeedsApproval', () => world.needsApproval ?? true),
      // The preparations refuse a plan made for another account or network, as the wallet's own do.
      prepareBridgeSend: refusing('prepareBridgeSend', (_url, from, plan) => {
        refuseOtherAccount(from, plan);
        return sourceFeeQuote(plan.call.to, plan.call.value, plan.call.data);
      }),
      prepareBridgeApprove: refusing('prepareBridgeApprove', (_url, from, plan) => {
        refuseOtherAccount(from, plan);
        return sourceFeeQuote(plan.calls[0].to, 0n, plan.calls[0].data);
      }),
      prepareBridgeAa: refusing('prepareBridgeAa', (b, _owner, plan) => {
        if (plan.senderKind !== 'smart-account') throw new B.BridgeRefusal('This quote was prepared for the regular account. Nothing was quoted.');
        if (`eip155:${b.chainId}` !== plan.sourceCaip2) throw new B.BridgeRefusal('The smart-account setup is for another network than this quote. Nothing was quoted.');
        const sender = world.aaSender ?? SMART;
        if (sender.toLowerCase() !== plan.sender.toLowerCase()) throw new B.BridgeRefusal('This quote was read for another address than the smart account. Nothing was quoted.');
        const amount = plan.calls.reduce((s, c) => s + c.value, 0n);
        return {
          __tag: next('aaQuote'),
          sender,
          calls: plan.calls,
          amount,
          // A sponsored operation costs the account nothing (wallet/aa.ts: fee 0, no deposit read).
          fee: world.sponsored ? 0n : AA_FEE,
          deposit: world.sponsored ? null : AA_DEPOSIT,
          total: amount + (world.sponsored ? 0n : AA_FEE),
          senderBalance: SMART_BALANCE,
          sponsored: world.sponsored === true,
          accountType: b.accountType,
          deployed: world.notDeployed !== true,
        };
      }),
      prepareBridgeMint: refusing('prepareBridgeMint', () => sourceFeeQuote(MESSAGE_TRANSMITTER, 0n, DATA.mint)),
      prepareBridgeRetry: refusing('prepareBridgeRetry', () => sourceFeeQuote(DESTINATION_POOL, 0n, DATA.retry)),
      // The stored transfers.
      listBridgeTransfers: () => list(),
      subscribeBridgeTransfers: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      loadBridgeTransfers: async_('loadBridgeTransfers', () => ({ readOnly: world.readOnly === true })),
      resetBridgeTransfers: refusing('resetBridgeTransfers', () => {
        world.records = [];
        world.readOnly = false;
        announce();
      }),
      recordBridgeTransfer: sync('recordBridgeTransfer', (plan, sent) => {
        recorded += 1;
        const r = {
          id: `bridge-${sent.sentAt}-${recorded}`,
          providerId: plan.providerId,
          providerLabel: plan.providerLabel,
          route: plan.quote.route,
          sourceCaip2: plan.sourceCaip2,
          sourceLabel: plan.sourceLabel,
          destinationCaip2: plan.destinationCaip2,
          destinationLabel: plan.destinationLabel,
          amountIn: plan.quote.amountIn,
          recipient: plan.recipient,
          sender: plan.sender,
          senderKind: plan.senderKind,
          sourceTxHash: sent.sourceTxHash,
          userOpHash: sent.userOpHash,
          destinationFromBlock: plan.destinationFromBlock,
          sentAt: sent.sentAt,
          status: null,
          checkedAt: null,
          checkError: null,
          retryTxHash: null,
          attested: null,
        };
        world.records = [...world.records, r];
        announce();
        return r;
      }),
      updateBridgeTransfer: sync('updateBridgeTransfer', (id, patch) => {
        const at = world.records.findIndex((r) => r.id === id);
        if (at < 0) return null;
        const r = { ...world.records[at], ...patch };
        world.records = world.records.map((x, i) => (i === at ? r : x));
        announce();
        return r;
      }),
      // The tracking: the readers asked for both networks (and for an operation's receipt), then the status.
      trackBridgeTransfer: async (record, readers) => {
        push(['call', 'trackBridgeTransfer', [record.id, shown(readers)]]);
        probeReaders(readers, record.route.sourceChainId, record.route.destinationChainId);
        if (record.sourceTxHash === null && record.userOpHash !== null) {
          await readers.userOpReceipt({ chainId: record.route.sourceChainId, userOpHash: record.userOpHash });
        }
        const err = failure('trackBridgeTransfer') ?? refusal('trackBridgeTransfer');
        if (err) throw err;
        return answer('trackBridgeTransfer', () => record.status ?? STATUS.inFlight, [record]);
      },
    },
    'src/screens/BridgeViews.tsx': {
      BridgeWarning: tag('BridgeWarning'),
      ProviderRadioRow,
      TransferStatusCard: tag('TransferStatusCard'),
      TrustStatementCard: tag('TrustStatementCard'),
    },
    'src/screens/StakingViews.tsx': {
      NetworkBadge: tag('NetworkBadge'),
      Row: tag('Row'),
      exact18: (amount) => BALANCES.formatUnits(amount, 18, 18),
    },
    'src/ui/screen-style.ts': { screenContentStyle: () => ({ __tag: 'screenContent' }) },
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const BRIDGE_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'BridgeScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/** Runs `run` with the screen's timers and clock as the stand-ins described in the header. */
async function withTimeStandIns(run) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, now: Date.now };
  globalThis.setTimeout = (fn, ms, ...args) => {
    const world = CURRENT_WORLD;
    const handle = { fakeTimer: true, ms, fired: false, cleared: false };
    world?.trace.push(['timer', ms]);
    const left = world?.timers?.[ms];
    if (left === -1 || (typeof left === 'number' && left > 0)) {
      if (left > 0) world.timers[ms] = left - 1;
      setImmediate(() => {
        if (handle.cleared) return;
        handle.fired = true;
        fn(...args);
      });
    }
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    if (handle && handle.fakeTimer) {
      if (!handle.fired && !handle.cleared) CURRENT_WORLD?.trace.push(['timer cleared', handle.ms]);
      handle.cleared = true;
      return;
    }
    real.clearTimeout(handle);
  };
  globalThis.setInterval = (fn, ms, ...args) => {
    const world = CURRENT_WORLD;
    const handle = { fakeInterval: true, ms, cleared: false };
    world?.trace.push(['interval', ms]);
    const fire = () => {
      const left = world?.intervals?.[ms];
      if (handle.cleared || !(typeof left === 'number' && left > 0)) return;
      world.intervals[ms] = left - 1;
      world.trace.push(['interval fired', ms]);
      fn(...args);
      setImmediate(fire);
    };
    setImmediate(fire);
    return handle;
  };
  globalThis.clearInterval = (handle) => {
    if (handle && handle.fakeInterval) {
      if (!handle.cleared) CURRENT_WORLD?.trace.push(['interval cleared', handle.ms]);
      handle.cleared = true;
      return;
    }
    real.clearInterval(handle);
  };
  Date.now = () => NOW_MS;
  try {
    return await run();
  } finally {
    globalThis.setTimeout = real.setTimeout;
    globalThis.clearTimeout = real.clearTimeout;
    globalThis.setInterval = real.setInterval;
    globalThis.clearInterval = real.clearInterval;
    Date.now = real.now;
    // A receipt still held is never answered after its run (waitForAaReceipt's stand-in stops waiting).
    if (CURRENT_WORLD) CURRENT_WORLD.runOver = true;
    CURRENT_WORLD = null;
  }
}

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs), with, right after
 * each ['view', …] event, a ['drawn', drawnOf(view)] event that holds what the
 * view draws. `overlay` gives texts by path in place of the screen's files.
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  const language = I18N.activeLanguage();
  try {
    return await withTimeStandIns(() => runWithDrawn(BRIDGE_FLOW, scenario, { overlay, onView }));
  } finally {
    I18N.setActiveLanguage(language);
  }
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return BRIDGE_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const E = (key, params) => I18N.t(key, params);
const SYMBOL = 'test ETH';
const nativePlanTitle = (senderKind = 'regular', destination = ARBITRUM_SEPOLIA) =>
  B.bridgePromptTitle({ quote: { amountIn: NATIVE_AMOUNT }, nativeSymbol: SYMBOL, destinationLabel: label(destination), providerLabel: 'LayerZero (Stargate)', senderKind, asset: 'native' });
const usdcPlanTitle = (senderKind = 'regular', destination = BASE_SEPOLIA) =>
  B.bridgePromptTitle({ quote: { amountIn: USDC_AMOUNT }, nativeSymbol: SYMBOL, destinationLabel: label(destination), providerLabel: 'Circle CCTP (USDC)', senderKind, asset: 'usdc' });
const T = {
  native: B.bridgeAssetLabel('native', SYMBOL),
  usdc: B.bridgeAssetLabel('usdc', SYMBOL),
  chooseLz: 'Choose LayerZero (Stargate)',
  chooseCctp: 'Choose Circle CCTP (USDC)',
  getQuotes: 'Get quotes',
  review: 'Review',
  back: 'Back',
  done: 'Done',
  explorer: 'View on block explorer',
  checkNow: 'Check now',
  reset: 'Reset the transfer list',
  prepareDelivery: 'Prepare the delivery transaction',
  sendDelivery: 'Send the delivery transaction',
  sendNative: nativePlanTitle(),
  sendNativeSmart: nativePlanTitle('smart-account'),
  sendUsdc: usdcPlanTitle(),
  sendUsdcSmart: usdcPlanTitle('smart-account'),
  approve: B.bridgeApprovePromptTitle({ approval: { amount: USDC_AMOUNT }, asset: 'usdc', nativeSymbol: SYMBOL }),
  smartSwitch: I18N.tx('Send from the smart account'),
  receiveSmart: 'Your smart account',
  mint: (destination = BASE_SEPOLIA) => E('bridge.mint.button', { destination: label(destination) }),
  switchTo: (destination) => B.bridgeSwitchButtonTitle(label(destination)),
  destination: (caip2) => label(caip2),
  alertCancel: I18N.tx('Cancel'),
  alertReset: I18N.tx('Reset'),
};
const REFUSED = Object.freeze({ ok: false, message: 'Authentication failed.' });
const CANCELLED = Object.freeze({ ok: false, message: I18N.t('auth.cancelled') });

/** Test ETH: the provider chosen and the amount typed (the destination is the first offered, Arbitrum Sepolia). */
const nativeForm = () => [{ press: T.chooseLz }, { type: 'amount', text: NATIVE_TYPED }];
/** USDC: the asset and the provider chosen and the amount typed (the destination is the first offered, Base Sepolia). */
const usdcForm = () => [{ press: T.usdc }, { press: T.chooseCctp }, { type: 'amount', text: USDC_TYPED }];
const nativeReview = () => [...nativeForm(), { press: T.review }];
const usdcReview = () => [...usdcForm(), { press: T.review }];
/** The smart account switched on, then the form. */
const smartOn = { toggle: T.smartSwitch, value: true };
/** The wallet's account changed to another address (the wallet's accounts read again). */
const ACCOUNT_CHANGED = { wallet: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OTHER_OWNER }] } };
/**
 * The active network changed in Settings (the preference), as a new value of
 * that context. Without `url` the new network's endpoint keeps the world's
 * address (see the header: one address for every network); with `url` it
 * answers at that address instead.
 */
const networkChanged = (chain, url) => ({ world: url === undefined ? { chain } : { chain, url }, wallet: { prefs: { chain } } });

/** A stored USDC transfer, attested by Circle and waiting for its mint on Base Sepolia (sent before the app was closed). */
const ATTESTED = (opts = {}) => recordOf({ usdc: true, status: STATUS.attested, ...opts });
/** A stored test-ETH transfer whose coin waits in the receiving pool for its delivery transaction (Arbitrum Sepolia). */
const CACHED = (opts = {}) => recordOf({ usdc: false, status: STATUS.cached, ...opts });

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const s = {
    // The form, before anything is quoted.
    'form: Ethereum Sepolia, mounted (test ETH)': { steps: [] },
    'form: a main network is refused by the readiness gate': { world: { chain: MAINNET }, steps: [] },
    'form: no account at all': { world: { noAccount: true }, steps: [] },
    'form: no Ethereum account': { world: { noEvmAccount: true }, steps: [] },
    'form: a watch-only account is refused': { world: { watchOnly: true }, steps: [] },
    'form: a multi-signature account is refused': { world: { multisig: true }, steps: [] },
    'form: the endpoint cannot be read': { world: { fails: { getEndpoint: ['storage unavailable'] } }, steps: [] },
    'form: the endpoint serves another network': { world: { network: OP_SEPOLIA }, steps: [] },
    'form: Base Sepolia, mounted (USDC, no test-ETH route)': { world: { chain: BASE_SEPOLIA }, steps: [{ press: T.native }] },
    'form: USDC, another destination, then test ETH again': { steps: [{ press: T.usdc }, { press: T.destination(OP_SEPOLIA) }, { press: T.chooseCctp }, { press: T.native }] },
    'form: Review without a provider is disabled': { steps: [{ type: 'amount', text: NATIVE_TYPED }, { press: T.review }] },
    'form: no amount typed': { steps: [{ press: T.chooseLz }, { press: T.review }] },
    'form: an amount of zero': { steps: [{ press: T.chooseLz }, { type: 'amount', text: '0' }, { press: T.review }] },
    'form: an amount that does not parse': { steps: [{ press: T.chooseLz }, { type: 'amount', text: '1.2.3' }, { press: T.getQuotes }] },
    'form: Get quotes': { steps: [...nativeForm(), { press: T.getQuotes }] },
    'form: Get quotes for USDC from the smart account': { world: { aa: true }, steps: [smartOn, ...usdcForm(), { press: T.getQuotes }] },
    'form: Get quotes, the provider refuses': { world: { refuse: { quoteBridge: ['The pool is paused (stand-in refusal).'] } }, steps: [...nativeForm(), { press: T.getQuotes }] },
    'form: Get quotes, the quote fails': { world: { fails: { quoteBridge: ['node down'] } }, steps: [...nativeForm(), { press: T.getQuotes }] },
    'form: Get quotes, no endpoint any more': { steps: [...nativeForm(), { world: { url: null }, press: T.getQuotes }] },
    'form: Get quotes, the network changed behind the endpoint': { steps: [...nativeForm(), { world: { network: OP_SEPOLIA }, press: T.getQuotes }] },
    'form: Get quotes, the deadline passes': { world: { timers: { 60000: 1 }, silent: { quoteBridge: 1 } }, steps: [...nativeForm(), { press: T.getQuotes }] },
    'form: Get quotes, then the amount changed (the quotes are not shown for it)': { steps: [...nativeForm(), { press: T.getQuotes }, { type: 'amount', text: '0.0003' }] },
    'form: the smart account offered, switched on and off': { world: { aa: true }, steps: [smartOn, { toggle: T.smartSwitch, value: false }] },
    'form: an upgraded owner (Kernel 7702) may send from the smart account': { world: { aa: true, aaType: 'kernel-7702' }, steps: [smartOn, { press: T.chooseLz }] },
    'form: a smart account of another kind is not offered': { world: { aa: true, aaType: 'safe' }, steps: [] },
    'form: the smart-account session cannot be set up': { world: { aa: true, fails: { createAaClientFromConfig: ['bad bundler URL'] } }, steps: [smartOn] },
    'form: USDC to the smart account offered and chosen': { world: { aa: true }, steps: [{ press: T.usdc }, { press: T.receiveSmart }, { press: T.chooseCctp }] },
    'form: the active network changed in Settings, the form starts over': { steps: [{ press: T.usdc }, { press: T.chooseCctp }, networkChanged(OP_SEPOLIA)] },

    // Review and send from the regular account: test ETH, one transaction.
    'regular: review, send, then the explorer and Done': { steps: [...nativeReview(), { press: T.sendNative }, { press: T.explorer }, { press: T.done }] },
    'regular: the quote is refused': { world: { refuse: { quoteBridge: ['The pool is paused (stand-in refusal).'] } }, steps: nativeReview() },
    'regular: the quote fails': { world: { fails: { quoteBridge: ['node down'] } }, steps: nativeReview() },
    'regular: the preparation fails': { world: { fails: { prepareBridgeSend: ['nonce read failed'] } }, steps: nativeReview() },
    'regular: the failover moved the quote to another endpoint': { world: { failoverTo: FAILOVER_URL }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: no endpoint any more at the review': { steps: [...nativeForm(), { world: { url: null }, press: T.review }] },
    'regular: the network changed behind the endpoint at the review': { steps: [...nativeForm(), { world: { network: OP_SEPOLIA }, press: T.review }] },
    'regular: the endpoint moved before the review': { steps: [...nativeForm(), { world: { url: MOVED_URL }, press: T.review }, { press: T.sendNative }] },
    'regular: the deadline passes at the review': { world: { timers: { 60000: 1 }, silent: { quoteBridge: 1 } }, steps: nativeReview() },
    'regular: Back': { steps: [...nativeReview(), { press: T.back }] },
    'regular: the adapter\'s note and a recipient warning, then Back': { world: { modelNotes: true }, steps: [...nativeReview(), { press: T.back }] },
    'regular: the endpoint changed before the send': { steps: [...nativeReview(), { world: { url: MOVED_URL }, press: T.sendNative }] },
    'regular: the endpoint serves another network at the send (the same URL)': { steps: [...nativeReview(), { world: { network: OP_SEPOLIA }, press: T.sendNative }] },
    'regular: the pre-flight simulation fails, the button is disabled': { world: { simulationFails: true }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the spending limit refuses': { world: { returns: { spendingGateForQuote: [false] } }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the prompt throws': { world: { fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...nativeReview(), { press: T.sendNative }] },
    'regular: the account changed between the review and the send': { steps: [...nativeReview(), ACCOUNT_CHANGED, { press: T.sendNative }] },
    'regular: the account changed before the review': { steps: [...nativeForm(), ACCOUNT_CHANGED, { press: T.review }] },
    'regular: the active network changed on the confirm': { steps: [...nativeReview(), networkChanged(OP_SEPOLIA)] },
    // A press on a confirm left open while the active network changed in Settings, the new network's endpoint at the
    // quote's address or at another one: what the press does today is held here and named in check-bridge-flow's
    // TODAY'S BEHAVIOUR rows (the same for the approval step and the smart account below).
    'regular: the active network changed on the confirm, then Send (the same URL)': { steps: [...nativeReview(), networkChanged(OP_SEPOLIA), { press: T.sendNative }] },
    'regular: the active network changed on the confirm, then Send (another URL)': { steps: [...nativeReview(), networkChanged(OP_SEPOLIA, MOVED_URL), { press: T.sendNative }] },
    'regular: sent from OP Sepolia to Ethereum Sepolia': { world: { chain: OP_SEPOLIA }, steps: [{ press: T.destination(SEPOLIA) }, ...nativeReview(), { press: T.sendNative.replace(label(ARBITRUM_SEPOLIA), label(SEPOLIA)) }] },

    // USDC from the regular account: the exact approval, then the burn.
    'approve: approve, the burn quoted after it, send, then Done': { steps: [...usdcReview(), { press: T.approve }, { press: T.sendUsdc }, { press: T.done }] },
    'approve: an approval already in place, the burn at once': { world: { needsApproval: false }, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'approve: the approval cannot be prepared': { world: { fails: { prepareBridgeApprove: ['nonce read failed'] } }, steps: usdcReview() },
    'approve: Back': { steps: [...usdcReview(), { press: T.back }] },
    'approve: the active network changed on the approval step, then Approve (the same URL)': { steps: [...usdcReview(), networkChanged(OP_SEPOLIA), { press: T.approve }] },
    'approve: the active network changed on the approval step, then Approve (another URL)': { steps: [...usdcReview(), networkChanged(OP_SEPOLIA, MOVED_URL), { press: T.approve }] },
    'approve: a fee of more than six significant digits on both steps, then Back': { world: { longFee: true }, steps: [...usdcReview(), { press: T.approve }, { press: T.back }] },
    // An OP-stack sending network (its layer 1 data fee and operator fee) and Circle's fee in USDC (6 decimals), on
    // the approval step and on the confirm.
    'approve: from OP Sepolia, with its layer 1 data fee and Circle\'s fee in USDC, on both steps, then Back': {
      world: { chain: OP_SEPOLIA, opStack: true, usdcFee: true }, steps: [...usdcReview(), { press: T.approve }, { press: T.back }],
    },
    'approve: the endpoint changed': { steps: [...usdcReview(), { world: { url: MOVED_URL }, press: T.approve }] },
    'approve: the pre-flight simulation fails, the button is disabled': { world: { simulationFails: true }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the prompt throws': { world: { fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the allowance not confirmed in time': { world: { returns: { waitForAllowance: [false] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the wait fails': { world: { fails: { waitForAllowance: ['poll failed'] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the burn cannot be quoted after the approval': { world: { fails: { prepareBridgeSend: ['nonce read failed'] } }, steps: [...usdcReview(), { press: T.approve }] },
    'approve: the account changed before the approval': { steps: [...usdcReview(), ACCOUNT_CHANGED, { press: T.approve }] },
    'approve: the network changed behind the endpoint before the approval (the same URL)': { steps: [...usdcReview(), { world: { network: OP_SEPOLIA }, press: T.approve }] },
    'approve: USDC to the smart account, from the regular account': {
      world: { aa: true }, steps: [{ press: T.usdc }, { press: T.receiveSmart }, { press: T.chooseCctp }, { type: 'amount', text: USDC_TYPED }, { press: T.review }, { press: T.approve }, { press: T.sendUsdc }],
    },

    // The smart account: one operation, under the pre-prompt guard.
    'smart: test ETH, one operation, the receipt found, then Done': { world: { aa: true }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }, { press: T.done }] },
    'smart: USDC, the approval and the burn in one operation': { world: { aa: true }, steps: [smartOn, ...usdcReview(), { press: T.sendUsdcSmart }] },
    'smart: the operation reverted on-chain': { world: { aa: true, receipt: { success: false } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: a receipt without a transaction hash': { world: { aa: true, receipt: { txHash: null } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the session is gone at the review': {
      world: { aa: true }, steps: [smartOn, ...nativeForm(), { world: { fails: { createAaClientFromConfig: ['bad bundler URL'] } }, wallet: { activeAccount: { index: 0, name: 'Main account', imported: false, watchOnly: false } } }, { press: T.review }],
    },
    'smart: the smart account cannot be resolved': { world: { aa: true, fails: { resolveAaSender: ['bundler down'] } }, steps: [smartOn, ...nativeReview()] },
    'smart: the quote fails with a smart-account reason': {
      world: { aa: true, fails: { quoteBridge: ['AA21 didn\'t pay prefund'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'not enough for the fee' }] } }, steps: [smartOn, ...nativeReview()],
    },
    'smart: the quote is refused': { world: { aa: true, refuse: { quoteBridge: ['The pool is paused (stand-in refusal).'] } }, steps: [smartOn, ...nativeReview()] },
    'smart: the operation read for another sender is refused': { world: { aa: true, aaSender: OTHER_SMART }, steps: [smartOn, ...nativeReview()] },
    'smart: the deadline passes at the review': { world: { aa: true, timers: { 60000: 1 }, silent: { quoteBridge: 1 } }, steps: [smartOn, ...nativeReview()] },
    'smart: Back': { world: { aa: true }, steps: [smartOn, ...nativeReview(), { press: T.back }] },
    // A sponsored operation (the row "Network fee", no figure) from a Kernel account not deployed yet (the bundler note).
    'smart: a sponsored operation from an account not deployed yet, then Back': { world: { aa: true, sponsored: true, notDeployed: true }, steps: [smartOn, ...nativeReview(), { press: T.back }] },
    'smart: the active network changed on the confirm, then the operation (approval and burn; the same URL)': { world: { aa: true }, steps: [smartOn, ...usdcReview(), networkChanged(OP_SEPOLIA), { press: T.sendUsdcSmart }] },
    'smart: the active network changed on the confirm, then the operation (approval and burn; another URL)': { world: { aa: true }, steps: [smartOn, ...usdcReview(), networkChanged(OP_SEPOLIA, MOVED_URL), { press: T.sendUsdcSmart }] },
    'smart: the endpoint changed before the send': { world: { aa: true }, steps: [smartOn, ...nativeReview(), { world: { url: MOVED_URL }, press: T.sendNativeSmart }] },
    'smart: the bundler\'s fee floor rose': { world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['fee floor rose'] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the bundler\'s fee floor rose, a smart-account reason': {
      world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['AA95 out of gas'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'the fee rose' }] } },
      steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }],
    },
    'smart: the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the prompt refused': { world: { aa: true, returns: { requireLocalAuth: [REFUSED] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the prompt throws': { world: { aa: true, fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the signature fails': { world: { aa: true, fails: { signWith: ['key unavailable'] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the submission fails': { world: { aa: true, fails: { sendAa: ['bundler refused'] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }] },
    'smart: the submission fails with a smart-account reason': {
      world: { aa: true, fails: { sendAa: ['AA25 invalid nonce'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'nonce' }] } }, steps: [smartOn, ...nativeReview(), { press: T.sendNativeSmart }],
    },
    'smart: the account changed between the review and the operation': { world: { aa: true }, steps: [smartOn, ...nativeReview(), ACCOUNT_CHANGED, { press: T.sendNativeSmart }] },

    // The stored transfers: tracking, Check now, the list that cannot be read.
    'records: a transfer in flight at mount, tracked, then Check now': { world: { records: [recordOf({ usdc: false })] }, steps: [{ press: T.checkNow }] },
    'records: tracking fails, the error kept on the record': { world: { records: [recordOf({ usdc: false })], fails: { trackBridgeTransfer: ['node down'] } }, steps: [] },
    'records: tracking refused, the refusal kept whole': { world: { records: [recordOf({ usdc: false })], refuse: { trackBridgeTransfer: ['The record names another network (stand-in refusal).'] } }, steps: [] },
    'records: a smart account\'s transfer without its bundle transaction (the receipt through the bundler)': {
      world: { records: [recordOf({ usdc: false, sender: SMART, senderKind: 'smart-account', sourceTxHash: null, userOpHash: USER_OP_HASH })] }, steps: [],
    },
    'records: that transfer, with no bundler configured any more': {
      world: { bundlerUrl: null, records: [recordOf({ usdc: false, sender: SMART, senderKind: 'smart-account', sourceTxHash: null, userOpHash: USER_OP_HASH })] }, steps: [],
    },
    'records: the tracking interval fires once': { world: { records: [recordOf({ usdc: false })], intervals: { 15000: 1 } }, steps: [] },
    'records: a delivered transfer is not tracked': { world: { records: [recordOf({ usdc: false, status: STATUS.delivered })] }, steps: [] },
    'records: tracking answers delivered': { world: { records: [recordOf({ usdc: false })], returns: { trackBridgeTransfer: [STATUS.delivered] } }, steps: [] },
    'records: tracking from another active network (the source read through its default endpoint)': { world: { chain: ARBITRUM_SEPOLIA, records: [recordOf({ usdc: false })] }, steps: [] },
    'records: the list cannot be read, Reset': { world: { readOnly: true, records: [recordOf({ usdc: false })], alertPress: [T.alertReset] }, steps: [{ press: T.reset }] },
    'records: the list cannot be read, Reset cancelled': { world: { readOnly: true, alertPress: [T.alertCancel] }, steps: [{ press: T.reset }] },
    'records: the list cannot be read, Reset fails': { world: { readOnly: true, alertPress: [T.alertReset], refuse: { resetBridgeTransfers: ['The store cannot be written (stand-in).'] } }, steps: [{ press: T.reset }] },
    'records: the list cannot be loaded at all': { world: { fails: { loadBridgeTransfers: ['storage unavailable'] } }, steps: [] },

    // The mint of a stored USDC transfer on the receiving network (after the app was closed and opened again).
    'mint: from a stored record, switch to the receiving network, prepare, mint': {
      world: { records: [ATTESTED()] }, steps: [{ press: T.switchTo(BASE_SEPOLIA) }, { press: T.mint() }, { press: T.mint() }],
    },
    'mint: the switch of network fails': { world: { records: [ATTESTED()], fails: { setTestNetwork: ['the preference cannot be written'] } }, steps: [{ press: T.switchTo(BASE_SEPOLIA) }] },
    'mint: on the receiving network at mount, prepared, then Back': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ press: T.mint() }, { press: T.back }] },
    'mint: no coin on the receiving network': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], balance: '0x0' }, steps: [] },
    'mint: the balance cannot be read': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], fails: { 'transport.request eth_getBalance': ['node down'] } }, steps: [{ press: T.mint() }] },
    'mint: the balance answer is not a number': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], balance: 'not a number' }, steps: [] },
    'mint: the endpoint serves another network at the prepare': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ world: { network: OP_SEPOLIA }, press: T.mint() }] },
    'mint: no endpoint at the prepare': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ world: { url: null }, press: T.mint() }] },
    'mint: the preparation is refused': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], refuse: { prepareBridgeMint: ['There is no mint transaction to send for this transfer.'] } }, steps: [{ press: T.mint() }] },
    'mint: the pre-flight simulation fails, the button is disabled': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], simulationFails: true }, steps: [{ press: T.mint() }, { press: T.mint() }] },
    'mint: the prompt refused': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], returns: { requireLocalAuth: [REFUSED] } }, steps: [{ press: T.mint() }, { press: T.mint() }] },
    'mint: the prompt throws': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [{ press: T.mint() }, { press: T.mint() }] },
    'mint: the signature fails': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], fails: { signWith: ['key unavailable'] } }, steps: [{ press: T.mint() }, { press: T.mint() }] },
    'mint: the send fails': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()], fails: { sendEvm: ['node refused the transaction'] } }, steps: [{ press: T.mint() }, { press: T.mint() }] },
    'mint: a transfer the smart account sent to itself, minted by the regular account': {
      world: { chain: BASE_SEPOLIA, records: [ATTESTED({ sender: SMART, senderKind: 'smart-account', recipient: SMART })] }, steps: [{ press: T.mint() }, { press: T.mint() }],
    },
    'mint: the account changed between the prepare and the mint': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ press: T.mint() }, ACCOUNT_CHANGED, { press: T.mint() }] },
    'mint: the account changed before the prepare': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [ACCOUNT_CHANGED, { press: T.mint() }, { press: T.mint() }] },
    'mint: the active network changed between the prepare and the mint': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ press: T.mint() }, networkChanged(SEPOLIA)] },
    'mint: the endpoint moved between the prepare and the mint': { world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ press: T.mint() }, { world: { url: MOVED_URL }, press: T.mint() }] },
    'mint: the network behind the endpoint changed between the prepare and the mint (the same URL)': {
      world: { chain: BASE_SEPOLIA, records: [ATTESTED()] }, steps: [{ press: T.mint() }, { world: { network: OP_SEPOLIA }, press: T.mint() }],
    },
    'mint: already sent from this phone, no panel': { world: { chain: BASE_SEPOLIA, records: [ATTESTED({ retryTxHash: MINTED_TX_HASH })] }, steps: [] },
    'mint: from a third network, the switch offered': { world: { chain: ARBITRUM_SEPOLIA, records: [ATTESTED()] }, steps: [] },

    // The delivery transaction of a stored test-ETH transfer (Stargate's retry) on the receiving network.
    'retry: from a stored record, switch to the receiving network, prepare, send': {
      world: { records: [CACHED()] }, steps: [{ press: T.switchTo(ARBITRUM_SEPOLIA) }, { press: T.prepareDelivery }, { press: T.sendDelivery }],
    },
    'retry: the preparation fails': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()], fails: { prepareBridgeRetry: ['nonce read failed'] } }, steps: [{ press: T.prepareDelivery }] },
    'retry: the endpoint serves another network at the prepare': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()] }, steps: [{ world: { network: OP_SEPOLIA }, press: T.prepareDelivery }] },
    'retry: the pre-flight simulation fails, the button is disabled': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()], simulationFails: true }, steps: [{ press: T.prepareDelivery }, { press: T.sendDelivery }] },
    'retry: the prompt refused': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()], returns: { requireLocalAuth: [REFUSED] } }, steps: [{ press: T.prepareDelivery }, { press: T.sendDelivery }] },
    'retry: the send fails': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()], fails: { sendEvm: ['node refused the transaction'] } }, steps: [{ press: T.prepareDelivery }, { press: T.sendDelivery }] },
    'retry: the account changed between the prepare and the send': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()] }, steps: [{ press: T.prepareDelivery }, ACCOUNT_CHANGED, { press: T.sendDelivery }] },
    'retry: the endpoint moved between the prepare and the send': { world: { chain: ARBITRUM_SEPOLIA, records: [CACHED()] }, steps: [{ press: T.prepareDelivery }, { world: { url: MOVED_URL }, press: T.sendDelivery }] },
    'retry: a transfer the smart account sent, delivered by the regular account': {
      world: { chain: ARBITRUM_SEPOLIA, records: [CACHED({ sender: SMART, senderKind: 'smart-account', recipient: OWNER })] }, steps: [{ press: T.prepareDelivery }, { press: T.sendDelivery }],
    },

    // A transfer sent now, then its mint from the record it left (the success view's card).
    'sent now: a USDC transfer, tracked to attested, then minted from its record': {
      world: { needsApproval: false },
      steps: [...usdcReview(), { press: T.sendUsdc }, { world: { returns: { trackBridgeTransfer: [STATUS.attested] } }, press: T.checkNow }, { press: T.done }, { press: T.switchTo(BASE_SEPOLIA) }, { press: T.mint() }, { press: T.mint() }],
    },

    // Added by slice 36-11b, recorded on the tree before the flow was separated (9f4dc40).
    // Two operations from the smart account: the first one's receipt arrives while the second one's result is shown.
    'smart: two operations, the first receipt arrives while the second is shown': {
      world: { aa: true, holdReceipts: 2, returns: { sendAa: [{ userOpHash: USER_OP_HASH }, { userOpHash: SECOND_USER_OP_HASH }] } },
      steps: [
        smartOn, ...nativeReview(), { press: T.sendNativeSmart }, { press: T.done },
        ...nativeReview(), { press: T.sendNativeSmart },
        { world: { releaseReceipts: 1 } }, { world: { releaseReceipts: 2 } },
      ],
    },
    // The readiness gate's refusal (FeatureNotAllowedError) where the screen can meet it.
    'form: Get quotes, the feature is not allowed': { world: { notAllowed: { quoteBridge: [NOT_ALLOWED_SENTENCE] } }, steps: [...nativeForm(), { press: T.getQuotes }] },
    'form: Get quotes from the smart account, the feature is not allowed': {
      world: { aa: true, notAllowed: { quoteBridge: [NOT_ALLOWED_SENTENCE] } }, steps: [smartOn, ...nativeForm(), { press: T.getQuotes }],
    },
    'regular: the feature is not allowed at the review': { world: { notAllowed: { quoteBridge: [NOT_ALLOWED_SENTENCE] } }, steps: nativeReview() },
    'smart: the feature is not allowed at the review': { world: { aa: true, notAllowed: { quoteBridge: [NOT_ALLOWED_SENTENCE] } }, steps: [smartOn, ...nativeReview()] },
    'mint: the feature is not allowed at the preparation': {
      world: { chain: BASE_SEPOLIA, records: [ATTESTED()], notAllowed: { prepareBridgeMint: [NOT_ALLOWED_SENTENCE] } }, steps: [{ press: T.mint() }],
    },
    // The endpoint moved after the smart account's session was made: the session is made again for the new endpoint.
    'smart: the endpoint moved after the session was made, then Get quotes, review and send': {
      world: { aa: true }, steps: [smartOn, ...nativeForm(), { world: { url: MOVED_URL }, press: T.getQuotes }, { press: T.review }, { press: T.sendNativeSmart }],
    },
    'approve: USDC to the smart account after the endpoint moved': {
      world: { aa: true }, steps: [{ press: T.usdc }, { press: T.receiveSmart }, { press: T.chooseCctp }, { type: 'amount', text: USDC_TYPED }, { world: { url: MOVED_URL }, press: T.review }, { press: T.approve }, { press: T.sendUsdc }],
    },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * Bridge's world for the rule of confusableProblems (flow-trace.mjs): the
 * table's defaults, its roles by kind as a function of a world, and the pairs
 * that are the same on purpose. Bridge has two networks, so its roles keep the
 * source and the destination apart: every test network is a role of its own
 * (the active one under "activeNetwork", the others under their names), the
 * source's endpoint and the endpoints a move or a failover gives are roles,
 * and the receiving pool, the source pool, the USDC token and Circle's two
 * contracts are addresses of their own. A world whose active network is
 * Ethereum mainnet stops at the readiness gate before any step runs, so its
 * active network is not a role there (it is the id the wallet's EVM key is
 * kept under). A world whose endpoint has moved to MOVED_URL has that URL as
 * its node, so the other role of that URL is not a role there. Amounts of
 * zero (a transaction's value) stand for none and are not roles here.
 */
export const BRIDGE_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => {
    const other = (caip2) => (world.chain === caip2 ? null : caip2);
    return {
      address: {
        owner: OWNER,
        otherOwner: OTHER_OWNER,
        smartAccount: SMART,
        otherSmartAccount: OTHER_SMART,
        sourcePool: POOL,
        destinationPool: DESTINATION_POOL,
        usdc: USDC,
        tokenMessenger: TOKEN_MESSENGER,
        messageTransmitter: MESSAGE_TRANSMITTER,
      },
      endpoint: { node: world.url, moved: world.url === MOVED_URL ? null : MOVED_URL, failover: FAILOVER_URL, bundler: BUNDLER_URL },
      chainId: {
        activeNetwork: world.chain === MAINNET ? null : world.chain,
        keyChain: SEND.EVM_CHAIN_ID,
        ethereumSepolia: other(SEPOLIA),
        arbitrumSepolia: other(ARBITRUM_SEPOLIA),
        baseSepolia: other(BASE_SEPOLIA),
        opSepolia: other(OP_SEPOLIA),
      },
      amount: {
        nativeAmount: NATIVE_AMOUNT,
        usdcAmount: USDC_AMOUNT,
        messagingFee: MESSAGING_FEE,
        eoaFee: EOA_FEE,
        longFee: world.longFee ? LONG_FEE : null,
        l1DataFeeEstimate: world.opStack ? L1_DATA_FEE_ESTIMATE : null,
        l1DataFee: world.opStack ? L1_DATA_FEE : null,
        operatorFee: world.opStack ? OPERATOR_FEE : null,
        opStackFee: world.opStack ? (world.longFee ? LONG_FEE : EOA_FEE) + L1_DATA_FEE + OPERATOR_FEE : null,
        usdcFee: world.usdcFee ? USDC_FEE : null,
        smartAccountFee: AA_FEE,
        smartAccountDeposit: AA_DEPOSIT,
        smartBalance: SMART_BALANCE,
        maxFeePerGas: MAX_FEE_PER_GAS,
        gasLimit: GAS_LIMIT,
      },
    };
  },
  alike: [],
});

export { STYLES };

// A helper for check-handle-flow.mjs (not a suite): the Wallet handle screen
// run under Node, its handlers pressed as a person would press them, and
// everything it does recorded as a trace.
//
// This file is the Handle screen's table on flow-trace.mjs, which runs a
// screen under Node and whose header says how (the stand-in React, the loader
// of the screen's files, the runner of scenarios). What is Handle's own is
// here:
//
//   - The screen's files: src/screens/HandleScreen.tsx and every file under
//     src/screens/handle/, compiled from source. Every other module the screen
//     loads is one of the stand-ins below, chosen by the module's resolved
//     path; an import without a stand-in is refused when the files are loaded,
//     never guessed. HandleViews.tsx and the pieces the screen takes from
//     StakingViews.tsx are stand-ins too: their components are drawn as
//     elements by name with the props the screen hands them.
//   - The stand-ins of the network, the stored registrations, the ENS reads,
//     quotes, plans and pre-flights, the waits, the smart account, the device
//     prompt and the sends, which record each call with its arguments
//     (['call', name, args]) and answer from the scenario's world. Those the
//     Staking and Lend tables use too (the views' pieces, the pre-prompt
//     guard, the wallet's and the preferences' contexts and the signature)
//     are made by evm-screen-stand-ins.mjs. The pure pieces of
//     src/wallet/handle.ts the screen uses (the offer, the refusals, the label
//     rules, the sentences and titles, the call lines, the formatters, the
//     pending record lookup) are the app's own functions, unrecorded; the two
//     gates the screen runs before the device prompt (gateRegister and
//     gateRenewal) are the app's own functions, recorded when they are asked.
//     The error describers are the app's own functions, recorded with their
//     arguments.
//   - Time: during a run the screen's timers are stand-ins. setTimeout records
//     ['timer', ms] and fires (on a later task) only as the world's `timers`
//     says (the sub-name's 600 ms read always fires, the 6-second poll of the
//     wait does not unless a scenario says so); clearTimeout of a timer that
//     has not fired records ['timer cleared', ms]. Date.now() is one fixed
//     instant. Both are put back after the run.
//   - Layout: after each view, the main view's scroll container is given a
//     recording scrollTo, and every element's onLayout is called once, with
//     offsets 100, 200, … in the order the elements are drawn, so that where
//     the main view scrolls after a step (its pending anchor) is recorded as
//     ['call', 'scrollTo', [{ y, animated }]].
//   - Alerts: Alert.alert records its arguments; an alert with buttons presses
//     the button the world's `alertPress` names next (one per alert), or none.
//   - The world's constants and defaults, and the roles of its values that a
//     step could pass in place of one another (HANDLE_WORLD_RULE).
//   - The scenarios.

import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { elementsOf, flowTrace, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { STYLES, THEME, contextStandIns, drawnOf, runWithDrawn, viewStandIns } from './evm-screen-stand-ins.mjs';

export { shown, textOf, drawnOf, elementsOf };

const appRequire = createRequire(join(APP_ROOT, 'package.json'));
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const SEND = await appModule('src/wallet/send.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const H = await appModule('src/wallet/handle.ts');
const READINESS = await appModule('src/config/readiness.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');
const EVM = await import(pathToFileURL(appRequire.resolve('@shiba-wallet/chains-evm')).href);

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/HandleScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/handle/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

/** Ethereum Sepolia: the one network handles are offered on (wallet/handle.ts HANDLE_CHAIN). */
const SEPOLIA = H.HANDLE_CHAIN;
/** Ethereum mainnet: refused by the readiness gate before anything is read. */
const MAINNET = 'eip155:1';
/** A test network on which handles are not offered (Base Sepolia). */
const BASE_SEPOLIA = 'eip155:84532';
/**
 * A network other than the active one, served by the wallet's endpoint when a
 * scenario says so (OP Sepolia). Not Ethereum mainnet, whose id is also the
 * one the wallet's EVM key and endpoints are kept under (EVM_CHAIN_ID).
 */
const OTHER_NETWORK = 'eip155:11155420';

const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
/** The address the wallet's account has after a scenario changes it. */
const OTHER_OWNER = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
/** A smart account other than this wallet's (a batch prepared from another sender). */
const OTHER_SMART = '0x52908400098527886E0F7030069857D2E4169EE7';
/** The owner's resolver, and the smart account's. */
const RESOLVER = '0x599AE46486BC988C5bA9b98CdB1f7cF167dD6059';
const SMART_RESOLVER = '0xDe709F2102306220921060314715629080e2fB77';
/** Circle's Sepolia USDC and ENS's pinned contracts, as the app pins them. */
const USDC = H.HANDLE_USDC.address;
const REGISTRAR = EVM.ENS_V2_SEPOLIA.ethRegistrar;
const REVERSE_REGISTRAR = EVM.ENS_V2_SEPOLIA.v1ReverseRegistrar;
const FACTORY = EVM.ENS_V2_SEPOLIA.verifiableFactory;
const NODE_URL = 'https://node.example/rpc';
/** The endpoint the wallet uses after a scenario moves it (a Settings change or a failover elsewhere). */
const MOVED_URL = 'https://moved.example/rpc';
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;
/** The fixed instant Date.now() answers during a run. */
const NOW_MS = 1_795_000_000_000;

const LABEL = 'shibatrace';
const OWNED_LABEL = 'qzv7hk2wmt';
const SMART_OWNED_LABEL = 'xk9fdq4rvz';
// The stored commitment, as a readable stand-in rather than 32 bytes of hex: the screen only carries it (in the keys of
// what it reads), and a 32-byte hex value next to the word "key" in the record would be refused by the repository's
// secret scan (scripts/githooks/secret-scan.mjs) as a possible private key.
const COMMITMENT = '‹the commitment (a stand-in)›';

// The amounts the stand-ins answer with (named so that HANDLE_WORLD_RULE can hold them apart).
const FEE = 613_701n;
const RENEW_FEE = 598_765n;
const USDC_HELD = 25_000_000n;
const PAYER_USDC = 9_000_000n;
const OPEN_ALLOWANCE = 5_000n;
const SMART_ALLOWANCE = 7_000n;
const RENEW_ALLOWANCE = 1_000_000n;
const EOA_FEE = 21n;
/** The regular account's fee in a world with `longFee`: more than six significant digits, so a confirm shortens it. */
const LONG_FEE = 123_456_789_012_345n;
const AA_FEE = 5n;
const AA_DEPOSIT = 9n;
const DURATION = 2_419_200n;
const EXPIRY = 1_795_492_140n;
const COMMIT_EXPIRES = 1_795_090_000n;
const LATEST = 1_795_000_100n;

// The calldata of the stand-in calls (each a selector-like word, so a call is named by what it does).
const DATA = Object.freeze({
  createResolver: '0xc4ea7e00',
  setAddress: '0x5e7add00',
  approve: '0x095ea7b3',
  commit: '0xf14fcbc8',
  register: '0x4b5e6f70',
  setName: '0xc47f0027',
  revoke: '0x095ea7b300',
  renewApprove: '0x095ea7b301',
  renew: '0x2d06649b',
  subname: '0x5e7add01',
});
const call = (to, data) => ({ to, value: 0n, data });

export const WORLD_CONSTANTS = Object.freeze({
  OWNER, OTHER_OWNER, SMART, OTHER_SMART, RESOLVER, SMART_RESOLVER, USDC, REGISTRAR, REVERSE_REGISTRAR, FACTORY, SEPOLIA, OTHER_NETWORK, NODE_URL, MOVED_URL,
  FEE, RENEW_FEE, LABEL, OWNED_LABEL, SMART_OWNED_LABEL, USER_OP_HASH, BUNDLE_TX_HASH, DATA,
});

/** A transaction id per send, numbered in the order of the run. */
const txHash = (n) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;

// Where a prepared registration stands, as the chain would say it (wallet/handle.ts HandleProgress).
const PROGRESS = Object.freeze({
  prepare0: { kind: 'prepare', next: 0, done: 0 },
  prepare1: { kind: 'prepare', next: 1, done: 1 },
  prepare2: { kind: 'prepare', next: 2, done: 2 },
  wait: { kind: 'wait', readiness: { state: 'too-new', readyAt: LATEST + 48n, secondsLeft: 48n, expiresAt: COMMIT_EXPIRES }, latest: LATEST },
  ready: { kind: 'ready', expiresAt: COMMIT_EXPIRES, latest: LATEST + 60n },
  reverse: { kind: 'reverse' },
  done: { kind: 'done' },
  expired: { kind: 'expired', expiresAt: COMMIT_EXPIRES },
  taken: { kind: 'taken' },
});

/** A stored registration (wallet/handle.ts PendingHandle): for the regular account or its smart account. */
function recordOf({ kind = 'regular', deploys = false, label = LABEL, signer = OWNER } = {}) {
  return {
    v: 1,
    chain: SEPOLIA,
    signer,
    owner: kind === 'smart' ? SMART : signer,
    ownerKind: kind,
    label,
    name: `${label}.eth`,
    resolver: kind === 'smart' ? SMART_RESOLVER : RESOLVER,
    deploysResolver: deploys,
    duration: DURATION.toString(),
    total: FEE.toString(),
    secret: '‹the secret (a stand-in)›',
    commitment: COMMITMENT,
    setsReverse: true,
    recordTx: null,
    createdAt: NOW_MS,
  };
}

/** A name this wallet holds, as readOwnedHandle answers (registered, or inside its grace period). */
function ownedOf({ label = OWNED_LABEL, kind = 'regular', state = 'registered' } = {}) {
  return {
    label,
    name: `${label}.eth`,
    owner: kind === 'smart' ? SMART : OWNER,
    ownerKind: kind,
    state,
    expiry: EXPIRY,
    graceEndsAt: EXPIRY + DURATION,
  };
}

/**
 * The fields of Handle's world besides the answers of the stand-ins (see
 * createWorld in flow-trace.mjs):
 *
 *   chain        the active network of the wallet's preferences (Sepolia unless given)
 *   url          the URL of the wallet's Ethereum endpoint; null for none configured
 *   network      the network that endpoint serves (the active one when absent)
 *   aa           whether a smart account is configured; aaType its kind (Kernel v3.3 unless given)
 *   aaSender     the sender a smart-account quote names (the smart account unless given)
 *   noAccount, noEvmAccount, watchOnly, multisig   the wallet's accounts, as Lend's table has them
 *   pending      the stored registrations ({ records, damaged }); a save, a forget and
 *                a reset change it, as the store would
 *   progress     where a stored registration stands on the chain, for every read
 *                (world.returns.readHandleProgress answers first, one per read)
 *   resolverDeployed  whether the owner's resolver exists when a name is quoted
 *   primary      { address: primary name answer } (usePrimaryName)
 *   owned        { label: a name this wallet holds } (readOwnedHandle; none otherwise)
 *   allowance    { address: what the registrar may still take }
 *   subState     where the sub-name points (readSubnameState; none otherwise)
 *   renewAllowance  what the registrar may take from a renewal's payer
 *   simulationFails  the regular account's pre-flight simulation fails
 *   longFee      the regular account's quotes carry LONG_FEE as their fee instead of EOA_FEE
 *   refuse       { function name: [messages] }: the next call throws a HandleRefusal
 *   ensError     { function name: [reasons] }: the next call throws the engine's EnsRegisterError
 *   receipt      what the receipt of a UserOperation says: { success, txHash }
 *   timers       { ms: fires left (-1: always) } for the screen's timers
 *   alertPress   the button text pressed on each alert that has buttons, in order
 */
const DEFAULTS = Object.freeze({
  chain: SEPOLIA,
  url: NODE_URL,
  aa: false,
  pending: { records: [], damaged: false },
  progress: PROGRESS.prepare0,
  timers: { 600: -1 },
});

/** The world of the run in progress (the timers' and the layout's stand-ins record into it). */
let CURRENT_WORLD = null;

function makeStandIns(world, env) {
  CURRENT_WORLD = world;
  const kit = standInKit(world);
  const { push, answer, failure, sync, async_ } = kit;
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  /** The error a refusing stand-in throws next (world.refuse: a HandleRefusal; world.ensError: the engine's EnsRegisterError), or null. */
  const refusal = (name) => {
    const list = world.refuse?.[name];
    if (Array.isArray(list) && list.length > 0) return new H.HandleRefusal(list.shift());
    const reasons = world.ensError?.[name];
    if (Array.isArray(reasons) && reasons.length > 0) {
      const reason = reasons.shift();
      const e = new Error(`the engine refuses: ${reason}`);
      e.name = 'EnsRegisterError';
      e.reason = reason;
      return e;
    }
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
      return inner(...args);
    };
  };
  /** The same, for a synchronous function. */
  const refusingSync = (name, fallback) => {
    const inner = sync(name, fallback);
    return (...args) => {
      const e = refusal(name);
      if (e) {
        push(['call', name, args.map((a) => shown(a))]);
        throw e;
      }
      return inner(...args);
    };
  };
  const networkOf = (chainId) => ({ chainId, label: EVM_CHAINS.evmProfileByCaip2(chainId)?.label ?? chainId });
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

  /** The engine's plan rebuilt from a stored record (planFromPending), with stand-in calls. */
  const planFromPending = (record) => {
    const prepare = [
      record.deploysResolver ? call(FACTORY, DATA.createResolver) : call(record.resolver, DATA.setAddress),
      call(USDC, DATA.approve),
      call(REGISTRAR, DATA.commit),
    ];
    const register = [call(REGISTRAR, DATA.register), ...(record.setsReverse ? [call(REVERSE_REGISTRAR, DATA.setName)] : [])];
    return { prepare: { calls: prepare }, register: { calls: register } };
  };
  const bundle = (config, options) => ({
    __tag: next('bundle'),
    accountType: config.accountType,
    owner: options.ownerAddress,
    nodeUrl: options.nodeUrl,
    bundler: { __tag: 'bundler' },
  });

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
    ...contextStandIns(env, kit, { wallet, chain: world.chain, signer, who: 'handle-trace' }),
    '@react-navigation/native': {
      useFocusEffect: (fn) => env.React.react.useEffect(() => fn(), [fn]),
    },
    '@shiba-wallet/chains-evm': { ENS_V2_SEPOLIA: EVM.ENS_V2_SEPOLIA },
    'src/components/ScrollView.tsx': { ScrollView: tag('ScrollView') },
    'src/ui/Card.tsx': { Card: tag('Card') },
    'src/config/networks.ts': { getEndpoint: async_('getEndpoint', endpoint) },
    'src/config/readiness.ts': { readinessGate: READINESS.readinessGate },
    'src/config/endpoint-probe.ts': { sanitizeEndpointMessage: (s) => s },
    'src/theme.ts': { useTheme: () => THEME },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx, translateIn: I18N.translateIn },
    'src/wallet/biometric.ts': { requireLocalAuth: async_('requireLocalAuth', () => ({ ok: true, gated: true })) },
    'src/wallet/store-keys.ts': { AsyncStorage: { __tag: 'AsyncStorage' } },
    'src/wallet/simulation.ts': { simulationTransport: sync('simulationTransport', (url) => ({ __tag: `sim(${url})` })) },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      describeSendError: sync('describeSendError', SEND.describeSendError),
      prepareEvmSend: async_('prepareEvmSend', (_url, _from, to, value, data) => ({
        __tag: next('eoaQuote'),
        to,
        amount: value,
        data,
        fee: world.longFee ? LONG_FEE : EOA_FEE,
        simulation: world.simulationFails ? { ok: false, reason: 'execution reverted: CommitmentTooNew' } : { ok: true },
      })),
      // The real comparison of the URL a quote was prepared through with the one the wallet would use now.
      quoteEndpointChange: sync('quoteEndpointChange', SEND.quoteEndpointChange),
      sendEvm: async_('sendEvm', (_url, _signer, _quote, explorer) => {
        world.sent = (world.sent ?? 0) + 1;
        const txid = txHash(world.sent);
        return { txid, explorerUrl: explorer ? `${explorer}${txid}` : null };
      }),
    },
    'src/wallet/aa.ts': {
      checkAaQuoteBeforeApproval: async_('checkAaQuoteBeforeApproval'),
      createAaClientFromConfig: sync('createAaClientFromConfig', bundle),
      describeAaError: sync('describeAaError', () => null),
      effectiveAaAccountType: (config) => config.accountType,
      getAaConfig: async_('getAaConfig', () => (world.aa ? { __tag: 'aaConfig', accountType: world.aaType ?? 'kernel-v3.3' } : null)),
      isAaConfigured: () => world.aa,
      prepareAaCalls: async_('prepareAaCalls', (_bundle, _owner, calls) => ({
        __tag: next('aaQuote'),
        sender: world.aaSender ?? SMART,
        calls,
        fee: AA_FEE,
        deposit: AA_DEPOSIT,
        sponsored: false,
        accountType: 'kernel-v3.3',
        deployed: true,
      })),
      resolveAaSender: async_('resolveAaSender', () => SMART),
      sendAa: async_('sendAa', () => ({ userOpHash: USER_OP_HASH })),
      waitForAaReceipt: async_('waitForAaReceipt', () => ({
        raw: { __tag: 'receipt' },
        summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) },
      })),
    },
    'src/wallet/handle.ts': {
      // Constants and pure functions: the app's own.
      HANDLE_DURATION_DAYS: H.HANDLE_DURATION_DAYS,
      HANDLE_GRACE_DAYS: H.HANDLE_GRACE_DAYS,
      HANDLE_READY_MARGIN_SECONDS: H.HANDLE_READY_MARGIN_SECONDS,
      HANDLE_SUB_LABEL_DEFAULT: H.HANDLE_SUB_LABEL_DEFAULT,
      HANDLE_USDC: H.HANDLE_USDC,
      HANDLE_WAIT_POLL_MS: H.HANDLE_WAIT_POLL_MS,
      HandleRefusal: H.HandleRefusal,
      callLineTexts: H.callLineTexts,
      checkHandleLabel: H.checkHandleLabel,
      checkHandleSubLabel: H.checkHandleSubLabel,
      describeHandleError: sync('describeHandleError', H.describeHandleError),
      describeRenewalError: sync('describeRenewalError', H.describeRenewalError),
      formatBlockTime: H.formatBlockTime,
      formatUsdc: H.formatUsdc,
      handleAccountRefusal: H.handleAccountRefusal,
      handleCallLines: H.handleCallLines,
      handleCardLiveText: H.handleCardLiveText,
      handleExpiryLine: H.handleExpiryLine,
      handleOfferFor: H.handleOfferFor,
      handleAccountRowParts: H.handleAccountRowParts,
      handleAccountRowSpoken: H.handleAccountRowSpoken,
      handleOwnerAccountLabel: H.handleOwnerAccountLabel,
      handleRenewButtonLabel: H.handleRenewButtonLabel,
      handleOwnerRowSpoken: H.handleOwnerRowSpoken,
      handlePromptTitle: H.handlePromptTitle,
      ownedLabelOfName: H.ownedLabelOfName,
      pendingFor: H.pendingFor,
      planFromPending,
      renewPreflightSentence: H.renewPreflightSentence,
      renewalBatchHeading: H.renewalBatchHeading,
      renewalDoneSentence: H.renewalDoneSentence,
      renewalRiskCall: H.renewalRiskCall,
      reviewRowSpoken: H.reviewRowSpoken,
      revokeRegistrarApprovalCall: () => call(USDC, DATA.revoke),
      smartOwnerRefusal: H.smartOwnerRefusal,
      spokenApprovalTx: H.spokenApprovalTx,
      spokenCallLine: H.spokenCallLine,
      spokenTxId: H.spokenTxId,
      spokenUserOpHash: H.spokenUserOpHash,
      spokenWithShortAddresses: H.spokenWithShortAddresses,
      waitingSentence: H.waitingSentence,
      // The two gates before the device prompt: the app's own, recorded when asked.
      gateRegister: async (deps) => {
        push(['call', 'gateRegister', [shown(deps.name)]]);
        return H.gateRegister(deps);
      },
      gateRenewal: async (deps) => {
        push(['call', 'gateRenewal', [shown(deps.name)]]);
        return H.gateRenewal(deps);
      },
      // The step re-read: the app's own loop, with no pause between its reads and a two-minute wait shortened to
      // three reads (the loop itself is checked by check-handle.mjs).
      readProgressUntil: async (read, stale) => {
        push(['call', 'readProgressUntil', []]);
        return H.readProgressUntil(read, stale, { sleep: async () => undefined, maxMs: 8_000 });
      },
      // The stored registrations, kept in the world as the store would keep them.
      loadPendingHandles: async_('loadPendingHandles', () => structuredClone(world.pending)),
      savePendingHandle: refusing('savePendingHandle', (_store, record) => {
        const others = world.pending.records.filter((r) => r.signer.toLowerCase() !== record.signer.toLowerCase());
        world.pending = { ...world.pending, records: [...others, structuredClone(record)] };
      }),
      forgetPendingHandle: refusing('forgetPendingHandle', (_store, who) => {
        world.pending = { ...world.pending, records: world.pending.records.filter((r) => r.signer.toLowerCase() !== who.toLowerCase()) };
      }),
      resetPendingHandles: refusing('resetPendingHandles', () => {
        world.pending = { records: [], damaged: false };
      }),
      newHandlePlan: refusingSync('newHandlePlan', ({ quoted, signer: who, ownerKind }) => ({
        plan: { __tag: 'the engine plan' },
        record: { ...recordOf({ kind: ownerKind, deploys: !quoted.resolver.deployed, label: quoted.quote.label, signer: who }), owner: quoted.quote.owner },
      })),
      // The chain's answers.
      quoteHandle: refusing('quoteHandle', (_node, { label, owner }) => ({
        quote: { label, name: `${label}.eth`, owner, duration: DURATION, total: FEE },
        resolver: { address: owner.toLowerCase() === SMART.toLowerCase() ? SMART_RESOLVER : RESOLVER, deployed: world.resolverDeployed ?? true },
        usdcBalance: USDC_HELD,
      })),
      readHandleProgress: refusing('readHandleProgress', () => world.progress),
      preflightRegister: async_('preflightRegister', () => ({ kind: 'ok' })),
      readRegistrarAllowance: async_('readRegistrarAllowance', (_node, owner) => world.allowance?.[owner] ?? 0n),
      readOwnedHandle: async_('readOwnedHandle', (_node, label) => world.owned?.[label] ?? null),
      readSubnameState: async_('readSubnameState', () => world.subState ?? { kind: 'none' }),
      refreshPrimaryNameUntil: async_('refreshPrimaryNameUntil', () => null),
      planHandleSubname: refusing('planHandleSubname', (_node, { parentLabel, subLabel, target }) => ({
        name: `${subLabel}.${parentLabel}.eth`,
        step: { calls: [call(RESOLVER, DATA.subname)] },
        targetReverseCall: call(REVERSE_REGISTRAR, DATA.setName),
        target,
      })),
      waitForTx: async_('waitForTx', () => 'success'),
      // The renewal.
      quoteHandleRenewal: refusing('quoteHandleRenewal', (_node, { label, payer }) => {
        const owned = Object.values(world.owned ?? {}).find((o) => o.label === label);
        return {
          quote: {
            label,
            name: `${label}.eth`,
            holder: payer,
            duration: DURATION,
            total: RENEW_FEE,
            currentExpiry: EXPIRY,
            newExpiry: EXPIRY + DURATION,
            inGrace: owned?.state === 'grace',
            graceEndsAt: EXPIRY + DURATION,
          },
          usdcBalance: PAYER_USDC,
          allowance: world.renewAllowance ?? 0n,
        };
      }),
      planHandleRenewal: sync('planHandleRenewal', (quoted, payer, payerKind) => {
        const q = quoted.quote;
        const approve = call(USDC, DATA.renewApprove);
        const renew = call(REGISTRAR, DATA.renew);
        const plan = { label: q.label, name: q.name, payer, total: q.total, currentExpiry: q.currentExpiry, newExpiry: q.newExpiry, renew: { calls: [approve, renew] } };
        return { plan, payerKind, sends: payerKind === 'smart' ? [[approve, renew]] : [[approve], [renew]], lines: H.renewalCallLines(plan) };
      }),
      preflightRenewal: async_('preflightRenewal', (_node, _payer, calls) => ({ kind: 'ok', via: calls.length === 1 ? 'eth_call' : 'eth_simulateV1' })),
      readHandleRenewalResult: async_('readHandleRenewalResult', (_node, plan) => ({
        result: { extended: true, exact: true, expiry: plan.newExpiry },
        logged: { label: plan.label, duration: DURATION, amount: RENEW_FEE, newExpiry: plan.newExpiry },
      })),
    },
    'src/screens/HandleViews.tsx': {
      CallLines: tag('CallLines'),
      Note: tag('Note'),
      handleCard: { __tag: 'handleCard' },
      handleStyles: STYLES,
      primaryNames: { __tag: 'primaryNames' },
      usePrimaryName: (address) => (address ? world.primary?.[address] ?? null : null),
    },
    'src/screens/StakingViews.tsx': {
      NetworkBadge: tag('NetworkBadge'),
      Row: tag('Row'),
      exact18: (amount) => BALANCES.formatUnits(amount, 18, 18),
    },
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const HANDLE_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'HandleScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/** After each view: the scroll container gets a recording scrollTo, and every onLayout is called once (offsets 100, 200, …). */
function layOut(els) {
  const world = CURRENT_WORLD;
  if (!world) return;
  for (const e of els) {
    const ref = e.props?.ref;
    if (ref && typeof ref === 'object' && 'current' in ref && ref.current === null) {
      ref.current = { scrollTo: (o) => world.trace.push(['call', 'scrollTo', [shown(o)]]) };
    }
  }
  let y = 0;
  for (const e of els) {
    if (typeof e.props?.onLayout !== 'function') continue;
    y += 100;
    e.props.onLayout({ nativeEvent: { layout: { y } } });
  }
}

/** Runs `run` with the screen's timers and clock as the stand-ins described in the header. */
async function withTimeStandIns(run) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now };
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
  Date.now = () => NOW_MS;
  try {
    return await run();
  } finally {
    globalThis.setTimeout = real.setTimeout;
    globalThis.clearTimeout = real.clearTimeout;
    Date.now = real.now;
    CURRENT_WORLD = null;
  }
}

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs), with, right after
 * each ['view', …] event, a ['drawn', drawnOf(view)] event that holds what the
 * view draws, and after it the scrolls of the layout above. `overlay` gives
 * texts by path in place of the screen's files.
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  return withTimeStandIns(() =>
    runWithDrawn(HANDLE_FLOW, scenario, {
      overlay,
      onView: (els) => {
        if (onView) onView(els);
        layOut(els);
      },
    }),
  );
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return HANDLE_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const E = (key, params) => I18N.t(key, params);
const T = {
  check: E('handle.check'),
  prepare: E('handle.prepare.button'),
  send: E('handle.tx.send'),
  back: E('send.back'),
  done: E('send.done'),
  explorer: E('send.explorer'),
  continuePreparing: E('handle.button.continue'),
  register: E('handle.button.register'),
  reverse: E('handle.button.reverse'),
  checkNow: E('handle.button.check'),
  forget: E('handle.button.forget'),
  revoke: E('handle.button.revoke'),
  reset: E('handle.button.reset'),
  renew: E('handle.renew.button', { days: H.HANDLE_DURATION_DAYS }),
  renewContinue: E('handle.renew.continue'),
  addSub: E('handle.sub.button'),
  subReverse: E('handle.sub.reverseButton'),
  ownerSmart: E('receive.smart.label'),
  ownerSmartChosen: `✓ ${E('receive.smart.label')}`,
  ownerRegular: E('handle.owner.regular'),
  ownerRegularChosen: `✓ ${E('handle.owner.regular')}`,
  alertCancel: E('common.cancel'),
  alertForget: E('handle.forget.confirm'),
  alertReset: E('common.reset'),
};
const REFUSED = Object.freeze({ ok: false, message: 'Authentication failed.' });
const CANCELLED = Object.freeze({ ok: false, message: I18N.t('auth.cancelled') });

/** The form's steps up to a press of Check (the name typed). */
const toReview = (label = LABEL) => [{ type: 'handle-label', text: label }, { press: T.check }];
/** The smart account chosen as the owner, then the form up to the review. */
const toSmartReview = () => [{ press: T.ownerSmart }, ...toReview()];
/** A stored registration for the regular account (resolver existing unless `deploys`), at `progress`. */
const withRecord = (progress, opts = {}) => ({ pending: { records: [recordOf(opts)], damaged: false }, progress });
const withSmartRecord = (progress) => ({ aa: true, ...withRecord(progress, { kind: 'smart' }) });
/** The regular account's primary name (the parent of the sub-name, and a name in "Your names"). */
const PRIMARY = { [OWNER]: { status: 'ok', name: `${OWNED_LABEL}.eth`, resolver: RESOLVER } };
const SMART_PRIMARY = { [SMART]: { status: 'ok', name: `${SMART_OWNED_LABEL}.eth`, resolver: SMART_RESOLVER } };
const withOwned = (state = 'registered') => ({ primary: PRIMARY, owned: { [OWNED_LABEL]: ownedOf({ state }) } });
const withSmartOwned = () => ({ aa: true, primary: SMART_PRIMARY, owned: { [SMART_OWNED_LABEL]: ownedOf({ label: SMART_OWNED_LABEL, kind: 'smart' }) } });
/** The wallet's account changed to another address (another account chosen, or the wallet's accounts read again). */
const ACCOUNT_CHANGED = { wallet: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OTHER_OWNER }] } };

/** A regular account's step pressed with the chain answering `then` for every read after the send (and `first` for the gate's own reads before it). */
const sendThen = (then, first = []) => ({ world: { progress: then, returns: first.length > 0 ? { readHandleProgress: first } : {} }, press: T.send });

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const s = {
    // What the screen shows before anything is sent.
    'main: mounted, nothing prepared': { steps: [] },
    'main: a main network is refused by the readiness gate': { world: { chain: MAINNET }, steps: [] },
    'main: another test network is refused': { world: { chain: BASE_SEPOLIA }, steps: [] },
    'main: no account at all': { world: { noAccount: true }, steps: [] },
    'main: no Ethereum account': { world: { noEvmAccount: true }, steps: [] },
    'main: a watch-only account is refused': { world: { watchOnly: true }, steps: [] },
    'main: a multi-signature account is refused': { world: { multisig: true }, steps: [] },
    'main: the endpoint cannot be read': { world: { fails: { getEndpoint: ['storage unavailable'] } }, steps: [] },
    'main: the endpoint serves another network': { world: { network: OTHER_NETWORK }, steps: [] },
    'main: the smart account offered and chosen, then the regular account again': { world: { aa: true }, steps: [{ press: T.ownerSmart }, { press: T.ownerRegular }] },
    'main: the smart account refused for an upgraded owner': { world: { aa: true, aaType: 'kernel-7702' }, steps: [] },
    'main: the stored registrations are damaged, then Reset': { world: { pending: { records: [], damaged: true }, alertPress: [T.alertReset] }, steps: [{ press: T.reset }] },
    'main: the stored registrations are damaged, Reset cancelled': { world: { pending: { records: [], damaged: true }, alertPress: [T.alertCancel] }, steps: [{ press: T.reset }] },
    'main: the stored registrations are damaged, Reset fails': {
      world: { pending: { records: [], damaged: true }, alertPress: [T.alertReset], refuse: { resetPendingHandles: ['the store cannot be written (stand-in)'] } }, steps: [{ press: T.reset }],
    },

    // Check (onCheck) and the review.
    'check: a name that breaks the label rule': { steps: [{ type: 'handle-label', text: 'ab' }, { press: T.check }] },
    'check: the smart account chosen, then lost before Check': {
      world: { aa: true }, steps: [{ press: T.ownerSmart }, { type: 'handle-label', text: LABEL }, { world: { fails: { resolveAaSender: ['bundler down'] } }, wallet: { activeAccount: { index: 1, name: 'Second account', imported: false, watchOnly: false } } }, { press: T.check }],
    },
    'check: no endpoint any more': { steps: [{ type: 'handle-label', text: LABEL }, { world: { url: null }, press: T.check }] },
    'check: the endpoint serves another network now': { steps: [{ type: 'handle-label', text: LABEL }, { world: { network: OTHER_NETWORK }, press: T.check }] },
    'check: the endpoint moved before Check': { steps: [{ type: 'handle-label', text: LABEL }, { world: { url: MOVED_URL }, press: T.check }] },
    'check: the name is taken': { world: { ensError: { quoteHandle: ['unavailable'] } }, steps: toReview() },
    'check: a taken name this wallet holds joins "Your names"': {
      world: { ensError: { quoteHandle: ['unavailable'] }, owned: { [LABEL]: ownedOf({ label: LABEL }) } }, steps: toReview(),
    },
    'check: a taken name, and reading who holds it fails': { world: { ensError: { quoteHandle: ['unavailable'] }, fails: { readOwnedHandle: ['node down'] } }, steps: toReview() },
    'check: not enough USDC': { world: { refuse: { quoteHandle: ['Not enough USDC (stand-in refusal).'] } }, steps: toReview() },
    'check: the quote fails': { world: { fails: { quoteHandle: ['node down'] } }, steps: toReview() },
    'check: available, the review, then Back': { steps: [...toReview(), { press: T.back }] },
    'check: available for the smart account, the review': { world: { aa: true }, steps: toSmartReview() },
    'review: the record cannot be stored, nothing is sent': { world: { refuse: { savePendingHandle: ['The stored registrations are damaged (stand-in).'] } }, steps: [...toReview(), { press: T.prepare }] },
    'review: the plan is refused': { world: { refuse: { newHandlePlan: ['The record is not valid (stand-in).'] } }, steps: [...toReview(), { press: T.prepare }] },

    // Prepare from the regular account: three transactions, each confirmed, then the wait.
    'prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait': {
      steps: [...toReview(), { press: T.prepare }, sendThen(PROGRESS.prepare1), sendThen(PROGRESS.prepare2), sendThen(PROGRESS.wait)],
    },
    'prepare (regular): a new resolver (no hash kept with the record), transaction 1 of 3': { world: { resolverDeployed: false }, steps: [...toReview(), { press: T.prepare }, sendThen(PROGRESS.prepare1)] },
    'prepare (regular): the hash of transaction 1 cannot be kept, the next step still opens': {
      steps: [...toReview(), { press: T.prepare }, { world: { progress: PROGRESS.prepare1, refuse: { savePendingHandle: ['The store is full (stand-in).'] } }, press: T.send }],
    },
    'prepare (regular): Back from transaction 1': { steps: [...toReview(), { press: T.prepare }, { press: T.back }] },
    'prepare (regular): the endpoint moved before transaction 1': { steps: [...toReview(), { press: T.prepare }, { world: { url: MOVED_URL }, press: T.send }] },
    'prepare (regular): the endpoint cannot be read at the send': { steps: [...toReview(), { press: T.prepare }, { world: { fails: { getEndpoint: ['storage unavailable'] } }, press: T.send }] },
    'prepare (regular): the endpoint serves another network at the send (the same URL)': { steps: [...toReview(), { press: T.prepare }, { world: { network: OTHER_NETWORK }, press: T.send }] },
    'prepare (regular): the pre-flight simulation fails, the button is disabled': { world: { simulationFails: true }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the spending limit refuses': { world: { returns: { spendingGateForQuote: [false] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the prompt throws': { world: { fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): included, but the endpoint has not caught up': { steps: [...toReview(), { press: T.prepare }, sendThen(PROGRESS.prepare0)] },
    'prepare (regular): included, then every read of the progress fails': {
      steps: [...toReview(), { press: T.prepare }, { world: { refuse: { readHandleProgress: ['r1', 'r2', 'r3'] } }, press: T.send }],
    },
    'prepare (regular): listed in a block with no receipt': { world: { returns: { waitForTx: ['included'] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): reverted': { world: { returns: { waitForTx: ['reverted'] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): not included in time': { world: { returns: { waitForTx: ['timeout'] } }, steps: [...toReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (regular): the network changed before the next step is quoted': { steps: [...toReview(), { press: T.prepare }, { world: { progress: PROGRESS.prepare1, network: OTHER_NETWORK }, press: T.send }] },
    'prepare (regular): the account changed between the confirm and the send': { steps: [...toReview(), { press: T.prepare }, ACCOUNT_CHANGED, { press: T.send }] },
    'prepare (regular): Continue preparing from the card (transaction 2 of 3)': { world: withRecord(PROGRESS.prepare1), steps: [{ press: T.continuePreparing }, sendThen(PROGRESS.prepare2)] },

    // Prepare from the smart account: one operation under the pre-prompt guard.
    'prepare (smart): one operation, then the wait': { world: { aa: true }, steps: [...toSmartReview(), { press: T.prepare }, sendThen(PROGRESS.wait)] },
    'prepare (smart): Back': { world: { aa: true }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.back }] },
    'prepare (smart): the session is gone when the step is quoted': {
      world: withSmartRecord(PROGRESS.prepare0), steps: [{ world: { fails: { createAaClientFromConfig: ['bad bundler URL'] } }, wallet: { activeAccount: { index: 1, name: 'Main account', imported: false, watchOnly: false } } }, { press: T.continuePreparing }],
    },
    'prepare (smart): the preparation fails': { world: { aa: true, fails: { prepareAaCalls: ['bundler estimate failed'] } }, steps: [...toSmartReview(), { press: T.prepare }] },
    'prepare (smart): the preparation fails with a smart-account reason': {
      world: { aa: true, fails: { prepareAaCalls: ['AA21 didn\'t pay prefund'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'not enough for the fee' }] } }, steps: [...toSmartReview(), { press: T.prepare }],
    },
    'prepare (smart): the bundler\'s fee floor rose': { world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['fee floor rose'] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the bundler\'s fee floor rose, a smart-account reason': {
      world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['AA95 out of gas'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'the fee rose' }] } },
      steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }],
    },
    'prepare (smart): the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the prompt refused': { world: { aa: true, returns: { requireLocalAuth: [REFUSED] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the prompt cancelled': { world: { aa: true, returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the prompt throws': { world: { aa: true, fails: { requireLocalAuth: ['prompt unavailable'] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the signature fails': { world: { aa: true, fails: { signWith: ['key unavailable'] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the submission fails': { world: { aa: true, fails: { sendAa: ['bundler refused'] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the submission fails with a smart-account reason': {
      world: { aa: true, fails: { sendAa: ['AA25 invalid nonce'] }, returns: { describeAaError: [null, { title: 'Smart account', detail: 'nonce' }] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }],
    },
    'prepare (smart): included, then every read of the progress fails': {
      world: { aa: true }, steps: [...toSmartReview(), { press: T.prepare }, { world: { refuse: { readHandleProgress: ['r1', 'r2', 'r3'] } }, press: T.send }],
    },
    'prepare (smart): no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the operation reverted on-chain': { world: { aa: true, receipt: { success: false } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): a receipt without a transaction hash': { world: { aa: true, receipt: { txHash: null } }, steps: [...toSmartReview(), { press: T.prepare }, { press: T.send }] },
    'prepare (smart): the account changed between the confirm and the operation': { world: { aa: true }, steps: [...toSmartReview(), { press: T.prepare }, ACCOUNT_CHANGED, { press: T.send }] },

    // The card of a stored registration.
    'card: the wait, the poll set, then Check now': { world: withRecord(PROGRESS.wait), steps: [{ press: T.checkNow }] },
    'card: the wait, the poll fires once': { world: { ...withRecord(PROGRESS.wait), timers: { 600: -1, 6000: 1 } }, steps: [] },
    'card: expired, with an open approval': { world: { ...withRecord(PROGRESS.expired), allowance: { [OWNER]: OPEN_ALLOWANCE } }, steps: [] },
    'card: taken': { world: withRecord(PROGRESS.taken), steps: [] },
    'card: the progress cannot be read': { world: { ...withRecord(PROGRESS.wait), fails: { readHandleProgress: ['node down'] } }, steps: [] },
    'card: no endpoint': { world: { ...withRecord(PROGRESS.wait), url: null }, steps: [] },
    'card: Forget': { world: { ...withRecord(PROGRESS.wait), alertPress: [T.alertForget] }, steps: [{ press: T.forget }] },
    'card: Forget cancelled': { world: { ...withRecord(PROGRESS.wait), alertPress: [T.alertCancel] }, steps: [{ press: T.forget }] },
    'card: Forget fails': { world: { ...withRecord(PROGRESS.wait), alertPress: [T.alertForget], refuse: { forgetPendingHandle: ['The stored registrations are damaged (stand-in).'] } }, steps: [{ press: T.forget }] },
    'card: registered and shown, then Done': { world: { ...withRecord(PROGRESS.done), primary: PRIMARY }, steps: [{ press: T.done }] },

    // Register (onRegisterOrContinue, then the gate before the prompt).
    'register (regular): register, then the reverse record, then Done': {
      world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, sendThen(PROGRESS.reverse, [PROGRESS.ready]), sendThen(PROGRESS.done), { press: T.explorer }, { press: T.done }],
    },
    'register (regular): the reverse record from the card': { world: withRecord(PROGRESS.reverse), steps: [{ press: T.reverse }, sendThen(PROGRESS.done)] },
    'register (regular): the pre-flight says too new': { world: { ...withRecord(PROGRESS.ready), returns: { preflightRegister: [{ kind: 'too-new' }] } }, steps: [{ press: T.register }] },
    'register (regular): the pre-flight fails': { world: { ...withRecord(PROGRESS.ready), returns: { preflightRegister: [{ kind: 'failed', reason: 'execution reverted' }] } }, steps: [{ press: T.register }] },
    'register (regular): the pre-flight says taken': { world: { ...withRecord(PROGRESS.ready), returns: { preflightRegister: [{ kind: 'taken' }] } }, steps: [{ press: T.register }] },
    'register (regular): the pre-flight says expired': { world: { ...withRecord(PROGRESS.ready), returns: { preflightRegister: [{ kind: 'expired' }] } }, steps: [{ press: T.register }] },
    'register (regular): the progress cannot be read at Register': { world: withRecord(PROGRESS.ready), steps: [{ world: { refuse: { readHandleProgress: ['The endpoint serves another chain (stand-in).'] } }, press: T.register }] },
    'register (regular): the gate reads the wait again, no prompt': { world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, sendThen(PROGRESS.ready, [PROGRESS.wait])] },
    'register (regular): the gate reads it taken, no prompt': { world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, sendThen(PROGRESS.ready, [PROGRESS.taken])] },
    'register (regular): the gate\'s pre-flight says too new, no prompt': {
      world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, { world: { progress: PROGRESS.ready, returns: { preflightRegister: [{ kind: 'too-new' }] } }, press: T.send }],
    },
    'register (regular): the gate\'s pre-flight fails, no prompt': {
      world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, { world: { progress: PROGRESS.ready, returns: { preflightRegister: [{ kind: 'failed', reason: 'execution reverted' }] } }, press: T.send }],
    },
    'register (regular): the spending limit refuses': { world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, { world: { progress: PROGRESS.ready, returns: { spendingGateForQuote: [false] } }, press: T.send }] },
    'register (regular): the prompt cancelled': { world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, { world: { progress: PROGRESS.ready, returns: { requireLocalAuth: [CANCELLED] } }, press: T.send }] },
    'register (regular): the prompt throws': { world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, { world: { progress: PROGRESS.ready, fails: { requireLocalAuth: ['prompt unavailable'] } }, press: T.send }] },
    'register (regular): included, the endpoint has not caught up': { world: withRecord(PROGRESS.ready), steps: [{ press: T.register }, sendThen(PROGRESS.ready, [PROGRESS.ready])] },
    'register (regular): a fee of more than six significant digits, then Back': { world: { ...withRecord(PROGRESS.ready), longFee: true }, steps: [{ press: T.register }, { press: T.back }] },
    'register (regular): the network changed before Register is quoted': { world: withRecord(PROGRESS.ready), steps: [{ world: { network: OTHER_NETWORK }, press: T.register }] },
    'register (smart): one operation with the reverse record, then Done': {
      world: withSmartRecord(PROGRESS.ready), steps: [{ press: T.register }, sendThen(PROGRESS.done, [PROGRESS.ready]), { press: T.done }],
    },
    'register (smart): the gate reads the wait again, no prompt': { world: withSmartRecord(PROGRESS.ready), steps: [{ press: T.register }, sendThen(PROGRESS.ready, [PROGRESS.wait])] },
    'register (smart): the prompt refused': { world: withSmartRecord(PROGRESS.ready), steps: [{ press: T.register }, { world: { progress: PROGRESS.ready, returns: { requireLocalAuth: [REFUSED] } }, press: T.send }] },

    // The open approval, set back to zero.
    'revoke (regular): the open approval set to 0, then Done': { world: { allowance: { [OWNER]: OPEN_ALLOWANCE } }, steps: [{ press: T.revoke }, { press: T.send }, { press: T.done }] },
    'revoke (regular): the prompt refused': { world: { allowance: { [OWNER]: OPEN_ALLOWANCE }, returns: { requireLocalAuth: [REFUSED] } }, steps: [{ press: T.revoke }, { press: T.send }] },
    'revoke (smart): the smart account\'s open approval set to 0': { world: { aa: true, allowance: { [SMART]: SMART_ALLOWANCE } }, steps: [{ press: T.revoke }, { press: T.send }] },

    // The smart account's sub-name.
    'sub-name: added, then Done': { world: { aa: true, primary: PRIMARY }, steps: [{ press: T.addSub }, { press: T.send }, { press: T.done }] },
    'sub-name: already points to the smart account': { world: { aa: true, primary: PRIMARY, subState: { kind: 'points' } }, steps: [] },
    'sub-name: points elsewhere': { world: { aa: true, primary: PRIMARY, subState: { kind: 'elsewhere', address: OTHER_SMART } }, steps: [] },
    'sub-name: a label that breaks the rule': { world: { aa: true, primary: PRIMARY }, steps: [{ type: 'handle-sub', text: 'Bad Label!' }, { press: T.addSub }] },
    'sub-name: the parent is not this account\'s': { world: { aa: true, primary: PRIMARY, refuse: { planHandleSubname: ['The parent is not registered to this account (stand-in).'] } }, steps: [{ press: T.addSub }] },
    'sub-name: shown for the smart account (its own reverse record)': { world: { aa: true, primary: PRIMARY }, steps: [{ press: T.subReverse }, { press: T.send }, { press: T.done }] },
    'sub-name: the reverse record\'s prompt refused': { world: { aa: true, primary: PRIMARY, returns: { requireLocalAuth: [REFUSED] } }, steps: [{ press: T.subReverse }, { press: T.send }] },
    'sub-name: no smart account': { world: { primary: PRIMARY }, steps: [] },

    // Renewing a name this wallet holds.
    'renew (regular): the review, the approval, the renewal, then Done': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }, { press: T.send }, { press: T.done }],
    },
    'renew (regular): the approval\'s pre-flight simulation fails, the button is disabled': {
      world: { ...withOwned(), simulationFails: true }, steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }],
    },
    'renew (regular): in the grace period, with an allowance already in place': { world: { ...withOwned('grace'), renewAllowance: RENEW_ALLOWANCE }, steps: [{ press: T.renew }] },
    'renew (regular): the quote is refused': { world: { ...withOwned(), refuse: { quoteHandleRenewal: ['Not enough USDC for the renewal (stand-in).'] } }, steps: [{ press: T.renew }] },
    'renew (regular): the engine says not renewable': { world: { ...withOwned(), ensError: { quoteHandleRenewal: ['not-renewable'] } }, steps: [{ press: T.renew }] },
    'renew (regular): the review\'s pre-flight fails, Continue disabled': {
      world: { ...withOwned(), returns: { preflightRenewal: [{ kind: 'failed', reason: 'call 2 of 2: reverted' }] } }, steps: [{ press: T.renew }, { press: T.renewContinue }],
    },
    'renew (regular): Back from the review': { world: withOwned(), steps: [{ press: T.renew }, { press: T.back }] },
    'renew (regular): the account changed on the review': { world: withOwned(), steps: [{ press: T.renew }, ACCOUNT_CHANGED, { press: T.renewContinue }] },
    'renew (regular): after the approval the renewal never passes its pre-flight': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { world: { returns: { preflightRenewal: [{ kind: 'not-renewable' }, { kind: 'not-renewable' }, { kind: 'not-renewable' }] } }, press: T.send }],
    },
    'renew (regular): after the approval the pre-flight cannot be read': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { world: { fails: { preflightRenewal: ['r1', 'r2', 'r3'] } }, press: T.send }],
    },
    'renew (regular): the renewal\'s gate stops it, no prompt': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }, { world: { returns: { preflightRenewal: [{ kind: 'not-renewable' }] } }, press: T.send }],
    },
    'renew (regular): the renewal prompt refused': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }, { world: { returns: { requireLocalAuth: [REFUSED] } }, press: T.send }],
    },
    'renew (regular): the new expiry not read back in time': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }, {
        world: { returns: { readHandleRenewalResult: [0, 1, 2].map(() => ({ result: { extended: false, exact: false, expiry: EXPIRY }, logged: null })) } }, press: T.send,
      }],
    },
    'renew (regular): the read-back fails': {
      world: withOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }, { world: { fails: { readHandleRenewalResult: ['r1', 'r2', 'r3'] } }, press: T.send }],
    },
    'renew (smart): the review, one batch, then Done': { world: withSmartOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { press: T.send }, { press: T.done }] },
    'renew (smart): the new expiry not read back in time': {
      world: withSmartOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, {
        world: { returns: { readHandleRenewalResult: [0, 1, 2].map(() => ({ result: { extended: false, exact: false, expiry: EXPIRY }, logged: null })) } }, press: T.send,
      }],
    },
    'renew (smart): the batch prepared from another sender is refused': { world: { ...withSmartOwned(), aaSender: OTHER_SMART }, steps: [{ press: T.renew }, { press: T.renewContinue }] },
    'renew (smart): the gate stops it, no prompt': {
      world: withSmartOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { world: { returns: { preflightRenewal: [{ kind: 'failed', reason: 'call 2 of 2: reverted' }] } }, press: T.send }],
    },
    'renew (smart): the prompt cancelled': {
      world: withSmartOwned(), steps: [{ press: T.renew }, { press: T.renewContinue }, { world: { returns: { requireLocalAuth: [CANCELLED] } }, press: T.send }],
    },
    'renew: "Your names" cannot be read': { world: { primary: PRIMARY, fails: { readOwnedHandle: ['node down'] } }, steps: [] },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * Handle's world for the rule of confusableProblems (flow-trace.mjs): the
 * table's defaults, its roles by kind as a function of a world, and the pairs
 * that are the same on purpose. A world whose active network is Ethereum
 * mainnet stops at the readiness gate before any step runs, so its active
 * network is not a role there (it is the id the wallet's EVM key is kept
 * under). A world whose endpoint has moved to MOVED_URL has that URL as its
 * node, so the other role of that URL is not a role there. Amounts of zero
 * (a transaction's value) stand for none and are not roles here.
 */
export const HANDLE_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: {
      owner: OWNER,
      otherOwner: OTHER_OWNER,
      smartAccount: SMART,
      otherSmartAccount: OTHER_SMART,
      resolver: RESOLVER,
      smartResolver: SMART_RESOLVER,
      usdc: USDC,
      registrar: REGISTRAR,
      reverseRegistrar: REVERSE_REGISTRAR,
      factory: FACTORY,
    },
    endpoint: { node: world.url, moved: world.url === MOVED_URL ? null : MOVED_URL },
    chainId: {
      activeNetwork: world.chain === MAINNET ? null : world.chain,
      keyChain: SEND.EVM_CHAIN_ID,
      otherNetwork: OTHER_NETWORK,
      baseSepolia: world.chain === BASE_SEPOLIA ? null : BASE_SEPOLIA,
    },
    amount: {
      fee: FEE,
      renewFee: RENEW_FEE,
      usdcHeld: USDC_HELD,
      payerUsdc: PAYER_USDC,
      openAllowance: OPEN_ALLOWANCE,
      smartAllowance: SMART_ALLOWANCE,
      renewAllowance: RENEW_ALLOWANCE,
      eoaFee: EOA_FEE,
      longFee: world.longFee ? LONG_FEE : null,
      smartAccountFee: AA_FEE,
      smartAccountDeposit: AA_DEPOSIT,
    },
  }),
  alike: [],
});

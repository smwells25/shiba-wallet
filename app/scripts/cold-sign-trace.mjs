// A helper for check-cold-sign-flow.mjs (not a suite): the Cold sign screen
// run under Node, its handlers pressed as a person would press them, and
// everything it does recorded as a trace.
//
// This file is the Cold sign screen's table on flow-trace.mjs, which runs a
// screen under Node and whose header says how (the stand-in React, the loader
// of the screen's files, the runner of scenarios). What is Cold sign's own is
// here:
//
//   - The screen's files: src/screens/ColdSignScreen.tsx and every file under
//     src/screens/coldSign/, compiled from source. Every other module the
//     screen loads is one of the stand-ins below, chosen by the module's
//     resolved path; an import without a stand-in is refused when the files
//     are loaded, never guessed (so an import of the key vault, which has no
//     stand-in here, stops a run).
//   - The screen is opened with a route: a scenario's `route` is the screen's
//     route prop (the replacement of a pending transaction, a token chosen
//     elsewhere, a payment link), and navigation.goBack is recorded.
//   - The regular path is real cryptography from the form to the broadcast:
//     the request is built, serialized and checked by the app's own
//     wallet/cold-signing.ts, and the off-line signer is played by keys of the
//     test phrase (index 3, the watched address; index 4, a stranger; index 5,
//     another watched address). The signer signs what the screen SHOWS: the
//     payload handed to the QR view is kept, parsed, and a scan or a paste
//     names what the signer answers with a placeholder ('‹good›', '‹stranger›',
//     '‹other network›', '‹other request›', '‹the request›', '‹a part›',
//     '‹malformed›'; any other text is passed as it is). The sends check, as
//     send.ts does, that the signature recovers to the sending address over
//     the quote (PRESIGNED_WRONG_SIGNER_SENTENCE) and, for a replacement, that
//     the sending address is the one that sent the transaction replaced.
//   - The smart-account path builds a real request with the engine's
//     buildColdUserOpRequest from what the screen hands to
//     prepareColdAaRequest (the bundle's network, the owner, the quote, the
//     time), serializes it with the engine's own function, and checks a
//     signature with the app's own verifyColdAaSignature, at the screen and
//     again inside the submission's stand-in. The quotes, the account reads,
//     the bundle and the receipt are stand-ins.
//   - The signer of this wallet, the device prompt and the stage after it
//     (WalletContext's signWith, biometric.ts requireLocalAuth,
//     pre-prompt-guard.ts afterDeviceApproval) are recorded stand-ins: a run
//     that calls one of them shows it in its trace. The screen calls none.
//   - Every other stand-in records its call with its arguments (['call',
//     name, args], byte arrays as hex) and answers from the scenario's world:
//     `fails` (a plain Error), `throws` ({ name, message }: an Error with that
//     name), `silent` (that many calls never answer), `hold` and `release`
//     (that many calls wait until a step releases them, then answer). A
//     scenario may close the screen while a call is held (flow-trace.mjs's
//     ['unmount'] step) and then release it, so a late answer applied to a
//     closed screen shows as a state set after the ['unmount'] event.
//   - Time: Date.now() answers the world's `nowMs` (a fixed instant unless a
//     step moves it). setTimeout records ['timer', ms]; a timer fires (on a
//     later task) only when a step sets the world's `fireTimers` to a count;
//     clearTimeout of a timer that has not fired records ['timer cleared', ms].
//     Both are put back after the run.
//   - Alerts: Alert.alert records its arguments.
//   - The world's constants and defaults, the roles of its values that a step
//     could pass in place of one another (COLD_SIGN_WORLD_RULE), and the
//     scenarios.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { evmKeyProvider, formatAssetId, mnemonicToSeed } from '@shiba-wallet/core';
import * as EVM from '@shiba-wallet/chains-evm';
import { elementsOf, flowTrace, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { THEME, contextStandIns, drawnOf, runWithDrawn, viewStandIns } from './evm-screen-stand-ins.mjs';

export { shown, textOf, drawnOf, elementsOf };

const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const SEND = await appModule('src/wallet/send.ts');
const CS = await appModule('src/wallet/cold-signing.ts');
const CA = await appModule('src/wallet/cold-aa.ts');
const AA = await appModule('src/wallet/aa.ts');
const PENDING = await appModule('src/wallet/pending-transactions.ts');
const SCAN = await appModule('src/wallet/scan.ts');
const TOKENS = await appModule('src/theme-tokens.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/ColdSignScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/coldSign/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = mnemonicToSeed(TEST_MNEMONIC);
/** The off-line signer's key: the watched address. */
const WATCHED_KEY = evmKeyProvider.deriveAccount(seed, 0, 3);
/** A key that is not the watched address's. */
const STRANGER_KEY = evmKeyProvider.deriveAccount(seed, 0, 4);
/** Another watched address (the active account after a scenario changes it). */
const OTHER_KEY = evmKeyProvider.deriveAccount(seed, 0, 5);
seed.fill(0);
const KEYS = [WATCHED_KEY, STRANGER_KEY, OTHER_KEY];
const OWNER = WATCHED_KEY.address;
const OTHER_OWNER = OTHER_KEY.address;
const STRANGER = STRANGER_KEY.address;
/** The watched owner's smart account (Kernel v3.3, index 0). */
const SMART = EVM.predictKernelAddress(OWNER, { index: 0n });
const TO = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

/** The test networks: Ethereum Sepolia is the active network unless a scenario says otherwise. */
const SEPOLIA = 'eip155:11155111';
const BASE_SEPOLIA = 'eip155:84532';
const decimal = (caip2) => Number(caip2.slice('eip155:'.length));
const profile = (caip2) => EVM_CHAINS.evmProfileByCaip2(caip2);

const NODE_URL = 'https://node.example/rpc';
/** The endpoint the wallet uses after a scenario moves it (a Settings change). */
const MOVED_URL = 'https://moved.example/rpc';
/** The endpoint a failover moves a quote to. */
const FAILOVER_URL = 'https://failover.example/rpc';
const BUNDLER_URL = 'https://bundler.example/rpc';
const PAYMASTER_URL = 'https://paymaster.example/rpc';
/** The pending transaction a replacement speeds up or cancels. */
const PENDING_HASH = `0x${'5c'.repeat(32)}`;
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;
/** The fixed instant Date.now() answers during a run, unless a step moves it. */
const NOW_MS = 1_795_000_000_000;
/** An instant after a smart-account request made at NOW_MS has expired (its lifetime is 30 minutes). */
const EXPIRED_MS = NOW_MS + 31 * 60 * 1000;

// The amounts (named so that COLD_SIGN_WORLD_RULE can hold them apart).
const NATIVE_TYPED = '0.0002';
const NATIVE_AMOUNT = 200_000_000_000_000n;
const USDC_TYPED = '1.5';
const USDC_AMOUNT = 1_500_000n;
const MAX_NATIVE = 900_000_000_000_000n;
const MAX_USDC = 4_000_000n;
const LOWERED_AMOUNT = 199_000_000_000_000n;
const BALANCE = 1_000_000_000_000_000_000n;
const TOKEN_BALANCE = 5_000_000n;
const NONCE = 7n;
const PENDING_NONCE = 6n;
const GAS_LIMIT = 21_000n;
const TOKEN_GAS_LIMIT = 65_000n;
const MAX_FEE_PER_GAS = 1_000_000_000n;
const PRIORITY_FEE = 100_000_000n;
const REPLACEMENT_MAX_FEE = 3_000_000_000n;
const REPLACEMENT_PRIORITY = 2_000_000_000n;
const POOLED_MAX_FEE = 2_400_000_000n;
const POOLED_PRIORITY = 1_200_000_000n;
const AA_FEE = 5_000_000_000n;
const AA_DEPOSIT = 9_000_000_000n;
const AA_MAX_FEE = 2_000_000n;
const AA_PRIORITY = 1_000_000n;
const SMART_BALANCE = 70_000_000_000_000_000n;
const REHEARSAL_BASE_FEE = 9n;

export const WORLD_CONSTANTS = Object.freeze({
  SEPOLIA, BASE_SEPOLIA, OWNER, OTHER_OWNER, STRANGER, SMART, TO, USDC, NODE_URL, MOVED_URL, FAILOVER_URL, BUNDLER_URL, PENDING_HASH,
  USER_OP_HASH, BUNDLE_TX_HASH, NOW_MS, EXPIRED_MS, NATIVE_AMOUNT, USDC_AMOUNT, MAX_NATIVE, NONCE,
});

/** A transaction id per send, numbered in the order of the run. */
const txHash = (n) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;

/** A value as the trace shows it: flow-trace's `shown`, with byte arrays as hex. */
function show(v) {
  const hexed = (x, depth) => {
    if (x instanceof Uint8Array) return `bytes ${EVM.toHex(x)}`;
    if (depth > 6 || x === null || typeof x !== 'object' || x.__tag !== undefined || x instanceof Error) return x;
    if (Array.isArray(x)) return x.map((y) => hexed(y, depth + 1));
    if (Object.getPrototypeOf(x) !== Object.prototype) return x;
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, hexed(y, depth + 1)]));
  };
  return shown(hexed(v, 0));
}

/** A tracked token of a network (core's FungibleAsset). */
const usdcOn = (caip2) => ({ kind: 'fungible', assetId: { chainId: caip2, namespace: 'erc20', reference: USDC }, symbol: 'USDC', name: 'USD Coin', decimals: 6 });
const USDC_ID = (caip2) => formatAssetId(usdcOn(caip2).assetId);

/**
 * The fields of Cold sign's world besides the answers of the stand-ins (see
 * createWorld in flow-trace.mjs):
 *
 *   chain        the active network of the wallet's preferences (Ethereum Sepolia unless given)
 *   url          the URL of the wallet's Ethereum endpoint; null for none configured
 *   failoverTo   a URL withEndpoint moves a quote to (none unless given)
 *   noAccount, noEvmAccount, hasKey, multisig   the wallet's active account (watch-only unless hasKey)
 *   tokensOn     { network: ['usdc'] }: the tracked tokens listTokens answers per network
 *   pending      the hashes still listed as pending on this phone for the watched address on
 *                Ethereum Sepolia (the replaced one unless given)
 *   aa           whether the smart-account settings name a bundler; aaRefusal: the sentence that refuses them
 *   aaDeployed   whether the smart account is deployed (true unless given)
 *   simulationFails, returnedFalse, maxAdjustment, quoteTo   what a quote says
 *   rehearsal    the network the minimum-fee rehearsal is armed for (none unless given)
 *   scans        what each press of a signature's scan button reads, in order: { sig: text or
 *                placeholder } or { error: message }
 *   addressScan  what the address scanner reads (an EIP-681 link to TO unless given)
 *   receipt      what a smart-account receipt says: { success, txHash }
 *   hold, release  { name: count }: that many calls of a stand-in wait until a step raises its
 *                release count to their place
 *   silent       { name: count }: that many calls never answer
 *   throws       { name: [{ name, message }] }: the next call throws an Error with that name
 *   failOn       { name: network }: listTokens, getAaConfig or readColdAaAccount fails when it answers
 *                for that network (whenever the call was made)
 *   nowMs        what Date.now() answers; fireTimers: how many armed timers fire next
 */
const DEFAULTS = Object.freeze({
  chain: SEPOLIA,
  url: NODE_URL,
  tokensOn: { [SEPOLIA]: ['usdc'] },
  pending: [PENDING_HASH],
  aa: false,
  scans: [],
  nowMs: NOW_MS,
});

/** The world of the run in progress (the time stand-ins read it). */
let CURRENT_WORLD = null;

/** What the off-line signer answers for `placeholder` about the request shown as `payload`. */
function signerAnswer(payload, placeholder) {
  if (typeof placeholder !== 'string' || !placeholder.startsWith('‹') || payload === null) return placeholder;
  if (placeholder === '‹the request›') return payload;
  if (placeholder === '‹a part›') return CS.splitColdSignQrParts(`${payload}${' '.repeat(2000)}`)[0];
  const kind = JSON.parse(payload).type;
  const keyOf = (address) => KEYS.find((k) => k.address.toLowerCase() === address.toLowerCase());
  if (kind === CS.COLD_SIGN_REQUEST_TYPE) {
    const request = CS.parseColdSignRequest(payload);
    const sign = (key, req) => {
      const sig = key.sign(EVM.eip1559SigningHash(CS.coldSignTxFromRequest(req)));
      return { yParity: sig[64], r: sig.slice(0, 32), s: sig.slice(32, 64) };
    };
    const rebuilt = (changes) => CS.buildColdSignRequest({ tx: { ...CS.coldSignTxFromRequest(request), ...changes.tx }, from: request.from, summary: request.summary, requestId: changes.requestId ?? request.requestId });
    const watched = keyOf(request.from);
    switch (placeholder) {
      case '‹good›': return CS.buildColdSignSignature(request, request.from, sign(watched, request));
      case '‹stranger›': return CS.buildColdSignSignature(request, STRANGER, sign(STRANGER_KEY, request));
      case '‹stranger as the watched address›': return CS.buildColdSignSignature(request, request.from, sign(STRANGER_KEY, request));
      case '‹other network›': {
        const other = rebuilt({ tx: { chainId: BigInt(decimal(BASE_SEPOLIA)) } });
        return CS.buildColdSignSignature(other, request.from, sign(watched, other));
      }
      case '‹other request›': {
        const other = rebuilt({ requestId: `0x${'ab'.repeat(16)}` });
        return CS.buildColdSignSignature(other, request.from, sign(watched, other));
      }
      case '‹malformed›': return JSON.stringify({ type: CS.COLD_SIGN_SIGNATURE_TYPE, version: 1 });
      default: return placeholder;
    }
  }
  const request = EVM.parseColdUserOpRequest(payload);
  const sign = (key, req) => {
    const sig = key.sign(EVM.toBytes(req.signingDigest));
    return { yParity: sig[64], r: sig.slice(0, 32), s: sig.slice(32, 64) };
  };
  const rebuilt = (changes) => {
    const prepared = EVM.preparedFromColdUserOpRequest(request);
    const chainId = changes.chainId ?? prepared.chainId;
    const userOpHash = EVM.getUserOpHash(prepared.userOp, prepared.entryPoint, chainId);
    return EVM.buildColdUserOpRequest({ ...prepared, chainId, userOpHash, signingDigest: EVM.KERNEL_V3_3_ECDSA_ROOT_SCHEME.digest(userOpHash) }, {
      summary: request.summary, nowSeconds: Number(request.createdAt), requestId: changes.requestId ?? request.requestId,
    });
  };
  const owner = keyOf(request.owner);
  switch (placeholder) {
    case '‹good›': return EVM.buildColdUserOpSignature(request, request.owner, sign(owner, request));
    case '‹stranger›': return EVM.buildColdUserOpSignature(request, STRANGER, sign(STRANGER_KEY, request));
    case '‹stranger as the watched address›': return EVM.buildColdUserOpSignature(request, request.owner, sign(STRANGER_KEY, request));
    case '‹other network›': {
      const other = rebuilt({ chainId: BigInt(decimal(BASE_SEPOLIA)) });
      return EVM.buildColdUserOpSignature(other, request.owner, sign(owner, other));
    }
    case '‹other request›': {
      const other = rebuilt({ requestId: `0x${'ab'.repeat(16)}` });
      return EVM.buildColdUserOpSignature(other, request.owner, sign(owner, other));
    }
    case '‹malformed›': return JSON.stringify({ type: 'shiba-wallet/cold-sign-userop-signature', version: 1 });
    default: return placeholder;
  }
}

function makeStandIns(world, env) {
  CURRENT_WORLD = world;
  const kit = standInKit(world);
  const { push, answer, failure } = kit;
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  const record = (name, args) => push(['call', name, args.map((a) => show(a))]);
  /** The Error the stand-in `name` throws next (world.fails, then world.throws), or null. */
  const thrown = (name) => {
    const plain = failure(name);
    if (plain) return plain;
    const list = world.throws?.[name];
    if (Array.isArray(list) && list.length > 0) {
      const t = list.shift();
      return Object.assign(new Error(t.message), { name: t.name });
    }
    return null;
  };
  /** A recorded synchronous stand-in. */
  const sync = (name, fallback = () => undefined) => (...args) => {
    record(name, args);
    const e = thrown(name);
    if (e) throw e;
    return answer(name, fallback, args);
  };
  /** Waits, when the world holds this call of `name`, until a step releases it (recorded as ['released', name, place]). */
  const heldUntilReleased = async (name) => {
    if (world.hold?.[name] > 0) {
      world.hold[name] -= 1;
      world.heldPlace = { ...(world.heldPlace ?? {}) };
      world.heldPlace[name] = (world.heldPlace[name] ?? 0) + 1;
      const place = world.heldPlace[name];
      await new Promise((resolve) => {
        const poll = () => {
          if (world.runOver) return;
          if ((world.release?.[name] ?? 0) >= place) {
            push(['released', name, place]);
            resolve();
          } else setImmediate(poll);
        };
        poll();
      });
    }
  };
  /** A recorded asynchronous stand-in: it may never answer (silent), wait for a release (hold), fail or answer. */
  const effect = (name, fallback = () => undefined) => async (...args) => {
    record(name, args);
    if (world.silent?.[name] > 0) {
      world.silent[name] -= 1;
      return new Promise(() => {});
    }
    await heldUntilReleased(name);
    const e = thrown(name);
    if (e) throw e;
    return answer(name, fallback, args);
  };

  const view = viewStandIns(env, kit);
  const tag = (name) => name;
  const wallet = world.noAccount
    ? { accounts: [], activeAccount: null }
    : {
        accounts: world.noEvmAccount ? [] : [{ chainId: SEND.EVM_CHAIN_ID, address: OWNER }],
        activeAccount: { index: 0, name: 'Cold account', imported: false, watchOnly: world.hasKey !== true, ...(world.multisig ? { multisig: true } : {}) },
      };
  const ctx = contextStandIns(env, kit, { wallet, chain: world.chain, signer: { __tag: 'signer', address: OWNER }, who: 'cold-sign-trace' });

  // The request the QR view was last handed: what the off-line signer reads.
  let shownPayload = null;
  const element = (type, props, children) => ({ type, key: null, props: children === undefined ? props : { ...props, children } });
  const button = (title, onPress) => element('Button', { title, onPress });

  /** The QR view: drawn by name with its props; the payload it shows is what the signer signs. */
  function ColdSignPayloadQr(props) {
    shownPayload = props.payload;
    return element('ColdSignPayloadQr', props);
  }
  /** The signature's scan button: a button whose press reads the world's next scan. */
  function ColdSignScanButton(props) {
    return element('ColdSignScanButton', props, [button(`‹scan› ${props.title}`, () => {
      const scan = Array.isArray(world.scans) && world.scans.length > 0 ? world.scans.shift() : null;
      push(['scan', scan]);
      if (!scan) return;
      if (scan.error !== undefined) props.onError(scan.error);
      else props.onComplete(signerAnswer(shownPayload, scan.sig));
    })]);
  }
  /** The address scanner: while visible, a button that reads the world's address and one that closes it. */
  function QrScanner(props) {
    const children = props.visible
      ? [button('‹scanned address›', () => props.onScanned(world.addressScan ?? `ethereum:${TO}@${decimal(SEPOLIA)}`)), button('‹close the scanner›', () => props.onClose())]
      : [];
    return element('QrScanner', props, children);
  }
  /** The consent row under a failed simulation: its switch, by the row's label. */
  function ConsentSwitchRow(props) {
    return element('ConsentSwitchRow', props, [element('Switch', { accessibilityLabel: props.accessibilityLabel, value: props.value, onValueChange: props.onValueChange })]);
  }
  /** A text field: what is typed reaches the screen with a signer's placeholder answered (a pasted signature). */
  function TextField(props) {
    return element('TextField', { ...props, onChangeText: (text) => props.onChangeText(signerAnswer(shownPayload, text)) });
  }

  // The answers of the stand-ins.
  const config = () => ({ __tag: world.aa ? 'aaConfig' : 'aaConfig (no bundler)', bundlerUrl: world.aa ? BUNDLER_URL : null, paymasterUrl: world.aaPaymaster ? PAYMASTER_URL : null });
  const simulation = () => (world.simulationFails ? { ok: false, reason: 'execution reverted (stand-in)' } : { ok: true });
  const evmQuote = (to, amount, caip2, options = {}) => {
    const lowered = world.maxAdjustment ? LOWERED_AMOUNT : amount;
    const fee = GAS_LIMIT * MAX_FEE_PER_GAS;
    return {
      __tag: next('evmQuote'),
      kind: 'evm',
      to: world.quoteTo === null ? null : to,
      amount: lowered,
      balance: BALANCE,
      nonce: NONCE,
      chainId: BigInt(decimal(caip2)),
      gasLimit: GAS_LIMIT,
      maxFeePerGas: MAX_FEE_PER_GAS,
      maxPriorityFeePerGas: PRIORITY_FEE,
      fee,
      total: lowered + fee,
      simulation: simulation(),
      ...(world.maxAdjustment ? { maxAdjustment: { requested: amount, reason: 'fee' } } : {}),
      ...(options.minimumFee ? { minimumFee: { baseFeePerGas: REHEARSAL_BASE_FEE } } : {}),
    };
  };
  const signerOf = (quote, signature) => EVM.recoverEip1559Signer(CS.coldSignTxFromQuote(quote), signature);
  const showSignature = (s) => `signature yParity ${s.yParity} r ${EVM.toHex(s.r)} s ${EVM.toHex(s.s)}`;
  const sent = (explorer) => {
    world.sent = (world.sent ?? 0) + 1;
    const txid = txHash(world.sent);
    return { txid, explorerUrl: explorer ? `${explorer}${txid}` : null };
  };
  /** A send with a signature made elsewhere: recorded with the signature as hex, then refused or answered as send.ts would. */
  const sendWithSignature = (name, check) => async (url, from, quote, signature, explorer) => {
    record(name, [url, from, quote, showSignature(signature), explorer]);
    if (world.silent?.[name] > 0) {
      world.silent[name] -= 1;
      return new Promise(() => {});
    }
    await heldUntilReleased(name);
    check(from, quote, signature);
    const e = thrown(name);
    if (e) throw e;
    return answer(name, () => sent(explorer), [url, from, quote, signature, explorer]);
  };
  const recordedWatch = (request, onExpired) => {
    record('watchColdAaExpiry', [request]);
    const cancel = CA.watchColdAaExpiry(request, onExpired);
    return () => {
      push(['call', 'watchColdAaExpiry cancel', []]);
      cancel();
    };
  };
  /** The id of the next smart-account request, numbered in the order of the run. */
  const nextRequestId = () => {
    world.requests = (world.requests ?? 0) + 1;
    return `0x${world.requests.toString(16).padStart(32, '0')}`;
  };

  const modules = {
    ...view,
    react: env.React.react,
    'react/jsx-runtime': env.React.jsxRuntime,
    'react-native': {
      ...view['react-native'],
      Alert: { alert: sync('Alert.alert') },
      Platform: { select: (o) => o.default },
      StyleSheet: { create: (s) => s },
    },
    ...ctx,
    '@shiba-wallet/core': { formatAssetId },
    '@noble/hashes/utils.js': {
      randomBytes: sync('randomBytes', (n) => {
        world.random = (world.random ?? 0) + 1;
        return new Uint8Array(n).fill(0xa0 + world.random);
      }),
    },
    '@shiba-wallet/chains-evm': {
      COLD_USEROP_EXPIRED: EVM.COLD_USEROP_EXPIRED,
      coldUserOpDetails: EVM.coldUserOpDetails,
      serializeColdUserOpRequest: EVM.serializeColdUserOpRequest,
    },
    'src/components.tsx': { ...view['src/components.tsx'], WatchOnlyNotice: tag('WatchOnlyNotice') },
    'src/components/RecoveryViews.tsx': { ShareActions: tag('ShareActions') },
    'src/components/QrScanner.tsx': { QrScanner },
    'src/components/SpendingPolicyViews.tsx': {
      SpendingPolicyNotice: tag('SpendingPolicyNotice'),
      confirmSpendingCheck: effect('confirmSpendingCheck', () => true),
      spendingGateForQuote: effect('spendingGateForQuote', () => true),
    },
    'src/components/PendingTransactions.tsx': { PendingTransactionsSection: tag('PendingTransactionsSection') },
    'src/components/PaymentRequestViews.tsx': { PaymentRequestNotice: tag('PaymentRequestNotice') },
    'src/components/PrePromptCheckNote.tsx': { ...view['src/components/PrePromptCheckNote.tsx'], ColdSignCheckNote: tag('ColdSignCheckNote') },
    'src/config/networks.ts': {
      getEndpoint: effect('getEndpoint', () => (world.url === null ? undefined : { url: world.url, network: { chainId: world.chain } })),
      withEndpoint: async (chainId, op) => {
        record('withEndpoint', [chainId]);
        const e = thrown('withEndpoint');
        if (e) throw e;
        if (world.url === null) throw new Error('No network endpoint is configured for this network.');
        const ep = { url: world.failoverTo ?? world.url, network: { chainId: world.chain } };
        return { value: await op(ep), endpoint: ep, switched: ep.url !== world.url };
      },
    },
    'src/theme.ts': { useTheme: () => THEME },
    'src/theme-tokens.ts': { layout: TOKENS.layout, space: TOKENS.space, typeScale: TOKENS.typeScale },
    'src/ui/DetailRow.tsx': { DetailRow: tag('DetailRow') },
    'src/ui/ConsentSwitchRow.tsx': { ConsentSwitchRow },
    'src/ui/TextField.tsx': { TextField },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx, translateIn: I18N.translateIn },
    // The device prompt: never called by this screen (recorded, so that a call shows).
    'src/wallet/biometric.ts': { requireLocalAuth: effect('requireLocalAuth', () => ({ ok: true, gated: true })) },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      ReplacementRefusedError: SEND.ReplacementRefusedError,
      amountIsLastMax: SEND.amountIsLastMax,
      maxAdjustmentSentence: SEND.maxAdjustmentSentence,
      minimumFeeRehearsalFeeLine: SEND.minimumFeeRehearsalFeeLine,
      minimumFeeRehearsalOf: SEND.minimumFeeRehearsalOf,
      validateRecipient: sync('validateRecipient', SEND.validateRecipient),
      describeSendError: sync('describeSendError', SEND.describeSendError),
      quoteEndpointChange: sync('quoteEndpointChange', SEND.quoteEndpointChange),
      minimumFeeRehearsalArmed: sync('minimumFeeRehearsalArmed', (caip2) => world.rehearsal === caip2),
      consumeMinimumFeeRehearsal: sync('consumeMinimumFeeRehearsal', (quote) => SEND.minimumFeeRehearsalOf(quote) !== null),
      maxEvmSendDetails: effect('maxEvmSendDetails', () => ({ amount: world.maxAmount ?? MAX_NATIVE, reserved: { __tag: 'maxReserved' } })),
      prepareEvmSend: effect('prepareEvmSend', (_url, _from, to, amount, _data, caip2, options) => evmQuote(to, amount, caip2, options)),
      prepareEvmReplacement: effect('prepareEvmReplacement', (_url, _group, action, caip2) => {
        const cancel = action === 'cancel';
        const amount = cancel ? 0n : NATIVE_AMOUNT;
        const fee = GAS_LIMIT * REPLACEMENT_MAX_FEE;
        return {
          __tag: next('replacementQuote'),
          kind: 'evm',
          to: cancel ? OWNER : TO,
          amount,
          balance: BALANCE,
          nonce: PENDING_NONCE,
          chainId: BigInt(decimal(caip2)),
          gasLimit: GAS_LIMIT,
          maxFeePerGas: REPLACEMENT_MAX_FEE,
          maxPriorityFeePerGas: REPLACEMENT_PRIORITY,
          fee,
          total: amount + fee,
          simulation: simulation(),
          replacement: {
            action,
            recordedAction: action,
            from: OWNER.toLowerCase(),
            chain: caip2,
            original: PENDING_HASH,
            replaces: PENDING_HASH,
            hashes: [PENDING_HASH],
            pooled: { maxFeePerGas: POOLED_MAX_FEE, maxPriorityFeePerGas: POOLED_PRIORITY },
            fees: { __tag: 'replacementFees' },
          },
        };
      }),
      checkReplacementBeforeApproval: effect('checkReplacementBeforeApproval'),
      sendEvmWithSignature: sendWithSignature('sendEvmWithSignature', (from, quote, signature) => {
        if (signerOf(quote, signature).toLowerCase() !== from.toLowerCase()) throw new Error(SEND.PRESIGNED_WRONG_SIGNER_SENTENCE);
      }),
      sendEvmReplacementWithSignature: sendWithSignature('sendEvmReplacementWithSignature', (from, quote, signature) => {
        if (from.toLowerCase() !== quote.replacement.from) throw new SEND.ReplacementRefusedError('The signing account is not the one that sent this transaction. Nothing was signed.');
        if (signerOf(quote, signature).toLowerCase() !== from.toLowerCase()) throw new SEND.ReplacementRefusedError(SEND.PRESIGNED_WRONG_SIGNER_SENTENCE);
      }),
    },
    'src/wallet/send-erc20.ts': {
      maxErc20Send: effect('maxErc20Send', () => world.maxAmount ?? MAX_USDC),
      prepareErc20Send: effect('prepareErc20Send', (args) => {
        const fee = TOKEN_GAS_LIMIT * MAX_FEE_PER_GAS;
        return {
          __tag: next('erc20Quote'),
          kind: 'erc20',
          to: args.to,
          contract: args.contract,
          symbol: args.symbol,
          decimals: args.decimals,
          amount: args.amount,
          tokenBalance: TOKEN_BALANCE,
          ethBalance: BALANCE,
          nonce: NONCE,
          chainId: BigInt(decimal(args.chainCaip2)),
          gasLimit: TOKEN_GAS_LIMIT,
          maxFeePerGas: MAX_FEE_PER_GAS,
          maxPriorityFeePerGas: PRIORITY_FEE,
          fee,
          data: EVM.encodeErc20Transfer(args.to, args.amount),
          simulation: simulation(),
          returnedFalse: world.returnedFalse === true,
        };
      }),
    },
    'src/wallet/tokens.ts': {
      listTokens: effect('listTokens', (caip2) => {
        if (world.failOn?.listTokens === caip2) throw new Error('storage unavailable');
        return (world.tokensOn?.[caip2] ?? []).map(() => usdcOn(caip2));
      }),
    },
    'src/wallet/scan.ts': { extractScannedAddress: sync('extractScannedAddress', SCAN.extractScannedAddress) },
    'src/wallet/pending-transactions.ts': {
      cancelRiskLine: PENDING.cancelRiskLine,
      feeLine: PENDING.feeLine,
      replacementSpendingInput: PENDING.replacementSpendingInput,
      shortHash: PENDING.shortHash,
      loadPendingRegistry: effect('loadPendingRegistry', () => ({ records: { __tag: 'pendingRecords' } })),
      // The pending transactions are the watched address's on Ethereum Sepolia: another account or network has none.
      nonceGroups: sync('nonceGroups', (_records, chain, from) =>
        (world.pending.length > 0 && chain === SEPOLIA && from.toLowerCase() === OWNER.toLowerCase() ? [{ __tag: 'nonceGroup', hashes: world.pending }] : [])),
      groupForHash: sync('groupForHash', (groups, hash) => groups.find((g) => g.hashes.includes(hash.toLowerCase())) ?? null),
    },
    'src/wallet/spending-policy.ts': {
      evaluateBeforeSigning: effect('evaluateBeforeSigning', () => ({ __tag: 'spendingCheck' })),
      recordAcceptedSpend: effect('recordAcceptedSpend'),
      spendingInputForQuote: sync('spendingInputForQuote', (quote, from) => ({ spender: from, calls: [{ to: quote.calls[0].to, value: quote.amount }], fee: quote.fee })),
    },
    'src/wallet/aa.ts': {
      coldOwnerAaRefusal: (cfg) => (cfg.bundlerUrl === null ? AA.COLD_AA_SETTINGS_INCOMPLETE : (world.aaRefusal ?? null)),
      createColdOwnerAaClient: sync('createColdOwnerAaClient', (_cfg, options) => ({ __tag: next('bundle'), chainId: options.chainId, owner: options.ownerAddress, nodeUrl: options.nodeUrl })),
      getAaConfig: effect('getAaConfig', (caip2) => {
        if (world.failOn?.getAaConfig === caip2) throw new Error('storage unavailable');
        return config();
      }),
      maxAaErc20Send: effect('maxAaErc20Send', () => world.maxAmount ?? MAX_USDC),
      maxAaSendDetails: effect('maxAaSendDetails', () => ({ amount: world.maxAmount ?? MAX_NATIVE, reserved: { __tag: 'aaMaxReserved' } })),
      waitForAaReceipt: effect('waitForAaReceipt', () => ({ raw: { __tag: 'receipt' }, summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) } })),
    },
    'src/wallet/cold-aa.ts': {
      coldAaExpiryLine: CA.coldAaExpiryLine,
      coldAaVerifiedLine: CA.coldAaVerifiedLine,
      coldAaRequestExpired: sync('coldAaRequestExpired', CA.coldAaRequestExpired),
      describeColdAaError: sync('describeColdAaError', CA.describeColdAaError),
      verifyColdAaSignature: sync('verifyColdAaSignature', CA.verifyColdAaSignature),
      watchColdAaExpiry: recordedWatch,
      readColdAaAccount: effect('readColdAaAccount', (bundle, owner) => {
        if (world.failOn?.readColdAaAccount === `eip155:${bundle.chainId}`) throw new Error('node down');
        return { __tag: 'aaAccount', sender: SMART, owner, deployed: world.aaDeployed !== false, balance: SMART_BALANCE, deposit: AA_DEPOSIT };
      }),
      quoteColdAa: effect('quoteColdAa', (bundle, owner, target) => {
        const native = target.kind === 'native';
        const amount = native ? target.amount : target.token.amount;
        return {
          __tag: next('aaQuote'),
          sender: SMART,
          owner,
          calls: native ? [{ to: target.to, value: amount, data: new Uint8Array(0) }] : [{ to: target.token.contract, value: 0n, data: EVM.encodeErc20Transfer(target.token.recipient, amount) }],
          amount,
          fee: AA_FEE,
          deposit: AA_DEPOSIT,
          total: amount + AA_FEE,
          senderBalance: SMART_BALANCE,
          sponsored: false,
          accountType: 'kernel-v3.3',
          deployed: world.aaDeployed !== false,
          maxFeePerGas: AA_MAX_FEE,
          maxPriorityFeePerGas: AA_PRIORITY,
          chainId: bundle.chainId,
        };
      }),
      // A real request of the engine, built from what the screen hands over.
      prepareColdAaRequest: effect('prepareColdAaRequest', (args) => {
        const userOp = {
          sender: args.quote.sender,
          nonce: 0n,
          callData: EVM.encodeKernelExecute(args.quote.calls),
          callGasLimit: 50_000n,
          verificationGasLimit: 400_000n,
          preVerificationGas: 55_000n,
          maxFeePerGas: args.quote.maxFeePerGas,
          maxPriorityFeePerGas: args.quote.maxPriorityFeePerGas,
          signature: new Uint8Array(0),
        };
        const userOpHash = EVM.getUserOpHash(userOp, EVM.ENTRYPOINT_V07, args.bundle.chainId);
        const prepared = {
          ownerAddress: args.owner,
          scheme: EVM.KERNEL_V3_3_ECDSA_ROOT_SCHEME,
          entryPoint: EVM.ENTRYPOINT_V07,
          chainId: args.bundle.chainId,
          nonceKey: 0n,
          userOp,
          userOpHash,
          signingDigest: EVM.KERNEL_V3_3_ECDSA_ROOT_SCHEME.digest(userOpHash),
        };
        return EVM.buildColdUserOpRequest(prepared, {
          summary: `Send from the smart account ${args.quote.sender}, owned by ${args.owner}, its fee paid in ${args.nativeSymbol} (stand-in summary).`,
          nowSeconds: args.nowSeconds,
          requestId: nextRequestId(),
        });
      }),
      // The submission checks the signature against the request it is handed, as the engine's does.
      submitColdAa: effect('submitColdAa', (args) => {
        CA.verifyColdAaSignature(args.signatureText, args.request, args.nowSeconds);
        return { userOpHash: USER_OP_HASH };
      }),
    },
    'src/wallet/cold-signing.ts': {
      COLD_SIGN_INTRO: CS.COLD_SIGN_INTRO,
      COLD_SIGN_PASTE_LABEL: CS.COLD_SIGN_PASTE_LABEL,
      buildColdSignRequest: sync('buildColdSignRequest', CS.buildColdSignRequest),
      coldSignAccountRefusal: CS.coldSignAccountRefusal,
      coldSignBroadcastQuote: CS.coldSignBroadcastQuote,
      coldSignSummary: CS.coldSignSummary,
      coldSignTxFromQuote: CS.coldSignTxFromQuote,
      coldSignVerifiedLine: CS.coldSignVerifiedLine,
      newColdSignRequestId: CS.newColdSignRequestId,
      serializeColdSignRequest: CS.serializeColdSignRequest,
      verifyColdSignSignature: sync('verifyColdSignSignature', CS.verifyColdSignSignature),
    },
    'src/screens/ColdSignViews.tsx': {
      COLD_AA_QR_KIND: Object.freeze({ __tag: 'COLD_AA_QR_KIND' }),
      ColdAaAccountCard: tag('ColdAaAccountCard'),
      ColdAaConfirm: tag('ColdAaConfirm'),
      ColdSignPayloadQr,
      ColdSignScanButton,
    },
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const COLD_SIGN_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'ColdSignScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/** Runs `run` with the screen's timers and clock as the stand-ins described in the header. */
async function withTimeStandIns(run) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now };
  globalThis.setTimeout = (fn, ms, ...args) => {
    const world = CURRENT_WORLD;
    const handle = { fakeTimer: true, ms, fired: false, cleared: false };
    world?.trace.push(['timer', ms]);
    const poll = () => {
      if (!world || world.runOver || handle.cleared) return;
      if (world.fireTimers > 0) {
        world.fireTimers -= 1;
        handle.fired = true;
        world.trace.push(['timer fired', ms]);
        fn(...args);
        return;
      }
      setImmediate(poll);
    };
    setImmediate(poll);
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
  Date.now = () => CURRENT_WORLD?.nowMs ?? NOW_MS;
  try {
    return await run();
  } finally {
    globalThis.setTimeout = real.setTimeout;
    globalThis.clearTimeout = real.clearTimeout;
    Date.now = real.now;
    // A call still held is never answered after its run, and no timer fires after it.
    if (CURRENT_WORLD) CURRENT_WORLD.runOver = true;
    CURRENT_WORLD = null;
  }
}

/** The route a screen opened with no parameters is given (React Navigation always hands one). */
const PLAIN_ROUTE = Object.freeze({ key: 'ColdSign-1', name: 'ColdSign', params: undefined });

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs), with, right after
 * each ['view', …] event, a ['drawn', drawnOf(view)] event that holds what the
 * view draws. `overlay` gives texts by path in place of the screen's files.
 * A scenario without a route is opened with no parameters. A run that throws
 * (a render that fails) ends with an ['error', 'threw: …'] event, never a pass.
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  const language = I18N.activeLanguage();
  const routed = { ...scenario, route: scenario.route ?? PLAIN_ROUTE };
  try {
    return await withTimeStandIns(() => runWithDrawn(COLD_SIGN_FLOW, routed, { overlay, onView }));
  } catch (e) {
    return [['error', `threw: ${e instanceof Error ? e.message : String(e)}`]];
  } finally {
    I18N.setActiveLanguage(language);
  }
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return COLD_SIGN_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const SYMBOL = profile(SEPOLIA).displaySymbol;
/** The titles of the buttons, the labels of the switches and the ids of the fields, as the screen shows them. */
export const T = Object.freeze({
  native: `✓ ${SYMBOL}`,
  nativeChip: SYMBOL,
  usdc: 'USDC',
  review: 'Review',
  max: 'Max',
  scanAddress: 'Scan an address',
  scanned: '‹scanned address›',
  closeScanner: '‹close the scanner›',
  show: I18N.t('coldSign.show'),
  broadcast: I18N.t('coldSign.broadcast'),
  checkPasted: I18N.t('coldSign.checkPasted'),
  scan: `‹scan› ${I18N.t('coldSign.scanSignature')}`,
  submit: I18N.t('coldAa.submit'),
  back: 'Back',
  done: 'Done',
  explorer: 'View on block explorer',
  smartSwitch: I18N.t('coldAa.switch'),
  anyway: I18N.tx('Prepare it anyway, although the pre-flight simulation failed'),
  recipient: 'cold-recipient',
  amount: 'cold-amount',
  signature: 'cold-signature',
});

const nativeForm = () => [{ type: T.recipient, text: TO }, { type: T.amount, text: NATIVE_TYPED }];
const usdcForm = () => [{ press: T.usdc }, { type: T.recipient, text: TO }, { type: T.amount, text: USDC_TYPED }];
const nativeReview = () => [...nativeForm(), { press: T.review }];
const usdcReview = () => [...usdcForm(), { press: T.review }];
/** Review, then Show: the request shown for the off-line signer. */
const nativeShown = () => [...nativeReview(), { press: T.show }];
/** A scan of what the signer answers. */
const scan = (sig) => [{ world: { scans: [{ sig }] } }, { press: T.scan }];
const smartOn = { toggle: T.smartSwitch, value: true };
const smartReview = () => [smartOn, ...nativeReview()];
const smartShown = () => [...smartReview(), { press: T.show }];
/** The active account changed to another watched address (the wallet's accounts read again). */
const ACCOUNT_CHANGED = { wallet: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OTHER_OWNER }], activeAccount: { index: 1, name: 'Other cold account', imported: false, watchOnly: true } } };
/** The active account changed to one whose key is in this wallet. */
const KEY_ACCOUNT = { wallet: { activeAccount: { index: 2, name: 'Main account', imported: false, watchOnly: false } } };
/** The active network changed in Settings (the preference), as a new value of that context. */
const networkChanged = (chain) => ({ world: { chain }, wallet: { prefs: { chain } } });
const REPLACE = (action) => ({ params: { replace: { hash: PENDING_HASH, action } } });
const NAMED = (name, message) => ({ name, message });
/**
 * Two scenarios in which the screen is closed while the call `name` is held
 * after `steps`, and the call then answers: once with its answer, once failing.
 */
const closedWhile = (what, name, steps, world = {}, route = undefined) => ({
  [`closed: while ${what}`]: { ...(route ? { route } : {}), world: { ...world, hold: { [name]: 1 } }, steps: [...steps, { unmount: true }, { world: { release: { [name]: 1 } } }] },
  [`closed: while ${what}, then it fails`]: {
    ...(route ? { route } : {}),
    world: { ...world, hold: { [name]: 1 }, fails: { [name]: [`${name} failed`] } },
    steps: [...steps, { unmount: true }, { world: { release: { [name]: 1 } } }],
  },
});

/** The scenarios, by name: { world, route, steps } with button titles resolved. */
export function scenarios() {
  const s = {
    // Who may use the screen.
    'refused: no account at all': { world: { noAccount: true }, steps: [] },
    'refused: an account whose key is in this wallet': { world: { hasKey: true }, steps: [] },
    'refused: a multi-signature account': { world: { multisig: true }, steps: [] },
    'refused: no Ethereum address': { world: { noEvmAccount: true }, steps: [] },
    'refused: the account changed to one with a key while the form is open': { steps: [...nativeForm(), KEY_ACCOUNT] },

    // The form.
    'form: mounted on Ethereum Sepolia': { steps: [] },
    'form: no recipient': { steps: [{ press: T.review }] },
    'form: a recipient that is not an address': { steps: [{ type: T.recipient, text: '0x1234' }, { press: T.review }] },
    'form: an amount of zero': { steps: [{ type: T.recipient, text: TO }, { type: T.amount, text: '0' }, { press: T.review }] },
    'form: an amount that does not parse': { steps: [{ type: T.recipient, text: TO }, { type: T.amount, text: '1.2.3' }, { press: T.review }] },
    'form: typing clears the error': { steps: [{ press: T.review }, { type: T.recipient, text: TO }] },
    'form: the address scanner, read and closed': { steps: [{ press: T.scanAddress }, { press: T.scanned }, { press: T.scanAddress }, { press: T.closeScanner }] },
    'form: the address scanner reads plain text': { world: { addressScan: 'not an address' }, steps: [{ press: T.scanAddress }, { press: T.scanned }] },
    'form: USDC chosen, then the coin again': { steps: [{ press: T.usdc }, { press: `✓ ${T.usdc}` }, { press: T.nativeChip }] },
    'form: the token list cannot be read': { world: { fails: { listTokens: ['storage unavailable'] } }, steps: [] },
    'form: the token chosen by the route': { route: { params: { tokenId: USDC_ID(SEPOLIA) } }, steps: [] },
    'form: a payment link fills the form': { route: { params: { request: { recipient: TO, amountText: NATIVE_TYPED, lines: ['Pay 0.0002 test ETH (stand-in line).'] } } }, steps: [{ press: T.review }] },
    'form: Max of the coin': { steps: [{ type: T.recipient, text: TO }, { press: T.max }] },
    'form: Max of the coin with no valid recipient': { steps: [{ press: T.max }] },
    'form: Max of USDC': { steps: [{ press: T.usdc }, { press: T.max }] },
    'form: Max of the coin, too small a balance': { world: { maxAmount: 0n }, steps: [{ press: T.max }] },
    'form: Max of USDC, no balance': { world: { maxAmount: 0n }, steps: [{ press: T.usdc }, { press: T.max }] },
    'form: Max fails': { world: { fails: { maxEvmSendDetails: ['node down'] } }, steps: [{ press: T.max }] },
    'form: Max is busy while it reads': { world: { silent: { maxEvmSendDetails: 1 } }, steps: [{ press: T.max }] },
    'form: the network changed in Settings': { steps: [...nativeForm(), networkChanged(BASE_SEPOLIA)] },

    // The regular path: the request shown, the signature scanned back, the broadcast.
    'regular: review, show, scan, broadcast, the explorer and Done': {
      steps: [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }, { press: T.explorer }, { press: T.done }],
    },
    'regular: the signature pasted and checked': {
      steps: [...nativeShown(), { type: T.signature, text: '‹good›' }, { press: T.checkPasted }, { press: T.broadcast }],
    },
    'regular: USDC, review, show, scan, broadcast': { steps: [...usdcReview(), { press: T.show }, ...scan('‹good›'), { press: T.broadcast }] },
    'regular: USDC from the route, the payment link, review and show': {
      route: { params: { tokenId: USDC_ID(SEPOLIA), request: { recipient: TO, amountText: USDC_TYPED, lines: ['Pay 1.5 USDC (stand-in line).'] } } },
      steps: [{ press: T.review }, { press: T.show }],
    },
    'regular: every refused scan, then a good one': {
      steps: [
        ...nativeShown(),
        ...scan('‹stranger›'), ...scan('‹stranger as the watched address›'), ...scan('‹other network›'), ...scan('garbage'), ...scan('‹malformed›'),
        ...scan('‹the request›'), ...scan('‹other request›'), ...scan('‹a part›'),
        { world: { scans: [{ error: 'The camera could not read the code (stand-in).' }] } }, { press: T.scan },
        ...scan('‹good›'), { press: T.broadcast },
      ],
    },
    'regular: a pasted signature refused, then edited': {
      steps: [...nativeShown(), { type: T.signature, text: '‹stranger›' }, { press: T.checkPasted }, { type: T.signature, text: '‹good›' }, { press: T.checkPasted }],
    },
    'regular: Broadcast is disabled before a signature is checked': { steps: [...nativeShown(), { press: T.broadcast }, { press: T.checkPasted }] },
    'regular: Max, then the review sends the Max figure': { steps: [{ type: T.recipient, text: TO }, { press: T.max }, { press: T.review }] },
    'regular: Max, then another amount typed': { steps: [{ type: T.recipient, text: TO }, { press: T.max }, { type: T.amount, text: NATIVE_TYPED }, { press: T.review }] },
    'regular: Max lowered at the review': { world: { maxAdjustment: true }, steps: [{ type: T.recipient, text: TO }, { press: T.max }, { press: T.review }, { press: T.show }] },
    'regular: the failover moved the quote, then the broadcast is refused': {
      world: { failoverTo: FAILOVER_URL }, steps: [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }],
    },
    'regular: the quote fails': { world: { fails: { prepareEvmSend: ['node down'] } }, steps: nativeReview() },
    'regular: the USDC quote fails': { world: { fails: { prepareErc20Send: ['execution reverted: balance'] } }, steps: usdcReview() },
    'regular: no endpoint at the review': { world: { url: null }, steps: nativeReview() },
    'regular: the review is quoting': { world: { silent: { prepareEvmSend: 1 } }, steps: nativeReview() },
    'regular: the simulation fails, the consent switch, then Show': { world: { simulationFails: true }, steps: [...nativeReview(), { press: T.show }, { toggle: T.anyway, value: true }, { press: T.show }] },
    'regular: the consent turned on and off': { world: { simulationFails: true }, steps: [...nativeReview(), { toggle: T.anyway, value: true }, { toggle: T.anyway, value: false }, { press: T.show }] },
    'regular: the consent is not kept for the next review': {
      world: { simulationFails: true }, steps: [...nativeReview(), { toggle: T.anyway, value: true }, { press: T.back }, { press: T.review }],
    },
    'regular: USDC returned false': { world: { returnedFalse: true }, steps: [...usdcReview(), { press: T.show }] },
    'regular: the minimum-fee rehearsal, sent': { world: { rehearsal: SEPOLIA }, steps: [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }] },
    'regular: the minimum-fee rehearsal, refused as underpriced': {
      world: { rehearsal: SEPOLIA, fails: { sendEvmWithSignature: ['replacement transaction underpriced'] } }, steps: [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }],
    },
    'regular: the spending limit refuses': { world: { returns: { spendingGateForQuote: [false] } }, steps: [...nativeReview(), { press: T.show }] },
    'regular: the spending check throws': { world: { fails: { spendingGateForQuote: ['the limits cannot be read'] } }, steps: [...nativeReview(), { press: T.show }] },
    'regular: the request cannot be prepared': { world: { quoteTo: null }, steps: [...nativeReview(), { press: T.show }] },
    'regular: Back from the request, Back from the review': { steps: [...nativeShown(), ...scan('‹good›'), { press: T.back }, { press: T.back }] },
    'regular: the endpoint moved before the broadcast': { steps: [...nativeShown(), ...scan('‹good›'), { world: { url: MOVED_URL } }, { press: T.broadcast }] },
    'regular: the endpoint cannot be read at the broadcast': { steps: [...nativeShown(), ...scan('‹good›'), { world: { fails: { getEndpoint: ['storage unavailable'] } } }, { press: T.broadcast }] },
    'regular: the broadcast fails, then again': {
      world: { fails: { sendEvmWithSignature: ['node refused the transaction'] } }, steps: [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }, { press: T.broadcast }],
    },
    'regular: the broadcast is sending': { world: { silent: { sendEvmWithSignature: 1 } }, steps: [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }] },
    'regular: the account changed between the review and the request': { steps: [...nativeReview(), ACCOUNT_CHANGED, { press: T.show }, ...scan('‹good›'), { press: T.broadcast }] },
    'regular: the account changed between the scan and the broadcast': { steps: [...nativeShown(), ...scan('‹good›'), ACCOUNT_CHANGED, { press: T.broadcast }] },
    'regular: the account changed to one with a key after the scan': { steps: [...nativeShown(), ...scan('‹good›'), KEY_ACCOUNT] },
    'regular: the network changed between the review and the request': { steps: [...nativeReview(), networkChanged(BASE_SEPOLIA), { press: T.show }, ...scan('‹good›'), { press: T.broadcast }] },
    'regular: the network changed between the scan and the broadcast': { steps: [...nativeShown(), ...scan('‹good›'), networkChanged(BASE_SEPOLIA), { press: T.broadcast }] },
    'regular: a token list that arrives after the network changed is not shown': {
      world: { hold: { listTokens: 1 } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { listTokens: 1 } } }],
    },
    'regular: a token list that fails after the network changed is not applied': {
      world: { hold: { listTokens: 1 }, tokensOn: { [SEPOLIA]: ['usdc'], [BASE_SEPOLIA]: ['usdc'] }, failOn: { listTokens: SEPOLIA } },
      steps: [networkChanged(BASE_SEPOLIA), { world: { release: { listTokens: 1 } } }],
    },

    // The smart account (the watched owner's Kernel account): a request for the off-line signer, then the bundler.
    'smart: switched on, the account read, review, show, scan, submit, the receipt found, Done': {
      world: { aa: true, hold: { waitForAaReceipt: 1 } },
      steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }, { world: { release: { waitForAaReceipt: 1 } } }, { press: T.explorer }, { press: T.done }],
    },
    'smart: switched on and off': { world: { aa: true }, steps: [smartOn, { toggle: T.smartSwitch, value: false }] },
    'smart: a paymaster configured is named on the account card': { world: { aa: true, aaPaymaster: true }, steps: [smartOn] },
    'smart: the settings are refused': { world: { aa: true, aaRefusal: AA.COLD_AA_7702_REFUSAL }, steps: [] },
    'smart: the settings cannot be read': { world: { aa: true, fails: { getAaConfig: ['storage unavailable'] } }, steps: [] },
    'smart: the account cannot be read': { world: { aa: true, fails: { readColdAaAccount: ['node down'] } }, steps: [smartOn] },
    'smart: an account read that arrives after the network changed is not shown': {
      world: { aa: true, hold: { readColdAaAccount: 2 } },
      steps: [smartOn, networkChanged(BASE_SEPOLIA), { world: { release: { readColdAaAccount: 1 } } }, { world: { release: { readColdAaAccount: 2 } } }],
    },
    'smart: an account read that fails after the network changed is not shown': {
      world: { aa: true, hold: { readColdAaAccount: 1 }, failOn: { readColdAaAccount: SEPOLIA } },
      steps: [smartOn, networkChanged(BASE_SEPOLIA), { world: { release: { readColdAaAccount: 1 } } }],
    },
    'smart: a settings read that arrives after the network changed is not used': {
      world: { aa: true, hold: { getAaConfig: 1 } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { getAaConfig: 1 } } }],
    },
    'smart: a settings read that fails after the network changed is not applied': {
      world: { aa: true, hold: { getAaConfig: 1 }, failOn: { getAaConfig: SEPOLIA } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { getAaConfig: 1 } } }],
    },
    'smart: USDC, review, show, scan, submit': { world: { aa: true }, steps: [smartOn, ...usdcReview(), { press: T.show }, ...scan('‹good›'), { press: T.submit }] },
    'smart: Max of the coin, then the review sends the Max figure': { world: { aa: true }, steps: [smartOn, { type: T.recipient, text: TO }, { press: T.max }, { press: T.review }] },
    'smart: Max of the coin, the switch turned off and on, then the review': {
      world: { aa: true }, steps: [smartOn, { type: T.recipient, text: TO }, { press: T.max }, { toggle: T.smartSwitch, value: false }, smartOn, { press: T.review }],
    },
    'smart: Max of USDC': { world: { aa: true }, steps: [smartOn, { press: T.usdc }, { press: T.max }] },
    'smart: Max, too small a balance': { world: { aa: true, maxAmount: 0n }, steps: [smartOn, { press: T.max }] },
    'smart: Max of USDC, no balance': { world: { aa: true, maxAmount: 0n }, steps: [smartOn, { press: T.usdc }, { press: T.max }] },
    'smart: the quote fails': { world: { aa: true, fails: { quoteColdAa: ['AA21 didn\'t pay prefund'] } }, steps: smartReview() },
    'smart: the quote is refused': { world: { aa: true, throws: { quoteColdAa: [NAMED('ColdAaRefusedError', 'The smart account is not the one this owner controls (stand-in refusal).')] } }, steps: smartReview() },
    'smart: the review is quoting': { world: { aa: true, silent: { quoteColdAa: 1 } }, steps: smartReview() },
    'smart: the failover moved the quote, then Show is refused': { world: { aa: true, failoverTo: FAILOVER_URL }, steps: smartShown() },
    'smart: the endpoint moved before Show': { world: { aa: true }, steps: [...smartReview(), { world: { url: MOVED_URL } }, { press: T.show }] },
    'smart: the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: smartShown() },
    'smart: the spending check throws': { world: { aa: true, fails: { spendingGateForQuote: ['the limits cannot be read'] } }, steps: smartShown() },
    'smart: the request is being prepared': { world: { aa: true, silent: { prepareColdAaRequest: 1 } }, steps: smartShown() },
    'smart: the request cannot be prepared': { world: { aa: true, throws: { prepareColdAaRequest: [NAMED('ColdAaRefusedError', 'The deployment of the smart account changed (stand-in refusal).')] } }, steps: smartShown() },
    'smart: the request cannot be prepared, the fee rose': { world: { aa: true, fails: { prepareColdAaRequest: ['fee floor rose'] } }, steps: smartShown() },
    'smart: Back from the review, Back from the request': { world: { aa: true }, steps: [...smartReview(), { press: T.back }, { press: T.review }, { press: T.show }, { press: T.back }] },
    'smart: every refused scan, then a good one': {
      world: { aa: true },
      steps: [
        ...smartShown(),
        ...scan('‹stranger›'), ...scan('‹stranger as the watched address›'), ...scan('‹other network›'), ...scan('garbage'), ...scan('‹malformed›'),
        ...scan('‹the request›'), ...scan('‹other request›'), ...scan('‹a part›'),
        { world: { scans: [{ error: 'The camera could not read the code (stand-in).' }] } }, { press: T.scan },
        ...scan('‹good›'), { press: T.submit },
      ],
    },
    'smart: the signature pasted and checked': { world: { aa: true }, steps: [...smartShown(), { type: T.signature, text: '‹good›' }, { press: T.checkPasted }, { press: T.submit }] },
    'smart: the request expires while the checked signature is shown': {
      world: { aa: true }, steps: [...smartShown(), ...scan('‹good›'), { world: { nowMs: EXPIRED_MS, fireTimers: 1 } }, { press: T.submit }],
    },
    'smart: the request has expired at Submit, its timer not yet run': { world: { aa: true }, steps: [...smartShown(), ...scan('‹good›'), { world: { nowMs: EXPIRED_MS } }, { press: T.submit }] },
    'smart: the timer fires early and is armed again': { world: { aa: true }, steps: [...smartShown(), ...scan('‹good›'), { world: { fireTimers: 1 } }, { press: T.submit }] },
    'smart: a scan after the expiry is refused': { world: { aa: true }, steps: [...smartShown(), { world: { nowMs: EXPIRED_MS } }, ...scan('‹good›')] },
    'smart: the endpoint moved before Submit': { world: { aa: true }, steps: [...smartShown(), ...scan('‹good›'), { world: { url: MOVED_URL } }, { press: T.submit }] },
    'smart: the submission is sending': { world: { aa: true, silent: { submitColdAa: 1 } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }] },
    'smart: the submission is refused, the request kept': {
      world: { aa: true, throws: { submitColdAa: [NAMED('ColdUserOpRefusedError', 'The bundler refused the signature (stand-in refusal).')] } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }],
    },
    'smart: the submission is refused, back to the form': {
      world: { aa: true, throws: { submitColdAa: [NAMED('ExternalSignatureError', 'The operation changed (stand-in refusal).')] } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }],
    },
    'smart: the submission fails': { world: { aa: true, fails: { submitColdAa: ['bundler down'] } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }] },
    'smart: the receipt reverted': { world: { aa: true, receipt: { success: false } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }] },
    'smart: the receipt without a transaction': { world: { aa: true, receipt: { txHash: null } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }] },
    'smart: the receipt with no success known': { world: { aa: true, receipt: { success: null } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }] },
    'smart: no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }] },
    'smart: the account changed between the review and Show': { world: { aa: true }, steps: [...smartReview(), ACCOUNT_CHANGED, { press: T.show }] },
    'smart: the account changed between the scan and Submit': { world: { aa: true }, steps: [...smartShown(), ...scan('‹good›'), ACCOUNT_CHANGED, { press: T.submit }] },
    'smart: the network changed between the review and Show': { world: { aa: true }, steps: [...smartReview(), networkChanged(BASE_SEPOLIA), { press: T.show }] },
    'smart: the network changed between the scan and Submit': { world: { aa: true }, steps: [...smartShown(), ...scan('‹good›'), networkChanged(BASE_SEPOLIA), { press: T.submit }] },

    // The replacement of a pending transaction (from Activity's card): speed up or cancel.
    'replace: speed up, show, scan, broadcast': { route: REPLACE('speed-up'), steps: [{ press: T.show }, ...scan('‹good›'), { press: T.broadcast }, { press: T.done }] },
    'replace: cancel, show, scan, broadcast': { route: REPLACE('cancel'), steps: [{ press: T.show }, ...scan('‹good›'), { press: T.broadcast }] },
    'replace: being quoted': { route: REPLACE('speed-up'), world: { silent: { prepareEvmReplacement: 1 } }, steps: [] },
    'replace: no longer pending when opened': { route: REPLACE('speed-up'), world: { pending: [] }, steps: [{ press: T.back }] },
    'replace: no endpoint when opened': { route: REPLACE('cancel'), world: { url: null }, steps: [] },
    'replace: the quote fails': { route: REPLACE('speed-up'), world: { fails: { prepareEvmReplacement: ['node down'] } }, steps: [] },
    'replace: the quote is refused': {
      route: REPLACE('speed-up'), world: { throws: { prepareEvmReplacement: [NAMED('ReplacementRefusedError', 'The transaction was already included (stand-in refusal).')] } }, steps: [],
    },
    'replace: Back on the review': { route: REPLACE('speed-up'), steps: [{ press: T.back }] },
    'replace: the spending check cannot be made': { route: REPLACE('speed-up'), world: { fails: { evaluateBeforeSigning: ['the limits cannot be read'] } }, steps: [{ press: T.show }] },
    'replace: the spending confirm declined': { route: REPLACE('speed-up'), world: { returns: { confirmSpendingCheck: [false] } }, steps: [{ press: T.show }] },
    'replace: the spending confirm throws': { route: REPLACE('speed-up'), world: { fails: { confirmSpendingCheck: ['the prompt could not be shown'] } }, steps: [{ press: T.show }] },
    'replace: no longer pending at the broadcast': { route: REPLACE('speed-up'), steps: [{ press: T.show }, ...scan('‹good›'), { world: { pending: [] } }, { press: T.broadcast }] },
    'replace: refused before the broadcast': {
      route: REPLACE('speed-up'), world: { throws: { checkReplacementBeforeApproval: [NAMED('ReplacementRefusedError', 'The fees are no longer above the pending ones (stand-in refusal).')] } },
      steps: [{ press: T.show }, ...scan('‹good›'), { press: T.broadcast }],
    },
    'replace: the broadcast fails': { route: REPLACE('cancel'), world: { fails: { sendEvmReplacementWithSignature: ['node refused the transaction'] } }, steps: [{ press: T.show }, ...scan('‹good›'), { press: T.broadcast }] },
    'replace: the endpoint moved before the broadcast': { route: REPLACE('speed-up'), steps: [{ press: T.show }, ...scan('‹good›'), { world: { url: MOVED_URL } }, { press: T.broadcast }] },
    'replace: the account changed after the scan': { route: REPLACE('speed-up'), steps: [{ press: T.show }, ...scan('‹good›'), ACCOUNT_CHANGED, { press: T.back }] },
    'replace: the network changed after the scan': { route: REPLACE('speed-up'), steps: [{ press: T.show }, ...scan('‹good›'), networkChanged(BASE_SEPOLIA)] },
    'replace: the network changed while quoting': {
      route: REPLACE('speed-up'), world: { hold: { prepareEvmReplacement: 1 } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { prepareEvmReplacement: 1 } } }],
    },
    'replace: the network changed while quoting, then the first quote fails': {
      route: REPLACE('speed-up'), world: { hold: { prepareEvmReplacement: 1 }, fails: { prepareEvmReplacement: ['node down'] } },
      steps: [networkChanged(BASE_SEPOLIA), { world: { release: { prepareEvmReplacement: 1 } } }],
    },
    'replace: an account with a key is refused and nothing is quoted': { route: REPLACE('speed-up'), world: { hasKey: true }, steps: [] },

    // A late answer after the person left the screen (each step held, the screen closed, then the answer released).
    ...closedWhile('the review is quoting', 'prepareEvmSend', nativeReview()),
    ...closedWhile('Max reads', 'maxEvmSendDetails', [{ press: T.max }]),
    ...closedWhile('the broadcast is sending', 'sendEvmWithSignature', [...nativeShown(), ...scan('‹good›'), { press: T.broadcast }]),
    ...closedWhile('the smart review is quoting', 'quoteColdAa', smartReview(), { aa: true }),
    ...closedWhile('the smart Max reads', 'maxAaSendDetails', [smartOn, { press: T.max }], { aa: true }),
    ...closedWhile('the smart request is prepared', 'prepareColdAaRequest', smartShown(), { aa: true }),
    ...closedWhile('the submission is sending', 'submitColdAa', [...smartShown(), ...scan('‹good›'), { press: T.submit }], { aa: true }),
    ...closedWhile('the replacement is quoted', 'prepareEvmReplacement', [], {}, REPLACE('speed-up')),
    'closed: while the token list and the smart-account settings are read': {
      world: { hold: { listTokens: 1, getAaConfig: 1 }, tokensOn: { [SEPOLIA]: ['usdc'] } },
      steps: [{ unmount: true }, { world: { release: { listTokens: 1, getAaConfig: 1 } } }],
    },
    'closed: while the receipt is awaited': {
      world: { aa: true, hold: { waitForAaReceipt: 1 } },
      steps: [...smartShown(), ...scan('‹good›'), { press: T.submit }, { unmount: true }, { world: { release: { waitForAaReceipt: 1 } } }],
    },
    'smart: the account read shown, then the network changed while the new reads are held': {
      world: { aa: true },
      steps: [smartOn, { world: { hold: { readColdAaAccount: 2 } } }, networkChanged(BASE_SEPOLIA), { world: { release: { readColdAaAccount: 2 } } }],
    },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * Cold sign's world for the rule of confusableProblems (flow-trace.mjs): the
 * table's defaults, its roles by kind as a function of a world, and the pairs
 * that are the same on purpose. The watched address, the other watched address
 * a scenario changes to, the stranger whose key is not the watched one's, the
 * smart account, the recipient and USDC are addresses of their own; the
 * active network, the other test network and the id the wallet's EVM key and
 * endpoint are kept under are network ids of their own; the endpoint, the one
 * it moves to, the failover's and the bundler's are endpoints of their own.
 * A world whose endpoint has moved to MOVED_URL has that URL as its node, so
 * the other role of that URL is not a role there; a world on Base Sepolia has
 * it as its active network.
 */
export const COLD_SIGN_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: { owner: OWNER, otherOwner: OTHER_OWNER, stranger: STRANGER, smartAccount: SMART, recipient: TO, usdc: USDC },
    endpoint: { node: world.url, moved: world.url === MOVED_URL ? null : MOVED_URL, failover: FAILOVER_URL, bundler: BUNDLER_URL, paymaster: PAYMASTER_URL },
    chainId: { activeNetwork: world.chain, keyChain: SEND.EVM_CHAIN_ID, otherNetwork: world.chain === BASE_SEPOLIA ? SEPOLIA : BASE_SEPOLIA },
    amount: {
      nativeAmount: NATIVE_AMOUNT,
      usdcAmount: USDC_AMOUNT,
      maxNative: MAX_NATIVE,
      maxUsdc: MAX_USDC,
      lowered: LOWERED_AMOUNT,
      balance: BALANCE,
      tokenBalance: TOKEN_BALANCE,
      nonce: NONCE,
      pendingNonce: PENDING_NONCE,
      gasLimit: GAS_LIMIT,
      tokenGasLimit: TOKEN_GAS_LIMIT,
      maxFeePerGas: MAX_FEE_PER_GAS,
      priorityFee: PRIORITY_FEE,
      replacementMaxFee: REPLACEMENT_MAX_FEE,
      replacementPriority: REPLACEMENT_PRIORITY,
      pooledMaxFee: POOLED_MAX_FEE,
      pooledPriority: POOLED_PRIORITY,
      smartAccountFee: AA_FEE,
      smartAccountDeposit: AA_DEPOSIT,
      smartMaxFee: AA_MAX_FEE,
      smartPriority: AA_PRIORITY,
      smartBalance: SMART_BALANCE,
    },
  }),
  alike: [],
});

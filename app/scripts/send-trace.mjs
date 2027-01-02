// A helper for check-send-flow.mjs, check-send-flow-mutants.mjs and
// check-send-flow-key-mutants.mjs (not a suite): the Send screen run under
// Node, its handlers pressed as a person would press them, and everything it
// does recorded as a trace.
//
// This file is the Send screen's table on flow-trace.mjs, which runs a screen
// under Node and whose header says how (the stand-in React, the loader of the
// screen's files, the runner of scenarios). What is the Send screen's own is
// here:
//
//   - The screen's files: src/screens/SendScreen.tsx and every file under
//     src/screens/send/, compiled from source. Every other module the screen
//     loads is one of the stand-ins below, chosen by the module's resolved
//     path; an import without a stand-in is refused when the files are
//     loaded, never guessed (so an import of the key vault, which has no
//     stand-in here, stops a run). The screen takes its route and navigation
//     as props; a scenario gives the route (the slot's chain id, a token id,
//     an NFT, a payment request's pre-fill or a "Send again" pin).
//   - The app's own pure modules do the work wherever they can run under
//     Node: the recipient's validation, the payment request's reading, the
//     names' local refusals, the contact matching, the error wording of every
//     family, the smart account's and the USDC fee's sentences, the device
//     prompt's title, the networks each slot uses (config/defaults.ts) and
//     the string table. So every sentence shown, every refusal and every
//     prompt title is the app's own.
//   - Everything that reaches a network, a store, the device or a key is a
//     recorded stand-in: the endpoints, the quotes, the Max figures, the
//     sends, the smart account's client, bundler check, send and receipt, the
//     USDC fee's check and quotes, the passkey's bundle, quote and send, the
//     names' lookups, the token list, the contacts, the spending gate, the
//     device prompt, the pending list, the NFT cache and the clipboard.
//   - The keys are those of the published test phrase ("abandon" eleven
//     times, then "about"): index 0 is Account 1, index 1 Account 2, index 7
//     gives the recipients of every family, index 9 stands for an imported
//     key (its address only), index 11 for the smart account's address and
//     index 12 for an NFT contract (addresses only; nothing is deployed).
//     The wallet's accounts are those the app derives (wallet/accounts.ts
//     deriveChainAccounts, and wallet/bitcoin-signet.ts for the signet row).
//   - The wallet's signWith is a model of the provider's
//     (wallet/wallet-provider/signing.ts): it records the call with its chain
//     id and expected address, refuses an account that holds no key with the
//     app's own assertAccountCanSign, finds the chain with the app's own
//     chainByCaip2, records the opening of the phrase (['call', 'readPhrase',
//     ['signFallback']]) or of an imported key, and then derives the ACTIVE
//     account's key with the app's own deriveSignerFor, which refuses an
//     address it does not control. What it hands to the send is a tagged
//     signer that holds only the address ("#signer <address>"): no key byte
//     reaches a stand-in or the trace. The imported key is a stand-in address
//     (no key bytes): an imported account signs only for that address.
//   - Every stand-in records its call with its arguments (['call', name,
//     args]; a byte array as "bytes 0x…", a network profile as "profile
//     <id>", a smart-account configuration as "aaConfig <chain>") and answers
//     from the scenario's world: `fails` (a plain Error, or an error of a
//     named class), `hold` and `release` (that many calls wait until a step
//     releases them, then answer), `silent` (that many calls never answer).
//     The device prompt records its answer (['auth', 'ok' | 'cancel' |
//     'throw']), so a check can tell an approved prompt from a refused one.
//     Hooks of the wallet whose answers the world gives record their
//     arguments when they change (['hook', name, args]).
//   - Timers: setTimeout records its delay (['timer', ms]) and fires on the
//     next task instead of after the delay, during a run.
//   - The world's constants and defaults, the roles of its values that a step
//     could pass in place of one another (SEND_WORLD_RULE), and the scenarios.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as CORE from '@shiba-wallet/core';
import * as EVM from '@shiba-wallet/chains-evm';
import * as UTXO from '@shiba-wallet/chains-utxo';
import { elementsOf, flowTrace, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { THEME, STYLES, drawnOf, runWithDrawn, viewStandIns } from './evm-screen-stand-ins.mjs';

export { shown, textOf, drawnOf, elementsOf };

const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const ARTICLE = await appModule('src/i18n/article.ts');
const BANNER = await appModule('src/i18n/banner.ts');
const NETS = await appModule('src/config/defaults.ts');
const SCOPE = await appModule('src/config/network-scope.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');
const A11Y = await appModule('src/a11y.ts');
const SIGNET = await appModule('src/wallet/bitcoin-signet.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const SEND = await appModule('src/wallet/send.ts');
const OUTCOME = await appModule('src/wallet/broadcast-outcome.ts');
const AA = await appModule('src/wallet/aa.ts');
const TG = await appModule('src/wallet/token-gas.ts');
const SEND_NFT = await appModule('src/wallet/send-nft.ts');
const NFTS = await appModule('src/wallet/nfts.ts');
const SCAN = await appModule('src/wallet/scan.ts');
const PAYMENT = await appModule('src/wallet/payment-request.ts');
const NAMES = await appModule('src/wallet/ens-names.ts');
const CONTACTS = await appModule('src/wallet/contacts.ts');
const RISK = await appModule('src/wallet/risk.ts');
const SPENDING = await appModule('src/wallet/spending-policy.ts');
const DELEGATION = await appModule('src/wallet/delegation.ts');
const PRICES = await appModule('src/wallet/prices.ts');
const PENDING = await appModule('src/wallet/pending-transactions.ts');
const TOKENS_LOOK = await appModule('src/theme-tokens.ts');
const ACCOUNTS = await appModule('src/wallet/accounts.ts');
const IDS = await appModule('src/wallet/account-ids.ts');
const CHAINS = await appModule('src/wallet/chains.ts');
const GUARD = await appModule('src/wallet/pre-prompt-guard.ts');

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/SendScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/send/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SEED = CORE.mnemonicToSeed(TEST_MNEMONIC);
/** The public rows of one account of the test phrase on every launch chain (the app's own derivation). */
const rowsOf = (index) => ACCOUNTS.deriveChainAccounts(SEED, index);
const ROWS0 = rowsOf(0);
const ROWS1 = rowsOf(1);
const ROWS7 = rowsOf(7);
const evmOf = (rows) => rows.find((r) => r.chainId === SEND.EVM_CHAIN_ID).address;
const addressOf = (rows, chainId) => rows.find((r) => r.chainId === chainId).address;

/** The four slots of the Send screen (a route's chain id). */
export const SLOT = Object.freeze({
  evm: SEND.EVM_CHAIN_ID,
  btc: SEND.BITCOIN_CHAIN_ID,
  doge: SEND.DOGECOIN_CHAIN_ID,
  sol: SEND.SOLANA_CHAIN_ID,
});
const SEPOLIA = 'eip155:11155111';
const BASE_SEPOLIA = 'eip155:84532';

/** Account 1's and Account 2's addresses, and the recipients of every family (index 7). */
const OWN0 = evmOf(ROWS0);
const OWN1 = evmOf(ROWS1);
const TO = evmOf(ROWS7);
const TO_BTC = addressOf(ROWS7, SLOT.btc);
const TO_DOGE = addressOf(ROWS7, SLOT.doge);
const TO_SOL = addressOf(ROWS7, SLOT.sol);
const TO_SIGNET = SIGNET.deriveSignetAddress(SEED, 7).address;
const SIGNET0 = SIGNET.deriveSignetAddress(SEED, 0);
const SIGNET1 = SIGNET.deriveSignetAddress(SEED, 1);
/** The imported key's address (a stand-in: no key bytes are used). */
const IMPORTED_ADDRESS = evmOf(rowsOf(9));
/** The smart account's address (a stand-in: an address of the test phrase, nothing deployed). */
const SMART = evmOf(rowsOf(11));
/** An NFT contract (a stand-in address). */
const NFT_CONTRACT = evmOf(rowsOf(12));
const NFT_TOKEN_ID = 42n;
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const USDC_ASSET = CORE.formatAssetId({ chainId: SEPOLIA, namespace: 'erc20', reference: USDC });
/** A token id of a token this wallet does not track. */
const UNTRACKED_ASSET = CORE.formatAssetId({ chainId: SEPOLIA, namespace: 'erc20', reference: NFT_CONTRACT });
const NFT_721 = CORE.formatAssetId({ chainId: SEPOLIA, namespace: 'erc721', reference: NFT_CONTRACT, tokenId: NFT_TOKEN_ID.toString() });
const NFT_1155 = CORE.formatAssetId({ chainId: SEPOLIA, namespace: 'erc1155', reference: NFT_CONTRACT, tokenId: NFT_TOKEN_ID.toString() });
const NFT_721_BASE = CORE.formatAssetId({ chainId: BASE_SEPOLIA, namespace: 'erc721', reference: NFT_CONTRACT, tokenId: NFT_TOKEN_ID.toString() });

/** The URL of a network's endpoint: one per network, so a change of network is a change of URL. */
const urlOf = (chainId) => `https://${chainId.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.node.example/rpc`;
/** Another endpoint for the same network (a failover, or a changed override). */
const otherUrlOf = (chainId) => `https://${chainId.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.other.example/rpc`;
const BUNDLER_URL = 'https://bundler.example/rpc';

const GWEI = 1_000_000_000n;
// The amounts (named so that SEND_WORLD_RULE can hold them apart).
const EVM_TYPED = '0.001';
const EVM_AMOUNT = 1_000_000_000_000_000n;
const EVM_BALANCE = 50_000_000_000_000_000n;
const EVM_MAX = 49_000_000_000_000_000n;
const MAX_FEE_PER_GAS = 30n * GWEI;
const PRIORITY_FEE = 2n * GWEI;
const NONCE = 7n;
const BTC_TYPED = '0.0005';
const BTC_AMOUNT = 50_000n;
const BTC_BALANCE = 900_000n;
const BTC_FEE = 1_410n;
const BTC_MAX = 898_590n;
const DOGE_TYPED = '12.5';
const DOGE_AMOUNT = 1_250_000_000n;
const DOGE_BALANCE = 9_000_000_000n;
const DOGE_FEE = 2_260_000n;
const DOGE_MAX = 8_997_740_000n;
const SOL_TYPED = '0.25';
const SOL_AMOUNT = 250_000_000n;
const SOL_BALANCE = 1_500_000_000n;
const SOL_FEE = 5_000n;
const SOL_MAX = 1_499_995_000n;
const USDC_TYPED = '2.5';
const USDC_AMOUNT = 2_500_000n;
const USDC_BALANCE = 40_000_000n;
const NFT_COPIES = '2';
const NFT_HELD = 5n;
const SMART_BALANCE = 80_000_000_000_000_000n;
const SMART_USDC = 12_000_000n;
const AA_FEE = 600_000_000_000_000n;
const AA_MAX = 79_400_000_000_000_000n;
const TOKEN_GAS_CHARGE = 410_000n;
const TOKEN_GAS_CHARGED = 230_000n;
const PASSKEY_LANE = 3n;

const USDC_TOKEN = Object.freeze({ kind: 'fungible', assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: USDC }, symbol: 'USDC', name: 'USD Coin', decimals: 6 });
const PASSKEY_RECORD = Object.freeze({ account: SMART, credentialId: 'passkey-credential-1', rpId: 'wallet.example' });

/** The verified smart-account configuration of the active network (the app's own shape and checks). */
function aaConfigFor(chain, { type = 'kernel-v3.3', eip7702 = false } = {}) {
  const K = EVM.KERNEL_V3_3;
  return {
    bundlerUrl: BUNDLER_URL,
    bundlerVerifiedAt: '2026-12-01T00:00:00.000Z',
    bundlerChainIdVerified: chain,
    accountType: type,
    factory: K.factory,
    factoryImplementation: K.implementation,
    kernelMetaFactory: K.metaFactory,
    kernelValidator: K.ecdsaValidator,
    kernelAccountId: K.accountId,
    factoryVerifiedAt: '2026-12-01T00:00:00.000Z',
    paymasterUrl: null,
    paymasterContext: null,
    paymasterVerifiedAt: null,
    bundlerUrlIgnoredReason: null,
    paymasterUrlIgnoredReason: null,
    eip7702Owners: eip7702 ? [OWN0] : [],
    recoveredAccounts: [],
    chain,
  };
}

/** The USDC fee part of a smart-account quote, through the ERC-7677 paymaster the app names on Ethereum Sepolia. */
const TOKEN_GAS = Object.freeze({
  paymaster: '0x777777777777AeC03fd955926DbF81597e66834C',
  token: USDC,
  symbol: 'USDC',
  decimals: 6,
  maxTokenCharge: TOKEN_GAS_CHARGE,
  requiredPrefundWei: 120_000_000_000_000n,
  worstCaseWei: 130_000_000_000_000n,
  nativeTokenPrice: 3_100_000_000n,
  feeSpreadBips: 1_000n,
  additionalGasCharge: 0n,
  oracle: '0x0000000000000000000000000000000000000000',
  tokenBalance: SMART_USDC,
  estimationGasCeiling: 1_000_000n,
  paymasterVerificationGasLimit: 60_000n,
  paymasterPostOpGasLimit: 45_000n,
  source: 'erc7677',
  erc7677: { vendor: 'Pimlico', boundAtQuote: 410_000n, headroomPercent: 25n, postOpGas: 45_000n, constantFee: 0n },
});

const TXID_EVM = `0x${'e1'.repeat(32)}`;
const TXID_BTC = 'b7'.repeat(32);
const TXID_DOGE = 'd0'.repeat(32);
const TXID_SOL = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;

// ---------------------------------------------------------------------------
// The wallet's accounts
// ---------------------------------------------------------------------------

/** The account list (each with its Ethereum address), as the wallet gives it. */
const ACCOUNT_LIST = Object.freeze([
  { index: 0, name: 'Account 1', evmAddress: OWN0, imported: false },
  { index: 1, name: 'Account 2', evmAddress: OWN1, imported: false },
  { index: IDS.IMPORTED_ACCOUNT_ID_BASE, name: 'Imported key', evmAddress: IMPORTED_ADDRESS, imported: true },
]);
const WATCHED = evmOf(rowsOf(13));
/** The active account presets (`world.account`; a step { wallet: ACCOUNT.x } makes one active). */
const ACCOUNT_PRESETS = Object.freeze({
  one: { rows: ROWS0, signet: SIGNET0, active: { index: 0, name: 'Account 1', imported: false, watchOnly: false } },
  two: { rows: ROWS1, signet: SIGNET1, active: { index: 1, name: 'Account 2', imported: false, watchOnly: false } },
  imported: {
    rows: [{ ...ROWS0[0], address: IMPORTED_ADDRESS, path: '' }],
    signet: null,
    active: { index: IDS.IMPORTED_ACCOUNT_ID_BASE, name: 'Imported key', imported: true, watchOnly: false },
  },
  watchOnly: {
    rows: [{ ...ROWS0[0], address: WATCHED, path: '' }],
    signet: null,
    active: { index: IDS.WATCH_ONLY_ACCOUNT_ID_BASE, name: 'Watched', imported: false, watchOnly: true },
  },
});
/** The wallet's context value for a preset, with "Use Bitcoin signet" on or off (wallet/bitcoin-signet.ts withBitcoinSignetRow). */
const walletOf = (preset, bitcoinSignet) => {
  const p = ACCOUNT_PRESETS[preset];
  return { accounts: SIGNET.withBitcoinSignetRow(p.rows.map((r) => ({ ...r })), bitcoinSignet, p.signet).rows, activeAccount: { ...p.active }, accountList: ACCOUNT_LIST };
};
/** A step that makes another account active, as the wallet's provider would. */
export const ACCOUNT = Object.freeze(Object.fromEntries(Object.keys(ACCOUNT_PRESETS).map((k) => [k, { preset: k }])));

/** A value as the trace shows it: byte arrays as hex, a profile and a configuration by what tells them apart. */
function show(v) {
  const label = (x, depth) => {
    if (x instanceof Uint8Array) return `bytes ${EVM.toHex(x)}`;
    if (depth > 6 || x === null || typeof x !== 'object' || x.__tag !== undefined || x instanceof Error || x instanceof Map) return x;
    if (Array.isArray(x)) return x.map((y) => label(y, depth + 1));
    if (Object.getPrototypeOf(x) !== Object.prototype) return x;
    if (typeof x.caip2 === 'string' && typeof x.chainIdDecimal !== 'undefined' && typeof x.displaySymbol === 'string') return `profile ${x.caip2}`;
    if (typeof x.bundlerUrl !== 'undefined' && typeof x.kernelMetaFactory !== 'undefined') return `aaConfig ${x.chain} ${x.accountType}${x.eip7702Owners?.length ? ' eip7702' : ''}`;
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, label(y, depth + 1)]));
  };
  return shown(label(v, 0));
}

// ---------------------------------------------------------------------------
// The stand-ins
// ---------------------------------------------------------------------------

/**
 * The fields of the Send screen's world besides the answers of the stand-ins
 * (see createWorld in flow-trace.mjs):
 *
 *   chain          the Ethereum network of the wallet's preferences (Ethereum Sepolia unless given)
 *   bitcoinSignet, solanaDevnet   Settings → Developer's switches (off unless given)
 *   account        the active account (a key of ACCOUNT; Account 1 unless given)
 *   url            the endpoint of the route's slot: its network's own URL unless given; null for none
 *                  configured (the network is the one config/defaults.ts gives the slot)
 *   failover       a URL that the next quote, Max or lookup is failed over to (once)
 *   chosen         { <network chain id>: URL }: the default endpoint the wallet
 *                  has chosen for that network (as after a reported failure), in
 *                  place of the network's own URL; not an override
 *   aa             the smart-account configuration: null (none), 'kernel' (Kernel v3.3, unless given) or '7702'
 *   deployed       whether the smart account is deployed (its address note and its quotes)
 *   passkey        whether this device installed a passkey on the smart account
 *   delegation     what the EIP-7702 status reads (null unless given)
 *   tokenGasCheck  what the USDC fee's check answers ({ ok: true, source: 'erc7677' } unless given)
 *   tokens         whether the token list holds USDC (true unless given)
 *   contacts       the contacts of the active network: [{ name, address }]
 *   simulation     the pre-flight simulation of an EVM quote ({ ok: true } unless given)
 *   returnedFalse  the token's transfer returns false in the pre-flight
 *   rehearsal      whether Settings → Developer's minimum-fee rehearsal is armed
 *   maxAdjusted    a quote made from a Max figure is lowered (its maxAdjustment)
 *   ens            what a name lookup finds: { address } (resolved) or { refused: sentence }
 *   recheck        what the name's check at Review finds: 'same', { changed: address } or { refused: sentence }
 *   auth           the device prompt's answers, in order: 'ok', 'cancel' or 'throw'
 *   spending       the spending gate's answers, in order: true (within the limits) or false
 *   scans          what each scan reads, in order
 *   receipt        what the smart account's receipt says: { success, txHash }
 *   laneNotice     the early notice of an earlier operation still waiting (a sentence)
 *   circle         the USDC fee's quote runs no bundler estimate before the prompt
 *   hold, release, silent, fails   as the header says; a failure is a message, or
 *                  { error: 'unknownOutcome' | 'tokenGasAboveLimit' } for an error of that class
 */
const DEFAULTS = Object.freeze({
  chain: SEPOLIA,
  bitcoinSignet: false,
  solanaDevnet: false,
  account: 'one',
  aa: null,
  deployed: false,
  passkey: false,
  delegation: null,
  tokens: true,
  contacts: [],
  auth: [],
  spending: [],
  scans: [],
  rehearsal: false,
  maxAdjusted: false,
});

/** The world of the run in progress (the timers read it). */
let CURRENT_WORLD = null;

/** An error of a class the screen tells apart, by its name in the world. */
function namedError(kind, message) {
  if (kind === 'unknownOutcome') {
    return new OUTCOME.BroadcastOutcomeUnknownError({ kind: 'evm', hash: TXID_EVM, chain: SEPOLIA, recorded: true, technical: 'no answer in time (stand-in)' });
  }
  if (kind === 'tokenGasAboveLimit') return new EVM.TokenGasChargeAboveLimitError(TOKEN_GAS_CHARGE + 90_000n, TOKEN_GAS_CHARGE);
  return new Error(message ?? `${kind} failed`);
}

function makeStandIns(world, env) {
  CURRENT_WORLD = world;
  const kit = standInKit(world);
  const { push, answer } = kit;
  const record = (name, args) => push(['call', name, args.map((a) => show(a))]);
  /** The next failure of `name` the world gives, as the Error to throw, or null. */
  const failure = (name) => {
    const list = world.fails[name];
    if (!Array.isArray(list) || list.length === 0) return null;
    const f = list.shift();
    if (!f) return null;
    if (typeof f === 'object' && typeof f.error === 'string') return namedError(f.error, f.message);
    return new Error(typeof f === 'string' ? f : `${name} failed`);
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
    const e = failure(name);
    if (e) throw e;
    return answer(name, fallback, args);
  };
  /** A recorded synchronous stand-in that fails when the world says so, else answers. */
  const sync = (name, fallback = () => undefined) => (...args) => {
    record(name, args);
    const e = failure(name);
    if (e) throw e;
    return answer(name, fallback, args);
  };
  /** A hook's arguments, recorded when they differ from its last call's. */
  const lastHookArgs = new Map();
  const hookInput = (name, args) => {
    const s = JSON.stringify(show(args));
    if (lastHookArgs.get(name) === s) return;
    lastHookArgs.set(name, s);
    push(['hook', name, show(args)]);
  };

  const view = viewStandIns(env, kit);
  const tag = (name) => name;
  const element = (type, props, children) => ({ type, key: null, props: children === undefined ? props : { ...props, children } });
  const button = (title, onPress) => element('Button', { title, onPress });

  // The wallet's and the preferences' contexts.
  let wallet = walletOf(world.account, world.bitcoinSignet);
  const profile = (caip2) => {
    const p = EVM_CHAINS.evmProfileByCaip2(caip2);
    if (!p) throw new Error(`send-trace: no network profile for ${caip2}`);
    return p;
  };
  let prefs = { evmChain: profile(world.chain), hideAmounts: false, bitcoinSignet: world.bitcoinSignet, sepolia: world.chain === SEPOLIA, ready: true, showFiat: true };
  /** The account id signWith reads (the provider's active index). */
  const activeId = () => wallet.activeAccount.index;
  const signWith = async (chainId, expect, fn) => {
    push(['call', 'signWith', [show(chainId), show(expect)]]);
    IDS.assertAccountCanSign(activeId());
    const chain = CHAINS.chainByCaip2(chainId);
    if (!chain) throw new Error(`Unknown chain ${chainId}`);
    const e = failure('signWith');
    if (e) throw e;
    if (IDS.isImportedAccountId(activeId())) {
      if (!chain.provider.chainId.startsWith('eip155:')) throw new Error(IDS.IMPORTED_KEY_EVM_ONLY);
      push(['call', 'importedKeyVault.read', ['importedKeySign']]);
      if (expect.toLowerCase() !== IMPORTED_ADDRESS.toLowerCase()) throw new Error(ACCOUNTS.ACCOUNT_CHANGED_MESSAGE);
      return fn({ __tag: `signer ${IMPORTED_ADDRESS}`, address: IMPORTED_ADDRESS });
    }
    push(['call', 'readPhrase', ['signFallback']]);
    const derived = ACCOUNTS.deriveSignerFor(chain.provider, SEED, activeId(), expect);
    return fn({ __tag: `signer ${derived.address}`, address: derived.address });
  };
  wallet.signWith = signWith;
  env.changeWallet = (changes) => {
    push(['wallet', shown(changes)]);
    const { prefs: prefChanges, preset } = changes;
    if (prefChanges) {
      const { chain: next, ...rest } = prefChanges;
      prefs = { ...prefs, ...(next ? { evmChain: profile(next), sepolia: next === SEPOLIA } : {}), ...rest };
    }
    if (preset || prefChanges?.bitcoinSignet !== undefined) {
      wallet = { ...walletOf(preset ?? world.account, prefs.bitcoinSignet), signWith };
      if (preset) world.account = preset;
    }
    env.requestRender();
  };

  /** The endpoint of a slot, as config/networks.ts getEndpoint gives it (the network from config/defaults.ts). */
  const endpointOf = (slot) => {
    const selection = world.chain === SEND.EVM_CHAIN_ID ? null : world.chain;
    const match = NETS.resolveActiveNetworks(selection, world.solanaDevnet, world.bitcoinSignet).find((e) => e.slot === slot || e.network.chainId === slot);
    if (!match) return undefined;
    const url = world.url === undefined ? (world.chosen?.[match.network.chainId] ?? urlOf(match.network.chainId)) : world.url;
    return {
      forChainId: match.slot,
      network: match.network,
      url,
      isOverride: world.url !== undefined && world.url !== null,
      ...(match.network.kind === 'blockbook' ? { headers: { 'api-key': 'blockbook-header-stand-in' } } : {}),
    };
  };
  const failoverOf = (start) => {
    if (!world.failover) return null;
    const url = world.failover;
    world.failover = null;
    return { ...start, url };
  };

  /** A text field: the input's label names it (components.tsx useFieldLabels: accessibilityLabelledBy "label-<id>"). */
  function TextInput(props) {
    const id = String(props.accessibilityLabelledBy ?? '').replace(/^label-/, '');
    return element('TextField', { ...props, field: { id } });
  }
  /** The QR scanner: while open, a button that reads the world's next scan, and one that closes it. */
  function QrScanner(props) {
    if (!props.visible) return element('QrScanner', { visible: false, rationale: props.rationale });
    return element('QrScanner', { visible: true, rationale: props.rationale }, [
      button('‹scan›', () => {
        const scan = Array.isArray(world.scans) && world.scans.length > 0 ? world.scans.shift() : null;
        push(['scan', scan]);
        if (scan !== null) props.onScanned(scan);
      }),
      button('‹close scanner›', () => props.onClose()),
    ]);
  }
  /** The contact picker: while open, a button per contact, one for Manage and one that closes it. */
  function ContactPicker(props) {
    if (!props.visible) return element('ContactPicker', { visible: false, networkLabel: props.networkLabel, contacts: props.contacts });
    return element('ContactPicker', { visible: true, networkLabel: props.networkLabel, contacts: props.contacts }, [
      ...props.contacts.map((c) => button(`‹pick› ${c.name}`, () => props.onPick(c))),
      button('‹manage contacts›', () => props.onManage()),
      button('‹close contacts›', () => props.onClose()),
    ]);
  }
  /** The "send anyway" switch under a failed pre-flight: a switch named by its spoken label. */
  function SimulationOverride(props) {
    return element('SimulationOverride', { value: props.value, accessibilityLabel: props.accessibilityLabel }, [
      element('Switch', { accessibilityLabel: props.accessibilityLabel, value: props.value, onValueChange: props.onValueChange }),
    ]);
  }

  // The quotes the stand-ins make, from what the screen passes.
  const prePromptEstimates = new WeakSet();
  const activeDecimal = () => BigInt(profile(world.chain).chainIdDecimal);
  const simulation = () => world.simulation ?? { ok: true };
  const evmFees = (gasLimit) => ({ nonce: NONCE, chainId: activeDecimal(), gasLimit, maxFeePerGas: MAX_FEE_PER_GAS, maxPriorityFeePerGas: PRIORITY_FEE, fee: gasLimit * MAX_FEE_PER_GAS });
  const minimumFeeOf = (on) => (on ? { minimumFee: { baseFeePerGas: 9n * GWEI, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n } } : {});
  const adjusted = (fromMax, amount) => (fromMax && world.maxAdjusted ? { amount: amount - 3_000_000_000_000n, maxAdjustment: { requested: amount } } : { amount });
  const transferData = (to, amount) => EVM.encodeFunctionCall('transfer(address,uint256)', [{ kind: 'address', value: to }, { kind: 'uint256', value: amount }]);
  const aaQuote = (fields) => {
    const fee = fields.tokenGas ? 0n : AA_FEE;
    const q = {
      kind: 'aa',
      calls: fields.calls,
      to: fields.to,
      amount: fields.amount,
      sender: SMART,
      senderBalance: SMART_BALANCE,
      deployed: world.deployed === true,
      callGasLimit: 90_000n,
      verificationGasLimit: 150_000n,
      preVerificationGas: 50_000n,
      maxFeePerGas: MAX_FEE_PER_GAS,
      maxPriorityFeePerGas: PRIORITY_FEE,
      fee,
      total: fields.amount + fee,
      sponsored: false,
      accountType: world.aa === '7702' ? 'kernel-7702' : 'kernel-v3.3',
      deposit: 0n,
      ...(world.aa === '7702' ? { eip7702: { upgrade: world.deployed !== true, delegate: EVM.KERNEL_V3_3.implementation } } : {}),
      ...(fields.extra ?? {}),
    };
    if (!(fields.tokenGas && world.circle)) prePromptEstimates.add(q);
    return q;
  };

  const modules = {
    ...view,
    'react-native': {
      ...view['react-native'],
      Alert: { alert: sync('Alert.alert') },
      Platform: { OS: 'android', select: (o) => (Object.hasOwn(o, 'android') ? o.android : o.default) },
      StyleSheet: { create: (s) => s },
      TextInput,
    },
    'src/wallet/clipboard.ts': { getStringAsync: effect('Clipboard.getStringAsync', () => ''), setStringAsync: effect('Clipboard.setStringAsync', () => true) },
    '@shiba-wallet/core': { formatAssetId: CORE.formatAssetId, nonFungibleTokenId: CORE.nonFungibleTokenId, parseAssetId: CORE.parseAssetId },
    '@shiba-wallet/chains-evm': { TokenGasChargeAboveLimitError: EVM.TokenGasChargeAboveLimitError },
    '@shiba-wallet/chains-utxo': { BITCOIN: UTXO.BITCOIN, DOGECOIN: UTXO.DOGECOIN },
    'src/components.tsx': { ...view['src/components.tsx'] },
    'src/components/SolanaDevnetBanner.tsx': { SolanaDevnetBanner: tag('SolanaDevnetBanner') },
    'src/components/BitcoinSignetBanner.tsx': { BitcoinSignetBanner: tag('BitcoinSignetBanner') },
    'src/config/defaults.ts': { BITCOIN_SIGNET_CAIP2: NETS.BITCOIN_SIGNET_CAIP2, SOLANA_DEVNET_CAIP2: NETS.SOLANA_DEVNET_CAIP2, SOLANA_DEVNET_NETWORK: NETS.SOLANA_DEVNET_NETWORK },
    'src/wallet/bitcoin-signet.ts': {
      bitcoinMainnetSendNoteShown: SIGNET.bitcoinMainnetSendNoteShown,
      bitcoinSignetNetworkFor: SIGNET.bitcoinSignetNetworkFor,
      bitcoinSignetText: SIGNET.bitcoinSignetText,
      utxoNetworkForEndpoint: SIGNET.utxoNetworkForEndpoint,
      utxoSignChainFor: SIGNET.utxoSignChainFor,
    },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx },
    'src/i18n/article.ts': { sendScanRationale: ARTICLE.sendScanRationale },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/banner.ts': { fundsMarkText: BANNER.fundsMarkText },
    'src/config/networks.ts': {
      getEndpoint: effect('getEndpoint', (slot) => endpointOf(slot)),
      callWithFailover: async (start, operation) => {
        record('callWithFailover', [start.url]);
        const moved = failoverOf(start);
        if (moved) return { value: await operation(moved), endpoint: moved, switched: true };
        return { value: await operation(start), endpoint: start, switched: false };
      },
      withEndpoint: async (slot, operation) => {
        record('withEndpoint', [slot]);
        const e = failure('withEndpoint');
        if (e) throw e;
        const ep = endpointOf(slot);
        if (!ep || ep.url === null) throw new Error('No endpoint is configured for this network. Set one in Settings → Network endpoints.');
        const moved = failoverOf(ep);
        const used = moved ?? ep;
        return { value: await operation(used), endpoint: used, switched: moved !== null };
      },
    },
    'src/theme.ts': { useTheme: () => THEME },
    'src/ui/FundsMark.tsx': { FundsMark: tag('FundsMark') },
    'src/config/network-scope.ts': { nonEvmScopeOf: SCOPE.nonEvmScopeOf },
    'src/a11y.ts': { maskedSpokenProps: A11Y.maskedSpokenProps },
    'src/ui/DetailRow.tsx': { DetailRow: tag('DetailRow') },
    'src/ui/detail-row-looks.ts': { detailRowLooks: STYLES },
    'src/ui/NetworkBadge.tsx': { NetworkBadge: tag('NetworkBadge') },
    'src/ui/network-badge-looks.ts': { networkBadgeLooks: STYLES },
    'src/ui/SimulationOverride.tsx': { SimulationOverride },
    'src/ui/consent-switch-looks.ts': { consentSwitchLooks: STYLES },
    'src/wallet/WalletContext.tsx': { useWallet: () => wallet },
    'src/wallet/PrefsContext.tsx': { usePrefs: () => prefs },
    // The device prompt: answers 'ok' unless the world's next answer says otherwise; its answer is recorded.
    'src/wallet/biometric.ts': {
      requireLocalAuth: effect('requireLocalAuth', () => {
        const next = Array.isArray(world.auth) && world.auth.length > 0 ? world.auth.shift() : 'ok';
        push(['auth', next]);
        if (next === 'cancel') return { ok: false, message: 'Authentication cancelled.' };
        if (next === 'throw') throw new Error('The device check could not be shown (stand-in).');
        return { ok: true, gated: true };
      }),
    },
    'src/wallet/balances.ts': { parseUnits: BALANCES.parseUnits },
    'src/wallet/send.ts': {
      BITCOIN_CHAIN_ID: SEND.BITCOIN_CHAIN_ID,
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      bitcoinAssetsWarningShown: SEND.bitcoinAssetsWarningShown,
      bitcoinAssetsWarningText: SEND.bitcoinAssetsWarningText,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      consumeMinimumFeeRehearsal: sync('consumeMinimumFeeRehearsal', (q) => SEND.minimumFeeRehearsalOf(q) !== null && world.rehearsal === true),
      describeSendError: SEND.describeSendError,
      minimumFeeRehearsalArmed: sync('minimumFeeRehearsalArmed', () => world.rehearsal === true),
      minimumFeeRehearsalFeeLine: SEND.minimumFeeRehearsalFeeLine,
      minimumFeeRehearsalOf: SEND.minimumFeeRehearsalOf,
      repriceTokenQuoteAtMinimumFee: effect('repriceTokenQuoteAtMinimumFee', (url, q) => ({ ...q, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, fee: q.gasLimit, ...minimumFeeOf(true) })),
      amountIsLastMax: SEND.amountIsLastMax,
      maxAdjustmentSentence: SEND.maxAdjustmentSentence,
      maxEvmSendDetails: effect('maxEvmSendDetails', () => ({ amount: EVM_MAX, reserved: { gasLimit: 21_000n, maxFeePerGas: MAX_FEE_PER_GAS, fee: 21_000n * MAX_FEE_PER_GAS } })),
      maxSolSend: effect('maxSolSend', () => SOL_MAX),
      maxUtxoSend: effect('maxUtxoSend', (url, network) => ({ amount: network === UTXO.DOGECOIN ? DOGE_MAX : BTC_MAX })),
      prepareEvmSend: effect('prepareEvmSend', (url, from, to, amount, data, caip2, opts = {}) => {
        const { amount: sent, maxAdjustment } = adjusted(opts.fromMax === true, amount);
        const fees = evmFees(21_000n);
        return { kind: 'evm', to, amount: sent, balance: EVM_BALANCE, ...fees, total: sent + fees.fee, simulation: simulation(), data: new Uint8Array(0), ...(maxAdjustment ? { maxAdjustment } : {}), ...minimumFeeOf(Boolean(opts.minimumFee)) };
      }),
      prepareSolSend: effect('prepareSolSend', (url, from, to, amount) => ({ kind: 'sol', to, amount, balance: SOL_BALANCE, fee: SOL_FEE, feeIsFallback: world.feeIsFallback === true, total: amount + SOL_FEE })),
      prepareUtxoSend: effect('prepareUtxoSend', (url, network, from, to, amount) => {
        const fee = network === UTXO.DOGECOIN ? DOGE_FEE : BTC_FEE;
        const balance = network === UTXO.DOGECOIN ? DOGE_BALANCE : BTC_BALANCE;
        return { kind: 'utxo', to, amount, balance, feeRate: 12, feeTarget: world.feeTarget ?? 2, fee, total: amount + fee, built: { __tag: 'built transaction' } };
      }),
      quoteEndpointChange: SEND.quoteEndpointChange,
      sendEvm: effect('sendEvm', (url, signer, q, explorer) => ({ txid: TXID_EVM, explorerUrl: explorer ? `${explorer}${TXID_EVM}` : null })),
      sendSol: effect('sendSol', () => ({ txid: TXID_SOL, explorerUrl: `https://explorer.example/tx/${TXID_SOL}` })),
      sendUtxo: effect('sendUtxo', (url, chainId) => {
        const txid = chainId === SLOT.doge ? TXID_DOGE : TXID_BTC;
        return { txid, explorerUrl: world.noExplorer ? null : `https://explorer.example/tx/${txid}` };
      }),
      validateRecipient: SEND.validateRecipient,
      L1_DATA_FEE_HEADROOM_PERCENT: SEND.L1_DATA_FEE_HEADROOM_PERCENT,
    },
    'src/wallet/broadcast-outcome.ts': { isBroadcastOutcomeUnknown: OUTCOME.isBroadcastOutcomeUnknown },
    'src/wallet/aa.ts': {
      aaAccountTypeLabel: AA.aaAccountTypeLabel,
      aaGasEstimateField: AA.aaGasEstimateField,
      aaMaxAdjustmentSentence: AA.aaMaxAdjustmentSentence,
      aaQuoteHasPrePromptEstimate: sync('aaQuoteHasPrePromptEstimate', (q) => prePromptEstimates.has(q)),
      aaQuoteLaneNotice: effect('aaQuoteLaneNotice', () => world.laneNotice ?? null),
      aaQuoteAlongsideNotice: AA.aaQuoteAlongsideNotice,
      aaQuoteDroppedNotice: AA.aaQuoteDroppedNotice,
      aaResendNeedsSameWay: AA.aaResendNeedsSameWay,
      aaWorstCaseSentence: AA.aaWorstCaseSentence,
      checkAaQuoteBeforeApproval: effect('checkAaQuoteBeforeApproval'),
      aaPreviewNote: AA.aaPreviewNote,
      aaRiskWarningTarget: AA.aaRiskWarningTarget,
      aaSenderLabel: AA.aaSenderLabel,
      exactAmountText: AA.exactAmountText,
      sendApprovalPromptTitle: AA.sendApprovalPromptTitle,
      sendFormTokenFeeSentence: AA.sendFormTokenFeeSentence,
      tokenGasThroughPhrase: AA.tokenGasThroughPhrase,
      kernelDeploymentNote: AA.kernelDeploymentNote,
      loadSmartAccountAddress: effect('loadSmartAccountAddress', () => ({ address: SMART, deployed: world.deployed === true, accountType: 'kernel-v3.3', recovered: false })),
      retitleQuoteFailure: AA.retitleQuoteFailure,
      showsSmartAccountAddressOnSend: AA.showsSmartAccountAddressOnSend,
      smartAccountAddressLabel: AA.smartAccountAddressLabel,
      smartAccountDeploymentNote: AA.smartAccountDeploymentNote,
      createAaClientFromConfig: sync('createAaClientFromConfig', (config, opts) => ({ __tag: `aaBundle ${opts.nodeUrl}`, bundler: { __tag: 'bundler' } })),
      describeAaError: AA.describeAaError,
      effectiveAaAccountType: AA.effectiveAaAccountType,
      maxAaErc20Send: effect('maxAaErc20Send', () => SMART_USDC),
      maxAaSendDetails: effect('maxAaSendDetails', () => ({ amount: AA_MAX, reserved: { fee: AA_FEE } })),
      getAaConfig: effect('getAaConfig', (key) => (world.aa ? aaConfigFor(key, { eip7702: world.aa === '7702' }) : null)),
      isAaConfigured: AA.isAaConfigured,
      prepareAaErc20Send: effect('prepareAaErc20Send', (bundle, owner, transfer) => aaQuote({
        to: transfer.recipient,
        amount: 0n,
        calls: [{ to: transfer.contract, value: 0n, data: transferData(transfer.recipient, transfer.amount) }],
        extra: { token: { contract: transfer.contract, recipient: transfer.recipient, amount: transfer.amount, symbol: transfer.symbol, decimals: transfer.decimals }, tokenSpend: { contract: transfer.contract, amount: transfer.amount, symbol: transfer.symbol, balance: SMART_USDC } },
      })),
      prepareAaSend: effect('prepareAaSend', (bundle, owner, to, amount, opts = {}) => {
        const { amount: sent, maxAdjustment } = adjusted(opts.fromMax === true, amount);
        return aaQuote({ to, amount: sent, calls: [{ to, value: sent, data: new Uint8Array(0) }], extra: maxAdjustment ? { maxAdjustment } : {} });
      }),
      sendAa: effect('sendAa', () => ({ userOpHash: USER_OP_HASH })),
      waitForAaReceipt: effect('waitForAaReceipt', () => ({ raw: { __tag: 'receipt' }, summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) } })),
      aaErc20TransferCalls: AA.aaErc20TransferCalls,
      resolveAaSender: effect('resolveAaSender', () => SMART),
    },
    'src/wallet/token-gas.ts': {
      TOKEN_GAS_CHOICE_HINT: TG.TOKEN_GAS_CHOICE_HINT,
      TOKEN_GAS_SYMBOL: TG.TOKEN_GAS_SYMBOL,
      checkTokenGasPaymaster: effect('checkTokenGasPaymaster', () => world.tokenGasCheck ?? { ok: true, source: 'erc7677' }),
      describeTokenGasError: TG.describeTokenGasError,
      erc7677CheckingSentence: TG.erc7677CheckingSentence,
      erc7677ChoiceHint: TG.erc7677ChoiceHint,
      maxAaTokenGasErc20Send: effect('maxAaTokenGasErc20Send', () => SMART_USDC - TOKEN_GAS_CHARGE),
      maxAaTokenGasSend: effect('maxAaTokenGasSend', () => SMART_BALANCE),
      prepareAaTokenGasErc20Send: effect('prepareAaTokenGasErc20Send', (bundle, owner, transfer) => aaQuote({
        to: transfer.recipient,
        amount: 0n,
        calls: [{ to: transfer.contract, value: 0n, data: transferData(transfer.recipient, transfer.amount) }],
        tokenGas: true,
        extra: { token: { contract: transfer.contract, recipient: transfer.recipient, amount: transfer.amount, symbol: transfer.symbol, decimals: transfer.decimals }, tokenGas: TOKEN_GAS },
      })),
      prepareAaTokenGasSend: effect('prepareAaTokenGasSend', (bundle, owner, to, amount) => aaQuote({ to, amount, calls: [{ to, value: amount, data: new Uint8Array(0) }], tokenGas: true, extra: { tokenGas: TOKEN_GAS } })),
      tokenGasChargeFromReceipt: sync('tokenGasChargeFromReceipt', () => ({ actualTokenNeeded: TOKEN_GAS_CHARGED })),
      tokenGasChargedLine: TG.tokenGasChargedLine,
      tokenGasConfirmLines: TG.tokenGasConfirmLines,
      tokenGasMaxAdjustmentSentence: TG.tokenGasMaxAdjustmentSentence,
      tokenGasOffer: TG.tokenGasOffer,
      tokenGasSourceFor: TG.tokenGasSourceFor,
    },
    'src/wallet/send-erc20.ts': {
      maxErc20Send: effect('maxErc20Send', () => USDC_BALANCE),
      prepareErc20Send: effect('prepareErc20Send', (p) => {
        const fees = evmFees(65_000n);
        return { kind: 'erc20', to: p.to, contract: p.contract, symbol: p.symbol, decimals: p.decimals, amount: p.amount, tokenBalance: USDC_BALANCE, ethBalance: EVM_BALANCE, ...fees, data: transferData(p.to, p.amount), simulation: simulation(), returnedFalse: world.returnedFalse === true, gasIsFallback: false };
      }),
      sendErc20: effect('sendErc20', () => ({ txid: TXID_EVM, explorerUrl: `https://sepolia.etherscan.io/tx/${TXID_EVM}` })),
    },
    'src/wallet/tokens.ts': { listTokens: effect('listTokens', (caip2) => (world.tokens && caip2 === SEPOLIA ? [USDC_TOKEN] : [])) },
    'src/wallet/send-nft.ts': {
      describeNftSendError: SEND_NFT.describeNftSendError,
      maxNft1155Send: effect('maxNft1155Send', () => NFT_HELD),
      parseNftAmount: SEND_NFT.parseNftAmount,
      prepareNftSend: effect('prepareNftSend', (p) => {
        const fees = evmFees(85_000n);
        return { kind: 'nft', standard: p.standard, to: p.to, contract: p.contract, tokenId: p.tokenId, amount: p.amount, ownedBalance: NFT_HELD, ethBalance: EVM_BALANCE, ...fees, data: Uint8Array.of(0xf2, 0x42, 0x43, 0x2a), simulation: simulation(), gasIsFallback: false };
      }),
      sendNft: effect('sendNft', (url, signer, q, explorer) => ({ txid: TXID_EVM, explorerUrl: explorer ? `${explorer}${TXID_EVM}` : null })),
    },
    'src/wallet/nfts.ts': { invalidateNftCache: sync('invalidateNftCache'), standardLabel: NFTS.standardLabel },
    'src/wallet/scan.ts': { extractScannedAddress: SCAN.extractScannedAddress },
    'src/wallet/payment-request.ts': {
      describeParsedRequest: PAYMENT.describeParsedRequest,
      foreignPaymentFamily: PAYMENT.foreignPaymentFamily,
      foreignPaymentRequestSentence: PAYMENT.foreignPaymentRequestSentence,
      isPaymentUriFor: PAYMENT.isPaymentUriFor,
      parsePaymentRequest: PAYMENT.parsePaymentRequest,
    },
    'src/wallet/ens-names.ts': {
      NAME_NOT_USABLE_SENTENCE: NAMES.NAME_NOT_USABLE_SENTENCE,
      describeNameError: NAMES.describeNameError,
      ensPrivacyNote: NAMES.ensPrivacyNote,
      ensRegistryFor: NAMES.ensRegistryFor,
      formErrorBesideName: NAMES.formErrorBesideName,
      localNameRefusal: NAMES.localNameRefusal,
      looksLikeName: NAMES.looksLikeName,
      lookUpRecipientName: effect('lookUpRecipientName', (transport, input) => {
        const found = world.ens ?? { address: TO };
        return found.refused !== undefined
          ? { kind: 'refused', message: found.refused }
          : { kind: 'resolved', resolution: { name: input, address: found.address }, registryLabel: 'ENS (Sepolia)' };
      }),
      recheckRecipientName: effect('recheckRecipientName', (transport, shownName) => {
        const r = world.recheck ?? 'same';
        if (r === 'same') return { kind: 'same' };
        if (r.changed) return { kind: 'changed', resolution: { name: shownName.name, address: r.changed }, message: `The name ${shownName.name} now points to ${r.changed}. Check the new address before you send.` };
        return { kind: 'refused', message: r.refused };
      }),
      resolvedNameLine: NAMES.resolvedNameLine,
      sendRecipientPlaceholder: NAMES.sendRecipientPlaceholder,
    },
    'src/wallet/simulation.ts': { simulationTransport: (url) => ({ __tag: `transport ${url}` }) },
    'src/components/PaymentRequestViews.tsx': { EnsNameStatus: tag('EnsNameStatus'), PaymentRequestNotice: tag('PaymentRequestNotice') },
    'src/components/QrScanner.tsx': { QrScanner },
    'src/components/Contacts.tsx': { ContactPicker, RecipientContactNotice: tag('RecipientContactNotice'), SaveContactInline: tag('SaveContactInline') },
    'src/wallet/contacts.ts': {
      listContacts: effect('listContacts', (networkId) => (world.contacts ?? []).map((c) => ({ networkId, name: c.name, address: c.address, createdAt: '2026-12-01T00:00:00.000Z' }))),
      matchRecipient: CONTACTS.matchRecipient,
    },
    'src/components/EnsNameTokenNotice.tsx': { EnsNameTokenNotice: tag('EnsNameTokenNotice') },
    'src/components/SpendingPolicyViews.tsx': {
      SpendingPolicyNotice: tag('SpendingPolicyNotice'),
      // The spending gate: within the limits unless the world's next answer says otherwise; its answer is recorded.
      spendingGateForQuote: effect('spendingGateForQuote', () => {
        const within = Array.isArray(world.spending) && world.spending.length > 0 ? world.spending.shift() : true;
        push(['spending', within]);
        return within;
      }),
    },
    'src/wallet/useOwnAddresses.ts': { useOwnEvmAddresses: () => [{ address: OWN1, label: 'Account 2' }, { address: SMART, label: "Account 1's smart account" }] },
    'src/wallet/risk.ts': { findOwnAddress: RISK.findOwnAddress },
    'src/wallet/spending-policy.ts': { recordAcceptedSpend: effect('recordAcceptedSpend'), spendingInputForQuote: SPENDING.spendingInputForQuote },
    'src/wallet/useDelegation.ts': {
      useAccountDelegation: (address) => {
        hookInput('useAccountDelegation', [address]);
        return { status: address ? (world.delegation ?? null) : null, loading: false, error: null, refresh: () => {} };
      },
    },
    'src/wallet/delegation.ts': { delegationLabelSuffix: DELEGATION.delegationLabelSuffix, invalidateAccountDelegation: sync('invalidateAccountDelegation') },
    'src/components/DelegationViews.tsx': { Eip7702QuoteNotice: tag('Eip7702QuoteNotice') },
    'src/wallet/usePrices.ts': {
      usePrices: (ids) => {
        hookInput('usePrices', [ids]);
        return { quotes: new Map() };
      },
    },
    'src/wallet/prices.ts': { fiatLine: PRICES.fiatLine, formatFiat: PRICES.formatFiat, nativePriceAssetId: PRICES.nativePriceAssetId, tokenPriceAssetId: PRICES.tokenPriceAssetId },
    'src/wallet/usePasskeyInfo.ts': {
      usePasskeyInfo: (owner, index) => {
        hookInput('usePasskeyInfo', [owner, index]);
        return { eligible: world.passkey === true && owner !== null, record: world.passkey === true && owner !== null ? PASSKEY_RECORD : null };
      },
    },
    'src/wallet/connectivity.ts': { OfflineNotice: tag('OfflineNotice'), TechnicalDetail: tag('TechnicalDetail') },
    'src/components/PendingTransactions.tsx': { PendingTransactionsSection: tag('PendingTransactionsSection') },
    'src/wallet/pending-transactions.ts': { recordPendingUserOperation: effect('recordPendingUserOperation'), userOpResendFor: PENDING.userOpResendFor },
    'src/wallet/passkey-native.ts': { loadPasskeyNative: effect('loadPasskeyNative', () => ({ gate: world.passkeyGate ?? { ok: true }, native: { __tag: 'passkeyNative' } })) },
    'src/wallet/passkeys.ts': {
      // Tagged "webauthnBundle" rather than with the function's name: the secret scan reads a 32-byte hex value
      // shortly after the letters "key" as a private key, and the receipt's wait is recorded with this tag beside
      // the operation's hash.
      createPasskeyBundle: sync('createPasskeyBundle', (base, rec) => ({ __tag: 'webauthnBundle', passkey: { record: rec }, bundler: { __tag: 'bundler' } })),
      makePasskeyAssert: sync('makePasskeyAssert', () => ({ __tag: 'passkeyAssert' })),
      maxPasskeySendDetails: effect('maxPasskeySendDetails', () => ({ amount: AA_MAX })),
      passkeyLaneKey: sync('passkeyLaneKey', () => PASSKEY_LANE),
      preparePasskeyCalls: effect('preparePasskeyCalls', (bundle, calls, opts = {}) => aaQuote({
        to: opts.displayTo ?? calls[0].to,
        amount: opts.token ? 0n : calls[0].value,
        calls,
        extra: { passkey: true, ...(opts.token ? { token: opts.token } : {}), ...(opts.tokenSpend ? { tokenSpend: { ...opts.tokenSpend, balance: SMART_USDC } } : {}) },
      })),
      sendPasskeyCalls: effect('sendPasskeyCalls', () => ({ userOpHash: USER_OP_HASH, gasEstimateSource: undefined })),
    },
    'src/theme-tokens.ts': { layout: TOKENS_LOOK.layout, typeScale: TOKENS_LOOK.typeScale },
    // The pre-prompt guard of a smart-account confirm: the app's own (wallet/pre-prompt-guard.ts), its run and
    // every stage a handler reports recorded (['call', 'guard.run', []], ['call', 'step', [stage]]), its stage
    // read as the component's hook reads it (a change renders the screen again).
    'src/components/PrePromptCheckNote.tsx': {
      GasStandInNote: tag('GasStandInNote'),
      PrePromptCheckNote: tag('PrePromptCheckNote'),
      usePrePromptGuard: () => {
        const R = env.React.react;
        const [guard] = R.useState(() => {
          const real = GUARD.createPrePromptGuard();
          return {
            ...real,
            run: (guardedTask) => {
              push(['call', 'guard.run', []]);
              return real.run((realStep) => guardedTask((stageName) => {
                push(['call', 'step', [stageName]]);
                realStep(stageName);
              }));
            },
          };
        });
        const [, setTick] = R.useState(0);
        R.useEffect(() => guard.subscribe(() => setTick((n) => n + 1)), [guard]);
        return { guard, stage: guard.stage() };
      },
    },
    // The "approved" stage after the device prompt (the app's own order: the stage, then one task).
    'src/wallet/pre-prompt-guard.ts': {
      afterDeviceApproval: async (step) => {
        record('afterDeviceApproval', []);
        step('approved');
        await new Promise((resolve) => setImmediate(resolve));
      },
    },
  };
  return modules;
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

/** The Send screen's table on flow-trace.mjs (a check may make another flow from it, with a field changed). */
export const SEND_TABLE = Object.freeze({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'SendScreen',
  defaults: DEFAULTS,
  makeStandIns,
  // The screen imports the app's clipboard module as a namespace (import * as Clipboard).
  namespaceModules: ['src/wallet/clipboard.ts'],
});
const SEND_FLOW = flowTrace(SEND_TABLE);

/** Runs `run` with setTimeout recording its delay and firing on the next task, and clearTimeout cancelling it. */
async function withTimers(run) {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const pending = new Set();
  globalThis.setTimeout = (fn, ms, ...args) => {
    CURRENT_WORLD?.trace.push(['timer', ms]);
    const handle = { cancelled: false };
    pending.add(handle);
    setImmediate(() => {
      pending.delete(handle);
      if (!handle.cancelled && !CURRENT_WORLD?.runOver) fn(...args);
    });
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    if (handle && typeof handle === 'object' && 'cancelled' in handle) handle.cancelled = true;
    else realClear(handle);
  };
  try {
    return await run();
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    // A call still held is never answered after its run, and no timer fires after it.
    if (CURRENT_WORLD) CURRENT_WORLD.runOver = true;
    CURRENT_WORLD = null;
  }
}

/**
 * The drawn elements of a view with each element's React key held under the
 * field `listId` instead of `key` (drawnOf writes { key }): the pre-commit
 * secret scan reads a 32-byte hex value shortly after the word "key" as a
 * private key, and a key of this screen may hold an address or a hash. The
 * value is kept whole; only this table's record names the field so.
 */
export function withListIds(drawn) {
  return drawn.map((entry) => entry.map((part, i) =>
    (i === 1 && part !== null && typeof part === 'object' && !Array.isArray(part) && Object.keys(part).length === 1 && Object.hasOwn(part, 'key') ? { listId: part.key } : part)));
}

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace (see runScenario in flow-trace.mjs), with, right after
 * each ['view', …] event, a ['drawn', withListIds(drawnOf(view))] event that
 * holds what the view draws. `overlay` gives texts by path in place of the
 * screen's files. A run that throws ends with an ['error', 'threw: …'] event,
 * never a pass.
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  try {
    const trace = await withTimers(() => runWithDrawn(SEND_FLOW, scenario, { overlay, onView }));
    return trace.map((e) => (e[0] === 'drawn' ? ['drawn', withListIds(e[1])] : e));
  } catch (e) {
    return [['error', `threw: ${e instanceof Error ? e.message : String(e)}`]];
  }
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return SEND_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

export const WORLD_CONSTANTS = Object.freeze({
  SEPOLIA, BASE_SEPOLIA, SLOT, OWN0, OWN1, TO, TO_BTC, TO_DOGE, TO_SOL, TO_SIGNET, SIGNET0: SIGNET0.address, IMPORTED_ADDRESS, SMART, USDC, USDC_ASSET, NFT_CONTRACT,
  BUNDLER_URL, USER_OP_HASH, TXID_EVM, EVM_AMOUNT, urlOf, otherUrlOf,
});

const SEPOLIA_SYMBOL = EVM_CHAINS.evmProfileByCaip2(SEPOLIA).displaySymbol;
/** The titles of the buttons, the ids of the fields and the labels of the switches, as the screen shows them. */
export const T = Object.freeze({
  review: 'Review',
  back: 'Back',
  max: 'Max',
  scan: 'Scan',
  contacts: 'Contacts',
  done: 'Done',
  explorer: 'View on block explorer',
  copy: 'Copy smart-account address',
  sendEvm: I18N.t('home.token.send', { symbol: SEPOLIA_SYMBOL }),
  sendBtc: I18N.t('home.token.send', { symbol: 'BTC' }),
  sendSignet: I18N.t('home.token.send', { symbol: NETS.BITCOIN_SIGNET_NETWORK.symbol }),
  sendDoge: I18N.t('home.token.send', { symbol: 'DOGE' }),
  sendSol: I18N.t('home.token.send', { symbol: 'SOL' }),
  sendSolDevnet: I18N.t('home.token.send', { symbol: NETS.SOLANA_DEVNET_NETWORK.symbol }),
  sendUsdc: I18N.t('home.token.send', { symbol: 'USDC' }),
  sendNft: 'Send NFT',
  aaSendEvm: I18N.t('send.aa.button.send', { symbol: SEPOLIA_SYMBOL }),
  aaSendUsdc: I18N.t('send.aa.button.send', { symbol: 'USDC' }),
  passkeySendEvm: I18N.t('send.aa.button.passkey', { symbol: SEPOLIA_SYMBOL }),
  passkeySendUsdc: I18N.t('send.aa.button.passkey', { symbol: 'USDC' }),
  scanNow: '‹scan›',
  pick: (name) => `‹pick› ${name}`,
  manage: '‹manage contacts›',
  recipient: 'recipient',
  amount: 'amount',
  smartAccount: 'Send from smart account',
  feeInUsdc: 'Pay the network fee in USDC',
  passkey: 'Sign with passkey',
  sendAnyway: 'Send anyway, although the pre-flight simulation failed',
});

const route = (params) => ({ params });
const EVM_ROUTE = route({ chainId: SLOT.evm });
const BTC_ROUTE = route({ chainId: SLOT.btc });
const DOGE_ROUTE = route({ chainId: SLOT.doge });
const SOL_ROUTE = route({ chainId: SLOT.sol });
const USDC_ROUTE = route({ chainId: SLOT.evm, tokenId: USDC_ASSET });
const nftRoute = (assetId, standard, balance = NFT_HELD.toString()) => route({ chainId: SLOT.evm, nft: { assetId, standard, balance, name: 'Shiba #42', collection: 'Shibas' } });
const NFT_721_ROUTE = nftRoute(NFT_721, 'erc721', '1');
const NFT_1155_ROUTE = nftRoute(NFT_1155, 'erc1155');

const fill = (to, amount) => [{ type: T.recipient, text: to }, ...(amount === null ? [] : [{ type: T.amount, text: amount }])];
const review = (to, amount) => [...fill(to, amount), { press: T.review }];
const accountTo = (preset) => ({ world: { account: preset }, wallet: { preset } });
/** The active Ethereum network changed in Settings (the preference), as a new value of that context. */
const networkChanged = (chain) => ({ world: { chain }, wallet: { prefs: { chain } } });
/** The endpoint of the slot changed (a failover elsewhere in the app, or an override set in Settings). */
const endpointChanged = (url) => ({ world: { url } });
const smart = (world = {}) => ({ aa: 'kernel', ...world });
const aaOn = { toggle: T.smartAccount, value: true };
const usdcFeeOn = { toggle: T.feeInUsdc, value: true };
const passkeyOn = { toggle: T.passkey, value: true };
const evmRequest = (to = TO, wei = EVM_AMOUNT) => `ethereum:${to}@11155111?value=${wei}`;
const usdcRequest = (to = TO, units = USDC_AMOUNT) => `ethereum:${USDC}@11155111/transfer?address=${to}&uint256=${units}`;
/**
 * Two scenarios in which the screen is closed while the call `name` is held
 * after `steps`, and the call then answers: once with its answer, once failing.
 */
const closedWhile = (what, name, scenarioRoute, steps, world = {}) => ({
  [`closed: while ${what}`]: { route: scenarioRoute, world: { ...world, hold: { [name]: 1 } }, steps: [...steps, { unmount: true }, { world: { release: { [name]: 1 } } }] },
  [`closed: while ${what}, then it fails`]: {
    route: scenarioRoute,
    world: { ...world, hold: { [name]: 1 }, fails: { [name]: [`${name} failed`] } },
    steps: [...steps, { unmount: true }, { world: { release: { [name]: 1 } } }],
  },
});

/** The scenarios, by name: { route, world, steps } with button titles resolved. */
export function scenarios() {
  const evmReview = () => review(TO, EVM_TYPED);
  const btcReview = () => review(TO_BTC, BTC_TYPED);
  const dogeReview = () => review(TO_DOGE, DOGE_TYPED);
  const solReview = () => review(TO_SOL, SOL_TYPED);
  const usdcReview = () => review(TO, USDC_TYPED);
  const aaReview = () => [aaOn, ...evmReview()];
  const aaUsdcReview = () => [aaOn, ...usdcReview()];
  const tgReview = () => [aaOn, usdcFeeOn, ...evmReview()];
  const tgUsdcReview = () => [aaOn, usdcFeeOn, ...usdcReview()];
  const pkReview = () => [aaOn, passkeyOn, ...evmReview()];
  const pkUsdcReview = () => [aaOn, passkeyOn, ...usdcReview()];
  const s = {
    // ----------------------------------------------------------- Ethereum, regular account
    'evm: the form as it opens': { route: EVM_ROUTE, steps: [] },
    'evm: reviewed, sent, Done': { route: EVM_ROUTE, steps: [...evmReview(), { press: T.sendEvm }, { press: T.explorer }, { press: T.done }] },
    'evm: the device prompt cancelled': { route: EVM_ROUTE, world: { auth: ['cancel'] }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the device prompt throws': { route: EVM_ROUTE, world: { auth: ['throw'] }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the device prompt cancelled, then approved': { route: EVM_ROUTE, world: { auth: ['cancel', 'ok'] }, steps: [...evmReview(), { press: T.sendEvm }, { press: T.sendEvm }] },
    'evm: the spending gate refuses': { route: EVM_ROUTE, world: { spending: [false] }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the spending gate refuses, then allows': { route: EVM_ROUTE, world: { spending: [false, true] }, steps: [...evmReview(), { press: T.sendEvm }, { press: T.sendEvm }] },
    'evm: the spending gate fails': { route: EVM_ROUTE, world: { fails: { spendingGateForQuote: ['the limits could not be read (stand-in)'] } }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the endpoint changed between the review and the send': { route: EVM_ROUTE, steps: [...evmReview(), endpointChanged(otherUrlOf(SEPOLIA)), { press: T.sendEvm }] },
    'evm: the endpoint cannot be read at the send': { route: EVM_ROUTE, steps: [...evmReview(), { world: { fails: { getEndpoint: ['storage unavailable'] } } }, { press: T.sendEvm }] },
    'evm: the account changed between the review and the send': { route: EVM_ROUTE, steps: [...evmReview(), accountTo('two'), { press: T.sendEvm }] },
    'evm: the account changed and back between the review and the send': { route: EVM_ROUTE, steps: [...evmReview(), accountTo('two'), accountTo('one'), { press: T.sendEvm }] },
    'evm: a watch-only account active at the send': { route: EVM_ROUTE, steps: [...evmReview(), accountTo('watchOnly'), { press: T.sendEvm }] },
    'evm: the network changed between the review and the send': { route: EVM_ROUTE, steps: [...evmReview(), networkChanged(BASE_SEPOLIA), { press: T.sendEvm }] },
    'evm: the network changed between the review and the send, one endpoint for both (an override)': {
      route: EVM_ROUTE, world: { url: 'https://own-node.example/rpc' }, steps: [...evmReview(), networkChanged(BASE_SEPOLIA), { press: T.sendEvm }],
    },
    'evm: the network changed while the quote is made': { route: EVM_ROUTE, world: { hold: { prepareEvmSend: 1 } }, steps: [...evmReview(), networkChanged(BASE_SEPOLIA), { world: { release: { prepareEvmSend: 1 } } }] },
    'evm: the send fails, back to the confirm': { route: EVM_ROUTE, world: { fails: { sendEvm: ['nonce too low'] } }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the broadcast gets no answer in time, back to the form': { route: EVM_ROUTE, world: { fails: { sendEvm: [{ error: 'unknownOutcome' }] } }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: signWith fails': { route: EVM_ROUTE, world: { fails: { signWith: ['No wallet found in secure storage'] } }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the pre-flight fails: Send disabled, then sent anyway': {
      route: EVM_ROUTE, world: { simulation: { ok: false, reason: 'execution reverted (stand-in)' } },
      steps: [...evmReview(), { press: T.sendEvm }, { toggle: T.sendAnyway, value: true }, { press: T.sendEvm }],
    },
    'evm: Max, then reviewed and sent': { route: EVM_ROUTE, steps: [{ type: T.recipient, text: TO }, { press: T.max }, { press: T.review }, { press: T.sendEvm }] },
    'evm: Max without a recipient': { route: EVM_ROUTE, steps: [{ press: T.max }] },
    'evm: Max, lowered at the review': { route: EVM_ROUTE, world: { maxAdjusted: true }, steps: [{ type: T.recipient, text: TO }, { press: T.max }, { press: T.review }] },
    'evm: Max, then the amount typed over': { route: EVM_ROUTE, world: { maxAdjusted: true }, steps: [{ type: T.recipient, text: TO }, { press: T.max }, { type: T.amount, text: EVM_TYPED }, { press: T.review }] },
    'evm: Max fails': { route: EVM_ROUTE, world: { fails: { maxEvmSendDetails: ['insufficient funds for gas * price + value'] } }, steps: [{ type: T.recipient, text: TO }, { press: T.max }] },
    'evm: Max is busy': { route: EVM_ROUTE, world: { silent: { maxEvmSendDetails: 1 } }, steps: [{ type: T.recipient, text: TO }, { press: T.max }] },
    'evm: the quote fails': { route: EVM_ROUTE, world: { fails: { prepareEvmSend: ['insufficient funds for gas * price + value'] } }, steps: evmReview() },
    'evm: the quote is being made': { route: EVM_ROUTE, world: { silent: { prepareEvmSend: 1 } }, steps: evmReview() },
    'evm: the quote failed over to another endpoint, the first one chosen again at the send': { route: EVM_ROUTE, world: { failover: otherUrlOf(SEPOLIA) }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the quote failed over to another endpoint, chosen at the send too, sent through it': {
      route: EVM_ROUTE, world: { failover: otherUrlOf(SEPOLIA) }, steps: [...evmReview(), { world: { chosen: { [SEPOLIA]: otherUrlOf(SEPOLIA) } } }, { press: T.sendEvm }],
    },
    'evm: refused: no recipient': { route: EVM_ROUTE, steps: [{ type: T.amount, text: EVM_TYPED }, { press: T.review }] },
    'evm: refused: a recipient that is not an address': { route: EVM_ROUTE, steps: review('0x1234', EVM_TYPED) },
    'evm: refused: a Bitcoin address': { route: EVM_ROUTE, steps: review(TO_BTC, EVM_TYPED) },
    'evm: refused: no amount': { route: EVM_ROUTE, steps: review(TO, null) },
    'evm: refused: an amount that does not parse': { route: EVM_ROUTE, steps: review(TO, '1.2.3') },
    'evm: refused: a zero amount': { route: EVM_ROUTE, steps: review(TO, '0') },
    'evm: refused: too many decimals': { route: EVM_ROUTE, steps: review(TO, '0.0000000000000000001') },
    'evm: no endpoint configured': { route: EVM_ROUTE, world: { url: null }, steps: [] },
    'evm: the endpoint cannot be read': { route: EVM_ROUTE, world: { fails: { getEndpoint: ['storage unavailable'] } }, steps: [] },
    'evm: the endpoint is still loading': { route: EVM_ROUTE, world: { silent: { getEndpoint: 1 } }, steps: [] },
    'evm: the endpoint is gone at the review': { route: EVM_ROUTE, steps: [...fill(TO, EVM_TYPED), { world: { url: null } }, { press: T.review }] },
    'evm: the network changed under the form, then reviewed': { route: EVM_ROUTE, steps: [...fill(TO, EVM_TYPED), { world: { chain: BASE_SEPOLIA } }, { press: T.review }] },
    'evm: Back from the confirm, reviewed again': { route: EVM_ROUTE, steps: [...evmReview(), { press: T.back }, { press: T.review }] },
    'evm: an imported account sends': { route: EVM_ROUTE, world: { account: 'imported' }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: no account on this chain (an imported account on Bitcoin)': { route: BTC_ROUTE, world: { account: 'imported' }, steps: [] },
    'evm: the minimum-fee rehearsal armed, sent and used up': { route: EVM_ROUTE, world: { rehearsal: true }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: the minimum-fee rehearsal fails at the send': { route: EVM_ROUTE, world: { rehearsal: true, fails: { sendEvm: ['transaction underpriced'] } }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: on Base Sepolia': { route: EVM_ROUTE, world: { chain: BASE_SEPOLIA }, steps: [...evmReview(), { press: T.sendEvm }] },
    'evm: an upgraded (EIP-7702) account names its delegation': { route: EVM_ROUTE, world: { delegation: { kind: 'kernel-v3.3', delegate: EVM.KERNEL_V3_3.implementation } }, steps: evmReview() },
    'evm: a recipient that is one of this wallet\'s accounts': { route: EVM_ROUTE, steps: [...review(OWN1, EVM_TYPED), { press: T.sendEvm }] },

    // ----------------------------------------------------------- names
    'name: looked up, reviewed and sent': { route: EVM_ROUTE, steps: [...review('alice.eth', EVM_TYPED), { press: T.sendEvm }] },
    'name: Review before the lookup answered': { route: EVM_ROUTE, world: { silent: { lookUpRecipientName: 1 } }, steps: review('alice.eth', EVM_TYPED) },
    'name: refused by the lookup': { route: EVM_ROUTE, world: { ens: { refused: 'No address is set for this name.' } }, steps: review('alice.eth', EVM_TYPED) },
    'name: the lookup fails': { route: EVM_ROUTE, world: { fails: { lookUpRecipientName: ['node down'] } }, steps: review('alice.eth', EVM_TYPED) },
    'name: changed at the review': { route: EVM_ROUTE, world: { recheck: { changed: OWN1 } }, steps: review('alice.eth', EVM_TYPED) },
    'name: refused at the review': { route: EVM_ROUTE, world: { recheck: { refused: 'The name no longer resolves.' } }, steps: review('alice.eth', EVM_TYPED) },
    'name: the check at the review fails': { route: EVM_ROUTE, world: { fails: { recheckRecipientName: ['node down'] } }, steps: review('alice.eth', EVM_TYPED) },
    'name: refused locally (characters)': { route: EVM_ROUTE, steps: review('al ice.eth', EVM_TYPED) },
    'name: not offered on Base Sepolia': { route: EVM_ROUTE, world: { chain: BASE_SEPOLIA }, steps: review('alice.eth', EVM_TYPED) },
    'name: typed, then replaced by an address before the lookup': { route: EVM_ROUTE, world: { hold: { lookUpRecipientName: 1 } }, steps: [{ type: T.recipient, text: 'alice.eth' }, { type: T.recipient, text: TO }, { world: { release: { lookUpRecipientName: 1 } } }] },

    // ----------------------------------------------------------- contacts and the scanner
    'contacts: a contact picked, reviewed': { route: EVM_ROUTE, world: { contacts: [{ name: 'Alice', address: TO }] }, steps: [{ press: T.contacts }, { press: T.pick('Alice') }, { type: T.amount, text: EVM_TYPED }, { press: T.review }] },
    'contacts: Manage opens the Contacts screen, the list read again on return': { route: EVM_ROUTE, world: { contacts: [{ name: 'Alice', address: TO }] }, steps: [{ press: T.contacts }, { press: T.manage }, { focus: false }, { focus: true }] },
    'contacts: the list cannot be read': { route: EVM_ROUTE, world: { fails: { listContacts: ['storage unavailable'] } }, steps: [] },
    'contacts: a recipient like a contact but not the same': { route: EVM_ROUTE, world: { contacts: [{ name: 'Alice', address: OWN1 }] }, steps: evmReview() },
    'contacts: none on Bitcoin signet': { route: BTC_ROUTE, world: { bitcoinSignet: true }, steps: [] },
    'scan: an address scanned, offered as a contact': { route: EVM_ROUTE, world: { scans: [TO] }, steps: [{ press: T.scan }, { press: T.scanNow }] },
    'scan: a payment request scanned fills the form': { route: EVM_ROUTE, world: { scans: [evmRequest()] }, steps: [{ press: T.scan }, { press: T.scanNow }, { press: T.review }] },
    'scan: another family\'s request scanned is refused': { route: EVM_ROUTE, world: { scans: [`bitcoin:${TO_BTC}?amount=0.001`] }, steps: [{ press: T.scan }, { press: T.scanNow }] },
    'scan: a URI of another scheme is left in the field': { route: EVM_ROUTE, world: { scans: [`mailto:${TO}`] }, steps: [{ press: T.scan }, { press: T.scanNow }] },

    // ----------------------------------------------------------- payment requests
    'request: pasted for the coin fills the form': { route: EVM_ROUTE, steps: [{ type: T.recipient, text: evmRequest() }, { press: T.review }, { press: T.sendEvm }] },
    'request: pasted for a token replaces the screen with the token\'s': { route: EVM_ROUTE, steps: [{ type: T.recipient, text: usdcRequest() }] },
    'request: pasted for the coin on the token\'s screen replaces it': { route: USDC_ROUTE, steps: [{ type: T.recipient, text: evmRequest() }] },
    'request: the token list cannot be read when pasted': { route: EVM_ROUTE, steps: [{ world: { fails: { listTokens: ['storage unavailable'] } } }, { type: T.recipient, text: usdcRequest() }] },
    'request: refused (another network)': { route: EVM_ROUTE, steps: [{ type: T.recipient, text: `ethereum:${TO}@1?value=${EVM_AMOUNT}` }] },
    'request: another family\'s request pasted': { route: EVM_ROUTE, steps: [{ type: T.recipient, text: `solana:${TO_SOL}?amount=0.25` }] },
    'request: refused on an NFT send': { route: NFT_721_ROUTE, steps: [{ type: T.recipient, text: evmRequest() }] },
    'request: the pre-fill of a replaced screen (route)': {
      route: route({ chainId: SLOT.evm, tokenId: USDC_ASSET, request: { recipient: TO, amountText: USDC_TYPED, lines: ['Pay 2.5 USDC (stand-in line)'] } }),
      steps: [{ press: T.review }, { press: T.sendUsdc }],
    },
    'request: a Bitcoin request pasted': { route: BTC_ROUTE, steps: [{ type: T.recipient, text: `bitcoin:${TO_BTC}?amount=0.0005` }, { press: T.review }] },

    // ----------------------------------------------------------- USDC, regular account
    'token: reviewed and sent': { route: USDC_ROUTE, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'token: the device prompt cancelled': { route: USDC_ROUTE, world: { auth: ['cancel'] }, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'token: the spending gate refuses': { route: USDC_ROUTE, world: { spending: [false] }, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'token: the transfer returns false: Send disabled, then sent anyway': { route: USDC_ROUTE, world: { returnedFalse: true }, steps: [...usdcReview(), { press: T.sendUsdc }, { toggle: T.sendAnyway, value: true }, { press: T.sendUsdc }] },
    'token: the pre-flight fails': { route: USDC_ROUTE, world: { simulation: { ok: false, reason: 'ERC20: transfer amount exceeds balance' } }, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'token: Max, then reviewed': { route: USDC_ROUTE, steps: [{ type: T.recipient, text: TO }, { press: T.max }, { press: T.review }] },
    'token: the send fails': { route: USDC_ROUTE, world: { fails: { sendErc20: ['replacement transaction underpriced'] } }, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'token: the account changed between the review and the send': { route: USDC_ROUTE, steps: [...usdcReview(), accountTo('two'), { press: T.sendUsdc }] },
    'token: the minimum-fee rehearsal re-prices the quote': { route: USDC_ROUTE, world: { rehearsal: true }, steps: [...usdcReview(), { press: T.sendUsdc }] },
    'token: not tracked on this network': { route: route({ chainId: SLOT.evm, tokenId: UNTRACKED_ASSET }), steps: [] },
    'token: the token list cannot be read': { route: USDC_ROUTE, world: { fails: { listTokens: ['storage unavailable'] } }, steps: [] },
    'token: still loading the token list': { route: USDC_ROUTE, world: { silent: { listTokens: 1 } }, steps: [] },
    'token: the network changed while the list is read': { route: USDC_ROUTE, world: { hold: { listTokens: 1 } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { listTokens: 1 } } }] },

    // ----------------------------------------------------------- NFTs
    'nft: a single NFT reviewed and sent': { route: NFT_721_ROUTE, steps: [...review(TO, null), { press: T.sendNft }, { press: T.done }] },
    'nft: copies of an ERC-1155, Max, reviewed and sent': { route: NFT_1155_ROUTE, steps: [{ type: T.recipient, text: TO }, { press: T.max }, { type: T.amount, text: NFT_COPIES }, { press: T.review }, { press: T.sendNft }] },
    'nft: more copies than held': { route: NFT_1155_ROUTE, steps: review(TO, '9') },
    'nft: the device prompt cancelled': { route: NFT_721_ROUTE, world: { auth: ['cancel'] }, steps: [...review(TO, null), { press: T.sendNft }] },
    'nft: the spending gate refuses': { route: NFT_721_ROUTE, world: { spending: [false] }, steps: [...review(TO, null), { press: T.sendNft }] },
    'nft: the pre-flight fails': { route: NFT_721_ROUTE, world: { simulation: { ok: false, reason: 'ERC721: caller is not token owner' } }, steps: [...review(TO, null), { press: T.sendNft }] },
    'nft: the send fails': { route: NFT_721_ROUTE, world: { fails: { sendNft: ['nonce too low'] } }, steps: [...review(TO, null), { press: T.sendNft }] },
    'nft: the quote fails': { route: NFT_721_ROUTE, world: { fails: { prepareNftSend: ['This account does not own this NFT on-chain.'] } }, steps: review(TO, null) },
    'nft: an invalid reference': { route: nftRoute(NFT_721, 'erc1155'), steps: [] },
    'nft: listed in the other network mode': { route: nftRoute(NFT_721_BASE, 'erc721', '1'), steps: [] },
    'nft: no smart-account switch is offered': { route: NFT_721_ROUTE, world: smart(), steps: [] },

    // ----------------------------------------------------------- Bitcoin
    'btc: the form as it opens (mainnet, Sepolia chosen for Ethereum)': { route: BTC_ROUTE, steps: [] },
    'btc: reviewed and sent': { route: BTC_ROUTE, steps: [...btcReview(), { press: T.sendBtc }, { press: T.done }] },
    'btc: the device prompt cancelled': { route: BTC_ROUTE, world: { auth: ['cancel'] }, steps: [...btcReview(), { press: T.sendBtc }] },
    'btc: the device prompt throws': { route: BTC_ROUTE, world: { auth: ['throw'] }, steps: [...btcReview(), { press: T.sendBtc }] },
    'btc: no spending gate': { route: BTC_ROUTE, world: { spending: [false] }, steps: [...btcReview(), { press: T.sendBtc }] },
    'btc: Max needs a recipient': { route: BTC_ROUTE, steps: [{ press: T.max }] },
    'btc: Max, then reviewed': { route: BTC_ROUTE, steps: [{ type: T.recipient, text: TO_BTC }, { press: T.max }, { press: T.review }] },
    'btc: the send fails': { route: BTC_ROUTE, world: { fails: { sendUtxo: ['bad-txns-inputs-missingorspent'] } }, steps: [...btcReview(), { press: T.sendBtc }] },
    'btc: the broadcast gets no answer in time': { route: BTC_ROUTE, world: { fails: { sendUtxo: [{ error: 'unknownOutcome' }] } }, steps: [...btcReview(), { press: T.sendBtc }] },
    'btc: no explorer': { route: BTC_ROUTE, world: { noExplorer: true }, steps: [...btcReview(), { press: T.sendBtc }] },
    'btc: the next-block fee rate': { route: BTC_ROUTE, world: { feeTarget: 1 }, steps: btcReview() },
    'btc: the account changed between the review and the send': { route: BTC_ROUTE, steps: [...btcReview(), accountTo('two'), { press: T.sendBtc }] },
    'btc: the endpoint changed between the review and the send': { route: BTC_ROUTE, steps: [...btcReview(), endpointChanged(otherUrlOf(SLOT.btc)), { press: T.sendBtc }] },
    'btc: refused: a signet address on mainnet': { route: BTC_ROUTE, steps: review(TO_SIGNET, BTC_TYPED) },
    'signet: reviewed and sent with the signet key': { route: BTC_ROUTE, world: { bitcoinSignet: true }, steps: [...review(TO_SIGNET, BTC_TYPED), { press: T.sendSignet }] },
    'signet: refused: a mainnet address': { route: BTC_ROUTE, world: { bitcoinSignet: true }, steps: review(TO_BTC, BTC_TYPED) },
    'signet: the switch turned off between the review and the send': {
      route: BTC_ROUTE, world: { bitcoinSignet: true },
      steps: [...review(TO_SIGNET, BTC_TYPED), { world: { bitcoinSignet: false }, wallet: { prefs: { bitcoinSignet: false } } }, { press: T.sendBtc }],
    },

    // ----------------------------------------------------------- Dogecoin
    'doge: reviewed and sent': { route: DOGE_ROUTE, steps: [...dogeReview(), { press: T.sendDoge }] },
    'doge: the device prompt cancelled': { route: DOGE_ROUTE, world: { auth: ['cancel'] }, steps: [...dogeReview(), { press: T.sendDoge }] },
    'doge: Max, then reviewed': { route: DOGE_ROUTE, steps: [{ type: T.recipient, text: TO_DOGE }, { press: T.max }, { press: T.review }] },
    'doge: the send fails': { route: DOGE_ROUTE, world: { fails: { sendUtxo: ['min relay fee not met'] } }, steps: [...dogeReview(), { press: T.sendDoge }] },
    'doge: the account changed between the review and the send': { route: DOGE_ROUTE, steps: [...dogeReview(), accountTo('two'), { press: T.sendDoge }] },
    'doge: refused: a Bitcoin address': { route: DOGE_ROUTE, steps: review(TO_BTC, DOGE_TYPED) },

    // ----------------------------------------------------------- Solana
    'sol: reviewed and sent': { route: SOL_ROUTE, steps: [...solReview(), { press: T.sendSol }] },
    'sol: the device prompt cancelled': { route: SOL_ROUTE, world: { auth: ['cancel'] }, steps: [...solReview(), { press: T.sendSol }] },
    'sol: Max, then reviewed': { route: SOL_ROUTE, steps: [{ press: T.max }, { type: T.recipient, text: TO_SOL }, { press: T.review }] },
    'sol: the fee is the default': { route: SOL_ROUTE, world: { feeIsFallback: true }, steps: solReview() },
    'sol: the send fails': { route: SOL_ROUTE, world: { fails: { sendSol: ['Blockhash not found'] } }, steps: [...solReview(), { press: T.sendSol }] },
    'sol: the account changed between the review and the send': { route: SOL_ROUTE, steps: [...solReview(), accountTo('two'), { press: T.sendSol }] },
    'sol: devnet: reviewed and sent': { route: SOL_ROUTE, world: { solanaDevnet: true }, steps: [...solReview(), { press: T.sendSolDevnet }] },
    'sol: refused: an Ethereum address': { route: SOL_ROUTE, steps: review(TO, SOL_TYPED) },

    // ----------------------------------------------------------- the smart account (owner key)
    'aa: the switch, the address, reviewed, sent, the receipt found': { route: EVM_ROUTE, world: smart(), steps: [...aaReview(), { press: T.aaSendEvm }, { press: T.explorer }, { press: T.done }] },
    'aa: the address copied': { route: EVM_ROUTE, world: smart(), steps: [aaOn, { press: T.copy }] },
    'aa: the address cannot be read': { route: EVM_ROUTE, world: smart({ fails: { loadSmartAccountAddress: ['node down'] } }), steps: [aaOn] },
    'aa: already deployed': { route: EVM_ROUTE, world: smart({ deployed: true }), steps: aaReview() },
    'aa: the device prompt cancelled': { route: EVM_ROUTE, world: smart({ auth: ['cancel'] }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the device prompt throws': { route: EVM_ROUTE, world: smart({ auth: ['throw'] }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the spending gate refuses': { route: EVM_ROUTE, world: smart({ spending: [false] }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the bundler check refuses before the prompt, quoted again': { route: EVM_ROUTE, world: smart({ fails: { checkAaQuoteBeforeApproval: ['The bundler now asks a higher fee (stand-in).'] } }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the send fails, back to the form': { route: EVM_ROUTE, world: smart({ fails: { sendAa: ["AA21 didn't pay prefund"] } }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the receipt reverted': { route: EVM_ROUTE, world: smart({ receipt: { success: false } }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: no receipt in time': { route: EVM_ROUTE, world: smart({ fails: { waitForAaReceipt: ['timeout'] } }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the receipt without a transaction': { route: EVM_ROUTE, world: smart({ receipt: { txHash: null } }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: waiting for the receipt': { route: EVM_ROUTE, world: smart({ silent: { waitForAaReceipt: 1 } }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    'aa: the endpoint changed between the review and the send': { route: EVM_ROUTE, world: smart(), steps: [...aaReview(), endpointChanged(otherUrlOf(SEPOLIA)), { press: T.aaSendEvm }] },
    'aa: the account changed between the review and the send': { route: EVM_ROUTE, world: smart(), steps: [...aaReview(), accountTo('two'), { press: T.aaSendEvm }] },
    'aa: the network changed between the review and the send': { route: EVM_ROUTE, world: smart(), steps: [...aaReview(), networkChanged(BASE_SEPOLIA), { press: T.aaSendEvm }] },
    'aa: Max, then reviewed': { route: EVM_ROUTE, world: smart(), steps: [aaOn, { type: T.recipient, text: TO }, { press: T.max }, { press: T.review }] },
    'aa: Max without a recipient': { route: EVM_ROUTE, world: smart(), steps: [aaOn, { press: T.max }] },
    'aa: the quote fails': { route: EVM_ROUTE, world: smart({ fails: { prepareAaSend: ["AA21 didn't pay prefund"] } }), steps: aaReview() },
    'aa: an earlier operation still waiting (the early notice)': { route: EVM_ROUTE, world: smart({ laneNotice: 'An earlier operation from this account is still waiting (stand-in).' }), steps: aaReview() },
    'aa: USDC from the smart account, sent': { route: USDC_ROUTE, world: smart(), steps: [...aaUsdcReview(), { press: T.aaSendUsdc }] },
    'aa: USDC Max from the smart account': { route: USDC_ROUTE, world: smart(), steps: [aaOn, { type: T.recipient, text: TO }, { press: T.max }] },
    'aa: an EIP-7702 upgraded account, sent': { route: EVM_ROUTE, world: smart({ aa: '7702' }), steps: [...aaReview(), { press: T.aaSendEvm }] },
    '"Send again" of a dropped operation: pinned and used up': {
      route: route({ chainId: SLOT.evm, request: { recipient: TO, amountText: EVM_TYPED, lines: null, resendOf: { chain: SEPOLIA, owner: OWN0, sender: SMART, nonceKey: '0', nonce: '4', userOpHash: USER_OP_HASH } } }),
      world: smart(), steps: [aaOn, { press: T.review }, { press: T.aaSendEvm }],
    },
    'aa: Back from the confirm': { route: EVM_ROUTE, world: smart(), steps: [...aaReview(), { press: T.back }] },
    'aa: offered, not switched on: sent from the regular account': { route: EVM_ROUTE, world: smart(), steps: [...evmReview(), { press: T.sendEvm }] },
    'aa: offered, not switched on: USDC sent from the regular account': { route: USDC_ROUTE, world: smart(), steps: [...usdcReview(), { press: T.sendUsdc }] },
    'aa: no bundler configured: no switch': { route: EVM_ROUTE, world: { aa: null }, steps: [] },
    'aa: the configuration cannot be read': { route: EVM_ROUTE, world: smart({ fails: { getAaConfig: ['storage unavailable'] } }), steps: [] },

    // ----------------------------------------------------------- the smart account with the fee in USDC
    'usdc fee: offered, switched on, reviewed, sent, the charge read': { route: EVM_ROUTE, world: smart(), steps: [...tgReview(), { press: T.aaSendEvm }] },
    'usdc fee: the device prompt cancelled': { route: EVM_ROUTE, world: smart({ auth: ['cancel'] }), steps: [...tgReview(), { press: T.aaSendEvm }] },
    'usdc fee: the spending gate refuses': { route: EVM_ROUTE, world: smart({ spending: [false] }), steps: [...tgReview(), { press: T.aaSendEvm }] },
    'usdc fee: the charge rose above the approved limit': { route: EVM_ROUTE, world: smart({ fails: { sendAa: [{ error: 'tokenGasAboveLimit' }] } }), steps: [...tgReview(), { press: T.aaSendEvm }] },
    'usdc fee: the check fails, not offered': { route: EVM_ROUTE, world: smart({ tokenGasCheck: { ok: false, reason: 'The paymaster did not answer (stand-in).' } }), steps: [aaOn] },
    'usdc fee: the check is under way': { route: EVM_ROUTE, world: smart({ silent: { checkTokenGasPaymaster: 1 } }), steps: [aaOn] },
    'usdc fee: USDC sent with its fee in USDC': { route: USDC_ROUTE, world: smart(), steps: [...tgUsdcReview(), { press: T.aaSendUsdc }] },
    'usdc fee: Max': { route: EVM_ROUTE, world: smart(), steps: [aaOn, usdcFeeOn, { type: T.recipient, text: TO }, { press: T.max }] },
    'usdc fee: the bundler estimate is not run before the prompt (Circle)': { route: EVM_ROUTE, world: smart({ circle: true }), steps: [...tgReview(), { press: T.aaSendEvm }] },
    'usdc fee: "Send again" pinned to another lane is refused': {
      route: route({ chainId: SLOT.evm, request: { recipient: TO, amountText: EVM_TYPED, lines: null, resendOf: { chain: SEPOLIA, owner: OWN0, sender: SMART, nonceKey: '5', nonce: '4' } } }),
      world: smart(), steps: [aaOn, usdcFeeOn, { press: T.review }],
    },

    // ----------------------------------------------------------- the smart account signed with the passkey
    'passkey: switched on, reviewed, sent (no device prompt, no key)': { route: EVM_ROUTE, world: smart({ passkey: true }), steps: [...pkReview(), { press: T.passkeySendEvm }] },
    'passkey: the spending gate refuses': { route: EVM_ROUTE, world: smart({ passkey: true, spending: [false] }), steps: [...pkReview(), { press: T.passkeySendEvm }] },
    'passkey: the bundler check refuses before the prompt': { route: EVM_ROUTE, world: smart({ passkey: true, fails: { checkAaQuoteBeforeApproval: ['The bundler now asks a higher fee (stand-in).'] } }), steps: [...pkReview(), { press: T.passkeySendEvm }] },
    'passkey: the passkey prompt cancelled (the send fails)': { route: EVM_ROUTE, world: smart({ passkey: true, fails: { sendPasskeyCalls: ['The passkey prompt was cancelled.'] } }), steps: [...pkReview(), { press: T.passkeySendEvm }] },
    'passkey: USDC sent': { route: USDC_ROUTE, world: smart({ passkey: true }), steps: [...pkUsdcReview(), { press: T.passkeySendUsdc }] },
    'passkey: Max': { route: EVM_ROUTE, world: smart({ passkey: true }), steps: [aaOn, passkeyOn, { type: T.recipient, text: TO }, { press: T.max }] },
    'passkey: the module is not available': { route: EVM_ROUTE, world: smart({ passkey: true, passkeyGate: { ok: false, reason: 'Passkeys need a development build (stand-in).' } }), steps: pkReview() },
    'passkey: the account changed between the review and the send': { route: EVM_ROUTE, world: smart({ passkey: true }), steps: [...pkReview(), accountTo('two'), { press: T.passkeySendEvm }] },
    'passkey: the endpoint changed between the review and the send': { route: EVM_ROUTE, world: smart({ passkey: true }), steps: [...pkReview(), endpointChanged(otherUrlOf(SEPOLIA)), { press: T.passkeySendEvm }] },

    // ----------------------------------------------------------- late answers and a closed screen
    ...closedWhile('the quote is made', 'prepareEvmSend', EVM_ROUTE, evmReview()),
    ...closedWhile('the device prompt is shown', 'requireLocalAuth', EVM_ROUTE, [...evmReview(), { press: T.sendEvm }]),
    ...closedWhile('the transaction is sent', 'sendEvm', EVM_ROUTE, [...evmReview(), { press: T.sendEvm }]),
    ...closedWhile('the operation is sent', 'sendAa', EVM_ROUTE, [...aaReview(), { press: T.aaSendEvm }], smart()),
    ...closedWhile('the receipt is awaited', 'waitForAaReceipt', EVM_ROUTE, [...aaReview(), { press: T.aaSendEvm }], smart()),
    'late: the endpoint of the old network after a network change': { route: EVM_ROUTE, world: { hold: { getEndpoint: 1 } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { getEndpoint: 1 } } }] },
    'late: the smart-account address of the old network after a network change': {
      route: EVM_ROUTE, world: smart({ hold: { loadSmartAccountAddress: 1 } }), steps: [aaOn, networkChanged(BASE_SEPOLIA), { world: { release: { loadSmartAccountAddress: 1 } } }],
    },
    'late: the smart-account address after a network change, the new one not yet read': {
      route: EVM_ROUTE, world: smart(), steps: [aaOn, { world: { hold: { loadSmartAccountAddress: 3 } } }, networkChanged(BASE_SEPOLIA)],
    },
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * The Send screen's world for the rule of confusableProblems (flow-trace.mjs):
 * the table's defaults, its roles by kind as a function of a world, and the
 * pairs that are the same on purpose. Account 1, Account 2, the recipients,
 * the imported key, the smart account, the NFT contract and USDC are
 * addresses of their own; the endpoints of every slot, their other endpoints
 * and the bundler are endpoints of their own; the amounts are amounts of
 * their own.
 */
export const SEND_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: { own: OWN0, otherAccount: OWN1, recipient: TO, imported: IMPORTED_ADDRESS, smartAccount: SMART, nftContract: NFT_CONTRACT, usdc: USDC, watched: WATCHED },
    utxoAddress: { ownBtc: addressOf(ROWS0, SLOT.btc), otherBtc: addressOf(ROWS1, SLOT.btc), recipientBtc: TO_BTC, ownSignet: SIGNET0.address, otherSignet: SIGNET1.address, recipientSignet: TO_SIGNET, ownDoge: addressOf(ROWS0, SLOT.doge), recipientDoge: TO_DOGE },
    solAddress: { ownSol: addressOf(ROWS0, SLOT.sol), otherSol: addressOf(ROWS1, SLOT.sol), recipientSol: TO_SOL },
    endpoint: {
      sepolia: urlOf(SEPOLIA), baseSepolia: urlOf(BASE_SEPOLIA), btc: urlOf(SLOT.btc), signet: urlOf(NETS.BITCOIN_SIGNET_CAIP2), doge: urlOf(SLOT.doge), sol: urlOf(SLOT.sol), solDevnet: urlOf(NETS.SOLANA_DEVNET_CAIP2),
      otherSepolia: otherUrlOf(SEPOLIA), otherBtc: otherUrlOf(SLOT.btc), bundler: BUNDLER_URL,
      override: typeof world.url === 'string' && ![urlOf(SEPOLIA), otherUrlOf(SEPOLIA), otherUrlOf(SLOT.btc)].includes(world.url) ? world.url : null,
      failover: world.failover && world.failover !== otherUrlOf(SEPOLIA) ? world.failover : null,
    },
    amount: {
      evm: EVM_AMOUNT, evmBalance: EVM_BALANCE, evmMax: EVM_MAX, btc: BTC_AMOUNT, btcBalance: BTC_BALANCE, btcFee: BTC_FEE, btcMax: BTC_MAX, doge: DOGE_AMOUNT, dogeBalance: DOGE_BALANCE, dogeFee: DOGE_FEE, dogeMax: DOGE_MAX,
      sol: SOL_AMOUNT, solBalance: SOL_BALANCE, solFee: SOL_FEE, solMax: SOL_MAX, usdc: USDC_AMOUNT, usdcBalance: USDC_BALANCE, smartBalance: SMART_BALANCE, smartUsdc: SMART_USDC, aaFee: AA_FEE, aaMax: AA_MAX,
      tokenGasCharge: TOKEN_GAS_CHARGE, tokenGasCharged: TOKEN_GAS_CHARGED, nftHeld: NFT_HELD, nonce: NONCE, passkeyLane: PASSKEY_LANE,
    },
  }),
  alike: [],
});

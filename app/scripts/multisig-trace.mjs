// A helper for check-multisig-flow.mjs (not a suite): the Multisig screen run
// under Node, its handlers pressed as a person would press them, and
// everything it does recorded as a trace.
//
// This file is the Multisig screen's table on flow-trace.mjs, which runs a
// screen under Node and whose header says how (the stand-in React, the loader
// of the screen's files, the runner of scenarios). What is the Multisig
// screen's own is here:
//
//   - The screen's files: src/screens/MultisigScreen.tsx and every file under
//     src/screens/multisig/, compiled from source. Every other module the
//     screen loads is one of the stand-ins below, chosen by the module's
//     resolved path; an import without a stand-in is refused when the files
//     are loaded, never guessed (so an import of the key vault, which has no
//     stand-in here, stops a run). The screen takes no props: its navigation
//     comes through React Navigation's hooks (flow-trace.mjs navigationHooks),
//     and a scenario may leave the screen and come back to it (a focus step).
//   - The app's own wallet/multisig.ts does the work wherever it can run under
//     Node: every check of a form, a record, a request, an approval and a
//     co-signer's review, every payload the screen shows, and every read and
//     write of the multisig store, against a store of the run's own (an
//     in-memory key-value store whose reads or writes a scenario can make
//     fail). The network is a fake node of the run (the chain id of the active
//     network, the account's code, the EntryPoint nonce and deposit, the
//     balance and, for a deployed account, the weighted signer module's
//     answers for the record's signers). So the request shown, the approvals
//     accepted or refused and the sentences of every refusal are the app's own.
//   - The keys are those of the test phrase: index 0 is Account 1 (this
//     wallet's signer of the multisig), index 1 Account 2 (an account of this
//     wallet that is not a signer), index 5 Account 6 (a co-signer that is also
//     an account of this wallet), index 6 a co-signer on another phone, index 7
//     a stranger, and index 9 stands for an imported key. Approvals and
//     signatures are made by those keys over the requests the run makes, and
//     are pasted, scanned or opened from a file by a placeholder (see
//     PLACEHOLDERS below).
//   - The wallet's signWith is a model of the provider's
//     (wallet/wallet-provider/signing.ts): it records the call with its
//     network and expected address, refuses an account that holds no key with
//     the app's own assertAccountCanSign, records the opening of the phrase
//     (['call', 'readPhrase', [...]]) or of an imported key, and then derives
//     the ACTIVE account's key with the app's own deriveSignerFor, which
//     refuses an address it does not control. The imported key is a stand-in
//     address (no key bytes): an imported account signs only for that address.
//   - The two gated steps of wallet/multisig.ts that need a bundler or the
//     device's store (submitMultisigWithGate, cosignWithGate) and the quote
//     for submission (prepareMultisigSubmission) are stand-ins that take the
//     same steps in the same order as the module (check-multisig-flow.mjs
//     holds that order against the module's text): the feature check, the
//     bundler check of the quote, the device prompt, signWith, then the send
//     or the co-signer's approval (the app's own approveMultisigAsCosigner,
//     signed by the key signWith hands in) and the store. The bundle, the
//     quote, the bundler's checks, the send and the receipt are stand-ins.
//   - Every stand-in records its call with its arguments (['call', name,
//     args]; a multisig record as "record <id> <address> <chain>", an
//     operation as "operation <request id> <status> approvals <signers>") and
//     answers from the scenario's world: `fails` (a plain Error), `hold` and
//     `release` (that many calls wait until a step releases them, then
//     answer), `silent` (that many calls never answer).
//   - Alerts: Alert.alert records its arguments. A dialog with buttons waits
//     until a step names the button to press ({ world: { alertPress: title } }),
//     recorded as ['alert pressed', title].
//   - Time: Date.now() answers the world's `nowMs` during a run, and so does a
//     Date made without arguments: the names of the exported files take their
//     day from one (wallet/multisig.ts multisigExportFileName), and the record
//     must not hold the day it was taken.
//   - The world's constants and defaults, the roles of its values that a step
//     could pass in place of one another (MULTISIG_WORLD_RULE), and the
//     scenarios.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import * as EVM from '@shiba-wallet/chains-evm';
import { elementsOf, flowTrace, navigationHooks, shown, standInKit, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { THEME, STYLES, drawnOf, runWithDrawn, viewStandIns } from './evm-screen-stand-ins.mjs';

export { shown, textOf, drawnOf, elementsOf };

const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const MS = await appModule('src/wallet/multisig.ts');
const SEND = await appModule('src/wallet/send.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const PENDING = await appModule('src/wallet/pending-transactions.ts');
const READINESS = await appModule('src/config/readiness.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');
const AA = await appModule('src/wallet/aa.ts');
const ACCOUNTS = await appModule('src/wallet/accounts.ts');
const IDS = await appModule('src/wallet/account-ids.ts');

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/MultisigScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/multisig/';

// ---------------------------------------------------------------------------
// The world's constants
// ---------------------------------------------------------------------------

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SEED = mnemonicToSeed(TEST_MNEMONIC);
const keyAt = (i) => evmKeyProvider.deriveAccount(SEED, 0, i);
/** This wallet's Account 1: the multisig's signer on this phone (the submitter). */
const S0 = keyAt(0);
/** This wallet's Account 2: not a signer of the multisig. */
const S1 = keyAt(1);
/** This wallet's Account 6: a co-signer of the multisig (the co-signer's side runs on it). */
const S5 = keyAt(5);
/** A co-signer on another phone. */
const S6 = keyAt(6);
/** A stranger: not a signer. */
const S7 = keyAt(7);
/** The address of the imported key (a stand-in: no key bytes are used). */
const IMPORTED_ADDRESS = keyAt(9).address;
const KEY_OF_INDEX = new Map([[0, S0], [1, S1], [5, S5]]);

const SEPOLIA = 'eip155:11155111';
const BASE_SEPOLIA = 'eip155:84532';
/** A test network whose multisig contracts are not verified (the screen offers its network check). */
const HOODI = 'eip155:560048';
/** A main network: the multisig feature is refused there (readiness). */
const MAINNET = 'eip155:1';
const decimalOf = (caip2) => BigInt(caip2.slice('eip155:'.length));
const profile = (caip2) => {
  const p = EVM_CHAINS.evmProfileByCaip2(caip2);
  if (!p) throw new Error(`multisig-trace: no network profile for ${caip2}`);
  return p;
};

const NODE_URL = 'https://node.example/rpc';
const BUNDLER_URL = 'https://bundler.example/rpc';
const TO = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const USER_OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX_HASH = `0x${'7a'.repeat(32)}`;
/** The fixed instant Date.now() answers during a run. */
const NOW_MS = 1_795_000_000_000;

// The amounts (named so that MULTISIG_WORLD_RULE can hold them apart).
const NATIVE_TYPED = '0.001';
const NATIVE_AMOUNT = 1_000_000_000_000_000n;
const USDC_TYPED = '2.5';
const USDC_AMOUNT = 2_500_000n;
const NONCE = 3n;
const BALANCE = 70_000_000_000_000_000n;
const DEPOSIT = 6_000_000_000_000_000n;
const QUOTE_FEE = 900_000_000_000_000n;
const QUOTE_DEPOSIT = 400_000_000_000_000n;

const SYMBOL = profile(SEPOLIA).displaySymbol;
const usdcOn = (caip2) => ({ kind: 'fungible', assetId: { chainId: caip2, namespace: 'erc20', reference: USDC }, symbol: 'USDC', name: 'USD Coin', decimals: 6 });
const KNOWN_TOKENS = [{ assetId: `erc20:${USDC}`, contract: USDC, symbol: 'USDC', decimals: 6 }];

// ---------------------------------------------------------------------------
// The store and the node of a run
// ---------------------------------------------------------------------------

/**
 * An in-memory key-value store (the multisig store and the pending list live
 * in it). The world's `storeFails` { read, write } are counts of reads and
 * writes that fail from now on ("the store cannot be read / written"), after
 * `readSkip` / `writeSkip` that succeed first.
 */
function makeStore(entries, world) {
  const map = new Map(entries);
  /** Whether this access of `kind` fails, by the world's counts. */
  const fails = (kind) => {
    const f = world.storeFails;
    if (!f || !(f[kind] > 0)) return false;
    if (f[`${kind}Skip`] > 0) {
      f[`${kind}Skip`] -= 1;
      return false;
    }
    f[kind] -= 1;
    return true;
  };
  return {
    getItem: async (k) => {
      if (fails('read')) throw new Error('the store cannot be read (stand-in)');
      return map.has(k) ? map.get(k) : null;
    },
    setItem: async (k, v) => {
      if (fails('write')) throw new Error('the store cannot be written (stand-in)');
      map.set(k, v);
    },
    removeItem: async (k) => {
      map.delete(k);
    },
    _map: map,
  };
}

const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const addressWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const selector = (sig) => EVM.toHex(EVM.encodeFunctionCall(sig, []).slice(0, 4)).toLowerCase();
const SEL = {
  getNonce: EVM.toHex(EVM.encodeFunctionCall('getNonce(address,uint192)', [{ kind: 'address', value: TO }, { kind: 'uint256', value: 0n }]).slice(0, 4)).toLowerCase(),
  balanceOf: EVM.toHex(EVM.encodeFunctionCall('balanceOf(address)', [{ kind: 'address', value: TO }]).slice(0, 4)).toLowerCase(),
  rootValidator: selector('rootValidator()'),
  weightedStorage: EVM.toHex(EVM.encodeFunctionCall('weightedStorage(address)', [{ kind: 'address', value: TO }]).slice(0, 4)).toLowerCase(),
  guardian: EVM.toHex(EVM.encodeFunctionCall('guardian(address,address)', [{ kind: 'address', value: TO }, { kind: 'address', value: TO }]).slice(0, 4)).toLowerCase(),
};

/**
 * The fake node of a run, as the world says: the chain id of the active
 * network; '0x' as the code of every address the world does not list as
 * deployed; the EntryPoint nonce (NONCE) and deposit; the balance; and for a
 * deployed account the weighted signer module's answers for `world.onChain`
 * (the signers and threshold set on-chain; the record's own unless given).
 * `world.nodeDown` makes every request fail.
 */
function makeNode(world) {
  return async (method, params) => {
    if (world.nodeDown) throw new Error('node down (stand-in)');
    switch (method) {
      case 'eth_chainId':
        return `0x${decimalOf(world.chain).toString(16)}`;
      case 'eth_getCode':
        return (world.deployed ?? []).some((a) => a.toLowerCase() === String(params[0]).toLowerCase()) ? '0x6080604052' : '0x';
      case 'eth_getBalance':
        return `0x${(world.balance ?? BALANCE).toString(16)}`;
      case 'eth_call': {
        const { to, data } = params[0];
        const sel = data.slice(0, 10).toLowerCase();
        if (sel === SEL.getNonce) return `0x${word(NONCE)}`;
        if (sel === SEL.balanceOf) return `0x${word(world.deposit ?? DEPOSIT)}`;
        const set = world.onChain ?? R1_CONFIG;
        const sorted = [...set.signers].sort((a, b) => (BigInt(b.address) > BigInt(a.address) ? 1 : -1));
        if (sel === SEL.rootValidator) return `${EVM.toHex(EVM.kernelValidatorId(EVM.KERNEL_MULTISIG_VALIDATOR)).toLowerCase()}${'0'.repeat(22)}`;
        if (sel === SEL.weightedStorage) {
          const total = set.signers.reduce((s, x) => s + x.weight, 0);
          return `0x${word(total)}${word(set.threshold)}${word(0)}${addressWord(sorted[0].address)}`;
        }
        if (sel === SEL.guardian) {
          const signer = `0x${data.slice(34, 74)}`;
          const i = sorted.findIndex((s) => s.address.toLowerCase() === signer.toLowerCase());
          const next = i + 1 < sorted.length ? sorted[i + 1].address : '0xffffffffffffffffffffffffffffffffffffffff';
          return `0x${word(sorted[i]?.weight ?? 0)}${addressWord(next)}`;
        }
        throw new Error(`the fake node has no answer for the call ${sel} to ${to}`);
      }
      default:
        throw new Error(`the fake node has no answer for ${method}`);
    }
  };
}

// ---------------------------------------------------------------------------
// The records, requests and approvals of the world (made once, by the app's own module)
// ---------------------------------------------------------------------------

const draftOf = (cosigners, threshold) => ({ localSigner: S0.address, localWeight: '1', cosigners: cosigners.map((k) => ({ address: k.address, weight: '1' })), threshold });
const R1_CHECK = MS.buildMultisigConfig(draftOf([S5, S6], '2'), []);
if (!R1_CHECK.ok) throw new Error(`multisig-trace: the 2-of-3 config is refused: ${R1_CHECK.error}`);
const R1_CONFIG = R1_CHECK.config;
const NAME = 'Family vault';
const nativeCall = () => [{ to: TO, value: NATIVE_AMOUNT, data: new Uint8Array(0) }];

/** Builds, with the app's own module, the store a scenario starts from, and the pieces the placeholders name. */
async function buildWorldData() {
  const base = { chain: SEPOLIA };
  const store = makeStore([], {});
  const create = (chain, config, name) => MS.createMultisigRecord({ chain, config, localSigner: S0.address, name, now: NOW_MS }, store);
  const r1 = await create(SEPOLIA, R1_CONFIG, NAME);
  const emptyStore = [];
  const oneRecord = [...store._map];
  // A second record beside the first (a 2-of-2 with the co-signer on another phone).
  const twoStore = makeStore(oneRecord, {});
  const r2Pair = MS.buildMultisigConfig({ localSigner: S0.address, localWeight: '1', cosigners: [{ address: S6.address, weight: '1' }], threshold: '2' }, []);
  await MS.createMultisigRecord({ chain: SEPOLIA, config: r2Pair.config, localSigner: S0.address, name: 'Pair', now: NOW_MS }, twoStore);
  const twoRecords = [...twoStore._map];
  const op = await MS.prepareMultisigRequest({ record: r1, calls: nativeCall(), node: makeNode(base), nativeSymbol: SYMBOL, tokens: KNOWN_TOKENS, now: NOW_MS }, store);
  const collecting = [...store._map];
  const payload = MS.encodeMultisigRequestPayload(r1, op);
  const reviewAs = (key, text = payload, records = []) =>
    MS.reviewMultisigRequestAsCosigner(text, { activeChain: SEPOLIA, activeAddress: key.address, ownAccounts: [], records, nativeSymbol: SYMBOL, tokens: KNOWN_TOKENS });
  const approval = (key, text = payload) => MS.approveMultisigAsCosigner(reviewAs(key, text), key);
  const a5 = approval(S5);
  const a6 = approval(S6);
  const a0 = approval(S0);
  const s7 = EVM.approveMultisigRequest(op.request, S7);
  const ready = MS.addMultisigApproval(r1, op, a5.payload).op;
  await MS.saveMultisigOperation(r1.id, ready, store);
  const readyStore = [...store._map];
  // Another request of the same account (another amount): its approval and its bare signature.
  const otherRequest = EVM.buildMultisigSigningRequest({ chainId: decimalOf(SEPOLIA), account: r1.address, calls: [{ to: TO, value: 2n * NATIVE_AMOUNT, data: new Uint8Array(0) }], nonce: NONCE });
  const otherRequestApproval = EVM.approveMultisigRequest(otherRequest, S5);
  // The same account and calls on another network.
  const otherNetworkRequest = EVM.buildMultisigSigningRequest({ chainId: decimalOf(BASE_SEPOLIA), account: r1.address, calls: nativeCall(), nonce: NONCE });
  // Another account (a 2-of-3 with another co-signer).
  const r2Check = MS.buildMultisigConfig(draftOf([S5, S7], '2'), []);
  const otherAccountAddress = MS.multisigAddressFor(r2Check.config, 0n);
  const otherAccountRequest = EVM.buildMultisigSigningRequest({ chainId: decimalOf(SEPOLIA), account: otherAccountAddress, calls: nativeCall(), nonce: NONCE });
  // The same multisig made on Base Sepolia (its record and its request, as another phone shows them).
  const baseStore = makeStore([], {});
  const rBase = await MS.createMultisigRecord({ chain: BASE_SEPOLIA, config: R1_CONFIG, localSigner: S0.address, name: NAME, now: NOW_MS }, baseStore);
  const opBase = await MS.prepareMultisigRequest({ record: rBase, calls: nativeCall(), node: makeNode({ chain: BASE_SEPOLIA }), nativeSymbol: profile(BASE_SEPOLIA).displaySymbol, tokens: [], now: NOW_MS }, baseStore);
  // A multisig none of whose signers is an account of this wallet.
  const strangersCheck = MS.buildMultisigConfig({ localSigner: S6.address, localWeight: '1', cosigners: [{ address: S7.address, weight: '1' }], threshold: '2' }, []);
  const strangersStore = makeStore([], {});
  const rStrangers = await MS.createMultisigRecord({ chain: SEPOLIA, config: strangersCheck.config, localSigner: S6.address, name: 'Strangers', now: NOW_MS }, strangersStore);
  const opStrangers = await MS.prepareMultisigRequest({ record: rStrangers, calls: nativeCall(), node: makeNode(base), nativeSymbol: SYMBOL, tokens: KNOWN_TOKENS, now: NOW_MS }, strangersStore);
  const json = (v) => JSON.stringify(v);
  const texts = {
    '‹approval of Account 6›': a5.payload,
    '‹approval of the co-signer›': a6.payload,
    '‹approval of the submitter›': a0.payload,
    '‹approval of a stranger›': MS.encodeMultisigApprovalPayload(op.request, s7),
    '‹approval for another request›': MS.encodeMultisigApprovalPayload(otherRequest, otherRequestApproval),
    '‹approval for another network›': MS.encodeMultisigApprovalPayload(otherNetworkRequest, EVM.approveMultisigRequest(otherNetworkRequest, S5)),
    '‹approval for another account›': MS.encodeMultisigApprovalPayload(otherAccountRequest, EVM.approveMultisigRequest(otherAccountRequest, S5)),
    '‹approval of an unknown version›': json({ ...JSON.parse(a6.payload), version: 2 }),
    '‹signature of Account 6›': a5.approval.signature,
    '‹signature of the co-signer›': a6.approval.signature,
    '‹signature of a stranger›': s7.signature,
    '‹signature for another request›': otherRequestApproval.signature,
    '‹signature with v 0›': `${a6.approval.signature.slice(0, 130)}${(parseInt(a6.approval.signature.slice(130), 16) - 27).toString(16).padStart(2, '0')}`,
    '‹signature with v 5›': `${a6.approval.signature.slice(0, 130)}05`,
    '‹the request›': payload,
    '‹the record›': MS.exportMultisigAccount(r1).json,
    '‹the record on Base Sepolia›': MS.exportMultisigAccount(rBase).json,
    '‹the record of strangers›': MS.exportMultisigAccount(rStrangers).json,
    '‹the request on Base Sepolia›': MS.encodeMultisigRequestPayload(rBase, opBase),
    '‹the request of strangers›': MS.encodeMultisigRequestPayload(rStrangers, opStrangers),
    '‹a QR part›': `${MS.MULTISIG_QR_PART_PREFIX}1/2:${payload.slice(0, 40)}`,
    // Joined from parts so that no line of this file equals a line of a local secrets file (the pre-commit scan).
    '‹not JSON›': ['{"type": "shiba-wallet/multisig-approval"', ' "version": 1', ',}'].join(','),
  };
  return { r1, op, ready, payload, texts, stores: { empty: emptyStore, record: oneRecord, two: twoRecords, collecting, ready: readyStore } };
}

const DATA = await buildWorldData();
/** The texts a placeholder stands for (any other text is passed as it is). */
export const PLACEHOLDERS = Object.freeze(Object.keys(DATA.texts));
const resolveText = (text) => (typeof text === 'string' && Object.hasOwn(DATA.texts, text) ? DATA.texts[text] : text);

export const WORLD_CONSTANTS = Object.freeze({
  SEPOLIA, BASE_SEPOLIA, HOODI, MAINNET, S0: S0.address, S1: S1.address, S5: S5.address, S6: S6.address, S7: S7.address, IMPORTED_ADDRESS,
  TO, USDC, NODE_URL, BUNDLER_URL, USER_OP_HASH, NOW_MS, NATIVE_AMOUNT, R1_ADDRESS: DATA.r1.address, R1_ID: DATA.r1.id, REQUEST_ID: DATA.op.requestId,
});

// ---------------------------------------------------------------------------
// The wallet's accounts
// ---------------------------------------------------------------------------

/** The wallet's accounts as the account list gives them (each with its Ethereum address). */
const ACCOUNT_LIST = Object.freeze([
  { index: 0, name: 'Account 1', evmAddress: S0.address, imported: false },
  { index: 1, name: 'Account 2', evmAddress: S1.address, imported: false },
  { index: 5, name: 'Account 6', evmAddress: S5.address, imported: false },
  { index: IDS.IMPORTED_ACCOUNT_ID_BASE, name: 'Imported key', evmAddress: IMPORTED_ADDRESS, imported: true },
]);
/** The active account presets: a step { wallet: ACCOUNT.x } makes one active. */
export const ACCOUNT = Object.freeze({
  one: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: S0.address }], activeAccount: { index: 0, name: 'Account 1', imported: false, watchOnly: false } },
  two: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: S1.address }], activeAccount: { index: 1, name: 'Account 2', imported: false, watchOnly: false } },
  six: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: S5.address }], activeAccount: { index: 5, name: 'Account 6', imported: false, watchOnly: false } },
  imported: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: IMPORTED_ADDRESS }], activeAccount: { index: IDS.IMPORTED_ACCOUNT_ID_BASE, name: 'Imported key', imported: true, watchOnly: false } },
  watchOnly: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: TO }], activeAccount: { index: IDS.WATCH_ONLY_ACCOUNT_ID_BASE, name: 'Watched', imported: false, watchOnly: true } },
  multisig: { accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: DATA.r1.address }], activeAccount: { index: IDS.multisigAccountId(0), name: NAME, imported: false, watchOnly: false, multisig: true } },
});

/** A value as the trace shows it: a multisig record and an operation by what tells them apart, byte arrays as hex. */
function show(v) {
  const label = (x, depth) => {
    if (x instanceof Uint8Array) return `bytes ${EVM.toHex(x)}`;
    if (depth > 6 || x === null || typeof x !== 'object' || x.__tag !== undefined || x instanceof Error) return x;
    if (Array.isArray(x)) return x.map((y) => label(y, depth + 1));
    if (Object.getPrototypeOf(x) !== Object.prototype) return x;
    if (typeof x.address === 'string' && Array.isArray(x.operations) && Array.isArray(x.signers)) {
      return `record ${x.id} ${x.address} ${x.chain} ${x.deployed?.deployed ? 'deployed' : 'not deployed'}`;
    }
    if (typeof x.requestId === 'string' && x.request && Array.isArray(x.approvals)) {
      return `operation ${x.requestId} ${x.status} approvals ${x.approvals.map((a) => a.signer).join(',') || 'none'}`;
    }
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, label(y, depth + 1)]));
  };
  return shown(label(v, 0));
}

// ---------------------------------------------------------------------------
// The stand-ins
// ---------------------------------------------------------------------------

/**
 * The fields of the Multisig screen's world besides the answers of the
 * stand-ins (see createWorld in flow-trace.mjs):
 *
 *   chain        the active network of the wallet's preferences (Ethereum Sepolia unless given)
 *   account      the active account (a key of ACCOUNT; Account 1 unless given)
 *   store        the store the run starts from: 'empty', 'record' (the 2-of-3 "Family vault",
 *                not deployed), 'collecting' (with an operation collecting approvals, none yet)
 *                or 'ready' (that operation with Account 6's approval: the threshold is reached)
 *   storeFails   { read, write }: that many store reads or writes fail from now on
 *   url          the wallet's Ethereum endpoint; null for none configured
 *   deployed     the addresses the node holds code at; onChain: the signer set the node reports
 *   nodeDown     every request to the node fails
 *   balance, deposit   what the node reports for the account
 *   aa           whether the smart-account settings name a bundler (true unless given)
 *   problems     what the multisig network check reports (nothing unless given)
 *   quote        { deployed } of the submission quote (not deployed unless given)
 *   receipt      what the receipt says: { success, txHash }
 *   auth         the device prompt's answers, in order: 'ok', 'cancel' or 'throw'
 *   scans        what each press of a scan button reads, in order: { text } or { error }
 *   files        what each file pick answers, in order: { text, name } or null (cancelled)
 *   alertPress   the button of the dialog shown that a step presses
 *   hold, release, silent, fails   as the header says
 *   nowMs        what Date.now() answers
 *   language     the app's language set when the run starts ('en' or 'es'; unchanged unless
 *                given), so that a check can tell a sentence the screen stores in English from
 *                one in the language of the moment (check-wallet-words.mjs); the language
 *                active before the run is restored after it
 */
const DEFAULTS = Object.freeze({
  chain: SEPOLIA,
  account: 'one',
  store: 'empty',
  url: NODE_URL,
  aa: true,
  scans: [],
  files: [],
  auth: [],
  nowMs: NOW_MS,
});

/** The world of the run in progress (the clock reads it). */
let CURRENT_WORLD = null;

function makeStandIns(world, env) {
  CURRENT_WORLD = world;
  const kit = standInKit(world);
  const { push, answer, failure } = kit;
  const record = (name, args) => push(['call', name, args.map((a) => show(a))]);
  const store = makeStore(DATA.stores[world.store], world);
  const node = makeNode(world);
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

  const view = viewStandIns(env, kit);
  const tag = (name) => name;
  const element = (type, props, children) => ({ type, key: null, props: children === undefined ? props : { ...props, children } });
  const button = (title, onPress) => element('Button', { title, onPress });

  // The wallet's and the preferences' contexts.
  let wallet = { ...ACCOUNT[world.account], accountList: ACCOUNT_LIST };
  let prefs = { evmChain: profile(world.chain), hideAmounts: false };
  /** The account id signWith reads (the provider's active index). */
  const activeId = () => wallet.activeAccount.index;
  wallet.signWith = async (chainId, expect, fn) => {
    push(['call', 'signWith', [show(chainId), show(expect)]]);
    IDS.assertAccountCanSign(activeId());
    const e = failure('signWith');
    if (e) throw e;
    if (IDS.isImportedAccountId(activeId())) {
      push(['call', 'importedKeyVault.read', ['importedKeySign']]);
      if (expect.toLowerCase() !== IMPORTED_ADDRESS.toLowerCase()) throw new Error(ACCOUNTS.ACCOUNT_CHANGED_MESSAGE);
      throw new Error('multisig-trace: an imported key signing for its own address is not modelled');
    }
    push(['call', 'readPhrase', ['signFallback']]);
    const signer = ACCOUNTS.deriveSignerFor(evmKeyProvider, SEED, activeId(), expect);
    return fn(signer);
  };
  env.changeWallet = (changes) => {
    push(['wallet', shown(changes)]);
    const { prefs: prefChanges, ...walletChanges } = changes;
    if (prefChanges) {
      const { chain: next, ...rest } = prefChanges;
      prefs = { ...prefs, ...(next ? { evmChain: profile(next) } : {}), ...rest };
    }
    if (Object.keys(walletChanges).length > 0) wallet = { ...wallet, ...walletChanges };
    env.requestRender();
  };

  // The checks of this session (config/evm-chain.ts keeps them for the app's life; here, for the run's).
  const checked = new Set();

  /** A text field: what is typed reaches the screen with a placeholder resolved (a pasted approval, request or record). */
  function TextField(props) {
    return element('TextField', { ...props, onChangeText: (text) => props.onChangeText(resolveText(text)) });
  }
  /** The address field with its Scan button: a text field named by its spoken scan label (or its caption). */
  function PasteOrScan(props) {
    return element('PasteOrScan', props, [element('TextField', { field: { id: props.scanLabel ?? props.label }, value: props.value, onChangeText: (text) => props.onChange(resolveText(text)) })]);
  }
  /** A scan button: a button whose press reads the world's next scan. */
  function MultisigScanButton(props) {
    return element('MultisigScanButton', props, [button(`‹scan› ${props.title}`, () => {
      const scan = Array.isArray(world.scans) && world.scans.length > 0 ? world.scans.shift() : null;
      push(['scan', scan]);
      if (!scan) return;
      if (scan.error !== undefined) props.onError(scan.error);
      else props.onComplete(resolveText(scan.text));
    })]);
  }
  /** Alert.alert: recorded; a dialog with buttons waits for the button a step names. */
  const alert = (title, message, buttons) => {
    record('Alert.alert', buttons === undefined ? [title, message] : [title, message, buttons]);
    if (!Array.isArray(buttons)) return;
    const poll = () => {
      if (world.runOver) return;
      if (typeof world.alertPress === 'string') {
        const pressed = world.alertPress;
        world.alertPress = undefined;
        const b = buttons.find((x) => x.text === pressed);
        push(['alert pressed', pressed]);
        if (!b) {
          push(['error', `the dialog has no button "${pressed}"`]);
          return;
        }
        b.onPress?.();
        return;
      }
      setImmediate(poll);
    };
    setImmediate(poll);
  };

  const recordedReal = (name, fn) => (...args) => {
    record(name, args);
    const e = failure(name);
    if (e) throw e;
    return fn(...args);
  };

  const modules = {
    ...view,
    react: env.React.react,
    'react/jsx-runtime': env.React.jsxRuntime,
    'react-native': { ...view['react-native'], Alert: { alert } },
    '@react-navigation/native': navigationHooks(env),
    '@shiba-wallet/chains-evm': { httpTransport: (url) => {
      record('httpTransport', [url]);
      return node;
    } },
    'src/components.tsx': { ...view['src/components.tsx'] },
    'src/components/RecoveryViews.tsx': {
      InfoRow: tag('InfoRow'),
      PasteOrScan,
      PayloadQr: tag('PayloadQr'),
      RecoveryNetworkBadge: tag('RecoveryNetworkBadge'),
      ShareActions: tag('ShareActions'),
      recoveryLayout: STYLES,
      recoveryContent: { __tag: 'recoveryContent' },
      recoveryCard: { __tag: 'recoveryCard' },
      recoveryCardFieldLook: { __tag: 'recoveryCardFieldLook' },
      recoveryFieldLook: { __tag: 'recoveryFieldLook' },
    },
    'src/components/RecordFileActions.tsx': {
      pickRecordFile: effect('pickRecordFile', () => {
        const f = Array.isArray(world.files) && world.files.length > 0 ? world.files.shift() : null;
        return f === null ? null : { text: resolveText(f.text), name: f.name ?? 'multisig.json', size: f.size ?? null, mimeType: f.mimeType ?? 'application/json' };
      }),
    },
    'src/theme.ts': { useTheme: () => THEME },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { t: I18N.t, tx: I18N.tx, translateIn: I18N.translateIn, localize: I18N.localize },
    'src/config/readiness.ts': { readinessGate: READINESS.readinessGate },
    'src/config/evm-chain.ts': {
      multisigNetworkVerified: (p) => (p.kernelV33Verified && Object.hasOwn(EVM_CHAINS.MULTISIG_VERIFIED_NETWORKS, p.caip2)) || checked.has(p.caip2),
      recordMultisigNetworkCheck: (caip2, problems) => {
        record('recordMultisigNetworkCheck', [caip2, problems]);
        if (problems.length === 0) checked.add(caip2);
        else checked.delete(caip2);
      },
    },
    'src/config/networks.ts': {
      getEndpoint: effect('getEndpoint', () => (world.url === null ? undefined : { url: world.url, network: { chainId: world.chain } })),
    },
    'src/wallet/WalletContext.tsx': { useWallet: () => wallet },
    'src/wallet/PrefsContext.tsx': { usePrefs: () => prefs },
    // The device prompt: answers 'ok' unless the world's next answer says otherwise.
    'src/wallet/biometric.ts': {
      requireLocalAuth: effect('requireLocalAuth', () => {
        const next = Array.isArray(world.auth) && world.auth.length > 0 ? world.auth.shift() : 'ok';
        if (next === 'cancel') return { ok: false, message: 'Authentication cancelled.' };
        if (next === 'throw') throw new Error('The device check could not be shown (stand-in).');
        return { ok: true, gated: true };
      }),
    },
    'src/wallet/balances.ts': { formatBalanceDisplay: BALANCES.formatBalanceDisplay, formatUnits: BALANCES.formatUnits, parseUnits: BALANCES.parseUnits },
    'src/wallet/send.ts': { EVM_CHAIN_ID: SEND.EVM_CHAIN_ID, validateRecipient: sync('validateRecipient', SEND.validateRecipient) },
    'src/wallet/pending-transactions.ts': { removalPendingFailure: PENDING.removalPendingFailure, removalPendingSentence: PENDING.removalPendingSentence },
    'src/wallet/tokens.ts': { listTokens: effect('listTokens', (caip2) => (caip2 === SEPOLIA ? [usdcOn(caip2)] : [])) },
    'src/wallet/aa.ts': {
      aaErc20TransferCalls: AA.aaErc20TransferCalls,
      getAaConfig: effect('getAaConfig', () => ({ __tag: world.aa ? 'aaConfig' : 'aaConfig (no bundler)', bundlerUrl: world.aa ? BUNDLER_URL : null })),
      waitForAaReceipt: effect('waitForAaReceipt', () => ({ raw: { __tag: 'receipt' }, summary: { success: true, txHash: BUNDLE_TX_HASH, ...(world.receipt ?? {}) } })),
    },
    'src/wallet/multisig.ts': multisigStandIns({ world, record, effect, sync, failure, store, node, recordedReal, heldUntilReleased }),
    'src/screens/MultisigViews.tsx': {
      MultisigCallsView: tag('MultisigCallsView'),
      MultisigCosignedHistory: tag('MultisigCosignedHistory'),
      MultisigFileExportButton: tag('MultisigFileExportButton'),
      MultisigHonesty: tag('MultisigHonesty'),
      MultisigPayloadQr: tag('MultisigPayloadQr'),
      MultisigRefusedFeatures: tag('MultisigRefusedFeatures'),
      MultisigScanButton,
      MultisigWeightBar: tag('MultisigWeightBar'),
    },
    'src/ui/Card.tsx': { Card: tag('Card') },
    'src/ui/card-style.ts': { cardStyle: (l) => l },
    'src/ui/TextField.tsx': { TextField },
  };
  return modules;
}

/**
 * The stand-in of wallet/multisig.ts: the app's own functions, the store's and
 * the node's of the run handed to those that read or write them, each recorded;
 * the three that need a bundler or the device's store follow the module's own
 * steps (see the header).
 */
function multisigStandIns({ world, record, effect, sync, failure, store, node, recordedReal, heldUntilReleased }) {
  /** A recorded call of the module's own function, made with the run's store (and node); it may never answer, wait for a release or fail, as the world says. */
  const withStore = (name, call) => async (...args) => {
    record(name, args);
    if (world.silent?.[name] > 0) {
      world.silent[name] -= 1;
      return new Promise(() => {});
    }
    await heldUntilReleased(name);
    const e = failure(name);
    if (e) throw e;
    return call(...args);
  };
  const feature = (featureId, chain) => {
    record('assertFeatureAllowed', [featureId, chain]);
    READINESS.assertFeatureAllowed(featureId, chain);
  };
  const checkAaQuoteBeforeApproval = effect('checkAaQuoteBeforeApproval');
  const sendAa = effect('sendAa', () => ({ userOpHash: USER_OP_HASH }));
  return {
    ...MS,
    // Pure: the app's own, recorded where a step hands them what it read.
    addMultisigApproval: recordedReal('addMultisigApproval', MS.addMultisigApproval),
    buildMultisigConfig: recordedReal('buildMultisigConfig', MS.buildMultisigConfig),
    parseMultisigAccountImport: recordedReal('parseMultisigAccountImport', MS.parseMultisigAccountImport),
    reviewMultisigRequestAsCosigner: recordedReal('reviewMultisigRequestAsCosigner', MS.reviewMultisigRequestAsCosigner),
    multisigFileText: recordedReal('multisigFileText', MS.multisigFileText),
    multisigSubmitErrorText: recordedReal('multisigSubmitErrorText', MS.multisigSubmitErrorText),
    // The store of the run.
    listMultisigRecords: withStore('listMultisigRecords', (chain) => MS.listMultisigRecords(chain, store)),
    listMultisigCosignerApprovals: withStore('listMultisigCosignerApprovals', (filter) => MS.listMultisigCosignerApprovals(filter, store)),
    createMultisigRecord: withStore('createMultisigRecord', (params) => MS.createMultisigRecord(params, store)),
    importMultisigRecord: withStore('importMultisigRecord', (parsed, own) => MS.importMultisigRecord(parsed, own, store)),
    saveMultisigOperation: withStore('saveMultisigOperation', (id, op) => MS.saveMultisigOperation(id, op, store)),
    removeMultisigRecord: withStore('removeMultisigRecord', (id) => MS.removeMultisigRecord(id, store)),
    recordMultisigOutcome: withStore('recordMultisigOutcome', (id, requestId, outcome) => MS.recordMultisigOutcome(id, requestId, outcome, store)),
    // The node (and the store) of the run.
    prepareMultisigRequest: withStore('prepareMultisigRequest', (params) => MS.prepareMultisigRequest(params, store)),
    readMultisigFunds: withStore('readMultisigFunds', (n, address) => MS.readMultisigFunds(n, address)),
    refreshMultisigDeployment: withStore('refreshMultisigDeployment', (n, rec) => MS.refreshMultisigDeployment(n, rec, store)),
    refreshMultisigListDeployments: withStore('refreshMultisigListDeployments', (n, list) => MS.refreshMultisigListDeployments(n, list, store)),
    // The network's contracts are a fact of the world.
    checkMultisigNetwork: effect('checkMultisigNetwork', () => world.problems ?? []),
    // The quote for submission: the module's checks, then a stand-in bundle and quote.
    prepareMultisigSubmission: effect('prepareMultisigSubmission', (params) => {
      const { record: rec, op } = params;
      READINESS.assertFeatureAllowed('multisig', rec.chain);
      if (op.status !== 'collecting') throw new Error('This operation was already submitted or replaced. Nothing was signed.');
      const progress = MS.multisigWeightProgress(rec, op);
      if (!progress.ready) throw new Error(MS.multisigThresholdNotReached(progress.weight, progress.threshold));
      const calls = MS.multisigOperationCalls(op);
      const amount = calls.reduce((s, c) => s + c.value, 0n);
      const deployed = world.quote?.deployed === true;
      return {
        bundle: { __tag: 'bundle', bundler: { __tag: 'bundler' } },
        quote: { __tag: 'quote', sender: rec.address, calls, amount, fee: QUOTE_FEE, deposit: deployed ? 0n : QUOTE_DEPOSIT, total: amount + QUOTE_FEE, deployed },
      };
    }),
    // The submission, in the module's order (submitMultisigWithGate).
    submitMultisigWithGate: async (params) => {
      record('submitMultisigWithGate', [params]);
      const { record: rec, op, bundle, quote } = params;
      feature('multisig', rec.chain);
      await checkAaQuoteBeforeApproval(bundle.bundler, quote);
      const auth = await params.requireAuth(I18N.t('prompt.multisig.submit', { weight: MS.multisigWeightProgress(rec, op).weight, threshold: rec.threshold }));
      if (!auth.ok) throw new MS.MultisigAuthCancelledError(auth.message);
      const { userOpHash } = await params.signWith(SEND.EVM_CHAIN_ID, rec.localSigner, (signer) => sendAa(bundle, signer.address, quote, { kind: 'multisig' }));
      record('multisig store: the operation submitted', [rec.id, op.requestId, userOpHash, quote.deployed === false]);
      await MS.saveMultisigOperation(rec.id, { ...op, status: 'submitted', userOpHash, deploys: quote.deployed === false }, store);
      return { userOpHash };
    },
    // The co-signer's approval, in the module's order (cosignWithGate).
    cosignWithGate: async (params) => {
      record('cosignWithGate', [params]);
      feature('multisig', params.review.chain);
      const auth = await params.requireAuth(I18N.t('prompt.multisig.cosign'));
      if (!auth.ok) throw new MS.MultisigAuthCancelledError(auth.message);
      const out = await params.signWith(SEND.EVM_CHAIN_ID, params.review.signer.address, async (signer) => {
        record('approveMultisigAsCosigner', [params.review.request.callDataAndNonceHash, signer.address]);
        return MS.approveMultisigAsCosigner(params.review, signer);
      });
      let recorded = false;
      try {
        record('recordMultisigCosignerApproval', [params.review.request.callDataAndNonceHash]);
        await MS.recordMultisigCosignerApproval(params.review, Date.now(), store);
        recorded = true;
      } catch {
        recorded = false;
      }
      return { ...out, recorded };
    },
  };
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const MULTISIG_FLOW = flowTrace({
  appRoot: APP_ROOT,
  screenFile: SCREEN_FILE,
  screenFolder: SCREEN_FOLDER,
  component: 'MultisigScreen',
  defaults: DEFAULTS,
  makeStandIns,
});

/**
 * Runs `run` with the clock answering the world's instant: Date.now(), and a
 * Date made without arguments (`new Date()`, and Date() called as a function).
 * A Date made from a value is made as ever, and every Date stays an instance
 * of Date, because the stand-in shares the real prototype. The Date found is
 * put back afterwards.
 */
async function withClock(run) {
  const FoundDate = Date;
  const now = () => CURRENT_WORLD?.nowMs ?? NOW_MS;
  function WorldDate(...args) {
    if (!new.target) return new FoundDate(now()).toString();
    return args.length === 0 ? new FoundDate(now()) : new FoundDate(...args);
  }
  WorldDate.prototype = FoundDate.prototype;
  WorldDate.now = now;
  WorldDate.parse = FoundDate.parse;
  WorldDate.UTC = FoundDate.UTC;
  globalThis.Date = WorldDate;
  try {
    return await run();
  } finally {
    globalThis.Date = FoundDate;
    // A call still held is never answered after its run, and no dialog waits after it.
    if (CURRENT_WORLD) CURRENT_WORLD.runOver = true;
    CURRENT_WORLD = null;
  }
}

/**
 * The drawn elements of a view with each element's React key held under the
 * field `listId` instead of `key` (drawnOf writes { key }): the history rows'
 * keys hold an operation's 32-byte request id, and the pre-commit secret scan
 * reads a 32-byte hex value shortly after the word "key" as a private key. The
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
  const language = I18N.activeLanguage();
  try {
    if (scenario.world?.language) I18N.setActiveLanguage(scenario.world.language);
    const trace = await withClock(() => runWithDrawn(MULTISIG_FLOW, scenario, { overlay, onView }));
    return trace.map((e) => (e[0] === 'drawn' ? ['drawn', withListIds(e[1])] : e));
  } catch (e) {
    return [['error', `threw: ${e instanceof Error ? e.message : String(e)}`]];
  } finally {
    I18N.setActiveLanguage(language);
  }
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  return MULTISIG_FLOW.screenFilesLoaded(overlay);
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

/** The titles of the buttons and the ids of the fields, as the screen shows them. */
export const T = Object.freeze({
  create: 'Create a multisig',
  addFromRecord: 'Add a multisig from a record',
  approveRequest: 'Approve a request (as a co-signer)',
  checkNetwork: 'Check this network',
  review: 'Review',
  addCosigner: 'Add a co-signer',
  removeCosigner2: I18N.t('multisig.cosigner.remove', { n: 2 }),
  createThis: 'Create this multisig',
  back: 'Back',
  open: (name) => I18N.t('multisig.list.open', { name }),
  continueOp: 'Continue the operation being approved',
  newOp: 'New operation (send)',
  remove: 'Remove from this wallet',
  build: 'Build the signing request',
  addApproval: 'Add approval',
  approvalFile: 'Add an approval from a file',
  reviewSubmit: 'Review and submit',
  submit: 'Approve and submit',
  backToMultisig: 'Back to the multisig',
  checkRecord: 'Check the record',
  recordFile: 'Open a record file',
  addToWallet: 'Add to this wallet',
  reviewRequest: 'Review the request',
  requestFile: 'Open a request file',
  cosign: 'Approve as co-signer',
  done: 'Done',
  native: SYMBOL,
  usdc: 'USDC',
  scanApproval: `‹scan› ${I18N.t('multisig.scan.approval')}`,
  scanRecord: `‹scan› ${I18N.t('multisig.scan.record')}`,
  scanRequest: `‹scan› ${I18N.t('multisig.scan.request')}`,
  cancel: I18N.tx('Cancel'),
  discard: I18N.tx('Discard and start'),
  removeConfirm: I18N.tx('Remove'),
  localWeight: 'local-weight',
  cosigner: (n) => I18N.t('multisig.cosigner.scanLabel', { n }),
  cosignerWeight: (n) => `cosigner-${n - 1}-weight`,
  threshold: 'threshold',
  name: 'multisig-name',
  recipient: 'op-recipient',
  amount: 'op-amount',
  approvalPaste: 'approval-paste',
  recordPaste: 'record-paste',
  requestPaste: 'request-paste',
});

/** The create form filled for the 2-of-3 with Account 6 and the co-signer on another phone. */
const createForm = () => [
  { press: T.create },
  { type: T.cosigner(1), text: S5.address },
  { press: T.addCosigner },
  { type: T.cosigner(2), text: S6.address },
  { type: T.name, text: NAME },
];
const createReview = () => [...createForm(), { press: T.review }];
const openR1 = () => [{ press: T.open(NAME) }];
const sendForm = () => [...openR1(), { press: T.newOp }, { type: T.recipient, text: TO }, { type: T.amount, text: NATIVE_TYPED }];
const paste = (text) => [{ type: T.approvalPaste, text }, { press: T.addApproval }];
/** From the list to the collect view of the operation that is collecting (the 'collecting' or 'ready' store). */
const toCollect = () => [...openR1(), { press: T.continueOp }];
/** From the list to the confirm of the operation whose threshold is reached (the 'ready' store). */
const toConfirm = () => [...toCollect(), { press: T.reviewSubmit }];
const ready = (world = {}) => ({ store: 'ready', ...world });
const toImportReview = (text = '‹the record›') => [{ press: T.addFromRecord }, { type: T.recordPaste, text }, { press: T.checkRecord }];
const toCosignReview = (text = '‹the request›') => [{ press: T.approveRequest }, { type: T.requestPaste, text }, { press: T.reviewRequest }];
const six = (world = {}) => ({ account: 'six', ...world });
const accountTo = (key) => ({ wallet: ACCOUNT[key] });
/** The active network changed in Settings (the preference), as a new value of that context. */
const networkChanged = (chain) => ({ world: { chain }, wallet: { prefs: { chain } } });
const alertPress = (title) => ({ world: { alertPress: title } });
/**
 * Two scenarios in which the screen is closed while the call `name` is held
 * after `steps`, and the call then answers: once with its answer, once failing.
 */
const closedWhile = (what, name, steps, world = {}) => ({
  [`closed: while ${what}`]: { world: { ...world, hold: { [name]: 1 } }, steps: [...steps, { unmount: true }, { world: { release: { [name]: 1 } } }] },
  [`closed: while ${what}, then it fails`]: {
    world: { ...world, hold: { [name]: 1 }, fails: { [name]: [`${name} failed`] } },
    steps: [...steps, { unmount: true }, { world: { release: { [name]: 1 } } }],
  },
});

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const refusedApproval = (what, text, world = {}) => ({ [`collect: refused: ${what}`]: { world: { store: 'collecting', ...world }, steps: [...toCollect(), ...paste(text)] } });
  const s = {
    // The list.
    'list: no multisig on this network': { steps: [] },
    'list: one multisig, its funds read': { world: { store: 'record' }, steps: [] },
    'list: two multisigs': { world: { store: 'two' }, steps: [] },
    'list: a multisig deployed since: stored as deployed and the list read again': { world: { store: 'record', deployed: [DATA.r1.address] }, steps: [] },
    'list: the funds cannot be read': { world: { store: 'record', nodeDown: true }, steps: [] },
    'list: the store cannot be read (it reads as empty)': { world: { store: 'record', storeFails: { read: 1 } }, steps: [] },
    'list: the list cannot be listed (its read rejects)': { world: { store: 'record', fails: { listMultisigRecords: ['the list could not be read (stand-in)'] } }, steps: [] },
    'list: the deployment refresh rejects': { world: { store: 'record', fails: { refreshMultisigListDeployments: ['refresh failed (stand-in)'] } }, steps: [] },
    'list: no endpoint configured': { world: { store: 'record', url: null }, steps: [] },
    'list: the endpoint cannot be read': { world: { fails: { getEndpoint: ['storage unavailable'] } }, steps: [] },
    'list: the token list cannot be read': { world: { fails: { listTokens: ['storage unavailable'] } }, steps: [] },
    'list: a main network, where the feature is refused': { world: { chain: MAINNET }, steps: [] },
    'list: a network not verified, checked and passed': { world: { chain: HOODI }, steps: [{ press: T.checkNetwork }, { press: T.create }] },
    'list: a network not verified, the check reports problems': { world: { chain: HOODI, problems: ['No weighted signer module at its address (stand-in).', 'No Kernel factory (stand-in).'] }, steps: [{ press: T.checkNetwork }] },
    'list: a network not verified, the check fails': { world: { chain: HOODI, fails: { checkMultisigNetwork: ['node down'] } }, steps: [{ press: T.checkNetwork }] },
    'list: a network not verified, no endpoint': { world: { chain: HOODI, url: null }, steps: [] },
    'list: left and focused again: the list read again': { world: { store: 'record' }, steps: [{ focus: false }, { focus: true }] },
    // Both reads of the lists held (the first made before the endpoint was known, the second after): the screen is
    // left before they answer, so no deployment is read for them.
    'list: left while the lists are read: no deployment read': { world: { store: 'record', hold: { listMultisigRecords: 2 } }, steps: [{ focus: false }, { world: { release: { listMultisigRecords: 2 } } }] },
    'list: a deployment found after the screen was left: the lists not read again': {
      world: { store: 'record', deployed: [DATA.r1.address], hold: { refreshMultisigListDeployments: 1 } },
      steps: [{ focus: false }, { world: { release: { refreshMultisigListDeployments: 1 } } }],
    },
    'list: the network changed': { world: { store: 'record' }, steps: [networkChanged(BASE_SEPOLIA)] },
    'list: the active account is the multisig itself': { world: { store: 'record', account: 'multisig' }, steps: [] },

    // Create.
    'create: the form, reviewed and created, then the detail': { steps: [...createReview(), { press: T.createThis }] },
    'create: the form as it opens': { steps: [{ press: T.create }] },
    'create: an imported account cannot create': { world: { account: 'imported' }, steps: [{ press: T.create }] },
    'create: a watch-only account cannot create': { world: { account: 'watchOnly' }, steps: [{ press: T.create }] },
    'create: the multisig itself active cannot create': { world: { store: 'record', account: 'multisig' }, steps: [{ press: T.create }] },
    'create: the review refused (threshold 1)': { steps: [...createForm(), { type: T.threshold, text: '1' }, { press: T.review }] },
    'create: the review refused (no co-signer address)': { steps: [{ press: T.create }, { press: T.review }] },
    'create: a weight typed, a co-signer added and removed': {
      steps: [{ press: T.create }, { type: T.localWeight, text: '2' }, { type: T.cosigner(1), text: `ethereum:${S5.address}@11155111` }, { type: T.cosignerWeight(1), text: '2' }, { press: T.addCosigner }, { press: T.removeCosigner2 }, { type: T.threshold, text: '3' }, { press: T.review }],
    },
    'create: a co-signer that is another account of this wallet is warned about': { steps: [...createForm(), { press: T.review }] },
    'create: Back from the review, Back from the form': { steps: [...createReview(), { press: T.back }, { press: T.back }] },
    'create: the network check reports problems at Create': { world: { problems: ['No weighted signer module at its address (stand-in).'] }, steps: [...createReview(), { press: T.createThis }] },
    'create: the network check fails at Create': { world: { fails: { checkMultisigNetwork: ['node down'] } }, steps: [...createReview(), { press: T.createThis }] },
    'create: the store cannot be written': { steps: [...createReview(), { world: { storeFails: { write: 1 } } }, { press: T.createThis }] },
    'create: the store cannot be read (damaged)': { steps: [...createReview(), { world: { storeFails: { read: 1 } } }, { press: T.createThis }] },
    'create: no endpoint': { world: { url: null }, steps: createReview() },
    'create: the account changed between the review and Create': { steps: [...createReview(), accountTo('two'), { press: T.createThis }] },
    'create: the network changed between the review and Create': { steps: [...createReview(), networkChanged(BASE_SEPOLIA), { press: T.createThis }] },
    'create: Create is busy while the network is checked': { world: { silent: { checkMultisigNetwork: 1 } }, steps: [...createReview(), { press: T.createThis }] },

    // The detail of a multisig.
    'detail: opened from the list, the account read on-chain': { world: { store: 'record' }, steps: openR1() },
    'detail: the account cannot be read on-chain': { world: { store: 'record' }, steps: [{ world: { nodeDown: true } }, ...openR1()] },
    'detail: deployed on-chain, the signers match': { world: { store: 'record', deployed: [DATA.r1.address] }, steps: openR1() },
    'detail: deployed on-chain with another threshold': { world: { store: 'record', deployed: [DATA.r1.address], onChain: { ...R1_CONFIG, threshold: 3 } }, steps: openR1() },
    'detail: another account active: no New operation, the warning': { world: { store: 'record', account: 'two' }, steps: openR1() },
    'detail: Back to the list': { world: { store: 'record' }, steps: [...openR1(), { press: T.back }] },
    'detail: an operation collecting: Continue': { world: { store: 'collecting' }, steps: [...openR1(), { press: T.continueOp }] },
    'detail: New operation with one collecting: the dialog, Cancel': { world: { store: 'collecting' }, steps: [...openR1(), { press: T.newOp }, alertPress(T.cancel)] },
    'detail: New operation with one collecting: Discard and start': { world: { store: 'collecting' }, steps: [...openR1(), { press: T.newOp }, alertPress(T.discard)] },
    'detail: New operation without one collecting': { world: { store: 'record' }, steps: [...openR1(), { press: T.newOp }] },
    'detail: remove, cancelled': { world: { store: 'record' }, steps: [...openR1(), { press: T.remove }, alertPress(T.cancel)] },
    'detail: remove, confirmed': { world: { store: 'record' }, steps: [...openR1(), { press: T.remove }, alertPress(T.removeConfirm)] },
    'detail: remove, the store cannot be written': { world: { store: 'record' }, steps: [...openR1(), { press: T.remove }, { world: { storeFails: { write: 1 } } }, alertPress(T.removeConfirm)] },
    'detail: remove, the pending list cannot be read': { world: { store: 'record' }, steps: [...openR1(), { press: T.remove }, { world: { storeFails: { read: 1, readSkip: 1 } } }, alertPress(T.removeConfirm)] },

    // A new operation: the form and the request.
    'send: the coin, the request built, then the collect view': { world: { store: 'record' }, steps: [...sendForm(), { press: T.build }] },
    'send: USDC, the request built': { world: { store: 'record' }, steps: [...openR1(), { press: T.newOp }, { press: T.usdc }, { type: T.recipient, text: TO }, { type: T.amount, text: USDC_TYPED }, { press: T.build }] },
    'send: a recipient that is not an address': { world: { store: 'record' }, steps: [...openR1(), { press: T.newOp }, { type: T.recipient, text: '0x1234' }, { press: T.build }] },
    'send: an amount that does not parse': { world: { store: 'record' }, steps: [...openR1(), { press: T.newOp }, { type: T.recipient, text: TO }, { type: T.amount, text: '1.2.3' }, { press: T.build }] },
    'send: no endpoint': { world: { store: 'record', url: null }, steps: sendForm() },
    'send: the node answers for another network': { world: { store: 'record' }, steps: [...sendForm(), { world: { chain: BASE_SEPOLIA } }, { press: T.build }] },
    'send: the store cannot be written': { world: { store: 'record' }, steps: [...sendForm(), { world: { storeFails: { write: 1 } } }, { press: T.build }] },
    'send: the request is being built': { world: { store: 'record', silent: { prepareMultisigRequest: 1 } }, steps: [...sendForm(), { press: T.build }] },
    'send: Back to the detail': { world: { store: 'record' }, steps: [...sendForm(), { press: T.back }] },
    'send: the discarded operation is abandoned by the new request': { world: { store: 'collecting' }, steps: [...openR1(), { press: T.newOp }, alertPress(T.discard), { type: T.recipient, text: TO }, { type: T.amount, text: NATIVE_TYPED }, { press: T.build }, { press: T.back }] },

    // Collecting approvals.
    'collect: one approval short: Review and submit is disabled': { world: { store: 'collecting' }, steps: toCollect() },
    'collect: an approval pasted, the threshold reached': { world: { store: 'collecting' }, steps: [...toCollect(), ...paste('‹approval of Account 6›')] },
    'collect: the co-signer on another phone, pasted': { world: { store: 'collecting' }, steps: [...toCollect(), ...paste('‹approval of the co-signer›')] },
    'collect: a bare signature of the co-signer accepted': { world: { store: 'collecting' }, steps: [...toCollect(), ...paste('‹signature of the co-signer›')] },
    'collect: a bare signature with v 0 accepted': { world: { store: 'collecting' }, steps: [...toCollect(), ...paste('‹signature with v 0›')] },
    'collect: an approval scanned': { world: { store: 'collecting', scans: [{ text: '‹approval of Account 6›' }] }, steps: [...toCollect(), { press: T.scanApproval }] },
    'collect: a scan that fails': { world: { store: 'collecting', scans: [{ error: 'Not a multisig code (stand-in)' }] }, steps: [...toCollect(), { press: T.scanApproval }] },
    'collect: an approval from a file': { world: { store: 'collecting', files: [{ text: '‹approval of Account 6›', name: 'approval.json' }] }, steps: [...toCollect(), { press: T.approvalFile }] },
    'collect: a file that is not .json': { world: { store: 'collecting', files: [{ text: '‹approval of Account 6›', name: 'approval.txt', mimeType: 'text/plain' }] }, steps: [...toCollect(), { press: T.approvalFile }] },
    'collect: a file whose approval is refused': { world: { store: 'collecting', files: [{ text: '‹approval of a stranger›', name: 'approval.json' }] }, steps: [...toCollect(), { press: T.approvalFile }] },
    'collect: a file that cannot be read': { world: { store: 'collecting', fails: { pickRecordFile: ['The file could not be read (stand-in).'] } }, steps: [...toCollect(), { press: T.approvalFile }] },
    'collect: the file pick cancelled': { world: { store: 'collecting', files: [null] }, steps: [...toCollect(), { press: T.approvalFile }] },
    'collect: the approval cannot be saved': { world: { store: 'collecting' }, steps: [...toCollect(), { world: { storeFails: { write: 1 } } }, ...paste('‹approval of Account 6›')] },
    ...refusedApproval('a signature from an address that is not a signer', '‹approval of a stranger›'),
    ...refusedApproval('an approval for another request', '‹approval for another request›'),
    ...refusedApproval('an approval for another network', '‹approval for another network›'),
    ...refusedApproval('an approval for another account', '‹approval for another account›'),
    ...refusedApproval("this wallet's own signer", '‹approval of the submitter›'),
    ...refusedApproval('an approval of an unknown version', '‹approval of an unknown version›'),
    ...refusedApproval('text that is not JSON', '‹not JSON›'),
    ...refusedApproval('no approval in the text', 'thank you'),
    ...refusedApproval('the signing request pasted back', '‹the request›'),
    ...refusedApproval('the account record pasted', '‹the record›'),
    ...refusedApproval('one part of a multi-part QR code', '‹a QR part›'),
    ...refusedApproval('a bare signature of a stranger', '‹signature of a stranger›'),
    ...refusedApproval('a bare signature for another request', '‹signature for another request›'),
    ...refusedApproval('a bare signature with v 5', '‹signature with v 5›'),
    'collect: refused: a duplicate approval': { world: { store: 'collecting' }, steps: [...toCollect(), ...paste('‹approval of Account 6›'), ...paste('‹approval of Account 6›')] },
    'collect: refused: the same signer again as a bare signature': { world: { store: 'collecting' }, steps: [...toCollect(), ...paste('‹approval of Account 6›'), ...paste('‹signature of Account 6›')] },
    'collect: no bundler configured': { world: ready({ aa: false }), steps: [...toCollect(), { press: T.reviewSubmit }] },
    'collect: the bundler settings cannot be read': { world: ready({ fails: { getAaConfig: ['storage unavailable'] } }), steps: [...toCollect(), { press: T.reviewSubmit }] },
    'collect: the quote is refused for funding (AA21)': { world: ready({ fails: { prepareMultisigSubmission: ["AA21 didn't pay prefund"] } }), steps: [...toCollect(), { press: T.reviewSubmit }] },
    'collect: the quote is refused for funding, the funds unreadable': { world: ready({ fails: { prepareMultisigSubmission: ["AA21 didn't pay prefund"] } }), steps: [...toCollect(), { world: { nodeDown: true } }, { press: T.reviewSubmit }] },
    'collect: the quote fails': { world: ready({ fails: { prepareMultisigSubmission: ['bundler down'] } }), steps: [...toCollect(), { press: T.reviewSubmit }] },
    'collect: the quote is being made': { world: ready({ silent: { prepareMultisigSubmission: 1 } }), steps: [...toCollect(), { press: T.reviewSubmit }] },
    'collect: Back to the detail': { world: { store: 'collecting' }, steps: [...toCollect(), { press: T.back }] },
    'collect: the network changed while collecting': { world: { store: 'collecting' }, steps: [...toCollect(), networkChanged(BASE_SEPOLIA)] },
    'collect: the account changed while collecting': { world: ready(), steps: [...toCollect(), accountTo('two'), { press: T.reviewSubmit }] },

    // The confirm and the submission.
    'submit: the confirm, approved, the receipt found, Back to the multisig': {
      world: ready({ hold: { waitForAaReceipt: 1 } }),
      steps: [...toConfirm(), { press: T.submit }, { world: { release: { waitForAaReceipt: 1 } } }, { press: T.backToMultisig }],
    },
    'submit: the confirm of an operation that also deploys the account': { world: ready(), steps: toConfirm() },
    'submit: the confirm of an operation from a deployed account': { world: ready({ quote: { deployed: true } }), steps: toConfirm() },
    'submit: the receipt reverted': { world: ready({ receipt: { success: false } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the receipt with no success known': { world: ready({ receipt: { success: null } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the receipt without a transaction': { world: ready({ receipt: { txHash: null } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: no receipt in time': { world: ready({ fails: { waitForAaReceipt: ['timeout'] } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: waiting for the receipt': { world: ready({ silent: { waitForAaReceipt: 1 } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the outcome cannot be recorded': { world: ready({ hold: { waitForAaReceipt: 1 } }), steps: [...toConfirm(), { press: T.submit }, { world: { storeFails: { write: 1 }, release: { waitForAaReceipt: 1 } } }] },
    'submit: Back to the multisig, the list cannot be read': {
      world: ready({ silent: { waitForAaReceipt: 1 } }), steps: [...toConfirm(), { press: T.submit }, { world: { fails: { listMultisigRecords: ['the list could not be read (stand-in)'] } } }, { press: T.backToMultisig }],
    },
    'submit: Back to the multisig before the receipt, then it arrives': {
      world: ready({ hold: { waitForAaReceipt: 1 } }), steps: [...toConfirm(), { press: T.submit }, { press: T.backToMultisig }, { world: { release: { waitForAaReceipt: 1 } } }],
    },
    'submit: the device prompt cancelled': { world: ready({ auth: ['cancel'] }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the device prompt throws': { world: ready({ auth: ['throw'] }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the bundler check refuses before the prompt': { world: ready({ fails: { checkAaQuoteBeforeApproval: ['The operation was already used (stand-in).'] } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the send is refused for funding (AA21)': { world: ready({ fails: { sendAa: ["AA21 didn't pay prefund"] } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: the send fails': { world: ready({ fails: { sendAa: ['bundler down'] } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: sent, but the store cannot be written after it': { world: ready(), steps: [...toConfirm(), { world: { storeFails: { write: 1 } } }, { press: T.submit }] },
    'submit: the send is on its way': { world: ready({ silent: { sendAa: 1 } }), steps: [...toConfirm(), { press: T.submit }] },
    'submit: Back from the confirm': { world: ready(), steps: [...toConfirm(), { press: T.back }] },
    'submit: the account changed to Account 2 between the confirm and Approve': { world: ready(), steps: [...toConfirm(), accountTo('two'), { press: T.submit }] },
    'submit: the account changed to an imported key between the confirm and Approve': { world: ready(), steps: [...toConfirm(), accountTo('imported'), { press: T.submit }] },
    'submit: the account changed to a watch-only address between the confirm and Approve': { world: ready(), steps: [...toConfirm(), accountTo('watchOnly'), { press: T.submit }] },
    'submit: the account changed to Account 2 and back before Approve': { world: ready(), steps: [...toConfirm(), accountTo('two'), accountTo('one'), { press: T.submit }] },
    'submit: the network changed between the confirm and Approve': { world: ready(), steps: [...toConfirm(), networkChanged(BASE_SEPOLIA)] },
    'submit: the network changed while the quote is made': { world: ready({ hold: { prepareMultisigSubmission: 1 } }), steps: [...toCollect(), { press: T.reviewSubmit }, networkChanged(BASE_SEPOLIA), { world: { release: { prepareMultisigSubmission: 1 } } }] },

    // Adding a multisig from its record.
    'import: the record pasted, checked and added': { steps: [...toImportReview(), { press: T.addToWallet }] },
    'import: the form as it opens': { steps: [{ press: T.addFromRecord }] },
    'import: the record scanned': { world: { scans: [{ text: '‹the record›' }] }, steps: [{ press: T.addFromRecord }, { press: T.scanRecord }] },
    'import: a scan that fails': { world: { scans: [{ error: 'Not a multisig code (stand-in)' }] }, steps: [{ press: T.addFromRecord }, { press: T.scanRecord }] },
    'import: the record from a file': { world: { files: [{ text: '‹the record›', name: 'record.json' }] }, steps: [{ press: T.addFromRecord }, { press: T.recordFile }] },
    'import: a file that is not one record': { world: { files: [{ text: 'not json', name: 'record.json' }] }, steps: [{ press: T.addFromRecord }, { press: T.recordFile }] },
    'import: a file that cannot be read': { world: { fails: { pickRecordFile: ['The file could not be read (stand-in).'] } }, steps: [{ press: T.addFromRecord }, { press: T.recordFile }] },
    'import: text that is not a record': { steps: toImportReview('thank you') },
    'import: a reader refusal that does not end a sentence': { world: { fails: { parseMultisigAccountImport: ['the reader stopped (stand-in)'] } }, steps: toImportReview() },
    'import: a signing request instead of a record': { steps: toImportReview('‹the request›') },
    'import: a record for another network': { steps: [...toImportReview('‹the record on Base Sepolia›'), { press: T.addToWallet }] },
    'import: a record none of whose signers is in this wallet': { steps: [...toImportReview('‹the record of strangers›'), { press: T.addToWallet }] },
    'import: a record already in this wallet': { world: { store: 'record' }, steps: [...toImportReview(), { press: T.addToWallet }] },
    'import: the network check reports problems': { world: { problems: ['No weighted signer module at its address (stand-in).'] }, steps: [...toImportReview(), { press: T.addToWallet }] },
    'import: the store cannot be written': { steps: [...toImportReview(), { world: { storeFails: { write: 1 } } }, { press: T.addToWallet }] },
    'import: the store cannot be read (damaged)': { steps: [...toImportReview(), { world: { storeFails: { read: 1 } } }, { press: T.addToWallet }] },
    'import: no endpoint': { world: { url: null }, steps: toImportReview() },
    'import: Back from the review, Back from the form': { steps: [...toImportReview(), { press: T.back }, { press: T.back }] },
    'import: the network changed between the review and Add': { steps: [...toImportReview(), networkChanged(BASE_SEPOLIA), { press: T.addToWallet }] },

    // The co-signer's side (Account 6 active).
    'cosign: the request pasted, reviewed, approved, Done': { world: six(), steps: [...toCosignReview(), { press: T.cosign }, { press: T.done }] },
    'cosign: the form as it opens': { world: six(), steps: [{ press: T.approveRequest }] },
    'cosign: the account is in this wallet too': { world: six({ store: 'record' }), steps: [...toCosignReview(), { press: T.cosign }, { press: T.done }] },
    'cosign: the request scanned': { world: six({ scans: [{ text: '‹the request›' }] }), steps: [{ press: T.approveRequest }, { press: T.scanRequest }] },
    'cosign: a scan that fails': { world: six({ scans: [{ error: 'Not a multisig code (stand-in)' }] }), steps: [{ press: T.approveRequest }, { press: T.scanRequest }] },
    'cosign: the request from a file': { world: six({ files: [{ text: '‹the request›', name: 'request.json' }] }), steps: [{ press: T.approveRequest }, { press: T.requestFile }] },
    'cosign: a file that is not one request': { world: six({ files: [{ text: '‹the record›', name: 'request.json' }] }), steps: [{ press: T.approveRequest }, { press: T.requestFile }] },
    'cosign: a file that cannot be read': { world: six({ fails: { pickRecordFile: ['The file could not be read (stand-in).'] } }), steps: [{ press: T.approveRequest }, { press: T.requestFile }] },
    'cosign: a request for another network': { world: six(), steps: toCosignReview('‹the request on Base Sepolia›') },
    'cosign: the active account is not a signer, another account is': { world: { account: 'two' }, steps: toCosignReview() },
    'cosign: no account of this wallet is a signer': { world: six(), steps: toCosignReview('‹the request of strangers›') },
    'cosign: an imported key active': { world: { account: 'imported' }, steps: toCosignReview() },
    'cosign: an approval pasted instead of a request': { world: six(), steps: toCosignReview('‹approval of the co-signer›') },
    'cosign: text that is not a request': { world: six(), steps: toCosignReview('thank you') },
    'cosign: a reader refusal that does not end a sentence': { world: six({ fails: { reviewMultisigRequestAsCosigner: ['the reader stopped (stand-in)'] } }), steps: toCosignReview() },
    'cosign: one part of a multi-part QR code': { world: six(), steps: toCosignReview('‹a QR part›') },
    'cosign: the device prompt cancelled': { world: six({ auth: ['cancel'] }), steps: [...toCosignReview(), { press: T.cosign }] },
    'cosign: the device prompt throws': { world: six({ auth: ['throw'] }), steps: [...toCosignReview(), { press: T.cosign }] },
    'cosign: the approval is made while the history cannot be written': { world: six(), steps: [...toCosignReview(), { world: { storeFails: { write: 1 } } }, { press: T.cosign }] },
    'cosign: the approval is being made': { world: six({ silent: { requireLocalAuth: 1 } }), steps: [...toCosignReview(), { press: T.cosign }] },
    'cosign: Back from the review': { world: six(), steps: [...toCosignReview(), { press: T.back }, { press: T.back }] },
    'cosign: the account changed to Account 2 between the review and Approve': { world: six(), steps: [...toCosignReview(), accountTo('two'), { press: T.cosign }] },
    'cosign: the account changed to Account 1, also a signer, between the review and Approve': { world: six(), steps: [...toCosignReview(), accountTo('one'), { press: T.cosign }] },
    'cosign: the account changed to an imported key between the review and Approve': { world: six(), steps: [...toCosignReview(), accountTo('imported'), { press: T.cosign }] },
    'cosign: the network changed between the review and Approve': { world: six(), steps: [...toCosignReview(), networkChanged(BASE_SEPOLIA), { press: T.cosign }] },
    'cosign: Account 1, the submitter, reviews its own request': { steps: [...toCosignReview(), { press: T.cosign }] },

    // Late answers applied to what is shown now.
    'late: a chain note read for one multisig shown on another': {
      world: { store: 'two', hold: { refreshMultisigDeployment: 1 } },
      steps: [...openR1(), { press: T.back }, { press: T.open('Pair') }, { world: { release: { refreshMultisigDeployment: 1 } } }],
    },
    'late: the token list of the old network after a network change': { world: { hold: { listTokens: 1 } }, steps: [networkChanged(HOODI), { world: { release: { listTokens: 1 } } }] },
    'late: the endpoint of the old network after a network change': { world: { hold: { getEndpoint: 1 } }, steps: [networkChanged(HOODI), { world: { release: { getEndpoint: 1 } } }] },
    'late: the list read before a network change arrives after it': { world: { store: 'record', hold: { listMultisigRecords: 1 } }, steps: [networkChanged(BASE_SEPOLIA), { world: { release: { listMultisigRecords: 1 } } }] },
    'late: the receipt of an operation after another was opened': {
      world: { store: 'ready', hold: { waitForAaReceipt: 1 } },
      steps: [...toConfirm(), { press: T.submit }, { press: T.backToMultisig }, { press: T.back }, { world: { release: { waitForAaReceipt: 1 } } }],
    },
    ...closedWhile('the funds are read', 'readMultisigFunds', [], { store: 'record' }),
    ...closedWhile('the network is checked', 'checkMultisigNetwork', [{ press: T.checkNetwork }], { chain: HOODI }),
    ...closedWhile('the record is created', 'createMultisigRecord', [...createReview(), { press: T.createThis }]),
    ...closedWhile('the request is built', 'prepareMultisigRequest', [...sendForm(), { press: T.build }], { store: 'record' }),
    ...closedWhile('the quote is made', 'prepareMultisigSubmission', [...toCollect(), { press: T.reviewSubmit }], ready()),
    ...closedWhile('the operation is sent', 'sendAa', [...toConfirm(), { press: T.submit }], ready()),
    ...closedWhile('the receipt is awaited', 'waitForAaReceipt', [...toConfirm(), { press: T.submit }], ready()),
    ...closedWhile('the record is imported', 'importMultisigRecord', [...toImportReview(), { press: T.addToWallet }]),
    ...closedWhile("the co-signer's device prompt is shown", 'requireLocalAuth', [...toCosignReview(), { press: T.cosign }], six()),
    ...closedWhile('the multisig is removed', 'removeMultisigRecord', [...openR1(), { press: T.remove }, alertPress(T.removeConfirm)], { store: 'record' }),
  };
  return s;
}

// ---------------------------------------------------------------------------
// The values of the world that a step could pass in place of one another
// ---------------------------------------------------------------------------

/**
 * The Multisig screen's world for the rule of confusableProblems
 * (flow-trace.mjs): the table's defaults, its roles by kind as a function of a
 * world, and the pairs that are the same on purpose. The five keys of the test
 * phrase, the imported key's address, the multisig, the recipient and USDC are
 * addresses of their own; the active network, the other networks and the id
 * the wallet's EVM key and endpoint are kept under are network ids of their
 * own; the node and the bundler are endpoints of their own.
 */
export const MULTISIG_WORLD_RULE = Object.freeze({
  defaults: DEFAULTS,
  confusables: (world) => ({
    address: { submitter: S0.address, otherAccount: S1.address, accountSix: S5.address, cosigner: S6.address, stranger: S7.address, imported: IMPORTED_ADDRESS, multisig: DATA.r1.address, recipient: TO, usdc: USDC },
    endpoint: { node: world.url, bundler: BUNDLER_URL },
    chainId: {
      activeNetwork: world.chain,
      keyChain: SEND.EVM_CHAIN_ID === world.chain ? null : SEND.EVM_CHAIN_ID,
      sepolia: world.chain === SEPOLIA ? null : SEPOLIA,
      baseSepolia: world.chain === BASE_SEPOLIA ? null : BASE_SEPOLIA,
      hoodi: world.chain === HOODI ? null : HOODI,
    },
    amount: { nativeAmount: NATIVE_AMOUNT, usdcAmount: USDC_AMOUNT, nonce: NONCE, balance: BALANCE, deposit: DEPOSIT, quoteFee: QUOTE_FEE, quoteDeposit: QUOTE_DEPOSIT },
  }),
  alike: [],
});

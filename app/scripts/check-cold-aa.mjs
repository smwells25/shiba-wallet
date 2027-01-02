// Cold signing for a SMART ACCOUNT, the app half (phase 23 item 5), fully
// OFFLINE. It loads the exact app modules under Node's type stripping, runs
// the real engine (SmartAccountClient, the Kernel v3.3 spec, cold-userop.ts)
// against fake node and bundler transports, and checks:
//
//  - the cold-owner client (wallet/aa.ts createColdOwnerAaClient /
//    coldOwnerAaRefusal): refused before ANY request on a main network
//    (readiness 'cold-aa'), for an EIP-7702 owner, a recovered account, a
//    SimpleAccount configuration, unpinned Kernel addresses and incomplete
//    settings; never a paymaster although one is saved; CREATE2 index 0;
//  - assertColdAaBundle: 7702, multisig, passkey, sponsored, recovered and
//    other-index bundles refused before any request;
//  - the quote and the request: the request built by wallet/cold-aa.ts
//    equals the one the engine builds directly for the same quote; the
//    deploying request binds accountIndex 0; a deployed account's ECDSA root
//    is checked first; a quote yields one request (used once); a fee floor
//    above the quote, or a grown estimate, refuses before anything exists;
//  - the QR parts: "SW-CU:" only, never "SW-CS:", any order, the refusals;
//  - the signature: verified against the STORED request (a pasted part,
//    another key, another request, the request itself, an expired request);
//  - the submission: through the engine's submitColdUserOpRequest, the
//    bundler-floor check then signedFeeGuard before eth_sendUserOperation;
//    a floor move after signing refuses with the Send screen's title and
//    "the signature cannot be reused"; the 'cold-aa' operation event and the
//    pending card's title;
//  - ZERO signing: the whole flow beside a key vault over a counting
//    secure-store backend reads nothing; source pins on the module, the
//    screen and its views; the import closure reaches no key storage;
//  - the screen wiring (source), the exact strings, the readiness row;
//  - mutation checks: deliberately broken copies must fail.
//
// Every key is disposable: the public BIP-39 test mnemonic ("abandon ...
// about"). Nothing touches the network.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-cold-aa.mjs

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ethers } from 'ethers';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  COLD_USEROP_EXPIRED,
  COLD_USEROP_IS_THE_REQUEST,
  COLD_USEROP_OTHER_REQUEST,
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  KERNEL_V3_3_ECDSA_ROOT_SCHEME,
  buildColdUserOpRequest,
  buildColdUserOpSignature,
  coldUserOpFromFields,
  coldUserOpWrongSigner,
  parseColdUserOpRequest,
  predictKernelAddress,
  requiredPrefund,
  serializeColdUserOpRequest,
  toBytes,
} from '@shiba-wallet/chains-evm';
import * as aa from '../src/wallet/aa.ts';
import * as ca from '../src/wallet/cold-aa.ts';
import * as cs from '../src/wallet/cold-signing.ts';
import * as pending from '../src/wallet/pending-transactions.ts';
import { FEATURE_READINESS, featureReadiness, isFeatureAllowed, readinessRefusal } from '../src/config/readiness.ts';
import { createKeyVault } from '../src/wallet/storage.ts';
import { formatUnits } from '../src/wallet/balances.ts';
import { check, failed, memoryStore, passed, writeModuleCopies } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { partsText, screenParts } from './screen-parts.mjs';

// The English of a string-table entry (src/i18n/en.ts read by structure), with its placeholders filled:
// the sentences of wallet/broadcast-outcome.ts live only in the table.
const catalogEnglish = (key, params) => appSource.catalogText(key, 'en', params);

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolvePath(HERE, '..');
const source = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
// The Cold sign screen's files (screen-parts.mjs: the screen, its views and every file under src/screens/coldSign/),
// and their texts joined, for a pin that holds wherever in the screen the text is written. Its steps live in
// cold-sign-flow.ts and are bound to the screen's state in useColdSignFlow.ts.
const COLD_PARTS = screenParts(appSource, 'ColdSign');
const coldText = () => partsText(appSource, COLD_PARTS);
const COLD_FLOW = 'src/screens/coldSign/cold-sign-flow.ts';
const COLD_HOOK = 'src/screens/coldSign/useColdSignFlow.ts';
/** The text of `text` from `from` up to `to` (both must be found, in that order; '' otherwise). */
const between = (text, from, to) => {
  const i = text.indexOf(from);
  const j = i < 0 ? -1 : text.indexOf(to, i);
  return i < 0 || j < 0 ? '' : text.slice(i, j);
};

function thrown(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
}
async function rejection(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}

// Mutants: a broken copy of an app module, loaded from a scratch directory
// with its relative imports rewritten to the real files. Removed on exit.
const MUTANT_DIR = join(HERE, `.mutants-cold-aa-${process.pid}`);
let mutantCount = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
// A mutant that cannot be built is one FAIL line naming it; the checks that
// follow then run on the real module (so a check that the mutant is caught
// fails as well), and the suite goes on to its summary.
async function mutant(rel, ...pairs) {
  try {
    return await buildMutant(rel, ...pairs);
  } catch (e) {
    check(`a mutant of ${rel} could be built (${pairs.filter((_p, i) => i % 2 === 0).map((from) => JSON.stringify(from.slice(0, 60))).join(', ')})`, false, String(e && e.message));
    return import(pathToFileURL(join(APP_ROOT, rel)).href);
  }
}
async function buildMutant(rel, ...pairs) {
  if (rel === 'src/wallet/aa.ts') {
    // A copy of aa.ts comes with a fresh copy of each file it re-exports
    // values from (aa-submit.ts and the other modules split out of aa.ts):
    // state and imports of its own, and an anchor may lie in any of those
    // files. The copy of aa.ts keeps its name, m<n>-aa.ts, which M11 below
    // reaches.
    const list = [];
    for (let i = 0; i < pairs.length; i += 2) list.push([pairs[i], pairs[i + 1]]);
    mutantCount += 1;
    return import(writeModuleCopies({ root: APP_ROOT, dir: MUTANT_DIR, prefix: `m${mutantCount}`, rel, pairs: list }).url);
  }
  let text = source(rel);
  for (let i = 0; i < pairs.length; i += 2) {
    if (!text.includes(pairs[i])) throw new Error(`mutation anchor not found in ${rel}: ${pairs[i]}`);
    text = text.replace(pairs[i], pairs[i + 1]);
  }
  const dir = dirname(join(APP_ROOT, rel));
  const rewritten = text.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(dir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-${rel.split('/').pop()}`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}

// ---------------------------------------------------------------------------
// Keys, configuration and fake transports
// ---------------------------------------------------------------------------

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = mnemonicToSeed(TEST_MNEMONIC);
const ownerKey = evmKeyProvider.deriveAccount(seed, 0, 8); // the off-line signer's key (index 8, as the emulator pass)
const strangerKey = evmKeyProvider.deriveAccount(seed, 0, 9);
seed.fill(0);
const OWNER = ownerKey.address;
const SENDER = predictKernelAddress(OWNER, { index: 0n });
const TO = ethers.getAddress('0x2222222222222222222222222222222222222222');
const USDC = ethers.getAddress('0x1c7d4b196cb0c7b01d743fbc6116a902379c7238');
const SEPOLIA = 'eip155:11155111';
const NODE_URL = 'https://node.example/sepolia';
const BUNDLER_URL = 'https://bundler.example/sepolia';
const NOW = 1_800_000_000;
const NO_WAIT = { attempts: 1, delayMs: 0 };
const RID = (n) => '0x' + n.toString(16).padStart(32, '0');
const word = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0');
const sel = (sig) => ethers.id(sig).slice(0, 10);
const GET_NONCE = sel('getNonce(address,uint192)');
const BALANCE_OF = sel('balanceOf(address)');
const GET_ADDRESS = sel('getAddress(bytes,bytes32)');
const ROOT_VALIDATOR = sel('rootValidator()');
const ECDSA_STORAGE = sel('ecdsaValidatorStorage(address)');

function config(over = {}) {
  return {
    bundlerUrl: BUNDLER_URL,
    bundlerVerifiedAt: '2026-10-25T00:00:00.000Z',
    bundlerChainIdVerified: '11155111',
    accountType: 'kernel-v3.3',
    factory: KERNEL_V3_3.factory,
    factoryImplementation: KERNEL_V3_3.implementation,
    kernelMetaFactory: KERNEL_V3_3.metaFactory,
    kernelValidator: KERNEL_V3_3.ecdsaValidator,
    kernelAccountId: KERNEL_V3_3.accountId,
    factoryVerifiedAt: '2026-10-25T00:00:00.000Z',
    paymasterUrl: null,
    paymasterContext: null,
    paymasterVerifiedAt: null,
    bundlerUrlIgnoredReason: null,
    paymasterUrlIgnoredReason: null,
    eip7702Owners: [],
    recoveredAccounts: [],
    chain: SEPOLIA,
    ...over,
  };
}

/**
 * One fake world: the node answers the Kernel v3.3 spec, the EntryPoint and
 * the readers the quote uses; the bundler answers a fee floor, an estimate
 * and eth_sendUserOperation. `state` can be changed between steps.
 */
function world(over = {}) {
  const state = {
    deployed: false,
    nonce: 0n,
    balance: 10n ** 16n,
    deposit: 0n,
    tokenBalance: 5_000_000n,
    rootOwner: OWNER,
    rootValidatorId: '0x01' + KERNEL_V3_3.ecdsaValidator.slice(2).toLowerCase(),
    rootReadFails: false,
    floor: { slowPriority: 1_000_000n, priority: 1_000_000n, maxFee: 2_000_000n },
    estimate: { callGasLimit: 0xc350n, verificationGasLimit: 0x61a80n, preVerificationGas: 0xd6d8n },
    sends: [],
    ...over,
  };
  const calls = { node: [], bundler: [] };
  const node = async (method, params) => {
    calls.node.push(method);
    switch (method) {
      case 'eth_chainId':
        return '0xaa36a7';
      case 'eth_getCode':
        return params[0].toLowerCase() === SENDER.toLowerCase() && state.deployed ? '0x6001' : '0x';
      case 'eth_getBalance':
        return '0x' + state.balance.toString(16);
      case 'eth_getBlockByNumber':
        return { number: '0x10', baseFeePerGas: '0xe' };
      case 'eth_maxPriorityFeePerGas':
        return '0xf4240';
      case 'eth_call': {
        const { to, data } = params[0];
        if (to.toLowerCase() === ENTRYPOINT_V07.toLowerCase() && data.startsWith(GET_NONCE)) return word(state.nonce);
        if (to.toLowerCase() === ENTRYPOINT_V07.toLowerCase() && data.startsWith(BALANCE_OF)) return word(state.deposit);
        if (to.toLowerCase() === KERNEL_V3_3.factory.toLowerCase() && data.startsWith(GET_ADDRESS)) return word(BigInt(SENDER));
        if (to.toLowerCase() === USDC.toLowerCase() && data.startsWith(BALANCE_OF)) return word(state.tokenBalance);
        if (to.toLowerCase() === SENDER.toLowerCase() && data.startsWith(ROOT_VALIDATOR)) {
          if (state.rootReadFails) throw new Error('RPC error -32000: execution reverted (eth_call)');
          return state.rootValidatorId.padEnd(66, '0');
        }
        if (to.toLowerCase() === KERNEL_V3_3.ecdsaValidator.toLowerCase() && data.startsWith(ECDSA_STORAGE)) return word(BigInt(state.rootOwner));
        throw new Error(`unexpected eth_call ${to} ${data.slice(0, 10)}`);
      }
      default:
        throw new Error(`unexpected node method ${method}`);
    }
  };
  const bundler = async (method, params) => {
    calls.bundler.push(method);
    switch (method) {
      case 'rundler_maxPriorityFeePerGas':
        throw new Error('RPC error -32601: Method not found');
      case 'pimlico_getUserOperationGasPrice': {
        const f = state.floor;
        const tier = (p, m) => ({ maxPriorityFeePerGas: '0x' + p.toString(16), maxFeePerGas: '0x' + m.toString(16) });
        return { slow: tier(f.slowPriority, f.maxFee), standard: tier(f.priority, f.maxFee), fast: tier(f.priority, f.maxFee) };
      }
      case 'eth_estimateUserOperationGas':
        return {
          callGasLimit: '0x' + state.estimate.callGasLimit.toString(16),
          verificationGasLimit: '0x' + state.estimate.verificationGasLimit.toString(16),
          preVerificationGas: '0x' + state.estimate.preVerificationGas.toString(16),
        };
      case 'eth_sendUserOperation':
        state.sends.push(params[0]);
        return '0x' + 'ab'.repeat(32);
      case 'eth_getUserOperationReceipt':
        return null;
      default:
        throw new Error(`unexpected bundler method ${method}`);
    }
  };
  const transportFor = (url) => (url === BUNDLER_URL ? bundler : node);
  return { state, calls, node, bundler, transportFor };
}

function bundleFor(w, cfg = config()) {
  return aa.createColdOwnerAaClient(cfg, {
    nodeUrl: NODE_URL,
    chainId: 11155111n,
    ownerAddress: OWNER,
    transportFor: w.transportFor,
    estimateRetries: NO_WAIT,
  });
}

/** The off-line signer: signs the request's digest with `key`, as cold-signer.mjs sign-userop does. */
function signAs(key, request) {
  const sig = key.sign(toBytes(request.signingDigest));
  return buildColdUserOpSignature(request, key.address, { yParity: sig[64], r: sig.slice(0, 32), s: sig.slice(32, 64) });
}

const NATIVE = { kind: 'native', to: TO, amount: 10n ** 14n };

async function quoted(w, target = NATIVE) {
  const bundle = bundleFor(w);
  return { bundle, quote: await ca.quoteColdAa(bundle, OWNER, target) };
}

// ===========================================================================
console.log('check-cold-aa: the cold-owner client (wallet/aa.ts)');
// ===========================================================================
{
  const w = world();
  check('the watched owner\'s account is Kernel v3.3 at CREATE2 index 0 (COLD_AA_ACCOUNT_INDEX)',
    aa.COLD_AA_ACCOUNT_INDEX === 0 && ca.coldAaAccountAddress(OWNER) === predictKernelAddress(OWNER, { index: 0n }));
  check('a pinned Sepolia Kernel configuration is offered (coldOwnerAaRefusal null)', aa.coldOwnerAaRefusal(config(), OWNER) === null);
  const b = bundleFor(w, config({ paymasterUrl: 'https://paymaster.example/rpc', paymasterContext: null }));
  check('a saved paymaster is NOT used: the bundle is self-paid, Kernel v3.3, index 0, and no request was made',
    b.sponsored === false && b.accountType === 'kernel-v3.3' && b.accountIndex === 0 && w.calls.node.length + w.calls.bundler.length === 0);
  const refusals = [
    ['a main network (the readiness refusal of cold-aa)', config({ chain: 'eip155:1' }), readinessRefusal('cold-aa'), 1n],
    ['an EIP-7702 owner', config({ eip7702Owners: [OWNER] }), aa.COLD_AA_7702_REFUSAL],
    ['a recovered account attached', config({ recoveredAccounts: [{ owner: OWNER, account: TO }] }), aa.COLD_AA_RECOVERED_REFUSAL],
    ['a SimpleAccount configuration', config({ accountType: 'simple', kernelValidator: null }), aa.COLD_AA_NOT_KERNEL_REFUSAL],
    ['another factory', config({ factory: TO }), aa.COLD_AA_UNPINNED_KERNEL_REFUSAL],
    ['another ECDSA validator', config({ kernelValidator: TO }), aa.COLD_AA_UNPINNED_KERNEL_REFUSAL],
    ['no bundler', config({ bundlerUrl: null }), aa.COLD_AA_SETTINGS_INCOMPLETE],
  ];
  for (const [what, cfg, sentence, chainId] of refusals) {
    const counted = world();
    const e = thrown(() =>
      aa.createColdOwnerAaClient(cfg, {
        nodeUrl: NODE_URL,
        chainId: chainId ?? 11155111n,
        ownerAddress: OWNER,
        transportFor: counted.transportFor,
      }),
    );
    check(`refused before any request: ${what}`, e?.message === sentence && counted.calls.node.length + counted.calls.bundler.length === 0, e?.message);
  }
  check('…and the pure refusal says the same for the 7702 owner', aa.coldOwnerAaRefusal(config({ eip7702Owners: [OWNER] }), OWNER) === aa.COLD_AA_7702_REFUSAL);
  check('a configuration for another chain is refused', /not eip155:11155111/.test(thrown(() => aa.createColdOwnerAaClient(config({ chain: 'eip155:84532' }), { nodeUrl: NODE_URL, chainId: 11155111n, ownerAddress: OWNER }))?.message ?? ''));
}

// ===========================================================================
console.log('check-cold-aa: only the plain cold-owner bundle (assertColdAaBundle)');
// ===========================================================================
{
  const w = world();
  const base = bundleFor(w);
  const sevenSevenOhTwo = aa.createAaClient({ nodeUrl: NODE_URL, bundlerUrl: BUNDLER_URL, factory: KERNEL_V3_3.implementation, chainId: 11155111n, accountType: 'kernel-7702', transportFor: w.transportFor });
  const sponsored = aa.createAaClient({ nodeUrl: NODE_URL, bundlerUrl: BUNDLER_URL, factory: KERNEL_V3_3.factory, chainId: 11155111n, accountType: 'kernel-v3.3', paymaster: { url: 'https://paymaster.example/rpc', contextJson: null }, transportFor: w.transportFor });
  const cases = [
    ['an EIP-7702 bundle', sevenSevenOhTwo],
    ['a multisig bundle', { ...base, multisig: { account: TO, config: {}, index: 0n, submitter: OWNER } }],
    ['a passkey bundle', { ...base, passkey: { account: SENDER } }],
    ['a sponsored bundle (a paymaster)', sponsored],
    ['a recovered bundle', { ...base, recovered: { account: TO } }],
    ['another account index (a phrase account\'s salt)', { ...base, accountIndex: 3 }],
  ];
  for (const [what, bundle] of cases) {
    const before = w.calls.node.length + w.calls.bundler.length;
    const e = await rejection(() => ca.quoteColdAa(bundle, OWNER, NATIVE));
    check(`refused before any request: ${what}`, e?.message === ca.COLD_AA_BUNDLE_REFUSAL && w.calls.node.length + w.calls.bundler.length === before, e?.message);
  }
}

// ===========================================================================
console.log('check-cold-aa: the quote and the request');
// ===========================================================================
let deployingRequest;
{
  const w = world();
  const { bundle, quote } = await quoted(w);
  // Phase 29 item 1 (a): 50,000 call + 400,000 verification + the 40,000
  // deposit top-up headroom (deposit 0) + 55,000 preVerification = 545,000
  // gas; the 1 % margin is 5,450 gas.
  check('the quote is the Send screen\'s smart-account quote: self-paid, not deployed, the predicted sender, fee = (gas + the 1 % margin) × max fee',
    quote.kind === 'aa' && !quote.sponsored && quote.deployed === false && quote.sender === SENDER &&
      quote.callGasLimit + quote.verificationGasLimit + quote.preVerificationGas === 545_000n && quote.depositTopUpHeadroom === 40_000n &&
      quote.gasMargin?.estimateGasTotal === 545_000n && quote.gasMargin?.margin === 5_450n && quote.gasMargin?.percent === aa.AA_GAS_ESTIMATE_MARGIN_PERCENT &&
      quote.fee === (545_000n + 5_450n) * quote.maxFeePerGas);
  check('…priced at the bundler floor + 100% (the Send screen\'s headroom)', quote.maxPriorityFeePerGas === 2_000_000n && quote.maxFeePerGas >= 4_000_000n, `${quote.maxPriorityFeePerGas} / ${quote.maxFeePerGas}`);
  const sendsBefore = w.state.sends.length;
  const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(1) });
  deployingRequest = request;
  // The engine, directly, for the same quote (a fresh client on the same world).
  const fees = { maxFeePerGas: quote.maxFeePerGas, maxPriorityFeePerGas: quote.maxPriorityFeePerGas };
  const engineBundle = bundleFor(w);
  const prepared = await engineBundle.client.prepareUserOperationForExternalSigner(OWNER, quote.calls, fees, { scheme: KERNEL_V3_3_ECDSA_ROOT_SCHEME });
  const direct = buildColdUserOpRequest(prepared, {
    summary: ca.coldAaSummary({ quote, owner: OWNER, worstCaseFee: requiredPrefund(prepared.userOp), nativeSymbol: 'test ETH' }),
    accountIndex: 0n,
    nowSeconds: NOW,
    requestId: RID(1),
  });
  check('the request equals the one the engine builds directly for the same quote (byte for byte)', serializeColdUserOpRequest(request) === serializeColdUserOpRequest(direct));
  check('…it deploys the account: accountIndex "0", the meta factory, sender = the CREATE2 prediction, nonce key 0',
    request.accountIndex === '0' && request.userOp.factory === KERNEL_V3_3.metaFactory && request.sender === SENDER && request.nonceKey === '0' && request.owner === OWNER);
  check('…no paymaster, the quoted fees exactly, lifetime 30 minutes', request.userOp.paymaster === null && request.userOp.maxFeePerGas === String(quote.maxFeePerGas) &&
    request.userOp.maxPriorityFeePerGas === String(quote.maxPriorityFeePerGas) && Number(request.expiresAt) - Number(request.createdAt) === 30 * 60);
  check('…the signed worst case is at most the reviewed fee: with the estimate unchanged it is the fee less the margin (5,450 gas)',
    requiredPrefund(prepared.userOp) === quote.fee - 5_450n * quote.maxFeePerGas);
  check('…it survives the signer\'s strict parser', serializeColdUserOpRequest(parseColdUserOpRequest(serializeColdUserOpRequest(request))) === serializeColdUserOpRequest(request));
  check('…and nothing was sent to the bundler', w.state.sends.length === sendsBefore);
  check('the summary (exact)', request.summary ===
    `Smart-account operation from ${SENDER} (owner ${OWNER}): send 0.0001 test ETH to ${TO}; this operation also deploys the smart account. ` +
      `Network fee at most ${formatUnits(requiredPrefund(prepared.userOp), 18, 18)} test ETH, paid by the smart account.`, request.summary);
  const again = await rejection(() => ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  check('a quote yields ONE request: the second is refused as already used (aa.ts claimQuoteForSubmission)', again?.message === aa.AA_QUOTE_ALREADY_USED);
  check('the expiry line (exact; 30 minutes after 1,800,000,000)', ca.coldAaExpiryLine(request) === 'Expires at 08:30 UTC. After that the signature is refused and a new request must be prepared.', ca.coldAaExpiryLine(request));
  check('coldAaRequestExpired: false at the expiry second, true one second later', !ca.coldAaRequestExpired(request, NOW + 1800) && ca.coldAaRequestExpired(request, NOW + 1801));

  // A token send.
  const wt = world();
  const tq = await quoted(wt, { kind: 'erc20', token: { contract: USDC, recipient: TO, symbol: 'USDC', decimals: 6, chainCaip2: SEPOLIA, amount: 1_500_000n } });
  const treq = await ca.prepareColdAaRequest({ bundle: tq.bundle, owner: OWNER, quote: tq.quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(2) });
  check('a USDC send: one transfer call, the summary names the token and its contract', tq.quote.token?.symbol === 'USDC' && tq.quote.calls.length === 1 &&
    treq.summary.includes(`send 1.5 USDC (token contract ${USDC}) to ${TO}`));
}
{
  // A deployed account: accountIndex null; the ECDSA root is checked before the bundler.
  const w = world({ deployed: true, nonce: 3n });
  const { bundle, quote } = await quoted(w);
  const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
  check('a deployed account (dev index 8\'s on the emulator): no factory, accountIndex null, "Already deployed", nonce 3',
    quote.deployed === true && request.accountIndex === null && request.userOp.factory === null && request.userOp.nonce === '3');
  check('…and its summary does not say it deploys', !request.summary.includes('deploys'));
  for (const [what, over, sentence] of [
    ['another ECDSA owner', { rootOwner: TO }, ca.coldAaRootChanged(SENDER, OWNER)],
    ['another root validator', { rootValidatorId: '0x01' + '11'.repeat(20) }, ca.coldAaRootChanged(SENDER, OWNER)],
    ['an unreadable root', { rootReadFails: true }, ca.COLD_AA_ROOT_UNREADABLE],
  ]) {
    const wr = world({ deployed: true, ...over });
    const e = await rejection(() => quoted(wr));
    check(`a deployed account with ${what} is refused before any bundler request`, e?.message === sentence && wr.calls.bundler.length === 0, e?.message);
  }
}
{
  // The fee checks before the request exists.
  const w = world();
  const { bundle, quote } = await quoted(w);
  w.state.floor = { slowPriority: 9_000_000n, priority: 9_000_000n, maxFee: 20_000_000n };
  const estimatesBefore = w.calls.bundler.filter((m) => m === 'eth_estimateUserOperationGas').length;
  const e = await rejection(() => ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  const d = ca.describeColdAaError(e, 'prepare', { deployed: false });
  check('a bundler floor above the quote: AaFeeRoseError("floor") before the engine prepares anything', e instanceof aa.AaFeeRoseError && e.reason === 'floor' &&
    w.calls.bundler.filter((m) => m === 'eth_estimateUserOperationGas').length === estimatesBefore);
  check('…shown with the Send screen\'s title and back to the form', d.title === aa.AA_FEE_ROSE_TITLE && d.back === true && d.detail.endsWith(aa.AA_FEE_ROSE_NEXT_STEP));
  w.state.floor = { slowPriority: 1_000_000n, priority: 1_000_000n, maxFee: 2_000_000n };
  const again = await rejection(() => ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  check('…the refused quote was not claimed (a floor refusal leaves it usable, as checkAaQuoteBeforeApproval does)', again === null);

  const w2 = world();
  const q2 = await quoted(w2);
  w2.state.estimate = { ...w2.state.estimate, verificationGasLimit: w2.state.estimate.verificationGasLimit * 2n };
  const e2 = await rejection(() => ca.prepareColdAaRequest({ bundle: q2.bundle, owner: OWNER, quote: q2.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  check('an estimate that grew since the review: refused by signedFeeGuard (title "The gas estimate grew")',
    e2 instanceof aa.AaFeeRoseError && e2.reason === 'gas' && ca.describeColdAaError(e2, 'prepare', { deployed: false }).title === aa.AA_GAS_GREW_TITLE);

  // Phase 29 item 1 (a): growth up to the margin is accepted at "Show" with
  // the fresh limits, and the request's summary states that real worst case;
  // one gas more is refused by the check before "Show", before the engine
  // prepares anything.
  const wm = world();
  const qm = await quoted(wm);
  wm.state.estimate = { ...wm.state.estimate, verificationGasLimit: wm.state.estimate.verificationGasLimit + 5_450n };
  const rm = await ca.prepareColdAaRequest({ bundle: qm.bundle, owner: OWNER, quote: qm.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
  const opm = coldUserOpFromFields(rm.sender, rm.userOp);
  check('phase 29 item 1 (a): an estimate grown by exactly the margin (5,450 gas) is accepted at "Show": the fresh limits, worst case = the displayed fee, stated in the summary',
    opm.verificationGasLimit === 400_000n + 5_450n + 40_000n && requiredPrefund(opm) === qm.quote.fee &&
      rm.summary.endsWith(`Network fee at most ${formatUnits(qm.quote.fee, 18, 18)} test ETH, paid by the smart account.`), rm.summary);
  const wo = world();
  const qo = await quoted(wo);
  wo.state.estimate = { ...wo.state.estimate, verificationGasLimit: wo.state.estimate.verificationGasLimit + 5_451n };
  const estimatesAt = wo.calls.bundler.filter((m) => m === 'eth_estimateUserOperationGas').length;
  const eo = await rejection(() => ca.prepareColdAaRequest({ bundle: qo.bundle, owner: OWNER, quote: qo.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  const reused = await rejection(() => ca.prepareColdAaRequest({ bundle: qo.bundle, owner: OWNER, quote: qo.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  check('phase 29 item 1 (a): one gas more (5,451) is refused before "Show" by the pre-check (reason gas, each time with one estimate and no engine preparation; the refused quote is not claimed)',
    eo instanceof aa.AaFeeRoseError && eo.reason === 'gas' &&
      wo.calls.bundler.filter((m) => m === 'eth_estimateUserOperationGas').length === estimatesAt + 2 &&
      reused instanceof aa.AaFeeRoseError && reused.reason === 'gas', eo?.message);

  const w3 = world();
  const q3 = await quoted(w3);
  w3.state.deployed = true;
  const e3 = await rejection(() => ca.prepareColdAaRequest({ bundle: q3.bundle, owner: OWNER, quote: q3.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  check('a deployment that changed between the review and the request is refused (COLD_AA_DEPLOYMENT_CHANGED)', e3?.message === ca.COLD_AA_DEPLOYMENT_CHANGED, e3?.message);

  const e4 = await rejection(() => ca.prepareColdAaRequest({ bundle: q3.bundle, owner: OWNER, quote: { ...q3.quote, sponsored: true }, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  const e5 = await rejection(() => ca.prepareColdAaRequest({ bundle: q3.bundle, owner: OWNER, quote: { ...q3.quote, tokenGas: { source: 'circle' } }, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  const e6 = await rejection(() => ca.prepareColdAaRequest({ bundle: q3.bundle, owner: OWNER, quote: { ...q3.quote, passkey: true }, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  const e7 = await rejection(() => ca.prepareColdAaRequest({ bundle: q3.bundle, owner: OWNER, quote: { ...q3.quote, eip7702: { upgrade: true, delegate: TO } }, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
  check('sponsored and token-fee quotes refused (COLD_AA_SELF_PAID_ONLY); passkey and 7702 quotes refused (COLD_AA_BUNDLE_REFUSAL)',
    e4?.message === ca.COLD_AA_SELF_PAID_ONLY && e5?.message === ca.COLD_AA_SELF_PAID_ONLY && e6?.message === ca.COLD_AA_BUNDLE_REFUSAL && e7?.message === ca.COLD_AA_BUNDLE_REFUSAL);
}

// ===========================================================================
console.log('check-cold-aa: the QR parts ("SW-CU:", never "SW-CS:")');
// ===========================================================================
{
  const payload = serializeColdUserOpRequest(deployingRequest);
  const parts = ca.splitColdAaQrParts(payload) ?? [];
  check(`a deploying request (${payload.length} bytes) is 2–3 parts, every one "SW-CU:<n>/<total>:" within 858 bytes`,
    parts.length >= 2 && parts.length <= 3 && parts.every((p, i) => p.startsWith(`SW-CU:${i + 1}/${parts.length}:`) && Buffer.byteLength(p) <= 858), String(parts.length));
  check('…none uses the regular cold-signing prefix "SW-CS:" or the multisig\'s "SW-MS:"', parts.every((p) => !p.startsWith('SW-CS:') && !p.startsWith('SW-MS:')) && ca.COLD_AA_QR_PART_PREFIX === 'SW-CU:');
  let scan = null;
  let out = null;
  for (const p of [...parts].reverse()) {
    const r = ca.acceptColdAaQrScan(scan, p);
    if (r.kind === 'complete') out = r.text;
    else scan = r.scan;
  }
  check('…read back in reverse order, the parts join to the exact payload', out === payload);
  const csPart = (cs.splitColdSignQrParts('x'.repeat(2000)) ?? [])[0];
  const mid = ca.acceptColdAaQrScan(null, parts[0]);
  check('a regular cold-signing part never joins a smart-account code (refused mid-collection)', mid.kind === 'partial' && /not part of the code being read/.test(thrown(() => ca.acceptColdAaQrScan(mid.scan, csPart))?.message ?? ''));
  const regular = cs.acceptColdSignQrScan(null, parts[0]);
  check('…and the regular scanner treats a "SW-CU:" part as plain text (it never completes as its parts), which the signature check then refuses',
    regular.kind === 'complete' && regular.text === parts[0]);
  check('a damaged "SW-CU:" part has its own sentence', thrown(() => ca.acceptColdAaQrScan(null, 'SW-CU:3/2:abc'))?.message === ca.COLD_AA_QR_DAMAGED);
  check('the part captions (exact)', ca.coldAaQrPartCaption(0, 3) === 'Smart-account signing request — part 1 of 3' && ca.coldAaQrPartCaption(0, 1) === 'Smart-account signing request');
}

// ===========================================================================
console.log('check-cold-aa: the signature and the submission');
// ===========================================================================
{
  const w = world();
  const { bundle, quote } = await quoted(w);
  const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(3) });
  const good = signAs(ownerKey, request);
  check('the owner\'s signature passes the local check against the STORED request', ca.verifyColdAaSignature(good, request, NOW).signer === OWNER);
  const part = (ca.splitColdAaQrParts('y'.repeat(2000)) ?? [])[0];
  check('a pasted part is refused', /This is part 1 of \d+ of a multi-part QR code/.test(thrown(() => ca.verifyColdAaSignature(part, request, NOW))?.message ?? ''));
  check('another key\'s signature is refused (the engine\'s sentence)', thrown(() => ca.verifyColdAaSignature(signAs(strangerKey, request), request, NOW))?.message === coldUserOpWrongSigner(strangerKey.address, OWNER));
  const otherReq = await (async () => {
    const wo = world();
    const q = await quoted(wo);
    return ca.prepareColdAaRequest({ bundle: q.bundle, owner: OWNER, quote: q.quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(4) });
  })();
  check('a signature for another request is refused', thrown(() => ca.verifyColdAaSignature(signAs(ownerKey, otherReq), request, NOW))?.message === COLD_USEROP_OTHER_REQUEST);
  check('the request scanned instead of its signature is refused', thrown(() => ca.verifyColdAaSignature(serializeColdUserOpRequest(request), request, NOW))?.message === COLD_USEROP_IS_THE_REQUEST);
  check('after the expiry the check refuses with the engine\'s COLD_USEROP_EXPIRED', thrown(() => ca.verifyColdAaSignature(good, request, NOW + 1801))?.message === COLD_USEROP_EXPIRED);
  check('a bad scan keeps the request (back false); an expired one does not (back true)',
    ca.describeColdAaError(thrown(() => ca.verifyColdAaSignature(signAs(strangerKey, request), request, NOW)), 'submit', { deployed: false }).back === false &&
      ca.describeColdAaError(thrown(() => ca.verifyColdAaSignature(good, request, NOW + 1801)), 'submit', { deployed: false }).back === true);

  // Expired at submission: nothing goes to the bundler.
  const e1 = await rejection(() => ca.submitColdAa({ bundle, request, quote, signatureText: good, nowSeconds: NOW + 1801 }));
  check('an expired request is refused at submission with nothing sent', e1?.message === COLD_USEROP_EXPIRED && w.state.sends.length === 0);
  // Fees that differ from the reviewed quote.
  const e2 = await rejection(() => ca.submitColdAa({ bundle, request, quote: { ...quote, maxFeePerGas: quote.maxFeePerGas + 1n }, signatureText: good, nowSeconds: NOW }));
  check('a request whose fees differ from the reviewed quote is refused (COLD_AA_FEES_DIFFER)', e2?.message === ca.COLD_AA_FEES_DIFFER && w.state.sends.length === 0);
  // The floor rose after signing: a fresh request, never a reprice.
  w.state.floor = { slowPriority: 9_000_000n, priority: 9_000_000n, maxFee: 20_000_000n };
  const e3 = await rejection(() => ca.submitColdAa({ bundle, request, quote, signatureText: good, nowSeconds: NOW }));
  const d3 = ca.describeColdAaError(e3, 'submit', { deployed: false, sender: SENDER });
  check('a floor that rose after signing: refused before eth_sendUserOperation (AaFeeRoseError "floor")', e3 instanceof aa.AaFeeRoseError && e3.reason === 'floor' && w.state.sends.length === 0);
  check('…with the Send screen\'s title, "the signature cannot be reused", never "Nothing was signed", back to the form',
    d3.title === aa.AA_FEE_ROSE_TITLE && d3.detail.endsWith(ca.COLD_AA_FEE_ROSE_AFTER_SIGNING) && !d3.detail.includes(aa.AA_FEE_ROSE_NEXT_STEP) && d3.back === true, d3.detail);
  check('…the bundler\'s own floor refusal reads the same title', ca.describeColdAaError(new Error('RPC error -32602: maxPriorityFeePerGas must be at least 32305086'), 'submit', { deployed: false }).title === aa.AA_FEE_ROSE_TITLE);
  w.state.floor = { slowPriority: 1_000_000n, priority: 1_000_000n, maxFee: 2_000_000n };

  // Success: one eth_sendUserOperation, the 'cold-aa' event, the pending card.
  const events = [];
  const off = aa.addAaOperationSentListener((ev) => {
    events.push(ev);
  });
  const store = memoryStore();
  const offRecorder = aa.addAaOperationSentListener(pending.pendingUserOpRecorder(store));
  const sent = await ca.submitColdAa({ bundle, request, quote, signatureText: good, nowSeconds: NOW });
  off();
  offRecorder();
  const op = w.state.sends[0];
  const sig = ethers.Signature.from(JSON.parse(good));
  check('accepted: exactly one eth_sendUserOperation, signature r‖s‖(27 + yParity), the request\'s fees',
    w.state.sends.length === 1 && op.signature.toLowerCase() === (sig.r + sig.s.slice(2) + (27 + sig.yParity).toString(16)).toLowerCase() &&
      BigInt(op.maxFeePerGas) === quote.maxFeePerGas && sent.userOpHash === '0x' + 'ab'.repeat(32));
  check('…the recovered signer over the signing digest is the owner (ethers)', ethers.recoverAddress(request.signingDigest, sig) === OWNER);
  check('…one operation event with kind "cold-aa", the smart account as sender, the watched owner as owner, on Sepolia',
    events.length === 1 && events[0].kind === 'cold-aa' && events[0].sender === SENDER && events[0].owner === OWNER && events[0].chain === SEPOLIA && events[0].resend === null);
  await new Promise((r) => setTimeout(r, 10));
  const ops = pending.userOpsFor((await pending.loadPendingRegistry(store)).records, SEPOLIA, OWNER);
  check('…the pending card records it: "Smart-account operation 0x… from an off-line signer." (no Speed up / Cancel, no "Send again")',
    ops.length === 1 && ops[0].origin === 'cold-aa' && pending.userOpCardTitle(ops[0]) === `Smart-account operation ${pending.shortHash(sent.userOpHash)} from an off-line signer.` &&
      !pending.userOpCanBeSentAgain(ops[0]), JSON.stringify(ops));
  check('…its retry sentence (exact)', pending.USEROP_RETRY_SENTENCES['cold-aa'] ===
    'To try again, open Send with an off-line signer, review the send again and have the new request signed; nothing is resent from here.');
  // The nonce moved meanwhile (another operation used it): the engine's chain check.
  const w5 = world();
  const q5 = await quoted(w5);
  const r5 = await ca.prepareColdAaRequest({ bundle: q5.bundle, owner: OWNER, quote: q5.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
  w5.state.nonce = 1n;
  const e5 = await rejection(() => ca.submitColdAa({ bundle: q5.bundle, request: r5, quote: q5.quote, signatureText: signAs(ownerKey, r5), nowSeconds: NOW }));
  check('a nonce used by another operation: the engine refuses (ExternalSignatureError), nothing sent, back to the form',
    e5?.name === 'ExternalSignatureError' && w5.state.sends.length === 0 && ca.describeColdAaError(e5, 'submit', { deployed: false }).back === true, e5?.message);
}

// ===========================================================================
console.log('check-cold-aa: a submission with no answer from the bundler (phase 23 item 8)');
// ===========================================================================
{
  const { mock } = await import('node:test');
  const { httpTransport, BROADCAST_TIMEOUT_MS } = await import('@shiba-wallet/chains-evm');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const realSetTimeout = globalThis.setTimeout;
  const w = world();
  let reachedResolve;
  const reached = new Promise((r) => (reachedResolve = r));
  const store = memoryStore();
  let atSend = null;
  let sendRequests = 0;
  const silentFetch = async (_url, init) => {
    const { method, params, id } = JSON.parse(init.body);
    if (method === 'eth_sendUserOperation') {
      sendRequests += 1;
      atSend = store.map ? store.map.get(pending.PENDING_TX_KEY) ?? null : await store.getItem(pending.PENDING_TX_KEY);
      reachedResolve();
      return new Promise(() => undefined);
    }
    let body;
    try {
      body = { jsonrpc: '2.0', id, result: await w.bundler(method, params) };
    } catch (e) {
      body = { jsonrpc: '2.0', id, error: { code: -32601, message: e.message.replace(/^RPC error -?\d+: /, '') } };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const httpBundler = httpTransport(BUNDLER_URL, silentFetch);
  w.transportFor = (url) => (url === BUNDLER_URL ? httpBundler : w.node);
  const { bundle, quote } = await quoted(w);
  const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(9) });
  const good = signAs(ownerKey, request);
  const offRec = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(store));
  const events = [];
  const off = aa.addAaOperationSentListener((ev) => void events.push(ev));
  mock.timers.enable({ apis: ['setTimeout'] });
  let err;
  try {
    const p = ca.submitColdAa({ bundle, request, quote, signatureText: good, nowSeconds: NOW }).then(() => null, (e) => e);
    await Promise.race([reached, new Promise((r) => realSetTimeout(r, 5_000))]);
    mock.timers.tick(BROADCAST_TIMEOUT_MS);
    err = await p;
  } finally {
    mock.timers.reset();
  }
  offRec();
  off();
  const listed = atSend ? pending.parseRegistry(atSend).records.filter((r) => r.kind === 'userop') : [];
  check('listed BEFORE eth_sendUserOperation under the request\'s own userOpHash, origin cold-aa, the watched owner',
    listed.length === 1 && listed[0].userOpHash === request.userOpHash.toLowerCase() && listed[0].origin === 'cold-aa' && listed[0].owner === OWNER.toLowerCase());
  check('no answer in 60 s: an unknown outcome under that hash, the record kept, no operation event',
    err?.name === 'BroadcastOutcomeUnknownError' && err.kind === 'userop' && err.hash === request.userOpHash.toLowerCase() && err.recorded === true && events.length === 0);
  const d = ca.describeColdAaError(err, 'submit', { deployed: false, sender: SENDER });
  check('described with the outcome-unknown title and the operation sentence, back to the form, never "not sent"',
    d.title === catalogEnglish('broadcast.unknown.title') && d.detail.startsWith(catalogEnglish('broadcast.userop.unknown', { seconds: 60 })) && d.back === true && !/not sent|nothing was sent/i.test(d.title + d.detail));
  const again = await rejection(() => ca.submitColdAa({ bundle, request, quote, signatureText: good, nowSeconds: NOW }));
  check('the same signed request cannot be submitted again from this phone (no second request)', again?.name === 'BroadcastAlreadyHandedOverError' && sendRequests === 1);
  check('…described with its own title, back to the form', ca.describeColdAaError(again, 'submit', { deployed: false }).title === catalogEnglish('broadcast.handedOver.title') && ca.describeColdAaError(again, 'submit', { deployed: false }).back === true);
}

// ===========================================================================
console.log('check-cold-aa: an error answer, then the operation found by its hash (aa.ts AaSubmission)');
// ===========================================================================
// After an error answer to eth_sendUserOperation, the bundler's lookup by the
// device's userOpHash finds the operation (aa.ts submitWithPendingRecord):
// submitColdAa answers with that hash and the signed operation the hook
// received (the one that went on the wire), and announces it once as
// 'cold-aa'. Each choice has a mutant of cold-aa.ts that fails the check.
{
  const run = async (mod, rid) => {
    const w = world();
    const lookups = [];
    const answering = async (method, params) => {
      if (method === 'eth_sendUserOperation') {
        w.state.sends.push(params[0]);
        throw new Error('RPC error -32602: AA25 invalid account nonce (eth_sendUserOperation)');
      }
      if (method === 'eth_getUserOperationByHash') {
        lookups.push(params[0]);
        return { userOperation: { sender: SENDER }, entryPoint: ENTRYPOINT_V07 };
      }
      return w.bundler(method, params);
    };
    w.transportFor = (url) => (url === BUNDLER_URL ? answering : w.node);
    const events = [];
    const off = aa.addAaOperationSentListener((ev) => void events.push(ev));
    try {
      const { bundle, quote } = await quoted(w);
      const request = await mod.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(rid) });
      const result = await mod.submitColdAa({ bundle, request, quote, signatureText: signAs(ownerKey, request), nowSeconds: NOW }).then((x) => x, (e) => ({ error: e }));
      return { result, events, lookups, request, wire: w.state.sends };
    } catch (e) {
      return { result: { error: e }, events, lookups, request: null, wire: w.state.sends };
    } finally {
      off();
    }
  };
  const hex = (bytes) => '0x' + Buffer.from(bytes ?? []).toString('hex');
  const foundOk = (r) =>
    r.lookups.length === 1 && r.wire.length === 1 && r.request !== null &&
    r.result?.userOpHash === r.lookups[0] && r.lookups[0].toLowerCase() === r.request.userOpHash.toLowerCase() &&
    r.result.userOp instanceof Object && hex(r.result.userOp.signature) === r.wire[0].signature.toLowerCase() &&
    JSON.stringify(Object.keys(r.result)) === '["userOpHash","userOp"]' &&
    r.events.length === 1 && r.events[0].kind === 'cold-aa' && r.events[0].userOpHash === r.lookups[0];
  const detail = (r) => `${r.result?.error?.message ?? 'no error'} lookups=${r.lookups.length} sends=${r.wire.length} events=${r.events.length}`;
  const NAME_FOUND = 'submitColdAa, found after an error answer: the device userOpHash and the signed operation that went on the wire, announced once as cold-aa';
  const found = await run(ca, 31);
  check(NAME_FOUND, foundOk(found), detail(found));
  const caughtBy = async (name, from, to, rid) => {
    let r;
    try {
      r = await run(await mutant('src/wallet/cold-aa.ts', from, to), rid);
    } catch (e) {
      check(name, false, `the mutant could not be run: ${e?.message ?? e}`);
      return;
    }
    check(name, !foundOk(r), detail(r));
  };
  await caughtBy(`MUTANT (an operation found after an error answer treated as refused) is caught: "${NAME_FOUND}" fails`,
    "  const result = submitted.accepted === 'answer' ? submitted.result : { userOpHash: submitted.userOpHash, userOp: submitted.userOp };\n",
    "  if (submitted.accepted !== 'answer') throw new Error('refused');\n  const result = submitted.result;\n", 32);
  await caughtBy(`MUTANT (the found operation answered without its signature) is caught: "${NAME_FOUND}" fails`,
    "{ userOpHash: submitted.userOpHash, userOp: submitted.userOp }",
    "{ userOpHash: submitted.userOpHash, userOp: { ...submitted.userOp, signature: new Uint8Array(0) } }", 33);
}

// ===========================================================================
console.log('check-cold-aa: Submit while an earlier operation of this phone waits (slice p29-G)');
// ===========================================================================
{
  const PKEY = 'shiba-wallet.pending-tx.v1';
  const seeded = (nonce) => {
    const st = memoryStore();
    st.setItem(PKEY, JSON.stringify({ version: 1, records: [{ kind: 'userop', chain: 'eip155:11155111', userOpHash: '0x' + 'e1'.repeat(32), sender: SENDER.toLowerCase(), owner: OWNER.toLowerCase(), sentAt: Date.now() - 1000, resend: null, origin: 'send', nonceKey: '0', nonce: nonce.toString() }] }));
    return st;
  };
  {
    // The earlier operation was sent after Show with the very nonce the off-line signer signed.
    const w = world({ nonce: 4n });
    const { bundle, quote } = await quoted(w);
    const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(21) });
    const offRec = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(seeded(4n)));
    const e = await rejection(() => ca.submitColdAa({ bundle, request, quote, signatureText: signAs(ownerKey, request), nowSeconds: NOW }));
    offRec();
    const d = ca.describeColdAaError(e, 'submit', { deployed: false, sender: SENDER });
    check('the waiting operation holds the request\'s own nonce: refused with COLD_AA_SAME_PLACE, nothing sent, back to the form (the request is dead once that one is included)',
      e?.message === ca.COLD_AA_SAME_PLACE && w.state.sends.length === 0 && d.back === true && d.title === catalogEnglish('sessions.notSent') && !/nothing was signed/i.test(d.detail));
  }
  {
    // An earlier, lower place still waits: this request can follow it.
    const w = world({ nonce: 4n });
    const { bundle, quote } = await quoted(w);
    const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(22) });
    w.state.nonce = 3n; // the lane still reads the earlier operation's place
    const offRec = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(seeded(3n)));
    const e = await rejection(() => ca.submitColdAa({ bundle, request, quote, signatureText: signAs(ownerKey, request), nowSeconds: NOW }));
    offRec();
    const d = ca.describeColdAaError(e, 'submit', { deployed: false, sender: SENDER });
    check('an earlier operation at a lower place still waits: refused (AaLaneBusyError, the signed form), nothing sent',
      aa.isAaLaneBusyError(e) && e.signed === true && e.reason === 'busy' && w.state.sends.length === 0);
    check('…described with the guard\'s title, only "Nothing was sent." (never "signed or sent"), the request kept for another Submit',
      d.title === 'An earlier operation is still waiting' && d.detail.includes('Nothing was sent.') && !/signed or sent/i.test(d.detail) && d.back === false);
  }
  {
    // Show runs the guard too (checkAaQuoteBeforeApproval with the lane prepareAaCalls registered).
    const w = world({ nonce: 4n });
    const { bundle, quote } = await quoted(w);
    const offRec = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(seeded(4n)));
    const e = await rejection(() => ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(23) }));
    offRec();
    check('Show refuses while an earlier operation waits on the root lane (no request is made)', aa.isAaLaneBusyError(e) && e.signed === false);
  }
}

// ===========================================================================
console.log('check-cold-aa: the lane decision the funnel requires (aa.ts AaLaneDecision, submitWithPendingRecord)');
// ===========================================================================
// MUTANTS, each a fresh copy of aa.ts (with the files it re-exports) and a copy of cold-aa.ts importing it:
//  - the guard removed from the funnel (assertAaLaneFree issues a decision whatever the verdict): the lower place
//    still waiting no longer refuses at Submit, and Show no longer refuses;
//  - submitColdAa without its guard, handing the funnel a decision of its own: the funnel refuses it even on a free
//    lane; with the funnel's requirement removed as well, the lower place still waiting no longer refuses.
// A mutant that cannot be built is one FAIL line naming it.
{
  const PKEY = 'shiba-wallet.pending-tx.v1';
  const seeded = (nonce) => {
    const st = memoryStore();
    st.setItem(PKEY, JSON.stringify({ version: 1, records: [{ kind: 'userop', chain: 'eip155:11155111', userOpHash: '0x' + 'e1'.repeat(32), sender: SENDER.toLowerCase(), owner: OWNER.toLowerCase(), sentAt: Date.now() - 1000, resend: null, origin: 'send', nonceKey: '0', nonce: nonce.toString() }] }));
    return st;
  };
  const copies = (aaPairs, caPairs) => {
    mutantCount += 1;
    const aaUrl = writeModuleCopies({ root: APP_ROOT, dir: MUTANT_DIR, prefix: `m${mutantCount}`, rel: 'src/wallet/aa.ts', pairs: aaPairs }).url;
    const caUrl = writeModuleCopies({ root: APP_ROOT, dir: MUTANT_DIR, prefix: `m${mutantCount}`, rel: 'src/wallet/cold-aa.ts', pairs: caPairs, links: { './aa.ts': aaUrl } }).url;
    return Promise.all([import(aaUrl), import(caUrl)]).then(([mAa, mCa]) => ({ mAa, mCa }));
  };
  const block = async (name, run) => {
    try {
      await run();
    } catch (e) {
      check(`${name}: the mutant could be built and its checks run`, false, String(e && e.message));
    }
  };
  /** The "lower place still waits" scenario at Submit on the copies. */
  const lowerWaiting = async ({ mAa, mCa }, rid) => {
    const w = world({ nonce: 4n });
    const bundle = bundleFor(w);
    const quote = await mCa.quoteColdAa(bundle, OWNER, NATIVE);
    const request = await mCa.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(rid) });
    w.state.nonce = 3n;
    const offRec = mAa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(seeded(3n)));
    const e = await rejection(() => mCa.submitColdAa({ bundle, request, quote, signatureText: signAs(ownerKey, request), nowSeconds: NOW }));
    offRec();
    return { e, busy: mAa.isAaLaneBusyError(e), sends: w.state.sends.length };
  };
  /** Show while an operation waits on the root lane, on the copies. */
  const showWaiting = async ({ mAa, mCa }, rid) => {
    const w = world({ nonce: 4n });
    const bundle = bundleFor(w);
    const quote = await mCa.quoteColdAa(bundle, OWNER, NATIVE);
    const offRec = mAa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(seeded(4n)));
    const e = await rejection(() => mCa.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(rid) }));
    offRec();
    return { e, busy: mAa.isAaLaneBusyError(e) };
  };
  /** Submit on a free lane, on the copies. */
  const freeSubmit = async ({ mCa }, rid) => {
    const w = world({ nonce: 4n });
    const bundle = bundleFor(w);
    const quote = await mCa.quoteColdAa(bundle, OWNER, NATIVE);
    const request = await mCa.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH', requestId: RID(rid) });
    const e = await rejection(() => mCa.submitColdAa({ bundle, request, quote, signatureText: signAs(ownerKey, request), nowSeconds: NOW }));
    return { e, sends: w.state.sends.length };
  };
  const GUARD_VERDICT = "  if (verdict.kind !== 'free') {\n";
  const FUNNEL_REQUIREMENT = "  if (!laneDecisions.delete(lane)) throw new Error(t('aa.lanes.wrongPlace'));\n";
  const CA_GUARD = '    laneDecision = await assertAaLaneFree(\n      { chain: eip155Caip2(bundle.chainId), sender: request.sender, key: ROOT_LANE_KEY, node: bundle.node, bundler: bundle.bundler },\n      { signed: true },\n    );\n';
  const CA_FORGED = '    laneDecision = { chain: eip155Caip2(bundle.chainId), sender: request.sender, key: ROOT_LANE_KEY, droppedOnLane: [] };\n';
  const wrongPlace = (await import('../src/i18n/en.ts')).en['aa.lanes.wrongPlace'];
  await block('the cold scenarios on unchanged copies', async () => {
    const control = await copies([], []);
    const low = await lowerWaiting(control, 41);
    const show = await showWaiting(control, 42);
    const free = await freeSubmit(control, 43);
    check('(the cold scenarios on unchanged copies of aa.ts and cold-aa.ts: the lower place waiting refuses at Submit, Show refuses, a free lane submits once)',
      low.busy && low.sends === 0 && show.busy && free.e === null && free.sends === 1, `${low.e?.message} / ${show.e?.message} / ${free.e?.message}`);
  });
  await block('MUTANT (the guard removed from the funnel) on the cold path', async () => {
    const m = await copies([[GUARD_VERDICT, '  if (false) {\n']], []);
    const low = await lowerWaiting(m, 44);
    check('MUTANT (the guard removed from the funnel) is caught on the cold path: "an earlier operation at a lower place still waits: refused (AaLaneBusyError, the signed form), nothing sent" fails',
      !low.busy, low.e?.message);
    const show = await showWaiting(m, 45);
    check('MUTANT (the guard removed from the funnel) is caught at Show: "Show refuses while an earlier operation waits on the root lane (no request is made)" fails',
      !show.busy && show.e === null, show.e?.message);
  });
  await block('MUTANT (submitColdAa without its guard, a decision of its own)', async () => {
    const free = await freeSubmit(await copies([], [[CA_GUARD, CA_FORGED]]), 46);
    check('MUTANT (submitColdAa without its guard, handing the funnel a decision of its own) is caught: the funnel refuses it on a free lane (aa.lanes.wrongPlace), nothing sent',
      free.e?.message === wrongPlace && free.sends === 0, free.e?.message);
  });
  await block("MUTANT (submitColdAa without its guard and the funnel's requirement removed)", async () => {
    const low = await lowerWaiting(await copies([[FUNNEL_REQUIREMENT, '  laneDecisions.delete(lane);\n']], [[CA_GUARD, CA_FORGED]]), 47);
    check("MUTANT (submitColdAa without its guard and the funnel's requirement removed) is caught: \"an earlier operation at a lower place still waits: refused …\" fails",
      !low.busy, low.e?.message);
  });
}

// ===========================================================================
console.log('check-cold-aa: zero signing, zero secure-store reads');
// ===========================================================================
{
  const counts = { get: 0, set: 0, delete: 0 };
  const items = new Map();
  const backend = {
    whenUnlockedThisDeviceOnly: 5,
    async getItemAsync(k, o) {
      counts.get += 1;
      return items.get(`${o?.keychainService ?? ''}|${k}`) ?? null;
    },
    async setItemAsync(k, v, o) {
      counts.set += 1;
      items.set(`${o?.keychainService ?? ''}|${k}`, v);
    },
    async deleteItemAsync(k, o) {
      counts.delete += 1;
      items.delete(`${o?.keychainService ?? ''}|${k}`);
    },
    canUseBiometricAuthentication: () => false,
  };
  const keyStore = createKeyVault(backend, { policy: 'off' });
  await keyStore.saveNewPhrase(TEST_MNEMONIC); // the very phrase whose index-8 key is the owner
  counts.get = 0;
  counts.set = 0;
  counts.delete = 0;
  const w = world();
  const { bundle, quote } = await quoted(w);
  const request = await ca.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
  const text = (() => {
    let scan = null;
    for (const p of ca.splitColdAaQrParts(serializeColdUserOpRequest(request)) ?? []) {
      const r = ca.acceptColdAaQrScan(scan, p);
      if (r.kind === 'complete') return r.text;
      scan = r.scan;
    }
    return null;
  })();
  const signerSide = parseColdUserOpRequest(text);
  const signature = signAs(ownerKey, signerSide);
  ca.verifyColdAaSignature(signature, request, NOW);
  await ca.submitColdAa({ bundle, request, quote, signatureText: signature, nowSeconds: NOW });
  check('the whole flow (quote → request → QR → signature → check → submit): ZERO secure-store reads and writes', counts.get === 0 && counts.set === 0 && counts.delete === 0, JSON.stringify(counts));
  check('…the bundle\'s spec never signs: the address-only owner throws if asked', /off-line signer/.test(thrown(() => aa.addressOnlyOwner(OWNER).sign(new Uint8Array(32)))?.message ?? '') || /cannot sign/.test(thrown(() => aa.addressOnlyOwner(OWNER).sign(new Uint8Array(32)))?.message ?? ''));

  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const forbidden = [/\bsignWith\b/, /requireLocalAuth/, /readPhrase/, /importedKeyVault/, /SecureStore/, /readSecureItem/, /\bvault\b/, /signEip1559/, /deriveAccount/, /\.sign\(/];
  const problems = (raw) => forbidden.filter((re) => re.test(code(raw))).map(String);
  for (const rel of ['src/wallet/cold-aa.ts', ...COLD_PARTS]) {
    check(`${rel}: never signs, never asks for the device check, never reads the phrase, a key or secure storage (source)`, problems(source(rel)).length === 0, problems(source(rel)).join(' '));
  }
  check('…mutant caught: a module that calls signWith', problems(source('src/wallet/cold-aa.ts') + '\nsignWith(x);').length === 1);
  // The import closure of the module reaches no key storage.
  const closure = (startRel) => {
    const seen = new Set();
    const bare = new Set();
    const visit = (abs) => {
      if (seen.has(abs)) return;
      seen.add(abs);
      const text = readFileSync(abs, 'utf8');
      for (const m of text.matchAll(/(?:^|\n)\s*(import|export)(\s+type\b)?[^'"]*?from\s+'([^']+)'/g)) {
        if (m[2]) continue;
        const spec = m[3];
        if (!spec.startsWith('.')) {
          bare.add(spec);
          continue;
        }
        const base = resolvePath(dirname(abs), spec);
        const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((c) => {
          try {
            return readFileSync(c) && /\.tsx?$/.test(c);
          } catch {
            return false;
          }
        });
        if (found) visit(found);
      }
    };
    visit(join(APP_ROOT, startRel));
    return { files: [...seen].map((f) => f.slice(APP_ROOT.length + 1)), bare: [...bare] };
  };
  const c = closure('src/wallet/cold-aa.ts');
  const bad = c.files.filter((f) => /wallet\/(storage|WalletContext|biometric)\.tsx?$/.test(f));
  check('cold-aa.ts\'s import graph loads no key vault (storage.ts), wallet context or device check, nor expo-secure-store at run time',
    bad.length === 0 && !c.bare.includes('expo-secure-store'), bad.join(', '));
}

// ===========================================================================
console.log('check-cold-aa: the screen wiring (source)');
// ===========================================================================
{
  const screen = source('src/screens/ColdSignScreen.tsx');
  const views = source('src/screens/ColdSignViews.tsx');
  const send = partsText(appSource, screenParts(appSource, 'Send'));
  const flowText = source(COLD_FLOW);
  const hookText = source(COLD_HOOK);
  // The steps are in cold-sign-flow.ts (showSmart, submitSmart) and bound to the screen in useColdSignFlow.ts.
  const showSmart = between(flowText, 'export async function showSmart(', '\n}\n');
  const onAaShow = between(hookText, 'const onAaShow = async', 'const onAaSignatureText');
  check('"Show for the off-line signer": endpoint pinning, then the spending limits, then prepareColdAaRequest; a failure goes back to the form',
    showSmart.indexOf('await endpointChange(quotedUrl);') > 0 && showSmart.indexOf('await endpointChange(quotedUrl);') < showSmart.indexOf('spendingGateForQuote(') &&
      showSmart.indexOf("if (!allowed) return { kind: 'over-limit' };") < showSmart.indexOf('prepareColdAaRequest(') && showSmart.indexOf('spendingGateForQuote(') < showSmart.indexOf("if (!allowed) return { kind: 'over-limit' };") &&
      onAaShow.includes('endpointChange: quotedEndpointChange') && /case 'failed': \{[\s\S]*aaBackToForm\(\);/.test(onAaShow));
  const submitSmart = between(flowText, 'export async function submitSmart(', '\n}\n');
  const onAaSubmit = between(hookText, 'const onAaSubmit = async', 'const onReview = async');
  const waitFor = between(flowText, 'export async function waitForOperation(', '\n}\n');
  check('submission needs a checked signature, pins the endpoint, goes through submitColdAa, records the spend after acceptance, waits for the receipt',
    onAaSubmit.includes('if (!aaQuote || !aaRequest || !aaSignature || !bundle || !from) return;') && submitSmart.indexOf('await endpointChange(quotedUrl);') > 0 &&
      submitSmart.indexOf('await endpointChange(quotedUrl);') < submitSmart.indexOf('submitColdAa(') && submitSmart.indexOf('submitColdAa(') < submitSmart.indexOf('recordAcceptedSpend(') &&
      onAaSubmit.includes('endpointChange: quotedEndpointChange') && waitFor.includes('waitForAaReceipt(input.bundle, input.userOpHash, { timeoutMs: 120_000, pollMs: 3_000 })') &&
      onAaSubmit.includes('void waitForOperation({ bundle, userOpHash }, { waitForAaReceipt })') && onAaSubmit.includes("if (d.back) aaBackToForm();"));
  check('a scanned or pasted signature is checked against the STORED request', coldText().includes('verifyColdAaSignature(text, aaRequest, nowSeconds());'));
  check('the request\'s codes use the smart-account kind ("SW-CU:") and its caption; the signature scanner hands its text to the smart-account handler',
    // Phase 23 item 8: the cold-aa sentences are shown through the string table (localize).
    screen.includes("<ColdSignPayloadQr payload={payload} caption={t('coldAa.requestCaption')} kind={COLD_AA_QR_KIND} />") &&
      /<ColdSignScanButton[\s\S]{0,200}onComplete=\{onAaSignatureText\}/.test(screen) && screen.includes('kind={COLD_AA_QR_KIND}'));
  // The signature comes back in codes of the default kind (scripts/testnet/cold-signer.mjs writes every payload it
  // renders with splitColdSignQrParts), so this scanner passes no kind of its own.
  check('…the signature scanner of the smart-account view has the smart-account rationale and handler', /rationale=\{t\('coldAa\.scanRationale'\)\}\s*onComplete=\{onAaSignatureText\}/.test(screen));
  check('the switch is offered only when coldOwnerAaRefusal allows it, never in replacement mode', coldText().includes('const aaOffered = aaConfig !== null && from !== null && aaRefusal === null && !replacing;') &&
    screen.includes("accessibilityLabel={t('coldAa.switch')}"));
  check('Review and Max follow the switch', coldText().includes('onPress={() => void (aaActive ? onAaReview() : onReview())}') && coldText().includes('if (aaActive) return onAaMax();'));
  check('the confirm shows the Send screen\'s smart-account rows: "Will deploy with this send", the deposit note, the preview with every call, the risk card, the spending notice',
    ['Will deploy with this send', '<AaDepositNote', 'batch={quote.calls.map(', '<RiskWarnings url={url} wallet={quote.sender} {...aaRiskWarningTarget(quote)} transfersSubmittedByOthers={true} />', '<SpendingPolicyNotice owner={owner} quote={quote} from={owner} />', "{t('send.aa.estimatePassed')}"].every((s) => views.includes(s)));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: "Bundler gas estimate passed" is byte-identical to the Send screen\'s line', send.includes(catalogEnglish('send.aa.estimatePassed')));
  check('the success view: "Sent to bundler ✓", the userOpHash, the receipt states, the note field with the userOpHash',
    screen.includes('Sent to bundler ✓') && screen.includes('<TransactionNoteField network={evmChain.caip2} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} />') &&
      screen.includes('Bundling… waiting for the UserOperation receipt.'));
  check('the request view shows the expiry line, the fixed-fees note and the worst case decoded from the request', screen.includes('{coldAaExpiryLine(aaRequest)}') &&
    screen.includes("{t('coldAa.feesFixed')}") && screen.includes('coldUserOpDetails(aaRequest)'));
  check('the regular flow is untouched: its codes keep the default "SW-CS:" kind', screen.includes('<ColdSignPayloadQr payload={payload} caption="Unsigned transaction for the off-line signer" />'));
  check('the views default to the regular kind', views.includes('kind = COLD_SIGN_QR_KIND') && views.includes('split: splitColdSignQrParts,') && views.includes('split: splitColdAaQrParts,'));
}

// ===========================================================================
console.log('check-cold-aa: readiness and the exact strings');
// ===========================================================================
{
  const f = featureReadiness('cold-aa');
  check('the readiness row cold-aa: testnet-only, enforced, evidence C1 C2 C3 W9 T-89', f.status === 'testnet-only' && f.enforced && f.evidence.join() === 'C1,C2,C3,W9,T-89');
  check('…refused on mainnet, allowed on Sepolia, listed once', !isFeatureAllowed('cold-aa', 'eip155:1') && isFeatureAllowed('cold-aa', SEPOLIA) && FEATURE_READINESS.filter((x) => x.id === 'cold-aa').length === 1);
  check('…the reason (exact)', f.reason ===
    'Sending from a watched address’s smart account with an off-line signer runs on the Kernel v3.3 account, which has no published audit, and the signing request is this wallet’s own format, which no hardware signer reads yet. The off-line signature fixes the network fees, so a fee rise before submission means a new request and a new signature. This wallet offers it only on test networks.');
  const exact = [
    [catalogEnglish('coldAa.switch'), 'Send from the smart account'],
    [catalogEnglish('coldAa.submit'), 'Submit to the bundler'],
    [catalogEnglish('coldAa.requestCaption'), 'Smart-account signing request'],
    [catalogEnglish('coldAa.ownerRow'), 'Owner (signs off-line)'],
    [catalogEnglish('send.aa.estimatePassed'), 'Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).'],
    [ca.COLD_AA_QR_DAMAGED, 'This QR code looks like part of a Shiba Wallet smart-account signing code, but it is damaged. Scan it again.'],
    [ca.COLD_AA_SELF_PAID_ONLY, 'Signing with an off-line signer from a smart account is offered only when the account pays its own network fee: no paymaster and no fee in a token. Nothing was prepared.'],
    [ca.COLD_AA_BUNDLE_REFUSAL, 'This operation can only be prepared for the watched address’s own Kernel v3.3 smart account, paying its own network fee: not for an EIP-7702 account, a recovered or multi-signature account, a passkey or session key, or with a paymaster. Nothing was prepared.'],
    [ca.COLD_AA_FEE_ROSE_AFTER_SIGNING, 'Nothing was sent. The off-line signature covers the old fees and cannot be reused: review the send again and have the new request signed. The wallet never raises the fees of a signed operation.'],
    [ca.COLD_AA_DEPLOYMENT_CHANGED, 'The smart account’s deployment changed since you reviewed this send (another operation deployed it), so the reviewed fee no longer describes it. Nothing was prepared; review the send again.'],
    [catalogEnglish('coldAa.formatNote'), 'This is Shiba Wallet’s own request format (shiba-wallet/cold-sign-userop-request, version 1), not the EIP-4527 format some hardware signers read, so the off-line signer must understand this format.'],
    [catalogEnglish('coldAa.checkOnSigner'), 'Before signing, check on the off-line signer that it decodes the same recipient, amount, network, smart account and worst-case fee as this screen. Sign only if they match.'],
    [catalogEnglish('coldAa.feesFixed'), 'The network fees are fixed now: the owner’s signature covers them, so they cannot be raised after signing. If the bundler’s minimum fee rises above them before you submit, the wallet refuses to submit, and you review the send again and have a new request signed.'],
    [catalogEnglish('coldAa.scanNote'), 'Scan the signature the off-line signer shows. A signature for a different request, from a key other than the owner’s or over a changed operation is refused. The wallet submits to the bundler only after it has checked that the owner signed exactly the operation shown above.'],
    [catalogEnglish('coldAa.reviewAgain'), 'The request is kept only while this screen is open, and only until it expires. If you leave, review the send again and have the new request signed; an old signature is refused for a new request.'],
    [catalogEnglish('coldAa.paymasterNotUsed'), 'The sponsorship paymaster saved for this network is not used here: with an off-line signer the smart account pays its own network fee.'],
    [aa.COLD_AA_7702_REFUSAL, 'This address is upgraded with EIP-7702 on this network. The wallet never prepares an operation for an off-line signer that could carry an EIP-7702 authorization, so the smart account is not offered here. Nothing was prepared.'],
    [aa.COLD_AA_RECOVERED_REFUSAL, 'A recovered smart account is attached to this address on this network. Signing with an off-line signer is offered only for the address’s own Kernel v3.3 account, whose address follows from the owner alone, so the smart account is not offered here. Nothing was prepared.'],
    [pending.USEROP_ORIGIN_PHRASES['cold-aa'], 'from an off-line signer'],
  ];
  const wrong = exact.filter(([a, b]) => a !== b).map(([a]) => String(a).slice(0, 40));
  check(`the ${exact.length} fixed sentences and labels are exact`, wrong.length === 0, wrong.join(' | '));
  check('coldAaVerifiedLine and coldAaRootChanged (exact)', ca.coldAaVerifiedLine('0xA') === 'Signature checked: made by the owner 0xA over exactly the operation shown above.' &&
    ca.coldAaRootChanged('0xS', '0xO') === 'The smart account 0xS no longer has the watched address 0xO as its signer on-chain (its root validator or its ECDSA owner is different), so a signature from the watched address would be refused. Nothing was prepared.');
}

// ===========================================================================
console.log('check-cold-aa: a checked signature is dropped when its request expires (pass p23-coldaa finding 2)');
// ===========================================================================
{
  // Fake timers and a fake clock: nothing waits.
  const fakeTimers = () => {
    const armed = [];
    let next = 1;
    return {
      armed,
      timers: {
        setTimeout: (fn, ms) => { const h = next++; armed.push({ h, fn, ms, live: true }); return h; },
        clearTimeout: (h) => { const a = armed.find((x) => x.h === h); if (a) a.live = false; },
      },
      fire: () => { const a = armed.filter((x) => x.live).at(-1); if (a) { a.live = false; a.fn(); } return a; },
      live: () => armed.filter((x) => x.live),
    };
  };
  const req = deployingRequest;
  const exp = Number(req.expiresAt);
  check('the fixture request has a lifetime (expiresAt after NOW)', exp > NOW, String(exp));
  // Armed while valid: one timer, due at the first whole second after expiresAt.
  {
    const ft = fakeTimers();
    let clock = NOW * 1000 + 250;
    let calls = 0;
    const cancel = ca.watchColdAaExpiry(req, () => { calls += 1; }, { now: () => clock, timers: ft.timers });
    check('while the request is valid nothing is reported and one timer is armed for the first second after expiresAt',
      calls === 0 && ft.live().length === 1 && ft.live()[0].ms === (exp + 1) * 1000 - clock, JSON.stringify(ft.armed.map((a) => a.ms)));
    // A timer that fires early (the clock still at expiresAt): re-armed, nothing reported.
    clock = exp * 1000 + 999;
    ft.fire();
    check('…a timer that fires while the request is still valid (at expiresAt) re-arms and reports nothing', calls === 0 && ft.live().length === 1 && ft.live()[0].ms === 1);
    clock = (exp + 1) * 1000;
    ft.fire();
    check('…at the first second after expiresAt it reports once and arms nothing more', calls === 1 && ft.live().length === 0 && ca.coldAaRequestExpired(req, Math.floor(clock / 1000)));
    cancel();
    check('…cancelling after it reported changes nothing', calls === 1);
  }
  // Late (a return from the background): reported on the first run.
  {
    const ft = fakeTimers();
    let clock = NOW * 1000;
    let calls = 0;
    ca.watchColdAaExpiry(req, () => { calls += 1; }, { now: () => clock, timers: ft.timers });
    clock = (exp + 3600) * 1000;
    ft.fire();
    check('a timer that fires an hour late reports the expiry once', calls === 1 && ft.live().length === 0);
  }
  // Already expired: at once, no timer.
  {
    const ft = fakeTimers();
    let calls = 0;
    ca.watchColdAaExpiry(req, () => { calls += 1; }, { now: () => (exp + 1) * 1000, timers: ft.timers });
    check('an already expired request is reported at once and no timer is armed', calls === 1 && ft.armed.length === 0);
  }
  // Cancelled before the expiry: never reported.
  {
    const ft = fakeTimers();
    let clock = NOW * 1000;
    let calls = 0;
    const cancel = ca.watchColdAaExpiry(req, () => { calls += 1; }, { now: () => clock, timers: ft.timers });
    cancel();
    clock = (exp + 10) * 1000;
    const a = ft.armed[0];
    check('a cancelled watch clears its timer and never reports (a new request or a cleared signature cancels it)', a && a.live === false && calls === 0);
    a.fn();
    check('…even if the platform runs the cleared callback anyway', calls === 0);
  }
  // A far expiry never arms more than setTimeout's 32-bit limit.
  {
    const ft = fakeTimers();
    ca.watchColdAaExpiry({ ...req, expiresAt: String(NOW + 40 * 86_400) }, () => {}, { now: () => NOW * 1000, timers: ft.timers });
    check('a wait longer than setTimeout\'s limit is armed at the limit and re-armed', ft.live()[0].ms === ca.COLD_AA_EXPIRY_TIMER_MAX_MS);
  }
  // The screen: the watch runs while a checked signature is shown, drops it, shows the expired sentence; Submit re-checks.
  const screen = coldText();
  check('the screen watches the expiry while a checked signature is shown, then clears it (Submit disabled) and shows the engine\'s expired sentence',
    /useEffect\(\(\) => \{\n    if \(phase !== 'aa-show' \|\| !aaRequest \|\| !aaSignature\) return undefined;\n    return watchColdAaExpiry\(aaRequest, \(\) => \{\n      setAaSignature\(null\);\n      setSignatureError\(COLD_USEROP_EXPIRED\);\n    \}\);\n  \}, \[phase, aaRequest, aaSignature\]\);/.test(screen) &&
      // Phase 27 item 2: the same button, now also disabled while the pre-prompt guard runs (form changed in place).
      screen.includes("<Button title={t('coldAa.submit')} disabled={!aaSignature || prePrompt.stage !== 'idle'} onPress={onAaSubmitTap} />"));
  // The step is submitSmart in cold-sign-flow.ts.
  const submitSmart = between(source(COLD_FLOW), 'export async function submitSmart(', '\n}\n');
  const expiredAt = submitSmart.indexOf("if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };");
  check('…and Submit refuses an expired request itself, before the endpoint check and before submitColdAa',
    expiredAt > 0 && expiredAt < submitSmart.indexOf('await endpointChange(quotedUrl);') &&
      submitSmart.indexOf('await endpointChange(quotedUrl);') < submitSmart.indexOf('submitColdAa('));
}

// ===========================================================================
console.log('check-cold-aa: the smart-account Max reservation and the trim sentence\'s reason');
// ===========================================================================
{
  // What the smart-account Max reserved travels to Review (cold-aa.ts
  // quoteColdAa → aa.ts prepareAaSend maxReserved), so a lowered amount says
  // why. The old zero-value Max reserved less gas than the transfer needs at
  // the same per-gas fee; this world reproduces that by estimating 11,300 gas
  // less call gas for the Max (the CALL value charge after Glamsterdam).
  const w = world();
  const details = await aa.maxAaSendDetails(bundleFor(w), OWNER, TO);
  check('maxAaSendDetails for the cold owner: the amount maxAaSend gives, and a reservation (whole gas, max fee per gas, worst-case fee)',
    details.amount === (await aa.maxAaSend(bundleFor(w), OWNER, TO)) &&
      details.reserved.fee === (details.reserved.gasTotal + aa.withAaGasEstimateMargin(details.reserved.gasTotal, aa.AA_GAS_ESTIMATE_MARGIN_PERCENT).margin) * details.reserved.maxFeePerGas &&
      details.amount === w.state.balance - details.reserved.fee);
  w.state.estimate = { ...w.state.estimate, callGasLimit: w.state.estimate.callGasLimit - 11_300n };
  const lowGas = await aa.maxAaSendDetails(bundleFor(w), OWNER, TO);
  w.state.estimate = { ...w.state.estimate, callGasLimit: w.state.estimate.callGasLimit + 11_300n };
  check('…a Max that reserved 11,300 gas less at the same per-gas fee', lowGas.reserved.gasTotal === details.reserved.gasTotal - 11_300n &&
    lowGas.reserved.maxFeePerGas === details.reserved.maxFeePerGas && lowGas.amount > details.amount);
  const target = { kind: 'native', to: TO, amount: lowGas.amount, fromMax: true };
  const withReason = await ca.quoteColdAa(bundleFor(w), OWNER, { ...target, maxReserved: lowGas.reserved });
  const sentence = aa.aaMaxAdjustmentSentence(withReason, (v) => `${v} wei`);
  check('quoteColdAa passes the reservation: lowered to balance − fee, reason "gas", the gas sentence, never "the network fee rose"',
    withReason.amount === details.amount && withReason.maxAdjustment?.requested === lowGas.amount && withReason.maxAdjustment?.reason === 'gas' &&
      sentence === `The amount was lowered from ${lowGas.amount} wei to ${details.amount} wei because the gas needed for this transfer from your smart account is more than was reserved when you tapped Max; the fee per unit of gas did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.`,
    sentence);
  const withoutReason = await ca.quoteColdAa(bundleFor(w), OWNER, target);
  check('…without a reservation: the same amount, no reason, the old "fee rose" sentence',
    withoutReason.amount === withReason.amount && withoutReason.maxAdjustment?.reason === undefined &&
      /because the network fee rose after you tapped Max/.test(aa.aaMaxAdjustmentSentence(withoutReason, String) ?? ''));
  // The steps are maxSmart and reviewSmart in cold-sign-flow.ts; the hook keeps the figure in lastAaMax and hands
  // reviewSmart a reader of it.
  const flowText = source(COLD_FLOW);
  const hookText = source(COLD_HOOK);
  const maxSmart = between(flowText, 'export async function maxSmart(', '\n}\n');
  const reviewSmart = between(flowText, 'export async function reviewSmart(', '\n}\n');
  check('ColdSignScreen: the native smart-account Max keeps its reservation (maxAaSendDetails) in lastAaMax',
    maxSmart.includes(': maxAaSendDetails(bundle, owner, to);') && maxSmart.includes("return { kind: 'max', text: formatUnits(max, decimals, decimals), reserved };") &&
      hookText.includes('if (!token) lastAaMax.current = { text: outcome.text, owner: from, chain: evmChain.caip2, ...(outcome.reserved ? { reserved: outcome.reserved } : {}) };'));
  check('…and passes it at Review only while the form holds that Max figure',
    /const fromMax = last !== null && last\.text === amountText && last\.owner === owner && last\.chain === caip2;/.test(reviewSmart) &&
      reviewSmart.includes('              fromMax,\n') &&
      reviewSmart.includes('...(fromMax && lastNow?.reserved ? { maxReserved: lastNow.reserved } : {}),') &&
      hookText.includes('owner: from, caip2: evmChain.caip2, keyChain: EVM_CHAIN_ID, lastMax: () => lastAaMax.current }'));
}

// ===========================================================================
console.log('check-cold-aa: mutation checks (broken copies must fail)');
// ===========================================================================
{
  // M1: the regular prefix.
  const m1 = await mutant('src/wallet/cold-aa.ts', "export const COLD_AA_QR_PART_PREFIX = 'SW-CU:';", "export const COLD_AA_QR_PART_PREFIX = 'SW-CS:';");
  check('M1 caught: with the "SW-CS:" prefix the parts no longer start "SW-CU:"', !(m1.splitColdAaQrParts('z'.repeat(2000)) ?? []).every((p) => p.startsWith('SW-CU:')));
  // M2: no claim (a quote could yield two requests).
  const m2 = await mutant('src/wallet/cold-aa.ts', '  claimQuoteForSubmission(quote);\n', '');
  {
    const w = world();
    const { bundle, quote } = await quoted(w);
    await m2.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
    check('M2 caught: without the claim a second request is built from the same quote', (await rejection(() => m2.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }))) === null);
  }
  // M3: no floor check at submission.
  const m3 = await mutant('src/wallet/cold-aa.ts', '      await assertQuoteFeesMeetBundlerFloor(bundle.bundler, fees);\n', '');
  {
    const w = world();
    const { bundle, quote } = await quoted(w);
    const request = await m3.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
    w.state.floor = { slowPriority: 9_000_000n, priority: 9_000_000n, maxFee: 20_000_000n };
    await m3.submitColdAa({ bundle, request, quote, signatureText: signAs(ownerKey, request), nowSeconds: NOW });
    check('M3 caught: without the floor check a signed operation goes out below the bundler\'s floor', w.state.sends.length === 1);
  }
  // M4: no root check for a deployed account.
  const m4 = await mutant('src/wallet/cold-aa.ts', "  if (typeof code === 'string' && !/^0x0*$/i.test(code)) await assertColdAaRoot(bundle, sender, owner);\n", '');
  {
    const w = world({ deployed: true, rootOwner: TO });
    const e = await rejection(() => m4.quoteColdAa(bundleFor(w), OWNER, NATIVE));
    check('M4 caught: without the root check a deployed account owned by another key is quoted', e === null);
  }
  // M5: no expiry check in the local signature check.
  const m5 = await mutant('src/wallet/cold-aa.ts', '  if (coldAaRequestExpired(request, nowSeconds)) throw new ColdAaRefusedError(COLD_USEROP_EXPIRED);\n', '');
  check('M5 caught: without the expiry check an expired request\'s signature is accepted locally', thrown(() => m5.verifyColdAaSignature(signAs(ownerKey, deployingRequest), deployingRequest, NOW + 99_999)) === null);
  // M6: no deployment-state check.
  const m6 = await mutant('src/wallet/cold-aa.ts', '  if (deploys === quote.deployed) throw new ColdAaRefusedError(COLD_AA_DEPLOYMENT_CHANGED);\n', '');
  {
    const w = world();
    const { bundle, quote } = await quoted(w);
    w.state.deployed = true;
    check('M6 caught: without the deployment check a request is built for a reviewed "Will deploy" that no longer deploys',
      (await rejection(() => m6.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' }))) === null);
  }
  // M7: the readiness gate removed from the factory and the refusal.
  const m7 = await mutant('src/wallet/aa.ts',
    "  if (chain === null || !isFeatureAllowed('cold-aa', chain)) return new FeatureNotAllowedError('cold-aa').message;\n", '',
    "  assertFeatureAllowed('cold-aa', eip155Caip2(options.chainId));\n", '');
  {
    const e = thrown(() => m7.createColdOwnerAaClient(config({ chain: 'eip155:1' }), { nodeUrl: NODE_URL, chainId: 1n, ownerAddress: OWNER }));
    check('M7 caught: without the cold-aa gate mainnet is no longer refused with the cold-aa reason', e?.message !== readinessRefusal('cold-aa'));
  }
  // M8: the factory attaches the saved paymaster.
  const m8 = await mutant('src/wallet/aa.ts',
    "    ...(options.estimateRetries ? { estimateRetries: options.estimateRetries } : {}),\n  });\n}\n",
    "    ...(options.estimateRetries ? { estimateRetries: options.estimateRetries } : {}),\n    ...(config.paymasterUrl ? { paymaster: { url: config.paymasterUrl, contextJson: config.paymasterContext } } : {}),\n  });\n}\n");
  {
    const w = world();
    const b = m8.createColdOwnerAaClient(config({ paymasterUrl: 'https://paymaster.example/rpc' }), { nodeUrl: NODE_URL, chainId: 11155111n, ownerAddress: OWNER, transportFor: w.transportFor });
    check('M8 caught: a factory that attaches the saved paymaster makes a sponsored bundle, which the cold path refuses', b.sponsored === true && thrown(() => ca.assertColdAaBundle(b))?.message === ca.COLD_AA_BUNDLE_REFUSAL);
  }
  // M9: the pending registry without the new origin.
  const m9 = await mutant('src/wallet/pending-transactions.ts', "  'cold-aa',\n  'handle',\n  'other',\n];", "  'handle',\n  'other',\n];");
  {
    const legacy = { kind: 'userop', chain: SEPOLIA, userOpHash: '0x' + 'cd'.repeat(32), sender: SENDER.toLowerCase(), owner: OWNER.toLowerCase(), sentAt: NOW, resend: null, origin: 'cold-aa' };
    check('M9 caught: without "cold-aa" in USEROP_ORIGINS a cold record makes the pending list read-only',
      m9.parseRegistry(JSON.stringify({ version: 1, records: [legacy] })).readOnly === true &&
        pending.parseRegistry(JSON.stringify({ version: 1, records: [legacy] })).readOnly === false);
  }
  // M10: the submission without signedFeeGuard after the floor check.
  const m10 = await mutant('src/wallet/cold-aa.ts', '      guard(op);\n', '');
  {
    // A quote whose displayed fee is one wei below the request's worst case
    // (a tampered quote stands for a grown estimate after preparation).
    const w = world();
    const { bundle, quote } = await quoted(w);
    const request = await m10.prepareColdAaRequest({ bundle, owner: OWNER, quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
    const lowered = { ...quote, fee: requiredPrefund(coldUserOpFromFields(request.sender, request.userOp)) - 1n };
    await m10.submitColdAa({ bundle, request, quote: lowered, signatureText: signAs(ownerKey, request), nowSeconds: NOW });
    const w2 = world();
    const q2 = await quoted(w2);
    const r2 = await ca.prepareColdAaRequest({ bundle: q2.bundle, owner: OWNER, quote: q2.quote, nowSeconds: NOW, nativeSymbol: 'test ETH' });
    const low2 = { ...q2.quote, fee: requiredPrefund(coldUserOpFromFields(r2.sender, r2.userOp)) - 1n };
    const e = await rejection(() => ca.submitColdAa({ bundle: q2.bundle, request: r2, quote: low2, signatureText: signAs(ownerKey, r2), nowSeconds: NOW }));
    check('M10 caught: without signedFeeGuard at submission a worst case above the displayed fee is sent (the real module refuses it, "gas")',
      w.state.sends.length === 1 && e instanceof aa.AaFeeRoseError && e.reason === 'gas' && w2.state.sends.length === 0);
  }
  // M11 (phase 29 item 1 (a)): the quote without the margin (aa.ts
  // prepareAaCalls with marginPercent 0, reached through a cold-aa.ts copy
  // that imports that aa.ts). The growth the real module accepts at "Show"
  // (exactly the margin, checked above) is then refused.
  await mutant('src/wallet/aa.ts', '      marginPercent: aaGasEstimateMarginPercentFor(bundle.chainId),\n', '      marginPercent: 0n,\n');
  const m11aa = pathToFileURL(join(MUTANT_DIR, `m${mutantCount}-aa.ts`)).href;
  const m11 = await mutant('src/wallet/cold-aa.ts', "} from './aa.ts';", `} from '${m11aa}';`);
  {
    const w = world();
    const q = await m11.quoteColdAa(bundleFor(w), OWNER, NATIVE);
    w.state.estimate = { ...w.state.estimate, verificationGasLimit: w.state.estimate.verificationGasLimit + 5_450n };
    const e = await rejection(() => m11.prepareColdAaRequest({ bundle: bundleFor(w), owner: OWNER, quote: q, nowSeconds: NOW, nativeSymbol: 'test ETH' }));
    check('M11 caught: without the margin the cold quote\'s fee is the bare worst case and a growth of 5,450 gas is refused (the real module accepts it)',
      q.fee === 545_000n * q.maxFeePerGas && e?.reason === 'gas', e?.message);
  }
}

// ---------------------------------------------------------------------------
// Phase 27 item 2 (rollout): the cold smart-account Show and Submit taps run
// under the pre-prompt guard (a second tap starts nothing; Show/Submit and
// Back disabled until the handler returns) but never render the confirm's
// busy line: no device prompt follows these checks, so its "before asking you
// to approve" would be untrue there (source pins). Since phase 28 item 1 each
// place shows its own true line instead (ColdSignCheckNote).
// ---------------------------------------------------------------------------
{
  const { readFileSync: readGuardSrc } = await import('node:fs');
  const guardScreen = readGuardSrc(new URL('../src/screens/ColdSignScreen.tsx', import.meta.url), 'utf8');
  check('phase 27 item 2: Show and Submit run under the guard; their buttons and Back are disabled while it runs',
    ["  const prePrompt = usePrePromptGuard();\n", "  const onAaShowTap = () => void prePrompt.guard.run(() => onAaShow());\n", "  const onAaSubmitTap = () => void prePrompt.guard.run(() => onAaSubmit());\n", "<Button title={t('coldSign.show')} onPress={onAaShowTap} disabled={prePrompt.stage !== 'idle'} />\n            <Button title=\"Back\" variant=\"secondary\" onPress={aaBackToForm} disabled={prePrompt.stage !== 'idle'} />", "<Button title={t('coldAa.submit')} disabled={!aaSignature || prePrompt.stage !== 'idle'} onPress={onAaSubmitTap} />\n            {/* The quote was used for this request: going back means a new review. */}\n            <Button title=\"Back\" variant=\"secondary\" onPress={aaBackToForm} disabled={prePrompt.stage !== 'idle'} />"].every((s) => guardScreen.includes(s)) && !guardScreen.includes('onPress={() => void onAaShow()}') && !guardScreen.includes('onPress={() => void onAaSubmit()}'));
  // Phase 28 item 1: the label changed in place (the screen now has its own true lines, below); the condition is unchanged.
  check('phase 27 item 2: …and never the confirm\'s busy line on this screen (its sentence would say an approval prompt follows)', !guardScreen.includes('<PrePromptCheckNote'));
  // Phase 28 item 1: each place shows its OWN true line (ColdSignCheckNote / coldSignCheckText): Show names the spending
  // limits, the bundler's minimum fee and its gas estimate before the request is shown, nothing signed or sent; Submit names
  // the signature, nonce and deployment checks and the minimum fee, then the hand-over, and that the phone signs nothing.
  // Neither says an approval prompt follows (the pin above changed in place: it now forbids the UNTRUE line, not any line).
  const { coldSignCheckText, prePromptStageText } = await import('../src/wallet/pre-prompt-guard.ts');
  const notesOk = (src) =>
    src.includes("<Button title={t('coldSign.show')} onPress={onAaShowTap} disabled={prePrompt.stage !== 'idle'} />\n            <Button title=\"Back\" variant=\"secondary\" onPress={aaBackToForm} disabled={prePrompt.stage !== 'idle'} />\n          </>\n        )}\n        {/* Phase 28 item 1: what runs while Show holds the guard (no device prompt follows on this screen). */}\n        <ColdSignCheckNote stage={prePrompt.stage} kind=\"show\" />") &&
    src.includes("{/* Phase 28 item 1: what runs while Submit holds the guard (no device prompt follows on this screen). */}\n        <ColdSignCheckNote stage={prePrompt.stage} kind=\"submit\" />") &&
    !src.includes('<PrePromptCheckNote');
  check('phase 28 item 1: Show and Submit each show their own busy line (ColdSignCheckNote show / submit), never the confirm\'s', notesOk(guardScreen));
  const show = coldSignCheckText('bundler', 'show');
  const submit = coldSignCheckText('bundler', 'submit');
  check('phase 28 item 1: the two lines say what runs there and never promise an approval prompt; idle draws nothing; the stage does not change the line',
    show === 'Checking the spending limits, the bundler\u2019s minimum fee and its gas estimate before the request for the off-line signer is shown. This can take up to about a minute; nothing has been signed or sent.' &&
      submit === 'Checking the signature, the account\u2019s nonce and deployment and the bundler\u2019s minimum fee, then handing the signed operation to the bundler. This phone signs nothing here.' &&
      !/approve/i.test(show) && !/approve/i.test(submit) && show !== prePromptStageText('bundler') &&
      coldSignCheckText('idle', 'show') === null && coldSignCheckText('idle', 'submit') === null &&
      coldSignCheckText('final', 'show') === show && coldSignCheckText('final', 'submit') === submit);
  check('phase 28 item 1 (mutant): the confirm\'s untrue line on this screen is caught',
    !notesOk(guardScreen.replace('<ColdSignCheckNote stage={prePrompt.stage} kind="show" />', '<PrePromptCheckNote stage={prePrompt.stage} />')));
  check('phase 28 item 1 (mutant): the Submit line swapped for the Show line is caught',
    !notesOk(guardScreen.replace('<ColdSignCheckNote stage={prePrompt.stage} kind="submit" />', '<ColdSignCheckNote stage={prePrompt.stage} kind="show" />')));
}
console.log(`\ncheck-cold-aa: ${passed} passed, ${failed} failed (${mutantCount} mutants loaded)`);
process.exit(failed === 0 ? 0 : 1);

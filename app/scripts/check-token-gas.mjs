// Phase 13 item 2, app half: paying a smart-account send's network fee in
// USDC through Circle's token paymaster (app/src/wallet/token-gas.ts and the
// USDC-fee branch of app/src/wallet/aa.ts sendAa), entirely OFFLINE.
//
// What is exercised, against fakes only (nothing touches a network):
//  - where the choice is offered (profile, account type, sponsorship,
//    passkey, readiness) and the on-chain paymaster check with its cache;
//  - the quote's worst case, recomputed here independently from the
//    paymaster's fee formula (not with the engine helpers under test);
//  - funding refusals and the Max math for ETH, USDC and another token;
//  - the full quote -> gate -> estimate -> sign -> send pipeline with a real
//    seed-derived owner: the stub permit and the final permit are recovered
//    through an EMULATION of Kernel v3.3's ERC-1271 envelope (owner recovered
//    with ethers, fakes-kernel.mjs), the stub permit equals the displayed
//    worst case exactly, the final permit is the post-estimate worst case and
//    never above it, and the userOp signature recovers to the owner;
//  - slice p33-15b: "Send again" on both USDC-fee routes (Circle and
//    ERC-7677), native and token sends: a lane-0 pin is sent only on the
//    pin's own key and nonce, a moved nonce or another key is refused before
//    any estimate or paymaster stub, and a send without a pin is unchanged
//    from f66a560 (requests, quote and operation recorded there);
//  - the cap: a price rise refuses before anything is signed, an estimate
//    above the ceiling refuses before the final signature;
//  - receipt decoding of Circle's UserOperationSponsored event (encoded with
//    ethers, independently of the engine decoder);
//  - the three follow-ups: the token chain guard in aa.ts, tracked tokens in
//    the subscription token list, and WcApprovalSheet's explicit chain.
//
// Run from the app directory:
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-token-gas.mjs

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  CIRCLE_TOKEN_PAYMASTER_V07,
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  TokenGasChargeAboveLimitError,
  getUserOpHash,
  selector,
  toBytes,
  toHex,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AA_FUNDING_TITLE,
  AaFundingError,
  aaPreviewNote,
  describeAaError,
  TOKEN_GAS_ACCOUNT_REFUSAL,
  TOKEN_GAS_ESTIMATION_CEILING,
  TOKEN_GAS_PADDING_PCT,
  assertTokenGasPermit,
  createAaClient,
  maxAaErc20Send,
  prepareAaErc20Send,
  prepareAaSend,
  sendAa,
  AaFeeRoseError,
  AA_QUOTE_ALREADY_USED,
  aaErc20TransferCalls,
  aaRiskWarningTarget,
  aaUserCalls,
  AA_IMPOSSIBLE_ESTIMATE_TITLE,
  isImpossibleGasEstimateError,
  aaPreCheckedEstimateFor,
  aaQuoteHasPrePromptEstimate,
  checkAaQuoteBeforeApproval,
} from '../src/wallet/aa.ts';
import {
  TOKEN_GAS_7702_NOTE,
  TOKEN_GAS_CHECK_TTL_MS,
  TOKEN_GAS_FEE_ROSE_TITLE,
  TOKEN_GAS_NOT_CONFIGURED_NOTE,
  TOKEN_GAS_PASSKEY_NOTE,
  TOKEN_GAS_REFUSED_TITLE,
  TOKEN_GAS_SIMPLE_ACCOUNT_NOTE,
  TOKEN_GAS_SPONSORED_NOTE,
  TOKEN_GAS_UNAVAILABLE_TITLE,
  TokenGasUnavailableError,
  checkTokenGasPaymaster,
  describeTokenGasError,
  forgetTokenGasChecks,
  maxAaTokenGasErc20Send,
  maxAaTokenGasSend,
  prepareAaTokenGasErc20Send,
  prepareAaTokenGasSend,
  tokenGasAboveLimitSentence,
  tokenGasChargeFromReceipt,
  tokenGasChargedSentence,
  tokenGasFeeSentence,
  tokenGasGrantSentence,
  tokenGasNotOnNetworkSentence,
  tokenGasOffer,
  tokenGasOracleNote,
  tokenGasPaymasterFor,
  tokenGasRateSentence,
  tokenGasSpreadText,
  settingsTokensFeeSentence,
  tokenSendFeeSentence,
} from '../src/wallet/token-gas.ts';
import { FeatureNotAllowedError, featureReadiness, isFeatureAllowed } from '../src/config/readiness.ts';
import { spendingInputForQuote, validatePolicyList } from '../src/wallet/spending-policy.ts';
import { loadSubscriptionTokenChoices, subscriptionTokenChoices } from '../src/wallet/subscriptions.ts';
import { addToken, knownTokensForChain } from '../src/wallet/tokens.ts';
import {
  KERNEL_ACCOUNT_0,
  OWNER_0,
  TEST_MNEMONIC,
  USEROP_HASH,
  decodeKernelExecute,
  emulateKernelIsValidSignature,
  fakeKernelNode,
  fromRpcOp,
  memoryStore,
} from './fakes-kernel.mjs';
import { check, failed, passed, valueReexportSpecifiers, writeModuleCopies } from './harness.mjs';
import ts from 'typescript';
import { appSource } from './source-query.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';
import { callSites, declarationsIn, elementsIn, mutantCaught, mutantTree, partsText, readScreen, removed, screenParts } from './screen-parts.mjs';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const PREVIEW_AA_NOTE = EN_TABLE['preview.aaNote'];
const PREVIEW_AA_BATCH_NOTE = EN_TABLE['preview.aaBatch.note'];


// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const TOKEN_GAS_ESTIMATE_AFTER_APPROVAL = EN_TABLE['tokenGas.circle.estimateAfterApproval'];
const TOKEN_GAS_FIXED_ORACLE_NOTE = EN_TABLE['tokenGas.oracle.baseSepolia'];

/** True when the node sits inside JSX (an element, a fragment or an attribute). */
function inJsx(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxFragment(p) || ts.isJsxAttribute(p) || ts.isJsxExpression(p)) return true;
    if (ts.isFunctionLike(p) && !ts.isArrowFunction(p)) return false;
  }
  return false;
}
/** The fields of the USDC-fee confirm lines (`tgLines.<field>`) that the Send screen's parts read inside JSX. */
function tgLinesRendered(q) {
  return new Set(tgLineNodes(q).map((n) => n.name.text));
}
/** The tgLines.<field> reads inside JSX in the Send screen's parts (every field, or the one named). */
function tgLineNodes(q, field = null) {
  const out = [];
  for (const rel of screenParts(q, 'Send')) {
    const visit = (n) => {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'tgLines' && inJsx(n) && (field === null || n.name.text === field)) out.push(n);
      ts.forEachChild(n, visit);
    };
    visit(q.parse(rel));
  }
  return out;
}
/** The initializer of a named property in a call's object-literal argument, for the mutants. */
function propertyIn(objectNode, name) {
  return objectNode && ts.isObjectLiteralExpression(objectNode)
    ? objectNode.properties.filter((p) => ts.isPropertyAssignment(p) && p.name.getText() === name).map((p) => p.initializer)
    : [];
}
/** True when one <Row> of the Send screen's parts has every given attribute with exactly the given expression. */
function sendRowWith(q, attributes) {
  return elementsIn(q, screenParts(q, 'Send'), 'Row').some((e) => Object.entries(attributes).every(([k, v]) => e.text(k) === v));
}

const TG_APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TG_MUTANT_DIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-tg-${process.pid}`);
let tgMutantCount = 0;
process.on('exit', () => rmSync(TG_MUTANT_DIR, { recursive: true, force: true }));
/** Imports a mutated copy of an app module (relative imports re-pointed at the real files). */
async function importMutantTg(relPath, source) {
  const originalDir = dirname(join(TG_APP_ROOT, relPath));
  const rewritten = source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
  mkdirSync(TG_MUTANT_DIR, { recursive: true });
  tgMutantCount += 1;
  const file = join(TG_MUTANT_DIR, `m${tgMutantCount}-${relPath.split('/').pop()}`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}
/**
 * Imports a mutated copy of aa.ts with a fresh copy of each file it
 * re-exports values from (aa-submit.ts and the other modules split out of
 * aa.ts), so that the copy has state and imports of its own; each anchor may
 * lie in any of those files (harness.mjs writeModuleCopies refuses one found
 * in none).
 */
async function importAaMutantTg(pairs) {
  tgMutantCount += 1;
  return import(writeModuleCopies({ root: TG_APP_ROOT, dir: TG_MUTANT_DIR, prefix: `m${tgMutantCount}`, rel: 'src/wallet/aa.ts', pairs }).url);
}
/**
 * The text of aa.ts and of each module it re-exports values from, one string
 * per file: the files in which importAaMutantTg looks for an anchor.
 */
function aaFamilyTexts() {
  const aaPath = join(TG_APP_ROOT, 'src/wallet/aa.ts');
  const aaText = readFileSync(aaPath, 'utf8');
  return [aaText, ...valueReexportSpecifiers(aaText).map((spec) => readFileSync(resolve(dirname(aaPath), spec), 'utf8'))];
}
/** True when `anchor` occurs in aa.ts or in one of the modules it re-exports values from. */
const inAaFamily = (anchor) => aaFamilyTexts().some((text) => text.includes(anchor));
/**
 * Runs the mutation checks in `body`. An error inside it (a mutant that
 * cannot be built because its anchor is gone, say) becomes one FAIL line
 * named by `label`, so that the suite still reaches its summary.
 */
async function aaMutantChecks(label, body) {
  try {
    await body();
  } catch (e) {
    check(`${label}: the mutant could be built and run`, false, e && e.message);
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
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const fmt6 = (v) => ethers.formatUnits(v, 6).replace(/\.0$/, '');

const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
const owner1 = evmKeyProvider.deriveAccount(seed, 0, 1);
seed.fill(0);

const BASE = 'eip155:84532';
const SEPOLIA = 'eip155:11155111';
const MAINNET = 'eip155:1';
const CHAIN_ID = 84532n;
const PAYMASTER = CIRCLE_TOKEN_PAYMASTER_V07.testnetAddress;
const USDC = CIRCLE_TOKEN_PAYMASTER_V07.tokens['84532'];
const EURC = '0x808456652fdb597867f38412077A9182bf77359F';
const IMPLEMENTATION = '0x1E42055dECF050828AfE8bA0A374bC5F44CbFC8d';
const ORACLE = '0x74479c39dDAFb0549ED6c26080c6e5D155300a89';
const PRICE = 3_000_000_000n; // 3000.000000 USDC per 1 ETH (the Base Sepolia test oracle, engine notes)
const RECIPIENT = ethers.getAddress('0x' + 'aa'.repeat(20));
const NODE_URL = 'https://node.example';
const BUNDLER_URL = 'https://bundler.example';
const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const abi = ethers.AbiCoder.defaultAbiCoder();
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const pad32 = (address) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();
const sel = (signature) => toHex(selector(signature));
const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};
const USDC_DOMAIN = { name: 'USDC', version: '2', chainId: 84532, verifyingContract: USDC };
const SPONSORED_TOPIC = ethers.id('UserOperationSponsored(address,address,bytes32,uint256,uint256,uint256)');
const isValidSigIface = new ethers.Interface(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);

/**
 * Slice p33-15b: the EntryPoint's getNonce(address, uint192) answer when a
 * test sets `nonceSeq` on a fake node's state: lane 0's sequence (a bigint, or
 * a function asked at every read so a test can move it between two reads);
 * every other key answers sequence 0. Without `nonceSeq` the fakes answer as
 * before (fakes-kernel.mjs: 0 for every key).
 */
function p15NonceWord(nonceSeq, data) {
  const key = BigInt('0x' + data.slice(10 + 64, 10 + 128));
  const raw = key === 0n ? nonceSeq : 0n;
  const seq = typeof raw === 'function' ? raw() : raw;
  return word((key << 64n) | seq);
}

/**
 * Fake Base Sepolia node: the Kernel surface from fakes-kernel.mjs plus
 * Circle's paymaster views, the EntryPoint's getDepositInfo, and USDC's
 * EIP-2612 views. `state` is mutable so a test can move the price or a
 * balance between the quote and the send.
 */
function tgNode(opts = {}) {
  const state = {
    price: PRICE,
    spread: 0n,
    extra: 35_000n,
    paused: false,
    entryPoint: ENTRYPOINT_V07,
    token: USDC,
    staked: true,
    deposit: 10n ** 18n,
    permitNonce: 0n,
    baseFee: 5_000_000n, // 0.005 gwei, the order of Base Sepolia's base fee
    priority: 1_000_000n,
    domainOk: true,
    ...opts,
  };
  const tokenBalances = {
    [`${USDC.toLowerCase()}|${KERNEL_ACCOUNT_0.toLowerCase()}`]: opts.usdc ?? 1_000_000n,
    [`${EURC.toLowerCase()}|${KERNEL_ACCOUNT_0.toLowerCase()}`]: opts.eurc ?? 0n,
  };
  const calls = [];
  const inner = fakeKernelNode({
    chainIdHex: opts.chainIdHex ?? '0x14a34',
    balance: opts.eth ?? 10n ** 16n,
    tokenBalances,
    deployedAccounts: opts.deployed ? new Set([KERNEL_ACCOUNT_0]) : new Set(),
    owners: { [KERNEL_ACCOUNT_0.toLowerCase()]: OWNER_0 },
    calls,
  });
  const transport = async (method, params) => {
    if (method === 'eth_getStorageAt' && same(params[0], PAYMASTER) && params[1] === IMPL_SLOT) {
      calls.push({ method, params });
      return pad32(IMPLEMENTATION);
    }
    if (method === 'eth_getBlockByNumber') {
      calls.push({ method, params });
      return { baseFeePerGas: '0x' + state.baseFee.toString(16) };
    }
    if (method === 'eth_maxPriorityFeePerGas') {
      calls.push({ method, params });
      return '0x' + state.priority.toString(16);
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      const answer = (() => {
        if (same(to, PAYMASTER)) {
          if (data === sel('entryPoint()')) return pad32(state.entryPoint);
          if (data === sel('token()')) return pad32(state.token);
          if (data === sel('tokenDecimals()')) return word(6);
          if (data === sel('fetchPrice()')) return word(state.price);
          if (data === sel('additionalGasCharge()')) return word(state.extra);
          if (data === sel('feeSpread()')) return word(state.spread);
          if (data === sel('paused()')) return word(state.paused ? 1 : 0);
          if (data === sel('owner()')) return pad32('0x86665ff7bb7dd39e136cb7838117ca63dcd51461');
          if (data === sel('oracle()')) return pad32(ORACLE);
        }
        if (state.nonceSeq !== undefined && same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
          return p15NonceWord(state.nonceSeq, data);
        }
        if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getDepositInfo(address)'))) {
          return '0x' + [state.deposit, state.staked ? 1n : 0n, state.staked ? 25n * 10n ** 16n : 0n, 86_400n, 0n]
            .map((v) => word(v).slice(2))
            .join('');
        }
        if (same(to, USDC)) {
          if (data === sel('name()')) return abi.encode(['string'], ['USDC']);
          if (data === sel('version()')) return abi.encode(['string'], ['2']);
          if (data.startsWith(sel('nonces(address)'))) return word(state.permitNonce);
          if (data === sel('DOMAIN_SEPARATOR()')) {
            return state.domainOk
              ? ethers.TypedDataEncoder.hashDomain(USDC_DOMAIN)
              : ethers.TypedDataEncoder.hashDomain({ ...USDC_DOMAIN, version: '1' });
          }
          if (data.startsWith(sel('allowance(address,address)'))) return word(0);
        }
        return null;
      })();
      if (answer !== null) {
        calls.push({ method, params });
        return answer;
      }
    }
    return inner(method, params);
  };
  transport.calls = calls;
  transport.state = state;
  transport.tokenBalances = tokenBalances;
  return transport;
}

/** The permit inside an RPC operation's paymasterData, decoded with ethers. */
function permitOf(rpcOp) {
  const bytes = ethers.getBytes(rpcOp.paymasterData);
  if (bytes.length < 53 || bytes[0] !== 0) return null;
  return {
    token: ethers.getAddress(ethers.hexlify(bytes.slice(1, 21))),
    amount: BigInt(ethers.hexlify(bytes.slice(21, 53))),
    signature: ethers.hexlify(bytes.slice(53)),
  };
}

/** True when Kernel's ERC-1271 (emulated) accepts `signature` for the permit of `amount`. */
function permitAccepted({ account, amount, nonce, signature, deadline = ethers.MaxUint256, spender = PAYMASTER }) {
  const digest = ethers.TypedDataEncoder.hash(USDC_DOMAIN, PERMIT_TYPES, {
    owner: account,
    spender,
    value: amount,
    nonce,
    deadline,
  });
  const result = emulateKernelIsValidSignature({
    account,
    owner: OWNER_0,
    chainId: CHAIN_ID,
    input: isValidSigIface.encodeFunctionData('isValidSignature', [digest, signature]),
  });
  return result.startsWith('0x1626ba7e');
}

/**
 * Fake bundler: emulates what a real bundler's simulation of Circle's
 * paymaster needs from the stub (a permit the account's ERC-1271 accepts,
 * and a USDC balance covering the permitted prefund), returns a fixed gas
 * estimate, records the submitted operation.
 */
function tgBundler(node, { estimate, floor = null, receipt = null } = {}) {
  const calls = [];
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'rundler_maxPriorityFeePerGas') throw new Error('RPC error -32601: method not found');
    if (method === 'pimlico_getUserOperationGasPrice') {
      if (floor === null) throw new Error('RPC error -32601: method not found');
      return { standard: { maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x' + floor.toString(16) } };
    }
    if (method === 'eth_estimateUserOperationGas') {
      const op = params[0];
      transport.estimated.push(op);
      if (op.paymaster) {
        const permit = permitOf(op);
        const ok =
          permit &&
          same(permit.token, USDC) &&
          permitAccepted({ account: op.sender, amount: permit.amount, nonce: node.state.permitNonce, signature: permit.signature });
        if (!ok) throw new Error('RPC error -32500: AA33 reverted: ERC20: transfer amount exceeds allowance');
        const held = node.tokenBalances[`${USDC.toLowerCase()}|${op.sender.toLowerCase()}`] ?? 0n;
        if (held < permit.amount) throw new Error('RPC error -32500: AA33 reverted: ERC20: transfer amount exceeds balance');
      }
      return estimate ?? {
        callGasLimit: '0xc350', // 50,000
        verificationGasLimit: '0x493e0', // 300,000
        preVerificationGas: '0xea60', // 60,000
        paymasterVerificationGasLimit: '0x13880', // 80,000
      };
    }
    if (method === 'eth_sendUserOperation') {
      transport.sent.push(params[0]);
      return USEROP_HASH;
    }
    if (method === 'eth_getUserOperationReceipt') return receipt;
    throw new Error(`tg bundler: unexpected method ${method}`);
  };
  transport.calls = calls;
  transport.estimated = [];
  transport.sent = [];
  return transport;
}

function kernelBundle({ node = tgNode(), bundler = null, chainId = CHAIN_ID, accountType = 'kernel-v3.3', paymaster, estimateRetries, create = createAaClient } = {}) {
  const b = bundler ?? tgBundler(node);
  const bundle = create({
    nodeUrl: NODE_URL,
    bundlerUrl: BUNDLER_URL,
    factory: accountType === 'simple' ? '0x' + '55'.repeat(20) : KERNEL_V3_3.factory,
    chainId,
    accountIndex: 0,
    accountType,
    ...(paymaster ? { paymaster } : {}),
    ...(estimateRetries ? { estimateRetries } : {}),
    transportFor: (url) => (url.includes('bundler') ? b : node),
  });
  return { bundle, node, bundler: b };
}

/** The paymaster's prefund formula (FeeLib + EntryPoint v0.7), written out independently. */
function expectedCharge({ gas, maxFee, price = PRICE, extra = 35_000n, spread = 0n }) {
  const prefund = gas * maxFee;
  const base = ((extra * maxFee + prefund) * price) / 10n ** 18n + 1n;
  return { prefund, total: base + (base * spread) / 10_000n };
}
const CEILING_GAS = 1_500_000n + 200_000n + 35_000n;
const MAX_FEE = 5_000_000n * 2n + 1_000_000n; // baseFee * 2 + priority (NodeClient.suggestFees)

function configFor(chain, overrides = {}) {
  return {
    bundlerUrl: BUNDLER_URL,
    bundlerVerifiedAt: '2026-10-04T00:00:00.000Z',
    bundlerChainIdVerified: chain.split(':')[1],
    accountType: 'kernel-v3.3',
    factory: KERNEL_V3_3.factory,
    factoryImplementation: KERNEL_V3_3.implementation,
    kernelMetaFactory: KERNEL_V3_3.metaFactory,
    kernelValidator: KERNEL_V3_3.ecdsaValidator,
    kernelAccountId: 'kernel.advanced.v0.3.3',
    factoryVerifiedAt: '2026-10-04T00:00:00.000Z',
    paymasterUrl: null,
    paymasterContext: null,
    paymasterVerifiedAt: null,
    bundlerUrlIgnoredReason: null,
    paymasterUrlIgnoredReason: null,
    eip7702Owners: [],
    recoveredAccounts: [],
    chain,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: pinned constants and where the choice is offered');
// ---------------------------------------------------------------------------
{
  const engineSrc = readFileSync(new URL('../../packages/chains-evm/src/token-paymaster.ts', import.meta.url), 'utf8');
  check('the worst-case ceiling equals the engine stub default (estimationGasCeiling ?? 1_500_000n)',
    TOKEN_GAS_ESTIMATION_CEILING === 1_500_000n && engineSrc.includes('config.estimationGasCeiling ?? 1_500_000n'));
  const smokeSrc = readFileSync(new URL('../../scripts/testnet/token-gas-smoke.mjs', import.meta.url), 'utf8');
  check('the padding equals the live-proven smoke configuration',
    smokeSrc.includes('gasPaddingPct: { verification: 110, call: 130, preVerification: 105 }') &&
      TOKEN_GAS_PADDING_PCT.verification === 110 && TOKEN_GAS_PADDING_PCT.call === 130 && TOKEN_GAS_PADDING_PCT.preVerification === 105);
  check('only Base Sepolia has a verified paymaster (Circle v0.7 testnet address, USDC 0x036C…CF7e)',
    tokenGasPaymasterFor(BASE)?.paymaster === '0x31BE08D380A21fc740883c0BC434FcFc88740b58' &&
      tokenGasPaymasterFor(BASE)?.token === '0x036CbD53842c5426634e7929541eC2318f3dCF7e' &&
      tokenGasPaymasterFor(SEPOLIA) === null && tokenGasPaymasterFor(MAINNET) === null && tokenGasPaymasterFor('eip155:8453') === null && tokenGasPaymasterFor('bip122:x') === null);
  check('the fee token is the Base Sepolia USDC the token list offers (tokens.ts known tokens)',
    knownTokensForChain(BASE).some((t) => t.symbol === 'USDC' && same(t.assetId.reference, USDC) && t.decimals === 6));
  check('readiness: token-gas is a test-network-only, enforced feature, allowed on Base Sepolia, refused on mainnet',
    featureReadiness('token-gas').status === 'testnet-only' && featureReadiness('token-gas').enforced &&
      isFeatureAllowed('token-gas', BASE) && !isFeatureAllowed('token-gas', MAINNET) && !isFeatureAllowed('token-gas', 'eip155:8453'));

  const offer = (chain, cfg, extra = {}) => tokenGasOffer({ chainCaip2: chain, config: cfg, owner: OWNER_0, passkeySigner: false, ...extra });
  const avail = offer(BASE, configFor(BASE));
  check('Base Sepolia + Kernel v3.3 at its own address: available', avail.kind === 'available' && avail.paymaster === PAYMASTER && same(avail.token, USDC));
  const sep = offer(SEPOLIA, configFor(SEPOLIA));
  check('Ethereum Sepolia: hidden with the honest sentence (names the Circle networks and why Sepolia lacks it)',
    sep.kind === 'unavailable' && sep.reason === tokenGasNotOnNetworkSentence(SEPOLIA) &&
      sep.reason ===
        'Paying the network fee in USDC is offered only on Base Sepolia and Arbitrum Sepolia, where Circle’s token paymaster for EntryPoint v0.7 has been checked on-chain. It is not available on Ethereum Sepolia. On Ethereum Sepolia the same paymaster address does not serve EntryPoint v0.7 (its entryPoint() call reverts and it holds no deposit there).',
    sep.reason);
  check('mainnet: not offered (smart accounts themselves are test-network-only there)', offer(MAINNET, configFor(MAINNET)).kind === 'unavailable');
  check('the sentence names the active network and adds the Sepolia clause only there',
    tokenGasNotOnNetworkSentence(MAINNET).endsWith('It is not available on Ethereum.') && !tokenGasNotOnNetworkSentence(MAINNET).includes('Ethereum Sepolia the same'),
    tokenGasNotOnNetworkSentence(MAINNET));
  check('…and on another network it also names the ERC-7677 network (the Send screen offers it there)',
    tokenGasNotOnNetworkSentence(MAINNET) === 'Paying the network fee in USDC is offered only on Base Sepolia and Arbitrum Sepolia, where Circle’s token paymaster for EntryPoint v0.7 has been checked on-chain, and on Ethereum Sepolia through Pimlico’s token paymaster (reached through the saved bundler). It is not available on Ethereum.',
    tokenGasNotOnNetworkSentence(MAINNET));
  check('no smart-account configuration: not offered', offer(BASE, null).reason === TOKEN_GAS_NOT_CONFIGURED_NOTE);
  check('SimpleAccount: not offered (no ERC-1271)', offer(BASE, configFor(BASE, { accountType: 'simple' })).reason === TOKEN_GAS_SIMPLE_ACCOUNT_NOTE);
  check('EIP-7702-upgraded owner: not offered (unverified path)', offer(BASE, configFor(BASE, { eip7702Owners: [OWNER_0] })).reason === TOKEN_GAS_7702_NOTE);
  check('…but another owner on the same chain still gets it', tokenGasOffer({ chainCaip2: BASE, config: configFor(BASE, { eip7702Owners: [owner1.address] }), owner: OWNER_0, passkeySigner: false }).kind === 'available');
  check('passkey signer on: not offered', offer(BASE, configFor(BASE), { passkeySigner: true }).reason === TOKEN_GAS_PASSKEY_NOTE);
  check('a sponsoring ERC-7677 paymaster is configured: not offered (gas is already free)', offer(BASE, configFor(BASE, { paymasterUrl: 'https://pm.example' })).reason === TOKEN_GAS_SPONSORED_NOTE);
  check('a recovered Kernel account attached to the owner: offered (same ERC-1271 envelope)',
    offer(BASE, configFor(BASE, { recoveredAccounts: [{ owner: OWNER_0, account: '0x' + '12'.repeat(20), attachedAt: 'x' }] })).kind === 'available');
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: on-chain paymaster check (and its cache)');
// ---------------------------------------------------------------------------
{
  forgetTokenGasChecks();
  let t = 1_000_000;
  const now = () => t;
  const node = tgNode();
  const ok = await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => node, now });
  check('a healthy paymaster passes and carries the state', ok.ok === true && ok.state.nativeTokenPrice === PRICE && ok.state.feeSpreadBips === 0n && same(ok.state.oracle, ORACLE));
  const n1 = node.calls.length;
  await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => node, now });
  check('a second check within the TTL makes no request', node.calls.length === n1);
  t += TOKEN_GAS_CHECK_TTL_MS + 1;
  await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => node, now });
  check('after the TTL it reads the chain again', node.calls.length > n1);
  const cases = [
    ['paused', { paused: true }, 'The paymaster is paused by its operator.'],
    ['another EntryPoint', { entryPoint: '0x' + '11'.repeat(20) }, 'The paymaster serves EntryPoint'],
    ['another token', { token: '0x' + '22'.repeat(20) }, 'The paymaster accepts only'],
    ['not staked', { staked: false }, 'not staked'],
    ['no deposit', { deposit: 0n }, 'no EntryPoint deposit'],
  ];
  for (const [label, o, text] of cases) {
    forgetTokenGasChecks();
    const r = await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => tgNode(o), now });
    check(`${label}: the choice is hidden with the engine's reason`, r.ok === false && r.reason.startsWith(TOKEN_GAS_UNAVAILABLE_TITLE) && r.reason.includes(text), r.reason);
  }
  forgetTokenGasChecks();
  const wrong = await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => tgNode({ chainIdHex: '0xaa36a7' }), now });
  check('an endpoint for another chain is refused (not read)', wrong.ok === false && wrong.reason.includes('11155111'));
  forgetTokenGasChecks();
  let failing = true;
  const flaky = tgNode();
  const flakyTransport = async (m, p) => {
    if (failing && m === 'eth_chainId') throw new TypeError('Network request failed');
    return flaky(m, p);
  };
  const down = await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => flakyTransport, now });
  failing = false;
  const back = await checkTokenGasPaymaster(NODE_URL, BASE, { transportFor: () => flakyTransport, now });
  check('a failed read is reported and not cached (the next check succeeds)', down.ok === false && down.reason.includes('could not be checked') && back.ok === true);
  check('Ethereum Sepolia is never read', (await checkTokenGasPaymaster(NODE_URL, SEPOLIA, { transportFor: () => { throw new Error('no request'); }, now })).ok === false);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: refusals before any request');
// ---------------------------------------------------------------------------
{
  const n = tgNode();
  const main = kernelBundle({ node: n, chainId: 1n });
  const e1 = await rejection(() => prepareAaTokenGasSend(main.bundle, OWNER_0, RECIPIENT, 1n));
  check('mainnet: FeatureNotAllowedError (readiness) with no request', e1 instanceof FeatureNotAllowedError && e1.featureId === 'token-gas' && n.calls.length === 0, e1?.message);
  const sepBundle = kernelBundle({ node: n, chainId: 11155111n });
  const e2 = await rejection(() => prepareAaTokenGasSend(sepBundle.bundle, OWNER_0, RECIPIENT, 1n));
  check('Ethereum Sepolia: TokenGasUnavailableError (no verified paymaster) with no request',
    e2 instanceof TokenGasUnavailableError && e2.message === tokenGasNotOnNetworkSentence(SEPOLIA) && n.calls.length === 0, e2?.message);
  for (const [label, opts] of [
    ['SimpleAccount', { accountType: 'simple' }],
    ['EIP-7702 account', { accountType: 'kernel-7702' }],
    ['sponsored bundle', { paymaster: { url: 'https://pm.example', contextJson: null } }],
  ]) {
    const b = kernelBundle({ node: n, ...opts });
    const e = await rejection(() => prepareAaTokenGasSend(b.bundle, OWNER_0, RECIPIENT, 1n));
    check(`${label}: refused with the account sentence, no request`, e?.message === TOKEN_GAS_ACCOUNT_REFUSAL && n.calls.length === 0, e?.message);
  }
  const wrongDomain = kernelBundle({ node: tgNode({ domainOk: false }) });
  const e3 = await rejection(() => prepareAaTokenGasSend(wrongDomain.bundle, OWNER_0, RECIPIENT, 1n));
  check('a USDC DOMAIN_SEPARATOR that does not match its EIP-712 domain is refused before the gate', e3?.message.includes('refusing to sign a permit'), e3?.message);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: the quote (worst case recomputed independently)');
// ---------------------------------------------------------------------------
let nativeQuote;
{
  const { bundle, node, bundler } = kernelBundle({ node: tgNode({ usdc: 1_000_000n }) });
  nativeQuote = await prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 12_345n);
  const tg = nativeQuote.tokenGas;
  const expected = expectedCharge({ gas: CEILING_GAS, maxFee: MAX_FEE });
  check('worst case = ((35,000 + 1,735,000 gas) × maxFee × price / 1e18 + 1) × (1 + spread)',
    tg.maxTokenCharge === expected.total && tg.requiredPrefundWei === expected.prefund, `${tg.maxTokenCharge} vs ${expected.total}`);
  check('the quote carries the paymaster, token, price, spread, extra gas, oracle and limits it was computed with',
    tg.paymaster === PAYMASTER && same(tg.token, USDC) && tg.decimals === 6 && tg.nativeTokenPrice === PRICE && tg.feeSpreadBips === 0n &&
      tg.additionalGasCharge === 35_000n && same(tg.oracle, ORACLE) && tg.estimationGasCeiling === 1_500_000n &&
      tg.paymasterVerificationGasLimit === 200_000n && tg.paymasterPostOpGasLimit === 35_000n && tg.tokenBalance === 1_000_000n);
  check('no ETH fee: fee 0, total = amount, gas fields 0 (not estimated before the gate), not sponsored',
    nativeQuote.fee === 0n && nativeQuote.total === 12_345n && nativeQuote.amount === 12_345n && nativeQuote.callGasLimit === 0n &&
      nativeQuote.verificationGasLimit === 0n && nativeQuote.preVerificationGas === 0n && nativeQuote.sponsored === false);
  check('quote fees are the node suggestion (no bundler floor served)', nativeQuote.maxFeePerGas === MAX_FEE && nativeQuote.maxPriorityFeePerGas === 1_000_000n);
  check('the quote made no bundler estimate and signed nothing (only node reads and the fee-floor probe)',
    bundler.estimated.length === 0 && bundler.sent.length === 0 &&
      bundler.calls.every((c) => ['rundler_maxPriorityFeePerGas', 'pimlico_getUserOperationGasPrice'].includes(c.method)) &&
      node.calls.every((c) => !String(c.method).includes('UserOperation')));
  check('sender = the Kernel counterfactual, still undeployed', nativeQuote.sender === KERNEL_ACCOUNT_0 && nativeQuote.deployed === false);

  // Spread and the bundler's priority floor change the figure exactly.
  const n2 = tgNode({ usdc: 5_000_000n, spread: 1_000n });
  const b2 = tgBundler(n2, { floor: 100_000_000n });
  const q2 = await prepareAaTokenGasSend(kernelBundle({ node: n2, bundler: b2 }).bundle, OWNER_0, RECIPIENT, 1n);
  // The quote prices at the floor plus aa.ts AA_FEE_FLOOR_HEADROOM_PERCENT
  // (100 % since 2026-10-04): 0.1 gwei → 0.2 gwei.
  const fee2 = MAX_FEE + (200_000_000n - 1_000_000n);
  check('with a 10% spread and a 0.1 gwei bundler floor (+100% headroom) the worst case follows exactly',
    q2.maxFeePerGas === fee2 && q2.tokenGas.maxTokenCharge === expectedCharge({ gas: CEILING_GAS, maxFee: fee2, spread: 1_000n }).total,
    `${q2.tokenGas.maxTokenCharge}`);
  // Control (mutation guard): a different ceiling would give a different figure.
  check('control: a 1,400,000-gas ceiling would not match (the figure is ceiling-sensitive)',
    expectedCharge({ gas: CEILING_GAS - 100_000n, maxFee: MAX_FEE }).total !== tg.maxTokenCharge);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: confirm-screen sentences');
// ---------------------------------------------------------------------------
{
  const max = fmt6(nativeQuote.tokenGas.maxTokenCharge);
  check('fee sentence', tokenGasFeeSentence(max) === `Network fee paid in USDC: up to ${max} USDC; the unused part is refunded in the same transaction; no ETH is needed for the fee.`);
  check('grant sentence', tokenGasGrantSentence(max) === `A one-time permit letting Circle’s paymaster take at most ${max} USDC. The permit is used up by this operation, so normally nothing stays approved.`);
  check('rate sentence names the on-chain oracle', tokenGasRateSentence(PRICE, 6, 'test ETH') === '1 test ETH = 3000 USDC, from the paymaster’s on-chain oracle.');
  check('Base Sepolia says the test oracle is a fixed price; other chains say nothing',
    tokenGasOracleNote(BASE) === TOKEN_GAS_FIXED_ORACLE_NOTE && TOKEN_GAS_FIXED_ORACLE_NOTE === 'On Base Sepolia the paymaster’s test oracle returns a fixed price; it is not a market rate.' && tokenGasOracleNote(SEPOLIA) === null);
  check('spread text (exact, from chain)', tokenGasSpreadText(0n) === '0% (0 basis points), read from the paymaster' && tokenGasSpreadText(1_000n) === '10% (1000 basis points), read from the paymaster' && tokenGasSpreadText(5n) === '0.05% (5 basis points), read from the paymaster');
  check('the estimate-after-approval sentence', TOKEN_GAS_ESTIMATE_AFTER_APPROVAL === 'The bundler’s gas estimate runs after you approve, because Circle’s paymaster needs a permit signed by your smart account first. If the estimate fails, nothing is sent.');
  check('charged sentence', tokenGasChargedSentence('0.005392', '0.015291') === 'Network fee charged: 0.005392 USDC (up to 0.015291 USDC was permitted; the rest was refunded in the same transaction).');
  const send = readFileSync(new URL('../src/screens/SendScreen.tsx', import.meta.url), 'utf8');
  // Phase 14 integration: the confirm renders tokenGasConfirmLines (both
  // sources); the Circle strings it yields are pinned byte for byte against
  // these functions in the "SendScreen wiring" section at the end.
  check('SendScreen shows the fee, grant, rate, oracle note, spread, paymaster and estimate sentences on the USDC-fee confirm',
    ['feeSentence', 'grantSentence', 'rateValue', 'rateNote', 'spreadNote', 'paymasterLabel', 'estimateSentence', 'worstCaseHint'].every((f) => tgLinesRendered(appSource).has(f)) &&
      sendRowWith(appSource, { value: 'tgLines.rateValue', sub: 'tgLines.rateNote' }) && sendRowWith(appSource, { sub: 'tgLines.spreadNote' }) &&
      sendRowWith(appSource, { label: 'tgLines.paymasterLabel' }));
  check('…mutant caught: the confirm without the worst-case hint',
    ...mutantCaught(appSource, [{ node: (q) => tgLineNodes(q, 'worstCaseHint'), to: 'null', what: "the rendered tgLines.worstCaseHint in Send" }],
      (t) => !tgLinesRendered(t).has('worstCaseHint')));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …and keeps "Bundler gas estimate passed" for every other smart-account quote', send.includes('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).'));
  const feeDefaultOk = (q) => declarationsIn(q, screenParts(q, 'Send'), '[feeInUsdc, setFeeInUsdc]').map((d) => d.init).join() === 'useState(false)';
  check('the choice is a switch that defaults to ETH (feeInUsdc starts false)', feeDefaultOk(appSource));
  check('…mutant caught: the USDC fee chosen by default',
    ...mutantCaught(appSource, [{ node: (q) => declarationsIn(q, screenParts(q, 'Send'), '[feeInUsdc, setFeeInUsdc]').map((d) => d.node.initializer), to: 'useState(true)', what: "Send's feeInUsdc state" }],
      (t) => !feeDefaultOk(t)));
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: funding refusals and Max');
// ---------------------------------------------------------------------------
{
  const worst = nativeQuote.tokenGas.maxTokenCharge;
  // Native.
  const poorUsdc = kernelBundle({ node: tgNode({ usdc: worst - 1n }) });
  const e1 = await rejection(() => prepareAaTokenGasSend(poorUsdc.bundle, OWNER_0, RECIPIENT, 1n));
  check('USDC one unit below the worst case: AaFundingError naming the smart account and both USDC figures',
    e1 instanceof AaFundingError && e1.message.includes(`Fund the smart account address ${KERNEL_ACCOUNT_0} with USDC`) &&
      e1.message.includes(`holds ${fmt6(worst - 1n)} USDC`) && e1.message.includes(`up to ${fmt6(worst)} USDC`), e1?.message);
  const exact = await prepareAaTokenGasSend(kernelBundle({ node: tgNode({ usdc: worst }) }).bundle, OWNER_0, RECIPIENT, 1n);
  check('USDC exactly the worst case: accepted (boundary)', exact.tokenGas.maxTokenCharge === worst);
  const e2 = await rejection(() => prepareAaTokenGasSend(kernelBundle({ node: tgNode({ eth: 100n }) }).bundle, OWNER_0, RECIPIENT, 101n));
  check('native amount above the ETH balance is refused (and says the fee needs no ETH)', e2 instanceof AaFundingError && e2.message.includes('no ETH is needed for it'), e2?.message);
  const full = await prepareAaTokenGasSend(kernelBundle({ node: tgNode({ eth: 100n }) }).bundle, OWNER_0, RECIPIENT, 100n);
  check('native amount equal to the whole ETH balance is accepted (no ETH fee)', full.amount === 100n && full.total === 100n);
  check('native Max = the full ETH balance', (await maxAaTokenGasSend(kernelBundle({ node: tgNode({ eth: 777n }) }).bundle, OWNER_0)) === 777n);
  const e3 = await rejection(() => maxAaTokenGasSend(poorUsdc.bundle, OWNER_0));
  check('native Max refuses when the USDC cannot cover the fee', e3 instanceof AaFundingError);
  // Circle's path prices no transfer: the worst case is the engine stub's fixed
  // ceiling (tokenGasFacts), so neither the value nor the recipient of the
  // transfer can change it, and the bundler is never asked for an estimate.
  {
    const kb = kernelBundle({ node: tgNode({ eth: 777n }) });
    const withTo = await maxAaTokenGasSend(kb.bundle, OWNER_0, { to: RECIPIENT });
    check('Circle native Max: the same full ETH balance with a recipient passed, and no bundler estimate at all (the worst case is the fixed ceiling)',
      withTo === 777n && kb.bundler.estimated.length === 0 && !kb.bundler.calls.some((c) => c.method === 'eth_estimateUserOperationGas'));
    const e3to = await rejection(() => maxAaTokenGasSend(poorUsdc.bundle, OWNER_0, { to: RECIPIENT }));
    check('…and the same refusal with a recipient passed (the figure does not depend on it)', e3to instanceof AaFundingError && e3to.message === e3.message);
    const tgSrc = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    check('…tokenGasFacts takes the worst case from the fixed ceiling: TOKEN_GAS_ESTIMATION_CEILING as verification gas, call gas and preVerificationGas 0',
      /const worst = quoteCircleTokenCharge\(state, \{\s*verificationGasLimit: TOKEN_GAS_ESTIMATION_CEILING,\s*callGasLimit: 0n,\s*preVerificationGas: 0n,/.test(tgSrc));
  }
  const trimmed = await prepareAaTokenGasSend(kernelBundle({ node: tgNode({ eth: 500n }) }).bundle, OWNER_0, RECIPIENT, 600n, { fromMax: true });
  check('native fromMax above a balance that fell is lowered to the balance (never raised)', trimmed.amount === 500n && trimmed.maxAdjustment?.requested === 600n);

  // USDC send: amount + fee from the same balance.
  const usdcTarget = { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: BASE };
  const bal = 2_000_000n;
  const uBundle = () => kernelBundle({ node: tgNode({ usdc: bal }) }).bundle;
  const max = await maxAaTokenGasErc20Send(uBundle(), OWNER_0, usdcTarget);
  check('USDC Max = balance − worst-case fee', max === bal - worst, `${max}`);
  const atMax = await prepareAaTokenGasErc20Send(uBundle(), OWNER_0, { ...usdcTarget, amount: max });
  check('USDC Max quotes (amount + worst case = balance exactly)', atMax.token.amount === max && atMax.tokenSpend.amount === max && atMax.tokenGas.maxTokenCharge + max === bal);
  const e4 = await rejection(() => prepareAaTokenGasErc20Send(uBundle(), OWNER_0, { ...usdcTarget, amount: max + 1n }));
  check('one unit more is refused with "plus a network fee"', e4 instanceof AaFundingError && e4.message.includes(`needs ${fmt6(max + 1n)} USDC plus a network fee of up to ${fmt6(worst)} USDC`), e4?.message);
  const low = await prepareAaTokenGasErc20Send(uBundle(), OWNER_0, { ...usdcTarget, amount: max + 7n }, { fromMax: true });
  check('USDC fromMax lowers to balance − worst case in one exact step', low.token.amount === max && low.maxAdjustment?.requested === max + 7n && low.calls.length === 1);
  const transfer = new ethers.Interface(['function transfer(address,uint256)']).decodeFunctionData('transfer', low.calls[0].data);
  check('…and the transfer calldata carries the lowered amount (ethers decode)', same(transfer[0], RECIPIENT) && transfer[1] === max && same(low.calls[0].to, USDC) && low.calls[0].value === 0n);
  check('a tiny USDC balance gives Max 0', (await maxAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: worst }) }).bundle, OWNER_0, usdcTarget)) === 0n);

  // Another token (EURC): its own balance for the amount, USDC for the fee.
  const eurcTarget = { contract: EURC, recipient: RECIPIENT, symbol: 'EURC', decimals: 6, chainCaip2: BASE };
  check('EURC Max = the full EURC balance', (await maxAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: worst, eurc: 4_321n }) }).bundle, OWNER_0, eurcTarget)) === 4_321n);
  const e5 = await rejection(() => maxAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: worst - 1n, eurc: 4_321n }) }).bundle, OWNER_0, eurcTarget));
  check('EURC Max refuses when USDC cannot cover the fee', e5 instanceof AaFundingError);
  const e6 = await rejection(() => prepareAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: worst, eurc: 10n }) }).bundle, OWNER_0, { ...eurcTarget, amount: 11n }));
  check('EURC amount above its balance is refused', e6?.message.includes('exceeds the token balance of 10 base units'), e6?.message);
  const eq = await prepareAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: worst, eurc: 10n }) }).bundle, OWNER_0, { ...eurcTarget, amount: 10n });
  check('EURC send quote: EURC balance on tokenSpend, USDC balance on tokenGas', eq.tokenSpend.balance === 10n && eq.tokenGas.tokenBalance === worst);
  const e7 = await rejection(() => prepareAaTokenGasErc20Send(uBundle(), OWNER_0, { ...usdcTarget, chainCaip2: SEPOLIA, amount: 1n }));
  check('a token from another chain is refused before any request', e7?.message.includes('belongs to eip155:11155111'), e7?.message);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: spending limits (decision: the USDC fee is not counted)');
// ---------------------------------------------------------------------------
{
  const input = spendingInputForQuote(nativeQuote, OWNER_0);
  check('the quote reports no ETH fee to the limits and its calls unchanged', input.fee === 0n && input.spender === KERNEL_ACCOUNT_0 && input.calls === nativeQuote.calls);
  let refused = null;
  try {
    validatePolicyList({ chain: BASE, owner: OWNER_0 }, [{ id: 'p', token: USDC, symbol: 'USDC', decimals: 6, cap: 1n, windowSeconds: 3600, allowOverride: false, countFees: true }], [USDC]);
  } catch (e) {
    refused = e;
  }
  check('…because a USDC limit cannot count fees at all (countFees is native-only)', refused?.message === 'Network fees can only be counted in a limit on the network’s own coin.', refused?.message);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: quote -> gate -> estimate -> sign -> send');
// ---------------------------------------------------------------------------
{
  const node = tgNode({ usdc: 2_000_000n, eth: 0n });
  const bundler = tgBundler(node);
  const { bundle } = kernelBundle({ node, bundler });
  const quote = await prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n);
  const shown = quote.tokenGas.maxTokenCharge;
  check('quoting signed nothing and estimated nothing', bundler.estimated.length === 0 && bundler.sent.length === 0);
  const { userOpHash } = await sendAa(bundle, owner, quote);
  check('sendAa returns the bundler userOpHash', userOpHash === USEROP_HASH);
  check('exactly one estimate and one submission', bundler.estimated.length === 1 && bundler.sent.length === 1);
  const stub = bundler.estimated[0];
  const stubPermit = permitOf(stub);
  check('the estimation op names Circle’s paymaster with the stub limits (200,000 / 35,000)',
    same(stub.paymaster, PAYMASTER) && BigInt(stub.paymasterVerificationGasLimit) === 200_000n && BigInt(stub.paymasterPostOpGasLimit) === 35_000n);
  check('the stub permit is for EXACTLY the displayed worst case', stubPermit.amount === shown && same(stubPermit.token, USDC), `${stubPermit?.amount} vs ${shown}`);
  check('the stub permit is the account’s ERC-1271 signature (Kernel envelope; owner recovered by ethers) with deadline = max uint256',
    permitAccepted({ account: KERNEL_ACCOUNT_0, amount: stubPermit.amount, nonce: 0n, signature: stubPermit.signature }));
  check('control: the same signature does not validate for another amount, spender or deadline',
    !permitAccepted({ account: KERNEL_ACCOUNT_0, amount: stubPermit.amount + 1n, nonce: 0n, signature: stubPermit.signature }) &&
      !permitAccepted({ account: KERNEL_ACCOUNT_0, amount: stubPermit.amount, nonce: 0n, signature: stubPermit.signature, spender: RECIPIENT }) &&
      !permitAccepted({ account: KERNEL_ACCOUNT_0, amount: stubPermit.amount, nonce: 0n, signature: stubPermit.signature, deadline: 1n }));

  const op = bundler.sent[0];
  const finalPermit = permitOf(op);
  const padded = { call: (50_000n * 130n) / 100n, verification: (300_000n * 110n) / 100n, pre: (60_000n * 105n) / 100n, pmv: (80_000n * 110n) / 100n };
  check('the submitted limits are the estimate with the live-proven padding (call 130%, verification 110%, preVerification 105%, paymaster verification 110%)',
    BigInt(op.callGasLimit) === padded.call && BigInt(op.verificationGasLimit) === padded.verification &&
      BigInt(op.preVerificationGas) === padded.pre && BigInt(op.paymasterVerificationGasLimit) === padded.pmv && BigInt(op.paymasterPostOpGasLimit) === 35_000n);
  const finalExpected = expectedCharge({ gas: padded.call + padded.verification + padded.pre + padded.pmv + 35_000n, maxFee: MAX_FEE });
  check('the final permit is the post-estimate worst case (recomputed independently)', finalPermit.amount === finalExpected.total, `${finalPermit.amount} vs ${finalExpected.total}`);
  check('…and is never above what the user saw', finalPermit.amount <= shown && finalPermit.amount > 0n);
  check('the final permit validates through the Kernel ERC-1271 envelope (same nonce as the stub: at most one can take effect)',
    permitAccepted({ account: KERNEL_ACCOUNT_0, amount: finalPermit.amount, nonce: 0n, signature: finalPermit.signature }));
  check('the operation uses the quote’s fees', BigInt(op.maxFeePerGas) === quote.maxFeePerGas && BigInt(op.maxPriorityFeePerGas) === quote.maxPriorityFeePerGas);
  check('the counterfactual account deploys in the same operation (meta factory)', same(op.factory, KERNEL_V3_3.metaFactory));
  const exec = decodeKernelExecute(op.callData);
  check('callData = the reviewed call (ethers decode)', exec.calls.length === 1 && same(exec.calls[0].to, RECIPIENT) && exec.calls[0].value === 0n);
  const full = {
    ...fromRpcOp(op),
    paymaster: op.paymaster,
    paymasterVerificationGasLimit: BigInt(op.paymasterVerificationGasLimit),
    paymasterPostOpGasLimit: BigInt(op.paymasterPostOpGasLimit),
    paymasterData: toBytes(op.paymasterData),
  };
  const hash = getUserOpHash(full, ENTRYPOINT_V07, CHAIN_ID);
  check('the userOp signature (covering paymasterAndData) recovers to the owner (ethers)', ethers.verifyMessage(hash, op.signature) === OWNER_0);
  const nodeSigning = node.calls.filter((c) => c.method === 'eth_call' && same(c.params[0].to, USDC) && c.params[0].data.startsWith(sel('nonces(address)')));
  check('the permit nonce was read for each permit (stub and final) plus once at quote time', nodeSigning.length === 3, `${nodeSigning.length}`);

  // A deployed account and a USDC send (amount + fee from one balance).
  const n2 = tgNode({ usdc: 2_000_000n, deployed: true });
  const b2 = tgBundler(n2);
  const k2 = kernelBundle({ node: n2, bundler: b2 });
  const q2 = await prepareAaTokenGasErc20Send(k2.bundle, OWNER_0, { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: BASE, amount: 1_000_000n });
  await sendAa(k2.bundle, owner, q2);
  const op2 = b2.sent[0];
  check('deployed account: no factory, transfer(recipient, 1 USDC) from the account',
    op2.factory === undefined && (() => {
      const e = decodeKernelExecute(op2.callData);
      const t = new ethers.Interface(['function transfer(address,uint256)']).decodeFunctionData('transfer', e.calls[0].data);
      return same(e.calls[0].to, USDC) && same(t[0], RECIPIENT) && t[1] === 1_000_000n;
    })());
  check('deployed account: the final permit validates and stays ≤ the displayed worst case',
    permitAccepted({ account: KERNEL_ACCOUNT_0, amount: permitOf(op2).amount, nonce: 0n, signature: permitOf(op2).signature }) && permitOf(op2).amount <= q2.tokenGas.maxTokenCharge);

  // The quote is bound to its signer.
  const e = await rejection(() => sendAa(k2.bundle, owner1, q2));
  check('a signer whose smart account is not the quoted sender is refused before signing', e?.message.includes('Nothing was signed') && b2.sent.length === 1);
}


// ---------------------------------------------------------------------------
// Slice p33-15b: "Send again" on a USDC-fee route. The route sends on the root
// lane 0 only, so a re-send may be signed only for the pin's own key (0) and
// the pin's own nonce; otherwise it is refused before any estimate, stub or
// prompt ('resend-same-way' for another key, 'resend-moved' for a moved
// nonce). `env(seq)` builds a fresh deployed-account environment whose lane-0
// sequence is `seq` (undefined: the fake's own answer, as at f66a560);
// `prepare(bundle, options)` quotes the route; `stubCalls(bundler)` counts
// paymaster stub requests; `atF66a560` is the no-pin record made on the
// f66a560 source with P15_RECORD=1.
// ---------------------------------------------------------------------------
const P15_PASSKEY_KEY = 141685915355477226820669440399189748983117594139099136n;
const p15Json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x instanceof Uint8Array ? toHex(x) : x));
const p15Req = (who, c) => `${who}:${c.method}${c.method === 'eth_call' ? ':' + c.params[0].data.slice(0, 10) : ''}`;

async function p15TokenGasResend({ route, env, prepare, stubCalls, atF66a560 }) {
  const aaNs = await import('../src/wallet/aa.ts');
  const { en } = await import('../src/i18n/en.ts');
  const refused = (e, reason) => aaNs.isAaLaneRefusalError(e) && e.reason === reason;
  const pin = (nonceKey, seq, sender = KERNEL_ACCOUNT_0) => ({ sender, nonceKey, nonce: (nonceKey << 64n) | seq });
  const quiet = (b) => b.estimated.length === 0 && b.sent.length === 0 && stubCalls(b) === 0;

  // The lane's nonce is still the pin's: allowed, on exactly the pin's key and nonce.
  {
    const { bundle, bundler } = env(7n);
    let q = null;
    const quoted = await rejection(async () => {
      q = await prepare(bundle, { resendOf: pin(0n, 7n) });
    });
    const pre = q && (await rejection(() => aaNs.checkAaQuoteBeforeApproval(bundle.bundler, q)));
    const sent = q && (await rejection(() => aaNs.sendAa(bundle, owner, q)));
    const op = bundler.sent[0];
    check(`${route}: a lane-0 pin whose nonce is still the lane's is quoted with the pin, passes the pre-prompt check and is sent once with exactly the pin's key and nonce`,
      quoted === null && q.resendPin?.nonceKey === 0n && q.resendPin?.nonce === 7n && pre === null && sent === null && bundler.sent.length === 1 && BigInt(op.nonce) === 7n,
      `${String(quoted?.message)} ${q?.resendPin?.nonce} ${String(pre?.message)} ${String(sent?.message)} ${op?.nonce}`);
  }
  // The lane's nonce has moved: refused at the quote, before any estimate or stub.
  {
    const { bundle, bundler } = env(8n);
    const e = await rejection(() => prepare(bundle, { resendOf: pin(0n, 7n) }));
    check(`${route}: a lane-0 pin whose nonce has moved (7 -> 8) is refused 'resend-moved' in the existing words, before any estimate, stub or send`,
      refused(e, 'resend-moved') && e.message === en['aa.lanes.resendMoved'] && quiet(bundler), String(e?.message));
  }
  // Another key: lanes 1 to 3 and a passkey's key are refused, before any estimate or stub.
  for (const key of [1n, 2n, 3n, P15_PASSKEY_KEY]) {
    const { bundle, bundler } = env(7n);
    const e = await rejection(() => prepare(bundle, { resendOf: pin(key, 0n) }));
    check(`${route}: a pin on key ${key === P15_PASSKEY_KEY ? 'of a passkey' : key} is refused 'resend-same-way' in the existing words, before any estimate, stub or send`,
      refused(e, 'resend-same-way') && e.message === en['aa.lanes.resendSameWay'] && quiet(bundler), String(e?.message));
  }
  // A pin for another sender is ignored, as on every route (a question for the record).
  {
    const { bundle } = env(7n);
    let q = null;
    const e = await rejection(async () => {
      q = await prepare(bundle, { resendOf: pin(0n, 3n, RECIPIENT) });
    });
    check(`${route}: a pin for another sender is ignored (the quote carries no pin)`, e === null && q.resendPin === undefined, String(e?.message));
  }
  // The same sender spelled in lower-case letters is this sender: the pin is held, not ignored
  // (a pending record may keep the address in either spelling).
  {
    const { bundle, bundler } = env(8n);
    const e = await rejection(() => prepare(bundle, { resendOf: pin(0n, 7n, KERNEL_ACCOUNT_0.toLowerCase()) }));
    check(`${route}: a pin that names this sender in lower-case letters is held like any other (a moved nonce is refused 'resend-moved', before any estimate, stub or send)`,
      KERNEL_ACCOUNT_0 !== KERNEL_ACCOUNT_0.toLowerCase() && refused(e, 'resend-moved') && quiet(bundler), String(e?.message));
  }
  // Quoted, then the lane moved before Approve: the pre-prompt check refuses; and sendAa refuses
  // by itself when a caller skips that check. Nothing is sent, no estimate or stub after the quote.
  {
    const { bundle, node, bundler } = env(7n);
    const q = await prepare(bundle, { resendOf: pin(0n, 7n) });
    const est = bundler.estimated.length;
    const stubs = stubCalls(bundler);
    node.state.nonceSeq = 8n;
    const pre = await rejection(() => aaNs.checkAaQuoteBeforeApproval(bundle.bundler, q));
    check(`${route}: quoted at the pin's nonce, then the lane moved: the pre-prompt check refuses 'resend-moved'`,
      refused(pre, 'resend-moved') && bundler.sent.length === 0, String(pre?.message));
    const { bundle: b2, node: n2, bundler: r2 } = env(7n);
    const q2 = await prepare(b2, { resendOf: pin(0n, 7n) });
    const est2 = r2.estimated.length;
    const stubs2 = stubCalls(r2);
    n2.state.nonceSeq = 8n;
    const e2 = await rejection(() => aaNs.sendAa(b2, owner, q2));
    check(`${route}: the same with the screen's check skipped: sendAa refuses 'resend-moved' before signing (no estimate, stub or send after the quote)`,
      refused(e2, 'resend-moved') && r2.sent.length === 0 && r2.estimated.length === est2 && stubCalls(r2) === stubs2 &&
        bundler.estimated.length === est && stubCalls(bundler) === stubs, String(e2?.message));
  }
  // The lane moves between sendAa's own read and the operation the engine builds: the signing guard refuses.
  {
    const { bundle, node, bundler } = env(7n);
    const q = await prepare(bundle, { resendOf: pin(0n, 7n) });
    let reads = 0;
    node.state.nonceSeq = () => (++reads <= 1 ? 7n : 8n);
    const e = await rejection(() => aaNs.sendAa(bundle, owner, q));
    check(`${route}: the lane moves after sendAa's own read: the signing guard refuses 'resend-moved' and nothing is sent`,
      refused(e, 'resend-moved') && bundler.sent.length === 0 && reads >= 2, `${String(e?.message)} reads ${reads}`);
  }
  // A quote whose pin names another key than the route's (a caller that edits the quote) is refused by sendAa.
  {
    const { bundle, bundler } = env(7n);
    const q = await prepare(bundle, {});
    q.resendPin = { nonceKey: 1n, nonce: 1n << 64n };
    const e = await rejection(() => aaNs.sendAa(bundle, owner, q));
    check(`${route}: a quote edited to carry another key's pin is refused 'resend-same-way' by sendAa, nothing sent`,
      refused(e, 'resend-same-way') && bundler.sent.length === 0, String(e?.message));
  }
  // No pin: the same requests, quote and operation as at f66a560.
  {
    const { bundle, node, bundler } = env(undefined);
    const q = await prepare(bundle, {});
    await aaNs.sendAa(bundle, owner, q);
    const reqs = [...node.calls.map((c) => p15Req('node', c)), ...bundler.calls.map((c) => p15Req('bundler', c))].join(',');
    const json = p15Json({ quote: q, sent: bundler.sent });
    if (process.env.P15_RECORD === '1') console.log(`P15_NO_PIN_RECORD ${route} ${JSON.stringify({ reqs, json })}`);
    check(`${route}: no pin: the same node and bundler requests, the same quote and the same operation as at f66a560`,
      !('resendPin' in q) && atF66a560 !== undefined && reqs === atF66a560.reqs && json === atF66a560.json, `${reqs}\n${json}`);
  }
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: "Send again" on the Circle route (slice p33-15b)');
// ---------------------------------------------------------------------------
{
  // Recorded on the f66a560 source with P15_RECORD=1 (the same fakes, the same calls).
  const P15_CIRCLE_AT_F66A560 = {
    "Circle, ETH": {
      reqs: "node:eth_chainId,node:eth_call:0x48aac392,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_call:0xb0d691fe,node:eth_call:0xfc0c546a,node:eth_call:0x3b97e856,node:eth_call:0x0fdb11cf,node:eth_call:0x1c704f2e,node:eth_call:0x37876f0d,node:eth_call:0x5c975abb,node:eth_call:0x8da5cb5b,node:eth_call:0x7dc0d1d0,node:eth_getStorageAt,node:eth_call:0x5287ce12,node:eth_call:0x70a08231,node:eth_call:0x06fdde03,node:eth_call:0x54fd4d50,node:eth_call:0x7ecebe00,node:eth_call:0x3644e515,node:eth_getCode,node:eth_maxPriorityFeePerGas,node:eth_getCode,node:eth_call:0x35567e1a,node:eth_call:0xb0d691fe,node:eth_call:0xfc0c546a,node:eth_call:0x3b97e856,node:eth_call:0x0fdb11cf,node:eth_call:0x1c704f2e,node:eth_call:0x37876f0d,node:eth_call:0x5c975abb,node:eth_call:0x8da5cb5b,node:eth_call:0x7dc0d1d0,node:eth_getStorageAt,node:eth_call:0x5287ce12,node:eth_call:0x06fdde03,node:eth_call:0x54fd4d50,node:eth_call:0x7ecebe00,node:eth_call:0x3644e515,node:eth_call:0xb0d691fe,node:eth_call:0xfc0c546a,node:eth_call:0x3b97e856,node:eth_call:0x0fdb11cf,node:eth_call:0x1c704f2e,node:eth_call:0x37876f0d,node:eth_call:0x5c975abb,node:eth_call:0x8da5cb5b,node:eth_call:0x7dc0d1d0,node:eth_getStorageAt,node:eth_call:0x5287ce12,node:eth_call:0x70a08231,node:eth_call:0xdd62ed3e,node:eth_call:0x06fdde03,node:eth_call:0x54fd4d50,node:eth_call:0x7ecebe00,node:eth_call:0x3644e515,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas,bundler:eth_sendUserOperation",
      json: "{\"quote\":{\"kind\":\"aa\",\"calls\":[{\"to\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"value\":\"1n\",\"data\":\"0x\"}],\"to\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"amount\":\"1n\",\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"senderBalance\":\"10000000000000000n\",\"deployed\":true,\"callGasLimit\":\"0n\",\"verificationGasLimit\":\"0n\",\"preVerificationGas\":\"0n\",\"maxFeePerGas\":\"11000000n\",\"maxPriorityFeePerGas\":\"1000000n\",\"fee\":\"0n\",\"total\":\"1n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\",\"tokenGas\":{\"paymaster\":\"0x31BE08D380A21fc740883c0BC434FcFc88740b58\",\"token\":\"0x036CbD53842c5426634e7929541eC2318f3dCF7e\",\"symbol\":\"USDC\",\"decimals\":6,\"maxTokenCharge\":\"58411n\",\"requiredPrefundWei\":\"19085000000000n\",\"worstCaseWei\":\"19470000000000n\",\"nativeTokenPrice\":\"3000000000n\",\"feeSpreadBips\":\"0n\",\"additionalGasCharge\":\"35000n\",\"oracle\":\"0x74479c39ddafB0549eD6c26080c6e5d155300a89\",\"tokenBalance\":\"2000000n\",\"estimationGasCeiling\":\"1500000n\",\"paymasterVerificationGasLimit\":\"200000n\",\"paymasterPostOpGasLimit\":\"35000n\"}},\"sent\":[{\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"nonce\":\"0x0\",\"callData\":\"0xe9ae5c53000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000034aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0000000000000000000000000000000000000000000000000000000000000001000000000000000000000000\",\"callGasLimit\":\"0xfde8\",\"verificationGasLimit\":\"0x50910\",\"preVerificationGas\":\"0xf618\",\"maxFeePerGas\":\"0xa7d8c0\",\"maxPriorityFeePerGas\":\"0xf4240\",\"paymaster\":\"0x31BE08D380A21fc740883c0BC434FcFc88740b58\",\"paymasterVerificationGasLimit\":\"0x157c0\",\"paymasterPostOpGasLimit\":\"0x88b8\",\"paymasterData\":\"0x00036cbd53842c5426634e7929541ec2318f3dcf7e0000000000000000000000000000000000000000000000000000000000004f6901845adb2c711129d4f3966735ed98a9f09fc4ce573f7bd7b47a3a2e44098870e3802e809e2de6054381fc8dd5a440dcc05d522c9320eac09b23457aa8cf273a6ff7c85ee7f4c44e16f0e2b844a53098c2e129fda01b\",\"signature\":\"0x00e315232c90b2863b74483cfee8fd2b4b785f49312f76149b7bf5b7385b436d2f64b81a116c83619083658c66d3614157c076505d85595aa7dc84360f1c228d1b\"}]}",
    },
    "Circle, USDC": {
      reqs: "node:eth_chainId,node:eth_call:0x48aac392,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_call:0xb0d691fe,node:eth_call:0xfc0c546a,node:eth_call:0x3b97e856,node:eth_call:0x0fdb11cf,node:eth_call:0x1c704f2e,node:eth_call:0x37876f0d,node:eth_call:0x5c975abb,node:eth_call:0x8da5cb5b,node:eth_call:0x7dc0d1d0,node:eth_getStorageAt,node:eth_call:0x5287ce12,node:eth_call:0x70a08231,node:eth_call:0x06fdde03,node:eth_call:0x54fd4d50,node:eth_call:0x7ecebe00,node:eth_call:0x3644e515,node:eth_getCode,node:eth_maxPriorityFeePerGas,node:eth_getCode,node:eth_call:0x35567e1a,node:eth_call:0xb0d691fe,node:eth_call:0xfc0c546a,node:eth_call:0x3b97e856,node:eth_call:0x0fdb11cf,node:eth_call:0x1c704f2e,node:eth_call:0x37876f0d,node:eth_call:0x5c975abb,node:eth_call:0x8da5cb5b,node:eth_call:0x7dc0d1d0,node:eth_getStorageAt,node:eth_call:0x5287ce12,node:eth_call:0x06fdde03,node:eth_call:0x54fd4d50,node:eth_call:0x7ecebe00,node:eth_call:0x3644e515,node:eth_call:0xb0d691fe,node:eth_call:0xfc0c546a,node:eth_call:0x3b97e856,node:eth_call:0x0fdb11cf,node:eth_call:0x1c704f2e,node:eth_call:0x37876f0d,node:eth_call:0x5c975abb,node:eth_call:0x8da5cb5b,node:eth_call:0x7dc0d1d0,node:eth_getStorageAt,node:eth_call:0x5287ce12,node:eth_call:0x70a08231,node:eth_call:0xdd62ed3e,node:eth_call:0x06fdde03,node:eth_call:0x54fd4d50,node:eth_call:0x7ecebe00,node:eth_call:0x3644e515,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas,bundler:eth_sendUserOperation",
      json: "{\"quote\":{\"kind\":\"aa\",\"calls\":[{\"to\":\"0x036CbD53842c5426634e7929541eC2318f3dCF7e\",\"value\":\"0n\",\"data\":\"0xa9059cbb000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa00000000000000000000000000000000000000000000000000000000000f4240\"}],\"to\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"amount\":\"0n\",\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"senderBalance\":\"10000000000000000n\",\"deployed\":true,\"callGasLimit\":\"0n\",\"verificationGasLimit\":\"0n\",\"preVerificationGas\":\"0n\",\"maxFeePerGas\":\"11000000n\",\"maxPriorityFeePerGas\":\"1000000n\",\"fee\":\"0n\",\"total\":\"0n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\",\"tokenSpend\":{\"contract\":\"0x036CbD53842c5426634e7929541eC2318f3dCF7e\",\"amount\":\"1000000n\",\"symbol\":\"USDC\",\"balance\":\"2000000n\"},\"token\":{\"contract\":\"0x036CbD53842c5426634e7929541eC2318f3dCF7e\",\"recipient\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"amount\":\"1000000n\",\"symbol\":\"USDC\",\"decimals\":6},\"tokenGas\":{\"paymaster\":\"0x31BE08D380A21fc740883c0BC434FcFc88740b58\",\"token\":\"0x036CbD53842c5426634e7929541eC2318f3dCF7e\",\"symbol\":\"USDC\",\"decimals\":6,\"maxTokenCharge\":\"58411n\",\"requiredPrefundWei\":\"19085000000000n\",\"worstCaseWei\":\"19470000000000n\",\"nativeTokenPrice\":\"3000000000n\",\"feeSpreadBips\":\"0n\",\"additionalGasCharge\":\"35000n\",\"oracle\":\"0x74479c39ddafB0549eD6c26080c6e5d155300a89\",\"tokenBalance\":\"2000000n\",\"estimationGasCeiling\":\"1500000n\",\"paymasterVerificationGasLimit\":\"200000n\",\"paymasterPostOpGasLimit\":\"35000n\"}},\"sent\":[{\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"nonce\":\"0x0\",\"callData\":\"0xe9ae5c53000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000078036cbd53842c5426634e7929541ec2318f3dcf7e0000000000000000000000000000000000000000000000000000000000000000a9059cbb000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa00000000000000000000000000000000000000000000000000000000000f42400000000000000000\",\"callGasLimit\":\"0xfde8\",\"verificationGasLimit\":\"0x50910\",\"preVerificationGas\":\"0xf618\",\"maxFeePerGas\":\"0xa7d8c0\",\"maxPriorityFeePerGas\":\"0xf4240\",\"paymaster\":\"0x31BE08D380A21fc740883c0BC434FcFc88740b58\",\"paymasterVerificationGasLimit\":\"0x157c0\",\"paymasterPostOpGasLimit\":\"0x88b8\",\"paymasterData\":\"0x00036cbd53842c5426634e7929541ec2318f3dcf7e0000000000000000000000000000000000000000000000000000000000004f6901845adb2c711129d4f3966735ed98a9f09fc4ce573f7bd7b47a3a2e44098870e3802e809e2de6054381fc8dd5a440dcc05d522c9320eac09b23457aa8cf273a6ff7c85ee7f4c44e16f0e2b844a53098c2e129fda01b\",\"signature\":\"0x8d026f717dcb2d6ce7040c0cd449e8093d47f7e78fd8bc99800291b80ced3fc93bb09191858dda1ffd999c197d86a2d013371efad8c33b511f81b5896be1e7ea1b\"}]}",
    },
  };
  const env = (seq) => {
    const node = tgNode({ usdc: 2_000_000n, deployed: true, ...(seq !== undefined ? { nonceSeq: seq } : {}) });
    return kernelBundle({ node, bundler: tgBundler(node) });
  };
  const tgNs = await import('../src/wallet/token-gas.ts');
  await p15TokenGasResend({
    route: 'Circle, ETH',
    env,
    prepare: (bundle, o) => tgNs.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 1n, o),
    stubCalls: () => 0,
    atF66a560: P15_CIRCLE_AT_F66A560['Circle, ETH'],
  });
  await p15TokenGasResend({
    route: 'Circle, USDC',
    env,
    prepare: (bundle, o) =>
      tgNs.prepareAaTokenGasErc20Send(bundle, OWNER_0, { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: BASE, amount: 1_000_000n }, o),
    stubCalls: () => 0,
    atF66a560: P15_CIRCLE_AT_F66A560['Circle, USDC'],
  });
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: the cap (the charge can never exceed what the user saw)');
// ---------------------------------------------------------------------------
{
  // The oracle price doubles between the quote and the send.
  const node = tgNode({ usdc: 5_000_000n });
  const bundler = tgBundler(node);
  const { bundle } = kernelBundle({ node, bundler });
  const quote = await prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 1n);
  node.state.price = PRICE * 2n;
  const e1 = await rejection(() => sendAa(bundle, owner, quote));
  check('price rise: TokenGasChargeAboveLimitError before ANY permit is signed (no estimate, no submission)',
    e1 instanceof TokenGasChargeAboveLimitError && e1.limit === quote.tokenGas.maxTokenCharge && e1.required > e1.limit &&
      bundler.estimated.length === 0 && bundler.sent.length === 0, e1?.message);
  const d1 = describeTokenGasError(e1, quote.tokenGas);
  check('…described in plain words, telling the user to review again',
    d1?.title === TOKEN_GAS_FEE_ROSE_TITLE && d1.detail === tokenGasAboveLimitSentence(fmt6(e1.required), fmt6(e1.limit)) &&
      d1.detail.endsWith('Nothing was sent. Review the send again to see the new fee.'), d1?.detail);

  // The bundler's estimate is far above the ceiling: the final data is refused.
  const n2 = tgNode({ usdc: 5_000_000n });
  const b2 = tgBundler(n2, { estimate: { callGasLimit: '0x1e8480', verificationGasLimit: '0x1e8480', preVerificationGas: '0xea60', paymasterVerificationGasLimit: '0x13880' } });
  const k2 = kernelBundle({ node: n2, bundler: b2 });
  const q2 = await prepareAaTokenGasSend(k2.bundle, OWNER_0, RECIPIENT, 1n);
  const e2 = await rejection(() => sendAa(k2.bundle, owner, q2));
  check('estimate above the ceiling: refused at the final paymaster data, nothing submitted',
    e2 instanceof TokenGasChargeAboveLimitError && e2.limit === q2.tokenGas.maxTokenCharge && b2.estimated.length === 1 && b2.sent.length === 0, e2?.message);
  const nonceReads = n2.calls.filter((c) => c.method === 'eth_call' && same(c.params[0].to, USDC) && c.params[0].data.startsWith(sel('nonces(address)'))).length;
  check('…by the engine’s own maxTokenCharge check, before the final permit is even built (permit nonce read only for the quote and the stub)',
    nonceReads === 2, `${nonceReads}`);

  // The bundler's fee floor moves between the quote and the send. The USDC
  // worst case is priced at the quote's fees (floor + 100 % headroom) and the
  // operation is signed with exactly those fees, so the permit cap and the
  // floor rule compose: a drift inside the headroom changes nothing, a
  // larger one is refused before ANY permit is signed.
  {
    const n3 = tgNode({ usdc: 5_000_000n });
    const inner = tgBundler(n3, { floor: 100_000_000n });
    let floorNow = 100_000_000n;
    const b3 = async (method, params) =>
      method === 'pimlico_getUserOperationGasPrice'
        ? { standard: { maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x' + floorNow.toString(16) } }
        : inner(method, params);
    b3.estimated = inner.estimated;
    b3.sent = inner.sent;
    const k3 = kernelBundle({ node: n3, bundler: b3 });
    const q3 = await prepareAaTokenGasSend(k3.bundle, OWNER_0, RECIPIENT, 1n);
    check('USDC fee quote: priority = floor + 100 % (0.2 gwei)', q3.maxPriorityFeePerGas === 200_000_000n);
    floorNow = 200_000_001n; // one wei above the quoted priority fee
    const e3 = await rejection(() => sendAa(k3.bundle, owner, q3));
    check('floor above the quoted priority at send: AaFeeRoseError before any permit (no estimate, no submission)',
      e3 instanceof AaFeeRoseError && inner.estimated.length === 0 && inner.sent.length === 0, e3?.message);
    const again = await rejection(() => sendAa(k3.bundle, owner, q3));
    check('…and the same quote is not sent again', again?.message === AA_QUOTE_ALREADY_USED && inner.sent.length === 0);
    floorNow = 108_000_000n; // +8 %, inside the headroom
    const q4 = await prepareAaTokenGasSend(k3.bundle, OWNER_0, RECIPIENT, 1n);
    check('re-quote at the risen floor: priority 0.216 gwei, worst case priced at it', q4.maxPriorityFeePerGas === 216_000_000n);
    floorNow = 216_000_000n; // +100 % since the re-quote: exactly the headroom
    await sendAa(k3.bundle, owner, q4);
    const op4 = inner.sent[0];
    check('a +100 % drift (exactly the headroom): sent with EXACTLY the quoted fees, final permit ≤ the displayed USDC worst case',
      inner.sent.length === 1 && BigInt(op4.maxPriorityFeePerGas) === q4.maxPriorityFeePerGas && BigInt(op4.maxFeePerGas) === q4.maxFeePerGas &&
        permitOf(op4).amount <= q4.tokenGas.maxTokenCharge);
  }

  // assertTokenGasPermit on its own.
  const tg = q2.tokenGas;
  const permit = (m = {}, d = {}) => ({
    domain: { name: 'USDC', version: '2', chainId: CHAIN_ID, verifyingContract: USDC, ...d },
    types: PERMIT_TYPES,
    primaryType: 'Permit',
    message: { owner: KERNEL_ACCOUNT_0, spender: PAYMASTER, value: tg.maxTokenCharge, nonce: 0n, deadline: (1n << 256n) - 1n, ...m },
    digest: new Uint8Array(32),
  });
  const expect = { account: KERNEL_ACCOUNT_0, tokenGas: tg, chainId: CHAIN_ID };
  let ok = true;
  try {
    assertTokenGasPermit(permit(), expect);
    assertTokenGasPermit(permit({ value: 1n }), expect);
  } catch {
    ok = false;
  }
  check('a permit at or below the displayed amount passes', ok);
  const refusedFor = (m, d) => {
    try {
      assertTokenGasPermit(permit(m, d), expect);
      return null;
    } catch (e) {
      return e;
    }
  };
  check('one unit above: TokenGasChargeAboveLimitError', refusedFor({ value: tg.maxTokenCharge + 1n }) instanceof TokenGasChargeAboveLimitError);
  for (const [label, m, d] of [
    ['another owner', { owner: RECIPIENT }],
    ['another spender', { spender: RECIPIENT }],
    ['another token contract', {}, { verifyingContract: EURC }],
    ['another chain', {}, { chainId: 11155111n }],
    ['a finite deadline', { deadline: 1_900_000_000n }],
  ]) {
    check(`${label}: refused before signing`, refusedFor(m, d)?.message.includes('does not match the reviewed send'));
  }
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: sendAa refusals for a USDC-fee quote');
// ---------------------------------------------------------------------------
{
  const quote = nativeQuote;
  for (const [label, opts] of [
    ['SimpleAccount bundle', { accountType: 'simple' }],
    ['sponsored bundle', { paymaster: { url: 'https://pm.example', contextJson: null } }],
  ]) {
    const { bundle, bundler } = kernelBundle(opts);
    const e = await rejection(() => sendAa(bundle, owner, quote));
    check(`${label}: refused with the account sentence, nothing estimated`, e?.message === TOKEN_GAS_ACCOUNT_REFUSAL && bundler.estimated.length === 0, e?.message);
  }
  const main = kernelBundle({ chainId: 1n });
  const e = await rejection(() => sendAa(main.bundle, owner, quote));
  check('mainnet bundle: FeatureNotAllowedError (token-gas)', e instanceof FeatureNotAllowedError && e.featureId === 'token-gas');
}

// Emulator-run findings 3, 4 and 5 (phase 13): the preview footnote, the
// fee copy on the Tokens and Settings screens, and the funding titles in
// USDC-fee mode.
console.log('check-token-gas: footnote, fee copy and funding titles');
{
  const worst = nativeQuote.tokenGas.maxTokenCharge;
  const tgNote = 'Simulated as a direct call from your smart account. The network fee is paid in USDC through ' +
    'Circle’s paymaster and is shown above; it is not part of this list.';
  check('USDC-fee quote: the preview footnote says the fee is paid in USDC through the paymaster and shown above',
    aaPreviewNote(nativeQuote) === tgNote && !/EntryPoint/.test(aaPreviewNote(nativeQuote)), aaPreviewNote(nativeQuote));
  const batchNote = aaPreviewNote({ ...nativeQuote, calls: [nativeQuote.calls[0], nativeQuote.calls[0]] });
  check('…and its batch form keeps the atomic-batch sentence', /one atomic operation/.test(batchNote) && /paid in USDC through Circle’s paymaster and is shown above/.test(batchNote));
  const { tokenGas: _omit, ...plain } = nativeQuote;
  check('control: an ETH-fee quote keeps the plain notes', aaPreviewNote(plain) === PREVIEW_AA_NOTE && aaPreviewNote({ ...plain, calls: [plain.calls[0], plain.calls[0]] }) === PREVIEW_AA_BATCH_NOTE);
  const sendSrc = readFileSync(new URL('../src/screens/SendScreen.tsx', import.meta.url), 'utf8');
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen picks the footnote with aaPreviewNote(quote)', sendSrc.includes('note={aaPreviewNote(quote)}') && !sendSrc.includes('PREVIEW_AA_BATCH_NOTE : PREVIEW_AA_NOTE'));

  check('Tokens screen fee sentence on Base Sepolia names the USDC option without promising it',
    tokenSendFeeSentence(BASE) === 'The network fee for a token send is normally paid in test ETH, not in the token. On Base Sepolia, a smart-account send can pay it in USDC instead when the Send screen offers that choice.',
    tokenSendFeeSentence(BASE));
  // Phase 14 integration: the Send screen offers the ERC-7677 source on
  // Ethereum Sepolia, so the Tokens and Settings sentences name it too.
  check('…on Ethereum Sepolia the USDC sentence names the Send-screen choice (ERC-7677 source); on mainnet there is none',
    tokenSendFeeSentence(SEPOLIA) === 'The network fee for a token send is normally paid in test ETH, not in the token. On Ethereum Sepolia, a smart-account send can pay it in USDC instead when the Send screen offers that choice.' &&
      tokenSendFeeSentence(MAINNET) === 'The network fee for a token send is normally paid in ETH, not in the token.', tokenSendFeeSentence(SEPOLIA));
  check('Settings fee sentence covers every network',
    settingsTokensFeeSentence() === 'The network fee for a token send is normally paid in ETH (test ETH on test networks), not in the token; on Ethereum Sepolia, Base Sepolia and Arbitrum Sepolia, a smart-account send can pay it in USDC instead when the Send screen offers that choice.',
    settingsTokensFeeSentence());
  const tokensSrc = readFileSync(new URL('../src/screens/TokensScreen.tsx', import.meta.url), 'utf8');
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  check('the screens use the helpers and the old absolute wording is gone',
    /\{tokenSendFeeSentence\(evmChain\.caip2, \{\s*keyless: activeAccount\?\.watchOnly === true \|\| activeAccount\?\.multisig === true,\s*\}\)\}/.test(tokensSrc) &&
      !tokensSrc.includes('the network fee for a token send is paid in') &&
      // Phase 23 item 8: shown through the string table (localize).
      settingsSrc.includes('{localize(settingsTokensFeeSentence())}') && !settingsSrc.includes('with the network fee paid in ETH'));

  // Funding titles with the USDC fee (Base Sepolia).
  const noEth = await rejection(() => prepareAaTokenGasSend(kernelBundle({ node: tgNode({ eth: 100n }) }).bundle, OWNER_0, RECIPIENT, 101n));
  check('native amount above the ETH balance (fee in USDC): "Not enough test ETH for this amount."',
    noEth instanceof AaFundingError && noEth.title === 'Not enough test ETH for this amount.', noEth?.title);
  const usdcTarget = { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: BASE };
  const bal = 2_000_000n;
  const over = await rejection(() => prepareAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: bal }) }).bundle, OWNER_0, { ...usdcTarget, amount: bal - worst + 1n }));
  check('USDC amount + fee above a balance that covers the fee: "Not enough USDC for this amount plus the network fee."',
    over instanceof AaFundingError && over.title === 'Not enough USDC for this amount plus the network fee.' &&
      describeAaError(over, { accountType: 'kernel-v3.3', deployed: true })?.title === over.title, over?.title);
  const feeShort = await rejection(() => prepareAaTokenGasErc20Send(kernelBundle({ node: tgNode({ usdc: worst - 1n }) }).bundle, OWNER_0, { ...usdcTarget, amount: 1n }));
  check('USDC below the worst-case fee alone: the existing "needs funds first" title', feeShort instanceof AaFundingError && feeShort.title === AA_FUNDING_TITLE, feeShort?.title);
  const nativeFeeShort = await rejection(() => prepareAaTokenGasSend(kernelBundle({ node: tgNode({ usdc: worst - 1n }) }).bundle, OWNER_0, RECIPIENT, 1n));
  check('native send whose USDC cannot cover the fee: the existing title', nativeFeeShort instanceof AaFundingError && nativeFeeShort.title === AA_FUNDING_TITLE, nativeFeeShort?.title);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: errors and receipts');
// ---------------------------------------------------------------------------
{
  const aa33 = describeTokenGasError(new Error('RPC error -32500: AA33 reverted: ERC20: transfer amount exceeds balance (eth_estimateUserOperationGas)'));
  check('AA33 from the bundler: "refused" title, message verbatim', aa33?.title === TOKEN_GAS_REFUSED_TITLE && aa33.detail.startsWith('RPC error -32500: AA33 reverted'));
  check('unrelated errors are left to the other describers', describeTokenGasError(new Error('AA21 didn’t pay prefund')) === null && describeTokenGasError(new Error('boom')) === null);
  check('unavailable paymaster error keeps its reason', describeTokenGasError(new TokenGasUnavailableError('The paymaster is paused by its operator.'))?.title === TOKEN_GAS_UNAVAILABLE_TITLE);
  check('the funding title is shared with the other smart-account paths', AA_FUNDING_TITLE === 'Your smart account needs funds first.');

  const log = (o = {}) => ({
    address: o.paymaster ?? PAYMASTER,
    topics: [SPONSORED_TOPIC, ethers.zeroPadValue(o.token ?? USDC, 32), ethers.zeroPadValue(o.sender ?? KERNEL_ACCOUNT_0, 32)],
    data: abi.encode(['bytes32', 'uint256', 'uint256', 'uint256'], [o.hash ?? USEROP_HASH, PRICE, 5_392n, 0n]),
  });
  const expected = { userOpHash: USEROP_HASH, paymaster: PAYMASTER, token: USDC, sender: KERNEL_ACCOUNT_0 };
  const inReceipt = tokenGasChargeFromReceipt({ success: true, receipt: { transactionHash: '0x' + '12'.repeat(32), logs: [log()] } }, expected);
  check('the charge is read from the transaction receipt’s logs (ethers-encoded event)', inReceipt?.actualTokenNeeded === 5_392n && inReceipt.nativeTokenPrice === PRICE && inReceipt.feeTokenAmount === 0n);
  check('…or from the operation’s own logs', tokenGasChargeFromReceipt({ logs: [log()] }, expected)?.actualTokenNeeded === 5_392n);
  check('another operation’s event is ignored', tokenGasChargeFromReceipt({ logs: [log({ hash: '0x' + 'cd'.repeat(32) })] }, expected) === null);
  check('an event from another contract is ignored', tokenGasChargeFromReceipt({ logs: [log({ paymaster: RECIPIENT })] }, expected) === null);
  check('another sender or token is ignored', tokenGasChargeFromReceipt({ logs: [log({ sender: RECIPIENT }), log({ token: EURC })] }, expected) === null);
  check('malformed receipts give null, never a guess', tokenGasChargeFromReceipt(null, expected) === null && tokenGasChargeFromReceipt({ logs: [{ address: 1 }] }, expected) === null && tokenGasChargeFromReceipt('x', expected) === null);
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: the ETH path and the follow-ups');
// ---------------------------------------------------------------------------
{
  // The ETH path stays the default and its quotes are untouched.
  const node = tgNode({ usdc: 0n });
  const { bundle } = kernelBundle({ node });
  const q = await prepareAaSend(bundle, OWNER_0, RECIPIENT, 1n);
  check('an ETH-fee quote has no tokenGas key and still runs the bundler estimate', !('tokenGas' in q) && q.callGasLimit > 0n);
  const t = await prepareAaErc20Send(kernelBundle({ node: tgNode({ usdc: 5_000_000n }) }).bundle, OWNER_0, { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, amount: 1n, chainCaip2: BASE });
  check('(a) prepareAaErc20Send with chainCaip2: the quote’s token keeps exactly its display keys',
    Object.keys(t.token).join() === 'contract,recipient,amount,symbol,decimals' && !('tokenGas' in t));
  const counting = tgNode();
  const e1 = await rejection(() => prepareAaErc20Send(kernelBundle({ node: counting }).bundle, OWNER_0, { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, amount: 1n, chainCaip2: SEPOLIA }));
  check('(a) a token from another chain is refused by prepareAaErc20Send before any request', e1?.message.includes('belongs to eip155:11155111') && counting.calls.length === 0, e1?.message);
  const e2 = await rejection(() => maxAaErc20Send(kernelBundle({ node: counting }).bundle, OWNER_0, { contract: USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: MAINNET }));
  check('(a) …and by maxAaErc20Send', e2?.message.includes('belongs to eip155:1') && counting.calls.length === 0, e2?.message);
  // Asked of the Send screen's parts as structure: the five calls, each with the token's own chain.
  const aaTokenCalls = (q) => ['prepareAaErc20Send', 'maxAaErc20Send', 'maxAaTokenGasErc20Send', 'prepareAaTokenGasErc20Send']
    .flatMap((f) => callSites(q, screenParts(q, 'Send'), f));
  const aaTokenChainOk = (q) => {
    const calls = aaTokenCalls(q);
    return calls.length === 5 && calls.every((c) => c.args.some((a) => /(^|[{,] )chainCaip2: token\.assetId\.chainId(,| })/.test(a)));
  };
  check('(a) every smart-account token quote and Max in SendScreen passes the token’s chain', aaTokenChainOk(appSource), `${aaTokenCalls(appSource).length}`);
  check('(a) …mutant caught: the owner\'s token quote on the active chain',
    ...mutantCaught(appSource, [{
      node: (q) => callSites(q, screenParts(q, 'Send'), 'prepareAaErc20Send').filter((c) => c.args[0] === 'bundle').flatMap((c) => c.node.arguments.flatMap((a) => propertyIn(a, 'chainCaip2'))),
      to: 'evmChain.caip2', what: "the chainCaip2 of the owner's prepareAaErc20Send in Send",
    }], (t) => !aaTokenChainOk(t)));

  // (b) subscription token choices.
  const store = memoryStore();
  const extra = { kind: 'fungible', assetId: { chainId: BASE, namespace: 'erc20', reference: '0x' + '77'.repeat(20) }, symbol: 'TEST', name: 'Test token', decimals: 18 };
  // A missing key means the chain's defaults (the known tokens), so adding
  // one token stores defaults + that token.
  await addToken(extra, store);
  const loaded = await loadSubscriptionTokenChoices(BASE, 'test ETH', store);
  const base = subscriptionTokenChoices(BASE, 'test ETH');
  check('(b) the synchronous list is an exact prefix (an index chosen early keeps its meaning)',
    base.every((c, i) => loaded[i].token === c.token && loaded[i].symbol === c.symbol && loaded[i].decimals === c.decimals));
  check('(b) the tracked token follows, with its stored decimals; known tokens are not repeated',
    loaded.length === base.length + 1 && loaded.at(-1).symbol === 'TEST' && loaded.at(-1).decimals === 18 &&
      loaded.filter((c) => same(c.token, USDC)).length === 1);
  check('(b) another chain’s tracked tokens never appear', (await loadSubscriptionTokenChoices(SEPOLIA, 'test ETH', store)).every((c) => c.symbol !== 'TEST'));
  const broken = { getItem: async () => { throw new Error('storage unreadable'); }, setItem: async () => undefined };
  check('(b) an unreadable token store degrades to the synchronous list', (await loadSubscriptionTokenChoices(BASE, 'test ETH', broken)).length === base.length);
  const sessions = readFileSync(new URL('../src/screens/SessionsScreen.tsx', import.meta.url), 'utf8');
  check('(b) SessionsScreen loads the full list', sessions.includes('loadSubscriptionTokenChoices(evmChain.caip2, symbol)'));

  // (c) WcApprovalSheet names its chain.
  // The approval sheet is read whole: its file and the files of its folder (wc-sheet-source.mjs).
  const sheet = wcSheetText();
  check('(c) WcApprovalSheet passes evmChain.caip2 to listTokens explicitly', sheet.includes('listTokens(evmChain.caip2)') && !sheet.includes('listTokens()'));
}

// ---------------------------------------------------------------------------
console.log('check-token-gas: the ERC-7677 source (Pimlico’s ERC-20 paymaster on Ethereum Sepolia, phase 14 item 3)');
// ---------------------------------------------------------------------------
{
  const engine = await import('@shiba-wallet/chains-evm');
  const tg = await import('../src/wallet/token-gas.ts');
  const aa = await import('../src/wallet/aa.ts');
  const { keccak256 } = ethers;
  const PIM = engine.PIMLICO_ERC20_PAYMASTER_V07.address;
  const SEP_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const SEP_CHAIN = 11155111n;
  const TREASURY = '0xD8Baa107006C93a030d1455A2eF43261b384F21c';
  const RATE = 3_003_989_130n; // the live stub's rate on 2026-10-04 (USDC base units per 1 ETH)
  const POST_OP_GAS = 18_990n;
  const POST_OP_LIMIT = 0x10d7en;
  const code = readFileSync(new URL('./fixtures/pimlico-singleton-paymaster-v07.runtime.hex', import.meta.url), 'utf8').trim();
  check('fixture: the paymaster runtime code hashes to the pinned keccak (eth_getCode on Sepolia, 2026-10-04)',
    keccak256(code) === engine.PIMLICO_ERC20_PAYMASTER_V07.runtimeCodeKeccak && (code.length - 2) / 2 === 15_118);

  // Where the source is offered.
  check('tokenGasSourceFor: Circle on Base Sepolia; nothing on Ethereum Sepolia unless the screen accepts ERC-7677',
    tg.tokenGasSourceFor(BASE)?.kind === 'circle' && tg.tokenGasSourceFor(SEPOLIA) === null &&
      tg.tokenGasSourceFor(SEPOLIA, { acceptsErc7677: true })?.kind === 'erc7677' &&
      same(tg.tokenGasSourceFor(SEPOLIA, { acceptsErc7677: true })?.paymaster, PIM) &&
      same(tg.tokenGasSourceFor(SEPOLIA, { acceptsErc7677: true })?.token, SEP_USDC) &&
      tg.tokenGasSourceFor(MAINNET, { acceptsErc7677: true }) === null && tg.tokenGasSourceFor(BASE, { acceptsErc7677: true })?.kind === 'circle');
  const offer = (cfg, extra = {}) => tg.tokenGasOffer({ chainCaip2: SEPOLIA, config: cfg, owner: OWNER_0, passkeySigner: false, ...extra });
  check('offer on Ethereum Sepolia: unavailable with the existing sentence unless accepted; available (source erc7677) when accepted',
    offer(configFor(SEPOLIA)).kind === 'unavailable' && offer(configFor(SEPOLIA)).reason === tokenGasNotOnNetworkSentence(SEPOLIA) &&
      offer(configFor(SEPOLIA), { acceptsErc7677: true }).kind === 'available' &&
      offer(configFor(SEPOLIA), { acceptsErc7677: true }).source.kind === 'erc7677');
  check('offer refusals name this source: SimpleAccount, 7702, passkey; a sponsoring paymaster keeps its note',
    offer(configFor(SEPOLIA, { accountType: 'simple' }), { acceptsErc7677: true }).reason === tg.ERC7677_SIMPLE_ACCOUNT_NOTE &&
      offer(configFor(SEPOLIA, { eip7702Owners: [OWNER_0] }), { acceptsErc7677: true }).reason === tg.ERC7677_7702_NOTE &&
      offer(configFor(SEPOLIA), { acceptsErc7677: true, passkeySigner: true }).reason === tg.ERC7677_PASSKEY_NOTE &&
      offer(configFor(SEPOLIA, { paymasterUrl: 'https://pm.example' }), { acceptsErc7677: true }).reason === TOKEN_GAS_SPONSORED_NOTE);

  /** Fake Ethereum Sepolia node: the Kernel surface plus Pimlico's code, entryPoint() and deposit, USDC views. */
  function pimNode(opts = {}) {
    const state = { usdc: 5_000_000n, allowance: 0n, deposit: 140n * 10n ** 18n, staked: false, code, entryPoint: ENTRYPOINT_V07, ...opts };
    const calls = [];
    const tokenBalances = { [`${SEP_USDC.toLowerCase()}|${KERNEL_ACCOUNT_0.toLowerCase()}`]: state.usdc };
    const inner = fakeKernelNode({
      chainIdHex: '0xaa36a7',
      balance: opts.eth ?? 10n ** 16n,
      tokenBalances,
      deployedAccounts: opts.deployed ? new Set([KERNEL_ACCOUNT_0]) : new Set(),
      owners: { [KERNEL_ACCOUNT_0.toLowerCase()]: OWNER_0 },
      calls,
    });
    const t = async (method, params) => {
      if (method === 'eth_getCode' && same(params[0], PIM)) {
        calls.push({ method, params });
        return state.code;
      }
      // A node can be told to report a base fee and a tip near zero, as Ethereum Sepolia's did in phase 29
      // (a max fee of 54 to 76 wei per gas), so the USDC bound rounds down to nothing (slice p33-13).
      if (method === 'eth_getBlockByNumber') return { baseFeePerGas: opts.baseFeeHex ?? '0x3b9aca00' };
      if (method === 'eth_maxPriorityFeePerGas') return opts.priorityFeeHex ?? '0xf4240';
      if (method === 'eth_call') {
        const [{ to, data }] = params;
        if (same(to, PIM) && data === sel('entryPoint()')) return pad32(state.entryPoint);
        if (state.nonceSeq !== undefined && same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
          calls.push({ method, params });
          return p15NonceWord(state.nonceSeq, data);
        }
        if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getDepositInfo(address)'))) {
          return '0x' + [state.deposit, state.staked ? 1n : 0n, 0n, 0n, 0n].map((v) => word(v).slice(2)).join('');
        }
        if (same(to, SEP_USDC) && data === sel('decimals()')) return word(6);
        if (same(to, SEP_USDC) && data.startsWith(sel('allowance(address,address)'))) return word(state.allowance);
      }
      return inner(method, params);
    };
    t.calls = calls;
    t.state = state;
    tokenBalances.set = (v) => {
      tokenBalances[`${SEP_USDC.toLowerCase()}|${KERNEL_ACCOUNT_0.toLowerCase()}`] = v;
    };
    t.tokenBalances = tokenBalances;
    return t;
  }

  /**
   * Fake ERC-7677 bundler: answers the two pm_ methods in Pimlico's
   * SingletonPaymasterV7 format (built here from the contract layout with
   * ethers.solidityPacked, independently of the engine encoder), estimates
   * like a bundler that runs postOp (the first call must approve enough and
   * the USDC left after the account's own transfers must cover the charge),
   * and records what is sent.
   */
  function pimBundler(node, opts = {}) {
    const terms = { rate: RATE, postOpGas: POST_OP_GAS, constantFee: 0n, recipient: null, preFund: 0n, paymaster: PIM, token: SEP_USDC, finalRate: null, ...opts };
    const calls = [];
    const pmData = (rate) => {
      const flags = (terms.constantFee > 0n ? 1 : 0) | (terms.recipient ? 2 : 0) | (terms.preFund > 0n ? 4 : 0);
      const types = ['uint8', 'uint8', 'uint48', 'uint48', 'address', 'uint128', 'uint256', 'uint128', 'address'];
      const values = [3, flags, 0, 0, terms.token, terms.postOpGas, rate, 1, TREASURY];
      if (terms.preFund > 0n) { types.push('uint128'); values.push(terms.preFund); }
      if (terms.constantFee > 0n) { types.push('uint128'); values.push(terms.constantFee); }
      if (terms.recipient) { types.push('address'); values.push(terms.recipient); }
      types.push('bytes');
      values.push('0x' + '11'.repeat(65));
      return ethers.solidityPacked(types, values);
    };
    const t = async (method, params) => {
      calls.push({ method, params });
      if (method === 'eth_chainId') return opts.chainIdHex ?? '0xaa36a7';
      if (method === 'rundler_maxPriorityFeePerGas') throw new Error('RPC error -32601: method not found');
      if (method === 'pimlico_getUserOperationGasPrice') {
        // `advertised` (slice p33-13b): the floor this address states, in wei per gas, for all tiers (1 wei by default).
        // Slice p33-13c: it may also be { priority, max, slowPriority, slowMax }, one figure per tier and field.
        // `floorError` and `floorAnswer` (slice p33-13c): a floor question that fails, or is answered with something unusable.
        if (terms.floorError !== undefined) throw new Error(terms.floorError);
        if (terms.floorAnswer !== undefined) return terms.floorAnswer;
        if (typeof terms.advertised === 'object' && terms.advertised !== null) {
          const h = (v) => '0x' + v.toString(16);
          const f = terms.advertised;
          return {
            slow: { maxFeePerGas: h(f.slowMax ?? f.max), maxPriorityFeePerGas: h(f.slowPriority ?? f.priority) },
            standard: { maxFeePerGas: h(f.max), maxPriorityFeePerGas: h(f.priority) },
          };
        }
        const a = '0x' + (terms.advertised ?? 1n).toString(16);
        return { slow: { maxFeePerGas: a, maxPriorityFeePerGas: a }, standard: { maxFeePerGas: a, maxPriorityFeePerGas: a } };
      }
      if (method === 'pm_getPaymasterStubData') {
        return { paymaster: terms.paymaster, paymasterData: pmData(terms.rate), paymasterPostOpGasLimit: '0x' + POST_OP_LIMIT.toString(16) };
      }
      if (method === 'pm_getPaymasterData') {
        // Like ZeroDev's live answer: no gas limits in the final answer.
        return { paymaster: terms.paymaster, paymasterData: pmData(terms.finalRate ?? terms.rate) };
      }
      if (method === 'eth_estimateUserOperationGas') {
        const op = params[0];
        t.estimated.push(op);
        // `estimateError` (slice p33-13c): an estimate that fails, as a revert or a refusal would.
        if (terms.estimateError !== undefined) throw new Error(terms.estimateError);
        const exec = decodeKernelExecute(op.callData);
        const first = exec.calls[0];
        const approveIface = new ethers.Interface(['function approve(address,uint256)', 'function transfer(address,uint256)']);
        let approved = 0n;
        if (first && same(first.to, SEP_USDC) && first.data.startsWith(sel('approve(address,uint256)'))) {
          const [spender, amount] = approveIface.decodeFunctionData('approve', first.data);
          if (same(spender, PIM)) approved = amount;
        }
        let held = node.tokenBalances[`${SEP_USDC.toLowerCase()}|${op.sender.toLowerCase()}`] ?? 0n;
        for (const c of exec.calls.slice(1)) {
          if (same(c.to, SEP_USDC) && c.data.startsWith(sel('transfer(address,uint256)'))) held -= approveIface.decodeFunctionData('transfer', c.data)[1];
        }
        const fee = BigInt(op.maxFeePerGas);
        const charge = ((300_000n * fee + terms.postOpGas * fee) * terms.rate) / 10n ** 18n; // a realistic actual charge
        if (approved < charge) throw new Error('RPC error -32500: AA50 postOp reverted: ERC20: transfer amount exceeds allowance');
        if (held < charge) throw new Error('RPC error -32500: AA50 PostOp Reverted: Insufficient balance');
        return opts.estimate ?? {
          callGasLimit: '0xc404', verificationGasLimit: '0x16471', preVerificationGas: '0xd71e',
          paymasterVerificationGasLimit: '0xb578', paymasterPostOpGasLimit: '0xb98f',
        };
      }
      if (method === 'eth_sendUserOperation') {
        // `minimum` (slice p33-13b): the lowest fees the bundler that answers the submission accepts, which need not be the
        // floor advertised above (pass p33-1a). Refused in Alto's words (pimlicolabs/alto src/rpc/rpcHandler.ts, quoted in
        // aa.ts above bundlerFeeFloor), one field at a time; `refusals` keeps each refusal's text.
        const op = params[0];
        for (const field of ['maxFeePerGas', 'maxPriorityFeePerGas']) {
          const min = terms.minimum?.[field];
          if (min !== undefined && BigInt(op[field]) < min) {
            const text = `RPC error -32602: ${field} must be at least ${min} (current ${field}: ${BigInt(op[field])}) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)`;
            t.refusals.push(text);
            throw new Error(text);
          }
        }
        // `minimumPreVerificationGas` (slice p33-13c): the preVerificationGas the bundler that answers the submission
        // requires, refused in the words of pass p33-1b (Alto's validatePvg).
        if (terms.minimumPreVerificationGas !== undefined && BigInt(op.preVerificationGas) < terms.minimumPreVerificationGas) {
          const text = `RPC error -32500: preVerificationGas is not enough, required: ${terms.minimumPreVerificationGas}, got: ${BigInt(op.preVerificationGas)} (eth_sendUserOperation)`;
          t.refusals.push(text);
          throw new Error(text);
        }
        t.sent.push(op);
        return USEROP_HASH;
      }
      // Slice p33-13c: a receipt lookup (null until `receipt` is set).
      if (method === 'eth_getUserOperationReceipt') return terms.receipt ?? null;
      throw new Error(`pim bundler: unexpected method ${method}`);
    };
    t.calls = calls;
    t.estimated = [];
    t.sent = [];
    t.refusals = [];
    t.terms = terms;
    return t;
  }
  function pimBundle({ node = pimNode(), bundler, estimateRetries, bundlerUrl = BUNDLER_URL } = {}) {
    const b = bundler ?? pimBundler(node);
    const bundle = createAaClient({
      nodeUrl: NODE_URL,
      bundlerUrl,
      factory: KERNEL_V3_3.factory,
      chainId: SEP_CHAIN,
      accountIndex: 0,
      accountType: 'kernel-v3.3',
      ...(estimateRetries ? { estimateRetries } : {}),
      transportFor: (url) => (url.includes('bundler') ? b : node),
    });
    return { bundle, node, bundler: b };
  }
  /** The bound written out from SingletonPaymasterV7 + EntryPoint v0.7, independently of the engine helper. */
  function expectedBound({ call, verification, pvg, pmVerification, postOpLimit, maxFee, rate = RATE, postOpGas = POST_OP_GAS, constantFee = 0n }) {
    const prefund = (call + verification + pvg + pmVerification + postOpLimit) * maxFee;
    const penalty = ((call + postOpLimit) * 10n) / 100n;
    return ((prefund + penalty * maxFee + postOpGas * maxFee) * rate) / 10n ** 18n + constantFee;
  }
  const PADDED = {
    call: (0xc404n * 130n) / 100n,
    verification: (0x16471n * 110n) / 100n,
    pvg: (0xd71en * 105n) / 100n,
    pmVerification: (0xb578n * 110n) / 100n,
  };

  // The on-chain + bundler check.
  {
    const node = pimNode();
    const bundler = pimBundler(node);
    const transportFor = (url) => (url.includes('bundler') ? bundler : node);
    tg.forgetTokenGasChecks();
    const none = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, transportFor, store: memoryStore() });
    check('check without a saved bundler: the needs-a-bundler sentence, nothing asked',
      none.ok === false && none.reason === tg.erc7677NeedsBundlerSentence('Ethereum Sepolia') && bundler.calls.length === 0, none.reason);
    check('…which reads exactly', tg.erc7677NeedsBundlerSentence('Ethereum Sepolia') ===
      'On Ethereum Sepolia, paying the network fee in USDC goes through Pimlico’s token paymaster, which is reached through the bundler saved in Settings → Smart account → Account Abstraction. No bundler is saved for this network.');
    const ok = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, transportFor, bundlerUrl: BUNDLER_URL });
    check('check with the bundler: ok, the stub terms read (rate, postOpGas), context {token} sent',
      ok.ok === true && ok.source === 'erc7677' && ok.stub.exchangeRate === RATE && ok.stub.postOpGas === POST_OP_GAS &&
        JSON.stringify(bundler.calls.find((c) => c.method === 'pm_getPaymasterStubData')?.params[3]) === JSON.stringify({ token: SEP_USDC }));
    tg.forgetTokenGasChecks();
    const wrongChain = pimBundler(node, { chainIdHex: '0x14a34' });
    const wc = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? wrongChain : node) });
    check('a bundler for another chain is refused before any paymaster question', wc.ok === false && /serves chain id 84532/.test(wc.reason) &&
      !wrongChain.calls.some((c) => c.method.startsWith('pm_')), wc.reason);
    tg.forgetTokenGasChecks();
    const tampered = pimNode({ code: code.slice(0, -2) + (code.endsWith('00') ? '01' : '00') });
    const tc = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? pimBundler(tampered) : tampered) });
    check('different deployed code: refused (code hash)', tc.ok === false && /deployed code/.test(tc.reason), tc.reason);
    tg.forgetTokenGasChecks();
    const foreign = pimBundler(node, { paymaster: '0x' + '42'.repeat(20) });
    const fc = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? foreign : node) });
    check('a bundler naming another paymaster: refused, with the wallet’s reason', fc.ok === false && /did not offer Pimlico’s token paymaster/.test(fc.reason) && /not 0x7777/.test(fc.reason), fc.reason);
    tg.forgetTokenGasChecks();

    // Pass p24-recheck finding 2: an endpoint that answered HTTP 401 or 403
    // refused this app's access; the check says so (and which endpoint), never
    // "did not offer …: RPC HTTP error 403 for eth_chainId". The refusing
    // transport is the engine's own httpTransport over a fake fetch, so the
    // wording read is the engine's.
    const refusing = (status) =>
      engine.httpTransport('https://refusing.example/rpc', async () => ({ ok: false, status, json: async () => ({}) }));
    const ACCESS_403 =
      'The network endpoint answered HTTP 403 (access denied) instead of serving the request: the service does not allow this app, address or network to use it. Nothing was sent. Check the endpoint\'s settings (for a ZeroDev project, its allowlist) or save another endpoint in Settings.';
    tg.forgetTokenGasChecks();
    const bundler403 = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? refusing(403) : node) });
    check('access refusal (p24-recheck 2): a bundler answering HTTP 403 — the access title and sentence, naming the bundler, the technical line kept (exact)',
      bundler403.ok === false &&
        bundler403.reason === "The endpoint refused this app's access. Pimlico’s token paymaster for USDC was not checked: the bundler saved for Ethereum Sepolia refused the request. " +
          `${ACCESS_403}\n\nTechnical detail: RPC HTTP error 403 for eth_chainId.` &&
        !/did not offer|Could not reach/.test(bundler403.reason), bundler403.reason);
    tg.forgetTokenGasChecks();
    const node403Bundler = pimBundler(node);
    const node403 = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? node403Bundler : refusing(403)) });
    check('…a node answering HTTP 403 is named as the network endpoint, and the bundler is never asked',
      node403.ok === false && node403.reason.startsWith("The endpoint refused this app's access. Pimlico’s token paymaster for USDC was not checked: the network endpoint for Ethereum Sepolia refused the request. ") &&
        node403Bundler.calls.length === 0, node403.reason);
    tg.forgetTokenGasChecks();
    const bundler401 = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? refusing(401) : node) });
    check('…HTTP 401: the credentials form of the sentence',
      bundler401.ok === false && bundler401.reason.includes('The network endpoint answered HTTP 401 (unauthorized) instead of serving the request: the service did not accept this app\'s credentials') &&
        bundler401.reason.endsWith('Technical detail: RPC HTTP error 401 for eth_chainId.'), bundler401.reason);
    tg.forgetTokenGasChecks();
    const bundler503 = await tg.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? refusing(503) : node) });
    check('…any other status keeps the old sentence (HTTP 503 is not an access refusal)',
      bundler503.ok === false && bundler503.reason === 'The bundler saved for Ethereum Sepolia did not offer Pimlico’s token paymaster for USDC: RPC HTTP error 503 for eth_chainId', bundler503.reason);
    tg.forgetTokenGasChecks();
    const circle403 = await tg.checkTokenGasPaymaster(NODE_URL, 'eip155:84532', { transportFor: () => refusing(403) });
    check('…Circle’s check on Base Sepolia: a node answering HTTP 403 gets the access wording too',
      circle403.ok === false && circle403.reason === "The endpoint refused this app's access. Circle’s paymaster for USDC was not checked: the network endpoint for Base Sepolia refused the request. " +
        `${ACCESS_403}\n\nTechnical detail: RPC HTTP error 403 for eth_chainId.`, circle403.reason);
    tg.forgetTokenGasChecks();
    const tgText = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    const accessCall = "        tokenGasCheckAccessRefusal(e, name, asking === 'bundler' ? `the bundler saved for ${label}` : `the network endpoint for ${label}`) ??\n";
    if (!tgText.includes(accessCall)) throw new Error('mutation anchor not found (the ERC-7677 access refusal)');
    const noAccess = await importMutantTg('src/wallet/token-gas.ts', tgText.replace(accessCall, ''));
    noAccess.forgetTokenGasChecks();
    const m403 = await noAccess.checkTokenGasPaymaster(NODE_URL, SEPOLIA, { acceptsErc7677: true, bundlerUrl: BUNDLER_URL, transportFor: (u) => (u.includes('bundler') ? refusing(403) : node) });
    check('MUTANT caught: without the access branch the check shows the raw "did not offer …: RPC HTTP error 403" again',
      m403.ok === false && m403.reason !== bundler403.reason && /did not offer .*RPC HTTP error 403/.test(m403.reason), m403.reason);
    noAccess.forgetTokenGasChecks();
  }

  // The quote: estimated before the gate, the exact approval first, the bound recomputed independently.
  const { bundle: qb, bundler: qBundler } = pimBundle();
  const q = await tg.prepareAaTokenGasSend(qb, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
  const maxFee = q.maxFeePerGas;
  const bound = expectedBound({ ...PADDED, postOpLimit: POST_OP_LIMIT, maxFee });
  const expectedMax = (bound * 125n + 99n) / 100n;
  check('quote: source erc7677, Pimlico’s paymaster, Sepolia USDC (6 decimals read on-chain)',
    q.tokenGas.source === 'erc7677' && same(q.tokenGas.paymaster, PIM) && same(q.tokenGas.token, SEP_USDC) && q.tokenGas.decimals === 6);
  check('quote: the worst case = the contract formula over the padded estimate at the quote fees, + 25 % (independent recomputation)',
    q.tokenGas.erc7677.boundAtQuote === bound && q.tokenGas.maxTokenCharge === expectedMax, `${q.tokenGas.maxTokenCharge} vs ${expectedMax}`);
  check('quote: no ETH fee, gas fields = the padded estimate', q.fee === 0n &&
    q.callGasLimit === PADDED.call && q.verificationGasLimit === PADDED.verification && q.preVerificationGas === PADDED.pvg);
  const approveIface = new ethers.Interface(['function approve(address,uint256)']);
  check('quote: the first call approves Pimlico’s paymaster for EXACTLY the displayed worst case (ethers encoding)',
    same(q.calls[0].to, SEP_USDC) && q.calls[0].value === 0n && toHex(q.calls[0].data) === approveIface.encodeFunctionData('approve', [PIM, q.tokenGas.maxTokenCharge]) &&
      q.calls.length === 2 && same(q.calls[1].to, RECIPIENT));
  check('quote: nothing sent, only the stub and the estimate were asked (no final data before the gate)',
    qBundler.sent.length === 0 && !qBundler.calls.some((c) => c.method === 'pm_getPaymasterData') && qBundler.estimated.length === 1);
  check('quote: the estimate used a placeholder approval (the account’s whole USDC balance), never the unlimited value',
    (() => {
      const exec = decodeKernelExecute(qBundler.estimated[0].callData);
      return toHex(ethers.getBytes(exec.calls[0].data)) === approveIface.encodeFunctionData('approve', [PIM, 5_000_000n]);
    })());

  // Funding refusals before any bundler request.
  {
    const node = pimNode({ usdc: 0n });
    const { bundle, bundler } = pimBundle({ node });
    const e = await rejection(() => tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('no USDC at all: funding error before the bundler is asked', e instanceof AaFundingError && e.title === AA_FUNDING_TITLE && bundler.calls.filter((c) => c.method.startsWith('pm_') || c.method.startsWith('eth_est')).length === 0, e?.message);
    const small = pimNode({ usdc: expectedMax - 1n });
    const { bundle: b2 } = pimBundle({ node: small });
    const e2 = await rejection(() => tg.prepareAaTokenGasSend(b2, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('USDC one unit below the worst case: funding error naming both figures', e2 instanceof AaFundingError && e2.message.includes(fmt6(expectedMax)), e2?.message);
  }

  // USDC send: amount + worst case must fit; Max = balance − worst case.
  {
    const usdcTarget = { contract: SEP_USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: SEPOLIA };
    const { bundle } = pimBundle();
    const qq = await tg.prepareAaTokenGasErc20Send(bundle, OWNER_0, { ...usdcTarget, amount: 1_000_000n }, { acceptsErc7677: true });
    check('USDC send: approve first, then the transfer; total = amount + worst case ≤ balance',
      qq.calls.length === 2 && qq.token.amount === 1_000_000n && 1_000_000n + qq.tokenGas.maxTokenCharge <= 5_000_000n);
    const max = await tg.maxAaTokenGasErc20Send(bundle, OWNER_0, usdcTarget, { acceptsErc7677: true });
    check('USDC Max = balance − worst case (priced with a 1-unit transfer)', max > 0n && max < 5_000_000n, `${max}`);
    const over = await rejection(() => tg.prepareAaTokenGasErc20Send(bundle, OWNER_0, { ...usdcTarget, amount: 5_000_000n }, { acceptsErc7677: true }));
    check('USDC send of the whole balance (typed): refused, the fee would not fit', over instanceof AaFundingError, over?.message);
    const ethMax = await tg.maxAaTokenGasSend(bundle, OWNER_0, { acceptsErc7677: true });
    check('ETH Max with the USDC fee = the full ETH balance', ethMax === 10n ** 16n);
  }

  // The ERC-7677 native Max prices a transfer through the bundler, so its
  // value matters: the account sends the amount with an inner CALL that the
  // EVM charges more for a non-zero value (CALL_VALUE, 11,300 gas after
  // Glamsterdam; aa.ts AA_MAX_PROBE_VALUE_WEI). This bundler answers 11,300
  // less call gas when the transfer carries no value (the Kernel batch's
  // second call, after the inserted approval) and records what it priced.
  {
    const CALL_VALUE_GAS = 11_300n;
    const priced = [];
    const valueAwarePim = (node, { refuseNonZero = false } = {}) => {
      const inner = pimBundler(node);
      const t = async (method, params) => {
        if (method !== 'eth_estimateUserOperationGas') return inner(method, params);
        const transfer = decodeKernelExecute(params[0].callData).calls[1];
        priced.push({ value: transfer.value, to: transfer.to });
        if (refuseNonZero && transfer.value !== 0n) throw new Error('RPC error -32500: AA23 reverted: the recipient refuses value');
        const answer = await inner(method, params);
        if (transfer.value !== 0n) return answer;
        return { ...answer, callGasLimit: '0x' + (BigInt(answer.callGasLimit) - CALL_VALUE_GAS).toString(16) };
      };
      t.calls = inner.calls;
      return t;
    };
    const boundFor = (call) => {
      const b = expectedBound({ ...PADDED, call: (call * 130n) / 100n, postOpLimit: POST_OP_LIMIT, maxFee });
      return (b * 125n + 99n) / 100n;
    };
    const nonZeroWorst = boundFor(0xc404n);
    const zeroWorst = boundFor(0xc404n - CALL_VALUE_GAS);
    check('the fixture: a zero-value transfer is priced below a non-zero one (the CALL value charge)', zeroWorst < nonZeroWorst && nonZeroWorst === expectedMax);
    const ETH = 10n ** 16n;
    const bundleWith = (node, opts) => pimBundle({ node, bundler: valueAwarePim(node, opts) }).bundle;
    // USDC enough for the real (non-zero) transfer: the full ETH balance, priced once, with 1 wei, to the recipient passed.
    priced.length = 0;
    const ok = await tg.maxAaTokenGasSend(bundleWith(pimNode({ usdc: nonZeroWorst })), OWNER_0, { acceptsErc7677: true, to: RECIPIENT });
    check('ERC-7677 native Max: the full ETH balance, after one estimate of a 1-wei transfer to the recipient the screen passed',
      ok === ETH && priced.length === 1 && priced[0].value === 1n && same(priced[0].to, RECIPIENT), JSON.stringify(priced, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    priced.length = 0;
    await tg.maxAaTokenGasSend(bundleWith(pimNode({ usdc: nonZeroWorst })), OWNER_0, { acceptsErc7677: true });
    check('…without a recipient, the owner\'s address stands in (still 1 wei)', priced.length === 1 && priced[0].value === 1n && same(priced[0].to, OWNER_0));
    // USDC between the two worst cases: the real transfer cannot be paid for.
    const between = nonZeroWorst - 1n;
    priced.length = 0;
    const refused = await rejection(() => tg.maxAaTokenGasSend(bundleWith(pimNode({ usdc: between })), OWNER_0, { acceptsErc7677: true, to: RECIPIENT }));
    check('USDC one unit below the non-zero worst case: Max refuses with the funding message (it no longer offers an amount Review would refuse)',
      refused instanceof AaFundingError && between >= zeroWorst, refused?.message);
    const reviewRefused = await rejection(() => tg.prepareAaTokenGasSend(bundleWith(pimNode({ usdc: between })), OWNER_0, RECIPIENT, ETH, { acceptsErc7677: true }));
    check('…exactly as Review refuses the whole ETH balance with that USDC (the same figure)', reviewRefused instanceof AaFundingError, reviewRefused?.message);
    // An account holding no ETH: priced with value 0 at once, as before (no transfer can move).
    priced.length = 0;
    const empty = await tg.maxAaTokenGasSend(bundleWith(pimNode({ eth: 0n, usdc: nonZeroWorst })), OWNER_0, { acceptsErc7677: true, to: RECIPIENT });
    check('no ETH: one estimate with value 0, Max 0 (the screen then says the account holds no ETH)', empty === 0n && priced.length === 1 && priced[0].value === 0n);
    // A 1-wei estimate that fails: retried with value 0, as aa.ts maxAaSendDetails does.
    priced.length = 0;
    const fallback = await tg.maxAaTokenGasSend(bundleWith(pimNode({ usdc: nonZeroWorst }), { refuseNonZero: true }), OWNER_0, { acceptsErc7677: true, to: RECIPIENT });
    check('a refused 1-wei estimate falls back to a zero-value one (two estimates: 1 wei, then 0)',
      fallback === ETH && priced.length === 2 && priced[0].value === 1n && priced[1].value === 0n);
    // IN-SUITE MUTANT: the old zero-value probe. It prices the transfer 11,300
    // gas too low and offers the whole ETH balance that Review then refuses.
    const tgSrc = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    const probeAnchor = '        priced = await erc7677Price(bundle, ownerAddress, facts, transferOf(AA_MAX_PROBE_VALUE_WEI));';
    if (!tgSrc.includes(probeAnchor)) throw new Error('mutation anchor not found: the ERC-7677 Max probe');
    const zeroProbe = await importMutantTg('src/wallet/token-gas.ts', tgSrc.replace(probeAnchor, '        priced = await erc7677Price(bundle, ownerAddress, facts, transferOf(0n));'));
    const offered = await zeroProbe.maxAaTokenGasSend(bundleWith(pimNode({ usdc: between })), OWNER_0, { acceptsErc7677: true, to: RECIPIENT });
    check('MUTANT (the zero-value ERC-7677 Max probe) is caught: it offers the whole ETH balance with USDC Review refuses for',
      offered === ETH && refused instanceof AaFundingError && reviewRefused instanceof AaFundingError);
  }

  // Emulator finding 2 (phase 14 pass): the risk card on an ERC-7677 USDC-fee
  // confirm described the inserted paymaster approval instead of the user's
  // own call. aaRiskWarningTarget must skip exactly that approval, so the
  // card equals the ETH-fee card for the same send.
  {
    const riskOf = (t) => ({ to: t.to.toLowerCase(), data: toHex(t.data), counterparty: t.counterparty?.toLowerCase() ?? null });
    const eq = (a, b) => JSON.stringify(riskOf(a)) === JSON.stringify(riskOf(b));
    const native7677 = await tg.prepareAaTokenGasSend(pimBundle().bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const nativeEth = { calls: [{ to: RECIPIENT, value: 0n, data: new Uint8Array(0) }] };
    check('risk card (ERC-7677, native send): the user’s call, equal to the ETH-fee card', eq(aaRiskWarningTarget(native7677), aaRiskWarningTarget(nativeEth)) && same(aaRiskWarningTarget(native7677).to, RECIPIENT));
    check('aaUserCalls drops only the inserted approval', aaUserCalls(native7677).length === 1 && same(aaUserCalls(native7677)[0].to, RECIPIENT));
    const usdcTarget = { contract: SEP_USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: SEPOLIA };
    const token7677 = await tg.prepareAaTokenGasErc20Send(pimBundle().bundle, OWNER_0, { ...usdcTarget, amount: 1_000_000n }, { acceptsErc7677: true });
    const tokenEth = { calls: aaErc20TransferCalls(SEP_USDC, RECIPIENT, 1_000_000n), token: token7677.token };
    check('risk card (ERC-7677, USDC send): the transfer with the recipient as counterparty, equal to the ETH-fee card',
      eq(aaRiskWarningTarget(token7677), aaRiskWarningTarget(tokenEth)) && same(aaRiskWarningTarget(token7677).counterparty, RECIPIENT));
    // A user-requested approve is never skipped: not when it is the only
    // call after the inserted one, not when the first call differs from the
    // exact inserted approval, and not on a quote of another source.
    const approveIface = new ethers.Interface(['function approve(address,uint256)']);
    const userApprove = { to: SEP_USDC, value: 0n, data: ethers.getBytes(approveIface.encodeFunctionData('approve', [RECIPIENT, 7n])) };
    const withUserApprove = { ...native7677, calls: [native7677.calls[0], userApprove] };
    check('a user approve after the inserted one is what the card describes', toHex(aaRiskWarningTarget(withUserApprove).data) === toHex(userApprove.data));
    const differentFirst = { ...native7677, calls: [engine.erc7677TokenApproveCall(SEP_USDC, PIM, native7677.tokenGas.maxTokenCharge + 1n), ...native7677.calls.slice(1)] };
    check('a first approve that is not the exact inserted one is not skipped', aaUserCalls(differentFirst).length === 2 && toHex(aaRiskWarningTarget(differentFirst).data) === toHex(differentFirst.calls[0].data));
    const circleLike = { ...native7677, tokenGas: { ...native7677.tokenGas, source: undefined } };
    check('the same calls on a non-ERC-7677 quote are not trimmed', aaUserCalls(circleLike).length === 2);
    const aloneApproval = { ...native7677, calls: [native7677.calls[0]] };
    check('an approval with no call after it is not skipped (nothing to describe otherwise)', aaUserCalls(aloneApproval).length === 1);
    const skipAnchor = '  return isInserted ? quote.calls.slice(1) : quote.calls;';
    check('mutation anchor present (risk-card skip)', inAaFamily(skipAnchor) && inAaFamily('  const first = aaUserCalls(quote)[0]!;'));
    await aaMutantChecks('M-r1 and M-r2 (the risk-card skip)', async () => {
      const noSkip = await importAaMutantTg([[skipAnchor, '  return quote.calls;']]);
      check('M-r1 caught: without the skip the card describes the paymaster approval', !eq(noSkip.aaRiskWarningTarget(native7677), aaRiskWarningTarget(nativeEth)));
      const skipAny = await importAaMutantTg([[skipAnchor, '  return quote.calls.slice(1);']]);
      check('M-r2 caught: skipping any first call would hide a non-matching approve', skipAny.aaUserCalls(differentFirst).length === 1 && aaUserCalls(differentFirst).length === 2);
    });
  }

  // Send: after the gate, the final terms are checked against the displayed maximum.
  {
    const { bundle, bundler } = pimBundle();
    const quote = await tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    await sendAa(bundle, owner, quote);
    const op = bundler.sent[0];
    check('sent: one operation through Pimlico’s paymaster, final data asked with context {token}',
      bundler.sent.length === 1 && same(op.paymaster, PIM) &&
        JSON.stringify(bundler.calls.find((c) => c.method === 'pm_getPaymasterData')?.params[3]) === JSON.stringify({ token: SEP_USDC }));
    const exec = decodeKernelExecute(op.callData);
    check('sent: the signed callData approves exactly the displayed maximum, then the reviewed call',
      exec.calls.length === 2 && approveIface.encodeFunctionData('approve', [PIM, quote.tokenGas.maxTokenCharge]) === ethers.hexlify(exec.calls[0].data) &&
        same(exec.calls[1].to, RECIPIENT));
    check('sent: exactly the quoted fees', BigInt(op.maxFeePerGas) === quote.maxFeePerGas && BigInt(op.maxPriorityFeePerGas) === quote.maxPriorityFeePerGas);
    const full = {
      ...fromRpcOp(op),
      paymaster: op.paymaster,
      paymasterVerificationGasLimit: BigInt(op.paymasterVerificationGasLimit),
      paymasterPostOpGasLimit: BigInt(op.paymasterPostOpGasLimit),
      paymasterData: toBytes(op.paymasterData),
    };
    check('sent: the postOp limit is the stub’s (the final answer omitted it)', full.paymasterPostOpGasLimit === POST_OP_LIMIT);
    const hash = getUserOpHash(full, ENTRYPOINT_V07, SEP_CHAIN);
    check('sent: the userOp signature (covering paymasterAndData) recovers to the owner (ethers)', ethers.verifyMessage(hash, op.signature) === OWNER_0);
    const signedBound = expectedBound({
      call: full.callGasLimit, verification: full.verificationGasLimit, pvg: full.preVerificationGas,
      pmVerification: full.paymasterVerificationGasLimit, postOpLimit: full.paymasterPostOpGasLimit, maxFee: full.maxFeePerGas,
    });
    check('sent: the bound of what was signed is within the displayed maximum (= the approval)', signedBound <= quote.tokenGas.maxTokenCharge, `${signedBound} ≤ ${quote.tokenGas.maxTokenCharge}`);
  }
  {
    // The rate in the final answer rises past the headroom → refused before signing.
    const node = pimNode();
    const bundler = pimBundler(node);
    const { bundle } = pimBundle({ node, bundler });
    const quote = await tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    bundler.terms.finalRate = (RATE * 126n) / 100n;
    const e = await rejection(() => sendAa(bundle, owner, quote));
    check('final rate +26 %: TokenGasChargeAboveLimitError before signing; nothing sent', e instanceof TokenGasChargeAboveLimitError && e.limit === quote.tokenGas.maxTokenCharge && bundler.sent.length === 0, e?.message);
    const d = tg.describeTokenGasError(e, quote.tokenGas);
    check('…worded with the fee-changed title and both amounts', d?.title === TOKEN_GAS_FEE_ROSE_TITLE && d.detail.includes(fmt6(quote.tokenGas.maxTokenCharge)));
    const node2 = pimNode();
    const bundler2 = pimBundler(node2);
    const { bundle: bundle2 } = pimBundle({ node: node2, bundler: bundler2 });
    const quote2 = await tg.prepareAaTokenGasSend(bundle2, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    bundler2.terms.finalRate = (RATE * 120n) / 100n;
    await sendAa(bundle2, owner, quote2);
    check('final rate +20 % (inside the 25 % headroom): sent', bundler2.sent.length === 1);
  }
  {
    // Slice p33-13 (phase 29, finding 1). On Ethereum Sepolia the max fee was some tens of wei per gas, so the most the
    // paymaster's postOp could take was less than one base unit of USDC and the engine's bound rounded down to 0. The
    // headroom of 0 is still 0, and the engine refuses an approval of 0, so every Review failed with "The paymaster
    // approval must be a positive amount". The wallet now approves, and shows, one base unit in that case: still at
    // least the true charge (a read-only eth_call of the deployed postOp at a charge of 0 succeeded with an allowance
    // of 0 and of 1), and the approval stays equal to the maximum shown.
    const lowFees = { baseFeeHex: '0x1b', priorityFeeHex: '0x1' };
    const node = pimNode(lowFees);
    const bundler = pimBundler(node);
    const { bundle } = pimBundle({ node, bundler });
    const failure = await rejection(() => tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('p33-13: at a near-zero gas price the USDC-fee Review is prepared instead of refused', failure === null, failure?.message);
    const q0 = await tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const bound0 = expectedBound({ ...PADDED, postOpLimit: POST_OP_LIMIT, maxFee: q0.maxFeePerGas });
    check('p33-13: the quote is priced at tens of wei per gas, where the contract formula gives a bound of 0',
      q0.maxFeePerGas > 0n && q0.maxFeePerGas < 100n && bound0 === 0n && q0.tokenGas.erc7677.boundAtQuote === 0n, `${q0.maxFeePerGas} wei per gas, bound ${bound0}`);
    check('p33-13: the maximum shown and the approval are one base unit, and the operation starts by approving exactly that',
      q0.tokenGas.maxTokenCharge === 1n && same(q0.calls[0].to, SEP_USDC) && q0.calls[0].value === 0n &&
        toHex(q0.calls[0].data) === approveIface.encodeFunctionData('approve', [PIM, 1n]) && q0.calls.length === 2 && same(q0.calls[1].to, RECIPIENT));
    check('p33-13: the quote passes the send-time approval check (the approval equals the maximum shown)', (() => {
      try {
        aa.assertErc7677ApprovalCall(q0);
        return true;
      } catch {
        return false;
      }
    })());
    await sendAa(bundle, owner, q0);
    const op = bundler.sent[0];
    const exec = op ? decodeKernelExecute(op.callData) : null;
    check('p33-13: the send goes out with the one-unit approval first and the final terms accepted against it',
      bundler.sent.length === 1 && exec !== null && ethers.hexlify(exec.calls[0].data) === approveIface.encodeFunctionData('approve', [PIM, 1n]) &&
        BigInt(op.maxFeePerGas) === q0.maxFeePerGas);
    const signedBound = expectedBound({
      call: BigInt(op.callGasLimit), verification: BigInt(op.verificationGasLimit), pvg: BigInt(op.preVerificationGas),
      pmVerification: BigInt(op.paymasterVerificationGasLimit), postOpLimit: BigInt(op.paymasterPostOpGasLimit), maxFee: BigInt(op.maxFeePerGas),
    });
    check('p33-13: the bound of what was signed is within the one-unit approval', signedBound <= 1n, `${signedBound}`);

    // What the Review says about a one-unit maximum, in English and in the Spanish draft.
    const ctx = { chainCaip2: SEPOLIA, nativeSymbol: 'test ETH', maxFeePerGas: q0.maxFeePerGas };
    const l0 = tg.tokenGasConfirmLines(q0.tokenGas, ctx);
    check('p33-13: the fee row, the fee sentence and the grant name 0.000001 USDC',
      l0.feeValue === 'up to 0.000001 USDC' && l0.feeSentence.includes('approves Pimlico’s paymaster for exactly 0.000001 USDC;') &&
        l0.grantSentence.startsWith('This operation approves Pimlico’s paymaster to take up to 0.000001 USDC from your smart account.'), `${l0.feeValue} | ${l0.feeSentence}`);
    check('p33-13: the worst-case hint says why the maximum is one smallest unit and what the final terms are checked against',
      l0.worstCaseHint.endsWith('If Pimlico’s final terms would cost more than this, nothing is signed. At this gas price that worst case is less than ' +
        'the smallest unit of USDC, so the maximum shown and approved is one smallest unit, 0.000001 USDC, and that is the figure the final terms are checked against.'),
      l0.worstCaseHint);
    const usualHint = tg.tokenGasConfirmLines(q.tokenGas, ctx).worstCaseHint;
    check('p33-13: a quote whose bound is above 0 keeps the worst-case hint it had (no smallest-unit sentence)',
      q.tokenGas.erc7677.boundAtQuote > 0n && !usualHint.includes('smallest unit') &&
        usualHint.endsWith('If Pimlico’s final terms would cost more than this, nothing is signed.'), usualHint);
    const i18n = await import('../src/i18n/index.ts');
    i18n.setActiveLanguage('es');
    let esHint;
    try {
      esHint = tg.tokenGasConfirmLines(q0.tokenGas, ctx).worstCaseHint;
    } finally {
      i18n.setActiveLanguage('en');
    }
    check('p33-13: the Spanish draft of the hint carries the same sentence',
      esHint.endsWith('Si las condiciones finales de Pimlico costaran más que esto, no se firma nada. Con este precio del gas, ese peor caso es menor que la unidad ' +
        'más pequeña de USDC, así que el máximo mostrado y aprobado es una unidad mínima, 0.000001 USDC, y esa es la cifra con la que se comparan las condiciones finales.'),
      esHint);

    // Max of the fee token and a balance of exactly one unit.
    const usdcTarget = { contract: SEP_USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: SEPOLIA };
    const max0 = await tg.maxAaTokenGasErc20Send(bundle, OWNER_0, usdcTarget, { acceptsErc7677: true });
    check('p33-13: USDC Max at a near-zero gas price leaves the one-unit maximum aside', max0 === 5_000_000n - 1n, `${max0}`);
    const oneUnit = pimNode({ ...lowFees, usdc: 1n });
    const { bundle: oneBundle } = pimBundle({ node: oneUnit });
    const qOne = await rejection(() => tg.prepareAaTokenGasSend(oneBundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('p33-13: a smart account holding exactly 0.000001 USDC can pay that maximum', qOne === null, qOne?.message);

    // Bounds above 0 are unchanged: the headroom rounded up, as before; the floor only lifts 0.
    check('p33-13: erc7677ApprovalForBound lifts only a bound of 0; above it, the bound plus 25 % rounded up as before',
      tg.erc7677ApprovalForBound(0n) === 1n && tg.erc7677ApprovalForBound(1n) === 2n && tg.erc7677ApprovalForBound(3n) === 4n &&
        tg.erc7677ApprovalForBound(4n) === 5n && tg.erc7677ApprovalForBound(100n) === 125n && tg.erc7677ApprovalForBound(101n) === 127n &&
        [1n, 2n, 7n, 999n, 760_363n].every((b) => tg.erc7677ApprovalForBound(b) === (b * 125n + 99n) / 100n));

    // Without the floor the phase 29 failure comes back word for word.
    const tgSrc = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    const floorAnchor = '  return maxTokenCharge < ERC7677_MIN_APPROVAL_BASE_UNITS ? ERC7677_MIN_APPROVAL_BASE_UNITS : maxTokenCharge;';
    check('mutation anchor present (the one-unit floor)', tgSrc.includes(floorAnchor));
    const noFloor = await importMutantTg('src/wallet/token-gas.ts', tgSrc.replace(floorAnchor, '  return maxTokenCharge;'));
    const { bundle: mb } = pimBundle({ node: pimNode(lowFees) });
    const mErr = await rejection(() => noFloor.prepareAaTokenGasSend(mb, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('M-p33-13 caught: without the floor the Review fails with "The paymaster approval must be a positive amount"',
      mErr !== null && mErr.message === 'The paymaster approval must be a positive amount', mErr?.message);
  }
  {
    // Slice p33-13b (pass p33-1a): the bundler address advertised a floor that the bundler answering the submission did
    // not honour. The USDC-fee Review was priced at tens of wei per gas, the submission was refused with "maxFeePerGas
    // must be at least 275000027 (current maxFeePerGas: 54)", the app said "Review it again: the new quote shows the
    // higher fee", and the second Review was priced at tens of wei again and refused again.
    const lowFees = { baseFeeHex: '0x1b', priorityFeeHex: '0x1' };
    const STATED = 275_000_027n;
    const url = `${BUNDLER_URL}/p33-13b-fault`;
    const node = pimNode(lowFees);
    const bundler = pimBundler(node, { minimum: { maxFeePerGas: STATED } });
    const reviewOnce = () => tg.prepareAaTokenGasSend(pimBundle({ node, bundler, bundlerUrl: url }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const first = await reviewOnce();
    const refused = await rejection(() => sendAa(pimBundle({ node, bundler, bundlerUrl: url }).bundle, owner, first));
    const said = refused ? describeAaError(refused, { accountType: 'kernel-v3.3', deployed: false }) : null;
    check('p33-13b: the first Review is priced at tens of wei per gas and its submission is refused in Alto\'s words; nothing is sent',
      first.maxFeePerGas < 100n && bundler.sent.length === 0 && bundler.refusals.length === 1 &&
        refused?.message === `RPC error -32602: maxFeePerGas must be at least ${STATED} (current maxFeePerGas: ${first.maxFeePerGas}) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)`,
      refused?.message);
    check('p33-13b: the app says the fee rose and that the new quote shows the higher fee',
      tg.describeTokenGasError(refused, first.tokenGas) === null && said?.title === 'The network fee rose. Please review again.' &&
        said.detail.startsWith('The bundler refused the operation because its minimum fee rose after you reviewed it, so nothing was sent. Review it again: the new quote shows the higher fee.'),
      said?.detail);
    const second = await reviewOnce();
    check('p33-13b: THE SECOND REVIEW IS PRICED OVER THE STATED MINIMUM (the fault: it was priced at tens of wei again)',
      second.maxFeePerGas >= STATED, `${second.maxFeePerGas} wei per gas`);
    const sentSecond = await rejection(() => sendAa(pimBundle({ node, bundler, bundlerUrl: url }).bundle, owner, second));
    check('p33-13b: the second approval goes through (one operation sent, no second refusal)',
      sentSecond === null && bundler.sent.length === 1 && bundler.refusals.length === 1, sentSecond?.message ?? bundler.refusals.join(' | '));

    // How the second quote is priced: over the stated minimum with the headroom every quote uses over a floor (aa.ts
    // quoteFeesOverFloor, AA_FEE_FLOOR_HEADROOM_PERCENT = 100), and only the field the refusal named.
    const sfm = await import('../src/wallet/stated-fee-minimum.ts');
    check('p33-13b: the second quote\'s max fee is the stated minimum plus the existing floor headroom (2 × 275,000,027 = 550,000,054), the priority fee is unchanged',
      aa.AA_FEE_FLOOR_HEADROOM_PERCENT === 100n && second.maxFeePerGas === aa.withFeeFloorHeadroom(STATED) && second.maxFeePerGas === 550_000_054n &&
        second.maxPriorityFeePerGas === first.maxPriorityFeePerGas,
      `${second.maxFeePerGas} / ${second.maxPriorityFeePerGas} (first ${first.maxPriorityFeePerGas})`);
    // Requirement 6: a real charge, far from the one-unit floor of p33-13, recomputed independently.
    const secondBound = expectedBound({ ...PADDED, postOpLimit: POST_OP_LIMIT, maxFee: second.maxFeePerGas });
    const boundAtStated = expectedBound({ ...PADDED, postOpLimit: POST_OP_LIMIT, maxFee: STATED });
    check('p33-13b: at the stated minimum the worst case is a real charge (about 0.31 USDC at the fixture rate); the quote\'s maximum is the contract formula at its own fee plus 25 %',
      boundAtStated > 250_000n && boundAtStated < 400_000n && second.tokenGas.erc7677.boundAtQuote === secondBound &&
        second.tokenGas.maxTokenCharge === (secondBound * 125n + 99n) / 100n && second.tokenGas.maxTokenCharge > 100_000n * tg.ERC7677_MIN_APPROVAL_BASE_UNITS,
      `bound at the stated minimum ${fmt6(boundAtStated)} USDC; maximum shown ${fmt6(second.tokenGas.maxTokenCharge)} USDC`);
    const op2 = bundler.sent[0];
    const exec2 = op2 ? decodeKernelExecute(op2.callData) : null;
    const signed2 = op2 ? expectedBound({
      call: BigInt(op2.callGasLimit), verification: BigInt(op2.verificationGasLimit), pvg: BigInt(op2.preVerificationGas),
      pmVerification: BigInt(op2.paymasterVerificationGasLimit), postOpLimit: BigInt(op2.paymasterPostOpGasLimit), maxFee: BigInt(op2.maxFeePerGas),
    }) : null;
    check('p33-13b: what was signed carries exactly the reviewed fees, approves exactly the maximum shown, and its bound is within it',
      op2 !== undefined && BigInt(op2.maxFeePerGas) === second.maxFeePerGas && BigInt(op2.maxPriorityFeePerGas) === second.maxPriorityFeePerGas &&
        ethers.hexlify(exec2.calls[0].data) === approveIface.encodeFunctionData('approve', [PIM, second.tokenGas.maxTokenCharge]) && signed2 <= second.tokenGas.maxTokenCharge,
      `${signed2} ≤ ${second.tokenGas.maxTokenCharge}`);

    // Keying: the same chain, bundler address and paymaster only.
    const keyed = pimBundle({ node, bundler, bundlerUrl: url }).bundle;
    const scopeOf = (b, paymaster) => aa.statedFeeMinimumScope(b, paymaster);
    check('p33-13b: the bundler key is a 32-hex hash, the same for two bundles of one address, and never the URL',
      /^[0-9a-f]{32}$/.test(keyed.bundlerKey) && keyed.bundlerKey === pimBundle({ node, bundlerUrl: url }).bundle.bundlerKey &&
        keyed.bundlerKey !== pimBundle({ node }).bundle.bundlerKey && !JSON.stringify({ k: keyed.bundlerKey }).includes('bundler.example'));
    check('p33-13b: remembered for this chain, bundler and paymaster; not for a self-paid operation, another paymaster, another chain or another bundler',
      sfm.statedFeeMinimumFor(scopeOf(keyed, PIM))?.maxFeePerGas === STATED && sfm.statedFeeMinimumFor(scopeOf(keyed, PIM.toLowerCase()))?.maxFeePerGas === STATED &&
        sfm.statedFeeMinimumFor(scopeOf(keyed, null)) === null && sfm.statedFeeMinimumFor(scopeOf(keyed, '0x' + '42'.repeat(20))) === null &&
        sfm.statedFeeMinimumFor({ ...scopeOf(keyed, PIM), chainId: 84532n }) === null &&
        sfm.statedFeeMinimumFor(scopeOf(pimBundle({ node }).bundle, PIM)) === null &&
        sfm.statedFeeMinimumFor(scopeOf({ ...keyed, bundlerKey: undefined }, PIM)) === null);
    const otherAddress = await tg.prepareAaTokenGasSend(pimBundle({ node, bundler, bundlerUrl: `${url}/other` }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    check('p33-13b: a USDC-fee quote through another bundler address is priced as before (tens of wei)', otherAddress.maxFeePerGas === first.maxFeePerGas, `${otherAddress.maxFeePerGas}`);
    const selfPaid = await rejection(() => prepareAaSend(keyed, OWNER_0, RECIPIENT, 0n));
    const selfPaidQuote = selfPaid === null ? await prepareAaSend(keyed, OWNER_0, RECIPIENT, 0n) : null;
    check('p33-13b: a self-paid quote through the same bundler address is NOT raised by the minimum learnt with the paymaster',
      selfPaidQuote !== null && !selfPaidQuote.tokenGas && selfPaidQuote.maxFeePerGas < 100n, selfPaid?.message ?? `${selfPaidQuote?.maxFeePerGas}`);

    // The life of a remembered minimum: AA_STATED_FEE_MINIMUM_TTL_MS (two minutes), then the advertised floor again.
    const realNow = Date.now;
    const at = (offset, fn) => {
      const base = realNow();
      Date.now = () => base + offset;
      return fn().finally(() => { Date.now = realNow; });
    };
    // Learnt again now, so the offsets below count from a known moment.
    sfm.forgetStatedFeeMinimums();
    const learntAt = Date.now();
    sfm.rememberStatedFeeMinimum(scopeOf(keyed, PIM), bundler.refusals[0], first, learntAt);
    check('p33-13b: the life is two minutes', sfm.AA_STATED_FEE_MINIMUM_TTL_MS === 120_000 &&
      sfm.statedFeeMinimumFor(scopeOf(keyed, PIM), learntAt + 119_999)?.maxFeePerGas === STATED);
    const late = await at(sfm.AA_STATED_FEE_MINIMUM_TTL_MS + 1_000, () => reviewOnce());
    check('p33-13b: after its life the minimum is forgotten and the quote is priced over the advertised floor again',
      late.maxFeePerGas === first.maxFeePerGas && sfm.statedFeeMinimumFor(scopeOf(keyed, PIM)) === null, `${late.maxFeePerGas}`);

    // Never lower: an advertised floor above the remembered minimum wins, and the quote equals the one without memory.
    const highFloor = pimBundler(node, { advertised: 400_000_000n });
    const highUrl = `${url}/high`;
    const highBundle = () => pimBundle({ node, bundler: highFloor, bundlerUrl: highUrl }).bundle;
    const withoutMemory = await tg.prepareAaTokenGasSend(highBundle(), OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    sfm.rememberStatedFeeMinimum(scopeOf(highBundle(), PIM), bundler.refusals[0], first);
    const withMemory = await tg.prepareAaTokenGasSend(highBundle(), OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    check('p33-13b: never lower: with an advertised floor above the remembered minimum the quote is exactly the one without it',
      sfm.statedFeeMinimumFor(scopeOf(highBundle(), PIM))?.maxFeePerGas === STATED && withoutMemory.maxPriorityFeePerGas === aa.withFeeFloorHeadroom(400_000_000n) && withoutMemory.maxFeePerGas > STATED * 2n &&
        withMemory.maxFeePerGas === withoutMemory.maxFeePerGas && withMemory.maxPriorityFeePerGas === withoutMemory.maxPriorityFeePerGas,
      `${withoutMemory.maxFeePerGas}/${withoutMemory.maxPriorityFeePerGas} vs ${withMemory.maxFeePerGas}/${withMemory.maxPriorityFeePerGas}; remembered ${sfm.statedFeeMinimumFor(scopeOf(highBundle(), PIM))?.maxFeePerGas}`);

    // The priority fee, when that is the field the refusal names: raised as quoteFeesOverFloor raises it (the base-fee
    // allowance kept), and the send goes through.
    {
      const PRIO = 275_000_000n;
      const purl = `${url}/priority`;
      const pb = pimBundler(node, { minimum: { maxPriorityFeePerGas: PRIO } });
      const review = () => tg.prepareAaTokenGasSend(pimBundle({ node, bundler: pb, bundlerUrl: purl }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      const p1 = await review();
      const r1 = await rejection(() => sendAa(pimBundle({ node, bundler: pb, bundlerUrl: purl }).bundle, owner, p1));
      const p2 = await review();
      const r2 = await rejection(() => sendAa(pimBundle({ node, bundler: pb, bundlerUrl: purl }).bundle, owner, p2));
      check('p33-13b: a refused priority fee: the next quote\'s priority fee is 2 × the stated minimum and its max fee keeps the base-fee allowance; sent',
        /maxPriorityFeePerGas must be at least 275000000/.test(r1?.message ?? '') && p2.maxPriorityFeePerGas === 2n * PRIO &&
          p2.maxFeePerGas === p1.maxFeePerGas + (2n * PRIO - p1.maxPriorityFeePerGas) && r2 === null && pb.sent.length === 1,
        `${p2.maxFeePerGas} / ${p2.maxPriorityFeePerGas}; ${r2?.message ?? ''}`);
    }
    // Both fields below the bundler's minimums: each refusal names one field, each is remembered as it is learnt, and the
    // third Review goes through (the choice documented at floorWithStatedMinimum: the other field is not raised unasked).
    {
      const burl = `${url}/both`;
      const bb = pimBundler(node, { minimum: { maxFeePerGas: STATED, maxPriorityFeePerGas: 275_000_000n } });
      const review = () => tg.prepareAaTokenGasSend(pimBundle({ node, bundler: bb, bundlerUrl: burl }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      const send = (qq) => rejection(() => sendAa(pimBundle({ node, bundler: bb, bundlerUrl: burl }).bundle, owner, qq));
      const b1 = await review();
      await send(b1);
      const b2 = await review();
      await send(b2);
      const b3 = await review();
      const r3 = await send(b3);
      check('p33-13b: both fields short: the max fee is refused, then the priority fee, then the third Review is sent meeting both',
        bb.refusals.length === 2 && /^RPC error -32602: maxFeePerGas must be at least/.test(bb.refusals[0]) && /^RPC error -32602: maxPriorityFeePerGas must be at least/.test(bb.refusals[1]) &&
          b2.maxFeePerGas === 550_000_054n && b2.maxPriorityFeePerGas === b1.maxPriorityFeePerGas &&
          b3.maxPriorityFeePerGas === 550_000_000n && b3.maxFeePerGas >= 550_000_054n && r3 === null && bb.sent.length === 1,
        bb.refusals.join(' | '));
    }
    // Untrusted figures: above the cap, or no figure at all, change nothing; a bundle without a key learns nothing.
    {
      const curl = `${url}/cap`;
      const cb = pimBundler(node, { minimum: { maxFeePerGas: sfm.AA_STATED_FEE_MINIMUM_CAP_WEI + 1n } });
      const c1 = await tg.prepareAaTokenGasSend(pimBundle({ node, bundler: cb, bundlerUrl: curl }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      const cr = await rejection(() => sendAa(pimBundle({ node, bundler: cb, bundlerUrl: curl }).bundle, owner, c1));
      const c2 = await tg.prepareAaTokenGasSend(pimBundle({ node, bundler: cb, bundlerUrl: curl }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      check('p33-13b: a stated minimum above the cap (1,000 gwei) is ignored: the next quote is priced as before this slice',
        sfm.AA_STATED_FEE_MINIMUM_CAP_WEI === 1_000_000_000_000n && aa.isBundlerFeeFloorRefusal(cr?.message ?? '') && c2.maxFeePerGas === c1.maxFeePerGas &&
          sfm.statedFeeMinimumFor(scopeOf(pimBundle({ node, bundlerUrl: curl }).bundle, PIM)) === null);
      const kurl = `${url}/keyless`;
      const kb = pimBundler(node, { minimum: { maxFeePerGas: STATED } });
      const k1 = await tg.prepareAaTokenGasSend(pimBundle({ node, bundler: kb, bundlerUrl: kurl }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      await rejection(() => sendAa({ ...pimBundle({ node, bundler: kb, bundlerUrl: kurl }).bundle, bundlerKey: undefined }, owner, k1));
      const k2 = await tg.prepareAaTokenGasSend(pimBundle({ node, bundler: kb, bundlerUrl: kurl }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      check('p33-13b: a bundle without a bundler key learns nothing (the refusal is the same, the next quote is as before)',
        kb.refusals.length === 1 && k2.maxFeePerGas === k1.maxFeePerGas);
    }
    // The parser and the rules of rememberStatedFeeMinimum, on the refusal texts themselves.
    {
      const parse = (m) => JSON.stringify(sfm.parseStatedFeeMinimums(m), (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
      check('p33-13b: parse: Alto\'s two forms, Rundler\'s form, a sentence-final full stop, any letter case',
        parse('RPC error -32602: maxFeePerGas must be at least 275000027 (current maxFeePerGas: 54) - use pimlico_getUserOperationGasPrice') === '[{"field":"maxFeePerGas","minimum":"275000027n"}]' &&
          parse('maxPriorityFeePerGas must be at least 5 (current maxPriorityFeePerGas: 4)') === '[{"field":"maxPriorityFeePerGas","minimum":"5n"}]' &&
          parse('RPC error -32000: precheck failed: maxPriorityFeePerGas is 1000000 but must be at least 100000000 (eth_sendUserOperation)') === '[{"field":"maxPriorityFeePerGas","minimum":"100000000n"}]' &&
          parse('maxFeePerGas must be at least 100000000.') === '[{"field":"maxFeePerGas","minimum":"100000000n"}]' &&
          parse('MAXFEEPERGAS must be at least 7') === '[{"field":"maxFeePerGas","minimum":"7n"}]');
      check('p33-13b: parse: no figure is read from "0x10", "1.5 gwei", "12abc", "0", a missing number or another sentence',
        ['maxFeePerGas must be at least 0x10', 'maxFeePerGas must be at least 1.5 gwei', 'maxFeePerGas must be at least 12abc',
          'maxFeePerGas must be at least 0', 'maxFeePerGas must be at least', 'maxFeePerGas must be at least a lot',
          "RPC error -32500: AA21 didn't pay prefund", 'current maxFeePerGas: 54'].every((m) => parse(m) === '[]'));
      const s = { chainId: SEP_CHAIN, bundlerKey: 'rules', paymaster: PIM };
      const sent = { maxFeePerGas: 1_000n, maxPriorityFeePerGas: 10n };
      sfm.forgetStatedFeeMinimums();
      const notAbove = sfm.rememberStatedFeeMinimum(s, 'maxFeePerGas must be at least 1000', sent);
      const atCap = sfm.rememberStatedFeeMinimum(s, `maxFeePerGas must be at least ${sfm.AA_STATED_FEE_MINIMUM_CAP_WEI}`, sent);
      const overCap = sfm.rememberStatedFeeMinimum({ ...s, bundlerKey: 'cap' }, `maxFeePerGas must be at least ${sfm.AA_STATED_FEE_MINIMUM_CAP_WEI + 1n}`, sent);
      check('p33-13b: a figure not above the refused operation\'s own fee is not taken; the cap itself is taken, one wei above it is not',
        notAbove.length === 0 && atCap.length === 1 && overCap.length === 0 && sfm.statedFeeMinimumFor({ ...s, bundlerKey: 'cap' }) === null);
      sfm.forgetStatedFeeMinimums();
      sfm.rememberStatedFeeMinimum(s, 'maxFeePerGas must be at least 5000', sent, 1_000);
      const lower = sfm.rememberStatedFeeMinimum(s, 'maxFeePerGas must be at least 4000', sent, 2_000);
      const priority = sfm.rememberStatedFeeMinimum(s, 'maxPriorityFeePerGas must be at least 40', sent, 3_000);
      const both = sfm.statedFeeMinimumFor(s, 3_000);
      const afterFirst = sfm.statedFeeMinimumFor(s, 1_000 + sfm.AA_STATED_FEE_MINIMUM_TTL_MS);
      check('p33-13b: a lower figure does not replace a live higher one; each field is kept with its own time and expires on its own',
        lower.length === 0 && priority.length === 1 && both?.maxFeePerGas === 5_000n && both.maxPriorityFeePerGas === 40n &&
          afterFirst?.maxFeePerGas === null && afterFirst.maxPriorityFeePerGas === 40n &&
          sfm.statedFeeMinimumFor(s, 3_000 + sfm.AA_STATED_FEE_MINIMUM_TTL_MS) === null);
      const adv = { maxPriorityFeePerGas: 7n, maxFeePerGas: 9n, lowest: { maxPriorityFeePerGas: 6n, maxFeePerGas: 8n } };
      const merged = sfm.floorWithStatedMinimum(adv, { maxFeePerGas: 100n, maxPriorityFeePerGas: null });
      check('p33-13b: floorWithStatedMinimum: each field the higher of the two; nothing remembered returns the advertised floor itself',
        sfm.floorWithStatedMinimum(adv, null) === adv && sfm.floorWithStatedMinimum(null, null) === null &&
          merged.maxFeePerGas === 100n && merged.maxPriorityFeePerGas === 7n && merged.lowest === adv.lowest &&
          sfm.floorWithStatedMinimum(adv, { maxFeePerGas: 1n, maxPriorityFeePerGas: 2n }).maxFeePerGas === 9n &&
          sfm.floorWithStatedMinimum(null, { maxFeePerGas: 100n, maxPriorityFeePerGas: null }).maxPriorityFeePerGas === 0n &&
          sfm.floorWithStatedMinimum({ maxPriorityFeePerGas: 7n, maxFeePerGas: null }, { maxFeePerGas: null, maxPriorityFeePerGas: 3n }).maxFeePerGas === null);
      const sfmSrc = readFileSync(new URL('../src/wallet/stated-fee-minimum.ts', import.meta.url), 'utf8');
      check('p33-13b: memory only: the module touches no store, and imports nothing of the app but a type',
        !/KeyValueStore|AsyncStorage|SecureStore|setItem|getItem|writeFile/.test(sfmSrc) &&
          [...sfmSrc.matchAll(/^import .* from '(\.[^']+)';$/gm)].every((m) => m[0].startsWith('import type ')));
    }

    // Mutants: each brings a fault back and must be caught.
    sfm.forgetStatedFeeMinimums();
    const mutantRun = async (label, { tgMod = tg, aaMod = aa } = {}) => {
      const murl = `${url}/mutant-${label}`;
      const mbund = pimBundler(node, { minimum: { maxFeePerGas: STATED } });
      const mk = () => aaMod.createAaClient({
        nodeUrl: NODE_URL, bundlerUrl: murl, factory: KERNEL_V3_3.factory, chainId: SEP_CHAIN, accountIndex: 0, accountType: 'kernel-v3.3',
        transportFor: (u) => (u.includes('bundler') ? mbund : node),
      });
      const m1 = await tgMod.prepareAaTokenGasSend(mk(), OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      await rejection(() => aaMod.sendAa(mk(), owner, m1));
      const m2 = await tgMod.prepareAaTokenGasSend(mk(), OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      return { m1, m2 };
    };
    const tgSrcB = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    const useAnchor = '  const fees = quoteFeesOverFloor(suggestedFees, floorWithStatedMinimum(advertised, stated));';
    check('mutation anchor present (the quote over the stated minimum)', tgSrcB.includes(useAnchor));
    const noUse = await importMutantTg('src/wallet/token-gas.ts', tgSrcB.replace(useAnchor, '  const fees = quoteFeesOverFloor(suggestedFees, advertised);'));
    const mu = await mutantRun('use', { tgMod: noUse });
    check('M-p33-13b-1 caught: a quote over the advertised floor alone is priced at tens of wei again after the refusal (the fault of pass p33-1a)',
      mu.m2.maxFeePerGas === mu.m1.maxFeePerGas && mu.m2.maxFeePerGas < 100n, `${mu.m2.maxFeePerGas}`);
    const learnAnchor = '      learnStatedFeeMinimum(bundle, quote, error);\n';
    check('mutation anchor present (sendAa learns from the refusal)', inAaFamily(learnAnchor));
    await aaMutantChecks('M-p33-13b-2 (sendAa learns from the refusal)', async () => {
      const noLearn = await importAaMutantTg([[learnAnchor, '']]);
      const ml = await mutantRun('learn', { aaMod: noLearn });
      check('M-p33-13b-2 caught: without the learning in sendAa the second quote is priced at tens of wei again',
        ml.m2.maxFeePerGas === ml.m1.maxFeePerGas && ml.m2.maxFeePerGas < 100n, `${ml.m2.maxFeePerGas}`);
    });
    const routeAnchor = "  if (quote.tokenGas?.source !== 'erc7677') return;\n  const scope = statedFeeMinimumScope(bundle, quote.tokenGas.paymaster);";
    check('mutation anchor present (only the ERC-7677 route learns)', inAaFamily(routeAnchor));
    await aaMutantChecks('M-p33-13b-3 (only the ERC-7677 route learns)', async () => {
      const anyRoute = await importAaMutantTg([[routeAnchor, '  const scope = statedFeeMinimumScope(bundle, null);']]);
      const mr = await mutantRun('route', { aaMod: anyRoute });
      check('M-p33-13b-3 caught: learning under the self-paid scope does not reach the USDC-fee quote (and would raise self-paid ones)',
        mr.m2.maxFeePerGas === mr.m1.maxFeePerGas && sfm.statedFeeMinimumFor({ chainId: SEP_CHAIN, bundlerKey: sfm.bundlerKeyFor(`${url}/mutant-route`), paymaster: null })?.maxFeePerGas === STATED);
    });
    sfm.forgetStatedFeeMinimums();
    const sfmSrcB = readFileSync(new URL('../src/wallet/stated-fee-minimum.ts', import.meta.url), 'utf8');
    const leafMutant = async (from, to) => {
      if (!sfmSrcB.includes(from)) throw new Error(`mutation anchor not found (stated-fee-minimum.ts): ${from}`);
      return importMutantTg('src/wallet/stated-fee-minimum.ts', sfmSrcB.replace(from, to));
    };
    const s0 = { chainId: SEP_CHAIN, bundlerKey: 'mutants', paymaster: PIM };
    const sent0 = { maxFeePerGas: 54n, maxPriorityFeePerGas: 1n };
    const noLife = await leafMutant('    if (now - value.at >= AA_STATED_FEE_MINIMUM_TTL_MS) {', '    if (false) {');
    noLife.rememberStatedFeeMinimum(s0, 'maxFeePerGas must be at least 275000027', sent0, 0);
    check('M-p33-13b-4 caught: without the life a minimum stays forever',
      noLife.statedFeeMinimumFor(s0, 10 * noLife.AA_STATED_FEE_MINIMUM_TTL_MS) !== null && sfm.statedFeeMinimumFor(s0, 10 * sfm.AA_STATED_FEE_MINIMUM_TTL_MS) === null);
    const noCap = await leafMutant(' || minimum > AA_STATED_FEE_MINIMUM_CAP_WEI) continue;', ') continue;');
    check('M-p33-13b-5 caught: without the cap a figure above 1,000 gwei is taken',
      noCap.rememberStatedFeeMinimum(s0, `maxFeePerGas must be at least ${10n ** 15n}`, sent0).length === 1 &&
        sfm.rememberStatedFeeMinimum(s0, `maxFeePerGas must be at least ${10n ** 15n}`, sent0).length === 0);
    const noKind = await leafMutant("scope.paymaster === null ? 'self-paid' : scope.paymaster.toLowerCase()", "'any'");
    noKind.rememberStatedFeeMinimum(s0, 'maxFeePerGas must be at least 275000027', sent0);
    check('M-p33-13b-6 caught: a key without the kind of operation would raise self-paid quotes',
      noKind.statedFeeMinimumFor({ ...s0, paymaster: null }) !== null);
    const lowerWins = await leafMutant('a === null ? b : b === null ? a : a > b ? a : b', 'a === null ? b : b === null ? a : a > b ? b : a');
    check('M-p33-13b-7 caught: taking the lower of the two figures would lower a quote below the advertised floor',
      lowerWins.floorWithStatedMinimum({ maxPriorityFeePerGas: 7n, maxFeePerGas: 400n }, { maxFeePerGas: 275n, maxPriorityFeePerGas: null }).maxFeePerGas === 275n &&
        sfm.floorWithStatedMinimum({ maxPriorityFeePerGas: 7n, maxFeePerGas: 400n }, { maxFeePerGas: 275n, maxPriorityFeePerGas: null }).maxFeePerGas === 400n);
    const noCoherence = await leafMutant('    if (minimum <= sent[field] || ', '    if (');
    check('M-p33-13b-8 caught: without the comparison with the refused fee, a figure the operation already met is taken',
      noCoherence.rememberStatedFeeMinimum({ ...s0, bundlerKey: 'coh' }, 'maxFeePerGas must be at least 54', sent0).length === 1 &&
        sfm.rememberStatedFeeMinimum({ ...s0, bundlerKey: 'coh' }, 'maxFeePerGas must be at least 54', sent0).length === 0);
    sfm.forgetStatedFeeMinimums();
  }
  {
    // Slice p33-13c (pass p33-1b, and the read-only probe scripts/testnet/token-gas-pvg-probe.mjs on Ethereum Sepolia on
    // 2026-12-26). ZeroDev's project RPC as the app used it advertised a fee floor of 2 / 577,118 wei per gas (priority /
    // max) and estimated preVerificationGas 79,303; the same address with ?provider=PIMLICO advertised 23,100,000 /
    // 23,734,399 and estimated 107,845. The submissions through the plain address were refused in the words of Pimlico's
    // bundler: the max fee, then the priority fee, then "preVerificationGas is not enough, required: 96090, got: 83268".
    // Here two stand-in bundlers sit behind one ZeroDev-shaped address, reached through the engine's own httpTransport
    // over a fake fetch: `plain` answers the address as configured (the low floor and the low estimate) and judges the
    // submission by the other's figures, as the real refusals did; `route` answers ?provider=PIMLICO.
    console.log('check-token-gas: slice p33-13c, the quote-side route of the USDC fee on a ZeroDev address');
    const sfm = await import('../src/wallet/stated-fee-minimum.ts');
    const pending = await import('../src/wallet/pending-transactions.ts');
    sfm.forgetStatedFeeMinimums();
    const lowFees = { baseFeeHex: '0x1b', priorityFeeHex: '0x1' };
    const NO_WAIT = { attempts: 3, delayMs: 0 };
    const hx = (n) => '0x' + BigInt(n).toString(16);
    // A stand-in project id: the key every request to the address carries.
    const KEY = 'p33x13cStandInProjectKey7f3a9c';
    const ZD = `https://rpc.zerodev.app/api/v3/${KEY}/chain/11155111`;
    const ROUTE = `${ZD}?provider=PIMLICO`;
    const OTHER = `https://bundler.example/p33-13c/${KEY}`;
    const NAMED = `${ZD}?provider=ALCHEMY`;
    const PLAIN_ESTIMATE = { callGasLimit: hx(45_619), verificationGasLimit: hx(211_649), preVerificationGas: hx(79_303), paymasterVerificationGasLimit: hx(49_783), paymasterPostOpGasLimit: hx(82_788) };
    const ROUTE_ESTIMATE = { callGasLimit: hx(50_180), verificationGasLimit: hx(219_789), preVerificationGas: hx(107_845), paymasterVerificationGasLimit: hx(57_442), paymasterPostOpGasLimit: hx(47_693) };
    const PLAIN_FLOOR = { priority: 2n, max: 577_118n };
    const ROUTE_FLOOR = { priority: 23_100_000n, max: 23_734_399n, slowPriority: 22_000_000n, slowMax: 22_604_190n };
    const JUDGED = { minimum: { maxFeePerGas: 22_003_142n, maxPriorityFeePerGas: 22_000_000n }, minimumPreVerificationGas: 96_090n };
    const RECEIPT = { userOpHash: USEROP_HASH, success: true, actualGasCost: '0x1', actualGasUsed: '0x1', logs: [], receipt: { transactionHash: '0x' + 'cd'.repeat(32), blockNumber: '0x1', logs: [] } };
    // Everything the checks can see is kept here and searched for the address and its key at the end.
    const seen = [];
    const keep = (x) => seen.push(x);
    /** The two stand-ins, the engine's httpTransport over a fake fetch, and the URLs transportFor was asked for. */
    const stands = ({ plainOpts = {}, routeOpts = {}, http = {} } = {}) => {
      const node = pimNode(lowFees);
      const plain = pimBundler(node, { advertised: PLAIN_FLOOR, estimate: PLAIN_ESTIMATE, receipt: RECEIPT, ...JUDGED, ...plainOpts });
      const route = pimBundler(node, { advertised: ROUTE_FLOOR, estimate: ROUTE_ESTIMATE, ...routeOpts });
      const asked = [];
      const fetchFn = async (url, init) => {
        const { id, method, params } = JSON.parse(init.body);
        const target = url === ROUTE ? route : [ZD, OTHER, NAMED].includes(url) ? plain : null;
        if (target === null) return { ok: false, status: 404, json: async () => ({}) };
        const status = http[url === ROUTE ? 'route' : 'plain']?.(method);
        if (status) return { ok: false, status, json: async () => ({}) };
        try {
          const result = await target(method, params);
          return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, result }) };
        } catch (e) {
          const m = /^RPC error (-?\d+): ([\s\S]*?)(?: \(([A-Za-z_]+)\))?$/.exec(e.message);
          return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, error: m ? { code: Number(m[1]), message: m[2] } : { code: -32000, message: e.message } }) };
        }
      };
      const mk = (bundlerUrl = ZD) => createAaClient({
        nodeUrl: NODE_URL, bundlerUrl, factory: KERNEL_V3_3.factory, chainId: SEP_CHAIN, accountIndex: 0, accountType: 'kernel-v3.3', estimateRetries: NO_WAIT,
        transportFor: (u) => {
          asked.push(u);
          return u === NODE_URL ? node : engine.httpTransport(u, fetchFn);
        },
      });
      return { node, plain, route, asked, mk };
    };
    const methodsOf = (t) => t.calls.map((c) => c.method);
    const count = (t, m) => methodsOf(t).filter((x) => x === m).length;
    const sortedMethods = (t) => [...methodsOf(t)].sort().join(',');
    const review = (bundle) => tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const pvgOf = (op) => BigInt(op.preVerificationGas);
    // What the checks can see while operations are recorded and announced: a pending registry, both announcements and the console.
    const pendingStore = (() => {
      const map = new Map();
      return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
    })();
    const stopRecorder = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(pendingStore));
    const stopSent = aa.addAaSentListener((e) => keep({ sent: e }));
    const stopOps = aa.addAaOperationSentListener((e) => keep({ op: e }));
    const consoleKept = [];
    const realConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
    const captureConsole = () => {
      for (const k of Object.keys(realConsole)) console[k] = (...args) => consoleKept.push(args.map(String).join(' '));
    };
    const releaseConsole = () => Object.assign(console, realConsole);
    // The value, or the error it threw (rejection above returns only the error).
    const attempt = async (fn) => {
      try {
        return await fn();
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    };
    const describe = (e, q) => {
      if (!e) return;
      keep(e.message);
      keep(e.stack);
      keep(describeAaError(e, { accountType: 'kernel-v3.3', deployed: false }));
      keep(tg.describeTokenGasError(e, q?.tokenGas));
    };

    // The fault repaired: the first Review, the check before the prompt and the send, on one bundle.
    captureConsole();
    const A = stands();
    const aBundle = A.mk();
    const aQuote = await attempt(() => review(aBundle));
    const q1 = aQuote instanceof Error ? null : aQuote;
    const routeAfterQuote = sortedMethods(A.route);
    const plainAfterQuote = sortedMethods(A.plain);
    const aCheck = q1 ? await rejection(() => checkAaQuoteBeforeApproval(aBundle.bundler, q1)) : new Error('no quote');
    const aSend = q1 ? await rejection(() => sendAa(aBundle, owner, q1)) : new Error('no quote');
    const aReceipt = aSend === null ? await rejection(() => aa.waitForAaReceipt(aBundle, USEROP_HASH, { timeoutMs: 1_000, pollMs: 1 })) : null;
    releaseConsole();
    // Only this scenario is recorded in the pending registry: a recorded operation keeps its lane busy for the rest.
    stopRecorder();
    [aQuote, aCheck, aSend, aReceipt].forEach((e) => describe(e instanceof Error ? e : null, q1));
    keep(q1);
    check('p33-13c: the first Review is priced over the provider route\'s floor (2 × 23,100,000 priority, 2 × 23,734,399 max), not over the plain address\'s 2 / 577,118',
      q1 !== null && q1.maxPriorityFeePerGas === aa.withFeeFloorHeadroom(23_100_000n) && q1.maxFeePerGas === aa.withFeeFloorHeadroom(23_734_399n) &&
        q1.maxPriorityFeePerGas === 46_200_000n && q1.maxFeePerGas === 47_468_798n,
      q1 ? `${q1.maxFeePerGas} / ${q1.maxPriorityFeePerGas}` : aQuote?.message);
    check('p33-13c: the Review\'s gas is the provider route\'s estimate padded as before (preVerificationGas 107,845 × 105 % = 113,237, not 83,268)',
      q1 !== null && q1.preVerificationGas === 113_237n && q1.callGasLimit === 65_234n && q1.verificationGasLimit === 241_767n,
      q1 ? `${q1.preVerificationGas} ${q1.callGasLimit} ${q1.verificationGasLimit}` : '');
    check('p33-13c: the check before the device prompt passes (the plain address\'s floor check and the route\'s estimate)', aCheck === null, aCheck?.message);
    check('p33-13c: THE FIRST APPROVAL GOES THROUGH: one operation sent, no refusal', aSend === null && A.plain.sent.length === 1 && A.plain.refusals.length === 0,
      aSend?.message ?? A.plain.refusals.join(' | '));
    const aOp = A.plain.sent[0];
    check('p33-13c: the operation signed carries the provider route\'s estimate (preVerificationGas 113,237, callGasLimit 65,234, verificationGasLimit 241,767, paymasterVerificationGasLimit 63,186) and the stub\'s postOp limit',
      aOp !== undefined && pvgOf(aOp) === 113_237n && BigInt(aOp.callGasLimit) === 65_234n && BigInt(aOp.verificationGasLimit) === 241_767n &&
        BigInt(aOp.paymasterVerificationGasLimit) === 63_186n && BigInt(aOp.paymasterPostOpGasLimit) === POST_OP_LIMIT,
      aOp ? `${pvgOf(aOp)} ${BigInt(aOp.callGasLimit)} ${BigInt(aOp.verificationGasLimit)} ${BigInt(aOp.paymasterVerificationGasLimit)}` : '');
    const aExec = aOp ? decodeKernelExecute(aOp.callData) : null;
    const aBound = aOp ? expectedBound({
      call: BigInt(aOp.callGasLimit), verification: BigInt(aOp.verificationGasLimit), pvg: pvgOf(aOp),
      pmVerification: BigInt(aOp.paymasterVerificationGasLimit), postOpLimit: BigInt(aOp.paymasterPostOpGasLimit), maxFee: BigInt(aOp.maxFeePerGas),
    }) : null;
    check('p33-13c: what was signed carries exactly the reviewed fees, approves exactly the maximum shown, and its bound is within it (a real charge, not the one-unit floor)',
      aOp !== undefined && BigInt(aOp.maxFeePerGas) === q1.maxFeePerGas && BigInt(aOp.maxPriorityFeePerGas) === q1.maxPriorityFeePerGas &&
        ethers.hexlify(aExec.calls[0].data) === approveIface.encodeFunctionData('approve', [PIM, q1.tokenGas.maxTokenCharge]) &&
        aBound <= q1.tokenGas.maxTokenCharge && q1.tokenGas.maxTokenCharge > 1_000n,
      `${aBound} ≤ ${q1?.tokenGas.maxTokenCharge}`);
    check('p33-13c: the Review asked the floor and the estimate of the route, and only the stub of the plain address',
      routeAfterQuote === 'eth_estimateUserOperationGas,pimlico_getUserOperationGasPrice,rundler_maxPriorityFeePerGas' && plainAfterQuote === 'pm_getPaymasterStubData',
      `route: ${routeAfterQuote}; plain: ${plainAfterQuote}`);
    check('p33-13c: COUNTED, the provider route received exactly the floor (once) and the three estimates (quote, before the prompt, at send time), nothing else',
      sortedMethods(A.route) === 'eth_estimateUserOperationGas,eth_estimateUserOperationGas,eth_estimateUserOperationGas,pimlico_getUserOperationGasPrice,rundler_maxPriorityFeePerGas',
      sortedMethods(A.route));
    check('p33-13c: COUNTED, the plain address received the three stubs, the final data, the submission and the receipt lookup, its own floor checks, and no estimate',
      count(A.plain, 'eth_estimateUserOperationGas') === 0 && count(A.plain, 'pm_getPaymasterStubData') === 3 && count(A.plain, 'pm_getPaymasterData') === 1 &&
        count(A.plain, 'eth_sendUserOperation') === 1 && count(A.plain, 'eth_getUserOperationReceipt') >= 1 && count(A.plain, 'pimlico_getUserOperationGasPrice') === 2 &&
        aReceipt === null,
      sortedMethods(A.plain));
    check('p33-13c: the route\'s transport was made once, on its first request, and the plain address\'s as before',
      A.asked.filter((u) => u === ROUTE).length === 1 && A.asked.filter((u) => u === ZD).length === 1 && A.asked.every((u) => [NODE_URL, ZD, ROUTE].includes(u)),
      A.asked.map((u) => u.replace(KEY, '<key>')).join(' '));
    check('p33-13c: the stated-fee-minimum key is still the hash of the configured address, and the bundle keeps the route as a transport only',
      aBundle.bundlerKey === sfm.bundlerKeyFor(ZD) && aBundle.bundlerKey !== sfm.bundlerKeyFor(ROUTE) && typeof aBundle.erc7677QuoteBundler === 'function');
    // The routed client itself, asked for something that is neither an estimate nor the submission. The app does
    // not make lookups through this client today (they go through the bundle), so the scenario above cannot tell
    // "only the estimate goes to the route" from "everything but the submission goes to the route"; this does.
    const routeBeforeLookup = sortedMethods(A.route);
    const plainReceiptsBeforeLookup = count(A.plain, 'eth_getUserOperationReceipt');
    const routedClient = q1 ? aa.erc7677TokenGasClient(aBundle, q1.sender, q1) : null;
    const clientLookup = routedClient
      ? await rejection(() => routedClient.waitForReceipt(USEROP_HASH, { timeoutMs: 1_000, pollMs: 1 }))
      : new Error('no client');
    describe(clientLookup, q1);
    check('p33-13c: a lookup made through the routed client itself goes to the plain address, and the route is asked nothing for it',
      clientLookup === null && sortedMethods(A.route) === routeBeforeLookup && count(A.plain, 'eth_getUserOperationReceipt') === plainReceiptsBeforeLookup + 1,
      clientLookup?.message ?? `route: ${sortedMethods(A.route)}; plain receipts: ${count(A.plain, 'eth_getUserOperationReceipt')} after ${plainReceiptsBeforeLookup}`);

    // The same bundle without its route, as every bundle was before this slice: the three refusals of pass p33-1b.
    sfm.forgetStatedFeeMinimums();
    captureConsole();
    const R = stands();
    const rBundle = { ...R.mk(), erc7677QuoteBundler: undefined };
    const r = [];
    for (let i = 0; i < 3; i += 1) {
      const rq = await attempt(() => review(rBundle));
      const quote = rq instanceof Error ? null : rq;
      const err = quote ? await rejection(() => sendAa(rBundle, owner, quote)) : rq;
      r.push({ quote, err });
      describe(err, quote);
    }
    releaseConsole();
    check('p33-13c: without the route the scenario reproduces pass p33-1b: the max fee refused at 1,154,236, the priority fee refused at 4, then "preVerificationGas is not enough, required: 96090, got: 83268"; nothing sent',
      r.every((x) => x.quote !== null) && R.plain.sent.length === 0 && R.route.calls.length === 0 &&
        r[0].err?.message === 'RPC error -32602: maxFeePerGas must be at least 22003142 (current maxFeePerGas: 1154236) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)' &&
        r[1].err?.message === 'RPC error -32602: maxPriorityFeePerGas must be at least 22000000 (current maxPriorityFeePerGas: 4) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)' &&
        r[2].err?.message === 'RPC error -32500: preVerificationGas is not enough, required: 96090, got: 83268 (eth_sendUserOperation)' &&
        r[1].quote.maxFeePerGas === 44_006_284n && r[2].quote.preVerificationGas === 83_268n,
      r.map((x) => x.err?.message ?? x.quote?.maxFeePerGas).join(' | '));
    sfm.forgetStatedFeeMinimums();

    // An address that is not ZeroDev's, and a ZeroDev address that already names a provider: exactly as before.
    for (const [label, url] of [['an address that is not a ZeroDev project RPC', OTHER], ['a ZeroDev address that already names a provider', NAMED]]) {
      captureConsole();
      const S = stands();
      const b = S.mk(url);
      const sq = await attempt(() => review(b));
      const quote = sq instanceof Error ? null : sq;
      const err = quote ? await rejection(() => sendAa(b, owner, quote)) : sq;
      releaseConsole();
      describe(err, quote);
      check(`p33-13c: ${label}: no route, nothing asked of the provider route, the quote and the refusal of before (1,154,236 / 4, refused)`,
        b.erc7677QuoteBundler === undefined && S.route.calls.length === 0 && S.asked.every((u) => u === NODE_URL || u === url) &&
          quote !== null && quote.maxFeePerGas === 1_154_236n && quote.maxPriorityFeePerGas === 4n && quote.preVerificationGas === 83_268n &&
          count(S.plain, 'eth_estimateUserOperationGas') === 2 && /^RPC error -32602: maxFeePerGas must be at least 22003142/.test(err?.message ?? ''),
        `${quote?.maxFeePerGas} / ${quote?.maxPriorityFeePerGas}; ${err?.message}`);
      sfm.forgetStatedFeeMinimums();
    }

    // The learning of p33-13b still applies on top: the higher of the route's floor and a remembered figure.
    {
      const S = stands();
      const scope = aa.statedFeeMinimumScope(S.mk(), PIM);
      sfm.rememberStatedFeeMinimum(scope, 'maxFeePerGas must be at least 60000000', { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
      sfm.rememberStatedFeeMinimum(scope, 'maxPriorityFeePerGas must be at least 30000000', { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
      const above = await review(S.mk());
      sfm.forgetStatedFeeMinimums();
      sfm.rememberStatedFeeMinimum(scope, 'maxFeePerGas must be at least 20000000', { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
      const below = await review(S.mk());
      sfm.forgetStatedFeeMinimums();
      check('p33-13c: a remembered minimum above the route\'s floor raises the quote over it (2 × 60,000,000 max, 2 × 30,000,000 priority); one below it changes nothing',
        above.maxFeePerGas === 120_000_000n && above.maxPriorityFeePerGas === 60_000_000n && below.maxFeePerGas === 47_468_798n && below.maxPriorityFeePerGas === 46_200_000n,
        `${above.maxFeePerGas}/${above.maxPriorityFeePerGas}; ${below.maxFeePerGas}/${below.maxPriorityFeePerGas}`);
      // A refusal of the submission is still learnt with the route in place, and the next Review is priced over it.
      captureConsole();
      const L = stands({ plainOpts: { minimum: { maxFeePerGas: 100_000_000n } } });
      const l1 = await review(L.mk());
      const lErr = await rejection(() => sendAa(L.mk(), owner, l1));
      const l2 = await review(L.mk());
      const lSent = await rejection(() => sendAa(L.mk(), owner, l2));
      releaseConsole();
      describe(lErr, l1);
      check('p33-13c: with the route, a refusal stating a higher minimum is still learnt: the next Review is priced over it (2 × 100,000,000) and sent',
        /maxFeePerGas must be at least 100000000/.test(lErr?.message ?? '') && l2.maxFeePerGas === 200_000_000n && lSent === null && L.plain.sent.length === 1,
        `${lErr?.message}; ${l2.maxFeePerGas}; ${lSent?.message}`);
      sfm.forgetStatedFeeMinimums();
    }

    // The route does not answer the floor question: the plain address's floor, as before; the estimates stay on the route.
    for (const [label, routeOpts, http] of [
      ['an RPC error', { floorError: 'RPC error -32601: method not found' }, {}],
      ['no usable answer', { floorAnswer: { standard: { maxFeePerGas: 'soon' } } }, {}],
      ['HTTP 503', {}, { route: (m) => (m === 'pimlico_getUserOperationGasPrice' ? 503 : 0) }],
    ]) {
      captureConsole();
      const S = stands({ routeOpts, http });
      const fq = await attempt(() => review(S.mk()));
      releaseConsole();
      describe(fq instanceof Error ? fq : null);
      const quote = fq instanceof Error ? null : fq;
      check(`p33-13c: the route's floor question fails (${label}): the quote is priced over the plain address's floor as before, and its estimate still comes from the route`,
        quote !== null && quote.maxFeePerGas === 1_154_236n && quote.maxPriorityFeePerGas === 4n && quote.preVerificationGas === 113_237n &&
          count(S.route, 'eth_estimateUserOperationGas') === 1 && count(S.plain, 'eth_estimateUserOperationGas') === 0 && count(S.plain, 'pimlico_getUserOperationGasPrice') === 1,
        quote ? `${quote.maxFeePerGas} / ${quote.maxPriorityFeePerGas} / ${quote.preVerificationGas}` : fq?.message);
    }

    // A failed estimate on the route is reported as estimate failures are, and never asked again of the plain address.
    {
      const REVERT = 'RPC error -32500: AA23 reverted: p33-13c stand-in revert';
      captureConsole();
      const S1 = stands({ routeOpts: { estimateError: REVERT } });
      const e1 = await rejection(() => review(S1.mk()));
      const S2 = stands({ http: { route: (m) => (m === 'eth_estimateUserOperationGas' ? 503 : 0) } });
      const e2 = await rejection(() => review(S2.mk()));
      const S3 = stands();
      const b3 = S3.mk();
      const q3 = await review(b3);
      S3.route.terms.estimateError = REVERT;
      const e3 = await rejection(() => checkAaQuoteBeforeApproval(b3.bundler, q3));
      const S4 = stands();
      const b4 = S4.mk();
      const q4 = await review(b4);
      await checkAaQuoteBeforeApproval(b4.bundler, q4);
      S4.route.terms.estimateError = REVERT;
      const e4 = await rejection(() => sendAa(b4, owner, q4));
      releaseConsole();
      [[e1, null], [e2, null], [e3, q3], [e4, q4]].forEach(([e, q]) => describe(e, q));
      check('p33-13c: a revert in the route\'s estimate of the Review: the paymaster-refusal error with the bundler\'s text, as before; the plain address is not asked for an estimate',
        e1 instanceof tg.TokenGasPaymasterRefusalError && e1.message === 'RPC error -32500: AA23 reverted: p33-13c stand-in revert (eth_estimateUserOperationGas)' &&
          count(S1.plain, 'eth_estimateUserOperationGas') === 0 && count(S1.route, 'eth_estimateUserOperationGas') === 1,
        e1?.message);
      check('p33-13c: the route answering the estimate with HTTP 503: refused with the transport\'s words, the plain address not asked for an estimate',
        e2 instanceof tg.TokenGasPaymasterRefusalError && e2.message === 'RPC HTTP error 503 for eth_estimateUserOperationGas' && count(S2.plain, 'eth_estimateUserOperationGas') === 0,
        e2?.message);
      check('p33-13c: a revert in the route\'s estimate before the device prompt: refused there, nothing sent, the plain address not asked for an estimate',
        e3 !== null && /AA23 reverted: p33-13c stand-in revert/.test(e3.message) && S3.plain.sent.length === 0 && count(S3.plain, 'eth_estimateUserOperationGas') === 0,
        e3?.message);
      check('p33-13c: a revert in the route\'s estimate at send time: refused before signing, no final data asked, nothing sent, the plain address not asked for an estimate',
        e4 !== null && /AA23 reverted: p33-13c stand-in revert/.test(e4.message) && S4.plain.sent.length === 0 && count(S4.plain, 'pm_getPaymasterData') === 0 &&
          count(S4.plain, 'eth_estimateUserOperationGas') === 0 && count(S4.route, 'eth_estimateUserOperationGas') === 3,
        e4?.message);
    }

    // Circle's USDC fee through a ZeroDev-shaped address (Base Sepolia) sends nothing to the provider route.
    {
      const CZD = `https://rpc.zerodev.app/api/v3/${KEY}/chain/84532`;
      const cNode = tgNode({ usdc: 2_000_000n });
      const cBundler = tgBundler(cNode);
      const cAsked = [];
      const cBundle = createAaClient({
        nodeUrl: NODE_URL, bundlerUrl: CZD, factory: KERNEL_V3_3.factory, chainId: CHAIN_ID, accountIndex: 0, accountType: 'kernel-v3.3',
        transportFor: (u) => {
          cAsked.push(u);
          if (u === NODE_URL) return cNode;
          if (u === CZD) return cBundler;
          return async (method) => {
            cAsked.push(`request ${method}`);
            throw new Error('not the plain address');
          };
        },
      });
      captureConsole();
      const cq = await attempt(() => prepareAaTokenGasSend(cBundle, OWNER_0, RECIPIENT, 1n));
      const cQuote = cq instanceof Error ? null : cq;
      const cc = cQuote ? await rejection(() => checkAaQuoteBeforeApproval(cBundle.bundler, cQuote)) : cq;
      const cs = cQuote ? await rejection(() => sendAa(cBundle, owner, cQuote)) : cq;
      releaseConsole();
      [cq, cc, cs].forEach((e) => describe(e instanceof Error ? e : null, cQuote));
      check('p33-13c: Circle\'s USDC fee through a ZeroDev address: quoted, checked and sent, and the provider route was never made or asked',
        cQuote !== null && cc === null && cs === null && cBundler.sent.length === 1 && typeof cBundle.erc7677QuoteBundler === 'function' &&
          cAsked.every((u) => u === NODE_URL || u === CZD),
        `${cq?.message ?? ''} ${cc?.message ?? ''} ${cs?.message ?? ''} asked: ${cAsked.map((u) => u.replace(KEY, '<key>')).join(' ')}`);
    }

    // Only the ERC-7677 route reads the provider route (session keys, passkeys, guardians, cold signing and every other
    // path go through other functions): the names that reach it appear nowhere else in the app's source.
    {
      const { readdirSync, statSync } = await import('node:fs');
      const srcRoot = join(TG_APP_ROOT, 'src');
      const files = [];
      const walk = (dir) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else if (/\.(ts|tsx)$/.test(name)) files.push(full);
        }
      };
      walk(srcRoot);
      const NAMES = /\b(erc7677QuoteBundler|erc7677QuoteEstimateBundler|erc7677QuoteFeeFloor|erc7677EstimateTransport|zeroDevPimlicoRouteUrl)\b|zerodev-provider-route/;
      const users = files.filter((f) => NAMES.test(readFileSync(f, 'utf8'))).map((f) => f.slice(srcRoot.length + 1)).sort();
      const tgText = readFileSync(join(srcRoot, 'wallet/token-gas.ts'), 'utf8');
      // aa.ts and the modules it re-exports values from are one family of
      // modules split out of one file; their texts are read together.
      const aaText = aaFamilyTexts().join('\n');
      const aaFamily = new Set(['wallet/aa.ts', ...valueReexportSpecifiers(readFileSync(join(srcRoot, 'wallet/aa.ts'), 'utf8')).map((spec) => `wallet/${spec.slice(2)}`)]);
      const familyUsers = users.filter((f) => aaFamily.has(f));
      const otherUsers = users.filter((f) => !aaFamily.has(f));
      const body = (text, start) => {
        const from = text.indexOf(start);
        if (from < 0) return '';
        const next = text.slice(from + start.length).search(/\n(export )?(async )?function /);
        return text.slice(from, next < 0 ? undefined : from + start.length + next);
      };
      const outside = (text, name, bodies) => {
        let rest = text;
        for (const b of bodies) rest = rest.replace(b, '');
        return (rest.match(new RegExp(`\\b${name}\\(`, 'g')) ?? []).length;
      };
      const facts = body(tgText, 'async function erc7677Facts(');
      const price = body(tgText, 'async function erc7677Price(');
      const client = body(aaText, 'export function erc7677TokenGasClient(');
      check('p33-13c: the provider route is read only by aa.ts (with the modules it re-exports) and token-gas.ts (and derived in zerodev-provider-route.ts): no screen, sessions, passkeys, recovery, cold-aa or multisig code names it',
        familyUsers.length > 0 && otherUsers.join() === ['wallet/token-gas.ts', 'wallet/zerodev-provider-route.ts'].join(), users.join());
      check('p33-13c: in token-gas.ts the floor and the estimate of the route are asked only in erc7677Facts and erc7677Price; in aa.ts (with the modules it re-exports) the routed client bundler only in erc7677TokenGasClient',
        facts.includes('await erc7677QuoteFeeFloor(bundle)') && price.includes('new BundlerClient(erc7677QuoteEstimateBundler(bundle), ENTRYPOINT_V07)') &&
          outside(tgText, 'erc7677QuoteFeeFloor', [facts]) === 0 && outside(tgText, 'erc7677QuoteEstimateBundler', [price]) === 0 &&
          client.includes('bundler: erc7677EstimateTransport(bundle),') && outside(aaText, 'erc7677EstimateTransport', [client]) === 1 &&
          !/\.erc7677QuoteBundler\b/.test(tgText) && price.includes('upstream: bundle.bundler,') && client.includes('upstream: bundle.bundler,'));
    }

    // The rule that derives the route, on its own (a missing module makes these fail rather than stop the suite).
    {
      const route = await import('../src/wallet/zerodev-provider-route.ts').catch(() => null);
      const derive = (u) => (route ? route.zeroDevPimlicoRouteUrl(u) : 'no module');
      const base = 'https://rpc.zerodev.app/api/v3/K1/chain/11155111';
      check('p33-13c rule: a ZeroDev project RPC gets ?provider=PIMLICO added, the rest of its text kept',
        derive(base) === `${base}?provider=PIMLICO` && derive(`${base}/`) === `${base}/?provider=PIMLICO` &&
          derive('https://rpc.zerodev.app/api/v3/K1') === 'https://rpc.zerodev.app/api/v3/K1?provider=PIMLICO' && route?.ZERODEV_PIMLICO_PROVIDER === 'PIMLICO');
      check('p33-13c rule: other query parameters are kept, the new one added after them',
        derive(`${base}?foo=1`) === `${base}?foo=1&provider=PIMLICO` && derive(`${base}?`) === `${base}?provider=PIMLICO` &&
          derive(`${base}?foo=1&`) === `${base}?foo=1&provider=PIMLICO` && derive(`${base}?providers=x&a=b`) === `${base}?providers=x&a=b&provider=PIMLICO` &&
          derive(`${base}?x=provider`) === `${base}?x=provider&provider=PIMLICO`);
      check('p33-13c rule: an existing provider parameter in any case, empty, valueless or percent-encoded: nothing derived (the user\'s choice is kept)',
        [`${base}?provider=ALCHEMY`, `${base}?Provider=pimlico`, `${base}?PROVIDER=`, `${base}?foo=1&provider`, `${base}?%70rovider=X`, `${base}?%50ROVIDER=X`,
          `${base}?provider=PIMLICO`, `${base}?a=1&pRoViDeR=GELATO&b=2`].every((u) => derive(u) === null));
      check('p33-13c rule: a query that cannot be decoded derives nothing', derive(`${base}?%E0%A4%A=1`) === null && derive(`${base}?%=1`) === null);
      check('p33-13c rule: hosts that contain or end with the name, or another host: nothing derived',
        ['https://rpc.zerodev.app.evil.example/api/v3/K1', 'https://xrpc.zerodev.app/api/v3/K1', 'https://api.rpc.zerodev.app/api/v3/K1',
          'https://evil.example/rpc.zerodev.app/api/v3/K1', 'https://evil.example/?u=https://rpc.zerodev.app/api/v3/K1', 'https://rpc.zerodev.ap/api/v3/K1',
          'https://rpc.zerodev.app./api/v3/K1', 'https://rpc-zerodev.app/api/v3/K1', 'https://bundler.example/api/v3/K1',
          // These two are as long as the real origin up to the path, so a host test that only looks for the
          // name anywhere in the text (and then finds /api/v3/ where the real path would begin) would accept them.
          'http://xrpc.zerodev.app/api/v3/K1', 'https://evil.example.co/api/v3/K1/rpc.zerodev.app'].every((u) => derive(u) === null));
      check('p33-13c rule: other schemes: nothing derived',
        ['http://rpc.zerodev.app/api/v3/K1', 'wss://rpc.zerodev.app/api/v3/K1', 'ftp://rpc.zerodev.app/api/v3/K1', '//rpc.zerodev.app/api/v3/K1', 'rpc.zerodev.app/api/v3/K1',
          'https:/rpc.zerodev.app/api/v3/K1', 'https:rpc.zerodev.app/api/v3/K1'].every((u) => derive(u) === null));
      check('p33-13c rule: a user-info part or a port: nothing derived',
        ['https://user@rpc.zerodev.app/api/v3/K1', 'https://user:pw@rpc.zerodev.app/api/v3/K1', 'https://rpc.zerodev.app@evil.example/api/v3/K1',
          'https://rpc.zerodev.app:443/api/v3/K1', 'https://rpc.zerodev.app:8443/api/v3/K1'].every((u) => derive(u) === null));
      check('p33-13c rule: upper case in the scheme and host is the same server (derived, the text kept); in the path it is not (/API/V3/: nothing derived)',
        derive('HTTPS://RPC.ZeroDev.APP/api/v3/K1') === 'HTTPS://RPC.ZeroDev.APP/api/v3/K1?provider=PIMLICO' && derive('https://rpc.zerodev.app/API/V3/K1') === null &&
          derive('https://rpc.zerodev.app/Api/v3/K1') === null);
      check('p33-13c rule: another path, or none: nothing derived',
        ['https://rpc.zerodev.app/api/v2/K1', 'https://rpc.zerodev.app/api/v3', 'https://rpc.zerodev.app/apix/v3/K1', 'https://rpc.zerodev.app/', 'https://rpc.zerodev.app',
          'https://rpc.zerodev.app?provider=x/api/v3/', 'https://rpc.zerodev.app/x/api/v3/K1'].every((u) => derive(u) === null));
      check('p33-13c rule: a fragment, a backslash, white space, a control or a non-ASCII character, an empty or a non-string value: nothing derived',
        [`${base}#x`, `${base}?a=1#provider`, 'https://rpc.zerodev.app\\api\\v3\\K1', `${base} `, ` ${base}`, `${base}\t`, `${base}\n`, `${base}?a=b c`,
          `${base}é`, '', undefined, null, 42].every((u) => derive(u) === null));
    }

    // Nothing the checks can see holds the address or its key: errors, the screens' words for them, quotes, records,
    // announcements, the console and the bundles themselves (the route is kept as a transport, not as text).
    {
      keep([...pendingStore.map.values()]);
      keep(consoleKept);
      keep(aBundle);
      const strings = [];
      const walked = new Set();
      const walk = (v, depth) => {
        if (v === null || v === undefined || depth > 12) return;
        if (typeof v === 'string') return void strings.push(v);
        if (typeof v !== 'object' || walked.has(v) || ArrayBuffer.isView(v)) return;
        walked.add(v);
        if (v instanceof Map) for (const [k, x] of v) { walk(k, depth + 1); walk(x, depth + 1); }
        for (const k of Object.keys(v)) {
          strings.push(k);
          walk(v[k], depth + 1);
        }
        if (v instanceof Error) { walk(v.message, depth + 1); walk(v.stack, depth + 1); }
      };
      const isLeak = (s) => s.includes(KEY) || s.includes('provider=') || s.includes('rpc.zerodev.app');
      // The search itself finds a planted copy, inside an error inside an object inside an array.
      walk([{ planted: [new Error(`refused at ${ROUTE}`)] }], 0);
      const plantedFound = strings.filter(isLeak).length > 0;
      strings.length = 0;
      walk(seen, 0);
      const leaks = strings.filter(isLeak);
      check('p33-13c: no error, description, quote, pending record, announcement, console line or bundle the checks can see contains the address, the key or the route',
        plantedFound && leaks.length === 0 && strings.length > 200 && pendingStore.map.size > 0 && seen.some((x) => x?.op) && seen.some((x) => x?.sent),
        `planted ${plantedFound}; ${leaks.length} leaks; ${strings.length} strings; ${pendingStore.map.size} store keys`);
    }
    stopSent();
    stopOps();
    sfm.forgetStatedFeeMinimums();
  }
  {
    // Final data with a recipient or a preFund is refused before signing.
    for (const [label, extra] of [['recipient', { recipient: '0x' + '33'.repeat(20) }], ['preFund', { preFund: 1n }]]) {
      const node = pimNode();
      const bundler = pimBundler(node);
      const { bundle } = pimBundle({ node, bundler });
      const quote = await tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      Object.assign(bundler.terms, extra);
      const e = await rejection(() => sendAa(bundle, owner, quote));
      check(`final data with a ${label}: refused before signing, nothing sent`, e !== null && new RegExp(label).test(e.message) && bundler.sent.length === 0, e?.message);
    }
  }
  {
    // A quote whose approval was altered after review is refused.
    const { bundle, bundler } = pimBundle();
    const quote = await tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const tampered = { ...quote, calls: [engine.erc7677TokenApproveCall(SEP_USDC, PIM, quote.tokenGas.maxTokenCharge * 2n), ...quote.calls.slice(1)] };
    const e = await rejection(() => sendAa(bundle, owner, tampered));
    check('an approval larger than the displayed maximum: refused before anything is asked or signed',
      e !== null && /does not start by approving exactly/.test(e.message) && bundler.sent.length === 0 && !bundler.calls.some((c) => c.method === 'pm_getPaymasterData'), e?.message);
    const anchor = '  assertErc7677ApprovalCall(quote);\n  const transport = createErc7677TokenPaymasterTransport({';
    check('mutation anchor present', inAaFamily(anchor));
    await aaMutantChecks('M-a (the approval check)', async () => {
      const mutant = await importAaMutantTg([[anchor, '  const transport = createErc7677TokenPaymasterTransport({']]);
      const mb = pimBundle();
      const mq = await tg.prepareAaTokenGasSend(mb.bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      const mbundle = mutant.createAaClient({
        nodeUrl: NODE_URL, bundlerUrl: BUNDLER_URL, factory: KERNEL_V3_3.factory, chainId: SEP_CHAIN, accountIndex: 0, accountType: 'kernel-v3.3',
        transportFor: (url) => (url.includes('bundler') ? mb.bundler : mb.node),
      });
      await mutant.sendAa(mbundle, owner, { ...mq, calls: [engine.erc7677TokenApproveCall(SEP_USDC, PIM, mq.tokenGas.maxTokenCharge * 2n), ...mq.calls.slice(1)] }).catch(() => null);
      check('M-a caught: without the approval check a doubled approval would be sent', mb.bundler.sent.length === 1);
    });
  }
  {
    // Headroom mutation: the displayed maximum must include the 25 %.
    const tgSrc = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    const anchor = 'const maxTokenCharge = (bound * (100n + ERC7677_TOKEN_GAS_HEADROOM_PERCENT) + 99n) / 100n;';
    check('mutation anchor present (headroom)', tgSrc.includes(anchor));
    const mutant = await importMutantTg('src/wallet/token-gas.ts', tgSrc.replace(anchor, 'const maxTokenCharge = bound;'));
    const { bundle } = pimBundle();
    const mq = await mutant.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    check('M-b caught: without the headroom the displayed maximum differs from the checked figure', mq.tokenGas.maxTokenCharge !== expectedMax);
  }

  // Sentences.
  const lines = tg.tokenGasConfirmLines(q.tokenGas, { chainCaip2: SEPOLIA, nativeSymbol: 'test ETH', maxFeePerGas: q.maxFeePerGas });
  const m = fmt6(q.tokenGas.maxTokenCharge);
  check('confirm: fee sentence', lines.feeSentence ===
    `Network fee paid in USDC: up to ${m} USDC. This operation first approves Pimlico’s paymaster for exactly ${m} USDC; after your calls run, it takes the actual fee, which can be less. No ETH is needed for the fee.`, lines.feeSentence);
  check('confirm: rate set by Pimlico, not an oracle', lines.rateValue ===
    '1 test ETH = 3003.98913 USDC, set by Pimlico’s service and signed into the operation; it is not read from an on-chain oracle.', lines.rateValue);
  check('confirm: markup row and note', lines.spreadLabel === 'Paymaster markup' && lines.spreadValue === 'Included in the rate; not shown as a separate figure' &&
    lines.spreadNote === 'Pimlico says its fee is built into the exchange rate it returns, and services that resell its paymaster may add their own (ZeroDev documents a 5% premium on the rate).');
  check('confirm: grant sentence says what stays approved and who can use it', lines.grantSentence ===
    `This operation approves Pimlico’s paymaster to take up to ${m} USDC from your smart account. It takes only the actual fee; the rest of the approval (up to ${m} USDC minus the fee) stays in place afterwards. Only operations from this smart account that use this paymaster can draw on it, and the next one replaces it with a new exact approval.`, lines.grantSentence);
  check('confirm: permissioned and unstaked notes', lines.notes.length === 2 &&
    lines.notes[0] === 'Pimlico’s paymaster is a permissioned service: its server signs each operation and can decline any of them. If it declines, nothing is sent.' &&
    lines.notes[1] === 'This paymaster is not staked in the EntryPoint on Ethereum Sepolia, so some bundlers may refuse operations that use it.');
  check('confirm: labels and the estimate line', lines.paymasterLabel === 'Paymaster (Pimlico)' && same(lines.paymasterValue, PIM) &&
    lines.estimateSentence === 'Bundler gas estimate passed with Pimlico’s paymaster terms.' && lines.feeLabel === 'Network fee (paid in USDC)');
  check('confirm: the worst-case hint names the headroom and the refusal', lines.worstCaseHint.includes('plus 25% headroom in case Pimlico’s rate moves') &&
    lines.worstCaseHint.endsWith('If Pimlico’s final terms would cost more than this, nothing is signed.'), lines.worstCaseHint);
  const withEarlier = tg.tokenGasConfirmLines({ ...q.tokenGas, erc7677: { ...q.tokenGas.erc7677, allowanceBefore: 1_500_000n } }, { chainCaip2: SEPOLIA, nativeSymbol: 'test ETH', maxFeePerGas: 1n });
  check('confirm: an existing approval is named as replaced', withEarlier.grantSentence.includes(', replacing an earlier approval of 1.5 USDC.'));
  check('choice hint names the permissioned service', tg.erc7677ChoiceHint() ===
    'Pimlico’s token paymaster pays the gas and takes USDC from your smart account instead. It is a permissioned service: Pimlico sets the rate, must sign each operation, and can decline. The confirm screen shows the most it can take before you approve; ETH stays the default.');
  // Circle lines are the existing functions, unchanged.
  const { bundle: cb } = kernelBundle();
  const cq = await prepareAaTokenGasSend(cb, OWNER_0, RECIPIENT, 1n);
  const cl = tg.tokenGasConfirmLines(cq.tokenGas, { chainCaip2: BASE, nativeSymbol: 'test ETH', maxFeePerGas: cq.maxFeePerGas });
  const cmax = fmt6(cq.tokenGas.maxTokenCharge);
  check('Circle confirm lines are exactly the existing sentences',
    cl.feeSentence === tokenGasFeeSentence(cmax) && cl.grantSentence === tokenGasGrantSentence(cmax) &&
      cl.rateNote === TOKEN_GAS_FIXED_ORACLE_NOTE && cl.spreadValue === tokenGasSpreadText(cq.tokenGas.feeSpreadBips) &&
      cl.paymasterLabel === 'Paymaster (Circle)' && cl.estimateSentence === TOKEN_GAS_ESTIMATE_AFTER_APPROVAL && cl.notes.length === 0);
  check('preview footnote for the ERC-7677 quote names the approval and Pimlico', aa.aaPreviewNote(q) === aa.previewErc7677TokenGasNote('USDC', 'Pimlico') &&
    aa.aaPreviewNote(q).includes('The first call approves Pimlico’s paymaster for the most the network fee can cost'));
  check('Circle’s preview footnotes are unchanged (default paymaster name)', aa.previewTokenGasNote('USDC') ===
    'Simulated as a direct call from your smart account. The network fee is paid in USDC through Circle’s paymaster and is shown above; it is not part of this list.');

  // Errors.
  const refusal = new tg.TokenGasPaymasterRefusalError('RPC error -32500: AA50 PostOp Reverted: Insufficient balance', 'Pimlico’s token paymaster');
  check('a refusal while quoting: titled with Pimlico’s name, the bundler text verbatim',
    tg.describeTokenGasError(refusal)?.title === 'Pimlico’s token paymaster refused the operation.' && tg.describeTokenGasError(refusal).detail.startsWith('RPC error -32500: AA50 PostOp Reverted'));
  check('AA50 on an ERC-7677 quote is the paymaster’s refusal; on Circle’s it is not classified', tg.describeTokenGasError(new Error('AA50 postOp reverted'), q.tokenGas)?.title === 'Pimlico’s token paymaster refused the operation.' &&
    tg.describeTokenGasError(new Error('AA50 postOp reverted')) === null);
  check('Circle’s AA33 wording is unchanged', tg.describeTokenGasError(new Error('AA33 reverted'))?.title === TOKEN_GAS_REFUSED_TITLE);
  check('an unavailable error carrying Pimlico’s name gets its title', tg.describeTokenGasError(new TokenGasUnavailableError('x', 'Pimlico’s token paymaster'))?.title === 'Pimlico’s token paymaster cannot be used right now.' &&
    tg.describeTokenGasError(new TokenGasUnavailableError('x'))?.title === TOKEN_GAS_UNAVAILABLE_TITLE);

  // Receipt: Pimlico's UserOperationSponsored, encoded with ethers.
  const PIM_TOPIC = ethers.id('UserOperationSponsored(bytes32,address,uint8,address,uint256,uint256)');
  const pimLog = {
    address: PIM.toLowerCase(),
    topics: [PIM_TOPIC, USEROP_HASH, pad32(KERNEL_ACCOUNT_0)],
    data: abi.encode(['uint8', 'address', 'uint256', 'uint256'], [1, SEP_USDC, 760_363n, RATE]),
  };
  const charge = tokenGasChargeFromReceipt({ logs: [pimLog] }, { userOpHash: USEROP_HASH, paymaster: PIM, token: SEP_USDC, sender: KERNEL_ACCOUNT_0 });
  check('receipt: the charge is Pimlico’s tokenAmountPaid for exactly this operation (the live run’s 760363)', charge?.actualTokenNeeded === 760_363n && charge.nativeTokenPrice === RATE);
  check('receipt: another userOpHash, sender or a verifying-mode event → null', tokenGasChargeFromReceipt({ logs: [pimLog] }, { userOpHash: '0x' + '00'.repeat(32), paymaster: PIM, token: SEP_USDC, sender: KERNEL_ACCOUNT_0 }) === null &&
    tokenGasChargeFromReceipt({ logs: [{ ...pimLog, data: abi.encode(['uint8', 'address', 'uint256', 'uint256'], [0, ethers.ZeroAddress, 0n, 0n]) }] }, { userOpHash: USEROP_HASH, paymaster: PIM, token: SEP_USDC, sender: KERNEL_ACCOUNT_0 }) === null);
  check('success line for either source', tg.tokenGasChargedLine(q.tokenGas, 760_363n) ===
    `Network fee charged: 0.760363 USDC. The approval allowed up to ${m} USDC; what was not charged stays approved for Pimlico’s paymaster until a later operation through it replaces the approval.` &&
    tg.tokenGasChargedLine(q.tokenGas, null) === 'The receipt did not include Pimlico’s fee event, so the USDC charge could not be read from it.' &&
    tg.tokenGasChargedLine(cq.tokenGas, 5_776n) === tokenGasChargedSentence('0.005776', cmax));
  // Arbitrum Sepolia (phase 14 item 3): Circle's paymaster, checked on-chain there.
  const ARB = 'eip155:421614';
  check('Arbitrum Sepolia: Circle’s v0.7 paymaster with Circle’s Arbitrum Sepolia USDC (Circle docs + token() on-chain)',
    tokenGasPaymasterFor(ARB)?.paymaster === '0x31BE08D380A21fc740883c0BC434FcFc88740b58' &&
      tokenGasPaymasterFor(ARB)?.token === '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d' &&
      tg.tokenGasSourceFor(ARB, { acceptsErc7677: true })?.kind === 'circle');
  check('Arbitrum Sepolia: offered (Circle source) for a Kernel account without any screen opt-in',
    tg.tokenGasOffer({ chainCaip2: ARB, config: configFor(ARB), owner: OWNER_0, passkeySigner: false }).kind === 'available' &&
      tg.tokenGasOffer({ chainCaip2: ARB, config: configFor(ARB), owner: OWNER_0, passkeySigner: false }).source.kind === 'circle');
  check('Arbitrum Sepolia: the fixed-oracle note names it; Base’s note is unchanged',
    tokenGasOracleNote(ARB) === 'On Arbitrum Sepolia the paymaster’s test oracle returns a fixed price; it is not a market rate.' &&
      tokenGasOracleNote(BASE) === TOKEN_GAS_FIXED_ORACLE_NOTE && tokenGasOracleNote(SEPOLIA) === null);
  check('the Circle networks come from the profiles: Base Sepolia and Arbitrum Sepolia', tg.tokenGasNetworkLabels().join() === 'Base Sepolia,Arbitrum Sepolia');
  check('token sends on Arbitrum Sepolia mention the USDC choice', tokenSendFeeSentence(ARB) ===
    'The network fee for a token send is normally paid in test ETH, not in the token. On Arbitrum Sepolia, a smart-account send can pay it in USDC instead when the Send screen offers that choice.');
  check('the not-on-network sentence lists the Circle networks from the profiles', tokenGasNotOnNetworkSentence(MAINNET).startsWith(
    `Paying the network fee in USDC is offered only on ${tg.tokenGasNetworkLabels().join(' and ')}, where Circle’s token paymaster`));

  // -------------------------------------------------------------------------
  // SendScreen wiring for both sources (phase 14 integration slice). The
  // screen cannot run in Node, so its wiring is checked at the source level
  // by sendScreenWiringProblems(); each mutation below must be caught. The
  // Circle strings are pinned byte for byte by re-rendering them the way the
  // screen did before this change (the old expressions, copied verbatim).
  // -------------------------------------------------------------------------
  console.log('check-token-gas: SendScreen wiring for both USDC-fee sources');
  const { formatUnits: fmtUnits } = await import('../src/wallet/balances.ts');
  const ex = (v, d) => fmtUnits(v, d, d);
  const sendPath = new URL('../src/screens/SendScreen.tsx', import.meta.url);
  const sendNow = readFileSync(sendPath, 'utf8');
  // What the USDC-fee confirm and success views show (the fee, the worst
  // case, the grant in a warning box, the notes, the charge, the risk card and
  // the spending notice) is asked of the Send screen's parts as structure
  // (screen-parts.mjs), so it holds when the screen is split up. The rest of
  // the wiring (how the offer and its check are keyed) stays a text pin.
  function sendScreenSafetyProblems(q) {
    const problems = [];
    const need = (what, ok) => { if (!ok) problems.push(what); };
    const parts = screenParts(q, 'Send');
    need('confirm lines built once from the quote and the active profile',
      callSites(q, parts, 'tokenGasConfirmLines').map((c) => c.args.join(', ')).join(' | ') ===
        'quote.tokenGas, { chainCaip2: evmChain.caip2, nativeSymbol: evmChain.displaySymbol, maxFeePerGas: quote.maxFeePerGas, }');
    const rendered = tgLinesRendered(q);
    for (const field of ['feeLabel', 'feeValue', 'feeSentence', 'worstCaseHint', 'rateValue', 'rateNote', 'spreadLabel', 'spreadValue', 'spreadNote', 'paymasterLabel', 'paymasterValue', 'balanceLabel', 'balanceValue', 'grantSentence', 'estimateSentence', 'throughPhrase']) {
      need(`renders tgLines.${field}`, rendered.has(field));
    }
    need('grant sentence in the warning box', elementsIn(q, parts, 'WarningBox').some((e) => e.childText === '{tgLines.grantSentence}'));
    need('every extra note rendered', callSites(q, parts, 'tgLines.notes.map').length === 1);
    const text = partsText(q, parts);
    need('no Circle-only sentence left on the confirm or success screens',
      !['tokenGasFeeSentence(', 'tokenGasGrantSentence(', 'tokenGasRateSentence(', 'tokenGasSpreadText(', 'tokenGasOracleNote(', 'tokenGasWorstCaseHint(',
        'label="Paymaster (Circle)"', 'TOKEN_GAS_ESTIMATE_AFTER_APPROVAL', 'TOKEN_GAS_NO_CHARGE_EVENT', 'tokenGasChargedSentence(', 'TOKEN_GAS_SPREAD_NOTE',
        "'Circle\\u2019s paymaster (see below).'"].some((x) => text.includes(x)));
    need('success line from the source', callSites(q, parts, 'tokenGasChargedLine').some((c) => c.args.join(', ') === 'quote.tokenGas, aaResult.tokenGasCharge' && inJsx(c.node)));
    need('risk card and spending-policy hook unchanged',
      elementsIn(q, parts, 'RiskWarnings').some((e) => e.text('url') === 'confirmUrl' && e.text('wallet') === 'quote.sender' &&
        e.spreads.includes('aaRiskWarningTarget(quote)') && e.text('transfersSubmittedByOthers') === 'true') &&
        elementsIn(q, parts, 'SpendingPolicyNotice').some((e) => e.text('owner') === 'quotedFrom' && e.text('quote') === 'quote' && e.text('from') === 'quotedFrom'));
    return problems;
  }
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  function sendScreenWiringProblems(src) {
    const problems = [];
    const need = (what, ok) => { if (!ok) problems.push(what); };
    need('the ERC-7677 estimate line is the source’s pass sentence in the success style',
      src.includes("{tgLines && quote.tokenGas?.source === 'erc7677' ? (") && src.includes('<Text style={[styles.simulationOk, { color: theme.success }]}>{tgLines.estimateSentence}</Text>'));
    need('every other smart-account quote keeps “Bundler gas estimate passed”', src.includes('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).'));
    need('acceptsErc7677: true on the check key, the check, the offer, both Max calls and both quotes (7)',
      (src.match(/acceptsErc7677: true/g) ?? []).length === 7);
    need('the check key names the source and the saved bundler',
      src.includes("tokenGasSourceFor(evmChain.caip2, { acceptsErc7677: true })\n      ? `${evmChain.caip2}|${aaNodeUrl}|${aaBundlerUrl ?? ''}`"));
    need('the check asks the saved bundler and re-runs when it changes',
      src.includes('checkTokenGasPaymaster(aaNodeUrl, evmChain.caip2, { acceptsErc7677: true, bundlerUrl: aaBundlerUrl })') &&
        src.includes('}, [tokenGasCheckKey, aaNodeUrl, evmChain.caip2, aaBundlerUrl]);'));
    need('switch box: the ERC-7677 checking sentence and hint, Circle’s unchanged',
      src.includes("tokenGasOfferNow.source.kind === 'erc7677'\n                ? erc7677CheckingSentence(tokenGasOfferNow.source.vendor)\n                : 'Checking Circle\\u2019s token paymaster on-chain before offering to pay the network fee in USDC\\u2026'") &&
        src.includes("? erc7677ChoiceHint(tokenGasOfferNow.source.vendor)\n                  : TOKEN_GAS_CHOICE_HINT}"));
    need('the circle-only lookup is gone', !src.includes('tokenGasPaymasterFor('));
    need('the preview footnote unchanged', src.includes('note={aaPreviewNote(quote)}'));
    return problems;
  }
  const safety = sendScreenSafetyProblems(appSource);
  check('SendScreen shows the USDC fee, its worst case, the grant, the notes, the charge, the risk card and the spending notice (structure)', safety.length === 0, safety.join('; '));
  const wiring = sendScreenWiringProblems(sendNow);
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen wires both USDC-fee sources (source-level pins)', wiring.length === 0, wiring.join('; '));
  const wiringMutants = [
    ['M-w1 the offer without acceptsErc7677', 'passkeySigner: passkeyActive,\n        acceptsErc7677: true,\n      })', 'passkeySigner: passkeyActive,\n      })'],
    ['M-w4 the check key without the bundler', "|${aaNodeUrl}|${aaBundlerUrl ?? ''}`", '|${aaNodeUrl}`'],
    ['M-w6 the check without the saved bundler', ', { acceptsErc7677: true, bundlerUrl: aaBundlerUrl })', ')'],
  ];
  for (const [name, from, to] of wiringMutants) {
    // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    check(`wiring: mutation anchor present (${name})`, sendNow.includes(from));
    // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    check(`wiring: ${name}: caught`, sendScreenWiringProblems(sendNow.replace(from, to)).length > 0);
  }
  // Each mutant is derived from what the safety rule locates, so it follows the screen through a rewrite.
  const sendParts = (q) => screenParts(q, 'Send');
  const safetyMutants = [
    ['M-w2 the grant row emptied', {
      node: (q) => elementsIn(q, sendParts(q), 'WarningBox').filter((e) => e.childText === '{tgLines.grantSentence}').map((e) => e.element),
      to: (text) => text.replace('tgLines.grantSentence', 'tgLines.feeSentence'), what: 'the WarningBox with the grant sentence',
    }],
    ['M-w3 the success line back to Circle’s constant', {
      node: (q) => callSites(q, sendParts(q), 'tokenGasChargedLine').filter((c) => c.args.join(', ') === 'quote.tokenGas, aaResult.tokenGasCharge').map((c) => c.node),
      to: 'TOKEN_GAS_NO_CHARGE_EVENT', what: 'the success line tokenGasChargedLine(quote.tokenGas, aaResult.tokenGasCharge)',
    }],
    ['M-w5 the notes dropped', { node: (q) => callSites(q, sendParts(q), 'tgLines.notes.map').map((c) => c.node.expression.expression), to: '[]', what: 'tgLines.notes.map' }],
    ['M-w7 the risk card removed', {
      node: (q) => elementsIn(q, sendParts(q), 'RiskWarnings').filter((e) => e.text('wallet') === 'quote.sender' && e.text('url') === 'confirmUrl').map((e) => e.element),
      to: removed, what: "the smart-account confirm's RiskWarnings",
    }],
  ];
  for (const [name, edit] of safetyMutants) {
    const built = mutantTree(appSource, [edit]);
    check(`mutation anchor present (${name})`, Boolean(built.tree), built.reason ?? '');
    check(`${name}: caught`, ...mutantCaught(appSource, [edit], (t) => sendScreenSafetyProblems(t).length > 0));
  }

  // Circle: every string the confirm, the switch box and the success screen
  // render is byte-identical to the earlier screen (the old expressions,
  // copied verbatim from SendScreen.tsx at 1823d8c).
  // (The fake node serves Base Sepolia; the only per-chain line, the oracle
  // note, is pinned for Arbitrum Sepolia above.)
  {
    const chain = BASE;
    const cqq = await prepareAaTokenGasSend(kernelBundle().bundle, OWNER_0, RECIPIENT, 1n);
    const t = cqq.tokenGas;
    const nat = 'test ETH';
    const L = tg.tokenGasConfirmLines(t, { chainCaip2: chain, nativeSymbol: nat, maxFeePerGas: cqq.maxFeePerGas });
    const old = [
      `Network fee (paid in ${t.symbol})`,
      `up to ${ex(t.maxTokenCharge, t.decimals)} ${t.symbol}`,
      tokenGasFeeSentence(ex(t.maxTokenCharge, t.decimals), t.symbol),
      tg.tokenGasWorstCaseHint(t, cqq.maxFeePerGas),
      tokenGasRateSentence(t.nativeTokenPrice, t.decimals, nat, t.symbol),
      tokenGasOracleNote(chain),
      'Paymaster fee spread',
      tokenGasSpreadText(t.feeSpreadBips),
      EN_TABLE['tokenGas.circle.spreadNote'],
      'Paymaster (Circle)',
      t.paymaster,
      `Smart account ${t.symbol} balance`,
      `${ex(t.tokenBalance, t.decimals)} ${t.symbol}`,
      tokenGasGrantSentence(ex(t.maxTokenCharge, t.decimals), t.symbol),
      TOKEN_GAS_ESTIMATE_AFTER_APPROVAL,
      `One transfer call executed by the smart account: it sends its own USDC, so no approval is needed. The network fee is paid in ${t.symbol} through ` + 'Circle’s paymaster (see below).',
      tg.TOKEN_GAS_NO_CHARGE_EVENT,
      tokenGasChargedSentence(ex(5_776n, t.decimals), ex(t.maxTokenCharge, t.decimals), t.symbol),
    ];
    const now = [
      L.feeLabel, L.feeValue, L.feeSentence, L.worstCaseHint, L.rateValue, L.rateNote, L.spreadLabel, L.spreadValue, L.spreadNote,
      L.paymasterLabel, L.paymasterValue, L.balanceLabel, L.balanceValue, L.grantSentence, L.estimateSentence,
      `One transfer call executed by the smart account: it sends its own USDC, so no approval is needed. The network fee is paid in ${t.symbol} through ` + `${L.throughPhrase} (see below).`,
      tg.tokenGasChargedLine(t, null),
      tg.tokenGasChargedLine(t, 5_776n),
    ];
    const diff = old.map((o, i) => (o === now[i] ? null : i)).filter((i) => i !== null);
    check(`Circle on ${chain}: all 18 rendered strings byte-identical to the earlier screen, no extra notes`, diff.length === 0 && L.notes.length === 0, diff.join());
  }
  check('Circle’s choice hint and checking sentence are unchanged',
    tg.TOKEN_GAS_CHOICE_HINT === 'Circle’s token paymaster pays the gas and takes USDC from your smart account instead. The confirm screen shows the most it can take before you approve; ETH stays the default.' &&
      'Checking Circle’s token paymaster on-chain before offering to pay the network fee in USDC…' === 'Checking Circle’s token paymaster on-chain before offering to pay the network fee in USDC…');

  // ERC-7677 on Ethereum Sepolia: what the wired screen now shows.
  {
    const { bundle } = pimBundle();
    const pq = await tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const L = tg.tokenGasConfirmLines(pq.tokenGas, { chainCaip2: SEPOLIA, nativeSymbol: 'test ETH', maxFeePerGas: pq.maxFeePerGas });
    check('ERC-7677 on the wired screen: the grant row says the remainder of the approval stays in place',
      L.grantSentence.includes('the rest of the approval (up to ') && L.grantSentence.includes('stays in place afterwards'));
    check('ERC-7677 on the wired screen: the estimate line is the source’s pass sentence',
      L.estimateSentence === 'Bundler gas estimate passed with Pimlico’s paymaster terms.' && pq.tokenGas.source === 'erc7677');
    check('ERC-7677 on the wired screen: the token-send hint names Pimlico’s paymaster',
      `${L.throughPhrase} (see below).` === 'Pimlico’s paymaster (see below).');
    check('ERC-7677 on the wired screen: the checking sentence names the bundler',
      tg.erc7677CheckingSentence('Pimlico') === 'Checking Pimlico’s token paymaster on-chain and asking the configured bundler for its terms before offering to pay the network fee in USDC…');
    check('the offer the screen requests on Sepolia is the ERC-7677 source; without the opt-in it is not offered',
      tg.tokenGasOffer({ chainCaip2: SEPOLIA, config: configFor(SEPOLIA), owner: OWNER_0, passkeySigner: false, acceptsErc7677: true }).kind === 'available' &&
        tg.tokenGasOffer({ chainCaip2: SEPOLIA, config: configFor(SEPOLIA), owner: OWNER_0, passkeySigner: false }).kind === 'unavailable');
  }

  // -------------------------------------------------------------------------
  // Impossible (zero) gas estimates on the USDC-fee paths: ZeroDev's Arbitrum
  // Sepolia endpoint answered verificationGasLimit and
  // paymasterVerificationGasLimit 0x0 in bursts on 2026-10-09.
  // -------------------------------------------------------------------------
  console.log('check-token-gas: impossible (zero) gas estimates are refused, never signed');
  {
    const NO_WAIT = { attempts: 3, delayMs: 0 };
    const PIM_ZERO = {
      callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0xd71e',
      paymasterVerificationGasLimit: '0x0', paymasterPostOpGasLimit: '0xb98f',
    };
    // ERC-7677 quote (estimated before the device check): always zero.
    const zb = pimBundler(pimNode(), { estimate: PIM_ZERO });
    const { bundle: zBundle } = pimBundle({ bundler: zb, estimateRetries: NO_WAIT });
    const ze = await rejection(() => tg.prepareAaTokenGasSend(zBundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('ERC-7677 quote, zero on every attempt: the engine’s ImpossibleGasEstimateError, not a paymaster refusal; 3 asks, nothing sent',
      isImpossibleGasEstimateError(ze) && !(ze instanceof tg.TokenGasPaymasterRefusalError) && zb.estimated.length === 3 && zb.sent.length === 0, ze?.message);
    check('…both zero fields named', /verificationGasLimit is 0/.test(ze?.message ?? '') && /paymasterVerificationGasLimit is 0/.test(ze?.message ?? ''));
    check('…describeTokenGasError leaves it to describeAaError, which gives the impossible-estimate title',
      tg.describeTokenGasError(ze, { decimals: 6, symbol: 'USDC', source: 'erc7677' }) === null &&
        describeAaError(ze, { accountType: 'kernel-v3.3', deployed: false })?.title === AA_IMPOSSIBLE_ESTIMATE_TITLE);
    // ERC-7677 quote: zero once, then real → the same quote as a clean answer.
    const cleanQ = await tg.prepareAaTokenGasSend(pimBundle({ estimateRetries: NO_WAIT }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    const inner = pimBundler(pimNode());
    let asked = 0;
    const onceZero = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas' && asked++ === 0) {
        await inner(method, params);
        return PIM_ZERO;
      }
      return inner(method, params);
    };
    const flakyQ = await tg.prepareAaTokenGasSend(pimBundle({ bundler: onceZero, estimateRetries: NO_WAIT }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
    check('ERC-7677 quote, zero once then real: asked twice, the same worst case as a clean answer',
      asked === 2 && flakyQ.tokenGas.maxTokenCharge === cleanQ.tokenGas.maxTokenCharge && flakyQ.tokenGas.paymasterVerificationGasLimit === cleanQ.tokenGas.paymasterVerificationGasLimit);

    // Circle (no estimate at quote time; the stub permit needs the owner's
    // signature, so estimation runs after the device check, inside sendAa).
    const CIRCLE_ZERO = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0xea60', paymasterVerificationGasLimit: '0x0' };
    const cNode = tgNode({ usdc: 2_000_000n, eth: 0n });
    const cBundler = tgBundler(cNode, { estimate: CIRCLE_ZERO });
    const { bundle: cBundle } = kernelBundle({ node: cNode, bundler: cBundler, estimateRetries: NO_WAIT });
    const cQuote = await prepareAaTokenGasSend(cBundle, OWNER_0, RECIPIENT, 0n);
    const ce = await rejection(() => sendAa(cBundle, owner, cQuote));
    const nonceReads = cNode.calls.filter((c) => c.method === 'eth_call' && same(c.params[0].to, USDC) && c.params[0].data.startsWith(sel('nonces(address)'))).length;
    check('Circle send, zero on every attempt: refused before the final permit and the operation are signed; nothing submitted',
      isImpossibleGasEstimateError(ce) && cBundler.estimated.length === 3 && cBundler.sent.length === 0 && nonceReads === 2,
      `${ce?.message} estimated=${cBundler.estimated.length} sent=${cBundler.sent.length} nonceReads=${nonceReads}`);
    check('…the screens’ wording: describeTokenGasError → null, describeAaError → the impossible-estimate title',
      tg.describeTokenGasError(ce, cQuote.tokenGas) === null && describeAaError(ce, { accountType: 'kernel-v3.3', deployed: false })?.title === AA_IMPOSSIBLE_ESTIMATE_TITLE);
    // Circle: zero once at send time, then real → sent once.
    const rNode = tgNode({ usdc: 2_000_000n, eth: 0n });
    const rInner = tgBundler(rNode);
    let rAsked = 0;
    const rBundler = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas' && rAsked++ === 0) {
        await rInner(method, params);
        return CIRCLE_ZERO;
      }
      return rInner(method, params);
    };
    const { bundle: rBundle } = kernelBundle({ node: rNode, bundler: rBundler, estimateRetries: NO_WAIT });
    const rQuote = await prepareAaTokenGasSend(rBundle, OWNER_0, RECIPIENT, 0n);
    const rResult = await sendAa(rBundle, owner, rQuote).then((x) => x, (e) => e);
    check('Circle send, zero once then real: asked again and sent once, the final permit ≤ the displayed worst case',
      rResult?.userOpHash === USEROP_HASH && rAsked === 2 && rInner.sent.length === 1 &&
        BigInt(rInner.sent[0].paymasterVerificationGasLimit) > 0n && permitOf(rInner.sent[0]).amount <= rQuote.tokenGas.maxTokenCharge,
      rResult?.message);

    // Mutation checks.
    const tgSource = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
    const passThrough = 'if (isPrefundError(raw) || isImpossibleGasEstimateError(e)) throw e;';
    if (!tgSource.includes(passThrough)) throw new Error('mutation anchor not found (token-gas pass-through)');
    const mTg = await importMutantTg('src/wallet/token-gas.ts', tgSource.replace(passThrough, 'if (isPrefundError(raw)) throw e;'));
    const mb = pimBundler(pimNode(), { estimate: PIM_ZERO });
    const me = await rejection(() => mTg.prepareAaTokenGasSend(pimBundle({ bundler: mb, estimateRetries: NO_WAIT }).bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true }));
    check('M-T1 caught: without the pass-through the zero estimate is mislabelled as the paymaster’s refusal (the check above would fail)',
      !isImpossibleGasEstimateError(me) && me instanceof mTg.TokenGasPaymasterRefusalError);
    // The fallback reads aaEstimateRetriesFor since pass p26-emu2 finding 1 (the anchor follows; the mutant is unchanged).
    const circleRetries = '    gasPaddingPct: { ...TOKEN_GAS_PADDING_PCT },\n    estimateRetries: bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),\n  });';
    check('mutation anchor present (token-gas client retries)', inAaFamily(circleRetries));
    await aaMutantChecks('M-T2 (the token-gas client retries)', async () => {
      const mAa = await importAaMutantTg([[circleRetries, '    gasPaddingPct: { ...TOKEN_GAS_PADDING_PCT },\n    estimateRetries: { attempts: 1, delayMs: 0 },\n  });']]);
      const m2Node = tgNode({ usdc: 2_000_000n, eth: 0n });
      const m2Inner = tgBundler(m2Node);
      let m2Asked = 0;
      const m2Bundler = async (method, params) => {
        if (method === 'eth_estimateUserOperationGas' && m2Asked++ === 0) {
          await m2Inner(method, params);
          return CIRCLE_ZERO;
        }
        return m2Inner(method, params);
      };
      const { bundle: m2Bundle } = kernelBundle({ node: m2Node, bundler: m2Bundler, estimateRetries: NO_WAIT, create: mAa.createAaClient });
      const m2Quote = await prepareAaTokenGasSend(m2Bundle, OWNER_0, RECIPIENT, 0n);
      const m2 = await mAa.sendAa(m2Bundle, owner, m2Quote).then((x) => x, (e) => e);
      check('M-T2 caught: a Circle client that ignores the bundle’s retry policy refuses instead of asking again (the recovery check above would fail)',
        isImpossibleGasEstimateError(m2) && m2Inner.sent.length === 0);
    });

    // Phase 28 item 1: the pre-prompt estimate (aa.ts checkAaQuoteBeforeApproval, before the device prompt).
    // ERC-7677: asked through the very client sendAa uses (erc7677TokenGasClient: the paymaster's STUB data, the
    // quote's calls with the exact approval first, its fees), signing nothing; nothing is kept for the stand-in
    // (a paymaster takes part). Circle: none — its stub carries a permit signed by the owner key.
    {
      const pb = pimBundler(pimNode());
      const { bundle: pBundle } = pimBundle({ bundler: pb, estimateRetries: NO_WAIT });
      const q = await tg.prepareAaTokenGasSend(pBundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      check('phase 28 item 1: the ERC-7677 USDC-fee quote carries a pre-prompt estimate', aaQuoteHasPrePromptEstimate(q) === true);
      const stubsBefore = pb.calls.filter((c) => c.method === 'pm_getPaymasterStubData').length;
      const finalsBefore = pb.calls.filter((c) => c.method === 'pm_getPaymasterData').length;
      const estBefore = pb.estimated.length;
      await checkAaQuoteBeforeApproval(pBundle.bundler, q);
      const op = pb.estimated[pb.estimated.length - 1];
      const first = decodeKernelExecute(op.callData).calls[0];
      const approveIface = new ethers.Interface(['function approve(address,uint256)']);
      const [spender, amount] = approveIface.decodeFunctionData('approve', first.data);
      check('phase 28 item 1: the check asks for the paymaster\'s stub data and ONE estimate of the operation sendAa will estimate (the exact approval of the displayed maximum first, the quote\'s fees), and never for the final data',
        pb.estimated.length === estBefore + 1 &&
          pb.calls.filter((c) => c.method === 'pm_getPaymasterStubData').length === stubsBefore + 1 &&
          pb.calls.filter((c) => c.method === 'pm_getPaymasterData').length === finalsBefore &&
          same(first.to, SEP_USDC) && same(spender, PIM) && amount === q.tokenGas.maxTokenCharge &&
          BigInt(op.maxFeePerGas) === q.maxFeePerGas && BigInt(op.maxPriorityFeePerGas) === q.maxPriorityFeePerGas && same(op.paymaster, PIM));
      check('phase 28 item 1: …nothing sent and nothing kept for the send-time stand-in (a paymaster takes part)',
        pb.sent.length === 0 && aaPreCheckedEstimateFor(q) === undefined);
      // A zero burst at the check: refused there, before any prompt.
      const zeroAt = await rejection(async () => {
        const zb2 = pimBundler(pimNode(), { estimate: PIM_ZERO });
        const pass = pimBundler(pimNode());
        let zero = false;
        const switching = async (method, params) => (zero && method === 'eth_estimateUserOperationGas' ? zb2(method, params) : pass(method, params));
        const { bundle: sBundle } = pimBundle({ bundler: switching, estimateRetries: NO_WAIT });
        const sq = await tg.prepareAaTokenGasSend(sBundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
        zero = true;
        try {
          await checkAaQuoteBeforeApproval(sBundle.bundler, sq);
        } finally {
          if (pass.sent.length + zb2.sent.length !== 0) throw new Error('sent');
        }
      });
      check('phase 28 item 1: a zero burst at the ERC-7677 check → the engine\'s ImpossibleGasEstimateError before the device prompt, nothing sent',
        isImpossibleGasEstimateError(zeroAt), zeroAt?.message);
      // Circle: no estimate before the prompt, and no permit (no USDC nonce read) at the check.
      const cbNode = tgNode({ usdc: 2_000_000n, eth: 0n });
      const cbBundler = tgBundler(cbNode);
      const { bundle: cbBundle } = kernelBundle({ node: cbNode, bundler: cbBundler, estimateRetries: NO_WAIT });
      const cq = await prepareAaTokenGasSend(cbBundle, OWNER_0, RECIPIENT, 0n);
      const cEst = cbBundler.estimated.length;
      const nonceReadsOf = () => cbNode.calls.filter((c) => c.method === 'eth_call' && same(c.params[0].to, USDC) && c.params[0].data.startsWith(sel('nonces(address)'))).length;
      const cNonces = nonceReadsOf();
      await checkAaQuoteBeforeApproval(cbBundle.bundler, cq);
      check('phase 28 item 1: a Circle quote has NO pre-prompt estimate (its stub needs the owner\'s permit): the check asks no estimate and builds no permit',
        aaQuoteHasPrePromptEstimate(cq) === false && cbBundler.estimated.length === cEst && nonceReadsOf() === cNonces);
      // M-T3: the ERC-7677 registration removed (the quote assembled as before this slice).
      const regAnchor = '  return registerErc7677PrePromptEstimate(\n    bundle,\n    ownerAddress,\n    assembleQuote(';
      if (!tgSource.includes(regAnchor)) throw new Error('mutation anchor not found (the ERC-7677 pre-prompt registration)');
      const mTg3 = await importMutantTg('src/wallet/token-gas.ts', tgSource.replace(regAnchor, '  return ((_b, _o, q) => q)(\n    bundle,\n    ownerAddress,\n    assembleQuote('));
      const zb3 = pimBundler(pimNode(), { estimate: PIM_ZERO });
      const pass3 = pimBundler(pimNode());
      let zero3 = false;
      const switching3 = async (method, params) => (zero3 && method === 'eth_estimateUserOperationGas' ? zb3(method, params) : pass3(method, params));
      const { bundle: m3Bundle } = pimBundle({ bundler: switching3, estimateRetries: NO_WAIT });
      const m3q = await mTg3.prepareAaTokenGasSend(m3Bundle, OWNER_0, RECIPIENT, 0n, { acceptsErc7677: true });
      zero3 = true;
      const m3e = await rejection(() => checkAaQuoteBeforeApproval(m3Bundle.bundler, m3q));
      check('M-T3 caught: without the ERC-7677 registration a zero burst passes the pre-prompt check to the device prompt (the check above would fail)',
        m3e === null && aaQuoteHasPrePromptEstimate(m3q) === false);
    }
  }

  // Slice p33-15b: "Send again" on the ERC-7677 route.
  {
    // Recorded on the f66a560 source with P15_RECORD=1 (the same fakes, the same calls).
    const P15_ERC7677_AT_F66A560 = {
      "ERC-7677, ETH": {
        reqs: "node:eth_chainId,node:eth_call:0x48aac392,node:eth_getBalance,node:eth_getCode,node:eth_call:0x70a08231,node:eth_getCode,node:eth_call:0x35567e1a,node:eth_getCode,node:eth_call:0x35567e1a,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:pm_getPaymasterStubData,bundler:eth_estimateUserOperationGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:pm_getPaymasterStubData,bundler:eth_estimateUserOperationGas,bundler:pm_getPaymasterData,bundler:eth_sendUserOperation",
        json: "{\"quote\":{\"kind\":\"aa\",\"calls\":[{\"to\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"value\":\"0n\",\"data\":\"0x095ea7b3000000000000000000000000777777777777aec03fd955926dbf81597e66834c00000000000000000000000000000000000000000000000000000000002b19d2\"},{\"to\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"value\":\"1n\",\"data\":\"0x\"}],\"to\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"amount\":\"1n\",\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"senderBalance\":\"10000000000000000n\",\"deployed\":true,\"callGasLimit\":\"65234n\",\"verificationGasLimit\":\"100373n\",\"preVerificationGas\":\"57823n\",\"maxFeePerGas\":\"2001000000n\",\"maxPriorityFeePerGas\":\"1000000n\",\"fee\":\"0n\",\"total\":\"1n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\",\"tokenGas\":{\"paymaster\":\"0x777777777777AeC03fd955926DbF81597e66834C\",\"token\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"symbol\":\"USDC\",\"decimals\":6,\"maxTokenCharge\":\"2824658n\",\"requiredPrefundWei\":\"687385521000000n\",\"worstCaseWei\":\"752241933000000n\",\"nativeTokenPrice\":\"3003989130n\",\"feeSpreadBips\":\"0n\",\"additionalGasCharge\":\"18990n\",\"oracle\":\"\",\"tokenBalance\":\"5000000n\",\"estimationGasCeiling\":\"223430n\",\"paymasterVerificationGasLimit\":\"51101n\",\"paymasterPostOpGasLimit\":\"68990n\",\"source\":\"erc7677\",\"erc7677\":{\"vendor\":\"Pimlico\",\"boundAtQuote\":\"2259726n\",\"headroomPercent\":\"25n\",\"postOpGas\":\"18990n\",\"constantFee\":\"0n\",\"treasury\":\"0xD8Baa107006C93a030d1455A2eF43261b384F21c\",\"staked\":false,\"allowanceBefore\":\"0n\"}}},\"sent\":[{\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"nonce\":\"0x0\",\"callData\":\"0xe9ae5c530100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001e000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001200000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c7238000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000044095ea7b3000000000000000000000000777777777777aec03fd955926dbf81597e66834c00000000000000000000000000000000000000000000000000000000002b19d200000000000000000000000000000000000000000000000000000000000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000000\",\"callGasLimit\":\"0xfed2\",\"verificationGasLimit\":\"0x18815\",\"preVerificationGas\":\"0xe1df\",\"maxFeePerGas\":\"0x7744d640\",\"maxPriorityFeePerGas\":\"0xf4240\",\"paymaster\":\"0x777777777777AeC03fd955926DbF81597e66834C\",\"paymasterVerificationGasLimit\":\"0xc79d\",\"paymasterPostOpGasLimit\":\"0x10d7e\",\"paymasterData\":\"0x03000000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c723800000000000000000000000000004a2e00000000000000000000000000000000000000000000000000000000b30d3c8a00000000000000000000000000000001d8baa107006c93a030d1455a2ef43261b384f21c1111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111\",\"signature\":\"0x8b6ea0408989995828ab5f9aa94629f58aca1348682d5dbd2f146b67bef98f2d690ddb9f07623e4cd82324eb1bec043c21fdf9728dc668cdb0ec2b0174d246851b\"}]}",
      },
      "ERC-7677, USDC": {
        reqs: "node:eth_chainId,node:eth_call:0x48aac392,node:eth_getBalance,node:eth_getCode,node:eth_call:0x70a08231,node:eth_getCode,node:eth_call:0x35567e1a,node:eth_getCode,node:eth_call:0x35567e1a,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:pm_getPaymasterStubData,bundler:eth_estimateUserOperationGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:pm_getPaymasterStubData,bundler:eth_estimateUserOperationGas,bundler:pm_getPaymasterData,bundler:eth_sendUserOperation",
        json: "{\"quote\":{\"kind\":\"aa\",\"calls\":[{\"to\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"value\":\"0n\",\"data\":\"0x095ea7b3000000000000000000000000777777777777aec03fd955926dbf81597e66834c00000000000000000000000000000000000000000000000000000000002b19d2\"},{\"to\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"value\":\"0n\",\"data\":\"0xa9059cbb000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa00000000000000000000000000000000000000000000000000000000000f4240\"}],\"to\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"amount\":\"0n\",\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"senderBalance\":\"10000000000000000n\",\"deployed\":true,\"callGasLimit\":\"65234n\",\"verificationGasLimit\":\"100373n\",\"preVerificationGas\":\"57823n\",\"maxFeePerGas\":\"2001000000n\",\"maxPriorityFeePerGas\":\"1000000n\",\"fee\":\"0n\",\"total\":\"0n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\",\"tokenSpend\":{\"contract\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"amount\":\"1000000n\",\"symbol\":\"USDC\",\"balance\":\"5000000n\"},\"token\":{\"contract\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"recipient\":\"0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa\",\"amount\":\"1000000n\",\"symbol\":\"USDC\",\"decimals\":6},\"tokenGas\":{\"paymaster\":\"0x777777777777AeC03fd955926DbF81597e66834C\",\"token\":\"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238\",\"symbol\":\"USDC\",\"decimals\":6,\"maxTokenCharge\":\"2824658n\",\"requiredPrefundWei\":\"687385521000000n\",\"worstCaseWei\":\"752241933000000n\",\"nativeTokenPrice\":\"3003989130n\",\"feeSpreadBips\":\"0n\",\"additionalGasCharge\":\"18990n\",\"oracle\":\"\",\"tokenBalance\":\"5000000n\",\"estimationGasCeiling\":\"223430n\",\"paymasterVerificationGasLimit\":\"51101n\",\"paymasterPostOpGasLimit\":\"68990n\",\"source\":\"erc7677\",\"erc7677\":{\"vendor\":\"Pimlico\",\"boundAtQuote\":\"2259726n\",\"headroomPercent\":\"25n\",\"postOpGas\":\"18990n\",\"constantFee\":\"0n\",\"treasury\":\"0xD8Baa107006C93a030d1455A2eF43261b384F21c\",\"staked\":false,\"allowanceBefore\":\"0n\"}}},\"sent\":[{\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"nonce\":\"0x0\",\"callData\":\"0xe9ae5c5301000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000024000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000001200000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c7238000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000044095ea7b3000000000000000000000000777777777777aec03fd955926dbf81597e66834c00000000000000000000000000000000000000000000000000000000002b19d2000000000000000000000000000000000000000000000000000000000000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c7238000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000044a9059cbb000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa00000000000000000000000000000000000000000000000000000000000f424000000000000000000000000000000000000000000000000000000000\",\"callGasLimit\":\"0xfed2\",\"verificationGasLimit\":\"0x18815\",\"preVerificationGas\":\"0xe1df\",\"maxFeePerGas\":\"0x7744d640\",\"maxPriorityFeePerGas\":\"0xf4240\",\"paymaster\":\"0x777777777777AeC03fd955926DbF81597e66834C\",\"paymasterVerificationGasLimit\":\"0xc79d\",\"paymasterPostOpGasLimit\":\"0x10d7e\",\"paymasterData\":\"0x03000000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c723800000000000000000000000000004a2e00000000000000000000000000000000000000000000000000000000b30d3c8a00000000000000000000000000000001d8baa107006c93a030d1455a2ef43261b384f21c1111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111\",\"signature\":\"0xc1934b3afd8bafccc9713a258f0d6c443d8454c4ca3fd9d04825b948ac214b9368212b34c22aaed7d58b823b5eba220f4a0fca152ff22177511f080c66cdc7651c\"}]}",
      },
    };
    const env = (seq) => {
      const node = pimNode({ deployed: true, ...(seq !== undefined ? { nonceSeq: seq } : {}) });
      return pimBundle({ node, bundler: pimBundler(node) });
    };
    const stubCalls = (b) => b.calls.filter((c) => c.method === 'pm_getPaymasterStubData' || c.method === 'pm_getPaymasterData').length;
    await p15TokenGasResend({
      route: 'ERC-7677, ETH',
      env,
      prepare: (bundle, o) => tg.prepareAaTokenGasSend(bundle, OWNER_0, RECIPIENT, 1n, { acceptsErc7677: true, ...o }),
      stubCalls,
      atF66a560: P15_ERC7677_AT_F66A560['ERC-7677, ETH'],
    });
    await p15TokenGasResend({
      route: 'ERC-7677, USDC',
      env,
      prepare: (bundle, o) =>
        tg.prepareAaTokenGasErc20Send(
          bundle,
          OWNER_0,
          { contract: SEP_USDC, recipient: RECIPIENT, symbol: 'USDC', decimals: 6, chainCaip2: SEPOLIA, amount: 1_000_000n },
          { acceptsErc7677: true, ...o },
        ),
      stubCalls,
      atF66a560: P15_ERC7677_AT_F66A560['ERC-7677, USDC'],
    });
  }
}

console.log('');
console.log(`check-token-gas: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

// Phase 8 item 1, app half: EIP-7702 "Upgrade this account", entirely
// OFFLINE. Exercises the exact app modules (src/wallet/delegation.ts,
// aa.ts's 'kernel-7702' path, walletconnect.ts's D6 refusals, risk.ts's
// own-account rule) under Node's type stripping, against a fake JSON-RPC
// node and the fake bundler from fakes-kernel.mjs. Every signed artifact
// is checked with ethers 6 (an independent implementation): set-code
// (type 0x04) transactions decoded by Transaction.from, tuple authorities
// recovered by verifyAuthorization, UserOperation signatures by
// verifyMessage.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-7702.mjs
//
// Nothing is signed against a live chain and nothing is broadcast.

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  KERNEL_V3_3_7702_DELEGATE,
  ZERO_ADDRESS,
  getUserOpHash,
  relayedAuthorizationGas,
  selfSponsoredSetCodeCharges,
  setCodeIntrinsicGas,
  signEip7702Authorization,
  toRpcEip7702Auth,
  toRpcEip7702AuthQuantities,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EIP7702_STUB_R,
  EIP7702_STUB_S,
  EIP7702_UNANNOUNCED_REFUSAL,
  createAaClientFromConfig,
  effectiveAaAccountType,
  getAaConfig,
  isAaConfigured,
  isEip7702Owner,
  prepareAaCalls,
  prepareAaSend,
  sendAa,
  setAaBundlerUrl,
  setAaKernelFactory,
  setAccountEip7702,
} from '../src/wallet/aa.ts';
import {
  SET_CODE_AMSTERDAM_ACTIVATION,
  SET_CODE_EXECUTION_GAS,
  SET_CODE_L1_FEE_STUB_R,
  SET_CODE_L1_FEE_STUB_S,
  WALLET_7702_DELEGATE,
  assertWalletDelegate,
  cachedAccountDelegation,
  delegationLabelSuffix,
  invalidateAccountDelegation,
  kernelDelegateMissingMessage,
  prepareSetCodeTx,
  readAccountDelegation,
  sendSetCodeTx,
  serializeUnsignedSetCode,
  setCodeGasRulesFor,
  setCodeWorstCaseGasText,
  subscribeDelegation,
  upgradeActionsOffered,
  upgradeAvailabilityUnknownText,
  upgradeExplanationText,
  upgradeLinkShown,
  upgradeNotAvailableText,
  waitForSetCode,
  walletDelegateDeployed,
} from '../src/wallet/delegation.ts';
import { customNetworkProfile } from '../src/wallet/custom-networks.ts';
import { evmProfileByCaip2, setCustomEvmProfiles } from '../src/config/evm-chain.ts';
import {
  EIP7702_WC_REFUSAL,
  ERC5792_ERRORS,
  WC_ERRORS,
  WcRequestRejection,
  parseWcRequest,
  requestsEip7702Authorization,
} from '../src/wallet/walletconnect.ts';
import { computeRiskLines, gatherRiskFacts, isExpectedOwnDelegation } from '../src/wallet/risk.ts';
import { OWNER_0, TEST_MNEMONIC, decodeKernelExecute, fakeBundler, fakeKernelNode, fromRpcOp, memoryStore } from './fakes-kernel.mjs';
import { check, failed, passed } from './harness.mjs';
import { inclusionMutants, underFakeClock } from './inclusion-mutant.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';

// The English of a string-table entry (src/i18n/en.ts read by structure), with its placeholders filled:
// the sentences of wallet/broadcast-outcome.ts live only in the table.
const catalogEnglish = (key, params) => appSource.catalogText(key, 'en', params);

async function checkRejects(name, fn, messagePart) {
  try {
    const value = await fn();
    check(name, false, `expected an error, got ${JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, message.includes(messagePart), `error was: ${message}`);
  }
}
function rejectsSync(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
const owner1 = evmKeyProvider.deriveAccount(seed, 0, 1);
seed.fill(0);
const MAINNET = 'eip155:1';
const SEPOLIA = 'eip155:11155111';
const NODE_URL = 'https://node.example';
const BUNDLER_URL = 'https://bundler.example';
const PINNED = '0xd6CEDDe84be40893d153Be9d467CD6aD37875b28';
const FOREIGN = '0x' + '63'.repeat(20);
const indicator = (delegate) => ('0xef0100' + delegate.slice(2)).toLowerCase();

/** Stand-in runtime code for the Kernel v3.3 delegate on networks where it is deployed. */
const DELEGATE_CODE = '0x60806040526004361015610013575b';

/**
 * Fake node for the 7702 checks. `code` maps lowercase address → eth_getCode
 * result (default '0x'); mutable, so a test can flip an account's state
 * between quote and send. The pinned delegate has code (DELEGATE_CODE)
 * unless `delegateCode` says otherwise ('0x' = not deployed on this chain,
 * as on Hoodi). Records every call and every raw transaction.
 */
function fake7702Node({ chainIdHex = '0x1', code = {}, nonce = 5n, balance = 10n ** 18n, receipt = { status: '0x1', blockNumber: '0x64' }, byHash = null, oracle = null, delegateCode = DELEGATE_CODE } = {}) {
  if (!(PINNED.toLowerCase() in code)) code[PINNED.toLowerCase()] = delegateCode;
  const calls = [];
  const raws = [];
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_chainId') return chainIdHex;
    if (method === 'eth_getCode') return code[params[0].toLowerCase()] ?? '0x';
    if (method === 'eth_getBalance') return '0x' + balance.toString(16);
    if (method === 'eth_getTransactionCount') return '0x' + nonce.toString(16);
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, ENTRYPOINT_V07) && data.startsWith(ethers.id('getNonce(address,uint192)').slice(0, 10))) return '0x' + '0'.repeat(63) + '3';
      // OP-stack GasPriceOracle (only when the test gives one).
      if (oracle && same(to, '0x420000000000000000000000000000000000000F')) {
        oracle.calls.push(data);
        if (oracle.fail) throw new Error('RPC error -32000: oracle down');
        if (data.startsWith(ethers.id('getL1Fee(bytes)').slice(0, 10))) return ethers.toBeHex(oracle.l1Fee, 32);
        if (data.startsWith(ethers.id('getOperatorFee(uint256)').slice(0, 10))) return ethers.toBeHex(oracle.operatorFee ?? 0n, 32);
      }
      throw new Error(`fake 7702 node: unexpected eth_call to ${to}`);
    }
    if (method === 'eth_sendRawTransaction') {
      raws.push(params[0]);
      return ethers.keccak256(params[0]);
    }
    if (method === 'eth_getTransactionReceipt') return receipt;
    if (method === 'eth_getTransactionByHash') return byHash;
    throw new Error(`fake 7702 node: unexpected method ${method}`);
  };
  transport.calls = calls;
  transport.raws = raws;
  transport.code = code;
  return transport;
}

// ---------------------------------------------------------------------------
console.log('check-7702: pinned delegate, D6 delegate rule and wording');
// ---------------------------------------------------------------------------
check('WALLET_7702_DELEGATE is the engine KERNEL_V3_3_7702_DELEGATE = the Kernel v3.3 implementation 0xd6CE…5b28', WALLET_7702_DELEGATE === KERNEL_V3_3_7702_DELEGATE && WALLET_7702_DELEGATE === KERNEL_V3_3.implementation && WALLET_7702_DELEGATE === PINNED);
check('assertWalletDelegate accepts the pinned delegate and the zero address', rejectsSync(() => assertWalletDelegate(PINNED)) === null && rejectsSync(() => assertWalletDelegate(ZERO_ADDRESS)) === null);
check('assertWalletDelegate refuses any other address (D6)', /only delegates to/.test(rejectsSync(() => assertWalletDelegate(FOREIGN))?.message ?? ''));
// The upgrade explanation as the Upgrade screen gets it (upgradeExplanationText: the string table's entry with the
// delegate's short address put in), in English as these checks run.
const upgradeExplanationEn = upgradeExplanationText();
check(
  'upgrade explanation carries the design note verbatim in spirit (same address, Kernel v3.3 0xd6CE…5b28, recovery phrase, undo)',
  upgradeExplanationEn.startsWith('Your address stays the same.') &&
    upgradeExplanationEn.includes('ZeroDev Kernel v3.3 code (contract 0xd6CE…5b28)') &&
    upgradeExplanationEn.includes('batching, sponsored gas and, later, session keys') &&
    upgradeExplanationEn.includes('Your recovery phrase still controls everything.') &&
    upgradeExplanationEn.includes('You can undo this at any time.'),
);
check('label suffix: upgraded → "Account 1 · upgraded (Kernel v3.3)"', `Account 1${delegationLabelSuffix({ kind: 'kernel-v3.3', delegate: PINNED })}` === 'Account 1 · upgraded (Kernel v3.3)');
check('label suffix: plain / unknown → nothing', delegationLabelSuffix({ kind: 'plain' }) === '' && delegationLabelSuffix(null) === '');
check('label suffix: foreign delegate is named and flagged', delegationLabelSuffix({ kind: 'other', delegate: FOREIGN }).includes("not the wallet's Kernel"));
check('foreign-delegate warning text', catalogEnglish('home.delegation.foreign') === "This is not the wallet's Kernel delegate. If you did not do this, revoke it now.");

// ---------------------------------------------------------------------------
console.log('check-7702: delegation status classification + session cache');
// ---------------------------------------------------------------------------
{
  const CONTRACT = '0x' + '44'.repeat(20);
  const STRANGER = '0x' + '45'.repeat(20);
  const node = fake7702Node({
    code: {
      [OWNER_0.toLowerCase()]: indicator(PINNED),
      [owner1.address.toLowerCase()]: indicator(FOREIGN),
      [CONTRACT]: '0x6080604052',
    },
  });
  const opts = { chainId: 1n, transportFor: () => node };
  const s0 = await readAccountDelegation(NODE_URL, OWNER_0, opts);
  check('delegated to the pinned Kernel → kernel-v3.3', s0.kind === 'kernel-v3.3' && same(s0.delegate, PINNED));
  const s1 = await readAccountDelegation(NODE_URL, owner1.address, opts);
  check('delegated to a foreign contract → other, delegate reported in full', s1.kind === 'other' && same(s1.delegate, FOREIGN));
  const s2 = await readAccountDelegation(NODE_URL, STRANGER, opts);
  check('no code → plain', s2.kind === 'plain');
  const s3 = await readAccountDelegation(NODE_URL, CONTRACT, opts);
  check('non-indicator code → contract (reported, not guessed)', s3.kind === 'contract');
  const before = node.calls.length;
  const again = await readAccountDelegation(NODE_URL, OWNER_0, opts);
  check('second read is served from the session cache (no RPC)', again.kind === 'kernel-v3.3' && node.calls.length === before);
  check('cachedAccountDelegation returns the cached entry', cachedAccountDelegation(NODE_URL, OWNER_0, 1n)?.kind === 'kernel-v3.3');
  let notified = 0;
  const unsubscribe = subscribeDelegation(() => (notified += 1));
  node.code[OWNER_0.toLowerCase()] = undefined; // revoked on-chain
  invalidateAccountDelegation(OWNER_0);
  check('invalidation notifies subscribers and drops only that account', notified === 1 && cachedAccountDelegation(NODE_URL, OWNER_0, 1n) === undefined && cachedAccountDelegation(NODE_URL, owner1.address, 1n)?.kind === 'other');
  unsubscribe();
  const fresh = await readAccountDelegation(NODE_URL, OWNER_0, opts);
  check('re-read after the change sees the new state (plain)', fresh.kind === 'plain');
  const forced = await readAccountDelegation(NODE_URL, owner1.address, { ...opts, force: true });
  check('force bypasses the cache', forced.kind === 'other' && node.calls.length > before + 2);
  await checkRejects('a wrong-chain endpoint is refused before reading code', () => readAccountDelegation(NODE_URL, STRANGER, { chainId: 11155111n, transportFor: () => node, force: true }), 'expected 11155111');
  invalidateAccountDelegation();
}

// ---------------------------------------------------------------------------
console.log('check-7702: config transitions (chain type → kernel-7702 → revoke restores it)');
// ---------------------------------------------------------------------------
{
  const store = memoryStore();
  await setAaBundlerUrl(SEPOLIA, BUNDLER_URL, { store, transportFor: () => fakeBundler() });
  await setAaKernelFactory(SEPOLIA, KERNEL_V3_3.factory, NODE_URL, { store, transportFor: () => fakeKernelNode({ chainIdHex: '0xaa36a7' }) });
  let cfg = await getAaConfig(SEPOLIA, store);
  check('start: Sepolia chain type kernel-v3.3, no upgraded owners', cfg.accountType === 'kernel-v3.3' && cfg.eip7702Owners.length === 0 && effectiveAaAccountType(cfg, OWNER_0) === 'kernel-v3.3');
  cfg = await setAccountEip7702(SEPOLIA, OWNER_0.toLowerCase(), true, store);
  check('upgrade with next send: owner recorded (EIP-55), its effective type is kernel-7702', isEip7702Owner(cfg, OWNER_0) && cfg.eip7702Owners[0] === OWNER_0 && effectiveAaAccountType(cfg, OWNER_0) === 'kernel-7702');
  check('another account of the same wallet keeps the chain type (no silent upgrade)', effectiveAaAccountType(cfg, owner1.address) === 'kernel-v3.3' && !isEip7702Owner(cfg, owner1.address));
  check('no owner given (WalletConnect) → the chain type', effectiveAaAccountType(cfg) === 'kernel-v3.3');
  check('factory fields untouched by the upgrade', cfg.factory === KERNEL_V3_3.factory && cfg.kernelValidator === KERNEL_V3_3.ecdsaValidator);
  check('mainnet config unaffected', (await getAaConfig(MAINNET, store)).eip7702Owners.length === 0);
  const again = await setAccountEip7702(SEPOLIA, OWNER_0, true, store);
  check('recording twice keeps one entry', again.eip7702Owners.length === 1);
  const bundle = createAaClientFromConfig(again, { nodeUrl: NODE_URL, chainId: 11155111n, accountIndex: 0, ownerAddress: OWNER_0, transportFor: () => fake7702Node({ chainIdHex: '0xaa36a7' }) });
  check('createAaClientFromConfig with the upgraded owner → kernel-7702 bundle, delegate = pinned, gate closed', bundle.accountType === 'kernel-7702' && same(bundle.eip7702?.delegate, PINNED) && bundle.eip7702?.gate.allowAuthorization === false && same(bundle.factory, PINNED));
  const other = createAaClientFromConfig(again, { nodeUrl: NODE_URL, chainId: 11155111n, accountIndex: 1, ownerAddress: owner1.address, transportFor: () => fakeKernelNode({ chainIdHex: '0xaa36a7' }) });
  check('createAaClientFromConfig for another owner → the chain type (kernel-v3.3), no 7702 gate', other.accountType === 'kernel-v3.3' && other.eip7702 === undefined);
  cfg = await setAccountEip7702(SEPOLIA, OWNER_0, false, store);
  check('revoke: owner removed, effective type back to the previous one (kernel-v3.3)', !isEip7702Owner(cfg, OWNER_0) && effectiveAaAccountType(cfg, OWNER_0) === 'kernel-v3.3' && cfg.factory === KERNEL_V3_3.factory);

  // Bundler only (no factory): an upgraded owner is configured, others are not.
  const bare = memoryStore();
  await setAaBundlerUrl(SEPOLIA, BUNDLER_URL, { store: bare, transportFor: () => fakeBundler() });
  let bareCfg = await getAaConfig(SEPOLIA, bare);
  check('bundler only, plain owner: not configured (needs a factory)', !isAaConfigured(bareCfg, OWNER_0) && effectiveAaAccountType(bareCfg, OWNER_0) === 'simple');
  bareCfg = await setAccountEip7702(SEPOLIA, OWNER_0, true, bare);
  check('bundler only, upgraded owner: configured (7702 needs no factory)', isAaConfigured(bareCfg, OWNER_0) && !isAaConfigured(bareCfg, owner1.address) && !isAaConfigured(bareCfg));
  bareCfg = await setAccountEip7702(SEPOLIA, OWNER_0, false, bare);
  check('revoke restores the previous state (simple, unconfigured)', !isAaConfigured(bareCfg, OWNER_0) && effectiveAaAccountType(bareCfg, OWNER_0) === 'simple');
  await checkRejects('setAccountEip7702 refuses a non-address', () => setAccountEip7702(SEPOLIA, 'not-an-address', true, bare), 'Not an EVM address');
  const corrupt = memoryStore();
  await corrupt.setItem('shiba-wallet.aa-config.v1', JSON.stringify({ [SEPOLIA]: { eip7702Owners: ['junk', 42, OWNER_0] } }));
  check('malformed stored owners are dropped on read', (await getAaConfig(SEPOLIA, corrupt)).eip7702Owners.join() === OWNER_0);
}

// ---------------------------------------------------------------------------
console.log('check-7702: first smart-account op carries the authorization (Sepolia)');
// ---------------------------------------------------------------------------
const kernel7702Config = {
  bundlerUrl: BUNDLER_URL,
  bundlerVerifiedAt: 'x',
  accountType: 'simple',
  factory: null,
  factoryImplementation: null,
  kernelMetaFactory: null,
  kernelValidator: null,
  kernelAccountId: null,
  factoryVerifiedAt: null,
  paymasterUrl: null,
  paymasterContext: null,
  paymasterVerifiedAt: null,
  eip7702Owners: [OWNER_0],
};
function bundle7702({ node, bundler = fakeBundler(), chainId = 11155111n } = {}) {
  const bundle = createAaClientFromConfig(kernel7702Config, {
    nodeUrl: NODE_URL,
    chainId,
    accountIndex: 0,
    ownerAddress: OWNER_0,
    transportFor: (url) => (url === NODE_URL ? node : bundler),
  });
  return { bundle, node, bundler };
}
const RECIPIENT = '0x' + 'aa'.repeat(20);
{
  const node = fake7702Node({ chainIdHex: '0xaa36a7', nonce: 9n });
  const { bundle, bundler } = bundle7702({ node });
  const quote = await prepareAaSend(bundle, OWNER_0, ethers.getAddress(RECIPIENT), 1000n);
  check('quote: sender IS the EOA (same address), type kernel-7702', quote.sender === OWNER_0 && quote.accountType === 'kernel-7702');
  check('quote announces the upgrade (plain account) with the pinned delegate', quote.eip7702?.upgrade === true && same(quote.eip7702.delegate, PINNED) && quote.deployed === false);
  const est = bundler.lastEstimated;
  check('estimate op: no factory, sender = EOA', est.factory === undefined && est.sender === OWNER_0);
  check(
    'estimate op carries a STUB tuple (viem dummy r/s, yParity 0x01): chain 11155111, pinned delegate, authority nonce',
    est.eip7702Auth && est.eip7702Auth.r === EIP7702_STUB_R && est.eip7702Auth.s === EIP7702_STUB_S && est.eip7702Auth.yParity === '0x01' && BigInt(est.eip7702Auth.chainId) === 11155111n && same(est.eip7702Auth.address, PINNED) && BigInt(est.eip7702Auth.nonce) === 9n,
    JSON.stringify(est.eip7702Auth),
  );
  check('no key was needed for the quote (stub only; gate still closed)', bundle.eip7702.gate.allowAuthorization === false);

  const { userOpHash } = await sendAa(bundle, owner, quote);
  check('sendAa returns the bundler userOpHash', typeof userOpHash === 'string');
  const op = bundler.lastOp;
  const a = op.eip7702Auth;
  check('FIRST op carries eip7702Auth', a !== undefined);
  check('tuple chain id = the ACTIVE chain (11155111), never 0', BigInt(a.chainId) === 11155111n);
  check('tuple delegate = the pinned Kernel v3.3 implementation', ethers.getAddress(a.address) === PINNED);
  check('tuple nonce = the authority account nonce (bundler-carried tuple)', BigInt(a.nonce) === 9n);
  const authority = ethers.verifyAuthorization(
    { chainId: BigInt(a.chainId), address: a.address, nonce: BigInt(a.nonce) },
    ethers.Signature.from({ r: a.r, s: a.s, yParity: Number(a.yParity) }),
  );
  check('ethers recovers the tuple authority = the account itself', authority === OWNER_0, authority);
  check('submitted op: sender = EOA, no factory', op.sender === OWNER_0 && op.factory === undefined);
  const hash = getUserOpHash(fromRpcOp(op), ENTRYPOINT_V07, 11155111n);
  check('op signature = EOA key over EIP-191(userOpHash) (ethers)', ethers.verifyMessage(hash, op.signature) === OWNER_0);
  const exec = decodeKernelExecute(op.callData);
  check('callData = Kernel execute(single, recipient, 1000 wei) (ethers)', exec.callType === 0 && same(exec.calls[0].to, RECIPIENT) && exec.calls[0].value === 1000n);
  check('gate closed again after the send', bundle.eip7702.gate.allowAuthorization === false);
  check('quoting signed nothing: the tuple appears only on eth_sendUserOperation', bundler.calls.filter((c) => c.method === 'eth_sendUserOperation').length === 1);
}

// ---------------------------------------------------------------------------
console.log('check-7702: later ops carry NO authorization');
// ---------------------------------------------------------------------------
{
  const node = fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(PINNED) } });
  const { bundle, bundler } = bundle7702({ node });
  const quote = await prepareAaSend(bundle, OWNER_0, ethers.getAddress(RECIPIENT), 1n);
  check('quote: already upgraded → upgrade=false, "deployed"', quote.eip7702?.upgrade === false && quote.deployed === true);
  check('estimate op has no eip7702Auth', bundler.lastEstimated.eip7702Auth === undefined);
  await sendAa(bundle, owner, quote);
  check('submitted op has no eip7702Auth', bundler.lastOp.eip7702Auth === undefined && bundler.lastOp.sender === OWNER_0);
  const multi = await prepareAaCalls(bundle, OWNER_0, [
    { to: RECIPIENT, value: 1n, data: new Uint8Array(0) },
    { to: RECIPIENT, value: 2n, data: new Uint8Array(0) },
  ]);
  await sendAa(bundle, owner, multi);
  check('a batch from the upgraded account: ERC-7579 batch, still no tuple', decodeKernelExecute(bundler.lastOp.callData).callType === 1 && bundler.lastOp.eip7702Auth === undefined);
}

// ---------------------------------------------------------------------------
console.log('check-7702: D6 refusals on the smart-account path');
// ---------------------------------------------------------------------------
{
  // Quote while upgraded, then the account is revoked elsewhere: the send
  // would need a tuple the confirm screen never announced → refused.
  const node = fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(PINNED) } });
  const { bundle, bundler } = bundle7702({ node });
  const quote = await prepareAaSend(bundle, OWNER_0, ethers.getAddress(RECIPIENT), 1n);
  node.code[OWNER_0.toLowerCase()] = undefined;
  await checkRejects('unannounced upgrade at send time is refused (nothing signed)', () => sendAa(bundle, owner, quote), EIP7702_UNANNOUNCED_REFUSAL);
  check('…and nothing reached eth_sendUserOperation', !bundler.calls.some((c) => c.method === 'eth_sendUserOperation'));
  check('…and the gate is closed', bundle.eip7702.gate.allowAuthorization === false);

  // Direct use of the client outside sendAa (e.g. a dApp path) cannot sign a tuple.
  await checkRejects('SmartAccountClient.sendCalls outside sendAa refuses to sign a tuple', () => bundle.client.sendCalls(owner, [{ to: RECIPIENT, value: 0n, data: new Uint8Array(0) }], { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }), EIP7702_UNANNOUNCED_REFUSAL);

  const foreign = fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(FOREIGN) } });
  const { bundle: fb } = bundle7702({ node: foreign });
  await checkRejects('an account delegated to a foreign contract is refused at quote time (revoke first)', () => prepareAaSend(fb, OWNER_0, ethers.getAddress(RECIPIENT), 1n), "not the wallet's Kernel delegate");

  const wrongChain = fake7702Node({ chainIdHex: '0x1' });
  const { bundle: wb } = bundle7702({ node: wrongChain });
  await checkRejects('an endpoint on another chain is refused before anything (active chain only)', () => prepareAaSend(wb, OWNER_0, ethers.getAddress(RECIPIENT), 1n), 'expected 11155111');

  const plain = fake7702Node({ chainIdHex: '0xaa36a7' });
  const { bundle: pb, bundler: pbb } = bundle7702({ node: plain });
  const q = await prepareAaSend(pb, OWNER_0, ethers.getAddress(RECIPIENT), 1n);
  await checkRejects('a signer that is not the EOA is refused before signing (expectAddress rule)', () => sendAa(pb, owner1, q), 'Nothing was signed');
  check('…nothing submitted', !pbb.calls.some((c) => c.method === 'eth_sendUserOperation'));
  const { eip7702: _drop, ...noAnnouncement } = q;
  await checkRejects('a quote without the 7702 announcement is refused on a kernel-7702 bundle', () => sendAa(pb, owner, noAnnouncement), 'another account type');
}

// ---------------------------------------------------------------------------
console.log('check-7702: "Upgrade now" — self-sponsored type-0x04 transaction');
// ---------------------------------------------------------------------------
const EXPLORER = 'https://sepolia.etherscan.io/tx/';
{
  const node = fake7702Node({ chainIdHex: '0xaa36a7', nonce: 7n });
  const transportFor = () => node;
  const quote = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 11155111n, transportFor });
  check('setCodeIntrinsicGas(1) = 21000 + 25000 (EIP-7702 PER_EMPTY_ACCOUNT_COST)', setCodeIntrinsicGas(1) === 46_000n);
  check('quote: gas = intrinsic + 40,000 execution buffer = 86,000', quote.gasLimit === 86_000n && SET_CODE_EXECUTION_GAS === 40_000n);
  check('quote: tuple nonce = tx nonce + 1 (7 → 8)', quote.nonce === 7n && quote.authorizationNonce === 8n);
  check('quote: delegate = pinned Kernel, chain = 11155111, status before = plain', same(quote.delegate, PINNED) && quote.chainId === 11155111n && quote.statusBefore.kind === 'plain');
  check('quote: worst-case fee = gas × maxFee', quote.fee === quote.gasLimit * quote.maxFeePerGas);
  const sent = await sendSetCodeTx(NODE_URL, owner, quote, EXPLORER, { transportFor });
  const raw = node.raws.at(-1);
  const tx = ethers.Transaction.from(raw);
  check('broadcast one raw transaction; txid = keccak(raw); explorer link from the active profile', node.raws.length === 1 && sent.txid === ethers.keccak256(raw) && sent.explorerUrl === EXPLORER + sent.txid);
  check('ethers: type 4 (EIP-7702 set-code)', tx.type === 4);
  check('ethers: from = to = the account, value 0, empty data', tx.from === OWNER_0 && tx.to === OWNER_0 && tx.value === 0n && tx.data === '0x');
  check('ethers: chainId 11155111, nonce 7, gasLimit 86,000', tx.chainId === 11155111n && tx.nonce === 7 && tx.gasLimit === 86_000n);
  const auth = tx.authorizationList?.[0];
  check('ethers: exactly one tuple → pinned delegate, chain 11155111, nonce 8 (= tx nonce + 1)', tx.authorizationList.length === 1 && auth.address === PINNED && auth.chainId === 11155111n && auth.nonce === 8n);
  check('ethers: tuple authority recovered = the account', ethers.verifyAuthorization(auth, auth.signature) === OWNER_0);

  const receiptNode = fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(PINNED) } });
  const waited = await waitForSetCode(NODE_URL, sent.txid, OWNER_0, { chainId: 11155111n, transportFor: () => receiptNode, pollMs: 1 });
  check('waitForSetCode: receipt status 0x1, status re-read = kernel-v3.3 and cached', waited.success && waited.status.kind === 'kernel-v3.3' && cachedAccountDelegation(NODE_URL, OWNER_0, 11155111n)?.kind === 'kernel-v3.3');

  // A NULL receipt for the set-code transaction while the node lists it in block 100 (the wallet's inclusion rule,
  // src/wallet/inclusion.ts): included with its outcome unknown (success null), and the status is read from the
  // chain; never a time-out. A copy of delegation.ts loaded against the rule broken back to "a null receipt means not
  // included" times out instead.
  {
    const listedNode = () => fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(PINNED) }, receipt: null, byHash: { blockNumber: '0x64' } });
    const viaLookup = await waitForSetCode(NODE_URL, sent.txid, OWNER_0, { chainId: 11155111n, transportFor: listedNode, timeoutMs: 0, pollMs: 1 }).catch((e) => e);
    check('waitForSetCode: a NULL receipt and the transaction listed in block 100 → included with its outcome unknown (success null), the status re-read from the chain (kernel-v3.3)',
      viaLookup.success === null && viaLookup.status?.kind === 'kernel-v3.3', viaLookup?.message);
    const unseen = await waitForSetCode(NODE_URL, sent.txid, OWNER_0, { chainId: 11155111n, transportFor: () => fake7702Node({ chainIdHex: '0xaa36a7', receipt: null, byHash: null }), timeoutMs: 0, pollMs: 1 }).then(() => null, (e) => e);
    check('waitForSetCode: nothing shows it → "Timed out waiting for transaction …", as before', unseen?.message === `Timed out waiting for transaction ${sent.txid}`);
    const reverted = await waitForSetCode(NODE_URL, sent.txid, OWNER_0, { chainId: 11155111n, transportFor: () => fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(PINNED) }, receipt: { status: '0x0', blockNumber: '0x64' } }), timeoutMs: 0, pollMs: 1 });
    check('waitForSetCode: a reverted receipt → success false (not unknown)', reverted.success === false);
    const copies = inclusionMutants({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), tag: '7702-inclusion' });
    const broken = await copies.rule();
    const mdel = await copies.callerWith('src/wallet/delegation.ts', broken.url);
    const viaBroken = await mdel.waitForSetCode(NODE_URL, sent.txid, OWNER_0, { chainId: 11155111n, transportFor: listedNode, timeoutMs: 0, pollMs: 1 }).then(() => null, (e) => e);
    check('MUTANT caught: with the rule broken back, the listed set-code transaction times out', viaBroken?.message === `Timed out waiting for transaction ${sent.txid}`);

    // What waitForSetCode asks of the wait (its options to waitForInclusion), each shown by behaviour on a fake clock
    // (underFakeClock: setTimeout and Date faked, so its own two-minute default runs in no real time), and each
    // with a copy of delegation.ts that passes another value and fails the check named for it.
    const upgraded = { [OWNER_0.toLowerCase()]: indicator(PINNED) };
    // A stand-in whose receipt and lookup answers depend on the number of earlier reads (`seen`); a function may throw.
    const scripted = ({ receipt, lookup }) => {
      const base = fake7702Node({ chainIdHex: '0xaa36a7', code: { ...upgraded } });
      const count = { receipt: 0, lookup: 0 };
      const node = async (method, params) => {
        if (method === 'eth_getTransactionReceipt') return receipt(count.receipt++);
        if (method === 'eth_getTransactionByHash') return lookup(count.lookup++);
        return base(method, params);
      };
      node.count = count;
      return node;
    };
    const waitOn = (mod, node, opts = {}) =>
      underFakeClock(() => mod.waitForSetCode(NODE_URL, sent.txid, OWNER_0, { chainId: 11155111n, transportFor: () => node, ...opts }));
    const TIMED_OUT = `Timed out waiting for transaction ${sent.txid}`;
    const SET_CODE_WAIT = {
      async 'waitForSetCode: a FAILED receipt read ends the wait at once with its error, as before (no pause, no "timed out")'(mod) {
        const node = scripted({ receipt: () => { throw new Error('fake: receipt read failed'); }, lookup: () => null });
        const r = await waitOn(mod, node, { timeoutMs: 60_000 });
        return r.error?.message === 'fake: receipt read failed' && r.pauses === 0 && node.count.receipt === 1;
      },
      async 'waitForSetCode: a FAILED lookup after a null receipt is "not seen" and the wait goes on (here the receipt comes at the third read: success, two pauses)'(mod) {
        const node = scripted({ receipt: (seen) => (seen < 2 ? null : { status: '0x1', blockNumber: '0x64' }), lookup: () => { throw new Error('fake: lookup failed'); } });
        const r = await waitOn(mod, node, { timeoutMs: 60_000 });
        return r.value?.success === true && r.pauses === 2 && node.count.receipt === 3;
      },
      async 'waitForSetCode: listed in a block with no receipt → it keeps reading for the receipt until the time is up (8 s, 4 s apart: 3 reads, 2 pauses), then success null'(mod) {
        const node = scripted({ receipt: () => null, lookup: () => ({ blockNumber: '0x64' }) });
        const r = await waitOn(mod, node, { timeoutMs: 8_000, pollMs: 4_000 });
        return r.value?.success === null && r.value.status?.kind === 'kernel-v3.3' && r.pauses === 2 && node.count.receipt === 3;
      },
      async 'waitForSetCode: its defaults are two minutes, one read every four seconds (never shown: 31 reads, 30 pauses, then "timed out")'(mod) {
        const node = scripted({ receipt: () => null, lookup: () => null });
        const r = await waitOn(mod, node);
        return r.error?.message === TIMED_OUT && r.pauses === 30 && r.elapsedMs === 120_000 && node.count.receipt === 31;
      },
      async 'waitForSetCode: the caller\'s timeoutMs and pollMs are used (8 s, 2 s apart: 5 reads, 4 pauses, then "timed out")'(mod) {
        const node = scripted({ receipt: () => null, lookup: () => null });
        const r = await waitOn(mod, node, { timeoutMs: 8_000, pollMs: 2_000 });
        return r.error?.message === TIMED_OUT && r.pauses === 4 && node.count.receipt === 5;
      },
    };
    const delegationModule = await import('../src/wallet/delegation.ts');
    for (const [name, rule] of Object.entries(SET_CODE_WAIT)) check(name, await rule(delegationModule));
    const DELEGATION = 'src/wallet/delegation.ts';
    const SET_CODE_MUTANTS = [
      ['a failed receipt read counted as "not seen" (readErrors \'retry\')', [["readErrors: 'lookup-retry',", "readErrors: 'retry',"]], 'waitForSetCode: a FAILED receipt read'],
      ['a failed lookup ending the wait (readErrors \'throw\')', [["readErrors: 'lookup-retry',", "readErrors: 'throw',"]], 'waitForSetCode: a FAILED lookup'],
      ['an inclusion without a receipt answered at once (withoutReceipt \'return\')', [["withoutReceipt: 'wait-for-receipt',", "withoutReceipt: 'return',"]], 'waitForSetCode: listed in a block'],
      ['a default of one minute', [['timeoutMs: options.timeoutMs ?? 120_000,', 'timeoutMs: options.timeoutMs ?? 60_000,']], 'waitForSetCode: its defaults'],
      ['a default pause of three seconds', [['pollMs: options.pollMs ?? 4_000,', 'pollMs: options.pollMs ?? 3_000,']], 'waitForSetCode: its defaults'],
      ['the caller\'s timeoutMs ignored', [['timeoutMs: options.timeoutMs ?? 120_000,', 'timeoutMs: 120_000,']], 'waitForSetCode: the caller\'s timeoutMs'],
      ['the caller\'s pollMs ignored', [['pollMs: options.pollMs ?? 4_000,', 'pollMs: 4_000,']], 'waitForSetCode: the caller\'s timeoutMs'],
    ];
    for (const [label, pairs, prefix] of SET_CODE_MUTANTS) {
      const mod = await copies.loader.mutate(DELEGATION, pairs);
      const [name, rule] = Object.entries(SET_CODE_WAIT).find(([n]) => n.startsWith(prefix));
      check(`MUTANT caught: ${label}, by "${name}"`, !(await rule(mod)));
    }

    // The Upgrade screen's answer to the wait, run from the screen's own source (Node cannot render the screen):
    // success null shows "Included — status: …" with the status read from the chain, never "included but failed".
    const SCREEN = 'src/screens/UpgradeAccountScreen.tsx';
    const receiptAfter = (q, answer) => {
      const call = q.calls(q.findFunction(SCREEN, 'onConfirm')).find((c) => c.name === 'waitForSetCode');
      const onDone = call.node.parent.parent.arguments[0].getText();
      let state = { txid: '0xabc', receipt: 'pending' };
      // eslint-disable-next-line no-new-func
      new Function('setResult', 'sent', `return (${onDone});`)((update) => { state = update(state); }, { txid: '0xabc' })(answer);
      return state.receipt;
    };
    const screenOk = (q) => receiptAfter(q, { success: true }) === 'confirmed' && receiptAfter(q, { success: false }) === 'failed' && receiptAfter(q, { success: null }) === 'confirmed';
    check('the Upgrade screen: success → "confirmed" (Included — status), reverted → "failed", included with its outcome unknown → "confirmed" (the status read from the chain)', screenOk(appSource));
    const screenText = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', SCREEN), 'utf8');
    const NEW = "receipt: success === false ? 'failed' : 'confirmed'";
    check('MUTANT caught: the screen\'s earlier mapping (null read as "included but failed")',
      screenText.includes(NEW) && !screenOk(createSourceQuery({ overlay: { [SCREEN]: screenText.replace(NEW, "receipt: success ? 'confirmed' : 'failed'") } })));
  }

  // Refusals (nothing broadcast).
  const n2 = fake7702Node({ chainIdHex: '0xaa36a7', nonce: 7n });
  const t2 = () => n2;
  await checkRejects('sendSetCodeTx refuses a signer that is not the quoted account', () => sendSetCodeTx(NODE_URL, owner1, quote, EXPLORER, { transportFor: t2 }), 'Nothing was signed');
  await checkRejects('sendSetCodeTx refuses a non-wallet delegate (D6)', () => sendSetCodeTx(NODE_URL, owner, { ...quote, delegate: FOREIGN }, EXPLORER, { transportFor: t2 }), 'only delegates to');
  await checkRejects('sendSetCodeTx refuses a tuple nonce other than tx nonce + 1', () => sendSetCodeTx(NODE_URL, owner, { ...quote, authorizationNonce: 7n }, EXPLORER, { transportFor: t2 }), 'nonce + 1');
  await checkRejects('sendSetCodeTx refuses when the endpoint moved to another chain', () => sendSetCodeTx(NODE_URL, owner, quote, EXPLORER, { transportFor: () => fake7702Node({ chainIdHex: '0x1' }) }), 'Nothing was signed');
  check('…none of the refusals broadcast anything', n2.raws.length === 0);

  await checkRejects('upgrade refused when already upgraded', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 11155111n, transportFor: () => receiptNode }), 'already upgraded');
  const foreignNode = fake7702Node({ chainIdHex: '0xaa36a7', code: { [OWNER_0.toLowerCase()]: indicator(FOREIGN) } });
  await checkRejects('upgrade refused over a foreign delegation (revoke first)', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 11155111n, transportFor: () => foreignNode }), 'Revoke that delegation first');
  await checkRejects('quote refused on the wrong chain', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 11155111n, transportFor: () => fake7702Node({ chainIdHex: '0x1' }) }), 'expected 11155111');
  // Mainnet readiness (phase 9 item 6): the upgrade is 'testnet-only', so a
  // mainnet upgrade quote is refused before any request; a revocation is not.
  {
    let requests = 0;
    const counting = () => { requests += 1; return transportFor(); };
    await checkRejects('mainnet upgrade quote refused with the readiness reason', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 1n, transportFor: counting }), 'only on test networks');
    check('…before any request', requests === 0);
    await checkRejects('mainnet upgrade send refused before signing', () => sendSetCodeTx(NODE_URL, owner, { ...quote, chainId: 1n }, EXPLORER, { transportFor: counting }), 'only on test networks');
    await checkRejects('a mainnet quote relabelled as a revocation but naming the Kernel delegate is still refused', () => sendSetCodeTx(NODE_URL, owner, { ...quote, chainId: 1n, action: 'revoke' }, EXPLORER, { transportFor: counting }), 'only on test networks');
    check('…and neither made a request', requests === 0);
    await checkRejects('setAccountEip7702 refuses to record a mainnet upgrade', () => setAccountEip7702(MAINNET, OWNER_0, true, memoryStore()), 'only on test networks');
    const mstore = memoryStore();
    check('…but removing a mainnet upgrade record always works', (await setAccountEip7702(MAINNET, OWNER_0, false, mstore)).eip7702Owners.length === 0);
  }
  await checkRejects('quote refused when ETH cannot cover the worst-case fee (not sponsorable)', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 11155111n, transportFor: () => fake7702Node({ chainIdHex: '0xaa36a7', balance: 1000n }) }), 'Not enough test ETH to pay the network fee');
}

// ---------------------------------------------------------------------------
console.log('check-7702: set-code on an OP-stack network (Base Sepolia) pays the layer 1 data fee');
// ---------------------------------------------------------------------------
{
  // The unsigned type-0x04 bytes the oracle is given equal ethers' unsignedSerialized.
  const stubAuth = { chainId: 84532n, address: PINNED, nonce: 8n, yParity: 1, r: SET_CODE_L1_FEE_STUB_R, s: SET_CODE_L1_FEE_STUB_S };
  const fields = { chainId: 84532n, nonce: 7n, maxPriorityFeePerGas: 1_000_000n, maxFeePerGas: 3_000_000n, gasLimit: 86_000n, to: OWNER_0 };
  const mine = ethers.hexlify(serializeUnsignedSetCode({ ...fields, authorizations: [stubAuth] }));
  const theirs = ethers.Transaction.from({
    type: 4, ...fields, value: 0n, data: '0x', accessList: [],
    authorizationList: [{ chainId: 84532n, address: PINNED, nonce: 8n, signature: { r: ethers.hexlify(SET_CODE_L1_FEE_STUB_R), s: ethers.hexlify(SET_CODE_L1_FEE_STUB_S), yParity: 1 } }],
  }).unsignedSerialized;
  check('serializeUnsignedSetCode = ethers Transaction(type 4).unsignedSerialized, byte for byte', mine === theirs, `${mine.slice(0, 40)} vs ${theirs.slice(0, 40)}`);
  check('stub r and s are 32 incompressible-looking bytes (keccak digests), not repeated patterns',
    SET_CODE_L1_FEE_STUB_R.length === 32 && SET_CODE_L1_FEE_STUB_S.length === 32 && new Set(SET_CODE_L1_FEE_STUB_R).size > 20 && new Set(SET_CODE_L1_FEE_STUB_S).size > 20);

  const oracle = { l1Fee: 6_000_000_000n, operatorFee: 0n, calls: [] };
  const node = fake7702Node({ chainIdHex: '0x14a34', nonce: 7n, oracle });
  const transportFor = () => node;
  const quote = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 84532n, transportFor });
  check('Base Sepolia upgrade quote: L1 estimate from the oracle, reserve = estimate + 50%, included in the fee',
    quote.opStack?.l1DataFeeEstimate === 6_000_000_000n && quote.opStack.l1DataFee === 9_000_000_000n && quote.fee === quote.gasLimit * quote.maxFeePerGas + 9_000_000_000n);
  const priced = oracle.calls.find((d) => d.startsWith(ethers.id('getL1Fee(bytes)').slice(0, 10)));
  const [pricedBytes] = ethers.AbiCoder.defaultAbiCoder().decode(['bytes'], '0x' + priced.slice(10));
  const pricedTx = ethers.Transaction.from(pricedBytes);
  check('the oracle priced the EXACT unsigned type-0x04 transaction that will be signed (tuple → pinned delegate, nonce + 1; stub signature)',
    pricedBytes.startsWith('0x04') && pricedTx.type === 4 && pricedTx.to === OWNER_0 && pricedTx.nonce === 7 && pricedTx.gasLimit === quote.gasLimit && pricedTx.maxFeePerGas === quote.maxFeePerGas &&
      pricedTx.authorizationList[0].address === PINNED && pricedTx.authorizationList[0].nonce === 8n && pricedTx.authorizationList[0].signature.yParity === 1 && quote.opStack.unsignedTxBytes === ethers.getBytes(pricedBytes).length);
  const sent = await sendSetCodeTx(NODE_URL, owner, quote, null, { transportFor });
  const signedTx = ethers.Transaction.from(node.raws.at(-1));
  check('the signed transaction differs from the priced one only in the signatures (same unsigned fields)',
    signedTx.type === 4 && signedTx.nonce === 7 && signedTx.gasLimit === quote.gasLimit && signedTx.authorizationList[0].address === PINNED && Boolean(sent.txid));
  check('the signed bytes are within 2 bytes of the priced unsigned bytes + 65 (the sender signature the oracle\'s +68 stands for)',
    Math.abs(ethers.getBytes(node.raws.at(-1)).length - (quote.opStack.unsignedTxBytes + 65)) <= 2, String(ethers.getBytes(node.raws.at(-1)).length - quote.opStack.unsignedTxBytes));
  const revokeOracle = { l1Fee: 5_000_000_000n, operatorFee: 7n, calls: [] };
  const rnode = fake7702Node({ chainIdHex: '0x14a34', nonce: 3n, oracle: revokeOracle, code: { [OWNER_0.toLowerCase()]: indicator(PINNED) } });
  const revoke = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'revoke', expectedChainId: 84532n, transportFor: () => rnode });
  check('Base Sepolia revoke quote also pays it, operator fee included when non-zero',
    revoke.opStack?.l1DataFee === 7_500_000_000n && revoke.opStack.operatorFee === 7n && revoke.fee === revoke.gasLimit * revoke.maxFeePerGas + 7_500_000_007n);
  await checkRejects('an oracle failure refuses the quote (the full fee would be unknown)',
    () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 84532n, transportFor: () => fake7702Node({ chainIdHex: '0x14a34', oracle: { fail: true, calls: [] } }) }),
    'Nothing was signed');
  const tight = fake7702Node({ chainIdHex: '0x14a34', oracle: { l1Fee: 6_000_000_000n, calls: [] }, balance: 86_000n * 3_000_000_000n });
  await checkRejects('a balance that covers gas × maxFee but not the L1 reserve is refused', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 84532n, transportFor: () => tight }), 'Not enough test ETH');
  const sep = fake7702Node({ chainIdHex: '0xaa36a7', nonce: 7n, oracle: { l1Fee: 1n, calls: [] } });
  const sepQuote = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: 11155111n, transportFor: () => sep });
  check('Ethereum Sepolia: no oracle call, no opStack field, fee = gas × maxFee as before', !('opStack' in sepQuote) && sepQuote.fee === sepQuote.gasLimit * sepQuote.maxFeePerGas && !sep.calls.some((c) => c.method === 'eth_call'));
  const screen = readFileSync(new URL('../src/screens/UpgradeAccountScreen.tsx', import.meta.url), 'utf8');
  check('UpgradeAccountScreen shows the layer 1 data fee line when the quote has one', /quote\.opStack \? \([\s\S]{0,400}Layer 1 data fee \(estimate\)/.test(screen));
}

// ---------------------------------------------------------------------------
console.log('check-7702: a network where the Kernel v3.3 delegate has no code (a network the user added)');
// ---------------------------------------------------------------------------
// Hoodi: first added as a custom test network (emulator pass, 2026-10-10),
// a BUILT-IN test profile since phase 18 item 1 with kernelV33Verified
// false: eth_getCode for the delegate 0xd6CE…5b28 answered 0x on
// rpc.hoodi.ethpandaops.io (2026-10-10) and on both Hoodi candidates
// (2026-10-11 UTC), which the fake node reproduces. A network the user adds
// gets the same treatment (custom profiles are never Kernel-verified).
const HOODI_HEX = '0x88bb0';
const HOODI_ID = 560048n;
{
  const hoodi = evmProfileByCaip2('eip155:560048');
  check('Hoodi is a built-in test profile without a verified Kernel deployment (phase 18)',
    hoodi?.label === 'Hoodi' && hoodi.testnet === true && hoodi.kernelV33Verified === false && hoodi.custom === undefined &&
      customNetworkProfile({ chainId: '17000', name: 'Holesky', rpcUrl: 'https://rpc.holesky.example', nativeSymbol: 'ETH', nativeDecimals: 18, explorerUrl: null, testnet: true, blockTimeMs: 12000, addedAt: 1 }).kernelV33Verified === false);
}
{
  check('the refusal sentence (exact)', kernelDelegateMissingMessage('Hoodi') ===
    'The Kernel v3.3 code this upgrade points to is not deployed on Hoodi, so delegating to it would leave your address pointing at nothing. Nothing was signed.');
  const node = fake7702Node({ chainIdHex: HOODI_HEX, nonce: 4n, delegateCode: '0x' });
  await checkRejects('upgrade quote on Hoodi refused: the delegate has no code there',
    () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: HOODI_ID, transportFor: () => node }),
    kernelDelegateMissingMessage('Hoodi'));
  const methods = node.calls.map((c) => c.method);
  check('…the code was read for the pinned delegate at latest, and nothing after it (no nonce, fee or balance read; nothing broadcast)',
    node.calls.some((c) => c.method === 'eth_getCode' && same(c.params[0], PINNED) && c.params[1] === 'latest') &&
      !methods.includes('eth_getTransactionCount') && !methods.includes('eth_getBalance') && node.raws.length === 0, methods.join(','));
  check('…and the result is remembered for the chain (no code)', walletDelegateDeployed(HOODI_ID) === false && walletDelegateDeployed('560048') === false);
  for (const empty of ['0x0', '0x00']) {
    const n = fake7702Node({ chainIdHex: HOODI_HEX, delegateCode: empty });
    await checkRejects(`an eth_getCode answer of ${empty} counts as no code`,
      () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: HOODI_ID, transportFor: () => n }), 'is not deployed on Hoodi');
  }
  const garbled = fake7702Node({ chainIdHex: HOODI_HEX, delegateCode: null });
  garbled.code[PINNED.toLowerCase()] = { not: 'hex' };
  await checkRejects('an unreadable answer refuses the quote too (never assumed deployed)',
    () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: HOODI_ID, transportFor: () => garbled }),
    'Could not read whether the Kernel v3.3 code this upgrade points to is deployed on Hoodi. Nothing was signed.');
  // Revoking never depends on the delegate (it names the zero address).
  for (const [label, delegate] of [['the pinned Kernel', PINNED], ['a foreign delegate', FOREIGN]]) {
    const n = fake7702Node({ chainIdHex: HOODI_HEX, nonce: 9n, delegateCode: '0x', code: { [OWNER_0.toLowerCase()]: indicator(delegate) } });
    const q = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'revoke', expectedChainId: HOODI_ID, transportFor: () => n });
    check(`revoking on Hoodi (account delegated to ${label}) is still quoted: zero-address tuple`, q.delegate === ZERO_ADDRESS && q.chainId === HOODI_ID);
  }
  // The same quote where the delegate HAS code goes through (control).
  const ok = fake7702Node({ chainIdHex: HOODI_HEX, nonce: 4n });
  const q = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: HOODI_ID, transportFor: () => ok });
  check('control: with the delegate deployed the Hoodi upgrade quote is prepared (and remembered as deployed)', same(q.delegate, PINNED) && walletDelegateDeployed(HOODI_ID) === true);

  // The smart-account path (aa.ts prepareAaCalls on a kernel-7702 bundle)
  // refuses the same way: an owner recorded for the upgrade before the
  // network's delegate was checked must not carry a tuple to code-less code.
  {
    const missing = fake7702Node({ chainIdHex: HOODI_HEX, nonce: 4n, delegateCode: '0x' });
    const { bundle: hb } = bundle7702({ node: missing, chainId: HOODI_ID });
    await checkRejects('aa.ts: a kernel-7702 quote on Hoodi is refused when the delegate has no code there (no bundler contact)',
      () => prepareAaSend(hb, OWNER_0, ethers.getAddress(RECIPIENT), 1000n), 'is not deployed on Hoodi');
    check('…and that refusal came before any bundler request', missing.calls.some((c) => c.method === 'eth_getCode'));
    const present = fake7702Node({ chainIdHex: HOODI_HEX, nonce: 4n });
    const { bundle: hb2 } = bundle7702({ node: present, chainId: HOODI_ID });
    const hq = await prepareAaSend(hb2, OWNER_0, ethers.getAddress(RECIPIENT), 1000n);
    check('control: with the delegate deployed on Hoodi the kernel-7702 quote announces the upgrade', hq.eip7702?.upgrade === true && same(hq.eip7702.delegate, PINNED));
  }
  // The status read fills the per-chain fact the screens use.
  invalidateAccountDelegation();
  const statusNode = fake7702Node({ chainIdHex: HOODI_HEX, delegateCode: '0x' });
  const st = await readAccountDelegation(NODE_URL, OWNER_0, { chainId: HOODI_ID, transportFor: () => statusNode });
  check('readAccountDelegation on Hoodi: status plain, and the delegate recorded as not deployed there', st.kind === 'plain' && walletDelegateDeployed(HOODI_ID) === false);
  const before = statusNode.calls.length;
  await readAccountDelegation(NODE_URL, OWNER_0, { chainId: HOODI_ID, transportFor: () => statusNode });
  check('…a cached status makes no request (the delegate fact is cached per chain)', statusNode.calls.length === before);
  const brokenDelegateRead = fake7702Node({ chainIdHex: HOODI_HEX, delegateCode: null });
  brokenDelegateRead.code[PINNED.toLowerCase()] = 42;
  invalidateAccountDelegation();
  const st2 = await readAccountDelegation(NODE_URL, OWNER_0, { chainId: HOODI_ID, transportFor: () => brokenDelegateRead });
  check('a failed delegate read never fails the status read; the fact stays unknown', st2.kind === 'plain' && walletDelegateDeployed(HOODI_ID) === undefined);
  invalidateAccountDelegation();
  const sepStatusNode = fake7702Node({ chainIdHex: '0xaa36a7' });
  await readAccountDelegation(NODE_URL, OWNER_0, { chainId: 11155111n, transportFor: () => sepStatusNode });
  check('on Sepolia the delegate is recorded as deployed', walletDelegateDeployed(11155111n) === true);
  invalidateAccountDelegation();

  check('offered: deployed → yes; known missing → no, even on a verified profile; unknown → only on a verified profile',
    upgradeActionsOffered({ kernelV33Verified: false, delegateDeployed: true }) === true &&
      upgradeActionsOffered({ kernelV33Verified: true, delegateDeployed: false }) === false &&
      upgradeActionsOffered({ kernelV33Verified: false, delegateDeployed: false }) === false &&
      upgradeActionsOffered({ kernelV33Verified: false, delegateDeployed: undefined }) === false &&
      upgradeActionsOffered({ kernelV33Verified: true, delegateDeployed: undefined }) === true);
  check('Home link: hidden only when the delegate is known missing AND there is no delegation to review or undo',
    upgradeLinkShown({ delegateDeployed: false, status: { kind: 'plain' } }) === false &&
      upgradeLinkShown({ delegateDeployed: false, status: { kind: 'other', delegate: FOREIGN } }) === true &&
      upgradeLinkShown({ delegateDeployed: false, status: { kind: 'kernel-v3.3', delegate: PINNED } }) === true &&
      upgradeLinkShown({ delegateDeployed: false, status: null }) === true &&
      upgradeLinkShown({ delegateDeployed: undefined, status: { kind: 'plain' } }) === true &&
      upgradeLinkShown({ delegateDeployed: true, status: { kind: 'plain' } }) === true);
  check('the screen sentences (exact)',
    upgradeNotAvailableText('Hoodi') ===
      'Not available on this network: the Kernel v3.3 code this upgrade points to (0xd6CE…5b28) is not deployed on Hoodi, so delegating to it would leave your address pointing at nothing. The wallet does not offer the upgrade here. Undoing an existing delegation stays available.' &&
      upgradeAvailabilityUnknownText('Hoodi') ===
        'The upgrade is not offered yet: the wallet could not check whether the Kernel v3.3 code this upgrade points to is deployed on Hoodi. Tap Refresh status to check again.' &&
      catalogEnglish('upgrade.pendingNotDeployed').includes('Cancel it so no smart-account send carries it.'));

  // Source: both upgrade actions (and "Use this upgraded account") sit
  // behind upgradeOffered; revoke does not; Home uses upgradeLinkShown.
  const screen = readFileSync(new URL('../src/screens/UpgradeAccountScreen.tsx', import.meta.url), 'utf8');
  const plainBlock = screen.slice(screen.indexOf("{status?.kind === 'plain' && upgradeOffered ? ("), screen.indexOf("{status?.kind === 'kernel-v3.3' && !optedIn && upgradeOffered ? ("));
  check('Upgrade screen: "with the next smart-account send" and "now with a transaction" render only when upgradeOffered',
    plainBlock.includes('title="Upgrade with the next smart-account send"') && plainBlock.includes('title="Upgrade now with a transaction"') &&
      screen.split('title="Upgrade with the next smart-account send"').length === 2 && screen.split('title="Upgrade now with a transaction"').length === 2 &&
      screen.includes('const upgradeOffered = upgradeActionsOffered({ kernelV33Verified: evmChain.kernelV33Verified, delegateDeployed });'));
  check('Upgrade screen: the not-available status and the unknown sentence are shown; the explanation (batching, sponsored gas) only where offered',
    screen.includes('{delegateDeployed === false ? (\n        <WarningBox>{upgradeNotAvailableText(evmChain.label)}</WarningBox>') &&
      screen.includes('upgradeAvailabilityUnknownText(evmChain.label)') &&
      // The screen shows the explanation through upgradeExplanationText(): the string table's entry with the pinned
      // delegate's short address put in.
      screen.includes('{upgradeOffered ? <Text style={[styles.body, { color: theme.text }]}>{upgradeExplanationText()}</Text> : null}') &&
      upgradeExplanationText() === catalogEnglish('upgrade.explanation.addressStays', { contract: `${PINNED.slice(0, 6)}…${PINNED.slice(-4)}` }));
  check('Upgrade screen: "Use this upgraded account" needs upgradeOffered; Revoke does not',
    screen.includes("{status?.kind === 'kernel-v3.3' && !optedIn && upgradeOffered ? (") &&
      screen.includes("{status?.kind === 'kernel-v3.3' || status?.kind === 'other' ? ("));
  const home = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  // noKey = watchOnly || multisig (phase 18 item 3: a multisig account is
  // never offered the upgrade either).
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home: the Upgrade link follows upgradeLinkShown for the active chain',
    home.includes('{upgradeLinkShown({ delegateDeployed: walletDelegateDeployed(evmChain.chainIdDecimal), status: delegation.status }) ? (\n            <>\n              {isEvm && !noKey\n                ? cardLink(\n                    \'upgrade\','));
}

// Mutation: prepareSetCodeTx without the delegate-code check must be caught.
{
  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-7702-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  const rel = 'src/wallet/delegation.ts';
  const original = readFileSync(join(HERE, '..', rel), 'utf8');
  const anchor = 'if (!deployed) throw new Error(kernelDelegateMissingMessage(networkNameFor(chainId)));';
  if (!original.includes(anchor)) throw new Error('mutation anchor not found');
  const dir = dirname(join(HERE, '..', rel));
  const source = original
    .replace(anchor, '')
    .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(dir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  const file = join(MUTANT_DIR, 'm1-delegation.ts');
  writeFileSync(file, source);
  const mutant = await import(pathToFileURL(file).href);
  const node = fake7702Node({ chainIdHex: HOODI_HEX, nonce: 4n, delegateCode: '0x' });
  let quoted = null;
  try {
    quoted = await mutant.prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: HOODI_ID, transportFor: () => node });
  } catch {
    quoted = null;
  }
  check('mutant (delegate-code check skipped) is caught: it quotes an upgrade to a delegate with no code', quoted !== null && same(quoted.delegate, PINNED));
}
setCustomEvmProfiles([]);

// ---------------------------------------------------------------------------
console.log('check-7702: "Revoke upgrade" — zero-address tuple');
// ---------------------------------------------------------------------------
{
  for (const [label, delegate] of [['our Kernel delegate', PINNED], ['a foreign delegate', FOREIGN]]) {
    const node = fake7702Node({ chainIdHex: '0xaa36a7', nonce: 12n, code: { [OWNER_0.toLowerCase()]: indicator(delegate) } });
    const transportFor = () => node;
    const quote = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'revoke', expectedChainId: 11155111n, transportFor });
    check(`revoke (${label}): delegate = zero address, tuple nonce 13 = tx nonce 12 + 1`, quote.delegate === ZERO_ADDRESS && quote.authorizationNonce === 13n);
    await sendSetCodeTx(NODE_URL, owner, quote, EXPLORER, { transportFor });
    const tx = ethers.Transaction.from(node.raws[0]);
    const auth = tx.authorizationList[0];
    check(`revoke (${label}) decoded by ethers: type 4, to self, tuple → 0x0…0, nonce rule, authority = account`, tx.type === 4 && tx.to === OWNER_0 && auth.address === ZERO_ADDRESS && auth.nonce === BigInt(tx.nonce) + 1n && auth.chainId === 11155111n && ethers.verifyAuthorization(auth, auth.signature) === OWNER_0);
    // Phase 29 item 1 (c) (pass p28-emu5 finding 5): what the revoke confirm's own sentence says, read from the
    // transaction and the requests: 0 ETH to the account itself with empty data, one tuple, and no pre-flight
    // simulation (no eth_call and no eth_estimateGas on this layer-1 network, where no fee oracle is asked either).
    check(`revoke (${label}): value 0 and empty data to the account itself, one tuple; no eth_call or eth_estimateGas was sent`,
      tx.value === 0n && tx.data === '0x' && tx.authorizationList.length === 1 &&
        !node.calls.some((c) => c.method === 'eth_call' || c.method === 'eth_estimateGas'), JSON.stringify(node.calls.map((c) => c.method)));
  }
  // The revoke confirm's own no-simulation sentence (until phase 29 it showed the upgrade's, which says the
  // transaction installs code).
  check('phase 29 item 1 (c): the revocation\'s no-simulation sentence, exact, and not the upgrade\'s',
    catalogEnglish('upgrade.noSimulation.revoke') === 'No pre-flight simulation: this transaction removes the code at your address before its call runs, and a simulation would run against the code that is there now, so it could not show what removing it does. The transaction sends 0 ETH to yourself; only the network fee is spent.' &&
      !catalogEnglish('upgrade.noSimulation.revoke').includes('installs') && !catalogEnglish('upgrade.noSimulation.revoke').includes('upgrade') &&
      catalogEnglish('upgrade.noSimulation.revoke') !== catalogEnglish('upgrade.noSimulation.upgrade'));
  const upgradeScreenSrc = readFileSync(new URL('../src/screens/UpgradeAccountScreen.tsx', import.meta.url), 'utf8');
  const pick = "{upgrade ? t('upgrade.noSimulation.upgrade') : t('upgrade.noSimulation.revoke')}";
  const noteOk = (src) => src.includes(pick) &&
    (src.match(/t\('upgrade\.noSimulation\.upgrade'\)/g) ?? []).length === 1 && (src.match(/t\('upgrade\.noSimulation\.revoke'\)/g) ?? []).length === 1;
  check('phase 29 item 1 (c): the confirm shows the upgrade\'s sentence for an upgrade and the revocation\'s for a revocation, nowhere else', noteOk(upgradeScreenSrc));
  check('phase 29 item 1 (c) (mutant): the revoke confirm showing the upgrade\'s sentence again is caught',
    !noteOk(upgradeScreenSrc.replace(pick, "{t('upgrade.noSimulation.upgrade')}")));
  await checkRejects('revoke refused for a plain account (nothing to undo)', () => prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'revoke', expectedChainId: 11155111n, transportFor: () => fake7702Node({ chainIdHex: '0xaa36a7' }) }), 'nothing to undo');
}

// ---------------------------------------------------------------------------
console.log('check-7702: the set-code broadcast follows the regular transaction\'s outcome rules (slice p33-21a)');
// ---------------------------------------------------------------------------
// sendSetCodeTx broadcasts through send.ts broadcastUnlisted (broadcastRecorded with no pending record and no spend):
// no usable answer (a time-out, an HTTP 5xx, a dropped connection) is an unknown outcome, never "not sent"; an error
// answer is "not sent" only when nothing shows that the node holds the transaction ("already known" = accepted with no
// further request; otherwise one eth_getTransactionByHash for the device-computed hash: found = accepted, null = a
// refusal with the original error, a failed lookup after "nonce too low" = an open outcome); after an unknown or open
// outcome the same quote, or the same signed transaction, is refused before it is broadcast again. The engine's real
// httpTransport over a fake fetch in front of the fake 7702 node; stand-ins only.
{
  const { httpTransport, BROADCAST_TIMEOUT_MS } = await import('@shiba-wallet/chains-evm');
  const send = await import('../src/wallet/send.ts');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const spending = await import('../src/wallet/spending-policy.ts');
  const { PENDING_TX_KEY } = await import('../src/wallet/pending-transactions.ts');
  const NOT_SENT = /not sent|nothing was sent|could not be sent|was not sent/i;
  const SEP = 11155111n;
  const rpcError = (message) => ({ error: { code: -32000, message } });
  const found = (hash) => ({ result: { hash, blockNumber: null, nonce: '0x0' } });
  // A fetch over a fake 7702 node. `onBroadcast(hash)` answers eth_sendRawTransaction: a JSON-RPC body ({ result } or
  // { error }), 'silent' (never answers), 'drop' (the fetch rejects) or { status } (an HTTP error status).
  // `onLookup(hash)` answers eth_getTransactionByHash. Every request is recorded by method.
  function setCodeFetch(node, onBroadcast, onLookup) {
    const seen = [];
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      seen.push({ method, params });
      const answer = (body) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, ...body }) });
      if (method === 'eth_sendRawTransaction') {
        const r = onBroadcast(ethers.keccak256(params[0]).toLowerCase());
        if (r === 'silent') return new Promise(() => undefined);
        if (r === 'drop') throw new TypeError('fetch failed');
        if (r && typeof r.status === 'number') return { ok: false, status: r.status, json: async () => ({}) };
        return answer(r);
      }
      if (method === 'eth_getTransactionByHash') return answer(onLookup(params[0]));
      try {
        return answer({ result: await node(method, params) });
      } catch (e) {
        return answer({ error: { code: -32000, message: e.message } });
      }
    };
    const methods = () => seen.map((x) => x.method);
    const count = (m) => seen.filter((x) => x.method === m).length;
    const broadcastHash = () => {
      const b = seen.find((x) => x.method === 'eth_sendRawTransaction');
      return b ? ethers.keccak256(b.params[0]).toLowerCase() : null;
    };
    return { fetchFn, seen, methods, count, broadcastHash };
  }
  const pendingStore = memoryStore();
  send.setPendingRecordStore(pendingStore);
  const spendStore = memoryStore();
  const scope = { chain: SEPOLIA, owner: OWNER_0 };
  await spending.saveSpendingPolicy(scope, { token: spending.NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 10n ** 18n, windowSeconds: 86400, countFees: true }, [spending.NATIVE_TOKEN], { store: spendStore });
  const uninstallSpending = spending.installSpendingRecorder(spendStore);
  let accepted = 0;
  const offAccepted = send.addSendAcceptedListener(() => (accepted += 1));
  let invalidations = 0;
  const offInvalidated = subscribeDelegation(() => (invalidations += 1));
  // Each case: a fresh quote at its own nonce (so its own hash), the delegation status read into the session cache
  // first, then sendSetCodeTx through `f`. `again` (optional) sends the same quote a second time through a fresh fetch.
  let nextNonce = 40n;
  const run = async (onBroadcast, onLookup, { action = 'upgrade', timeoutMs } = {}) => {
    const nonce = nextNonce;
    nextNonce += 1n;
    const quoteNode = fake7702Node({ chainIdHex: '0xaa36a7', nonce, code: action === 'revoke' ? { [OWNER_0.toLowerCase()]: indicator(PINNED) } : {} });
    const quote = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action, expectedChainId: SEP, transportFor: () => quoteNode });
    invalidateAccountDelegation();
    await readAccountDelegation(NODE_URL, OWNER_0, { chainId: SEP, transportFor: () => quoteNode });
    const cachedBefore = cachedAccountDelegation(NODE_URL, OWNER_0, SEP) !== undefined;
    const f = setCodeFetch(fake7702Node({ chainIdHex: '0xaa36a7', nonce }), onBroadcast, onLookup);
    const transportFor = () => httpTransport(NODE_URL, f.fetchFn, timeoutMs !== undefined ? { broadcastTimeoutMs: timeoutMs } : {});
    const acceptedBefore = accepted;
    const invalidationsBefore = invalidations;
    let result = null;
    let error = null;
    try {
      result = await sendSetCodeTx(NODE_URL, owner, quote, EXPLORER, { transportFor });
    } catch (e) {
      error = e;
    }
    return {
      quote, f, result, error, hash: f.broadcastHash(), transportFor,
      cacheDropped: cachedBefore && cachedAccountDelegation(NODE_URL, OWNER_0, SEP) === undefined,
      notified: accepted - acceptedBefore,
      invalidated: invalidations - invalidationsBefore,
    };
  };
  const sendAgain = async (quote) => {
    const f = setCodeFetch(fake7702Node({ chainIdHex: '0xaa36a7', nonce: quote.nonce }), (h) => ({ result: h }), () => ({ result: null }));
    const error = await sendSetCodeTx(NODE_URL, owner, quote, EXPLORER, { transportFor: () => httpTransport(NODE_URL, f.fetchFn) }).then(() => null, (e) => e);
    return { f, error };
  };
  const refusedAgainUnsent = (again) =>
    again.error?.name === 'BroadcastAlreadyHandedOverError' && again.error.listed === false &&
    again.error.message === catalogEnglish('broadcast.handedOverUnlisted') &&
    again.f.count('eth_sendRawTransaction') === 0 && again.f.count('eth_getTransactionByHash') === 0 &&
    again.f.seen.length === 1 && again.f.seen[0].method === 'eth_chainId';

  // 1. An ordinary acceptance: the node's hash, the cache dropped, Home told.
  const a = await run((h) => ({ result: h }), () => { throw new Error('no lookup expected'); });
  check('p33-21a: an ordinary acceptance returns the node\'s hash with its explorer link; no lookup',
    a.error === null && a.result?.txid === a.hash && a.result.explorerUrl === EXPLORER + a.hash && a.f.count('eth_getTransactionByHash') === 0, String(a.error?.message));
  check('…the delegation status cache was dropped (subscribers told) and Home was told once', a.cacheDropped && a.invalidated >= 1 && a.notified === 1);

  // 2. "already known": accepted with no further request.
  const b = await run(() => rpcError('already known'), () => { throw new Error('no lookup expected'); });
  check('p33-21a: "already known" counts as accepted: the device-computed hash is returned (keccak256 of the signed bytes)',
    b.error === null && b.result?.txid === b.hash && b.result.explorerUrl === EXPLORER + b.hash, String(b.error?.message));
  check('…with no further request (the chain id, the broadcast, nothing after it)',
    JSON.stringify(b.f.methods()) === JSON.stringify(['eth_chainId', 'eth_sendRawTransaction']));
  check('…and the post-acceptance steps ran: cache dropped, Home told once', b.cacheDropped && b.notified === 1);

  // 3. Another error, the transaction found by its hash: accepted.
  const c = await run(() => rpcError('internal error'), (h) => found(h));
  check('p33-21a: another error answer, then the transaction found by its hash: accepted under the device-computed hash',
    c.error === null && c.result?.txid === c.hash, String(c.error?.message));
  check('…exactly one lookup, of that hash, at the same node', c.f.count('eth_getTransactionByHash') === 1 && c.f.seen.find((x) => x.method === 'eth_getTransactionByHash').params[0] === c.hash);
  check('…and the post-acceptance steps ran: cache dropped, Home told once', c.cacheDropped && c.notified === 1);

  // 4. An error with a null lookup: a refusal with the original error, unchanged.
  const d = await run(() => rpcError('transaction underpriced'), () => ({ result: null }));
  check('p33-21a: an error answer, then null: a refusal with the node\'s error unchanged (its translation applies)',
    d.error?.message === 'RPC error -32000: transaction underpriced (eth_sendRawTransaction)' && d.error.name === 'Error' &&
      send.describeSendError(d.error, 'test ETH', 'test ETH').title === send.TX_UNDERPRICED_TITLE && d.f.count('eth_getTransactionByHash') === 1);
  check('…no acceptance steps: the cache kept, Home not told (as before the slice)', !d.cacheDropped && d.notified === 0 && d.invalidated === 0);
  const dAgain = await sendAgain(d.quote);
  check('…and the refused quote stays usable: a second approval is broadcast and accepted', dAgain.error === null && dAgain.f.count('eth_sendRawTransaction') === 1, String(dAgain.error?.message));

  // 5. "nonce too low" with a failed lookup: the open outcome.
  const e5 = await run(() => rpcError('nonce too low: next nonce 45, tx nonce 44'), () => rpcError('header not found'));
  check('p33-21a: "nonce too low", then the lookup failed: BroadcastOutcomeUnknownError (reason nonce-used), not listed, under the device hash and the chain',
    e5.error?.name === 'BroadcastOutcomeUnknownError' && e5.error.reason === 'nonce-used' && e5.error.kind === 'tx' && e5.error.recorded === false &&
      e5.error.hash === e5.hash && e5.error.chain === SEPOLIA, String(e5.error?.message));
  check('…its message is the unlisted nonce-used sentence; the technical line keeps the node\'s answer and why the lookup failed',
    e5.error?.message === catalogEnglish('broadcast.tx.nonceUsedUnlisted') && /nonce too low/.test(e5.error.technical) && /header not found/.test(e5.error.technical));
  check('…the cache was dropped (the truth may have changed); Home not told', e5.cacheDropped && e5.invalidated >= 1 && e5.notified === 0);
  const d5 = send.describeSendError(e5.error, 'test ETH', 'test ETH');
  check('…described with the nonce-used title and the unlisted sentence, the hash in the technical line, never "not sent"',
    d5.title === catalogEnglish('broadcast.nonceUsed.title') && d5.detail.startsWith(catalogEnglish('broadcast.tx.nonceUsedUnlisted')) &&
      d5.detail.includes(e5.hash ?? '#') && !NOT_SENT.test(d5.title + d5.detail), d5.detail);
  const e5again = await sendAgain(e5.quote);
  check('…the same quote a second time is refused before it is broadcast (one request: the chain-id check before signing)', refusedAgainUnsent(e5again), JSON.stringify(e5again.f.methods()));

  // 6. A time-out (the engine's bound, shortened for the check).
  const g = await run(() => 'silent', () => { throw new Error('no lookup expected'); }, { timeoutMs: 30 });
  check('p33-21a: no answer within the bound: BroadcastOutcomeUnknownError (reason timeout), not listed, never a lookup',
    g.error?.name === 'BroadcastOutcomeUnknownError' && g.error.reason === 'timeout' && g.error.recorded === false && g.error.hash === g.hash &&
      g.error.chain === SEPOLIA && g.f.count('eth_getTransactionByHash') === 0, String(g.error?.message));
  check('…its message is the unlisted time-out sentence (it names the 60-second bound the app uses)',
    g.error?.message === catalogEnglish('broadcast.tx.unknownUnlisted', { seconds: 60 }) && BROADCAST_TIMEOUT_MS === 60_000);
  const dg = send.describeSendError(g.error, 'test ETH', 'test ETH');
  check('…described as "No answer from the network in time." with the unlisted sentence, never "not sent"',
    dg.title === catalogEnglish('broadcast.unknown.title') && dg.detail.startsWith(catalogEnglish('broadcast.tx.unknownUnlisted', { seconds: 60 })) && !NOT_SENT.test(dg.title + dg.detail));
  check('…the cache was dropped; Home not told', g.cacheDropped && g.notified === 0);
  check('…the same quote a second time is refused before it is broadcast', refusedAgainUnsent(await sendAgain(g.quote)));

  // 7. An HTTP 5xx.
  const h = await run(() => ({ status: 502 }), () => { throw new Error('no lookup expected'); });
  check('p33-21a: HTTP 502: BroadcastOutcomeUnknownError (reason server-error), not listed, the open unlisted sentence',
    h.error?.name === 'BroadcastOutcomeUnknownError' && h.error.reason === 'server-error' && h.error.recorded === false &&
      h.error.message === catalogEnglish('broadcast.tx.openUnlisted') && h.f.count('eth_getTransactionByHash') === 0, String(h.error?.message));
  const dh = send.describeSendError(h.error, 'test ETH', 'test ETH');
  check('…described as "No usable answer from the network.", never "not sent"', dh.title === catalogEnglish('broadcast.open.title') && dh.detail.startsWith(catalogEnglish('broadcast.tx.openUnlisted')) && !NOT_SENT.test(dh.title + dh.detail));
  check('…the cache was dropped; Home not told', h.cacheDropped && h.notified === 0);
  check('…the same quote a second time is refused before it is broadcast', refusedAgainUnsent(await sendAgain(h.quote)));

  // 8. A dropped connection.
  const k = await run(() => 'drop', () => { throw new Error('no lookup expected'); });
  check('p33-21a: a dropped connection: BroadcastOutcomeUnknownError (reason connection), not listed, the open unlisted sentence',
    k.error?.name === 'BroadcastOutcomeUnknownError' && k.error.reason === 'connection' && k.error.recorded === false &&
      k.error.message === catalogEnglish('broadcast.tx.openUnlisted') && /fetch failed/.test(k.error.technical), String(k.error?.message));
  check('…the cache was dropped; Home not told', k.cacheDropped && k.notified === 0);
  const kAgain = await sendAgain(k.quote);
  check('…the same quote a second time is refused before it is broadcast', refusedAgainUnsent(kAgain));
  const dk = send.describeSendError(kAgain.error, 'test ETH', 'test ETH');
  check('…that refusal is described under "Already handed to the network once." with the sentence that names no list on this phone',
    dk.title === catalogEnglish('broadcast.handedOver.title') && dk.detail === catalogEnglish('broadcast.handedOverUnlisted') && !/Pending on this phone/.test(dk.detail));
  // The identical transaction from a fresh quote object (same nonce, fees and tuple: the same signed bytes).
  const twinNode = fake7702Node({ chainIdHex: '0xaa36a7', nonce: k.quote.nonce });
  const twin = await prepareSetCodeTx({ url: NODE_URL, from: OWNER_0, action: 'upgrade', expectedChainId: SEP, transportFor: () => twinNode });
  const twinAgain = await sendAgain(twin);
  check('…nor is the identical transaction from a fresh quote object (refused by its signed hash)', twin !== k.quote && refusedAgainUnsent(twinAgain));

  // 9. A revocation goes through the same rule.
  const r = await run(() => rpcError('nonce too low'), (hh) => found(hh), { action: 'revoke' });
  check('p33-21a: a revocation answered "nonce too low" but found by its hash: accepted, the tuple names the zero address, cache dropped, Home told',
    r.error === null && r.result?.txid === r.hash && r.cacheDropped && r.notified === 1 &&
      ethers.Transaction.from(r.f.seen.find((x) => x.method === 'eth_sendRawTransaction').params[0]).authorizationList[0].address === ZERO_ADDRESS, String(r.error?.message));

  // 10. What the slice keeps: no pending record, no spending count.
  await spending.flushSpendingWrites();
  check('p33-21a: no case wrote a pending record (the card cannot speed up or cancel a set-code transaction)', !pendingStore._map.has(PENDING_TX_KEY));
  check('…and no case counted a spend, even under a native limit that counts fees (as before the slice)', (await spending.listSpendRecords(scope, spendStore)).records.length === 0);

  // 11. The Upgrade screen (source): an unknown or open outcome leaves the confirm and drops the quote, as Send does.
  const upSrc = readFileSync(new URL('../src/screens/UpgradeAccountScreen.tsx', import.meta.url), 'utf8');
  const upCatch = (src) => {
    const start = src.indexOf('sendSetCodeTx(url, signer, quote, evmChain.explorerTxBase),');
    const c = src.indexOf('    } catch (e) {', start);
    return start === -1 || c === -1 ? '' : src.slice(c, src.indexOf('\n  };\n', c));
  };
  const upOk = (src) => {
    const body = upCatch(src);
    return src.includes("import { isBroadcastOutcomeUnknown } from '../wallet/broadcast-outcome';") &&
      body.startsWith('    } catch (e) {\n      const { title, detail } = describeSendError(e, evmChain.displaySymbol, evmChain.displaySymbol);\n      Alert.alert(title, detail);\n      if (isBroadcastOutcomeUnknown(e)) {') &&
      /if \(isBroadcastOutcomeUnknown\(e\)\) \{[\s\S]*?setQuote\(null\);\n\s*setPhase\('overview'\);\n\s*return;\n\s*\}\n\s*setPhase\('confirm'\);\n\s*\}$/.test(body);
  };
  check('p33-21a: Upgrade screen: the outcome is described by describeSendError (unknown-outcome titles first); an unknown or open outcome drops the quote and returns to the overview, any other error stays on the confirm', upOk(upSrc));
  check('p33-21a (mutant): the Upgrade screen returning to the confirm after an unknown outcome is caught',
    !upOk(upSrc.replace("        setQuote(null);\n        setPhase('overview');\n        return;", "        setPhase('confirm');\n        return;")));

  offAccepted();
  offInvalidated();
  uninstallSpending();
  send.setPendingRecordStore(null);
  invalidateAccountDelegation();
}

// ---------------------------------------------------------------------------
console.log('check-7702: D6 — WalletConnect requests that carry an authorization are declined');
// ---------------------------------------------------------------------------
{
  const event = (method, params, chainId = MAINNET) => ({ id: 1, topic: 't', params: { request: { method, params }, chainId } });
  const reject = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e instanceof WcRequestRejection ? e : { code: 'not a WcRequestRejection', message: String(e) };
    }
  };
  const baseTx = { from: OWNER_0, to: '0x' + '22'.repeat(20), value: '0x0', data: '0x' };
  const tuple = { chainId: '0x1', address: FOREIGN, nonce: '0x0', yParity: '0x0', r: '0x' + '11'.repeat(32), s: '0x' + '22'.repeat(32) };
  const shapes = [
    ['eth_sendTransaction with authorizationList [tuple] (execution-apis GenericTransaction)', { ...baseTx, authorizationList: [tuple] }],
    ['eth_sendTransaction with an EMPTY authorizationList', { ...baseTx, authorizationList: [] }],
    ['eth_sendTransaction with authorization_list (snake case)', { ...baseTx, authorization_list: [tuple] }],
    ['eth_sendTransaction with type "0x4"', { ...baseTx, type: '0x4' }],
    ['eth_sendTransaction with type "0x04"', { ...baseTx, type: '0x04' }],
    ['eth_sendTransaction with type 4 (number)', { ...baseTx, type: 4 }],
  ];
  for (const [name, tx] of shapes) {
    const e = reject(() => parseWcRequest(event('eth_sendTransaction', [tx]), OWNER_0, MAINNET));
    check(`declined: ${name} → USER_REJECTED with the D6 message`, e && e.code === WC_ERRORS.userRejected.code && e.message === EIP7702_WC_REFUSAL, e ? `${e.code} ${e.message}` : 'accepted');
  }
  const ok = parseWcRequest(event('eth_sendTransaction', [{ ...baseTx, type: '0x2' }]), OWNER_0, MAINNET);
  check('control: an ordinary type-0x2 eth_sendTransaction still parses', ok.kind === 'transaction');
  check('requestsEip7702Authorization is false for an ordinary transaction', !requestsEip7702Authorization(baseTx));

  const smart = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const SMART = '0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42';
  const calls = (extra = {}, callExtra = {}) => [{ version: '2.0.0', chainId: '0x1', from: SMART, atomicRequired: true, calls: [{ to: '0x' + '22'.repeat(20), value: '0x0', ...callExtra }], ...extra }];
  const capShapes = [
    ['wallet_sendCalls with ERC-7902 eip7702Auth capability', calls({ capabilities: { eip7702Auth: { [SMART]: { account: SMART, delegation: FOREIGN } } } })],
    ['wallet_sendCalls with eip7702Auth marked optional', calls({ capabilities: { eip7702Auth: { optional: true, account: SMART, delegation: FOREIGN } } })],
    ['wallet_sendCalls with an optional capability holding an authorizationList field', calls({ capabilities: { vendorX: { optional: true, authorizationList: [tuple] } } })],
    ['wallet_sendCalls with a per-call delegation capability', calls({}, { capabilities: { setDelegation: { optional: true, delegate: FOREIGN } } })],
    ['wallet_sendCalls with a call carrying authorizationList', calls({}, { authorizationList: [tuple] })],
  ];
  for (const [name, params] of capShapes) {
    const e = reject(() => parseWcRequest(event('wallet_sendCalls', params), SMART, MAINNET, smart));
    check(`declined: ${name} → 5700 with the D6 message`, e && e.code === ERC5792_ERRORS.unsupportedCapability && e.message === EIP7702_WC_REFUSAL, e ? `${e.code} ${e.message}` : 'accepted');
  }
  const okCalls = parseWcRequest(event('wallet_sendCalls', calls({ capabilities: { paymasterService: { optional: true, url: 'https://pm.example/authorization-docs' } } })), SMART, MAINNET, smart);
  check('control: an unrelated optional capability (even with such a word in a URL VALUE) is still just ignored', okCalls.kind === 'calls' && okCalls.batch.ignoredCapabilities.includes('paymasterService'));
  const m = reject(() => parseWcRequest(event('wallet_signAuthorization', [tuple]), OWNER_0, MAINNET));
  check('declined: a method named for authorizations → UNSUPPORTED_METHODS with the D6 message', m && m.code === WC_ERRORS.unsupportedMethods.code && m.message === EIP7702_WC_REFUSAL);
}

// ---------------------------------------------------------------------------
console.log('check-7702: delegated-eoa risk signal');
// ---------------------------------------------------------------------------
{
  const ourClass = { kind: 'delegated-eoa', delegate: PINNED };
  const foreignClass = { kind: 'delegated-eoa', delegate: FOREIGN };
  const STRANGER = '0x' + '47'.repeat(20);
  check('isExpectedOwnDelegation: own account + pinned delegate → true', isExpectedOwnDelegation(OWNER_0, ourClass, [OWNER_0]));
  check('isExpectedOwnDelegation: own account + foreign delegate → false', !isExpectedOwnDelegation(OWNER_0, foreignClass, [OWNER_0]));
  check('isExpectedOwnDelegation: stranger + pinned delegate → false', !isExpectedOwnDelegation(STRANGER, ourClass, [OWNER_0]));
  const facts = (to, code, own = []) => gatherRiskFacts({
    url: null,
    wallet: OWNER_0,
    to,
    chainCaip2: SEPOLIA,
    trackedTokens: [],
    ownAddresses: own,
    transport: async (method, params) => {
      if (method === 'eth_getCode') return code[params[0].toLowerCase()] ?? '0x';
      throw new Error(`unexpected ${method}`);
    },
  });
  const has = (lines) => lines.some((l) => l.type === 'delegated-eoa');
  const self = computeRiskLines(await facts(OWNER_0, { [OWNER_0.toLowerCase()]: indicator(PINNED) }));
  check('self (the sending account) upgraded to the pinned Kernel → NO delegated-eoa warning', !has(self));
  const sibling = computeRiskLines(await facts(owner1.address, { [owner1.address.toLowerCase()]: indicator(PINNED) }, [owner1.address]));
  check("another of the wallet's own accounts upgraded to the pinned Kernel → no warning", !has(sibling));
  const selfForeign = computeRiskLines(await facts(OWNER_0, { [OWNER_0.toLowerCase()]: indicator(FOREIGN) }));
  check('own account delegated to a FOREIGN contract → warning stays', has(selfForeign));
  const stranger = computeRiskLines(await facts(STRANGER, { [STRANGER.toLowerCase()]: indicator(PINNED) }));
  check('a recipient that is not ours, even on the pinned Kernel → warning stays', has(stranger));
  const strangerForeign = computeRiskLines(await facts(STRANGER, { [STRANGER.toLowerCase()]: indicator(FOREIGN) }));
  check('a foreign-delegated recipient → warning stays', has(strangerForeign));
}

// ---------------------------------------------------------------------------
console.log('check-7702: the set-code gas limit under EIP-7702 and Glamsterdam (Sepolia, 2026-10-06)');
// ---------------------------------------------------------------------------
// Sources: EIP-7773 (Sepolia activation 1791294816), EIP-2780 / EIP-8037 /
// EIP-8038 at ethereum/EIPs 9be3a7ec, go-ethereum v1.17.8 params and
// core/state_transition.go; the figures below were measured on Sepolia on
// 2026-10-13 (scripts/testnet/eip7702-smoke.mjs, dev index 7).
{
  const LIMIT = setCodeIntrinsicGas(1) + SET_CODE_EXECUTION_GAS;
  // EIP-7702's own schedule (mainnet, Hoodi; Sepolia before the fork).
  const pre = selfSponsoredSetCodeCharges({ rules: 'eip7702', action: 'upgrade', delegatedAtStart: false });
  check('EIP-7702 rules: intrinsic 46,000 (21,000 + PER_EMPTY_ACCOUNT_COST 25,000), refund 12,500, no runtime charges', pre.intrinsic === 46_000n && pre.authorizationRefund === 12_500n && pre.beforeCode === 46_000n);
  check('EIP-7702 rules (recorded): the phase 8 revocation used 36,800 = 46,000 - min(12,500, 46,000 / 5)', 46_000n - (46_000n / 5n < 12_500n ? 46_000n / 5n : 12_500n) === 36_800n);
  // Glamsterdam: EIP-2780 TX_BASE_COST 12,000 (self-transfer, zero value add
  // nothing) + EIP-8037 EXECUTION_PER_AUTH_BASE_COST 7,816.
  const up = selfSponsoredSetCodeCharges({ rules: 'amsterdam', action: 'upgrade', delegatedAtStart: false });
  const rv = selfSponsoredSetCodeCharges({ rules: 'amsterdam', action: 'revoke', delegatedAtStart: true });
  const reup = selfSponsoredSetCodeCharges({ rules: 'amsterdam', action: 'upgrade', delegatedAtStart: true });
  check('Glamsterdam upgrade: intrinsic 19,816, + 35,190 indicator state gas (23 x CPSB 1530), + 3,000 cold Kernel load = 58,006', up.intrinsic === 19_816n && up.runtimeState === 35_190n && up.runtimeExecution === 3_000n && up.beforeCode === 58_006n && up.authorizationRefund === 0n);
  check('Glamsterdam revocation: the 19,816 intrinsic only', rv.beforeCode === 19_816n && rv.runtimeState === 0n && rv.runtimeExecution === 0n);
  check('Glamsterdam re-delegation (indicator present at start): no state gas, 22,816', reup.beforeCode === 22_816n && reup.runtimeState === 0n);
  // Live, Sepolia, 2026-10-13 (re-read on publicnode and Pocket).
  const LIVE_UPGRADE_GAS_USED = 59_393n; // 0xb0be116c48d7a43b93f2b304283b0e0a7945dce74ac53d389a1a6bebdbfd10f8, block 11909825
  const LIVE_REVOKE_GAS_USED = 19_816n; // 0xa1de173a…1114 (block 11909823) and 0x1b9f8b6c…e079 (block 11909830)
  check('live upgrade: gasUsed 59,393 = 58,006 + 1,387 for Kernel v3.3\'s empty call', LIVE_UPGRADE_GAS_USED - up.beforeCode === 1_387n);
  check('live revocation: gasUsed = the Glamsterdam intrinsic exactly', LIVE_REVOKE_GAS_USED === rv.beforeCode);
  check('the fixed 86,000 limit covers the live upgrade with >= 26,000 gas to spare (a pre-execution out-of-gas would revert the delegation but keep the fee)', LIMIT === 86_000n && LIMIT - LIVE_UPGRADE_GAS_USED >= 26_000n);
  check('the fixed 86,000 limit covers the estimates under both schedules (Sepolia 60,212 / 19,980 / 24,542; Hoodi pre-fork 47,725 / 46,382)', [60_212n, 19_980n, 24_542n, 47_725n, 46_382n].every((g) => g <= LIMIT));
  // Someone else's transaction carrying the tuple (a bundler's bundle).
  const relayed = relayedAuthorizationGas({ rules: 'amsterdam', authorityExists: true, delegatedAtStart: false });
  const relayedEmpty = relayedAuthorizationGas({ rules: 'amsterdam', authorityExists: false, delegatedAtStart: false });
  const relayedOld = relayedAuthorizationGas({ rules: 'eip7702', authorityExists: true, delegatedAtStart: false });
  check('a relayed tuple costs 52,006 under Glamsterdam (7,816 + ACCOUNT_WRITE 9,000 + 35,190), was 25,000 - 12,500', relayed.charged === 52_006n && relayed.refund === 0n && relayedOld.charged === 25_000n && relayedOld.refund === 12_500n);
  check('a relayed tuple for an EMPTY authority adds 183,600 state gas (120 x 1530): 235,606', relayedEmpty.charged === 235_606n);
  // Which schedule the confirm text describes.
  const ACT = 1_791_294_816;
  check('activation table: Sepolia 1791294816 (EIP-7773), nothing else', SET_CODE_AMSTERDAM_ACTIVATION.size === 1 && SET_CODE_AMSTERDAM_ACTIVATION.get(11155111n) === 1_791_294_816n);
  check('rules: Sepolia one second before / at activation', setCodeGasRulesFor(11155111n, ACT - 1) === 'eip7702' && setCodeGasRulesFor(11155111n, ACT) === 'amsterdam');
  check('rules: mainnet and Hoodi EIP-7702; Base, OP and Arbitrum Sepolia and custom ids unknown', setCodeGasRulesFor(1n, ACT) === 'eip7702' && setCodeGasRulesFor(560048n, ACT) === 'eip7702' && [84532n, 11155420n, 421614n, 99999n].every((c) => setCodeGasRulesFor(c, ACT) === 'unknown'));
  const q = (chainId, action) => ({ gasLimit: LIMIT, chainId, action, statusBefore: action === 'upgrade' ? { kind: 'plain' } : { kind: 'kernel-v3.3', delegate: PINNED } });
  const OLD_TEXT = `Worst case: 86000 gas (intrinsic 46000 incl. 25,000 for the authorization, plus 40000 for the call)`;
  check('text, EIP-7702 schedule: byte-identical to the phase 10 confirm sentence', setCodeWorstCaseGasText(q(1n, 'upgrade'), ACT) === OLD_TEXT && setCodeWorstCaseGasText(q(11155111n, 'revoke'), ACT - 1) === OLD_TEXT);
  const tUp = setCodeWorstCaseGasText(q(11155111n, 'upgrade'), ACT + 600_000);
  const tRv = setCodeWorstCaseGasText(q(11155111n, 'revoke'), ACT + 600_000);
  check('text, Sepolia after Glamsterdam: no "25,000 for the authorization"', !tUp.includes('25,000') && !tRv.includes('25,000'), tUp);
  check('text, Sepolia upgrade names 19816, 35190 and 3000', tUp === 'Worst case: 86000 gas, a fixed limit (this network\'s current gas rules charge 19816 for the transaction and the authorization, 35190 to store the delegation and 3000 to load the Kernel code, plus what the Kernel code itself uses)', tUp);
  check('text, Sepolia revocation names 19816 only', tRv === 'Worst case: 86000 gas, a fixed limit (this network\'s current gas rules charge 19816 for the transaction and the authorization; removing the delegation adds nothing)', tRv);
  check('text, unchecked network: neutral', setCodeWorstCaseGasText(q(84532n, 'upgrade'), ACT) === 'Worst case: 86000 gas (a fixed limit for the authorization and the call to your own address)');
  // Node methods need quantities (geth 1.17 / erigon 3.7 refused 0x00 / 0x01 and zero-padded r, s).
  let a;
  for (let n = 0n; ; n++) {
    a = signEip7702Authorization({ chainId: 11155111n, address: PINNED, nonce: n }, owner);
    if (a.yParity === 0) break;
  }
  const qa = toRpcEip7702AuthQuantities(a);
  const qhex = /^0x(0|[1-9a-f][0-9a-f]*)$/;
  check('quantity form: yParity 0x0, no leading zero digits in chainId / nonce / r / s', qa.yParity === '0x0' && [qa.chainId, qa.nonce, qa.r, qa.s].every((v) => qhex.test(v)) && BigInt(qa.r) === BigInt(toRpcEip7702Auth(a).r) && BigInt(qa.s) === BigInt(toRpcEip7702Auth(a).s));
  check('bundler form unchanged: yParity 0x00, 32-byte r / s', toRpcEip7702Auth(a).yParity === '0x00' && toRpcEip7702Auth(a).r.length === 66);
}

// Phase 11 item 2 (bug A): the 7702 quote shares prepareAaCalls, so an
// unfunded EOA gets the wallet's funding message before any bundler call.
{
  const node = fake7702Node({ chainIdHex: '0xaa36a7', balance: 0n });
  const { bundle, bundler } = bundle7702({ node });
  let err = null;
  try {
    await prepareAaSend(bundle, OWNER_0, ethers.getAddress(RECIPIENT), 1000n);
  } catch (e) {
    err = e;
  }
  check('7702: unfunded upgrade quote refused with the funding message naming the EOA', err?.name === 'AaFundingError' && err.sender === OWNER_0 && err.message.includes(`Fund the smart account address ${OWNER_0}`), String(err));
  check('7702: zero bundler calls before the refusal (no stub-tuple estimate)', bundler.calls.length === 0, JSON.stringify(bundler.calls.map((c) => c.method)));
}

console.log('');
// The Upgrade screen's worst-case sentence comes from the schedule-aware helper, not a hard-coded 25,000 (CTO, phase 20).
{
  const upgradeScreen = readFileSync(new URL('../src/screens/UpgradeAccountScreen.tsx', import.meta.url), 'utf8');
  check('the Upgrade screen renders setCodeWorstCaseGasText(quote) and no hard-coded authorization figure', upgradeScreen.includes('${setCodeWorstCaseGasText(quote)}') && !upgradeScreen.includes('incl. 25,000 for the authorization'));
}

console.log(`check-7702: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

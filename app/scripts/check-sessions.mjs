// Phase 8 item 2 (app half): session keys, entirely OFFLINE. Exercises the
// exact app modules (src/wallet/sessions.ts, walletconnect.ts,
// wc-controller.ts, aa.ts) under Node's type stripping against fakes:
//  - store discipline: session private keys only in the (fake) secure
//    vault, never in the AsyncStorage-shaped store; corrupt storage reads
//    as empty with a flag and refuses writes until reset;
//  - grant refusals surfaced verbatim from the engine's validateSessionKeyGrant;
//  - the explicit install: calldata equal to the engine's installCalls (and
//    to an independent ethers encoding), root-signed by the OWNER;
//  - a session-signed operation: permission nonce key, 0xff || EIP-191
//    signature recovered by ethers to the SESSION address, never the owner;
//  - an out-of-grant call refused locally with zero network calls and no
//    vault read;
//  - revocation calldata and key deletion; on-chain status mapping;
//  - the install and revocation finalizers keep to the deadline their caller
//    gave them when the node stays behind the including block (with the
//    mutants that drop the deadline passed to the read);
//  - ERC-7715: request → grant → install → response round trip, the
//    unsupported-type error, methods offered only on Kernel smart-account
//    sessions (and the controller's automatic answers).
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-sessions.mjs
//
// Nothing is signed against a live chain and nothing is broadcast.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  ERC7715_CALLS_PERMISSION_TYPE,
  ERC7715_EXPIRY_TOO_FAR,
  ERC7715_FEE_BUDGET_REQUIRED,
  ERC7715_MAX_EXPIRY_SECONDS,
  ERC7715_TOKEN_CALL_RULE_REFUSAL,
  KERNEL_PERMISSION_MODULES,
  KERNEL_V3_3,
  SESSION_OWN_MODULE_REFUSAL,
  encodePermissionInstall,
  getUserOpHash,
  grantToErc7715Request,
  permissionRevokeCall,
  permissionValidationId,
  selector,
  sessionNonceKey,
  toBytes,
  toHex,
  validateSessionKeyGrant,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import { addAaOperationSentListener, createAaClient, prepareAaCalls, sendAa } from '../src/wallet/aa.ts';
import { sessionOperationKind } from '../src/wallet/sessions.ts';
import { DCA_SWAP_GAS_ALLOWANCE } from '../src/wallet/dca.ts';
import { defaultFeeBudgetWei } from '../src/wallet/subscriptions.ts';
import {
  ERC7715_FEE_BUDGET_WARNING_GAS,
  ERC7715_LIMITATION_NOTE,
  KERNEL_SESSION_RESPONSE_KEY,
  SESSIONS_KEY,
  SESSION_NOT_UPGRADED_REFUSAL,
  SESSION_SIMPLE_REFUSAL,
  SESSION_UNDEPLOYED_REFUSAL,
  buildErc7715Response,
  buildManualGrant,
  describeAllowedCall,
  finalizeSessionInstall,
  finalizeSessionRevoke,
  forgetAllSessions,
  forgetSession,
  installSession,
  loadSessions,
  narrowGrant,
  newSessionKey,
  parseSelectorInput,
  pendingSessionOperation,
  prepareSessionInstall,
  prepareSessionRevoke,
  readSessionStatus,
  resetSessions,
  resolveSessionAccount,
  revokeSession,
  saveSessionRecord,
  releaseSessionKey,
  sendSessionCalls,
  sessionCanBeTested,
  sessionLocalStatusText,
  sessionProgressTitle,
  sessionRevokeKeySentence,
  sessionTestCall,
  sessionVaultId,
  validateGrantForAccount,
  SESSION_UNREACHABLE_TITLE,
  describeSessionError,
  erc7715ReviewWarnings,
  isNodeEndpointFailure,
  markNodeErrors,
  sessionStatusText,
  sessionTransportFor,
  unknownStatusFrom,
} from '../src/wallet/sessions.ts';
import { AA_FEE_ROSE_TITLE, AaFeeRoseError, paymasterProbeTransport } from '../src/wallet/aa.ts';
import { describeSendError } from '../src/wallet/send.ts';
import {
  ERC7715_ERRORS,
  WC_7715_METHODS,
  WC_KERNEL_SMART_ACCOUNT_METHODS,
  WC_SMART_ACCOUNT_METHODS,
  WcRequestRejection,
  decideProposal,
  decideSupportedExecutionPermissions,
  parseWcRequest,
  smartAccountMethodsFor,
} from '../src/wallet/walletconnect.ts';
import { WcController } from '../src/wallet/wc-controller.ts';
import {
  KERNEL_ACCOUNT_0,
  OWNER_0,
  TEST_MNEMONIC,
  decodeKernelExecute,
  fakeBundler,
  fakeKernelNode,
  fromRpcOp,
  memoryStore,
} from './fakes-kernel.mjs';
import { check, failed, passed, mutantLoader, writeModuleCopies } from './harness.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const SESSIONS_AUDIT_NOTE = EN_TABLE['sessions.audit'];

async function caught(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const abi = ethers.AbiCoder.defaultAbiCoder();
const sel = (s) => toHex(selector(s));
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const pad32 = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
const ZERO = '0x0000000000000000000000000000000000000000';

const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);
// Session keys are 'testnet-only' in the mainnet readiness table
// (src/config/readiness.ts, phase 9 item 6), so every flow here runs on
// Sepolia; the mainnet refusals are checked at the end and in
// check-readiness.mjs.
const M = 'eip155:11155111';
const CHAIN_ID = 11155111n;
const ACCOUNT = KERNEL_ACCOUNT_0;
const RECIPIENT = '0x000000000000000000000000000000000000dEaD';
const TX_HASH = '0x' + 'cd'.repeat(32);

/** Fake secure vault: a Map plus a read counter (stands in for expo-secure-store). */
function fakeVault() {
  const map = new Map();
  const vault = {
    map,
    loads: 0,
    save: async (id, value) => void map.set(id, value),
    load: async (id) => {
      vault.loads += 1;
      return map.has(id) ? map.get(id) : null;
    },
    remove: async (id) => void map.delete(id),
  };
  return vault;
}

/**
 * Fake node: the Kernel fake from fakes-kernel.mjs plus an emulation of the
 * permission views the engine reads (Kernel v3.3 currentNonce /
 * validationConfig / permissionConfig / isAllowedSelector, the policies'
 * status, ECDSASigner.signer) and EntryPoint getNonce per key. State is
 * flipped by the test to emulate inclusion of an install or a revocation.
 */
function fakeSessionNode({ deployed = true, codeOverride = {}, chainIdHex = '0xaa36a7' } = {}) {
  const base = fakeKernelNode({ chainIdHex, deployedAccounts: deployed ? new Set([ACCOUNT]) : new Set(), codeAt: codeOverride });
  const state = { currentNonce: 1, permissions: new Map(), seen: new Set(), failReads: false };
  const calls = [];
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (state.failReads && same(to, ACCOUNT)) throw new Error('RPC error -32000: node unavailable');
      const body = '0x' + data.slice(10);
      if (same(to, ACCOUNT) && data.startsWith(sel('currentNonce()'))) return word(state.currentNonce);
      if (same(to, ACCOUNT) && data.startsWith(sel('validationConfig(bytes21)'))) {
        const [vId] = abi.decode(['bytes21'], body);
        const p = state.permissions.get(vId.slice(4, 12).toLowerCase());
        return abi.encode(['uint32', 'address'], [p ? p.nonce : 0, p ? '0x0000000000000000000000000000000000000001' : ZERO]);
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('permissionConfig(bytes4)'))) {
        const [pid] = abi.decode(['bytes4'], body);
        const p = state.permissions.get(pid.slice(2).toLowerCase());
        return abi.encode(
          ['tuple(bytes2,address,bytes22[])'],
          [[p ? '0x0002' : '0x0000', p ? KERNEL_PERMISSION_MODULES.ecdsaSigner : ZERO, p ? p.policies : []]],
        );
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('isAllowedSelector(bytes21,bytes4)'))) {
        const [vId] = abi.decode(['bytes21', 'bytes4'], body);
        return word(state.permissions.has(vId.slice(4, 12).toLowerCase()) ? 1 : 0);
      }
      if (data.startsWith(sel('status(bytes32,address)'))) {
        const [id] = abi.decode(['bytes32', 'address'], body);
        return word(state.seen.has(id.slice(2, 10).toLowerCase()) ? 1 : 0);
      }
      if (same(to, KERNEL_PERMISSION_MODULES.ecdsaSigner) && data.startsWith(sel('signer(bytes32,address)'))) {
        const [id] = abi.decode(['bytes32', 'address'], body);
        const p = state.permissions.get(id.slice(2, 10).toLowerCase());
        return pad32(p ? p.signer : ZERO);
      }
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        const [, key] = abi.decode(['address', 'uint192'], body);
        return word((BigInt(key) << 64n) | 0n);
      }
    }
    return base(method, params);
  };
  transport.calls = calls;
  transport.state = state;
  /** Emulates the inclusion of an install of `pid` for `signer`. */
  transport.install = (pid, signer, policyCount) => {
    const key = pid.replace(/^0x/, '').toLowerCase();
    state.currentNonce += 1;
    state.permissions.set(key, {
      nonce: state.currentNonce,
      signer,
      policies: Array.from({ length: policyCount }, (_, i) => '0x0000' + [KERNEL_PERMISSION_MODULES.callPolicy, KERNEL_PERMISSION_MODULES.timestampPolicy, KERNEL_PERMISSION_MODULES.gasPolicy][i % 3].slice(2)),
    });
    state.seen.add(key);
  };
  transport.uninstall = (pid) => void state.permissions.delete(pid.replace(/^0x/, '').toLowerCase());
  return transport;
}

function kernelBundle(node, bundler, accountType = 'kernel-v3.3') {
  return createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: KERNEL_V3_3.factory,
    chainId: CHAIN_ID,
    accountIndex: 0,
    accountType,
    transportFor: (url) => (url.includes('bundler') ? bundler : node),
  });
}

// ---------------------------------------------------------------------------
console.log('check-sessions: which account a session can live in');
// ---------------------------------------------------------------------------
{
  const node = fakeSessionNode();
  const r = await resolveSessionAccount(kernelBundle(node, fakeBundler()), OWNER_0);
  check('deployed Kernel v3.3 account → eligible, the engine-predicted address', r.ok && r.account === ACCOUNT && r.kind === 'kernel-v3.3', JSON.stringify(r));
  const undeployed = await resolveSessionAccount(kernelBundle(fakeSessionNode({ deployed: false }), fakeBundler()), OWNER_0);
  check('undeployed Kernel account → plain refusal', !undeployed.ok && undeployed.reason === SESSION_UNDEPLOYED_REFUSAL);
  const simple = createAaClient({
    nodeUrl: 'n',
    bundlerUrl: 'bundler',
    factory: '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985',
    chainId: CHAIN_ID,
    transportFor: (u) => (u.includes('bundler') ? fakeBundler() : fakeSessionNode()),
  });
  const s = await resolveSessionAccount(simple, OWNER_0);
  check('SimpleAccount → plain refusal (no permission system)', !s.ok && s.reason === SESSION_SIMPLE_REFUSAL);
  const delegated = fakeSessionNode({ codeOverride: {} });
  const delegatedNode = async (method, params) =>
    method === 'eth_getCode' && same(params[0], OWNER_0) ? '0xef0100' + KERNEL_V3_3.implementation.slice(2).toLowerCase() : delegated(method, params);
  const up = await resolveSessionAccount(kernelBundle(delegatedNode, fakeBundler(), 'kernel-7702'), OWNER_0);
  check('EIP-7702 owner delegated to the wallet Kernel delegate → eligible at its own address', up.ok && same(up.account, OWNER_0) && up.kind === 'kernel-7702', JSON.stringify(up));
  const plainNode = async (method, params) => (method === 'eth_getCode' && same(params[0], OWNER_0) ? '0x' : delegated(method, params));
  const notUp = await resolveSessionAccount(kernelBundle(plainNode, fakeBundler(), 'kernel-7702'), OWNER_0);
  check('EIP-7702 owner not yet delegated on-chain → plain refusal', !notUp.ok && notUp.reason === SESSION_NOT_UPGRADED_REFUSAL);
  const wrongChain = await resolveSessionAccount(kernelBundle(fakeSessionNode({ chainIdHex: '0x1' }), fakeBundler()), OWNER_0);
  check('endpoint on another chain → refusal naming both chain ids', !wrongChain.ok && /\b1\b.*expected 11155111/.test(wrongChain.reason), wrongChain.reason);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: manual grant form and engine refusals (verbatim)');
// ---------------------------------------------------------------------------
const NOW = Math.floor(Date.now() / 1000);
const engineMessage = (grant) => {
  try {
    validateSessionKeyGrant(grant, { account: ACCOUNT, now: NOW });
    return null;
  } catch (e) {
    return e.message;
  }
};
{
  const key = newSessionKey();
  check('newSessionKey: 32-byte key whose address ethers derives identically', key.privateKey.length === 32 && same(new ethers.Wallet(toHex(key.privateKey)).address, key.address));
  key.privateKey.fill(0);
  check('selector input: canonical signature → engine selector', parseSelectorInput('transfer(address, uint256)') === '0xa9059cbb');
  check('selector input: hex kept (lowercased); empty → null', parseSelectorInput('0xA9059CBB') === '0xa9059cbb' && parseSelectorInput('  ') === null);
  check('selector input: garbage refused with a plain message', /0x followed by 8 hex/.test((await caught(() => parseSelectorInput('send money')))?.message ?? ''));

  const base = { sessionKey: '0x' + '11'.repeat(20), expirySeconds: 3600, gasBudgetEth: '', now: NOW };
  const g = buildManualGrant({ ...base, drafts: [{ target: RECIPIENT.toLowerCase(), selector: '', valueCapEth: '0.001' }] });
  check('form → grant: checksummed target, null selector, exact wei cap, validUntil = now + 1 h, validAfter 0',
    g.calls[0].target === RECIPIENT && g.calls[0].selector === null && g.calls[0].valueLimit === 10n ** 15n && g.validUntil === NOW + 3600 && g.validAfter === 0 && g.gasBudgetWei === undefined);
  check('a valid grant passes the engine (validateGrantForAccount → null)', validateGrantForAccount(g, ACCOUNT, NOW) === null);
  const withGas = buildManualGrant({ ...base, gasBudgetEth: '0.01', drafts: [{ target: RECIPIENT, selector: 'transfer(address,uint256)', valueCapEth: '' }] });
  check('gas budget parsed exactly; empty value cap = 0', withGas.gasBudgetWei === 10n ** 16n && withGas.calls[0].valueLimit === 0n && withGas.calls[0].selector === '0xa9059cbb');
  check('form refuses a bad address with the send screen’s message', /Allowed call 1: An Ethereum address is 0x/.test((await caught(() => buildManualGrant({ ...base, drafts: [{ target: '0x123', selector: '', valueCapEth: '' }] })))?.message ?? ''));
  check('form refuses an expiry that is not a preset (the window is mandatory)', /how long/.test((await caught(() => buildManualGrant({ ...base, expirySeconds: 0, drafts: [{ target: RECIPIENT, selector: '', valueCapEth: '' }] })))?.message ?? ''));

  const selfCall = buildManualGrant({ ...base, drafts: [{ target: ACCOUNT, selector: 'installValidations(bytes21[],(uint32,address)[],bytes[],bytes[])', valueCapEth: '' }] });
  const selfMsg = validateGrantForAccount(selfCall, ACCOUNT, NOW);
  check('self-call with a selector refused with the engine’s exact text', selfMsg !== null && selfMsg === engineMessage(selfCall) && /may call the account itself only/.test(selfMsg), selfMsg);
  const wildcard = buildManualGrant({ ...base, drafts: [{ target: ZERO, selector: '', valueCapEth: '' }] });
  const wildMsg = validateGrantForAccount(wildcard, ACCOUNT, NOW);
  check('zero-address (wildcard) target refused with the engine’s exact text', wildMsg !== null && wildMsg === engineMessage(wildcard) && /wildcard/.test(wildMsg), wildMsg);
  const openEnded = { ...g, validUntil: 0 };
  const openMsg = validateGrantForAccount(openEnded, ACCOUNT, NOW);
  check('open-ended window refused with the engine’s exact text', openMsg !== null && openMsg === engineMessage(openEnded) && /non-zero/.test(openMsg), openMsg);
  const dup = buildManualGrant({ ...base, drafts: [{ target: RECIPIENT, selector: '', valueCapEth: '' }, { target: RECIPIENT, selector: '', valueCapEth: '1' }] });
  check('duplicate (target, selector) refused with the engine’s exact text', validateGrantForAccount(dup, ACCOUNT, NOW) === engineMessage(dup) && /duplicates/.test(engineMessage(dup)));

  // prepareSessionInstall refuses an invalid grant BEFORE any network request.
  const node = fakeSessionNode();
  const bundler = fakeBundler();
  const err = await caught(() => prepareSessionInstall(kernelBundle(node, bundler), OWNER_0, ACCOUNT, selfCall, { now: NOW }));
  check('prepareSessionInstall: refusal is the engine’s text and makes zero network calls',
    err?.message === selfMsg && node.calls.length === 0 && bundler.calls.length === 0, `${err?.message} / ${node.calls.length}`);

  const d = describeAllowedCall(g.calls[0], { symbol: 'ETH', account: ACCOUNT, nameFor: (a) => (same(a, RECIPIENT) ? 'Burn' : null) });
  check('plain language: plain transfer names the contact WITH the full address and the per-call cap', d.title === `Send up to 0.001 ETH per call to Burn (${RECIPIENT})` && d.details.some((l) => /per call, not a total/.test(l)));
  check('plain language: a no-function entry says calldata beginning with 0x00000000 also matches (engine CallPolicy keying)', d.details.some((l) => /begins with 0x00000000 would also be allowed/.test(l)) && !d.details.some((l) => /only a plain transfer/.test(l)));
  const approveDesc = describeAllowedCall({ target: RECIPIENT, selector: toHex(selector('approve(address,uint256)')), valueLimit: 0n }, { symbol: 'ETH', account: ACCOUNT });
  check('plain language: approve() is named and carries a lasting-power warning', /approve\(address,uint256\)/.test(approveDesc.title) && /ANY spender/.test(approveDesc.warning ?? ''));
}

// ---------------------------------------------------------------------------
console.log('check-sessions: install (explicit, root-signed) and store discipline');
// ---------------------------------------------------------------------------
const store = memoryStore();
const vault = fakeVault();
const node = fakeSessionNode();
const bundler = fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH } } });
const bundle = kernelBundle(node, bundler);
const sessionKey = newSessionKey();
const sessionKeyHex = toHex(sessionKey.privateKey).toLowerCase();
const grant = buildManualGrant({
  sessionKey: sessionKey.address,
  drafts: [
    { target: RECIPIENT, selector: '', valueCapEth: '0.0001' },
    { target: OWNER_0, selector: 'transfer(address,uint256)', valueCapEth: '' },
  ],
  expirySeconds: 600,
  gasBudgetEth: '',
  now: NOW,
});
let installRecord;
{
  const { install, quote } = await prepareSessionInstall(bundle, OWNER_0, ACCOUNT, grant, { now: NOW });
  const independent = encodePermissionInstall(grant, { chainId: CHAIN_ID, account: ACCOUNT, currentNonce: 1, validationNonce: 0, now: NOW });
  check('install payload = engine encodePermissionInstall for the on-chain nonces (permission id, calls)',
    toHex(install.permissionId) === toHex(independent.permissionId) &&
      install.installCalls.length === 2 &&
      install.installCalls.every((c, i) => same(c.to, ACCOUNT) && c.value === 0n && toHex(c.data) === toHex(independent.installCalls[i].data)));
  const kernelIface = new ethers.Interface([
    'function installValidations(bytes21[] vIds, (uint32,address)[] configs, bytes[] validationData, bytes[] hookData)',
    'function grantAccess(bytes21 vId, bytes4 selector, bool allow)',
    'function uninstallValidation(bytes21 vId, bytes deinitData, bytes hookDeinitData)',
  ]);
  const vId = toHex(permissionValidationId(install.permissionId));
  // Kernel nonce rule (engine nextValidationNonce): currentNonce 1, stored 0 → 1.
  check('install call 1 = ethers installValidations([vId], [(nonce 1, 0x0)], [validatorData], [0x])',
    install.enable.nonce === 1 &&
      toHex(install.installCalls[0].data) === kernelIface.encodeFunctionData('installValidations', [[vId], [[1, ZERO]], [toHex(install.validatorData)], ['0x']]));
  check('install call 2 = ethers grantAccess(vId, execute selector, true)',
    toHex(install.installCalls[1].data) === kernelIface.encodeFunctionData('grantAccess', [vId, sel('execute(bytes32,bytes)'), true]));
  check('quote = the two install calls from the deployed Kernel account; no EIP-7702 tuple', quote.calls.length === 2 && quote.sender === ACCOUNT && quote.deployed && !quote.eip7702);

  let submitted = 0;
  const { record, userOpHash } = await installSession({
    quote, install, grant, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3',
    label: 'Manual', source: 'manual', sessionPrivateKey: sessionKey.privateKey, store, vault,
    submit: async (q) => {
      submitted += 1;
      // Before submission the key is already in the vault and the record saved.
      check('key in the vault and record saved BEFORE submission', vault.map.size === 1 && (await loadSessions(store)).records.length === 1);
      return sendAa(bundle, owner, q);
    },
  });
  installRecord = record;
  const op = fromRpcOp(bundler.lastOp);
  const decoded = decodeKernelExecute(op.callData);
  check('submitted op executes exactly the engine installCalls (decoded by ethers)',
    submitted === 1 && decoded.calls.length === 2 && decoded.calls.every((c, i) => same(c.to, ACCOUNT) && c.data === toHex(install.installCalls[i].data)));
  const hash = getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID);
  const recovered = ethers.recoverAddress(ethers.hashMessage(hash), toHex(op.signature));
  check('install op is ROOT-signed: signature recovers (ethers) to the owner EOA', same(recovered, OWNER_0) && op.nonce === 0n);
  check('record: installing, explicit, keyHeld, userOpHash recorded', record.localStatus === 'installing' && record.installMode === 'explicit' && record.keyHeld && record.installUserOpHash === userOpHash && record.permissionId === toHex(install.permissionId));

  const vaultId = sessionVaultId(M, ACCOUNT, record.permissionId);
  check('vault id is "<chain decimal>.<account>.<pid>" (expo-secure-store key alphabet)', vaultId === `11155111.${ACCOUNT.toLowerCase()}.${record.permissionId.slice(2)}` && /^[0-9A-Za-z._-]+$/.test(vaultId));
  check('the private key is in the vault under that id', vault.map.get(vaultId)?.toLowerCase() === sessionKeyHex);
  const raw = store._map.get(SESSIONS_KEY) ?? '';
  check('AsyncStorage-shaped store never contains the private key (with or without 0x)', raw.length > 0 && !raw.toLowerCase().includes(sessionKeyHex.slice(2)));
  check('stored record carries the session ADDRESS only', raw.includes(sessionKey.address) && JSON.parse(raw).records && !/privateKey|secret/i.test(raw));

  node.install(record.permissionId, sessionKey.address, install.policyCount);
  const fin = await finalizeSessionInstall(bundle, record, store, { timeoutMs: 1000, pollMs: 10 });
  installRecord = fin.record;
  check('finalize: receipt success + on-chain state → installed / active', fin.record.localStatus === 'installed' && fin.status.kind === 'active' && fin.receipt.txHash === TX_HASH);

  // Failure path: the bundler refuses → record kept as failed, key kept.
  const store2 = memoryStore();
  const vault2 = fakeVault();
  const k2 = newSessionKey();
  const g2 = { ...grant, sessionKey: k2.address };
  const p2 = await prepareSessionInstall(bundle, OWNER_0, ACCOUNT, g2, { now: NOW });
  const e2 = await caught(() =>
    installSession({ ...p2, grant: g2, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'Manual', source: 'manual', sessionPrivateKey: k2.privateKey, store: store2, vault: vault2, submit: async () => { throw new Error('RPC error -32500: AA23 reverted'); } }),
  );
  const after = (await loadSessions(store2)).records[0];
  check('bundler refusal → error surfaced, record kept as failed (key kept until the chain says forgettable)', e2?.message.includes('AA23') && after?.localStatus === 'failed' && vault2.map.size === 1);
  check('failed install reads as not installed on-chain', (await readSessionStatus(node, after)).kind === 'not-installed');
  await forgetSession({ record: after, node, store: store2, vault: vault2 });
  check('forget (not active) removes the record and its key', (await loadSessions(store2)).records.length === 0 && vault2.map.size === 0);
  // A key that does not match the grant is refused before anything is stored.
  const e3 = await caught(() =>
    installSession({ ...p2, grant: g2, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'Manual', source: 'manual', sessionPrivateKey: newSessionKey().privateKey, store: store2, vault: vault2, submit: async () => ({ userOpHash: '0x' }) }),
  );
  check('a session key that does not match the grant is refused; nothing stored', /does not match/.test(e3?.message ?? '') && vault2.map.size === 0);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: a sent install survives the screen (phase 10 bug 1) and is read at its block');
// ---------------------------------------------------------------------------
{
  // The emulator run lost the grant's success screen although the install
  // was sent. The Sessions screen now reads the sent operation from the
  // STORED record (pendingSessionOperation) and resumes waiting for it.
  const sent = { ...installRecord, localStatus: 'installing' };
  const s2 = memoryStore();
  await saveSessionRecord(sent, s2);
  const reloaded = (await loadSessions(s2)).records[0];
  const pending = pendingSessionOperation(reloaded);
  check('a freshly mounted screen finds the sent install in the stored record (kind + userOpHash)', pending?.kind === 'install' && pending.userOpHash === installRecord.installUserOpHash);
  check('its plain-language line says it was sent and is waiting', /sent to the bundler; waiting for the receipt/.test(sessionLocalStatusText(reloaded)));
  check('a record that never reached the bundler is not "pending"', pendingSessionOperation({ ...sent, installUserOpHash: null }) === null && /not sent yet/.test(sessionLocalStatusText({ ...sent, installUserOpHash: null })));
  check('settled records are not pending', pendingSessionOperation(installRecord) === null && pendingSessionOperation({ ...installRecord, localStatus: 'revoking', revokeUserOpHash: TX_HASH })?.kind === 'revoke');

  // Read at the including block: the wallet's RPC lags the bundler's node.
  const INCLUSION = 0x1000n;
  const pre = fakeSessionNode(); // what a lagging backend still serves at 'latest'
  const post = fakeSessionNode(); // the state after the including block
  post.install(sent.permissionId, sessionKey.address, sent.policyCount);
  let head = INCLUSION - 2n;
  let polls = 0;
  const lagging = async (method, params) => {
    if (method === 'eth_blockNumber') {
      polls += 1;
      if (polls > 2) head = INCLUSION;
      return '0x' + head.toString(16);
    }
    if (method === 'eth_call') {
      if (params[1] === 'latest') return pre(method, params);
      if (BigInt(params[1]) > head) throw new Error('RPC error -32000: header not found');
      return post(method, [params[0], 'latest']);
    }
    return post(method, params);
  };
  const withBlock = fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH, blockNumber: '0x' + INCLUSION.toString(16) } } });
  const resumed = await finalizeSessionInstall(kernelBundle(lagging, withBlock), reloaded, s2, { timeoutMs: 1000, pollMs: 1 });
  check('resumed finalize reads the status AT the including block (lagging node) → installed / active', resumed.status.kind === 'active' && resumed.record.localStatus === 'installed' && polls >= 3, JSON.stringify(resumed.status));
  check('…and the stored record is settled, so the screen stops waiting', pendingSessionOperation((await loadSessions(s2)).records[0]) === null);
  const s3 = memoryStore();
  await saveSessionRecord(sent, s3);
  const noBlock = fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH } } });
  const old = await finalizeSessionInstall(kernelBundle(lagging, noBlock), sent, s3, { timeoutMs: 1000, pollMs: 1 });
  check('control: without a block in the receipt the read is at "latest" (the lagging answer: not installed)', old.status.kind === 'not-installed' && old.record.localStatus === 'installing');
}

// ---------------------------------------------------------------------------
console.log('check-sessions: a node that stays behind the including block does not hold the finalizers past their own deadline');
// ---------------------------------------------------------------------------
{
  // finalizeSessionInstall and finalizeSessionRevoke wait for the node to reach the including block before they
  // read the permission back, but never past the deadline their caller gave them (timeoutMs, one deadline for the
  // receipt and the read together); without that, the read's own default of 30 seconds applied on top of it.
  const INCLUSION = 0x1000n;
  const DEADLINE_MS = 200;
  const mutants = mutantLoader({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), tag: 'sessions-deadline' });
  // A node whose head stays three blocks below the including block until `release` is called.
  const behind = () => {
    const pre = fakeSessionNode();
    const n = { head: INCLUSION - 3n, polls: 0, tags: [] };
    n.node = async (method, params) => {
      if (method === 'eth_blockNumber') {
        n.polls += 1;
        return '0x' + n.head.toString(16);
      }
      if (method === 'eth_call') {
        n.tags.push(params[1]);
        return pre(method, [params[0], 'latest']);
      }
      return pre(method, params);
    };
    n.release = () => {
      n.head = INCLUSION;
    };
    return n;
  };
  const receipt = () => fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH, blockNumber: '0x' + INCLUSION.toString(16) } } });
  const cases = [
    {
      name: 'finalizeSessionInstall',
      mutation: 'MT2',
      record: { ...installRecord, localStatus: 'installing' },
      call: (mod, n, record) => mod.finalizeSessionInstall(kernelBundle(n.node, receipt()), record, memoryStore(), { timeoutMs: DEADLINE_MS, pollMs: 5 }),
      anchor: 'const status = await readAtInclusionBlock(bundle.node, raw, (n) => definiteSessionStatus(n, record), {\n    notAfter,\n',
      occurrence: 0,
    },
    {
      name: 'finalizeSessionRevoke',
      mutation: 'MT3',
      record: { ...installRecord, localStatus: 'revoking', keyHeld: false, revokeUserOpHash: TX_HASH },
      call: (mod, n, record) => mod.finalizeSessionRevoke(kernelBundle(n.node, receipt()), record, memoryStore(), { timeoutMs: DEADLINE_MS, pollMs: 5 }),
      anchor: 'const status = await readAtInclusionBlock(bundle.node, raw, (n) => definiteSessionStatus(n, record), {\n    notAfter,\n',
      occurrence: 1,
    },
  ];
  const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/wallet/sessions.ts'), 'utf8');
  const sessionsModule = await import('../src/wallet/sessions.ts');
  for (const c of cases) {
    const n = behind();
    const t0 = Date.now();
    const out = await c.call(sessionsModule, n, c.record).then((v) => ({ v }), (e) => ({ e }));
    const ms = Date.now() - t0;
    check(`${c.name}: timeoutMs ${DEADLINE_MS} and the node stays behind the including block → it returns within its own deadline (well under the read's default of 30 s), after waiting for the block (several polls), reading at "latest" in the end`,
      out.v !== undefined && ms < DEADLINE_MS + 4000 && n.polls >= 2 && n.tags.length > 0 && n.tags.every((tag) => tag === 'latest'),
      `${ms} ms, ${n.polls} polls, ${JSON.stringify(n.tags.slice(0, 3))} ${out.e?.message ?? ''}`);
    // The mutant drops the deadline passed to the read in this one function: the anchor is shared by the two
    // finalizers, so only its occurrence-th appearance is changed. It is caught when it is still waiting well after
    // the deadline; the node then reaches the block, so its wait ends at the next poll instead of 30 s later.
    const parts = source.split(c.anchor);
    if (parts.length !== 3) {
      check(`${c.mutation}: the anchor of the mutant appears exactly twice in sessions.ts`, false, `${parts.length - 1} times`);
      continue;
    }
    const dropped = c.anchor.replace('    notAfter,\n', '');
    const mutated = c.occurrence === 0 ? parts[0] + dropped + parts[1] + c.anchor + parts[2] : parts[0] + c.anchor + parts[1] + dropped + parts[2];
    const m = await mutants.mutate('src/wallet/sessions.ts', [[source, mutated]]);
    const mn = behind();
    const pending = c.call(m, mn, c.record).then(() => 'returned', () => 'returned');
    const first = await Promise.race([pending, new Promise((r) => setTimeout(() => r('still waiting'), DEADLINE_MS + 5000))]);
    mn.release();
    await pending;
    check(`${c.mutation} caught: ${c.name} without the deadline passed on is still waiting for the node more than 5 s after its own deadline`, first === 'still waiting', first);
  }
}

// ---------------------------------------------------------------------------
console.log('check-sessions: corrupt storage');
// ---------------------------------------------------------------------------
{
  const s = memoryStore();
  await s.setItem(SESSIONS_KEY, '{not json');
  const load = await loadSessions(s);
  check('unparseable list → empty + unreadable flag', load.records.length === 0 && load.unreadable && load.corrupt);
  const e = await caught(() => saveSessionRecord(installRecord, s));
  check('writes refused while unreadable (nothing overwritten)', /could not be read/.test(e?.message ?? '') && (await s.getItem(SESSIONS_KEY)) === '{not json');
  await resetSessions(s);
  await saveSessionRecord(installRecord, s);
  check('explicit reset, then writes work again', (await loadSessions(s)).records.length === 1);
  const parsed = JSON.parse(await s.getItem(SESSIONS_KEY));
  parsed.records['eip155:1|0xbad|0x00000000'] = { chain: 'eip155:1', grant: { version: 9 } };
  await s.setItem(SESSIONS_KEY, JSON.stringify(parsed));
  const partial = await loadSessions(s);
  check('one malformed record → dropped and flagged, the valid one still listed', partial.records.length === 1 && partial.corrupt && !partial.unreadable);
  await s.setItem(SESSIONS_KEY, JSON.stringify({ version: 2, records: {} }));
  check('unknown format version → unreadable', (await loadSessions(s)).unreadable);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: session-signed operation (owner never involved)');
// ---------------------------------------------------------------------------
{
  const allowed = sessionTestCall(grant.calls[0]);
  check('test call = target, 0 value, empty calldata for a plain-transfer entry', allowed.to === RECIPIENT && allowed.value === 0n && allowed.data.length === 0);
  // Phase 20 item 3: the operation-sent event fires once per accepted
  // session-key operation (owner = the session's owner, sender = the
  // account), and never for the refusals below.
  const opEvents = [];
  const stopOpEvents = addAaOperationSentListener((e) => void opEvents.push(e));
  const { userOpHash } = await sendSessionCalls({ bundle, record: installRecord, calls: [allowed], vault, now: NOW });
  check(
    'operation-sent: fired exactly once for the accepted session operation, kind session-op',
    opEvents.length === 1 && opEvents[0].userOpHash === userOpHash && opEvents[0].kind === 'session-op' &&
      same(opEvents[0].sender, installRecord.account) && same(opEvents[0].owner, installRecord.owner) &&
      opEvents[0].chain === installRecord.chain && opEvents[0].resend === null,
    JSON.stringify(opEvents.map((e) => ({ ...e, bundler: undefined }))),
  );
  check(
    'session operation kinds: dca → dca-swap, recurring / subscription → recurring-payment, manual / erc7715 → session-op',
    sessionOperationKind('dca') === 'dca-swap' && sessionOperationKind('recurring') === 'recurring-payment' &&
      sessionOperationKind('subscription') === 'recurring-payment' && sessionOperationKind('manual') === 'session-op' &&
      sessionOperationKind('erc7715') === 'session-op',
  );
  const op = fromRpcOp(bundler.lastOp);
  const pidKey = sessionNonceKey(installRecord.permissionId);
  check('op nonce uses the permission nonce key (key << 64), default mode', op.nonce >> 64n === pidKey && op.nonce >> 64n !== 0n);
  check('op signature = 0xff || 65 bytes', op.signature.length === 66 && op.signature[0] === 0xff);
  const hash = getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID);
  const signer = ethers.recoverAddress(ethers.hashMessage(hash), toHex(op.signature.slice(1)));
  check('signature recovers (ethers) to the SESSION key address', same(signer, sessionKey.address), signer);
  check('…and NOT to the owner EOA', !same(signer, OWNER_0));
  check('sender is the Kernel account; calldata executes the allowed call (ethers decode)',
    same(op.sender, ACCOUNT) && decodeKernelExecute(op.callData).calls[0].to === RECIPIENT && !op.factory && typeof userOpHash === 'string');
  const estimated = bundler.lastEstimated;
  check('estimation stub also carries the 0xff session prefix', estimated && estimated.signature.startsWith('0xff'));

  const nodeBefore = node.calls.length;
  const bundlerBefore = bundler.calls.length;
  const loadsBefore = vault.loads;
  const outside = await caught(() =>
    sendSessionCalls({ bundle, record: installRecord, calls: [{ to: '0x1111111111111111111111111111111111111111', value: 0n, data: new Uint8Array(0) }], vault, now: NOW }),
  );
  check('out-of-grant target refused locally (engine assertCallsAllowed text)', /is not allowed by this session/.test(outside?.message ?? ''), outside?.message);
  const overCap = await caught(() =>
    sendSessionCalls({ bundle, record: installRecord, calls: [{ to: RECIPIENT, value: 10n ** 15n, data: new Uint8Array(0) }], vault, now: NOW }),
  );
  check('value above the per-call cap refused locally', /exceeds the session's cap/.test(overCap?.message ?? ''), overCap?.message);
  const expired = await caught(() => sendSessionCalls({ bundle, record: installRecord, calls: [allowed], vault, now: grant.validUntil + 1 }));
  check('expired window refused locally', /expired/.test(expired?.message ?? ''));
  check('operation-sent: no event for the three local refusals', opEvents.length === 1, String(opEvents.length));
  stopOpEvents();
  check('refusals made ZERO node calls, ZERO bundler calls and read no key',
    node.calls.length === nodeBefore && bundler.calls.length === bundlerBefore && vault.loads === loadsBefore,
    `${node.calls.length - nodeBefore}/${bundler.calls.length - bundlerBefore}/${vault.loads - loadsBefore}`);

  // Phase 28 item 1: the bundler's estimate of the session operation is asked BEFORE the session key is read (its
  // system prompt when the key is protected), with the session key's address only; an impossible answer is refused
  // there with no key read and nothing sent; the passing estimate stands in for an impossible send-time answer.
  {
    const ZERO_EST = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0x333' };
    const run = async (sessionsModule, { zeroAtStart, zeroAfterKey }) => {
      const inner = fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH } } });
      let zero = zeroAtStart;
      let estimates = 0;
      let estimatesAtLoad = null;
      const zb = async (method, params) => {
        if (method === 'eth_estimateUserOperationGas') {
          estimates += 1;
          if (zero) {
            await inner(method, params);
            return ZERO_EST;
          }
        }
        return inner(method, params);
      };
      const watched = {
        ...vault,
        load: async (id) => {
          estimatesAtLoad = estimates;
          if (zeroAfterKey) zero = true;
          return vault.load(id);
        },
      };
      const result = await sessionsModule.sendSessionCalls({ bundle: { node, bundler: zb, chainId: CHAIN_ID }, record: installRecord, calls: [allowed], vault: watched, now: NOW })
        .then((x) => x, (e) => e);
      return { result, estimates, estimatesAtLoad, sends: inner.calls.filter((c) => c.method === 'eth_sendUserOperation').length, lastOp: inner.lastOp };
    };
    const clean = await run({ sendSessionCalls }, { zeroAtStart: false, zeroAfterKey: false });
    check('phase 28 item 1: one bundler estimate BEFORE the session key is read, then the send-time estimate (asked once), one send',
      typeof clean.result?.userOpHash === 'string' && clean.estimatesAtLoad === 1 && clean.estimates === 2 && clean.sends === 1, clean.result?.message);
    const standIn = await run({ sendSessionCalls }, { zeroAtStart: false, zeroAfterKey: true });
    const sop = standIn.lastOp;
    check('phase 28 item 1: zeros after the key was read → sent once with the pre-checked estimate standing in (asked once at send time, no retries)',
      typeof standIn.result?.userOpHash === 'string' && standIn.estimates === 2 && standIn.sends === 1 && sop && BigInt(sop.verificationGasLimit) > 0n, standIn.result?.message);
    const zeroAll = await run({ sendSessionCalls }, { zeroAtStart: true, zeroAfterKey: false });
    check('phase 28 item 1: a zero burst at the estimate before the key → the engine\'s ImpossibleGasEstimateError, the session key NEVER read (no system prompt), nothing sent',
      zeroAll.result?.name === 'ImpossibleGasEstimateError' && zeroAll.estimatesAtLoad === null && zeroAll.sends === 0, zeroAll.result?.message);
    // MUTANT on sessions.ts: the estimate before the key removed (the order before this slice).
    const sessSource = readFileSync(new URL('../src/wallet/sessions.ts', import.meta.url), 'utf8');
    const preAnchor = '  const preChecked = await client.estimateBeforeSigning(addressOnlyOwner(grant.sessionKey), args.calls, fees);\n';
    if (!sessSource.includes(preAnchor)) throw new Error('mutation anchor not found (the session pre-key estimate)');
    const { mkdirSync: mk, rmSync: rm, writeFileSync: wf } = await import('node:fs');
    const mDir = new URL(`./.mutants-sessions-${process.pid}/`, import.meta.url);
    process.on('exit', () => rm(mDir, { recursive: true, force: true }));
    mk(mDir, { recursive: true });
    const srcDir = new URL('../src/wallet/', import.meta.url);
    const mFile = new URL('m1-sessions.ts', mDir);
    wf(mFile, sessSource
      .replace(preAnchor, '  const preChecked = undefined;\n')
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${new URL(spec, srcDir).href}'`));
    const mSess = await import(mFile.href);
    const mRun = await run(mSess, { zeroAtStart: false, zeroAfterKey: false });
    check('MUTANT (the estimate before the key removed) is caught: the key is read before any estimate (the order check above would fail)',
      mRun.estimatesAtLoad === 0);
  }

  const src = readFileSync(new URL('../src/wallet/sessions.ts', import.meta.url), 'utf8');
  check('sessions.ts has no path to the owner key (no signWith, mnemonic or storage.ts import)',
    !/signWith\(|loadMnemonic|mnemonicToSeed|from '\.\/storage/.test(src));
}

// ---------------------------------------------------------------------------
console.log('check-sessions: sendSessionCalls reads how the bundler accepted the operation (aa.ts AaSubmission)');
// ---------------------------------------------------------------------------
// An error answer to eth_sendUserOperation, then the bundler's lookup by the
// device's userOpHash (aa.ts submitWithPendingRecord): found → the operation
// is accepted under that hash and announced once, with no gasEstimateSource
// and no gasEstimate on the event, since no engine result says which estimate
// the gas limits came from; null → a refusal: the error unchanged and nothing
// announced. Each choice has a mutant of sessions.ts that fails the check
// named for it.
{
  const allowed = sessionTestCall(grant.calls[0]);
  const mutants = mutantLoader({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), tag: 'sessions-submission' });
  const errorThenLookup = async (sessionsModule, lookupAnswer) => {
    const inner = fakeBundler({ receipt: null });
    const lookups = [];
    const answering = async (method, params) => {
      if (method === 'eth_sendUserOperation') throw new Error('RPC error -32602: AA25 invalid account nonce (eth_sendUserOperation)');
      if (method === 'eth_getUserOperationByHash') {
        lookups.push(params[0]);
        return lookupAnswer;
      }
      return inner(method, params);
    };
    const events = [];
    const off = addAaOperationSentListener((e) => void events.push(e));
    try {
      const result = await sessionsModule
        .sendSessionCalls({ bundle: { node, bundler: answering, chainId: CHAIN_ID }, record: installRecord, calls: [allowed], vault, now: NOW })
        .then((x) => x, (e) => ({ error: e }));
      return { result, events, lookups };
    } catch (e) {
      return { result: { error: e }, events, lookups };
    } finally {
      off();
    }
  };
  const FOUND = { userOperation: { sender: installRecord.account }, entryPoint: ENTRYPOINT_V07 };
  const foundOk = (r) =>
    r.lookups.length === 1 && r.result?.userOpHash === r.lookups[0] && r.result.gasEstimateSource === undefined &&
    JSON.stringify(Object.keys(r.result)) === '["userOpHash","client","gasEstimateSource"]' &&
    r.events.length === 1 && r.events[0].userOpHash === r.lookups[0] && r.events[0].kind === 'session-op' && !('gasEstimate' in r.events[0]);
  const refusedOk = (r) => /AA25/.test(r.result?.error?.message ?? '') && r.lookups.length === 1 && r.events.length === 0;
  const detail = (r) => `${r.result?.error?.message ?? 'no error'} lookups=${r.lookups.length} events=${r.events.length} gasEstimateSource=${r.result?.gasEstimateSource}`;
  const NAME_FOUND = 'sendSessionCalls, found after an error answer: the device userOpHash, gasEstimateSource undefined, one operation-sent event with no gasEstimate key';
  const NAME_REFUSED = 'sendSessionCalls, an error answer and a null lookup: the error unchanged, nothing announced (an operation is announced only after the bundler accepted it)';
  const real = { sendSessionCalls };
  const found = await errorThenLookup(real, FOUND);
  check(NAME_FOUND, foundOk(found), detail(found));
  const refused = await errorThenLookup(real, null);
  check(NAME_REFUSED, refusedOk(refused), detail(refused));
  // A mutant of sessions.ts run against one case; a failure to build or load it is the check's own failure line.
  const caughtBy = async (name, pairs, lookupAnswer, ok) => {
    let r;
    try {
      r = await errorThenLookup(await mutants.mutate('src/wallet/sessions.ts', pairs), lookupAnswer);
    } catch (e) {
      check(name, false, `the mutant could not be run: ${e?.message ?? e}`);
      return;
    }
    check(name, !ok(r), detail(r));
  };
  await caughtBy(`MUTANT (the pre-checked stand-in claimed for an operation found after an error answer) is caught: "${NAME_FOUND}" fails`,
    [["  const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;\n",
      "  const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : 'pre-checked';\n"]],
    FOUND, foundOk);
  await caughtBy(`MUTANT (an operation found after an error answer treated as refused) is caught: "${NAME_FOUND}" fails`,
    [["  const userOpHash = submitted.accepted === 'answer' ? submitted.result.userOpHash : submitted.userOpHash;\n",
      "  if (submitted.accepted !== 'answer') throw new Error('refused');\n  const userOpHash = submitted.result.userOpHash;\n"]],
    FOUND, foundOk);
  await caughtBy(`MUTANT (the operation announced from the send hook, before the bundler answered) is caught: "${NAME_REFUSED}" fails`,
    [["(beforeSend) => client.sendCalls(sessionAccount, args.calls, fees, { beforeSend, preCheckedEstimate: preChecked }),",
      "(beforeSend) => client.sendCalls(sessionAccount, args.calls, fees, { beforeSend: async (op, h) => { notifyAaOperationSent({ chain: record.chain, userOpHash: h, sender: record.account, owner: record.owner, bundler: bundle.bundler, sentAt: Date.now(), kind: sessionOperationKind(record.source), resend: null }); await beforeSend(op, h); }, preCheckedEstimate: preChecked }),"]],
    null, refusedOk);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: slice p33-15d: the lane guard on a session key\'s operations (the permission\'s own nonce lane)');
// ---------------------------------------------------------------------------
// Every session-key operation goes through sendSessionCalls, which now runs
// aa.ts assertAaLaneFree on the permission's own nonce lane after the
// endpoint's chain check and before the fees, the estimate, the key and the
// submission. Here: the app's real pending registry over an in-memory store,
// the installed manual session above, a node whose EntryPoint.getNonce
// answers per key, and a bundler whose receipt and lookup are set per case.
{
  const aaModule = await import('../src/wallet/aa.ts');
  const { addAaBroadcastRecorder, isAaLaneBusyError, checkAaLaneFree } = aaModule;
  const { pendingUserOpBroadcastRecorder, parseRegistry } = await import('../src/wallet/pending-transactions.ts');
  const { en } = await import('../src/i18n/en.ts');
  const REGISTRY_KEY = 'shiba-wallet.pending-tx.v1';
  const MIN = 60 * 1000;
  const pidKey = sessionNonceKey(installRecord.permissionId);
  const allowed = sessionTestCall(grant.calls[0]);

  /**
   * One test run: its own registry, node wrapper, bundler and call log, on the shared installed session. The
   * registry is registered with `aaMod` (aa.ts by default; a mutant copy of aa.ts keeps recorders of its own).
   */
  const harness = (aaMod = aaModule) => {
    const map = new Map();
    const reg = { getItem: async (k) => (map.has(k) ? map.get(k) : null), setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
    const lane = { seq: new Map(), fail: false, receipt: null, byHash: null };
    const calls = [];
    const laneNode = async (method, params) => {
      if (method === 'eth_call' && same(params[0].to, ENTRYPOINT_V07) && params[0].data.startsWith(sel('getNonce(address,uint192)'))) {
        const key = BigInt('0x' + params[0].data.slice(10 + 64, 10 + 128));
        calls.push(key === pidKey ? 'node:getNonce:permission' : `node:getNonce:${key}`);
        if (lane.fail) throw new Error('RPC error -32000: node unavailable');
        return word((key << 64n) | (lane.seq.get(key) ?? 0n));
      }
      calls.push(`node:${method}`);
      return node(method, params);
    };
    const inner = fakeBundler({ receipt: null });
    const laneBundler = async (method, params) => {
      calls.push(`bundler:${method}`);
      if (method === 'eth_getUserOperationReceipt') {
        if (lane.receipt === 'throw') throw new Error('fake bundler: receipt unavailable');
        return lane.receipt;
      }
      if (method === 'eth_getUserOperationByHash') {
        if (lane.byHash === 'throw') throw new Error('fake bundler: lookup unavailable');
        return lane.byHash;
      }
      return inner(method, params);
    };
    const recorder = pendingUserOpBroadcastRecorder(reg);
    const stop = aaMod.addAaBroadcastRecorder(recorder);
    const records = async () => parseRegistry(await reg.getItem(REGISTRY_KEY)).records.filter((r) => r.kind === 'userop');
    /** Moves every record's sentAt back by `ms` (an older record, as the ten-minute rule reads it). */
    const age = async (ms) => {
      const raw = JSON.parse(await reg.getItem(REGISTRY_KEY));
      for (const r of raw.records) r.sentAt -= ms;
      await reg.setItem(REGISTRY_KEY, JSON.stringify(raw));
    };
    const sends = () => inner.calls.filter((c) => c.method === 'eth_sendUserOperation').length;
    const sb = { node: laneNode, bundler: laneBundler, chainId: CHAIN_ID };
    return { reg, lane, calls, inner, recorder, stop, records, age, sends, sb };
  };

  const h = harness();
  const opEvents = [];
  const stopOpEvents = addAaOperationSentListener((e) => void opEvents.push(e));
  // Each attempt carries a different value (within the grant's cap), so two operations for the same nonce are two
  // different operations with two different hashes, as two real attempts would be.
  let attempt = 0n;
  const send = (mod = { sendSessionCalls }) => {
    attempt += 1n;
    return mod.sendSessionCalls({ bundle: h.sb, record: installRecord, calls: [{ ...allowed, value: attempt }], vault, now: NOW });
  };

  // 1. A free lane: nothing recorded on it, the operation goes out and is recorded on the permission's lane.
  const first = await send().then((x) => x, (e) => e);
  const recs1 = await h.records();
  check('p33-15d: a free permission lane (nothing recorded): the test operation is sent and recorded with its nonce on the permission\'s key, origin session-op',
    typeof first?.userOpHash === 'string' && h.sends() === 1 && recs1.length === 1 && recs1[0].origin === 'session-op' &&
      recs1[0].nonceKey === pidKey.toString() && recs1[0].nonce === (pidKey << 64n).toString(), first?.message ?? JSON.stringify(recs1));
  const earlier = recs1[0]?.userOpHash ?? '';

  // 2. The first still waits (its lane still reads sequence 0): a second one is refused at the guard.
  h.calls.length = 0;
  const loads = vault.loads;
  const events = opEvents.length;
  const second = await send().then(() => null, (e) => e);
  check('p33-15d: a second operation of the same permission while the first waits: refused by the guard (AaLaneBusyError, busy, unsigned form), naming the earlier operation',
    isAaLaneBusyError(second) && second.reason === 'busy' && second.signed === false && second.earlier === earlier, second?.message);
  check('p33-15d: …refused after the chain check and before the fees, the estimate and the submission: the node was asked only its chain id and the permission lane\'s sequence, the bundler nothing',
    JSON.stringify(h.calls) === JSON.stringify(['node:eth_chainId', 'node:getNonce:permission']), JSON.stringify(h.calls));
  check('p33-15d: …the session key was never read (no system prompt), nothing was sent, no operation-sent event, still one record',
    vault.loads === loads && h.sends() === 1 && opEvents.length === events && (await h.records()).length === 1);
  const described = describeSessionError(second, { accountType: 'kernel-v3.3', symbol: 'test ETH', stage: 'send' }, describeSendError);
  check('p33-15d: …described with the existing sentence (aa.lane.busyTitle / aa.lane.busy, "Nothing was signed or sent.") and the earlier operation\'s short hash; no new string',
    described.title === en['aa.lane.busyTitle'] && described.detail.startsWith(`${en['aa.lane.busy']}\n\n`) &&
      described.detail.includes(`${earlier.slice(0, 6)}…${earlier.slice(-4)}`) && /Nothing was signed or sent\./.test(described.detail), JSON.stringify(described));

  // 3. What runs before the guard still runs first.
  h.calls.length = 0;
  const outside = await caught(() => sendSessionCalls({ bundle: h.sb, record: installRecord, calls: [{ to: '0x1111111111111111111111111111111111111111', value: 0n, data: new Uint8Array(0) }], vault, now: NOW }));
  check('p33-15d: with an operation waiting, a call outside the grant is still refused locally first (the engine\'s text, no request at all)',
    /is not allowed by this session/.test(outside?.message ?? '') && h.calls.length === 0, outside?.message);
  const otherChain = { ...h.sb, node: async (method, params) => (method === 'eth_chainId' ? '0x1' : h.sb.node(method, params)) };
  h.calls.length = 0;
  const wrongChain = await caught(() => sendSessionCalls({ bundle: otherChain, record: installRecord, calls: [allowed], vault, now: NOW }));
  check('p33-15d: with an operation waiting, an endpoint on another chain is refused by the chain check, before the guard reads anything',
    wrongChain?.message === 'Endpoint is chain id 1, expected 11155111.' && !isAaLaneBusyError(wrongChain) && !h.calls.some((c) => c.startsWith('node:getNonce')), wrongChain?.message);

  // 4. The fail-closed rule: the lane read and the receipt fail while the earlier operation is young.
  h.lane.fail = true;
  h.lane.receipt = 'throw';
  const unchecked = await send().then(() => null, (e) => e);
  check('p33-15d: the lane read and the receipt fail while the earlier operation is young: refused as unchecked (aa.lane.uncheckedTitle), the key not read, nothing sent',
    isAaLaneBusyError(unchecked) && unchecked.reason === 'unchecked' && unchecked.title === en['aa.lane.uncheckedTitle'] && vault.loads === loads && h.sends() === 1, unchecked?.message);
  h.lane.fail = false;
  h.lane.receipt = null;

  // 5. The ten-minute rule (LANE_WAITING_AGE_MS), unchanged, now on session lanes too.
  await h.age(11 * MIN);
  h.lane.byHash = { userOperation: {} };
  h.calls.length = 0;
  const held = await send().then(() => null, (e) => e);
  check('p33-15d: eleven minutes later, the lane unmoved and the bundler still reporting it (held): refused, the key not read',
    isAaLaneBusyError(held) && held.reason === 'busy' && vault.loads === loads && h.sends() === 1 &&
      JSON.stringify(h.calls) === JSON.stringify(['node:eth_chainId', 'node:getNonce:permission', 'bundler:eth_getUserOperationByHash']), JSON.stringify(h.calls));
  h.lane.byHash = null;
  const afterTen = await send().then((x) => x, (e) => e);
  const recs5 = await h.records();
  check('p33-15d: the ten-minute rule applies to session lanes: eleven minutes later, the lane unmoved and the bundler not reporting it, the guard lets a second operation through FOR THE SAME NONCE',
    typeof afterTen?.userOpHash === 'string' && h.sends() === 2 && recs5.length === 2 && recs5[1].nonce === recs5[0].nonce, afterTen?.message ?? JSON.stringify(recs5));

  // 6. Other lanes never block it; its own lane moved past lets it through.
  h.lane.seq.set(pidKey, 1n);
  const otherPid = sessionNonceKey('0x0badf00d');
  const OTHER_ACCOUNT = '0x' + '79'.repeat(20);
  const waiting = (userOpHash, sender, nonce, chain = M) =>
    h.recorder.record({ chain, userOpHash, sender, owner: OWNER_0, bundler: async () => null, sentAt: Date.now(), kind: 'send', resend: null, nonce });
  const states = [
    await waiting('0x' + '91'.repeat(32), ACCOUNT, 5n), // the account's root lane 0, sequence 5 (the lane reads 0: waiting)
    await waiting('0x' + '92'.repeat(32), ACCOUNT, otherPid << 64n), // another permission's lane
    await waiting('0x' + '93'.repeat(32), OTHER_ACCOUNT, pidKey << 64n), // the same key at another account
    await waiting('0x' + '94'.repeat(32), ACCOUNT, (pidKey << 64n) | 1n, 'eip155:84532'), // the same lane on another network
  ];
  check('(the four waiting records of other lanes are stored)', states.every((s) => s === 'created') && (await h.records()).length === 6, JSON.stringify(states));
  const laneOf = (key, sender = ACCOUNT) => ({ chain: M, sender, key, node: h.sb.node, bundler: h.sb.bundler });
  check('(the root-lane record does occupy the root lane, and another permission\'s record its own lane)',
    (await checkAaLaneFree(laneOf(0n))).kind === 'busy' && (await checkAaLaneFree(laneOf(otherPid))).kind === 'busy');
  h.calls.length = 0;
  const free = await send().then((x) => x, (e) => e);
  const sentRec = (await h.records()).find((r) => r.userOpHash === free?.userOpHash?.toLowerCase()) ?? (await h.records()).at(-1);
  check('p33-15d: a waiting operation on the account\'s ROOT lane, on ANOTHER PERMISSION\'s lane, at another account or on another network does not block it; its own lane moved past (1): sent, for sequence 1',
    typeof free?.userOpHash === 'string' && h.sends() === 3 && sentRec?.nonce === ((pidKey << 64n) | 1n).toString(), free?.message);
  check('p33-15d: …and the guard read only the permission\'s own lane (never lane 0 or the other permission\'s)',
    !h.calls.some((c) => c === 'node:getNonce:0' || c === `node:getNonce:${otherPid}`), JSON.stringify(h.calls));
  check('p33-15d: the converse: the session operations waiting on the permission\'s lane do not occupy the account\'s root lane (a fresh registry with only them)',
    await (async () => {
      const h2 = harness();
      await h2.recorder.record({ chain: M, userOpHash: '0x' + '95'.repeat(32), sender: ACCOUNT, owner: OWNER_0, bundler: async () => null, sentAt: Date.now(), kind: 'session-op', resend: null, nonce: (pidKey << 64n) | 1n });
      h.stop();
      const v0 = await checkAaLaneFree(laneOf(0n));
      const vp = await checkAaLaneFree(laneOf(pidKey));
      h2.stop();
      return v0.kind === 'free' && vp.kind === 'busy';
    })());
  stopOpEvents();

  // 7. MUTANTS of the guard on this path. submitWithPendingRecord requires the guard's answer (aa.ts
  //    AaLaneDecision), so sendSessionCalls without its guard must hand the funnel a decision of its own making
  //    (7a): the funnel refuses it even on a free lane. With the funnel's requirement removed as well (7b), or with
  //    the guard removed from the funnel (7c: assertAaLaneFree issues a decision whatever the verdict), the
  //    scenario of step 2 signs and sends a second operation while the first waits. A mutant that cannot be built
  //    is one FAIL line naming it.
  {
    const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const { rmSync: rm } = await import('node:fs');
    const mDir = resolve(dirname(fileURLToPath(import.meta.url)), `.mutants-sessions-p33-15d-${process.pid}`);
    process.on('exit', () => rm(mDir, { recursive: true, force: true }));
    let made = 0;
    const GUARD_LINE = '  const laneDecision = await assertAaLaneFree({ chain: record.chain, sender: record.account, key: spec.getNonceKey(), node, bundler });\n';
    const FORGED_LINE = '  const laneDecision = { chain: record.chain, sender: record.account, key: spec.getNonceKey(), droppedOnLane: [] };\n';
    const FUNNEL_REQUIREMENT = "  if (!laneDecisions.delete(lane)) throw new Error(t('aa.lanes.wrongPlace'));\n";
    const GUARD_VERDICT = "  if (verdict.kind !== 'free') {\n";
    /** A copy of aa.ts (with the files it re-exports) with `pairs` applied, and a copy of sessions.ts with `sessPairs` applied, importing that aa.ts copy. */
    const copies = async (pairs, sessPairs) => {
      made += 1;
      const aaUrl = writeModuleCopies({ root: ROOT, dir: mDir, prefix: `s${made}`, rel: 'src/wallet/aa.ts', pairs }).url;
      const sessUrl = writeModuleCopies({ root: ROOT, dir: mDir, prefix: `s${made}`, rel: 'src/wallet/sessions.ts', pairs: sessPairs, links: { './aa.ts': aaUrl } }).url;
      return { aaM: await import(aaUrl), sessM: await import(sessUrl) };
    };
    const block = async (name, run) => {
      try {
        await run();
      } catch (e) {
        check(`${name}: the mutant could be built and its checks run`, false, String(e && e.message));
      }
    };
    /** Two operations of the permission on `sessM`, its registry kept by `aaM`; their outcomes and the registry's records. */
    const twice = async ({ aaM, sessM }) => {
      const hm = harness(aaM);
      const sentBefore = h.sends();
      const m1 = await send(sessM).then((x) => x, (e) => e);
      const m2 = await send(sessM).then((x) => x, (e) => e);
      hm.stop();
      // `send` uses h's bundle; h's registry was stopped above, so the mutant's operations are recorded in hm's.
      return { m1, m2, records: await hm.records(), sent: h.sends() - sentBefore, aaM };
    };
    await block('MUTANT 7a (sendSessionCalls without its guard, handing the funnel a decision of its own)', async () => {
      const r = await twice(await copies([], [[GUARD_LINE, FORGED_LINE]]));
      check('MUTANT 7a (sendSessionCalls without its guard, handing the funnel a decision of its own) is caught: the funnel refuses even the first operation on a free lane (aa.lanes.wrongPlace), nothing sent or recorded',
        r.m1?.message === en['aa.lanes.wrongPlace'] && r.m2?.message === en['aa.lanes.wrongPlace'] && r.sent === 0 && r.records.length === 0, String(r.m1?.message));
    });
    await block("MUTANT 7b (the guard removed from sendSessionCalls and the funnel's requirement removed)", async () => {
      const r = await twice(await copies([[FUNNEL_REQUIREMENT, '  laneDecisions.delete(lane);\n']], [[GUARD_LINE, FORGED_LINE]]));
      check("MUTANT 7b (the guard removed from sendSessionCalls and the funnel's requirement removed) is caught: the second operation of the same permission is signed and sent while the first waits",
        typeof r.m1?.userOpHash === 'string' && typeof r.m2?.userOpHash === 'string' && r.sent === 2 && r.records.length === 2, String(r.m2?.message));
    });
    await block('MUTANT 7c (the guard removed from the funnel: assertAaLaneFree issues a decision whatever the verdict)', async () => {
      const r = await twice(await copies([[GUARD_VERDICT, '  if (false) {\n']], []));
      check('MUTANT 7c (the guard removed from the funnel) is caught on the session path: the second operation of the same permission is signed and sent while the first waits (the step 2 refusal fails)',
        typeof r.m1?.userOpHash === 'string' && typeof r.m2?.userOpHash === 'string' && r.sent === 2 && r.records.length === 2, String(r.m2?.message));
    });
    await block('the session scenario on unchanged copies', async () => {
      // The same two operations on unchanged copies: the second is refused, so each mutant above fails only by its change.
      const r = await twice(await copies([], []));
      check('(the same two operations on unchanged copies of aa.ts and sessions.ts: the first is sent, the second refused by the guard)',
        typeof r.m1?.userOpHash === 'string' && r.aaM.isAaLaneBusyError(r.m2) && r.m2.reason === 'busy' && r.sent === 1, String(r.m2?.message));
    });
  }
}

// ---------------------------------------------------------------------------
console.log('check-sessions: on-chain status');
// ---------------------------------------------------------------------------
{
  check('active and in the window → active, not expired', JSON.stringify(await readSessionStatus(node, installRecord, NOW)) === JSON.stringify({ kind: 'active', expired: false }));
  check('past validUntil → active but expired (revoke to clean up)', (await readSessionStatus(node, installRecord, grant.validUntil)).expired === true);
  const wrongSigner = { ...installRecord, grant: { ...installRecord.grant, sessionKey: '0x' + '22'.repeat(20) } };
  check('on-chain signer differs from the grant → unknown, never active', (await readSessionStatus(node, wrongSigner, NOW)).kind === 'unknown');
  node.state.failReads = true;
  const unk = await readSessionStatus(node, installRecord, NOW);
  node.state.failReads = false;
  check('read failure → unknown with the reason', unk.kind === 'unknown' && /node unavailable/.test(unk.reason));
  const e = await caught(() => forgetSession({ record: installRecord, node, store, vault }));
  check('forget refused while the session is active', /still active/.test(e?.message ?? '') && vault.map.size === 1);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: revocation');
// ---------------------------------------------------------------------------
{
  const quote = await prepareSessionRevoke(bundle, OWNER_0, installRecord);
  const expected = permissionRevokeCall(ACCOUNT, installRecord.permissionId, installRecord.policyCount);
  const iface = new ethers.Interface(['function uninstallValidation(bytes21 vId, bytes deinitData, bytes hookDeinitData)']);
  const ethersData = iface.encodeFunctionData('uninstallValidation', [
    toHex(permissionValidationId(installRecord.permissionId)),
    abi.encode(['bytes[]'], [Array(installRecord.policyCount + 1).fill('0x')]),
    '0x',
  ]);
  check('revoke quote = one self-call, data = engine permissionRevokeCall = ethers uninstallValidation',
    quote.calls.length === 1 && same(quote.calls[0].to, ACCOUNT) && toHex(quote.calls[0].data) === toHex(expected.data) && toHex(expected.data) === ethersData);
  check('revoke refused for another owner', /Only the account that granted/.test((await caught(() => prepareSessionRevoke(bundle, '0x' + '33'.repeat(20), installRecord)))?.message ?? ''));
  const { record, userOpHash } = await revokeSession({ record: installRecord, quote, store, vault, submit: (q) => sendAa(bundle, owner, q) });
  const op = fromRpcOp(bundler.lastOp);
  check('submitted revoke op executes uninstallValidation, root-signed by the owner',
    decodeKernelExecute(op.callData).calls[0].data === ethersData &&
      same(ethers.recoverAddress(ethers.hashMessage(getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID)), toHex(op.signature)), OWNER_0));
  check('after the bundler accepted it: key deleted from the vault, record revoking', vault.map.size === 0 && record.localStatus === 'revoking' && !record.keyHeld && record.revokeUserOpHash === userOpHash);
  node.uninstall(record.permissionId);
  const fin = await finalizeSessionRevoke(bundle, record, store, { timeoutMs: 1000, pollMs: 10 });
  check('finalize: receipt + chain agree → revoked', fin.record.localStatus === 'revoked' && fin.status.kind === 'revoked');
  const reuse = await caught(() => sendSessionCalls({ bundle, record: fin.record, calls: [sessionTestCall(grant.calls[0])], vault, now: NOW }));
  check('a revoked session can no longer sign (key gone, refused locally)', /key is held by the dApp|revoked/.test(reuse?.message ?? ''), reuse?.message);
  await forgetSession({ record: fin.record, node, store, vault });
  check('forget after revocation empties the list', (await loadSessions(store)).records.length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: wipe');
// ---------------------------------------------------------------------------
{
  const s = memoryStore();
  const v = fakeVault();
  const k = newSessionKey();
  const g = { ...grant, sessionKey: k.address };
  const p = await prepareSessionInstall(bundle, OWNER_0, ACCOUNT, g, { now: NOW });
  await installSession({ ...p, grant: g, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'Manual', source: 'manual', sessionPrivateKey: k.privateKey, store: s, vault: v, submit: (q) => sendAa(bundle, owner, q) });
  const { keysRemoved } = await forgetAllSessions(s, v);
  check('forgetAllSessions (wipe) deletes every session key and the list', keysRemoved === 1 && v.map.size === 0 && (await loadSessions(s)).records.length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: ERC-7715 over WalletConnect');
// ---------------------------------------------------------------------------
const kernelSmart = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
const event = (id, method, params, chainId = M, topic = 'T1') => ({ id, topic, params: { chainId, request: { method, params } } });
{
  check('ERC-7715 methods: exactly the two implemented names', JSON.stringify(WC_7715_METHODS) === JSON.stringify(['wallet_getSupportedExecutionPermissions', 'wallet_requestExecutionPermissions']));
  check('Kernel smart-account connections offer them; SimpleAccount and EOA connections do not',
    WC_7715_METHODS.every((m) => smartAccountMethodsFor('kernel-v3.3').includes(m)) &&
      WC_7715_METHODS.every((m) => !smartAccountMethodsFor('simple').includes(m)) &&
      WC_SMART_ACCOUNT_METHODS.every((m) => WC_KERNEL_SMART_ACCOUNT_METHODS.includes(m)));
  const proposal = { requiredNamespaces: {}, optionalNamespaces: { eip155: { chains: [M], methods: ['eth_sendTransaction', ...WC_7715_METHODS], events: [] } } };
  const kp = decideProposal(proposal, ACCOUNT, M, smartAccountMethodsFor('kernel-v3.3'));
  const sp = decideProposal(proposal, ACCOUNT, M, smartAccountMethodsFor('simple'));
  check('a Kernel connection approves the 7715 methods the dApp asked for; a SimpleAccount one leaves them out',
    kp.ok && WC_7715_METHODS.every((m) => kp.namespaces.eip155.methods.includes(m)) && sp.ok && !sp.namespaces.eip155.methods.some((m) => WC_7715_METHODS.includes(m)));

  const supported = decideSupportedExecutionPermissions({ accountType: 'kernel-v3.3' }, 'eip155:11155111');
  check('wallet_getSupportedExecutionPermissions → only the wallet type, active chain, ruleTypes [expiry]',
    JSON.stringify(supported.result) === JSON.stringify({ [ERC7715_CALLS_PERMISSION_TYPE]: { chainIds: ['0xaa36a7'], ruleTypes: ['expiry'] } }));
  check('…refused (5101) outside Kernel smart-account sessions', decideSupportedExecutionPermissions(null, M).error?.code === 5101 && decideSupportedExecutionPermissions({ accountType: 'simple' }, M).error?.code === 5101);

  const dappKey = ethers.Wallet.createRandom();
  const dappGrant = {
    sessionKey: dappKey.address,
    calls: [
      { target: RECIPIENT, selector: null, valueLimit: 10n ** 14n },
      // Phase 31 item 2 (slice p31-2): a token-moving call needs a rule, so this
      // transfer fixes its recipient and caps its amount, as the subscription
      // template does (subscriptions.ts subscriptionAllowedCall).
      {
        target: OWNER_0,
        selector: '0xa9059cbb',
        valueLimit: 0n,
        rules: [
          { condition: 'equal', offset: 0, params: [pad32(RECIPIENT)] },
          { condition: 'lessThanOrEqual', offset: 32, params: [word(1_000_000n)] },
        ],
      },
    ],
    validAfter: 0,
    validUntil: NOW + 900,
    // Phase 31 item 2 (slice p31-2): a dApp's grant must carry a fee budget.
    gasBudgetWei: 10n ** 16n,
  };
  const request = grantToErc7715Request(dappGrant, { chainId: CHAIN_ID, account: ACCOUNT, isAdjustmentAllowed: false });
  const parsed = parseWcRequest(event(1, 'wallet_requestExecutionPermissions', [request]), ACCOUNT, M, kernelSmart);
  check('request → parsed permissions with the engine-mapped grant (session key = the dApp’s `to`)',
    parsed.kind === 'permissions' && parsed.grant.sessionKey === dappKey.address && parsed.grant.calls.length === 2 &&
      parsed.grant.calls[0].valueLimit === 10n ** 14n && parsed.grant.validUntil === NOW + 900 && parsed.isAdjustmentAllowed === false);

  const rej = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e instanceof WcRequestRejection ? e : { code: 'not-a-rejection', message: e.message };
    }
  };
  const native = rej(() => parseWcRequest(event(2, 'wallet_requestExecutionPermissions', [{ ...request, permission: { type: 'native-token-allowance', isAdjustmentAllowed: false, data: { allowance: '0x1' } } }]), ACCOUNT, M, kernelSmart));
  check('native-token-allowance → ERC-1193 4200 with the engine’s reason', native?.code === ERC7715_ERRORS.unsupported && native.code === 4200 && /cumulative/.test(native.message));
  const unknownType = rej(() => parseWcRequest(event(3, 'wallet_requestExecutionPermissions', [{ ...request, permission: { ...request.permission, type: 'erc20-token-allowance' } }]), ACCOUNT, M, kernelSmart));
  check('unknown permission type → 4200', unknownType?.code === 4200 && /not supported/.test(unknownType.message));
  const noExpiry = rej(() => parseWcRequest(event(4, 'wallet_requestExecutionPermissions', [{ ...request, rules: [] }]), ACCOUNT, M, kernelSmart));
  check('missing expiry rule → 4200 (open-ended sessions refused)', noExpiry?.code === 4200 && /expiry rule is required/.test(noExpiry.message));
  const selfReq = grantToErc7715Request({ ...dappGrant, calls: [{ target: '0x' + '44'.repeat(20), selector: null, valueLimit: 0n }] }, { chainId: CHAIN_ID });
  selfReq.permission.data.calls[0].target = ACCOUNT;
  selfReq.permission.data.calls[0].selector = '0x12345678';
  const selfRej = rej(() => parseWcRequest(event(5, 'wallet_requestExecutionPermissions', [selfReq]), ACCOUNT, M, kernelSmart));
  check('self-call grant → -32602 with the engine’s exact text', selfRej?.code === -32602 && /may call the account itself only/.test(selfRej.message));
  const fromRej = rej(() => parseWcRequest(event(6, 'wallet_requestExecutionPermissions', [{ ...request, from: OWNER_0 }]), ACCOUNT, M, kernelSmart));
  check('`from` other than the bound smart account → 4100', fromRej?.code === 4100);
  const chainRej = rej(() => parseWcRequest(event(7, 'wallet_requestExecutionPermissions', [{ ...request, chainId: '0x1' }]), ACCOUNT, M, kernelSmart));
  check('request chainId other than the active chain → 4901', chainRej?.code === 4901);
  const twoRej = rej(() => parseWcRequest(event(8, 'wallet_requestExecutionPermissions', [request, request]), ACCOUNT, M, kernelSmart));
  check('more than one PermissionRequest → -32602 (one grant per request)', twoRej?.code === -32602);
  const eoaRej = rej(() => parseWcRequest(event(9, 'wallet_requestExecutionPermissions', [request]), OWNER_0, M));
  const simpleRej = rej(() => parseWcRequest(event(10, 'wallet_requestExecutionPermissions', [request]), ACCOUNT, M, { smartAccount: { accountType: 'simple', signsMessages: false } }));
  check('refused (5101) on EOA and SimpleAccount sessions', eoaRej?.code === 5101 && simpleRej?.code === 5101);

  // Narrowing (isAdjustmentAllowed true): only reductions.
  const narrowed = narrowGrant(parsed.grant, { keep: [true, false], validUntil: NOW + 600 });
  check('narrowGrant drops calls and shortens expiry', narrowed.calls.length === 1 && narrowed.validUntil === NOW + 600);
  check('narrowGrant refuses to widen the expiry or keep nothing',
    /only be shortened/.test((await caught(() => narrowGrant(parsed.grant, { keep: [true, true], validUntil: NOW + 99999 })))?.message ?? '') &&
      /at least one/.test((await caught(() => narrowGrant(parsed.grant, { keep: [false, false], validUntil: NOW + 600 })))?.message ?? ''));

  // Round trip: request → grant → install (same path as manual) → response.
  const s = memoryStore();
  const n = fakeSessionNode();
  const b = fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH } } });
  const kb = kernelBundle(n, b);
  const { install, quote } = await prepareSessionInstall(kb, OWNER_0, ACCOUNT, parsed.grant);
  const { record } = await installSession({
    quote, install, grant: parsed.grant, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3',
    label: 'Uniswap', source: 'erc7715', dappUrl: 'https://app.uniswap.org', sessionPrivateKey: null, store: s, vault: null,
    submit: (q) => sendAa(kb, owner, q),
  });
  check('ERC-7715 install: same explicit root-signed install calls; no key stored by the wallet',
    decodeKernelExecute(fromRpcOp(b.lastOp).callData).calls.length === 2 && !record.keyHeld && record.source === 'erc7715' && !(s._map.get(SESSIONS_KEY) ?? '').includes('privateKey'));
  n.install(record.permissionId, dappKey.address, install.policyCount);
  const fin = await finalizeSessionInstall(kb, record, s, { timeoutMs: 1000, pollMs: 10 });
  const response = buildErc7715Response(fin.record, { isAdjustmentAllowed: false, installTransactionHash: fin.receipt.txHash });
  check('response echoes the granted request: chainId, from = Kernel account, to = dApp session key',
    response.chainId === '0xaa36a7' && response.from === ACCOUNT && response.to === dappKey.address);
  check('response permission = wallet type with the granted calls; expiry rule = validUntil',
    response.permission.type === ERC7715_CALLS_PERMISSION_TYPE && response.permission.isAdjustmentAllowed === false &&
      response.permission.data.calls.length === 2 && response.rules[0].type === 'expiry' && response.rules[0].data.timestamp === NOW + 900);
  check('context = the Kernel validation id; dependencies = [] (deployed account)',
    response.context === toHex(permissionValidationId(record.permissionId)) && Array.isArray(response.dependencies) && response.dependencies.length === 0);
  check('delegationManager deliberately ABSENT (no ERC-7710 manager exists for Kernel permissions)', !('delegationManager' in response) && /delegation manager/.test(ERC7715_LIMITATION_NOTE));
  const k = response[KERNEL_SESSION_RESPONSE_KEY];
  check('Kernel details: permission id, nonce key, signer module, install tx',
    k.permissionId === record.permissionId && BigInt(k.nonceKey) === sessionNonceKey(record.permissionId) &&
      k.signerModule === KERNEL_PERMISSION_MODULES.ecdsaSigner && k.installTransactionHash === TX_HASH && k.entryPoint === ENTRYPOINT_V07);
  const back = parseWcRequest(event(11, 'wallet_requestExecutionPermissions', [{ chainId: response.chainId, from: response.from, to: response.to, permission: response.permission, rules: response.rules }]), ACCOUNT, M, kernelSmart);
  check('response request part maps back to the same grant (engine round trip)',
    back.grant.sessionKey === dappKey.address && back.grant.calls.every((c, i) => c.target === parsed.grant.calls[i].target && c.valueLimit === parsed.grant.calls[i].valueLimit));
  check('a dApp-held session cannot be driven by the wallet (no key)', /held by the dApp/.test((await caught(() => sendSessionCalls({ bundle: kb, record: fin.record, calls: [sessionTestCall(parsed.grant.calls[0])], vault: fakeVault() })))?.message ?? ''));
}

// ---------------------------------------------------------------------------
console.log('check-sessions: minimum terms of a dApp grant and its review lines (phase 31 item 2, slice p31-2)');
// ---------------------------------------------------------------------------
{
  const kernelSmart = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const event = (id, method, params) => ({ id, topic: 'T1', params: { chainId: M, request: { method, params } } });
  const rej = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e instanceof WcRequestRejection ? e : { code: 'not-a-rejection', message: e.message };
    }
  };
  const TOKEN = OWNER_0;
  const TRANSFER = sel('transfer(address,uint256)');
  const APPROVE = sel('approve(address,uint256)');
  const SET_ALL = sel('setApprovalForAll(address,bool)');
  const toRecipient = { condition: 'equal', offset: 0, params: [pad32(RECIPIENT)] };
  const capAt32 = { condition: 'lessThanOrEqual', offset: 32, params: [word(1_000_000n)] };
  const base = {
    sessionKey: ethers.Wallet.createRandom().address,
    calls: [{ target: RECIPIENT, selector: null, valueLimit: 10n ** 14n }],
    validAfter: 0,
    validUntil: NOW + 900,
    gasBudgetWei: 10n ** 16n,
  };
  const ask = (grant, id) => parseWcRequest(event(id, 'wallet_requestExecutionPermissions', [grantToErc7715Request(grant, { chainId: CHAIN_ID, account: ACCOUNT, isAdjustmentAllowed: true })]), ACCOUNT, M, kernelSmart);

  check('a grant with a fee budget, a short expiry and a plain native transfer is accepted', ask(base, 1).kind === 'permissions');
  const { gasBudgetWei: _omit, ...noBudget } = base;
  const budgetRej = rej(() => ask(noBudget, 2));
  check('no fee budget → -32602 with the engine’s exact sentence', budgetRej?.code === -32602 && budgetRej.message === ERC7715_FEE_BUDGET_REQUIRED, budgetRej?.message);
  check('the sentence tells the dApp which field to set', /permission\.data\.gasBudget/.test(ERC7715_FEE_BUDGET_REQUIRED));
  check('the longest expiry is 30 days', ERC7715_MAX_EXPIRY_SECONDS === 2_592_000);
  // Thirty days is counted from the parse time; 60 seconds of slack keeps the
  // accepted case clear of a slow run.
  check('an expiry just inside 30 days is accepted', ask({ ...base, validUntil: NOW + ERC7715_MAX_EXPIRY_SECONDS - 60 }, 3).kind === 'permissions');
  const farRej = rej(() => ask({ ...base, validUntil: NOW + ERC7715_MAX_EXPIRY_SECONDS + 60 }, 4));
  check('an expiry beyond 30 days → -32602 with the engine’s exact sentence', farRej?.code === -32602 && farRej.message === ERC7715_EXPIRY_TOO_FAR, farRej?.message);
  const bare = rej(() => ask({ ...base, calls: [...base.calls, { target: TOKEN, selector: TRANSFER, valueLimit: 0n }] }, 5));
  check('a transfer with no rule → -32602 naming the call and the function',
    bare?.code === -32602 && bare.message.includes(ERC7715_TOKEN_CALL_RULE_REFUSAL) && bare.message.includes('calls[1] (transfer(address,uint256))'), bare?.message);
  const bareApprove = rej(() => ask({ ...base, calls: [{ target: TOKEN, selector: APPROVE, valueLimit: 0n }] }, 6));
  check('an approve with no rule → -32602', bareApprove?.code === -32602 && bareApprove.message.includes(ERC7715_TOKEN_CALL_RULE_REFUSAL));

  // The review lines.
  const TOTAL = 'This grant does not limit the total amount. Each cap applies to one call only, and whoever holds the session key can put several allowed calls into one operation, each up to its cap. Until the session ends, it can move everything this account holds that the allowed calls can reach.';
  const ctx = { symbol: 'ETH', maxFeePerGas: null };
  const plain = erc7715ReviewWarnings(base, ctx);
  check('the review always says the total amount is not limited (exact English pinned)', plain.length === 1 && plain[0] === TOTAL, JSON.stringify(plain));
  const both = erc7715ReviewWarnings({ ...base, calls: [{ target: TOKEN, selector: TRANSFER, valueLimit: 0n, rules: [toRecipient, capAt32] }] }, ctx);
  check('a transfer with both rules adds no line of its own', both.length === 1 && both[0] === TOTAL);
  const onlyTo = erc7715ReviewWarnings({ ...base, calls: [base.calls[0], { target: TOKEN, selector: TRANSFER, valueLimit: 0n, rules: [toRecipient] }] }, ctx);
  check('recipient rule only → the amount is not capped, call 2 named',
    onlyTo.length === 2 && onlyTo[0] === TOTAL && onlyTo[1] === 'Allowed call 2 (transfer(address,uint256)) fixes who receives or may spend the tokens, but no rule caps the amount: each call may move or approve any amount of the token.', onlyTo[1]);
  const onlyCap = erc7715ReviewWarnings({ ...base, calls: [{ target: TOKEN, selector: APPROVE, valueLimit: 0n, rules: [capAt32] }] }, ctx);
  check('amount cap only → anyone may receive, call 1 named',
    onlyCap.length === 2 && onlyCap[1] === 'Allowed call 1 (approve(address,uint256)) caps the amount, but no rule fixes who receives or may spend the tokens: each call may send or approve up to the cap to any address.', onlyCap[1]);
  const operator = erc7715ReviewWarnings({ ...base, calls: [{ target: TOKEN, selector: SET_ALL, valueLimit: 0n, rules: [toRecipient] }] }, ctx);
  check('setApprovalForAll with its operator fixed → the operator line',
    operator.length === 2 && operator[1].startsWith('Allowed call 1 (setApprovalForAll(address,bool)) fixes the operator'), operator[1]);
  check('the operator rule is enough for setApprovalForAll at the parser', ask({ ...base, calls: [{ target: TOKEN, selector: SET_ALL, valueLimit: 0n, rules: [toRecipient] }] }, 7).kind === 'permissions');

  // The fee-budget threshold, in gas at the quoted fee.
  check('the warning threshold is ten recurring swaps’ default budget in gas (10 × DCA_SWAP_GAS_ALLOWANCE × 2)',
    ERC7715_FEE_BUDGET_WARNING_GAS === 10n * DCA_SWAP_GAS_ALLOWANCE * 2n && ERC7715_FEE_BUDGET_WARNING_GAS === 36_000_000n &&
      ERC7715_FEE_BUDGET_WARNING_GAS * 7n === defaultFeeBudgetWei(10, 7n, DCA_SWAP_GAS_ALLOWANCE));
  const fee = 1_000_000_000n;
  const atLimit = erc7715ReviewWarnings({ ...base, gasBudgetWei: ERC7715_FEE_BUDGET_WARNING_GAS * fee }, { symbol: 'ETH', maxFeePerGas: fee });
  const overLimit = erc7715ReviewWarnings({ ...base, gasBudgetWei: ERC7715_FEE_BUDGET_WARNING_GAS * fee + 1n }, { symbol: 'ETH', maxFeePerGas: fee });
  check('a budget equal to the threshold adds no warning', atLimit.length === 1);
  check('a budget one wei above it warns, with both amounts and the symbol',
    overLimit.length === 2 && overLimit[1].startsWith('The fee budget of 0.036000000000000001 ETH is large: it is more than 0.036 ETH,'), overLimit[1]);
  check('no warning while the fee is not quoted yet (nothing to compare)',
    erc7715ReviewWarnings({ ...base, gasBudgetWei: 10n ** 30n }, { symbol: 'ETH', maxFeePerGas: null }).length === 1 &&
      erc7715ReviewWarnings({ ...base, gasBudgetWei: 10n ** 30n }, { symbol: 'ETH', maxFeePerGas: 0n }).length === 1);

  // The rules hold under narrowing.
  const twoCalls = { ...base, calls: [{ target: TOKEN, selector: TRANSFER, valueLimit: 0n, rules: [toRecipient, capAt32] }, { target: TOKEN, selector: APPROVE, valueLimit: 0n, rules: [toRecipient] }] };
  const parsedTwo = ask(twoCalls, 8);
  check('a grant with one fully ruled and one half-ruled token call is accepted', parsedTwo.kind === 'permissions' && parsedTwo.grant.calls.length === 2);
  const kept = narrowGrant(parsedTwo.grant, { keep: [false, true], validUntil: NOW + 600 });
  const keptLines = erc7715ReviewWarnings(kept, ctx);
  check('narrowing keeps the check and the review follows the narrowed calls', kept.calls.length === 1 && keptLines.length === 2 && keptLines[1].startsWith('Allowed call 1 (approve(address,uint256)) fixes who receives'), keptLines[1]);
  const { gasBudgetWei: _o2, ...unbudgeted } = parsedTwo.grant;
  const narrowRej = await caught(() => narrowGrant(unbudgeted, { keep: [true, true], validUntil: NOW + 600 }));
  check('narrowGrant refuses a grant without a fee budget (the minimum terms are checked again)', narrowRej?.message === ERC7715_FEE_BUDGET_REQUIRED, narrowRej?.message);
  const unruled = { ...parsedTwo.grant, calls: [{ target: TOKEN, selector: TRANSFER, valueLimit: 0n }] };
  check('narrowGrant refuses a token call with neither rule', ((await caught(() => narrowGrant(unruled, { keep: [true], validUntil: NOW + 600 })))?.message ?? '').includes(ERC7715_TOKEN_CALL_RULE_REFUSAL));

  // Where the lines are shown.
  // The approval sheet is read whole: its file and the files of its folder (wc-sheet-source.mjs).
  const sheet = wcSheetText();
  const body = sheet.slice(sheet.indexOf('function PermissionRequestBody('));
  // The body ends where the next function of the sheet begins, exported or not.
  const bodyEnd = body.search(/\n(export )?function /);
  check('the dApp permission review renders erc7715ReviewWarnings in WarningBoxes',
    (bodyEnd > 0 ? body.slice(0, bodyEnd) : body).includes('erc7715ReviewWarnings(grant,') && /<WarningBox key=\{line\}>\{line\}<\/WarningBox>/.test(body));
  const views = readFileSync(new URL('../src/components/SessionGrantViews.tsx', import.meta.url), 'utf8');
  check('the shared GrantReview (manual grants, templates) is not changed to show them', !views.includes('erc7715ReviewWarnings') && !views.includes('wc.perm.totalNotLimited'));
}

// ---------------------------------------------------------------------------
console.log('check-sessions: NFT safe transfers and the account\'s own modules in a dApp grant (phase 31 item 2, slice p31-2b)');
// ---------------------------------------------------------------------------
{
  const kernelSmart = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const event = (id, method, params) => ({ id, topic: 'T1', params: { chainId: M, request: { method, params } } });
  const rej = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e instanceof WcRequestRejection ? e : { code: 'not-a-rejection', message: e.message };
    }
  };
  const NFT = OWNER_0;
  const ERC721_SAFE = sel('safeTransferFrom(address,address,uint256)');
  const ERC721_SAFE_DATA = sel('safeTransferFrom(address,address,uint256,bytes)');
  const ERC1155_SAFE = sel('safeTransferFrom(address,address,uint256,uint256,bytes)');
  const ERC1155_BATCH = sel('safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)');
  const toAt32 = { condition: 'equal', offset: 32, params: [pad32(RECIPIENT)] };
  const capAt96 = { condition: 'lessThanOrEqual', offset: 96, params: [word(5n)] };
  const base = {
    sessionKey: ethers.Wallet.createRandom().address,
    calls: [{ target: RECIPIENT, selector: null, valueLimit: 10n ** 14n }],
    validAfter: 0,
    validUntil: NOW + 900,
    gasBudgetWei: 10n ** 16n,
  };
  const ask = (grant, id) => parseWcRequest(event(id, 'wallet_requestExecutionPermissions', [grantToErc7715Request(grant, { chainId: CHAIN_ID, isAdjustmentAllowed: true })]), ACCOUNT, M, kernelSmart);
  const ctx = { symbol: 'ETH', maxFeePerGas: null };
  const RECIPIENT_LINE = (n, fn) => `Allowed call ${n} (${fn}) fixes who receives the tokens, but the function has no amount a rule can cap: each call may send that recipient any NFT, or any number of tokens, that this account holds in the collection.`;

  let id = 100;
  for (const [selector, fn] of [
    [ERC721_SAFE, 'safeTransferFrom(address,address,uint256)'],
    [ERC721_SAFE_DATA, 'safeTransferFrom(address,address,uint256,bytes)'],
    [ERC1155_SAFE, 'safeTransferFrom(address,address,uint256,uint256,bytes)'],
    [ERC1155_BATCH, 'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)'],
  ]) {
    const bare = rej(() => ask({ ...base, calls: [{ target: NFT, selector, valueLimit: 0n }] }, id++));
    check(`${fn} with no rule → -32602 naming the function`, bare?.code === -32602 && bare.message === `calls[0] (${fn}): ${ERC7715_TOKEN_CALL_RULE_REFUSAL}`, bare?.message);
    const ruled = { ...base, calls: [{ target: NFT, selector, valueLimit: 0n, rules: [toAt32] }] };
    check(`${fn} with its recipient fixed is accepted`, ask(ruled, id++).kind === 'permissions');
    const lines = erc7715ReviewWarnings(ruled, ctx);
    const expected = selector === ERC1155_SAFE
      ? `Allowed call 1 (${fn}) fixes who receives or may spend the tokens, but no rule caps the amount: each call may move or approve any amount of the token.`
      : RECIPIENT_LINE(1, fn);
    check(`${fn}, recipient only → its review line (exact English pinned)`, lines.length === 2 && lines[1] === expected, lines[1]);
  }
  const capOnly = { ...base, calls: [{ target: NFT, selector: ERC1155_SAFE, valueLimit: 0n, rules: [capAt96] }] };
  check('ERC-1155 safeTransferFrom with only its amount capped (offset 96) is accepted', ask(capOnly, id++).kind === 'permissions');
  const capLines = erc7715ReviewWarnings(capOnly, ctx);
  check('… and its review says anyone may receive up to the cap', capLines.length === 2 && capLines[1].startsWith('Allowed call 1 (safeTransferFrom(address,address,uint256,uint256,bytes)) caps the amount, but no rule fixes who receives'), capLines[1]);
  const batchCap = rej(() => ask({ ...base, calls: [{ target: NFT, selector: ERC1155_BATCH, valueLimit: 0n, rules: [capAt96] }] }, id++));
  check('a cap on a head word of safeBatchTransferFrom is not an amount cap → refused', batchCap?.code === -32602 && batchCap.message.includes(ERC7715_TOKEN_CALL_RULE_REFUSAL), batchCap?.message);
  check('setApprovalForAll keeps the operator line (not the recipient line)',
    erc7715ReviewWarnings({ ...base, calls: [{ target: NFT, selector: sel('setApprovalForAll(address,bool)'), valueLimit: 0n, rules: [{ condition: 'equal', offset: 0, params: [pad32(RECIPIENT)] }] }] }, ctx)[1]
      .startsWith('Allowed call 1 (setApprovalForAll(address,bool)) fixes the operator'));

  // Part A: a dApp's grant may not allow a call to the account's own modules (the engine's rule, reached through the parser).
  for (const [target, name] of [
    [KERNEL_V3_3.ecdsaValidator, 'the ECDSA validator'],
    [KERNEL_PERMISSION_MODULES.callPolicy, 'the call policy'],
  ]) {
    for (const selector of [sel('onInstall(bytes)'), sel('onUninstall(bytes)'), null]) {
      const r = rej(() => ask({ ...base, calls: [{ target, selector, valueLimit: 0n }] }, id++));
      check(`a dApp grant allowing a call to ${name} (selector ${selector}) → -32602 with the engine's sentence`,
        r?.code === -32602 && r.message === `calls[0].target ${target}: ${SESSION_OWN_MODULE_REFUSAL}`, r?.message);
    }
  }
}

// ---------------------------------------------------------------------------
console.log('check-sessions: controller routing');
// ---------------------------------------------------------------------------
{
  function fakeKit(sessions) {
    const handlers = new Map();
    const calls = { respond: [] };
    return {
      calls,
      respondSessionRequest: async (a) => void calls.respond.push(a),
      approveSession: async () => {},
      rejectSession: async () => {},
      getActiveSessions: () => sessions,
      on(ev, fn) {
        if (!handlers.has(ev)) handlers.set(ev, new Set());
        handlers.get(ev).add(fn);
      },
      off(ev, fn) {
        handlers.get(ev)?.delete(fn);
      },
      async fire(ev, payload) {
        for (const fn of handlers.get(ev) ?? []) await fn(payload);
      },
    };
  }
  const session = (topic, address) => ({
    [topic]: { topic, peer: { metadata: { name: 'Uniswap', url: 'https://app.uniswap.org' } }, namespaces: { eip155: { accounts: [`${M}:${address}`], methods: WC_KERNEL_SMART_ACCOUNT_METHODS } } },
  });
  const last = (kit) => kit.calls.respond[kit.calls.respond.length - 1]?.response;
  const request = grantToErc7715Request(
    { sessionKey: ethers.Wallet.createRandom().address, calls: [{ target: RECIPIENT, selector: null, valueLimit: 1n }], validAfter: 0, validUntil: NOW + 600, gasBudgetWei: 10n ** 16n },
    { chainId: CHAIN_ID },
  );

  const kit = fakeKit(session('T1', ACCOUNT));
  const ctl = new WcController(kit, () => ({ address: OWNER_0, activeChain: M }), { bindingStore: memoryStore() });
  ctl.attach();
  await ctl.rememberSmartBinding({ chain: M, address: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountType: 'kernel-v3.3', factory: KERNEL_V3_3.factory });
  await kit.fire('session_request', event(1, 'wallet_getSupportedExecutionPermissions', []));
  check('controller answers wallet_getSupportedExecutionPermissions without UI on a Kernel session',
    last(kit)?.result?.[ERC7715_CALLS_PERMISSION_TYPE]?.ruleTypes?.[0] === 'expiry' && ctl.getSnapshot().queue.length === 0);
  await kit.fire('session_request', event(2, 'wallet_requestExecutionPermissions', [request]));
  const head = ctl.getSnapshot().queue[0];
  check('wallet_requestExecutionPermissions is QUEUED for approval (never auto-granted)', head?.parsed?.kind === 'permissions' && kit.calls.respond.length === 1);
  await ctl.decline(head.key, { code: ERC7715_ERRORS.userRejected, message: 'The user declined the permission request.' });
  check('user decline answers ERC-1193 4001', last(kit)?.error?.code === 4001);
  await kit.fire('session_request', event(3, 'wallet_requestExecutionPermissions', [{ ...request, permission: { ...request.permission, type: 'native-token-allowance' } }]));
  check('unsupported permission type auto-declined with 4200 (notice shown, not queued)', last(kit)?.error?.code === 4200 && ctl.getSnapshot().queue.length === 0);

  const kitS = fakeKit(session('T1', ACCOUNT));
  const ctlS = new WcController(kitS, () => ({ address: OWNER_0, activeChain: M }), { bindingStore: memoryStore() });
  ctlS.attach();
  await ctlS.rememberSmartBinding({ chain: M, address: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountType: 'simple', factory: '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985' });
  await kitS.fire('session_request', event(1, 'wallet_getSupportedExecutionPermissions', []));
  const a1 = last(kitS);
  await kitS.fire('session_request', event(2, 'wallet_requestExecutionPermissions', [request]));
  check('SimpleAccount smart session: both 7715 methods declined (5101)', a1?.error?.code === 5101 && last(kitS)?.error?.code === 5101);

  const kitE = fakeKit(session('T1', OWNER_0));
  const ctlE = new WcController(kitE, () => ({ address: OWNER_0, activeChain: M }), { bindingStore: memoryStore() });
  ctlE.attach();
  await kitE.fire('session_request', event(1, 'wallet_getSupportedExecutionPermissions', []));
  const e1 = last(kitE);
  await kitE.fire('session_request', event(2, 'wallet_requestExecutionPermissions', [request]));
  check('EOA session: both 7715 methods declined (5101)', e1?.error?.code === 5101 && last(kitE)?.error?.code === 5101);
}

// ---------------------------------------------------------------------------
console.log('check-sessions: subscription source (phase 12 item 2) and key release');
// ---------------------------------------------------------------------------
{
  // Full subscription coverage is in check-subscriptions.mjs; here only the
  // session-level rules those flows rely on.
  const s = memoryStore();
  const v = fakeVault();
  const base = { ...installRecord, localStatus: 'installed', keyHeld: true, revokeUserOpHash: null };
  await saveSessionRecord(base, s);
  const asSub = { ...base, source: 'subscription' };
  const s2 = memoryStore();
  await saveSessionRecord(asSub, s2);
  check('a "subscription" record without terms is dropped on load (terms are mandatory for that source)', (await loadSessions(s2)).records.length === 0 && (await loadSessions(s2)).corrupt);
  const s3 = memoryStore();
  await saveSessionRecord({ ...base, subscription: { terms: {}, tokenSymbol: 'X', tokenDecimals: 6, keyExportedAt: null } }, s3);
  check('terms on a non-subscription record are refused on load', (await loadSessions(s3)).records.length === 0);
  check('Test is offered for manual sessions holding their key, never for subscriptions or without the key',
    sessionCanBeTested(base) && !sessionCanBeTested({ ...base, source: 'subscription' }) && !sessionCanBeTested({ ...base, keyHeld: false }));
  const vid = sessionVaultId(M, ACCOUNT, base.permissionId);
  await v.save(vid, '0x' + '11'.repeat(32));
  const released = await releaseSessionKey(base, s, v);
  check('releaseSessionKey: vault entry removed first, record keyHeld false', !v.map.has(vid) && released.keyHeld === false && (await loadSessions(s)).records[0].keyHeld === false);
  check('releasing again is refused (nothing left to release)', /not on this device/.test((await caught(() => releaseSessionKey(released, s, v)))?.message ?? ''));
  const noKey = await caught(() => sendSessionCalls({ bundle, record: released, calls: [sessionTestCall(grant.calls[0])], vault: v, now: NOW }));
  check('a manual session without its key: plain refusal (not the dApp wording)', /no longer on this device/.test(noKey?.message ?? '') && !/dApp/.test(noKey?.message ?? ''), noKey?.message);
  const dappKey = await caught(() => sendSessionCalls({ bundle, record: { ...released, source: 'erc7715' }, calls: [sessionTestCall(grant.calls[0])], vault: v, now: NOW }));
  check('an ERC-7715 session keeps the "held by the dApp" wording', /held by the dApp/.test(dappKey?.message ?? ''));
}

// prepareAaCalls is imported to keep the quote path visible in this suite's
// dependency list (the install quote goes through it).
void prepareAaCalls;

// ---------------------------------------------------------------------------
console.log('check-sessions: mainnet readiness gate (phase 9 item 6)');
// ---------------------------------------------------------------------------
{
  const node = fakeSessionNode({ chainIdHex: '0x1' });
  const bundler = fakeBundler();
  const mainnetBundle = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: KERNEL_V3_3.factory,
    chainId: 1n,
    accountIndex: 0,
    accountType: 'kernel-v3.3',
    transportFor: (url) => (url.includes('bundler') ? bundler : node),
  });
  const before = node.calls.length;
  const e1 = await caught(() => prepareSessionInstall(mainnetBundle, OWNER_0, ACCOUNT, { sessionKey: OWNER_0, calls: [], validAfter: 0, validUntil: 1 }));
  check('mainnet prepareSessionInstall refused with the readiness reason and zero network calls', /only on test networks/.test(e1?.message ?? '') && node.calls.length === before, e1?.message);
  const store = memoryStore();
  const vault = fakeVault();
  let submitted = false;
  const e2 = await caught(() => installSession({ quote: { calls: [] }, install: { installCalls: [] }, grant: {}, chain: 'eip155:1', account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'x', source: 'manual', sessionPrivateKey: newSessionKey().privateKey, store, vault, submit: async () => { submitted = true; return { userOpHash: '0x' }; } }));
  check('mainnet installSession refused before storing, vaulting or submitting', /only on test networks/.test(e2?.message ?? '') && !submitted && vault.map.size === 0 && (await store.getItem(SESSIONS_KEY)) === null);
  const e3 = await caught(() => sendSessionCalls({ bundle: mainnetBundle, record: { chain: 'eip155:1', grant: '{}', keyHeld: true, localStatus: 'installed' }, calls: [], vault }));
  check('mainnet sendSessionCalls refused before the vault is read or any request', /only on test networks/.test(e3?.message ?? '') && vault.loads === 0 && node.calls.length === before);
}


// ---------------------------------------------------------------------------
console.log('check-sessions: revoke and progress copy (phase 12 rehearsal finding 7)');
// ---------------------------------------------------------------------------
{
  const OLD = 'Signed by your account key. Once the bundler accepts it, the session key is deleted from this device.';
  check('a key still on this device: the old sentence, byte for byte', sessionRevokeKeySentence({ keyHeld: true, source: 'manual' }) === OLD &&
    sessionRevokeKeySentence({ keyHeld: true, source: 'subscription', subscription: { keyExportedAt: null } }) === OLD);
  const handed = sessionRevokeKeySentence({ keyHeld: false, source: 'subscription', subscription: { keyExportedAt: 1_800_000_000_000 } });
  check('a subscription key already handed over: never promises to delete it here; says the merchant’s copy stops working',
    !/deleted from this device/.test(handed) && /no longer holds the subscription key/.test(handed) && /merchant’s copy stops working/.test(handed), handed);
  check('a dApp-held (ERC-7715) key: the dApp’s key stops working', /The dApp holds the session key/.test(sessionRevokeKeySentence({ keyHeld: false, source: 'erc7715' })) && !/deleted from this device/.test(sessionRevokeKeySentence({ keyHeld: false, source: 'erc7715' })));
  check('progress titles: a subscription is never called a "Session install"',
    sessionProgressTitle('subscription') === 'Subscription sent to the bundler' && sessionProgressTitle('install') === 'Session install sent to the bundler' &&
      sessionProgressTitle('revoke') === 'Revocation sent to the bundler' && sessionProgressTitle('test') === 'Session test operation sent to the bundler');
  const screen = readFileSync(new URL('../src/screens/SessionsScreen.tsx', import.meta.url), 'utf8');
  // Phase 20 item 3: the owner-signed installs and revokes go to the pending
  // registry as 'session-setup' (every sendAa on the screen names its kind).
  check('Sessions: every owner-signed submit (installs, revokes) passes kind session-setup to sendAa',
    (screen.match(/sendAa\(sendBundle, signer, q, \{ kind: 'session-setup' \}\)/g) ?? []).length === 4 && !/sendAa\([^)]*\bq\)\)/.test(screen));
  // "sendSessionCalls announces the operation only after the bundler accepted it" is checked by behaviour in the
  // section on how sendSessionCalls reads the bundler's acceptance (a refusal announces nothing; its mutant).
  const subInstall = screen.slice(screen.indexOf('const onSubInstall = async'), screen.indexOf('const onShowKey = async'));
  check('the subscription install reports progress kind "subscription"; the screen title comes from sessionProgressTitle',
    /setProgress\(\{\s*kind: p\.mode === 'recurring' \? 'recurring' : 'subscription',/.test(subInstall) && /\{sessionProgressTitle\(progress\.kind\)\}/.test(screen) && !/\{what\} sent to the bundler/.test(screen));
  check('the revoke confirm uses sessionRevokeKeySentence (no fixed promise to delete the key)',
    /sub=\{sessionRevokeKeySentence\(revokeTarget\.record\)\}/.test(screen) && !screen.includes(`sub="${OLD}"`));
}

// ---------------------------------------------------------------------------
console.log('\ncheck-sessions: endpoint failures and user copy (2026-10-04 emulator run, bugs 4 and 6)');
// ---------------------------------------------------------------------------
{
  const RAW = 'fetch failed: java.net.UnknownHostException: Unable to resolve host "0xrpc.io": No address associated with hostname';
  const dns = new TypeError(RAW);
  const quote = describeSessionError(dns, { accountType: 'kernel-v3.3', symbol: 'test ETH', stage: 'quote' }, describeSendError);
  check('a DNS failure in a quote: plain title, "nothing was signed", sanitized technical detail without the Java class',
    quote.title === SESSION_UNREACHABLE_TITLE && /Nothing was signed\./.test(quote.detail) && /Technical detail: /.test(quote.detail) &&
      !/java\.net|UnknownHostException/.test(quote.title + quote.detail) && /Unable to resolve host/.test(quote.detail), quote.detail);
  const send = describeSessionError(dns, { accountType: 'kernel-v3.3', symbol: 'test ETH', stage: 'send' }, describeSendError);
  check('…at the send step it says "nothing was sent"', /Nothing was sent\./.test(send.detail));
  check('control: the raw path (describeSendError alone) would have shown the Java class name', /java\.net/.test(describeSendError(dns, 'test ETH').detail));
  check('smart-account wording first: a fee rise keeps its own title',
    describeSessionError(new AaFeeRoseError('x'), { accountType: 'kernel-v3.3', symbol: 'ETH', stage: 'send' }, describeSendError).title === AA_FEE_ROSE_TITLE);
  check('a bundler refusal keeps its text verbatim (not sanitized)',
    describeSessionError(new Error('RPC error -32500: AA23 reverted 0x59d52e40'), { accountType: 'kernel-v3.3', symbol: 'ETH', stage: 'send' }, describeSendError).detail ===
      'RPC error -32500: AA23 reverted 0x59d52e40');
  check('a generic quote failure is titled as a quote failure (nothing was signed)',
    describeSessionError(new Error('boom'), { accountType: 'kernel-v3.3', symbol: 'ETH', stage: 'quote' }, describeSendError).title === 'The quote could not be prepared.');

  const st = unknownStatusFrom(dns);
  check('a status read that got no answer: "unknown" in plain words, flagged for the failover, no Java class',
    st.kind === 'unknown' && st.endpointFailure === true && /^the network endpoint did not answer/.test(st.reason) && !/java\.net/.test(sessionStatusText(st)), sessionStatusText(st));
  check('control: other read errors keep their message and are not flagged',
    unknownStatusFrom(new Error('RPC error -32000: down')).reason === 'RPC error -32000: down' && unknownStatusFrom(new Error('x')).endpointFailure === undefined);

  // Only a NODE failure may move a quote to another RPC endpoint.
  const nodeT = markNodeErrors(async () => { throw new TypeError('fetch failed'); });
  const nodeErr = await caught(() => nodeT('eth_chainId', []));
  check('a node transport failure is marked and counts for the failover', isNodeEndpointFailure(nodeErr));
  const bundlerErr = await caught(() => (async () => { throw new TypeError('fetch failed'); })());
  check('the same failure from the bundler does not', !isNodeEndpointFailure(bundlerErr));
  const nodeRevert = await caught(() => markNodeErrors(async () => { throw new Error('RPC error 3: execution reverted'); })('eth_call', []));
  check('a node answer that is not a transport failure does not either', !isNodeEndpointFailure(nodeRevert));
  // Source pins (2026-10-09 recurring-payments rehearsal, finding 1): Expo SDK 57's fetch throws a plain
  // Error("fetch failed: …"), which endpoint-probe isEndpointFailure does not accept; every transport-failure
  // decision in sessions.ts therefore goes through isTransportFailure (behaviour pinned in check-recurring.mjs).
  {
    const sessSrc = readFileSync(new URL('../src/wallet/sessions.ts', import.meta.url), 'utf8');
    const code = sessSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    check('sessions.ts calls isEndpointFailure only inside isTransportFailure, which also accepts "fetch failed: …" on a plain Error (source)',
      (code.match(/isEndpointFailure\(/g) ?? []).length === 1 &&
        /export function isTransportFailure\(error: unknown\): boolean \{\s*if \(isEndpointFailure\(error\)\) return true;\s*return error instanceof Error && \/\^fetch failed\(\?::\|\$\)\/\.test\(error\.message\);\s*\}/.test(code));
    check('unknownStatusFrom, isNodeEndpointFailure and describeSessionError use isTransportFailure (source)',
      /export function unknownStatusFrom[\s\S]{0,160}if \(isTransportFailure\(error\)\)/.test(code) &&
        /export function isNodeEndpointFailure[\s\S]{0,80}isTransportFailure\(error\) &&/.test(code) &&
        /export function describeSessionError[\s\S]{0,400}if \(isTransportFailure\(error\)\)/.test(code));
  }
  const made = [];
  const factory = sessionTransportFor('https://node.example', (url) => { made.push(url); return async () => '0x1'; }, { paymasterUrl: 'https://pm.example', plainHttp: true });
  factory('https://bundler.example');
  const pm = factory('https://pm.example');
  check('session transports: node marked, bundler plain, paymaster keeps the probe transport (as createAaClient does)',
    made.join() === 'https://bundler.example' && pm.toString() === paymasterProbeTransport('https://pm.example').toString());

  // Bug 6: no internal file names in user-facing strings anywhere in the app.
  check('the sessions audit note names no internal file', !/\.ts\b|engine notes|packages\//.test(SESSIONS_AUDIT_NOTE));
  const { createRequire } = await import('node:module');
  const ts = createRequire(import.meta.url)('typescript');
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = new URL('../src/', import.meta.url).pathname;
  const files = [];
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) files.push(p);
    }
  })(root);
  const internal = /engine notes|packages\/|\b[\w-]+\.(?:tsx?|mjs)\b|AGENTS\.md|THREAT_MODEL|docs\/|scripts\//;
  const hits = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n) => {
      if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
      if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || n.expression.getText(sf) === 'require')) return;
      const text =
        ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)
          ? n.text
          : null;
      if (text && internal.test(text)) hits.push(`${f.slice(root.length)}: ${text.trim().slice(0, 80)}`);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  check(`no user-facing string in app/src cites an internal file (${files.length} files scanned)`, hits.length === 0 && files.length > 50, hits.join(' | '));
}

// ---------------------------------------------------------------------------
// Phase 27 item 2 (rollout): the session grant and revoke confirms run the smart-account approval under the
// pre-prompt guard (wallet/pre-prompt-guard.ts), as the Lend screen does: the
// handler runs inside guard.run, "final" comes after the bundler check and
// before the device prompt, the confirm's buttons are disabled while the guard
// is not idle, and the busy line (PrePromptCheckNote) is rendered (source pins).
// ---------------------------------------------------------------------------
{
  const { readFileSync: readGuardSrc } = await import('node:fs');
  const guardOrder = (src, handlerStart, checkCall, gate) => {
    const h = src.indexOf(handlerStart);
    const c = src.indexOf(checkCall, h);
    const f = src.indexOf("step('final');", c);
    const g = src.indexOf(gate, f);
    return h > 0 && c > h && f > c && g > f;
  };
  const guardScreen0 = readGuardSrc(new URL("../src/screens/SessionsScreen.tsx", import.meta.url), 'utf8');
  check("phase 27 item 2: Sessions \u2014 onInstall runs under the guard: the bundler check, then \"final\", then the device prompt",
    guardScreen0.includes('const prePrompt = usePrePromptGuard();') && guardScreen0.includes("const onInstallTap = () => void prePrompt.guard.run((step) => onInstall(step));") &&
      guardOrder(guardScreen0, "const onInstall = async (step: PrePromptStep) => {", "await checkAaQuoteBeforeApproval(sendBundle.bundler, p.quote);", "requireLocalAuth(t('prompt.sessions.grant'))"));
  check("phase 27 item 2: Sessions \u2014 onRevoke runs under the guard: the bundler check, then \"final\", then the device prompt",
    guardScreen0.includes('const prePrompt = usePrePromptGuard();') && guardScreen0.includes("const onRevokeTap = () => void prePrompt.guard.run((step) => onRevoke(step));") &&
      guardOrder(guardScreen0, "const onRevoke = async (step: PrePromptStep) => {", "await checkAaQuoteBeforeApproval(sendBundle.bundler, target.quote);", "requireLocalAuth(revokeApprovalPrompt("));
  check("phase 27 item 2: Sessions \u2014 Grant session and Back disabled while the guard runs, the busy line under it", guardScreen0.includes("<Button title=\"Grant session\" onPress={onInstallTap} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />\n            <Button\n              title=\"Back\"\n              variant=\"secondary\"\n              disabled={prePrompt.stage !== 'idle'}\n              onPress={() => {\n                discardPending();"));
  check("phase 27 item 2: Sessions \u2014 Revoke and Back disabled while the guard runs, the busy line under it", guardScreen0.includes("<Button title={revokeCopy.button} variant=\"destructive\" onPress={onRevokeTap} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />\n            <Button\n              title=\"Back\"\n              variant=\"secondary\"\n              disabled={prePrompt.stage !== 'idle'}\n              onPress={() => {\n                setRevokeTarget(null);"));
  check("phase 27 item 2: Sessions \u2014 no confirm button still calls the handler outside the guard",
    ["onPress={() => void onInstall()}", "onPress={() => void onRevoke()}"].every((old) => !guardScreen0.includes(old)));
}
console.log(`\ncheck-sessions: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

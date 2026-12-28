// Phase 12 item 2 (app half): subscriptions on Kernel session keys, entirely
// OFFLINE. Exercises the exact app modules (src/wallet/subscriptions.ts and
// sessions.ts) under Node's type stripping against fakes:
//  - the form → SubscriptionGrant → session grant mapping, pinned end to end
//    against the ZeroDev SDK vector the engine tests use (permission id and
//    validatorData for 5 USDC / 30 days / 3 payments), and decoded with
//    ethers: ONE allowed call (USDC transfer, recipient EQUAL merchant,
//    amount LESS_THAN_OR_EQUAL cap), TimestampPolicy, GasPolicy and
//    RateLimitPolicy {interval = period, count = payments, startAt = now};
//  - the review copy (engine sentence, on-chain lines, the batch caveat first);
//  - the install through the SAME explicit root-signed path as any session,
//    with the subscription terms stored beside the grant and re-checked on
//    every load (tampered terms drop the record);
//  - the key hand-over: shown once, only after the install is confirmed,
//    deleted from the vault on confirmation, never in the AsyncStorage store,
//    and the wallet can no longer pull or show it afterwards;
//  - the status lines from RateLimitPolicy / GasPolicy reads;
//  - the Sessions screen's TESTNET badge on theme tokens.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-subscriptions.mjs
//
// Nothing is signed against a live chain and nothing is broadcast.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_PERMISSION_MODULES,
  KERNEL_V3_3,
  SUBSCRIPTION_MIN_PERIOD_SECONDS,
  SUBSCRIPTION_NATIVE,
  createSessionKeyAccount,
  encodePermissionInstall,
  getUserOpHash,
  kernelPermissionFromGrant,
  computePermissionId,
  sessionNonceKey,
  subscriptionToGrant,
  toBytes,
  toHex,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import { AA_FEE_FLOOR_HEADROOM_PERCENT, createAaClient, quoteFeesOverFloor, sendAa } from '../src/wallet/aa.ts';
import {
  SESSIONS_KEY,
  describeGrantLimits,
  finalizeSessionInstall,
  installSession,
  loadSessions,
  prepareSessionInstall,
  saveSessionRecord,
  sendSessionCalls,
  sessionCanBeTested,
  sessionVaultId,
  revokeApprovalPrompt,
  revokeConfirmCopy,
  sessionProgressTitle,
} from '../src/wallet/sessions.ts';
import {
  SUBSCRIPTION_KEY_CLIPBOARD_CLEAR_MS,
  SUBSCRIPTION_KEY_CLIPBOARD_WARNING,
  SUBSCRIPTION_KEY_FILE_DELETE_DELAY_MS,
  SUBSCRIPTION_KEY_FILE_DIRECTORY,
  SUBSCRIPTION_KEY_FILE_MIME_TYPE,
  SUBSCRIPTION_REQUOTE_FEE_TOLERANCE_PERCENT,
  permissionIdAtStartNote,
  SUBSCRIPTION_KEY_EXPORT_TYPE,
  SUBSCRIPTION_KEY_WARNING,
  createClipboardAutoClear,
  feeBudgetCapNote,
  restartSubscriptionAt,
  shareSubscriptionKeyFile,
  sortSubscriptionRecords,
  subscriptionFinalDatesLine,
  subscriptionKeyFileName,
  subscriptionNames,
  subscriptionRequoteNeedsReview,
  suggestedFeeBudget,
  SUBSCRIPTION_MAX_PAYMENTS,
  SUBSCRIPTION_PULL_GAS_ALLOWANCE,
  buildSubscription,
  buildSubscriptionKeyExport,
  defaultFeeBudgetWei,
  markSubscriptionKeyExported,
  readSubscriptionStatus,
  subscriptionGrantFor,
  subscriptionKeyStatusText,
  subscriptionMeta,
  subscriptionRecords,
  subscriptionReview,
  subscriptionStatusLines,
  subscriptionSummary,
  subscriptionTokenChoices,
  termsOf,
  SUBSCRIPTION_MAX_PERIOD_SECONDS,
  SUBSCRIPTION_SHORT_WINDOW_SECONDS,
  checkSubscriptionPeriod,
  customPeriodSeconds,
  subscriptionDisplayTitle,
  subscriptionHandoverOffer,
  subscriptionInstallFunding,
  subscriptionInstallKeepBack,
  subscriptionMinPeriodSeconds,
  subscriptionPeriodPresets,
  subscriptionShortWindowWarning,
  readSubscriptionFeeFacts,
  feeBudgetPricingNote,
  feeBudgetSuggestionHint,
  cardShowsBatchingWarning,
  subscriptionInstallFeeCeiling,
  withSubscriptionFeeCeiling,
  SUBSCRIPTION_FEE_BUDGET_REFIT_ROUNDS,
  fitFeeBudgetToInstall,
  minimumViableFeeBudgetWei,
  feeBudgetTooSmallBlock,
  feeBudgetTooSmallWarning,
} from '../src/wallet/subscriptions.ts';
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
import { check, failed, passed } from './harness.mjs';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const SUBSCRIPTION_KEY_HOLDER_TEXT = EN_TABLE['sessions.holder.merchant'];
const SUBSCRIPTION_START_NOTE = EN_TABLE['sessions.subscription.startsWhen'];
const INSTALLED_PERMISSION_ID_LABEL = EN_TABLE['sessions.installedPermissionId'];
const SUBSCRIPTION_EXPIRED_UNHANDED_TEXT = EN_TABLE['sessions.subscription.expiredUnhanded'];
const SUBSCRIPTION_AUDIT_NOTE = EN_TABLE['sessions.subscription.audit'];
const SUBSCRIPTION_KEY_EXPIRED_STATUS_TEXT = EN_TABLE['subscriptionKey.status.expiredStillHere'];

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
const sel = (s) => ethers.id(s).slice(0, 10);
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const pad32 = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
const ZERO = '0x0000000000000000000000000000000000000000';

const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);
const M = 'eip155:11155111';
const CHAIN_ID = 11155111n;
const ACCOUNT = KERNEL_ACCOUNT_0;
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const MERCHANT = '0x000000000000000000000000000000000000bEEF';
const MONTH = 2_592_000;
const TX_HASH = '0x' + 'cd'.repeat(32);
/** ZeroDev SDK vector (packages/chains-evm/test/kernel-subscription.test.ts). */
const SDK_SESSION_KEY = '0x484B87B8D4D73d88ccF7D39C006cC1b078384640';
const SDK_S = 1790000000;
const SDK_PERMISSION_ID = '0x869d0c9f';
const SDK_VALIDATOR_DATA_HASH = '0x23ba027a7294f71aa7b37d5eedf5da6ed974fbc117a617efec49908e06112107';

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
 * Fake node: Kernel fake + the permission views the engine reads (as in
 * check-sessions.mjs) + RateLimitPolicy.rateLimitConfigs / GasPolicy
 * .gasPolicyConfig / status for the subscription reads.
 */
function fakeNode() {
  const base = fakeKernelNode({ chainIdHex: '0xaa36a7', deployedAccounts: new Set([ACCOUNT]) });
  const state = { currentNonce: 1, permissions: new Map(), rate: new Map(), gas: new Map() };
  const calls = [];
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_call') {
      const [{ to, data }] = params;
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
        return abi.encode(['tuple(bytes2,address,bytes22[])'], [[p ? '0x0002' : '0x0000', p ? KERNEL_PERMISSION_MODULES.ecdsaSigner : ZERO, p ? p.policies : []]]);
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('isAllowedSelector(bytes21,bytes4)'))) {
        const [vId] = abi.decode(['bytes21', 'bytes4'], body);
        return word(state.permissions.has(vId.slice(4, 12).toLowerCase()) ? 1 : 0);
      }
      if (data.startsWith(sel('status(bytes32,address)'))) {
        const [id] = abi.decode(['bytes32', 'address'], body);
        const key = id.slice(2, 10).toLowerCase();
        return word(state.permissions.has(key) ? 1 : state.rate.has(key) ? 2 : 0);
      }
      if (same(to, KERNEL_PERMISSION_MODULES.rateLimitPolicy) && data.startsWith(sel('rateLimitConfigs(bytes32,address)'))) {
        const [id] = abi.decode(['bytes32', 'address'], body);
        const r = state.rate.get(id.slice(2, 10).toLowerCase()) ?? { interval: 0, count: 0, startAt: 0 };
        return abi.encode(['uint48', 'uint48', 'uint48'], [r.interval, r.count, r.startAt]);
      }
      if (same(to, KERNEL_PERMISSION_MODULES.gasPolicy) && data.startsWith(sel('gasPolicyConfig(bytes32,address)'))) {
        const [id] = abi.decode(['bytes32', 'address'], body);
        return abi.encode(['uint128', 'bool', 'address'], [state.gas.get(id.slice(2, 10).toLowerCase()) ?? 0n, false, ZERO]);
      }
      if (same(to, KERNEL_PERMISSION_MODULES.ecdsaSigner) && data.startsWith(sel('signer(bytes32,address)'))) {
        const [id] = abi.decode(['bytes32', 'address'], body);
        const p = state.permissions.get(id.slice(2, 10).toLowerCase());
        return pad32(p ? p.signer : ZERO);
      }
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        const [, key] = abi.decode(['address', 'uint192'], body);
        return word(BigInt(key) << 64n);
      }
    }
    return base(method, params);
  };
  transport.calls = calls;
  transport.state = state;
  /** Emulates the inclusion of the install (policies [call, timestamp, gas, rateLimit]). */
  transport.install = (pid, signer, grant) => {
    const key = pid.replace(/^0x/, '').toLowerCase();
    state.currentNonce += 1;
    const modules = [KERNEL_PERMISSION_MODULES.callPolicy, KERNEL_PERMISSION_MODULES.timestampPolicy, KERNEL_PERMISSION_MODULES.gasPolicy, KERNEL_PERMISSION_MODULES.rateLimitPolicy];
    state.permissions.set(key, { nonce: state.currentNonce, signer, policies: modules.map((m) => '0x0000' + m.slice(2)) });
    state.rate.set(key, { interval: grant.rateLimit.intervalSeconds, count: grant.rateLimit.count, startAt: grant.rateLimit.startAt });
    state.gas.set(key, grant.gasBudgetWei);
  };
  return transport;
}

function kernelBundle(node, bundler) {
  return createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: KERNEL_V3_3.factory,
    chainId: CHAIN_ID,
    accountIndex: 0,
    accountType: 'kernel-v3.3',
    transportFor: (url) => (url.includes('bundler') ? bundler : node),
  });
}

const choices = subscriptionTokenChoices(M, 'test ETH');
const usdc = choices.find((c) => same(c.token, USDC));
const native = choices[0];

// ---------------------------------------------------------------------------
console.log('check-subscriptions: token choices and the form');
// ---------------------------------------------------------------------------
check('Sepolia choices: native first, then Circle USDC and EURC (tokens.ts known list, 6 decimals)',
  native.token === SUBSCRIPTION_NATIVE && native.decimals === 18 && native.symbol === 'test ETH' && usdc?.decimals === 6 && choices.some((c) => c.symbol === 'EURC') && choices.length === 3);
check('mainnet offers only the native currency (no known test tokens; readiness keeps sessions off mainnet anyway)', subscriptionTokenChoices('eip155:1', 'ETH').length === 1);
const draft = { merchant: MERCHANT.toLowerCase(), choice: usdc, amount: '5', periodSeconds: MONTH, payments: '3', feeBudget: '0.003', label: 'Streaming' };
const sub = buildSubscription(draft, { now: SDK_S, account: ACCOUNT });
check('form → terms: checksummed merchant, exact 6-decimal amount, start now, expiry = now + 3 periods, exact fee budget',
  sub.merchant === MERCHANT && sub.token === USDC && sub.amountPerPeriod === 5_000_000n && sub.periodSeconds === MONTH && sub.startAt === SDK_S && sub.validUntil === SDK_S + 3 * MONTH && sub.feeBudgetWei === 3_000_000_000_000_000n && sub.label === 'Streaming');
const formErr = async (patch) => (await caught(() => buildSubscription({ ...draft, ...patch }, { now: SDK_S, account: ACCOUNT })))?.message ?? '';
check('form refusals: bad merchant (send screen text), zero amount, too many decimals, non-preset period, payments out of range, bad fee budget',
  /^Merchant: An Ethereum address is 0x/.test(await formErr({ merchant: '0x123' })) &&
    /more than zero/.test(await formErr({ amount: '0' })) &&
    /^Amount:/.test(await formErr({ amount: '1.0000001' })) &&
    /Choose a period/.test(await formErr({ periodSeconds: 999 })) &&
    /1 to 120/.test(await formErr({ payments: String(SUBSCRIPTION_MAX_PAYMENTS + 1) })) &&
    /1 to 120/.test(await formErr({ payments: '1.5' })) &&
    /^Fee budget:/.test(await formErr({ feeBudget: 'abc' })));
const ownErr = (await caught(() => subscriptionGrantFor({ ...sub, merchant: ACCOUNT }, SDK_SESSION_KEY, { account: ACCOUNT, now: SDK_S })))?.message;
check('the engine’s refusal is surfaced verbatim (merchant = your own account)', ownErr === 'The merchant must not be your own account.', ownErr);
const noFee = (await caught(() => subscriptionGrantFor({ ...sub, feeBudgetWei: 0n }, SDK_SESSION_KEY, { account: ACCOUNT, now: SDK_S })))?.message;
check('a fee budget is mandatory (engine text)', /fee budget/.test(noFee ?? ''), noFee);
check('default fee budget = payments × 1,000,000 gas × maxFeePerGas × 2 (live payments after the fork were charged up to 745,173 gas)', SUBSCRIPTION_PULL_GAS_ALLOWANCE === 1_000_000n && defaultFeeBudgetWei(3, 2_000_000_000n) === 3n * 1_000_000n * 2_000_000_000n * 2n);

// ---------------------------------------------------------------------------
console.log('check-subscriptions: grant mapping (pinned to the ZeroDev SDK, decoded with ethers)');
// ---------------------------------------------------------------------------
const sdkGrant = subscriptionGrantFor(sub, SDK_SESSION_KEY, { account: ACCOUNT, now: SDK_S - 10 });
{
  const inst = encodePermissionInstall(sdkGrant, { chainId: CHAIN_ID, account: '0x1D723b78e1D0D84Fd0531e2686285fb1B6414106', currentNonce: 3, validationNonce: 0, now: SDK_S - 10 });
  check('form-built grant → permission id equals the SDK’s (toPermissionValidator, flag 0x0002)', toHex(inst.permissionId) === SDK_PERMISSION_ID, toHex(inst.permissionId));
  check('…and validatorData equals the SDK’s getEnableData byte for byte', ethers.keccak256(inst.validatorData) === SDK_VALIDATOR_DATA_HASH);
  check('ONE allowed call; validAfter = start; validUntil = expiry; gas budget; rate limit {period, 3, start}',
    sdkGrant.calls.length === 1 && sdkGrant.validAfter === SDK_S && sdkGrant.validUntil === SDK_S + 3 * MONTH && sdkGrant.gasBudgetWei === 3_000_000_000_000_000n &&
      sdkGrant.rateLimit.count === 3 && sdkGrant.rateLimit.intervalSeconds === MONTH && sdkGrant.rateLimit.startAt === SDK_S);
  const permission = kernelPermissionFromGrant(sdkGrant);
  check('policies in order: CallPolicy, TimestampPolicy, GasPolicy, RateLimitPolicy; signer SKIP_SIGNATURE (0x0002)',
    permission.policies.map((p) => p.module).join() === [KERNEL_PERMISSION_MODULES.callPolicy, KERNEL_PERMISSION_MODULES.timestampPolicy, KERNEL_PERMISSION_MODULES.gasPolicy, KERNEL_PERMISSION_MODULES.rateLimitPolicy].join() && permission.signer.flag === 2);
  const [perms] = abi.decode(['tuple(bytes1 callType, address target, bytes4 selector, uint256 valueLimit, tuple(uint8 condition, uint64 offset, bytes32[] params)[] rules)[]'], toHex(permission.policies[0].data));
  const p0 = perms[0];
  check('CallPolicy permission (ethers decode): CALL to USDC, transfer(address,uint256) selector, 0 value',
    perms.length === 1 && p0[0] === '0x00' && same(p0[1], USDC) && p0[2] === new ethers.Interface(['function transfer(address,uint256)']).getFunction('transfer').selector && p0[3] === 0n);
  check('rule 0: EQUAL (0) at offset 0 = the merchant word; rule 1: LESS_THAN_OR_EQUAL (4) at offset 32 = 5 USDC',
    p0[4].length === 2 && p0[4][0][0] === 0n && p0[4][0][1] === 0n && p0[4][0][2][0] === abi.encode(['address'], [MERCHANT]) &&
      p0[4][1][0] === 4n && p0[4][1][1] === 32n && p0[4][1][2][0] === abi.encode(['uint256'], [5_000_000n]));
  check('TimestampPolicy data = abi.encode(uint48 start, uint48 expiry)', toHex(permission.policies[1].data) === abi.encode(['uint48', 'uint48'], [SDK_S, SDK_S + 3 * MONTH]));
  check('GasPolicy data = abi.encode(uint128 budget, false, 0x0)', toHex(permission.policies[2].data) === abi.encode(['uint128', 'bool', 'address'], [3_000_000_000_000_000n, false, ZERO]));
  check('RateLimitPolicy data = packed uint48 interval ‖ count ‖ startAt (ethers solidityPacked)',
    toHex(permission.policies[3].data) === ethers.solidityPacked(['uint48', 'uint48', 'uint48'], [MONTH, 3, SDK_S]).toLowerCase());
  const nativeSub = buildSubscription({ ...draft, choice: native, amount: '0.000000000000001', periodSeconds: 120 }, { now: SDK_S, account: ACCOUNT, testnet: true });
  const nativeGrant = subscriptionGrantFor(nativeSub, SDK_SESSION_KEY, { account: ACCOUNT, now: SDK_S - 10 });
  check('native: one call to the merchant, no function, value cap = 1000 wei, rate limit {120 s, 3, start}',
    nativeGrant.calls.length === 1 && nativeGrant.calls[0].target === MERCHANT && nativeGrant.calls[0].selector === null && nativeGrant.calls[0].valueLimit === 1000n && nativeGrant.rateLimit.intervalSeconds === 120);
}

// ---------------------------------------------------------------------------
console.log('check-subscriptions: review copy');
// ---------------------------------------------------------------------------
{
  const r = subscriptionReview({ ...sub, startAt: Date.UTC(2026, 9, 3) / 1000, validUntil: Date.UTC(2026, 11, 2) / 1000 }, { tokenSymbol: 'USDC', tokenDecimals: 6, nativeSymbol: 'test ETH', merchantName: 'Streamy' });
  check('sentence: "Lets <merchant> take up to 5 USDC every 30 days until <date>; at most one pull per period."',
    r.sentence === `Lets Streamy (${MERCHANT}) take up to 5 USDC every 30 days until 2026-12-02 00:00 UTC; at most one pull per period.`, r.sentence);
  check('on-chain lines name the token contract, the merchant, the per-transfer cap, the count, the fee budget and the ERC-1271 switch-off',
    r.enforced[0] === `Only USDC (contract ${USDC}) transfers to ${MERCHANT}, at most 5 USDC each.` &&
      /^At most 2 pulls in total: the first from 2026-10-03 00:00 UTC, then one more every 30 days\.$/.test(r.enforced[1]) &&
      r.enforced[3] === 'Network fees for the pulls are paid by your account, at most 0.003 test ETH in total.' &&
      /cannot sign messages, logins or permits/.test(r.enforced[4]));
  check('the FIRST caveat is the batch residual: per-transfer cap, not a per-period total, up to the whole balance',
    /^ONE PULL CAN HOLD SEVERAL TRANSFERS\./.test(r.caveats[0]) && /does not add\s+them up/.test(r.caveats[0]) && /up to everything this account holds in USDC/.test(r.caveats[0]) && /Keep only what you are willing to pay/.test(r.caveats[0]));
  check('caveats also cover catch-up of missed pulls, who holds the key and revocation', /Missed pulls are not lost/.test(r.caveats[1]) && /Whoever holds the subscription key/.test(r.caveats[2]) && /Revoke/.test(r.caveats[3]));
  const limits = describeGrantLimits(sdkGrant, 'test ETH');
  check('the grant review states RateLimitPolicy as it works: a total count, slots from the start, catch-up, per operation',
    limits.includes('Rate limit: at most 3 operations in total, one more becoming valid every 2592000 s from 2026-09-21 14:13:20 UTC; a missed slot can be used later. Counted per operation, not per transfer.'),
    limits.join(' | '));
  check('…and warns when a rate limit has no start time (every slot already open)',
    describeGrantLimits({ ...sdkGrant, rateLimit: { count: 3, intervalSeconds: 60, startAt: 0 } }, 'test ETH').some((l) => /no start time: every slot is already open/.test(l)));
  check('hand-over warning says shown once and deleted after confirmation', /shown once/.test(SUBSCRIPTION_KEY_WARNING) && /deleted from this device/.test(SUBSCRIPTION_KEY_WARNING));
}

// ---------------------------------------------------------------------------
console.log('check-subscriptions: install (same explicit root-signed path) and stored terms');
// ---------------------------------------------------------------------------
const NOW = Math.floor(Date.now() / 1000);
const store = memoryStore();
const vault = fakeVault();
const node = fakeNode();
const bundler = fakeBundler({ receipt: { success: true, receipt: { transactionHash: TX_HASH } } });
const bundle = kernelBundle(node, bundler);
const live = buildSubscription({ ...draft, periodSeconds: 120, payments: '3' }, { now: NOW, account: ACCOUNT, testnet: true });
const keyBytes = ethers.randomBytes(32);
const keyHex = ethers.hexlify(keyBytes).toLowerCase();
const sessionAccount = createSessionKeyAccount(keyBytes.slice());
const liveGrant = subscriptionGrantFor(live, sessionAccount.address, { account: ACCOUNT, now: NOW });
let record;
{
  const { install, quote } = await prepareSessionInstall(bundle, OWNER_0, ACCOUNT, liveGrant, { now: NOW });
  check('quote = exactly the engine’s two install self-calls from the deployed Kernel account', quote.calls.length === 2 && quote.calls.every((c, i) => toHex(c.data) === toHex(install.installCalls[i].data) && same(c.to, ACCOUNT)) && !quote.eip7702);
  const wrongTerms = await caught(() => installSession({ quote, install, grant: liveGrant, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'Subscription: x', source: 'subscription', subscription: subscriptionMeta({ ...live, amountPerPeriod: 6_000_000n }, usdc), sessionPrivateKey: keyBytes.slice(), store, vault, submit: async () => ({ userOpHash: '0x' }) }));
  check('terms that do not match the grant are refused before anything is stored', /do not match the grant/.test(wrongTerms?.message ?? '') && vault.map.size === 0 && (await store.getItem(SESSIONS_KEY)) === null);
  const noTerms = await caught(() => installSession({ quote, install, grant: liveGrant, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'x', source: 'subscription', sessionPrivateKey: keyBytes.slice(), store, vault, submit: async () => ({ userOpHash: '0x' }) }));
  check('a subscription without terms (or terms on a manual session) is refused', /belong exactly to subscription grants/.test(noTerms?.message ?? ''));
  const res = await installSession({
    quote, install, grant: liveGrant, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3',
    label: 'Subscription: Streaming', source: 'subscription', subscription: subscriptionMeta(live, usdc),
    sessionPrivateKey: keyBytes.slice(), store, vault,
    submit: (q) => sendAa(bundle, owner, q),
  });
  record = res.record;
  const op = fromRpcOp(bundler.lastOp);
  const recovered = ethers.recoverAddress(ethers.hashMessage(getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID)), toHex(op.signature));
  check('the install op is ROOT-signed (ethers recovers the owner EOA) and executes the two install calls', same(recovered, OWNER_0) && decodeKernelExecute(op.callData).calls.length === 2);
  const loaded = (await loadSessions(store)).records[0];
  check('stored record: source subscription, terms kept, key held (until the hand-over), keyExportedAt null',
    loaded.source === 'subscription' && loaded.subscription.tokenSymbol === 'USDC' && loaded.subscription.tokenDecimals === 6 && loaded.keyHeld && loaded.subscription.keyExportedAt === null && termsOf(loaded).amountPerPeriod === 5_000_000n);
  check('subscriptionRecords picks it; the Test button is never offered for a subscription', subscriptionRecords([loaded]).length === 1 && sessionCanBeTested(loaded) === false && sessionCanBeTested({ ...loaded, source: 'manual' }) === true);
  check('summary line', subscriptionSummary(loaded, 'Streamy') === `5 USDC every 2 minutes to Streamy (${MERCHANT}) (token ${USDC})`, subscriptionSummary(loaded, 'Streamy'));
  const raw = await store.getItem(SESSIONS_KEY);
  check('the AsyncStorage-shaped store never holds the private key', !raw.toLowerCase().includes(keyHex.slice(2)));

  // Tampered terms on disk: the record no longer matches its grant → dropped and flagged.
  const tampered = memoryStore();
  const parsed = JSON.parse(raw);
  const k = Object.keys(parsed.records)[0];
  parsed.records[k].subscription.terms.amountPerPeriod = '50000000';
  await tampered.setItem(SESSIONS_KEY, JSON.stringify(parsed));
  const tl = await loadSessions(tampered);
  check('stored terms that no longer map to the stored grant drop the record (flagged corrupt)', tl.records.length === 0 && tl.corrupt);
  const stripped = memoryStore();
  const p2 = JSON.parse(raw);
  delete p2.records[k].subscription;
  await stripped.setItem(SESSIONS_KEY, JSON.stringify(p2));
  check('a subscription record without terms is dropped', (await loadSessions(stripped)).records.length === 0);

  const early = await caught(() => buildSubscriptionKeyExport(loaded, vault));
  check('the key cannot be shown before the install is confirmed on-chain', /confirmed on-chain/.test(early?.message ?? ''));
  node.install(loaded.permissionId, sessionAccount.address, liveGrant);
  const fin = await finalizeSessionInstall(bundle, loaded, store, { timeoutMs: 1000, pollMs: 1 });
  record = fin.record;
  check('finalize → installed / active (same path as any session)', record.localStatus === 'installed' && fin.status.kind === 'active');
}

// ---------------------------------------------------------------------------
console.log('check-subscriptions: status from RateLimitPolicy / GasPolicy');
// ---------------------------------------------------------------------------
{
  const st = await readSubscriptionStatus(node, record, NOW);
  check('read: live, 3 payments left, next slot = start, fee budget = the grant’s', st.kind === 'ok' && st.state.remainingPulls === 3 && st.state.nextSlotAt === NOW && st.state.feeBudgetLeftWei === 3_000_000_000_000_000n && st.next.kind === 'now');
  const lines = subscriptionStatusLines(record, st, 'test ETH');
  check('lines: due now, 0 of 3 taken, fee budget left', /^Next payment: due now/.test(lines[0]) && lines[1] === '0 of 3 payments taken.' && lines[2] === 'Fee budget left: 0.003 test ETH.', lines.join(' | '));
  const key = record.permissionId.slice(2);
  node.state.rate.set(key, { interval: 120, count: 2, startAt: NOW + 120 });
  const st2 = await readSubscriptionStatus(node, record, NOW + 5);
  const lines2 = subscriptionStatusLines(record, st2, 'test ETH');
  check('after one pull: next payment not before the next slot, 1 of 3 taken', st2.next.kind === 'later' && /^Next payment: not before /.test(lines2[0]) && lines2[1] === '1 of 3 payments taken.', lines2.join(' | '));
  node.state.rate.set(key, { interval: 120, count: 0, startAt: NOW + 360 });
  check('all taken', subscriptionStatusLines(record, await readSubscriptionStatus(node, record, NOW + 300), 'test ETH')[0] === 'All payments taken.');
  node.state.rate.set(key, { interval: 120, count: 2, startAt: NOW + 120 });
  const broken = await readSubscriptionStatus(async () => { throw new Error('RPC error -32000: down'); }, record, NOW);
  check('read failure → "Status unknown" with the reason, never a guess', broken.kind === 'unknown' && /Status unknown: RPC error -32000: down/.test(subscriptionStatusLines(record, broken, 'test ETH')[0]));
}

// ---------------------------------------------------------------------------
console.log('check-subscriptions: key hand-over (shown once, then deleted)');
// ---------------------------------------------------------------------------
{
  const payload = await buildSubscriptionKeyExport(record, vault);
  check('payload: type, chain, account, permission id, nonce key, signer module, terms and THE key from the vault',
    payload.type === SUBSCRIPTION_KEY_EXPORT_TYPE && payload.chainId === '11155111' && payload.account === ACCOUNT && payload.permissionId === record.permissionId &&
      payload.nonceKey === '0x' + sessionNonceKey(record.permissionId).toString(16) && payload.signerModule === KERNEL_PERMISSION_MODULES.ecdsaSigner &&
      payload.sessionPrivateKey === keyHex && same(payload.sessionKey, sessionAccount.address) && payload.subscription.amountPerPeriod === '5000000' && payload.entryPoint === ENTRYPOINT_V07);
  check('payload key derives (ethers) to the grant’s session address', same(new ethers.Wallet(payload.sessionPrivateKey).address, sessionAccount.address));
  check('…and its terms map back to the installed grant (a keeper can check pulls locally)', JSON.stringify(subscriptionToGrant(termsOf(record), payload.sessionKey, { now: null }).calls.map((c) => c.target)) === JSON.stringify([USDC]));
  check('key status before the hand-over', /Key still on this device/.test(subscriptionKeyStatusText(record)));
  const after = await markSubscriptionKeyExported(record, store, vault, 1_800_000_000_000);
  const vid = sessionVaultId(M, ACCOUNT, record.permissionId);
  check('confirmation deletes the key from the vault and records the time; keyHeld false', !vault.map.has(vid) && after.keyHeld === false && after.subscription.keyExportedAt === 1_800_000_000_000);
  const reloaded = (await loadSessions(store)).records[0];
  check('stored record reflects the hand-over (and still never holds the key)', reloaded.keyHeld === false && reloaded.subscription.keyExportedAt === 1_800_000_000_000 && !(await store.getItem(SESSIONS_KEY)).includes(keyHex.slice(2)));
  check('key status after the hand-over names the time', /^Key handed to the merchant 2027-01-15 08:00:00 UTC and deleted/.test(subscriptionKeyStatusText(reloaded)), subscriptionKeyStatusText(reloaded));
  const again = await caught(() => buildSubscriptionKeyExport(reloaded, vault));
  check('the key can never be shown again', /already handed over/.test(again?.message ?? ''));
  const twice = await caught(() => markSubscriptionKeyExported(reloaded, store, vault));
  check('a second hand-over confirmation is refused', /not on this device/.test(twice?.message ?? ''));
  const loadsBefore = vault.loads;
  const pull = await caught(() => sendSessionCalls({ bundle, record: reloaded, calls: [{ to: USDC, value: 0n, data: toBytes(new ethers.Interface(['function transfer(address,uint256)']).encodeFunctionData('transfer', [MERCHANT, 1n])) }], vault, now: NOW + 1 }));
  check('the wallet cannot pull with a handed-over key (plain message, vault not read)', /handed to the merchant/.test(pull?.message ?? '') && vault.loads === loadsBefore, pull?.message);
  // Defence in depth: a tampered record claiming keyHeld with a hand-over time is refused too.
  const bogus = { ...reloaded, keyHeld: true };
  check('a record that says "handed over" is never exported even if keyHeld were set', /already handed over/.test((await caught(() => buildSubscriptionKeyExport(bogus, vault)))?.message ?? ''));
  await saveSessionRecord(reloaded, store);
}

// ---------------------------------------------------------------------------
console.log('check-subscriptions: Sessions screen source checks');
// ---------------------------------------------------------------------------
{
  const screen = readFileSync(new URL('../src/screens/SessionsScreen.tsx', import.meta.url), 'utf8');
  // The screen draws the shared badge (src/ui/NetworkBadge.tsx), which holds the colours.
  const badge = readFileSync(new URL('../src/ui/NetworkBadge.tsx', import.meta.url), 'utf8');
  const badgeOk = (screenSrc, badgeSrc) =>
    screenSrc.includes("import { NetworkBadge } from '../ui/NetworkBadge';") && /<NetworkBadge look=\{/.test(screenSrc) && !/function NetworkBadge\(/.test(screenSrc) &&
    badgeSrc.includes('backgroundColor: theme.testnetFill') && badgeSrc.includes('color: theme.onTestnetFill') &&
    ![screenSrc, badgeSrc].some((x) => /#e07800/i.test(x) || /'#ffffff'/i.test(x));
  check('TESTNET badge uses theme.testnetFill / theme.onTestnetFill (no hard-coded #e07800 or white): the screen draws the shared NetworkBadge', badgeOk(screen, badge));
  check('…mutant caught: the shared badge with a hard-coded white text', !badgeOk(screen, badge.replace('color: theme.onTestnetFill', "color: '#ffffff'")));
  check('…mutant caught: the screen without the shared badge', !badgeOk(screen.replace("import { NetworkBadge } from '../ui/NetworkBadge';", ''), badge));
  check('subscriptions install through installSession with source "subscription" (the same explicit path)', /source: 'subscription'/.test(screen) && /installSession\(/.test(screen));
  check('the key screen blocks screenshots (expo-screen-capture) while it is open', /preventScreenCaptureAsync\('subscription-key'\)/.test(screen) && /allowScreenCaptureAsync\('subscription-key'\)/.test(screen));
  check('showing the key and approving the subscription both pass the biometric gate', /requireLocalAuth\(t\('prompt\.subscription\.showKey'\)\)/.test(screen) && /requireLocalAuth\(t\('prompt\.subscription\.approve'\)\)/.test(screen));
  check('the Test button is gated on sessionCanBeTested', /usable && sessionCanBeTested\(r\)/.test(screen));
  check('the batch caveat is rendered in a WarningBox on the review and the list card', (screen.match(/<WarningBox>\{(batchCaveat|review\.caveats\[0\])\}<\/WarningBox>/g) ?? []).length >= 2);
}


// ---------------------------------------------------------------------------
console.log('check-subscriptions: phase 12 rehearsal fixes (findings 1–7 and 9)');
// ---------------------------------------------------------------------------
const screenSrc = readFileSync(new URL('../src/screens/SessionsScreen.tsx', import.meta.url), 'utf8');
{
  // Finding 1: the clock starts when Start is tapped.
  const REVIEW_OPENED = NOW - 600; // the user read the review for ten minutes
  const reviewed = buildSubscription({ ...draft, choice: native, amount: '0.000000000000001', periodSeconds: 120, payments: '3' }, { now: REVIEW_OPENED, account: ACCOUNT, testnet: true });
  const stale = await caught(() => subscriptionGrantFor(reviewed, SDK_SESSION_KEY, { account: ACCOUNT, now: NOW }));
  check('the problem reproduced: terms fixed at Review (3 × 2 min) have expired ten minutes later (engine refusal)', /already have expired/.test(stale?.message ?? ''), stale?.message);
  const restarted = restartSubscriptionAt(reviewed, NOW);
  check('restartSubscriptionAt: start = now, expiry moves by the same amount, still 3 payments, every other term unchanged',
    restarted.startAt === NOW && restarted.validUntil === NOW + 360 && restarted.merchant === reviewed.merchant && restarted.amountPerPeriod === reviewed.amountPerPeriod &&
      restarted.feeBudgetWei === reviewed.feeBudgetWei && restarted.periodSeconds === 120 && restarted.label === reviewed.label);
  const key2 = ethers.randomBytes(32);
  const key2Account = createSessionKeyAccount(key2.slice());
  const g2 = subscriptionGrantFor(restarted, key2Account.address, { account: ACCOUNT, now: NOW });
  check('the restarted grant passes the engine: validAfter = rate-limit start = now, 3 operations, expiry now + 6 min',
    g2.validAfter === NOW && g2.rateLimit.startAt === NOW && g2.rateLimit.count === 3 && g2.validUntil === NOW + 360);
  const store2 = memoryStore();
  const vault2 = fakeVault();
  const { install: inst2, quote: q2 } = await prepareSessionInstall(bundle, OWNER_0, ACCOUNT, g2, { now: NOW });
  const res2 = await installSession({
    quote: q2, install: inst2, grant: g2, chain: M, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3',
    label: subscriptionNames('', MERCHANT, null).recordLabel, source: 'subscription', subscription: subscriptionMeta(restarted, native),
    sessionPrivateKey: key2.slice(), store: store2, vault: vault2, submit: (q) => sendAa(bundle, owner, q),
  });
  check('the install carries the RESTARTED terms (stored start = the time Start was tapped)', termsOf(res2.record).startAt === NOW && termsOf(res2.record).validUntil === NOW + 360);
  check('the success screen line states the final dates and the count',
    subscriptionFinalDatesLine(restarted) === `Final terms: the first payment can be taken from ${new Date(NOW * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC, then one more every 2 minutes (3 in total); nothing after ${new Date((NOW + 360) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
    subscriptionFinalDatesLine(restarted));
  check('requote tolerance: same fee or +20% → no second review; +21% or sponsorship ended → review again',
    SUBSCRIPTION_REQUOTE_FEE_TOLERANCE_PERCENT === 20n &&
      !subscriptionRequoteNeedsReview({ fee: 100n, sponsored: false }, { fee: 100n, sponsored: false }) &&
      !subscriptionRequoteNeedsReview({ fee: 100n, sponsored: false }, { fee: 120n, sponsored: false }) &&
      subscriptionRequoteNeedsReview({ fee: 100n, sponsored: false }, { fee: 121n, sponsored: false }) &&
      subscriptionRequoteNeedsReview({ fee: 0n, sponsored: true }, { fee: 50n, sponsored: false }) &&
      !subscriptionRequoteNeedsReview({ fee: 100n, sponsored: false }, { fee: 0n, sponsored: true }));
  const inst = screenSrc.slice(screenSrc.indexOf('const onSubInstall = async'), screenSrc.indexOf('const onShowKey = async'));
  const at = (needle) => inst.indexOf(needle);
  check('onSubInstall order: restart the clock → re-quote → fee re-check → biometric gate → installSession',
    at('restartSubscriptionAt(reviewed.subscription, now)') > 0 && at('restartSubscriptionAt(') < at('prepareSessionInstall(') &&
      at('prepareSessionInstall(') < at('subscriptionRequoteNeedsReview(') && at('subscriptionRequoteNeedsReview(') < at("requireLocalAuth(t('prompt.subscription.approve'))") &&
      at("requireLocalAuth(t('prompt.subscription.approve'))") < at('installSession(') && /quote: p\.quote,\s*\n\s*install: p\.install,\s*\n\s*grant: p\.grant/.test(inst));
  check('the review explains that the start is fixed when Start is tapped', screenSrc.includes("{recurring ? t('sessions.recurring.startsWhen') : t('sessions.subscription.startsWhen')}") && /when you tap Start subscription/.test(SUBSCRIPTION_START_NOTE));

  // Finding 6 of the development-build pass (2026-10-10): the review showed
  // one permission id and Start installed another.
  {
    const gReviewed = subscriptionGrantFor(reviewed, key2Account.address, { account: ACCOUNT, now: REVIEW_OPENED });
    const pidReviewed = toHex(computePermissionId(kernelPermissionFromGrant(gReviewed)));
    const pidStarted = toHex(computePermissionId(kernelPermissionFromGrant(g2)));
    check('the permission id depends on the start time: the reviewed grant and the restarted one (same session key) have different ids',
      pidReviewed !== pidStarted && gReviewed.sessionKey === g2.sessionKey);
    check('…and the id that is installed is the restarted grant\'s (the record carries it)',
      res2.record.permissionId === pidStarted.toLowerCase() && res2.record.permissionId === toHex(inst2.permissionId).toLowerCase());
    check('the review line says the id is assigned at Start and shown on the next screen (exact)',
      permissionIdAtStartNote('Start subscription') ===
        'Kernel permission id: assigned when you tap Start subscription. It is computed from the terms, which restart at that moment, so the id that is installed is shown on the next screen. The session key above stays the same.');
    const reviewSrc = screenSrc.slice(screenSrc.indexOf('key="sub-confirm"'), screenSrc.indexOf("if ((phase === 'sub-form'"));
    check('the subscription / recurring review shows no permission id, only the note (source)',
      /permissionId=\{null\}\s*\n\s*\/>\s*\n\s*<Text[^>]*>\{permissionIdAtStartNote\(startButton\)\}<\/Text>/.test(reviewSrc) &&
        !reviewSrc.includes('install.permissionId'));
    const progressSrc = screenSrc.slice(screenSrc.indexOf('key="progress"'), screenSrc.indexOf("if ((phase === 'confirm'"));
    check('the success screen shows the installed id, set from the stored record by onSubInstall (source)',
      INSTALLED_PERMISSION_ID_LABEL === 'Kernel permission id (installed)' &&
        /<Row label=\{t\('sessions\.installedPermissionId'\)\} value=\{progress\.permissionId\} mono theme=\{theme\} \/>/.test(progressSrc) &&
        /finalTerms,\s*\n\s*permissionId: record\.permissionId,/.test(inst));
  }

  // Finding 2: review order and scroll position.
  const confirm = screenSrc.slice(screenSrc.indexOf('key="sub-confirm"'), screenSrc.indexOf('Technical details (the grant as installed)'));
  const w = confirm.indexOf('<WarningBox>{batchCaveat}</WarningBox>');
  const sentenceAt = confirm.indexOf('{review.sentence}');
  const enforcedAt = confirm.indexOf('Your account enforces on-chain:');
  check('review order: the batch warning box FIRST, then the plain sentence, then the on-chain bullets', w > 0 && w < sentenceAt && sentenceAt < enforcedAt, `${w} ${sentenceAt} ${enforcedAt}`);
  // Each view's scroll view is drawn by the shared Screen piece (or, were one
  // added, the app's ScrollView directly): both are counted.
  const scrollViews = (screenSrc.match(/<(?:Screen|ScrollView)\b/g) ?? []).length;
  const keyed = (screenSrc.match(/<(?:Screen|ScrollView) key="[a-z-]+"/g) ?? []).length;
  check('every phase’s ScrollView has its own key (a fresh view opens at the top instead of reusing the previous scroll offset)', scrollViews > 0 && scrollViews === keyed, `${keyed}/${scrollViews}`);

  // Finding 3: the fee budget follows the payment count and is capped.
  const s3 = suggestedFeeBudget({ payments: 3, maxFeePerGas: 2_000_000_000n, balance: 10n ** 18n, nativeAmountPerPayment: 0n });
  const s6 = suggestedFeeBudget({ payments: 6, maxFeePerGas: 2_000_000_000n, balance: 10n ** 18n, nativeAmountPerPayment: 0n });
  check('suggestion follows the payment count (6 payments = twice 3)', s3.wei === defaultFeeBudgetWei(3, 2_000_000_000n) && s6.wei === 2n * s3.wei && !s6.capped);
  const poor = suggestedFeeBudget({ payments: 6, maxFeePerGas: 2_000_000_000n, balance: 4_000_000_000_000_000n, nativeAmountPerPayment: 0n });
  check('capped at the balance when the account cannot afford it (the rehearsal’s ~0.006 > balance)', poor.capped && poor.wei === 4_000_000_000_000_000n && poor.uncapped === s6.wei);
  const nat = suggestedFeeBudget({ payments: 3, maxFeePerGas: 2_000_000_000n, balance: 4_000_000_000_000_000n, nativeAmountPerPayment: 1_000_000_000_000_000n });
  check('native subscription: the payments themselves are set aside first (4 − 3 × 1 = 1 milli-ETH spare)', nat.capped && nat.wei === 1_000_000_000_000_000n && nat.spare === 1_000_000_000_000_000n);
  const none = suggestedFeeBudget({ payments: 3, maxFeePerGas: 2_000_000_000n, balance: 1n, nativeAmountPerPayment: 1n });
  check('nothing to spare → no pre-fill and a note saying to fund the account', none.wei === null && none.capped && /Fund the account first/.test(feeBudgetCapNote(none.spare, none.uncapped, 'test ETH')));
  check('cap note names what can be spared and the usual budget', feeBudgetCapNote(1_000_000_000_000_000n, 6_000_000_000_000_000n, 'test ETH') === 'Lowered to what your account can spare (0.001 test ETH); the usual budget for this many payments would be 0.006 test ETH. Fund the account or enter a budget by hand.');
  check('invalid payment count or unknown fee → no suggestion', suggestedFeeBudget({ payments: 0, maxFeePerGas: 1n, balance: null, nativeAmountPerPayment: 0n }).wei === null && suggestedFeeBudget({ payments: 3, maxFeePerGas: null, balance: 1n, nativeAmountPerPayment: 0n }).wei === null);
  check('the form shows the suggestion until the user types (feeEdited) and submits what it shows',
    /value=\{subFeeBudgetText\}/.test(screenSrc) && /feeEdited: t\.trim\(\) !== ''/.test(screenSrc) && /feeBudget: feeBudgetText,/.test(screenSrc) && /payments: Number\(subForm\.payments\.trim\(\)\)/.test(screenSrc));

  // Finding 4: default names and list order.
  check('unnamed: "Subscription to 0x0000…bEEF" (never "Subscription: Subscription"); terms label "to 0x0000…bEEF"',
    subscriptionNames('', MERCHANT, null).recordLabel === 'Subscription to 0x0000…bEEF' && subscriptionNames('  ', MERCHANT, null).termsLabel === 'to 0x0000…bEEF');
  check('typed name or contact name: "Subscription: <name>"', subscriptionNames('Streaming', MERCHANT, 'Streamy').recordLabel === 'Subscription: Streaming' && subscriptionNames('', MERCHANT, 'Streamy').recordLabel === 'Subscription: Streamy');
  check('the default terms label passes the engine’s name rule', subscriptionGrantFor({ ...restarted, label: subscriptionNames('', MERCHANT, null).termsLabel }, SDK_SESSION_KEY, { account: ACCOUNT, now: NOW }).calls.length === 1);
  check('the screen no longer falls back to the literal "Subscription"', !/\|\| 'Subscription'/.test(screenSrc) && /label: p\.recordLabel/.test(screenSrc));
  const rec = (localStatus, createdAt) => ({ localStatus, createdAt, permissionId: `${localStatus}${createdAt}` });
  const sorted = sortSubscriptionRecords([rec('revoked', 300), rec('installed', 100), rec('failed', 400), rec('installing', 200), rec('revoked', 50)]);
  check('list order: live (newest first), then failed, then revoked — an old live one above a new revoked one',
    sorted.map((r) => r.permissionId).join() === 'installing200,installed100,failed400,revoked300,revoked50', sorted.map((r) => r.permissionId).join());
  check('the Subscriptions list renders through sortSubscriptionRecords', /\{sortSubscriptionRecords\(records\.filter\(/.test(screenSrc));

  // Finding 5: per-card refresh and refresh on focus.
  check('each subscription card has its own "Refresh status" calling refreshRecord(r); the list reloads on focus',
    /onPress=\{\(\) => refreshRecord\(r\)\}/.test(screenSrc) && /useFocusEffect\(reloadList\)/.test(screenSrc));

  // Finding 7: copy.
  check('key holder phrase has no nested parentheses', `Session key (held by ${SUBSCRIPTION_KEY_HOLDER_TEXT})`.match(/\(/g).length === 1 && screenSrc.includes("sessionKeyHolder={recurring ? t('sessions.holder.phoneOnly') : t('sessions.holder.merchant')}"));
}

{
  // Finding 9: the key leaves as a FILE, never as shared plain text.
  const events = [];
  let scheduled = null;
  const deps = (opts = {}) => ({
    available: async () => opts.available ?? true,
    sweep: () => events.push('sweep'),
    write: (name, text) => {
      events.push(`write:${name}:${text.length}`);
      return { uri: `file:///cache/${SUBSCRIPTION_KEY_FILE_DIRECTORY}/${name}`, remove: () => events.push('remove') };
    },
    share: async (uri) => {
      events.push(`share:${uri}`);
      if (opts.shareFails) throw new Error('share failed');
    },
    schedule: (fn, ms) => {
      scheduled = { fn, ms };
      events.push(`schedule:${ms}`);
    },
  });
  const name = subscriptionKeyFileName({ chainId: '11155111', permissionId: '0x762FB3F6' });
  check('file name: chain and permission id only (public data), .json', name === 'shiba-subscription-key_11155111_0x762fb3f6.json');
  await shareSubscriptionKeyFile('{"k":1}', name, deps());
  check('share: sweep leftovers → write → share the FILE uri → delete scheduled after the sheet closes',
    events.join('|') === `sweep|write:${name}:7|share:file:///cache/${SUBSCRIPTION_KEY_FILE_DIRECTORY}/${name}|schedule:${SUBSCRIPTION_KEY_FILE_DELETE_DELAY_MS}` && SUBSCRIPTION_KEY_FILE_DELETE_DELAY_MS === 10_000,
    events.join('|'));
  scheduled.fn();
  check('…and the scheduled deletion removes the file', events.at(-1) === 'remove');
  events.length = 0;
  const failed2 = await caught(() => shareSubscriptionKeyFile('{"k":1}', name, deps({ shareFails: true })));
  check('share failure: the file is deleted at once and the error is shown', failed2?.message === 'share failed' && events.at(-1) === 'remove' && !events.some((e) => e.startsWith('schedule')));
  events.length = 0;
  const unavailable = await caught(() => shareSubscriptionKeyFile('{"k":1}', name, deps({ available: false })));
  check('no file sharing on the device: refused before anything is written', /not available/.test(unavailable?.message ?? '') && events.length === 0);
  check('mime type application/json (same as the recovery record file)', SUBSCRIPTION_KEY_FILE_MIME_TYPE === 'application/json');

  // Clipboard: copy, then overwrite with "" after 60 s (or when the screen closes).
  const writes = [];
  const timers = [];
  const clip = createClipboardAutoClear({
    setString: async (t) => void writes.push(t),
    setTimer: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length - 1; },
    clearTimer: (h) => { timers[h].cleared = true; },
  });
  await clip.clearNow();
  check('leaving without copying never touches the clipboard', writes.length === 0);
  await clip.copy('SECRET');
  check('copy writes the key and schedules the overwrite at 60 s', writes.join('|') === 'SECRET' && timers[0].ms === 60_000 && SUBSCRIPTION_KEY_CLIPBOARD_CLEAR_MS === 60_000 && clip.pending());
  timers[0].fn();
  await new Promise((r) => setTimeout(r, 0));
  check('after 60 s the clipboard is overwritten with an empty string', writes.join('|') === 'SECRET|' && !clip.pending());
  await clip.copy('SECRET2');
  await clip.copy('SECRET3');
  check('a second copy replaces the pending timer', timers[1].cleared === true && !timers[2].cleared);
  await clip.clearNow();
  check('clearNow (screen closed) overwrites a pending copy at once and cancels its timer', writes.at(-1) === '' && timers[2].cleared);
  check('warning says the clipboard is readable by other apps and when it is emptied', /can be read by other apps/.test(SUBSCRIPTION_KEY_CLIPBOARD_WARNING) && /60 seconds/.test(SUBSCRIPTION_KEY_CLIPBOARD_WARNING));

  const handover = readFileSync(new URL('../src/components/SubscriptionKeyHandover.tsx', import.meta.url), 'utf8');
  check('the key screen uses the file + auto-clear hand-over, not the plain-text ShareActions',
    /<SubscriptionKeyHandoverActions text=\{keyExport\.text\} fileName=\{keyExport\.fileName\} \/>/.test(screenSrc) && !/ShareActions/.test(screenSrc));
  check('the hand-over component never shares text: expo-sharing shareAsync on a file uri, no React Native Share',
    /Sharing\.shareAsync\(uri,/.test(handover) && !/\bShare\.share\(/.test(handover) && !/from 'react-native';[^\n]*\bShare\b/.test(handover) && /mimeType: SUBSCRIPTION_KEY_FILE_MIME_TYPE/.test(handover));
  check('on unmount it overwrites a pending copy and sweeps leftover files', /keyClipboard\.clearNow\(\)/.test(handover) && /sweepSubscriptionKeyFiles\(\);/.test(handover));
  check('screenshots stay blocked while the key screen is open', /preventScreenCaptureAsync\('subscription-key'\)/.test(screenSrc));
}

// ---------------------------------------------------------------------------
console.log('check-subscriptions: phase 13 item 4 follow-ups (custom period, install fee, expired hand-over, legacy titles, Copied mark)');
// ---------------------------------------------------------------------------
{
  // 1. Periods: the testing preset only on test networks; custom periods within bounds.
  check('"2 minutes (testing)" is offered on test networks only',
    subscriptionPeriodPresets(true).some((p) => p.seconds === 120) && !subscriptionPeriodPresets(false).some((p) => p.seconds === 120) && subscriptionPeriodPresets(false).length === 4);
  check('custom period minimum = the engine’s SUBSCRIPTION_MIN_PERIOD_SECONDS (60 s) on test networks, 1 hour elsewhere; maximum 365 days',
    subscriptionMinPeriodSeconds(true) === SUBSCRIPTION_MIN_PERIOD_SECONDS && SUBSCRIPTION_MIN_PERIOD_SECONDS === 60 && subscriptionMinPeriodSeconds(false) === 3600 && SUBSCRIPTION_MAX_PERIOD_SECONDS === 365 * 86400);
  const c = (n, u, t = true) => customPeriodSeconds(n, u, t);
  check('custom: 45 minutes / 6 hours / 14 days → seconds', c('45', 60).seconds === 2700 && c(' 6 ', 3600).seconds === 21600 && c('14', 86400).seconds === 14 * 86400);
  check('custom refusals: empty, zero, fractions, signs, letters, unknown unit',
    !c('', 60).ok && !c('0', 60).ok && !c('1.5', 3600).ok && !c('-3', 60).ok && !c('ten', 60).ok && /unit/.test(c('5', 7).error));
  check('custom bounds: 1 minute OK on a test network, refused elsewhere; 366 days refused; 365 days OK',
    c('1', 60).ok && c('1', 60, false).error === 'Period: from 1 hour to 365 days.' && /to 365 days/.test(c('366', 86400).error) && c('365', 86400).ok);
  check('checkSubscriptionPeriod: whole minutes only, else "Choose a period."', checkSubscriptionPeriod(999, true) === 'Choose a period.' && checkSubscriptionPeriod(120, true) === null && checkSubscriptionPeriod(120, false) !== null);
  const custom90 = buildSubscription({ ...draft, periodSeconds: 90 * 60 }, { now: SDK_S, account: ACCOUNT, testnet: true });
  check('buildSubscription accepts a custom period and the engine maps it (rate limit interval = the period)',
    custom90.periodSeconds === 5400 && subscriptionGrantFor(custom90, SDK_SESSION_KEY, { account: ACCOUNT, now: SDK_S - 10 }).rateLimit.intervalSeconds === 5400);
  check('buildSubscription refuses 2 minutes off test networks (the default context is the stricter one)',
    /from 1 hour/.test((await caught(() => buildSubscription({ ...draft, periodSeconds: 120 }, { now: SDK_S, account: ACCOUNT })))?.message ?? ''));
  const short = buildSubscription({ ...draft, periodSeconds: 120, payments: '3' }, { now: NOW, account: ACCOUNT, testnet: true });
  const warn = subscriptionShortWindowWarning(short);
  check('short terms (3 × 2 min = 6 min) warn on the review, naming the total and the hand-over',
    SUBSCRIPTION_SHORT_WINDOW_SECONDS === 600 && warn === 'These terms last only 6 minutes in total (3 payments, one every 2 minutes). Handing the key to the merchant and the merchant\'s first pull happen inside the first period, so some payments may never be taken. Choose a longer period or more payments unless this is a quick test.', warn);
  check('exactly ten minutes or more: no warning', subscriptionShortWindowWarning({ startAt: 1000, validUntil: 1600, periodSeconds: 120 }) === null && subscriptionShortWindowWarning({ startAt: 1000, validUntil: 1599, periodSeconds: 60 }) !== null);

  // 2. The install's own fee: kept back by the pre-fill, checked on the review.
  const q = (over) => ({ amount: 0n, fee: 1_000n, senderBalance: 10_000n, deposit: undefined, sponsored: false, sender: ACCOUNT, ...over });
  check('keep-back = the part of the install fee the balance pays (deposit first; sponsored → 0)',
    subscriptionInstallKeepBack(q({})) === 1_000n && subscriptionInstallKeepBack(q({ deposit: 400n })) === 600n && subscriptionInstallKeepBack(q({ deposit: 5_000n })) === 0n && subscriptionInstallKeepBack(q({ sponsored: true })) === 0n);
  const kept = suggestedFeeBudget({ payments: 3, maxFeePerGas: 2_000_000_000n, balance: 4_000_000_000_000_000n, nativeAmountPerPayment: 1_000_000_000_000_000n, installFeeFromBalance: 300_000_000_000_000n });
  check('pre-fill cap keeps back the install fee (4 − 3 × 1 − 0.3 = 0.7 milli-ETH)', kept.capped && kept.wei === 700_000_000_000_000n);
  check('…the cap note says what was kept back; without it the note is unchanged',
    feeBudgetCapNote(700_000_000_000_000n, 6_000_000_000_000_000n, 'test ETH', 300_000_000_000_000n).endsWith(' 0.0003 test ETH is kept back for the install\'s own worst-case network fee.') &&
      feeBudgetCapNote(1_000_000_000_000_000n, 6_000_000_000_000_000n, 'test ETH') === 'Lowered to what your account can spare (0.001 test ETH); the usual budget for this many payments would be 0.006 test ETH. Fund the account or enter a budget by hand.');
  const g = { startAt: 0, validUntil: 360, periodSeconds: 120, feeBudgetWei: 1_000n, amountPerPeriod: 10n, token: SUBSCRIPTION_NATIVE };
  const fine = subscriptionInstallFunding(q({}), g, 'test ETH');
  check('affordable install: Start offered, no warnings', fine.canStart && !fine.block && !fine.depositNote && !fine.shortfall);
  // The rehearsal: fee 0.001895 > balance 0.001427, payable only because of the 0.000474 deposit.
  const viaDeposit = subscriptionInstallFunding(q({ fee: 1_895_000n, senderBalance: 1_427_000n, deposit: 474_000n }), { ...g, feeBudgetWei: 1n, amountPerPeriod: 0n, token: USDC }, 'test ETH');
  check('fee above the balance but covered by the deposit: Start offered, with a note naming the deposit',
    viaDeposit.canStart && /EntryPoint deposit \(0\.000000000000474 test ETH\) pays the difference/.test(viaDeposit.depositNote ?? ''), viaDeposit.depositNote);
  const blocked = subscriptionInstallFunding(q({ fee: 1_895_000n, senderBalance: 1_427_000n, deposit: 467_999n }), g, 'test ETH');
  check('balance + deposit below the install fee: NO Start, and the block names the address to fund',
    !blocked.canStart && blocked.block?.includes(`Fund the smart account address ${ACCOUNT}`) && /Nothing was signed\.$/.test(blocked.block ?? ''), blocked.block);
  check('the review hides Start when the install cannot be paid (source)', /\{funding\.canStart \? <Button title=\{startButton\}/.test(screenSrc) && screenSrc.includes("const startButton = recurring ? 'Start recurring payment' : 'Start subscription';") && screenSrc.includes('{funding.block ? <WarningBox>{funding.block}</WarningBox> : null}'));
  const tight = subscriptionInstallFunding(q({ fee: 1_000n, senderBalance: 2_000n }), g, 'test ETH');
  check('payments + fee budget above what the install leaves: a warning, Start still offered',
    tight.canStart && /keeps at most 0\.000000000000001 test ETH/.test(tight.shortfall ?? '') && /the payments and the fee budget can use up to 0\.00000000000000103 test ETH/.test(tight.shortfall ?? ''), tight.shortfall);
  check('sponsored install: never blocked', subscriptionInstallFunding(q({ fee: 0n, senderBalance: 0n, sponsored: true }), { ...g, feeBudgetWei: 0n, amountPerPeriod: 0n }, 'x').canStart);
  check('Review lowers an UNEDITED pre-fill through fitFeeBudgetToInstall, re-quoting the lowered grant, and keeps the FINAL quote (source)',
    /if \(!subForm\.feeEdited\) \{[\s\S]{0,900}const fit = await fitFeeBudgetToInstall\(\{[\s\S]{0,500}requote: async \(feeBudgetWei\) => \{\s*const lowered = grantFor\(\{ \.\.\.sub0, feeBudgetWei \}, key\.address, \{ account, now \}\);\s*const r = await quoteOnNode\(\(b\) => prepareSessionInstall\(b, owner, account, lowered, \{ now \}\)\);/.test(screenSrc) &&
      /if \(fit\.lowered\) \{\s*feeBudgetLowered = fit\.lowered;\s*subscription = \{ \.\.\.sub0, feeBudgetWei: fit\.feeBudgetWei \};\s*grant = grantFor\(subscription, key\.address, \{ account, now \}\);\s*\(\{ install, quote, bundle: quotedOn \} = fit\.attempt\);/.test(screenSrc) &&
      !/refit\.wei < subscription\.feeBudgetWei/.test(screenSrc));

  // Finding 4 of the 2026-10-09 recurring-payments rehearsal: the lowering was computed from the FIRST
  // quote; the re-quote came back higher and the review's funding warning fired for the app's own
  // suggestion. Figures shaped like the rehearsal (balance 0.01465, deposit 0.000347, 3 payments of
  // 1,000 wei, 2.31 gwei, bundler estimate 0.007953 test ETH; the re-quote's displayed worst case
  // about 38.8 gwei (38,808,000,068 wei) higher — the rehearsal's own figure, 38,808,000,067 wei,
  // came from fees that cannot be reproduced exactly here).
  {
    const BAL = 14_650_000_000_000_000n;
    const DEP = 347_000_000_000_000n;
    const F1 = 7_953_000_000_000_000n;
    const F2 = F1 + 32_340_000_056n;
    const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
    const quoteOf = (fee) => ({ amount: 0n, fee, total: fee, senderBalance: BAL, deposit: DEP, sponsored: false, sender: ACCOUNT });
    const rise = subscriptionInstallFeeCeiling(quoteOf(F2)) - subscriptionInstallFeeCeiling(quoteOf(F1));
    check('fixture: the re-quote\'s displayed worst case is 38,808,000,068 wei above the first', rise === 38_808_000_068n, String(rise));
    const g3 = { startAt: 0, validUntil: 900, periodSeconds: 300, amountPerPeriod: 1_000n, token: SUBSCRIPTION_NATIVE };
    const base = { payments: 3, maxFeePerGas: 2_310_000_004n, nativeAmountPerPayment: 1_000n };
    const uncapped = defaultFeeBudgetWei(3, 2_310_000_004n);
    // What the OLD single-round code did: lower from the first quote, then show the review for the second.
    const oldBudget = suggestedFeeBudget({ ...base, balance: BAL, installFeeFromBalance: subscriptionInstallKeepBack(withSubscriptionFeeCeiling(quoteOf(F1))) }).wei;
    const oldReview = subscriptionInstallFunding(withSubscriptionFeeCeiling(quoteOf(F2)), { ...g3, feeBudgetWei: oldBudget }, 'test ETH', 'recurring');
    check('control: the old one-round lowering trips the review\'s funding warning when the re-quote is higher (the bug)', oldReview.shortfall !== null);
    const calls = [];
    const fit = await fitFeeBudgetToInstall({ ...base, feeBudgetWei: uncapped, attempt: { quote: quoteOf(F1), n: 0 }, requote: async (b) => (calls.push(b), { quote: quoteOf(F2), n: calls.length }) });
    const review = subscriptionInstallFunding(withSubscriptionFeeCeiling(fit.attempt.quote), { ...g3, feeBudgetWei: fit.feeBudgetWei }, 'test ETH', 'recurring');
    check('re-checked against the NEW quote: lowered once more, and the review shows NO shortfall for the app\'s own suggestion',
      fit.kind === 'fitted' && fit.fits && calls.length === 2 && fit.attempt.n === 2 && review.shortfall === null && review.canStart &&
        fit.lowered?.from === uncapped && fit.lowered?.to === fit.feeBudgetWei && fit.feeBudgetWei < oldBudget && oldBudget - fit.feeBudgetWei === rise &&
        fit.keptBack === subscriptionInstallKeepBack(withSubscriptionFeeCeiling(quoteOf(F2))), `${json(fit)} ${review.shortfall}`);
    const rising = [];
    const keepRising = await fitFeeBudgetToInstall({ ...base, feeBudgetWei: uncapped, attempt: { quote: quoteOf(F1) }, requote: async (b) => (rising.push(b), { quote: quoteOf(F1 + BigInt(rising.length) * 10_000_000_000_000n) }) });
    check(`bounded: a fee that keeps rising is re-quoted at most ${SUBSCRIPTION_FEE_BUDGET_REFIT_ROUNDS} times; fits:false (the review then warns honestly)`,
      SUBSCRIPTION_FEE_BUDGET_REFIT_ROUNDS === 2 && rising.length === 2 && keepRising.kind === 'fitted' && keepRising.fits === false && keepRising.rounds === 2);
    const falling = [];
    const fell = await fitFeeBudgetToInstall({ ...base, feeBudgetWei: uncapped, attempt: { quote: quoteOf(F1) }, requote: async (b) => (falling.push(b), { quote: quoteOf(F1 / 2n) }) });
    check('never raised: a re-quote that came back LOWER keeps the lowered budget (one re-quote)', fell.kind === 'fitted' && fell.fits && falling.length === 1 && fell.feeBudgetWei === falling[0]);
    let unexpected = 0;
    const roomyBudget = 3_000_000_000_000_000n; // fits beside the install and is above one period's worst-case fee (0.00231)
    const roomy = await fitFeeBudgetToInstall({ ...base, feeBudgetWei: roomyBudget, attempt: { quote: quoteOf(F1) }, requote: async () => (unexpected += 1, { quote: quoteOf(F1) }) });
    check('a budget that already fits is left alone (no re-quote, nothing lowered)', unexpected === 0 && roomy.kind === 'fitted' && roomy.fits && roomy.lowered === null && roomy.feeBudgetWei === roomyBudget);
    const broke = await fitFeeBudgetToInstall({ ...base, feeBudgetWei: uncapped, attempt: { quote: { ...quoteOf(F1), senderBalance: 1_000n } }, requote: async () => (unexpected += 1, { quote: quoteOf(F1) }) });
    check('nothing to spare: cannot-fit (no-spare) with the figures for the cap note (no re-quote)',
      unexpected === 0 && broke.kind === 'cannot-fit' && broke.reason === 'no-spare' && broke.spare === 0n && broke.uncapped === uncapped);
  }

  // The 2026-10-11 DCA in-app finding: the keep-back can auto-fit a budget
  // BELOW one period's worst-case fee, so the plan installs but its very first
  // operation is refused on-chain (AA23 PolicyFailed, GasPolicy). The fit now
  // refuses that case (cannot-fit, too-small) and Start is withheld. The
  // minimum-viable rule and its messages are shared by subscriptions,
  // recurring payments (check-recurring) and recurring swaps (check-dca).
  {
    const GAS = SUBSCRIPTION_PULL_GAS_ALLOWANCE;
    const FEE = 2_310_000_004n;
    const minViable = minimumViableFeeBudgetWei(FEE, GAS);
    check('minimumViableFeeBudgetWei = one period at the signed fee (gasAllowance × maxFeePerGas); null without a fee',
      minViable === GAS * FEE && minViable === 2_310_000_004_000_000n && minimumViableFeeBudgetWei(null, GAS) === null && minimumViableFeeBudgetWei(0n, GAS) === null);
    const bigDeposit = 10n ** 18n; // the deposit covers the install fee, so nothing is kept back from the balance
    const quoteAt = (balance) => ({ amount: 0n, fee: 1_000_000_000_000_000n, total: 1_000_000_000_000_000n, senderBalance: balance, deposit: bigDeposit, sponsored: false, sender: ACCOUNT });
    const low = 500_000_000_000_000n; // 0.0005 test ETH spare, below minViable (0.002310000004)
    const tiny = await fitFeeBudgetToInstall({
      payments: 3, maxFeePerGas: FEE, nativeAmountPerPayment: 0n, feeBudgetWei: defaultFeeBudgetWei(3, FEE),
      attempt: { quote: quoteAt(low) }, requote: async () => ({ quote: quoteAt(low) }),
    });
    check('an auto-fitted budget below one period\'s worst-case fee is REFUSED (cannot-fit, too-small) rather than installed',
      tiny.kind === 'cannot-fit' && tiny.reason === 'too-small' && tiny.fittedBudget === low && tiny.minViable === minViable);
    check('feeBudgetTooSmallBlock names what could be kept back, one period’s cost and what to add',
      feeBudgetTooSmallBlock({ fittedBudget: tiny.fittedBudget, minViable: tiny.minViable, nativeSymbol: 'test ETH', word: 'payment' }) ===
        'This plan cannot run: after the one-time set-up fee, only 0.0005 test ETH could be kept back for the payments, but one payment can cost up to 0.002310000004 test ETH at today’s fee. Add about 0.001810000004 test ETH to the smart account, or set a larger fee budget. Nothing was signed.');
    // Well-funded: unchanged — no regression to the existing keep-back.
    let reqs = 0;
    const rich = await fitFeeBudgetToInstall({
      payments: 3, maxFeePerGas: FEE, nativeAmountPerPayment: 0n, feeBudgetWei: defaultFeeBudgetWei(3, FEE),
      attempt: { quote: quoteAt(10n ** 18n) }, requote: async () => (reqs += 1, { quote: quoteAt(10n ** 18n) }),
    });
    check('a well-funded plan is unchanged: fitted, nothing lowered, budget well above one period (no regression)',
      reqs === 0 && rich.kind === 'fitted' && rich.lowered === null && rich.feeBudgetWei === defaultFeeBudgetWei(3, FEE) && rich.feeBudgetWei >= minViable);
    // A TYPED budget is never lowered: it is warned about, not blocked.
    check('feeBudgetTooSmallWarning fires only for a TYPED budget below one period; null otherwise',
      feeBudgetTooSmallWarning({ feeBudgetWei: 1n, edited: true, maxFeePerGas: FEE, nativeSymbol: 'test ETH', word: 'payment' }) !== null &&
        feeBudgetTooSmallWarning({ feeBudgetWei: 1n, edited: false, maxFeePerGas: FEE, nativeSymbol: 'test ETH', word: 'payment' }) === null &&
        feeBudgetTooSmallWarning({ feeBudgetWei: minViable, edited: true, maxFeePerGas: FEE, nativeSymbol: 'test ETH', word: 'payment' }) === null &&
        feeBudgetTooSmallWarning({ feeBudgetWei: 1n, edited: true, maxFeePerGas: null, nativeSymbol: 'test ETH', word: 'payment' }) === null);
    check('the typed warning names the entered budget, one period’s cost and the consequence',
      feeBudgetTooSmallWarning({ feeBudgetWei: 1n, edited: true, maxFeePerGas: FEE, nativeSymbol: 'test ETH', word: 'payment' }) ===
        'The fee budget you entered (0.000000000000000001 test ETH) is below one payment’s worst-case network fee (0.002310000004 test ETH) at today’s fee, so your account will probably refuse the first payment and the plan will not run. Set a larger fee budget unless you are sure the fee will be lower.');
    check('the subscription/recurring review withholds Start on a too-small auto-fit and warns on a too-small typed budget (source)',
      /fit\.reason === 'too-small'[\s\S]{0,200}feeBudgetTooSmallBlock\(\{ fittedBudget: fit\.fittedBudget, minViable: fit\.minViable, nativeSymbol: symbol, word \}\)/.test(screenSrc) &&
        screenSrc.includes('const word = mode === \'recurring\' ? \'payment\' : \'pull\';') &&
        /feeBudgetTooSmallWarning\(\{[\s\S]{0,320}word: recurring \? 'payment' : 'pull'/.test(screenSrc));
  }

  // 3. Expired before the hand-over: no hand-over, only Revoke / Forget.
  const base = { ...record, keyHeld: true, localStatus: 'installed', subscription: { ...record.subscription, keyExportedAt: null } };
  const validUntil = termsOf(base).validUntil;
  check('active and in time → the hand-over is offered', subscriptionHandoverOffer(base, { kind: 'active', expired: false }, validUntil - 1) === 'offer');
  check('expired by the stored terms (even while the on-chain read is loading) → "expired", no hand-over',
    subscriptionHandoverOffer(base, 'loading', validUntil) === 'expired' && subscriptionHandoverOffer(base, { kind: 'active', expired: false }, validUntil + 5) === 'expired');
  check('expired per the on-chain read → "expired"', subscriptionHandoverOffer(base, { kind: 'active', expired: true }, validUntil - 100) === 'expired');
  check('handed over, not installed, or not active → nothing',
    subscriptionHandoverOffer({ ...base, subscription: { ...base.subscription, keyExportedAt: 1 } }, { kind: 'active', expired: false }, 0) === 'none' &&
      subscriptionHandoverOffer({ ...base, localStatus: 'installing' }, { kind: 'active', expired: false }, 0) === 'none' &&
      subscriptionHandoverOffer(base, { kind: 'revoked' }, 0) === 'none');
  const late = await caught(() => buildSubscriptionKeyExport(base, vault, validUntil));
  check('the export itself refuses an expired subscription', /has expired/.test(late?.message ?? ''), late?.message);
  check('the card says it expired and points at Revoke', /expired before its key was handed to the merchant/.test(SUBSCRIPTION_EXPIRED_UNHANDED_TEXT) && screenSrc.includes("{handover === 'expired' ? <WarningBox>{t('sessions.subscription.expiredUnhanded')}</WarningBox> : null}") && screenSrc.includes("{handover === 'offer' ? ("));

  // 4. Legacy titles derived at render time.
  const legacy = { ...record, label: 'Subscription: Subscription', subscription: { ...record.subscription, terms: { ...record.subscription.terms, label: 'Subscription' } } };
  check('a legacy "Subscription: Subscription" record reads "Subscription to 0x0000…bEEF"', subscriptionDisplayTitle(legacy, null) === 'Subscription to 0x0000…bEEF');
  check('…or the merchant’s contact name', subscriptionDisplayTitle(legacy, 'Streamy') === 'Subscription: Streamy');
  check('other titles are kept as stored (incl. a typed name)', subscriptionDisplayTitle(record, 'Streamy') === record.label && subscriptionDisplayTitle({ ...legacy, subscription: { ...legacy.subscription, terms: { ...legacy.subscription.terms, label: 'Gym' } } }, null) === 'Subscription: Subscription');
  check('cards, their refresh label and the revoke title use the derived title (source)',
    screenSrc.includes('const title = subscriptionDisplayTitle(r, nameFor(terms.merchant));') && screenSrc.includes('{title}</Text>') && screenSrc.includes('const revokeCopy = revokeConfirmCopy(revokeTarget.record, revokeTitle);') && screenSrc.includes('{revokeCopy.heading}</Text>'));

  // 5. "Copied ✓" follows the clipboard helper.
  const timers = [];
  const writes = [];
  const clip = createClipboardAutoClear({
    setString: async (t) => void writes.push(t),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length - 1; },
    clearTimer: () => {},
  });
  const seen = [];
  const off = clip.subscribe(() => seen.push(clip.pending()));
  await clip.copy('SECRET');
  check('subscribers hear the copy (pending true)', seen.join() === 'true');
  timers[0].fn();
  await new Promise((r) => setTimeout(r, 0));
  check('…and the overwrite after 60 s (pending false), so the mark clears', seen.join() === 'true,false' && writes.at(-1) === '');
  await clip.copy('SECRET2');
  await clip.clearNow();
  check('…and clearNow when the screen closes', seen.join() === 'true,false,true,false');
  off();
  await clip.copy('SECRET3');
  check('unsubscribe stops notifications', seen.length === 4);
  const handoverSrc = readFileSync(new URL('../src/components/SubscriptionKeyHandover.tsx', import.meta.url), 'utf8');
  check('the Copy button’s mark is the helper’s pending state (no separate copied flag)',
    handoverSrc.includes('const copied = useSyncExternalStore(keyClipboard.subscribe, keyClipboard.pending);') && !/setCopied/.test(handoverSrc));
}

// ---------------------------------------------------------------------------
console.log('\ncheck-subscriptions: fixes from the 2026-10-04 emulator run (bugs 2, 3, 5, 6, 7, 8)');
// ---------------------------------------------------------------------------
{
  // Bug 2: fresh fee facts, and the right words for a token subscription.
  const facts = await readSubscriptionFeeFacts(async (method, params) => {
    if (method === 'eth_getBalance') return '0x' + (5_000_000_000_000_000n).toString(16);
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_call' && same(params[0].to, ENTRYPOINT_V07)) return word(696_000_000_000_000n);
    throw new Error(`unexpected ${method}`);
  }, ACCOUNT);
  check('fee facts: balance, EntryPoint deposit (balanceOf on the EntryPoint) and the node fee, read fresh',
    facts.balance === 5_000_000_000_000_000n && facts.deposit === 696_000_000_000_000n && facts.maxFeePerGas === 3_000_000_000n && facts.failures.length === 0);
  const partial = await readSubscriptionFeeFacts(async (method) => {
    if (method === 'eth_getBalance') return '0x10';
    throw new TypeError('fetch failed');
  }, ACCOUNT);
  check('a failing read is null (and listed), the others still arrive; nothing throws',
    partial.balance === 16n && partial.deposit === null && partial.maxFeePerGas === null && partial.failures.length === 2);
  const tokenCtx = { tokenSymbol: 'USDC', balance: 300_000_000_000_000n, deposit: 696_000_000_000_000n, installFee: 1_200_000_000_000_000n };
  const tokenNote = feeBudgetCapNote(0n, 6_000_000_000_000_000n, 'test ETH', 0n, tokenCtx);
  check('USDC subscription with nothing to spare: never "after the payments themselves"; names balance, deposit and the install fee',
    !/after the payments themselves/.test(tokenNote) && tokenNote.includes('holds 0.0003 test ETH plus an EntryPoint deposit of 0.000696 test ETH') &&
      tokenNote.includes("this install's worst-case network fee is 0.0012 test ETH") && tokenNote.includes('The payments themselves are in USDC') &&
      tokenNote.includes('would be 0.006 test ETH'), tokenNote);
  check('…before the first review (install fee not known yet) it names only what the account holds',
    feeBudgetCapNote(0n, 6_000_000_000_000_000n, 'test ETH', 0n, { ...tokenCtx, deposit: 0n, installFee: null }).startsWith('The smart account holds 0.0003 test ETH, so nothing is left'));
  check('control: a NATIVE subscription keeps the original sentence byte for byte (no token context)',
    feeBudgetCapNote(0n, 6_000_000_000_000_000n, 'test ETH', 0n, null) === feeBudgetCapNote(0n, 6_000_000_000_000_000n, 'test ETH') &&
      /after the payments themselves/.test(feeBudgetCapNote(0n, 6_000_000_000_000_000n, 'test ETH')));
  check('a partial spare keeps the "Lowered to what your account can spare" sentence for token subscriptions too',
    feeBudgetCapNote(1_000_000_000_000_000n, 6_000_000_000_000_000n, 'test ETH', 0n, tokenCtx).startsWith('Lowered to what your account can spare (0.001 test ETH)'));
  check('the screen reads the facts on focus and at Review (source)',
    /useFocusEffect\(\s*useCallback\(\(\) => \{\s*if \(phase === 'sub-form'\) void refreshSubFeeFacts\(\);/.test(screenSrc) &&
      screenSrc.includes('const facts = (await refreshSubFeeFacts()) ?? subFeeFacts;') &&
      screenSrc.includes('tokenNoteContext(choice, subFeeFacts, null)'));

  // Bug 3: the review displays the bound Start may sign; never more.
  check('fee ceiling = fee + 20 %, rounded up; 0 when sponsored',
    subscriptionInstallFeeCeiling({ fee: 1_000n, sponsored: false }) === 1_200n && subscriptionInstallFeeCeiling({ fee: 1_001n, sponsored: false }) === 1_202n &&
      subscriptionInstallFeeCeiling({ fee: 9n, sponsored: true }) === 0n && SUBSCRIPTION_REQUOTE_FEE_TOLERANCE_PERCENT === 20n);
  check('a re-quote at the displayed ceiling proceeds; one wei above goes back to the review',
    !subscriptionRequoteNeedsReview({ fee: 1_001n, sponsored: false }, { fee: 1_202n, sponsored: false }) &&
      subscriptionRequoteNeedsReview({ fee: 1_001n, sponsored: false }, { fee: 1_203n, sponsored: false }));
  const shownQ = withSubscriptionFeeCeiling({ fee: 1_000n, sponsored: false, amount: 0n, total: 1_000n, senderBalance: 5n });
  check('the review checks funding against the displayed ceiling (fee and total replaced, other fields kept)',
    shownQ.fee === 1_200n && shownQ.total === 1_200n && shownQ.senderBalance === 5n);
  check('the review row shows the ceiling and explains it (source)',
    screenSrc.includes('const shown = withSubscriptionFeeCeiling(q);') && screenSrc.includes("const funding = subscriptionInstallFunding(shown, sub, symbol, recurring ? 'recurring' : 'subscription');") &&
      screenSrc.includes('`${formatUnits(shown.fee, 18, 18)} ${symbol}`'));

  // Bug 5: the expired card's key line.
  const held = { ...record, keyHeld: true, localStatus: 'installed', subscription: { ...record.subscription, keyExportedAt: null } };
  check('expired before the hand-over: the key line no longer says "hand it to the merchant"',
    subscriptionKeyStatusText(held, 'expired') === SUBSCRIPTION_KEY_EXPIRED_STATUS_TEXT && !/hand it to the merchant/.test(SUBSCRIPTION_KEY_EXPIRED_STATUS_TEXT) &&
      /deleted from this device when you revoke/.test(SUBSCRIPTION_KEY_EXPIRED_STATUS_TEXT));
  check('control: in time (or unknown) the hand-over wording stays',
    /hand it to the merchant/.test(subscriptionKeyStatusText(held, 'offer')) && /hand it to the merchant/.test(subscriptionKeyStatusText(held)));
  check('the card passes its hand-over answer to the key line (source)', screenSrc.includes('{subscriptionKeyStatusText(r, handover)}'));

  // Bug 6: no internal file names in user copy.
  check('the subscription audit note names no internal file', !/\.ts\b|engine notes|packages\//.test(SUBSCRIPTION_AUDIT_NOTE));

  // Bug 7: subscription wording on revoke.
  const subRec = { source: 'subscription' };
  check('revoke wording: subscription title, button, prompt and progress',
    revokeConfirmCopy(subRec, 'Subscription: Gym').heading === 'Revoke subscription “Subscription: Gym”' &&
      revokeConfirmCopy(subRec, 'x').button === 'Revoke subscription' && revokeApprovalPrompt(subRec) === 'Approve revoking this subscription' &&
      sessionProgressTitle('subscription-revoke') === 'Subscription revocation sent to the bundler');
  check('control: a session keeps the session wording',
    revokeConfirmCopy({ source: 'manual' }, 'Manual').heading === 'Revoke session “Manual”' && revokeConfirmCopy({ source: 'manual' }, 'Manual').button === 'Revoke session' &&
      revokeApprovalPrompt({ source: 'erc7715' }) === 'Approve revoking this session');
  check('the screen uses them (source)',
    screenSrc.includes('await requireLocalAuth(revokeApprovalPrompt(target.record))') && screenSrc.includes('title={revokeCopy.button}') &&
      /kind:\s*target\.record\.source === 'subscription'\s*\?\s*'subscription-revoke'\s*:\s*target\.record\.source === 'recurring'\s*\?\s*'recurring-revoke'\s*:\s*(?:target\.record\.source === DCA_SOURCE\s*\?\s*'dca-revoke'\s*:\s*)?'revoke',/.test(screenSrc));

  // Bug 8 and the used-up quote: after a failed revoke the card is re-read
  // and the retry quotes again.
  check('failed revoke: back to the list, quote dropped, card status re-read (source)',
    /describe\(e, 'send'\);\s*Alert\.alert\(title, detail\);[\s\S]{0,400}setRevokeTarget\(null\);\s*setPhase\('list'\);\s*refreshRecord\(target\.record\);/.test(screenSrc));
  check('failed manual grant: back to the form (fresh key and quote at the next Review) (source)',
    /describe\(e, 'send'\);\s*Alert\.alert\(title, detail\);[\s\S]{0,500}discardPending\(\);\s*setPhase\('form'\);/.test(screenSrc));
}

// ---------------------------------------------------------------------------
console.log('\ncheck-subscriptions: fixes from the 2026-10-09 recurring-payments rehearsal (findings 1 and 5)');
// ---------------------------------------------------------------------------
{
  // Finding 1: the fee-budget pre-fill must be priced at the fee the payments
  // are SIGNED at. The rehearsal's figures (Sepolia, 2026-10-09): the node
  // suggested a maxFeePerGas of about 0.001 gwei (the default budget for 3
  // payments was 0.00000300009 ETH), while ZeroDev's standard priority fee was
  // a constant 1.155 gwei, so payments were signed at about 2.31 gwei
  // (floor + 100 %). GasPolicy charges (pVG + vGL + cGL) × maxFeePerGas per
  // payment; the largest recorded charge was 438,168 gas (phase 13).
  const NODE_PRIORITY = 1_000_000n; // 0.001 gwei
  const BASE_FEE = 8n;
  const FLOOR_PRIORITY = 1_154_999_983n; // ZeroDev's standard tier, 2026-10-09
  const FLOOR_MAXFEE = 1_155_000_005n;
  const nodeFake = async (method, params) => {
    if (method === 'eth_getBalance') return '0x' + (14_650_000_000_000_000n).toString(16);
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x' + BASE_FEE.toString(16) };
    if (method === 'eth_maxPriorityFeePerGas') return '0x' + NODE_PRIORITY.toString(16);
    if (method === 'eth_call' && same(params[0].to, ENTRYPOINT_V07)) return word(346_697_572_982_424n);
    throw new Error(`unexpected ${method}`);
  };
  const bundlerFake = async (method) => {
    if (method === 'pimlico_getUserOperationGasPrice') {
      const tier = (m) => ({ maxFeePerGas: '0x' + ((FLOOR_MAXFEE * m) / 100n).toString(16), maxPriorityFeePerGas: '0x' + ((FLOOR_PRIORITY * m) / 100n).toString(16) });
      return { slow: tier(100n), standard: tier(100n), fast: tier(110n) };
    }
    throw new Error('RPC error -32601: Method not found');
  };
  const nodeOnly = await readSubscriptionFeeFacts(nodeFake, ACCOUNT);
  const viaBundler = await readSubscriptionFeeFacts(nodeFake, ACCOUNT, { bundler: bundlerFake });
  const nodeFees = { maxFeePerGas: nodeOnly.maxFeePerGas, maxPriorityFeePerGas: NODE_PRIORITY };
  const signed = quoteFeesOverFloor(nodeFees, { maxPriorityFeePerGas: FLOOR_PRIORITY, maxFeePerGas: FLOOR_MAXFEE }).maxFeePerGas;
  check('without a bundler: the node fee, labelled "node"', nodeOnly.feeSource === 'node' && nodeOnly.maxFeePerGas !== null && nodeOnly.maxFeePerGas < 10_000_000n, String(nodeOnly.maxFeePerGas));
  check('with the bundler: priced at the fee the payments sign (quoteFeesOverFloor over the bundler floor), labelled "bundler"',
    viaBundler.feeSource === 'bundler' && viaBundler.maxFeePerGas === signed && signed >= 2n * FLOOR_PRIORITY,
    `${viaBundler.maxFeePerGas} vs ${signed}`);
  check('the headroom is the one every smart-account quote uses (100 %)', AA_FEE_FLOOR_HEADROOM_PERCENT === 100n);
  check('a bundler without a fee method falls back to the node fee, labelled',
    (await readSubscriptionFeeFacts(nodeFake, ACCOUNT, { bundler: async () => { throw new Error('nope'); } })).feeSource === 'node');
  const PHASE13_PULL_CHARGE_GAS = 438_168n;
  const pre = suggestedFeeBudget({ payments: 3, maxFeePerGas: viaBundler.maxFeePerGas, balance: viaBundler.balance, nativeAmountPerPayment: 1000n });
  check('the default budget covers at least one payment at the quoted bundler fee (438,168 gas × signed fee)',
    pre.wei !== null && pre.wei >= PHASE13_PULL_CHARGE_GAS * signed, String(pre.wei));
  check('…and all three payments of the rehearsal at that fee', pre.wei !== null && pre.wei >= 3n * PHASE13_PULL_CHARGE_GAS * signed);
  // A pre-fill priced at the NODE's fee (the code before this fix) fails the same test.
  const atNode = suggestedFeeBudget({ payments: 3, maxFeePerGas: nodeOnly.maxFeePerGas, balance: viaBundler.balance, nativeAmountPerPayment: 1000n });
  check('control: priced at the node fee it would not cover even one payment (the bug)', atNode.wei !== null && atNode.wei < PHASE13_PULL_CHARGE_GAS * signed);
  // Source mutant: readSubscriptionFeeFacts returning the node fee under the bundler label must fail the checks above.
  const here = dirname(fileURLToPath(import.meta.url));
  const MUT = join(here, `.mutants-subs-${process.pid}`);
  process.on('exit', () => rmSync(MUT, { recursive: true, force: true }));
  const subsSrc = readFileSync(join(here, '..', 'src', 'wallet', 'subscriptions.ts'), 'utf8');
  const from = "return { maxFeePerGas: quoteFeesOverFloor(fees, floor).maxFeePerGas, feeSource: 'bundler', balance, deposit, failures };";
  check('mutation anchor present', subsSrc.includes(from));
  const mutated = subsSrc.replace(from, "return { maxFeePerGas: fees.maxFeePerGas, feeSource: 'bundler', balance, deposit, failures };")
    .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(join(here, '..', 'src', 'wallet'), spec)).href}'`);
  mkdirSync(MUT, { recursive: true });
  writeFileSync(join(MUT, 'subscriptions.ts'), mutated);
  const m = await import(pathToFileURL(join(MUT, 'subscriptions.ts')).href);
  const mFacts = await m.readSubscriptionFeeFacts(nodeFake, ACCOUNT, { bundler: bundlerFake });
  const mPre = m.suggestedFeeBudget({ payments: 3, maxFeePerGas: mFacts.maxFeePerGas, balance: mFacts.balance, nativeAmountPerPayment: 1000n });
  check('MUTANT caught: a pre-fill priced at the node fee fails "covers one payment at the bundler fee"',
    !(mPre.wei !== null && mPre.wei >= PHASE13_PULL_CHARGE_GAS * signed));

  // The review and the form say what the budget is priced at.
  const note = feeBudgetPricingNote({ budgetWei: pre.wei, payments: 3, maxFeePerGas: signed, source: 'bundler', edited: false, nativeSymbol: 'test ETH' });
  check('review note: priced at the signing fee, named as the bundler fee plus 100 % headroom, 1,000,000 gas per payment, doubled',
    note.startsWith(`Fee budget priced at ${Number(signed) / 1e9} gwei per gas — the fee each payment is signed at today (the bundler’s current fee plus 100% headroom): 1,000,000 gas per payment`) &&
      note.includes('doubled because fees move') && note.endsWith('it covers the fees of all 3 payments at that fee.'), note);
  const nodeNote = feeBudgetPricingNote({ budgetWei: 3_000_090_000_000n, payments: 3, maxFeePerGas: 1_000_016n, source: 'node', edited: false, nativeSymbol: 'test ETH' });
  check('review note, node fallback: labelled, warns it may run out sooner', nodeNote.includes('the network node’s fee, because the bundler’s fee could not be read') && nodeNote.includes('may run out sooner'), nodeNote);
  const typed = feeBudgetPricingNote({ budgetWei: 3_000_090_000_000n, payments: 3, maxFeePerGas: signed, source: 'bundler', edited: true, nativeSymbol: 'test ETH' });
  check('review note, typed budget too small: says how many payments it covers at the signing fee',
    typed.startsWith('You entered this fee budget.') && typed.includes('at that fee it covers about 0 of the 3 payments'), typed);
  check('review note without a fee: says it could not compare', feeBudgetPricingNote({ budgetWei: 1n, payments: 1, maxFeePerGas: null, source: null, edited: false, nativeSymbol: 'ETH' }).startsWith('The network fee could not be read'));
  check('form hint names the basis', /signed at today \(the bundler’s current fee plus 100% headroom\)/.test(feeBudgetSuggestionHint('bundler')) &&
    /network node’s current fee, because the bundler’s fee could not be read/.test(feeBudgetSuggestionHint('node')));
  check('the screen passes its bundler, shows the hint and the review note, and records the pricing (source)',
    screenSrc.includes('readSubscriptionFeeFacts(httpTransport(endpoint.url), account, { bundler })') &&
      screenSrc.includes('{feeBudgetSuggestionHint(subFeeFacts.feeSource)}') &&
      screenSrc.includes('feePricing: { maxFeePerGas: facts.maxFeePerGas, source: facts.feeSource, edited: subForm.feeEdited },') &&
      /feeBudgetPricingNote\(\{\s*budgetWei: sub\.feeBudgetWei,/.test(screenSrc) &&
      !screenSrc.includes('Suggested from today’s network fee'));
  check('the recurring form shares the same facts and pricing (one sub-form, subMode only picks the grant)',
    (screenSrc.match(/readSubscriptionFeeFacts\(/g) ?? []).length === 1 && screenSrc.includes("const grantFor = mode === 'recurring' ? recurringGrantFor : subscriptionGrantFor;"));

  // Finding 5: a revoked or finished card shows no batching warning.
  const installed = { localStatus: 'installed' };
  check('batching warning: live (active, not expired) → shown', cardShowsBatchingWarning(installed, { kind: 'active', expired: false }));
  check('…still loading or unreadable with a recorded install → shown (may be live)',
    cardShowsBatchingWarning(installed, 'loading') && cardShowsBatchingWarning(installed, undefined) && cardShowsBatchingWarning(installed, { kind: 'unknown', reason: 'x' }));
  check('…revoked locally or on-chain → hidden', !cardShowsBatchingWarning({ localStatus: 'revoked' }, 'loading') && !cardShowsBatchingWarning(installed, { kind: 'revoked' }));
  check('…not installed, failed install, expired → hidden',
    !cardShowsBatchingWarning(installed, { kind: 'not-installed' }) && !cardShowsBatchingWarning({ localStatus: 'failed' }, undefined) &&
      !cardShowsBatchingWarning(installed, { kind: 'active', expired: true }));
  check('…payments finished → hidden', !cardShowsBatchingWarning(installed, { kind: 'active', expired: false }, true));
  check('both cards gate the warning box on it (source)',
    screenSrc.includes("{review.caveats[0] && cardShowsBatchingWarning(r, status, due?.kind === 'completed') ? (") &&
      /review\.caveats\[0\] &&\s*cardShowsBatchingWarning\(\s*r,\s*status,/.test(screenSrc) &&
      !screenSrc.includes('{review.caveats[0] ? <WarningBox>{review.caveats[0]}</WarningBox> : null}'));
}

// Pass p20c (TalkBack and dark mode, 2026-10-14) finding 19, and the
// once-only refusal of finding 8 for the subscription and recurring forms.
console.log('\ncheck-subscriptions: pass p20c findings 8 and 19');
{
  const { feeBudgetPlaceholder, formFeeHintShown } = await import('../src/wallet/subscriptions.ts');
  check('finding 19: the fee-budget placeholder only names the unit, short enough for one line (exact)',
    feeBudgetPlaceholder('test ETH') === 'Total in test ETH' && feeBudgetPlaceholder('ETH').length <= 20);
  const sessions = readFileSync(new URL('../src/screens/SessionsScreen.tsx', import.meta.url), 'utf8');
  const dcaViews = readFileSync(new URL('../src/screens/DcaViews.tsx', import.meta.url), 'utf8');
  const placeholdersOk = (s1, s2) =>
    (s1.match(/placeholder=\{feeBudgetPlaceholder\(symbol\)\}/g) ?? []).length === 2 &&
    s2.includes('placeholder={feeBudgetPlaceholder(props.symbol)}') &&
    !/may spend on network fees|may spend on fees/.test(s1 + s2);
  check('…the subscription / recurring form, the session gas budget and the recurring-swap form all use it; the long placeholders are gone (source)',
    placeholdersOk(sessions, dcaViews));
  check('…mutant caught: the old clipped placeholder',
    !placeholdersOk(sessions.replace('placeholder={feeBudgetPlaceholder(symbol)}', 'placeholder={`Total ${symbol} the payments may spend on network fees`}'), dcaViews));
  check('finding 8: the suggestion and cap note are hidden while a refusal is shown (formFeeHintShown)',
    formFeeHintShown({ feeEdited: false, formError: null }) && !formFeeHintShown({ feeEdited: false, formError: 'x' }) && !formFeeHintShown({ feeEdited: true, formError: null }));
}

// ---------------------------------------------------------------------------
// Phase 28 item 1: Start runs under the pre-prompt guard; after the new quote
// (prepareSessionInstall, a prepareAaCalls quote with its registered estimate)
// the bundler's fee floor and its gas estimate of that very install are checked
// (aa.ts checkAaQuoteBeforeApproval) BEFORE the device prompt; the busy line is
// drawn only while the stage text is the re-quote's (never during signing).
// ---------------------------------------------------------------------------
{
  const startScreen = readFileSync(new URL('../src/screens/SessionsScreen.tsx', import.meta.url), 'utf8');
  const startOk = (src, name, tapLine, authNeedle) => {
    const start = src.indexOf(`const ${name} = async (step: PrePromptStep) => {`);
    if (start < 0 || !src.includes(tapLine)) return false;
    const body = src.slice(start, src.indexOf('\n  };\n', start));
    const quoteAt = body.indexOf('await quoteOnNode((b) => prepareSessionInstall(b, owner, account, grant, { now }));');
    const requoteAt = body.indexOf('if (subscriptionRequoteNeedsReview(reviewed.quote, p.quote)) {');
    const checkAt = body.indexOf('await checkAaQuoteBeforeApproval(p.bundle.bundler, p.quote);');
    const finalAt = body.indexOf("step('final');");
    const authAt = body.indexOf(authNeedle);
    // Phase 29 item 1 (b) (pass p28-emu5 finding 2): the 'approved' line once the prompt has approved, drawn before
    // the signing stage starts (pre-prompt-guard.ts afterDeviceApproval).
    const okAt = body.indexOf('    if (!auth.ok) {', authAt);
    const approvedAt = body.indexOf('    await afterDeviceApproval(step);\n', authAt);
    const signingAt = body.indexOf("    setSubSendStage('signing');", authAt);
    return quoteAt > 0 && requoteAt > quoteAt && checkAt > requoteAt && finalAt > checkAt && authAt > finalAt &&
      okAt > authAt && approvedAt > okAt && signingAt > approvedAt && body.indexOf('afterDeviceApproval', approvedAt + '    await afterDeviceApproval'.length) < 0;
  };
  const subTap = 'const onSubInstallTap = () => void prePrompt.guard.run((step) => onSubInstall(step));';
  check('phase 28 item 1: subscription / recurring Start — under the guard: the re-quote, the fee floor and estimate check, "final", then the device prompt (source)',
    startOk(startScreen, 'onSubInstall', subTap, 'await requireLocalAuth(t(\'prompt.recurring.approve\'))'));
  // Pass p28-emu2 (the pin changed in place and tightened to the subscription / recurring review itself): during the
  // re-quote and the checks before the device prompt, Start stays where it was tapped (disabled) and the busy line is
  // drawn DIRECTLY under it, as on Send's smart-account confirm; the stage text and Back (disabled) follow; the
  // "Signing and sending…" block after the prompt carries no busy line. Until then the buttons were replaced by a
  // taller block whose busy line, drawn last, fell below the fold (seen on the emulator).
  const subReview = (src) => {
    const b = src.indexOf("if ((phase === 'sub-confirm' || phase === 'sub-sending') && subPendingView && account) {");
    return b < 0 ? '' : src.slice(b, src.indexOf('\n  if (', b + 10));
  };
  // Phase 29 item 1 (b) (pass p28-emu5 finding 2): once the device prompt has approved, the guard's 'approved' line says
  // what runs and the re-quote line ("…asking the bundler again…", no longer true) is not drawn.
  const REQUOTE_HIDDEN = "                {prePrompt.stage === 'approved' ? null : (\n                  <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Starting the clock now and asking the bundler again…')}</Text>\n                )}";
  const placementOk = (src) => {
    const v = subReview(src);
    const signing = v.indexOf("{phase === 'sub-sending' && subSendStage === 'signing' ? (");
    const startAt = v.indexOf("{funding.canStart ? <Button title={startButton} onPress={onSubInstallTap} disabled={prePrompt.stage !== 'idle'} /> : null}");
    // Phase 29 item 1 (b): the re-quote line follows the busy line, except in the 'approved' stage (REQUOTE_HIDDEN below).
    const lineAt = v.indexOf("{phase === 'sub-sending' ? (\n              <>\n                <PrePromptCheckNote stage={prePrompt.stage} />\n");
    const requoteAt = v.indexOf(REQUOTE_HIDDEN);
    const backAt = v.indexOf("                setPhase('sub-form');\n              }}\n              disabled={prePrompt.stage !== 'idle'}\n            />");
    const signingBlock = signing < 0 ? '' : v.slice(signing, startAt);
    return signing > 0 && startAt > signing && lineAt > startAt && requoteAt > lineAt && backAt > requoteAt &&
      (v.match(/<PrePromptCheckNote /g) ?? []).length === 1 && !signingBlock.includes('PrePromptCheckNote') &&
      signingBlock.includes("tx('Signing and sending…')") && !startScreen.includes('onPress={() => void onSubInstall()}');
  };
  check('phase 28 item 1 / pass p28-emu2: …Start goes through the guard and stays in place, disabled while it runs; the busy line directly under it while the guard runs, then the stage text (not in the "approved" stage), then Back (disabled); none in the "Signing and sending…" block (source)',
    placementOk(startScreen));
  check('pass p28-emu2 (mutant): the busy line drawn last in the old spinner block again is caught',
    !placementOk(startScreen.replace("{phase === 'sub-sending' && subSendStage === 'signing' ? (\n          <View style={styles.center}>\n            <ActivityIndicator size=\"large\" color={theme.accent} />\n            <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Signing and sending…')}</Text>\n",
      "{phase === 'sub-sending' && subSendStage === 'signing' ? (\n          <View style={styles.center}>\n            <ActivityIndicator size=\"large\" color={theme.accent} />\n            <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Signing and sending…')}</Text>\n            <PrePromptCheckNote stage={prePrompt.stage} />\n")));
  check('pass p28-emu2 (mutant): the stage text put between Start and the busy line is caught',
    !placementOk(startScreen.replace("{phase === 'sub-sending' ? (\n              <>\n                <PrePromptCheckNote stage={prePrompt.stage} />\n",
      "{phase === 'sub-sending' ? (\n              <>\n                <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Starting the clock now and asking the bundler again…')}</Text>\n                <PrePromptCheckNote stage={prePrompt.stage} />\n")));
  check('phase 29 item 1 (b) (mutant): the re-quote line drawn in the "approved" stage again is caught',
    !placementOk(startScreen.replace(REQUOTE_HIDDEN, "                <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Starting the clock now and asking the bundler again…')}</Text>")));
  check('pass p28-emu2 (mutant): Back left enabled while the guard runs is caught',
    !placementOk(startScreen.replace("                setPhase('sub-form');\n              }}\n              disabled={prePrompt.stage !== 'idle'}\n            />", "                setPhase('sub-form');\n              }}\n            />")));
  check('phase 28 item 1 (mutant): the check removed from the subscription Start is caught',
    !startOk(startScreen.replace('await checkAaQuoteBeforeApproval(p.bundle.bundler, p.quote);', 'void 0;'), 'onSubInstall', subTap, 'await requireLocalAuth(t(\'prompt.recurring.approve\'))'));
  check('phase 28 item 1 (mutant): the "final" step removed (the line would keep naming the estimate during the device prompt) is caught',
    !startOk(startScreen.replace("    step('final');\n    const auth =\n      p.mode === 'recurring'", "    const auth =\n      p.mode === 'recurring'"), 'onSubInstall', subTap, 'await requireLocalAuth(t(\'prompt.recurring.approve\'))'));
  check('phase 29 item 1 (b) (mutant): the "approved" stage removed after the device prompt (the "final" line would stay while the key is prepared) is caught',
    !startOk(startScreen.replace("      setPhase('sub-confirm');\n      return;\n    }\n    await afterDeviceApproval(step);\n    setSubSendStage('signing');", "      setPhase('sub-confirm');\n      return;\n    }\n    setSubSendStage('signing');"), 'onSubInstall', subTap, 'await requireLocalAuth(t(\'prompt.recurring.approve\'))'));
  check('phase 29 item 1 (b) (mutant): the "approved" stage moved after the signing stage starts is caught',
    !startOk(startScreen.replace("    await afterDeviceApproval(step);\n    setSubSendStage('signing');", "    setSubSendStage('signing');\n    await afterDeviceApproval(step);"), 'onSubInstall', subTap, 'await requireLocalAuth(t(\'prompt.recurring.approve\'))'));
}

console.log(`\ncheck-subscriptions: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

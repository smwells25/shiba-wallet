/**
 * Offline check of the agent-mandate prototype (phase 34, slice p34-16a).
 * NO NETWORK: every node is a stand-in function in this process, and the
 * runner's offline guard refuses any other connection. Every key is made at
 * run time with the system's random source (or from a fixed label for the
 * dry run's throwaway keys) and written only to a temporary folder outside
 * the repository.
 *
 * What it shows:
 *  1. The selectors, pinned; the error selectors also against phase 33's
 *     recorded outputs (.local/p33/p33-5/03-delegation-threats.out line 133
 *     and .local/p33/p33-4/04-kernel-delegation.out, not part of the repository).
 *  2. The encodings against the values recorded from the dry run on top of
 *     Ethereum Sepolia block RECORDED.block, where the deployed contracts
 *     accepted (or refused, as expected) every call built from them; and the
 *     install and uninstall encodings against phase 33's hand-built form.
 *  3. The digest and signature forms: the delegation's EIP-712 hash computed
 *     here, Kernel's wrapper digest recomputed by hand, the 86-byte ERC-1271
 *     envelope, the recovery to the owner, a low s.
 *  4. The live program's step logic against a stand-in transport: a plan that
 *     sends nothing, init, a transaction step, a refusal step sent with an
 *     explicit gas limit, a lost receipt and its resumption without a new
 *     signature, two nodes that disagree, an outcome not as expected (the run
 *     halts), and every refusal to run: a key file with wrong permissions, a
 *     step out of order, a missing --live, a wrong account, a chain other than
 *     Ethereum Sepolia, and others.
 *  5. That no key and no key file's content ever reaches the output or the
 *     run folder.
 *  6. Slice p34-7a: recover-mandate.mjs (the event topics, its own decoder,
 *     what it says about a delegation's terms, the scan's pages, refusals and
 *     bound, the deployment search, two nodes that differ, an incomplete
 *     scan, a hash the DelegationManager does not confirm), the second story
 *     (story-restore.mjs) and its steps in the live program: the fresh
 *     folder, the recovery steps, the ending named by --delegation-hash, and
 *     the race (its four simulations, both acceptable outcomes, every
 *     unacceptable one halting, both signed transactions recorded before
 *     either is handed over, nothing sent without --live).
 *
 *   node scripts/prototypes/agent-mandate/check-agent-mandate.mjs [--verbose]
 * It prints "N passed, M failed" and exits non-zero on a failure.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import * as lib from './mandate-lib.mjs';
import * as story from './story.mjs';
import * as live from './live-run.mjs';
import { DRY_RUN_LABELS, dryRunContext, expectedRemainder } from './dry-run.mjs';
import { makeKeyFile } from './agent-key.mjs';
import * as rec from './recover-mandate.mjs';
import * as restore from './story-restore.mjs';
import { RESTORE_DRY_RUN_LABELS } from './dry-run-restore.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const VERBOSE = process.argv.includes('--verbose');

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `: ${String(detail).slice(0, 400)}` : ''}`);
  }
}
const allOutput = [];
const secretsToHide = [];

// ---------------------------------------------------------------------------
// 1. Selectors
// ---------------------------------------------------------------------------

const PINNED_SELECTORS = {
  redeemDelegations: '0xcef6d209',
  disableDelegation: '0x49934047',
  enableDelegation: '0x3ed01015',
  getDelegationHash: '0x66134607',
  disabledDelegations: '0x2d40d052',
  getDomainHash: '0x83ebb771',
  paused: '0x5c975abb',
  owner: '0x8da5cb5b',
  spentMap: '0x9dd5d9ab',
  periodicAllowances: '0x7b91dc78',
  getAvailableAmount: '0x6a9843f6',
  execute: '0xe9ae5c53',
  installModule: '0x9517e29f',
  uninstallModule: '0xa71763a8',
  isModuleInstalled: '0x112d3a7d',
  isValidSignature: '0x1626ba7e',
  ecdsaValidatorStorage: '0x20709efc',
  createAccount: '0xea6d13ac',
  transfer: '0xa9059cbb',
  approve: '0x095ea7b3',
  balanceOf: '0x70a08231',
};
for (const [name, sel] of Object.entries(PINNED_SELECTORS)) check(`selector ${name}`, lib.selectorOf(lib.SIGNATURES[name]) === sel, lib.selectorOf(lib.SIGNATURES[name]));
check('selectors: every signature is pinned', Object.keys(lib.SIGNATURES).every((k) => k in PINNED_SELECTORS));
// Recorded by phase 33's simulations against the deployed contracts.
const PHASE33_ERRORS = {
  'InvalidExecutor()': '0x710c9497',
  'InvalidDelegate()': '0xb5863604',
  'CannotUseADisabledDelegation()': '0x05baa052',
  'InvalidERC1271Signature()': '0x155ff427',
  'EnforcedPause()': '0xd93c0665',
  'InvalidEOASignature()': '0x3db6791c',
};
for (const [sig, sel] of Object.entries(PHASE33_ERRORS)) {
  check(`error ${sig} as phase 33 recorded it`, lib.selectorOf(sig) === sel);
  check(`error ${sig} decodes`, lib.decodeRevert(sel).text === sig);
}
check('error InvalidSignature() (Solady ECDSA) as the dry run saw it', lib.selectorOf('InvalidSignature()') === '0x8baa579f' && lib.decodeRevert('0x8baa579f').text === 'InvalidSignature()');
check('ERC-1271 magic is isValidSignature\'s selector', lib.ERC1271_MAGIC === lib.selectorOf(lib.SIGNATURES.isValidSignature));

// decodeRevert
{
  const reason = 'ERC20PeriodTransferEnforcer:transfer-amount-exceeded';
  const bytes = new TextEncoder().encode(reason);
  const data = '0x08c379a0' + lib.word(32n) + lib.word(BigInt(bytes.length)) + Buffer.from(bytes).toString('hex').padEnd(Math.ceil(bytes.length / 32) * 64, '0');
  check('decodeRevert: Error(string)', lib.decodeRevert(data).text === reason && lib.decodeRevert(data).kind === 'string');
  check('decodeRevert: empty', lib.decodeRevert('0x').kind === 'empty' && lib.decodeRevert(undefined).kind === 'empty');
  check('decodeRevert: unknown selector', lib.decodeRevert('0xdeadbeef').kind === 'unknown');
  check('decodeRevert: truncated Error(string) does not throw', lib.decodeRevert('0x08c379a0' + '00'.repeat(10)).kind === 'unknown');
}

// ---------------------------------------------------------------------------
// 2. Encodings against the dry run (recorded) and phase 33's hand-built forms
// ---------------------------------------------------------------------------

/**
 * Recorded from `node scripts/prototypes/agent-mandate/dry-run.mjs` on top of
 * Ethereum Sepolia block 12418132 (dry-run-output.txt beside this file): both
 * nodes answered every call as its step expects.
 */
const RECORDED = {
  block: 12418132n,
  start: 1798310184n,
  end: 1798312884n,
  owner: '0x70509393D6209EB637D18ba5537ab5218532ac38',
  agent: '0x25Fc52E1a78575bfFC1a4b2135167beD80008276',
  account: '0xEd17104D28685C89Ed88F0aa992b50B03D7824Fe',
  delegationHashFromContract: '0x2e7b199b80d16d3f7b59c95a2a47c579311c3e4f639e06b0f592378c8fc78921',
  domainHashFromContract: '0x994d0679c1c7b99494c58021faa3299c993405a79baaf76c00260de639f64dba',
  // The account accepted this signature over this digest (isValidSignature returned the magic value in the dry run).
  typedDigest: '0x6e6287248da53ef81488067584b70a5133dee616fc7602de06a84cf222754d5a',
  ownerDigest: '0xf8328e9e4313844bf5c09226c572a3b270ddbcabd317d2f5f687e6e0c35107f3',
  accountSignature: '0x01845adb2c711129d4f3966735ed98a9f09fc4ce5715b6a72e19fba1532f8707f8d4721ca8c8c7f86dd8e6e7a44673750bd02c74953d1208e73fa3fd4253f04c3ec13f96a01be52bd1618e95cb5f4b2a958f60a25c1b',
  calldata: {
    deploy: ['0x6afd4f625f3a70df8d25d6939cffe31b7e6730848b2be61411479b0c8bbec0b3', 420],
    'fund-usdc': ['0x9c98e52341b5135edfa7e59fcb1b481416a569625a7c7bea67bd7279775c5cf5', 68],
    'fund-eth': ['0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470', 0],
    'refuse-not-installed': ['0xe1b7e8ecbe212227b591627f1227e3452369eeb5472ff144fadae7afcd5d2a99', 1988],
    install: ['0x7390bca3eae3a80a928d5d09fbbfe5caf260bfd7f102ec9c68996ad30c849aeb', 292],
    'pay-1': ['0xe1b7e8ecbe212227b591627f1227e3452369eeb5472ff144fadae7afcd5d2a99', 1988],
    'pay-2': ['0xe1b7e8ecbe212227b591627f1227e3452369eeb5472ff144fadae7afcd5d2a99', 1988],
    'refuse-period': ['0xe1b7e8ecbe212227b591627f1227e3452369eeb5472ff144fadae7afcd5d2a99', 1988],
    'pay-3': ['0xc6fcb067d2f777adb20bb41a3ea94378608d1fd075a5caff1582ca376d7a3206', 1988],
    'pay-4': ['0xe1b7e8ecbe212227b591627f1227e3452369eeb5472ff144fadae7afcd5d2a99', 1988],
    'refuse-total': ['0xe1b7e8ecbe212227b591627f1227e3452369eeb5472ff144fadae7afcd5d2a99', 1988],
    'refuse-payee': ['0x0a67a10e6a87519e73c649b87f337ee6eacdfdfc11279ddda2e8cdd092ac081a', 1988],
    'refuse-approve': ['0xf546e23b6908fbff64be22de1856d432466f265a78958f98ddf02e56b425cdfd', 1988],
    'refuse-batch': ['0xeb458741a9d9b04f34dd3ca92edd9c0c0885e347fcdf8ba205f320e155cf94b2', 2436],
    'refuse-value': ['0x87b3cb279e72f6008292c3dd518df042228fc595751262374f262a4331fea779', 1988],
    'refuse-eth': ['0xcfb8bfbda4c8d1217ec90a0ec40c145a4cfaed832f6e6d92087d5e970bc1e881', 1924],
    'refuse-other-redeemer': ['0xd627fc61a946642eec5c918d417ae854c848c6a7f7ac4267586872eb11248237', 1988],
    'refuse-sig-zeros': ['0x24abb2705656868a64c810d8ff3a8200fe555d36740658b7b0792da16745285e', 1988],
    'refuse-sig-other-signer': ['0xeea761d47b8b05a3c2b2e53bcda670f476855e375f77acdfcfcf920b49cd0efb', 1988],
    'refuse-sig-other-terms': ['0xe2926898c0ed817ca81d059538ec3183f2438a135131b9999926153ab480f1da', 1988],
    disable: ['0x20a6b2ea7a73a6772974cbe6b169d5577218dd9f8cbe2e94c231f6576bab7e45', 1604],
    'refuse-disabled': ['0xd627fc61a946642eec5c918d417ae854c848c6a7f7ac4267586872eb11248237', 1988],
    enable: ['0x0fc54370d89bc288758c7bf04950e12fff4f0b0678b9d7cdc922c5cb320c8735', 1604],
    uninstall: ['0x136b2fcee8b1ccd0b30117c4eaf29326b2f59f250760c5333fdee568967abd3e', 132],
    'refuse-uninstalled': ['0xd627fc61a946642eec5c918d417ae854c848c6a7f7ac4267586872eb11248237', 1988],
    reinstall: ['0x7390bca3eae3a80a928d5d09fbbfe5caf260bfd7f102ec9c68996ad30c849aeb', 292],
    'refuse-expired': ['0xd627fc61a946642eec5c918d417ae854c848c6a7f7ac4267586872eb11248237', 1988],
    'final-uninstall': ['0x136b2fcee8b1ccd0b30117c4eaf29326b2f59f250760c5333fdee568967abd3e', 132],
    withdraw: ['0x8cf8e32f955348620ea607919063fc83d10ad35fcbdb60ebdbd59d444fc486af', 580],
  },
};

const dry = dryRunContext();
check('dry run: owner from its label', dry.ownerSigner.address === RECORDED.owner, dry.ownerSigner.address);
check('dry run: agent from its label', dry.agentSigner.address === RECORDED.agent, dry.agentSigner.address);
check('dry run: account predicted as recorded', dry.ctx.account === RECORDED.account, dry.ctx.account);
check('dry run: the labels say throwaway', Object.values(DRY_RUN_LABELS).every((l) => l.includes('dry run')));
const recordedMandate = dry.signAt(RECORDED.start);
check('mandate: end = start + 2700 s', recordedMandate.caveats[3]?.terms === lib.timestampTerms(0n, RECORDED.end));
check('mandate: delegation hash equals the DelegationManager\'s recorded answer', lib.delegationHash(recordedMandate) === RECORDED.delegationHashFromContract, lib.delegationHash(recordedMandate));
check('mandate: domain hash equals the DelegationManager\'s recorded answer', lib.delegationDomainHash() === RECORDED.domainHashFromContract);
check('mandate: EIP-712 digest as recorded', lib.delegationTypedDigest(recordedMandate) === RECORDED.typedDigest);
check('mandate: owner\'s digest as recorded', lib.ownerDigestForMandate(recordedMandate) === RECORDED.ownerDigest);
check('mandate: the signature the account accepted, byte for byte', recordedMandate.signature === RECORDED.accountSignature);
{
  dry.ctx.mandate = recordedMandate;
  dry.ctx.withdraw = { usdc: expectedRemainder(), eth: story.NUMBERS.mandateEth };
  for (const step of story.STEPS) {
    if (step.kind !== 'tx') continue;
    const call = story.stepCall(step, dry.ctx);
    const [k, len] = RECORDED.calldata[step.name];
    check(`calldata of ${step.name} as recorded`, lib.keccakHex(call.data) === k && (call.data.length - 2) / 2 === len, `${lib.keccakHex(call.data)} ${(call.data.length - 2) / 2}`);
  }
  check('every transaction step has a recorded calldata', story.STEPS.filter((s) => s.kind === 'tx').every((s) => s.name in RECORDED.calldata));
}
{
  // Phase 33's hand-built forms (.local/p33/p33-4/04-kernel-delegation.mjs lines 96 and 131), rebuilt here independently.
  const DM = lib.ADDRESSES.delegationManager;
  const w = lib.word;
  const installP33 = lib.selectorOf(lib.SIGNATURES.installModule) + w(2n) + w(DM) + w(96n) + w(20n + 128n) + '00'.repeat(20) + w(64n) + w(96n) + w(0n) + w(0n) + '00'.repeat(32 - ((20 + 128) % 32));
  check('install: equal to phase 33\'s hand-built call', lib.installExecutorCalldata() === installP33.toLowerCase());
  const uninstallP33 = lib.selectorOf(lib.SIGNATURES.uninstallModule) + w(2n) + w(DM) + w(96n) + w(0n);
  check('uninstall: equal to phase 33\'s hand-built call', lib.uninstallExecutorCalldata() === uninstallP33.toLowerCase());
  check('period terms: 116 bytes', (lib.periodTerms(lib.ADDRESSES.usdc, 1n, 2n, 3n).length - 2) / 2 === 116);
  check('total terms: 52 bytes', (lib.totalTerms(lib.ADDRESSES.usdc, 1n).length - 2) / 2 === 52);
  check('recipient terms: offset 4, then the payee word', lib.recipientTerms(lib.ADDRESSES.payee) === '0x' + w(4n) + w(lib.ADDRESSES.payee));
  check('timestamp terms: 32 bytes, before in the low half', lib.timestampTerms(0n, 0x1234n) === '0x' + '0'.repeat(32) + '1234'.padStart(32, '0'));
  let threw = false;
  try {
    lib.timestampTerms(0n, 1n << 128n);
  } catch {
    threw = true;
  }
  check('timestamp terms: refuses a time above 128 bits', threw);
  // A single execution is target (20) || value (32) || call data.
  const single = lib.singleExecution(lib.ADDRESSES.usdc, 7n, lib.transferCalldata(lib.ADDRESSES.payee, 5n));
  check('single execution: packed layout', (single.length - 2) / 2 === 20 + 32 + 68 && single.slice(2, 42) === lib.ADDRESSES.usdc.slice(2).toLowerCase() && BigInt('0x' + single.slice(42, 106)) === 7n);
  check('mode words', lib.MODE_SINGLE === '0x' + '00'.repeat(32) && lib.MODE_BATCH.startsWith('0x01') && lib.MODE_BATCH.length === 66);
  let anyRefused = false;
  try {
    lib.buildMandate({ account: RECORDED.account, agent: lib.ANY_DELEGATE, salt: 1n, terms: story.mandateTerms(1n) });
  } catch {
    anyRefused = true;
  }
  check('mandate: never for ANY_DELEGATE', anyRefused);
  // The caveats name the four enforcers of docs/AGENT_MANDATE.md section 3, in hook order.
  check('mandate: the four enforcers, in order', recordedMandate.caveats.map((c) => c.enforcer).join() === [lib.ADDRESSES.periodEnforcer, lib.ADDRESSES.totalEnforcer, lib.ADDRESSES.calldataEnforcer, lib.ADDRESSES.timestampEnforcer].join());
  check('mandate: delegate is the agent, delegator the account, root authority', recordedMandate.delegate === RECORDED.agent && recordedMandate.delegator === RECORDED.account && recordedMandate.authority === lib.ROOT_AUTHORITY);
}

// ---------------------------------------------------------------------------
// 3. Digest and signature forms
// ---------------------------------------------------------------------------
{
  const k = (s) => keccak_256(typeof s === 'string' ? new TextEncoder().encode(s) : s);
  const cat = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));
  const w32 = (h) => Buffer.from(lib.word(h), 'hex');
  // The delegation's struct hash, by hand from EncoderLib.
  const caveatHashes = recordedMandate.caveats.map((c) => k(cat(k('Caveat(address enforcer,bytes terms)'), w32(c.enforcer), k(Buffer.from(c.terms.slice(2), 'hex')))));
  const byHand = '0x' + Buffer.from(
    k(cat(
      k('Delegation(address delegate,address delegator,bytes32 authority,Caveat[] caveats,uint256 salt)Caveat(address enforcer,bytes terms)'),
      w32(recordedMandate.delegate), w32(recordedMandate.delegator), w32(recordedMandate.authority), k(cat(...caveatHashes)), w32(recordedMandate.salt),
    )),
  ).toString('hex');
  check('struct hash by hand equals the library\'s', byHand === lib.delegationHash(recordedMandate));
  const typed = '0x' + Buffer.from(k(cat(Buffer.from([0x19, 0x01]), w32(RECORDED.domainHashFromContract), w32(RECORDED.delegationHashFromContract)))).toString('hex');
  check('EIP-712 digest by hand equals the library\'s', typed === lib.delegationTypedDigest(recordedMandate));
  // Kernel's wrapper: EIP712Domain("Kernel", "0.3.3", chainId, account) and Kernel(bytes32 hash).
  const kernelDomain = k(cat(k('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'), k('Kernel'), k('0.3.3'), w32(lib.CHAIN_ID), w32(RECORDED.account)));
  const wrapped = k(cat(k('Kernel(bytes32 hash)'), w32(typed)));
  const ownerDigest = '0x' + Buffer.from(k(cat(Buffer.from([0x19, 0x01]), kernelDomain, wrapped))).toString('hex');
  check('Kernel wrapper digest by hand equals the library\'s', ownerDigest === lib.ownerDigestForMandate(recordedMandate));
  const sig = recordedMandate.signature;
  check('signature: 86 bytes, 0x01 then the ECDSA validator', (sig.length - 2) / 2 === 86 && sig.slice(0, 4) === '0x01' && sig.slice(4, 44) === lib.ADDRESSES.ecdsaValidator.slice(2).toLowerCase());
  const r = BigInt('0x' + sig.slice(44, 108));
  const s = BigInt('0x' + sig.slice(108, 172));
  const v = parseInt(sig.slice(172, 174), 16);
  check('signature: v is 27 or 28', v === 27 || v === 28);
  check('signature: low s', s <= secp256k1.Point.Fn.ORDER / 2n);
  let addr = '(does not recover)';
  try {
    const recovered = new secp256k1.Signature(r, s, v - 27).recoverPublicKey(Buffer.from(ownerDigest.slice(2), 'hex'));
    addr = lib.checksum('0x' + Buffer.from(keccak_256(recovered.toBytes(false).subarray(1))).subarray(12).toString('hex'));
  } catch {
    // an invalid recovery id or point: the check below fails
  }
  check('signature: recovers to the owner over the wrapper digest', addr === RECORDED.owner, addr);
  // The same delegation for another account of the same owner has another digest (the binding X2 of the dry run showed on the chain).
  const second = lib.mandateAccountAddress(RECORDED.owner, 1n);
  check('signature: bound to the account', lib.ownerDigestForMandate({ ...recordedMandate, delegator: second }) !== lib.ownerDigestForMandate(recordedMandate));
}

// ---------------------------------------------------------------------------
// Story timing
// ---------------------------------------------------------------------------
{
  const S = 1000n;
  const P = story.NUMBERS.periodSeconds;
  const E = S + story.NUMBERS.endAfterStart;
  const at = (name, t) => story.earliestTime(story.stepByName(name), t, { start: S, end: E });
  check('window: period-1 open at the start', at('pay-1', S) === S);
  check('window: period-1 closed 119 s before the period ends', at('pay-1', S + P - 119n) === null);
  check('window: period-1 open 120 s before the period ends', at('pay-1', S + P - 120n) === S + P - 120n);
  check('window: period-2+ waits for the second period', at('pay-4', S + 10n) === S + P + story.BLOCK_SECONDS);
  check('window: before-end closed near the end', at('disable', E - 100n) === null);
  check('window: after-end waits for the end', at('refuse-expired', S) === E + story.BLOCK_SECONDS);
  check('periodIndexAt matches the enforcer', lib.periodIndexAt(S - 1n, S, P) === 0n && lib.periodIndexAt(S, S, P) === 1n && lib.periodIndexAt(S + P, S, P) === 2n);
  check('story: 0.80 total; payments add to 0.70', story.NUMBERS.total === 800_000n && story.STEPS.filter((s) => s.name.startsWith('pay-')).reduce((n, s) => n + s.amount, 0n) === 700_000n);
  check('story: period 1 pays exactly the period amount', ['pay-1', 'pay-2', 'pay-3'].reduce((n, x) => n + story.stepByName(x).amount, 0n) === story.NUMBERS.periodAmount);
  // The forged mandates (the CTO's addition after the reading pass p34-4).
  const m = recordedMandate;
  check('forgery: the zero signature is 86 bytes, like the real one', (lib.ZERO_SIGNATURE.length - 2) / 2 === 86 && (m.signature.length - 2) / 2 === 86 && /^0x0+$/.test(lib.ZERO_SIGNATURE));
  check('forgery: the zero envelope is 0x01, the validator, 65 zero bytes', lib.zeroEnvelopeSignature() === '0x01' + lib.ADDRESSES.ecdsaValidator.slice(2).toLowerCase() + '00'.repeat(65));
  const inflated = lib.inflateMandate(m, 10n);
  check('forgery: tenfold terms keep the signature, the delegate, the payee and the end', inflated.signature === m.signature && inflated.delegate === m.delegate && inflated.caveats[2].terms === m.caveats[2].terms && inflated.caveats[3]?.terms === m.caveats[3]?.terms && inflated.caveats.length === 4);
  check('forgery: tenfold terms raise exactly the two amounts', inflated.caveats[0].terms === lib.periodTerms(lib.ADDRESSES.usdc, story.NUMBERS.periodAmount * 10n, story.NUMBERS.periodSeconds, RECORDED.start) && inflated.caveats[1].terms === lib.totalTerms(lib.ADDRESSES.usdc, story.NUMBERS.total * 10n));
  check('forgery: tenfold terms change the delegation hash (so the owner\'s signature does not cover them)', lib.delegationHash(inflated) !== lib.delegationHash(m));
  const forger = lib.labelSigner(story.FORGER_LABEL);
  check('forgery: the forger is neither owner nor agent', forger.address !== RECORDED.owner && forger.address !== RECORDED.agent);
  check('forgery: every forged step is the agent\'s, before the end, refused', ['refuse-sig-zeros', 'refuse-sig-other-signer', 'refuse-sig-other-terms'].every((n) => { const st = story.stepByName(n); return st.actor === 'agent' && st.window === 'before-end' && st.expect.revert; }));
  check('forgery: the forged steps come after refuse-other-redeemer and before disable', story.STEP_NAMES.indexOf('refuse-sig-zeros') === story.STEP_NAMES.indexOf('refuse-other-redeemer') + 1 && story.STEP_NAMES.indexOf('refuse-sig-other-terms') + 1 === story.STEP_NAMES.indexOf('disable'));
  check('story: the refusals the design names are all steps', ['refuse-period', 'refuse-payee', 'refuse-total', 'refuse-approve', 'refuse-batch', 'refuse-value', 'refuse-eth', 'refuse-other-redeemer', 'refuse-expired', 'refuse-disabled', 'refuse-uninstalled'].every((n) => story.stepByName(n)?.expect.revert));
}

// ---------------------------------------------------------------------------
// 4. The live program against a stand-in transport
// ---------------------------------------------------------------------------

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'p34-16a-check-'));
const newKey = (name, mode = 0o600) => {
  const key = secp256k1.utils.randomSecretKey();
  const file = path.join(TMP, name);
  fs.writeFileSync(file, `0x${Buffer.from(key).toString('hex')}\n`, { mode });
  fs.chmodSync(file, mode);
  secretsToHide.push(Buffer.from(key).toString('hex'));
  return { file, signer: lib.makeSigner(key) };
};

/** A stand-in Ethereum Sepolia node. Everything it is asked is recorded. */
function makeNode(host, over = {}) {
  const node = {
    host,
    chainId: '0xaa36a7',
    number: 5000n,
    time: 2_000_000n,
    baseFee: 1_000_000n,
    code: new Map(),
    balances: new Map(),
    nonces: new Map(),
    pendingNonces: new Map(),
    receipts: new Map(),
    calls: [],
    sent: [],
    refusedSends: 0,
    simulate: () => ({ status: '0x1', gasUsed: '0x30d40', returnData: '0x' }),
    estimate: 210_000n,
    ecdsaOwner: null,
    callAnswer: null,
    // Slice p34-7a: the logs the node holds (answered by eth_getLogs, by filter and range), the code of an
    // account by block (codeAt), and the hash of a block (blockHash); each may be replaced in a check.
    logs: [],
    getLogs: null,
    codeAt: null,
    blockHash: (n) => '0x' + lib.word(n),
    ...over,
  };
  node.transport = (allowSend) => {
    const t = async (method, params) => {
      node.calls.push(method);
      switch (method) {
        case 'eth_chainId':
          return node.chainId;
        case 'eth_getBlockByNumber': {
          const n = params[0] === 'latest' ? node.number : BigInt(params[0]);
          return { number: lib.toQuantity(n), timestamp: lib.toQuantity(node.time - (node.number - n) * 12n), baseFeePerGas: lib.toQuantity(node.baseFee), hash: node.blockHash(n) };
        }
        case 'eth_getLogs': {
          const f = params[0];
          if (node.getLogs) return node.getLogs(f);
          const from = BigInt(f.fromBlock);
          const to = BigInt(f.toBlock);
          return node.logs.filter((l) => rec.matchesFilter(l, f) && BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to);
        }
        case 'eth_getCode':
          if (node.codeAt) return node.codeAt(params[0], params[1]);
          return node.code.get(params[0].toLowerCase()) ?? '0x';
        case 'eth_getBalance':
          return lib.toQuantity(node.balances.get(params[0].toLowerCase()) ?? 0n);
        case 'eth_getTransactionCount': {
          const a = params[0].toLowerCase();
          const n = params[1] === 'pending' ? node.pendingNonces.get(a) ?? node.nonces.get(a) ?? 0n : node.nonces.get(a) ?? 0n;
          return lib.toQuantity(n);
        }
        case 'eth_estimateGas':
          return lib.toQuantity(node.estimate);
        case 'eth_call': {
          const { to, data } = params[0];
          if (node.callAnswer) {
            const a = node.callAnswer(to, data);
            if (a !== undefined) return a;
          }
          if (data.startsWith(lib.selectorOf(lib.SIGNATURES.ecdsaValidatorStorage))) return '0x' + lib.word(node.ecdsaOwner ?? '0x0');
          if (data.startsWith(lib.selectorOf(lib.SIGNATURES.paused))) return '0x' + lib.word(0n);
          return '0x' + lib.word(0n);
        }
        case 'eth_simulateV1': {
          const payload = params[0];
          let index = 0;
          return payload.blockStateCalls.map((b, i) => ({
            number: lib.toQuantity(node.number + 1n + BigInt(i)),
            timestamp: b.blockOverrides.time,
            calls: b.calls.map((c) => {
              const r = node.simulate(c, b, params[1], index++);
              return { status: r.status, gasUsed: r.gasUsed, returnData: r.returnData ?? '0x', logs: r.logs ?? [], ...(r.status === '0x0' ? { error: { data: r.returnData ?? '0x' } } : {}) };
            }),
          }));
        }
        case 'eth_sendRawTransaction': {
          if (!allowSend) {
            node.refusedSends += 1;
            throw new Error('method not allowed here: eth_sendRawTransaction');
          }
          node.sent.push(params[0]);
          if (node.onSend) node.onSend(params[0]);
          return lib.keccakHex(params[0]);
        }
        case 'eth_getTransactionReceipt':
          return node.receipts.get(params[0]) ?? null;
        default:
          throw new Error(`stand-in node: method ${method} not served`);
      }
    };
    t.host = host;
    t.allowSend = allowSend;
    return t;
  };
  return node;
}

const NODE_A_URL = 'https://node-a.invalid';
const NODE_B_URL = 'https://node-b.invalid';
function harness(over = {}) {
  const A = makeNode('node-a.invalid', over.a);
  const B = makeNode('node-b.invalid', over.b);
  const lines = [];
  const transportsBuilt = [];
  const deps = {
    out: (l) => {
      lines.push(l);
      allOutput.push(l);
      if (VERBOSE) console.log(`  | ${l}`);
    },
    sleep: async () => {},
    transportFor: (url, opts) => {
      transportsBuilt.push({ url, allowSend: opts.allowSend });
      return url === NODE_A_URL ? A.transport(opts.allowSend) : B.transport(opts.allowSend);
    },
    isIgnored: over.isIgnored ?? (() => false),
  };
  const run = async (args) => {
    lib._resetKeyFileReads(); // each call stands for a separate process
    const code = await live.main(['--node-a', NODE_A_URL, '--node-b', NODE_B_URL, ...args], deps);
    return { code, text: lines.splice(0).join('\n') };
  };
  return { A, B, run, transportsBuilt };
}

const errorData = (text) => {
  const b = Buffer.from(text, 'utf8');
  return '0x08c379a0' + lib.word(32n) + lib.word(BigInt(b.length)) + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0');
};
const receipt = (hash, from, to, status, gasUsed, blockNumber, logs = []) => ({
  transactionHash: hash, status: lib.toQuantity(status), blockNumber: lib.toQuantity(blockNumber), blockHash: '0x' + lib.word(blockNumber), gasUsed: lib.toQuantity(gasUsed), effectiveGasPrice: lib.toQuantity(2_000_000n), from, to, logs,
});

/** What a node answers for a step that goes as the story expects. */
const expectedResult = (step, gas = 100_000n) => {
  if (step.expect.ok) return { status: '0x1', gasUsed: lib.toQuantity(gas), returnData: '0x' };
  const text = step.expect.revert;
  const data = text === 'reverted without data' ? '0x' : /^[A-Za-z0-9]+\(\)$/.test(text) ? lib.selectorOf(text) : errorData(text);
  return { status: '0x0', gasUsed: lib.toQuantity(gas), returnData: data };
};
const TX_STEPS = story.STEPS.filter((s) => s.kind === 'tx');
check('stand-in: expected results decode to the story\'s texts', TX_STEPS.every((s) => story.matchesExpectation(s, { ok: expectedResult(s).status === '0x1', revert: lib.decodeRevert(expectedResult(s).returnData) })));

/** The name of the stand-in repository's secrets folder in these checks (see the key-place checks). */
const STAND_IN_SECRETS = 'stand-in-secrets';

const owner = newKey('owner.key');
const agent = newKey('agent.key');

// --- argument refusals ---------------------------------------------------------------------
{
  const h = harness();
  let r = await h.run(['--run-dir', path.join(TMP, 'r0'), '--live']);
  check('args: --live without --step is refused', r.code === 1 && /--live sends exactly one named step/.test(r.text), r.text);
  r = await h.run(['--step', 'pay-99']);
  check('args: an unknown step is refused', r.code === 1 && /there is no step "pay-99"/.test(r.text), r.text);
  r = await h.run(['--colour', 'red']);
  check('args: an unknown option is refused', r.code === 1 && /unknown option --colour/.test(r.text), r.text);
  r = await h.run(['--report', '--step', 'deploy']);
  check('args: --report with --step is refused', r.code === 1, r.text);
  r = await h.run(['--agent-address', '0x1234']);
  check('args: a malformed agent address is refused', r.code === 1 && /--agent-address must be an address/.test(r.text), r.text);
  // One node given twice is refused before it is asked anything: the second node is there to check the first.
  {
    const same = harness();
    const lines = [];
    const code = await live.main(['--node-a', NODE_A_URL, '--node-b', NODE_A_URL, '--run-dir', path.join(TMP, 'r-same')], {
      out: (l) => lines.push(l),
      sleep: async () => {},
      transportFor: (url, opts) => same.A.transport(opts.allowSend),
      isIgnored: () => false,
    });
    check('nodes: the same node given as node A and node B is refused, and nothing is asked of it', code === 1 && /two different nodes/.test(lines.join('\n')) && same.A.calls.length === 0, lines.join('\n'));
  }
  r = await h.run(['--tip-gwei', '1e9']);
  check('args: a malformed tip is refused', r.code === 1 && /--tip-gwei/.test(r.text), r.text);
  check('args: nothing reached a node for refused arguments', h.A.calls.length === 0 && h.B.calls.length === 0);
}

// --- chain and nodes ---------------------------------------------------------------------------
{
  const h = harness({ a: { chainId: '0x1' } });
  const r = await h.run([]);
  check('chain: a node on chain 1 is refused', r.code === 1 && /not Ethereum Sepolia/.test(r.text), r.text);
  const h2 = harness({ b: { chainId: '0x2105' } });
  const r2 = await h2.run([]);
  check('chain: a second node on another chain is refused', r2.code === 1 && /not Ethereum Sepolia/.test(r2.text), r2.text);
  const h3 = harness();
  lib._resetKeyFileReads();
  const code = await live.main(['--node-a', NODE_A_URL, '--node-b', NODE_A_URL], { out: () => {}, transportFor: (url, o) => h3.A.transport(o.allowSend) });
  check('nodes: the same node twice is refused', code === 1);
}

// --- the run folder ----------------------------------------------------------------------------
{
  let refused = false;
  try {
    live.checkRunDir(path.join(REPO_ROOT, 'scripts', 'some-run'), { isIgnored: () => false });
  } catch (e) {
    refused = e instanceof live.Refusal && /inside the repository and not git-ignored/.test(e.message);
  }
  check('run folder: inside the repository and not ignored is refused', refused);
  check('run folder: inside the repository and ignored is accepted', live.checkRunDir(path.join(REPO_ROOT, '.local', 'x'), { isIgnored: () => true }) === path.join(REPO_ROOT, '.local', 'x'));
  check('run folder: outside the repository is accepted', live.checkRunDir(path.join(TMP, 'r1'), { isIgnored: () => false }) === path.join(TMP, 'r1'));
}

// --- key files ---------------------------------------------------------------------------------
{
  const loose = newKey('loose.key', 0o644);
  let msg = '';
  lib._resetKeyFileReads();
  try {
    lib.readKeyFile(loose.file);
  } catch (e) {
    msg = e.message;
  }
  check('key file: mode 644 is refused', /readable by its owner only/.test(msg), msg);
  const group = newKey('group.key', 0o640);
  lib._resetKeyFileReads();
  msg = '';
  try {
    lib.readKeyFile(group.file);
  } catch (e) {
    msg = e.message;
  }
  check('key file: mode 640 is refused', /readable by its owner only/.test(msg), msg);
  const link = path.join(TMP, 'link.key');
  fs.symlinkSync(owner.file, link);
  lib._resetKeyFileReads();
  msg = '';
  try {
    lib.readKeyFile(link);
  } catch (e) {
    msg = e.message;
  }
  check('key file: a symbolic link is refused', /symbolic link/.test(msg), msg);
  const bad = path.join(TMP, 'bad.key');
  const badContent = 'not-a-key-but-a-secret-looking-line-1234567890abcdef';
  fs.writeFileSync(bad, badContent, { mode: 0o600 });
  secretsToHide.push(badContent);
  lib._resetKeyFileReads();
  msg = '';
  try {
    lib.readKeyFile(bad);
  } catch (e) {
    msg = e.message;
  }
  check('key file: malformed content refused without showing it', /not one line of 0x and 64 hex digits/.test(msg) && !msg.includes(badContent), msg);
  allOutput.push(msg);
  lib._resetKeyFileReads();
  lib.readKeyFile(owner.file);
  msg = '';
  try {
    lib.readKeyFile(owner.file);
  } catch (e) {
    msg = e.message;
  }
  check('key file: read once per process', /already read once/.test(msg), msg);
  lib._resetKeyFileReads();
  msg = '';
  try {
    lib.readKeyFile(owner.file, { uid: (process.getuid?.() ?? 0) + 1 });
  } catch (e) {
    msg = e.message;
  }
  check('key file: another user\'s file is refused', /not owned by the user/.test(msg), msg);
  const signer = lib.makeSigner(secp256k1.utils.randomSecretKey());
  check('signer: printing or serialising it shows only the address', JSON.stringify(signer) === JSON.stringify({ address: signer.address }) && !Object.values(signer).some((v) => v instanceof Uint8Array));
}

// --- agent-key command -------------------------------------------------------------------------
{
  const f = path.join(TMP, 'made-agent.key');
  let address = null;
  try {
    address = makeKeyFile(f);
  } catch (e) {
    check('agent-key: makes a key file', false, e.message);
  }
  const st = fs.statSync(f);
  check('agent-key: file mode 600', (st.mode & 0o777) === 0o600, (st.mode & 0o777).toString(8));
  lib._resetKeyFileReads();
  let fromFile = null;
  try {
    fromFile = lib.readKeyFile(f).address;
  } catch (e) {
    allOutput.push(e.message);
  }
  check('agent-key: the printed address is the file\'s key', fromFile !== null && fromFile === address);
  secretsToHide.push(fs.readFileSync(f, 'utf8').trim().slice(2));
  let msg = '';
  try {
    makeKeyFile(f);
  } catch (e) {
    msg = e.message;
  }
  check('agent-key: an existing file is not overwritten', /EEXIST/.test(msg), msg);
  msg = '';
  // The real repository, with the default root. The file system handed over cannot create a file, so a
  // broken refusal fails this check without leaving a key in the working tree.
  let wouldWrite = false;
  try {
    makeKeyFile(path.join(REPO_ROOT, 'scripts', 'prototypes', 'agent-mandate', 'never.key'), {
      fsImpl: {
        ...fs,
        openSync: () => {
          wouldWrite = true;
          throw new Error('this check does not let a key be written inside the real repository');
        },
      },
    });
  } catch (e) {
    msg = e.message;
  }
  check('agent-key: a file inside the repository is refused', /inside the repository/.test(msg) && !wouldWrite && !fs.existsSync(path.join(HERE, 'never.key')), msg);
  // The CTO's addition: the repository's secrets folder is the one place inside it where a key may lie.
  // The stand-in repository's secrets folder has a stand-in name: the runner's offline guard hides every
  // path that holds the real name, so no file is made or read under that name here. The real name is
  // checked below with the pure function, which touches no file.
  const fakeRepo = path.join(TMP, 'fake-repo');
  fs.mkdirSync(path.join(fakeRepo, STAND_IN_SECRETS, 'deeper'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(fakeRepo, 'scripts'), { recursive: true, mode: 0o700 });
  const inSecrets = path.join(fakeRepo, STAND_IN_SECRETS, 'made-here.key');
  const madeThere = makeKeyFile(inSecrets, { repoRoot: fakeRepo, secretsFolder: STAND_IN_SECRETS });
  check('agent-key: a file directly in the repository\'s secrets folder is written, mode 600', /^0x[0-9a-fA-F]{40}$/.test(madeThere) && (fs.statSync(inSecrets).mode & 0o777) === 0o600);
  secretsToHide.push(fs.readFileSync(inSecrets, 'utf8').trim().slice(2));
  for (const [what, place] of [
    ['a folder below the secrets folder', path.join(fakeRepo, STAND_IN_SECRETS, 'deeper', 'k.key')],
    ['another folder of the repository', path.join(fakeRepo, 'scripts', 'k.key')],
    ['the repository\'s root', path.join(fakeRepo, 'k.key')],
    ['a folder whose name only begins like the secrets folder', path.join(fakeRepo, STAND_IN_SECRETS + '-old', 'k.key')],
  ]) {
    msg = '';
    try {
      makeKeyFile(place, { repoRoot: fakeRepo, secretsFolder: STAND_IN_SECRETS });
    } catch (e) {
      msg = e.message;
    }
    check(`agent-key: ${what} is refused and nothing is written`, /inside the repository and not directly in its secrets folder/.test(msg) && !fs.existsSync(place), msg);
  }
  check('key place: outside the repository is allowed', lib.keyFilePlaceRefusal(path.join(TMP, 'elsewhere', 'k.key'), fakeRepo) === null);
  // The real name, by the pure function alone (the default of its third parameter).
  check('key place: by default the one folder is the repository\'s real secrets folder', lib.keyFilePlaceRefusal(path.join(fakeRepo, lib.SECRETS_FOLDER, 'k.key'), fakeRepo) === null && lib.keyFilePlaceRefusal(path.join(fakeRepo, STAND_IN_SECRETS, 'k.key'), fakeRepo) !== null);
  check(
    'key place: by default a folder below it, beside it or named like it is refused',
    [path.join(fakeRepo, lib.SECRETS_FOLDER, 'deeper', 'k.key'), path.join(fakeRepo, lib.SECRETS_FOLDER + '-old', 'k.key'), path.join(fakeRepo, 'scripts', lib.SECRETS_FOLDER, 'k.key'), path.join(fakeRepo, lib.SECRETS_FOLDER)].every(
      (place) => /not directly in its secrets folder/.test(lib.keyFilePlaceRefusal(place, fakeRepo) ?? ''),
    ),
  );
  check('key place: the secrets folder of the real repository is the git-ignored one', fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8').split('\n').includes(lib.SECRETS_FOLDER + '/'));
}

// --- plan: sends nothing --------------------------------------------------------------------
{
  const h = harness();
  h.A.simulate = (c, b, base, i) => expectedResult(TX_STEPS[i]);
  h.B.simulate = h.A.simulate;
  const r = await h.run([]);
  check('plan: exit 0 with stand-in keys', r.code === 0, r.text);
  check('plan: says nothing is sent', /PLAN ONLY: nothing is sent/.test(r.text) && /Nothing was sent/.test(r.text));
  check('plan: names what each address needs', /RECOMMENDED .* test ETH/.test(r.text) && /0\.8 test USDC to fund the mandate account/.test(r.text), r.text);
  check('plan: no transport may send', h.transportsBuilt.every((t) => t.allowSend === false));
  check('plan: no send attempted', h.A.sent.length === 0 && h.A.refusedSends === 0 && !h.A.calls.includes('eth_sendRawTransaction'));
  check('plan: simulated on both nodes', h.A.calls.includes('eth_simulateV1') && h.B.calls.includes('eth_simulateV1'));
  check('plan: a refusal that shows at its first limit is planned at 1.5 x its use and a quarter on top', /refuse-period \[agent\][^\n]*gas 100000, limit 187500$/m.test(r.text), r.text.match(/refuse-period[^\n]*/)?.[0]);
  check('plan: an expected success is planned at 1.3 x its use', /install \[owner\][^\n]*gas 100000, limit 130000$/m.test(r.text), r.text.match(/install[^\n]*/)?.[0]);
}

// --- plan: the limits are tested, as a live step tests its own -------------------------------
{
  const outOfGas = (c) => ({ status: '0x0', gasUsed: lib.toQuantity(BigInt(c.gas) - 3_000n), returnData: '0x' });
  // After an expected success that ran short, the later steps of the same request answer something else
  // than their own outcome, as a chain would on whose state that step never happened.
  const needs = (floorFor) => {
    let brokenAfter = false;
    return (c, b, base, i) => {
      if (i === 0) brokenAfter = false;
      const step = TX_STEPS[i];
      if (brokenAfter) return { status: '0x0', gasUsed: lib.toQuantity(50_000n), returnData: errorData('the step before did not happen') };
      const short = BigInt(c.gas) < floorFor(step);
      if (short && step.expect.ok) brokenAfter = true;
      return short ? outOfGas(c) : expectedResult(step);
    };
  };
  // Every refusal needs a limit of 400,000 although it uses 100,000; one expected success needs 200,000.
  let h = harness();
  h.A.simulate = needs((step) => (step.name === 'install' ? 200_000n : step.expect.ok ? 0n : 400_000n));
  h.B.simulate = (c, b, base, i) => expectedResult(TX_STEPS[i]);
  let r = await h.run([]);
  check('plan (limits): exit 0 when every step shows with a limit that was found', r.code === 0 && /Every remaining step simulates as expected/.test(r.text), r.text);
  check('plan (limits): a refusal is raised by half until it shows, then a quarter', /refuse-period \[agent\][^\n]*gas 100000, limit 632812$/m.test(r.text), r.text.match(/refuse-period[^\n]*/)?.[0]);
  check('plan (limits): an expected success that runs short is raised too, and the steps after it are shown again', /install \[owner\][^\n]*gas 100000, limit 292500$/m.test(r.text) && /pay-1 \[agent\][^\n]*limit 130000$/m.test(r.text), r.text.match(/install[^\n]*/)?.[0]);
  {
    // What the agent needs is counted with the limits found: more than in a plan whose refusals show at once.
    const upperOf = (text) => Number(text.match(/agent 0x[0-9a-fA-F]{40}: \d+ gas in the simulation; at most ([0-9.]+) test ETH/)?.[1]);
    const plain = harness();
    plain.A.simulate = (c, b, base, i) => expectedResult(TX_STEPS[i]);
    plain.B.simulate = plain.A.simulate;
    const rPlain = await plain.run([]);
    check('plan (limits): what the agent needs is counted with the limits found', upperOf(r.text) > upperOf(rPlain.text) * 2, `${upperOf(r.text)} against ${upperOf(rPlain.text)}`);
  }
  check('plan (limits): nothing is sent while limits are looked for', h.A.sent.length === 0 && h.A.refusedSends === 0);

  // A refusal that no limit up to the ceiling shows: the plan says so and exits 1.
  h = harness();
  h.A.simulate = needs((step) => (step.name === 'refuse-total' ? 5_000_000n : 0n));
  h.B.simulate = (c, b, base, i) => expectedResult(TX_STEPS[i]);
  r = await h.run([]);
  check('plan (limits): the last limit tried for it is below the ceiling', !/limit 3000000/.test(r.text) && !/limit [4-9]\d{6}/.test(r.text));
  check('plan (limits): a step that no limit up to the ceiling shows is marked, and the plan exits 1', r.code === 1 && /refuse-total \[agent\][^\n]*limit 2562889 <-- WITH THIS LIMIT: reverted without data/.test(r.text) && !/refuse-total[^\n]*NOT AS EXPECTED/.test(r.text) && /1 step\(s\) do not simulate as expected/.test(r.text), r.text.match(/refuse-total[^\n]*/)?.[0]);
}

// --- init ----------------------------------------------------------------------------------
const RUN = path.join(TMP, 'run');
const account = lib.mandateAccountAddress(owner.signer.address, 0n);
{
  const h = harness();
  let r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--agent-address', agent.signer.address, '--step', 'init']);
  check('init: without --live nothing is written', r.code === 0 && !fs.existsSync(path.join(RUN, 'state.json')) && /Nothing was written/.test(r.text), r.text);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--agent-address', owner.signer.address, '--step', 'init', '--live']);
  check('init: the agent may not be the owner', r.code === 1 && /must not be the owner/.test(r.text), r.text);
  const loose = newKey('loose2.key', 0o604);
  r = await h.run(['--run-dir', RUN, '--owner-key', loose.file, '--agent-address', agent.signer.address, '--step', 'init', '--live']);
  check('init: an owner key file with wrong permissions is refused', r.code === 1 && /readable by its owner only/.test(r.text) && !fs.existsSync(path.join(RUN, 'state.json')), r.text);
  r = await h.run(['--run-dir', RUN, '--owner-key', path.join(REPO_ROOT, 'owner.key'), '--agent-address', agent.signer.address, '--step', 'init', '--live']);
  check('init: an owner key file inside the repository is refused', r.code === 1 && /inside the repository/.test(r.text), r.text);
  {
    // The CTO's addition: the same rule in the live program, with a stand-in repository root.
    const fakeRepo = path.join(TMP, 'fake-repo');
    const ownerInSecrets = path.join(fakeRepo, STAND_IN_SECRETS, 'owner-copy.key');
    fs.copyFileSync(owner.file, ownerInSecrets);
    fs.chmodSync(ownerInSecrets, 0o600);
    const ownerElsewhere = path.join(fakeRepo, 'scripts', 'owner-copy.key');
    fs.copyFileSync(owner.file, ownerElsewhere);
    fs.chmodSync(ownerElsewhere, 0o600);
    const h2 = harness();
    const realMain = live.main;
    const runIn = async (args) => {
      lib._resetKeyFileReads();
      const lines = [];
      const code = await realMain(['--node-a', NODE_A_URL, '--node-b', NODE_B_URL, ...args], {
        out: (l) => { lines.push(l); allOutput.push(l); },
        sleep: async () => {},
        transportFor: (url, opts) => (url === NODE_A_URL ? h2.A.transport(opts.allowSend) : h2.B.transport(opts.allowSend)),
        isIgnored: () => false,
        repoRoot: fakeRepo,
        secretsFolder: STAND_IN_SECRETS,
      });
      return { code, text: lines.join('\n') };
    };
    let r2 = await runIn(['--run-dir', path.join(TMP, 'run-secrets'), '--owner-key', ownerInSecrets, '--agent-address', agent.signer.address, '--step', 'init']);
    check('init: an owner key file directly in the secrets folder is accepted', r2.code === 0 && /Nothing was written/.test(r2.text), r2.text);
    r2 = await runIn(['--run-dir', path.join(TMP, 'run-secrets'), '--owner-key', ownerElsewhere, '--agent-address', agent.signer.address, '--step', 'init']);
    check('init: the same key file in another folder of the repository is refused', r2.code === 1 && /not directly in its secrets folder/.test(r2.text), r2.text);
  }
  h.A.code.set(account.toLowerCase(), '0x6000');
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--agent-address', agent.signer.address, '--step', 'init', '--live']);
  check('init: an account that already has code is refused', r.code === 1 && /already has code/.test(r.text), r.text);
  h.A.code.delete(account.toLowerCase());
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--agent-address', agent.signer.address, '--step', 'init', '--live']);
  check('init: with --live the run folder is created', r.code === 0 && fs.existsSync(path.join(RUN, 'state.json')), r.text);
  check('init: the state file is readable by its owner only', (fs.statSync(path.join(RUN, 'state.json')).mode & 0o077) === 0);
  const st = live.loadState(RUN);
  check('init: the state names owner, agent and account', st.owner === owner.signer.address && st.agent === agent.signer.address && st.account === account && st.index === 0n);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--agent-address', agent.signer.address, '--step', 'init', '--live']);
  check('init: a second init in the same folder is refused', r.code === 1 && /already holds a run/.test(r.text), r.text);
}

// --- order, --live and keys --------------------------------------------------------------------
{
  const h = harness();
  let r = await h.run(['--run-dir', RUN, '--agent-key', agent.file, '--step', 'pay-1', '--live']);
  check('order: a step out of order is refused and the next one named', r.code === 1 && /out of order; the next step is "deploy"/.test(r.text), r.text);
  r = await h.run(['--run-dir', RUN, '--agent-key', agent.file, '--step', 'deploy', '--live']);
  check('keys: an owner step without the owner\'s key is refused', r.code === 1 && /name the owner's key file with --owner-key/.test(r.text), r.text);
  const other = newKey('other.key');
  r = await h.run(['--run-dir', RUN, '--owner-key', other.file, '--step', 'deploy', '--live']);
  check('keys: another key than the run\'s owner is refused', r.code === 1 && /but the run's owner is/.test(r.text), r.text);
  check('keys: nothing was sent', h.A.sent.length === 0);
  // A missing --live: simulated, nothing sent, the transport not allowed to send.
  h.A.balances.set(owner.signer.address.toLowerCase(), 10n ** 17n);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy']);
  check('--live: without it the step is simulated and nothing is sent', r.code === 0 && /Nothing was sent: add --live/.test(r.text) && h.A.sent.length === 0, r.text);
  check('--live: without it the transport cannot send', h.transportsBuilt.slice(-2).every((t) => t.allowSend === false));
  // Simulation differs from the expectation: nothing is sent.
  h.A.simulate = () => ({ status: '0x0', gasUsed: '0x1000', returnData: '0x' });
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy', '--live']);
  check('simulation: an outcome other than expected is refused before sending', r.code === 1 && /not what the step expects; nothing was sent/.test(r.text) && h.A.sent.length === 0, r.text);
  h.A.simulate = () => ({ status: '0x1', gasUsed: '0xbb4fe', returnData: '0x' });
  // Balance too low.
  h.A.balances.set(owner.signer.address.toLowerCase(), 1000n);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy', '--live']);
  check('funds: a balance too low is refused', r.code === 1 && /needs at least/.test(r.text) && h.A.sent.length === 0, r.text);
  h.A.balances.set(owner.signer.address.toLowerCase(), 10n ** 17n);
  // A transaction waiting that the run did not record.
  h.A.pendingNonces.set(owner.signer.address.toLowerCase(), 1n);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy', '--live']);
  check('nonce: an unrecorded waiting transaction is refused', r.code === 1 && /has a transaction waiting/.test(r.text) && h.A.sent.length === 0, r.text);
  h.A.pendingNonces.delete(owner.signer.address.toLowerCase());
  // A fee above the ceiling.
  h.A.baseFee = 30_000_000_000n;
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy', '--live']);
  check('fee: above the ceiling is refused', r.code === 1 && /above the ceiling/.test(r.text) && h.A.sent.length === 0, r.text);
  h.A.baseFee = 1_000_000n;

  // --- deploy, for real against the stand-ins ---
  let sentHash = null;
  h.A.onSend = (raw) => {
    sentHash = lib.keccakHex(raw);
    const rc = receipt(sentHash, owner.signer.address.toLowerCase(), lib.ADDRESSES.kernelFactory.toLowerCase(), 1n, 767070n, 5001n);
    h.A.receipts.set(sentHash, rc);
    h.B.receipts.set(sentHash, rc);
    h.A.code.set(account.toLowerCase(), '0x6000');
    h.A.ecdsaOwner = owner.signer.address;
  };
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy', '--live']);
  check('deploy: done, exit 0', r.code === 0 && /as expected: ok/.test(r.text), r.text);
  check('deploy: exactly one transaction handed over', h.A.sent.length === 1);
  check('deploy: only node A was allowed to send', h.transportsBuilt.slice(-2).map((t) => t.allowSend).join() === 'true,false' && h.B.sent.length === 0);
  const raw = h.A.sent[0];
  check('deploy: the raw transaction is EIP-1559 to the factory on Sepolia', raw.startsWith('0x02') && raw.toLowerCase().includes(lib.ADDRESSES.kernelFactory.slice(2).toLowerCase()));
  let st = live.loadState(RUN);
  check('deploy: recorded as done with both receipts', st.steps.deploy.done && st.steps.deploy.nodesAgree === true && st.steps.deploy.hash === sentHash);
  check('deploy: gas limit 1.3 x the larger of estimate and simulation, tested with that limit', /gas limit 997399 \(the step simulates as expected with exactly this limit on both nodes\);/.test(r.text), r.text.match(/gas limit [^;]*/)?.[0]);
  check('deploy: the state file keeps no key', !secretsToHide.some((s) => fs.readFileSync(path.join(RUN, 'state.json'), 'utf8').toLowerCase().includes(s.toLowerCase())));
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'deploy', '--live']);
  check('deploy: a second time is refused', r.code === 1 && /already done/.test(r.text), r.text);

  // --- the account check ---
  h.A.ecdsaOwner = agent.signer.address;
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'fund-usdc', '--live']);
  check('account: owned on chain by someone else is refused', r.code === 1 && /is owned by .* not by the run's owner/.test(r.text), r.text);
  h.A.ecdsaOwner = owner.signer.address;
  const saved = fs.readFileSync(path.join(RUN, 'state.json'), 'utf8');
  st = live.loadState(RUN);
  st.account = lib.mandateAccountAddress(owner.signer.address, 5n);
  live.saveState(RUN, st);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'fund-usdc', '--live']);
  check('account: a run folder naming another account is refused', r.code === 1 && /but the owner .* gives/.test(r.text), r.text);
  fs.writeFileSync(path.join(RUN, 'state.json'), saved, { mode: 0o600 });

  // --- fund-usdc and fund-eth, quickly ---
  for (const name of ['fund-usdc', 'fund-eth']) {
    h.A.onSend = (raw2) => {
      const hh = lib.keccakHex(raw2);
      const rc = receipt(hh, owner.signer.address.toLowerCase(), '0x00', 1n, 50000n, 5002n);
      h.A.receipts.set(hh, rc);
      h.B.receipts.set(hh, rc);
    };
    h.A.nonces.set(owner.signer.address.toLowerCase(), (h.A.nonces.get(owner.signer.address.toLowerCase()) ?? 0n) + 1n);
    r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', name, '--live']);
    check(`${name}: done`, r.code === 0, r.text);
  }

  // --- sign ---
  const terms = story.mandateTerms(h.A.time, story.NUMBERS, lib.ADDRESSES.payee);
  const unsigned = lib.buildMandate({ account, agent: agent.signer.address, salt: story.NUMBERS.salt, terms });
  const hash = lib.delegationHash(unsigned);
  const answer = (to, data) => {
    if (data.startsWith(lib.selectorOf(lib.SIGNATURES.getDelegationHash))) return hash;
    if (data.startsWith(lib.selectorOf(lib.SIGNATURES.isValidSignature))) return lib.ERC1271_MAGIC + '0'.repeat(56);
    return undefined;
  };
  h.B.callAnswer = (to, data) => (data.startsWith(lib.selectorOf(lib.SIGNATURES.getDelegationHash)) ? '0x' + lib.word(1n) : answer(to, data));
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'sign', '--live']);
  check('sign: a node that computes another delegation hash stops the signing', r.code === 1 && /differs from the DelegationManager's/.test(r.text) && !live.loadState(RUN).mandate, r.text);
  h.A.callAnswer = answer;
  h.B.callAnswer = answer;
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'sign']);
  check('sign: without --live nothing is signed', r.code === 0 && !live.loadState(RUN).mandate && /Nothing was signed/.test(r.text), r.text);
  // The account itself is asked whether it accepts the signature, on both nodes, before anything is recorded.
  const notAccepted = (to, data) => (data.startsWith(lib.selectorOf(lib.SIGNATURES.isValidSignature)) ? '0xffffffff' + '0'.repeat(56) : answer(to, data));
  for (const [where, a, b] of [['node A', notAccepted, answer], ['node B', answer, notAccepted]]) {
    h.A.callAnswer = a;
    h.B.callAnswer = b;
    r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'sign', '--live']);
    st = live.loadState(RUN);
    check(`sign: an account that does not accept the signature on ${where} stops the recording`, r.code === 1 && /does not accept the signature/.test(r.text) && !st.mandate && !st.steps.sign?.done, r.text);
  }
  h.A.callAnswer = answer;
  h.B.callAnswer = answer;
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'sign', '--live']);
  st = live.loadState(RUN);
  check('sign: signed and recorded', r.code === 0 && st.mandate && st.mandate.terms.start === h.A.time && lib.delegationHash(st.mandate) === hash, r.text);
  check('sign: the recorded signature is the account\'s envelope', st.mandate.signature.startsWith('0x01' + lib.ADDRESSES.ecdsaValidator.slice(2).toLowerCase()));
  // A copy of the run as it stands after signing, for the wrong-reason case below.
  const RUN3 = path.join(TMP, 'run3');
  fs.mkdirSync(RUN3, { mode: 0o700 });
  live.saveState(RUN3, st);
  // Three more copies, for the gas-limit cases below.
  const GAS_RUNS = ['run-gas-a', 'run-gas-b', 'run-gas-c'].map((name) => path.join(TMP, name));
  for (const dir of GAS_RUNS) {
    fs.mkdirSync(dir, { mode: 0o700 });
    live.saveState(dir, st);
  }

  // --- a refusal step sent for real: refuse-not-installed ---
  const refusalGas = 200_000n;
  h.A.simulate = (c, b, base) => {
    if (b.blockOverrides.number) return { status: '0x0', gasUsed: lib.toQuantity(refusalGas - 5n), returnData: lib.selectorOf('InvalidExecutor()') };
    return { status: '0x0', gasUsed: lib.toQuantity(refusalGas), returnData: lib.selectorOf('InvalidExecutor()') };
  };
  h.B.simulate = h.A.simulate;
  h.A.balances.set(agent.signer.address.toLowerCase(), 10n ** 17n);
  let refusalRaw = null;
  h.A.onSend = (raw2) => {
    refusalRaw = raw2;
    const hh = lib.keccakHex(raw2);
    const rc = receipt(hh, agent.signer.address.toLowerCase(), lib.ADDRESSES.delegationManager.toLowerCase(), 0n, refusalGas - 5n, 5003n);
    h.A.receipts.set(hh, rc);
    h.B.receipts.set(hh, rc);
  };
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'refuse-not-installed', '--live']);
  check('keys: an agent step with only the owner\'s key is refused', r.code === 1 && /name the agent's key file/.test(r.text), r.text);
  const estimatesBefore = h.A.calls.filter((m) => m === 'eth_estimateGas').length;
  r = await h.run(['--run-dir', RUN, '--agent-key', agent.file, '--step', 'refuse-not-installed', '--live']);
  const estimatesAfter = h.A.calls.filter((m) => m === 'eth_estimateGas').length;
  check('refusal: sent, included, reverted as expected', r.code === 0 && /as expected: refused: InvalidExecutor\(\)/.test(r.text), r.text);
  check('refusal: explicit gas limit, 1.5 x the simulated use and a quarter on top, tested with each', /gas limit 375000 \(the step simulates as expected with exactly this limit on both nodes\) \(explicit/.test(r.text), r.text.match(/gas limit[^;]*/)?.[0]);
  check('refusal: no estimate was asked for it', estimatesAfter === estimatesBefore);
  check('refusal: the replay names the reason', /replayed on the state before block 5003: refused: InvalidExecutor\(\)/.test(r.text), r.text);
  // The signed transaction itself: the agent's, to the DelegationManager, with that gas limit.
  {
    const bytes = Buffer.from(refusalRaw.slice(4), 'hex');
    check('refusal: the raw transaction names the DelegationManager', bytes.toString('hex').includes(lib.ADDRESSES.delegationManager.slice(2).toLowerCase()));
    check('refusal: the raw transaction carries the 375000 gas limit', bytes.toString('hex').includes('8305' + 'b8d8'));
  }

  // A refusal for another reason than the story's is not "as expected": the receipt says reverted, as the
  // step expects, and the simulation before sending names the expected reason, but the replay on the state
  // before the block names a different one. The run halts (in the copy; the main run goes on below).
  {
    const simulateBefore = h.A.simulate;
    h.A.simulate = (c, b) =>
      b.blockOverrides.number
        ? { status: '0x0', gasUsed: lib.toQuantity(refusalGas - 5n), returnData: errorData('ERC20PeriodTransferEnforcer:transfer-amount-exceeded') }
        : { status: '0x0', gasUsed: lib.toQuantity(refusalGas), returnData: lib.selectorOf('InvalidExecutor()') };
    h.B.simulate = h.A.simulate;
    r = await h.run(['--run-dir', RUN3, '--agent-key', agent.file, '--step', 'refuse-not-installed', '--live']);
    const st3 = live.loadState(RUN3);
    check(
      'halt: a refusal for another reason than the expected one is not as expected, whatever the receipt\'s status',
      r.code === 1 && /NOT AS EXPECTED/.test(r.text) && /transfer-amount-exceeded/.test(r.text) && !!st3.halted && st3.steps['refuse-not-installed']?.asExpected === false,
      r.text,
    );
    check('halt: the main run is untouched by the copy', !live.loadState(RUN).halted && live.loadState(RUN).steps['refuse-not-installed']?.asExpected === true);
    h.A.simulate = simulateBefore;
    h.B.simulate = simulateBefore;
  }

  // A refusal that needs more gas than it uses (the live pass of 2026-12-26: 203,216 used with room, out of
  // gas with a limit of 304,824). The stand-in nodes answer the step's own reason only from a limit of
  // 700,000 on, and "out of gas" below it. The limit is raised by half until the step shows, then a quarter.
  {
    const simulateBefore = h.A.simulate;
    const outOfGas = (c) => ({ status: '0x0', gasUsed: lib.toQuantity(BigInt(c.gas) - 3_000n), returnData: '0x' });
    const ownReason = { status: '0x0', gasUsed: lib.toQuantity(refusalGas), returnData: lib.selectorOf('InvalidExecutor()') };
    const sentBefore = () => h.A.sent.length;

    let replayGas = null;
    h.A.simulate = (c, b) => {
      if (b.blockOverrides.number) replayGas = BigInt(c.gas);
      return BigInt(c.gas) >= 700_000n ? ownReason : outOfGas(c);
    };
    h.B.simulate = h.A.simulate;
    let rawA = null;
    h.A.onSend = (raw2) => {
      rawA = raw2;
      const rc = receipt(lib.keccakHex(raw2), agent.signer.address.toLowerCase(), lib.ADDRESSES.delegationManager.toLowerCase(), 0n, refusalGas, 5003n);
      h.A.receipts.set(lib.keccakHex(raw2), rc);
      h.B.receipts.set(lib.keccakHex(raw2), rc);
    };
    r = await h.run(['--run-dir', GAS_RUNS[0], '--agent-key', agent.file, '--step', 'refuse-not-installed', '--live']);
    check('gas: a limit too low for the refusal to show is raised by half until it shows', /gas limit of 300000 node A simulates "reverted without data"/.test(r.text) && /trying 450000/.test(r.text) && /trying 675000/.test(r.text) && /trying 1012500/.test(r.text) && !/trying 1518750/.test(r.text), r.text);
    check('gas: the refusal is sent with a quarter on top of the first limit that showed it', r.code === 0 && /gas limit 1265625 \(the step simulates as expected with exactly this limit on both nodes\)/.test(r.text) && /as expected: refused: InvalidExecutor\(\)/.test(r.text), r.text);
    check('gas: the raw transaction carries that limit', !!rawA && Buffer.from(rawA.slice(4), 'hex').toString('hex').includes('8313' + '4fd9'));
    check('gas: the replay after inclusion is given the transaction\'s own gas limit', replayGas === 1_265_625n, String(replayGas));
    check('gas: the recorded step holds that limit and is as expected', live.loadState(GAS_RUNS[0]).steps['refuse-not-installed']?.asExpected === true && /replayed on the state before block 5003: refused: InvalidExecutor\(\)/.test(r.text), r.text);

    // Node B alone runs short: the limit is raised for it as well.
    h.B.simulate = (c) => (BigInt(c.gas) >= 1_100_000n ? ownReason : outOfGas(c));
    let before = sentBefore();
    r = await h.run(['--run-dir', GAS_RUNS[1], '--agent-key', agent.file, '--step', 'refuse-not-installed']);
    check('gas: a limit that only node B finds too low is raised too', r.code === 0 && /gas limit of 1012500 node B simulates "reverted without data"/.test(r.text) && /gas limit 1898437 /.test(r.text) && h.A.sent.length === before, r.text);

    // No limit up to the ceiling shows the refusal: nothing is sent.
    h.A.simulate = (c) => (BigInt(c.gas) >= 5_000_000n ? ownReason : outOfGas(c));
    h.B.simulate = h.A.simulate;
    before = sentBefore();
    r = await h.run(['--run-dir', GAS_RUNS[1], '--agent-key', agent.file, '--step', 'refuse-not-installed', '--live']);
    check('gas: when no limit up to the ceiling shows the refusal, nothing is signed or sent', r.code === 1 && /above the ceiling of 3000000; nothing was sent/.test(r.text) && h.A.sent.length === before && !live.loadState(GAS_RUNS[1]).steps['refuse-not-installed'], r.text);

    // The limit with the quarter on top is tested as well: a call that shows its reason at one limit and not at the wider one is not sent.
    // (With room to spare, 8,000,000, the stand-in shows the reason, as the first simulation of a step asks.)
    h.A.simulate = (c) => ((BigInt(c.gas) >= 700_000n && BigInt(c.gas) < 1_100_000n) || BigInt(c.gas) >= 8_000_000n ? ownReason : outOfGas(c));
    h.B.simulate = h.A.simulate;
    before = sentBefore();
    r = await h.run(['--run-dir', GAS_RUNS[2], '--agent-key', agent.file, '--step', 'refuse-not-installed', '--live']);
    check('gas: the wider limit is tested too, and a step that fails with it is not sent', r.code === 1 && /with a gas limit of 1265625 node A simulates "reverted without data", although 1012500 gave what the step expects; nothing was sent/.test(r.text) && h.A.sent.length === before, r.text);

    h.A.simulate = simulateBefore;
    h.B.simulate = simulateBefore;
  }

  // --- install: lost receipt, then resumption without a new signature ---
  h.A.simulate = () => ({ status: '0x1', gasUsed: '0x24ed3', returnData: '0x' });
  h.B.simulate = h.A.simulate;
  h.A.nonces.set(owner.signer.address.toLowerCase(), 3n);
  h.A.onSend = () => {};
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'install', '--live']);
  check('lost receipt: exit 3, outcome unknown', r.code === 3 && /OUTCOME UNKNOWN/.test(r.text), r.text);
  st = live.loadState(RUN);
  const pendingHash = st.steps.install.pending.hash;
  check('lost receipt: the signed transaction is recorded', !!pendingHash && st.steps.install.pending.raw.startsWith('0x02'));
  check('lost receipt: handed over twice (sent, then once more), the same bytes', h.A.sent.length >= 2 && h.A.sent.slice(-2).every((x) => x === st.steps.install.pending.raw));
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'install']);
  check('lost receipt: without --live it only says so', r.code === 0 && /outcome is not recorded yet/.test(r.text), r.text);
  const sentBefore = h.A.sent.length;
  h.A.onSend = (raw2) => {
    const rc = receipt(lib.keccakHex(raw2), owner.signer.address.toLowerCase(), account.toLowerCase(), 1n, 151251n, 5004n);
    h.A.receipts.set(lib.keccakHex(raw2), rc);
    h.B.receipts.set(lib.keccakHex(raw2), { ...rc, gasUsed: lib.toQuantity(151252n) });
  };
  h.A.receipts.delete(pendingHash);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'install', '--live']);
  st = live.loadState(RUN);
  check('resume: the same transaction is found, no new one is signed', r.code === 0 && st.steps.install.hash === pendingHash && h.A.sent.slice(sentBefore).every((x) => x === st.steps.install.pending?.raw || lib.keccakHex(x) === pendingHash), r.text);
  check('two nodes: a different receipt on node B is reported and recorded', /DIFFERS in gasUsed/.test(r.text) && st.steps.install.nodesAgree === false, r.text);

  // --- windows ---
  h.A.simulate = () => ({ status: '0x1', gasUsed: '0x3e8', returnData: '0x' });
  h.B.simulate = h.A.simulate;
  st = live.loadState(RUN);
  const S = st.mandate.terms.start;
  h.A.time = S + story.NUMBERS.periodSeconds - 60n;
  r = await h.run(['--run-dir', RUN, '--agent-key', agent.file, '--step', 'pay-1', '--live']);
  check('window: a period-1 step too close to the period\'s end is refused', r.code === 1 && /has passed/.test(r.text) && /If a window is missed/.test(r.text), r.text);
  h.A.time = S + 30n;
  // An outcome not as expected after inclusion halts the run: pay-1 simulates ok but the receipt says reverted.
  h.A.nonces.set(agent.signer.address.toLowerCase(), 1n);
  h.A.simulate = (c, b) => (b.blockOverrides.number ? { status: '0x0', gasUsed: '0x3e8', returnData: errorData('ERC20PeriodTransferEnforcer:transfer-amount-exceeded') } : { status: '0x1', gasUsed: '0x3e8', returnData: '0x' });
  h.B.simulate = h.A.simulate;
  h.A.onSend = (raw2) => {
    const rc = receipt(lib.keccakHex(raw2), agent.signer.address.toLowerCase(), lib.ADDRESSES.delegationManager.toLowerCase(), 0n, 1000n, 5005n);
    h.A.receipts.set(lib.keccakHex(raw2), rc);
    h.B.receipts.set(lib.keccakHex(raw2), rc);
  };
  r = await h.run(['--run-dir', RUN, '--agent-key', agent.file, '--step', 'pay-1', '--live']);
  check('halt: an included outcome not as expected halts the run', r.code === 1 && /NOT AS EXPECTED/.test(r.text) && live.loadState(RUN).halted, r.text);
  r = await h.run(['--run-dir', RUN, '--agent-key', agent.file, '--step', 'pay-2', '--live']);
  check('halt: a halted run refuses every further step', r.code === 1 && /the run is halted/.test(r.text), r.text);
  r = await h.run(['--run-dir', RUN, '--report']);
  check('report: lists the steps and the halt', r.code === 0 && /HALTED/.test(r.text) && /refuse-not-installed: 0x/.test(r.text), r.text);

  // A period-2 step asked for too early (a fresh state copy, not halted, with pay-1 to pay-3 marked done).
  st = live.loadState(RUN);
  st.halted = null;
  for (const n of ['pay-1', 'pay-2', 'refuse-period', 'pay-3']) st.steps[n] = { done: true, hash: '0x' + lib.word(1n), receiptA: { blockNumber: 1n, status: 1n }, replay: { outcome: 'ok' }, feeWei: 0n, nodesAgree: true, asExpected: true };
  const RUN2 = path.join(TMP, 'run2');
  fs.mkdirSync(RUN2, { mode: 0o700 });
  live.saveState(RUN2, st);
  h.A.time = S + 100n;
  r = await h.run(['--run-dir', RUN2, '--agent-key', agent.file, '--step', 'pay-4', '--live']);
  check('window: a period-2 step before the second period is told to wait', r.code === 1 && /may run only from block time/.test(r.text), r.text);

  // --abandon: the owner takes back what the account holds, out of order, from the halted run.
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'pay-2', '--abandon', '--live']);
  check('abandon: given only with --step withdraw', r.code === 1 && /--abandon is given only with --step withdraw/.test(r.text), r.text);
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'withdraw', '--live']);
  check('abandon: without it, a halted run refuses the withdraw too', r.code === 1 && /the run is halted/.test(r.text), r.text);
  const balanceSel = lib.selectorOf(lib.SIGNATURES.balanceOf);
  h.A.callAnswer = (to, data) => (lib.sameAddress(to, lib.ADDRESSES.usdc) && data.startsWith(balanceSel) && data.toLowerCase().endsWith(account.slice(2).toLowerCase()) ? '0x' + lib.word(300_000n) : answer(to, data));
  h.A.balances.set(account.toLowerCase(), story.NUMBERS.mandateEth);
  h.A.simulate = () => ({ status: '0x1', gasUsed: '0x2aa17', returnData: '0x' });
  h.B.simulate = h.A.simulate;
  h.A.nonces.set(owner.signer.address.toLowerCase(), 4n);
  let withdrawRaw = null;
  h.A.onSend = (raw2) => {
    withdrawRaw = raw2;
    const rc = receipt(lib.keccakHex(raw2), owner.signer.address.toLowerCase(), account.toLowerCase(), 1n, 174615n, 5006n);
    h.A.receipts.set(lib.keccakHex(raw2), rc);
    h.B.receipts.set(lib.keccakHex(raw2), rc);
  };
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'withdraw', '--abandon', '--live']);
  st = live.loadState(RUN);
  check('abandon: no next step is named after it', /The run is abandoned: no further step is accepted\./.test(r.text) && !/Next step:/.test(r.text), r.text);
  check('abandon: the withdraw is sent from the halted run and recorded', r.code === 0 && st.steps.withdraw?.done && st.abandoned === true && /then abandoned/.test(st.halted), r.text);
  check('abandon: the withdraw goes to the mandate account and returns 0.30 test USDC to the owner', !!withdrawRaw && withdrawRaw.toLowerCase().includes(account.slice(2).toLowerCase()) && withdrawRaw.toLowerCase().includes(lib.transferCalldata(owner.signer.address, 300_000n).slice(2).toLowerCase()));
  r = await h.run(['--run-dir', RUN, '--owner-key', owner.file, '--step', 'final-uninstall', '--live']);
  check('abandon: an abandoned run refuses every further step', r.code === 1 && /abandoned/.test(r.text), r.text);
}

// ---------------------------------------------------------------------------
// The transport's allow-list
// ---------------------------------------------------------------------------
{
  let fetched = 0;
  const fetchFn = async () => {
    fetched += 1;
    return { status: 200, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' }) };
  };
  const t = lib.httpTransport('https://node.invalid', { fetchFn });
  let msg = '';
  try {
    await t('eth_sendRawTransaction', ['0x02']);
  } catch (e) {
    msg = e.message;
  }
  check('transport: sending refused without allowSend, before any request', /method not allowed/.test(msg) && fetched === 0);
  msg = '';
  try {
    await t('eth_sendUserOperation', []);
  } catch (e) {
    msg = e.message;
  }
  check('transport: a bundler method is refused', /method not allowed/.test(msg) && fetched === 0);
  const ts = lib.httpTransport('https://node.invalid', { fetchFn, allowSend: true });
  await ts('eth_sendRawTransaction', ['0x02']);
  check('transport: sending passes only with allowSend', fetched === 1);
  msg = '';
  try {
    lib.httpTransport('http://node.invalid');
  } catch (e) {
    msg = e.message;
  }
  check('transport: plain http to a remote host is refused', /not reached over https/.test(msg));
  msg = '';
  try {
    lib.httpTransport('https://user:pw@node.invalid');
  } catch (e) {
    msg = e.message;
  }
  check('transport: a URL with user information is refused', /user information/.test(msg) && !msg.includes('pw'));
  check('transport: the read list has no sending or bundler method', !lib.READ_METHODS.some((m) => /send|UserOperation/i.test(m)));
}

// ---------------------------------------------------------------------------
// 6. Slice p34-7a: recovery from the logs, the restored wallet's story, the race
// ---------------------------------------------------------------------------

/** A DelegationManager log of `kind` for the delegation `d`, as a node answers it to eth_getLogs. */
const mkLog = (kind, d, { block, index = 0, tx = 1, redeemer = null, blockHash = null } = {}) => ({
  address: lib.ADDRESSES.delegationManager,
  topics: kind === 'redeemed'
    ? [rec.EVENT_TOPICS.redeemed, rec.addressTopic(d.delegator), rec.addressTopic(redeemer ?? d.delegate)]
    : [rec.EVENT_TOPICS[kind], lib.delegationHash(d), rec.addressTopic(d.delegator), rec.addressTopic(d.delegate)],
  data: lib.encodeDelegation(d),
  blockNumber: lib.toQuantity(BigInt(block)),
  logIndex: lib.toQuantity(BigInt(index)),
  transactionHash: '0x' + lib.word(BigInt(tx)),
  blockHash: blockHash ?? '0x' + lib.word(BigInt(block)),
  removed: false,
});
const transferLog = (from, to, amount) => ({ address: lib.ADDRESSES.usdc, topics: [rec.TRANSFER_TOPIC, rec.addressTopic(from), rec.addressTopic(to)], data: '0x' + lib.word(amount) });

// --- the event topics, pinned -----------------------------------------------------------------
{
  // keccak256 of each event's signature; the program computes them. These values are the topic[0] of the
  // six logs of the prototype's run 2 that recover-mandate.mjs read on both Ethereum Sepolia nodes on
  // 2026-12-26 (recover-run2-output.txt), and the ERC-20 Transfer topic is the standard one.
  check('topics: RedeemedDelegation', rec.EVENT_TOPICS.redeemed === '0x40dadaa36c6c2e3d7317e24757451ffb2d603d875f0ad5e92c5dd156573b1873', rec.EVENT_TOPICS.redeemed);
  check('topics: DisabledDelegation', rec.EVENT_TOPICS.disabled === '0xea589ba9473ee1fe77d352c7ed919747715a5d22931b972de9b02a907c66d5dd', rec.EVENT_TOPICS.disabled);
  check('topics: EnabledDelegation', rec.EVENT_TOPICS.enabled === '0x3feadce88fc1b49db633a56fd5307ed6ee18734df83bcc4011daa720c9cd95f1', rec.EVENT_TOPICS.enabled);
  check('topics: ERC-20 Transfer', rec.TRANSFER_TOPIC === '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', rec.TRANSFER_TOPIC);
  check('topics: the delegation tuple is the one the disable call encodes', lib.SIGNATURES.disableDelegation.includes(rec.DELEGATION_TUPLE));
  const [f1, f2] = rec.logFilters(RECORDED.account);
  check('filters: redemptions by the account as root delegator; disables and enables by the account as delegator', f1.topics.length === 2 && f1.topics[0] === rec.EVENT_TOPICS.redeemed && f1.topics[1] === rec.addressTopic(RECORDED.account) && f2.topics.length === 3 && f2.topics[1] === null && f2.topics[2] === rec.addressTopic(RECORDED.account) && f2.topics[0].length === 2 && lib.sameAddress(f1.address, lib.ADDRESSES.delegationManager));
  check('read methods: eth_getLogs is allowed, and still no sending method', lib.READ_METHODS.includes('eth_getLogs') && !lib.READ_METHODS.includes(lib.SEND_METHOD));
}

// --- the decoder --------------------------------------------------------------------------------
{
  const data = lib.encodeDelegation(recordedMandate);
  let d = null;
  try {
    d = rec.decodeDelegationData(data);
  } catch (e) {
    check('decoder: decodes the recorded mandate', false, e.message);
  }
  check('decoder: the recorded mandate round-trips field by field', d && d.delegate === recordedMandate.delegate && d.delegator === recordedMandate.delegator && d.authority === recordedMandate.authority && d.salt === recordedMandate.salt && d.signature === recordedMandate.signature && d.caveats.length === 4 && d.caveats.every((c, i) => c.enforcer === recordedMandate.caveats[i].enforcer && c.terms === recordedMandate.caveats[i].terms && c.args === '0x'));
  check('decoder: the hash of the decoded delegation is the DelegationManager\'s recorded answer', d && lib.delegationHash(d) === RECORDED.delegationHashFromContract);
  // Run 2's delegation, rebuilt from the terms the recovery printed: its hash is the one the DelegationManager
  // confirmed on both nodes (shown shortened, as in recover-run2-output.txt; the full hash is printed by the program).
  const run2 = lib.buildMandate({ account: '0x4E6251A547bac3CC3f7183998e00fAAcC61AdBA7', agent: '0x0bE9150C1e3BfDB2094907c1fAE2C48f8D85d6b3', salt: 1n, terms: { ...story.mandateTerms(1798313952n), start: 1798313952n, end: 1798316652n, periodAmount: lib.usdc('0.50'), periodSeconds: 900n, total: lib.usdc('0.80'), payee: lib.ADDRESSES.payee } });
  const h2 = lib.delegationHash(run2);
  check('decoder: run 2\'s delegation, rebuilt from its recovered terms, has the hash recovered from the chain', h2.startsWith('0x63b26402') && h2.endsWith('ba9dc0'), h2);
  check('describe: run 2\'s terms read as 0.50 per 900 s, 0.80 in all, the payee, the end', (() => { const t = rec.describeDelegation(run2, run2.delegator).terms; return t.periodAmount === 500_000n && t.periodSeconds === 900n && t.total === 800_000n && t.payee === lib.ADDRESSES.payee && t.before === 1798316652n && t.start === 1798313952n; })());
  const refused = (what, bad) => {
    let msg = '';
    try {
      rec.decodeDelegationData(bad);
    } catch (e) {
      msg = e instanceof rec.DecodeError ? e.message : `not a DecodeError: ${e.message}`;
    }
    check(`decoder: refuses ${what}`, msg !== '' && !msg.startsWith('not a DecodeError'), msg || 'accepted');
  };
  refused('data cut short', data.slice(0, data.length - 64));
  refused('one byte more at the end', data + '00');
  refused('odd hex', data + '0');
  refused('an offset past the end', '0x' + lib.word(1n << 20n) + data.slice(66));
  // The delegate's word with a bit above its 20 bytes.
  refused('an address word with high bits', '0x' + data.slice(2, 66) + '01' + data.slice(68));
  {
    const n = data.slice(2);
    // The caveat count word: at the tuple's caveats offset (tuple at 0x20; its fourth word holds the offset).
    const tupleAt = Number(BigInt('0x' + n.slice(0, 64)));
    const cavOff = tupleAt + Number(BigInt('0x' + n.slice((tupleAt + 96) * 2, (tupleAt + 128) * 2)));
    const withCount = (c) => '0x' + n.slice(0, cavOff * 2) + lib.word(c) + n.slice(cavOff * 2 + 64);
    refused('more caveats than the limit', withCount(BigInt(rec.MAX_CAVEATS + 1)));
    refused('a caveat count that does not match the data', withCount(3n));
  }
  refused('nothing', '0x');
  // A complete, well-formed encoding with more caveats than the bound: refused by the bound itself.
  const many = (k) => ({ ...recordedMandate, caveats: Array.from({ length: k }, () => ({ enforcer: lib.ADDRESSES.totalEnforcer, terms: '0x01', args: '0x' })) });
  let boundMsg = '';
  try {
    rec.decodeDelegationData(lib.encodeDelegation(many(rec.MAX_CAVEATS + 1)));
  } catch (e) {
    boundMsg = e.message;
  }
  check('decoder: a well-formed delegation with more caveats than the bound is refused by the bound', /claims 65 caveats, more than 64/.test(boundMsg), boundMsg);
  check('decoder: one with exactly the bound decodes', rec.decodeDelegationData(lib.encodeDelegation(many(rec.MAX_CAVEATS))).caveats.length === rec.MAX_CAVEATS);
}

// --- what a delegation's terms say ------------------------------------------------------------------
{
  const base = recordedMandate;
  const desc = rec.describeDelegation(base, RECORDED.account);
  check('describe: the prototype\'s own mandate has nothing unrecognised', desc.flags.length === 0 && desc.lines.length === 4, desc.flags.join('; '));
  check('describe: its terms', desc.terms.periodAmount === story.NUMBERS.periodAmount && desc.terms.total === story.NUMBERS.total && desc.terms.payee === lib.ADDRESSES.payee && desc.terms.before === RECORDED.end && desc.terms.token === lib.ADDRESSES.usdc);
  const flagged = (what, d, pattern) => {
    const f = rec.describeDelegation(d, RECORDED.account).flags;
    check(`describe: flags ${what}`, f.some((x) => pattern.test(x)), f.join('; ') || 'no flag');
  };
  const other = '0x00000000000000000000000000000000000000AA';
  flagged('an unknown enforcer', { ...base, caveats: [...base.caveats, { enforcer: other, terms: '0x1234', args: '0x' }] }, /an enforcer this program does not know/);
  flagged('terms of a wrong length', { ...base, caveats: [{ ...base.caveats[0], terms: base.caveats[0].terms + '00' }, ...base.caveats.slice(1)] }, /terms of 117 bytes/);
  flagged('a missing period limit', { ...base, caveats: base.caveats.slice(1) }, /nothing here limits the amount per period/);
  flagged('a missing total', { ...base, caveats: [base.caveats[0], ...base.caveats.slice(2)] }, /nothing here limits the total/);
  flagged('a missing payee', { ...base, caveats: [...base.caveats.slice(0, 2), base.caveats[3]] }, /nothing here fixes the payee/);
  flagged('a missing end', { ...base, caveats: base.caveats.slice(0, 3) }, /nothing here ends the delegation by time/);
  flagged('a zero end time', { ...base, caveats: [...base.caveats.slice(0, 3), { ...base.caveats[3], terms: lib.timestampTerms(0n, 0n) }] }, /end time is zero/);
  flagged('a non-root authority', { ...base, authority: '0x' + lib.word(5n) }, /not the root/);
  flagged('another delegator', { ...base, delegator: other }, /not the account/);
  flagged('the any-delegate address', { ...base, delegate: lib.ANY_DELEGATE }, /ANY address/);
  flagged('another token', { ...base, caveats: [{ ...base.caveats[0], terms: lib.periodTerms(other, 1n, 2n, 3n) }, ...base.caveats.slice(1)] }, /not the test USDC/);
  flagged('a calldata rule that is not the payee form', { ...base, caveats: [...base.caveats.slice(0, 2), { ...base.caveats[2], terms: '0x' + lib.word(36n) + lib.word(5n) }, base.caveats[3]] }, /not the form "the first argument is this address"/);
  flagged('two caveats of one enforcer', { ...base, caveats: [...base.caveats, base.caveats[1]] }, /2 caveats of ERC20TransferAmountEnforcer/);
  check('describe: args are noted, not flagged', (() => { const r = rec.describeDelegation({ ...base, caveats: [{ ...base.caveats[0], args: '0x01' }, ...base.caveats.slice(1)] }, RECORDED.account); return r.flags.length === 0 && r.notes.some((n) => /args/.test(n)); })());
  check('signature form: the account\'s envelope is named without its bytes', /86 bytes in the account's ERC-1271 form/.test(rec.signatureForm(base.signature)) && !rec.signatureForm(base.signature).includes(base.signature.slice(10, 40)));
  check('signature form: another form is said plainly', /not in the form this prototype signs/.test(rec.signatureForm('0x1234')) && rec.signatureForm('0x') === 'empty');
}

// --- grouping the logs and comparing two nodes' answers ------------------------------------------
{
  const m = recordedMandate;
  const acct = RECORDED.account;
  const logs = [mkLog('disabled', m, { block: 12, index: 1, tx: 3 }), mkLog('redeemed', m, { block: 10, index: 4, tx: 1 }), mkLog('enabled', m, { block: 13, tx: 4 }), mkLog('redeemed', m, { block: 11, tx: 2 })];
  const a = rec.analyseLogs(logs, acct);
  check('analyse: one delegation, its events in chain order, counted', a.problems.length === 0 && a.delegations.length === 1 && a.delegations[0].events.map((e) => e.kind).join() === 'redeemed,redeemed,disabled,enabled' && JSON.stringify(rec.historyCounts(a.delegations[0])) === JSON.stringify({ redeemed: 2, disabled: 1, enabled: 1 }), JSON.stringify(a.problems));
  check('analyse: the redeemer is named', a.delegations[0].events[0].redeemer === m.delegate);
  const m2 = { ...m, salt: 9n };
  check('analyse: two salts are two delegations', rec.analyseLogs([...logs, mkLog('redeemed', m2, { block: 20 })], acct).delegations.length === 2);
  const problemOf = (log) => rec.analyseLogs([log], acct).problems.join('; ');
  check('analyse: a disable whose hash topic is not its delegation\'s is not used', /names the hash/.test(problemOf({ ...mkLog('disabled', m, { block: 5 }), topics: [rec.EVENT_TOPICS.disabled, '0x' + lib.word(7n), rec.addressTopic(m.delegator), rec.addressTopic(m.delegate)] })));
  check('analyse: a redemption naming another root delegator is not used', /root delegator/.test(problemOf({ ...mkLog('redeemed', m, { block: 5 }), topics: [rec.EVENT_TOPICS.redeemed, rec.addressTopic(m.delegate), rec.addressTopic(m.delegate)] })));
  check('analyse: a log that does not decode is named', /could not be decoded/.test(problemOf({ ...mkLog('redeemed', m, { block: 5 }), data: '0x1234' })));
  check('analyse: a removed log is named', /marked removed/.test(problemOf({ ...mkLog('redeemed', m, { block: 5 }), removed: true })));
  check('analyse: a log of another contract or topic is named', /not from the DelegationManager/.test(problemOf({ ...mkLog('redeemed', m, { block: 5 }), address: lib.ADDRESSES.usdc })) && /topic this program does not know/.test(problemOf({ ...mkLog('redeemed', m, { block: 5 }), topics: ['0x' + lib.word(1n)] })));
  check('compare: the same logs in another order are the same', rec.compareLogSets(logs, [...logs].reverse()).same);
  check('compare: a log only one node has', (() => { const c = rec.compareLogSets(logs, logs.slice(1)); return !c.same && c.onlyA.length === 1 && c.onlyB.length === 0; })());
  check('compare: a different block hash is a different log', !rec.compareLogSets(logs, [{ ...logs[0], blockHash: '0x' + lib.word(99n) }, ...logs.slice(1)]).same);
  check('compare: a different log index is a different log', !rec.compareLogSets(logs, [{ ...logs[0], logIndex: '0x9' }, ...logs.slice(1)]).same);
  check('compare: the same key with other data is changed', rec.compareLogSets(logs, [{ ...logs[0], data: lib.encodeDelegation(m2) }, ...logs.slice(1)]).changed.length === 1);
  check('compare: a log answered twice is noticed', rec.compareLogSets(logs, [...logs, logs[0]]).duplicates === true && !rec.compareLogSets(logs, [...logs, logs[0]]).same);
}

// --- the scan: pages, refusals, the request bound ---------------------------------------------------
{
  const m = recordedMandate;
  const acct = RECORDED.account;
  const held = [mkLog('redeemed', m, { block: 1500 }), mkLog('disabled', m, { block: 4200, tx: 2 })];
  const rpcFor = ({ maxRange = Infinity, historyBelow = -1n, flaky = 0, extra = null } = {}) => {
    const asked = [];
    let flakes = flaky;
    const rpc = async (method, [f]) => {
      const from = BigInt(f.fromBlock);
      const to = BigInt(f.toBlock);
      asked.push([from, to]);
      // Below historyBelow the node refuses for its history: always, or (flaky) only the first `flaky` times.
      if (from < historyBelow && (flaky === 0 || flakes > 0)) {
        flakes -= 1;
        throw new Error('pruned history unavailable');
      }
      if (to - from + 1n > maxRange) throw new Error(`query exceeds max block range ${maxRange}`);
      const out = held.filter((l) => rec.matchesFilter(l, f) && BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to);
      return extra ? [...out, ...extra(from, to, f)] : out;
    };
    return { rpc, asked };
  };
  let s = rpcFor();
  let r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n);
  check('scan: complete, both logs, two filters per page of 2000 blocks', r.complete && r.logs.length === 2 && r.requests === 6 && s.asked[0][1] - s.asked[0][0] === 1999n, JSON.stringify({ c: r.complete, n: r.logs.length, q: r.requests }));
  s = rpcFor({ maxRange: 500n });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n);
  check('scan: a refused range is halved until the node accepts it, and the scan completes', r.complete && r.logs.length === 2 && s.asked.every(([f, t]) => t - f + 1n <= 2000n) && r.notes.some((n) => /refused .*trying 1000 blocks at a time/.test(n)) && r.notes.some((n) => /trying 500 blocks/.test(n)), r.notes.join(' | '));
  check('scan: every block of the range was asked for once it was accepted', (() => { const ok = s.asked.filter(([f, t]) => t - f + 1n <= 500n); let next = 1000n; for (const [f, t] of ok.filter((_, i) => i % 2 === 0)) { if (f !== next) return false; next = t + 1n; } return next === 5001n; })());
  s = rpcFor({ maxRange: 0n });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 1100n);
  check('scan: a node that refuses even one block stops the scan as incomplete', !r.complete && /refused even the single block 1000/.test(r.why), r.why);
  s = rpcFor({ historyBelow: 3000n });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n);
  check('scan: history the node does not hold stops the scan as incomplete, after asking again', !r.complete && /does not serve the logs of blocks 1000 to 2999 \(asked 7 times\)/.test(r.why) && r.scannedTo === 999n && r.logs.length === 0, r.why);
  s = rpcFor({ historyBelow: 3000n, flaky: 2 });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n);
  check('scan: a history refusal that goes away when asked again is not taken as the answer', r.complete && r.logs.length === 2, r.why);
  s = rpcFor({ maxRange: 1n });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n, { maxRequests: 30 });
  check('scan: the number of requests is bounded, and a scan cut short by it is incomplete', !r.complete && r.requests === 30 && /limit of 30 requests/.test(r.why), r.why);
  s = rpcFor({ extra: (from, to) => (from === 1000n ? [mkLog('redeemed', m, { block: 999 })] : []) });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n);
  check('scan: a log outside the blocks asked for stops the scan: the node is not trusted', !r.complete && /outside the blocks/.test(r.why), r.why);
  s = rpcFor({ extra: (from, to) => (from === 1000n ? [{ ...mkLog('redeemed', m, { block: 1001 }), topics: [rec.EVENT_TOPICS.redeemed, rec.addressTopic(lib.ADDRESSES.payee), rec.addressTopic(m.delegate)] }] : []) });
  r = await rec.scanLogs(s.rpc, acct, 1000n, 5000n);
  check('scan: a log the filter does not match stops the scan', !r.complete && /filter does not match/.test(r.why), r.why);
}

// --- the deployment block -----------------------------------------------------------------------------
{
  const acct = RECORDED.account;
  const codeFrom = (d, { refuseBelow = -1n } = {}) => async (method, [a, tag]) => {
    const n = BigInt(tag);
    if (n < refuseBelow) throw new Error('state not available: historical state is gone');
    return n >= d ? '0x6000' : '0x';
  };
  let r = await rec.findDeploymentBlock(codeFrom(4321n), codeFrom(4321n), acct, 5000n);
  check('deployment: found by the search and confirmed on both nodes', r.block === 4321n, JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  r = await rec.findDeploymentBlock(codeFrom(0n), codeFrom(0n), acct, 5000n);
  check('deployment: code from block 0', r.block === 0n);
  r = await rec.findDeploymentBlock(codeFrom(9999n), codeFrom(9999n), acct, 5000n);
  check('deployment: no code at the top on either node', r.notDeployed === true);
  r = await rec.findDeploymentBlock(codeFrom(4321n), codeFrom(4322n), acct, 5000n);
  check('deployment: two nodes that place it in different blocks differ', typeof r.differs === 'string', JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  r = await rec.findDeploymentBlock(codeFrom(4321n), codeFrom(4320n), acct, 5000n);
  check('deployment: a node with the code one block earlier than the block found differs', /node B says it has code in block 4320/.test(r.differs ?? ''), JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  r = await rec.findDeploymentBlock(codeFrom(4321n), codeFrom(9999n), acct, 5000n);
  check('deployment: two nodes that differ at the top differ', /node A says the account has code and node B says it has no code/.test(r.differs ?? ''));
  r = await rec.findDeploymentBlock(codeFrom(4321n, { refuseBelow: 4900n }), codeFrom(4321n), acct, 5000n);
  check('deployment: a node that does not serve old code is named and --from-block asked for', /node A does not serve the account's code at block 43\d\d \(asked 7 times\).*give --from-block/.test(r.unknown ?? ''), r.unknown ?? JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  r = await rec.findDeploymentBlock(codeFrom(4321n), codeFrom(4321n), acct, 5000n, { maxRequests: 5 });
  check('deployment: the number of requests is bounded', /limit of 5 eth_getCode requests/.test(r.unknown ?? ''), r.unknown);
}

// --- recover-mandate.mjs against two stand-in nodes ---------------------------------------------------
const recoverNodes = (mandate, account, { deployedAt = 4900n, logs = null, over = {} } = {}) => {
  const theLogs = logs ?? [mkLog('redeemed', mandate, { block: 4950, index: 2, tx: 11 }), mkLog('disabled', mandate, { block: 4960, tx: 12 }), mkLog('enabled', mandate, { block: 4961, tx: 13 })];
  const hash = lib.delegationHash(mandate);
  const common = (n) => ({
    codeAt: (a, tag) => (lib.sameAddress(a, account) && (tag === 'latest' || BigInt(tag) >= deployedAt) ? '0x6000' : '0x'),
    logs: theLogs,
    callAnswer: (to, data) => {
      if (data === lib.getDelegationHashCalldata(mandate)) return hash;
      if (data === lib.isExecutorInstalledCalldata()) return '0x' + lib.word(1n);
      return undefined;
    },
    ecdsaOwner: n,
  });
  const A = makeNode('node-a.invalid', { ...common(owner.signer.address), ...(over.a ?? {}) });
  const B = makeNode('node-b.invalid', { ...common(owner.signer.address), ...(over.b ?? {}) });
  return { A, B, hash };
};
const runRecover = async (nodes, args) => {
  const lines = [];
  const built = [];
  const code = await rec.main([...args, '--node-a', NODE_A_URL, '--node-b', NODE_B_URL], {
    out: (l) => { lines.push(l); allOutput.push(l); },
    transportFor: (url, opts) => { built.push(opts.allowSend); return url === NODE_A_URL ? nodes.A.transport(opts.allowSend) : nodes.B.transport(opts.allowSend); },
  });
  return { code, text: lines.join('\n'), built };
};
{
  const m = recordedMandate;
  const acct = RECORDED.account;
  let n = recoverNodes(m, acct);
  let r = await runRecover(n, ['--account', acct]);
  check('recover: complete and agreeing, exit 0', r.code === 0 && /RESULT: the scan is complete and the two nodes agree/.test(r.text), r.text);
  check('recover: scanned from the deployment block found', /Scanned from block 4900, the first with the account's code on both nodes/.test(r.text));
  check('recover: the hash, confirmed by getDelegationHash on both nodes', r.text.includes(`hash ${n.hash}`) && /getDelegationHash gives the same hash: node A yes, node B yes/.test(r.text));
  check('recover: the history', /redeemed 1 time\(s\), disabled 1 time\(s\), enabled 1 time\(s\)/.test(r.text) && /redeemed by 0x/.test(r.text));
  check('recover: the terms and "nothing" unrecognised', /at most 0\.5 test USDC per 900 s/.test(r.text) && /at most 0\.8 test USDC in all/.test(r.text) && /not recognised: nothing/.test(r.text), r.text);
  // The stand-ins answer one word to every read; the period read returns five, so the short answer is shown as not decodable, not taken.
  check('recover: a read answered with the wrong length is shown as not decodable, and nothing stops', /period: not decodable/.test(r.text) && /available in the present period: not decodable/.test(r.text));
  check('recover: says what it cannot show, in the brief\'s words', /a mandate that was signed and never redeemed, disabled or enabled leaves no trace on the chain/.test(r.text) && r.text.includes(rec.CANNOT_KNOW));
  check('recover: never prints the signature', !r.text.toLowerCase().includes(m.signature.slice(46, 110).toLowerCase()));
  check('recover: keyless, no transport may send, nothing sent', r.built.every((x) => x === false) && n.A.refusedSends === 0 && !n.A.calls.includes('eth_sendRawTransaction'));
  check('recover: asked both nodes for the logs', n.A.calls.includes('eth_getLogs') && n.B.calls.includes('eth_getLogs'));

  // The two nodes answer different logs: one lacks the enable, or has it at another log index.
  for (const [what, bLogs] of [
    ['a log only one node has', [mkLog('redeemed', m, { block: 4950, index: 2, tx: 11 }), mkLog('disabled', m, { block: 4960, tx: 12 })]],
    ['another log index', [mkLog('redeemed', m, { block: 4950, index: 3, tx: 11 }), mkLog('disabled', m, { block: 4960, tx: 12 }), mkLog('enabled', m, { block: 4961, tx: 13 })]],
    ['another block hash', [mkLog('redeemed', m, { block: 4950, index: 2, tx: 11, blockHash: '0x' + lib.word(77n) }), mkLog('disabled', m, { block: 4960, tx: 12 }), mkLog('enabled', m, { block: 4961, tx: 13 })]],
    ['another transaction hash', [mkLog('redeemed', m, { block: 4950, index: 2, tx: 99 }), mkLog('disabled', m, { block: 4960, tx: 12 }), mkLog('enabled', m, { block: 4961, tx: 13 })]],
  ]) {
    n = recoverNodes(m, acct, { over: { b: { logs: bLogs } } });
    r = await runRecover(n, ['--account', acct]);
    check(`recover: logs that differ between the nodes (${what}) exit 1`, r.code === 1 && /THE NODES DIFFER: the two nodes answered different logs/.test(r.text) && /nothing here is to be relied on/.test(r.text), r.text);
  }
  // A node that refuses wide ranges: halved, and still complete.
  n = recoverNodes(m, acct, { over: { b: { getLogs: (f) => { if (BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n > 20n) throw new Error('query returned more than 10000 results; try a smaller range'); return n.A.logs.filter((l) => rec.matchesFilter(l, f) && BigInt(l.blockNumber) >= BigInt(f.fromBlock) && BigInt(l.blockNumber) <= BigInt(f.toBlock)); } } } });
  r = await runRecover(n, ['--account', acct]);
  check('recover: a node that refuses a range is asked for smaller ones, and the scan is complete', r.code === 0 && /node B: every block answered; 3 log\(s\); \d+ request\(s\); blocks 4900 to 5000 refused/.test(r.text), r.text);
  // A node that no longer holds the history of the logs: incomplete, exit 3.
  n = recoverNodes(m, acct, { over: { a: { getLogs: () => { throw new Error('pruned history unavailable'); } } } });
  r = await runRecover(n, ['--account', acct]);
  check('recover: a scan that cannot be completed is said to be incomplete, exit 3', r.code === 3 && /node A: INCOMPLETE/.test(r.text) && /BUT THE SCAN IS NOT COMPLETE/.test(r.text) && !/RESULT: the scan is complete/.test(r.text), r.text);
  // The hash computed here is not what one node's DelegationManager answers.
  n = recoverNodes(m, acct, { over: { b: { callAnswer: (to, data) => (data === lib.getDelegationHashCalldata(m) ? '0x' + lib.word(5n) : data === lib.isExecutorInstalledCalldata() ? '0x' + lib.word(1n) : undefined) } } });
  r = await runRecover(n, ['--account', acct]);
  check('recover: a recovered hash the DelegationManager does not confirm on a node exits 1', r.code === 1 && /node A yes, node B no/.test(r.text) && /is not what getDelegationHash answers/.test(r.text), r.text);
  // A state read that differs.
  n = recoverNodes(m, acct, { over: { b: { callAnswer: (to, data) => (data === lib.getDelegationHashCalldata(m) ? lib.delegationHash(m) : data === lib.disabledCalldata(lib.delegationHash(m)) ? '0x' + lib.word(1n) : data === lib.isExecutorInstalledCalldata() ? '0x' + lib.word(1n) : undefined) } } });
  r = await runRecover(n, ['--account', acct]);
  check('recover: a state read that differs between the nodes exits 1 and shows both answers', r.code === 1 && /answer differently about the delegation .*disabled \(node A 0x0+; node B 0x0+1\)/.test(r.text), r.text);
  // Different blocks at the top.
  n = recoverNodes(m, acct, { over: { b: { blockHash: (x) => '0x' + lib.word(x + 1n) } } });
  r = await runRecover(n, ['--account', acct]);
  check('recover: different blocks at the height read exit 1', r.code === 1 && /different blocks at height 5000/.test(r.text), r.text);
  // Never deployed.
  n = recoverNodes(m, acct, { deployedAt: 99_999n });
  r = await runRecover(n, ['--account', acct]);
  check('recover: an account with no code says so, exit 0', r.code === 0 && /it was never deployed/.test(r.text) && r.text.includes(rec.CANNOT_KNOW), r.text);
  // A node that does not serve old code: --from-block is asked for, exit 3.
  n = recoverNodes(m, acct, { over: { a: { codeAt: (a, tag) => { if (tag !== 'latest' && BigInt(tag) < 4990n) throw new Error('old data not available due to pruning'); return '0x6000'; } } } });
  r = await runRecover(n, ['--account', acct]);
  check('recover: a node without old code names it and asks for --from-block, exit 3', r.code === 3 && /NOT SCANNED: node A does not serve the account's code/.test(r.text) && /give --from-block/.test(r.text), r.text);
  // --from-block above the deployment: earlier logs are not looked at, so the scan is not complete.
  n = recoverNodes(m, acct);
  r = await runRecover(n, ['--account', acct, '--from-block', '4955']);
  check('recover: a --from-block after the deployment is not complete', r.code === 3 && /THE ACCOUNT ALREADY HAD CODE IN BLOCK 4954/.test(r.text), r.text);
  r = await runRecover(n, ['--account', acct, '--from-block', '4900']);
  check('recover: a --from-block at the deployment is complete', r.code === 0 && /the account had no code in block 4899 on either node/.test(r.text), r.text);
  r = await runRecover(n, ['--account', acct, '--from-block', '9000']);
  check('recover: a --from-block above the top is refused', r.code === 3 && /is above the last block both nodes have/.test(r.text), r.text);
  // A log that cannot be decoded: named, and the scan is not complete.
  n = recoverNodes(m, acct, { logs: [mkLog('redeemed', m, { block: 4950 }), { ...mkLog('redeemed', m, { block: 4951, tx: 9 }), data: '0x' + lib.word(32n) }] });
  r = await runRecover(n, ['--account', acct]);
  check('recover: a log that does not decode is named and the scan is not complete', r.code === 3 && /NOT USED: the redeemed log at block 4951, log 0 could not be decoded/.test(r.text), r.text);
  // An unknown enforcer in a recovered delegation is said plainly.
  const odd = { ...m, salt: 3n, caveats: [...m.caveats, { enforcer: '0x00000000000000000000000000000000000000AA', terms: '0x01', args: '0x' }] };
  n = recoverNodes(odd, acct, { logs: [mkLog('redeemed', odd, { block: 4950 })] });
  r = await runRecover(n, ['--account', acct]);
  check('recover: an unknown enforcer is said plainly', /- caveat 5: an enforcer this program does not know, 0x00000000000000000000000000000000000000AA/.test(r.text), r.text);
  // Arguments.
  r = await runRecover(n, []);
  check('recover: --account is required', r.code === 1 && /name the mandate account with --account/.test(r.text));
  r = await runRecover(n, ['--account', acct, '--page', '0']);
  check('recover: --page 0 is refused', r.code === 1);
  check('recover: the exit codes', rec.exitCodeOf({ differences: ['x'], complete: true }) === 1 && rec.exitCodeOf({ differences: [], complete: false }) === 3 && rec.exitCodeOf({ differences: [], complete: true, refusal: 'r' }) === 3 && rec.exitCodeOf({ differences: [], complete: true }) === 0);
}

// --- the second story's shape and numbers ------------------------------------------------------------------
{
  const N = restore.NUMBERS;
  const pay1 = restore.stepByName('pay-1').amount;
  const races = restore.STEPS.filter((s) => s.kind === 'race');
  const maxPaid = pay1 + races.reduce((x, s) => x + s.amount, 0n);
  check('restore numbers: 0.30 per 900 s, 0.40 in all, 2700 s, salts 1 and 2', N.periodAmount === 300_000n && N.total === 400_000n && N.periodSeconds === 900n && N.endAfterStart === 2700n && N.salt === 1n && N.secondSalt === 2n);
  check('restore numbers: two races of 0.05', races.length === 2 && races.every((s) => s.amount === 50_000n && s.actor === 'both'));
  check('restore numbers: everything paid fits one period, so no payment is refused for its amount', maxPaid <= N.periodAmount);
  check('restore numbers: the refused payment after the ending fits every limit the mandate names', maxPaid + restore.stepByName('refuse-disabled').amount <= N.periodAmount && maxPaid + restore.stepByName('refuse-disabled').amount <= N.total);
  check('restore numbers: what is left', restore.expectedRemainder(restore.RACE_VARIANTS[0]) === 250_000n && restore.expectedRemainder({ 'race-1': 'payment-first', 'race-2': 'payment-first' }) === 200_000n && restore.expectedRemainder({ 'race-1': 'ending-first', 'race-2': 'ending-first' }) === 300_000n);
  check('restore story: the first story is unchanged', story.STEP_NAMES.length === 30 && story.STEP_NAMES[0] === 'deploy' && story.STEP_NAMES[29] === 'withdraw' && story.NUMBERS.total === 800_000n && story.NUMBERS.periodAmount === 500_000n && live.storyOf({}).id === 'mandate' && live.folderSteps({ steps: {} }).length === story.STEPS.length);
  const aside = restore.STEP_NAMES.indexOf('set-aside');
  check('restore story: every step of the fresh folder comes after set-aside and is the owner\'s or keyless', restore.stepsOf('fresh').every((s) => restore.STEP_NAMES.indexOf(s.name) > aside && (s.actor === 'owner' || s.actor === null)));
  check('restore story: after set-aside the first folder runs only the agent\'s steps and the second signing', restore.STEPS.slice(aside + 1).filter((s) => s.folder === 'main').every((s) => s.actor === 'agent' || s.name === 'sign-second'));
  check('restore story: each race is followed by an enable', races.every((s) => restore.STEPS[restore.STEP_NAMES.indexOf(s.name) + 1].call === 'enable'));
  check('restore story: the waits', restore.stepByName('refuse-disabled').waitsFor === 'end-disable' && restore.stepByName('recover-2').waitsFor === 'sign-second' && restore.stepByName('refuse-second').waitsFor === 'end-uninstall');
  check('restore story: the two refusals', restore.stepByName('refuse-disabled').expect.revert === 'CannotUseADisabledDelegation()' && restore.stepByName('refuse-second').expect.revert === 'InvalidExecutor()' && restore.stepByName('refuse-second').mandate === 2);
  check('restore story: the race variants cover each race in each order', restore.RACE_VARIANTS.length === 2 && ['race-1', 'race-2'].every((n) => new Set(restore.RACE_VARIANTS.map((v) => v[n])).size === 2));
  check('race tips: the ceiling is 2 gwei', live.RACE_TIP_CEILING_WEI === 2_000_000_000n);
  check('dry run (restore): the labels say throwaway', Object.values(RESTORE_DRY_RUN_LABELS).every((l) => l.includes('dry run')));
}

// --- the race's order and verdict ------------------------------------------------------------------------------
{
  const R = (blockNumber, transactionIndex) => ({ blockNumber, transactionIndex });
  check('race order: the same block, a lower index first', restore.raceOrder(R(10n, 3n), R(10n, 2n)) === 'payment-first' && restore.raceOrder(R(10n, 2n), R(10n, 3n)) === 'ending-first');
  check('race order: an earlier block first, whatever the index', restore.raceOrder(R(11n, 0n), R(10n, 9n)) === 'payment-first' && restore.raceOrder(R(10n, 9n), R(11n, 0n)) === 'ending-first');
  let threw = false;
  try {
    restore.raceOrder(R(10n, 1n), R(10n, 1n));
  } catch {
    threw = true;
  }
  check('race order: one position for both is refused', threw);
  const good = { ending: { status: 1n, replay: 'ok', disabledLog: true } };
  const v = (order, payment, ending = good.ending) => restore.raceVerdict({ order, ending, payment });
  check('race verdict: payment first, both succeed and the transfer is there: acceptable', v('payment-first', { status: 1n, replay: 'ok', transferLog: true }).outcome === 'payment-first');
  check('race verdict: ending first, the payment refused for the disabled delegation: acceptable', v('ending-first', { status: 0n, replay: 'CannotUseADisabledDelegation()', transferLog: false }).outcome === 'ending-first');
  const bad = (what, r) => check(`race verdict: ${what} halts`, r.outcome === null && r.problems.length > 0, JSON.stringify(r.problems));
  bad('a payment that succeeds after the ending (a real finding)', v('ending-first', { status: 1n, replay: 'ok', transferLog: true }));
  check('race verdict: that case is named as a finding', v('ending-first', { status: 1n, replay: 'ok', transferLog: true }).problems.some((p) => /A PAYMENT SUCCEEDED AFTER THE ENDING/.test(p)));
  bad('a payment after the ending whose receipt holds a transfer', v('ending-first', { status: 0n, replay: 'CannotUseADisabledDelegation()', transferLog: true }));
  bad('a payment after the ending refused for another reason', v('ending-first', { status: 0n, replay: 'ERC20PeriodTransferEnforcer:transfer-amount-exceeded', transferLog: false }));
  bad('a payment first that was refused', v('payment-first', { status: 0n, replay: 'CannotUseADisabledDelegation()', transferLog: false }));
  bad('a payment first without its transfer', v('payment-first', { status: 1n, replay: 'ok', transferLog: false }));
  bad('an ending that failed', v('payment-first', { status: 1n, replay: 'ok', transferLog: true }, { status: 0n, replay: 'ok', disabledLog: false }));
  bad('an ending without its DisabledDelegation event', v('payment-first', { status: 1n, replay: 'ok', transferLog: true }, { status: 1n, replay: 'ok', disabledLog: false }));
  bad('an order not known', v(null, { status: 1n, replay: 'ok', transferLog: true }));
  // The receipts' logs.
  const hash = lib.delegationHash(recordedMandate);
  check('race logs: the DisabledDelegation of the mandate is found, another hash is not', rec.hasDisabledLog([mkLog('disabled', recordedMandate, { block: 1 })], hash) && !rec.hasDisabledLog([mkLog('disabled', { ...recordedMandate, salt: 7n }, { block: 1 })], hash) && !rec.hasDisabledLog([mkLog('enabled', recordedMandate, { block: 1 })], hash));
  check('race logs: the transfer of the amount to the payee is found; another amount or payee is not', rec.hasTransferLog([transferLog(RECORDED.account, lib.ADDRESSES.payee, 50_000n)], RECORDED.account, lib.ADDRESSES.payee, 50_000n) && !rec.hasTransferLog([transferLog(RECORDED.account, lib.ADDRESSES.payee, 50_001n)], RECORDED.account, lib.ADDRESSES.payee, 50_000n) && !rec.hasTransferLog([transferLog(RECORDED.account, RECORDED.agent, 50_000n)], RECORDED.account, lib.ADDRESSES.payee, 50_000n) && !rec.hasTransferLog([{ ...transferLog(RECORDED.account, lib.ADDRESSES.payee, 50_000n), address: lib.ADDRESSES.payee }], RECORDED.account, lib.ADDRESSES.payee, 50_000n));
}

// --- what a recover step expects ---------------------------------------------------------------------------------
{
  const acct = RECORDED.account;
  const one = (o = {}) => ({ account: acct, complete: true, agree: true, executorInstalled: true, delegations: [{ hash: '0x' + lib.word(1n), delegator: acct, flags: [], disabled: false, counts: { redeemed: 1, disabled: 2, enabled: 2 }, ...o }] });
  const live1 = restore.stepByName('recover-1');
  const ended = restore.stepByName('recover-2');
  check('recovery expectation: one live delegation, every disable undone, executor installed', restore.recoveryExpectation(live1, one()).ok);
  const no = (what, step, s, opts) => check(`recovery expectation: ${what} is not as expected`, !restore.recoveryExpectation(step, s, opts).ok, JSON.stringify(restore.recoveryExpectation(step, s, opts)));
  no('two delegations', live1, { ...one(), delegations: [...one().delegations, one().delegations[0]] });
  no('none', live1, { ...one(), delegations: [] });
  no('a disabled one for recover-1', live1, one({ disabled: true }));
  no('an unrecognised caveat', live1, one({ flags: ['x'] }));
  no('an incomplete scan', live1, { ...one(), complete: false });
  no('nodes that differ', live1, { ...one(), agree: false });
  no('another delegator', live1, one({ delegator: RECORDED.agent }));
  no('a delegation never redeemed', live1, one({ counts: { redeemed: 0, disabled: 0, enabled: 0 } }));
  no('the executor not installed', live1, { ...one(), executorInstalled: false });
  no('a disable not undone (counted), although read as live', live1, one({ counts: { redeemed: 1, disabled: 2, enabled: 1 } }));
  const endedOne = one({ disabled: true, counts: { redeemed: 1, disabled: 3, enabled: 2 } });
  check('recovery expectation: recover-2 finds only the delegation end-disable ended', restore.recoveryExpectation(ended, endedOne, { endedHash: '0x' + lib.word(1n) }).ok);
  no('another hash than the one ended', ended, endedOne, { endedHash: '0x' + lib.word(2n) });
  no('no hash recorded as ended', ended, endedOne, {});
  no('a live delegation for recover-2', ended, one(), { endedHash: '0x' + lib.word(1n) });
  no('the second mandate found as well', ended, { ...endedOne, delegations: [...endedOne.delegations, { ...endedOne.delegations[0], hash: '0x' + lib.word(2n) }] }, { endedHash: '0x' + lib.word(1n) });
}

// --- the live program's second story, against stand-in nodes ---------------------------------------------------
{
  const INDEX = 3n;
  const acct = lib.mandateAccountAddress(owner.signer.address, INDEX);
  // Arguments of the second story.
  {
    const h = harness();
    const refusedArgs = [
      ['--delegation-hash with another step', ['--step', 'deploy', '--delegation-hash', '0x' + lib.word(1n)], /given only with --step end-disable/],
      ['a malformed --delegation-hash', ['--step', 'end-disable', '--delegation-hash', '0x1234'], /must be a delegation hash/],
      ['a tip with a step that is not a race', ['--step', 'deploy', '--owner-tip', '5'], /given only with a race step/],
      ['a tip above the ceiling', ['--step', 'race-1', '--owner-tip', '2000000001'], /from 1 to 2000000000/],
      ['a tip of zero', ['--step', 'race-1', '--agent-tip', '0'], /from 1 to 2000000000/],
      ['--restore without --step init', ['--restore', '--step', 'deploy'], /--restore is given only with --step init/],
      ['--story with a step other than init', ['--story', 'restore', '--step', 'deploy'], /--story is given only with --step init/],
      ['an unknown story', ['--story', 'other'], /--story must be one of: mandate, restore/],
    ];
    for (const [what, args, pattern] of refusedArgs) {
      const r = await h.run(args);
      check(`restore args: ${what} is refused`, r.code === 1 && pattern.test(r.text), r.text);
    }
    check('restore args: nothing reached a node', h.A.calls.length === 0 && h.B.calls.length === 0);
  }

  // init of the first folder, and of the restored wallet's fresh folder.
  const MAIN0 = path.join(TMP, 'restore-main0');
  const FRESH0 = path.join(TMP, 'restore-fresh0');
  {
    const h = harness();
    let r = await h.run(['--run-dir', MAIN0, '--owner-key', owner.file, '--agent-address', agent.signer.address, '--story', 'restore', '--account-index', String(INDEX), '--step', 'init', '--live']);
    const st = live.loadState(MAIN0);
    check('restore init: the first folder records the story and its folder', r.code === 0 && st.story === 'restore' && st.folder === 'main' && st.account === acct && st.numbers.total === 400_000n && /Next step: deploy/.test(r.text), r.text);
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--account-index', String(INDEX), '--restore', '--step', 'init', '--live']);
    check('restore init: a fresh folder for an account with no code is refused', r.code === 1 && /has no code: nothing was ever deployed there/.test(r.text) && !fs.existsSync(path.join(FRESH0, 'state.json')), r.text);
    h.A.code.set(acct.toLowerCase(), '0x6000');
    h.A.ecdsaOwner = agent.signer.address;
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--account-index', String(INDEX), '--restore', '--step', 'init', '--live']);
    check('restore init: a fresh folder for an account owned by someone else is refused', r.code === 1 && /is owned by/.test(r.text), r.text);
    h.A.ecdsaOwner = owner.signer.address;
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--restore', '--step', 'init', '--live']);
    check('restore init: a fresh folder needs --account-index', r.code === 1 && /--account-index N/.test(r.text), r.text);
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--agent-address', agent.signer.address, '--account-index', String(INDEX), '--restore', '--step', 'init', '--live']);
    check('restore init: a fresh folder takes no agent address', r.code === 1 && /give no --agent-address/.test(r.text), r.text);
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--account-index', String(INDEX), '--restore', '--step', 'init']);
    check('restore init: without --live the fresh folder is not written', r.code === 0 && !fs.existsSync(path.join(FRESH0, 'state.json')), r.text);
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--account-index', String(INDEX), '--restore', '--step', 'init', '--live']);
    const fr = live.loadState(FRESH0);
    check('restore init: the fresh folder holds only the owner, the index and the account', r.code === 0 && fr.folder === 'fresh' && fr.story === 'restore' && fr.account === acct && !('agent' in fr) && !('mandate' in fr) && /Next step: recover-1/.test(r.text), r.text);
    r = await h.run(['--run-dir', FRESH0, '--owner-key', owner.file, '--step', 'deploy', '--live']);
    check('restore folders: a step of the other folder is refused by name', r.code === 1 && /"deploy" is not a step of this folder/.test(r.text) && /the restored wallet's fresh folder/.test(r.text), r.text);
    r = await h.run(['--run-dir', MAIN0, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', '0x' + lib.word(1n), '--live']);
    check('restore folders: the first folder refuses a fresh folder\'s step', r.code === 1 && /"end-disable" is not a step of this folder/.test(r.text), r.text);
    r = await h.run(['--run-dir', MAIN0]);
    check('restore plan: a folder of the second story points to the whole-story plan', r.code === 1 && /run it without --run-dir, with --story restore/.test(r.text), r.text);
    check('restore init: nothing was sent', h.A.sent.length === 0);
  }

  // The plan of the second story, with stand-in keys and stand-in nodes.
  {
    const h = harness();
    // A chain in one request: a payment after a disable is refused until the next enable, and every payment
    // after the uninstall is refused with InvalidExecutor(); everything else succeeds. The state starts again
    // with the first call of each request.
    let afterDisable = false;
    let uninstalled = false;
    const planSim = (c, b, base, i) => {
      if (i === 0) {
        afterDisable = false;
        uninstalled = false;
      }
      const toDM = lib.sameAddress(c.to, lib.ADDRESSES.delegationManager);
      if (c.data.startsWith(lib.selectorOf(lib.SIGNATURES.uninstallModule))) uninstalled = true;
      if (c.data.includes(lib.selectorOf(lib.SIGNATURES.enableDelegation).slice(2))) afterDisable = false;
      if (toDM && uninstalled) return { status: '0x0', gasUsed: lib.toQuantity(90_000n), returnData: lib.selectorOf('InvalidExecutor()') };
      if (toDM && afterDisable) return { status: '0x0', gasUsed: lib.toQuantity(90_000n), returnData: lib.selectorOf('CannotUseADisabledDelegation()') };
      if (c.data.includes(lib.selectorOf(lib.SIGNATURES.disableDelegation).slice(2))) afterDisable = true;
      return { status: '0x1', gasUsed: lib.toQuantity(100_000n), returnData: '0x' };
    };
    h.A.simulate = planSim;
    h.B.simulate = planSim;
    const r = await h.run(['--story', 'restore']);
    check('restore plan: every step simulates as expected in both race orders, nothing sent', r.code === 0 && /PLAN ONLY \(story "restore"\)/.test(r.text) && /With race-1 payment-first and race-2 ending-first/.test(r.text) && /With race-1 ending-first and race-2 payment-first/.test(r.text) && /Every step simulates as expected in both ways the races may end/.test(r.text), r.text);
    check('restore plan: the race payment after the ending is planned as refused', /race-2 \(payment after the ending\) \[agent\]: expects refused: CannotUseADisabledDelegation\(\); simulated CannotUseADisabledDelegation\(\)/.test(r.text) && /race-1 \(payment after the ending\)/.test(r.text));
    check('restore plan: the owner needs 0.4 test USDC and the race transactions are counted at the tip ceiling', /also 0\.4 test USDC/.test(r.text) && /and 2002000000 for a race's transactions at the tip ceiling/.test(r.text), r.text);
    check('restore plan: no transport may send, nothing sent', h.transportsBuilt.every((t) => t.allowSend === false) && h.A.sent.length === 0 && h.A.refusedSends === 0);
  }

  // A first folder at the race: deploy, fund-usdc, sign, install and pay-1 done.
  const START = 2_000_000n - 300n;
  const mandate1 = { ...lib.signMandate(lib.buildMandate({ account: acct, agent: agent.signer.address, salt: 1n, terms: restore.mandateTerms(START) }), owner.signer), terms: restore.mandateTerms(START) };
  const H1 = lib.delegationHash(mandate1);
  const baseState = {
    version: 1, story: 'restore', folder: 'main', chainId: lib.CHAIN_ID, owner: owner.signer.address, agent: agent.signer.address, index: INDEX, account: acct, payee: lib.ADDRESSES.payee, numbers: { ...restore.NUMBERS }, halted: null, mandate: mandate1,
    steps: Object.fromEntries(['deploy', 'fund-usdc', 'install', 'pay-1'].map((n) => [n, { done: true, hash: '0x' + lib.word(1n), receiptA: { blockNumber: 1n, status: 1n }, replay: { outcome: 'ok' }, feeWei: 0n, nodesAgree: true, asExpected: true }]).concat([['sign', { done: true, delegationHash: H1 }]])),
  };
  const folderAt = (name, state = baseState) => {
    const dir = path.join(TMP, name);
    fs.mkdirSync(dir, { mode: 0o700 });
    live.saveState(dir, state);
    return dir;
  };
  /** A chain on which the account's call is the ending and the DelegationManager's call is the payment. */
  const raceNodes = (h, { paymentAfterEnding = 'refused' } = {}) => {
    const shapes = [];
    const sim = (c, b) => {
      const pos = b.calls.indexOf(c);
      const endingBefore = b.calls.slice(0, pos).some((x) => lib.sameAddress(x.to, acct));
      if (pos === b.calls.length - 1 && !b.blockOverrides.number) shapes.push(b.calls.map((x) => (lib.sameAddress(x.to, acct) ? 'E' : 'P')).join(''));
      if (lib.sameAddress(c.to, acct)) return { status: '0x1', gasUsed: lib.toQuantity(187_760n), returnData: '0x' };
      if (endingBefore && paymentAfterEnding === 'refused') return { status: '0x0', gasUsed: lib.toQuantity(142_232n), returnData: lib.selectorOf('CannotUseADisabledDelegation()') };
      return { status: '0x1', gasUsed: lib.toQuantity(254_940n), returnData: '0x' };
    };
    for (const n of [h.A, h.B]) {
      n.code.set(acct.toLowerCase(), '0x6000');
      n.ecdsaOwner = owner.signer.address;
      n.balances.set(owner.signer.address.toLowerCase(), 10n ** 18n);
      n.balances.set(agent.signer.address.toLowerCase(), 10n ** 18n);
    }
    h.A.simulate = sim;
    h.B.simulate = (c, b, base, i) => sim(c, b, base, i);
    return shapes;
  };
  // The two key options are kept in a list of their own: written out in one line with the step and the tips,
  // the option names read as twelve words of the BIP-39 list, which the pre-commit secret scan refuses.
  const BOTH_KEYS = ['--owner-key', owner.file, '--agent-key', agent.file];
  const raceArgs = (dir, step = 'race-1', extra = []) => ['--run-dir', dir, ...BOTH_KEYS, '--step', step, '--owner-tip', '1000000000', '--agent-tip', '100000000', ...extra];
  /**
   * Receipts for a race, made when both transactions have been handed over. Each handing-over first
   * checks that the folder already holds BOTH signed transactions, and that the bytes handed over are one of them.
   */
  const raceReceipts = (h, dir, stepName, { order, paymentStatus, paymentTransfer, endingStatus = 1n, bIndexShift = 0n, anyRaw = false }) => {
    const seen = { recordedFirst: [], raws: [] };
    h.A.onSend = (raw) => {
      const p = live.loadState(dir).steps[stepName]?.pending;
      seen.recordedFirst.push(!!p && !!p.ending?.raw && !!p.payment?.raw && (raw === p.ending.raw || raw === p.payment.raw));
      seen.raws.push(raw);
      if (!p) return;
      const roles = { ending: p.ending, payment: p.payment };
      // Included once both are handed over (or, with anyRaw, once either is handed over again).
      if (!anyRaw && ![roles.ending.raw, roles.payment.raw].every((x) => seen.raws.includes(x))) return;
      const idx = order === 'payment-first' ? { payment: 0n, ending: 1n } : { ending: 0n, payment: 1n };
      const logs = {
        ending: endingStatus === 1n ? [mkLog('disabled', mandate1, { block: 5001, index: Number(idx.ending), tx: 5 })] : [],
        payment: paymentTransfer ? [transferLog(acct, lib.ADDRESSES.payee, 50_000n)] : [],
      };
      for (const role of ['ending', 'payment']) {
        const status = role === 'ending' ? endingStatus : paymentStatus;
        const rc = { ...receipt(roles[role].hash, roles[role].from.toLowerCase(), roles[role].to.toLowerCase(), status, role === 'ending' ? 187_760n : 142_232n, 5001n, logs[role]), transactionIndex: lib.toQuantity(idx[role]) };
        h.A.receipts.set(roles[role].hash, rc);
        h.B.receipts.set(roles[role].hash, { ...rc, transactionIndex: lib.toQuantity(idx[role] + bIndexShift) });
      }
    };
    return seen;
  };

  // Refusals before anything is signed.
  {
    const h = harness();
    raceNodes(h);
    const dir = folderAt('race-tips');
    let r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--agent-key', agent.file, '--step', 'race-1', '--live']);
    check('race: without both tips nothing is signed', r.code === 1 && /give --owner-tip WEI and --agent-tip WEI/.test(r.text) && h.A.sent.length === 0, r.text);
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'race-1', '--owner-tip', '5', '--agent-tip', '6', '--live']);
    check('race: without the agent\'s key nothing is signed', r.code === 1 && /name the agent's key file/.test(r.text) && h.A.sent.length === 0, r.text);
    r = await h.run(raceArgs(dir, 'race-2', ['--live']));
    check('race: race-2 before race-1 is out of order', r.code === 1 && /out of order; the next step is "race-1"/.test(r.text), r.text);
  }
  // The race's window: after the first mandate's end nothing is signed.
  {
    const h = harness();
    raceNodes(h);
    h.A.time = mandate1.terms.end + 10n;
    const dir = folderAt('race-late');
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    check('race: after the mandate\'s end its window has passed; nothing signed or sent', r.code === 1 && /the window of "race-1" \(before-end\) has passed/.test(r.text) && h.A.sent.length === 0, r.text);
  }
  // The ending fails when a payment follows it in the same block (while the payment is still refused):
  // the transaction placed first did not end as expected, so the simulation is not what the race needs.
  {
    const h = harness();
    raceNodes(h);
    const s = h.A.simulate;
    h.A.simulate = (c, b, base, i) => (lib.sameAddress(c.to, acct) && b.calls.length === 2 && b.calls.indexOf(c) === 0 ? { status: '0x0', gasUsed: '0x1000', returnData: '0x' } : s(c, b, base, i));
    const dir = folderAt('race-prior');
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    check('race: a transaction placed before another that does not end as expected stops the race', r.code === 1 && /the transaction before it did not end as expected/.test(r.text) && h.A.sent.length === 0, r.text);
  }
  // Without --live: the four simulations on both nodes, nothing signed or sent.
  {
    const h = harness();
    const shapes = raceNodes(h);
    const dir = folderAt('race-nolive');
    const r = await h.run(raceArgs(dir));
    check('race: without --live, simulated in four ways on both nodes, nothing signed or sent', r.code === 0 && /Nothing was signed or sent: add --live/.test(r.text) && h.A.sent.length === 0 && !live.loadState(dir).steps['race-1'], r.text);
    check('race: the four simulations: the ending alone, the payment alone, the payment after the ending, the ending after the payment', ['E', 'P', 'EP', 'PE'].every((s) => shapes.includes(s)), shapes.join());
    check('race: the third simulation shows the payment refused after the ending', /the payment after the ending, in the same block: node A CannotUseADisabledDelegation\(\), node B CannotUseADisabledDelegation\(\)/.test(r.text), r.text);
    check('race: simulated on node B too', h.B.calls.filter((m) => m === 'eth_simulateV1').length >= 8);
    check('race: without --live no transport may send', h.transportsBuilt.slice(-2).every((t) => t.allowSend === false));
  }
  // A simulation that is not what the race needs: nothing is signed.
  let badsimCount = 0;
  for (const [what, setup] of [
    ['a payment that node B lets through after the ending', (h) => { const s = h.B.simulate; h.B.simulate = (c, b, base, i) => { const pos = b.calls.indexOf(c); return lib.sameAddress(c.to, lib.ADDRESSES.delegationManager) && pos > 0 ? { status: '0x1', gasUsed: '0x1000', returnData: '0x' } : s(c, b, base, i); }; }],
    ['an ending that fails alone', (h) => { const s = h.A.simulate; h.A.simulate = (c, b, base, i) => (lib.sameAddress(c.to, acct) ? { status: '0x0', gasUsed: '0x1000', returnData: '0x' } : s(c, b, base, i)); }],
    ['a payment that fails alone', (h) => { const s = h.A.simulate; h.A.simulate = (c, b, base, i) => (lib.sameAddress(c.to, lib.ADDRESSES.delegationManager) && b.calls.length === 1 ? { status: '0x0', gasUsed: '0x1000', returnData: lib.selectorOf('InvalidDelegate()') } : s(c, b, base, i)); }],
  ]) {
    const h = harness();
    raceNodes(h);
    setup(h);
    const dir = folderAt(`race-badsim-${badsimCount++}`);
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    check(`race: ${what}: refused, nothing signed or sent`, r.code === 1 && /nothing was signed or sent/.test(r.text) && h.A.sent.length === 0 && !live.loadState(dir).steps['race-1'], r.text);
  }
  // The two acceptable outcomes, sent for real against the stand-ins.
  for (const [order, paymentStatus, paymentTransfer, words] of [
    ['payment-first', 1n, true, /ORDER: the payment stands before the ending \(the same block, index 0 before 1\)\. OUTCOME, as it must be: the payment succeeded, 0\.05 test USDC went to the payee/],
    ['ending-first', 0n, false, /ORDER: the ending stands before the payment \(the same block, index 0 before 1\)\. OUTCOME, as it must be: the ending succeeded and the payment was refused with CannotUseADisabledDelegation\(\)/],
  ]) {
    const h = harness();
    raceNodes(h);
    const dir = folderAt(`race-${order}`);
    const seen = raceReceipts(h, dir, 'race-1', { order, paymentStatus, paymentTransfer });
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    const st = live.loadState(dir);
    check(`race (${order}): acceptable, recorded, exit 0`, r.code === 0 && st.steps['race-1']?.done && st.steps['race-1'].outcome === order && st.steps['race-1'].asExpected === true && words.test(r.text) && /Next step: enable-1/.test(r.text), r.text);
    check(`race (${order}): both signed transactions were in the run folder before either was handed over`, seen.recordedFirst.length === 2 && seen.recordedFirst.every(Boolean), JSON.stringify(seen.recordedFirst));
    check(`race (${order}): exactly the two recorded transactions were handed to node A, and only node A may send`, h.A.sent.length === 2 && h.B.sent.length === 0 && h.transportsBuilt.slice(-2).map((t) => t.allowSend).join() === 'true,false');
    check(`race (${order}): the tips are the ones named`, st.steps['race-1'].ending.tip === 1_000_000_000n && st.steps['race-1'].payment.tip === 100_000_000n);
    check(`race (${order}): the owner signed the ending and the agent the payment`, st.steps['race-1'].ending.receiptA.from === owner.signer.address.toLowerCase() && st.steps['race-1'].payment.receiptA.from === agent.signer.address.toLowerCase());
    check(`race (${order}): the receipts' positions are recorded`, st.steps['race-1'].ending.receiptA.transactionIndex === (order === 'payment-first' ? 1n : 0n));
  }
  // Unacceptable outcomes halt the run.
  let haltCount = 0;
  for (const [what, opts, pattern] of [
    ['the payment succeeded after the ending (a real finding)', { order: 'ending-first', paymentStatus: 1n, paymentTransfer: true }, /A PAYMENT SUCCEEDED AFTER THE ENDING IN CHAIN ORDER/],
    ['the payment before the ending was refused', { order: 'payment-first', paymentStatus: 0n, paymentTransfer: false }, /the payment stands before the ending but its receipt says status 0/],
    ['the ending failed', { order: 'payment-first', paymentStatus: 1n, paymentTransfer: true, endingStatus: 0n }, /the owner's disable did not happen/],
    ['the two nodes place the transactions differently', { order: 'ending-first', paymentStatus: 0n, paymentTransfer: false, bIndexShift: 5n }, /the two nodes do not agree on the receipts/],
  ]) {
    const h = harness();
    raceNodes(h, { paymentAfterEnding: what.startsWith('the payment succeeded') ? 'ok' : 'refused' });
    if (what.startsWith('the payment succeeded')) {
      // Simulated before sending as the race needs; only the inclusion and the replay show a payment through.
      let sending = false;
      const s = h.A.simulate;
      h.A.simulate = (c, b, base, i) => (sending ? s(c, b, base, i) : lib.sameAddress(c.to, lib.ADDRESSES.delegationManager) && b.calls.indexOf(c) > 0 ? { status: '0x0', gasUsed: lib.toQuantity(142_232n), returnData: lib.selectorOf('CannotUseADisabledDelegation()') } : s(c, b, base, i));
      h.B.simulate = h.A.simulate;
      const send = () => { sending = true; };
      const dir = folderAt(`race-halt-${haltCount++}`);
      const seen = raceReceipts(h, dir, 'race-1', opts);
      const onSend = h.A.onSend;
      h.A.onSend = (raw) => { send(); onSend(raw); };
      const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
      const st = live.loadState(dir);
      check(`race halts: ${what}`, r.code === 1 && pattern.test(r.text) && !!st.halted && st.steps['race-1']?.asExpected === false && seen.recordedFirst.every(Boolean), r.text);
      const r2 = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'enable-1', '--live']);
      check(`race halts: ${what}: the next step is refused`, r2.code === 1 && /the run is halted/.test(r2.text), r2.text);
      continue;
    }
    const dir = folderAt(`race-halt-${haltCount++}`);
    raceReceipts(h, dir, 'race-1', opts);
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    const st = live.loadState(dir);
    check(`race halts: ${what}`, r.code === 1 && pattern.test(r.text) && !!st.halted && st.steps['race-1']?.asExpected === false, r.text);
  }
  // Lost receipts: exit 3, then the same two signed transactions are looked for again; nothing new is signed.
  {
    const h = harness();
    raceNodes(h);
    const dir = folderAt('race-lost');
    h.A.onSend = () => {};
    let r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    const pending = live.loadState(dir).steps['race-1']?.pending;
    check('race lost: exit 3, both recorded', r.code === 3 && /OUTCOME UNKNOWN/.test(r.text) && !!pending?.ending.raw && !!pending?.payment.raw, r.text);
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--agent-key', agent.file, '--step', 'race-1']);
    check('race lost: without --live it only says so', r.code === 0 && /outcome is not recorded yet/.test(r.text), r.text);
    const before = h.A.sent.length;
    raceReceipts(h, dir, 'race-1', { order: 'ending-first', paymentStatus: 0n, paymentTransfer: false, anyRaw: true });
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--agent-key', agent.file, '--step', 'race-1', '--live']);
    const st = live.loadState(dir);
    check('race lost: resumed with the same signed bytes, recorded as the ending first', r.code === 0 && st.steps['race-1'].outcome === 'ending-first' && h.A.sent.slice(before).every((x) => x === pending.ending.raw || x === pending.payment.raw) && st.steps['race-1'].ending.hash === pending.ending.hash, r.text);
  }
  // A whole race from the ending: race-2 after enable-1 is accepted in order.
  {
    const st = JSON.parse(JSON.stringify(baseState, (k, v) => (typeof v === 'bigint' ? `${v}n` : v)), (k, v) => (typeof v === 'string' && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
    st.steps['race-1'] = { done: true, order: 'payment-first', outcome: 'payment-first', asExpected: true };
    const dir = folderAt('race-order', st);
    const h = harness();
    raceNodes(h);
    const r = await h.run(raceArgs(dir, 'race-2'));
    check('race: race-2 is refused until enable-1 is done', r.code === 1 && /the next step is "enable-1"/.test(r.text), r.text);
  }

  // set-aside: nothing is sent and no key is read.
  {
    const st = JSON.parse(JSON.stringify(baseState, (k, v) => (typeof v === 'bigint' ? `${v}n` : v)), (k, v) => (typeof v === 'string' && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
    for (const n of ['race-1', 'enable-1', 'race-2', 'enable-2']) st.steps[n] = { done: true, asExpected: true };
    const dir = folderAt('aside', st);
    const h = harness();
    let r = await h.run(['--run-dir', dir, '--step', 'set-aside']);
    check('set-aside: without --live nothing is recorded', r.code === 0 && !live.loadState(dir).steps['set-aside'] && /--restore --step init --live/.test(r.text), r.text);
    r = await h.run(['--run-dir', dir, '--step', 'set-aside', '--live']);
    check('set-aside: recorded with --live; no transport may send; the next step of this folder is the agent\'s refusal', r.code === 0 && live.loadState(dir).steps['set-aside']?.done && h.transportsBuilt.every((t) => t.allowSend === false) && /Next step: refuse-disabled .*after the other folder's step "end-disable"/.test(r.text), r.text);
  }

  // The fresh folder: recover-1, end-disable, recover-2.
  const freshState = { version: 1, story: 'restore', folder: 'fresh', chainId: lib.CHAIN_ID, owner: owner.signer.address, index: INDEX, account: acct, numbers: { ...restore.NUMBERS }, steps: {}, halted: null };
  const freshNodes = (h, { logs, disabled = false, over = {} } = {}) => {
    const n = recoverNodes(mandate1, acct, { logs });
    for (const [node, src, extra] of [[h.A, n.A, over.a], [h.B, n.B, over.b]]) {
      Object.assign(node, { codeAt: src.codeAt, logs: src.logs, ecdsaOwner: owner.signer.address });
      node.callAnswer = (to, data) => (data === lib.disabledCalldata(H1) && disabled ? '0x' + lib.word(1n) : src.callAnswer(to, data));
      node.balances.set(owner.signer.address.toLowerCase(), 10n ** 18n);
      if (extra) Object.assign(node, extra);
    }
  };
  {
    const h = harness();
    freshNodes(h);
    const dir = folderAt('fresh-recover', freshState);
    let r = await h.run(['--run-dir', dir, '--step', 'recover-1']);
    check('recover-1: keyless, as expected, not recorded without --live', r.code === 0 && /as expected: 1 delegation found, live/.test(r.text) && !live.loadState(dir).steps['recover-1'] && r.text.includes(H1), r.text);
    r = await h.run(['--run-dir', dir, '--step', 'recover-1', '--live']);
    check('recover-1: recorded with --live, no transport may send', r.code === 0 && live.loadState(dir).steps['recover-1']?.found[0].hash === H1 && h.transportsBuilt.every((t) => t.allowSend === false) && h.A.sent.length === 0 && /Next step: end-disable/.test(r.text), r.text);
    // end-disable: the delegation comes from the logs and is named by its hash.
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--live']);
    check('end-disable: without --delegation-hash nothing is signed', r.code === 1 && /name it with --delegation-hash/.test(r.text) && h.A.sent.length === 0, r.text);
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', '0x' + lib.word(42n), '--live']);
    check('end-disable: a hash that names no delegation found is refused', r.code === 1 && /names no delegation found in the logs; nothing was signed/.test(r.text) && h.A.sent.length === 0, r.text);
    r = await h.run(['--run-dir', dir, '--agent-key', agent.file, '--step', 'end-disable', '--delegation-hash', H1, '--live']);
    check('end-disable: the owner\'s key is needed', r.code === 1 && /name the owner's key file/.test(r.text), r.text);
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', H1]);
    check('end-disable: without --live simulated, nothing signed or sent', r.code === 0 && /Nothing was sent: add --live/.test(r.text) && h.A.sent.length === 0 && /the delegation to end: /.test(r.text), r.text);
    let sentRaw = null;
    let recordedBefore = false;
    h.A.onSend = (raw) => {
      sentRaw = raw;
      const p = live.loadState(dir).steps['end-disable']?.pending;
      recordedBefore = !!p && p.raw === raw;
      const rc = receipt(lib.keccakHex(raw), owner.signer.address.toLowerCase(), acct.toLowerCase(), 1n, 187_760n, 5002n, [mkLog('disabled', mandate1, { block: 5002 })]);
      h.A.receipts.set(lib.keccakHex(raw), rc);
      h.B.receipts.set(lib.keccakHex(raw), rc);
    };
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', H1, '--live']);
    const st = live.loadState(dir);
    check('end-disable: sent and recorded as expected; the recovered delegation is kept as what was ended', r.code === 0 && st.steps['end-disable']?.asExpected === true && st.recovered?.hash === H1, r.text);
    check('end-disable: the signed transaction was in the folder before it was handed over', recordedBefore);
    check('end-disable: the transaction is the account\'s disable of the recovered delegation, byte for byte the signed mandate', !!sentRaw && sentRaw.toLowerCase().includes(lib.disableThroughAccount(mandate1).slice(2).toLowerCase()) && sentRaw.toLowerCase().includes(acct.slice(2).toLowerCase()));
    // recover-2 finds only that delegation, disabled. The nodes now answer it disabled.
    freshNodes(h, { logs: [mkLog('redeemed', mandate1, { block: 4950, index: 2, tx: 11 }), mkLog('disabled', mandate1, { block: 4960, tx: 12 }), mkLog('enabled', mandate1, { block: 4961, tx: 13 }), mkLog('disabled', mandate1, { block: 4990, tx: 14 })], disabled: true });
    r = await h.run(['--run-dir', dir, '--step', 'recover-2', '--live']);
    check('recover-2: finds only the delegation end-disable ended', r.code === 0 && /as expected: 1 delegation found, the one end-disable ended, disabled/.test(r.text) && live.loadState(dir).steps['recover-2']?.asExpected === true, r.text);
  }
  // end-disable refuses a delegation already disabled, and a recovery on which the nodes differ.
  {
    const h = harness();
    freshNodes(h, { disabled: true });
    const st = { ...freshState, steps: { 'recover-1': { done: true, asExpected: true, found: [] } } };
    let dir = folderAt('fresh-disabled', st);
    let r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', H1, '--live']);
    check('end-disable: a delegation already disabled is refused', r.code === 1 && /already disabled; nothing was signed/.test(r.text) && h.A.sent.length === 0, r.text);
    const h2 = harness();
    freshNodes(h2, { over: { b: { logs: [mkLog('redeemed', mandate1, { block: 4950, index: 2, tx: 11 })] } } });
    dir = folderAt('fresh-differ', st);
    r = await h2.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', H1, '--live']);
    check('end-disable: nodes that differ on the logs stop it', r.code === 1 && /do not agree on the mandate's logs/.test(r.text) && h2.A.sent.length === 0, r.text);
    const h3 = harness();
    freshNodes(h3, { over: { b: { callAnswer: (to, data) => (data === lib.getDelegationHashCalldata(mandate1) ? '0x' + lib.word(9n) : undefined) } } });
    dir = folderAt('fresh-unconfirmed', st);
    r = await h3.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', H1, '--live']);
    check('end-disable: a hash the DelegationManager does not confirm on both nodes stops it', r.code === 1 && /nothing was signed/.test(r.text) && h3.A.sent.length === 0, r.text);
  }
  // recover steps that are not complete or not as expected.
  {
    const h = harness();
    freshNodes(h, { over: { a: { getLogs: () => { throw new Error('pruned history unavailable'); } } } });
    let dir = folderAt('fresh-incomplete', freshState);
    let r = await h.run(['--run-dir', dir, '--step', 'recover-1', '--live']);
    check('recover-1: an incomplete recovery is not recorded', r.code === 1 && /the recovery is not complete; nothing was recorded/.test(r.text) && !live.loadState(dir).steps['recover-1'] && !live.loadState(dir).halted, r.text);
    const second = { ...mandate1, salt: 2n };
    const h2 = harness();
    freshNodes(h2, { logs: [mkLog('redeemed', mandate1, { block: 4950 }), mkLog('redeemed', second, { block: 4951, tx: 3 })], over: { a: { callAnswer: (to, data) => (data === lib.getDelegationHashCalldata(mandate1) ? H1 : data === lib.getDelegationHashCalldata(second) ? lib.delegationHash(second) : data === lib.isExecutorInstalledCalldata() ? '0x' + lib.word(1n) : undefined) }, b: { callAnswer: (to, data) => (data === lib.getDelegationHashCalldata(mandate1) ? H1 : data === lib.getDelegationHashCalldata(second) ? lib.delegationHash(second) : data === lib.isExecutorInstalledCalldata() ? '0x' + lib.word(1n) : undefined) } } });
    dir = folderAt('fresh-two', freshState);
    r = await h2.run(['--run-dir', dir, '--step', 'recover-1', '--live']);
    check('recover-1: two delegations found halt the fresh folder', r.code === 1 && /NOT AS EXPECTED: 2 delegations were found, not exactly one/.test(r.text) && !!live.loadState(dir).halted, r.text);
  }
  // The reports of both folders, and of an old first-story folder.
  {
    const h = harness();
    raceNodes(h);
    const dir = folderAt('report-main');
    let r = await h.run(['--run-dir', dir, '--report']);
    check('report: a first folder of the second story', r.code === 0 && /story "restore", its first folder/.test(r.text) && /race-1: not run/.test(r.text), r.text);
    const fdir = folderAt('report-fresh', freshState);
    r = await h.run(['--run-dir', fdir, '--report']);
    check('report: a fresh folder', r.code === 0 && /the restored wallet's fresh folder/.test(r.text) && /recover-1: not run/.test(r.text) && !/agent 0x/.test(r.text.split('\n')[1]), r.text);
  }

  // ----- Added on the main session's review of the slice: one check for each mutation of its own that the
  // ----- checks above let through, and the steps after the ending, which had no check against stand-ins.
  const cloneState = (s) => JSON.parse(JSON.stringify(s, (k, v) => (typeof v === 'bigint' ? `${v}n` : v)), (k, v) => (typeof v === 'string' && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
  const doneStep = { done: true, asExpected: true };
  const afterRecover1 = { ...freshState, steps: { 'recover-1': { ...doneStep, found: [] } } };
  const endArgs = (dir, hash) => ['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-disable', '--delegation-hash', hash, '--live'];
  const prunedCode = (a, tag) => {
    if (tag !== 'latest' && BigInt(tag) < 4990n) throw new Error('old data not available due to pruning');
    return '0x6000';
  };
  const noLogs = () => {
    throw new Error('pruned history unavailable');
  };
  // end-disable refuses a delegation found in the logs that another address passed on: its root delegator is
  // the account, so the scan finds it, but its own delegator is not, so the account cannot disable it.
  {
    const passedOn = { ...mandate1, delegator: agent.signer.address, salt: 9n };
    const HP = lib.delegationHash(passedOn);
    const log = { ...mkLog('redeemed', passedOn, { block: 4952, tx: 21 }), topics: [rec.EVENT_TOPICS.redeemed, rec.addressTopic(acct), rec.addressTopic(agent.signer.address)] };
    const answers = (to, data) => (data === lib.getDelegationHashCalldata(mandate1) ? H1 : data === lib.getDelegationHashCalldata(passedOn) ? HP : data === lib.isExecutorInstalledCalldata() ? '0x' + lib.word(1n) : undefined);
    const h = harness();
    freshNodes(h, { logs: [mkLog('redeemed', mandate1, { block: 4950, index: 2, tx: 11 }), log], over: { a: { callAnswer: answers }, b: { callAnswer: answers } } });
    const r = await h.run(endArgs(folderAt('fresh-passed-on', afterRecover1), HP));
    check('end-disable: a delegation passed on by another delegator is refused', r.code === 1 && /the delegation named has the delegator 0x[0-9a-fA-F]{40}, not this account/.test(r.text) && /nothing was signed/.test(r.text) && h.A.sent.length === 0, r.text);
  }
  // end-disable says why when the recovery cannot scan at all.
  {
    const h = harness();
    freshNodes(h, { over: { a: { codeAt: prunedCode } } });
    const r = await h.run(endArgs(folderAt('fresh-noscan', afterRecover1), H1));
    check('end-disable: a recovery that cannot scan the logs stops it and says why', r.code === 1 && /the recovery could not scan the logs: node A does not serve the account's code/.test(r.text) && h.A.sent.length === 0, r.text);
  }
  // Only a delegation that BOTH nodes answered is shown or ended: logs of one node alone, the other's scan
  // having stopped short of them, are a gap and not a finding.
  {
    const h = harness();
    freshNodes(h, { over: { b: { getLogs: noLogs } } });
    const r = await h.run(endArgs(folderAt('fresh-one-node', afterRecover1), H1));
    check('end-disable: a delegation whose logs only one node answered is not ended', r.code === 1 && /names no delegation found in the logs; nothing was signed/.test(r.text) && h.A.sent.length === 0, r.text);
    const rr = await runRecover(recoverNodes(mandate1, acct, { over: { b: { getLogs: noLogs } } }), ['--account', acct]);
    check('recover: logs only one node answered, the other\'s scan having stopped, show no delegation; exit 3', rr.code === 3 && /node B: INCOMPLETE/.test(rr.text) && /No delegation of this account was found in the logs scanned/.test(rr.text) && !/Delegation 1 of/.test(rr.text), rr.text);
  }
  // A --from-block whose block before cannot be read on a node does not count as reaching the deployment.
  {
    const rr = await runRecover(recoverNodes(mandate1, acct, { over: { a: { codeAt: prunedCode } } }), ['--account', acct, '--from-block', '4900']);
    check('recover: a --from-block whose block before cannot be read is not complete', rr.code === 3 && /whether the account had code before it is NOT KNOWN/.test(rr.text) && !/RESULT: the scan is complete/.test(rr.text), rr.text);
  }
  // One node given twice is not two nodes.
  {
    const n = recoverNodes(mandate1, acct);
    const lines = [];
    const code = await rec.main(['--account', acct, '--node-a', NODE_A_URL, '--node-b', NODE_A_URL], { out: (l) => { lines.push(l); allOutput.push(l); }, transportFor: (url, opts) => n.A.transport(opts.allowSend) });
    check('recover: one node given twice is refused before anything is asked', code === 1 && /must be two different nodes/.test(lines.join('\n')) && n.A.calls.length === 0, lines.join('\n'));
  }
  // recover-2 compares what it finds with what THIS folder ended.
  {
    const logs = [mkLog('redeemed', mandate1, { block: 4950, index: 2, tx: 11 }), mkLog('disabled', mandate1, { block: 4990, tx: 14 })];
    const steps = { 'recover-1': { ...doneStep, found: [] }, 'end-disable': doneStep };
    const h = harness();
    freshNodes(h, { logs, disabled: true });
    let dir = folderAt('fresh-other-ended', { ...freshState, steps, recovered: { hash: '0x' + lib.word(77n), delegation: mandate1 } });
    let r = await h.run(['--run-dir', dir, '--step', 'recover-2', '--live']);
    check('recover-2: a delegation other than the one this folder ended halts the folder', r.code === 1 && /is not the one end-disable ended/.test(r.text) && !!live.loadState(dir).halted, r.text);
    dir = folderAt('fresh-none-ended', { ...freshState, steps });
    r = await h.run(['--run-dir', dir, '--step', 'recover-2', '--live']);
    check('recover-2: a folder that records no ending halts', r.code === 1 && /records no delegation ended by end-disable/.test(r.text) && !!live.loadState(dir).halted, r.text);
    check('recovery expectation: recover-2 does not take a delegation read as live, although its last event is a disable', !restore.recoveryExpectation(restore.stepByName('recover-2'), { account: acct, complete: true, agree: true, executorInstalled: true, delegations: [{ hash: H1, delegator: acct, flags: [], disabled: false, counts: { redeemed: 1, disabled: 3, enabled: 2 } }] }, { endedHash: H1 }).ok);
  }
  // The race's gas limits and fees.
  {
    // The ending needs 600,000 gas when it stands after the payment, and 187,760 alone.
    const h = harness();
    raceNodes(h);
    const s = h.A.simulate;
    const sim = (c, b, base, i) => (lib.sameAddress(c.to, acct) && b.calls.indexOf(c) === 1 && BigInt(c.gas) < 600_000n ? { status: '0x0', gasUsed: lib.toQuantity(BigInt(c.gas)), returnData: '0x' } : s(c, b, base, i));
    h.A.simulate = sim;
    h.B.simulate = sim;
    const dir = folderAt('race-gas-after');
    raceReceipts(h, dir, 'race-1', { order: 'payment-first', paymentStatus: 1n, paymentTransfer: true });
    let signed = null;
    const onSend = h.A.onSend;
    h.A.onSend = (raw) => {
      signed = signed ?? live.loadState(dir).steps['race-1']?.pending;
      onSend(raw);
    };
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    check('race gas: the ending\'s limit covers its place after the payment, not only its place alone', r.code === 0 && !!signed && signed.ending.gasLimit >= 600_000n && signed.payment.gasLimit < 600_000n, `${r.text}\n${signed?.ending.gasLimit} ${signed?.payment.gasLimit}`);
    check('race fees: each max fee is twice the base fee plus that transaction\'s own tip', !!signed && signed.ending.maxFee === 2n * h.A.baseFee + 1_000_000_000n && signed.payment.maxFee === 2n * h.A.baseFee + 100_000_000n && signed.ending.tip === 1_000_000_000n && signed.payment.tip === 100_000_000n, `${signed?.ending.maxFee} ${signed?.payment.maxFee}`);
  }
  {
    // A node on which the ending, placed before the payment, fails once it carries a gas limit of its own:
    // only the last round, in which every way is simulated with both final limits, can show it.
    const h = harness();
    raceNodes(h);
    const s = h.A.simulate;
    const sim = (c, b, base, i) => (lib.sameAddress(c.to, acct) && b.calls.length === 2 && b.calls.indexOf(c) === 0 && BigInt(c.gas) < 8_000_000n ? { status: '0x0', gasUsed: lib.toQuantity(BigInt(c.gas)), returnData: '0x' } : s(c, b, base, i));
    h.A.simulate = sim;
    h.B.simulate = sim;
    const dir = folderAt('race-gas-final');
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    check('race gas: every way is simulated again with both final limits, and a failure there stops the race', r.code === 1 && /with the gas limits \d+ \(ending\) and \d+ \(payment\), node A simulates the payment after the ending/.test(r.text) && /nothing was signed or sent/.test(r.text) && h.A.sent.length === 0 && !live.loadState(dir).steps['race-1'], r.text);
  }
  {
    const h = harness();
    raceNodes(h);
    h.A.balances.set(agent.signer.address.toLowerCase(), 1n);
    const dir = folderAt('race-poor-agent');
    const r = await h.run(raceArgs(dir, 'race-1', ['--live']));
    check('race: an agent without the test ETH for its fee stops the race before anything is signed', r.code === 1 && r.text.includes(`${agent.signer.address} holds`) && /nothing was sent/.test(r.text) && h.A.sent.length === 0 && !live.loadState(dir).steps['race-1'], r.text);
  }
  // The steps after the ending, against the stand-ins: sign-second and refuse-second from the first folder,
  // end-uninstall and withdraw from the fresh folder.
  check('restore story: the two mandates have different salts', restore.saltOf(1) === 1n && restore.saltOf(2) === 2n);
  {
    const st = cloneState(baseState);
    for (const n of ['race-1', 'enable-1', 'race-2', 'enable-2', 'set-aside', 'refuse-disabled']) st.steps[n] = doneStep;
    const dir = folderAt('main-second', st);
    const h = harness();
    raceNodes(h);
    const terms2 = restore.mandateTerms(h.A.time);
    const H2 = lib.delegationHash(lib.buildMandate({ account: acct, agent: agent.signer.address, salt: 2n, terms: terms2 }));
    const answer = (to, data) => (data.startsWith(lib.selectorOf(lib.SIGNATURES.getDelegationHash)) ? H2 : data.startsWith(lib.selectorOf(lib.SIGNATURES.isValidSignature)) ? lib.ERC1271_MAGIC + '0'.repeat(56) : undefined);
    h.A.callAnswer = answer;
    h.B.callAnswer = answer;
    let r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'sign-second', '--live']);
    let s2 = live.loadState(dir);
    check('sign-second: a second mandate with salt 2 and a hash of its own is recorded beside the first, which is unchanged', r.code === 0 && s2.mandate2?.salt === 2n && lib.delegationHash(s2.mandate2) === H2 && H2 !== H1 && lib.delegationHash(s2.mandate) === H1 && s2.steps['sign-second']?.delegationHash === H2 && /Next step: refuse-second/.test(r.text) && h.A.sent.length === 0, r.text);
    // While the executor is still installed the redemption would succeed: the step is not sent and names what it waits for.
    r = await h.run(['--run-dir', dir, '--agent-key', agent.file, '--step', 'refuse-second', '--live']);
    check('refuse-second: not sent while the chain would still let the payment through; the step it waits for is named', r.code === 1 && /this step waits for the step "end-uninstall" of the other folder/.test(r.text) && h.A.sent.length === 0, r.text);
    const refused = { status: '0x0', gasUsed: lib.toQuantity(90_000n), returnData: lib.selectorOf('InvalidExecutor()') };
    h.A.simulate = () => refused;
    h.B.simulate = () => refused;
    let raw2 = null;
    h.A.onSend = (raw) => {
      raw2 = raw;
      const hh = lib.keccakHex(raw);
      const rc = receipt(hh, agent.signer.address.toLowerCase(), lib.ADDRESSES.delegationManager.toLowerCase(), 0n, 90_000n, 5004n);
      h.A.receipts.set(hh, rc);
      h.B.receipts.set(hh, rc);
    };
    r = await h.run(['--run-dir', dir, '--agent-key', agent.file, '--step', 'refuse-second', '--live']);
    s2 = live.loadState(dir);
    check('refuse-second: the agent presents the second mandate, not the first, and is refused for the missing executor', r.code === 0 && s2.steps['refuse-second']?.asExpected === true && /InvalidExecutor\(\)/.test(r.text) && !!raw2 && raw2.toLowerCase().includes(s2.mandate2.signature.slice(2).toLowerCase()) && !raw2.toLowerCase().includes(s2.mandate.signature.slice(2).toLowerCase()), r.text);
  }
  {
    const steps = { 'recover-1': { ...doneStep, found: [] }, 'end-disable': doneStep, 'recover-2': { ...doneStep, found: [] } };
    const dir = folderAt('fresh-ending', { ...freshState, steps, recovered: { hash: H1, delegation: mandate1 } });
    const h = harness();
    freshNodes(h, { disabled: true });
    const sends = [];
    h.A.onSend = (raw) => {
      sends.push(raw);
      const hh = lib.keccakHex(raw);
      const rc = receipt(hh, owner.signer.address.toLowerCase(), acct.toLowerCase(), 1n, 200_000n, 5005n);
      h.A.receipts.set(hh, rc);
      h.B.receipts.set(hh, rc);
    };
    let r = await h.run(['--run-dir', dir, '--agent-key', agent.file, '--step', 'end-uninstall', '--live']);
    check('end-uninstall: the owner\'s key is needed', r.code === 1 && /name the owner's key file/.test(r.text) && sends.length === 0, r.text);
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'end-uninstall', '--live']);
    check('end-uninstall: sent from the fresh folder with the owner\'s key alone', r.code === 0 && live.loadState(dir).steps['end-uninstall']?.asExpected === true && sends.length === 1 && sends[0].toLowerCase().includes(lib.selectorOf(lib.SIGNATURES.uninstallModule).slice(2)) && /Next step: withdraw/.test(r.text), r.text);
    for (const n of [h.A, h.B]) {
      const before = n.callAnswer;
      n.callAnswer = (to, data) => (data === lib.balanceOfCalldata(acct) ? '0x' + lib.word(250_000n) : before(to, data));
    }
    r = await h.run(['--run-dir', dir, '--owner-key', owner.file, '--step', 'withdraw', '--live']);
    check('withdraw: the fresh folder takes back exactly what the account holds', r.code === 0 && live.loadState(dir).steps.withdraw?.asExpected === true && sends.length === 2 && sends[1].toLowerCase().includes(lib.word(250_000n)) && sends[1].toLowerCase().includes(acct.slice(2).toLowerCase()), r.text);
  }
}

// ---------------------------------------------------------------------------
// 5. No key and no file content in any output; the sources
// ---------------------------------------------------------------------------
{
  const joined = allOutput.join('\n').toLowerCase();
  check('output: something was printed', allOutput.length > 50);
  check('output: no key and no key file content anywhere', !secretsToHide.some((s) => joined.includes(s.toLowerCase()) || joined.includes(s.toLowerCase().slice(0, 16))));
  for (const f of fs.readdirSync(RUN)) {
    const text = fs.readFileSync(path.join(RUN, f), 'utf8').toLowerCase();
    check(`run folder: ${f} holds no key`, !secretsToHide.some((s) => text.includes(s.toLowerCase())));
  }
  // Slice p34-7a: every run folder of the second story's checks (the race folders hold both signed transactions).
  const restoreFolders = fs.readdirSync(TMP).filter((d) => /^(restore-|race-|fresh-|aside|report-)/.test(d) && fs.existsSync(path.join(TMP, d, 'state.json')));
  check('run folders (second story): there are some, each with signed transactions or a recovery', restoreFolders.length >= 15, String(restoreFolders.length));
  check('run folders (second story): no state file holds a key', restoreFolders.every((d) => { const text = fs.readFileSync(path.join(TMP, d, 'state.json'), 'utf8').toLowerCase(); return !secretsToHide.some((s) => text.includes(s.toLowerCase())); }));
  for (const f of ['recover-mandate.mjs', 'story-restore.mjs', 'dry-run-restore.mjs']) {
    const src = fs.readFileSync(path.join(HERE, f), 'utf8');
    check(`source ${f}: never names the secrets folder`, !src.includes('.dev-wallet') && !src.includes('SECRETS_FOLDER'));
    check(`source ${f}: reads no environment variable`, !/process\.env/.test(src));
    check(`source ${f}: no bundler or user operation`, !/eth_sendUserOperation|bundler_|BUNDLER/.test(src));
    check(`source ${f}: reads no key file and signs no transaction`, !/readKeyFile|signTransaction|--owner-key|--agent-key/.test(src));
    check(`source ${f}: no 64-hex string (its topics are computed)`, !/0x[0-9a-fA-F]{64}/.test(src));
    if (f !== 'story-restore.mjs') check(`source ${f}: never broadcasts`, !src.includes('eth_sendRawTransaction') && !/allowSend:\s*true/.test(src));
  }
  {
    const recSrc = fs.readFileSync(path.join(HERE, 'recover-mandate.mjs'), 'utf8');
    check('source recover-mandate.mjs: says it is keyless and what it cannot know, in its header', /KEYLESS/.test(recSrc.slice(0, 1500)) && /WHAT IT CANNOT KNOW/.test(recSrc.slice(0, 3000)));
    check('source recover-mandate.mjs: every transport it builds is a reading one', (recSrc.match(/transportFor\(o\./g) ?? []).length === 2 && (recSrc.match(/allowSend: false/g) ?? []).length === 2 && recSrc.includes('deps.transportFor ?? ((url) => httpTransport(url))'));
  }
  for (const f of ['mandate-lib.mjs', 'story.mjs', 'dry-run.mjs', 'live-run.mjs', 'agent-key.mjs']) {
    const src = fs.readFileSync(path.join(HERE, f), 'utf8');
    // The secrets folder is named once, as the constant that says where a key file named by argument may lie; no source opens or lists it.
    if (f === 'mandate-lib.mjs') {
      check(`source ${f}: names the secrets folder once, as the constant for where a key file may lie`, src.split('.dev-wallet').length - 1 === 1 && src.includes("export const SECRETS_FOLDER = '.dev-wallet';"));
      check(`source ${f}: uses that constant only to compare a named file's folder`, src.split('SECRETS_FOLDER').length - 1 === 2 && src.includes('export function keyFilePlaceRefusal(file, repoRoot, secretsFolder = SECRETS_FOLDER)') && src.includes('path.dirname(resolved) === path.join(repoRoot, secretsFolder)'));
    } else {
      check(`source ${f}: never names the secrets folder`, !src.includes('.dev-wallet') && !src.includes('SECRETS_FOLDER'));
    }
    check(`source ${f}: reads no environment variable`, !/process\.env/.test(src));
    check(`source ${f}: no bundler or user operation`, !/eth_sendUserOperation|bundler_|BUNDLER/.test(src));
  }
  const liveSrc = fs.readFileSync(path.join(HERE, 'live-run.mjs'), 'utf8');
  check('source live-run.mjs: says it sends nothing by default, in its header', /BY DEFAULT IT SENDS NOTHING/.test(liveSrc.slice(0, 1200)));
  const drySrc = fs.readFileSync(path.join(HERE, 'dry-run.mjs'), 'utf8');
  check('source dry-run.mjs: never broadcasts', !drySrc.includes('eth_sendRawTransaction') && !/allowSend:\s*true/.test(drySrc));
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

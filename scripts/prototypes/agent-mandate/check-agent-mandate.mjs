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
          return { number: lib.toQuantity(n), timestamp: lib.toQuantity(node.time - (node.number - n) * 12n), baseFeePerGas: lib.toQuantity(node.baseFee), hash: '0x' + lib.word(n) };
        }
        case 'eth_getCode':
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
              return { status: r.status, gasUsed: r.gasUsed, returnData: r.returnData ?? '0x', ...(r.status === '0x0' ? { error: { data: r.returnData ?? '0x' } } : {}) };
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

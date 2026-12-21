/**
 * Phase 32 prototype (slice p32-3a's on-chain question): does Ethereum
 * Sepolia's test USDC accept an ERC-3009 authorization signed by a REGULAR
 * account (an address without code) through the bytes form of
 * transferWithAuthorization, the only settlement call the engine's x402
 * module builds? Reading Circle's source says the bytes form recovers the
 * signer for an address without code
 * (the module comment of the engine's x402 module says so, with its sources),
 * but reading a repository does not show which version a network's token
 * runs. This script asks the chain, by read-only simulation.
 *
 * Throwaway code for an evaluation; it is not part of the app, the engine or
 * `npm test`.
 *
 * Technique: the one of payment-and-mandate.mjs in this folder. One
 * eth_simulateV1 request against the real token contract on Ethereum Sepolia.
 * State overrides give the payer a token balance and set the payer's code to
 * empty (so that the answer is about a signer without code whatever anyone
 * may have done to that address). Nothing is signed for broadcast, nothing is
 * sent, and no service other than the node is contacted.
 *
 * Network: only the Sepolia JSON-RPC endpoint in NODE_URL (default the
 * public, keyless publicnode endpoint), and only the read-only methods
 * eth_chainId, eth_call, eth_getBlockByNumber and eth_simulateV1.
 *
 * Keys: the first account of the PUBLIC BIP-39 test phrase, which anyone can
 * sign for and which therefore protects nothing. Nothing from the project's
 * secrets folder is read. The signature it makes is for the simulated
 * balance only: on the real chain that account holds whatever anyone sent
 * it, and the authorization expires an hour after the simulated time.
 *
 * Run from the repository root after `npm run build`:
 *   node scripts/prototypes/personal-agent/regular-account-authorization.mjs
 * Exit status 0 when every expectation below held, 1 otherwise.
 */

import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { ChainRegistry, HdKeyring, evmKeyProvider } from '../../../packages/core/dist/index.js';
import {
  decodeRevertReason,
  domainSeparator,
  ecrecoverMatches,
  encodeFunctionCall,
  selector,
  toBytes,
  toHex,
  typedDataDigest,
  withEthereumV,
} from '../../../packages/chains-evm/dist/index.js';

const NODE_URL = process.env.NODE_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
const READ_ONLY_METHODS = new Set(['eth_chainId', 'eth_call', 'eth_getBlockByNumber', 'eth_simulateV1']);
const SEPOLIA = 11155111n;
/** Circle's test USDC on Ethereum Sepolia, the token the phase 31 demonstration uses. */
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const PUBLIC_TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
/** secp256k1's order, for the high-s twin of a signature. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const labelAddress = (label) => `0x${toHex(keccak_256(utf8ToBytes(label))).slice(26)}`;
const PAYEE = labelAddress('p32-3a prototype payee (no known key)');
const SUBMITTER = labelAddress('p32-3a prototype submitter (any address)');
const hx = (n) => `0x${BigInt(n).toString(16)}`;
const word = (n) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;

async function rpc(method, params) {
  if (!READ_ONLY_METHODS.has(method)) throw new Error(`This script sends only read-only methods; ${method} is not one.`);
  const response = await fetch(NODE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(`The node answered ${method} with an error: ${body.error.code} ${body.error.message}`);
  return body.result;
}

const TWA_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};
const TWA_BYTES = 'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)';
const TWA_VRS = 'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)';

function twaArgs(m) {
  return [
    { kind: 'address', value: m.from },
    { kind: 'address', value: m.to },
    { kind: 'uint256', value: BigInt(m.value) },
    { kind: 'uint256', value: BigInt(m.validAfter) },
    { kind: 'uint256', value: BigInt(m.validBefore) },
    { kind: 'fixedBytes', value: toBytes(m.nonce) },
  ];
}
const bytesCall = (m, signature) => toHex(encodeFunctionCall(TWA_BYTES, [...twaArgs(m), { kind: 'bytes', value: signature }]));
const vrsCall = (m, sig65) =>
  toHex(
    encodeFunctionCall(TWA_VRS, [
      ...twaArgs(m),
      { kind: 'uint256', value: BigInt(sig65[64]) },
      { kind: 'fixedBytes', value: sig65.slice(0, 32) },
      { kind: 'fixedBytes', value: sig65.slice(32, 64) },
    ]),
  );
const balanceOfCall = (holder) => `0x70a08231${holder.slice(2).toLowerCase().padStart(64, '0')}`;
/** The token keeps balances in the mapping at slot 9 (as payment-and-mandate.mjs established by its own override check). */
const balanceSlot = (holder) => toHex(keccak_256(toBytes(`0x${holder.slice(2).toLowerCase().padStart(64, '0')}${'9'.padStart(64, '0')}`)));

let failures = 0;
function expect(what, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? `  [${detail}]` : ''}`);
}

console.log(`Node: ${new URL(NODE_URL).host} (read-only methods only). Nothing is sent.`);
const chainId = BigInt(await rpc('eth_chainId', []));
if (chainId !== SEPOLIA) {
  console.log(`REFUSED: the node serves chain ${chainId}, not Ethereum Sepolia.`);
  process.exit(2);
}

// The token's own EIP-712 domain, read from the token and checked against its DOMAIN_SEPARATOR().
const readString = async (signature) => {
  const data = toBytes(await rpc('eth_call', [{ to: USDC, data: toHex(selector(signature)) }, 'latest']));
  const length = Number(BigInt(toHex(data.slice(32, 64))));
  return new TextDecoder().decode(data.slice(64, 64 + length));
};
const domain = { name: await readString('name()'), version: await readString('version()'), chainId: SEPOLIA, verifyingContract: USDC };
const onChainSeparator = await rpc('eth_call', [{ to: USDC, data: toHex(selector('DOMAIN_SEPARATOR()')) }, 'latest']);
console.log(`Token ${USDC}: name "${domain.name}", version "${domain.version}".`);
expect("the domain built from the token's name and version equals its DOMAIN_SEPARATOR()", toHex(domainSeparator(domain)) === onChainSeparator);

const latest = await rpc('eth_getBlockByNumber', ['latest', false]);
const T0 = Number(BigInt(latest.timestamp)) + 600;

const registry = new ChainRegistry();
registry.register(evmKeyProvider);
const payer = HdKeyring.fromMnemonic(PUBLIC_TEST_MNEMONIC, registry).getAccount('eip155:1');
console.log(`Payer: ${payer.address} (the public test phrase's first account; its code is set to empty and its balance to 10 test USDC by override).`);
console.log(`Payee: ${PAYEE} (no known key). Submitter: ${SUBMITTER} (any address).`);

const VALUE = 250_000n; // 0.25 test USDC, the demonstration's ordinary price
const nonceOf = (label) => toHex(keccak_256(utf8ToBytes(`p32-3a ${label} ${T0}`)));
const message = (label) => ({ from: payer.address, to: PAYEE, value: VALUE.toString(), validAfter: '0', validBefore: String(T0 + 3600), nonce: nonceOf(label) });
const sign = (m) => withEthereumV(payer.sign(typedDataDigest(domain, TWA_TYPES, 'TransferWithAuthorization', m)));

const good = message('good');
const goodSig = sign(good);
expect('offline: the 65-byte signature recovers to the payer over the token digest (the engine\'s ecrecoverMatches)', ecrecoverMatches(payer.address, typedDataDigest(domain, TWA_TYPES, 'TransferWithAuthorization', good), goodSig).valid);

// The variants, each on an authorization of its own so that a used nonce never explains a refusal.
const flipped = message('last byte changed');
const flippedSig = sign(flipped);
flippedSig[64] = flippedSig[64] === 27 ? 28 : 27;

const highS = message('high s');
const highSSig = sign(highS);
const s = BigInt(toHex(highSSig.slice(32, 64)));
highSSig.set(toBytes(word(N - s)), 32);
highSSig[64] = highSSig[64] === 27 ? 28 : 27; // the twin recovers to the same signer

const zeroOne = message('v of 0 or 1');
const zeroOneSig = sign(zeroOne);
zeroOneSig[64] -= 27;

const compact = message('64 bytes');
const compactSig = sign(compact).slice(0, 64);

const otherAmount = message('amount changed after signing');
const otherAmountSig = sign(otherAmount);
const otherAmountSent = { ...otherAmount, value: (VALUE + 1n).toString() };

const vrs = message('v r s form');
const vrsSig = sign(vrs);

const calls = [
  ['payee balance before', balanceOfCall(PAYEE)],
  ['A. bytes form, the regular account\'s 65-byte signature', bytesCall(good, goodSig)],
  ['payee balance after A', balanceOfCall(PAYEE)],
  ['B. the same authorization again (replay)', bytesCall(good, goodSig)],
  ['C. bytes form, v flipped (recovers to another address)', bytesCall(flipped, flippedSig)],
  ['D. bytes form, the high-s twin of a valid signature', bytesCall(highS, highSSig)],
  ['E. bytes form, v of 0 or 1 instead of 27 or 28', bytesCall(zeroOne, zeroOneSig)],
  ['F. bytes form, 64 bytes (r and s only)', bytesCall(compact, compactSig)],
  ['G. bytes form, the amount raised by one unit after signing', bytesCall(otherAmountSent, otherAmountSig)],
  ['H. v, r, s form, a valid signature (what x402\'s reference sends for 65 bytes)', vrsCall(vrs, vrsSig)],
  ['payee balance at the end', balanceOfCall(PAYEE)],
];
const payload = {
  blockStateCalls: [
    {
      blockOverrides: { time: hx(T0) },
      stateOverrides: {
        [payer.address]: { code: '0x' },
        [USDC]: { stateDiff: { [balanceSlot(payer.address)]: word(10_000_000n) } },
        [SUBMITTER]: { balance: hx(10n ** 18n) },
      },
      calls: calls.map(([, data]) => ({ from: SUBMITTER, to: USDC, data })),
    },
  ],
};
const [block] = await rpc('eth_simulateV1', [payload, 'latest']);
const results = block.calls.map((c, i) => {
  const ok = c.status === '0x1';
  let reason = '';
  if (!ok) {
    const data = typeof c.error?.data === 'string' ? c.error.data : c.returnData;
    try {
      reason = decodeRevertReason(toBytes(data ?? '0x')) ?? c.error?.message ?? 'reverted';
    } catch {
      reason = c.error?.message ?? 'reverted';
    }
  }
  return { label: calls[i][0], ok, reason, returnData: c.returnData, logs: c.logs ?? [] };
});
const by = (prefix) => results.find((r) => r.label.startsWith(prefix));
const balance = (r) => (r.ok ? BigInt(r.returnData) : null);

console.log('');
console.log(`Simulated on Ethereum Sepolia at the latest block, time ${T0}:`);
for (const r of results) console.log(`  ${r.ok ? 'succeeded' : 'REVERTED '}  ${r.label}${r.ok ? '' : `: ${r.reason}`}`);
console.log('');

const before = balance(by('payee balance before'));
const afterA = balance(by('payee balance after A'));
const end = balance(by('payee balance at the end'));
expect('A succeeds: the bytes form accepts a regular account\'s 65-byte signature', by('A.').ok);
expect('  and moves exactly 0.25 test USDC to the payee', before !== null && afterA !== null && afterA - before === VALUE, `${before} -> ${afterA}`);
expect('B reverts: the same authorization cannot be used twice', !by('B.').ok, by('B.').reason);
expect('C reverts: a signature that recovers to another address', !by('C.').ok, by('C.').reason);
expect('D reverts: the high-s twin (the engine refuses it too)', !by('D.').ok, by('D.').reason);
expect('E reverts: v of 0 or 1 (the engine refuses it too)', !by('E.').ok, by('E.').reason);
expect('F reverts: 64 bytes (the engine refuses it too)', !by('F.').ok, by('F.').reason);
expect('G reverts: the amount changed after signing', !by('G.').ok, by('G.').reason);
expect('H succeeds: the v, r, s form accepts the same kind of signature', by('H.').ok, by('H.').reason);
expect('  at the end the payee received exactly two payments (A and H)', before !== null && end !== null && end - before === 2n * VALUE, `${before} -> ${end}`);

console.log('');
console.log(failures === 0 ? 'Every expectation held.' : `${failures} expectation(s) did not hold.`);
process.exit(failures === 0 ? 0 : 1);

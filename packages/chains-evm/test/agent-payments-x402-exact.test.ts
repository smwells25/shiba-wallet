import { describe, expect, it } from 'vitest';
import { Interface, TypedDataEncoder, Wallet, id, verifyTypedData } from 'ethers';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { evmAccountFromPrivateKey, type DerivedAccount } from '@shiba-wallet/core';
import {
  ERC3009_AUTHORIZATION_STATE_SELECTOR,
  ERC3009_AUTHORIZATION_STATE_SIGNATURE,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPEHASH,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
  X402_EXACT_PROTOCOL_ID,
  X402_PAYMENT_SIGNATURE_HEADER,
  X402_SECP256K1_HALF_N,
  TRANSFER_TOPIC,
  addressTopic,
  createAgentPaymentRegistry,
  decodeX402SettlementCall,
  createPersonalAgentProtocol,
  createX402ExactProtocol,
  decodeX402Header,
  encodePoppyApproval,
  encodeX402Header,
  encodeX402SettlementResponse,
  parsePersonalAgentApprovalRequired,
  parseX402PaymentPayload,
  parseX402PaymentRequired,
  parseX402SettlementResponse,
  personalAgentApprovalDigest,
  typeHash,
  typedDataDigest,
  x402AuthorizationStateCall,
  x402TransferAuthorizationDigest,
  readX402ExactRequirements,
  verifyX402SettlementReceipt,
  type AgentTypedData,
  type AgentWalletRequest,
  type MerchantAnswer,
  type X402Eip3009Authorization,
  type X402ExactRequirements,
  type X402PaymentPayload,
  type X402PaymentRequired,
  type X402PaymentRequirements,
  type X402SettlementReceipt,
} from '../src/index.js';
import { toBytes, toHex, toWord } from '../src/encoding.js';
import { ecrecoverMatches, wrapErc6492Signature } from '../src/erc6492.js';
import type { JsonRpcTransport } from '../src/rpc.js';
import { KERNEL_V3_3 } from '../src/kernel-account.js';
import {
  FakeChain,
  KERNEL_ACCOUNT,
  OTHER_TOKEN,
  PAYEE,
  SEPOLIA,
  USDC,
  labelAddress,
  signAsKernel,
  testOwner,
} from './agent-payments-helpers.js';

const NOW = Date.parse('2026-12-19T12:00:00Z') / 1000;
const NONCE = new Uint8Array(32).map((_, i) => i + 1);
const WINDOW = { validAfter: NOW - 30, validBefore: NOW + 60 };

/**
 * The example PAYMENT-REQUIRED and PAYMENT-RESPONSE header values of
 * specs/transports-v2/http.md (lines 22 and 123 at x402 commit 60254227),
 * split into lines of 76 characters here.
 */
const SPEC_PAYMENT_REQUIRED_HEADER = [
  'eyJ4NDAyVmVyc2lvbiI6MiwiZXJyb3IiOiJQQVlNRU5ULVNJR05BVFVSRSBoZWFkZXIgaXMgcmVx',
  'dWlyZWQiLCJyZXNvdXJjZSI6eyJ1cmwiOiJodHRwczovL2FwaS5leGFtcGxlLmNvbS9wcmVtaXVt',
  'LWRhdGEiLCJkZXNjcmlwdGlvbiI6IkFjY2VzcyB0byBwcmVtaXVtIG1hcmtldCBkYXRhIiwibWlt',
  'ZVR5cGUiOiJhcHBsaWNhdGlvbi9qc29uIn0sImFjY2VwdHMiOlt7InNjaGVtZSI6ImV4YWN0Iiwi',
  'bmV0d29yayI6ImVpcDE1NTo4NDUzMiIsImFtb3VudCI6IjEwMDAwIiwiYXNzZXQiOiIweDAzNkNi',
  'RDUzODQyYzU0MjY2MzRlNzkyOTU0MWVDMjMxOGYzZENGN2UiLCJwYXlUbyI6IjB4MjA5NjkzQmM2',
  'YWZjMEM1MzI4YkEzNkZhRjAzQzUxNEVGMzEyMjg3QyIsIm1heFRpbWVvdXRTZWNvbmRzIjo2MCwi',
  'ZXh0cmEiOnsibmFtZSI6IlVTREMiLCJ2ZXJzaW9uIjoiMiJ9fV19',
].join('');
const SPEC_PAYMENT_RESPONSE_HEADER = [
  'eyJzdWNjZXNzIjp0cnVlLCJ0cmFuc2FjdGlvbiI6IjB4MTIzNDU2Nzg5MGFiY2RlZjEyMzQ1Njc4',
  'OTBhYmNkZWYxMjM0NTY3ODkwYWJjZGVmMTIzNDU2Nzg5MGFiY2RlZiIsIm5ldHdvcmsiOiJlaXAx',
  'NTU6ODQ1MzIiLCJwYXllciI6IjB4ODU3YjA2NTE5RTkxZTNBNTQ1Mzg3OTFiRGJiMEUyMjM3M2Uz',
  'NmI2NiJ9',
].join('');

function requirementsWith(over: Partial<X402PaymentRequirements> = {}, extra: Record<string, unknown> = {}): X402PaymentRequirements {
  return {
    scheme: 'exact',
    network: 'eip155:11155111',
    amount: '1500000',
    asset: USDC,
    payTo: PAYEE,
    maxTimeoutSeconds: 120,
    extra: { name: 'USDC', version: '2', ...extra },
    ...over,
  };
}

function paymentRequiredWith(accepts: X402PaymentRequirements[] = [requirementsWith()], over: Partial<X402PaymentRequired> = {}): X402PaymentRequired {
  return {
    x402Version: 2,
    error: 'PAYMENT-SIGNATURE header is required',
    resource: { url: 'http://127.0.0.1:8402/buy/treats', description: 'A bag of treats' },
    accepts,
    ...over,
  };
}

function answerWith(paymentRequired: unknown = paymentRequiredWith()): MerchantAnswer {
  return { status: 402, headers: { 'payment-required': encodeX402Header(paymentRequired) }, body: {} };
}

const protocol = createX402ExactProtocol();
const own = requirementsOf(requirementsWith());

function requirementsOf(entry: X402PaymentRequirements): X402ExactRequirements {
  const read = readX402ExactRequirements(entry, SEPOLIA);
  if (typeof read === 'string') throw new Error(read);
  return read;
}

function asWalletSees(request: AgentWalletRequest): AgentTypedData {
  if (request.method !== 'eth_signTypedData_v4') throw new Error('not a typed-data request');
  const parsed = JSON.parse(request.params[1]) as AgentTypedData & { domain: { chainId: number } };
  return { ...parsed, domain: { ...parsed.domain, chainId: BigInt(parsed.domain.chainId) } };
}

/** Path 2: the agent builds, the wallet reads and signs, the agent hands back. */
async function signPayment(options: { deployed?: boolean; balance?: bigint; agentAnswer?: MerchantAnswer } = {}) {
  const chain = new FakeChain();
  const owner = testOwner();
  const account = chain.addKernel(owner, options.deployed ?? true, options.balance ?? 10_000_000n);
  const answer = options.agentAnswer ?? answerWith();
  const context = { payer: account, now: NOW, nonce: NONCE, window: WINDOW };
  const [request] = protocol.buildWalletRequests(answer, context);
  const typed = asWalletSees(request!);
  const terms = protocol.readSigningRequest(typed, { signer: account });
  // What a wallet signs: the digest of the typed data exactly as it arrived.
  const digest = typedDataDigest(typed.domain, typed.types, typed.primaryType, typed.message);
  const signed = await signAsKernel(chain, owner, digest);
  const back = protocol.handBack(answer, request!, toHex(signed.signature), context);
  return { chain, owner, account, request: request!, typed, terms, signed, back };
}

function verifyWith(chain: FakeChain, headers: Record<string, string>, now = NOW, offer: MerchantAnswer = answerWith()) {
  return protocol.verify(offer, { kind: 'headers', headers }, { transport: chain.transport, now });
}

/** Re-encodes the agent's payload after `change`, as a tampering agent could. */
function tampered(back: { headers: Readonly<Record<string, string>> }, change: (p: X402PaymentPayload) => void): Record<string, string> {
  const payload = parseX402PaymentPayload(decodeX402Header(back.headers[X402_PAYMENT_SIGNATURE_HEADER]!, 'test'));
  change(payload);
  return { [X402_PAYMENT_SIGNATURE_HEADER]: encodeX402Header(payload) };
}

describe('x402-exact module: message shapes from the specification', () => {
  it("decodes the specification's PAYMENT-REQUIRED example and re-encodes it byte for byte", () => {
    const decoded = decodeX402Header(SPEC_PAYMENT_REQUIRED_HEADER, 'PAYMENT-REQUIRED');
    expect(decoded).toEqual({
      x402Version: 2,
      error: 'PAYMENT-SIGNATURE header is required',
      resource: { url: 'https://api.example.com/premium-data', description: 'Access to premium market data', mimeType: 'application/json' },
      accepts: [
        {
          scheme: 'exact',
          network: 'eip155:84532',
          amount: '10000',
          asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
          payTo: '0x209693Bc6afc0C5328bA36FaF03C514EF312287C',
          maxTimeoutSeconds: 60,
          extra: { name: 'USDC', version: '2' },
        },
      ],
    });
    expect(parseX402PaymentRequired(decoded)).toEqual(decoded);
    expect(encodeX402Header(decoded)).toBe(SPEC_PAYMENT_REQUIRED_HEADER);
    // Its network is Base Sepolia, which this module (Ethereum Sepolia only) refuses.
    const answer = { status: 402, headers: { 'PAYMENT-REQUIRED': SPEC_PAYMENT_REQUIRED_HEADER } };
    expect(() => protocol.buildWalletRequests(answer, { payer: KERNEL_ACCOUNT, now: NOW, nonce: NONCE, window: WINDOW })).toThrow(
      /network eip155:84532 is not eip155:11155111/,
    );
  });

  it("decodes the specification's PAYMENT-RESPONSE example and writes it back the same", () => {
    const decoded = parseX402SettlementResponse(decodeX402Header(SPEC_PAYMENT_RESPONSE_HEADER, 'PAYMENT-RESPONSE'));
    expect(decoded).toEqual({
      success: true,
      transaction: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      network: 'eip155:84532',
      payer: '0x857b06519E91e3A54538791bDbb0E22373e36b66',
    });
    expect(encodeX402SettlementResponse(decoded)).toBe(SPEC_PAYMENT_RESPONSE_HEADER);
    expect(() => parseX402SettlementResponse({ ...decoded, settled: true })).toThrow(/unknown member "settled"/);
    expect(() => parseX402SettlementResponse({ success: true, network: 'eip155:1' })).toThrow(/missing its "transaction"/);
  });

  it('reads PaymentRequired and PaymentPayload strictly', () => {
    expect(() => parseX402PaymentRequired({ ...paymentRequiredWith(), x402Version: 1 })).toThrow(/only 2/);
    expect(() => parseX402PaymentRequired({ ...paymentRequiredWith(), note: 'x' })).toThrow(/unknown member "note"/);
    expect(() => parseX402PaymentRequired({ ...paymentRequiredWith(), accepts: [] })).toThrow(/non-empty/);
    expect(() => parseX402PaymentRequired(paymentRequiredWith([{ ...requirementsWith(), price: 1 } as never]))).toThrow(/unknown member "price"/);
    expect(() => parseX402PaymentRequired(paymentRequiredWith([{ ...requirementsWith(), maxTimeoutSeconds: '60' } as never]))).toThrow(
      /maxTimeoutSeconds must be a number/,
    );
    expect(() => parseX402PaymentRequired({ ...paymentRequiredWith(), resource: { description: 'no url' } })).toThrow(/missing its "url"/);
    expect(() => parseX402PaymentPayload({ x402Version: 2, accepted: requirementsWith(), payload: { signature: '0x' } })).toThrow(
      /missing its "authorization"/,
    );
  });

  it('refuses a header that is not canonical base64 of UTF-8 JSON', () => {
    expect(() => decodeX402Header('e30', 'PAYMENT-REQUIRED')).toThrow(/base64/);
    expect(() => decodeX402Header('e31=', 'PAYMENT-REQUIRED')).toThrow(/canonical/);
    expect(() => decodeX402Header('e30= ', 'PAYMENT-REQUIRED')).toThrow(/base64/);
    expect(() => decodeX402Header('//4=', 'PAYMENT-REQUIRED')).toThrow(/UTF-8/);
    expect(() => decodeX402Header('e2E=', 'PAYMENT-REQUIRED')).toThrow(/JSON/);
    expect(decodeX402Header('e30=', 'PAYMENT-REQUIRED')).toEqual({});
  });
});

describe('x402-exact module: ERC-3009 constants, computed', () => {
  it('pins the settlement selector, computed from the bytes-signature parameter list of EIP3009.sol', () => {
    expect(ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE).toBe(
      'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)',
    );
    expect(ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR).toBe('0xcf092995');
    expect(ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR).toBe(id(ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE).slice(0, 10));
    // The v, r, s form of ERC-3009 has another selector; the module never builds it.
    expect(id('transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)').slice(0, 10)).toBe('0xe3ee160e');
  });

  it('pins the authorizationState selector and the type hash of sol line 35', () => {
    expect(ERC3009_AUTHORIZATION_STATE_SELECTOR).toBe('0xe94a0102');
    expect(ERC3009_AUTHORIZATION_STATE_SELECTOR).toBe(id(ERC3009_AUTHORIZATION_STATE_SIGNATURE).slice(0, 10));
    const typeString =
      'TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)';
    expect(id(typeString)).toBe(ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPEHASH);
    expect(toHex(typeHash(ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES, ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE))).toBe(
      ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPEHASH,
    );
  });

  it('the digest equals ethers TypedDataEncoder over the token domain', () => {
    const auth: X402Eip3009Authorization = {
      from: KERNEL_ACCOUNT, to: PAYEE, value: '1500000', validAfter: String(WINDOW.validAfter), validBefore: String(WINDOW.validBefore), nonce: toHex(NONCE),
    };
    const reference = TypedDataEncoder.hash(
      { name: 'USDC', version: '2', chainId: SEPOLIA, verifyingContract: USDC },
      ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
      auth,
    );
    expect(toHex(x402TransferAuthorizationDigest(own, auth))).toBe(reference);
  });
});

describe('x402-exact module: three sides against one another', () => {
  it('the agent builds one authorization; the wallet reads its terms (no item, no merchant)', async () => {
    const { request, terms, account, typed } = await signPayment();
    expect(request.purpose).toBe('pay');
    expect(request.method).toBe('eth_signTypedData_v4');
    expect(typed.domain).toEqual({ name: 'USDC', version: '2', chainId: SEPOLIA, verifyingContract: USDC });
    expect(typed.message).toEqual({
      from: account,
      to: PAYEE,
      value: '1500000',
      validAfter: String(WINDOW.validAfter),
      validBefore: String(WINDOW.validBefore),
      nonce: toHex(NONCE),
    });
    expect(terms).toEqual({
      protocol: X402_EXACT_PROTOCOL_ID,
      chain: 'eip155:11155111',
      asset: `eip155:11155111/erc20:${USDC}`,
      amount: 1_500_000n,
      payee: PAYEE,
      payer: account,
      validAfter: WINDOW.validAfter,
      expiresAt: WINDOW.validBefore,
      reference: null,
    });
    expect(terms).not.toHaveProperty('item');
    expect(terms).not.toHaveProperty('merchant');
    expect(protocol.matchesPayment(terms!, [], { sender: account, now: NOW })).toBe(false);
  });

  it('the hand-back is a PAYMENT-SIGNATURE payload of the shape of the specification', async () => {
    const { back, signed, account } = await signPayment();
    expect(Object.keys(back.headers)).toEqual([X402_PAYMENT_SIGNATURE_HEADER]);
    const payload = decodeX402Header(back.headers[X402_PAYMENT_SIGNATURE_HEADER]!, 'test');
    expect(payload).toEqual({
      x402Version: 2,
      resource: paymentRequiredWith().resource,
      accepted: requirementsWith(),
      payload: {
        signature: toHex(signed.signature),
        authorization: {
          from: account, to: PAYEE, value: '1500000', validAfter: String(WINDOW.validAfter), validBefore: String(WINDOW.validBefore), nonce: toHex(NONCE),
        },
      },
    });
    expect(Object.keys(payload as object)).toEqual(['x402Version', 'resource', 'accepted', 'payload']);
  });

  it('the merchant verifies through ERC-1271 and gets the settlement call and the nonce check', async () => {
    const { chain, back, signed, account } = await signPayment();
    const verification = await verifyWith(chain, back.headers);
    expect(verification).toMatchObject({ valid: true, what: 'authorization', payer: KERNEL_ACCOUNT, payerKind: 'smart-account' });
    if (!verification.valid) throw new Error('unreachable');
    expect(verification.terms).toMatchObject({ amount: 1_500_000n, payee: PAYEE, reference: null });
    const settlement = verification.settlement!;
    expect(settlement.call.to).toBe(USDC);
    expect(settlement.call.value).toBe(0n);
    const reference = new Interface([
      'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
    ]).encodeFunctionData('transferWithAuthorization', [
      account, PAYEE, 1_500_000n, WINDOW.validAfter, WINDOW.validBefore, toHex(NONCE), toHex(signed.signature),
    ]);
    expect(toHex(settlement.call.data)).toBe(reference);
    expect(toHex(settlement.call.data).slice(0, 10)).toBe('0xcf092995');
    const check = settlement.checks[0]!;
    expect(toHex(check.data)).toBe(
      new Interface(['function authorizationState(address authorizer, bytes32 nonce) view returns (bool)']).encodeFunctionData(
        'authorizationState',
        [account, toHex(NONCE)],
      ),
    );
    expect(toHex(x402AuthorizationStateCall(USDC, account, toHex(NONCE)).data)).toBe(toHex(check.data));
  });
});

describe('x402-exact module: negative controls', () => {
  it('refuses a changed amount, payee or token, and requirements that are not the merchant own', async () => {
    const { chain, back } = await signPayment();
    const cases: [string, (p: X402PaymentPayload) => void, RegExp][] = [
      ['amount', (p) => { p.payload.authorization.value = '1500001'; }, /another amount/],
      ['payee', (p) => { p.payload.authorization.to = OTHER_TOKEN; }, /another recipient/],
      ['token', (p) => { p.accepted.asset = OTHER_TOKEN; }, /not this merchant's own/],
      ['accepted amount', (p) => { p.accepted.amount = '1'; p.payload.authorization.value = '1'; }, /not this merchant's own/],
      ['accepted timeout', (p) => { p.accepted.maxTimeoutSeconds = 9999; }, /not this merchant's own/],
      ['accepted extra', (p) => { p.accepted.extra = { name: 'USD Coin', version: '2' }; }, /not this merchant's own/],
      ['window moved', (p) => { p.payload.authorization.validBefore = String(WINDOW.validBefore + 1); }, /does not accept the signature/],
      ['nonce changed', (p) => { p.payload.authorization.nonce = '0x' + '00'.repeat(32); }, /does not accept the signature/],
    ];
    for (const [what, change, reason] of cases) {
      expect(await verifyWith(chain, tampered(back, change)), what).toMatchObject({ valid: false, reason: expect.stringMatching(reason) });
    }
  });

  it('refuses an authorization whose token domain differs from the merchant own (another token signed)', async () => {
    const otherToken = paymentRequiredWith([requirementsWith({ asset: OTHER_TOKEN })]);
    const { chain, back } = await signPayment({ agentAnswer: answerWith(otherToken) });
    // The merchant's own offer is for USDC; the payload names the other token.
    expect(await verifyWith(chain, back.headers)).toMatchObject({ valid: false, reason: expect.stringMatching(/not this merchant's own/) });
    // The same payload with the merchant's own requirements put back: the signature was over the other token's domain.
    const restored = tampered(back, (p) => { p.accepted = requirementsWith(); });
    expect(await verifyWith(chain, restored)).toMatchObject({ valid: false, reason: expect.stringMatching(/does not accept the signature/) });
  });

  it('refuses an expired or not-yet-valid window, and one longer than the merchant allows', async () => {
    const { chain, back } = await signPayment();
    expect(await verifyWith(chain, back.headers, WINDOW.validBefore)).toMatchObject({ valid: false, reason: expect.stringMatching(/expired/) });
    expect(await verifyWith(chain, back.headers, WINDOW.validAfter)).toMatchObject({ valid: false, reason: expect.stringMatching(/not valid yet/) });
    expect((await verifyWith(chain, back.headers, WINDOW.validBefore - 1)).valid).toBe(true);
    expect((await verifyWith(chain, back.headers, WINDOW.validAfter + 1)).valid).toBe(true);
    const short = answerWith(paymentRequiredWith([requirementsWith({ maxTimeoutSeconds: 30 })]));
    expect(await verifyWith(chain, tampered(back, (p) => { p.accepted.maxTimeoutSeconds = 30; }), NOW, short)).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/longer than this merchant allows/),
    });
    const ctx = (window: { validAfter: number; validBefore: number }) => ({ payer: KERNEL_ACCOUNT, now: NOW, nonce: NONCE, window });
    expect(() => protocol.buildWalletRequests(answerWith(), ctx({ validAfter: NOW - 10, validBefore: NOW }))).toThrow(/already ended/);
    expect(() => protocol.buildWalletRequests(answerWith(), ctx({ validAfter: NOW + 1, validBefore: NOW + 60 }))).toThrow(/already have started/);
    expect(() => protocol.buildWalletRequests(answerWith(), ctx({ validAfter: NOW, validBefore: NOW + 121 }))).toThrow(/120-second limit/);
    expect(() => protocol.buildWalletRequests(answerWith(), ctx({ validAfter: NOW + 5, validBefore: NOW + 5 }))).toThrow(/ends before/);
    expect(() => protocol.buildWalletRequests(answerWith(), { payer: KERNEL_ACCOUNT, now: NOW, window: WINDOW })).toThrow(/32-byte random nonce/);
    expect(() => protocol.buildWalletRequests(answerWith(), { payer: KERNEL_ACCOUNT, now: NOW, nonce: NONCE })).toThrow(/validity window/);
  });

  it("refuses another account's signature", async () => {
    const { chain, back, typed } = await signPayment();
    const intruder = testOwner(1);
    const digest = x402TransferAuthorizationDigest(own, typed.message as unknown as X402Eip3009Authorization);
    // The intruder signs the same authorization in the Kernel format, for the user's account.
    const forged = toHex(
      (await import('../src/kernel-account.js'))
        .createKernelAccountSpec({ node: async () => '0x' })
        .signErc1271!(intruder, digest, { chainId: SEPOLIA, account: KERNEL_ACCOUNT }),
    );
    expect(await verifyWith(chain, tampered(back, (p) => { p.payload.signature = forged; }))).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/does not accept the signature \(rejected/),
    });
    // The intruder's own deployed account signs for itself; the authorization still names the user's account.
    chain.addKernel(intruder, true, 10_000_000n);
    const ownSig = toHex((await signAsKernel(chain, intruder, digest)).signature);
    expect(await verifyWith(chain, tampered(back, (p) => { p.payload.signature = ownSig; }))).toMatchObject({ valid: false });
  });

  it('refuses an ERC-6492-wrapped signature (an account not yet deployed)', async () => {
    const { chain, back, signed } = await signPayment({ deployed: false });
    expect(signed.erc6492).toBe(true);
    expect(await verifyWith(chain, back.headers)).toMatchObject({ valid: false, reason: expect.stringMatching(/wrapped as ERC-6492/) });
    // Wrapping a deployed account's valid signature is refused the same way.
    const deployed = await signPayment();
    const wrapped = toHex(
      wrapErc6492Signature({ factory: KERNEL_V3_3.metaFactory, factoryData: new Uint8Array([1]), signature: deployed.signed.signature }),
    );
    expect(await verifyWith(deployed.chain, tampered(deployed.back, (p) => { p.payload.signature = wrapped; }))).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/ERC-6492/),
    });
  });

  it('refuses a second use of the same nonce, read through authorizationState', async () => {
    const { chain, back, account } = await signPayment();
    expect((await verifyWith(chain, back.headers)).valid).toBe(true);
    // The settlement went through: the token marks the nonce used (sol lines 332-336).
    chain.usedNonces.add(`${account}:${toHex(NONCE)}`.toLowerCase());
    expect(await verifyWith(chain, back.headers)).toMatchObject({ valid: false, reason: expect.stringMatching(/already been used/) });
  });

  it('refuses a smart-account signature for a payer that has no code, and a payer without the amount', async () => {
    const { chain, back } = await signPayment();
    chain.accounts.clear();
    // With no code at the payer the regular-account rules apply, and the 86-byte Kernel signature is not 65 bytes.
    expect(await verifyWith(chain, back.headers)).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/no contract code \(a regular account\), so its signature must be exactly 65 bytes .*this one is 86 bytes/),
    });
    const poor = await signPayment({ balance: 1_499_999n });
    expect(await verifyWith(poor.chain, poor.back.headers)).toMatchObject({ valid: false, reason: expect.stringMatching(/does not hold/) });
  });

  it('the agent refuses another chain, scheme, method or flow, extensions, and an ambiguous choice', () => {
    const ctx = { payer: KERNEL_ACCOUNT, now: NOW, nonce: NONCE, window: WINDOW };
    const build = (pr: X402PaymentRequired) => () => protocol.buildWalletRequests(answerWith(pr), ctx);
    expect(build(paymentRequiredWith([requirementsWith({ network: 'eip155:1' })]))).toThrow(/network eip155:1 is not/);
    expect(build(paymentRequiredWith([requirementsWith({ scheme: 'upto' })]))).toThrow(/scheme "upto"/);
    expect(build(paymentRequiredWith([requirementsWith({}, { assetTransferMethod: 'permit2' })]))).toThrow(/permit2/);
    expect(build(paymentRequiredWith([requirementsWith({}, { paymentFlow: 'upfront' })]))).toThrow(/upfront/);
    expect(build(paymentRequiredWith([requirementsWith({}, { colour: 'red' })]))).toThrow(/extra.colour/);
    expect(build(paymentRequiredWith([requirementsWith({ extra: {} })]))).toThrow(/extra.name/);
    expect(build(paymentRequiredWith([requirementsWith({ asset: 'USD' })]))).toThrow(/20-byte/);
    expect(build(paymentRequiredWith([requirementsWith({ payTo: 'merchant' })]))).toThrow(/20-byte/);
    expect(build(paymentRequiredWith([requirementsWith({ amount: '1.5' })]))).toThrow(/decimal/);
    expect(build(paymentRequiredWith(undefined, { extensions: { bazaar: {} } }))).toThrow(/extensions/);
    expect(build(paymentRequiredWith([requirementsWith(), requirementsWith({ amount: '2' })]))).toThrow(/More than one/);
    // An entry it cannot pay is skipped when another qualifies; an explicit eip3009 and authorization are accepted.
    const mixed = paymentRequiredWith([requirementsWith({ network: 'eip155:1' }), requirementsWith({}, { assetTransferMethod: 'eip3009', paymentFlow: 'authorization' })]);
    expect(build(mixed)()).toHaveLength(1);
    expect(() => protocol.buildWalletRequests({ status: 200, headers: {} }, ctx)).toThrow(/HTTP 200/);
    expect(() => protocol.buildWalletRequests({ status: 402, headers: {} }, ctx)).toThrow(/no PAYMENT-REQUIRED/);
    expect(() =>
      protocol.buildWalletRequests({ status: 402, headers: { 'PAYMENT-REQUIRED': 'e30=', 'payment-required': 'e30=' } }, ctx),
    ).toThrow(/more than once/);
    expect(() => createX402ExactProtocol({ chainId: 1n }).buildWalletRequests(answerWith(), ctx)).toThrow(/is not eip155:1/);
  });

  it('the wallet reads nothing from a look-alike type definition, another chain or another signer', async () => {
    const { typed, account } = await signPayment();
    const signer = { signer: account };
    expect(protocol.readSigningRequest(typed, signer)).not.toBeNull();
    const fields = typed.types.TransferWithAuthorization!;
    const withFields = (f: typeof fields): AgentTypedData => ({ ...typed, types: { ...typed.types, TransferWithAuthorization: f } });
    const swapped = [...fields];
    [swapped[3], swapped[4]] = [swapped[4]!, swapped[3]!];
    const lookAlikes: [string, AgentTypedData, { signer: string }?][] = [
      ['extra field', withFields([...fields, { name: 'memo', type: 'string' }])],
      ['renamed field', withFields(fields.map((f) => (f.name === 'to' ? { ...f, name: 'recipient' } : f)))],
      ['reordered fields', withFields(swapped)],
      ['retyped field', withFields(fields.map((f) => (f.name === 'nonce' ? { ...f, type: 'uint256' } : f)))],
      ['receive variant', { ...typed, primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: fields } }],
      ['another chain', { ...typed, domain: { ...typed.domain, chainId: 1n } }],
      ['no verifying contract', { ...typed, domain: { name: 'USDC', version: '2', chainId: SEPOLIA } }],
      ['salt in domain', { ...typed, domain: { ...typed.domain, salt: '0x' + '00'.repeat(32) } }],
      ['validBefore beyond 2^53', { ...typed, message: { ...typed.message, validBefore: '9007199254740992' } }],
      ['zero value', { ...typed, message: { ...typed.message, value: '0' } }],
      ['another signer', typed, { signer: PAYEE }],
    ];
    for (const [what, request, context] of lookAlikes) expect(protocol.readSigningRequest(request, context ?? signer), what).toBeNull();
  });
});

describe('cross-protocol controls', () => {
  const poppy = createPersonalAgentProtocol();
  const operationBody = {
    error: 'approval_required',
    operation: {
      operation_id: 'ord_7',
      revision: 'r1',
      terms: {
        company: 'Shiba Supply Co.',
        shop: 'Bark & Mortar',
        item: 'A bag of treats',
        quantity: 1,
        payment: { chain: 'eip155:11155111', token: USDC, amount: '1500000', payee: PAYEE },
        approval_signature: 'required',
      },
      expires_at: '2026-12-19T12:15:00Z',
    },
  };
  const poppyAnswer: MerchantAnswer = { status: 403, headers: {}, body: operationBody };

  it('an approval signature cannot pass as an ERC-3009 authorization for the same amount and payee', async () => {
    const { chain, back, owner } = await signPayment();
    const approvalSig = (await signAsKernel(chain, owner, personalAgentApprovalDigest(parsePersonalAgentApprovalRequired(operationBody)))).signature;
    const swapped = tampered(back, (p) => { p.payload.signature = toHex(approvalSig); });
    expect(await verifyWith(chain, swapped)).toMatchObject({ valid: false, reason: expect.stringMatching(/does not accept the signature/) });
    expect((await verifyWith(chain, back.headers)).valid).toBe(true);
  });

  it('an ERC-3009 authorization signature cannot pass as an approval', async () => {
    const { chain, signed, account } = await signPayment();
    const header = encodePoppyApproval({ operationId: 'ord_7', revision: 'r1', account: `eip155:11155111:${account}`, signature: signed.signature });
    const result = await poppy.verify(poppyAnswer, { kind: 'headers', headers: { 'Poppy-Approval': header } }, { transport: chain.transport, now: NOW });
    expect(result).toMatchObject({ valid: false, reason: expect.stringMatching(/does not verify/) });
    // The right signature for the same operation passes, so the refusal is about the signature.
    const owner = testOwner();
    const right = (await signAsKernel(chain, owner, personalAgentApprovalDigest(parsePersonalAgentApprovalRequired(operationBody)))).signature;
    const ok = encodePoppyApproval({ operationId: 'ord_7', revision: 'r1', account: `eip155:11155111:${account}`, signature: right });
    expect((await poppy.verify(poppyAnswer, { kind: 'headers', headers: { 'Poppy-Approval': ok } }, { transport: chain.transport, now: NOW })).valid).toBe(true);
  });

  it('through the registry, each request is recognised by exactly one module', async () => {
    const registry = createAgentPaymentRegistry([poppy, protocol]);
    expect(registry.list().map((m) => m.id)).toEqual(['personal-agent-protocol', 'x402-exact']);
    const { typed, account } = await signPayment();
    expect(registry.readSigningRequest(typed, { signer: account })?.protocol).toBe(X402_EXACT_PROTOCOL_ID);
    const [approve] = poppy.buildWalletRequests(poppyAnswer, { payer: account, now: NOW });
    const approval = asWalletSees(approve!);
    expect(registry.readSigningRequest(approval, { signer: account })?.protocol).toBe('personal-agent-protocol');
    expect(protocol.readSigningRequest(approval, { signer: account })).toBeNull();
    expect(poppy.readSigningRequest(typed, { signer: account })).toBeNull();
    // The two digests differ for the same amount and payee.
    expect(toHex(personalAgentApprovalDigest(parsePersonalAgentApprovalRequired(operationBody)))).not.toBe(
      toHex(x402TransferAuthorizationDigest(own, typed.message as unknown as X402Eip3009Authorization)),
    );
    expect(toBytes(toHex(NONCE))).toEqual(NONCE);
  });
});

describe('x402-exact module: the settlement call read back, and the receipt (phase 31 step 8)', () => {
  const SUBMITTER = labelAddress('agent-payments test settlement submitter');

  async function settled() {
    const { chain, back, signed, account } = await signPayment();
    const verification = await verifyWith(chain, back.headers);
    if (!verification.valid) throw new Error(verification.reason);
    const call = verification.settlement!.call;
    const expected = { call, sender: SUBMITTER, payer: account, payee: PAYEE, amount: 1_500_000n };
    const receipt: X402SettlementReceipt = {
      transactionHash: '0x' + 'ab'.repeat(32),
      status: 'success',
      from: SUBMITTER,
      to: USDC,
      logs: [{ address: USDC, topics: [TRANSFER_TOPIC, addressTopic(account), addressTopic(PAYEE)], data: toHex(toWord(1_500_000n)) }],
    };
    // What the token does when the transaction succeeds: the nonce is used.
    chain.usedNonces.add(`${account}:${toHex(NONCE)}`.toLowerCase());
    return { chain, call, expected, receipt, signed, account };
  }

  it('reads the settlement call back exactly as the module wrote it', async () => {
    const { call, signed, account } = await settled();
    const read = decodeX402SettlementCall(call.data);
    expect(read.authorization).toEqual({
      from: account, to: PAYEE, value: '1500000', validAfter: String(WINDOW.validAfter), validBefore: String(WINDOW.validBefore), nonce: toHex(NONCE),
    });
    expect(toHex(read.signature)).toBe(toHex(signed.signature));
    // Cross-checked with an independent decoder.
    const decoded = new Interface([
      'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
    ]).decodeFunctionData('transferWithAuthorization', toHex(call.data));
    expect(decoded[0]).toBe(account);
    expect(decoded[1]).toBe(PAYEE);
    expect(decoded[6]).toBe(toHex(signed.signature));
  });

  it('refuses call data in any other layout', async () => {
    const { call } = await settled();
    const data = call.data;
    const changed = (edit: (copy: Uint8Array) => Uint8Array) => () => decodeX402SettlementCall(edit(new Uint8Array(data)));
    expect(changed((c) => { c[0] = 0xe3; return c; })).toThrow(/is not transferWithAuthorization/);
    expect(changed((c) => { c[4] = 1; return c; })).toThrow(/from is not an address/);
    expect(changed((c) => { c[4 + 6 * 32 + 31] = 0xc0; return c; })).toThrow(/does not place its signature/);
    expect(changed((c) => new Uint8Array([...c, 0]))).toThrow(/not in the exact layout/);
    expect(changed((c) => c.slice(0, c.length - 40))).toThrow(/ends inside its signature/);
    expect(changed((c) => c.slice(0, 100))).toThrow(/too short/);
  });

  it('believes a settlement that succeeded, moved exactly the amount and used the nonce', async () => {
    const { chain, expected, receipt } = await settled();
    const check = await verifyX402SettlementReceipt(expected, receipt, { transport: chain.transport });
    expect(check).toMatchObject({ valid: true, detail: expect.stringMatching(/reports the authorization as used/) });
    expect(chain.methods.at(-1)).toBe('eth_call');
  });

  it('refuses a receipt that reverted, was sent by someone else or to another contract, or lacks the exact Transfer', async () => {
    const { chain, expected, receipt, account } = await settled();
    const other = labelAddress('agent-payments test someone else');
    const transferWith = (from: string, to: string, amount: bigint, token = USDC) => ({
      ...receipt,
      logs: [{ address: token, topics: [TRANSFER_TOPIC, addressTopic(from), addressTopic(to)], data: toHex(toWord(amount)) }],
    });
    const cases: [string, X402SettlementReceipt, RegExp][] = [
      ['reverted', { ...receipt, status: 'reverted' }, /reverted, so it moved nothing/],
      ['another target', { ...receipt, to: OTHER_TOKEN }, /did not call the token/],
      ['a contract creation', { ...receipt, to: null }, /did not call the token/],
      ['another sender', { ...receipt, from: other }, /not sent by the merchant's submitter/],
      ['no Transfer at all', { ...receipt, logs: [] }, /holds no Transfer of exactly the amount/],
      ['another amount', transferWith(account, PAYEE, 1_499_999n), /holds no Transfer of exactly the amount/],
      ['another payer', transferWith(other, PAYEE, 1_500_000n), /holds no Transfer of exactly the amount/],
      ['another payee', transferWith(account, other, 1_500_000n), /holds no Transfer of exactly the amount/],
      ['a Transfer of another token', transferWith(account, PAYEE, 1_500_000n, OTHER_TOKEN), /holds no Transfer of exactly the amount/],
    ];
    for (const [, bad, reason] of cases) {
      expect(await verifyX402SettlementReceipt(expected, bad, { transport: chain.transport })).toMatchObject({ valid: false, reason: expect.stringMatching(reason) });
    }
  });

  it('refuses when the token does not report the nonce as used, and a call that is not the order\'s', async () => {
    const { chain, expected, receipt, account } = await settled();
    chain.usedNonces.clear();
    expect(await verifyX402SettlementReceipt(expected, receipt, { transport: chain.transport })).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/does not report the authorization as used/),
    });
    chain.usedNonces.add(`${account}:${toHex(NONCE)}`.toLowerCase());
    const other = labelAddress('agent-payments test someone else');
    for (const [change, reason] of [
      [{ payee: other }, /pays another recipient/],
      [{ payer: other }, /another account than the order's payer/],
      [{ amount: 1n }, /another amount/],
      [{ call: { ...expected.call, value: 1n } }, /carries a value/],
    ] as const) {
      expect(await verifyX402SettlementReceipt({ ...expected, ...change }, receipt, { transport: chain.transport })).toMatchObject({
        valid: false,
        reason: expect.stringMatching(reason),
      });
    }
  });
});

describe('x402-exact module: a regular account (no code) as the payer (phase 32, p32-3a)', () => {
  /** Test-only keys made from labels here; they hold nothing anywhere. */
  const REGULAR_KEY = keccak_256(utf8ToBytes('agent-payments test regular payer key'));
  const INTRUDER_KEY = keccak_256(utf8ToBytes('agent-payments test intruder key'));
  const regular = evmAccountFromPrivateKey(REGULAR_KEY, 'agent-payments test');
  const intruder = evmAccountFromPrivateKey(INTRUDER_KEY, 'agent-payments test');
  const N = secp256k1.Point.Fn.ORDER;

  /**
   * What the app does for a regular-account connection (app/src/wallet/walletconnect.ts
   * signDigest): the core account signs r || s || recovery id, and v becomes 27 + recovery id.
   */
  function signAsRegular(account: DerivedAccount, digest: Uint8Array): Uint8Array {
    const signed = new Uint8Array(account.sign(digest));
    signed[64] = signed[64]! + 27;
    return signed;
  }

  function digestOf(typed: AgentTypedData): Uint8Array {
    return typedDataDigest(typed.domain, typed.types, typed.primaryType, typed.message);
  }

  /** Path 2 with the regular account: the agent builds, the wallet signs the 65-byte way, the agent hands back. */
  function payAsRegular(options: { balance?: bigint; sign?: (typed: AgentTypedData) => Uint8Array } = {}) {
    const chain = new FakeChain();
    const payer = regular.address;
    chain.balances.set(payer.toLowerCase(), options.balance ?? 10_000_000n);
    const answer = answerWith();
    const context = { payer, now: NOW, nonce: NONCE, window: WINDOW };
    const [request] = protocol.buildWalletRequests(answer, context);
    const typed = asWalletSees(request!);
    const digest = digestOf(typed);
    const signature = options.sign ? options.sign(typed) : signAsRegular(regular, digest);
    const back = protocol.handBack(answer, request!, toHex(signature), context);
    return { chain, payer, typed, digest, signature, back };
  }

  function withSignature(back: { headers: Readonly<Record<string, string>> }, signature: Uint8Array) {
    return tampered(back, (p) => { p.payload.signature = toHex(signature); });
  }

  function refused(reason: RegExp) {
    return { valid: false, reason: expect.stringMatching(reason) };
  }

  it("the token's s limit (ECRecover.sol lines 52-53 at 574b947d) is n / 2 rounded down", () => {
    expect(X402_SECP256K1_HALF_N).toBe(BigInt('0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0'));
    expect(X402_SECP256K1_HALF_N).toBe((N - 1n) / 2n);
  });

  it('verifies a 65-byte signature that recovers to the payer; ethers signs the same bytes and recovers the same address', async () => {
    const { chain, payer, typed, signature, back } = payAsRegular();
    // An independent implementation: ethers signs the same typed data with the same key (RFC 6979 on both sides).
    const wallet = new Wallet(toHex(REGULAR_KEY));
    expect(wallet.address).toBe(payer);
    const { EIP712Domain: _domainType, ...types } = typed.types;
    const domain = { ...typed.domain, chainId: typed.domain.chainId as bigint };
    const theirs = await wallet.signTypedData(domain, types, typed.message);
    expect(toHex(signature)).toBe(theirs);
    expect(verifyTypedData(domain, types, typed.message, theirs)).toBe(payer);
    expect(signature.length).toBe(65);
    expect([27, 28]).toContain(signature[64]);
    expect(BigInt(toHex(signature.slice(32, 64))) <= X402_SECP256K1_HALF_N).toBe(true);

    const verification = await verifyWith(chain, back.headers);
    expect(verification).toMatchObject({
      valid: true,
      what: 'authorization',
      payer,
      payerKind: 'regular-account',
      detail: expect.stringMatching(/recovers to the payer, a regular account/),
    });
    if (!verification.valid) throw new Error('unreachable');
    expect(verification.terms).toMatchObject({ payer, payee: PAYEE, amount: 1_500_000n, validAfter: WINDOW.validAfter, expiresAt: WINDOW.validBefore });
    // One code read, then balanceOf and authorizationState: no isValidSignature call for a regular account.
    expect(chain.methods).toEqual(['eth_getCode', 'eth_call', 'eth_call']);

    // Settlement: the bytes form of transferWithAuthorization with the 65 bytes unchanged, as an independent encoder writes it.
    const settlement = verification.settlement!;
    expect(settlement.call.to).toBe(USDC);
    expect(toHex(settlement.call.data).slice(0, 10)).toBe('0xcf092995');
    const reference = new Interface([
      'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
    ]).encodeFunctionData('transferWithAuthorization', [payer, PAYEE, 1_500_000n, WINDOW.validAfter, WINDOW.validBefore, toHex(NONCE), toHex(signature)]);
    expect(toHex(settlement.call.data)).toBe(reference);
    const read = decodeX402SettlementCall(settlement.call.data);
    expect(toHex(read.signature)).toBe(toHex(signature));
    expect(read.authorization.from).toBe(payer);
    expect(toHex(settlement.checks[0]!.data)).toBe(toHex(x402AuthorizationStateCall(USDC, payer, toHex(NONCE)).data));
  });

  it("refuses another key's signature over the same authorization", async () => {
    const { chain, digest, back } = payAsRegular();
    const result = await verifyWith(chain, withSignature(back, signAsRegular(intruder, digest)));
    expect(result).toMatchObject(refused(new RegExp(`not made by the payer's key \\(signature recovers to ${intruder.address}\\)`)));
  });

  it('refuses the high-s twin, which recovers to the payer but which the token refuses', async () => {
    const { chain, payer, digest, signature, back } = payAsRegular();
    const s = BigInt(toHex(signature.slice(32, 64)));
    const twin = new Uint8Array(signature);
    twin.set(toWord(N - s), 32);
    twin[64] = signature[64] === 27 ? 28 : 27;
    // The twin is a valid ECDSA signature by the same key, so the refusal is the s rule and nothing else.
    expect(ecrecoverMatches(payer, digest, twin).valid).toBe(true);
    expect(await verifyWith(chain, withSignature(back, twin))).toMatchObject(refused(/s value is zero or in the upper half/));
  });

  it('refuses r of zero or not below n, and s of zero or above n / 2, at the exact boundaries', async () => {
    const { chain, signature, back } = payAsRegular();
    const withR = (r: bigint) => { const c = new Uint8Array(signature); c.set(toWord(r), 0); return c; };
    const withS = (s: bigint) => { const c = new Uint8Array(signature); c.set(toWord(s), 32); return c; };
    expect(await verifyWith(chain, withSignature(back, withR(0n)))).toMatchObject(refused(/r value is zero or not below the curve order/));
    expect(await verifyWith(chain, withSignature(back, withR(N)))).toMatchObject(refused(/r value is zero or not below the curve order/));
    // r = n - 1 passes the range rule and then fails recovery.
    expect(await verifyWith(chain, withSignature(back, withR(N - 1n)))).toMatchObject(refused(/not made by the payer's key/));
    expect(await verifyWith(chain, withSignature(back, withS(0n)))).toMatchObject(refused(/s value is zero or in the upper half/));
    expect(await verifyWith(chain, withSignature(back, withS(X402_SECP256K1_HALF_N + 1n)))).toMatchObject(refused(/s value is zero or in the upper half/));
    // s = n / 2 exactly is allowed by the token's rule; this one then fails recovery.
    expect(await verifyWith(chain, withSignature(back, withS(X402_SECP256K1_HALF_N)))).toMatchObject(refused(/not made by the payer's key/));
  });

  it('refuses v of 0, 1 or 29, and the other of 27 and 28', async () => {
    const { chain, payer, digest, signature, back } = payAsRegular();
    const withV = (v: number) => { const c = new Uint8Array(signature); c[64] = v; return c; };
    const recId = signature[64]! - 27;
    // The 0 / 1 form of the same signature: refused for its form, although r and s are the payer's.
    expect(await verifyWith(chain, withSignature(back, withV(recId)))).toMatchObject(refused(new RegExp(`v value is ${recId}; the token accepts only 27 or 28`)));
    expect(await verifyWith(chain, withSignature(back, withV(1 - recId)))).toMatchObject(refused(/the token accepts only 27 or 28/));
    expect(await verifyWith(chain, withSignature(back, withV(29)))).toMatchObject(refused(/v value is 29/));
    expect(ecrecoverMatches(payer, digest, signature).valid).toBe(true);
    expect(await verifyWith(chain, withSignature(back, withV(55 - signature[64]!)))).toMatchObject(refused(/not made by the payer's key/));
  });

  it('refuses any length but 65: the 64-byte compact form (EIP-2098), 66 bytes, and the 86-byte smart-account form', async () => {
    const { chain, signature, back } = payAsRegular();
    // EIP-2098: r || (yParity << 255 | s).
    const compact = signature.slice(0, 64);
    if (signature[64] === 28) compact[32] = compact[32]! | 0x80;
    for (const [bytes, length] of [[compact, 64], [new Uint8Array([...signature, 0]), 66], [new Uint8Array(86).fill(1), 86]] as const) {
      expect(await verifyWith(chain, withSignature(back, bytes))).toMatchObject(
        refused(new RegExp(`no contract code \\(a regular account\\), so its signature must be exactly 65 bytes .*this one is ${length} bytes`)),
      );
    }
  });

  it('refuses a signature over another digest, member by member (the message and the token domain)', async () => {
    const other = labelAddress('agent-payments test someone else');
    const changes: [string, (typed: AgentTypedData) => AgentTypedData][] = [
      ['from', (t) => ({ ...t, message: { ...t.message, from: intruder.address } })],
      ['to', (t) => ({ ...t, message: { ...t.message, to: other } })],
      ['value', (t) => ({ ...t, message: { ...t.message, value: '1500001' } })],
      ['validAfter', (t) => ({ ...t, message: { ...t.message, validAfter: String(WINDOW.validAfter - 1) } })],
      ['validBefore', (t) => ({ ...t, message: { ...t.message, validBefore: String(WINDOW.validBefore + 1) } })],
      ['nonce', (t) => ({ ...t, message: { ...t.message, nonce: '0x' + '00'.repeat(32) } })],
      ['domain name', (t) => ({ ...t, domain: { ...t.domain, name: 'USD Coin' } })],
      ['domain version', (t) => ({ ...t, domain: { ...t.domain, version: '1' } })],
      ['domain chain id (Ethereum mainnet)', (t) => ({ ...t, domain: { ...t.domain, chainId: 1n } })],
      ['domain token (another contract)', (t) => ({ ...t, domain: { ...t.domain, verifyingContract: OTHER_TOKEN } })],
    ];
    for (const [what, change] of changes) {
      const { chain, back } = payAsRegular({ sign: (typed) => signAsRegular(regular, digestOf(change(typed))) });
      expect(await verifyWith(chain, back.headers), what).toMatchObject(refused(/not made by the payer's key/));
    }
    // Control: the same path with no change passes.
    const { chain, back } = payAsRegular({ sign: (typed) => signAsRegular(regular, digestOf(typed)) });
    expect((await verifyWith(chain, back.headers)).valid).toBe(true);
  });

  it('refuses an ERC-6492-wrapped signature before reading the payer code', async () => {
    const { chain, signature, back } = payAsRegular();
    const wrapped = wrapErc6492Signature({ factory: KERNEL_V3_3.metaFactory, factoryData: new Uint8Array([1]), signature });
    expect(await verifyWith(chain, withSignature(back, wrapped))).toMatchObject(refused(/wrapped as ERC-6492/));
    expect(chain.methods).toEqual([]);
  });

  it('a payer with code takes the ERC-1271 path with no fallback to recovery (an EIP-7702 delegated account)', async () => {
    const { chain, payer, digest, signature, back } = payAsRegular();
    const indicator = '0xef0100' + KERNEL_V3_3.implementation.slice(2).toLowerCase();
    chain.codeOverrides.set(payer.toLowerCase(), { code: indicator, accepts: false });
    // The 65-byte signature recovers to the payer, but the account's code decides, as the token's SignatureChecker does.
    expect(ecrecoverMatches(payer, digest, signature).valid).toBe(true);
    expect(await verifyWith(chain, back.headers)).toMatchObject(refused(/does not accept the signature \(rejected/));
    chain.codeOverrides.set(payer.toLowerCase(), { code: indicator, accepts: true });
    expect(await verifyWith(chain, back.headers)).toMatchObject({ valid: true, payer, payerKind: 'smart-account' });
  });

  it('refuses a regular account without the amount, outside the window, with a used nonce, or not the expected payer', async () => {
    const poor = payAsRegular({ balance: 1_499_999n });
    expect(await verifyWith(poor.chain, poor.back.headers)).toMatchObject(refused(/does not hold the amount/));
    const { chain, payer, back } = payAsRegular();
    expect(await verifyWith(chain, back.headers, WINDOW.validBefore)).toMatchObject(refused(/has expired/));
    expect(await verifyWith(chain, back.headers, WINDOW.validAfter)).toMatchObject(refused(/not valid yet/));
    const short = answerWith(paymentRequiredWith([requirementsWith({ maxTimeoutSeconds: 30 })]));
    expect(await verifyWith(chain, tampered(back, (p) => { p.accepted.maxTimeoutSeconds = 30; }), NOW, short)).toMatchObject(
      refused(/longer than this merchant allows/),
    );
    const expecting = (expectedPayer: string) =>
      protocol.verify(answerWith(), { kind: 'headers', headers: back.headers }, { transport: chain.transport, now: NOW, expectedPayer });
    expect(await expecting(KERNEL_ACCOUNT)).toMatchObject(refused(/not the account this order expects/));
    expect((await expecting(payer)).valid).toBe(true);
    chain.usedNonces.add(`${payer}:${toHex(NONCE)}`.toLowerCase());
    expect(await verifyWith(chain, back.headers)).toMatchObject(refused(/already been used or cancelled/));
  });

  it('refuses when the node reports code and then none, and throws on a code answer that is not hex bytes', async () => {
    const { chain, back } = await signPayment();
    let codeReads = 0;
    const flaky: JsonRpcTransport = async (method, params) => {
      if (method === 'eth_getCode' && ++codeReads === 2) return '0x';
      return chain.transport(method, params);
    };
    expect(await protocol.verify(answerWith(), { kind: 'headers', headers: back.headers }, { transport: flaky, now: NOW })).toMatchObject(
      refused(/reported contract code at the payer and then none/),
    );
    for (const answer of [null, '0x0', 'none', 1]) {
      const broken: JsonRpcTransport = async (method, params) => (method === 'eth_getCode' ? answer : chain.transport(method, params));
      await expect(protocol.verify(answerWith(), { kind: 'headers', headers: back.headers }, { transport: broken, now: NOW }), String(answer)).rejects.toThrow(
        /did not return hex bytes/,
      );
    }
  });
});

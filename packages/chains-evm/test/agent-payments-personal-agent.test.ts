import { describe, expect, it } from 'vitest';
import { Interface, TypedDataEncoder, keccak256, toUtf8Bytes } from 'ethers';
import {
  PERSONAL_AGENT_APPROVAL_FIELDS,
  PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE,
  PERSONAL_AGENT_APPROVAL_TYPES,
  PERSONAL_AGENT_PROTOCOL_ID,
  POPPY_APPROVAL_HEADER,
  TRANSFER_TOPIC,
  addressTopic,
  canonicalTermsJson,
  createPersonalAgentProtocol,
  encodePoppyApproval,
  encodeType,
  parsePersonalAgentApprovalRequired,
  parsePoppyApproval,
  parseSfDictionary,
  personalAgentApprovalDigest,
  personalAgentTermsDigest,
  serializeSfDictionary,
  typedDataDigest,
  type AgentPaymentReceipt,
  type AgentTypedData,
  type AgentWalletRequest,
  type Call,
  type MerchantAnswer,
  type PersonalAgentOperation,
} from '../src/index.js';
import { toBytes, toHex, toWord } from '../src/encoding.js';
import { encodeErc20Transfer } from '../src/erc20.js';
import {
  FakeChain,
  KERNEL_ACCOUNT,
  OTHER_TOKEN,
  PAYEE,
  SEPOLIA,
  STANDARD_OWNER,
  USDC,
  signAsKernel,
  testOwner,
} from './agent-payments-helpers.js';

const NOW = Date.parse('2026-12-19T12:00:00Z') / 1000;
const EXPIRES = '2026-12-19T12:15:00Z';
const EXPIRES_AT = NOW + 15 * 60;
const TX_HASH = '0x' + '5a'.repeat(32);

function termsWith(over: Record<string, unknown> = {}, payment: Record<string, unknown> = {}) {
  return {
    company: 'Shiba Supply Co.',
    shop: 'Bark & Mortar',
    item: 'Squeaky bone',
    quantity: 2,
    payment: { chain: 'eip155:11155111', token: USDC, amount: '3000000', payee: PAYEE, ...payment },
    approval_signature: 'required',
    ...over,
  };
}

function bodyWith(terms: unknown = termsWith(), operation: Record<string, unknown> = {}) {
  return {
    error: 'approval_required',
    operation: {
      operation_id: 'ord_1',
      revision: 'r1',
      summary: 'Buy 2 x Squeaky bone for 3 test USDC.',
      terms,
      expires_at: EXPIRES,
      ...operation,
    },
  };
}

function answerWith(body: unknown = bodyWith()): MerchantAnswer {
  return { status: 403, headers: {}, body };
}

const protocol = createPersonalAgentProtocol();

/** What the wallet holds after WalletConnect: the JSON params parsed, chain id as a bigint (app parseTypedDataV4). */
function asWalletSees(request: AgentWalletRequest): AgentTypedData {
  if (request.method !== 'eth_signTypedData_v4') throw new Error('not a typed-data request');
  const parsed = JSON.parse(request.params[1]) as AgentTypedData & { domain: { chainId: number } };
  return { ...parsed, domain: { ...parsed.domain, chainId: BigInt(parsed.domain.chainId) } };
}

function callsOf(request: AgentWalletRequest): Call[] {
  if (request.method !== 'wallet_sendCalls') throw new Error('not a calls request');
  const p = request.params[0] as { calls: { to: string; data: string; value: string }[] };
  return p.calls.map((c) => ({ to: c.to, data: toBytes(c.data), value: BigInt(c.value) }));
}

function transferReceipt(from: string, over: Partial<{ token: string; to: string; amount: bigint; status: 'success' | 'reverted' }> = {}): AgentPaymentReceipt {
  return {
    transactionHash: TX_HASH,
    status: over.status ?? 'success',
    logs: [
      {
        address: over.token ?? USDC,
        topics: [TRANSFER_TOPIC, addressTopic(from), addressTopic(over.to ?? PAYEE)],
        data: toHex(toWord(over.amount ?? 3_000_000n)),
      },
    ],
  };
}

/** The full Path 1 exchange: agent builds, wallet reads and signs, agent hands back, merchant verifies. */
async function approveAndVerify(options: { deployed?: boolean; agentBody?: unknown; now?: number; merchantBody?: unknown } = {}) {
  const chain = new FakeChain();
  const owner = testOwner();
  const account = chain.addKernel(owner, options.deployed ?? true, 10_000_000n);
  const agentAnswer = answerWith(options.agentBody ?? bodyWith());
  const context = { payer: account, now: NOW };
  const requests = protocol.buildWalletRequests(agentAnswer, context);
  const approve = requests[0]!;
  const typed = asWalletSees(approve);
  const terms = protocol.readSigningRequest(typed, { signer: account });
  // What a wallet signs: the digest of the typed data exactly as it arrived.
  const digest = typedDataDigest(typed.domain, typed.types, typed.primaryType, typed.message);
  expect(toHex(digest)).toBe(toHex(personalAgentApprovalDigest(parsePersonalAgentApprovalRequired(agentAnswer.body))));
  const signed = await signAsKernel(chain, owner, digest);
  const handBack = protocol.handBack(agentAnswer, approve, toHex(signed.signature), context);
  const verification = await protocol.verify(
    answerWith(options.merchantBody ?? bodyWith()),
    { kind: 'headers', headers: handBack.headers },
    { transport: chain.transport, now: options.now ?? NOW },
  );
  return { chain, owner, account, requests, terms, signed, handBack, verification };
}

describe('personal-agent module: canonical JSON of the terms', () => {
  it('sorts member names, writes no whitespace, and keeps amounts as strings', () => {
    const text = canonicalTermsJson(termsWith());
    expect(text).toBe(
      '{"approval_signature":"required","company":"Shiba Supply Co.","item":"Squeaky bone",' +
        '"payment":{"amount":"3000000","chain":"eip155:11155111","payee":"' +
        PAYEE +
        '","token":"' +
        USDC +
        '"},"quantity":2,"shop":"Bark & Mortar"}',
    );
    // keccak256 of the UTF-8 bytes, checked with ethers.
    expect(toHex(personalAgentTermsDigest(termsWith()))).toBe(keccak256(toUtf8Bytes(text)));
  });

  it('is independent of the order members arrive in', () => {
    const reordered = { shop: 'Bark & Mortar', quantity: 2, approval_signature: 'required', item: 'Squeaky bone',
      payment: { payee: PAYEE, amount: '3000000', token: USDC, chain: 'eip155:11155111' }, company: 'Shiba Supply Co.' };
    expect(canonicalTermsJson(reordered)).toBe(canonicalTermsJson(termsWith()));
  });

  it('writes strings as JSON.stringify does, sorts by UTF-16 code units, and handles arrays and literals', () => {
    expect(canonicalTermsJson({ b: 1, a: [true, false, null, -0, -7], B: 'x' })).toBe('{"B":"x","a":[true,false,null,0,-7],"b":1}');
    expect(canonicalTermsJson({ s: 'quote " slash \\ nl \n tab \t é 🐕 \u0001' })).toBe(
      '{"s":"quote \\" slash \\\\ nl \\n tab \\t é 🐕 \\u0001"}',
    );
    expect(canonicalTermsJson({ 'é': 1, z: 2 })).toBe('{"z":2,"é":1}');
  });

  it('refuses what it cannot represent exactly', () => {
    expect(() => canonicalTermsJson({ n: 1.5 })).toThrow(/whole numbers/);
    expect(() => canonicalTermsJson({ n: 2 ** 53 })).toThrow(/whole numbers/);
    expect(() => canonicalTermsJson({ n: Number.NaN })).toThrow(/whole numbers/);
    expect(() => canonicalTermsJson({ n: 1n })).toThrow(/bigint/);
    expect(() => canonicalTermsJson({ n: undefined })).toThrow(/no value/);
    expect(() => canonicalTermsJson({ s: 'lone \ud800 surrogate' })).toThrow(/surrogate/);
  });

  it('changes the digest when any term changes', () => {
    const base = toHex(personalAgentTermsDigest(termsWith()));
    expect(toHex(personalAgentTermsDigest(termsWith({ quantity: 3 })))).not.toBe(base);
    expect(toHex(personalAgentTermsDigest(termsWith({}, { amount: '3000001' })))).not.toBe(base);
  });
});

describe('personal-agent module: the approval message', () => {
  it('has exactly the fields of the design, in order, with their types', () => {
    expect(encodeType(PERSONAL_AGENT_APPROVAL_TYPES, PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE)).toBe(
      'PersonalAgentApproval(string company,string shop,string operationId,string revision,string item,' +
        'uint256 quantity,address token,uint256 amount,address payee,uint256 expiresAt,bytes32 termsDigest)',
    );
    expect(PERSONAL_AGENT_APPROVAL_FIELDS.length).toBe(11);
  });

  it('builds a typed-data request whose digest equals ethers TypedDataEncoder over the same JSON', () => {
    const [approve] = protocol.buildWalletRequests(answerWith(), { payer: KERNEL_ACCOUNT, now: NOW });
    if (approve!.method !== 'eth_signTypedData_v4') throw new Error('expected typed data');
    expect(approve!.params[0]).toBe(KERNEL_ACCOUNT);
    const json = JSON.parse(approve!.params[1]) as { domain: Record<string, unknown>; types: Record<string, never>; message: Record<string, unknown> };
    expect(json.domain).toEqual({ name: 'Shiba Wallet personal-agent approval', version: '0.2', chainId: 11155111 });
    expect(json.message).toMatchObject({
      company: 'Shiba Supply Co.', shop: 'Bark & Mortar', operationId: 'ord_1', revision: 'r1', item: 'Squeaky bone',
      quantity: '2', token: USDC, amount: '3000000', payee: PAYEE, expiresAt: String(EXPIRES_AT),
    });
    const { EIP712Domain: _domain, ...types } = json.types;
    const reference = TypedDataEncoder.hash(json.domain, types, json.message);
    expect(toHex(personalAgentApprovalDigest(parsePersonalAgentApprovalRequired(bodyWith())))).toBe(reference);
  });
});

describe('personal-agent module: reading the merchant operation strictly', () => {
  const read = (body: unknown) => parsePersonalAgentApprovalRequired(body);

  it('reads a well-formed operation', () => {
    const op = read(bodyWith());
    expect(op).toMatchObject({ operationId: 'ord_1', revision: 'r1', quantity: 2n, amount: 3_000_000n, token: USDC, payee: PAYEE, expiresAt: EXPIRES_AT });
    expect(read(bodyWith(termsWith(), { summary: undefined })).summary).toBeNull();
  });

  it('refuses unknown and missing members at every level', () => {
    expect(() => read({ ...bodyWith(), extra: 1 })).toThrow(/unknown member "extra"/);
    expect(() => read({ error: 'approval_required' })).toThrow(/missing its "operation"/);
    expect(() => read(bodyWith(termsWith(), { requires: {} }))).toThrow(/unknown member "requires"/);
    expect(() => read(bodyWith(termsWith(), { revision: undefined }))).toThrow(/missing its "revision"/);
    expect(() => read(bodyWith(termsWith({ colour: 'red' })))).toThrow(/unknown member "colour"/);
    expect(() => read(bodyWith(termsWith({ item: undefined })))).toThrow(/missing its "item"/);
    expect(() => read(bodyWith(termsWith({}, { memo: 'x' })))).toThrow(/unknown member "memo"/);
    expect(() => read(bodyWith(termsWith({ approval_signature: 'optional' })))).toThrow(/approval_signature/);
    expect(() => read({ ...bodyWith(), error: 'invalid_session' })).toThrow(/not "approval_required"/);
  });

  it('refuses a non-decimal or zero amount and a bad quantity', () => {
    for (const amount of ['1.5', '01', '-1', '0x10', ' 3', '1e6', 3_000_000]) {
      expect(() => read(bodyWith(termsWith({}, { amount })))).toThrow(/amount/);
    }
    expect(() => read(bodyWith(termsWith({}, { amount: '0' })))).toThrow(/more than zero/);
    for (const quantity of [0, -1, 1.5, '2']) expect(() => read(bodyWith(termsWith({ quantity })))).toThrow(/quantity/);
  });

  it('refuses malformed addresses and a wrong checksum', () => {
    expect(() => read(bodyWith(termsWith({}, { token: '0x1234' })))).toThrow(/20-byte/);
    expect(() => read(bodyWith(termsWith({}, { payee: PAYEE.slice(0, 41) + 'Z' })))).toThrow(/20-byte/);
    const badChecksum = '0x1C7d4b196Cb0C7B01d743Fbc6116a902379C7238';
    expect(() => read(bodyWith(termsWith({}, { token: badChecksum })))).toThrow(/checksum/);
  });

  it('reads an expiry with an offset or a fraction of a second, as RFC 3339 and the protocol allow', () => {
    const at = (expires_at: string) => read(bodyWith(termsWith(), { expires_at })).expiresAt;
    const utc = Date.parse(EXPIRES) / 1000;
    expect(at(EXPIRES)).toBe(utc);
    expect(at('2026-12-19t12:15:00z')).toBe(utc);
    expect(at('2026-12-19T12:15:00+00:00')).toBe(utc);
    expect(at('2026-12-19T12:15:00-00:00')).toBe(utc);
    expect(at('2026-12-19T05:15:00-07:00')).toBe(utc);
    expect(at('2026-12-19T17:45:00+05:30')).toBe(utc);
    expect(at('2026-12-20T00:15:00+12:00')).toBe(utc);
    // A fraction is dropped, never rounded up.
    expect(at('2026-12-19T12:15:00.999Z')).toBe(utc);
    // The protocol's own example (Operations 3).
    expect(at('2026-10-08T12:20:00-07:00')).toBe(Date.parse('2026-10-08T19:20:00Z') / 1000);
    expect(at('2028-02-29T00:00:00Z')).toBe(Date.parse('2028-02-29T00:00:00Z') / 1000);
  });

  it('refuses another chain, and a chain written another way', () => {
    expect(() => read(bodyWith(termsWith({}, { chain: 'eip155:1' })))).toThrow(/serves only eip155:11155111/);
    expect(() => read(bodyWith(termsWith({}, { chain: '11155111' })))).toThrow(/CAIP-2/);
    expect(() => createPersonalAgentProtocol({ chainId: 1n }).buildWalletRequests(answerWith(), { payer: KERNEL_ACCOUNT, now: NOW })).toThrow(
      /serves only eip155:1/,
    );
  });

  it('refuses a malformed expiry, a non-ASCII id and a control character in a name', () => {
    for (const expires_at of [
      '2026-12-19 12:15:00Z',
      '2026-12-19T12:15:00',
      '2026-12-19T12:15Z',
      '2026-12-19T12:15:00+0000',
      '2026-02-30T00:00:00Z',
      '2026-12-19T24:00:00Z',
      '2026-12-19T12:60:00Z',
      '2026-12-19T23:59:60Z',
      '2026-12-19T12:15:00+24:00',
      '1969-12-31T23:59:59Z',
      1766146500,
    ]) {
      expect(() => read(bodyWith(termsWith(), { expires_at })), String(expires_at)).toThrow(/expires_at/);
    }
    expect(() => read(bodyWith(termsWith(), { operation_id: 'ordé' }))).toThrow(/printable ASCII/);
    expect(() => read(bodyWith(termsWith({ shop: 'Bark \u0085 Mortar' })))).toThrow(/control character/);
  });

  it('refuses an answer that is not a 403', () => {
    expect(() => protocol.buildWalletRequests({ status: 200, headers: {}, body: bodyWith() }, { payer: KERNEL_ACCOUNT, now: NOW })).toThrow(/HTTP 200/);
  });
});

describe('personal-agent module: Poppy-Approval members (RFC 9651 subset)', () => {
  const signature = new Uint8Array([0x01, 0xfe, 0x00, 0x7f]);
  const header = encodePoppyApproval({
    operationId: 'ord_1',
    revision: 'r1',
    account: `eip155:11155111:${KERNEL_ACCOUNT}`,
    signature,
  });

  it('writes the members in a fixed order and form', () => {
    expect(header).toBe(
      'operation_id="ord_1", revision="r1", approver="user", shibawallet.sig_kind="erc1271", ' +
        `shibawallet.sig_account="eip155:11155111:${KERNEL_ACCOUNT}", shibawallet.sig=:Af4Afw==:`,
    );
  });

  it('writes approved_at as an Integer after approver when a time is given', () => {
    const members = { operationId: 'ord_1', revision: 'r1', account: `eip155:11155111:${KERNEL_ACCOUNT}`, signature };
    const timed = encodePoppyApproval({ ...members, approvedAt: 1766145600 });
    expect(timed.startsWith('operation_id="ord_1", revision="r1", approver="user", approved_at=1766145600, shibawallet.sig_kind=')).toBe(true);
    expect(parsePoppyApproval(timed)).toEqual(parsePoppyApproval(header));
    for (const approvedAt of [-1, 1.5, Number.NaN]) {
      expect(() => encodePoppyApproval({ ...members, approvedAt })).toThrow(/approved_at/);
    }
  });

  it('reads the form of the protocol\'s own example header (Operations 6)', () => {
    const example =
      'operation_id="exc_5Rt2", revision="1791487200-k3Jd9Qx2mW8v", approver="user", approved_at=1791487260, input_type="tap", reference="apr_01JD8ZK3Q9"';
    const map = parseSfDictionary(example);
    expect(map.get('approver')).toEqual({ type: 'string', value: 'user' });
    expect(map.get('approved_at')).toEqual({ type: 'integer', value: 1791487260n });
    // It carries no signature, so this project's reader refuses it for that reason and no other.
    expect(() => parsePoppyApproval(example)).toThrow(/no shibawallet.sig_kind member/);
  });

  it('reads them back, and ignores members it does not know', () => {
    expect(parsePoppyApproval(header)).toEqual({ operationId: 'ord_1', revision: 'r1', account: `eip155:11155111:${KERNEL_ACCOUNT}`, signature });
    const withMore = `${header}, approved_at=1766145600, input_type="tap", flag, other="x \\"y\\""`;
    expect(parsePoppyApproval(withMore).operationId).toBe('ord_1');
    const map = parseSfDictionary(withMore);
    expect(map.get('approved_at')).toEqual({ type: 'integer', value: 1766145600n });
    expect(map.get('flag')).toEqual({ type: 'boolean', value: true });
    expect(map.get('other')).toEqual({ type: 'string', value: 'x "y"' });
    expect(serializeSfDictionary([['a', { type: 'boolean', value: true }], ['b', { type: 'boolean', value: false }]])).toBe('a, b=?0');
  });

  it('refuses what this reader does not implement, and malformed input', () => {
    const cases: [string, RegExp][] = [
      [`${header}, revision="r2"`, /appears twice/],
      ['operation_id="ord_1";p=1', /Parameters/],
      ['a=(1 2)', /Inner lists/],
      ['a=1.5', /Decimals/],
      ['a="open', /not terminated/],
      ['a=1,', /ends with a comma/],
      ['a=1 b=2', /expects a comma/],
      ['a=:AQ:', /base64/],
      ['a=:A=Q=:', /base64/],
      ['A=1', /member name/],
      ['a="é"', /printable ASCII/],
      ['a=1234567890123456', /15 digits/],
      ['a=?2', /sf-boolean/],
    ];
    for (const [text, error] of cases) expect(() => parseSfDictionary(text), text).toThrow(error);
  });

  it('refuses an approval with the wrong approver type or value, or another signature kind', () => {
    expect(() => parsePoppyApproval(header.replace('approver="user"', 'approver=user'))).toThrow(/not of type string/);
    expect(() => parsePoppyApproval(header.replace('approver="user"', 'approver="agent"'))).toThrow(/approver agent/);
    expect(() => parsePoppyApproval(header.replace('"erc1271"', '"webauthn-p256"'))).toThrow(/not accepted/);
    expect(() => parsePoppyApproval(header.replace(/, shibawallet\.sig=:[^:]*:/, ''))).toThrow(/no shibawallet.sig member/);
  });
});

describe('personal-agent module: three sides against one another', () => {
  it('the agent builds an approval then one payment call; the wallet reads the terms field for field', async () => {
    const { requests, terms, account } = await approveAndVerify();
    expect(requests.map((r) => [r.purpose, r.method])).toEqual([
      ['approve', 'eth_signTypedData_v4'],
      ['pay', 'wallet_sendCalls'],
    ]);
    expect(terms).toEqual({
      protocol: PERSONAL_AGENT_PROTOCOL_ID,
      chain: 'eip155:11155111',
      asset: `eip155:11155111/erc20:${USDC}`,
      amount: 3_000_000n,
      payee: PAYEE,
      payer: account,
      validAfter: null,
      expiresAt: EXPIRES_AT,
      merchant: { company: 'Shiba Supply Co.', shop: 'Bark & Mortar' },
      item: { description: 'Squeaky bone', quantity: 2n },
      reference: { id: 'ord_1', revision: 'r1' },
    });
    const pay = requests[1]!;
    if (pay.method !== 'wallet_sendCalls') throw new Error('expected calls');
    expect(pay.params[0]).toEqual({
      version: '2.0.0',
      chainId: '0xaa36a7',
      from: account,
      atomicRequired: true,
      calls: [{ to: USDC, data: toHex(encodeErc20Transfer(PAYEE, 3_000_000n)), value: '0x0' }],
    });
    const reference = new Interface(['function transfer(address to, uint256 amount)']).encodeFunctionData('transfer', [PAYEE, 3_000_000n]);
    expect(toHex(pay.calls[0]!.data)).toBe(reference);
  });

  it('a deployed account: the merchant verifies the approval through ERC-1271', async () => {
    const { verification, signed, account, handBack } = await approveAndVerify();
    expect(account).toBe(KERNEL_ACCOUNT);
    expect(signed.erc6492).toBe(false);
    expect(Object.keys(handBack.headers)).toEqual([POPPY_APPROVAL_HEADER]);
    expect(verification).toMatchObject({ valid: true, what: 'approval', payer: KERNEL_ACCOUNT });
    if (!verification.valid) throw new Error('unreachable');
    expect(verification.detail).toMatch(/erc1271/);
    expect(verification.terms.item).toEqual({ description: 'Squeaky bone', quantity: 2n });
  });

  it('an undeployed account: the signature is ERC-6492 wrapped and verified through eth_simulateV1', async () => {
    const { verification, signed, chain } = await approveAndVerify({ deployed: false });
    expect(signed.erc6492).toBe(true);
    expect(chain.methods).toContain('eth_simulateV1');
    expect(verification).toMatchObject({ valid: true, what: 'approval' });
    if (!verification.valid) throw new Error('unreachable');
    expect(verification.detail).toMatch(/erc6492-counterfactual/);
  });

  it('the payment: the wallet says it matches, and the merchant accepts the receipt', async () => {
    const { requests, terms, account, chain } = await approveAndVerify();
    const pay = requests[1]!;
    expect(protocol.matchesPayment(terms!, callsOf(pay), { sender: account, now: NOW })).toBe(true);
    const back = protocol.handBack(answerWith(), pay, TX_HASH, { payer: account, now: NOW });
    expect(back).toEqual({ headers: {}, json: { transaction: TX_HASH } });
    const verified = await protocol.verify(answerWith(), { kind: 'receipt', payer: account, receipt: transferReceipt(account) }, {
      transport: chain.transport,
      now: NOW,
    });
    expect(verified).toMatchObject({ valid: true, what: 'payment', payer: KERNEL_ACCOUNT });
  });
});

describe('personal-agent module: negative controls', () => {
  it('the merchant refuses an approval signed over terms other than its own', async () => {
    const changes: [string, unknown, RegExp][] = [
      ['amount', bodyWith(termsWith({}, { amount: '3000001' })), /does not verify/],
      ['payee', bodyWith(termsWith({}, { payee: OTHER_TOKEN })), /does not verify/],
      ['token', bodyWith(termsWith({}, { token: OTHER_TOKEN })), /does not verify/],
      ['item', bodyWith(termsWith({ item: 'Squeaky bone (large)' })), /does not verify/],
      ['quantity', bodyWith(termsWith({ quantity: 3 })), /does not verify/],
      ['company', bodyWith(termsWith({ company: 'Shiba Supply Company' })), /does not verify/],
      ['expiry', bodyWith(termsWith(), { expires_at: '2026-12-19T12:16:00Z' }), /does not verify/],
      ['revision', bodyWith(termsWith(), { revision: 'r2' }), /another revision/],
      ['operation', bodyWith(termsWith(), { operation_id: 'ord_2' }), /another operation/],
    ];
    for (const [what, agentBody, reason] of changes) {
      const { verification } = await approveAndVerify({ agentBody });
      expect(verification, what).toMatchObject({ valid: false, reason: expect.stringMatching(reason) });
    }
    // The summary is not bound: the protocol puts everything that matters in the terms (Operations 3).
    const { verification } = await approveAndVerify({ agentBody: bodyWith(termsWith(), { summary: 'Another summary.' }) });
    expect(verification.valid).toBe(true);
  });

  it('refuses an expired operation on every side, and accepts one at its last second', async () => {
    const late = await approveAndVerify({ now: EXPIRES_AT + 1 });
    expect(late.verification).toEqual({ valid: false, reason: 'The operation has expired; a new revision is needed.' });
    const last = await approveAndVerify({ now: EXPIRES_AT });
    expect(last.verification.valid).toBe(true);
    expect(() => protocol.buildWalletRequests(answerWith(), { payer: KERNEL_ACCOUNT, now: EXPIRES_AT + 1 })).toThrow(/expired/);
    const { terms, requests, account } = await approveAndVerify();
    expect(protocol.matchesPayment(terms!, callsOf(requests[1]!), { sender: account, now: EXPIRES_AT + 1 })).toBe(false);
  });

  it("refuses another account's signature", async () => {
    const chain = new FakeChain();
    const owner = testOwner(0);
    const intruder = testOwner(1);
    expect(owner.address).toBe(STANDARD_OWNER);
    const account = chain.addKernel(owner, true);
    const otherAccount = chain.addKernel(intruder, true);
    const op = parsePersonalAgentApprovalRequired(bodyWith());
    const digest = personalAgentApprovalDigest(op);
    const header = (sig: Uint8Array, who: string) =>
      encodePoppyApproval({ operationId: 'ord_1', revision: 'r1', account: `eip155:11155111:${who}`, signature: sig });
    const verify = (text: string, expectedPayer?: string) =>
      protocol.verify(answerWith(), { kind: 'headers', headers: { 'poppy-approval': text } }, {
        transport: chain.transport,
        now: NOW,
        ...(expectedPayer ? { expectedPayer } : {}),
      });
    // The intruder's own account signs and claims to be the user's account.
    const intruderSig = (await signAsKernel(chain, intruder, digest)).signature;
    expect(await verify(header(intruderSig, account))).toMatchObject({ valid: false, reason: expect.stringMatching(/does not verify/) });
    // The intruder's valid signature for its own account, where the order expects the user's.
    expect(await verify(header(intruderSig, otherAccount))).toMatchObject({ valid: true });
    expect(await verify(header(intruderSig, otherAccount), account)).toMatchObject({ valid: false, reason: expect.stringMatching(/not the account/) });
    // The user's signature still passes, so the controls above fail for the right reason.
    expect(await verify(header((await signAsKernel(chain, owner, digest)).signature, account), account)).toMatchObject({ valid: true });
  });

  it('refuses an approval for another chain, or with no header', async () => {
    const chain = new FakeChain();
    const owner = testOwner();
    const account = chain.addKernel(owner, true);
    const op: PersonalAgentOperation = parsePersonalAgentApprovalRequired(bodyWith());
    const signature = (await signAsKernel(chain, owner, personalAgentApprovalDigest(op))).signature;
    const text = encodePoppyApproval({ operationId: 'ord_1', revision: 'r1', account: `eip155:1:${account}`, signature });
    const context = { transport: chain.transport, now: NOW };
    expect(await protocol.verify(answerWith(), { kind: 'headers', headers: { [POPPY_APPROVAL_HEADER]: text } }, context)).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/eip155:1, not eip155:11155111/),
    });
    expect(await protocol.verify(answerWith(), { kind: 'headers', headers: {} }, context)).toEqual({
      valid: false,
      reason: 'The request carries no Poppy-Approval header.',
    });
  });

  it('the wallet reads nothing from a look-alike type definition or domain', async () => {
    const [approve] = protocol.buildWalletRequests(answerWith(), { payer: KERNEL_ACCOUNT, now: NOW });
    const good = asWalletSees(approve!);
    const signer = { signer: KERNEL_ACCOUNT };
    expect(protocol.readSigningRequest(good, signer)).not.toBeNull();
    const fields = good.types[PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE]!;
    const withFields = (f: typeof fields, message = good.message): AgentTypedData => ({
      ...good,
      types: { ...good.types, [PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE]: f },
      message,
    });
    const swapped = [...fields];
    [swapped[6], swapped[8]] = [swapped[8]!, swapped[6]!];
    const lookAlikes: [string, AgentTypedData][] = [
      ['extra field', withFields([...fields, { name: 'note', type: 'string' }], { ...good.message, note: 'x' })],
      ['renamed field', withFields(fields.map((f) => (f.name === 'payee' ? { ...f, name: 'payTo' } : f)), { ...good.message, payTo: PAYEE, payee: undefined })],
      ['reordered fields', withFields(swapped)],
      ['retyped field', withFields(fields.map((f) => (f.name === 'quantity' ? { ...f, type: 'uint8' } : f)))],
      ['missing field', withFields(fields.slice(0, 10))],
      ['field with an extra key', withFields(fields.map((f, i) => (i === 0 ? { ...f, extra: 1 } as typeof f : f)))],
      ['extra struct type', { ...good, types: { ...good.types, Item: [{ name: 'x', type: 'string' }] } }],
      ['other primary type', { ...good, primaryType: 'Approval', types: { Approval: fields } }],
      ['domain name', { ...good, domain: { ...good.domain, name: 'Shiba Wallet personal agent approval' } }],
      ['domain version', { ...good, domain: { ...good.domain, version: '0.1' } }],
      ['domain chain', { ...good, domain: { ...good.domain, chainId: 1n } }],
      ['domain with a contract', { ...good, domain: { ...good.domain, verifyingContract: USDC } }],
      ['EIP712Domain declaration', { ...good, types: { ...good.types, EIP712Domain: [{ name: 'name', type: 'string' }] } }],
      ['extra message member', { ...good, message: { ...good.message, tip: '1' } }],
      ['hex amount', { ...good, message: { ...good.message, amount: '0x2dc6c0' } }],
      ['zero amount', { ...good, message: { ...good.message, amount: '0' } }],
      ['bad token', { ...good, message: { ...good.message, token: '0x1234' } }],
      ['bad digest', { ...good, message: { ...good.message, termsDigest: '0x12' } }],
    ];
    for (const [what, request] of lookAlikes) expect(protocol.readSigningRequest(request, signer), what).toBeNull();
    // The declaration may be left out entirely, and the chain id may arrive as a number.
    const { EIP712Domain: _d, ...noDomainType } = good.types;
    expect(protocol.readSigningRequest({ ...good, types: noDomainType, domain: { ...good.domain, chainId: 11155111 } }, signer)).not.toBeNull();
  });

  it('the wallet says a batch does not match unless it is exactly the approved transfer', async () => {
    const { terms, account } = await approveAndVerify();
    const good: Call = { to: USDC, value: 0n, data: encodeErc20Transfer(PAYEE, 3_000_000n) };
    const ctx = { sender: account, now: NOW };
    expect(protocol.matchesPayment(terms!, [good], ctx)).toBe(true);
    const cases: [string, readonly Call[], typeof ctx?][] = [
      ['two calls', [good, good]],
      ['no call', []],
      ['with value', [{ ...good, value: 1n }]],
      ['another token', [{ ...good, to: OTHER_TOKEN }]],
      ['another amount', [{ ...good, data: encodeErc20Transfer(PAYEE, 3_000_001n) }]],
      ['another payee', [{ ...good, data: encodeErc20Transfer(OTHER_TOKEN, 3_000_000n) }]],
      ['trailing bytes', [{ ...good, data: new Uint8Array([...good.data, 0]) }]],
      ['approve instead', [{ ...good, data: new Uint8Array([0x09, 0x5e, 0xa7, 0xb3, ...good.data.slice(4)]) }]],
      ['another sender', [good], { sender: PAYEE, now: NOW }],
    ];
    for (const [what, calls, context] of cases) expect(protocol.matchesPayment(terms!, calls, context ?? ctx), what).toBe(false);
    expect(protocol.matchesPayment({ ...terms!, protocol: 'x402-exact' }, [good], ctx)).toBe(false);
  });

  it('the merchant refuses a receipt that does not pay exactly the operation', async () => {
    const chain = new FakeChain();
    const context = { transport: chain.transport, now: NOW };
    const verify = (receipt: AgentPaymentReceipt, payer = KERNEL_ACCOUNT, expectedPayer?: string) =>
      protocol.verify(answerWith(), { kind: 'receipt', payer, receipt }, { ...context, ...(expectedPayer ? { expectedPayer } : {}) });
    expect(await verify(transferReceipt(KERNEL_ACCOUNT))).toMatchObject({ valid: true });
    const cases: [string, AgentPaymentReceipt, string?][] = [
      ['reverted', transferReceipt(KERNEL_ACCOUNT, { status: 'reverted' })],
      ['another token', transferReceipt(KERNEL_ACCOUNT, { token: OTHER_TOKEN })],
      ['another amount', transferReceipt(KERNEL_ACCOUNT, { amount: 2_999_999n })],
      ['a larger amount', transferReceipt(KERNEL_ACCOUNT, { amount: 3_000_001n })],
      ['another payee', transferReceipt(KERNEL_ACCOUNT, { to: OTHER_TOKEN })],
      ['another payer', transferReceipt(PAYEE)],
      ['no logs', { ...transferReceipt(KERNEL_ACCOUNT), logs: [] }],
      ['bad hash', { ...transferReceipt(KERNEL_ACCOUNT), transactionHash: '0x12' }],
    ];
    for (const [what, receipt] of cases) expect((await verify(receipt)).valid, what).toBe(false);
    expect(await verify(transferReceipt(KERNEL_ACCOUNT), KERNEL_ACCOUNT, PAYEE)).toMatchObject({ valid: false });
  });
});

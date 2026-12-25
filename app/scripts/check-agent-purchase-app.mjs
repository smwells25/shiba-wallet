// Phase 31 step 7: the personal-agent demonstration in the app (Path 1:
// the purchase card and the matching line), entirely OFFLINE: no network,
// no device, no WalletConnect connection. Part of the removable module
// app/src/demo/agent-purchase/ and deleted with it.
//
// Every request is built by the engine's own Personal Agent Protocol module
// (buildWalletRequests, from a 403 answer in the demonstration shop's own
// shape with its catalogue's names) and read by the app's own parsers
// (parseTypedDataV4, parseSendCalls), so the card and the line are tested on
// exactly what the wallet would receive.
//
// Covered: the card's every row and sentence; look-alike requests and values
// the engine refuses get the generic card; built-in summaries are never
// displaced; the gate (slice p32-7b: no switch, the readiness table alone,
// test networks only), so a main network gives the generic card and no line;
// the contacts rule; Hide amounts; the matching line in every case; when the
// remembered approvals are forgotten; nothing written to storage; no switch
// and no Settings row left behind; the readiness entry's words; the
// summaries with the registration absent; mutants for "matches only when the
// engine says so" and "only a signed approval is remembered".
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-agent-purchase-app.mjs

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPersonalAgentProtocol,
  encodeErc20Transfer,
  formatRfc3339Utc,
  toHex,
} from '@shiba-wallet/chains-evm';
import { COMPANY, SHOP, CATALOGUE } from '../../demo/agent-purchase/shop/catalogue.mjs';
import { parseSendCalls, parseTypedDataV4 } from '../src/wallet/walletconnect.ts';
import { AsyncStorage } from '../src/wallet/store-keys.ts';
import { spenderRiskWarnings, summarizeTypedData } from '../src/wallet/typed-data-summary.ts';
import { annotateSendCalls, notifyWcEvent } from '../src/wallet/wc-extensions.ts';
import { matchRecipient } from '../src/wallet/contacts.ts';
import { featureReadiness, isFeatureAllowed } from '../src/config/readiness.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { AGENT_PURCHASE_DEMO_FEATURE, agentPurchaseDemoActive } from '../src/demo/agent-purchase/gate.ts';
import { MAX_APPROVALS_PER_CONNECTION, MAX_CONNECTIONS, createAgentPurchaseMemory } from '../src/demo/agent-purchase/payment-line.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? toHex(x) : x));
const same = (a, b) => json(a) === json(b);

// Nothing in this suite may write to the app's key-value store: every write is counted.
let storageWrites = 0;
for (const method of ['setItem', 'removeItem', 'mergeItem', 'multiSet', 'multiRemove', 'multiMerge', 'clear']) {
  if (typeof AsyncStorage?.[method] === 'function') {
    const original = AsyncStorage[method].bind(AsyncStorage);
    AsyncStorage[method] = (...args) => {
      storageWrites += 1;
      return original(...args);
    };
  }
}

const SEPOLIA = 'eip155:11155111';
const BASE_SEPOLIA = 'eip155:84532';
const MAINNET = 'eip155:1';
/** Main networks besides Ethereum's, for the gate (Base, Arbitrum One, OP Mainnet, Polygon PoS). */
const OTHER_MAINS = ['eip155:8453', 'eip155:42161', 'eip155:10', 'eip155:137'];
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'; // Circle's test USDC on Ethereum Sepolia (tokens.ts)
const OTHER_TOKEN = '0x6B175474E89094C44Da98b954EedeAC495271d0F';
const PAYER = '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0'; // the smart account the connection exposes
const OWNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'; // its owner key
const PAYEE = '0x8ba1f109551bD432803012645Ac136ddd64DBA72';
const OTHER_PAYEE = '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD';
const NOW = 1_790_000_000; // 2026-09-21 14:13:20 UTC
const BONE = CATALOGUE.find((item) => item.id === 'squeaky-bone');
const TRACKED = [{ assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: USDC }, symbol: 'USDC', decimals: 6 }];
const protocol = createPersonalAgentProtocol();

/** The demonstration shop's 403 answer for Path 1 (demo/agent-purchase/shop/shop.mjs personalAgentOffer). */
function answer({ item = BONE.name, quantity = 1, amount = BONE.price, token = USDC, payee = PAYEE, id = 'ord_0001', company = COMPANY, shop = SHOP, expiresAt = NOW + 600 } = {}) {
  return {
    status: 403,
    headers: {},
    body: {
      error: 'approval_required',
      operation: {
        operation_id: id,
        revision: 'r1',
        summary: `Buy ${quantity} x ${item} from ${shop}.`,
        terms: { company, shop, item, quantity, payment: { chain: SEPOLIA, token, amount: amount.toString(), payee }, approval_signature: 'required' },
        expires_at: formatRfc3339Utc(expiresAt),
      },
    },
  };
}
/** The engine's two requests for an answer: [approve, pay]. */
const requestsFor = (over = {}) => protocol.buildWalletRequests(answer(over), { payer: PAYER, now: NOW });
/** The approval as the sheet receives it (the app's parser). */
const approvalOf = (requests) => parseTypedDataV4(requests[0].params[1], SEPOLIA);
/** The payment's calls as the sheet receives them (the app's parser). */
const paymentOf = (requests) => parseSendCalls(requests[1].params, PAYER, SEPOLIA).calls;
/** A batch from the smart account, through the app's parser. */
function batch(calls) {
  const params = [{ version: '2.0.0', chainId: '0xaa36a7', from: PAYER, atomicRequired: true, calls: calls.map((c) => ({ to: c.to, data: toHex(c.data), value: `0x${(c.value ?? 0n).toString(16)}` })) }];
  return parseSendCalls(params, PAYER, SEPOLIA).calls;
}
const opts = (over = {}) => ({ signer: PAYER, nowSec: NOW, chainCaip2: SEPOLIA, trackedTokens: TRACKED, hidden: false, ...over });
const row = (s, label) => s.rows.find((r) => r.label === label)?.value;

/** A raw v4 JSON variant of the approval, parsed by the app (for the look-alikes). */
function variant(requests, change, chain = SEPOLIA) {
  const raw = JSON.parse(requests[0].params[1]);
  change(raw);
  return parseTypedDataV4(JSON.stringify(raw), chain);
}

// Fixtures outside the module: a permit and an ERC-3009 authorization on Ethereum Sepolia.
const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};
const AUTH_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};
const USDC_DOMAIN = { name: 'USDC', version: '2', chainId: 11155111, verifyingContract: USDC };
const DOMAIN_TYPE = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const permit = parseTypedDataV4(json({ types: { EIP712Domain: DOMAIN_TYPE, ...PERMIT_TYPES }, primaryType: 'Permit', domain: USDC_DOMAIN, message: { owner: PAYER, spender: PAYEE, value: 250_000n, nonce: 0n, deadline: BigInt(NOW + 600) } }), SEPOLIA);
const erc3009 = parseTypedDataV4(json({ types: { EIP712Domain: DOMAIN_TYPE, ...AUTH_TYPES }, primaryType: 'TransferWithAuthorization', domain: USDC_DOMAIN, message: { from: PAYER, to: PAYEE, value: 250_000n, validAfter: 0n, validBefore: BigInt(NOW + 600), nonce: `0x${'cd'.repeat(32)}` } }), SEPOLIA);

const REQUESTS = requestsFor();
const APPROVAL = approvalOf(REQUESTS);
const PAYMENT = paymentOf(REQUESTS);

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: the summaries with the registration absent');
// ---------------------------------------------------------------------------
const before = {
  approval: summarizeTypedData(APPROVAL, opts()),
  permit: summarizeTypedData(permit, opts()),
  erc3009: summarizeTypedData(erc3009, opts()),
  // The approval read on main networks (no tracked tokens there), for the gate's checks below.
  mains: Object.fromEntries([MAINNET, ...OTHER_MAINS].map((n) => [n, summarizeTypedData(APPROVAL, opts({ chainCaip2: n, trackedTokens: [] }))])),
};
check('without the module registered, the approval gets the generic card', before.approval.kind === 'generic' && before.approval.title === 'Typed data: PersonalAgentApproval');
check('…the permit and the ERC-3009 authorization get their built-in summaries', before.permit.kind === 'erc2612-permit' && before.erc3009.kind === 'erc3009-transfer');
check('…and a payment request gets no line', annotateSendCalls({ calls: PAYMENT, connection: { topic: 't0', chain: SEPOLIA, account: PAYER, owner: OWNER }, nowSec: NOW, trackedTokens: TRACKED, hidden: false }).length === 0);

await import('../src/demo/agent-purchase/register.ts');

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: the gate (slice p32-7b: no switch, the readiness table alone)');
// ---------------------------------------------------------------------------
{
  const entry = featureReadiness('agent-purchase-demo');
  check('the readiness row is still test networks only and enforced, under the gate\'s own id',
    AGENT_PURCHASE_DEMO_FEATURE === 'agent-purchase-demo' && entry.status === 'testnet-only' && entry.enforced === true);
  check('active on the test networks (Ethereum Sepolia, Base Sepolia), with nothing turned on first',
    agentPurchaseDemoActive(SEPOLIA) && agentPurchaseDemoActive(BASE_SEPOLIA));
  check('never active on a main network (Ethereum, Base, Arbitrum One, OP Mainnet, Polygon PoS)',
    [MAINNET, ...OTHER_MAINS].every((n) => !agentPurchaseDemoActive(n)));
  check('the gate is exactly the readiness table\'s answer for its row, on every network tried',
    [SEPOLIA, BASE_SEPOLIA, MAINNET, ...OTHER_MAINS].every((n) => agentPurchaseDemoActive(n) === isFeatureAllowed('agent-purchase-demo', n)));
}
check('registered, the approval on Ethereum Sepolia gets the purchase card at once (no switch to turn on)',
  summarizeTypedData(APPROVAL, opts()).kind === 'additional');

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: the purchase card');
// ---------------------------------------------------------------------------
const CARD = summarizeTypedData(APPROVAL, opts());
const DIGEST = APPROVAL.message.termsDigest;
const NAMES_WARNING = 'The company and shop names are what the request says. The wallet cannot check who is behind them: anyone can write any name.';
check('the approval the engine builds is recognised: the card\'s kind and title',
  CARD.kind === 'additional' && CARD.title === 'Purchase approval (personal agent, demonstration)');
check('the explanation: the exact sentence on what signing does not do, then what is true of the digest',
  CARD.explanation ===
    'Signing approves this purchase on these terms. It does not pay. A payment request should follow, and the wallet will say whether it matches. ' +
      'The message also carries a digest of the order’s full terms (Terms digest below). The wallet cannot check that digest against the fields shown, because it does not receive the terms the digest was computed from.',
  CARD.explanation);
check('every row, exactly, in order',
  same(CARD.rows, [
    { label: 'Company (as the request names it)', value: 'Shiba Supply Co.' },
    { label: 'Shop (as the request names it)', value: 'Bark & Mortar' },
    { label: 'Item', value: 'Squeaky Bone' },
    { label: 'Quantity', value: '1' },
    { label: 'Price', value: '0.25 USDC' },
    { label: 'Token contract', value: USDC, mono: true },
    { label: 'Payee', value: PAYEE, mono: true },
    { label: 'Approval valid until', value: '2026-09-21 14:23 UTC (in 10 min)' },
    { label: 'Order id', value: 'ord_0001', mono: true },
    { label: 'Revision', value: 'r1', mono: true },
    { label: 'Terms digest', value: DIGEST, mono: true },
  ]),
  json(CARD.rows));
check('the terms digest shown is the one in the signed message (32 bytes as hex)', /^0x[0-9a-f]{64}$/.test(DIGEST));
check('the payee is handed to the sheet in full as the recipient (contacts rule and class line)', same(CARD.spenders, [PAYEE]) && CARD.spenderRole === 'recipient');
check('the only warning on a well-formed approval: the names are unverified', same(CARD.warnings, [NAMES_WARNING]), json(CARD.warnings));
check('the class line the sheet adds for a regular-account payee (spenderRiskWarnings, role recipient)',
  same(spenderRiskWarnings(CARD.spenders, { [PAYEE.toLowerCase()]: { kind: 'eoa' } }, CARD.spenderRole), [`The recipient ${PAYEE} is a regular account with no contract code on this network.`]));
{
  const contact = { networkId: SEPOLIA, name: 'Bark & Mortar till', address: PAYEE, createdAt: '2026-12-19T00:00:00.000Z' };
  const lookalike = { ...contact, name: 'Look-alike', address: `${PAYEE.slice(0, 6)}${'0'.repeat(30)}${PAYEE.slice(-4)}` };
  const exact = matchRecipient(SEPOLIA, CARD.spenders[0], [contact]);
  const near = matchRecipient(SEPOLIA, CARD.spenders[0], [lookalike]);
  check('contacts: the name is shown on an exact match only', exact.kind === 'exact' && exact.contact.name === 'Bark & Mortar till');
  check('contacts: an address that only looks alike gives the look-alike warning, never the name', near.kind === 'lookalike');
}
{
  const hidden = summarizeTypedData(APPROVAL, opts({ hidden: true }));
  check('Hide amounts masks the price', row(hidden, 'Price') === '•••• USDC' && same(hidden.rows.filter((r) => r.label !== 'Price'), CARD.rows.filter((r) => r.label !== 'Price')));
}
{
  const untracked = summarizeTypedData(APPROVAL, opts({ trackedTokens: [] }));
  check('an untracked token: the price in base units and the untracked warning, the token address in full',
    row(untracked, 'Price') === '250000 base units (raw — this token is not tracked, so its decimals are unknown)' &&
      row(untracked, 'Token contract') === USDC &&
      same(untracked.warnings, [NAMES_WARNING, `The token ${USDC} is not tracked on this network, so its symbol and decimals are unknown and the price is shown in base units.`]),
    json(untracked.warnings));
}
{
  const atExpiry = summarizeTypedData(APPROVAL, opts({ nowSec: NOW + 600 }));
  const after = summarizeTypedData(APPROVAL, opts({ nowSec: NOW + 601 }));
  check('at the expiry second the approval is still valid (no warning, as the engine counts it)', same(atExpiry.warnings, [NAMES_WARNING]));
  check('after the expiry: the exact warning',
    same(after.warnings, [NAMES_WARNING, 'This approval expired at 2026-09-21 14:23 UTC (already passed). A payment request for it will not be shown as matching.']),
    json(after.warnings));
  const far = summarizeTypedData(approvalOf(requestsFor({ expiresAt: NOW + 3601 })), opts());
  const hour = summarizeTypedData(approvalOf(requestsFor({ expiresAt: NOW + 3600 })), opts());
  check('valid for more than an hour: the exact warning',
    same(far.warnings, [NAMES_WARNING, 'This approval stays valid until 2026-09-21 15:13 UTC (in 1 h), more than an hour from now. The demonstration shop’s orders last ten minutes, so a longer approval is unusual.']),
    json(far.warnings));
  check('valid for exactly an hour: no such warning', same(hour.warnings, [NAMES_WARNING]));
  // Slice p32-1g: the approval sheet reads the time again while the card is
  // shown (wallet/approval-clock.ts), so the same card at a later time must
  // differ exactly in its time-dependent parts.
  const others = (s) => s.rows.filter((r) => r.label !== 'Approval valid until');
  const sixMinutes = summarizeTypedData(APPROVAL, opts({ nowSec: NOW + 360 }));
  check('p32-1g: six minutes after opening the card reads "(in 4 min)", every other row and the warnings unchanged',
    row(sixMinutes, 'Approval valid until') === '2026-09-21 14:23 UTC (in 4 min)' && same(others(sixMinutes), others(CARD)) && same(sixMinutes.warnings, CARD.warnings),
    row(sixMinutes, 'Approval valid until'));
  check('p32-1g: one second past the expiry the row reads "(already passed)" and the expired warning appears',
    row(after, 'Approval valid until') === '2026-09-21 14:23 UTC (already passed)' && same(others(after), others(CARD)) && after.warnings.length === 2);
  const twoHours = approvalOf(requestsFor({ expiresAt: NOW + 7200 }));
  const farAtOpen = summarizeTypedData(twoHours, opts());
  const farLater = summarizeTypedData(twoHours, opts({ nowSec: NOW + 3600 }));
  check('p32-1g: an approval for two hours warns at opening "(in 2 h)", and no longer once an hour or less is left',
    farAtOpen.warnings.some((w) => /stays valid until 2026-09-21 16:13 UTC \(in 2 h\), more than an hour from now/.test(w)) && same(farLater.warnings, [NAMES_WARNING]) &&
      row(farLater, 'Approval valid until') === '2026-09-21 16:13 UTC (in 1 h)',
    `${json(farAtOpen.warnings)} / ${json(farLater.warnings)}`);
}
{
  const sneaky = summarizeTypedData(approvalOf(requestsFor({ item: 'Squeaky\u200bBone', shop: 'Bark \u202e& Mortar' })), opts());
  check('invisible and direction-changing characters (which the engine accepts) are shown as spaces, with the exact warning',
    row(sneaky, 'Item') === 'Squeaky Bone' && row(sneaky, 'Shop (as the request names it)') === 'Bark  & Mortar' &&
      same(sneaky.warnings, [NAMES_WARNING, 'A name or the item contains invisible or direction-changing characters. They are shown above as spaces. Text written this way can be made to look like other text.']),
    json(sneaky.warnings));
}
{
  // parseTypedDataV4 already refuses a domain chain other than the active one; the card's own check is a second line.
  const elsewhere = summarizeTypedData(APPROVAL, opts({ chainCaip2: BASE_SEPOLIA, trackedTokens: [] }));
  check('an approval read while another test network is active: the other-network warning',
    elsewhere.warnings.includes(`This approval names the network ${SEPOLIA}, not the connected network ${BASE_SEPOLIA}.`), json(elsewhere.warnings));
  let refused = false;
  try {
    parseTypedDataV4(REQUESTS[0].params[1], BASE_SEPOLIA);
  } catch {
    refused = true;
  }
  check('…which the sheet never reaches: parseTypedDataV4 refuses the approval while Base Sepolia is active', refused);
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: look-alikes and refused values get the generic card');
// ---------------------------------------------------------------------------
{
  const generic = (td) => summarizeTypedData(td, opts()).kind === 'generic';
  const fields = (raw) => raw.types.PersonalAgentApproval;
  const cases = [
    ['a field added', (raw) => { fields(raw).push({ name: 'note', type: 'string' }); raw.message.note = 'hi'; }],
    ['a field renamed (item → product)', (raw) => { fields(raw)[4].name = 'product'; raw.message.product = raw.message.item; delete raw.message.item; }],
    ['two fields reordered (token and amount)', (raw) => { const f = fields(raw); [f[6], f[7]] = [f[7], f[6]]; }],
    ['a field retyped (quantity as uint64)', (raw) => { fields(raw)[5].type = 'uint64'; }],
    ['another domain name', (raw) => { raw.domain.name = 'Shiba Wallet personal-agent approvals'; }],
    ['another domain version', (raw) => { raw.domain.version = '0.3'; }],
    ['a verifying contract added to the domain', (raw) => { raw.domain.verifyingContract = USDC; raw.types.EIP712Domain.push({ name: 'verifyingContract', type: 'address' }); }],
    ['another primary type', (raw) => { raw.types.PersonalAgentApprovaI = raw.types.PersonalAgentApproval; delete raw.types.PersonalAgentApproval; raw.primaryType = 'PersonalAgentApprovaI'; }],
    ['an amount of zero (refused by the engine)', (raw) => { raw.message.amount = '0'; }],
    ['a quantity of zero (refused by the engine)', (raw) => { raw.message.quantity = '0'; }],
    ['an empty item name (refused by the engine)', (raw) => { raw.message.item = ''; }],
    ['an order id that is not printable ASCII (refused by the engine)', (raw) => { raw.message.operationId = 'ord_ü'; }],
  ];
  for (const [what, change] of cases) check(`${what} → the generic card`, generic(variant(REQUESTS, change)));
  check('a domain chain other than Ethereum Sepolia, on that network (refused by the engine) → the generic card',
    summarizeTypedData(variant(REQUESTS, (raw) => { raw.domain.chainId = 84532; }, BASE_SEPOLIA), opts({ chainCaip2: BASE_SEPOLIA })).kind === 'generic');
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: built-in summaries are never displaced; main networks');
// ---------------------------------------------------------------------------
check('with the module registered: the permit is summarised exactly as without it', same(summarizeTypedData(permit, opts()), before.permit));
check('…and the ERC-3009 authorization too', same(summarizeTypedData(erc3009, opts()), before.erc3009));
check('on a main network the card does nothing (the generic card)',
  summarizeTypedData(APPROVAL, opts({ chainCaip2: MAINNET, trackedTokens: [] })).kind === 'generic');
check('…on every main network tried, exactly the summary the wallet gave before the module was registered',
  [MAINNET, ...OTHER_MAINS].every((n) => before.mains[n].kind === 'generic' && same(summarizeTypedData(APPROVAL, opts({ chainCaip2: n, trackedTokens: [] })), before.mains[n])));

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: the matching line');
// ---------------------------------------------------------------------------
let topicCount = 0;
const newConnection = () => ({ topic: `topic-${++topicCount}`, chain: SEPOLIA, account: PAYER, owner: OWNER });
const signed = (connection, typedData = APPROVAL, nowSec = NOW) => notifyWcEvent({ kind: 'typed-data-signed', connection, typedData, nowSec });
const sent = (connection, calls, nowSec = NOW) => notifyWcEvent({ kind: 'calls-sent', connection, calls, nowSec });
const lineFor = (connection, calls, over = {}) => annotateSendCalls({ calls, connection, nowSec: NOW, trackedTokens: TRACKED, hidden: false, ...over });
const PURCHASE = `Squeaky Bone, 0.25 USDC to ${PAYEE}`;
const differs = (parts) => ({ tone: 'warning', text: `This payment does not match the purchase you approved on this connection (${PURCHASE}): ${parts.join('; ')}.` });

{
  const c = newConnection();
  check('no approval on the connection: no line', lineFor(c, PAYMENT).length === 0);
  summarizeTypedData(APPROVAL, opts()); // the card was shown, and the user rejected the request: no event
  check('an approval shown but rejected is not remembered: no line', lineFor(c, PAYMENT).length === 0);
  signed(c);
  check('after the approval was signed, the engine\'s payment: MATCHES, naming the item, the amount with its symbol and the payee',
    same(lineFor(c, PAYMENT), [{ tone: 'statement', text: `This payment matches the purchase you approved on this connection: ${PURCHASE}.` }]), json(lineFor(c, PAYMENT)));
  check('Hide amounts masks the amount in the line',
    lineFor(c, PAYMENT, { hidden: true })[0]?.text === `This payment matches the purchase you approved on this connection: Squeaky Bone, •••• USDC to ${PAYEE}.`);
  check('another connection: no line', lineFor(newConnection(), PAYMENT).length === 0);
  check('another account on the same connection: no line', lineFor({ ...c, account: OWNER, owner: null }, PAYMENT).length === 0);
  check('the same connection on a main network: no line', lineFor({ ...c, chain: MAINNET }, PAYMENT).length === 0);

  const cases = [
    ['another payee', batch([{ to: USDC, data: encodeErc20Transfer(OTHER_PAYEE, BONE.price) }]), [`it pays ${OTHER_PAYEE}, not the approved payee ${PAYEE} (another payee)`]],
    ['another amount', batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, 500_000n) }]), ['it pays 0.5 USDC, not the approved 0.25 USDC (another amount)']],
    ['another token', batch([{ to: OTHER_TOKEN, data: encodeErc20Transfer(PAYEE, BONE.price) }]), [`it calls ${OTHER_TOKEN}, not the approved token contract ${USDC} (another token)`]],
    ['more than one call', batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, BONE.price) }, { to: USDC, data: encodeErc20Transfer(PAYEE, BONE.price) }]), ['it has 2 calls, and the approved payment is exactly one token transfer']],
    ['some of the network\'s coin sent as well', batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, BONE.price), value: 1n }]), ['it also sends some of the network’s own coin']],
    ['not a transfer (an approval of the same amount)', batch([{ to: USDC, data: new Uint8Array([0x09, 0x5e, 0xa7, 0xb3, ...encodeErc20Transfer(PAYEE, BONE.price).slice(4)]) }]), ['it is not a plain token transfer']],
  ];
  for (const [what, calls, parts] of cases) {
    check(`${what}: a warning that says what differs`, same(lineFor(c, calls), [differs(parts)]), json(lineFor(c, calls)));
  }
  check('another amount under Hide amounts: both amounts masked',
    same(lineFor(c, cases[1][1], { hidden: true }), [{ tone: 'warning', text: `This payment does not match the purchase you approved on this connection (Squeaky Bone, •••• USDC to ${PAYEE}): it pays •••• USDC, not the approved •••• USDC (another amount).` }]));
  check('after the expiry: a warning naming it',
    same(lineFor(c, PAYMENT, { nowSec: NOW + 601 }), [differs(['the approval expired at 2026-09-21 14:23 UTC (already passed)'])]), json(lineFor(c, PAYMENT, { nowSec: NOW + 601 })));
  check('at the expiry second: still MATCHES (the engine\'s rule)', lineFor(c, PAYMENT, { nowSec: NOW + 600 })[0]?.tone === 'statement');

  sent(c, PAYMENT);
  check('after a first matching payment was sent: the same payment again gets the second-payment warning',
    same(lineFor(c, PAYMENT), [{ tone: 'warning', text: `A payment with these terms was already sent on this connection for the purchase you approved (${PURCHASE}). Approving this one pays a second time.` }]), json(lineFor(c, PAYMENT)));
  check('…and any other payment: nothing is still open',
    same(lineFor(c, cases[0][1]), [{ tone: 'warning', text: 'This payment does not match any purchase still open on this connection: a matching payment was already sent for every purchase you approved here.' }]));

  notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
  check('when the connection ends, its approvals are forgotten: no line', lineFor(c, PAYMENT).length === 0);
}
{
  // Several approvals open on one connection.
  const c = newConnection();
  const second = requestsFor({ id: 'ord_0002', item: 'Tennis Ball', amount: 100_000n });
  signed(c);
  signed(c, approvalOf(second));
  check('two approvals open: the payment of the first matches the first',
    lineFor(c, PAYMENT)[0]?.text === `This payment matches the purchase you approved on this connection: ${PURCHASE}.`);
  check('…and the payment of the second matches the second',
    lineFor(c, paymentOf(second))[0]?.text === `This payment matches the purchase you approved on this connection: Tennis Ball, 0.1 USDC to ${PAYEE}.`);
  check('a payment that matches neither is compared with the approval it differs from least (here the Tennis Ball, by amount only)',
    lineFor(c, batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, 100_001n) }]))[0]?.text ===
      `This payment does not match the purchase you approved on this connection (Tennis Ball, 0.1 USDC to ${PAYEE}): it pays 0.100001 USDC, not the approved 0.1 USDC (another amount).`);
  const twin = requestsFor({ id: 'ord_0003' });
  signed(c, approvalOf(twin));
  check('two open approvals with exactly the same payment: MATCHES, and says it cannot tell which order is paid',
    lineFor(c, PAYMENT)[0]?.text ===
      `This payment matches the purchase you approved on this connection: ${PURCHASE}. More than one approval on this connection has exactly these terms, so the wallet cannot tell which order this pays.`);
  sent(c, PAYMENT);
  check('after one of the twins was paid, the other still matches (no second-payment warning yet)',
    lineFor(c, PAYMENT)[0]?.text === `This payment matches the purchase you approved on this connection: ${PURCHASE}.`);
  sent(c, PAYMENT);
  check('after both were paid: the second-payment warning', lineFor(c, PAYMENT)[0]?.tone === 'warning' && /already sent/.test(lineFor(c, PAYMENT)[0]?.text ?? ''));
}
{
  // Main networks (the gate): nothing is remembered there, nothing marked paid, nothing said.
  const c = newConnection();
  signed({ ...c, chain: MAINNET });
  check('an approval signed on a main-network connection is not remembered: on the test network, no line', lineFor(c, PAYMENT).length === 0);
  signed(c, permit);
  check('a signed typed-data request that is not an approval is not remembered', lineFor(c, PAYMENT).length === 0);
  signed(c);
  check('…then signed on the test network: MATCHES', lineFor(c, PAYMENT)[0]?.tone === 'statement');
  check('the same connection on any main network: no line', OTHER_MAINS.every((n) => lineFor({ ...c, chain: n }, PAYMENT).length === 0));
  sent({ ...c, chain: MAINNET }, PAYMENT);
  check('a payment sent on a main network does not mark the approval as paid: still MATCHES on the test network', lineFor(c, PAYMENT)[0]?.tone === 'statement');
  notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
}
{
  // Another test network (the CTO's addition to slice p32-7b): an approval names its network, and a batch on any other
  // network never matches it, is never marked as its payment, and gets a warning that names both networks. The wallet
  // serves a connection on the active network only, so this is a second line, like the card's own other-network warning.
  const c = newConnection();
  const elsewhere = { ...c, chain: BASE_SEPOLIA };
  signed(c);
  const there = lineFor(elsewhere, PAYMENT, { trackedTokens: [] });
  check('the same batch on another test network does not match an approval that names Ethereum Sepolia: a warning that names both networks',
    there.length === 1 && there[0].tone === 'warning' &&
      there[0].text.includes(`it is on the network ${BASE_SEPOLIA}, and the approval names the network ${SEPOLIA}`), json(there));
  check('…and the line never says "matches" there', !/This payment matches/.test(there[0]?.text ?? ''), json(there));
  sent(elsewhere, PAYMENT);
  check('a batch sent on another test network does not mark the approval as paid: still MATCHES on its own network',
    lineFor(c, PAYMENT)[0]?.tone === 'statement', json(lineFor(c, PAYMENT)));
  sent(c, PAYMENT);
  const after = lineFor(elsewhere, PAYMENT, { trackedTokens: [] });
  check('after the approval was paid on its own network, the same batch on another test network is not called a second payment of it',
    after.length === 1 && after[0].tone === 'warning' && !/already sent on this connection for the purchase/.test(after[0].text), json(after));
  notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: when the remembered approvals are forgotten (slice p32-7b, point 4)');
// ---------------------------------------------------------------------------
{
  const local = () => createAgentPurchaseMemory(protocol, () => true);
  const conn = (topic) => ({ topic, chain: SEPOLIA, account: PAYER, owner: OWNER });
  const sign = (memory, connection, typedData = APPROVAL) => memory.observer({ kind: 'typed-data-signed', connection, typedData, nowSec: NOW });
  const line = (memory, connection, calls = PAYMENT, nowSec = NOW) => memory.annotator({ calls, connection, nowSec, trackedTokens: TRACKED, hidden: false });

  check('the memory offers no way to forget everything at once (the switch that did so is gone): only the annotator, the observer and the count',
    same(Object.keys(local()).sort(), ['annotator', 'observer', 'size']));

  // A connection that ends: only its own approvals go.
  {
    const m = local();
    sign(m, conn('ends'));
    sign(m, conn('stays'));
    m.observer({ kind: 'connection-ended', topic: 'ends' });
    check('a connection that ends forgets its own approvals, and only those', line(m, conn('ends')) === null && line(m, conn('stays'))?.tone === 'statement' && m.size() === 1);
    m.observer({ kind: 'connection-ended', topic: 'stays' });
    check('…and once every connection has ended nothing is remembered', m.size() === 0);
  }
  // A start of the app: register.ts makes a new memory, which knows nothing of another's.
  {
    const before = local();
    sign(before, conn('restart'));
    const after = local();
    check('a new memory (as after a restart of the app) remembers nothing: no line for a connection the old one knew',
      before.size() === 1 && after.size() === 0 && line(after, conn('restart')) === null);
  }
  // The expiry of an approval: kept, so that a late payment request is told why it does not match.
  {
    const m = local();
    sign(m, conn('late'));
    check('an approval past its expiry is still remembered (a late payment gets the expiry named, not silence)',
      m.size() === 1 && line(m, conn('late'), PAYMENT, NOW + 601)?.tone === 'warning' && /the approval expired at/.test(line(m, conn('late'), PAYMENT, NOW + 601)?.text ?? ''));
  }
  // The bounds: the oldest approval of a connection, and the connection with the oldest approval, go first.
  {
    const m = local();
    const c = conn('many');
    const first = requestsFor({ id: 'ord_first', amount: 123_456n });
    sign(m, c, approvalOf(first));
    for (let i = 0; i < MAX_APPROVALS_PER_CONNECTION; i += 1) sign(m, c, approvalOf(requestsFor({ id: `ord_${i}` })));
    check(`at most ${MAX_APPROVALS_PER_CONNECTION} approvals per connection: the oldest is forgotten first`,
      m.size() === MAX_APPROVALS_PER_CONNECTION && line(m, c, paymentOf(first))?.tone === 'warning' && line(m, c)?.tone === 'statement');
  }
  {
    const m = local();
    for (let i = 0; i <= MAX_CONNECTIONS; i += 1) sign(m, conn(`conn-${i}`));
    check(`at most ${MAX_CONNECTIONS} connections: the one with the oldest approval is forgotten first`,
      m.size() === MAX_CONNECTIONS && line(m, conn('conn-0')) === null && line(m, conn('conn-1'))?.tone === 'statement' && line(m, conn(`conn-${MAX_CONNECTIONS}`))?.tone === 'statement');
  }
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: mutants (each must be caught)');
// ---------------------------------------------------------------------------
{
  // "MATCHES only when the engine says so": the line follows the engine's matchesPayment, never its own comparison.
  const lineWith = (proto, calls) => {
    const memory = createAgentPurchaseMemory(proto, () => true);
    const connection = { topic: 'mutant', chain: SEPOLIA, account: PAYER, owner: OWNER };
    memory.observer({ kind: 'typed-data-signed', connection, typedData: APPROVAL, nowSec: NOW });
    return memory.annotator({ calls, connection, nowSec: NOW, trackedTokens: TRACKED, hidden: false });
  };
  const neverMatches = { ...protocol, matchesPayment: () => false };
  const alwaysMatches = { ...protocol, matchesPayment: () => true };
  const otherPayee = batch([{ to: USDC, data: encodeErc20Transfer(OTHER_PAYEE, BONE.price) }]);
  check('the real engine: the exact payment MATCHES and the other payee does not', lineWith(protocol, PAYMENT)?.tone === 'statement' && lineWith(protocol, otherPayee)?.tone === 'warning');
  check('caught: an engine that never matches turns the exact payment into a warning (the line does not decide by itself)', lineWith(neverMatches, PAYMENT)?.tone === 'warning');
  check('caught: an engine that always matches turns the other payee into MATCHES (the line does not decide by itself)', lineWith(alwaysMatches, otherPayee)?.tone === 'statement');
}
{
  // "Only a signed approval is remembered": a memory that remembers when the card is shown is caught by the
  // "shown but rejected" case above.
  const shownButRejectedGivesNoLine = (rememberOnShow) => {
    const memory = createAgentPurchaseMemory(protocol, () => true);
    const connection = { topic: 'mutant-2', chain: SEPOLIA, account: PAYER, owner: OWNER };
    // Showing the card: the real module never feeds the memory here; the mutant does.
    if (rememberOnShow) memory.observer({ kind: 'typed-data-signed', connection, typedData: APPROVAL, nowSec: NOW });
    return memory.annotator({ calls: PAYMENT, connection, nowSec: NOW, trackedTokens: TRACKED, hidden: false }) === null;
  };
  check('the real module: an approval only shown leaves no line', shownButRejectedGivesNoLine(false));
  check('caught: a module that remembers an approval when it is only shown', !shownButRejectedGivesNoLine(true));
  // And the wallet sends the event only after a signature was handed back (proved in check-wc-extensions.mjs);
  // the card itself never touches the memory:
  const card = readFileSync(join(APP, 'src/demo/agent-purchase/approval-card.ts'), 'utf8');
  check('the card does not import the memory or send an event', !/payment-line|notifyWcEvent|observer/.test(card.replace(/\/\*[\s\S]*?\*\//g, '')));
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: nothing written to storage; the module\'s places');
// ---------------------------------------------------------------------------
check(`no write to the app\'s key-value store during the whole suite (${storageWrites} writes)`, storageWrites === 0);
{
  const folder = join(APP, 'src/demo/agent-purchase');
  const sources = readdirSync(folder).map((f) => readFileSync(join(folder, f), 'utf8')).join('\n');
  check('the module\'s sources name no store (no AsyncStorage, secure store, store keys or preferences writer)',
    !/AsyncStorage|SecureStore|store-keys|writeStoreItem|setItem|PrefsContext|usePrefs/.test(sources));
  check('the module\'s files are exactly the card, the line, the gate, the registration and the text helpers (no switch, no Settings row)',
    same(readdirSync(folder).sort(), ['approval-card.ts', 'gate.ts', 'payment-line.ts', 'register.ts', 'text.ts']), json(readdirSync(folder)));
  const code = sources.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  check('the module\'s code holds no switch: no state that turns it on or off, no subscription, no React',
    !/switchedOn|setAgentPurchase|subscribe|useSyncExternalStore|from 'react|Switch|onAgentPurchaseDemoOff/.test(code));
  const settings = readFileSync(join(APP, 'src/screens/SettingsScreen.tsx'), 'utf8');
  check('Settings no longer renders or imports anything of the module', !settings.includes('demo:agent-purchase') && !settings.includes('demo/agent-purchase') && !/AgentPurchase/.test(settings));
  const app = readFileSync(join(APP, 'App.tsx'), 'utf8');
  check('the one registration point: App.tsx imports register between the markers',
    /\/\/ demo:agent-purchase begin\n(?:\/\/[^\n]*\n)*import '\.\/src\/demo\/agent-purchase\/register';\n\/\/ demo:agent-purchase end/.test(app));
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: the strings (slice p32-7b: the switch\'s notes are gone; the readiness entry says what is true)');
// ---------------------------------------------------------------------------
{
  const block = (text) => {
    const from = text.indexOf('// demo:agent-purchase begin');
    const to = text.indexOf('// demo:agent-purchase end');
    return from >= 0 && to > from ? text.slice(from, to) : '';
  };
  const ids = (text) => [...block(text).matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]);
  const enText = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
  const esText = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
  const expected = ['readiness.agent-purchase-demo.title', 'readiness.agent-purchase-demo.reason'];
  check('en.ts: the module\'s block holds exactly its readiness title and reason', same(ids(enText), expected), json(ids(enText)));
  check('es.ts: the same two ids', same(ids(esText), expected), json(ids(esText)));
  check('no string id of the switch is left in either language', Object.keys(en).concat(Object.keys(es)).every((id) => !id.startsWith('settings.agentDemo')));

  const reason = featureReadiness('agent-purchase-demo').reason;
  check('the English entry is the readiness table\'s reason, word for word', en['readiness.agent-purchase-demo.reason'] === reason);
  check('the reason says: test networks only; this project\'s own draft; any app on a test network can use it; names as the request gives them',
    reason.startsWith('On test networks only, this wallet shows a purchase approval') && reason.includes('this project’s own draft format') &&
      reason.includes('any app connected on a test network can use it') && reason.includes('only as the request gives them'), reason);
  check('the reason says where the card and the line have been seen, and where not',
    reason.includes('seen only on an Android emulator, with some of their warnings but not all, and never on a real phone or in a real build of the app'), reason);
  check('the reason no longer describes something the user switches on', !/switch|Settings|Developer|turn(?:ed)? (?:it )?(?:on|off)|off by default|offers it/i.test(reason), reason);
  const spanish = es['readiness.agent-purchase-demo.reason'];
  check('the Spanish draft says the same: test networks only; own draft; any app; emulator only, never a real phone or build',
    spanish.startsWith('Solo en redes de prueba, esta billetera muestra una aprobación de compra') && spanish.includes('formato borrador propio de este proyecto') &&
      spanish.includes('cualquier aplicación conectada en una red de prueba puede usarlo') &&
      spanish.includes('solo se han visto en un emulador de Android, con algunas de sus advertencias pero no todas, y nunca en un teléfono real ni en una versión real de la aplicación'), spanish);
  check('the Spanish draft names no switch either', !/interruptor|Ajustes|Desarrollador|activad|desactiv|la ofrece/i.test(spanish), spanish);
}

console.log(`\ncheck-agent-purchase-app: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;

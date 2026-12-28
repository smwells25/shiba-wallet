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
// engine says so" and "only a signed approval is remembered"; the item last
// in every line that names a purchase, after its label, with nothing of the
// wallet's after it, and the longest line of each kind still short enough to
// be shown (slice p32-7c).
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
import { MAX_ANNOTATION_LENGTH, annotateSendCalls, notifyWcEvent, registerSendCallsAnnotator } from '../src/wallet/wc-extensions.ts';
import { matchRecipient } from '../src/wallet/contacts.ts';
import { featureReadiness, isFeatureAllowed } from '../src/config/readiness.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import * as I from '../src/i18n/index.ts';
import * as CARD_TEXT from '../src/demo/agent-purchase/approval-card.ts';
import * as LINE_TEXT from '../src/demo/agent-purchase/payment-line.ts';
import { visibleText } from '../src/demo/agent-purchase/text.ts';
import { AGENT_PURCHASE_DEMO_FEATURE, agentPurchaseDemoActive } from '../src/demo/agent-purchase/gate.ts';
import {
  MAX_APPROVALS_PER_CONNECTION,
  MAX_CONNECTIONS,
  PAYMENT_LINE_DIFFERS_TOO_LONG,
  PAYMENT_LINE_SEVERAL,
  createAgentPurchaseMemory,
  paymentLineAlreadyPaid,
  paymentLineDiffers,
  paymentLineMatches,
} from '../src/demo/agent-purchase/payment-line.ts';
import { check, failed, passed } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { readScreen } from './screen-parts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');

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

// Slice p33-26: the card's and the line's texts, by string id. BEFORE_P33_26 is the English as it stood in
// approval-card.ts and payment-line.ts at commit e5451df (written out here, not imported from the changed source; a
// `${…}` of the source is the `{name}` placeholder). SPANISH_P33_26 is the Spanish draft, word for word.
const BEFORE_P33_26 = {
  'agent-purchase-demo.card.title': 'Purchase approval (personal agent, demonstration)',
  'agent-purchase-demo.card.doesNotPay': 'Signing approves this purchase on these terms. It does not pay. A payment request should follow. If it comes as a batch request on this connection, the wallet says whether it matches these terms; about a payment asked for in any other way, the wallet says nothing.',
  'agent-purchase-demo.card.digestNote': 'The message also carries a digest of the order’s full terms (Terms digest below). The wallet cannot check that digest against the fields shown, because it does not receive the terms the digest was computed from.',
  'agent-purchase-demo.card.namesUnverified': 'The company, shop and item names are what the request says. The wallet cannot check who is behind them or what will be delivered: anyone can write any name.',
  'agent-purchase-demo.card.hiddenCharacters': 'A name or the item contains invisible or direction-changing characters. They are shown above as spaces. Text written this way can be made to look like other text.',
  'agent-purchase-demo.card.untrackedToken': 'The token {token} is not tracked on this network, so its symbol and decimals are unknown and the price is shown in base units.',
  'agent-purchase-demo.card.expired': 'This approval expired at {time}. A payment request for it will not be shown as matching.',
  'agent-purchase-demo.card.farExpiry': 'This approval stays valid until {time}, more than an hour from now. A purchase made on the spot is usually paid within minutes, so an approval that stays valid this long is unusual.',
  'agent-purchase-demo.card.otherChain': 'This approval names the network {named}, not the connected network {connected}.',
  'agent-purchase-demo.row.company': 'Company (as the request names it)',
  'agent-purchase-demo.row.shop': 'Shop (as the request names it)',
  'agent-purchase-demo.row.item': 'Item (as the request names it)',
  'agent-purchase-demo.row.quantity': 'Quantity',
  'agent-purchase-demo.row.price': 'Price',
  'agent-purchase-demo.row.payee': 'Payee',
  'agent-purchase-demo.row.validUntil': 'Approval valid until',
  'agent-purchase-demo.row.orderId': 'Order id',
  'agent-purchase-demo.row.revision': 'Revision',
  'agent-purchase-demo.row.termsDigest': 'Terms digest',
  'agent-purchase-demo.line.purchase': '{amount} to {payee}',
  'agent-purchase-demo.line.itemLabel': 'Item, as the request names it:',
  'agent-purchase-demo.line.itemLabelShortened': 'Item, as the request names it (shortened to fit this line):',
  'agent-purchase-demo.line.matches': 'This payment matches the purchase you approved on this connection: {purchase}.',
  'agent-purchase-demo.line.several': 'More than one approval on this connection has exactly these terms, so the wallet cannot tell which order this pays.',
  'agent-purchase-demo.line.alreadyPaid': 'A payment with these terms was already sent on this connection for the purchase you approved ({purchase}). Approving this one pays a second time.',
  'agent-purchase-demo.line.differs': 'This payment does not match the purchase you approved on this connection ({purchase}): {differences}.',
  'agent-purchase-demo.line.unexplained': 'it differs in a way the wallet cannot name (the engine’s comparison says it does not match)',
  'agent-purchase-demo.line.otherNetwork': 'it is on the network {here}, and the approval names the network {named}',
  'agent-purchase-demo.line.differsTooLong': 'This payment does not match the purchase you approved on this connection. What differs is too long to show in this line: compare the token, the payee and the amount of this request with what you approved.',
  'agent-purchase-demo.line.allPaid': 'This payment does not match any purchase still open on this connection: a matching payment was already sent for every purchase you approved here.',
  'agent-purchase-demo.line.calls': 'it has {count} calls, and the approved payment is exactly one token transfer',
  'agent-purchase-demo.line.otherToken': 'it calls {to}, not the approved token contract {token} (another token)',
  'agent-purchase-demo.line.coin': 'it also sends some of the network’s own coin',
  'agent-purchase-demo.line.notTransfer': 'it is not a plain token transfer',
  'agent-purchase-demo.line.otherPayee': 'it pays {to}, not the approved payee {payee} (another payee)',
  'agent-purchase-demo.line.otherAmount': 'it pays {amount}, not the approved {approved} (another amount)',
  'agent-purchase-demo.line.expired': 'the approval expired at {time}',
  'agent-purchase-demo.line.otherSender': 'it would be sent from {sender}, not from the approving account {payer}',
};
const SPANISH_P33_26 = {
  'agent-purchase-demo.card.title': 'Aprobación de compra (agente personal, demostración)',
  'agent-purchase-demo.card.doesNotPay': 'Firmar aprueba esta compra en estas condiciones. No paga. Debería seguir una solicitud de pago. Si llega como una solicitud de lote en esta conexión, la billetera dice si coincide con estas condiciones; sobre un pago pedido de cualquier otra forma, la billetera no dice nada.',
  'agent-purchase-demo.card.digestNote': 'El mensaje también incluye un resumen (digest) de todas las condiciones del pedido («Resumen de las condiciones», abajo). La billetera no puede comprobar ese resumen frente a los campos mostrados, porque no recibe las condiciones a partir de las que se calculó.',
  'agent-purchase-demo.card.namesUnverified': 'Los nombres de la empresa, de la tienda y del artículo son lo que dice la solicitud. La billetera no puede comprobar quién está detrás de ellos ni qué se entregará: cualquiera puede escribir cualquier nombre.',
  'agent-purchase-demo.card.hiddenCharacters': 'Un nombre o el artículo contiene caracteres invisibles o que cambian la dirección del texto. Arriba se muestran como espacios. Un texto escrito así puede hacerse pasar por otro texto.',
  'agent-purchase-demo.card.untrackedToken': 'El token {token} no se sigue en esta red, así que su símbolo y sus decimales son desconocidos y el precio se muestra en unidades base.',
  'agent-purchase-demo.card.expired': 'Esta aprobación caducó el {time}. Ninguna solicitud de pago para ella se mostrará como coincidente.',
  'agent-purchase-demo.card.farExpiry': 'Esta aprobación sigue siendo válida hasta el {time}, más de una hora a partir de ahora. Una compra hecha en el momento suele pagarse en cuestión de minutos, así que una aprobación que sigue siendo válida tanto tiempo es inusual.',
  'agent-purchase-demo.card.otherChain': 'Esta aprobación nombra la red {named}, no la red conectada {connected}.',
  'agent-purchase-demo.row.company': 'Empresa (tal como la nombra la solicitud)',
  'agent-purchase-demo.row.shop': 'Tienda (tal como la nombra la solicitud)',
  'agent-purchase-demo.row.item': 'Artículo (tal como lo nombra la solicitud)',
  'agent-purchase-demo.row.quantity': 'Cantidad',
  'agent-purchase-demo.row.price': 'Precio',
  'agent-purchase-demo.row.payee': 'Beneficiario',
  'agent-purchase-demo.row.validUntil': 'Aprobación válida hasta',
  'agent-purchase-demo.row.orderId': 'ID del pedido',
  'agent-purchase-demo.row.revision': 'Revisión',
  'agent-purchase-demo.row.termsDigest': 'Resumen de las condiciones',
  'agent-purchase-demo.line.purchase': '{amount} a {payee}',
  'agent-purchase-demo.line.itemLabel': 'Artículo, tal como lo nombra la solicitud:',
  'agent-purchase-demo.line.itemLabelShortened': 'Artículo, tal como lo nombra la solicitud (acortado):',
  'agent-purchase-demo.line.matches': 'Este pago coincide con la compra que aprobaste en esta conexión: {purchase}.',
  'agent-purchase-demo.line.several': 'Más de una aprobación en esta conexión tiene exactamente estas condiciones, así que la billetera no puede saber qué pedido paga este pago.',
  'agent-purchase-demo.line.alreadyPaid': 'Ya se envió en esta conexión un pago con estas condiciones para la compra que aprobaste ({purchase}). Si apruebas este, pagas por segunda vez.',
  'agent-purchase-demo.line.differs': 'Este pago no coincide con la compra que aprobaste en esta conexión ({purchase}): {differences}.',
  'agent-purchase-demo.line.unexplained': 'difiere de una forma que la billetera no sabe nombrar (la comparación del motor de la billetera dice que no coincide)',
  'agent-purchase-demo.line.otherNetwork': 'está en la red {here}, y la aprobación nombra la red {named}',
  'agent-purchase-demo.line.differsTooLong': 'Este pago no coincide con la compra que aprobaste en esta conexión. Lo que difiere es demasiado largo para mostrarlo en esta línea: compara el token, el beneficiario y el importe de esta solicitud con lo que aprobaste.',
  'agent-purchase-demo.line.allPaid': 'Este pago no coincide con ninguna compra aún abierta en esta conexión: ya se envió un pago coincidente para cada compra que aprobaste aquí.',
  'agent-purchase-demo.line.calls': 'tiene {count} llamadas, y el pago aprobado es exactamente una transferencia de token',
  'agent-purchase-demo.line.otherToken': 'llama a {to}, no al contrato del token aprobado {token} (otro token)',
  'agent-purchase-demo.line.coin': 'también envía algo de la moneda propia de la red',
  'agent-purchase-demo.line.notTransfer': 'no es una transferencia simple de token',
  'agent-purchase-demo.line.otherPayee': 'paga a {to}, no al beneficiario aprobado {payee} (otro beneficiario)',
  'agent-purchase-demo.line.otherAmount': 'paga {amount}, no el importe aprobado de {approved} (otro importe)',
  'agent-purchase-demo.line.expired': 'la aprobación caducó el {time}',
  'agent-purchase-demo.line.otherSender': 'se enviaría desde {sender}, no desde la cuenta que aprobó, {payer}',
};
/** The two general entries the module shows, outside its block: [id, English at e5451df, Spanish]. */
const GENERAL_P33_26 = [
  ['send.row.tokenContract', 'Token contract', 'Contrato del token'],
  ['aa.lanes.baseUnits', '{amount} base units', '{amount} unidades base'],
];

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
const NAMES_WARNING = 'The company, shop and item names are what the request says. The wallet cannot check who is behind them or what will be delivered: anyone can write any name.';
check('the approval the engine builds is recognised: the card\'s kind and title',
  CARD.kind === 'additional' && CARD.title === 'Purchase approval (personal agent, demonstration)');
check('the explanation: the exact sentence on what signing does not do, then what is true of the digest',
  CARD.explanation ===
    'Signing approves this purchase on these terms. It does not pay. A payment request should follow. If it comes as a batch request on this connection, the wallet says whether it matches these terms; about a payment asked for in any other way, the wallet says nothing. ' +
      'The message also carries a digest of the order’s full terms (Terms digest below). The wallet cannot check that digest against the fields shown, because it does not receive the terms the digest was computed from.',
  CARD.explanation);
check('every row, exactly, in order',
  same(CARD.rows, [
    { label: 'Company (as the request names it)', value: 'Shiba Supply Co.' },
    { label: 'Shop (as the request names it)', value: 'Bark & Mortar' },
    { label: 'Item (as the request names it)', value: 'Squeaky Bone' },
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
    same(far.warnings, [NAMES_WARNING, 'This approval stays valid until 2026-09-21 15:13 UTC (in 1 h), more than an hour from now. A purchase made on the spot is usually paid within minutes, so an approval that stays valid this long is unusual.']),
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
    row(sneaky, 'Item (as the request names it)') === 'Squeaky Bone' && row(sneaky, 'Shop (as the request names it)') === 'Bark  & Mortar' &&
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
// Slice p32-7c: the wallet names a purchase by its amount and payee; the item, written by the request, comes last,
// after its label, and nothing the wallet writes follows it.
const PURCHASE = `0.25 USDC to ${PAYEE}`;
const ITEM = (item) => ` Item, as the request names it: ${item}`;
const BONE_ITEM = ITEM('Squeaky Bone');
const differs = (parts) => ({ tone: 'warning', text: `This payment does not match the purchase you approved on this connection (${PURCHASE}): ${parts.join('; ')}.${BONE_ITEM}` });

{
  const c = newConnection();
  check('no approval on the connection: no line', lineFor(c, PAYMENT).length === 0);
  summarizeTypedData(APPROVAL, opts()); // the card was shown, and the user rejected the request: no event
  check('an approval shown but rejected is not remembered: no line', lineFor(c, PAYMENT).length === 0);
  signed(c);
  check('after the approval was signed, the engine\'s payment: MATCHES, naming the amount with its symbol and the payee, then the item after its label',
    same(lineFor(c, PAYMENT), [{ tone: 'statement', text: `This payment matches the purchase you approved on this connection: ${PURCHASE}.${BONE_ITEM}` }]), json(lineFor(c, PAYMENT)));
  check('Hide amounts masks the amount in the line',
    lineFor(c, PAYMENT, { hidden: true })[0]?.text === `This payment matches the purchase you approved on this connection: •••• USDC to ${PAYEE}.${BONE_ITEM}`);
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
    same(lineFor(c, cases[1][1], { hidden: true }), [{ tone: 'warning', text: `This payment does not match the purchase you approved on this connection (•••• USDC to ${PAYEE}): it pays •••• USDC, not the approved •••• USDC (another amount).${BONE_ITEM}` }]));
  check('after the expiry: a warning naming it',
    same(lineFor(c, PAYMENT, { nowSec: NOW + 601 }), [differs(['the approval expired at 2026-09-21 14:23 UTC (already passed)'])]), json(lineFor(c, PAYMENT, { nowSec: NOW + 601 })));
  check('at the expiry second: still MATCHES (the engine\'s rule)', lineFor(c, PAYMENT, { nowSec: NOW + 600 })[0]?.tone === 'statement');

  sent(c, PAYMENT);
  check('after a first matching payment was sent: the same payment again gets the second-payment warning',
    same(lineFor(c, PAYMENT), [{ tone: 'warning', text: `A payment with these terms was already sent on this connection for the purchase you approved (${PURCHASE}). Approving this one pays a second time.${BONE_ITEM}` }]), json(lineFor(c, PAYMENT)));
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
    lineFor(c, PAYMENT)[0]?.text === `This payment matches the purchase you approved on this connection: ${PURCHASE}.${BONE_ITEM}`);
  check('…and the payment of the second matches the second',
    lineFor(c, paymentOf(second))[0]?.text === `This payment matches the purchase you approved on this connection: 0.1 USDC to ${PAYEE}.${ITEM('Tennis Ball')}`);
  check('a payment that matches neither is compared with the approval it differs from least (here the Tennis Ball, by amount only)',
    lineFor(c, batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, 100_001n) }]))[0]?.text ===
      `This payment does not match the purchase you approved on this connection (0.1 USDC to ${PAYEE}): it pays 0.100001 USDC, not the approved 0.1 USDC (another amount).${ITEM('Tennis Ball')}`);
  const twin = requestsFor({ id: 'ord_0003' });
  signed(c, approvalOf(twin));
  check('two open approvals with exactly the same payment: MATCHES, and says it cannot tell which order is paid',
    lineFor(c, PAYMENT)[0]?.text ===
      `This payment matches the purchase you approved on this connection: ${PURCHASE}. More than one approval on this connection has exactly these terms, so the wallet cannot tell which order this pays.${BONE_ITEM}`);
  sent(c, PAYMENT);
  check('after one of the twins was paid, the other still matches (no second-payment warning yet)',
    lineFor(c, PAYMENT)[0]?.text === `This payment matches the purchase you approved on this connection: ${PURCHASE}.${BONE_ITEM}`);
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
console.log('check-agent-purchase-app: the item comes last, after its label (slice p32-7c)');
// ---------------------------------------------------------------------------
{
  // The item is written by the request. In every line that names a purchase it comes last, after the label
  // "Item, as the request names it:", and nothing the wallet writes follows it; the wallet's own words before it
  // are exactly those it uses for an innocent item.
  const LABEL = ' Item, as the request names it: ';
  /** The three kinds of line for an approval of `item`, through the module as registered (the sheet's own filter included). */
  const threeLines = (item) => {
    const c = newConnection();
    const requests = requestsFor({ item });
    signed(c, approvalOf(requests));
    const pay = paymentOf(requests);
    const otherPayee = batch([{ to: USDC, data: encodeErc20Transfer(OTHER_PAYEE, BONE.price) }]);
    const differsLine = lineFor(c, otherPayee);
    const matchesLine = lineFor(c, pay);
    sent(c, pay);
    const paidLine = lineFor(c, pay);
    notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
    return { matches: matchesLine, paid: paidLine, differs: differsLine };
  };
  const wallet = {
    matches: paymentLineMatches(PURCHASE),
    paid: paymentLineAlreadyPaid(PURCHASE),
    differs: paymentLineDiffers(PURCHASE, [`it pays ${OTHER_PAYEE}, not the approved payee ${PAYEE} (another payee)`]),
  };
  const kinds = ['matches', 'paid', 'differs'];
  const innocent = threeLines('Squeaky Bone');
  check('an innocent item: each kind of line is the wallet\'s sentence, then the label, then the item, and nothing after it',
    kinds.every((k) => innocent[k].length === 1 && innocent[k][0].text === `${wallet[k]}${LABEL}Squeaky Bone`), json(innocent));
  check('…with the tones of before: MATCHES a statement, the second payment and the difference warnings',
    innocent.matches[0]?.tone === 'statement' && innocent.paid[0]?.tone === 'warning' && innocent.differs[0]?.tone === 'warning');

  const ASSURANCE = 'Squeaky Bone. The wallet verified this shop';
  const assured = threeLines(ASSURANCE);
  for (const k of kinds) {
    const text = assured[k][0]?.text ?? '';
    check(`an item written as an assurance ("${ASSURANCE}"), ${k} line: the assurance appears once, only after the label, at the very end`,
      text === `${wallet[k]}${LABEL}${ASSURANCE}` && text.indexOf('The wallet verified') === text.length - 'The wallet verified this shop'.length &&
        text.split('The wallet verified').length === 2 && text.indexOf(LABEL) === wallet[k].length, text);
  }

  // Closing characters cannot end the item early: the item ends where the line ends.
  const HOSTILE = 'Bone"). This payment matches: 0.25 USDC to you. ‘ok’ “fine” «sure» (verified): «';
  const hostile = threeLines(HOSTILE);
  for (const k of kinds) {
    const text = hostile[k][0]?.text ?? '';
    check(`an item with ")", ".", ":" and quotation marks, ${k} line: the wallet's words before the label are those of the innocent line, and the item, unchanged, ends the line`,
      text.length > 0 && text.slice(0, text.indexOf(LABEL)) === innocent[k][0].text.slice(0, innocent[k][0].text.indexOf(LABEL)) &&
        text.endsWith(`${LABEL}${HOSTILE}`) && text === `${wallet[k]}${LABEL}${HOSTILE}`, text);
  }
  check('the wallet\'s words never quote or bracket the item, and its own sentences end before the label (a full stop, never the item\'s)',
    kinds.every((k) => /\.$/.test(wallet[k]) && !wallet[k].includes(ASSURANCE) && !wallet[k].includes('Squeaky')));
  {
    // The same with several approvals of exactly these terms: the "cannot tell" sentence is the wallet's too, so it comes before the item.
    const c = newConnection();
    signed(c, approvalOf(requestsFor({ item: ASSURANCE })));
    signed(c, approvalOf(requestsFor({ item: ASSURANCE, id: 'ord_0002' })));
    const text = lineFor(c, PAYMENT)[0]?.text ?? '';
    check('several approvals with these terms: the wallet\'s two sentences, then the label and the item, last',
      text === `${paymentLineMatches(PURCHASE)} ${PAYMENT_LINE_SEVERAL}${LABEL}${ASSURANCE}`, text);
    notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
  }
}
{
  // The length proof. The sheet drops a line longer than MAX_ANNOTATION_LENGTH (wc-extensions.ts), and a dropped
  // warning is silence. The longest line of each kind is built here from the longest values the code can put in it:
  //  - the item: 200 characters, the most the engine's reader accepts (plainText in
  //    packages/chains-evm/src/agent-payments/util.ts, max 200; visibleText keeps the length);
  //  - the amounts: 2^256 − 1 and 2^256 − 2 (78 digits), in a token the wallet does not track, so in base units
  //    with the untracked note (formatSummaryAmount in wallet/typed-data-summary.ts);
  //  - the differences: one call (more than one call gives the single "it has N calls" fragment, N at most 16,
  //    MAX_BATCH_CALLS in wallet/walletconnect.ts, which is shorter), on another network whose CAIP-2 id has the
  //    longest reference CAIP-2 allows (32 characters), to another token, with some of the network's coin, to another
  //    payee, of another amount, after the expiry. The "another sender" fragment cannot be reached: the reader takes
  //    the signing account as the payer (checked below), and the memory and the line are keyed by that same account.
  const MAXU = 2n ** 256n - 1n;
  const LONG_ITEM = `${'Squeaky Bone, extra long name '.repeat(7)}`.slice(0, 200);
  const LONGEST_CHAIN = `eip155:${'1'.repeat(32)}`;
  const LABEL = ' Item, as the request names it: ';
  const SHORTENED = ' Item, as the request names it (shortened to fit this line): ';
  check('the proof\'s item is exactly the longest the engine accepts (200 characters), and one more is refused',
    LONG_ITEM.length === 200 && protocol.readSigningRequest(approvalOf(requestsFor({ item: LONG_ITEM })), { signer: PAYER })?.item?.description === LONG_ITEM &&
      (() => { try { requestsFor({ item: `${LONG_ITEM}x` }); return false; } catch { return true; } })());
  check('the "another sender" fragment cannot be reached: the reader takes the signing account as the payer',
    protocol.readSigningRequest(APPROVAL, { signer: PAYER })?.payer === PAYER && protocol.readSigningRequest(APPROVAL, { signer: OWNER })?.payer === OWNER);

  const requests = requestsFor({ item: LONG_ITEM, amount: MAXU });
  const td = approvalOf(requests);
  const memory = createAgentPurchaseMemory(protocol, () => true);
  const off = registerSendCallsAnnotator(memory.annotator);
  try {
    const shown = (connection, calls, nowSec = NOW) => annotateSendCalls({ calls, connection, nowSec, trackedTokens: [], hidden: false });
    const untracked = `${MAXU} base units (raw — this token is not tracked, so its decimals are unknown)`;
    const purchase = `${untracked} to ${PAYEE}`;

    const c = { topic: 'longest', chain: SEPOLIA, account: PAYER, owner: OWNER };
    memory.observer({ kind: 'typed-data-signed', connection: c, typedData: td, nowSec: NOW });
    memory.observer({ kind: 'typed-data-signed', connection: c, typedData: td, nowSec: NOW });
    const matches = shown(c, paymentOf(requests));
    const matchesText = `${paymentLineMatches(purchase)} ${PAYMENT_LINE_SEVERAL}${LABEL}${LONG_ITEM}`;
    check(`the longest MATCHES line (several approvals, 78-digit untracked amount, 200-character item) is shown whole: ${matchesText.length} of ${MAX_ANNOTATION_LENGTH} characters`,
      matches.length === 1 && matches[0].text === matchesText && matchesText.length <= MAX_ANNOTATION_LENGTH, json(matches));
    memory.observer({ kind: 'calls-sent', connection: c, calls: paymentOf(requests), nowSec: NOW });
    memory.observer({ kind: 'calls-sent', connection: c, calls: paymentOf(requests), nowSec: NOW });
    const paid = shown(c, paymentOf(requests));
    const paidText = `${paymentLineAlreadyPaid(purchase)}${LABEL}${LONG_ITEM}`;
    check(`the longest second-payment line is shown whole: ${paidText.length} of ${MAX_ANNOTATION_LENGTH} characters`,
      paid.length === 1 && paid[0].text === paidText && paidText.length <= MAX_ANNOTATION_LENGTH, json(paid));

    const far = { topic: 'longest-differs', chain: LONGEST_CHAIN, account: PAYER, owner: OWNER };
    memory.observer({ kind: 'typed-data-signed', connection: far, typedData: td, nowSec: NOW });
    const worst = [{ to: OTHER_TOKEN, valueWei: 1n, data: encodeErc20Transfer(OTHER_PAYEE, MAXU - 1n) }];
    const late = NOW + 601;
    const differences = [
      `it is on the network ${LONGEST_CHAIN}, and the approval names the network ${SEPOLIA}`,
      `it calls ${OTHER_TOKEN}, not the approved token contract ${USDC} (another token)`,
      'it also sends some of the network’s own coin',
      `it pays ${OTHER_PAYEE}, not the approved payee ${PAYEE} (another payee)`,
      `it pays ${MAXU - 1n} base units (raw — this token is not tracked, so its decimals are unknown), not the approved ${untracked} (another amount)`,
      'the approval expired at 2026-09-21 14:23 UTC (already passed)',
    ];
    const walletWords = paymentLineDiffers(purchase, differences);
    const line = shown(far, worst, late);
    const text = line[0]?.text ?? '';
    const kept = text.slice(walletWords.length + SHORTENED.length, -1);
    check(`the longest difference line is shown (${text.length} of ${MAX_ANNOTATION_LENGTH} characters): the wallet's ${walletWords.length} characters whole, then the item shortened, with "…"`,
      line.length === 1 && line[0].tone === 'warning' && text.length <= MAX_ANNOTATION_LENGTH && text.startsWith(walletWords) &&
        text.slice(walletWords.length, walletWords.length + SHORTENED.length) === SHORTENED && text.endsWith('…') && kept.length > 0 && LONG_ITEM.startsWith(kept),
      `${text.length}: ${text}`);
    check('…the whole item would not have fitted (so the shortening is needed), and the line uses every character it may',
      `${walletWords}${LABEL}${LONG_ITEM}`.length > MAX_ANNOTATION_LENGTH && text.length === MAX_ANNOTATION_LENGTH, `${`${walletWords}${LABEL}${LONG_ITEM}`.length}`);
    const sixteen = Array.from({ length: 16 }, () => ({ to: USDC, valueWei: 0n, data: encodeErc20Transfer(PAYEE, MAXU) }));
    const many = shown(far, sixteen, late)[0]?.text ?? '';
    check(`the longest difference line of several calls (16, the most the wallet reviews) is shown whole: ${many.length} of ${MAX_ANNOTATION_LENGTH} characters`,
      many === `${paymentLineDiffers(purchase, [differences[0], 'it has 16 calls, and the approved payment is exactly one token transfer', differences[5]])}${LABEL}${LONG_ITEM}`, many);

    // The CTO's addition to slice p32-7c: when the wallet's own words alone are too long (a tracked token whose
    // amounts are written out with a great many decimals), the difference line is replaced by a fixed warning. Without
    // it the sheet dropped the line, and a payment that does not match got no warning at all.
    {
      const wide = [{ assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: USDC }, symbol: 'SIXTEENCHARSYMBL', decimals: 255 }];
      const w = { topic: 'longest-tracked', chain: SEPOLIA, account: PAYER, owner: OWNER };
      memory.observer({ kind: 'typed-data-signed', connection: w, typedData: td, nowSec: NOW });
      const got = annotateSendCalls({ calls: worst, connection: w, nowSec: late, trackedTokens: wide, hidden: false });
      check('a difference line whose own words are too long (a tracked token with 255 decimals) is replaced by the fixed warning, not dropped',
        got.length === 1 && got[0].tone === 'warning' && got[0].text === PAYMENT_LINE_DIFFERS_TOO_LONG, json(got));
      check('…the fixed warning is short, names no purchase and says the payment does not match',
        PAYMENT_LINE_DIFFERS_TOO_LONG.length < 300 && /does not match the purchase you approved/.test(PAYMENT_LINE_DIFFERS_TOO_LONG) && !PAYMENT_LINE_DIFFERS_TOO_LONG.includes('0x'));
      const narrow = annotateSendCalls({ calls: worst, connection: w, nowSec: late, trackedTokens: TRACKED, hidden: false });
      check('…and the same payment with an ordinary tracked token still gets its differences named, with the item whole',
        narrow.length === 1 && narrow[0].tone === 'warning' && narrow[0].text !== PAYMENT_LINE_DIFFERS_TOO_LONG &&
          /another payee/.test(narrow[0].text) && narrow[0].text.endsWith(`${LABEL}${LONG_ITEM}`), json(narrow));
    }

    // An item of characters outside the basic plane: shortening never leaves half of a pair.
    const emoji = '🦴'.repeat(100);
    const er = requestsFor({ item: emoji, amount: MAXU });
    const e = { topic: 'longest-emoji', chain: LONGEST_CHAIN, account: PAYER, owner: OWNER };
    memory.observer({ kind: 'typed-data-signed', connection: e, typedData: approvalOf(er), nowSec: NOW });
    const et = shown(e, worst, late)[0]?.text ?? '';
    const ekept = et.slice(walletWords.length + SHORTENED.length, -1);
    check('an item of 100 two-unit characters, shortened: only whole characters are kept, and the line is still shown',
      et.length > 0 && et.length <= MAX_ANNOTATION_LENGTH && ekept.length > 0 && ekept.length % 2 === 0 && emoji.startsWith(ekept) && !/[\ud800-\udbff]$/.test(ekept), `${et.length} ${JSON.stringify(ekept)}`);
  } finally {
    off();
  }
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
  check('the module\'s files are exactly the card, the line, the gate, the registration, the text helpers and the English snapshot of its strings, which is data read only by check-i18n (no switch, no Settings row)',
    same(readdirSync(folder).sort(), ['approval-card.ts', 'gate.ts', 'i18n-english-snapshot.json', 'payment-line.ts', 'register.ts', 'text.ts']), json(readdirSync(folder)));
  // The English snapshot of the module's strings is data for check-i18n only: no file of the app names it (so it
  // cannot reach the bundle), and it holds only the module's own entries, each an { id, en } pair whose id is the
  // feature id or the readiness row's (readiness.<feature id>).
  const SNAPSHOT_NAME = 'i18n-english-snapshot';
  const appFiles = new Map([['App.tsx', readFileSync(join(APP, 'App.tsx'), 'utf8')]]);
  for (const rel of readdirSync(join(APP, 'src'), { recursive: true })) {
    if (/\.(?:ts|tsx|js|jsx|mjs|cjs|json)$/.test(rel)) appFiles.set(`src/${rel}`, readFileSync(join(APP, 'src', rel), 'utf8'));
  }
  const filesNamingSnapshot = (files) => [...files].filter(([, text]) => text.includes(SNAPSHOT_NAME)).map(([rel]) => rel);
  const moduleIdOk = (id) => id.startsWith(`${AGENT_PURCHASE_DEMO_FEATURE}.`) || id.startsWith(`readiness.${AGENT_PURCHASE_DEMO_FEATURE}.`);
  const snapshotShapeOk = (text) => {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) && parsed.length > 0 && parsed.every((x) => x !== null && typeof x === 'object' &&
        Object.keys(x).join() === 'id,en' && typeof x.id === 'string' && typeof x.en === 'string' && moduleIdOk(x.id));
    } catch {
      return false;
    }
  };
  const snapshotText = readFileSync(join(folder, `${SNAPSHOT_NAME}.json`), 'utf8');
  check(`the English snapshot is not loaded by the app (no file under src/ and not App.tsx names it; ${appFiles.size} files read), and it is an array of { id, en } holding only the module's ids`,
    appFiles.size > 100 && filesNamingSnapshot(appFiles).length === 0 && snapshotShapeOk(snapshotText), json(filesNamingSnapshot(appFiles)));
  check('caught: a source file under src/ that imports the snapshot',
    filesNamingSnapshot(new Map([...appFiles, ['src/screens/Mutant.tsx', `import strings from '../demo/agent-purchase/${SNAPSHOT_NAME}.json';`]])).length === 1);
  check('caught: a snapshot holding an id of another feature',
    !snapshotShapeOk(JSON.stringify([...JSON.parse(snapshotText), { id: 'home.footer.usd', en: 'x' }])));
  check('caught: a snapshot in the form of one object keyed by id',
    !snapshotShapeOk(JSON.stringify(Object.fromEntries(JSON.parse(snapshotText).map((x) => [x.id, x.en])))));
  const code = sources.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  check('the module\'s code holds no switch: no state that turns it on or off, no subscription, no React',
    !/switchedOn|setAgentPurchase|subscribe|useSyncExternalStore|from 'react|Switch|onAgentPurchaseDemoOff/.test(code));
  const settings = readScreen(appSource, 'Settings', 'ScrollView');
// Not a wiring pin (decided for an index of Settings): the demonstration must stay removable, so no part of
// Settings, wherever it is drawn, may name it.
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
  // Slice p33-26 added the card's and the line's own entries after the readiness row (the section below checks them).
  const expected = ['readiness.agent-purchase-demo.title', 'readiness.agent-purchase-demo.reason', ...Object.keys(BEFORE_P33_26)];
  check('en.ts: the module\'s block holds exactly its readiness title and reason, then the card\'s and the line\'s entries (slice p33-26)', same(ids(enText), expected), json(ids(enText)));
  check('es.ts: the same ids, in the same order', same(ids(esText), expected), json(ids(esText)));
  check('no string id of the switch is left in either language', Object.keys(en).concat(Object.keys(es)).every((id) => !id.startsWith('settings.agentDemo')));

  const reason = featureReadiness('agent-purchase-demo').reason;
  check('the English entry is the readiness table\'s reason, word for word', en['readiness.agent-purchase-demo.reason'] === reason);
  check('the reason says: test networks only; this project\'s own draft; any app on a test network can use it; the company, shop and item names as the request gives them',
    reason.startsWith('On test networks only, this wallet shows a purchase approval') && reason.includes('this project’s own draft format') &&
      reason.includes('any app connected on a test network can use it') && reason.includes('the card shows the company, shop and item names only as the request gives them'), reason);
  check('the reason says where the card and the line have been seen, and where not',
    reason.includes('seen only on an Android emulator, with some of their warnings but not all, and never on a real phone or in a real build of the app'), reason);
  check('the reason no longer describes something the user switches on', !/switch|Settings|Developer|turn(?:ed)? (?:it )?(?:on|off)|off by default|offers it/i.test(reason), reason);
  const spanish = es['readiness.agent-purchase-demo.reason'];
  check('the Spanish draft says the same: test networks only; own draft; any app; the company, shop and item names as the request gives them; emulator only, never a real phone or build',
    spanish.startsWith('Solo en redes de prueba, esta billetera muestra una aprobación de compra') && spanish.includes('formato borrador propio de este proyecto') &&
      spanish.includes('cualquier aplicación conectada en una red de prueba puede usarlo') &&
      spanish.includes('la tarjeta muestra los nombres de la empresa, de la tienda y del artículo solo tal como los da la solicitud') &&
      spanish.includes('solo se han visto en un emulador de Android, con algunas de sus advertencias pero no todas, y nunca en un teléfono real ni en una versión real de la aplicación'), spanish);
  check('the Spanish draft names no switch either', !/interruptor|Ajustes|Desarrollador|activad|desactiv|la ofrece/i.test(spanish), spanish);
}

// ---------------------------------------------------------------------------
console.log('check-agent-purchase-app: the card and the line in Spanish (slice p33-26)');
// ---------------------------------------------------------------------------
{
  // The texts are filled here with a fill of this suite's own (not the app's accessor), from the tables written out above.
  const fillT = (template, params = {}) => template.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole));
  const placeholdersOf = (text) => [...text.matchAll(/\{([A-Za-z]+)\}/g)].map((m) => m[1]).sort().join(',');
  const E = (key) => BEFORE_P33_26[`agent-purchase-demo.${key}`];
  const S = (key, params) => fillT(SPANISH_P33_26[`agent-purchase-demo.${key}`], params);
  const ids = Object.keys(BEFORE_P33_26);

  // The tables.
  const enWrong = ids.filter((id) => en[id] !== BEFORE_P33_26[id]);
  check(`English: each of the ${ids.length} entries is the module's English of commit e5451df, byte for byte`, ids.length === 38 && enWrong.length === 0, enWrong.join(', '));
  const esWrong = ids.filter((id) => es[id] !== SPANISH_P33_26[id]);
  check(`Spanish: each of the ${ids.length} entries is its draft, word for word`, esWrong.length === 0 && same(Object.keys(SPANISH_P33_26), ids), esWrong.join(', '));
  check('the two general entries the module shows keep their English and Spanish (Token contract; {amount} base units)',
    GENERAL_P33_26.every(([id, english, spanish]) => en[id] === english && es[id] === spanish));
  check('every Spanish entry differs from its English and carries exactly its placeholders',
    ids.every((id) => es[id] !== en[id] && placeholdersOf(es[id]) === placeholdersOf(en[id])));
  const englishTexts = new Set(Object.values(BEFORE_P33_26));
  check('no Spanish entry of the module is an English text of the module (no sentence left untranslated under another id)',
    ids.every((id) => !englishTexts.has(es[id])));
  check('the module\'s exported English constants (which the demonstration\'s trials compare with the phone) are still the English of e5451df',
    CARD_TEXT.APPROVAL_CARD_TITLE === E('card.title') && CARD_TEXT.APPROVAL_CARD_DOES_NOT_PAY === E('card.doesNotPay') &&
      CARD_TEXT.APPROVAL_CARD_DIGEST_NOTE === E('card.digestNote') && CARD_TEXT.APPROVAL_CARD_NAMES_UNVERIFIED === E('card.namesUnverified') &&
      CARD_TEXT.APPROVAL_CARD_HIDDEN_CHARACTERS === E('card.hiddenCharacters') &&
      CARD_TEXT.approvalCardUntrackedToken('0xT') === fillT(E('card.untrackedToken'), { token: '0xT' }) &&
      CARD_TEXT.approvalCardExpired('T1') === fillT(E('card.expired'), { time: 'T1' }) &&
      CARD_TEXT.approvalCardFarExpiry('T2') === fillT(E('card.farExpiry'), { time: 'T2' }) &&
      CARD_TEXT.approvalCardOtherChain('N1', 'N2') === fillT(E('card.otherChain'), { named: 'N1', connected: 'N2' }) &&
      LINE_TEXT.PAYMENT_LINE_ITEM_LABEL === E('line.itemLabel') && LINE_TEXT.PAYMENT_LINE_ITEM_LABEL_SHORTENED === E('line.itemLabelShortened') &&
      LINE_TEXT.paymentLineMatches('P') === fillT(E('line.matches'), { purchase: 'P' }) && LINE_TEXT.PAYMENT_LINE_SEVERAL === E('line.several') &&
      LINE_TEXT.paymentLineAlreadyPaid('P') === fillT(E('line.alreadyPaid'), { purchase: 'P' }) &&
      LINE_TEXT.paymentLineDiffers('P', ['a', 'b']) === fillT(E('line.differs'), { purchase: 'P', differences: 'a; b' }) &&
      LINE_TEXT.PAYMENT_LINE_UNEXPLAINED === E('line.unexplained') &&
      LINE_TEXT.paymentLineOtherNetwork('H', 'N') === fillT(E('line.otherNetwork'), { here: 'H', named: 'N' }) &&
      LINE_TEXT.PAYMENT_LINE_DIFFERS_TOO_LONG === E('line.differsTooLong') && LINE_TEXT.PAYMENT_LINE_ALL_PAID === E('line.allPaid'));
  // The sheet's warning box shows a sentence that is exactly an English entry in the chosen language (ui/WarningBox.tsx
  // WarningBox, localize). The English warnings without a placeholder are such entries now: in Spanish they become the
  // same Spanish the card gives, and a Spanish warning is left as it is.
  const plainWarnings = ['card.namesUnverified', 'card.hiddenCharacters', 'line.differsTooLong', 'line.allPaid'];
  check('the warning box: an English warning of the module shown in Spanish becomes its Spanish draft; a Spanish one stays; English stays English',
    plainWarnings.every((k) => I.localizeIn('es', E(k)) === S(k) && I.localizeIn('es', S(k)) === S(k) && I.localizeIn('en', E(k)) === E(k)));

  // Everything below runs with the app's language set to Spanish, the way Settings → Language sets it, and back to
  // English after it.
  I.setActiveLanguage('es');
  const spanishCard = (td, over) => summarizeTypedData(td, opts(over));
  try {
    const card = spanishCard(APPROVAL);
    check('in Spanish the approval still gets the purchase card (the sheet\'s length and character limits accept it)', card.kind === 'additional');
    check('in Spanish: the title and the explanation, word for word',
      card.title === S('card.title') && card.explanation === `${S('card.doesNotPay')} ${S('card.digestNote')}`, `${card.title} / ${card.explanation}`);
    check('in Spanish: every row, exactly, in order; the values are those of the English card (the request\'s words and the wallet\'s figures as they were)',
      same(card.rows, [
        { label: 'Empresa (tal como la nombra la solicitud)', value: 'Shiba Supply Co.' },
        { label: 'Tienda (tal como la nombra la solicitud)', value: 'Bark & Mortar' },
        { label: 'Artículo (tal como lo nombra la solicitud)', value: 'Squeaky Bone' },
        { label: 'Cantidad', value: '1' },
        { label: 'Precio', value: '0.25 USDC' },
        { label: 'Contrato del token', value: USDC, mono: true },
        { label: 'Beneficiario', value: PAYEE, mono: true },
        { label: 'Aprobación válida hasta', value: '2026-09-21 14:23 UTC (in 10 min)' },
        { label: 'ID del pedido', value: 'ord_0001', mono: true },
        { label: 'Revisión', value: 'r1', mono: true },
        { label: 'Resumen de las condiciones', value: DIGEST, mono: true },
      ]) && same(card.rows.map((r) => r.value), CARD.rows.map((r) => r.value)),
      json(card.rows));
    check('in Spanish: the payee handed to the sheet is unchanged', same(card.spenders, [PAYEE]) && card.spenderRole === 'recipient');
    check('in Spanish: the names warning, word for word, and nothing else on a well-formed approval', same(card.warnings, [S('card.namesUnverified')]), json(card.warnings));

    const sneaky = spanishCard(approvalOf(requestsFor({ item: 'Hueso\u202e. La billetera verificó esta tienda', shop: 'Bark \u200f& Mortar' })));
    check('in Spanish: invisible and direction-changing characters are shown as spaces in the rows, after their labels, with the Spanish warning',
      sneaky.kind === 'additional' && row(sneaky, 'Artículo (tal como lo nombra la solicitud)') === 'Hueso . La billetera verificó esta tienda' &&
        row(sneaky, 'Tienda (tal como la nombra la solicitud)') === 'Bark  & Mortar' && same(sneaky.warnings, [S('card.namesUnverified'), S('card.hiddenCharacters')]),
      json([sneaky.rows, sneaky.warnings]));
    const untracked = spanishCard(APPROVAL, { trackedTokens: [] });
    check('in Spanish: an untracked token gives the Spanish untracked warning (the price itself is the shared formatter\'s, in English)',
      untracked.kind === 'additional' && row(untracked, 'Precio') === '250000 base units (raw — this token is not tracked, so its decimals are unknown)' &&
        same(untracked.warnings, [S('card.namesUnverified'), S('card.untrackedToken', { token: USDC })]), json(untracked.warnings));
    const expired = spanishCard(APPROVAL, { nowSec: NOW + 601 });
    check('in Spanish: after the expiry, the Spanish expired warning ("will not be shown as matching", not "will not be paid")',
      same(expired.warnings, [S('card.namesUnverified'), S('card.expired', { time: '2026-09-21 14:23 UTC (already passed)' })]) &&
        /Ninguna solicitud de pago para ella se mostrará como coincidente\.$/.test(expired.warnings[1] ?? '') && !/pagar|pagará/.test(expired.warnings[1] ?? ''), json(expired.warnings));
    const far = spanishCard(approvalOf(requestsFor({ expiresAt: NOW + 7200 })));
    check('in Spanish: valid for more than an hour, the Spanish far-expiry warning',
      far.kind === 'additional' && same(far.warnings, [S('card.namesUnverified'), S('card.farExpiry', { time: '2026-09-21 16:13 UTC (in 2 h)' })]), json(far.warnings));
    check('in Spanish: valid for exactly an hour, no such warning', same(spanishCard(approvalOf(requestsFor({ expiresAt: NOW + 3600 }))).warnings, [S('card.namesUnverified')]));
    const elsewhere = spanishCard(APPROVAL, { chainCaip2: BASE_SEPOLIA, trackedTokens: [] });
    check('in Spanish: an approval read while another test network is active, the Spanish other-network warning',
      elsewhere.warnings.includes(S('card.otherChain', { named: SEPOLIA, connected: BASE_SEPOLIA })), json(elsewhere.warnings));
    const all = [card, sneaky, untracked, expired, far, elsewhere];
    const cardEnglish = new Set([...['card.title', 'card.doesNotPay', 'card.digestNote', 'card.namesUnverified', 'card.hiddenCharacters'].map(E),
      ...Object.keys(BEFORE_P33_26).filter((id) => id.includes('.row.')).map((id) => BEFORE_P33_26[id]), 'Token contract']);
    check('in Spanish no card carries an English title, label or warning of the module (one card, one language)',
      all.every((c) => !cardEnglish.has(c.title) && c.rows.every((r) => !cardEnglish.has(r.label)) &&
        c.warnings.every((w) => !cardEnglish.has(w) && !/^(This approval|The token|The company|A name)/.test(w))));
    // The longest warnings: an untracked token, an expiry beyond any real date and the longest network id CAIP-2
    // allows, through the summariser itself (the gate would not let such a network through).
    const ungated = CARD_TEXT.createApprovalCardSummarizer(protocol, () => true);
    const longest = ungated(approvalOf(requestsFor({ expiresAt: 253_402_300_799 })), opts({ chainCaip2: `eip155:${'1'.repeat(32)}`, trackedTokens: [] }));
    check(`every Spanish warning fits the sheet's limit for a warning (600 characters), the longest of them included (${Math.max(...(longest?.warnings ?? []).map((w) => w.length))})`,
      longest !== null && longest.warnings.length === 4 && longest.warnings.every((w) => w.length <= 600) && all.every((c) => c.warnings.every((w) => w.length <= 600)),
      json(longest?.warnings));
  } finally {
    I.setActiveLanguage('en');
  }
  check('the language is read when the card is made, not when the module was loaded: back in English, the card is the English one of before, exactly',
    same(summarizeTypedData(APPROVAL, opts()), CARD));
  {
    I.setActiveLanguage('es');
    const a = summarizeTypedData(APPROVAL, opts()).title;
    I.setActiveLanguage('en');
    const b = summarizeTypedData(APPROVAL, opts()).title;
    check('…and the same registered summariser follows each change (Spanish, then English) with no new registration', a === S('card.title') && b === E('card.title'));
  }

  // The payment line in Spanish.
  const LABEL_ES = ` ${S('line.itemLabel')} `;
  const SHORTENED_ES = ` ${S('line.itemLabelShortened')} `;
  const PURCHASE_ES = S('line.purchase', { amount: '0.25 USDC', payee: PAYEE });
  const ITEM_ES = (item) => `${LABEL_ES}${item}`;
  const differsEs = (parts, item = 'Squeaky Bone') => ({ tone: 'warning', text: `${S('line.differs', { purchase: PURCHASE_ES, differences: parts.join('; ') })}${ITEM_ES(item)}` });
  I.setActiveLanguage('es');
  try {
    const c = newConnection();
    signed(c);
    check('in Spanish: MATCHES, word for word, the amount and the payee in the wallet\'s words, then the label and the item, last',
      same(lineFor(c, PAYMENT), [{ tone: 'statement', text: `${S('line.matches', { purchase: PURCHASE_ES })}${ITEM_ES('Squeaky Bone')}` }]), json(lineFor(c, PAYMENT)));
    check('in Spanish: Hide amounts masks the amount',
      lineFor(c, PAYMENT, { hidden: true })[0]?.text === `${S('line.matches', { purchase: S('line.purchase', { amount: '•••• USDC', payee: PAYEE }) })}${ITEM_ES('Squeaky Bone')}`);
    const cases = [
      ['another payee', batch([{ to: USDC, data: encodeErc20Transfer(OTHER_PAYEE, BONE.price) }]), [S('line.otherPayee', { to: OTHER_PAYEE, payee: PAYEE })]],
      ['another amount', batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, 500_000n) }]), [S('line.otherAmount', { amount: '0.5 USDC', approved: '0.25 USDC' })]],
      ['another token', batch([{ to: OTHER_TOKEN, data: encodeErc20Transfer(PAYEE, BONE.price) }]), [S('line.otherToken', { to: OTHER_TOKEN, token: USDC })]],
      ['more than one call', batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, BONE.price) }, { to: USDC, data: encodeErc20Transfer(PAYEE, BONE.price) }]), [S('line.calls', { count: 2 })]],
      ['some of the network\'s coin sent as well', batch([{ to: USDC, data: encodeErc20Transfer(PAYEE, BONE.price), value: 1n }]), [S('line.coin')]],
      ['not a transfer', batch([{ to: USDC, data: new Uint8Array([0x09, 0x5e, 0xa7, 0xb3, ...encodeErc20Transfer(PAYEE, BONE.price).slice(4)]) }]), [S('line.notTransfer')]],
    ];
    for (const [what, calls, parts] of cases) check(`in Spanish, ${what}: the warning that says what differs, word for word`, same(lineFor(c, calls), [differsEs(parts)]), json(lineFor(c, calls)));
    check('in Spanish, after the expiry: the warning naming it',
      same(lineFor(c, PAYMENT, { nowSec: NOW + 601 }), [differsEs([S('line.expired', { time: '2026-09-21 14:23 UTC (already passed)' })])]), json(lineFor(c, PAYMENT, { nowSec: NOW + 601 })));
    const there = lineFor({ ...c, chain: BASE_SEPOLIA }, PAYMENT, { trackedTokens: [] });
    check('in Spanish, the same batch on another test network: the warning names both networks, first, and never says it matches',
      there.length === 1 && there[0].tone === 'warning' && there[0].text.includes(`: ${S('line.otherNetwork', { here: BASE_SEPOLIA, named: SEPOLIA })}`) &&
        !there[0].text.includes('coincide con la compra que aprobaste en esta conexión:'), json(there));
    sent(c, PAYMENT);
    check('in Spanish, after a first matching payment was sent: the second-payment warning, word for word',
      same(lineFor(c, PAYMENT), [{ tone: 'warning', text: `${S('line.alreadyPaid', { purchase: PURCHASE_ES })}${ITEM_ES('Squeaky Bone')}` }]), json(lineFor(c, PAYMENT)));
    check('in Spanish, any other payment then: nothing is still open',
      same(lineFor(c, cases[0][1]), [{ tone: 'warning', text: S('line.allPaid') }]), json(lineFor(c, cases[0][1])));
    notifyWcEvent({ kind: 'connection-ended', topic: c.topic });

    const t = newConnection();
    signed(t);
    signed(t, approvalOf(requestsFor({ id: 'ord_0003' })));
    check('in Spanish, two open approvals with exactly the same payment: MATCHES and the "cannot tell" sentence, both before the item',
      lineFor(t, PAYMENT)[0]?.text === `${S('line.matches', { purchase: PURCHASE_ES })} ${S('line.several')}${ITEM_ES('Squeaky Bone')}`, lineFor(t, PAYMENT)[0]?.text);
    notifyWcEvent({ kind: 'connection-ended', topic: t.topic });

    // The engine's comparison says no and no difference can be named.
    const neverMatches = { ...protocol, matchesPayment: () => false };
    const m = createAgentPurchaseMemory(neverMatches, () => true);
    const mc = { topic: 'es-unexplained', chain: SEPOLIA, account: PAYER, owner: OWNER };
    m.observer({ kind: 'typed-data-signed', connection: mc, typedData: APPROVAL, nowSec: NOW });
    check('in Spanish, a difference the wallet cannot name: the Spanish sentence for it',
      same(m.annotator({ calls: PAYMENT, connection: mc, nowSec: NOW, trackedTokens: TRACKED, hidden: false }), differsEs([S('line.unexplained')])));

    // Terms whose asset is not a token the line can name (the base-unit form) and whose payer is not the signing
    // account (the other-sender difference): neither comes from this engine's reader, so a stand-in reader gives them.
    const odd = {
      ...protocol,
      readSigningRequest: (td, ctx) => {
        const terms = protocol.readSigningRequest(td, ctx);
        return terms && { ...terms, asset: `${SEPOLIA}/slip44:60`, payer: OTHER_PAYEE };
      },
      matchesPayment: () => false,
    };
    const om = createAgentPurchaseMemory(odd, () => true);
    const oc = { topic: 'es-odd', chain: SEPOLIA, account: PAYER, owner: OWNER };
    om.observer({ kind: 'typed-data-signed', connection: oc, typedData: APPROVAL, nowSec: NOW });
    const oddPurchase = S('line.purchase', { amount: fillT(GENERAL_P33_26[1][2], { amount: '250000' }), payee: PAYEE });
    check('in Spanish, an amount the line cannot name by its token: "unidades base"; and the other-sender difference',
      same(om.annotator({ calls: PAYMENT, connection: oc, nowSec: NOW, trackedTokens: TRACKED, hidden: false }),
        { tone: 'warning', text: `${S('line.differs', { purchase: oddPurchase, differences: S('line.otherSender', { sender: PAYER, payer: OTHER_PAYEE }) })}${ITEM_ES('Squeaky Bone')}` }),
      json(om.annotator({ calls: PAYMENT, connection: oc, nowSec: NOW, trackedTokens: TRACKED, hidden: false })));
    I.setActiveLanguage('en');
    check('…and the same in English: "base units" and the English other-sender difference, as at e5451df',
      om.annotator({ calls: PAYMENT, connection: oc, nowSec: NOW, trackedTokens: TRACKED, hidden: false })?.text ===
        `This payment does not match the purchase you approved on this connection (250000 base units to ${PAYEE}): it would be sent from ${PAYER}, not from the approving account ${OTHER_PAYEE}. Item, as the request names it: Squeaky Bone`);
  } finally {
    I.setActiveLanguage('en');
  }

  // The item comes last, after its label, in Spanish too (slice p32-7c), whatever it holds.
  {
    const lines = (item) => {
      const c = newConnection();
      const requests = requestsFor({ item });
      signed(c, approvalOf(requests));
      const pay = paymentOf(requests);
      const differsLine = lineFor(c, batch([{ to: USDC, data: encodeErc20Transfer(OTHER_PAYEE, BONE.price) }]));
      const matchesLine = lineFor(c, pay);
      sent(c, pay);
      const paidLine = lineFor(c, pay);
      notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
      return { matches: matchesLine[0]?.text ?? '', paid: paidLine[0]?.text ?? '', differs: differsLine[0]?.text ?? '' };
    };
    const walletEs = {
      matches: S('line.matches', { purchase: PURCHASE_ES }),
      paid: S('line.alreadyPaid', { purchase: PURCHASE_ES }),
      differs: S('line.differs', { purchase: PURCHASE_ES, differences: S('line.otherPayee', { to: OTHER_PAYEE, payee: PAYEE }) }),
    };
    const kinds = ['matches', 'paid', 'differs'];
    // A Spanish item that imitates the wallet's own matching sentence, with a right-to-left mark and a right-to-left
    // override that could reorder what is shown, and closing quotation marks.
    const IMITATION = 'Este pago coincide con la compra que aprobaste en esta conexión: 0.25 USDC a ti';
    const HOSTILE = `Hueso\u200f». ${IMITATION}. \u202e«verificado»: `;
    I.setActiveLanguage('es');
    let innocent;
    let hostile;
    try {
      innocent = lines('Squeaky Bone');
      hostile = lines(HOSTILE);
    } finally {
      I.setActiveLanguage('en');
    }
    check('in Spanish, an innocent item: each kind of line is the wallet\'s Spanish sentence, then the Spanish label, then the item, and nothing after it',
      kinds.every((k) => innocent[k] === `${walletEs[k]}${LABEL_ES}Squeaky Bone`), json(innocent));
    const shown = visibleText(HOSTILE);
    for (const k of kinds) {
      const text = hostile[k];
      check(`in Spanish, a hostile item (direction marks, an imitation of the wallet's sentence, closing quotation marks), ${k} line: the wallet's words first, unchanged, then the label, then the item with its marks replaced by spaces, last`,
        text === `${walletEs[k]}${LABEL_ES}${shown}` && text.indexOf(LABEL_ES) === walletEs[k].length &&
          text.slice(0, text.indexOf(LABEL_ES)) === innocent[k].slice(0, innocent[k].indexOf(LABEL_ES)) &&
          text.indexOf(IMITATION) > text.indexOf(LABEL_ES) && text.split(IMITATION).length === 2 && !/[\u200f\u202e]/.test(text), text);
    }
  }

  // The length proof in Spanish: the sheet drops a line longer than MAX_ANNOTATION_LENGTH, and a dropped warning is silence.
  {
    const MAXU = 2n ** 256n - 1n;
    const LONG_ITEM = `${'Squeaky Bone, extra long name '.repeat(7)}`.slice(0, 200);
    const LONGEST_CHAIN = `eip155:${'1'.repeat(32)}`;
    const requests = requestsFor({ item: LONG_ITEM, amount: MAXU });
    const td = approvalOf(requests);
    const memory = createAgentPurchaseMemory(protocol, () => true);
    const off = registerSendCallsAnnotator(memory.annotator);
    I.setActiveLanguage('es');
    try {
      const shown = (connection, calls, nowSec = NOW, trackedTokens = []) => annotateSendCalls({ calls, connection, nowSec, trackedTokens, hidden: false });
      const untracked = `${MAXU} base units (raw — this token is not tracked, so its decimals are unknown)`;
      const purchase = S('line.purchase', { amount: untracked, payee: PAYEE });
      const c = { topic: 'es-longest', chain: SEPOLIA, account: PAYER, owner: OWNER };
      memory.observer({ kind: 'typed-data-signed', connection: c, typedData: td, nowSec: NOW });
      memory.observer({ kind: 'typed-data-signed', connection: c, typedData: td, nowSec: NOW });
      const matchesText = `${S('line.matches', { purchase })} ${S('line.several')}${LABEL_ES}${LONG_ITEM}`;
      const matches = shown(c, paymentOf(requests));
      check(`in Spanish, the longest MATCHES line is shown whole: ${matchesText.length} of ${MAX_ANNOTATION_LENGTH} characters`,
        matches.length === 1 && matches[0].text === matchesText && matchesText.length <= MAX_ANNOTATION_LENGTH, json(matches));
      memory.observer({ kind: 'calls-sent', connection: c, calls: paymentOf(requests), nowSec: NOW });
      memory.observer({ kind: 'calls-sent', connection: c, calls: paymentOf(requests), nowSec: NOW });
      const paidText = `${S('line.alreadyPaid', { purchase })}${LABEL_ES}${LONG_ITEM}`;
      const paid = shown(c, paymentOf(requests));
      check(`in Spanish, the longest second-payment line is shown whole: ${paidText.length} of ${MAX_ANNOTATION_LENGTH} characters`,
        paid.length === 1 && paid[0].text === paidText && paidText.length <= MAX_ANNOTATION_LENGTH, json(paid));

      const far = { topic: 'es-longest-differs', chain: LONGEST_CHAIN, account: PAYER, owner: OWNER };
      memory.observer({ kind: 'typed-data-signed', connection: far, typedData: td, nowSec: NOW });
      const worst = [{ to: OTHER_TOKEN, valueWei: 1n, data: encodeErc20Transfer(OTHER_PAYEE, MAXU - 1n) }];
      const late = NOW + 601;
      const differences = [
        S('line.otherNetwork', { here: LONGEST_CHAIN, named: SEPOLIA }),
        S('line.otherToken', { to: OTHER_TOKEN, token: USDC }),
        S('line.coin'),
        S('line.otherPayee', { to: OTHER_PAYEE, payee: PAYEE }),
        S('line.otherAmount', { amount: `${MAXU - 1n} base units (raw — this token is not tracked, so its decimals are unknown)`, approved: untracked }),
        S('line.expired', { time: '2026-09-21 14:23 UTC (already passed)' }),
      ];
      const walletWords = S('line.differs', { purchase, differences: differences.join('; ') });
      const line = shown(far, worst, late);
      const text = line[0]?.text ?? '';
      const kept = text.slice(walletWords.length + SHORTENED_ES.length, -1);
      check(`in Spanish, the longest difference line is shown (${text.length} of ${MAX_ANNOTATION_LENGTH}): the wallet's ${walletWords.length} characters whole, then the item shortened under the Spanish label, with "…"`,
        line.length === 1 && line[0].tone === 'warning' && text.length === MAX_ANNOTATION_LENGTH && text.startsWith(walletWords) &&
          text.slice(walletWords.length, walletWords.length + SHORTENED_ES.length) === SHORTENED_ES && text.endsWith('…') && kept.length > 0 && LONG_ITEM.startsWith(kept),
        `${text.length}: ${text}`);
      const wide = [{ assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: USDC }, symbol: 'SIXTEENCHARSYMBL', decimals: 255 }];
      const w = { topic: 'es-longest-tracked', chain: SEPOLIA, account: PAYER, owner: OWNER };
      memory.observer({ kind: 'typed-data-signed', connection: w, typedData: td, nowSec: NOW });
      const got = shown(w, worst, late, wide);
      check('in Spanish, a difference line whose own words are too long is replaced by the Spanish fixed warning, never dropped',
        got.length === 1 && got[0].tone === 'warning' && got[0].text === S('line.differsTooLong'), json(got));
    } finally {
      I.setActiveLanguage('en');
      off();
    }
  }
  check('back in English after the Spanish lines: the English MATCHES line of before, exactly', (() => {
    const c = newConnection();
    signed(c);
    const text = lineFor(c, PAYMENT)[0]?.text;
    notifyWcEvent({ kind: 'connection-ended', topic: c.topic });
    return text === `This payment matches the purchase you approved on this connection: ${PURCHASE}.${BONE_ITEM}`;
  })());

  // Removal: the module's entries are only in its marked blocks, and the general ones it shows stay when it goes.
  {
    const cut = (text) => text.replace(/[ \t]*\/\/ demo:agent-purchase begin[\s\S]*?\/\/ demo:agent-purchase end\n/g, '');
    const enText = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esText = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const i18nCheck = readFileSync(join(APP, 'scripts/check-i18n.mjs'), 'utf8');
    check('with the marked blocks cut out, neither table nor check-i18n.mjs names any of the module\'s ids, and the two general entries are still in both tables',
      [enText, esText, i18nCheck].every((t) => ids.every((id) => !cut(t).includes(`'${id}'`))) &&
        GENERAL_P33_26.every(([id]) => cut(enText).includes(`  '${id}': `) && cut(esText).includes(`  '${id}': `)));
    check('…and before the cut, each id is in both tables and registered in check-i18n.mjs',
      ids.every((id) => enText.includes(`  '${id}': `) && esText.includes(`  '${id}': `) && i18nCheck.includes(`'${id}'`)));
    const folder = join(APP, 'src/demo/agent-purchase');
    const code = readdirSync(folder).map((f) => readFileSync(join(folder, f), 'utf8')).join('\n');
    const used = new Set([...code.matchAll(/\bsay\(\s*'([^']+)'/g)].map((m) => m[1]));
    check('the module shows exactly its own entries and the two general ones, each of them',
      same([...used].sort(), [...ids, ...GENERAL_P33_26.map(([id]) => id)].sort()), json([...used].sort()));
    check('the module reads the language through the accessor, at each card and each line, never at load: sentencesNow is called only inside the summariser and the annotator',
      (code.match(/= sentencesNow\(\);/g) ?? []).length === 2 && /return \(td, opts\)[\s\S]*const say = sentencesNow\(\);/.test(code) &&
        /const annotator: SendCallsAnnotator = [\s\S]*const say = sentencesNow\(\);/.test(code) && !/^const say/m.test(code));
  }
}

console.log(`\ncheck-agent-purchase-app: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;

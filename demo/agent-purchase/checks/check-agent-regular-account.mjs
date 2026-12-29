// Checks of the regular account as the payer of Path 2 (phase 32, slice
// p32-3b: run.mjs --payer regular), entirely offline.
//
// Nothing here reaches a network, loads WalletConnect's library or signs with
// a key that was not made inside this check or published as test material:
// the regular account is the first account of the public BIP-39 test phrase
// (stand-ins/wallet.mjs) or a key of 32 random bytes made here; the company's
// key is made here and written to a temporary file outside the repository, as
// in check-agent-settlement.mjs. Every run goes through Scout's real
// WalletConnect seam to the stand-in WalletConnect client, with the app's own
// functions taking the wallet's decisions where they pin the app's behaviour
// (decideProposal, parseWcRequest, summarizeTypedData).
//
// What it proves:
//  - The proposal with the regular payer is the one signature of Path 2, and
//    the app grants that method alone whichever kind the user chooses, so
//    the methods cannot tell the kinds apart; Scout tells them by the code at
//    the account and by the signature's length, and it sends no
//    wallet_getCapabilities.
//  - A whole Path 2 purchase with the regular account: the app's parser and
//    ERC-3009 card read the request for a regular-account connection with no
//    warning beyond the one every authorisation carries; the signature is 65
//    bytes, low s, v of 27 or 28; the shop says it verified a regular
//    account; without --settle it stops after the signature, and with the
//    company's real submitter (stand-in node) it settles, through the same
//    bytes form of transferWithAuthorization. The one-wei fee cap and the
//    trial of a lost answer work with this payer too.
//  - Negative controls: a smart-account connection with the regular option
//    and a regular-account connection without it are refused; a wallet that
//    grants smart-account methods, an account with code, an undeployed smart
//    account's longer signature, an unreadable node and another account than
//    --account are refused; the refusal of another account than --account
//    names the right causes for each payer and its mirror (slice p32-3d: with
//    the regular payer, another active account or the smart-account choice;
//    with the smart payer, the regular-account choice when the connection
//    lacks the smart-account methods, otherwise another active account); a
//    signature of another key, the high-s twin, a v
//    of 0 or 1 and 64 bytes are refused by the shop with the engine's
//    sentences, and nothing moves; the stand-in token refuses the same forms
//    with ECRecover's texts, and a replay.
//  - The eight wallet trials of Path 2 with the regular payer, each read by
//    the app's own card for a regular-account connection.
//  - run.mjs: the option's rules, its banner and the default left unchanged.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-regular-account.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAgentBody } from '../agent/body.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { runAgent } from '../agent/loop.mjs';
import {
  PAYER_KINDS,
  REGULAR_ACCOUNT_CHOICE,
  REGULAR_ACCOUNT_METHODS,
  REGULAR_SESSION_PROPOSAL,
  REQUESTED_METHODS,
  SEPOLIA,
  SESSION_PROPOSAL,
  SMART_ACCOUNT_CHOICE,
  SMART_ONLY_METHODS,
  checkSession,
  connectWalletConnectWallet,
  proposalFor,
} from '../agent/walletconnect-wallet.mjs';
import {
  ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR,
  X402_PAYMENT_SIGNATURE_HEADER,
  X402_SECP256K1_HALF_N,
  decodeX402Header,
  decodeX402SettlementCall,
  ecrecoverMatches,
  evmAccountFromPrivateKey,
  parseX402PaymentPayload,
  toBytes,
  toHex,
  typedDataDigest,
  withEthereumV,
  x402SettlementCall,
} from '../engine.mjs';
import { NOT_SUBMITTED_SENTENCE } from '../shop/no-settlement.mjs';
import { createSettlementSubmitter, LOOKUPS_AFTER_ERROR } from '../shop/settlement-submitter.mjs';
import { labelAddress, SEPOLIA_TEST_USDC } from '../stand-ins/chain.mjs';
import { createStandInSendingNode } from '../stand-ins/sending-node.mjs';
import { APP_SEND_CALLS_REFUSAL, UNSUPPORTED_METHODS } from '../stand-ins/wallet.mjs';
import { createStandInWalletConnectClient } from '../stand-ins/walletconnect-client.mjs';
import { STAND_IN_PAYEE, createStandInWorld, manualClock } from '../stand-ins/world.mjs';
import { APP_REJECT_ANSWER, WALLET_TRIALS, WALLET_TRIAL_NAMES, createWalletTrial, trialWords, walletTrialOptionProblem } from '../trials/wallet-trial.mjs';
import { cutBroadcastVerdict, phoneHint, runWithWalletConnect } from '../walletconnect-run.mjs';
import { authorizationHeaders, createCounter, startOrder } from './harness.mjs';
import {
  WC_5792_METHODS,
  WC_SUPPORTED_METHODS,
  decideProposal,
  parseWcRequest,
  smartAccountMethodsFor,
} from '../../../app/src/wallet/walletconnect.ts';
import { ERC3009_MOVES_TOKENS_WARNING, summarizeTypedData } from '../../../app/src/wallet/typed-data-summary.ts';
// The first import of this folder from app/scripts: the approval sheet's source is read whole through the app's list
// of its files. This direction is the allowed one (the demonstration is removable; the app never imports from demo/).
import { wcSheetText } from '../../../app/scripts/wc-sheet-source.mjs';

const { check, section, finish } = createCounter('check-agent-regular-account');
const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(FOLDER, '../..');
const worlds = [];
const temporary = [];

const SHORT = Object.freeze({ publishProposalMs: 400, approvalMs: 400, userRequestMs: 600, readRequestMs: 300, pingMs: 300, reconnectGraceMs: 250, endSessionMs: 250 });
const TRACKED = [{ assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: SEPOLIA_TEST_USDC }, symbol: 'USDC', decimals: 6 }];
const TRIAL_ADDRESS = labelAddress('wallet trial address (regular-account checks)');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (list) => [...list].sort();
const bytesOf = (hex) => (typeof hex === 'string' ? (hex.length - 2) / 2 : -1);
/** The order of secp256k1: X402_SECP256K1_HALF_N is n / 2 rounded down, and n is odd. */
const CURVE_N = 2n * X402_SECP256K1_HALF_N + 1n;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-purchase-regular-'));
temporary.push(dir);

/** A private key of 32 random bytes made now (drawn again in the unlikely case it is not a valid key). */
function makeKey() {
  for (;;) {
    const key = new Uint8Array(nodeRandomBytes(32));
    try {
      evmAccountFromPrivateKey(key, 'check');
      return key;
    } catch {
      // Not a valid key: draw again.
    }
  }
}

// The company's key for the settled runs, as in check-agent-settlement.mjs.
const companyKey = makeKey();
const companyAddress = evmAccountFromPrivateKey(companyKey, 'check').address;
const keyFile = path.join(dir, 'company-key');
fs.writeFileSync(keyFile, `0x${toHex(companyKey).slice(2)}\n`, { mode: 0o600 });
fs.chmodSync(keyFile, 0o600);

/** Another key, for a signature that is not the payer's. */
const otherKey = makeKey();
const otherAccount = evmAccountFromPrivateKey(otherKey, 'check');

async function world(options = {}) {
  const w = await createStandInWorld({ clock: manualClock(), walletKind: 'regular', ...options });
  worlds.push(w);
  return w;
}

/** The node the run reads, with every eth_getCode it is asked recorded. */
function recordingNode(w) {
  const codeAsked = [];
  return {
    codeAsked,
    node: {
      host: 'stand-in chain',
      checkChain: async () => null,
      transport: async (method, params) => {
        if (method === 'eth_getCode') codeAsked.push(params[0]);
        return w.chain.transport(method, params);
      },
    },
  };
}

/**
 * The wallet side, with the app's decisions: decideProposal with the methods
 * the app offers for the chosen kind, and, for every signature request, the
 * app's parser and typed-data review for that kind of connection.
 */
function appClient(w, { approve = 'regular', extra = {} } = {}) {
  const shown = [];
  const client = createStandInWalletConnectClient({
    wallet: w.wallet,
    account: w.wallet.smartAccount,
    owner: w.wallet.owner,
    clock: w.clock,
    behaviour: {
      approve,
      decide(proposal, choice) {
        const decision = decideProposal(
          { requiredNamespaces: {}, ...proposal },
          choice === 'smart' ? w.wallet.smartAccount : w.wallet.owner,
          SEPOLIA,
          choice === 'smart' ? smartAccountMethodsFor('kernel-v3.3') : WC_SUPPORTED_METHODS,
        );
        if (!decision.ok) throw decision.error;
        return decision.namespaces;
      },
      inspect(event) {
        const method = event.params.request.method;
        if (method !== 'eth_signTypedData_v4') return;
        const record = { params: structuredClone(event.params.request.params), parserRefusal: null, kind: null, warnings: [], rows: [] };
        try {
          // A regular-account connection: no smartAccount option (WalletConnectContext passes one only for a smart binding).
          const parsed = parseWcRequest(event, w.wallet.owner, SEPOLIA);
          const summary = summarizeTypedData(parsed.typedData, { signer: w.wallet.owner, nowSec: w.clock(), chainCaip2: SEPOLIA, trackedTokens: TRACKED, hidden: false });
          record.kind = summary.kind;
          record.title = summary.title;
          record.rows = summary.rows;
          record.warnings = summary.warnings;
        } catch (error) {
          record.parserRefusal = error?.message ?? String(error);
        }
        shown.push(record);
      },
      ...extra,
    },
  });
  return { client, shown };
}

const brainFor = (item) => (p) => createScriptedBrain({ itemId: item, quantity: 1, path: p });

/** One run with the real-wallet seam and the stand-ins. */
async function seamRun(w, { client, payer = 'regular', paths = [2], item = 'squeaky-bone', node = null, ...rest }) {
  const lines = [];
  const recorded = node ?? recordingNode(w);
  const done = await runWithWalletConnect({
    paths,
    makeBrain: brainFor(item),
    taskFor: (p) => `Buy 1 x ${item} by path ${p}.`,
    createClient: async () => ({ client, relayHost: 'stand-in relay' }),
    node: recorded.node,
    token: w.chain.token,
    payee: STAND_IN_PAYEE,
    print: (line) => lines.push(line),
    showPairingLink: async () => {},
    clock: w.clock,
    limits: SHORT,
    statusPolls: { attempts: 5, intervalMs: 0 },
    handInWait: { attempts: 1, intervalMs: 0 },
    payer,
    ...rest,
  });
  return { done, lines, text: lines.join('\n'), codeAsked: recorded.codeAsked };
}

/** The real submitter against a stand-in node, as check-agent-settlement.mjs makes it. */
function realSubmitter(w, node, extra = {}) {
  return createSettlementSubmitter({
    nodeUrl: node.url,
    keyFile,
    expectedAddress: companyAddress,
    token: w.chain.token,
    payee: STAND_IN_PAYEE,
    clock: w.clock,
    repositoryRoot: ROOT,
    fetchImpl: node.fetchImpl,
    broadcastTimeoutMs: 200,
    lookupsAfterError: { attempts: LOOKUPS_AFTER_ERROR.attempts, intervalMs: 0 },
    ...extra,
  });
}

/** Scout buys one item by Path 2 with the stand-in wallet directly (no WalletConnect). */
async function buyDirect(w, item = 'tennis-ball') {
  const body = createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, statusPolls: { attempts: 5, intervalMs: 0 } });
  const run = await runAgent({ body, brain: createScriptedBrain({ itemId: item, path: 2 }), task: `Buy 1 x ${item} by path 2.` });
  const started = run.history.find((h) => h.tool === 'start_purchase' && h.outcome.ok)?.outcome.result.order_id;
  const order = started ? w.shop.orders().find((o) => o.order_id === started) : null;
  return { run, order, completed: run.history.some((h) => h.tool === 'read_receipt' && h.outcome.ok) };
}

/** r, s and v of a 65-byte signature. */
function parts(signature) {
  return { r: BigInt(toHex(signature.slice(0, 32))), s: BigInt(toHex(signature.slice(32, 64))), v: signature[64] };
}

/** The high-s twin of a signature: s replaced by n - s and v flipped, which recovers to the same key. */
function highSTwin(signature) {
  const { s, v } = parts(signature);
  const out = signature.slice();
  out.set(toBytes('0x' + (CURVE_N - s).toString(16).padStart(64, '0')), 32);
  out[64] = v === 27 ? 28 : 27;
  return out;
}

const ENGINE = {
  length64: 'The payer has no contract code (a regular account), so its signature must be exactly 65 bytes (r, s, v); this one is 64 bytes.',
  highS: "The signature's s value is zero or in the upper half of the curve order; the token accepts only the lower-half form.",
  v: (v) => `The signature's v value is ${v}; the token accepts only 27 or 28.`,
  otherKey: (address) => `The signature was not made by the payer's key (signature recovers to ${address}).`,
};

try {
  // -------------------------------------------------------------------------
  section('The proposal and the session with the regular payer, pinned against the app');
  {
    check('the payer kinds are the smart account and the regular account', same(PAYER_KINDS, ['smart', 'regular']));
    check(
      'the regular proposal is exactly: optional eip155 namespace, Ethereum Sepolia only, eth_signTypedData_v4 alone, no events',
      same(REGULAR_SESSION_PROPOSAL, { optionalNamespaces: { eip155: { chains: [SEPOLIA], methods: ['eth_signTypedData_v4'], events: [] } } }) && same(REGULAR_ACCOUNT_METHODS, ['eth_signTypedData_v4']),
      JSON.stringify(REGULAR_SESSION_PROPOSAL),
    );
    let refusedKind = null;
    try {
      proposalFor('both');
    } catch (error) {
      refusedKind = error;
    }
    check('proposalFor: the smart payer keeps the four-method proposal, the regular payer gets the one method, anything else is refused', proposalFor() === SESSION_PROPOSAL && proposalFor('smart') === SESSION_PROPOSAL && proposalFor('regular') === REGULAR_SESSION_PROPOSAL && /not "both"/.test(refusedKind?.message ?? ''));
    check('the smart-only methods are exactly the app\'s ERC-5792 methods, which the app offers only on a smart-account connection', same(sorted(SMART_ONLY_METHODS), sorted(WC_5792_METHODS)) && SMART_ONLY_METHODS.every((m) => !WC_SUPPORTED_METHODS.includes(m)) && WC_SUPPORTED_METHODS.includes('eth_signTypedData_v4'));
    const sheet = wcSheetText();
    check(
      `the app's sheet calls the regular choice "${REGULAR_ACCOUNT_CHOICE}", and it is the default ("eoa")`,
      sheet.includes(`'✓ ${REGULAR_ACCOUNT_CHOICE}'`) && sheet.includes(`: '${REGULAR_ACCOUNT_CHOICE}'`) && sheet.includes("const [connectAs, setConnectAs] = useState<ConnectAs>('eoa');"),
    );
    const regular = '0x' + 'bb'.repeat(20);
    const smart = '0x' + 'aa'.repeat(20);
    const proposal = { requiredNamespaces: {}, ...REGULAR_SESSION_PROPOSAL };
    const asRegular = decideProposal(proposal, regular, SEPOLIA, WC_SUPPORTED_METHODS);
    const asSmart = decideProposal(proposal, smart, SEPOLIA, smartAccountMethodsFor('kernel-v3.3'));
    check(
      "the app's decideProposal grants eth_signTypedData_v4 alone to the regular proposal, as the regular account AND as the smart account: the methods cannot tell the two apart",
      asRegular.ok && asSmart.ok && same(asRegular.namespaces.eip155.methods, ['eth_signTypedData_v4']) && same(asSmart.namespaces.eip155.methods, ['eth_signTypedData_v4']),
      JSON.stringify([asRegular, asSmart]),
    );
    const now = { nowSeconds: 1e9 };
    const okRegular = checkSession({ namespaces: asRegular.namespaces, expiry: 2e9 }, { ...now, payer: 'regular' });
    const okSmart = checkSession({ namespaces: asSmart.namespaces, expiry: 2e9 }, { ...now, payer: 'regular' });
    check('  so checkSession with the regular payer accepts both sessions; the kind is told later, by the code at the account', okRegular.ok && okSmart.ok && okSmart.account === smart);
    const fourAsSmart = decideProposal({ requiredNamespaces: {}, ...SESSION_PROPOSAL }, smart, SEPOLIA, smartAccountMethodsFor('kernel-v3.3'));
    const granted = checkSession({ namespaces: fourAsSmart.namespaces, expiry: 2e9 }, { ...now, payer: 'regular' });
    check('a session that grants smart-account methods (a wallet that grants what was not asked for): refused as not the regular account', !granted.ok && granted.smart === true && same(sorted(granted.granted), sorted(SMART_ONLY_METHODS)) && granted.reason === null, JSON.stringify(granted));
    const none = checkSession({ namespaces: { eip155: { chains: [SEPOLIA], methods: ['personal_sign'], events: [], accounts: [`${SEPOLIA}:${regular}`] } }, expiry: 2e9 }, { ...now, payer: 'regular' });
    check('  a session without eth_signTypedData_v4: refused with the sentence that names it', !none.ok && none.reason?.startsWith('The wallet did not allow eth_signTypedData_v4, which Scout needs.'), none.reason);
    const two = checkSession({ namespaces: { eip155: { chains: [SEPOLIA], methods: ['eth_signTypedData_v4'], events: [], accounts: [`${SEPOLIA}:${regular}`, `${SEPOLIA}:${smart}`] } }, expiry: 2e9 }, { ...now, payer: 'regular' });
    check('  two accounts: refused, the sentence expects one, the regular account', !two.ok && two.reason === 'The wallet connected 2 accounts; Scout expects exactly one, the regular account, on Ethereum Sepolia.', two.reason);
    const twoSmart = checkSession({ namespaces: { eip155: { chains: [SEPOLIA], methods: [...REQUESTED_METHODS], events: [], accounts: [`${SEPOLIA}:${regular}`, `${SEPOLIA}:${smart}`] } }, expiry: 2e9 }, now);
    check('  without the option the sentence is as before (the smart account)', twoSmart.reason === 'The wallet connected 2 accounts; Scout expects exactly one, the smart account, on Ethereum Sepolia.', twoSmart.reason);
    let badPayer = null;
    try {
      checkSession({ namespaces: asRegular.namespaces }, { ...now, payer: 'eoa' });
    } catch (error) {
      badPayer = error;
    }
    check('  checkSession refuses a payer that is neither kind', /not "eoa"/.test(badPayer?.message ?? ''));
  }

  // -------------------------------------------------------------------------
  section('A whole Path 2 purchase with the regular account, through the WalletConnect seam (no settlement)');
  {
    const w = await world();
    const { client, shown } = appClient(w);
    const before = w.chain.balanceOf(w.wallet.account);
    const r = await seamRun(w, { client });
    const [two] = r.done.outcomes;
    check('the stand-in wallet is the regular account: no code at it, and it holds the test USDC', w.wallet.kind === 'regular' && w.wallet.account === w.wallet.owner && !w.chain.hasCode(w.wallet.account) && w.chain.hasCode(w.wallet.smartAccount) && before === 5_000_000n);
    check('the proposal Scout sent is the regular one (one method)', client.log.proposals.length === 1 && same(client.log.proposals[0], REGULAR_SESSION_PROPOSAL), JSON.stringify(client.log.proposals));
    check(
      'Path 2 goes as far as a run without --settle goes: signed, verified, tried, refused with the no-settlement sentence; exit code 0',
      two?.result === 'signed, not settled' && r.text.includes(NOT_SUBMITTED_SENTENCE) && r.done.exitCode === 0,
      r.text,
    );
    check('the requests sent: eth_signTypedData_v4 once, and nothing else (no wallet_getCapabilities)', same(client.log.requests.map((q) => q.method), ['eth_signTypedData_v4']), JSON.stringify(client.log.requests.map((q) => q.method)));
    check('the node was asked for the code at the connected account before the signature', r.codeAsked[0]?.toLowerCase() === w.wallet.account.toLowerCase(), JSON.stringify(r.codeAsked));
    check(
      'the connection lines: no code at the account, connected as the regular account',
      r.lines.includes(`  [walletconnect] The node reports no contract code at ${w.wallet.account}: a regular account, as this run needs.`) &&
        r.lines.includes(`  [walletconnect] Connected to "Shiba Wallet (stand-in)" as the regular account ${w.wallet.account} on Ethereum Sepolia.`),
      r.text,
    );
    const [record] = shown;
    check("the app's parseWcRequest for a regular-account connection reads the request as typed data", shown.length === 1 && !record.parserRefusal && record.kind === 'erc3009-transfer', JSON.stringify(shown));
    check(
      "  the app's card: \"Token transfer authorization (ERC-3009)\", From the regular account, with only the warning every authorisation carries",
      record?.title === 'Token transfer authorization (ERC-3009)' &&
        record.rows.some((row) => row.label === 'From' && row.value.toLowerCase() === w.wallet.account.toLowerCase()) &&
        same(record.warnings, [ERC3009_MOVES_TOKENS_WARNING]),
      JSON.stringify(record),
    );
    const signed = w.wallet.log.find((entry) => entry.method === 'eth_signTypedData_v4')?.answer.result;
    const sig = signed ? toBytes(signed) : new Uint8Array();
    const { s, v } = sig.length === 65 ? parts(sig) : {};
    check('the signature is the regular account\'s own: 65 bytes, v of 27 or 28, s in the lower half', sig.length === 65 && (v === 27 || v === 28) && s >= 1n && s <= X402_SECP256K1_HALF_N, signed);
    const order = r.done.shop.orders()[0];
    check(
      'the shop says it verified a regular account (from the engine\'s payerKind)',
      order?.history.some((h) => h.text.includes(`Authorisation from ${w.wallet.account} verified as a regular account (no contract code at the address; the signature recovers to it): `)),
      JSON.stringify(order?.history.map((h) => h.text)),
    );
    const phone = r.lines.filter((l) => l.startsWith('      [phone] '));
    check(
      'the [phone] line says what the sheet shows on a regular-account connection, as pass p32-3c saw it: "Signing account", the ERC-3009 card, its From row as the full address, the fingerprint',
      phone.length === 1 &&
        phone[0].includes('one row "Signing account" naming the regular account') &&
        phone[0].includes('"Token transfer authorization (ERC-3009)"') &&
        phone[0].includes('whose "From" row is the regular account\'s full address (not its name)') &&
        !phone[0].includes('"From" row is the same regular account') &&
        phone[0].includes('the line that the recipient is a regular account with no contract code') &&
        phone[0].includes('Tap "Sign" and pass the fingerprint') &&
        phone[0].includes('this run does not settle it'),
      phone.join('\n'),
    );
    check('nothing moved, and the session was ended at the end', w.chain.balanceOf(w.wallet.account) === before && client.log.disconnects.length === 1 && client.listenerCount() === 0);
  }

  // -------------------------------------------------------------------------
  section('Settled by the company\'s real submitter (stand-in node, generated key): the same bytes form, a 65-byte signature');
  {
    // A regular account whose key is made here.
    const w = await world({ walletKey: makeKey(), withSubmitter: false });
    const sending = createStandInSendingNode({ chain: w.chain });
    const { client } = appClient(w);
    const payeeBefore = w.chain.balanceOf(STAND_IN_PAYEE);
    const r = await seamRun(w, { client, createSettlement: async () => realSubmitter(w, sending), x402TimeLimitSeconds: 300 });
    const [two] = r.done.outcomes;
    check('Path 2 completes: one raw transaction reached the node, exit code 0', two?.result === 'completed' && sending.raws.length === 1 && r.done.exitCode === 0, r.text);
    const tx = sending.decoded[0]?.tx;
    const contents = tx ? decodeX402SettlementCall(tx.data) : null;
    check('  the transaction calls the token\'s transferWithAuthorization with the signature as bytes (the selector the smart account\'s settlement uses)', toHex(tx?.data.slice(0, 4) ?? new Uint8Array()) === ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR && tx?.to === w.chain.token);
    // The digest of the typed data Scout asked the wallet to sign, as the client recorded it.
    const asked = client.log.requests.find((q) => q.method === 'eth_signTypedData_v4');
    const typed = asked ? JSON.parse(asked.params[1]) : null;
    const digest = typed ? typedDataDigest(typed.domain, typed.types, typed.primaryType, typed.message) : new Uint8Array(32);
    check(
      '  inside: from the regular account, to the payee, a 65-byte signature that recovers to the regular account over the digest the wallet was asked to sign',
      contents?.authorization.from === w.wallet.account && contents?.authorization.to === STAND_IN_PAYEE && contents?.signature.length === 65 && ecrecoverMatches(w.wallet.account, digest, contents.signature).valid === true,
      JSON.stringify(contents?.authorization),
    );
    check('  the payee received the amount from the regular account', w.chain.balanceOf(STAND_IN_PAYEE) - payeeBefore === 250_000n && w.chain.balanceOf(w.wallet.account) === 4_750_000n);
    check(
      '  the run says the company settles it and the test USDC moves from the regular account (the phone line)',
      r.lines.some((l) => l.includes('Tap "Sign" and pass the fingerprint to authorise the payment from the regular account, which the company then settles with a real transaction')),
      r.text,
    );
    const order = r.done.shop.orders()[0];
    check('  the shop verified a regular account and its receipt names it as the payer', order?.history.some((h) => h.text.includes('verified as a regular account')) && r.done.outcomes[0].history.find((h) => h.tool === 'read_receipt')?.outcome.result.receipt.payer === w.wallet.account);
  }
  {
    // The settlement call the shop hands the submitter, checked against the engine's own for the same signature.
    const w = await world();
    const { answer } = await startOrder(w, 'tennis-ball', 1, 2);
    const headers = await authorizationHeaders(w, answer, 9);
    const payload = parseX402PaymentPayload(decodeX402Header(headers[X402_PAYMENT_SIGNATURE_HEADER], X402_PAYMENT_SIGNATURE_HEADER));
    const sig = toBytes(payload.payload.signature);
    const call = x402SettlementCall(w.chain.token, payload.payload.authorization, sig);
    const back = decodeX402SettlementCall(call.data);
    check('decodeX402SettlementCall (which the submitter uses) reads a 65-byte regular-account signature back unchanged', back.signature.length === 65 && toHex(back.signature) === toHex(sig) && back.authorization.from === w.wallet.account);
    const tried = await w.chain.transport('eth_call', [{ to: call.to, data: toHex(call.data) }, 'latest']);
    check('  the stand-in token accepts it in a trial run', tried === '0x');
  }
  {
    // The one-wei fee cap and the trial of a lost answer, with the regular account.
    const w = await world({ withSubmitter: false });
    const sending = createStandInSendingNode({ chain: w.chain });
    const { client } = appClient(w);
    const r = await seamRun(w, { client, item: 'tennis-ball', createSettlement: async () => realSubmitter(w, sending, { feeCapWei: 1n }), x402TimeLimitSeconds: 300 });
    const order = r.done.shop.orders()[0];
    check(
      'a fee cap of one wei: the order is refused before anything is signed or sent, as with the smart account',
      order?.state === 'refused' && order.reason.includes('above the cap of 0.000000000000000001 test ETH') && order.reason.endsWith('Nothing was signed or sent.') && sending.raws.length === 0 && r.done.exitCode === 1,
      order?.reason,
    );
  }
  {
    const w = await world({ withSubmitter: false });
    const sending = createStandInSendingNode({ chain: w.chain });
    const { client } = appClient(w);
    const r = await seamRun(w, {
      client,
      item: 'tennis-ball',
      cutBroadcastTrial: true,
      x402TimeLimitSeconds: 300,
      createSettlement: async () =>
        realSubmitter(w, sending, {
          cutBroadcast: async (url, body) => {
            await sending.fetchImpl(url, { method: 'POST', body });
            // The shape the real function answers when the node began to answer (trials/cut-broadcast.mjs).
            return { outcome: 'answer began', reason: 'the stand-in cut began to be answered' };
          },
        }),
    });
    check(
      '--trial-cut-broadcast with the regular account: one transaction handed over, the outcome taken as unknown, found by its hash, exit 0',
      r.done.exitCode === 0 && sending.raws.length === 1 && r.lines.some((l) => l.startsWith('The trial of a lost broadcast answer went as it should:') && / and paid order ord_0001 \(receipt rcpt_ord_0001\)\.$/.test(l)),
      r.text.slice(-2000),
    );
  }

  // -------------------------------------------------------------------------
  section('Negative controls on the connection');
  {
    // The regular option, but the user taps the smart account: the app grants the one method to the smart account, which has code.
    const w = await world();
    const { client } = appClient(w, { approve: 'smart' });
    const r = await seamRun(w, { client });
    check(
      'the regular option and a connection made as the smart account: refused (code at the account), the connection ended, the presenter told what to choose',
      r.done.exitCode === 1 &&
        r.text.includes(`Not completed: The wallet connected Scout to the account ${w.wallet.smartAccount}, but the node reports contract code at that address`) &&
        r.text.includes(`under "Connect as", leave "${REGULAR_ACCOUNT_CHOICE}" chosen`) &&
        r.text.includes('Scout has ended that connection.') &&
        client.log.disconnects.length === 1,
      r.text,
    );
    check('  no signature was asked for, and nothing moved', client.log.requests.length === 0 && w.chain.receipts.size === 0);
  }
  {
    // The smart option (the default), and a connection made as the regular account: refused as before.
    const w = await world();
    const { client } = appClient(w, { approve: 'regular' });
    const r = await seamRun(w, { client, payer: 'smart', paths: [2] });
    check(
      'the default (smart) option and a connection made as the regular account: refused with the sentence that names the smart-account choice',
      r.done.exitCode === 1 && r.text.includes('but this demonstration needs the smart account') && r.text.includes(`"${SMART_ACCOUNT_CHOICE}"`) && client.log.requests.length === 0 && r.codeAsked.length === 0,
      r.text,
    );
    // Slice p32-6g: a run by Path 2 alone with the smart account asks for the two methods it uses (SMART_PATH2_METHODS).
    check('  the smart account\'s Path 2 proposal was sent (eth_signTypedData_v4 and wallet_getCapabilities), and the node was not asked for any code (the new path was not taken)', same(client.log.proposals[0], proposalFor('smart', [2])) && same(client.log.proposals[0].optionalNamespaces.eip155.methods, ['eth_signTypedData_v4', 'wallet_getCapabilities']) && r.codeAsked.length === 0);
  }
  {
    // A smart-account world without the option: a whole run as before, and readCode is never called.
    const w = await createStandInWorld({ clock: manualClock() });
    worlds.push(w);
    const client = createStandInWalletConnectClient({ wallet: w.wallet, account: w.wallet.account, owner: w.wallet.owner, clock: w.clock, behaviour: {} });
    let called = 0;
    const outcome = await connectWalletConnectWallet({ client, limits: SHORT, clock: w.clock, readCode: async () => { called += 1; return '0x'; } });
    check('without the option, connectWalletConnectWallet confirms by wallet_getCapabilities and never reads the code (even when given readCode)', outcome.ok && called === 0 && same(client.log.requests.map((q) => q.method), ['wallet_getCapabilities']) && outcome.wallet.payer === 'smart');
    if (outcome.ok) await outcome.wallet.end();
  }
  {
    const w = await world();
    const { client } = appClient(w, {
      approve: () => ({ eip155: { chains: [SEPOLIA], methods: ['eth_signTypedData_v4', 'wallet_sendCalls'], events: [], accounts: [`${SEPOLIA}:${w.wallet.account}`] } }),
    });
    const r = await seamRun(w, { client });
    check(
      'a wallet that grants wallet_sendCalls although Scout asked for one method: refused as not the regular account, the connection ended',
      r.done.exitCode === 1 && r.text.includes('but it allowed wallet_sendCalls, which Scout did not ask for and which Shiba Wallet offers only on a connection made as the smart account') && client.log.disconnects.length === 1 && client.log.requests.length === 0,
      r.text,
    );
  }
  {
    // A smart account not yet deployed: no code, so the session passes; its signature is longer than 65 bytes.
    const w = await world();
    const undeployed = labelAddress('an undeployed smart account (checks)');
    const { client } = appClient(w, {
      approve: () => ({ eip155: { chains: [SEPOLIA], methods: ['eth_signTypedData_v4'], events: [], accounts: [`${SEPOLIA}:${undeployed}`] } }),
      extra: { answer: (method) => (method === 'eth_signTypedData_v4' ? { result: '0x' + 'ab'.repeat(200) } : undefined) },
    });
    const r = await seamRun(w, { client });
    const order = r.done.shop.orders()[0];
    check(
      'an account without code whose signature is not 65 bytes (an undeployed smart account signs in a longer form): the signature is withheld, the shop never sees it',
      r.done.exitCode === 1 &&
        r.text.includes("The wallet's signature is 200 bytes long, not the 65 bytes of a regular account's signature") &&
        r.text.includes('The program did not hand the signature to the shop.') &&
        order?.state === 'offered' &&
        client.countOf('eth_signTypedData_v4') === 1,
      r.text,
    );
  }
  {
    const w = await world();
    const { client } = appClient(w);
    const failing = { codeAsked: [], node: { host: 'stand-in chain', checkChain: async () => null, transport: async (method, params) => (method === 'eth_getCode' ? Promise.reject(new Error('the node timed out')) : w.chain.transport(method, params)) } };
    const r = await seamRun(w, { client, node: failing });
    check('the node cannot say whether the account has code: refused with that reason, the connection ended', r.done.exitCode === 1 && r.text.includes(`Scout could not ask the node whether ${w.wallet.account} has contract code (the node timed out)`) && client.log.disconnects.length === 1 && client.log.requests.length === 0, r.text);
    const { client: c2 } = appClient(w);
    const odd = { codeAsked: [], node: { host: 'stand-in chain', checkChain: async () => null, transport: async (method, params) => (method === 'eth_getCode' ? null : w.chain.transport(method, params)) } };
    const r2 = await seamRun(w, { client: c2, node: odd });
    check('  an answer that is not hex bytes is not read as "no code"', r2.done.exitCode === 1 && r2.text.includes('(the node did not answer with hex bytes)'), r2.text);
  }
  {
    const w = await world();
    const { client } = appClient(w);
    const r = await seamRun(w, { client, expectedAccount: w.wallet.smartAccount });
    check('--account naming another account (the smart account) with the regular option: refused, both accounts named', r.done.exitCode === 1 && r.text.includes(`The wallet connected the account ${w.wallet.account}, but this run expects ${w.wallet.smartAccount} (the --account option), the regular account it pays with.`), r.text);
    const { client: c2 } = appClient(w);
    const right = await seamRun(w, { client: c2, expectedAccount: w.wallet.account.toLowerCase() });
    check('  the regular account itself, in lower case, is accepted', right.done.exitCode === 0 && right.done.outcomes[0]?.result === 'signed, not settled', right.text);
  }
  {
    // Pass p32-3c, step A: --payer regular, --account the regular account, and "Smart account" chosen under "Connect as".
    const w = await world();
    const { client } = appClient(w, { approve: 'smart' });
    const r = await seamRun(w, { client, expectedAccount: w.wallet.account });
    const expected =
      `Not completed: The wallet connected the account ${w.wallet.smartAccount}, but this run expects ${w.wallet.account} (the --account option), the regular account it pays with. ` +
      `Another account was active on the phone, or "${SMART_ACCOUNT_CHOICE}" was chosen under "Connect as" (the smart account has an address of its own, not the regular account's), or both. ` +
      `Run again, paste the new link, make the account whose regular address is ${w.wallet.account} the active account, and on the phone's "Connection request" sheet, under "Connect as", leave "${REGULAR_ACCOUNT_CHOICE}" chosen (it is the default; tap it if the smart account is chosen) before "Approve connection". ` +
      'Scout has ended that connection.';
    check(
      'p32-3d, the device\'s case: the regular payer with --account, a connection made as the smart account: refused, word for word naming both causes and what to choose, the connection ended',
      r.done.exitCode === 1 && r.lines.includes(expected) && client.log.disconnects.length === 1 && client.log.requests.length === 0,
      r.text,
    );
    check('  the sentence no longer tells the presenter only to make the right account active, and no code was asked (the account check comes first, as before)', !r.text.includes('make the right account active') && r.codeAsked.length === 0);
  }
  {
    // The mirror: --payer smart, --account the smart account, and "Regular account (EOA)" left chosen (the app grants only eth_signTypedData_v4).
    const w = await world();
    const { client } = appClient(w, { approve: 'regular' });
    const r = await seamRun(w, { client, payer: 'smart', expectedAccount: w.wallet.smartAccount });
    const expected =
      `Not completed: The wallet connected the account ${w.wallet.account}, but this run expects ${w.wallet.smartAccount} (the --account option), the smart account it pays with. ` +
      // Slice p32-6g: a Path 2 run asks for wallet_getCapabilities alone of the smart-account methods, so it alone is missing.
      'The connection does not allow wallet_getCapabilities, which Shiba Wallet offers only on a connection made as the smart account, ' +
      `so it was made as the regular account: "${REGULAR_ACCOUNT_CHOICE}" (the default) was left chosen under "Connect as". ` +
      `Run again, paste the new link, make sure the owner of ${w.wallet.smartAccount} is the active account, and on the phone's "Connection request" sheet, under "Connect as", tap "${SMART_ACCOUNT_CHOICE}" before "Approve connection". ` +
      'Scout has ended that connection.';
    check(
      'p32-3d, the mirror: the smart payer with --account, a connection made as the regular account: refused, word for word naming the regular-account choice, the connection ended, nothing asked of the wallet',
      r.done.exitCode === 1 && r.lines.includes(expected) && client.log.disconnects.length === 1 && client.log.requests.length === 0 && r.codeAsked.length === 0,
      r.text,
    );
  }
  {
    // The smart payer with --account naming another smart account, and a connection made as a smart account: another account was active.
    const w = await world();
    const { client } = appClient(w, { approve: 'smart' });
    const other = labelAddress('another account\'s smart account (checks)');
    const r = await seamRun(w, { client, payer: 'smart', expectedAccount: other });
    check(
      'p32-3d: the smart payer, --account another smart account, a smart-account connection: refused, word for word saying another account was active, the connection ended',
      r.done.exitCode === 1 &&
        r.lines.includes(
          `Not completed: The wallet connected the account ${w.wallet.smartAccount}, but this run expects ${other} (the --account option), the smart account it pays with. ` +
            `The connection was made as a smart account, so another account was active on the phone: make the owner of ${other} the active account before connecting. Scout has ended that connection.`,
        ) &&
        client.log.disconnects.length === 1 &&
        client.log.requests.length === 0,
      r.text,
    );
  }
  {
    // Without --account the same two connections are refused by the kind checks, as before slice p32-3d.
    const w = await world();
    const { client } = appClient(w, { approve: 'smart' });
    const r = await seamRun(w, { client });
    const { client: c2 } = appClient(w, { approve: 'regular' });
    const r2 = await seamRun(w, { client: c2, payer: 'smart' });
    check(
      'p32-3d, without --account: the regular payer and a smart-account connection gets the code sentence; the smart payer and a regular-account connection gets the "needs the smart account" sentence; both ended',
      r.done.exitCode === 1 &&
        r.text.includes('but the node reports contract code at that address') &&
        client.log.disconnects.length === 1 &&
        r2.done.exitCode === 1 &&
        r2.text.includes('but this demonstration needs the smart account') &&
        c2.log.disconnects.length === 1 &&
        !r.text.includes('(the --account option)') &&
        !r2.text.includes('(the --account option)'),
      `${r.text}\n${r2.text}`,
    );
  }
  {
    // The sentence on its own, for a session no app makes: a smart payer whose connection lacks eth_signTypedData_v4 too.
    const session = { namespaces: { eip155: { chains: [SEPOLIA], methods: ['wallet_sendCalls'], events: [], accounts: [`${SEPOLIA}:0x${'aa'.repeat(20)}`] } }, expiry: 2e9 };
    const odd = checkSession(session, { expectedAccount: '0x' + 'cc'.repeat(20), nowSeconds: 1, payer: 'smart' });
    check(
      '  a session that is neither kind, with another account: still refused, with the earlier sentence',
      !odd.ok && odd.reason === `The wallet connected the account 0x${'aa'.repeat(20)}, but this run expects 0x${'cc'.repeat(20)} (the --account option). On the phone, make the right account active before connecting.`,
      odd.reason,
    );
  }
  {
    // A connection kept from an earlier run: one kept as the smart account is ended; one kept as the regular account is used again after the code check.
    const w = await world();
    const smartKept = { topic: 'aa'.repeat(32), expiry: w.clock() + 3600, namespaces: { eip155: { chains: [SEPOLIA], methods: [...REQUESTED_METHODS], events: [], accounts: [`${SEPOLIA}:${w.wallet.smartAccount}`] } }, self: { metadata: { name: 'Scout (personal agent, demonstration)' } }, peer: { metadata: { name: 'Shiba Wallet (stand-in)' } } };
    const regularKept = { ...structuredClone(smartKept), topic: 'bb'.repeat(32), namespaces: { eip155: { chains: [SEPOLIA], methods: ['eth_signTypedData_v4'], events: [], accounts: [`${SEPOLIA}:${w.wallet.account}`] } } };
    const { client } = appClient(w, { extra: { stored: [smartKept, regularKept] } });
    const recorded = recordingNode(w);
    const outcome = await connectWalletConnectWallet({ client, limits: SHORT, clock: w.clock, reuseStored: true, payer: 'regular', readCode: (a) => recorded.node.transport('eth_getCode', [a, 'latest']) });
    check(
      'kept connections: the one made as the smart account is ended, the regular one is used again after a ping and the code check; no new pairing',
      outcome.ok && outcome.wallet.reused && outcome.wallet.account === w.wallet.account && client.log.disconnects.some((d) => d.topic === smartKept.topic) && client.log.proposals.length === 0 && client.log.pings === 1 && recorded.codeAsked.length === 1,
      JSON.stringify(client.log),
    );
    if (outcome.ok) await outcome.wallet.end();
  }
  {
    let threw = null;
    try {
      await runWithWalletConnect({ paths: [1, 2], payer: 'regular' });
    } catch (error) {
      threw = error;
    }
    check('runWithWalletConnect refuses the regular payer with Path 1, saying why', /The regular account pays by Path 2 only: Path 1 pays with wallet_sendCalls, which the app does not offer on a connection made as the regular account\./.test(threw?.message ?? ''), threw?.message);
    let noRead = null;
    try {
      await connectWalletConnectWallet({ client: {}, payer: 'regular' });
    } catch (error) {
      noRead = error;
    }
    check('  connectWalletConnectWallet refuses the regular payer without a way to read the code', /needs readCode/.test(noRead?.message ?? ''));
    const w = await world();
    const sendCalls = await w.wallet.request({ chainId: SEPOLIA, method: 'wallet_sendCalls', params: [{ version: '2.0.0', chainId: '0xaa36a7', from: w.wallet.account, atomicRequired: true, calls: [{ to: w.chain.token, data: '0x' }] }] });
    check('the stand-in regular account refuses wallet_sendCalls with the app\'s code and sentence', !sendCalls.ok && sendCalls.code === UNSUPPORTED_METHODS && sendCalls.message === APP_SEND_CALLS_REFUSAL);
    const app = fs.readFileSync(path.join(ROOT, 'app', 'src', 'wallet', 'walletconnect.ts'), 'utf8');
    check('  which is the app\'s sentence (parseWcRequest) for a connection that is not a smart account\'s', app.includes(`'${APP_SEND_CALLS_REFUSAL}'`));
  }

  // -------------------------------------------------------------------------
  section('The shop refuses a regular-account signature the token would refuse, with the engine\'s sentences; nothing moves');
  {
    const cases = [
      ['another key\'s signature over the same digest', (sig, { digest }) => withEthereumV(otherAccount.sign(digest)), () => ENGINE.otherKey(otherAccount.address)],
      ['the high-s twin (recovers to the same key)', (sig) => highSTwin(sig), () => ENGINE.highS],
      ['v of 0', (sig) => Object.assign(sig.slice(), { 64: 0 }), () => ENGINE.v(0)],
      ['v of 1', (sig) => Object.assign(sig.slice(), { 64: 1 }), () => ENGINE.v(1)],
      ['64 bytes (r and s only)', (sig) => sig.slice(0, 64), () => ENGINE.length64],
    ];
    for (const [what, alterSignature, expected] of cases) {
      const w = await world({ walletBehaviour: { alterSignature } });
      const before = { account: w.chain.balanceOf(w.wallet.account), payee: w.chain.balanceOf(STAND_IN_PAYEE) };
      const { run, order } = await buyDirect(w);
      const reason = expected();
      check(
        `${what}: the shop refuses the order with the engine's sentence`,
        order?.state === 'refused' && order.reason === reason && run.message.includes(`The shop refused: ${reason}`),
        `${order?.state}: ${order?.reason}`,
      );
      check('  nothing was submitted and nothing moved', w.submitter.submitted.length === 0 && w.chain.balanceOf(w.wallet.account) === before.account && w.chain.balanceOf(STAND_IN_PAYEE) === before.payee);
    }
    const digest = toBytes('0x' + '42'.repeat(32));
    const good = withEthereumV(evmAccountFromPrivateKey(otherKey, 'check').sign(digest));
    const twin = highSTwin(good);
    check('the high-s twin really recovers to the same account (so only the rule on s refuses it)', ecrecoverMatches(otherAccount.address, digest, twin).valid && parts(twin).s > X402_SECP256K1_HALF_N);
  }

  // -------------------------------------------------------------------------
  section('The stand-in token refuses the same forms as the real token, with ECRecover\'s texts');
  {
    const w = await world();
    const { answer } = await startOrder(w, 'tennis-ball', 1, 2);
    const headers = await authorizationHeaders(w, answer, 11);
    const payload = parseX402PaymentPayload(decodeX402Header(headers[X402_PAYMENT_SIGNATURE_HEADER], X402_PAYMENT_SIGNATURE_HEADER));
    const auth = payload.payload.authorization;
    const sig = toBytes(payload.payload.signature);
    const tryCall = async (authorization, signature) => {
      const call = x402SettlementCall(w.chain.token, authorization, signature);
      try {
        return { ok: true, result: await w.chain.transport('eth_call', [{ to: call.to, data: toHex(call.data) }, 'latest']) };
      } catch (error) {
        return { ok: false, reason: error.reason ?? error.message };
      }
    };
    const flipped = sig.slice();
    flipped[64] = sig[64] === 27 ? 28 : 27;
    const rows = [
      ['the regular account\'s own 65-byte signature', auth, sig, null],
      ['64 bytes', auth, sig.slice(0, 64), 'ECRecover: invalid signature length'],
      ['the high-s twin', auth, highSTwin(sig), "ECRecover: invalid signature 's' value"],
      ['v of 0', auth, Object.assign(sig.slice(), { 64: 0 }), "ECRecover: invalid signature 'v' value"],
      ['v of 1', auth, Object.assign(sig.slice(), { 64: 1 }), "ECRecover: invalid signature 'v' value"],
      ['r of 0 (recovers to no key)', auth, Object.assign(sig.slice(), Object.fromEntries([...Array(32).keys()].map((i) => [i, 0]))), 'ECRecover: invalid signature'],
      ['a flipped v', auth, flipped, 'invalid signature'],
      ['an amount changed after signing', { ...auth, value: String(BigInt(auth.value) + 1n) }, sig, 'invalid signature'],
    ];
    for (const [what, authorization, signature, expected] of rows) {
      const got = await tryCall(authorization, signature);
      check(
        expected === null ? `${what}: accepted in a trial run` : `${what}: reverts with "${expected}"`,
        expected === null ? got.ok && got.result === '0x' : !got.ok && got.reason === expected,
        JSON.stringify(got),
      );
    }
    const call = x402SettlementCall(w.chain.token, auth, sig);
    const hash = w.chain.sendTransaction(labelAddress('a submitter (checks)'), { to: call.to, data: toHex(call.data) });
    const receipt = await w.chain.transport('eth_getTransactionReceipt', [hash]);
    const again = await tryCall(auth, sig);
    check('settled once (status 1), the same authorisation again reverts with "authorization is used or canceled"', receipt?.status === '0x1' && !again.ok && again.reason === 'authorization is used or canceled', JSON.stringify(again));
  }

  // -------------------------------------------------------------------------
  section('The eight wallet trials of Path 2 with the regular payer, read by the app\'s card for a regular-account connection');
  {
    const path2 = WALLET_TRIAL_NAMES.filter((n) => WALLET_TRIALS[n].path === 2);
    check('the cases of Path 2 are the eight authorization-* cases', path2.length === 8 && path2.every((n) => n.startsWith('authorization-')));
    const EXPECTED_EXTRA = {
      'authorization-other-from': (t, account) => t === `The message names ${TRIAL_ADDRESS} as the account the tokens leave, but the signing account is ${account}. A transfer authorization for someone else's account is unusual — check what this dApp is doing.`,
      'authorization-no-token': (t) => t === 'This authorization names no token contract (the domain has no verifyingContract), so it is impossible to tell which token it is for.',
      'authorization-expired': (t) => /^The end of this window \(.+\) has already passed: the token contract will refuse this signature\./.test(t),
      'authorization-empty-window': (t) => t === 'The window ends before it starts, so this signature can never be used.',
      'authorization-never-starts': (t) => t === 'The start of this window is beyond any real date, so in practice this signature can never be used.',
      'authorization-not-yet-valid': (t) => /^This authorization cannot be used until after .+ \(in 10 min\); from then until the end of the window, whoever holds the signature can submit it\.$/.test(t),
      'authorization-far-end': (t) => t === 'This authorization can be submitted for more than 30 days: whoever holds the signature can use it until the date above.',
      'authorization-never-ends': (t) => t === 'This authorization never expires in practice: whoever holds the signature can submit it at any time.',
    };
    for (const name of path2) {
      const w = await world();
      const lines = [];
      const trial = createWalletTrial({ name, trialAddress: WALLET_TRIALS[name].needsAddress ? TRIAL_ADDRESS : null, clock: w.clock, print: (l) => lines.push(l), payer: 'regular', statusPolls: { attempts: 5, intervalMs: 0 } });
      // The presenter taps "Reject" exactly when the app's card shows a warning beyond the baseline.
      let pending = null;
      const { client, shown } = appClient(w, {
        extra: {
          answer(method) {
            if (method !== 'eth_signTypedData_v4') return undefined;
            const record = shown.at(-1);
            if (pending === record) return undefined;
            pending = record;
            const extra = (record?.warnings ?? []).filter((t) => t !== ERC3009_MOVES_TOKENS_WARNING);
            return record?.parserRefusal || extra.length > 0 ? { error: { ...APP_REJECT_ANSWER } } : undefined;
          },
        },
      });
      const r = await seamRun(w, { client, walletTrial: trial });
      const [one] = shown;
      const extra = (one?.warnings ?? []).filter((t) => t !== ERC3009_MOVES_TOKENS_WARNING);
      check(
        `${name}: the app's card (regular-account connection) shows exactly the announced warning; the presenter rejects; exit 0`,
        shown.length === 1 && !one.parserRefusal && one.kind === 'erc3009-transfer' && extra.length === 1 && EXPECTED_EXTRA[name](extra[0], w.wallet.account) && r.done.exitCode === 0 && trial.verdict().asItShould,
        JSON.stringify({ shown, exit: r.done.exitCode, verdict: trial.verdict() }),
      );
      check('  the banner\'s words are the regular account\'s, and nothing was paid or signed for the shop', trial.payer === 'regular' && lines.some((l) => l === `      [trial] Sending the ALTERED request once: ${trialWords(name, 'regular').altered}.`) && w.chain.receipts.size === 0 && r.done.shop.orders()[0]?.state === 'offered');
    }
    const words = trialWords('authorization-other-from', 'regular');
    check(
      'authorization-other-from names the regular account in its words with the regular payer, and the smart account without it',
      /instead of the connected regular account/.test(words.altered) && /signing account is <the regular account>/.test(words.phone) && /instead of the connected smart account/.test(trialWords('authorization-other-from').altered) && trialWords('authorization-expired', 'regular').altered === WALLET_TRIALS['authorization-expired'].altered,
    );
    let refusedPath1 = null;
    try {
      createWalletTrial({ name: 'approval-expired', clock: () => 0, print: () => {}, payer: 'regular' });
    } catch (error) {
      refusedPath1 = error;
    }
    check('a case of Path 1 cannot be made with the regular payer', /alters a request of Path 1, which the regular account does not pay by/.test(refusedPath1?.message ?? ''));
    check(
      '  and walletTrialOptionProblem says so for such options',
      /which the regular account does not pay by \(--payer regular\)/.test(walletTrialOptionProblem({ walletTrial: 'approval-expired', brain: 'scripted', paths: [1], trialAddress: null, item: 'squeaky-bone', quantity: 1, payer: 'regular' }) ?? ''),
    );
  }

  // -------------------------------------------------------------------------
  section('run.mjs: --payer, its rules and its banner; the default unchanged');
  {
    const traceFile = path.join(dir, 'trace.log');
    const hook = path.join(dir, 'trace-hook.mjs');
    fs.writeFileSync(
      hook,
      [
        "import { registerHooks } from 'node:module';",
        "import fs from 'node:fs';",
        `const log = ${JSON.stringify(traceFile)};`,
        'registerHooks({ resolve(specifier, context, next) { const r = next(specifier, context); fs.appendFileSync(log, specifier + " -> " + r.url + "\\n"); return r; } });',
        '',
      ].join('\n'),
    );
    const runCli = (args) => {
      fs.rmSync(traceFile, { force: true });
      const child = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, path.join(FOLDER, 'run.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
      const trace = fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '';
      return { ...child, trace, all: `${child.stdout}\n${child.stderr}` };
    };
    const loaded = (r, name) => r.trace.split('\n').some((line) => line.endsWith(`/${name}`));
    const nodeFile = path.join(dir, 'node-url');
    fs.writeFileSync(nodeFile, 'https://sepolia.node.stand-in.invalid/v3/StandInKeyStandInKey\n', { mode: 0o600 });
    const token = labelAddress('token for the command line');
    const real = (p) => ['--wallet', 'walletconnect', '--path', p, '--node-url-file', nodeFile, '--token', token, '--payee', STAND_IN_PAYEE, '--wc-project-id', 'f'.repeat(32)];
    const regularAccount = labelAddress('a regular account for the command line');

    const dry = runCli([...real('2'), '--payer', 'regular', '--account', regularAccount, '--dry-run']);
    check(
      'a dry run with --payer regular: the banner says Scout pays with the regular account, proposes one signature, needs no code at the account, names --account; nothing contacted',
      dry.status === 0 &&
        dry.stdout.includes("  - SCOUT PAYS WITH THE USER'S REGULAR ACCOUNT (--payer regular), not the smart account") &&
        dry.stdout.includes(`On the phone, connect as the regular account: "${REGULAR_ACCOUNT_CHOICE}", the default choice.`) &&
        dry.stdout.includes('only if the node reports no contract code at the connected account') &&
        dry.stdout.includes(`    The connection must be for ${regularAccount} (--account).`) &&
        dry.stdout.includes("Dry run: the options are complete. Nothing was contacted, and WalletConnect's library was not loaded.") &&
        !loaded(dry, 'walletconnect-client.mjs') &&
        !dry.stdout.includes('StandInKey'),
      dry.all,
    );
    const settleDry = runCli([...real('2'), '--payer', 'regular', '--settle', '--company-key-file', keyFile, '--company-address', companyAddress, '--dry-run']);
    check(
      '  with --settle: the banner says the test USDC moves from the user\'s regular account',
      settleDry.status === 0 && settleDry.stdout.includes(`    Then the test USDC of the purchase moves from the user's regular account to the payee ${STAND_IN_PAYEE}.`) && !settleDry.stdout.includes("from the user's smart account"),
      settleDry.all,
    );
    const plain = runCli([...real('2'), '--dry-run']);
    const smartGiven = runCli([...real('2'), '--payer', 'smart', '--dry-run']);
    check(
      'without --payer, and with --payer smart: the same output as before, with no word of the regular account',
      plain.status === 0 && smartGiven.status === 0 && plain.stdout === smartGiven.stdout && !/REGULAR|regular account/.test(plain.stdout),
      `${plain.all}\n----\n${smartGiven.all}`,
    );
    const trialDry = runCli([...real('2'), '--payer', 'regular', '--wallet-trial', 'authorization-other-from', '--trial-address', TRIAL_ADDRESS, '--dry-run']);
    check(
      'a dry run of a wallet trial with --payer regular: the trial\'s banner uses the regular account\'s words',
      trialDry.status === 0 && trialDry.stdout.includes(`    What is altered: ${trialWords('authorization-other-from', 'regular').altered}.`) && trialDry.stdout.includes("SCOUT PAYS WITH THE USER'S REGULAR ACCOUNT"),
      trialDry.all,
    );
    for (const [what, args, expected] of [
      ['--payer regular with --path 1', [...real('1'), '--payer', 'regular', '--dry-run'], /--payer regular pays by Path 2 only: name --path 2\. Path 1 pays with wallet_sendCalls, which the app does not offer on a connection made as the regular account/],
      ['--payer regular with --path both', [...real('both'), '--payer', 'regular', '--dry-run'], /--payer regular pays by Path 2 only: name --path 2\./],
      ['--payer regular with a wallet trial of Path 1', [...real('1'), '--payer', 'regular', '--wallet-trial', 'approval-expired', '--dry-run'], /--payer regular pays by Path 2 only/],
      ['--payer with the stand-in wallet', ['--path', '2', '--payer', 'regular'], /--payer is for --wallet walletconnect only/],
      ['--payer of another value', [...real('2'), '--payer', 'eoa', '--dry-run'], /--payer must be smart or regular/],
    ]) {
      const r = runCli(args);
      check(`refused: ${what}: exit 2, nothing on standard output, WalletConnect's client not loaded`, r.status === 2 && r.stdout === '' && expected.test(r.stderr) && !loaded(r, 'walletconnect-client.mjs'), `${r.status} ${r.stderr}`);
    }
    check(
      'phoneHint without the payer is unchanged for every request (the default is the smart account)',
      ['eth_signTypedData_v4', 'wallet_sendCalls', 'wallet_getCallsStatus'].every((m) => [1, 2].every((p) => [false, true].every((settles) => phoneHint(m, p, settles) === phoneHint(m, p, settles, 'smart')))) &&
        phoneHint('eth_signTypedData_v4', 2, false) !== phoneHint('eth_signTypedData_v4', 2, false, 'regular'),
    );
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const w of worlds) await w.close().catch(() => {});
  for (const d of temporary) fs.rmSync(d, { recursive: true, force: true });
  companyKey.fill(0);
  otherKey.fill(0);
  finish();
}

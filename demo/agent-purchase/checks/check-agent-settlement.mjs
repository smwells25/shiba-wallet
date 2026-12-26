// Checks of the company's real settlement submitter for Path 2 (step 8 of
// phase 31, shop/settlement-submitter.mjs), entirely offline.
//
// Nothing here reaches a network, loads WalletConnect's library or signs with
// a key that was not made inside this check: the company's key is 32 random
// bytes made at the start of the run and written to a temporary file outside
// the repository, and the only other keys used are the ones the repository
// publishes as test material (to prove they are refused). The submitter talks
// to a stand-in node (stand-ins/sending-node.mjs) through its real node
// connection (shop/sepolia-sending-node.mjs); the stand-in node reads every
// signed transaction back with stand-ins/raw-transaction.mjs, whose reading
// the engine's own encoder and signer recovery confirm.
//
// What it proves:
//  - A whole Path 2 purchase settles through the real submitter: the signed
//    transaction is read back field by field (chain id, nonce, fees, gas
//    limit with its margin, target, value, data, signer) and the shop's
//    receipt check passes.
//  - Every refusal comes with a sentence and before anything is signed or
//    sent; the fee cap is checked at its bound; the number of submissions is
//    limited; a broadcast whose outcome is unknown is sent exactly once and
//    never again; a transaction included but failed, and receipts that do
//    not show the payment, are refused by the shop.
//  - An error answer to the broadcast (a JSON-RPC error or an HTTP status
//    from 400 to 499) is never taken as "not sent" (since phase 33, slice
//    p33-21b): the node is asked for the transaction by its hash, at most
//    three times, and whatever it answers (it has it, it does not know it,
//    or the question fails or cannot be read) the outcome is unknown, the
//    shop looks for the transaction by its hash and nothing is sent again. A
//    node that says three times that it does not know a transaction it in
//    fact passed on no longer makes the order refused: the shop finds the
//    transaction and the order is paid.
//  - Every rule of the key file, in a child process, with the generated key
//    searched for in all of its output; the expected address; the published
//    test keys.
//  - Item 2 of phase 32 (slices p32-1 and p32-1f): a fee cap of one wei
//    refuses the settlement before anything is signed; the trial of a lost
//    answer (--trial-cut-broadcast) sends the broadcast once through its own
//    function, never reads an answer, and takes the "outcome unknown" path
//    (or, when nothing left this Mac, the "not sent" path), with that
//    function against a server on 127.0.0.1 and stand-ins of it; its options
//    and its banner. The full checks of the cut, the run's wait and the
//    verdicts are in check-agent-cut-broadcast.mjs.
//  - The node connection's method list; only the submitter loads it; a run
//    without --settle loads no file of the submitter; the stand-in runs cannot
//    settle for real; the dry run; Path 2's time limit option.
//  - The token's state that decides a settlement is read as of the block
//    that included it (phase 33, slice p33-22c, from pass p33-22b), against a
//    stand-in node whose servers are not all at the same block
//    (stand-ins/lagging-node.mjs): with 'latest' one block behind the order
//    is paid; a node that cannot serve the block for a while and then can:
//    paid; one that never can within the shop's bound (STATE_READ_WAIT): the
//    order is not refused, it stays open and is paid once the node can; a
//    state that is really false at that block is still refused; every read
//    after the settlement is made at exactly the receipt's block.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-settlement.mjs

import fs from 'node:fs';
import nodeHttp from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { createAgentBody } from '../agent/body.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { runAgent } from '../agent/loop.mjs';
import { X402_TIME_LIMIT, parseX402TimeLimit } from '../agent/walletconnect-options.mjs';
import {
  ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR,
  X402_PAYMENT_REQUIRED_HEADER,
  X402_PAYMENT_SIGNATURE_HEADER,
  decodeX402Header,
  decodeX402SettlementCall,
  evmAccountFromPrivateKey,
  formatRfc3339Utc,
  parseX402PaymentPayload,
  toBytes,
  toHex,
  x402AuthorizationStateCall,
  x402SettlementCall,
} from '../engine.mjs';
import { READ_METHODS, createReadOnlyNode } from '../shop/sepolia-node.mjs';
import { SENDING_METHODS, SUBMISSION_METHODS, createSendingNode } from '../shop/sepolia-sending-node.mjs';
import {
  DEFAULT_FEE_CAP_WEI,
  GAS_MARGIN_PERCENT,
  LOOKUPS_AFTER_ERROR,
  MAX_FEE_CAP_WEI,
  MAX_SETTLEMENTS,
  MIN_WINDOW_LEFT_SECONDS,
  PUBLISHED_TEST_KEYS,
  SECRETS_FOLDER,
  checkCompanyKeyFile,
  createSettlementSubmitter,
  keyFileLocationProblem,
  parseFeeCap,
  parseMaxSettlements,
} from '../shop/settlement-submitter.mjs';
import { STATE_READ_WAIT } from '../shop/shop.mjs';
import { labelAddress } from '../stand-ins/chain.mjs';
import { HEADER_NOT_FOUND, createLaggingNode } from '../stand-ins/lagging-node.mjs';
import { createStandInSendingNode } from '../stand-ins/sending-node.mjs';
import { createStandInWalletConnectClient } from '../stand-ins/walletconnect-client.mjs';
import { STAND_IN_PAYEE, createStandInWorld, manualClock } from '../stand-ins/world.mjs';
import { CUT_BROADCAST_OPTION, CUT_OUTCOMES, sendThenCut } from '../trials/cut-broadcast.mjs';
import { cutBroadcastVerdict, runWithWalletConnect } from '../walletconnect-run.mjs';
import { authorizationHeaders, createCounter, http, startOrder } from './harness.mjs';

const { check, section, finish } = createCounter('check-agent-settlement');
const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(FOLDER, '../..');
const worlds = [];
const temporary = [];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const GWEI = 1_000_000_000n;

// The company's key for these checks: 32 random bytes made now, never written
// anywhere but a temporary file outside the repository.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-purchase-settle-'));
temporary.push(dir);
let companyKey;
let companyAddress;
for (;;) {
  companyKey = new Uint8Array(nodeRandomBytes(32));
  try {
    companyAddress = evmAccountFromPrivateKey(companyKey, 'check').address;
    break;
  } catch {
    // Not a valid key (zero, or not below the curve's order): draw again.
  }
}
const KEY_HEX = toHex(companyKey).slice(2); // 64 hex digits, lower case
const keyFile = path.join(dir, 'company-key');
function writeKeyFile(file, text, mode = 0o600) {
  fs.writeFileSync(file, text, { mode });
  fs.chmodSync(file, mode);
  return file;
}
writeKeyFile(keyFile, `0x${KEY_HEX}\n`);

/** True when `text` holds the generated key in any form: with or without 0x, in any case, or as any 64-hex run equal to it. */
function leaksKey(text) {
  const lower = String(text).toLowerCase();
  if (lower.includes(KEY_HEX)) return true;
  for (const run of lower.match(/[0-9a-f]{64,}/g) ?? []) if (run.includes(KEY_HEX)) return true;
  return false;
}

/**
 * A stand-in world whose shop settles Path 2 with the REAL submitter, which
 * talks to a stand-in node over its real connection. Answers the world with
 * `node` (the stand-in node) and `events` (the submitter's onEvent lines).
 */
async function settlingWorld({ behaviour = {}, submitter = {}, shopOptions = {}, shopTransport = null } = {}) {
  const clock = manualClock();
  const events = [];
  let node = null;
  const w = await createStandInWorld({
    clock,
    shopOptions,
    shopTransport,
    makeSubmitter: async (chain) => {
      node = createStandInSendingNode({ chain, behaviour });
      return createSettlementSubmitter({
        nodeUrl: node.url,
        keyFile,
        expectedAddress: companyAddress,
        token: chain.token,
        payee: STAND_IN_PAYEE,
        clock,
        repositoryRoot: ROOT,
        fetchImpl: node.fetchImpl,
        broadcastTimeoutMs: 200,
        // The lookups after an error answer, without their two-second pauses.
        lookupsAfterError: { attempts: LOOKUPS_AFTER_ERROR.attempts, intervalMs: 0 },
        onEvent: (text) => events.push(text),
        ...submitter,
      });
    },
  });
  worlds.push(w);
  return Object.assign(w, { node, events });
}

/** Scout buys one tennis ball by Path 2 against the world's shop. */
async function buyByPath2(w) {
  const body = createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, statusPolls: { attempts: 5, intervalMs: 0 } });
  const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'tennis-ball', path: 2 }), task: 'Buy 1 x tennis-ball by path 2.' });
  const started = run.history.find((h) => h.tool === 'start_purchase' && h.outcome.ok)?.outcome.result.order_id;
  const order = started ? w.shop.orders().find((o) => o.order_id === started) : null;
  return { run, order, completed: run.history.some((h) => h.tool === 'read_receipt' && h.outcome.ok) };
}

/** A settlement call the stand-in wallet really signed, made without the shop (the harness's authorisation). */
async function signedCall(w, nonceByte) {
  const { answer } = await startOrder(w, 'tennis-ball', 1, 2);
  const headers = await authorizationHeaders(w, answer, nonceByte);
  const payload = parseX402PaymentPayload(decodeX402Header(headers[X402_PAYMENT_SIGNATURE_HEADER], X402_PAYMENT_SIGNATURE_HEADER));
  const call = x402SettlementCall(w.chain.token, payload.payload.authorization, toBytes(payload.payload.signature));
  return { to: call.to, data: toHex(call.data), value: '0x0' };
}

/** A settlement call with a made-up signature (refused by the token; enough for the refusals before the gas estimate). */
function madeUpCall(w, changes = {}) {
  const now = w.clock();
  const authorization = {
    from: w.wallet.account,
    to: STAND_IN_PAYEE,
    value: '1000',
    validAfter: String(now - 30),
    validBefore: String(now + 300),
    nonce: '0x' + '11'.repeat(32),
    ...changes,
  };
  const call = x402SettlementCall(w.chain.token, authorization, new Uint8Array(65).fill(1));
  return { to: call.to, data: toHex(call.data), value: '0x0' };
}

/** Calls submit and answers the error it threw, or null. */
async function submitError(submitter, call) {
  try {
    await submitter.submit(call);
    return null;
  } catch (error) {
    return error;
  }
}

const REFUSED_START = 'The company did not submit the settlement: ';
const REFUSED_END = '. Nothing was signed or sent.';

try {
  // -------------------------------------------------------------------------
  section('A whole Path 2 purchase, settled by the real submitter (stand-in node, generated key)');
  {
    const w = await settlingWorld();
    const before = w.chain.balanceOf(STAND_IN_PAYEE);
    const { run, order, completed } = await buyByPath2(w);
    check('Scout completes the purchase: the authorisation is signed, handed in, settled and the receipt read', completed && run.done, run.message);
    check('the shop says the order is settled (state "receipt issued")', order?.state === 'receipt issued', JSON.stringify(order));
    check('exactly one raw transaction reached the node', w.node.raws.length === 1, String(w.node.raws.length));
    const [read] = w.node.decoded;
    const tx = read?.tx;
    // The engine's own suggestion of fees: twice the base fee plus the priority fee (rpc.ts, NodeClient.suggestFees).
    const expectedMaxFee = 2n * w.node.settings.baseFeePerGas + w.node.settings.priorityFeePerGas;
    const expectedGasLimit = (w.node.settings.gasEstimate * (100n + GAS_MARGIN_PERCENT) + 99n) / 100n;
    check(
      'read back (stand-ins/raw-transaction.mjs, confirmed by the engine\'s serializeSignedEip1559 and recoverEip1559Signer): an EIP-1559 transaction for chain 11155111',
      tx?.chainId === 11155111n,
      String(tx?.chainId),
    );
    check('  signed by the company\'s account (the address derived from the generated key)', read?.sender === companyAddress, `${read?.sender} ${companyAddress}`);
    check('  nonce: the node\'s pending transaction count for the company\'s account', tx?.nonce === w.node.settings.startNonce, String(tx?.nonce));
    check('  to: the run\'s token; value: 0; no access list', tx?.to === w.chain.token && tx?.value === 0n && read.accessList.length === 0);
    check(
      `  gas limit: the node's estimate ${w.node.settings.gasEstimate} plus ${GAS_MARGIN_PERCENT}%, rounded up (${expectedGasLimit})`,
      tx?.gasLimit === expectedGasLimit && expectedGasLimit === 112_500n,
      String(tx?.gasLimit),
    );
    check(
      '  fees as the app\'s send path sets them: priority fee from the node, maximum fee twice the base fee plus the priority fee',
      tx?.maxPriorityFeePerGas === w.node.settings.priorityFeePerGas && tx?.maxFeePerGas === expectedMaxFee,
      `${tx?.maxPriorityFeePerGas} ${tx?.maxFeePerGas}`,
    );
    const contents = tx ? decodeX402SettlementCall(tx.data) : null;
    const again = contents ? x402SettlementCall(w.chain.token, contents.authorization, contents.signature) : null;
    check(
      '  data: the engine\'s settlement call (transferWithAuthorization with bytes signature), byte for byte',
      !!again && toHex(again.data) === toHex(tx.data) && toHex(tx.data.slice(0, 4)) === ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR,
    );
    check(
      '  the authorisation inside: from the wallet\'s account to the payee, for the order\'s amount',
      contents?.authorization.from === w.wallet.account && contents?.authorization.to === STAND_IN_PAYEE && contents?.authorization.value === order?.amount,
      JSON.stringify(contents?.authorization),
    );
    check('  the worst-case fee was within the default cap of 0.002 test ETH', expectedGasLimit * expectedMaxFee <= DEFAULT_FEE_CAP_WEI);
    check('the transaction the shop waited for is the one signed (its hash, computed from the signed bytes)', order?.transaction === read?.hash, `${order?.transaction} ${read?.hash}`);
    check('the shop\'s receipt check passed against the stand-in chain, and the payee received the amount', w.chain.balanceOf(STAND_IN_PAYEE) - before === BigInt(order?.amount ?? -1));
    const estimate = w.node.requests.find((r) => r.method === 'eth_estimateGas');
    check(
      'the gas estimate was asked for this exact call, from the company\'s account',
      same(estimate?.params, [{ from: companyAddress, to: w.chain.token, value: '0x0', data: toHex(tx.data) }]),
      JSON.stringify(estimate?.params),
    );
    check(
      'the node was asked, in order: the chain and the balance when the submitter was made; then the chain, the estimate, the base fee, the priority fee, the pending nonce, the balance and one broadcast',
      same(w.node.methods, [
        'eth_chainId',
        'eth_getBalance',
        'eth_chainId',
        'eth_estimateGas',
        'eth_getBlockByNumber',
        'eth_maxPriorityFeePerGas',
        'eth_getTransactionCount',
        'eth_getBalance',
        'eth_sendRawTransaction',
      ]),
      w.node.methods.join(', '),
    );
    check('every method sent is on the connection\'s list', w.node.methods.every((m) => SENDING_METHODS.includes(m)));
    check('the submitter told what it signed, with the hash and the fee limits', w.events.some((e) => e.startsWith(`Signed settlement transaction ${read?.hash} from ${companyAddress}: nonce 7, gas limit 112500`)), w.events.join('\n'));
    check('the submitter\'s record: one transaction, accepted by the node', same(w.submitter.transactions.map((t) => t.outcome), ['accepted by the node']) && w.submitter.submissions === 1);
    const everything = [run.message, ...w.events, ...w.shop.orders().flatMap((o) => o.history.map((h) => h.text)), JSON.stringify(w.node.requests.filter((r) => r.method !== 'eth_sendRawTransaction'))].join('\n');
    check('the key appears nowhere in what the run told or asked (the raw transaction aside, which holds only a signature)', !leaksKey(everything) && !leaksKey(w.node.raws.join('')));
  }

  // -------------------------------------------------------------------------
  section('Refusals before anything is signed or sent');
  {
    const w = await settlingWorld();
    const sub = w.submitter;
    const cases = [
      ['a call to another address', { ...madeUpCall(w), to: labelAddress('another contract') }, /^the call is not to the token 0x[0-9a-fA-F]{40} this run was given$/],
      ['a call that sends a value', { ...madeUpCall(w), value: '0x1' }, /^the call sends a value; a settlement sends none$/],
      ['a call without data', { ...madeUpCall(w), data: '0x' }, /^the call has no data in 0x-hex$/],
      ['a call to another function', { ...madeUpCall(w), data: '0xa9059cbb' + '00'.repeat(64) }, /^The call is not transferWithAuthorization\(address,address,uint256,uint256,uint256,bytes32,bytes\)$/],
      ['a call with one byte too many', { ...madeUpCall(w), data: madeUpCall(w).data + '00' }, /not in the exact layout/],
      ['an authorisation that pays someone else', madeUpCall(w, { to: labelAddress('someone else') }), /^the authorisation pays 0x[0-9a-fA-F]{40}, not the company's payee /],
      ['an authorisation not valid yet', madeUpCall(w, { validAfter: String(w.clock() + 10) }), /^the authorisation is not valid yet$/],
      [
        `an authorisation with less than ${MIN_WINDOW_LEFT_SECONDS} seconds left`,
        madeUpCall(w, { validBefore: String(w.clock() + MIN_WINDOW_LEFT_SECONDS - 1) }),
        /less than 60 seconds from now\. A transaction included after that would fail at the token and still cost its fee$/,
      ],
      ['a call the token would refuse (its gas estimate fails)', madeUpCall(w), /^the node's gas estimate for the settlement failed \(RPC error 3: execution reverted: invalid signature \(eth_estimateGas\)\)$/],
    ];
    for (const [what, call, expected] of cases) {
      const error = await submitError(sub, call);
      const message = String(error?.message ?? '');
      const reason = message.startsWith(REFUSED_START) && message.endsWith(REFUSED_END) ? message.slice(REFUSED_START.length, -REFUSED_END.length) : null;
      check(`${what}: refused with a sentence, outcome "refused"`, error?.settlementOutcome === 'refused' && reason !== null && expected.test(reason), message);
    }
    check('  none of them was signed or sent: no raw transaction, no record, no submission counted', w.node.raws.length === 0 && sub.transactions.length === 0 && sub.submissions === 0);

    w.node.settings.chainIdHex = '0x1';
    const estimatesBefore = w.node.methods.filter((m) => m === 'eth_estimateGas').length;
    const wrongChain = await submitError(sub, await signedCall(w, 21));
    check(
      'a node that now serves another chain: refused before the estimate, nothing signed or sent',
      wrongChain?.message === `${REFUSED_START}the node now serves chain 1, not Ethereum Sepolia (11155111)${REFUSED_END}` &&
        w.node.methods.filter((m) => m === 'eth_estimateGas').length === estimatesBefore &&
        w.node.raws.length === 0,
      wrongChain?.message,
    );
    w.node.settings.chainIdHex = '0xaa36a7';

    // The fee cap: 112,500 gas at (2 x base fee + 0.1 gwei).
    w.node.settings.baseFeePerGas = 20n * GWEI;
    const high = await submitError(sub, await signedCall(w, 22));
    check(
      'a worst-case fee above the cap: refused, with the fee, the gas limit, the fee per gas and the cap',
      high?.message ===
        `${REFUSED_START}its worst-case fee is 0.00451125 test ETH (a gas limit of 112500 at most 40100000000 wei per gas), above the cap of 0.002 test ETH${REFUSED_END}`,
      high?.message,
    );
    check('  nothing was signed or sent', w.node.raws.length === 0 && sub.transactions.length === 0);

    w.node.settings.baseFeePerGas = 1n * GWEI;
    w.node.settings.balanceWei = 10n ** 14n;
    const poor = await submitError(sub, await signedCall(w, 23));
    check(
      'a company account that cannot pay the worst-case fee: refused, with its balance',
      poor?.message === `${REFUSED_START}the company's account ${companyAddress} holds 0.0001 test ETH, less than the worst-case fee of 0.00023625 test ETH${REFUSED_END}`,
      poor?.message,
    );
    check('  nothing was signed or sent', w.node.raws.length === 0 && sub.transactions.length === 0);
  }
  {
    // The cap at its bound: a worst-case fee exactly at the cap passes, one wei above is refused.
    const worst = 112_500n * 2_100_000_000n;
    const at = await settlingWorld({ submitter: { feeCapWei: worst } });
    const passed = await submitError(at.submitter, await signedCall(at, 31));
    check('a worst-case fee exactly at the cap is accepted and sent', passed === null && at.node.raws.length === 1, passed?.message);
    const below = await settlingWorld({ submitter: { feeCapWei: worst - 1n } });
    const refusedAbove = await submitError(below.submitter, await signedCall(below, 32));
    check('  one wei more than the cap is refused, nothing sent', refusedAbove?.settlementOutcome === 'refused' && /above the cap/.test(refusedAbove.message) && below.node.raws.length === 0);
    check('the cap option: 0.002 by default, at most 0.01 test ETH', DEFAULT_FEE_CAP_WEI === 2n * 10n ** 15n && MAX_FEE_CAP_WEI === 10n ** 16n);
    check(
      '  --fee-cap reads 0.01 and refuses 0.010000000000000001, 0, -1, 1e-3 and words',
      parseFeeCap('0.01').ok &&
        parseFeeCap('0.01').wei === MAX_FEE_CAP_WEI &&
        parseFeeCap('0.0005').wei === 5n * 10n ** 14n &&
        !parseFeeCap('0.010000000000000001').ok &&
        /at most 0\.01 test ETH/.test(parseFeeCap('0.010000000000000001').reason) &&
        !parseFeeCap('0').ok &&
        !parseFeeCap('-1').ok &&
        !parseFeeCap('1e-3').ok &&
        !parseFeeCap('lots').ok,
    );
    let thrown = null;
    try {
      await createSettlementSubmitter({ nodeUrl: 'https://x.invalid/', keyFile, expectedAddress: companyAddress, token: labelAddress('t'), payee: STAND_IN_PAYEE, feeCapWei: MAX_FEE_CAP_WEI + 1n });
    } catch (error) {
      thrown = error;
    }
    check('  a submitter made with a cap above the bound is refused before the key file is read or any node is asked', /The fee cap must be more than 0 and at most 0\.01 test ETH\./.test(thrown?.message ?? ''));
  }
  {
    // The number of submissions.
    check('at most 2 settlements in a run, by default and as the bound; --max-settlements reads 1 and 2 only', MAX_SETTLEMENTS === 2 && parseMaxSettlements('1').count === 1 && parseMaxSettlements('2').count === 2 && !parseMaxSettlements('3').ok && !parseMaxSettlements('0').ok && !parseMaxSettlements('1.5').ok);
    const one = await settlingWorld({ submitter: { maxSubmissions: 1 } });
    const first = await submitError(one.submitter, await signedCall(one, 41));
    const second = await submitError(one.submitter, await signedCall(one, 42));
    check(
      'with --max-settlements 1, the second settlement is refused with a sentence and nothing more is sent',
      first === null && second?.message === `${REFUSED_START}this run has already submitted 1 settlement(s), the most it may (1)${REFUSED_END}` && one.node.raws.length === 1,
      second?.message,
    );
    const two = await settlingWorld();
    await submitError(two.submitter, await signedCall(two, 43));
    await submitError(two.submitter, await signedCall(two, 44));
    const third = await submitError(two.submitter, await signedCall(two, 45));
    check('by default the third is refused, after two were sent', /already submitted 2 settlement\(s\), the most it may \(2\)/.test(third?.message) && two.node.raws.length === 2, third?.message);
    const decodedNonces = two.node.decoded.map((d) => d.tx.nonce);
    check('  the two transactions used consecutive nonces from the pending count', same(decodedNonces.map(String), ['7', '8']), decodedNonces.join(', '));

    // One at a time: a second submit while the first is under way, and a
    // second while the first is not included yet.
    const busy = await settlingWorld();
    const callA = await signedCall(busy, 51);
    const callB = await signedCall(busy, 52);
    const running = submitError(busy.submitter, callA);
    const atOnce = await submitError(busy.submitter, callB);
    await running;
    check('a second settlement while the first is being submitted is refused (one transaction at a time)', /another settlement is being submitted/.test(atOnce?.message) && busy.node.raws.length === 1, atOnce?.message);
    const waiting = await settlingWorld({ behaviour: { include: () => {} } });
    await submitError(waiting.submitter, await signedCall(waiting, 53));
    const behind = await submitError(waiting.submitter, await signedCall(waiting, 54));
    check(
      'a second settlement while the first is not included yet is refused, nothing more sent',
      /the company's previous settlement transaction 0x[0-9a-f]{64} is not included yet/.test(behind?.message) && waiting.node.raws.length === 1,
      behind?.message,
    );
  }

  // -------------------------------------------------------------------------
  section('The broadcast: sent once, whatever its outcome');
  {
    for (const [mode, clause, included] of [
      ['answer lost, not received', 'gave no usable answer to eth_sendRawTransaction (the connection failed)', false],
      ['no answer', 'gave no usable answer to eth_sendRawTransaction (no answer within 0 seconds)', false],
      ['server error', 'answered eth_sendRawTransaction with HTTP 502, a server error after which the transaction may still have been passed on', false],
      ['answer lost, included', 'gave no usable answer to eth_sendRawTransaction (the connection failed)', true],
    ]) {
      const w = await settlingWorld({ behaviour: { broadcast: mode } });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        `"${mode}": the outcome is unknown; the shop is told the hash and looks for it`,
        w.node.raws.length === 1 && order?.transaction === hash && w.submitter.transactions[0]?.outcome === 'unknown' &&
          order.history.some((h) => h.text.includes(`The company's settlement transaction ${hash} was signed and its one broadcast was attempted, but the node at sepolia.node.stand-in.invalid ${clause}, so whether the network received it is unknown.`)),
        JSON.stringify(order?.history.map((h) => h.text)),
      );
      if (included) {
        check('  the transaction had in fact been included: the shop found it by its hash and the purchase completed', completed && order.state === 'receipt issued');
      } else {
        check(
          '  it was not found: the order stays open ("settling") with a sentence that nothing will be sent again',
          !completed && order?.state === 'settling' && w.shop.orders().length === 1,
          `${order?.state}`,
        );
        await sleep(250);
        await http(`${w.url}/orders/${order.order_id}`);
        const later = await submitError(w.submitter, await signedCall(w, 61));
        check(
          '  after waiting, still exactly one raw transaction; a further settlement in this run is refused without signing',
          w.node.raws.length === 1 && later?.settlementOutcome === 'refused' && /the outcome of the earlier settlement transaction 0x[0-9a-f]{64} is unknown, so this run signs and sends nothing more/.test(later.message) && w.submitter.transactions.length === 1,
          later?.message,
        );
      }
      check('  the node\'s address and its key part appear in none of it', !JSON.stringify(order).includes('StandInKey') && !JSON.stringify(order).includes('/v3/'));
    }
    {
      const w = await settlingWorld({ behaviour: { broadcast: 'wrong hash' } });
      const { order, completed } = await buyByPath2(w);
      check(
        'an answer with another hash: the outcome is treated as unknown, and the shop looks for the hash it computed (found: completed)',
        w.node.raws.length === 1 && w.submitter.transactions[0]?.outcome === 'unknown' && completed && order?.transaction === w.node.decoded[0].hash,
      );
    }
    {
      const w = await settlingWorld({ behaviour: { broadcast: 'rpc error' } });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        'an error answer by the node (a JSON-RPC error, "nonce too low") and "not known" to every question by its hash: not taken as a refusal; the outcome is unknown, the order stays open ("settling") and the transaction is not sent again',
        !completed &&
          order?.state === 'settling' &&
          order.transaction === hash &&
          w.submitter.transactions[0]?.outcome === 'unknown' &&
          w.node.raws.length === 1,
        `${order?.state} ${order?.reason}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  section('An error answer to the broadcast is never taken as "not sent": the node is asked for the transaction by its hash, and the outcome is unknown whatever it answers');
  {
    check(
      'by default the node is asked at most 3 times, 2 seconds apart',
      LOOKUPS_AFTER_ERROR.attempts === 3 && LOOKUPS_AFTER_ERROR.intervalMs === 2000,
      JSON.stringify(LOOKUPS_AFTER_ERROR),
    );
    {
      // The submitter's code, its comments removed: no path gives the outcome "rejected" any more.
      const code = fs
        .readFileSync(path.join(FOLDER, 'shop', 'settlement-submitter.mjs'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      check(
        'the submitter\'s code has no outcome "rejected": the outcomes it can give are "refused", "not sent" and "unknown" (and a hash accepted by the node)',
        !/rejected/.test(code) && /outcome: 'refused'/.test(code) && /outcome: 'not sent'/.test(code) && /outcome: 'unknown'/.test(code),
      );
    }
    const HOST = 'sepolia.node.stand-in.invalid';
    /** What every case below must show: one broadcast, never a second, and lookups only by the computed hash. */
    const sentOnce = (w) => {
      const hash = w.node.decoded[0]?.hash;
      const lookups = w.node.requests.filter((r) => r.method === 'eth_getTransactionByHash');
      return (
        w.node.raws.length === 1 &&
        w.node.methods.filter((m) => m === 'eth_sendRawTransaction').length === 1 &&
        w.submitter.transactions.length === 1 &&
        lookups.length >= 1 &&
        lookups.every((r) => same(r.params, [hash])) &&
        // Nothing but reads after the broadcast.
        w.node.methods.slice(w.node.methods.indexOf('eth_sendRawTransaction') + 1).every((m) => m === 'eth_getTransactionByHash')
      );
    };
    const unknownStart = (hash, said) => `The node at ${HOST} answered the company's settlement transaction ${hash} with an error (${said}), but `;
    const unknownEnd = ', so whether the network received it is unknown. The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.';
    const STAND_IN_ERROR = 'RPC error -32000: the stand-in answers this broadcast with an error (eth_sendRawTransaction)';

    // The node does not know it: still "unknown" (phase 33, slice p33-21b; it was "rejected" before).
    /** The sentence after an error answer and "not known" to every lookup, with the window's end read from the signed transaction itself. */
    const notKnownSentence = (w, hash, said) => {
      const { authorization } = decodeX402SettlementCall(w.node.decoded[0].tx.data);
      return (
        `The node at ${HOST} answered the company's settlement transaction ${hash} with an error (${said}), and, asked for it by its hash 3 times, it said each time that it does not know it. ` +
        'That is not taken as proof that the transaction will not be included (another server behind the same address may have passed it on), ' +
        `so whether the network received it is unknown until the authorisation's window closes at ${formatRfc3339Utc(Number(authorization.validBefore))}: ` +
        'after that the token refuses the authorisation, and the transaction can no longer pay. ' +
        'The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.'
      );
    };
    for (const [mode, said, nonceByte] of [
      ['rpc error', 'RPC error -32000: nonce too low (eth_sendRawTransaction)', 64],
      ['client error', `The node at ${HOST} answered eth_sendRawTransaction with HTTP 400`, 65],
    ]) {
      const w = await settlingWorld({ behaviour: { broadcast: mode } });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      const facts = order ? w.shop.settlementOf(order.order_id) : null;
      check(
        `"${mode}", and asked 3 times by its hash the node says each time that it does not know it: "unknown", never "rejected"; the order stays open ("settling") and the shop looks for the hash`,
        !completed &&
          order?.state === 'settling' &&
          order.transaction === hash &&
          w.submitter.transactions[0]?.outcome === 'unknown' &&
          w.node.lookups === 3 &&
          order.history.some((h) => h.text === notKnownSentence(w, hash, said)),
        `${order?.state} ${JSON.stringify(order?.history.map((h) => h.text))}`,
      );
      check(
        "  the sentence names the end of the authorisation's window, the same moment the shop read from the settlement it verified",
        facts?.validBefore !== null && order?.history.some((h) => h.text.includes(`unknown until the authorisation's window closes at ${formatRfc3339Utc(facts.validBefore)}:`)),
        JSON.stringify(facts),
      );
      check('  one broadcast, never a second; after it only the three lookups', sentOnce(w), w.node.methods.join(', '));
      check(
        '  the submitter said what it was doing before it asked, and that an error answer is not taken as "not sent"',
        w.events.some((e) => e === `The node at ${HOST} answered the broadcast of ${hash} with an error (${said}); asking it for the transaction by its hash. Whatever it answers, an error answer is not taken as "not sent", and nothing is sent again.`),
        w.events.join('\n'),
      );
      const later = await submitError(w.submitter, await signedCall(w, nonceByte));
      check(
        '  every later settlement in the run is refused without signing, as after a lost answer',
        later?.settlementOutcome === 'refused' && /the outcome of the earlier settlement transaction 0x[0-9a-f]{64} is unknown, so this run signs and sends nothing more/.test(later.message) && w.node.raws.length === 1 && w.submitter.transactions.length === 1,
        later?.message,
      );
    }
    {
      // A node that answers "not known" to every lookup, and includes the transaction only after the shop's own wait.
      let includeNow = null;
      const w = await settlingWorld({
        behaviour: {
          broadcast: 'rpc error, included',
          lookupNullFirst: Number.POSITIVE_INFINITY,
          include: (chain, { sender, call, hash }) => {
            includeNow = () => chain.sendTransaction(sender, call, { hash });
          },
        },
      });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        'an error answer, "not known" to all 3 lookups, and nothing included while the shop waits: the order stays open ("settling"), the outcome is unknown',
        !completed && order?.state === 'settling' && order.transaction === hash && w.submitter.transactions[0]?.outcome === 'unknown' && w.node.lookups === 3 && typeof includeNow === 'function',
        `${order?.state} ${order?.reason}`,
      );
      includeNow?.();
      const seen = await http(`${w.url}/orders/${order?.order_id}`);
      const after = w.shop.orders().find((o) => o.order_id === order?.order_id);
      check(
        '  the node then includes it (inside the window): the shop finds it by its hash at the next look, and the order is paid',
        after?.state === 'paid' && seen.status === 200 && w.node.raws.length === 1 && sentOnce(w),
        `${after?.state} ${seen.status}`,
      );
    }
    {
      // An unexpected failure while asking (here the pause between lookups throws) is still an unknown outcome, never a refusal.
      const w = await settlingWorld({
        behaviour: { broadcast: 'rpc error' },
        submitter: {
          lookupsAfterError: {
            attempts: 3,
            intervalMs: 0,
            sleep: async () => {
              throw new Error('the pause failed');
            },
          },
        },
      });
      const { order } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        'an error answer, and the asking itself ends unexpectedly: "unknown", the order stays open ("settling") and the shop looks for the hash; nothing is sent again',
        order?.state === 'settling' &&
          order.transaction === hash &&
          w.submitter.transactions[0]?.outcome === 'unknown' &&
          order.history.some((h) => h.text === `${unknownStart(hash, 'RPC error -32000: nonce too low (eth_sendRawTransaction)')}asking it for the transaction by its hash ended unexpectedly${unknownEnd}`) &&
          w.node.raws.length === 1,
        `${order?.state} ${JSON.stringify(order?.history.map((h) => h.text))}`,
      );
    }

    // The node knows it: "unknown", and the shop follows it by its hash.
    {
      const w = await settlingWorld({ behaviour: { broadcast: 'rpc error, included' } });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        'an error answer, but the node has the transaction (here already included): "unknown" after one lookup; the shop found it by its hash and the purchase completed',
        completed &&
          order?.state === 'receipt issued' &&
          order.transaction === hash &&
          w.submitter.transactions[0]?.outcome === 'unknown' &&
          w.node.lookups === 1 &&
          order.history.some((h) => h.text === `${unknownStart(hash, STAND_IN_ERROR)}then reported that it has the transaction${unknownEnd}`),
        JSON.stringify(order?.history.map((h) => h.text)),
      );
      check('  one broadcast, never a second', sentOnce(w), w.node.methods.join(', '));
      const later = await submitError(w.submitter, await signedCall(w, 62));
      check(
        '  and every later settlement in the run is refused without signing, as after a lost answer',
        later?.settlementOutcome === 'refused' && /the outcome of the earlier settlement transaction 0x[0-9a-f]{64} is unknown, so this run signs and sends nothing more/.test(later.message) && w.node.raws.length === 1,
        later?.message,
      );
    }
    {
      const w = await settlingWorld({ behaviour: { broadcast: 'rpc error, received' } });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        'an error answer, but the node has the transaction, not yet included: "unknown"; the shop does not find a receipt while it waits and the order stays open ("settling")',
        !completed &&
          order?.state === 'settling' &&
          order.transaction === hash &&
          w.submitter.transactions[0]?.outcome === 'unknown' &&
          order.history.some((h) => h.text === `${unknownStart(hash, STAND_IN_ERROR)}then reported that it has the transaction${unknownEnd}`),
        `${order?.state} ${JSON.stringify(order?.history.map((h) => h.text))}`,
      );
      check('  one broadcast, never a second', sentOnce(w), w.node.methods.join(', '));
    }
    {
      const w = await settlingWorld({ behaviour: { broadcast: 'rpc error, included', lookupNullFirst: 2 } });
      const { completed } = await buyByPath2(w);
      check(
        'a node that reports the transaction only at the third lookup (a load balancer whose servers have not all seen it): "unknown", and the purchase completed',
        completed && w.submitter.transactions[0]?.outcome === 'unknown' && w.node.lookups === 3 && sentOnce(w),
        w.node.methods.join(', '),
      );
    }
    {
      const w = await settlingWorld({ behaviour: { broadcast: 'rpc error, included', lookupNullFirst: 3 } });
      const { order } = await buyByPath2(w);
      check(
        'the limit of phase 31 is gone: a node that answers with an error and does not report the transaction in any of the 3 lookups, although it was included, gives "unknown", and the shop finds it by its hash and the order is paid',
        order?.state === 'receipt issued' && w.submitter.transactions[0]?.outcome === 'unknown' && w.node.lookups === 3 && sentOnce(w),
        `${order?.state} ${order?.reason}`,
      );
    }

    // The lookup itself fails: "unknown", as before.
    for (const [lookup, failed, extra] of [
      ['rpc error', `asking it for the transaction by its hash failed (RPC error -32603: the stand-in cannot look this up (eth_getTransactionByHash))`, {}],
      ['no answer', `asking it for the transaction by its hash failed (The node at ${HOST} did not answer eth_getTransactionByHash (no answer within 0 seconds))`, { nodeTimeoutMs: 200 }],
      ['connection fails', `asking it for the transaction by its hash failed (The node at ${HOST} did not answer eth_getTransactionByHash (the connection failed))`, {}],
      ['unreadable', 'its answer to the question for the transaction by its hash could not be read', {}],
    ]) {
      const w = await settlingWorld({ behaviour: { broadcast: 'rpc error', lookup }, submitter: extra });
      const started = Date.now();
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      check(
        `an error answer, and the lookup ${lookup === 'unreadable' ? 'answers something that is not a transaction' : lookup === 'no answer' ? 'times out' : `fails (${lookup})`}: "unknown", never "rejected"; the order stays open and the shop looks for the hash`,
        !completed &&
          order?.state === 'settling' &&
          order.transaction === hash &&
          w.submitter.transactions[0]?.outcome === 'unknown' &&
          w.node.lookups === 1 &&
          order.history.some((h) => h.text === `${unknownStart(hash, 'RPC error -32000: nonce too low (eth_sendRawTransaction)')}${failed}${unknownEnd}`),
        `${order?.state} ${JSON.stringify(order?.history.map((h) => h.text))}`,
      );
      check('  one broadcast, never a second; the node\'s address appears nowhere', sentOnce(w) && !JSON.stringify(order).includes('StandInKey') && !JSON.stringify(order).includes('/v3/'), w.node.methods.join(', '));
      if (lookup === 'no answer') check('  the lookup ended at its time limit', Date.now() - started < 10_000);
      const later = await submitError(w.submitter, await signedCall(w, 63));
      check('  a later settlement in the run is refused without signing', later?.settlementOutcome === 'refused' && w.node.raws.length === 1, later?.message);
    }

    // The pause between lookups is the one configured.
    {
      const pauses = [];
      const w = await settlingWorld({
        behaviour: { broadcast: 'rpc error' },
        submitter: { lookupsAfterError: { attempts: 3, intervalMs: 2000, sleep: async (ms) => pauses.push(ms) } },
      });
      await buyByPath2(w);
      check('the node is asked again only after the configured pause: two pauses of 2,000 ms between three lookups', same(pauses, [2000, 2000]) && w.node.lookups === 3, JSON.stringify(pauses));
    }
  }

  // -------------------------------------------------------------------------
  section('What the shop believes: the chain only');
  {
    const failed = await settlingWorld({ behaviour: { include: (chain, { sender, call, hash }) => chain.mine({ from: sender, to: call.to, status: false, logs: [], hash }) } });
    const r = await buyByPath2(failed);
    check(
      'included but failed (status 0): the order is refused, "reverted; no payment was taken", nothing more sent',
      !r.completed && r.order?.state === 'refused' && r.order.reason.endsWith('reverted; no payment was taken.') && failed.node.raws.length === 1,
      r.order?.reason,
    );

    /** A receipt the token did not write: success, with `logs` and `from` as given, the nonce marked used unless told not to. */
    const oddReceipt = (shape) => (chain, { sender, call, hash }) => {
      const { authorization } = decodeX402SettlementCall(toBytes(call.data));
      const move = { from: authorization.from, to: authorization.to, value: BigInt(authorization.value) };
      const logs = shape.logs ? shape.logs(chain, move) : [chain.transferLog(move)];
      if (shape.markUsed !== false) chain.usedNonces.add(`${authorization.from}:${authorization.nonce}`.toLowerCase());
      chain.mine({ from: shape.from ?? sender, to: shape.to ?? call.to, status: true, logs, hash });
    };
    for (const [what, shape, reason] of [
      ['no Transfer at all', { logs: () => [] }, 'holds no Transfer of exactly the amount, of the token, from the payer to the payee.'],
      ['a Transfer of another amount', { logs: (chain, m) => [chain.transferLog({ ...m, value: m.value + 1n })] }, 'holds no Transfer of exactly the amount'],
      ['a Transfer from another payer', { logs: (chain, m) => [chain.transferLog({ ...m, from: labelAddress('another payer') })] }, 'holds no Transfer of exactly the amount'],
      ['a Transfer to another payee', { logs: (chain, m) => [chain.transferLog({ ...m, to: labelAddress('another payee') })] }, 'holds no Transfer of exactly the amount'],
      ['a Transfer written by another contract', { logs: (chain, m) => [{ ...chain.transferLog(m), address: labelAddress('another token') }] }, 'holds no Transfer of exactly the amount'],
      ['the right Transfer, but the token does not report the authorisation as used', { markUsed: false }, 'The token does not report the authorization as used'],
      ['the right Transfer, from another sender', { from: labelAddress('another sender') }, "was not sent by the merchant's submitter."],
      ['the right Transfer, in a transaction to another contract', { to: labelAddress('another contract') }, 'did not call the token.'],
    ]) {
      const w = await settlingWorld({ behaviour: { include: oddReceipt(shape) } });
      const { order, completed } = await buyByPath2(w);
      check(
        `a receipt with ${what}: the order is refused with the receipt check's sentence`,
        !completed && order?.state === 'refused' && order.reason.startsWith(`The settlement transaction ${order.transaction} did not pay`) && order.reason.includes(reason) && w.node.raws.length === 1,
        order?.reason,
      );
    }
    const good = await settlingWorld({ behaviour: { include: oddReceipt({}) } });
    const g = await buyByPath2(good);
    check('  (the same stand-in receipt with nothing changed passes, so each refusal above is the change alone)', g.completed && g.order?.state === 'receipt issued');
  }


  // -------------------------------------------------------------------------
  section("The token's state that decides a settlement is read as of the receipt's block (slice p33-22c), never at 'latest'");
  {
    check(
      "the shop's bound: 16 attempts, 2 seconds apart (about 30 seconds, the app's readAtInclusionBlock bound)",
      STATE_READ_WAIT.attempts === 16 && STATE_READ_WAIT.intervalMs === 2000 && Object.isFrozen(STATE_READ_WAIT),
      JSON.stringify(STATE_READ_WAIT),
    );

    /** A settling world whose shop reads through a lagging node, and whose state-read pauses are counted, not waited. */
    const laggingWorld = async (lagging, { behaviour = {} } = {}) => {
      const pauses = [];
      const w = await settlingWorld({
        behaviour,
        shopTransport: lagging.make,
        shopOptions: { stateReadWait: { ...STATE_READ_WAIT, sleep: async (ms) => void pauses.push(ms) } },
      });
      return Object.assign(w, { pauses, lagging });
    };
    const blockOf = (w, order) => {
      const found = order?.transaction ? w.chain.receipts.get(order.transaction) : undefined;
      return found ? BigInt(found.blockNumber) : null;
    };
    const tagOf = (n) => '0x' + n.toString(16);
    /** The authorizationState reads made after the settlement was included, with their block tags. */
    const readsAfter = (w) => w.lagging.record.stateReads.filter((r) => r.afterSettlement).map((r) => r.tag);
    const refusedNever = (order) => Array.isArray(order?.history) && order.history.length > 0 && !order.history.some((h) => h.text.startsWith('Refused:'));

    // (1) The case of pass p33-22b: 'latest' one block behind the receipt's block, the receipt's block served.
    {
      const lagging = createLaggingNode({ latestLag: 1 });
      const w = await laggingWorld(lagging);
      const { order, completed } = await buyByPath2(w);
      const n = blockOf(w, order);
      check(
        "'latest' one block behind the block that included the settlement (pass p33-22b): Scout completes, the order is paid with its receipt",
        completed && order?.state === 'receipt issued' && n !== null && refusedNever(order),
        JSON.stringify({ state: order?.state, reason: order?.reason }),
      );
      check(
        '  every authorizationState read after the settlement was made at exactly the receipt\'s block number, none at \'latest\' and none at the block before',
        n !== null && readsAfter(w).length === 1 && readsAfter(w).every((tag) => tag === tagOf(n)) && !readsAfter(w).includes('latest') && !readsAfter(w).includes(tagOf(n - 1n)),
        JSON.stringify(readsAfter(w)),
      );
      // The token's authorizationState call for the authorisation the company signed into its transaction.
      const signed = w.node.decoded[0]?.tx ? decodeX402SettlementCall(w.node.decoded[0].tx.data).authorization : null;
      const stateCall = signed ? { to: w.chain.token, data: toHex(x402AuthorizationStateCall(w.chain.token, signed.from, signed.nonce).data) } : null;
      const latestSays = stateCall ? BigInt(await lagging.make(w.chain)('eth_call', [stateCall, 'latest'])) : null;
      const blockSays = stateCall ? BigInt(await lagging.make(w.chain)('eth_call', [stateCall, tagOf(n)])) : null;
      check(
        "  (the stand-in node is the case: asked at 'latest' it still says the authorisation is unused, asked at the receipt's block it says used)",
        latestSays === 0n && blockSays === 1n,
        `${latestSays} ${blockSays}`,
      );
      check('  no pause was needed: the read was made at the first attempt', w.pauses.length === 0, JSON.stringify(w.pauses));
    }

    // (2a) The node cannot serve the receipt's block for its first three reads ("header not found"), then can.
    {
      const lagging = createLaggingNode({ cannotServe: (r) => r.refusedReads < 3 });
      const w = await laggingWorld(lagging);
      const { order, completed } = await buyByPath2(w);
      const n = blockOf(w, order);
      check(
        'a node that answers "header not found" for the receipt\'s block three times, then serves it: the order is paid with its receipt, never refused',
        completed && order?.state === 'receipt issued' && refusedNever(order),
        JSON.stringify({ state: order?.state, reason: order?.reason }),
      );
      check(
        '  four reads, all at exactly the receipt\'s block, with a pause of 2 seconds before each of the last three',
        n !== null && readsAfter(w).length === 4 && readsAfter(w).every((tag) => tag === tagOf(n)) && same(w.pauses, [2000, 2000, 2000]),
        `${JSON.stringify(readsAfter(w))} ${JSON.stringify(w.pauses)}`,
      );
    }

    // (2b) The node reports its newest block as the one before the receipt's twice, then catches up.
    {
      const lagging = createLaggingNode({ headBehind: (r) => r.headQuestions <= 2 });
      const w = await laggingWorld(lagging);
      const { order, completed } = await buyByPath2(w);
      const n = blockOf(w, order);
      check(
        "a node whose newest block is still the one before the receipt's for two questions, then catches up: paid with its receipt, never refused",
        completed && order?.state === 'receipt issued' && refusedNever(order),
        JSON.stringify({ state: order?.state, reason: order?.reason }),
      );
      check(
        '  no state read was made while the node reported an older block: one read, at the receipt\'s block, after three questions for the newest block and two pauses',
        n !== null && same(readsAfter(w), [tagOf(n)]) && lagging.record.headQuestions === 3 && same(w.pauses, [2000, 2000]),
        `${JSON.stringify(readsAfter(w))} ${lagging.record.headQuestions} ${JSON.stringify(w.pauses)}`,
      );
    }

    // (3) The node never serves the receipt's block within the bound; then it does.
    {
      let serving = false;
      const lagging = createLaggingNode({ cannotServe: () => !serving });
      const w = await laggingWorld(lagging);
      const { order, completed, run } = await buyByPath2(w);
      const n = blockOf(w, order);
      const facts = order ? w.shop.settlementOf(order.order_id) : null;
      const sentence =
        `The settlement transaction ${order?.transaction} was included in block ${n}, and its receipt shows the token's Transfer of exactly ${order?.amount_text} from the buyer to the company, ` +
        `but the shop could not read the token's state of the authorisation as of that block (it tried for about 30 seconds; the last reason: ${HEADER_NOT_FOUND}). ` +
        'Whether the order is paid is not established yet: it is neither paid nor refused, it stays open, and the shop reads again each time the order is looked at. Nothing will be sent again.';
      check(
        'a node that cannot serve the receipt\'s block within the bound: the order is NOT refused; it stays "settling" (the unknown-outcome state), Scout does not complete',
        !completed && order?.state === 'settling' && refusedNever(order) && order.reason === null,
        JSON.stringify({ state: order?.state, reason: order?.reason, message: run.message }),
      );
      check(
        "  the shop's line in the order's history, word for word, and Scout was told the same sentence as a settlement the shop could not take yet (HTTP 502)",
        order?.history.some((h) => h.text === sentence) && run.history.some((h) => h.tool === 'hand_in' && h.outcome.ok === false && h.outcome.refusal === `The shop could not take it yet: ${sentence} Call hand_in again in a little while.`),
        JSON.stringify(order?.history.map((h) => h.text).slice(-2)) + ' ' + JSON.stringify(run.history.filter((h) => !h.outcome.ok).map((h) => h.outcome)).slice(0, 800),
      );
      check(
        '  the bound held: 16 attempts at the hand-in (some more from Scout\'s looks at the order, one each), 15 pauses of 2 seconds, every read at exactly the receipt\'s block',
        n !== null && same(w.pauses, Array(15).fill(2000)) && readsAfter(w).length >= 16 && readsAfter(w).every((tag) => tag === tagOf(n)),
        `${readsAfter(w).length} ${JSON.stringify(w.pauses)}`,
      );
      check(
        '  settlementOf says where it stands: settling, included in the receipt\'s block, with the last reason; no paid block, no receipt',
        facts?.state === 'settling' && facts.includedIn === String(n) && facts.unconfirmed === HEADER_NOT_FOUND && facts.block === null && facts.receiptId === null,
        JSON.stringify(facts),
      );
      const readsBefore = readsAfter(w).length;
      const still = await w.shop.lookForSettlement(order.order_id);
      check(
        '  a later look while the node still cannot serve the block: one read, no pause, still settling (not refused)',
        still?.state === 'settling' && readsAfter(w).length === readsBefore + 1 && w.pauses.length === 15,
        `${JSON.stringify(still)} ${readsAfter(w).length - readsBefore}`,
      );
      serving = true;
      const later = await w.shop.lookForSettlement(order.order_id);
      const receipt = await http(`${w.url}/orders/${order.order_id}/receipt`);
      check(
        '  once the node serves the block, the next look pays the order (the same transaction, the receipt\'s block) and the receipt is handed out',
        later?.state === 'paid' && later.block === String(n) && later.includedIn === null && receipt.status === 200 && receipt.body?.receipt?.transaction === order.transaction,
        JSON.stringify(later) + ' ' + JSON.stringify(receipt.body).slice(0, 300),
      );
      check('  one transaction signed and sent in all', w.node.raws.length === 1 && w.submitter.submissions === 1);
    }

    // (4) The state at the receipt's block really says "unused": still refused, as before the slice.
    {
      const lagging = createLaggingNode({ latestLag: 1 });
      const markNotUsed = (chain, { sender, call, hash }) => {
        const { authorization } = decodeX402SettlementCall(toBytes(call.data));
        chain.mine({ from: sender, to: call.to, status: true, logs: [chain.transferLog({ from: authorization.from, to: authorization.to, value: BigInt(authorization.value) })], hash });
      };
      const w = await laggingWorld(lagging, { behaviour: { include: markNotUsed } });
      const { order, completed } = await buyByPath2(w);
      const n = blockOf(w, order);
      check(
        'a receipt with success and the right Transfer whose authorisation the token reports unused AT THE RECEIPT\'S BLOCK: still refused with the engine\'s sentence',
        !completed && order?.state === 'refused' && order.reason.includes('The token does not report the authorization as used'),
        order?.reason,
      );
      check(
        '  that read was made once, at exactly the receipt\'s block, without a pause',
        n !== null && same(readsAfter(w), [tagOf(n)]) && w.pauses.length === 0,
        `${JSON.stringify(readsAfter(w))} ${JSON.stringify(w.pauses)}`,
      );
    }

    // (5) A receipt that does not show the payment is refused at once, even from a node that cannot serve the block.
    {
      const lagging = createLaggingNode({ cannotServe: () => true });
      const noTransfer = (chain, { sender, call, hash }) => chain.mine({ from: sender, to: call.to, status: true, logs: [], hash });
      const w = await laggingWorld(lagging, { behaviour: { include: noTransfer } });
      const { order, completed } = await buyByPath2(w);
      check(
        'a receipt with no Transfer, from a node that cannot serve its block: refused at once, without a state read or a pause (the receipt is checked first)',
        !completed && order?.state === 'refused' && order.reason.includes('holds no Transfer of exactly the amount') && readsAfter(w).length === 0 && w.pauses.length === 0,
        `${order?.reason} ${JSON.stringify(readsAfter(w))} ${JSON.stringify(w.pauses)}`,
      );
    }

    // (6) A receipt that does not name its block is taken as not found yet: the state read could not be pinned to it.
    /** The stand-in chain for the shop's reads, with the receipt's blockNumber left out while `strip(count)` holds. */
    const withoutItsBlock = (strip) => {
      const record = { stripped: 0 };
      const make = (chain) => async (method, params) => {
        const answer = await chain.transport(method, params);
        if (method !== 'eth_getTransactionReceipt' || !answer || !strip(record.stripped)) return answer;
        record.stripped += 1;
        const { blockNumber: _left, ...rest } = answer;
        return rest;
      };
      return { make, record };
    };
    {
      // (6a) At the hand-in: the first two receipts come without their block, the third names it.
      const node = withoutItsBlock((count) => count < 2);
      const w = await settlingWorld({ shopTransport: node.make });
      const { order, completed } = await buyByPath2(w);
      check(
        'a receipt that does not name its block, twice, then one that does, at the hand-in: taken as not found yet, then the order is paid with its receipt, never refused',
        completed && order?.state === 'receipt issued' && refusedNever(order) && node.record.stripped === 2,
        JSON.stringify({ state: order?.state, reason: order?.reason, stripped: node.record.stripped }),
      );
    }
    {
      // (6b) At a later look: no receipt names its block for a while; then one does.
      let stripping = true;
      const node = withoutItsBlock(() => stripping);
      const w = await settlingWorld({ shopTransport: node.make });
      const { order, completed } = await buyByPath2(w);
      check(
        '  no receipt names its block while the shop waits: the order is not refused, it stays "settling" as for a transaction not found, with no block reported',
        !completed && order?.state === 'settling' && refusedNever(order) && w.shop.settlementOf(order.order_id).includedIn === null,
        JSON.stringify({ state: order?.state, reason: order?.reason }),
      );
      let still = null;
      let threw = null;
      try {
        still = await w.shop.lookForSettlement(order.order_id);
      } catch (error) {
        threw = String(error?.message ?? error);
      }
      check(
        '  a later look that again gets a receipt without its block: answered, not failed; still settling, no block reported',
        threw === null && still?.state === 'settling' && still.includedIn === null && still.block === null,
        `${threw} ${JSON.stringify(still)}`,
      );
      stripping = false;
      const later = await w.shop.lookForSettlement(order.order_id);
      const n = blockOf(w, order);
      check(
        '  once a receipt names its block, the next look pays the order in that block; one transaction signed and sent in all',
        later?.state === 'paid' && n !== null && later.block === String(n) && w.node.raws.length === 1 && w.submitter.submissions === 1,
        JSON.stringify(later),
      );
    }
  }

  // -------------------------------------------------------------------------
  section('The key file (child processes, the generated key searched for in all output)');
  {
    const nodeFile = writeKeyFile(path.join(dir, 'node-url'), 'https://sepolia.node.stand-in.invalid/v3/StandInKeyStandInKey\n');
    const traceFile = path.join(dir, 'trace.log');
    const hook = path.join(dir, 'trace-hook.mjs');
    // A load hook that writes every module the child resolves to a file, so
    // that a check can see what run.mjs loaded before it stopped.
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
    const token = labelAddress('token for the command line');
    const base = ['--wallet', 'walletconnect', '--path', '2', '--node-url-file', nodeFile, '--token', token, '--payee', STAND_IN_PAYEE, '--wc-project-id', 'f'.repeat(32)];
    const settle = (file, extra = []) => [...base, '--settle', '--company-key-file', file, '--company-address', companyAddress, ...extra, '--dry-run'];
    const loaded = (r, name) => r.trace.split('\n').some((line) => line.endsWith(`/${name}`));
    const contactedNothing = (r) => !loaded(r, 'sepolia-sending-node.mjs') && !loaded(r, 'walletconnect-client.mjs') && !r.trace.includes(['@walletconnect', 'sign-client'].join('/'));

    const good = runCli(settle(keyFile));
    const lines = good.stdout.split('\n');
    check('a dry run with --settle and a good key file: exit 0', good.status === 0, good.all);
    check(
      '  the banner says, before anything is contacted, that the run SENDS A REAL TRANSACTION from the company\'s account (the derived address), who pays the fee and up to what, and that test USDC then moves',
      lines[0] === 'THIS RUN USES THE REAL WALLET AND A REAL TEST NETWORK (Ethereum Sepolia).' &&
        good.stdout.includes(`  - THIS RUN SENDS A REAL TRANSACTION on Ethereum Sepolia from the company's account ${companyAddress}, to settle Path 2.`) &&
        good.stdout.includes('    The company pays that transaction\'s fee from its test ETH: at most 0.002 test ETH per settlement, at most 2 settlement(s).') &&
        good.stdout.includes(`    Then the test USDC of the purchase moves from the user's smart account to the payee ${STAND_IN_PAYEE}.`) &&
        !good.stdout.includes('There is no settlement submitter.'),
      good.stdout,
    );
    check(
      '  it stops with the dry-run lines: the key belongs to the named account, nothing was signed, nothing contacted',
      good.stdout.includes(`Dry run: the key file holds the key of ${companyAddress}, the account named with --company-address. Nothing was signed.`) &&
        good.stdout.includes("Dry run: the options are complete. Nothing was contacted, and WalletConnect's library was not loaded."),
      good.stdout,
    );
    check('  it loaded the submitter\'s file to check the key, but not its node connection nor anything of WalletConnect', loaded(good, 'settlement-submitter.mjs') && contactedNothing(good), good.trace);
    check('  the key appears nowhere in its output (with or without 0x, in any case, as any 64-hex run)', !leaksKey(good.all));
    const capped = runCli(settle(keyFile, ['--fee-cap', '0.0015', '--max-settlements', '1', '--x402-time-limit', '240']));
    check(
      '  --fee-cap, --max-settlements and --x402-time-limit appear in the banner as given',
      capped.status === 0 && capped.stdout.includes('at most 0.0015 test ETH per settlement, at most 1 settlement(s).') && capped.stdout.includes("Path 2's signed authorisation is valid for 240 seconds"),
      capped.all,
    );

    const bad = [];
    const variant = (name, text, mode = 0o600) => writeKeyFile(path.join(dir, name), text, mode);
    const linked = path.join(dir, 'linked-key');
    fs.symlinkSync(keyFile, linked);
    const folder = path.join(dir, 'a-folder');
    fs.mkdirSync(folder);
    bad.push(
      ['a file that does not exist', path.join(dir, 'missing'), /^there is no file .*missing$/],
      ['a symbolic link to the key file', linked, /is a symbolic link; name the key file itself/],
      ['a folder', folder, /is not a regular file$/],
      ['a file the group may read (640)', variant('group-read', `0x${KEY_HEX}\n`, 0o640), /can be read or changed by other users of this Mac \(its permissions are 640\)\. Make it readable by its owner only, then run again: chmod 600 /],
      ['a file others may read (604)', variant('others-read', `0x${KEY_HEX}\n`, 0o604), /its permissions are 604\)\. Make it readable by its owner only, then run again: chmod 600 /],
      ['a file the group may change (620)', variant('group-write', `0x${KEY_HEX}\n`, 0o620), /its permissions are 620\)/],
      ['the key without 0x', variant('no-prefix', `${KEY_HEX}\n`), /must hold exactly one line: 0x and 64 hex digits \(its content is not shown\)$/],
      ['the key with 0X', variant('upper-prefix', `0X${KEY_HEX}\n`), /must hold exactly one line/],
      ['63 hex digits', variant('short', `0x${KEY_HEX.slice(1)}\n`), /must hold exactly one line/],
      ['65 hex digits', variant('long', `0x${KEY_HEX}0\n`), /must hold exactly one line/],
      ['a second line', variant('two-lines', `0x${KEY_HEX}\nmore\n`), /must hold exactly one line/],
      ['two line endings', variant('blank-line', `0x${KEY_HEX}\n\n`), /must hold exactly one line/],
      ['a space after the key', variant('space', `0x${KEY_HEX} \n`), /must hold exactly one line/],
      ['a letter that is not hex', variant('not-hex', `0x${KEY_HEX.slice(0, 63)}g\n`), /must hold exactly one line/],
      ['an empty file', variant('empty', ''), /must hold exactly one line/],
      ['a file larger than one key', variant('large', `0x${KEY_HEX}\n`.repeat(3)), /is larger than one key/],
      ['the key zero', variant('zero', `0x${'0'.repeat(64)}\n`), /does not hold a usable private key/],
      ['a key not below the curve\'s order', variant('too-big', `0x${'f'.repeat(64)}\n`), /does not hold a usable private key/],
    );
    for (const [what, file, expected] of bad) {
      const r = runCli(settle(file));
      const reason = r.stderr.startsWith('Not started: --company-key-file: ') ? r.stderr.trim().slice('Not started: --company-key-file: '.length).replace(/\.$/, '') : '';
      check(
        `${what}: refused with exit code 2 before the banner, with a sentence; nothing contacted; the key in no output`,
        r.status === 2 && r.stdout === '' && expected.test(reason) && contactedNothing(r) && !leaksKey(r.all),
        `${r.status} ${r.all}`,
      );
    }
    const crlf = runCli(settle(variant('crlf', `0x${KEY_HEX.toUpperCase()}\r\n`)));
    check('one line ending as \\r\\n and upper-case hex digits are accepted (still the one key)', crlf.status === 0 && crlf.stdout.includes(companyAddress) && !leaksKey(crlf.all), crlf.all);
    const noEnding = runCli(settle(variant('no-ending', `0x${KEY_HEX}`)));
    check('  and so is the line without a line ending', noEnding.status === 0, noEnding.all);

    const other = labelAddress('another company account');
    const mismatch = runCli([...base, '--settle', '--company-key-file', keyFile, '--company-address', other, '--dry-run']);
    check(
      'an expected address the key does not belong to: refused, naming both accounts, nothing signed',
      mismatch.status === 2 && mismatch.stdout === '' && mismatch.stderr.trim() === `Not started: --company-key-file: the key in ${keyFile} belongs to ${companyAddress}, not to ${other} named with --company-address. Nothing was signed.` && !leaksKey(mismatch.all),
      mismatch.all,
    );

    // The keys the repository publishes: the secret scan's allowed list.
    const scan = fs.readFileSync(path.join(ROOT, 'scripts', 'githooks', 'secret-scan.mjs'), 'utf8');
    const listed = scan.match(/const ALLOWED_PRIVATE_KEYS = \{([\s\S]*?)\n\};/)?.[1] ?? '';
    const allowed = [...listed.matchAll(/^\s*'([0-9a-f]{64})':/gm)].map((m) => m[1]);
    check(
      'the submitter\'s list of published test keys is exactly the secret scan\'s ALLOWED_PRIVATE_KEYS',
      allowed.length > 0 && same([...allowed].sort(), [...PUBLISHED_TEST_KEYS].sort()),
      `${allowed.length} in the scan`,
    );
    for (const [index, published] of PUBLISHED_TEST_KEYS.entries()) {
      const file = variant(`published-${index}`, `0x${published}\n`);
      const r = runCli([...base, '--settle', '--company-key-file', file, '--company-address', evmAccountFromPrivateKey(toBytes(`0x${published}`), 'check').address, '--dry-run']);
      check(
        `published test key ${index + 1}: refused, saying anyone can spend from its account`,
        r.status === 2 && /holds a private key that this repository publishes as test material \(the secret scan's list of allowed keys\)\. Anyone can sign with it and spend from its account, so it must never pay the company's fees\.$/.test(r.stderr.trim()),
        r.all,
      );
    }
    // The public BIP-39 test phrase (the first English vector, all-zero entropy): its first account.
    const phrase = [...Array(11).fill('abandon'), 'about'].join(' ');
    const testNode = HDKey.fromMasterSeed(mnemonicToSeedSync(phrase)).derive("m/44'/60'/3'/0/0");
    const testFile = variant('test-phrase', `0x${toHex(testNode.privateKey).slice(2)}\n`);
    const testAddress = evmAccountFromPrivateKey(testNode.privateKey, 'check').address;
    const fromPhrase = checkCompanyKeyFile(testFile, { expectedAddress: testAddress, repositoryRoot: ROOT });
    check('the key of an account of the public BIP-39 test phrase (account 3) is refused for the same reason', !fromPhrase.ok && fromPhrase.reason.includes('an account of the public BIP-39 test phrase. Anyone can derive that key'), fromPhrase.reason);

    // Where the file may lie (the secrets folder's name is the submitter's own constant).
    const fakeRoot = path.join(dir, 'a-repository');
    fs.mkdirSync(fakeRoot);
    const inside = writeKeyFile(path.join(fakeRoot, 'company-key'), `0x${KEY_HEX}\n`);
    const insideRepo = checkCompanyKeyFile(inside, { expectedAddress: companyAddress, repositoryRoot: fakeRoot });
    check(
      'a key file inside the repository (here a stand-in repository folder) is refused, naming the secrets folder as the one place inside it',
      !insideRepo.ok && insideRepo.reason.includes('lies inside the repository, where it could be committed by mistake') && insideRepo.reason.includes(path.join(fakeRoot, SECRETS_FOLDER)) && !leaksKey(insideRepo.reason),
      insideRepo.reason,
    );
    const linkedIn = path.join(dir, 'link-to-inside');
    fs.symlinkSync(inside, linkedIn);
    check('  a link from outside to a file inside is refused (links are refused)', !checkCompanyKeyFile(linkedIn, { expectedAddress: companyAddress, repositoryRoot: fakeRoot }).ok);
    check(
      '  by the path rule alone (no file read; the offline guard hides that folder\'s files from every check): allowed in the secrets folder at the root, refused in a folder of that name elsewhere, allowed outside',
      keyFileLocationProblem(path.join(fakeRoot, SECRETS_FOLDER, 'company-key'), fakeRoot) === null &&
        keyFileLocationProblem(path.join(fakeRoot, 'demo', SECRETS_FOLDER, 'company-key'), fakeRoot) !== null &&
        keyFileLocationProblem(path.join(fakeRoot, SECRETS_FOLDER), fakeRoot) !== null &&
        keyFileLocationProblem(path.join(dir, 'company-key'), fakeRoot) === null &&
        keyFileLocationProblem(path.join(`${fakeRoot}-sibling`, 'company-key'), fakeRoot) === null,
    );
    const programFiles = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else programFiles.push(full);
      }
    };
    walk(FOLDER);
    const naming = programFiles.filter((f) => fs.readFileSync(f, 'utf8').includes(['.dev', 'wallet'].join('-'))).map((f) => path.relative(FOLDER, f));
    check('of the demonstration\'s files, only shop/settlement-submitter.mjs names the secrets folder', same(naming, [path.join('shop', 'settlement-submitter.mjs')]), naming.join(', '));
    const source = fs.readFileSync(path.join(FOLDER, 'shop', 'settlement-submitter.mjs'), 'utf8');
    check('  and it names it once', source.split(['.dev', 'wallet'].join('-')).length === 2);
    check(
      'the key is read from a file only: the submitter reads no environment variable and run.mjs passes the key file\'s name, never a key',
      !/process\.env/.test(source) && !/process\.argv/.test(source) && !/--company-key[^-]/.test(fs.readFileSync(path.join(FOLDER, 'run.mjs'), 'utf8')),
    );
    for (const f of [keyFile]) check('  (the generated key file is still private to its owner: 600)', (fs.statSync(f).mode & 0o777) === 0o600);
  }

  // -------------------------------------------------------------------------
  section('The switch: only --settle with the real wallet settles; everything else is as before');
  {
    const traceFile = path.join(dir, 'trace2.log');
    const hook = path.join(dir, 'trace-hook2.mjs');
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
    const noSubmitterLoaded = (r) => !/settlement-submitter\.mjs|sepolia-sending-node\.mjs/.test(r.trace);
    const nodeFile = path.join(dir, 'node-url');
    const token = labelAddress('token for the command line');
    const base = ['--wallet', 'walletconnect', '--path', '2', '--node-url-file', nodeFile, '--token', token, '--payee', STAND_IN_PAYEE, '--wc-project-id', 'f'.repeat(32)];

    const plain = runCli([...base, '--dry-run']);
    check(
      'a real-wallet dry run without --settle: as before (Path 2 stops after the signature; no settlement submitter), and no file of the submitter is loaded',
      plain.status === 0 &&
        plain.stdout.includes('Path 2 stops after the wallet has signed: this run never submits a settlement') &&
        plain.stdout.includes('There is no settlement submitter.') &&
        !plain.stdout.includes('REAL TRANSACTION') &&
        noSubmitterLoaded(plain) &&
        plain.trace.includes('walletconnect-options.mjs'),
      plain.trace,
    );
    check(`  it says Path 2's authorisation is valid for ${X402_TIME_LIMIT.defaultSeconds} seconds by default`, plain.stdout.includes(`Path 2's signed authorisation is valid for ${X402_TIME_LIMIT.defaultSeconds} seconds`), plain.stdout);

    for (const [what, args, expected] of [
      ['--settle with the stand-in wallet', ['--settle'], /--settle is for --wallet walletconnect only/],
      ['--company-key-file with the stand-in wallet', ['--company-key-file', keyFile], /--company-key-file is for --wallet walletconnect only/],
      ['--x402-time-limit with the stand-in wallet', ['--x402-time-limit', '300'], /--x402-time-limit is for --wallet walletconnect only/],
      ['--company-key-file without --settle', [...base, '--company-key-file', keyFile], /--company-key-file is for --settle only/],
      ['--fee-cap and --max-settlements without --settle', [...base, '--fee-cap', '0.001', '--max-settlements', '1'], /--fee-cap, --max-settlements are for --settle only/],
      ['--settle with --path 1', base.map((a) => (a === '2' ? '1' : a)).concat(['--settle', '--company-key-file', keyFile, '--company-address', companyAddress]), /--settle settles Path 2; name --path 2 or --path both/],
      ['--settle without the key file and the address', [...base, '--settle'], /--settle also needs --company-key-file and --company-address \(neither has a default\)/],
      ['--settle with an address that is not one', [...base, '--settle', '--company-key-file', keyFile, '--company-address', 'company'], /--company-address must be an address/],
      ['a fee cap above 0.01', [...base, '--settle', '--company-key-file', keyFile, '--company-address', companyAddress, '--fee-cap', '0.02'], /^Not started: --fee-cap may be at most 0\.01 test ETH/],
      ['three settlements', [...base, '--settle', '--company-key-file', keyFile, '--company-address', companyAddress, '--max-settlements', '3'], /^Not started: --max-settlements must be a whole number from 1 to 2/],
      ['a time limit of 119 seconds', [...base, '--x402-time-limit', '119'], /^Not started: --x402-time-limit must be a whole number of seconds from 120 to 540/],
      ['a time limit of 541 seconds', [...base, '--x402-time-limit', '541'], /^Not started: --x402-time-limit must be a whole number of seconds from 120 to 540/],
    ]) {
      const r = runCli(args);
      check(`${what}: refused with exit code 2, nothing printed before, no file of the submitter's connection loaded`, r.status === 2 && r.stdout === '' && expected.test(r.stderr) && !/sepolia-sending-node\.mjs|walletconnect-client\.mjs/.test(r.trace), `${r.status} ${r.stderr}`);
    }
    const longest = runCli([...base, '--x402-time-limit', '540', '--dry-run']);
    check('  540 seconds is accepted and shown', longest.status === 0 && longest.stdout.includes("Path 2's signed authorisation is valid for 540 seconds"), longest.all);

    const standIn = runCli(['--path', '2']);
    check(
      'a stand-in run (run.mjs --path 2) completes as before with the stand-in submitter and loads no file of the real submitter',
      standIn.status === 0 && standIn.stdout.includes("Path 2's settlement is submitted by a stand-in settlement submitter") && standIn.stdout.includes('The purchase completed on stand-ins.') && noSubmitterLoaded(standIn),
      `${standIn.status}\n${standIn.all.slice(-2000)}`,
    );
    const runSource = fs.readFileSync(path.join(FOLDER, 'run.mjs'), 'utf8');
    const settleImport = runSource.indexOf("await import('./shop/settlement-submitter.mjs')");
    check(
      '  run.mjs names the submitter once, in a dynamic import inside "if (options.settle)" in the real-wallet branch; the stand-in branch cannot reach it',
      runSource.split('settlement-submitter.mjs').length === 2 &&
        settleImport > runSource.indexOf("if (options.wallet === 'walletconnect') {") &&
        settleImport > runSource.indexOf('if (options.settle) {') &&
        settleImport < runSource.indexOf('if (options.dryRun) {') &&
        runSource.indexOf("await import('./stand-ins/world.mjs')") > runSource.indexOf('process.exit(done.exitCode);'),
    );
  }

  // -------------------------------------------------------------------------
  section('The node connections: what each may send, and who loads the sending one');
  {
    const reasons = Object.fromEntries(SUBMISSION_METHODS);
    check(
      'the sending connection sends the read-only list (less eth_getLogs, which only the payment search of phase 32 slice p32-7e reads) plus exactly seven methods, each with its reason (the last, eth_getTransactionByHash, a read after an error answer to the broadcast)',
      same(SENDING_METHODS, [...READ_METHODS.filter((m) => m !== 'eth_getLogs'), 'eth_getTransactionCount', 'eth_estimateGas', 'eth_getBlockByNumber', 'eth_maxPriorityFeePerGas', 'eth_getBalance', 'eth_sendRawTransaction', 'eth_getTransactionByHash']) &&
        Object.values(reasons).every((r) => typeof r === 'string' && r.length > 20),
      SENDING_METHODS.join(', '),
    );
    check('the read-only list (the shop\'s) still has no method that sends or signs', !READ_METHODS.some((m) => /send|sign|accounts|estimate|getBalance|TransactionCount/.test(m)), READ_METHODS.join(', '));
    let asked = 0;
    const sending = createSendingNode({
      url: 'https://sepolia.node.stand-in.invalid/v3/StandInKeyStandInKey',
      fetchImpl: async () => {
        asked += 1;
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'bad request to https://sepolia.node.stand-in.invalid/v3/StandInKeyStandInKey' } }), { status: 200 });
      },
    });
    const refusedMethods = [];
    for (const method of ['eth_sendTransaction', 'eth_sign', 'personal_sign', 'eth_signTransaction', 'eth_accounts', 'eth_signTypedData_v4', 'wallet_sendCalls']) {
      try {
        await sending.transport(method, []);
      } catch (error) {
        if (error.message === `The company's node connection does not send ${method}; nothing was sent to sepolia.node.stand-in.invalid.`) refusedMethods.push(method);
      }
    }
    check('it refuses every other method with a sentence, before anything is sent', refusedMethods.length === 7 && asked === 0, refusedMethods.join(', '));
    let redacted = '';
    try {
      await sending.transport('eth_getBalance', [companyAddress, 'latest']);
    } catch (error) {
      redacted = error.message;
    }
    check('a node error that repeats the address is passed on with the address and its key part taken out', asked === 1 && redacted.startsWith('RPC error -32000:') && !redacted.includes('StandInKey') && !redacted.includes('/v3/'), redacted);
    const readOnly = createReadOnlyNode({ url: 'https://sepolia.node.stand-in.invalid/v3/x', fetchImpl: async () => new Response('{}') });
    let readRefusal = '';
    try {
      await readOnly.transport('eth_sendRawTransaction', ['0x02']);
    } catch (error) {
      readRefusal = error.message;
    }
    check('the shop\'s read-only connection still refuses eth_sendRawTransaction', readRefusal === "The shop's node connection is read-only and does not send eth_sendRawTransaction; nothing was sent to sepolia.node.stand-in.invalid.", readRefusal);

    const files = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.mjs')) files.push(full);
      }
    };
    walk(FOLDER);
    const program = files.filter((f) => !f.includes(`${path.sep}checks${path.sep}`));
    // An import of a file, static or dynamic, by its file name (comments that mention a file are not imports).
    const importsFile = (source, name) => new RegExp(`(from\\s*|import\\s*\\(\\s*)['"][^'"]*/${name.replace('.', '\\.')}['"]`).test(source);
    const importers = program.filter((f) => importsFile(fs.readFileSync(f, 'utf8'), 'sepolia-sending-node.mjs')).map((f) => path.relative(FOLDER, f));
    check(
      'of the demonstration\'s program files (the checks aside), only shop/settlement-submitter.mjs imports the sending connection\'s file',
      same(importers, [path.join('shop', 'settlement-submitter.mjs')]),
      importers.join(', '),
    );
    const makers = program.filter((f) => !f.endsWith('sepolia-sending-node.mjs') && fs.readFileSync(f, 'utf8').includes('createSendingNode')).map((f) => path.relative(FOLDER, f));
    check('  and only it calls createSendingNode', same(makers, [path.join('shop', 'settlement-submitter.mjs')]), makers.join(', '));
    const submitterImporters = program.filter((f) => importsFile(fs.readFileSync(f, 'utf8'), 'settlement-submitter.mjs')).map((f) => path.relative(FOLDER, f));
    check('only run.mjs imports the submitter\'s file (shop.mjs, walletconnect-run.mjs and the stand-ins do not)', same(submitterImporters, ['run.mjs']), submitterImporters.join(', '));
    const checkImporters = files.filter((f) => f.includes(`${path.sep}checks${path.sep}`) && importsFile(fs.readFileSync(f, 'utf8'), 'settlement-submitter.mjs')).map((f) => path.basename(f));
    // check-agent-regular-account.mjs (phase 32, slice p32-3b) settles a regular account's signature with the same
    // submitter, and check-agent-cut-broadcast.mjs (slice p32-1f) runs it with the real cut of the trial of a lost answer.
    check(
      '  of the checks, only this one, the regular-account checks and the cut-broadcast checks import it',
      same([...checkImporters].sort(), ['check-agent-cut-broadcast.mjs', 'check-agent-regular-account.mjs', 'check-agent-settlement.mjs']),
      checkImporters.join(', '),
    );
    const submitterSource = fs.readFileSync(path.join(FOLDER, 'shop', 'settlement-submitter.mjs'), 'utf8');
    check('  the submitter loads its connection with a dynamic import, inside createSettlementSubmitter, after the key file is checked', submitterSource.indexOf("await import('./sepolia-sending-node.mjs')") > submitterSource.indexOf('const key = checkCompanyKeyFile(keyFile') && !/^import[^;]*sepolia-sending-node/m.test(submitterSource));
    check('  the submitter prints nothing itself (it tells its caller through onEvent and its errors)', !/console\./.test(submitterSource));
  }

  // -------------------------------------------------------------------------
  section("Path 2's time limit, and a settled Path 2 through the WalletConnect seam");
  {
    check(
      'the option: 300 seconds by default, from 120 to 540; the stand-in runs keep the shop\'s 120',
      X402_TIME_LIMIT.defaultSeconds === 300 && X402_TIME_LIMIT.minSeconds === 120 && X402_TIME_LIMIT.maxSeconds === 540 && parseX402TimeLimit('120').ok && parseX402TimeLimit('540').ok && !parseX402TimeLimit('119').ok && !parseX402TimeLimit('541').ok && !parseX402TimeLimit('300.5').ok,
    );
    check('  540 seconds plus the minute before the window leaves the order\'s ten minutes (shop.mjs orderLifetimeSeconds 600) unexceeded', X402_TIME_LIMIT.maxSeconds + 60 <= 600);
    const plainWorld = await createStandInWorld({ clock: manualClock() });
    worlds.push(plainWorld);
    const plainOffer = await startOrder(plainWorld, 'tennis-ball', 1, 2);
    const required = decodeX402Header(plainOffer.answer.headers[X402_PAYMENT_REQUIRED_HEADER.toLowerCase()], X402_PAYMENT_REQUIRED_HEADER);
    check('a stand-in shop still offers Path 2 with maxTimeoutSeconds 120', required?.accepts?.length === 1 && required.accepts[0].maxTimeoutSeconds === 120, JSON.stringify(required));

    // The whole real-wallet run (runWithWalletConnect) with a stand-in
    // WalletConnect client and the real submitter against the stand-in node.
    const w = await createStandInWorld({ clock: manualClock(), withSubmitter: false });
    worlds.push(w);
    const node = createStandInSendingNode({ chain: w.chain });
    const client = createStandInWalletConnectClient({ wallet: w.wallet, account: w.wallet.account, owner: w.wallet.owner, clock: w.clock, behaviour: {} });
    const lines = [];
    const companyLines = [];
    let made = 0;
    const done = await runWithWalletConnect({
      paths: [2],
      makeBrain: (p) => createScriptedBrain({ itemId: 'tennis-ball', quantity: 1, path: p }),
      taskFor: (p) => `Buy 1 x tennis-ball by path ${p}.`,
      createClient: async () => ({ client, relayHost: 'stand-in relay' }),
      node: { transport: w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
      token: w.chain.token,
      payee: STAND_IN_PAYEE,
      print: (line) => lines.push(line),
      showPairingLink: async () => {},
      clock: w.clock,
      limits: { publishProposalMs: 400, approvalMs: 400, userRequestMs: 600, readRequestMs: 300, pingMs: 300, reconnectGraceMs: 250, endSessionMs: 250 },
      statusPolls: { attempts: 5, intervalMs: 0 },
      handInWait: { attempts: 1, intervalMs: 0 },
      x402TimeLimitSeconds: 300,
      createSettlement: async () => {
        made += 1;
        return createSettlementSubmitter({
          nodeUrl: node.url,
          keyFile,
          expectedAddress: companyAddress,
          token: w.chain.token,
          payee: STAND_IN_PAYEE,
          clock: w.clock,
          repositoryRoot: ROOT,
          fetchImpl: node.fetchImpl,
          onEvent: (text) => companyLines.push(text),
        });
      },
    });
    const [two] = done.outcomes;
    check('with createSettlement, the real-wallet run makes the submitter once, before WalletConnect is started', made === 1 && lines.indexOf("Preparing the company's settlement submitter (its own connection to the node).") < lines.indexOf("Starting WalletConnect's client."), lines.join('\n'));
    check('  it prints the company\'s account, its test ETH, the cap and the count', lines.includes(`The company's account ${companyAddress} holds 0.05 test ETH for fees.`) && lines.includes("  Each settlement's worst-case fee may be at most 0.002 test ETH; at most 2 settlement(s) in this run."), lines.join('\n'));
    check('Path 2 completes through the WalletConnect seam, settled by the real submitter with one raw transaction', two?.result === 'completed' && node.raws.length === 1 && done.exitCode === 0, lines.join('\n'));
    const auth = decodeX402SettlementCall(node.decoded[0]?.tx.data ?? new Uint8Array()).authorization;
    check('  the authorisation\'s window is 300 seconds from the moment Scout asked (validAfter is 30 seconds before it)', BigInt(auth.validBefore) - BigInt(auth.validAfter) === 330n, `${auth.validAfter} ${auth.validBefore}`);
    check('  the run\'s header, the phone hint and the closing line say the company settles it', lines.includes('=== Path 2: x402 (one signed authorisation; the company settles it with a real transaction) ===') && lines.some((l) => l.includes('which the company then settles with a real transaction')) && lines.some((l) => l.startsWith("The company's settlement submitter signed 1 transaction(s) in this run: 0x") && l.endsWith('(accepted by the node).')), lines.join('\n'));
    check('  the key appears in none of the lines', !leaksKey([...lines, ...companyLines].join('\n')));
    let refusedLimit = null;
    try {
      await runWithWalletConnect({ paths: [2], x402TimeLimitSeconds: 600 });
    } catch (error) {
      refusedLimit = error;
    }
    check('  runWithWalletConnect refuses a time limit outside 120 to 540 seconds', /Path 2's time limit must be from 120 to 540 seconds\./.test(refusedLimit?.message ?? ''));
  }

  // -------------------------------------------------------------------------
  section('Item 2 of phase 32: a fee cap of one wei, and the trial of a lost answer (--trial-cut-broadcast)');
  {
    try {
      // The fee cap: the smallest cap the option reads refuses every settlement whose worst-case fee is not 0.
      const oneWei = parseFeeCap('0.000000000000000001');
      check('--fee-cap reads 0.000000000000000001 (one wei) and refuses 0.0000000000000000001 (19 decimals)', oneWei.ok && oneWei.wei === 1n && !parseFeeCap('0.0000000000000000001').ok);
      const capped = await settlingWorld({ submitter: { feeCapWei: 1n } });
      const cappedRun = await buyByPath2(capped);
      check(
        'a cap of one wei: the order is refused with the fee and the cap; nothing was signed or sent',
        !cappedRun.completed &&
          cappedRun.order?.state === 'refused' &&
          cappedRun.order.reason.includes('its worst-case fee is 0.00023625 test ETH (a gas limit of 112500 at most 2100000000 wei per gas), above the cap of 0.000000000000000001 test ETH') &&
          capped.node.raws.length === 0 &&
          capped.submitter.transactions.length === 0,
        cappedRun.order?.reason,
      );
      check('  Scout is told the shop refused, and stops', /The shop refused/.test(cappedRun.run.message), cappedRun.run.message);
      const free = await settlingWorld({ behaviour: { baseFeePerGas: 0n, priorityFeePerGas: 0n }, submitter: { feeCapWei: 1n } });
      const freeRun = await buyByPath2(free);
      check('  its one limit: a node that suggests a fee of 0 per gas gives a worst case of 0, which a cap of one wei lets through', freeRun.completed && free.node.raws.length === 1);

      // The trial of a lost answer, with stand-ins of the function that sends and then cuts.
      const cutWorld = async (cut, behaviour = {}) => {
        const holder = {};
        const calls = [];
        const w = await settlingWorld({
          behaviour,
          submitter: {
            cutBroadcast: async (url, body, opts) => {
              calls.push({ url, body: JSON.parse(body), opts });
              return cut(holder.w, url, body, opts);
            },
          },
        });
        holder.w = w;
        return Object.assign(w, { cutCalls: calls });
      };
      // What the real function answers when the node began to answer (trials/cut-broadcast.mjs); the stand-ins
      // below answer the same shape with a reason of their own, so that the sentence's path can be followed.
      const BEGAN = { outcome: CUT_OUTCOMES.ANSWER_BEGAN, connected: true, handedOver: true, answerBegan: true, reason: 'the stand-in cut began to be answered' };
      const forward = async (w, url, body) => {
        // Hands the request to the stand-in node and drops its answer unread.
        await w.node.fetchImpl(url, { method: 'POST', body });
        return BEGAN;
      };
      {
        const w = await cutWorld(forward);
        const { order, completed } = await buyByPath2(w);
        const hash = w.node.decoded[0]?.hash;
        check(
          'the cut function is called once, with the node\'s address, exactly eth_sendRawTransaction and the broadcast\'s time limit',
          w.cutCalls.length === 1 && w.cutCalls[0].url === w.node.url && w.cutCalls[0].body.method === 'eth_sendRawTransaction' && w.cutCalls[0].body.params.length === 1 && w.cutCalls[0].opts.timeoutMs === 200,
          JSON.stringify(w.cutCalls.map((c) => ({ m: c.body.method, t: c.opts })) ),
        );
        check(
          '  the node received it once; the submitter took the "outcome unknown" path with the trial\'s own sentence; the shop found it by its hash and the purchase completed',
          w.node.raws.length === 1 &&
            w.submitter.transactions.length === 1 &&
            w.submitter.transactions[0].outcome === 'unknown' &&
            same(w.submitter.broadcastTrial, { outcome: CUT_OUTCOMES.ANSWER_BEGAN, reason: BEGAN.reason }) &&
            order?.history.some((h) => h.text.includes(`The company's settlement transaction ${hash} was signed, and the trial ${CUT_BROADCAST_OPTION} ended its broadcast to the node at sepolia.node.stand-in.invalid so: ${BEGAN.reason}. So whether the network received it is unknown, and is learned only by looking for its hash.`)) &&
            completed &&
            order.state === 'receipt issued',
          JSON.stringify(order?.history.map((h) => h.text)),
        );
        check('  the broadcast went through the cut function only: the connection\'s own transport never sent it', w.node.requests.filter((r) => r.method === 'eth_sendRawTransaction').length === 1 && w.submitter.methodsSent.filter((m) => m === 'eth_sendRawTransaction').length === 1);
        const later = await submitError(w.submitter, await signedCall(w, 71));
        check('  a further settlement in this run is refused without signing', later?.settlementOutcome === 'refused' && /is unknown, so this run signs and sends nothing more/.test(later.message) && w.cutCalls.length === 1 && w.node.raws.length === 1, later?.message);
        check('  the node\'s address and its key part appear in none of the order\'s text', !JSON.stringify(order).includes('StandInKey') && !JSON.stringify(order).includes('/v3/'));
        const verdict = cutBroadcastVerdict(w.submitter, { result: completed ? 'completed' : 'refused', order: order.order_id }, w.shop);
        check(
          '  the verdict: as it should, the shop found the transaction and paid the order, with its block and receipt',
          verdict.asItShould && verdict.sentence.includes(`signed one transaction, ${hash}, and broadcast it once; the broadcast ended so: ${BEGAN.reason}.`) && /, and the shop found it included in block \d+ and paid order ord_0001 \(receipt rcpt_ord_0001\)\.$/.test(verdict.sentence),
          verdict.sentence,
        );
      }
      {
        const w = await cutWorld(async () => BEGAN);
        const { order, completed } = await buyByPath2(w);
        check(
          'a broadcast that never reached the node: the outcome is unknown, the order stays open ("settling"), nothing is sent again',
          !completed && order?.state === 'settling' && w.node.raws.length === 0 && w.cutCalls.length === 1 && w.submitter.transactions[0]?.outcome === 'unknown',
          `${order?.state}`,
        );
        const verdict = cutBroadcastVerdict(w.submitter, { result: 'refused', order: order.order_id }, w.shop);
        check(
          '  the verdict: NOT as it should; the submitter\'s path went as it should, the transaction was not found, and the hash is to be looked up',
          !verdict.asItShould &&
            verdict.sentence.startsWith("The trial of a lost broadcast answer did not show all it is for. The submitter's lost-answer path went as it should:") &&
            verdict.sentence.endsWith('and the transaction was not found while the run looked. So a transaction included after its answer was lost was not shown. It may still be included: look the hash up on Ethereum Sepolia.'),
          verdict.sentence,
        );
      }
      {
        const NOT_SENT = { outcome: CUT_OUTCOMES.NOT_SENT, connected: false, handedOver: false, answerBegan: false, reason: 'the connection to the node could not be made, so no byte of the request left this Mac' };
        const w = await cutWorld(async () => NOT_SENT);
        const { order } = await buyByPath2(w);
        const hash = w.submitter.transactions[0]?.hash;
        check(
          'a connection that could not be made: "not sent" (not an unknown outcome); the order is refused with the trial\'s fixed reason; nothing reached the node',
          w.submitter.transactions.length === 1 &&
            w.submitter.transactions[0].outcome === 'not sent' &&
            same(w.submitter.broadcastTrial, { outcome: CUT_OUTCOMES.NOT_SENT, reason: NOT_SENT.reason }) &&
            order?.state === 'refused' &&
            order.reason ===
              `The company's settlement transaction ${hash} was signed but never left this Mac: the trial ${CUT_BROADCAST_OPTION} could not hand it to the node at sepolia.node.stand-in.invalid (${NOT_SENT.reason}). ` +
                'It is not sent again, and the submitter signs and sends nothing more in this run; the authorisation was not used.' &&
            w.node.raws.length === 0 &&
            !JSON.stringify(order).includes('StandInKey'),
          JSON.stringify(order?.history.map((h) => h.text)),
        );
        const later = await submitError(w.submitter, await signedCall(w, 72));
        check('  a further settlement in this run is refused without signing', later?.settlementOutcome === 'refused' && /was signed but could not be sent, so this run signs and sends nothing more/.test(later.message) && w.submitter.transactions.length === 1 && w.cutCalls.length === 1, later?.message);
        const verdict = cutBroadcastVerdict(w.submitter, { result: 'refused', order: order.order_id }, w.shop);
        check('  the verdict: the trial did not run, with the reason', !verdict.asItShould && verdict.sentence.startsWith(`The trial of a lost broadcast answer did not run: the company's submitter signed one transaction, ${hash}, but no byte of it left this Mac (${NOT_SENT.reason}).`), verdict.sentence);
      }
      {
        const w = await cutWorld(async () => {
          throw new Error('connect ECONNREFUSED https://sepolia.node.stand-in.invalid/v3/StandInKeyStandInKey');
        });
        const { order } = await buyByPath2(w);
        check(
          '  a function that throws (it never should): taken as an unknown outcome with a fixed sentence, never the error\'s text',
          w.submitter.transactions[0]?.outcome === 'unknown' &&
            same(w.submitter.broadcastTrial, { outcome: 'not told', reason: "the trial's function did not say how the broadcast ended, so whether anything was sent is not known" }) &&
            !JSON.stringify(order).includes('StandInKey'),
          JSON.stringify(w.submitter.broadcastTrial),
        );
      }
      {
        // The answer of the first version of the function (slice p32-1), { handedOver: true }, names no outcome.
        const w = await cutWorld(async (cw, url, body) => {
          await cw.node.fetchImpl(url, { method: 'POST', body });
          return { handedOver: true };
        });
        await buyByPath2(w);
        check(
          '  an answer that names none of the known outcomes (the first version\'s { handedOver: true }): taken as an unknown outcome, "not told"',
          w.submitter.transactions[0]?.outcome === 'unknown' && w.submitter.broadcastTrial?.outcome === 'not told',
          JSON.stringify(w.submitter.broadcastTrial),
        );
      }
      {
        let thrown = null;
        try {
          createSendingNode({ url: 'https://sepolia.node.stand-in.invalid/', cutBroadcast: 'yes' });
        } catch (error) {
          thrown = error;
        }
        check('the node connection refuses a cut option that is not a function', /needs the function that sends and then cuts/.test(thrown?.message ?? ''));
        const plain = await settlingWorld();
        check('  without the option, the submitter reports no trial (broadcastTrial is null)', plain.submitter.broadcastTrial === null);
        const none = cutBroadcastVerdict({ transactions: [], methodsSent: [], broadcastTrial: null }, null, null);
        check('  the verdict when nothing was signed: the trial did not run', !none.asItShould && none.sentence.startsWith('The trial of a lost broadcast answer did not run'));
        const twice = cutBroadcastVerdict({ transactions: [{ hash: '0xab', outcome: 'unknown' }], methodsSent: ['eth_sendRawTransaction', 'eth_sendRawTransaction'], broadcastTrial: { outcome: 'answer began', reason: 'r' } }, null, null);
        check('  the verdict when the broadcast went twice: not as it should', !twice.asItShould && twice.sentence.includes('2 broadcast(s)'));
        const accepted = cutBroadcastVerdict({ transactions: [{ hash: '0xab', outcome: 'accepted by the node' }], methodsSent: ['eth_sendRawTransaction'], broadcastTrial: { outcome: 'answer began', reason: 'r' } }, null, null);
        check('  the verdict when an answer was read (accepted by the node): not as it should', !accepted.asItShould);
      }

      // The trial through the WalletConnect seam: its verdict decides the exit code.
      {
        const w = await createStandInWorld({ clock: manualClock(), withSubmitter: false });
        worlds.push(w);
        const node = createStandInSendingNode({ chain: w.chain });
        const client = createStandInWalletConnectClient({ wallet: w.wallet, account: w.wallet.account, owner: w.wallet.owner, clock: w.clock, behaviour: {} });
        const lines = [];
        const done = await runWithWalletConnect({
          paths: [2],
          makeBrain: (p) => createScriptedBrain({ itemId: 'tennis-ball', quantity: 1, path: p }),
          taskFor: (p) => `Buy 1 x tennis-ball by path ${p}.`,
          createClient: async () => ({ client, relayHost: 'stand-in relay' }),
          node: { transport: w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
          token: w.chain.token,
          payee: STAND_IN_PAYEE,
          print: (line) => lines.push(line),
          showPairingLink: async () => {},
          clock: w.clock,
          limits: { publishProposalMs: 400, approvalMs: 400, userRequestMs: 600, readRequestMs: 300, pingMs: 300, reconnectGraceMs: 250, endSessionMs: 250 },
          statusPolls: { attempts: 5, intervalMs: 0 },
          handInWait: { attempts: 1, intervalMs: 0 },
          cutBroadcastTrial: true,
          createSettlement: async () =>
            createSettlementSubmitter({
              nodeUrl: node.url,
              keyFile,
              expectedAddress: companyAddress,
              token: w.chain.token,
              payee: STAND_IN_PAYEE,
              clock: w.clock,
              repositoryRoot: ROOT,
              fetchImpl: node.fetchImpl,
              cutBroadcast: async (url, body) => {
                await node.fetchImpl(url, { method: 'POST', body });
                return { outcome: CUT_OUTCOMES.ANSWER_BEGAN, reason: 'the stand-in cut began to be answered' };
              },
            }),
        });
        check(
          'through the WalletConnect seam: Path 2 completes after the lost answer, the run prints the verdict and exits 0',
          done.exitCode === 0 && node.raws.length === 1 && lines.some((l) => l.startsWith('The trial of a lost broadcast answer went as it should:') && / and paid order ord_0001 \(receipt rcpt_ord_0001\)\.$/.test(l)),
          lines.slice(-12).join('\n'),
        );
        check('  the key appears in none of the lines', !leaksKey(lines.join('\n')));
      }

      // The real function against a server on this Mac (127.0.0.1 only).
      {
        const received = [];
        let answerMode = 'never';
        const server = nodeHttp.createServer((request, response) => {
          const chunks = [];
          request.on('data', (chunk) => chunks.push(chunk));
          request.on('end', () => {
            received.push({ method: request.method, url: request.url, type: request.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') });
            if (answerMode === 'answer') response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x' + '11'.repeat(32) }));
            // 'never': no answer at all; the connection stays open until the client closes it.
          });
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const port = server.address().port;
        const url = `http://127.0.0.1:${port}/v3/StandInKeyStandInKey`;
        const body = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_sendRawTransaction', params: ['0x02' + 'ab'.repeat(150)] });
        const first = await sendThenCut(url, body, { timeoutMs: 400 });
        check(
          'sendThenCut against a server that never answers: after its time limit, "no answer in time" (an unknown outcome), the request handed over whole',
          first.outcome === CUT_OUTCOMES.NO_ANSWER_IN_TIME && first.connected && first.handedOver && !first.answerBegan && /did not begin to answer within 0 seconds/.test(first.reason),
          JSON.stringify(first),
        );
        check(
          '  the server received the request once, whole: POST, the path, JSON, the exact body',
          received.length === 1 && received[0].method === 'POST' && received[0].url === '/v3/StandInKeyStandInKey' && received[0].type === 'application/json' && received[0].body === body,
          JSON.stringify(received.map((r) => [r.method, r.url, r.body.length])),
        );
        answerMode = 'answer';
        const second = await sendThenCut(url, body, { timeoutMs: 5000 });
        check('  against a server that answers: "answer began", once more, with nothing of the answer in what it returns', second.outcome === CUT_OUTCOMES.ANSWER_BEGAN && received.length === 2 && same(Object.keys(second).sort(), ['answerBegan', 'connected', 'handedOver', 'outcome', 'reason']), JSON.stringify(second));
        await new Promise((resolve) => server.close(resolve));
        server.closeAllConnections?.();
        const refused = await sendThenCut(url, body, { timeoutMs: 5000 });
        check(
          'against a closed port: "not sent" with a fixed reason that does not repeat the address',
          refused.outcome === CUT_OUTCOMES.NOT_SENT && !refused.connected && refused.reason === 'the connection to the node could not be made, so no byte of the request left this Mac' && received.length === 2,
          JSON.stringify(refused),
        );
        const reasons = [];
        for (const bad of ['ftp://127.0.0.1/', 'not an address']) reasons.push((await sendThenCut(bad, body)).reason);
        check('  an address that is not http or https, or not one at all: "not sent" with a fixed reason', same(reasons, ['the node address is neither http nor https, so nothing was sent', 'the node address is not a URL, so nothing was sent']));
        const cutSource = fs.readFileSync(path.join(FOLDER, 'trials', 'cut-broadcast.mjs'), 'utf8');
        check(
          '  the function has no retry: it calls request() once and end() once, its \'response\' handler takes no argument (nothing of the answer is read), and it closes the request on every way out',
          cutSource.split('library.request(').length === 2 && cutSource.split('request.end(').length === 2 && cutSource.split("request.on('response', () => {").length === 2 && cutSource.split(".on('response'").length === 2 && cutSource.includes('request?.destroy();'),
        );
      }

      // run.mjs: the option's rules and its banner.
      {
        const traceFile = path.join(dir, 'trace3.log');
        const hook = path.join(dir, 'trace-hook3.mjs');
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
        const cutLoaded = (r) => r.trace.split('\n').some((line) => line.endsWith('/cut-broadcast.mjs'));
        const nodeFile = path.join(dir, 'node-url');
        const token = labelAddress('token for the command line');
        const base = (p) => ['--wallet', 'walletconnect', '--path', p, '--node-url-file', nodeFile, '--token', token, '--payee', STAND_IN_PAYEE, '--wc-project-id', 'f'.repeat(32)];
        const settleArgs = ['--settle', '--company-key-file', keyFile, '--company-address', companyAddress];
        for (const [what, args, expected] of [
          ['with the stand-in wallet', ['--path', '2', CUT_BROADCAST_OPTION], /--trial-cut-broadcast is for --wallet walletconnect only/],
          ['without --settle', [...base('2'), CUT_BROADCAST_OPTION], /--trial-cut-broadcast is for --settle only/],
          ['with --path both', [...base('both'), ...settleArgs, CUT_BROADCAST_OPTION], /--trial-cut-broadcast is a trial of Path 2's settlement alone: name --path 2/],
          ['with a wallet trial', [...base('2'), ...settleArgs, CUT_BROADCAST_OPTION, '--wallet-trial', 'authorization-expired'], /cannot be used with --wallet-trial/],
        ]) {
          const r = runCli(args[0] === '--wallet' ? [...args, '--dry-run'] : args);
          check(`${CUT_BROADCAST_OPTION} ${what}: refused, exit 2, nothing printed, its file not loaded`, r.status === 2 && r.stdout === '' && expected.test(r.stderr) && !cutLoaded(r), `${r.status} ${r.stderr}`);
        }
        const dry = runCli([...base('2'), ...settleArgs, CUT_BROADCAST_OPTION, '--fee-cap', '0.000000000000000001', '--dry-run']);
        check(
          'a dry run with the option: the banner says the transaction IS REALLY SENT, the connection is closed when the node begins to answer, unread, what is NOT KNOWN and how long the run looks; the file is not loaded in a dry run',
          dry.status === 0 &&
            dry.stdout.includes(`  - THIS RUN IS A TRIAL OF A LOST ANSWER (${CUT_BROADCAST_OPTION}). The company's signed settlement transaction IS REALLY SENT to the node at sepolia.node.stand-in.invalid,`) &&
            dry.stdout.includes('    and the connection is closed as soon as the node BEGINS TO ANSWER (the status line and headers of its answer arrive), without reading the answer.') &&
            dry.stdout.includes('is NOT KNOWN') &&
            dry.stdout.includes('    Whether the network took the transaction is learned only by looking for its hash') &&
            dry.stdout.includes("the run keeps looking, once every 5 seconds, until it is found or until 60 seconds after the authorisation's window closes") &&
            dry.stdout.includes('(at most 121 lookups).') &&
            dry.stdout.includes('at most 0.000000000000000001 test ETH per settlement') &&
            !dry.stdout.includes('StandInKey') &&
            !cutLoaded(dry) &&
            !leaksKey(dry.all),
          dry.all,
        );
        const without = runCli([...base('2'), ...settleArgs, '--dry-run']);
        check('  without the option: no such lines, and the file is not loaded', without.status === 0 && !without.stdout.includes('LOST ANSWER') && !cutLoaded(without), without.all);
        check(
          '  without the option (slice p32-3d): the banner says that the run keeps looking for the settlement after Scout stops, within the same bounds, and signs or sends nothing while it looks',
          without.stdout.includes('    If the shop has not found the settlement included when Scout stops (the shop looks for about 60 seconds), the run keeps looking for it by its hash,') &&
            without.stdout.includes("    once every 5 seconds, until it is found or until 60 seconds after the authorisation's window closes (at most 121 lookups).") &&
            without.stdout.includes('    Nothing is signed or sent while it looks; the run then says how the order ended. Ctrl-C stops the looking.') &&
            !dry.stdout.includes('If the shop has not found the settlement included when Scout stops'),
          without.all,
        );
      }
    } catch (error) {
      check('the checks of item 2 ran to the end without an unexpected error', false, error?.stack ?? String(error));
    }
  }
} finally {
  for (const w of worlds) await w.close().catch(() => {});
  for (const d of temporary) fs.rmSync(d, { recursive: true, force: true });
  companyKey.fill(0);
  finish();
}

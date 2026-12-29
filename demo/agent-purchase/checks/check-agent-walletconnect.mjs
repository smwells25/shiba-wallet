// Checks of Scout's WalletConnect client (slice 6c), entirely offline. The
// WalletConnect library is never loaded here and no connection is opened:
// every check talks to the stand-in client of
// stand-ins/walletconnect-client.mjs, which plays the wallet's side with the
// stand-in wallet, and run.mjs is only started in ways that stop before the
// library is loaded.
//
// What it proves:
//  - The proposal is exactly Ethereum Sepolia, the three methods the body
//    uses plus wallet_getCapabilities, no events, and Scout's made-up
//    identity; the app's own decideProposal grants all of it to a smart
//    account connection and only eth_signTypedData_v4 to a regular one.
//  - A whole purchase by each path runs through the WalletConnect seam, and
//    every request passes the app's parseWcRequest for a Kernel v3.3
//    smart-account connection, as before. A run with the real wallet takes
//    Path 2 only up to the signature: nothing is submitted.
//  - A regular-account connection, another chain, fewer methods and another
//    account are each refused with a plain sentence, and the connection is
//    ended.
//  - Every way a request can end (a refusal, a time limit, a dropped relay,
//    a session the wallet ended or that expired, an answer of the wrong
//    shape, a library error, an interruption) ends it with a sentence, and
//    nothing is sent twice. Each such ending carries the flag the body
//    reads: no answer arrived, the answer could not be used, or neither.
//  - A Path 1 payment whose answer did not arrive (phase 32, slice p32-7e):
//    the program looks for it on the run's node and hands it in when exactly
//    one transfer with the order's terms is found after the request; it says
//    so when none is found by the deadline, when the node fails, when more
//    than one matches and when the run is interrupted. The search reads only
//    eth_blockNumber and eth_getLogs, checks every log it is given again, and
//    is bounded in time, lookups and blocks.
//  - The session is ended at the end of a run and on an interruption, kept
//    only when asked, and a kept one is used again only after the wallet
//    answers.
//  - With the model brain (against a stand-in model service), a run with
//    the real wallet prints the model's token usage after each purchase and
//    for the whole run, also when a purchase ends early or in an error, and
//    the facts of every order at the end.
//  - run.mjs: the real wallet needs every option, refuses before loading
//    anything (a mischievous shop and --task with --path both included),
//    never prints the node's address, prints a task given with --task in its
//    opening lines, and the library is named and loaded by one file only.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-walletconnect.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createAgentBody } from '../agent/body.mjs';
import { createModelBrain } from '../agent/brains/model.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { PAYMENT_SEARCH, createPaymentSearch } from '../agent/payment-search.mjs';
import { runAgent } from '../agent/loop.mjs';
import { assertWallet } from '../agent/wallet-seam.mjs';
import {
  BODY_METHODS,
  LIBRARY_MIN_EXPIRY_SECONDS,
  REQUESTED_EVENTS,
  REQUESTED_METHODS,
  SCOUT_METADATA,
  SEPOLIA,
  SESSION_PROPOSAL,
  REGULAR_ACCOUNT_METHODS,
  SMART_ACCOUNT_CHOICE,
  SMART_PATH2_METHODS,
  STATUS_POLLS,
  TIME_LIMITS,
  capabilitiesSaySmartAccount,
  checkSession,
  connectWalletConnectWallet,
  proposalFor,
  requestExpirySeconds,
  requestedMethodsFor,
} from '../agent/walletconnect-wallet.mjs';
import { prepareStateFolder, readAppProjectId, resolveProjectId } from '../agent/walletconnect-options.mjs';
import { PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE, encodeErc20Transfer, isExecutionRevertError } from '../engine.mjs';
import { NOT_SUBMITTED_SENTENCE, createNoSettlement } from '../shop/no-settlement.mjs';
import { READ_METHODS, createReadOnlyNode, parseNodeAddress } from '../shop/sepolia-node.mjs';
import { createStandInModelService, lastOrderId, reply, text, toolUse, usage } from '../stand-ins/model-service.mjs';
import { createStandInWalletConnectClient } from '../stand-ins/walletconnect-client.mjs';
import { STAND_IN_PAYEE, createStandInWorld, manualClock } from '../stand-ins/world.mjs';
import { SEPOLIA_TEST_USDC, labelAddress } from '../stand-ins/chain.mjs';
import { addUsage, noUsage, usageText } from '../task.mjs';
import { HAND_IN_WAIT, PATH1_APPROVAL_HINT, PATH1_PAYMENT_HINT, lostPaymentLine, phoneHint, runWithWalletConnect } from '../walletconnect-run.mjs';
import { createCounter } from './harness.mjs';
import {
  WC_SMART_ACCOUNT_METHODS,
  WC_SUPPORTED_METHODS,
  decideGetCapabilities,
  decideProposal,
  describeProposal,
  parseWcRequest,
  smartAccountMethodsFor,
} from '../../../app/src/wallet/walletconnect.ts';
import { APPROVAL_CARD_DOES_NOT_PAY, APPROVAL_CARD_TITLE } from '../../../app/src/demo/agent-purchase/approval-card.ts';
import { paymentLineMatches } from '../../../app/src/demo/agent-purchase/payment-line.ts';
// The first import of this folder from app/scripts: the approval sheet's source is read whole through the app's list
// of its files. This direction is the allowed one (the demonstration is removable; the app never imports from demo/).
import { wcSheetText } from '../../../app/scripts/wc-sheet-source.mjs';

const { check, section, finish } = createCounter('check-agent-walletconnect');
const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(FOLDER, '../..');
const worlds = [];
const temporary = [];

/** Short time limits, so that the checks of each limit take a fraction of a second. */
const SHORT = Object.freeze({
  publishProposalMs: 400,
  approvalMs: 400,
  userRequestMs: 600,
  readRequestMs: 300,
  pingMs: 300,
  reconnectGraceMs: 250,
  endSessionMs: 250,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (list) => [...list].sort();

async function world(options = {}) {
  const w = await createStandInWorld({ clock: manualClock(), ...options });
  worlds.push(w);
  return w;
}

/** The wallet side's decisions, taken by the app's own functions. */
function appDecisions(account, owner) {
  return {
    decide(proposal, choice) {
      const decision = decideProposal(
        { requiredNamespaces: {}, ...proposal },
        choice === 'smart' ? account : owner,
        SEPOLIA,
        choice === 'smart' ? smartAccountMethodsFor('kernel-v3.3') : WC_SUPPORTED_METHODS,
      );
      if (!decision.ok) throw decision.error;
      return decision.namespaces;
    },
    capabilities(params, smart) {
      return decideGetCapabilities(params, smart ? account : owner, SEPOLIA, smart);
    },
  };
}

/** A stand-in client for the world's stand-in wallet, with the app's decisions and its request parser watching. */
function clientFor(w, behaviour = {}) {
  const parsed = [];
  const parserRefusals = [];
  const client = createStandInWalletConnectClient({
    wallet: w.wallet,
    account: w.wallet.account,
    owner: w.wallet.owner,
    clock: w.clock,
    behaviour: {
      ...appDecisions(w.wallet.account, w.wallet.owner),
      inspect(event) {
        const method = event.params.request.method;
        if (method === 'eth_signTypedData_v4' || method === 'wallet_sendCalls') {
          try {
            parsed.push({ method, result: parseWcRequest(event, w.wallet.account, SEPOLIA, { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } }) });
          } catch (error) {
            parserRefusals.push(`${method}: ${error.message}`);
          }
        }
      },
      ...behaviour,
    },
  });
  return { client, parsed, parserRefusals };
}

async function connect(w, client, extra = {}) {
  const events = [];
  const links = [];
  const outcome = await connectWalletConnectWallet({
    client,
    onPairingLink: (link) => links.push(link),
    onEvent: ({ text }) => events.push(text),
    limits: SHORT,
    clock: w.clock,
    ...extra,
  });
  return { outcome, events, links };
}

const timed = async (promise) => {
  const start = Date.now();
  const value = await promise;
  return { value, ms: Date.now() - start };
};

try {
  // -------------------------------------------------------------------------
  section('The proposal: what Scout asks of the wallet, pinned against the app');
  {
    check(
      'the proposal is exactly: optional eip155 namespace, Ethereum Sepolia only, four methods, no events, nothing required',
      same(SESSION_PROPOSAL, {
        optionalNamespaces: {
          eip155: {
            chains: ['eip155:11155111'],
            methods: ['eth_signTypedData_v4', 'wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_getCapabilities'],
            events: [],
          },
        },
      }),
      JSON.stringify(SESSION_PROPOSAL),
    );
    check('the methods are the three the body sends plus wallet_getCapabilities, which the connection sends once', same(REQUESTED_METHODS, [...BODY_METHODS, 'wallet_getCapabilities']) && same(REQUESTED_EVENTS, []));
    const kernelOffers = smartAccountMethodsFor('kernel-v3.3');
    check(
      'every method asked for is offered by the app on a smart-account connection (Kernel v3.3 and SimpleAccount alike)',
      REQUESTED_METHODS.every((m) => kernelOffers.includes(m) && WC_SMART_ACCOUNT_METHODS.includes(m)),
    );
    check(
      'of the methods asked for, the app offers only eth_signTypedData_v4 on a regular-account connection',
      same(REQUESTED_METHODS.filter((m) => WC_SUPPORTED_METHODS.includes(m)), ['eth_signTypedData_v4']),
    );
    const smart = '0x' + 'aa'.repeat(20);
    const owner = '0x' + 'bb'.repeat(20);
    const proposal = { requiredNamespaces: {}, ...SESSION_PROPOSAL };
    const asSmart = decideProposal(proposal, smart, SEPOLIA, kernelOffers);
    check(
      "the app's decideProposal, as the smart account: grants Sepolia, exactly the four methods, no events and that one account",
      asSmart.ok &&
        same(Object.keys(asSmart.namespaces), ['eip155']) &&
        same(asSmart.namespaces.eip155.chains, [SEPOLIA]) &&
        same(sorted(asSmart.namespaces.eip155.methods), sorted(REQUESTED_METHODS)) &&
        same(asSmart.namespaces.eip155.events, []) &&
        same(asSmart.namespaces.eip155.accounts, [`${SEPOLIA}:${smart}`]),
      JSON.stringify(asSmart),
    );
    check('  and Scout accepts that session', checkSession({ namespaces: asSmart.namespaces, expiry: 2e9 }, { nowSeconds: 1e9 }).ok);
    const asRegular = decideProposal(proposal, owner, SEPOLIA, WC_SUPPORTED_METHODS);
    const regularChecked = checkSession({ namespaces: asRegular.namespaces, expiry: 2e9 }, { nowSeconds: 1e9 });
    check(
      "the app's decideProposal, as the regular account: grants eth_signTypedData_v4 only, which Scout reads as a regular-account connection",
      asRegular.ok && same(asRegular.namespaces.eip155.methods, ['eth_signTypedData_v4']) && !regularChecked.ok && regularChecked.regular,
      JSON.stringify(asRegular),
    );
    const mainnet = decideProposal(proposal, smart, 'eip155:1', kernelOffers);
    check("the app in mainnet mode refuses the proposal (it asks for Sepolia only), with the app's sentence", !mainnet.ok && /Sepolia/.test(mainnet.reason), JSON.stringify(mainnet));
    const capsSmart = decideGetCapabilities([smart, ['0xaa36a7']], smart, SEPOLIA, true);
    const capsRegular = decideGetCapabilities([owner, ['0xaa36a7']], owner, SEPOLIA, false);
    check(
      "the app's answer to wallet_getCapabilities confirms a smart account, and its answer on a regular connection does not",
      'result' in capsSmart && capabilitiesSaySmartAccount(capsSmart.result) && 'result' in capsRegular && !capabilitiesSaySmartAccount(capsRegular.result),
      JSON.stringify([capsSmart, capsRegular]),
    );
    check(
      "Scout's identity: name, description, address and no icon, nothing else",
      same(Object.keys(SCOUT_METADATA), ['name', 'description', 'url', 'icons']) && SCOUT_METADATA.icons.length === 0,
    );
    check(
      '  it is marked as a demonstration and names only the made-up Scout, Bark & Mortar and Shiba Supply Co.',
      /demonstration/.test(SCOUT_METADATA.name) && /Scout/.test(SCOUT_METADATA.name) && /Bark & Mortar/.test(SCOUT_METADATA.description) && /Shiba Supply Co\./.test(SCOUT_METADATA.description) && /made up/.test(SCOUT_METADATA.description),
    );
    const host = new URL(SCOUT_METADATA.url).host;
    check('  its address is under .example, a name reserved for examples (RFC 2606), so it names no real site', SCOUT_METADATA.url.startsWith('https://') && host.endsWith('.example'), host);

    const w = await world();
    const { client } = clientFor(w);
    const { outcome } = await connect(w, client);
    check(
      'what the connection hands the client is exactly the proposal above',
      outcome.ok && client.log.proposals.length === 1 && same(client.log.proposals[0], SESSION_PROPOSAL),
      JSON.stringify(client.log.proposals),
    );
    if (outcome.ok) await outcome.wallet.end();
  }

  // -------------------------------------------------------------------------
  section('A connection asks for no more than the run uses (slice p32-6g, from pass p32-5e\'s finding 4)');
  {
    // What the phone lists under "Requested methods": the app's describeProposal
    // (app/src/wallet/walletconnect.ts), the union of the required and optional
    // methods as asked, read by ProposalBody in WcApprovalSheet.tsx.
    const listed = (proposal) => describeProposal({ id: 1, params: { proposer: { metadata: SCOUT_METADATA }, requiredNamespaces: {}, ...proposal } }).methods;
    const four = ['eth_signTypedData_v4', 'wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_getCapabilities'];
    check(
      'requestedMethodsFor: the smart account with Path 1 among the paths asks for the four methods, as before',
      same(requestedMethodsFor('smart', [1, 2]), four) && same(requestedMethodsFor('smart', [1]), four) && same(requestedMethodsFor(), four) && proposalFor('smart', [1]) === SESSION_PROPOSAL && proposalFor('smart', [1, 2]) === SESSION_PROPOSAL,
    );
    check(
      '  the smart account by Path 2 alone asks for eth_signTypedData_v4 and wallet_getCapabilities, and nothing else',
      same(requestedMethodsFor('smart', [2]), ['eth_signTypedData_v4', 'wallet_getCapabilities']) && same(SMART_PATH2_METHODS, ['eth_signTypedData_v4', 'wallet_getCapabilities']),
      JSON.stringify(requestedMethodsFor('smart', [2])),
    );
    check('  the regular account (Path 2 only) asks for eth_signTypedData_v4 alone, as before', same(requestedMethodsFor('regular', [2]), ['eth_signTypedData_v4']) && requestedMethodsFor('regular', [2]) === REGULAR_ACCOUNT_METHODS);
    let malformed = 0;
    for (const bad of [[], [3], [1, 3], 'both', null, [0]]) {
      try {
        requestedMethodsFor('smart', bad);
      } catch (error) {
        if (/The paths are a non-empty list of 1 and 2/.test(error.message)) malformed += 1;
      }
    }
    check('  a list of paths that is empty or names another path is refused', malformed === 6, String(malformed));
    const path2 = proposalFor('smart', [2]);
    check(
      '  the Path 2 proposal is the four-method one with only the methods changed (Ethereum Sepolia only, no events, nothing required)',
      same(path2, { optionalNamespaces: { eip155: { chains: [SEPOLIA], methods: ['eth_signTypedData_v4', 'wallet_getCapabilities'], events: [] } } }),
      JSON.stringify(path2),
    );
    check(
      'what the phone lists under "Requested methods" (the app\'s describeProposal): four methods for a run with Path 1, two for the smart account by Path 2, one for the regular account',
      same(listed(proposalFor('smart', [1, 2])), four) &&
        same(listed(proposalFor('smart', [1])), four) &&
        same(listed(proposalFor('smart', [2])), ['eth_signTypedData_v4', 'wallet_getCapabilities']) &&
        same(listed(proposalFor('regular', [2])), ['eth_signTypedData_v4']),
    );
    const smart = '0x' + 'aa'.repeat(20);
    const owner = '0x' + 'bb'.repeat(20);
    const asSmart = decideProposal({ requiredNamespaces: {}, ...path2 }, smart, SEPOLIA, smartAccountMethodsFor('kernel-v3.3'));
    check(
      "the app's decideProposal grants the Path 2 proposal, as the smart account, exactly the two methods; the session passes checkSession for Path 2",
      asSmart.ok && same(sorted(asSmart.namespaces.eip155.methods), ['eth_signTypedData_v4', 'wallet_getCapabilities']) && checkSession({ namespaces: asSmart.namespaces, expiry: 2e9 }, { nowSeconds: 1e9, paths: [2] }).ok,
      JSON.stringify(asSmart),
    );
    check(
      '  but not checkSession for a run with Path 1 (wallet_sendCalls and wallet_getCallsStatus are missing)',
      !checkSession({ namespaces: asSmart.namespaces, expiry: 2e9 }, { nowSeconds: 1e9, paths: [1, 2] }).ok,
    );
    const asRegular = decideProposal({ requiredNamespaces: {}, ...path2 }, owner, SEPOLIA, WC_SUPPORTED_METHODS);
    const regularChecked = checkSession({ namespaces: asRegular.namespaces, expiry: 2e9 }, { nowSeconds: 1e9, paths: [2] });
    check(
      "  as the regular account the app grants eth_signTypedData_v4 alone, which a smart Path 2 run still reads as a regular-account connection",
      asRegular.ok && same(asRegular.namespaces.eip155.methods, ['eth_signTypedData_v4']) && !regularChecked.ok && regularChecked.regular === true,
      JSON.stringify(regularChecked),
    );
    for (const [what, paths, expected, requests] of [
      ['the smart account by Path 2 alone', [2], ['eth_signTypedData_v4', 'wallet_getCapabilities'], ['wallet_getCapabilities']],
      ['the smart account by Path 1 alone', [1], four, ['wallet_getCapabilities']],
      ['the smart account by both paths (the default)', undefined, four, ['wallet_getCapabilities']],
    ]) {
      const w = await world();
      const { client } = clientFor(w);
      const { outcome } = await connect(w, client, paths ? { paths } : {});
      check(
        `with the stand-in client and the app's decisions, ${what}: the proposal handed to the client asks for ${expected.join(', ')}; the connection is made and confirmed by wallet_getCapabilities`,
        outcome.ok && client.log.proposals.length === 1 && same(client.log.proposals[0].optionalNamespaces.eip155.methods, expected) && same(client.log.requests.map((r) => r.method), requests) && same(listed(client.log.proposals[0]), expected),
        JSON.stringify(client.log.proposals),
      );
      if (outcome.ok) await outcome.wallet.end();
    }
    {
      const w = await world();
      const { client } = clientFor(w, { approve: 'regular' });
      const { outcome } = await connect(w, client, { paths: [2] });
      check(
        '  the smart account by Path 2, and the phone connects as the regular account: refused as a regular-account connection, nothing asked of the wallet',
        !outcome.ok && /needs the smart account/.test(outcome.reason) && client.log.requests.length === 0 && client.log.disconnects.length === 1,
        outcome.reason,
      );
    }
    {
      const w = await world();
      const { client } = clientFor(w);
      let refused = null;
      try {
        await connect(w, client, { paths: [] });
      } catch (error) {
        refused = error.message;
      }
      check('  connectWalletConnectWallet refuses an empty list of paths before anything is sent', /non-empty list of 1 and 2/.test(refused ?? '') && client.log.proposals.length === 0, refused);
    }
  }

  // -------------------------------------------------------------------------
  section("The phone's lines for Path 1 (slice p32-6g, from pass p32-1h's finding 3; one state since slice p32-7b removed the app's switch)");
  {
    const approval = phoneHint('eth_signTypedData_v4', 1);
    const payment = phoneHint('wallet_sendCalls', 1);
    check('phoneHint gives the two Path 1 lines', approval === PATH1_APPROVAL_HINT && payment === PATH1_PAYMENT_HINT);
    check(
      "the approval line names the purchase card the app shows on a test network, by the app's own title and explanation (approval-card.ts)",
      approval.includes(`On a test network its card is "${APPROVAL_CARD_TITLE}"`) && approval.includes(`"${APPROVAL_CARD_DOES_NOT_PAY.split(' It does not pay.')[0]} It does not pay. ..."`),
      approval,
    );
    check(
      "  and the generic card, by the title the app's generic summary gives the engine's primary type, as a sign that the app did not read the request as an approval",
      approval.includes(`the generic card "Typed data: ${PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE}"`) && approval.includes('would mean the app did not read the request as a purchase approval'),
      approval,
    );
    check(
      "  it no longer says that the terms are shown \"as typed data\" in every case",
      !approval.includes('exact terms (item, amount, payee, expiry) as typed data'),
    );
    // Slice p32-7c: the line names the amount and the payee; the item the request names comes last, after its label.
    const stem = `${paymentLineMatches('<amount> to <payee>')} Item, as the request names it: <item>`;
    check(
      "the payment line quotes the app's matching line (payment-line.ts paymentLineMatches), with the item last after its label, and says what no line means",
      payment.includes(`"${stem}"`) && payment.includes('no line means the app knows of no approval signed on this connection') && payment.includes('"Batch request (1 call)"') && payment.includes('"Approve & send batch"'),
      payment,
    );
    check(
      '  neither line tells the presenter about a switch any more (slice p32-7b)',
      ![approval, payment].some((line) => /switch|Settings|Developer|Personal-agent demonstration/i.test(line)),
      `${approval} / ${payment}`,
    );
    // Where the line is drawn: SendCallsAnnotations right after the account rows of the batch sheet.
    const sheet = wcSheetText();
    const body = sheet.slice(sheet.indexOf('function SmartAccountTxBody('));
    check(
      '  "directly under the account rows": in the batch sheet the annotations follow the "Sending smart account" and "Owner (signs)" rows, before the batch text',
      body.indexOf('label="Sending smart account"') > 0 && body.indexOf('<SendCallsAnnotations') > body.indexOf('label="Owner (signs)"') && body.indexOf("wc.batch.askedOne") > body.indexOf('<SendCallsAnnotations'),
    );
  }

  // -------------------------------------------------------------------------
  section('A whole purchase through WalletConnect, with the stand-in wallet');
  {
    // Path 1 and Path 2 as a run with the real wallet makes them: the shop
    // with the no-settlement submitter, reading the stand-in chain.
    const w = await world();
    const { client, parsed, parserRefusals } = clientFor(w);
    const lines = [];
    const links = [];
    const done = await runWithWalletConnect({
      paths: [1, 2],
      makeBrain: (p) => createScriptedBrain({ itemId: 'squeaky-bone', quantity: 1, path: p }),
      taskFor: (p) => `Buy 1 x squeaky-bone by path ${p}.`,
      createClient: async () => ({ client, relayHost: 'stand-in relay' }),
      node: { transport: w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
      token: w.chain.token,
      payee: STAND_IN_PAYEE,
      print: (line) => lines.push(line),
      showPairingLink: async (link) => links.push(link),
      clock: w.clock,
      limits: SHORT,
      statusPolls: { attempts: 5, intervalMs: 0 },
      handInWait: { attempts: 1, intervalMs: 0 },
    });
    const [one, two] = done.outcomes;
    check('the run shows one pairing link of the form wc:…@2…', links.length === 1 && /^wc:[0-9a-f]{64}@2\?/.test(links[0]));
    check('Path 1 completes: approval signed, payment sent, receipt read', one?.result === 'completed', lines.join('\n'));
    check(
      'Path 2 goes as far as a run without --settle goes: the wallet signed, the shop verified and tried it, and refused with the no-settlement sentence',
      two?.result === 'signed, not settled' && lines.some((l) => l.includes(NOT_SUBMITTED_SENTENCE)),
      lines.join('\n'),
    );
    check('  nothing tried to submit a settlement (the no-settlement submitter was never called)', done.settlement.attempts === 0);
    check('  the stand-in chain recorded no Path 2 transaction (the wallet\'s Path 1 payment is its only receipt)', w.chain.receipts.size === 1, String(w.chain.receipts.size));
    check('  the run counts this as the expected end (exit code 0)', done.exitCode === 0, lines.join('\n'));
    const methods = client.log.requests.map((r) => r.method);
    check(
      'the requests sent, in order: wallet_getCapabilities once, then Path 1 (sign, pay, status) and Path 2 (sign)',
      same(methods, ['wallet_getCapabilities', 'eth_signTypedData_v4', 'wallet_sendCalls', 'wallet_getCallsStatus', 'eth_signTypedData_v4']),
      methods.join(', '),
    );
    check('every request is for Ethereum Sepolia on the session\'s topic', client.log.requests.every((r) => r.chainId === SEPOLIA && r.topic === done.wallet.topic));
    check('every signature and payment request passes the app\'s parseWcRequest for a Kernel v3.3 smart-account connection', parserRefusals.length === 0 && parsed.length === 3, parserRefusals.join('; '));
    check(
      '  the app reads them as: typed data (the approval), calls (one payment) and typed data (the ERC-3009 authorisation)',
      same(parsed.map((p) => p.result.kind), ['typed_data', 'calls', 'typed_data']) && parsed[1].result.batch.calls.length === 1,
      JSON.stringify(parsed.map((p) => p.result.kind)),
    );
    check(
      'the run tells the presenter what the phone shows before each request the user must answer',
      lines.filter((l) => l.startsWith('      [phone] ')).length === 3 && lines.some((l) => l.includes('"Batch request (1 call)"')) && lines.some((l) => l.includes('Token transfer authorization (ERC-3009)')),
    );
    check(
      '  for Path 1, the approval line and the payment line of slice p32-6g, each before its request',
      lines.includes(`      [phone] ${PATH1_APPROVAL_HINT}`) && lines.includes(`      [phone] ${PATH1_PAYMENT_HINT}`) && lines.indexOf(`      [phone] ${PATH1_APPROVAL_HINT}`) < lines.indexOf(`      [phone] ${PATH1_PAYMENT_HINT}`),
    );
    check(
      '  and the body says that the approval is handed in by POST /orders again with the Poppy-Approval header, before the payment is asked for',
      lines.some((l) => l.includes('Handing the approval in: POST /orders again, with the same body and the approval in the Poppy-Approval header')) &&
        lines.findIndex((l) => l.includes('Handing the approval in:')) < lines.indexOf(`      [phone] ${PATH1_PAYMENT_HINT}`),
      lines.filter((l) => /Handing|\[phone\]/.test(l)).join('\n'),
    );
    check('the session was ended at the end of the run: one disconnect, the relay connection closed, every listener removed', client.log.disconnects.length === 1 && client.log.transportClosed >= 1 && client.listenerCount() === 0, JSON.stringify(client.log));

    // Path 2 to the end, through the same seam, with the stand-in world's own
    // shop, whose stand-in submitter settles on the stand-in chain.
    const w2 = await world();
    const c2 = clientFor(w2);
    const { outcome } = await connect(w2, c2.client);
    const body = createAgentBody({ shopUrl: w2.url, wallet: outcome.wallet, clock: w2.clock, statusPolls: { attempts: 5, intervalMs: 0 } });
    const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'tennis-ball', path: 2 }), task: 'x' });
    check(
      'Path 2 through the WalletConnect seam completes against a shop that does settle (the stand-in submitter)',
      outcome.ok && run.done && run.history.some((h) => h.tool === 'read_receipt' && h.outcome.ok) && w2.submitter.submitted.length === 1,
      run.message,
    );
    check('  the connection is a wallet seam implementation', (() => { try { assertWallet(outcome.wallet); return true; } catch { return false; } })());
    await outcome.wallet.end();
  }

  // -------------------------------------------------------------------------
  section("The model's token usage in a run with the real wallet");
  {
    // The model brain, against a stand-in model service, in a run through the
    // stand-in WalletConnect client, as run.mjs makes it with --brain model.
    // The stand-in model follows each result's next_step and nothing else.
    const follower = (pathNumber) => (request, index) => {
      if (index === 0) return reply([toolUse('look_at_catalogue', {})], { usage: usage(1000, 100, { cache_creation_input_tokens: 50, cache_read_input_tokens: 0 }) });
      if (index === 1) return reply([toolUse('start_purchase', { item_id: 'squeaky-bone', quantity: 1, path: pathNumber })], { usage: usage(1200, 90, { cache_read_input_tokens: 40 }) });
      const content = request.messages.at(-1).content[0].content;
      const next = JSON.parse(content).next_step;
      if (typeof next !== 'string' || next.startsWith('none')) return reply([text('That is as far as it goes.')], { usage: usage(1500, 30) });
      return reply([toolUse(next, { order_id: lastOrderId(request) })], { usage: usage(1300 + index, 80 + index) });
    };
    const modelRunThroughWalletConnect = async (paths, makeBrain) => {
      const w = await world();
      const { client } = clientFor(w);
      const lines = [];
      const done = await runWithWalletConnect({
        paths,
        makeBrain,
        taskFor: (p) => `Buy 1 x squeaky-bone by path ${p}.`,
        createClient: async () => ({ client, relayHost: 'stand-in relay' }),
        node: { transport: w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
        token: w.chain.token,
        payee: STAND_IN_PAYEE,
        print: (line) => lines.push(line),
        showPairingLink: async () => {},
        clock: w.clock,
        limits: SHORT,
        statusPolls: { attempts: 5, intervalMs: 0 },
        handInWait: { attempts: 1, intervalMs: 0 },
        summary: true,
      });
      return { done, lines };
    };
    const sumOf = (service) =>
      service.replies.reduce(
        (total, r) =>
          addUsage(total, {
            requests: 1,
            input_tokens: r.usage.input_tokens,
            output_tokens: r.usage.output_tokens,
            cache_creation_input_tokens: r.usage.cache_creation_input_tokens,
            cache_read_input_tokens: r.usage.cache_read_input_tokens,
          }),
        noUsage(),
      );

    // Both paths, each to its usual end.
    const services = [];
    const shared = { max: 2, started: 0 };
    const both = await modelRunThroughWalletConnect([1, 2], (p) => {
      const service = createStandInModelService([], { onExhausted: follower(p) });
      services.push(service);
      return createModelBrain({ client: service, purchases: shared, paths: [p] });
    });
    const usageLines = both.lines.filter((l) => l.startsWith('Model usage for '));
    const [one, two] = services.map(sumOf);
    const whole = addUsage(addUsage(noUsage(), one), two);
    check(
      'with the model brain, the run prints the usage after each purchase, then for the whole run, with the figures the service reported (requests, input, output, cache written and read)',
      both.done.outcomes[0]?.result === 'completed' &&
        both.done.outcomes[1]?.result === 'signed, not settled' &&
        isDeepStrictEqual(usageLines, [`Model usage for this purchase: ${usageText(one)}.`, `Model usage for this purchase: ${usageText(two)}.`, `Model usage for the whole run: ${usageText(whole)}.`]) &&
        one.requests === services[0].requests.length &&
        one.cache_creation_input_tokens === 50 &&
        one.cache_read_input_tokens === 40,
      usageLines.join(' | '),
    );
    const firstUsage = both.lines.indexOf(usageLines[0]);
    check(
      "  each purchase's line follows Scout's last line for that purchase, and the whole run's line is the last line of the run",
      firstUsage > 0 && both.lines[firstUsage - 1].startsWith('Scout: ') && both.lines.at(-1) === usageLines.at(-1),
      both.lines.slice(-6).join(' | '),
    );
    const summaryAt = both.lines.indexOf("What the run did, from the program's record and the shop's (whether it is what the task asked for is for the reader to judge):");
    check(
      '  with summary asked for (run.mjs asks with the model brain), the facts of both orders are printed before the whole run\'s usage',
      summaryAt > 0 &&
        /^ {2}Order ord_\d+: 1 x Squeaky Bone by path 1 for 0\.25 test USDC: completed, receipt rcpt_ord_\d+, paid in transaction 0x[0-9a-f]{64}\.$/.test(both.lines[summaryAt + 1]) &&
        /^ {2}Order ord_\d+: 1 x Squeaky Bone by path 2 for 0\.25 test USDC: refused by the shop: /.test(both.lines[summaryAt + 2]) &&
        summaryAt < both.lines.indexOf(usageLines.at(-1)),
      both.lines.slice(summaryAt, summaryAt + 3).join(' | '),
    );

    // A purchase that ends early: the brain stops when a request fails.
    const failingService = createStandInModelService([], {
      onExhausted: (request, index) => {
        if (index === 2) throw new Error('the stand-in service failed for this check');
        return follower(1)(request, index);
      },
    });
    const early = await modelRunThroughWalletConnect([1], () => createModelBrain({ client: failingService, paths: [1] }));
    const earlyLines = early.lines.filter((l) => l.startsWith('Model usage for '));
    // The brain counts every request it made, the one that failed included;
    // the token figures are those of the replies.
    const earlyUsage = { ...sumOf(failingService), requests: failingService.requests.length };
    check(
      'a purchase that ends early (a request to the model failed): its usage line and the whole run\'s are still printed, counting every request made (the failed one included) and the tokens of the replies',
      early.done.outcomes[0]?.result === 'stopped' &&
        earlyUsage.requests === 3 &&
        failingService.replies.length === 2 &&
        isDeepStrictEqual(earlyLines, [`Model usage for this purchase: ${usageText(earlyUsage)}.`, `Model usage for the whole run: ${usageText(earlyUsage)}.`]),
      earlyLines.join(' | '),
    );

    // A purchase that ends in an error the run did not expect, after two requests.
    const errorService = createStandInModelService([], { onExhausted: follower(1) });
    const errorBrain = createModelBrain({ client: errorService, paths: [1] });
    const throwing = {
      name: errorBrain.name,
      get usage() {
        return errorBrain.usage;
      },
      async next(input) {
        const decision = await errorBrain.next(input);
        if (errorBrain.usage.requests >= 2) throw new Error('an error made for this check');
        return decision;
      },
    };
    const failed = await modelRunThroughWalletConnect([1, 2], (p) => (p === 1 ? throwing : createModelBrain({ client: createStandInModelService([]), paths: [p] })));
    const failedLines = failed.lines.filter((l) => l.startsWith('Model usage for '));
    const failedUsage = sumOf(errorService);
    check(
      'a purchase that ends in an error: its usage is printed as the usage of a purchase that ended in an error, then the whole run\'s; the run exits with an error',
      failed.done.exitCode !== 0 &&
        failedUsage.requests === 2 &&
        isDeepStrictEqual(failedLines, [
          `Model usage for the purchase by path 1, which ended in an error: ${usageText(failedUsage)}.`,
          `Model usage for the whole run: ${usageText(failedUsage)}.`,
        ]) &&
        failed.lines.some((l) => l.includes('an error made for this check')),
      failed.lines.slice(-8).join(' | '),
    );

    // The scripted brain reports no usage, so no usage line is printed.
    const scripted = await modelRunThroughWalletConnect([1], (p) => createScriptedBrain({ itemId: 'squeaky-bone', quantity: 1, path: p }));
    check('with the scripted brain no usage line is printed', !scripted.lines.some((l) => l.startsWith('Model usage')) && scripted.done.outcomes[0]?.result === 'completed');
  }

  // -------------------------------------------------------------------------
  section('The session the wallet grants');
  {
    const cases = [
      ['the regular account (the app\'s own decision)', { approve: 'regular' }, (r) => r.includes('regular account') && r.includes(`"${SMART_ACCOUNT_CHOICE}"`) && r.includes('"Approve connection"') && r.includes('Scout has ended that connection.')],
      [
        'another chain',
        { approve: () => ({ eip155: { chains: ['eip155:1'], methods: [...REQUESTED_METHODS], events: [], accounts: ['eip155:1:' + '0x' + 'aa'.repeat(20)] } }) },
        (r) => r.startsWith('The wallet connected on eip155:1, but this demonstration runs on Ethereum Sepolia (eip155:11155111) only.'),
      ],
      [
        'fewer methods (no signing)',
        { approve: () => ({ eip155: { chains: [SEPOLIA], methods: ['wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_getCapabilities'], events: [], accounts: [`${SEPOLIA}:0x${'aa'.repeat(20)}`] } }) },
        (r) => r.startsWith('The wallet did not allow eth_signTypedData_v4, which Scout needs.'),
      ],
      [
        'two accounts',
        { approve: () => ({ eip155: { chains: [SEPOLIA], methods: [...REQUESTED_METHODS], events: [], accounts: [`${SEPOLIA}:0x${'aa'.repeat(20)}`, `${SEPOLIA}:0x${'cc'.repeat(20)}`] } }) },
        (r) => r.startsWith('The wallet connected 2 accounts'),
      ],
      [
        'all the methods, but the wallet\'s wallet_getCapabilities says no atomic batches (not a smart account)',
        { capabilities: () => ({ result: {} }) },
        (r) => r.includes('regular account') && r.includes(SMART_ACCOUNT_CHOICE),
      ],
    ];
    for (const [what, behaviour, expected] of cases) {
      const w = await world();
      const { client } = clientFor(w, behaviour);
      const { outcome } = await connect(w, client);
      check(
        `${what}: refused with a plain sentence, and the connection is ended`,
        !outcome.ok && expected(outcome.reason) && client.log.disconnects.length === 1 && client.listenerCount() === 0 && client.log.transportClosed >= 1,
        outcome.reason ?? 'connected',
      );
      check('  no signature or payment was asked for', !client.log.requests.some((r) => BODY_METHODS.includes(r.method)));
    }
    {
      const w = await world();
      const { client } = clientFor(w);
      const { outcome } = await connect(w, client, { expectedAccount: '0x' + 'cc'.repeat(20) });
      check(
        'another account than --account names: refused, saying which account the wallet connected and which was expected',
        !outcome.ok && outcome.reason.includes(w.wallet.account) && outcome.reason.includes('0x' + 'cc'.repeat(20)) && client.log.disconnects.length === 1,
        outcome.reason,
      );
      const { client: c2 } = clientFor(w);
      const right = await connect(w, c2, { expectedAccount: w.wallet.account.toLowerCase() });
      check('  the right account, written in lower case, is accepted', right.outcome.ok);
      if (right.outcome.ok) await right.outcome.wallet.end();
    }
    for (const [what, behaviour, expected] of [
      ['the wallet declines the connection', { approve: 'decline' }, /^The wallet declined the connection: User rejected\.$/],
      ['the wallet never answers the proposal', { approve: 'never' }, /^The wallet did not approve the connection within 0 seconds, and the pairing link has expired\. Run again for a new link\.$/],
      ['the relay never takes the proposal', { publish: 'never' }, /^Scout could not reach WalletConnect's relay within 0 seconds, so there is no pairing link\./],
      ['the library fails to publish the proposal', { publish: new Error('Relay rejected the project id') }, /^Scout could not start a connection through WalletConnect's relay: Relay rejected the project id$/],
    ]) {
      const w = await world();
      const { client } = clientFor(w, behaviour);
      const { outcome } = await connect(w, client);
      check(`${what}: ends with a plain sentence, the relay connection closed, every listener removed`, !outcome.ok && expected.test(outcome.reason) && client.listenerCount() === 0 && client.log.transportClosed >= 1, outcome.reason);
    }
  }

  // -------------------------------------------------------------------------
  section('Each request ends, once, with a sentence; nothing is sent twice');
  {
    const typed = ['0x', '{}'];
    /**
     * Every refusal sentence the seam gave in this section. The body puts each
     * one into its own refusal, which a brain (a model) reads as a tool
     * result, so none may call the program "Scout" (the model is told that it
     * is Scout).
     */
    const seamMessages = [];
    /** The seam's refusals themselves, with their flags (phase 32, slice p32-7e). */
    const seamAnswers = [];
    const keep = (answer) => {
      if (answer && answer.ok === false) {
        seamMessages.push(answer.message);
        seamAnswers.push(answer);
      }
    };
    async function oneRequest(behaviour, { method = 'eth_signTypedData_v4', params, after } = {}) {
      const w = await world();
      const { client } = clientFor(w, behaviour);
      const { outcome } = await connect(w, client);
      if (!outcome.ok) throw new Error(outcome.reason);
      const wallet = outcome.wallet;
      const p = wallet.request({ chainId: SEPOLIA, method, params: params ?? [w.wallet.account, typed[1]] });
      if (after) await after(client, wallet);
      const answer = await timed(p);
      const later = await wallet.request({ chainId: SEPOLIA, method, params: params ?? [w.wallet.account, typed[1]] });
      await wallet.end();
      keep(answer.value);
      keep(later);
      return { answer: answer.value, ms: answer.ms, later, client, wallet };
    }

    let r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? { error: { code: 4001, message: 'The user declined to sign.' } } : undefined) });
    check("a refusal carries the wallet's own code and sentence", same(r.answer, { ok: false, code: 4001, message: 'The user declined to sign.' }), JSON.stringify(r.answer));
    check('  and was sent once', r.client.countOf('eth_signTypedData_v4') === 2 /* the request and the separate later one */);

    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) });
    check(
      'a request the user never answers ends at its time limit, saying the card may still be on the phone and that the program does not send it again',
      r.answer.ok === false && /^The wallet did not answer eth_signTypedData_v4 within 1 seconds\. The request may still be showing on the phone: decline it there\. The program does not send it again\.$/.test(r.answer.message) && r.ms >= SHORT.userRequestMs - 20,
      `${r.ms} ms: ${r.answer.message}`,
    );
    r = await oneRequest({ answer: (m) => (m === 'wallet_getCallsStatus' ? 'never' : undefined) }, { method: 'wallet_getCallsStatus', params: ['0x01'] });
    check('a status question the wallet never answers ends at the shorter read limit', r.answer.ok === false && /^The wallet did not answer wallet_getCallsStatus within 0 seconds\. The program does not ask again\.$/.test(r.answer.message) && r.ms < SHORT.userRequestMs, `${r.ms} ms: ${r.answer.message}`);

    r = await oneRequest(
      { answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) },
      { after: async (client) => client.emitRelayer('relayer_disconnect') },
    );
    check(
      'a relay connection that drops and does not come back within the grace period ends the waiting request',
      r.answer.ok === false && r.answer.message.startsWith("The connection to WalletConnect's relay dropped and did not come back within 0 seconds.") && r.ms < SHORT.userRequestMs,
      `${r.ms} ms: ${r.answer.message}`,
    );
    {
      let release;
      const later = new Promise((resolve) => {
        release = resolve;
      });
      r = await oneRequest(
        { answer: (m) => (m === 'eth_signTypedData_v4' ? { promise: later } : undefined) },
        {
          after: async (client) => {
            client.emitRelayer('relayer_disconnect');
            await sleep(50);
            client.emitRelayer('relayer_connect');
            await sleep(SHORT.reconnectGraceMs + 50);
            release('0x' + '11'.repeat(65));
          },
        },
      );
      check('a relay connection that drops and comes back within the grace period: the request still gets its answer', r.answer.ok === true && r.answer.result === '0x' + '11'.repeat(65), JSON.stringify(r.answer));
    }
    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) }, { after: async (client) => client.emitRelayer('relayer_error', new Error('fatal')) });
    check(
      'a fatal relay error ends the waiting request, and every later request is refused without being sent',
      r.answer.ok === false && r.answer.message.startsWith("The connection to WalletConnect's relay failed and the library closed it.") && r.later.ok === false && r.client.countOf('eth_signTypedData_v4') === 1,
      JSON.stringify([r.answer, r.later]),
    );
    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? 'delete' : undefined) });
    check(
      'the wallet ends the session while a request waits: the request ends with a sentence, a later one is not sent',
      r.answer.ok === false && r.answer.message.startsWith('The wallet ended the connection before answering') && r.later.ok === false && r.client.countOf('eth_signTypedData_v4') === 1 && r.wallet.goneBecause !== null,
      JSON.stringify([r.answer, r.later]),
    );
    check('  and the run does not try to end it again', r.client.log.disconnects.length === 0);
    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) }, { after: async (client, wallet) => client.emitSession('session_expire', { topic: wallet.topic }) });
    check('the session expires while a request waits: the request ends with a sentence', r.answer.ok === false && r.answer.message.startsWith('The connection with the wallet expired.'), r.answer.message);
    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) }, { after: async (client, wallet) => client.emitSession('session_update', { topic: wallet.topic, params: {} }) });
    check('the wallet changes the session while a request waits: the request ends, and the session is ended rather than kept', r.answer.ok === false && r.answer.message.startsWith('The wallet changed what this connection allows.') && r.client.log.disconnects.length === 1, r.answer.message);
    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) }, { after: async (client) => client.emitSession('session_delete', { topic: 'f'.repeat(64) }) });
    check('another session\'s end does not touch this one\'s request (it ends at its own time limit)', r.answer.ok === false && r.answer.message.startsWith('The wallet did not answer eth_signTypedData_v4 within'), r.answer.message);

    for (const [method, result, params, expected] of [
      ['eth_signTypedData_v4', 42, undefined, 'a signature must be 0x-hex'],
      ['eth_signTypedData_v4', '0x1234', undefined, 'the signature is shorter than 65 bytes'],
      ['wallet_sendCalls', {}, [{}], 'the answer must be an object with a batch id'],
      ['wallet_getCallsStatus', { status: 200 }, ['0x01'], 'an included batch must come with a receipt holding its transaction hash'],
      ['wallet_getCallsStatus', 'done', ['0x01'], 'the answer must be an object with a whole-number status'],
    ]) {
      r = await oneRequest({ answer: (m) => (m === method ? { result } : undefined) }, { method, params });
      check(`an answer of the wrong shape to ${method} (${JSON.stringify(result)}) ends the request: "${expected}"`, r.answer.ok === false && r.answer.message === `The wallet answered ${method} with something the program cannot use: ${expected}.` && r.client.countOf(method) === 2, r.answer.message);
    }
    r = await oneRequest({ answer: (m) => (m === 'eth_signTypedData_v4' ? { throw: new Error('Request expired') } : undefined) });
    check('a library error (not the wallet\'s answer) ends the request with a sentence that says so', r.answer.ok === false && r.answer.message === "The program got no answer to eth_signTypedData_v4 through WalletConnect's relay: Request expired", r.answer.message);

    {
      const w = await world();
      const { client } = clientFor(w);
      const { outcome } = await connect(w, client);
      const wallet = outcome.wallet;
      const other = await wallet.request({ chainId: 'eip155:1', method: 'eth_signTypedData_v4', params: [] });
      const unknown = await wallet.request({ chainId: SEPOLIA, method: 'personal_sign', params: [] });
      const capabilities = await wallet.request({ chainId: SEPOLIA, method: 'wallet_getCapabilities', params: [] });
      check(
        'requests for another chain, or for a method the body does not use (even one the session allows), are refused without being sent',
        !other.ok && !unknown.ok && !capabilities.ok && client.log.requests.length === 1,
        JSON.stringify(client.log.requests.map((x) => x.method)),
      );
      for (const answer of [other, unknown, capabilities]) keep(answer);
      await wallet.end();
    }
    {
      // An interruption while a request waits, straight through the seam.
      const w = await world();
      const { client } = clientFor(w, { answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) });
      const controller = new AbortController();
      const { outcome } = await connect(w, client, { signal: controller.signal, limits: { ...SHORT, userRequestMs: 60_000 } });
      const waiting = outcome.wallet.request({ chainId: SEPOLIA, method: 'eth_signTypedData_v4', params: [w.wallet.account, typed[1]] });
      while (client.countOf('eth_signTypedData_v4') === 0) await sleep(10);
      controller.abort();
      keep(await waiting);
      await outcome.wallet.end();
    }

    {
      // Through the body: a payment the wallet never answers stops the order,
      // and the payment request went out once.
      const w = await world();
      const { client } = clientFor(w, { answer: (m) => (m === 'wallet_sendCalls' ? 'never' : undefined) });
      const { outcome } = await connect(w, client);
      const body = createAgentBody({ shopUrl: w.url, wallet: outcome.wallet, clock: w.clock, statusPolls: { attempts: 5, intervalMs: 0 } });
      const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'squeaky-bone', path: 1 }), task: 'x' });
      check(
        'through the body: a payment the user never answers stops the order with the time-limit sentence, not called a refusal (slice p32-7e); wallet_sendCalls went out once',
        /^Stopped at ask_wallet_to_pay: No answer to the payment request came from the wallet: The wallet did not answer wallet_sendCalls within/.test(run.message) &&
          !run.message.includes('The wallet did not pay') &&
          client.countOf('wallet_sendCalls') === 1,
        run.message,
      );
      const refused = run.history.find((h) => !h.outcome.ok)?.outcome.refusal ?? '';
      seamMessages.push(refused);
      await outcome.wallet.end();
    }
    // Every way a request can end above: a time limit (a card, a status
    // question), a relay that dropped, a fatal relay error, the wallet ending
    // or changing or letting expire the session, an answer of the wrong shape,
    // a library error, another chain, a method the body does not use, an
    // interruption; and one of them as the body gives it to the brain.
    const expectedKinds = [
      /^The wallet did not answer eth_signTypedData_v4 within/,
      /^The wallet did not answer wallet_getCallsStatus within/,
      /^The connection to WalletConnect's relay dropped/,
      /^The connection to WalletConnect's relay failed/,
      /^The wallet ended the connection before answering/,
      /^The connection with the wallet expired\./,
      /^The wallet changed what this connection allows\./,
      /with something the program cannot use:/,
      /^The program got no answer to/,
      /^This connection serves only Ethereum Sepolia/,
      /^The program does not send personal_sign over this connection\./,
      /^The run was interrupted; the program sends nothing more to the wallet\./,
      /^No answer to the payment request came from the wallet: The wallet did not answer wallet_sendCalls within/,
    ];
    // Phase 32, slice p32-7e: which refusals say that no answer arrived
    // (unanswered: the phone may still act on the request), which say that
    // the answer could not be used (unusable), and which are the program's
    // own refusals before anything was sent (no flag). The body reads only
    // these flags to tell a refusal by the wallet from an answer that was lost.
    const flagsOf = (a) => ['unanswered', 'interrupted', 'unusable'].filter((f) => a[f] === true).join('+') || 'none';
    // A connection that ended refuses every later request with the same
    // sentence, without sending it: those carry no flag, and the request that
    // was waiting when it ended carries unanswered.
    const expectedFlags = [
      [/^The wallet did not answer /, ['unanswered']],
      [/^The connection to WalletConnect's relay dropped/, ['unanswered']],
      [/^The connection to WalletConnect's relay failed/, ['unanswered', 'none']],
      [/^The wallet ended the connection before answering/, ['unanswered', 'none']],
      [/^The program got no answer to/, ['unanswered']],
      [/with something the program cannot use:/, ['unusable']],
      [/^The run was interrupted; the program sends nothing more to the wallet\./, ['unanswered+interrupted']],
      [/^This connection serves only Ethereum Sepolia/, ['none']],
      [/^The program does not send personal_sign over this connection\./, ['none']],
    ];
    const wrongFlags = [];
    for (const [re, flags] of expectedFlags) {
      const seenFlags = new Set(seamAnswers.filter((a) => re.test(a.message)).map(flagsOf));
      if (!same([...seenFlags].sort(), [...flags].sort())) wrongFlags.push(`${re}: seen ${[...seenFlags].join(', ') || 'nothing'}, expected ${flags.join(', ')}`);
    }
    check(
      "the seam's refusals carry the flags the body reads: unanswered for a time limit, a relay or session that ended while the request waited and a library error; unusable for an answer of the wrong shape; interrupted with unanswered for an interruption; none for a request never sent",
      wrongFlags.length === 0,
      wrongFlags.join(' | '),
    );
    const missingKinds = expectedKinds.filter((re) => !seamMessages.some((m) => re.test(m)));
    check(
      `the refusal sentences the seam gives a brain (${seamMessages.length}, every kind above) never call the program "Scout": the model reads them as tool results and is told that it is Scout`,
      missingKinds.length === 0 && seamMessages.every((m) => typeof m === 'string' && m.length > 0 && !/Scout/.test(m)),
      [...missingKinds.map(String), ...seamMessages.filter((m) => /Scout/.test(m))].join(' | '),
    );
  }

  // -------------------------------------------------------------------------
  section('The time limits');
  {
    check('the pairing link is waited for as long as it lives: 5 minutes', TIME_LIMITS.approvalMs === 300_000);
    check('a signature or a payment may take the user 5 minutes', TIME_LIMITS.userRequestMs === 300_000);
    check('a question the wallet answers by itself may take 60 seconds', TIME_LIMITS.readRequestMs === 60_000);
    check('the relay may be away for 30 seconds while a request waits; ending a session waits 10 seconds', TIME_LIMITS.reconnectGraceMs === 30_000 && TIME_LIMITS.endSessionMs === 10_000);
    check('the payment is followed for 3 minutes: wallet_getCallsStatus every 3 seconds, at most 60 times', STATUS_POLLS.attempts === 60 && STATUS_POLLS.intervalMs === 3000);
    check('Path 1\'s payment is handed in again at most 10 times, 3 seconds apart, while the shop\'s node cannot see it', HAND_IN_WAIT.attempts === 10 && HAND_IN_WAIT.intervalMs === 3000);
    const w = await world();
    const { client } = clientFor(w);
    const { outcome } = await connect(w, client, { limits: TIME_LIMITS });
    await outcome.wallet.request({ chainId: SEPOLIA, method: 'wallet_getCallsStatus', params: ['0x01'] });
    await outcome.wallet.end();
    const expiries = client.log.requests.map((x) => x.expiry);
    check(
      `every request carries an expiry the library accepts (${LIBRARY_MIN_EXPIRY_SECONDS} seconds to 7 days) and longer than the program's own limit`,
      expiries.every((e) => Number.isInteger(e) && e >= LIBRARY_MIN_EXPIRY_SECONDS && e <= 604_800 && e > TIME_LIMITS.readRequestMs / 1000),
      JSON.stringify(expiries),
    );
  }

  // -------------------------------------------------------------------------
  section('Ending, keeping and using again a session');
  {
    {
      const w = await world();
      const { client } = clientFor(w, { answer: (m) => (m === 'eth_signTypedData_v4' ? 'never' : undefined) });
      const controller = new AbortController();
      const lines = [];
      const running = runWithWalletConnect({
        paths: [2],
        makeBrain: (p) => createScriptedBrain({ itemId: 'squeaky-bone', path: p }),
        taskFor: () => 'x',
        createClient: async () => ({ client }),
        node: { transport: w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
        token: w.chain.token,
        payee: STAND_IN_PAYEE,
        print: (line) => lines.push(line),
        showPairingLink: async () => {},
        clock: w.clock,
        limits: { ...SHORT, userRequestMs: 60_000 },
        signal: controller.signal,
      });
      while (client.countOf('eth_signTypedData_v4') === 0) await sleep(10);
      const interruptedAt = Date.now();
      controller.abort();
      const done = await running;
      check(
        'an interruption while the wallet shows a card: the request ends at once, the run stops, and the session is ended',
        Date.now() - interruptedAt < 2000 && done.exitCode === 1 && client.log.disconnects.length === 1 && client.log.transportClosed >= 1 && client.listenerCount() === 0,
        lines.join('\n'),
      );
      check('  the request was sent once and the run says so plainly', client.countOf('eth_signTypedData_v4') === 1 && lines.some((l) => l.includes('The run was interrupted; the program sends nothing more to the wallet.')), lines.join('\n'));
    }
    {
      const w = await world();
      const { client } = clientFor(w, { approve: 'never' });
      const controller = new AbortController();
      const pending = connect(w, client, { signal: controller.signal, limits: { ...SHORT, approvalMs: 60_000 } });
      await sleep(30);
      controller.abort();
      const { outcome } = await pending;
      check('an interruption while waiting for the connection: ends at once with a sentence, the relay connection closed', !outcome.ok && /^The run was interrupted while Scout waited for the wallet to approve the connection\.$/.test(outcome.reason) && client.log.transportClosed >= 1);
    }
    {
      const w = await world();
      const { client } = clientFor(w);
      const { outcome } = await connect(w, client);
      const said = await outcome.wallet.end({ keep: true });
      check('a session kept for a later run is not ended, but the relay connection is closed', client.log.disconnects.length === 0 && client.log.transportClosed >= 1 && /kept for a later run/.test(said), said);

      const stored = client.session.getAll();
      const again = clientFor(w, { stored });
      const reused = await connect(w, again.client, { reuseStored: true });
      check(
        'the next run, asked to use it: pings the wallet, confirms the smart account, and makes no new pairing',
        reused.outcome.ok && reused.outcome.wallet.reused && again.client.log.pings === 1 && again.client.log.proposals.length === 0 && reused.links.length === 0,
        JSON.stringify(reused.events),
      );
      await reused.outcome.wallet.end();
      const silent = clientFor(w, { stored, ping: 'never' });
      const fresh = await connect(w, silent.client, { reuseStored: true });
      check(
        'a kept session the wallet does not answer is ended and forgotten, and a new pairing is made',
        fresh.outcome.ok && !fresh.outcome.wallet.reused && silent.client.log.disconnects.length === 1 && silent.client.log.proposals.length === 1 && fresh.links.length === 1,
        JSON.stringify(fresh.events),
      );
      await fresh.outcome.wallet.end();
      {
        const keeper = clientFor(w);
        for (let i = 0; i < 2; i += 1) {
          const kept = await connect(w, keeper.client);
          await kept.outcome.wallet.end({ keep: true });
        }
        const two = clientFor(w, { stored: keeper.client.session.getAll() });
        const picked = await connect(w, two.client, { reuseStored: true });
        const answer = picked.outcome.ok ? await picked.outcome.wallet.request({ chainId: SEPOLIA, method: 'wallet_getCallsStatus', params: ['0x01'] }) : null;
        const topics = two.client.log.requests.map((x) => x.topic);
        check(
          'two kept sessions: one is used, the other is ended, and the requests go to the one used',
          picked.outcome.ok && picked.outcome.wallet.reused && two.client.log.disconnects.length === 1 && answer !== null && topics.every((t) => t === picked.outcome.wallet.topic) && two.client.log.disconnects[0].topic !== picked.outcome.wallet.topic,
          JSON.stringify({ events: picked.events, disconnects: two.client.log.disconnects, topics }),
        );
        if (picked.outcome.ok) await picked.outcome.wallet.end();
      }
      const notAsked = clientFor(w, { stored });
      const unasked = await connect(w, notAsked.client);
      check('a kept session is not used unless the caller asks for it', unasked.outcome.ok && !unasked.outcome.wallet.reused && notAsked.client.log.pings === 0 && notAsked.client.log.proposals.length === 1);
      await unasked.outcome.wallet.end();
    }
    {
      const w = await world();
      const { client } = clientFor(w, { disconnect: 'never' });
      const { outcome } = await connect(w, client);
      const ending = await timed(outcome.wallet.end());
      check(
        'ending a session the relay does not confirm: gives up after its limit and tells the presenter to disconnect on the phone',
        /^Scout could not confirm the end of the connection within 0 seconds; if the phone still lists it under Connected apps, disconnect it there\.$/.test(ending.value) && ending.ms < 2000,
        ending.value,
      );
    }
  }

  // -------------------------------------------------------------------------
  section("Path 1's payment handed in again while the shop's node cannot see it");
  {
    for (const [attempts, expectDone] of [[1, false], [3, true]]) {
      const w = await world();
      let held = 1;
      const posts = [];
      const fetchImpl = async (url, init) => {
        if (init?.method === 'POST' && typeof init.body === 'string' && init.body.includes('"transaction"')) {
          posts.push(url);
          if (held > 0) {
            held -= 1;
            return new Response(JSON.stringify({ error: 'refused', state: 'approved', reason: 'The shop cannot find the transaction on the network yet; hand it in again once it is included.' }), { status: 409 });
          }
        }
        return fetch(url, init);
      };
      const events = [];
      const body = createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, fetchImpl, statusPolls: { attempts: 5, intervalMs: 0 }, handInWait: { attempts, intervalMs: 0 }, onEvent: ({ text }) => events.push(text) });
      const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'squeaky-bone', path: 1 }), task: 'x' });
      if (expectDone) {
        check(
          'with a hand-in wait: handed in again once, said so, and the purchase completes; the wallet paid once',
          run.done && posts.length === 2 && events.some((e) => e.includes('handing it in again')) && w.wallet.log.filter((l) => l.method === 'wallet_sendCalls').length === 1,
          run.message,
        );
      } else {
        check('without one (the default): handed in once, and the brain is told to try again later, as before', posts.length === 1 && /^Stopped at hand_in: The shop could not take it yet: .* Call hand_in again in a little while\.$/.test(run.message), run.message);
      }
    }
  }

  // -------------------------------------------------------------------------
  section("A Path 1 payment whose answer did not arrive (slice p32-7e, from pass p32-7d's finding 1)");
  {
    /**
     * One Path 1 run with the real-wallet flow on stand-ins, with the search's
     * real bounds; each pause of the search moves the stand-in clock by its
     * interval instead of waiting. `onPay` is the presenter's answer to
     * wallet_sendCalls; `wrap` may change the node the run reads.
     */
    async function lostRun({ onPay, wrap = (t) => t, signal = null, options = {} }) {
      const w = await world();
      const { client } = clientFor(w, { answer: (m) => (m === 'wallet_sendCalls' ? onPay(w) : undefined) });
      const lines = [];
      const reads = [];
      const transport = wrap(async (method, params) => {
        reads.push(method);
        return w.chain.transport(method, params);
      }, w);
      const balanceBefore = w.chain.balanceOf(STAND_IN_PAYEE);
      const done = await runWithWalletConnect({
        paths: [1],
        makeBrain: (p) => createScriptedBrain({ itemId: 'squeaky-bone', quantity: 1, path: p }),
        taskFor: (p) => `Buy 1 x squeaky-bone by path ${p}.`,
        createClient: async () => ({ client, relayHost: 'stand-in relay' }),
        node: { transport, host: 'stand-in chain', checkChain: async () => null },
        token: w.chain.token,
        payee: STAND_IN_PAYEE,
        print: (line) => lines.push(line),
        showPairingLink: async () => {},
        clock: w.clock,
        limits: SHORT,
        signal,
        statusPolls: { attempts: 5, intervalMs: 0 },
        handInWait: { attempts: 1, intervalMs: 0 },
        paymentSearchOptions: { ...PAYMENT_SEARCH, sleep: async (ms) => w.clock.advance(Math.ceil(ms / 1000)), ...options },
      });
      const paid = w.chain.balanceOf(STAND_IN_PAYEE) - balanceBefore;
      return { w, client, lines, reads, done, paid, outcome: done.outcomes[0], text: lines.join('\n') };
    }
    const lifetime = requestExpirySeconds(SHORT.userRequestMs);
    const js = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    /** Which eth_blockNumber call of a run is the body's read just before the payment request (found in part 1). */
    let startingBlockRead = 0;
    const maxLookups = Math.ceil(((lifetime + PAYMENT_SEARCH.marginSeconds) * 1000) / PAYMENT_SEARCH.intervalMs) + 1;

    // 1. The answer comes after the run stopped waiting, and the payment is on the chain.
    {
      const r = await lostRun({ onPay: () => ({ late: SHORT.userRequestMs + 400 }) });
      const search = r.outcome?.paymentSearch;
      const receipt = r.outcome?.history.find((h) => h.tool === 'read_receipt' && h.outcome.ok)?.outcome.result.receipt;
      check(
        'an answer that arrives after the time limit, for a payment that is on the chain: the program does not say the wallet did not pay, looks for the payment, finds it in its first lookup and hands it in; the order completes; exit 0',
        r.done.exitCode === 0 &&
          r.outcome.result === 'completed' &&
          search?.ended === 'found' &&
          search.lookups === 1 &&
          receipt?.transaction === search.transaction &&
          r.paid === 250_000n &&
          !r.text.includes('The wallet did not pay'),
        r.text.slice(-3000),
      );
      check(
        '  the body says why it looks, what it looks for, after which block and until when, and that nothing is asked of the wallet again',
        r.lines.some(
          (l) =>
            /^ {6}\[body\] No answer to the payment request came from the wallet: The wallet did not answer wallet_sendCalls within \d+ seconds?\./.test(l) &&
            l.includes(
              `A payment approved on the phone may still be sent, so the program does not take this as a refusal: it now looks for the payment on the network, reading only: a Transfer of exactly 0.25 test USDC of the token ${r.w.chain.token} from ${r.w.wallet.account} to ${STAND_IN_PAYEE} in a block after ${search.fromBlock - 1n} (the newest block when the payment was asked for), until `,
            ) &&
            l.endsWith('Nothing is asked of the wallet again.'),
        ),
        r.text.slice(-3000),
      );
      // The newest block read just before the payment request is the
      // eth_blockNumber before the first lookup's own (used in part 3).
      startingBlockRead = r.reads.slice(0, r.reads.indexOf('eth_getLogs')).filter((m) => m === 'eth_blockNumber').length - 1;
      check(
        '  the run ends with the [run] line: the answer did not arrive, the payment was found (transaction, block), handed in, and the shop completed the order',
        r.lines.includes(
          `  [run] The wallet's answer to the payment request did not arrive, but the program found the payment on the network (transaction ${search.transaction}, block ${search.block}), handed it in, and the shop completed order ${search.orderId} with a receipt.`,
        ),
        r.text.slice(-1500),
      );
      check(
        '  wallet_sendCalls went out once, no status was asked for, and the late answer, when it came, changed nothing',
        r.client.countOf('wallet_sendCalls') === 1 && r.client.countOf('wallet_getCallsStatus') === 0 && r.client.log.lateAnswers.length === 1 && r.client.log.lateAnswers[0].answer.ok === true,
        JSON.stringify(r.client.log.requests.map((x) => x.method)),
      );
      check(
        "  the run's node was asked only the read-only list's methods, eth_getLogs among them",
        r.reads.filter((m) => m === 'eth_getLogs').length >= 1 && r.reads.every((m) => ['eth_chainId', 'eth_blockNumber', 'eth_call', 'eth_getCode', 'eth_getTransactionReceipt', 'eth_simulateV1', 'eth_getLogs'].includes(m)),
        [...new Set(r.reads)].join(', '),
      );
    }

    // 2. The wallet never answers, and nothing is paid.
    {
      const r = await lostRun({ onPay: () => 'never' });
      const search = r.outcome?.paymentSearch;
      check(
        `no answer and no payment: the search ends at its deadline (the request's expiry, ${lifetime} seconds, plus ${PAYMENT_SEARCH.marginSeconds}) after at most ${maxLookups} lookups, finds nothing, hands nothing in; exit 1`,
        r.done.exitCode === 1 &&
          r.outcome.result === 'stopped' &&
          search?.ended === 'not found' &&
          search.lookups >= 2 &&
          search.lookups <= maxLookups &&
          search.at >= search.deadline &&
          r.paid === 0n &&
          !r.text.includes('The wallet did not pay'),
        r.text.slice(-3000),
      );
      check(
        '  the [run] line says the answer did not arrive, that no matching payment was found by then, what to look for, and that a later payment cannot complete the order',
        r.lines.some(
          (l) =>
            l.startsWith("  [run] The wallet's answer to the payment request did not arrive, and no matching payment was found on the network by ") &&
            l.includes(`A payment approved on the phone may still be included: look on Ethereum Sepolia (or in the phone's activity) for a transfer of exactly 0.25 test USDC of the token ${r.w.chain.token} from ${r.w.wallet.account} to ${STAND_IN_PAYEE} in a block after `) &&
            l.endsWith(`Nothing more is asked of the wallet, and this run's shop stops when the run ends, so a payment included after that cannot complete order ${search.orderId}.`),
        ),
        r.text.slice(-1500),
      );
      check(
        "  the refusal Scout gets starts with the lost answer and says the program looked until the deadline and found no such Transfer, and asks nothing more of the wallet",
        /^Stopped at ask_wallet_to_pay: No answer to the payment request came from the wallet: The wallet did not answer wallet_sendCalls within \d+ seconds?\. .* The program then looked for the payment on the network until \S+ \(\d+ lookup\(s\)\) and found no Transfer of exactly 0\.25 test USDC .* The program asks nothing more of the wallet and hands no payment in for order ord_0001\.$/.test(r.outcome.message),
        r.outcome.message,
      );
      check('  wallet_sendCalls went out once and was not sent again', r.client.countOf('wallet_sendCalls') === 1);
    }

    // 3. The node fails while the program looks.
    {
      const failing = (t) => async (method, params) => {
        if (method === 'eth_getLogs') throw new Error('stand-in node: eth_getLogs is not answered');
        return t(method, params);
      };
      const r = await lostRun({ onPay: () => ({ late: null }), wrap: failing });
      const search = r.outcome?.paymentSearch;
      check(
        'the node fails: every lookup fails, the search ends at its deadline, and the run says that whether the payment was made is not known (it was, on the stand-in chain); exit 1',
        r.done.exitCode === 1 &&
          search?.ended === 'node failed' &&
          search.failedLookups === search.lookups &&
          search.lookups <= maxLookups &&
          search.at >= search.deadline &&
          r.paid === 250_000n &&
          r.lines.some(
            (l) =>
              l.startsWith("  [run] The wallet's answer to the payment request did not arrive, and the node could not be asked whether the payment was made: it answered none of ") &&
              l.includes('(the last failure: stand-in node: eth_getLogs is not answered).') &&
              l.includes('A payment approved on the phone may still be included'),
          ) &&
          /so whether the payment was sent is not known\./.test(r.outcome.message),
        r.text.slice(-2000),
      );
      let blockReads = 0;
      const before = await lostRun({
        onPay: () => ({ late: null }),
        wrap: (t) => async (method, params) => {
          if (method === 'eth_blockNumber' && (blockReads += 1) >= startingBlockRead) throw new Error('stand-in node: no newest block');
          return t(method, params);
        },
      });
      check(
        '  the node cannot give its newest block before the payment is asked for: nothing is asked of the wallet and nothing is paid',
        before.done.exitCode === 1 &&
          before.client.countOf('wallet_sendCalls') === 0 &&
          before.paid === 0n &&
          before.outcome.message ===
            "Stopped at ask_wallet_to_pay: The program could not ask the node for its newest block before asking the wallet to pay (stand-in node: no newest block), so it could not look for the payment if the wallet's answer were lost. Nothing was asked of the wallet, and nothing was paid.",
        `${startingBlockRead} ${before.text.slice(-1500)}`,
      );
    }

    // 3b. A transfer with the same terms in the block read just before the
    // request (so before the request) is not taken for the payment.
    {
      let blockReads = 0;
      const r = await lostRun({
        onPay: () => ({ late: null }),
        wrap: (t, w) => async (method, params) => {
          if (method === 'eth_blockNumber' && (blockReads += 1) === startingBlockRead) {
            w.chain.executeBatch(w.wallet.account, [{ to: w.chain.token, value: 0n, data: encodeErc20Transfer(STAND_IN_PAYEE, 250_000n) }]);
          }
          return t(method, params);
        },
      });
      const search = r.outcome?.paymentSearch;
      check(
        'a transfer with the same terms in the newest block when the payment was asked for is not taken: only the payment after it is found, and the order completes',
        r.done.exitCode === 0 && search?.ended === 'found' && search.block === search.fromBlock && r.paid === 500_000n,
        js(search) + r.text.slice(-1500),
      );
    }

    // 4. Two transfers with the order's terms: neither is handed in.
    {
      const r = await lostRun({
        onPay: (w) => {
          // The user also pays the company by hand, with the same terms.
          w.chain.executeBatch(w.wallet.account, [{ to: w.chain.token, value: 0n, data: encodeErc20Transfer(STAND_IN_PAYEE, 250_000n) }]);
          return { late: null };
        },
      });
      const search = r.outcome?.paymentSearch;
      check(
        'two transactions with the order\'s exact terms after the request: the program cannot tell which one answers it, names both and hands none in; exit 1',
        r.done.exitCode === 1 &&
          search?.ended === 'several' &&
          search.candidates.length === 2 &&
          r.paid === 500_000n &&
          r.lines.some((l) => l.startsWith("  [run] The wallet's answer to the payment request did not arrive, and 2 transactions on the network each match the payment (") && l.includes('the program handed none of them in.')) &&
          r.done.shop.orders()[0]?.state === 'approved',
        r.text.slice(-2000),
      );
    }

    // 5. The run is interrupted while the program looks.
    {
      // Ctrl-C during the second pause between lookups.
      const controller = new AbortController();
      let pauses = 0;
      let paying = null;
      const r = await lostRun({
        onPay: (w) => {
          paying = w;
          return 'never';
        },
        signal: controller.signal,
        options: {
          sleep: async (ms) => {
            paying.clock.advance(Math.ceil(ms / 1000));
            if ((pauses += 1) === 2) controller.abort();
          },
        },
      });
      const search = r.outcome?.paymentSearch;
      check(
        'an interruption while the program looks ends the search at once, and the run says the payment was not found before it',
        r.done.exitCode === 1 && search?.ended === 'interrupted' && search.lookups === 2 && r.lines.some((l) => l.startsWith("  [run] The wallet's answer to the payment request did not arrive, and the run was interrupted while the program looked for the payment (2 lookup(s)), before anything was found.")),
        r.text.slice(-2000),
      );
    }

    // 6. The search itself, against a node that returns what it likes.
    {
      const token = SEPOLIA_TEST_USDC;
      const payer = labelAddress('check: payer');
      const payee = labelAddress('check: payee');
      const other = labelAddress('check: someone else');
      const topic = (a) => `0x${'0'.repeat(24)}${a.slice(2).toLowerCase()}`;
      const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
      const amountWord = (n) => `0x${n.toString(16).padStart(64, '0')}`;
      const hashOf = (i) => `0x${i.toString(16).padStart(64, '0')}`;
      const good = (i, block, extra = {}) => ({ address: token, topics: [TRANSFER, topic(payer), topic(payee)], data: amountWord(250_000n), transactionHash: hashOf(i), blockNumber: `0x${block.toString(16)}`, removed: false, ...extra });
      const nodeWith = (logs, { newest = 110n, calls = [] } = {}) => async (method, params) => {
        calls.push([method, params]);
        if (method === 'eth_blockNumber') return `0x${newest.toString(16)}`;
        if (method === 'eth_getLogs') {
          const { fromBlock, toBlock } = params[0];
          return logs.filter((l) => BigInt(l.blockNumber) >= BigInt(fromBlock) && BigInt(l.blockNumber) <= BigInt(toBlock));
        }
        throw new Error(`unexpected ${method}`);
      };
      let now = 1_000;
      const searchWith = (transport, extra = {}) =>
        createPaymentSearch({ transport, lifetimeSeconds: 30, clock: () => now, marginSeconds: 10, intervalMs: 10_000, sleep: async () => { now += 10; }, ...extra });
      const look = (search, extra = {}) => search.search({ token, payer, payee, amount: 250_000n, fromBlock: 101n, deadline: now + 40, exclude: new Set(), ...extra });

      // A node that ignores the filter: every log that differs in one respect is passed over.
      const decoys = [
        good(1, 105, { data: amountWord(250_001n) }),
        good(2, 105, { topics: [TRANSFER, topic(payer), topic(other)] }),
        good(3, 105, { topics: [TRANSFER, topic(other), topic(payee)] }),
        good(4, 105, { address: labelAddress('check: another token') }),
        good(5, 105, { topics: ['0x' + '1'.repeat(64), topic(payer), topic(payee)] }),
        good(6, 100),
        good(7, 105, { removed: true }),
        good(8, 105, { transactionHash: '0x1234' }),
        good(9, 105, { topics: [TRANSFER, topic(payer), topic(payee), topic(other)] }),
        good(10, 105),
      ];
      const ignoring = (logs) => async (method, params) => {
        if (method === 'eth_blockNumber') return '0x6e';
        if (method === 'eth_getLogs') return logs;
        throw new Error(`unexpected ${method}`);
      };
      now = 1_000;
      let found = await look(searchWith(ignoring(decoys)), { exclude: new Set([hashOf(10)]) });
      check(
        'a node that ignores the filter cannot make another transfer pass: another amount, payee, payer, token or event, a block before the request, a removed log, a bad hash, a fourth topic and a transaction already handed in are all passed over',
        found.ended === 'not found' && found.lookups >= 2,
        js(found),
      );
      now = 1_000;
      found = await look(searchWith(ignoring(decoys)));
      check('  the one log with every term the same is found', found.ended === 'found' && found.transaction === hashOf(10) && found.block === 105n, js(found));

      // The ranges asked for: [fromBlock, newest] in pieces of blocksPerQuery.
      const calls = [];
      now = 1_000;
      found = await look(searchWith(nodeWith([good(11, 125)], { newest: 125n, calls }), { blocksPerQuery: 10 }));
      const ranges = calls.filter(([m]) => m === 'eth_getLogs').map(([, p]) => `${BigInt(p[0].fromBlock)}-${BigInt(p[0].toBlock)}`);
      check(
        '  it reads [the block after the request, the newest] in ranges of blocksPerQuery, with the token and the three topics in the filter',
        found.ended === 'found' &&
          same(ranges, ['101-110', '111-120', '121-125']) &&
          calls.filter(([m]) => m === 'eth_getLogs').every(([, p]) => p[0].address === token && same(p[0].topics, [TRANSFER, topic(payer), topic(payee)])),
        ranges.join(', '),
      );

      // A node that is behind at first: found at a later lookup.
      let behind = 2;
      now = 1_000;
      found = await look(
        searchWith(async (method, params) => {
          if (method === 'eth_blockNumber') return behind-- > 0 ? '0x64' : '0x6e';
          return nodeWith([good(12, 108)])(method, params);
        }),
      );
      check('  a node that is behind at first: the payment is found at a later lookup', found.ended === 'found' && found.lookups === 3, js(found));

      // An absurd newest block: refused, not thousands of requests.
      now = 1_000;
      const many = [];
      found = await look(searchWith(nodeWith([], { newest: 10_000_000n, calls: many })));
      check(
        `  a node that reports far more new blocks than the search reads (${PAYMENT_SEARCH.maxBlocks}): every lookup fails with a sentence, and no eth_getLogs is sent`,
        found.ended === 'node failed' && /more than the 300 this search reads/.test(found.lastFailure) && many.every(([m]) => m !== 'eth_getLogs'),
        js(found),
      );

      // A clock that does not move: the number of lookups is still bounded.
      const frozen = createPaymentSearch({ transport: nodeWith([]), lifetimeSeconds: 30, clock: () => 1_000, marginSeconds: 10, intervalMs: 10_000, sleep: async () => {} });
      found = await frozen.search({ token, payer, payee, amount: 250_000n, fromBlock: 101n, deadline: 1_040, exclude: new Set() });
      check(`  a clock that does not move cannot make it look for ever: at most ${frozen.maxLookups} lookups (the window at the interval, plus one)`, found.ended === 'not found' && found.lookups === frozen.maxLookups && frozen.maxLookups === 5, js(found));
    }

    // 7. The bounds, and the expiry the run gives a request.
    check(
      'the search\'s bounds: a lookup every 10 seconds, until 180 seconds after the request\'s expiry, at most 10 blocks per eth_getLogs and 300 blocks in all',
      same({ ...PAYMENT_SEARCH }, { intervalMs: 10_000, marginSeconds: 180, blocksPerQuery: 10, maxBlocks: 300 }),
    );
    check(
      "a request's expiry is 30 seconds after the run's own limit, never below the library's 300 seconds: 330 seconds for the 5 minutes a payment may take",
      requestExpirySeconds(TIME_LIMITS.userRequestMs) === 330 && requestExpirySeconds(600) === LIBRARY_MIN_EXPIRY_SECONDS && requestExpirySeconds(400_000) === 430,
    );
    {
      const real = createPaymentSearch({ transport: async () => '0x1', lifetimeSeconds: requestExpirySeconds(TIME_LIMITS.userRequestMs) });
      check('  with the run\'s real limits a search makes at most 52 lookups (510 seconds at one every 10 seconds, plus the first)', real.maxLookups === 52, String(real.maxLookups));
    }

    // 8. The approval's answer lost, through the seam and the body.
    {
      const w = await world();
      const { client } = clientFor(w, { answer: (m) => (m === 'eth_signTypedData_v4' ? { late: null } : undefined) });
      const { outcome } = await connect(w, client);
      const body = createAgentBody({ shopUrl: w.url, wallet: outcome.wallet, clock: w.clock, statusPolls: { attempts: 5, intervalMs: 0 } });
      const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'squeaky-bone', path: 1 }), task: 'x' });
      check(
        "an approval signed on the phone whose answer never arrives: the order stops with what is true (an approval signed later is not used and moves no money), not with \"did not sign\"",
        /^Stopped at ask_wallet_to_approve: No answer to the approval came from the wallet: The wallet did not answer eth_signTypedData_v4 within \d+ seconds?\. The request may still be showing on the phone: decline it there\. The program does not send it again\. An approval signed on the phone after this is not used: the program hands nothing more to the shop for this order, and an approval moves no money\.$/.test(
          run.message,
        ) &&
          client.countOf('wallet_sendCalls') === 0,
        run.message,
      );
      await outcome.wallet.end();
    }

    // 9. lostPaymentLine for an order that did not complete although the payment was found.
    check(
      'a found payment whose order did not complete: the [run] line quotes the shop\'s reason and says the payment was made all the same',
      lostPaymentLine({ ended: 'found', lostShort: 'X', transaction: '0xab', block: 7n, orderId: 'ord_0001' }, 'stopped', { state: 'refused', reason: 'the order expired' }) ===
        '  [run] X; the program found the payment on the network (transaction 0xab, block 7), but order ord_0001 did not complete (the shop\'s reason, quoted: "the order expired"). The payment was made all the same: it is on the network.',
    );
    check('  and no [run] line when no search was made', lostPaymentLine(null, 'stopped', null) === null);
  }

  // -------------------------------------------------------------------------
  section('No settlement can be submitted with the real wallet');
  {
    let fetches = 0;
    const node = createReadOnlyNode({ url: 'https://node.stand-in.invalid/v1/' + 'k'.repeat(24), fetchImpl: async () => { fetches += 1; throw new Error('no network in checks'); } });
    for (const method of ['eth_sendRawTransaction', 'eth_sendTransaction', 'eth_sendUserOperation', 'eth_sign', 'personal_sign']) {
      let message = '';
      try {
        await node.transport(method, []);
      } catch (error) {
        message = error.message;
      }
      check(`the shop's node connection refuses ${method} without sending anything`, message === `The shop's node connection is read-only and does not send ${method}; nothing was sent to node.stand-in.invalid.` && fetches === 0, message);
    }
    check(
      'it sends only read methods (eth_getLogs since slice p32-7e, for the search for a payment whose answer was lost)',
      same(READ_METHODS, ['eth_chainId', 'eth_blockNumber', 'eth_call', 'eth_getCode', 'eth_getTransactionReceipt', 'eth_simulateV1', 'eth_getLogs']),
    );
    const noSettlement = createNoSettlement({ address: STAND_IN_PAYEE });
    let thrown = null;
    try {
      await noSettlement.submit({ to: '0x', data: '0x', value: '0x0' });
    } catch (error) {
      thrown = error;
    }
    check('the no-settlement submitter only throws, saying nothing was submitted', thrown?.notSubmitted === true && thrown.message === NOT_SUBMITTED_SENTENCE && noSettlement.neverSubmits === true);
    const runSource = fs.readFileSync(path.join(FOLDER, 'walletconnect-run.mjs'), 'utf8');
    const cli = fs.readFileSync(path.join(FOLDER, 'run.mjs'), 'utf8');
    const realBranch = cli.slice(cli.indexOf('if (real) {'), cli.indexOf('process.exit(done.exitCode);'));
    check(
      'the run with the real wallet uses no stand-in: walletconnect-run.mjs and run.mjs\'s real-wallet branch name no stand-in and no submitter but the no-settlement one',
      !/stand-ins\//.test(runSource) && !/stand-ins\//.test(realBranch) && /createNoSettlement\(\{ address: payee \}\)/.test(runSource) && realBranch.length > 0 && !/createStandInSubmitter|stand-ins\/settlement\.mjs/.test(runSource + realBranch),
    );
  }

  // -------------------------------------------------------------------------
  section("The node's address is never shown");
  {
    const key = 'FAKEKEY' + 'Q7'.repeat(12);
    const url = `https://user:${key}@sepolia.node.stand-in.invalid/v3/${key}?apikey=${key}`;
    const parsed = parseNodeAddress(url);
    check('the address is read, and only its host is kept for display', parsed.ok && parsed.host === 'sepolia.node.stand-in.invalid');
    const quiet = createReadOnlyNode({
      url,
      fetchImpl: async (u) => {
        throw new Error(`getaddrinfo ENOTFOUND ${u}`);
      },
    });
    let message = '';
    try {
      await quiet.transport('eth_chainId', []);
    } catch (error) {
      message = `${error.message} ${error.stack}`;
    }
    check('a failed connection is reported with the host only, even when the platform\'s error repeats the address', message.includes('The node at sepolia.node.stand-in.invalid did not answer eth_chainId (the connection failed).') && !message.includes(key), message);
    const echoing = createReadOnlyNode({
      url,
      fetchImpl: async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: 3, message: `execution reverted (from ${url}, path /v3/${key})`, data: '0x08c379a0' } }), { status: 200 }),
    });
    let revert = null;
    try {
      await echoing.transport('eth_call', [{}, 'latest']);
    } catch (error) {
      revert = error;
    }
    check(
      "a node error that repeats the address is passed on without it, and the engine still reads it as a revert",
      revert && !revert.message.includes(key) && /^RPC error 3: execution reverted/.test(revert.message) && isExecutionRevertError(revert),
      revert?.message,
    );
    check('an address that is not http(s) is refused without repeating it', (() => { const p = parseNodeAddress(`ftp://${key}.example/${key}`); return !p.ok && !p.reason.includes(key); })());
    check('a plain http:// address is refused for a node that is not on this Mac', !parseNodeAddress('http://node.stand-in.invalid/x').ok && parseNodeAddress('http://127.0.0.1:8545').ok);

    // run.mjs, as a child process, with a recognisable fake key in the node file.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-purchase-wc-'));
    temporary.push(dir);
    const nodeFile = path.join(dir, 'node-url');
    fs.writeFileSync(nodeFile, `${url}\n`);
    const badFile = path.join(dir, 'bad-node-url');
    fs.writeFileSync(badFile, `ws://${key}.stand-in.invalid/${key}\n`);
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
    const realArgs = ['--wallet', 'walletconnect', '--path', '1', '--node-url-file', nodeFile, '--token', SEPOLIA_TEST_USDC, '--payee', STAND_IN_PAYEE, '--wc-project-id', 'f'.repeat(32)];
    const runCli = (args) => {
      fs.rmSync(traceFile, { force: true });
      const child = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, path.join(FOLDER, 'run.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
      const trace = fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '';
      return { ...child, trace, all: `${child.stdout}\n${child.stderr}` };
    };
    const libraryName = ['@walletconnect', 'sign-client'].join('/');
    const loadedNothing = (r) => !r.trace.includes('walletconnect-client.mjs') && !r.trace.includes(libraryName) && !r.trace.includes('qrcode');

    const dry = runCli([...realArgs, '--dry-run', '--qr']);
    const lines = dry.stdout.split('\n');
    check(
      'run.mjs --wallet walletconnect --dry-run: the first line says the run uses the real wallet and a real test network',
      dry.status === 0 && lines[0] === 'THIS RUN USES THE REAL WALLET AND A REAL TEST NETWORK (Ethereum Sepolia).',
      dry.all,
    );
    check(
      '  then the relay and the node (by host only), the real signatures, the real Path 1 payment, and what stays on this Mac',
      lines[1].includes("WalletConnect's relay") &&
        lines[1].includes('sepolia.node.stand-in.invalid') &&
        dry.stdout.includes('real signatures') &&
        dry.stdout.includes('REAL PAYMENT of test USDC') &&
        dry.stdout.includes('There is no settlement submitter.') &&
        dry.stdout.includes('Nothing of the connection is kept on disk'),
      dry.stdout,
    );
    check('  the fake key, the full address, the user name and the path appear nowhere in its output', !dry.all.includes(key) && !dry.all.includes('/v3/') && !dry.all.includes('user:'), dry.all);
    check(
      '  it stops before anything is contacted: neither the WalletConnect library, nor the file that loads it, nor the QR package was loaded',
      loadedNothing(dry) && dry.trace.includes('walletconnect-options.mjs') && dry.stdout.includes("Dry run: the options are complete. Nothing was contacted, and WalletConnect's library was not loaded."),
      dry.trace,
    );
    const path2 = runCli([...realArgs.map((a) => (a === '1' ? '2' : a)), '--dry-run']);
    check('  with --path 2 it says Path 2 stops after the signature and nothing moves', path2.status === 0 && path2.stdout.includes('Path 2 stops after the wallet has signed: this run never submits a settlement') && !path2.stdout.includes('REAL PAYMENT'), path2.stdout);

    for (const [what, args, expected] of [
      ['no other option', ['--wallet', 'walletconnect'], /name the path or paths/],
      ['a path but nothing else', ['--wallet', 'walletconnect', '--path', '1'], /the run also needs --node-url-file, --token, --payee, --wc-project-id \(none has a default\)/],
      ['--brain steps', ['--wallet', 'walletconnect', '--brain', 'steps', '--steps', nodeFile], /--brain steps cannot be used with --wallet walletconnect/],
      ['--serve', [...realArgs, '--serve'], /--serve is for the stand-in wallet only/],
      ['a token that is not an address', realArgs.map((a) => (a === SEPOLIA_TEST_USDC ? 'usdc' : a)), /--token must be an address/],
      ['a project id that is neither "app" nor 32 hex digits', realArgs.map((a) => (a === 'f'.repeat(32) ? 'abc' : a)), /--wc-project-id must be "app"/],
      ['--wc-end-session without --wc-state', [...realArgs, '--wc-end-session'], /--wc-end-session is for --wc-state only/],
      ['a node file that does not exist', realArgs.map((a) => (a === nodeFile ? path.join(dir, 'missing') : a)), /^Not started: --node-url-file: there is no file /],
      ['a node file that holds no http(s) address', realArgs.map((a) => (a === nodeFile ? badFile : a)), /^Not started: --node-url-file: the node address must start with https:\/\//],
      ['a state folder inside the repository', [...realArgs, '--wc-state', path.join(ROOT, '.local', 'wc-state-check')], /^Not started: --wc-state must name a folder outside the repository/],
      ['--token with the stand-in wallet', ['--token', SEPOLIA_TEST_USDC], /--token is for --wallet walletconnect only/],
      ['--shop-mischief', [...realArgs, '--shop-mischief', 'notice'], /--shop-mischief is for the stand-in wallet only: a run with the real wallet never has a mischievous shop/],
      ['--brain model, --task and --path both', [...realArgs.map((a) => (a === '1' ? 'both' : a)), '--brain', 'model', '--max-purchases', '2', '--task', 'Buy a tennis ball.'], /with --task, name one path \(--path 1 or --path 2\)/],
    ]) {
      const r = runCli(args);
      check(
        `run.mjs with the real wallet and ${what}: refused with exit code 2 before printing anything else or loading anything`,
        r.status === 2 && expected.test(r.stderr) && r.stdout === '' && loadedNothing(r) && !r.all.includes(key),
        `${r.status} ${r.stderr}`,
      );
    }
    check('  (the refused state folder inside the repository was not created)', !fs.existsSync(path.join(ROOT, '.local', 'wc-state-check')));

    const taskDry = runCli([...realArgs, '--brain', 'model', '--task', 'Buy one squeaky bone by path 1.', '--dry-run']);
    check(
      'run.mjs --wallet walletconnect --brain model --task --dry-run: the opening lines say the run is one conversation for the task, by path 1 only, and print the task as the model would receive it',
      taskDry.status === 0 &&
        taskDry.stdout.includes('one conversation with the model for the task given with --task (printed below); a purchase by another path is stopped before the shop sees it') &&
        taskDry.stdout.includes(`  Task (the user's message, given with --task, exactly as the model receives it): ${JSON.stringify('Buy one squeaky bone by path 1.')}`) &&
        taskDry.stdout.includes('  Paths it may buy by: path 1 only (--path).') &&
        loadedNothing(taskDry) &&
        !taskDry.trace.includes('anthropic-client.mjs'),
      taskDry.all,
    );

    const appId = readAppProjectId();
    const withApp = runCli([...realArgs.map((a) => (a === 'f'.repeat(32) ? 'app' : a)), '--dry-run']);
    check(
      '--wc-project-id app reads the app\'s built-in id from the app\'s source and never prints it',
      appId.ok && withApp.status === 0 && withApp.stdout.includes("the app's built-in project id, read from app/src/wallet/walletconnect.ts; the project id is not printed") && !withApp.all.includes(appId.projectId),
      withApp.all,
    );
    check('  and the reader finds exactly one such line, or refuses', !readAppProjectId('nothing here').ok && !readAppProjectId(`export const DEFAULT_WC_PROJECT_ID = '${'a'.repeat(32)}';\nexport const DEFAULT_WC_PROJECT_ID = '${'b'.repeat(32)}';`).ok && resolveProjectId('f'.repeat(32)).ok && !resolveProjectId('F'.repeat(32)).ok);

    const stateDir = path.join(dir, 'state');
    const kept = runCli([...realArgs, '--wc-state', stateDir, '--dry-run']);
    check(
      'with --wc-state outside the repository, the dry run says the state is kept there and creates nothing',
      kept.status === 0 && kept.stdout.includes(`WalletConnect's state is kept in ${stateDir}`) && !fs.existsSync(stateDir),
      kept.all,
    );
    const made = prepareStateFolder(stateDir);
    check('  outside a dry run the folder is created private to the user (mode 700)', made.ok && made.created && (fs.statSync(stateDir).mode & 0o777) === 0o700);
    fs.chmodSync(stateDir, 0o755);
    const open = prepareStateFolder(stateDir);
    check('  a folder other users can read is refused', !open.ok && /chmod 700/.test(open.reason));
  }

  // -------------------------------------------------------------------------
  section('One file names and loads the library; nothing else is configured');
  {
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(mjs|js|json)$/.test(entry.name)) files.push(full);
      }
    };
    walk(FOLDER);
    const libraryName = ['@walletconnect', 'sign-client'].join('/');
    const naming = files.filter((f) => fs.readFileSync(f, 'utf8').includes(libraryName)).map((f) => path.relative(FOLDER, f));
    check(
      "of the demonstration's program and package files, only agent/walletconnect-client.mjs names WalletConnect's sign client",
      naming.length === 1 && naming[0] === path.join('agent', 'walletconnect-client.mjs'),
      naming.join(', '),
    );
    const anyWalletConnectPackage = files.filter((f) => !f.endsWith('walletconnect-client.mjs') && fs.readFileSync(f, 'utf8').includes(['@wallet', 'connect/'].join(''))).map((f) => path.relative(FOLDER, f));
    check('  no other file names any WalletConnect package, and the demonstration\'s package files list none', anyWalletConnectPackage.length === 0, anyWalletConnectPackage.join(', '));
    const loader = fs.readFileSync(path.join(FOLDER, 'agent', 'walletconnect-client.mjs'), 'utf8');
    const createAt = loader.indexOf('export async function createWalletConnectClient');
    check(
      '  it loads the library only inside createWalletConnectClient, after the version check, never with a static import',
      !/^\s*import\s[^;]*from\s+['"]@/m.test(loader) && loader.indexOf('require(LIBRARY)') > loader.indexOf('if (version !== LIBRARY_VERSION)') && loader.indexOf('if (version !== LIBRARY_VERSION)') > createAt && createAt > 0,
    );
    const cli = fs.readFileSync(path.join(FOLDER, 'run.mjs'), 'utf8');
    // Built from parts, so that this check's own text does not hold an import of the file.
    const importAt = cli.indexOf(["import('./agent/", "walletconnect-client.mjs')"].join(''));
    check(
      "  run.mjs imports that file only in the real-wallet branch, after the dry run's exit and every option check",
      importAt > cli.indexOf('if (options.dryRun) {') && importAt > cli.indexOf('const options = parseArgs(') && importAt > cli.indexOf('if (real) {') && cli.indexOf('if (real) {') > cli.indexOf('if (options.dryRun) {'),
    );
    const checksImporting = files
      .filter((f) => f.includes(`${path.sep}checks${path.sep}`) && /(from|import\()\s*['"][^'"]*agent\/walletconnect-client\.mjs['"]/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(FOLDER, f));
    check("  no check of the demonstration imports it (outside it, the community agent's check imports it for signClientOptions, which loads nothing)", checksImporting.length === 0, checksImporting.join(', '));
    check('  the library\'s client is made with telemetry off and its logger silent', /telemetryEnabled: false/.test(loader) && /logger: 'silent'/.test(loader) && !/relayUrl:/.test(loader));
    const appId = readAppProjectId();
    const relayHost = ['relay', 'walletconnect', 'org'].join('.');
    const holding = files.filter((f) => {
      const text = fs.readFileSync(f, 'utf8');
      return (appId.ok && text.includes(appId.projectId)) || text.includes(relayHost) || text.includes(['relay', 'walletconnect', 'com'].join('.'));
    });
    const readme = fs.readFileSync(path.join(FOLDER, 'README.md'), 'utf8');
    check(
      "no file of the demonstration holds the app's project id or the relay's address (the README included)",
      holding.length === 0 && !(appId.ok && readme.includes(appId.projectId)) && !readme.includes(relayHost),
      holding.map((f) => path.relative(FOLDER, f)).join(', '),
    );
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const w of worlds) await w.close();
  for (const dir of temporary) fs.rmSync(dir, { recursive: true, force: true });
}

finish();

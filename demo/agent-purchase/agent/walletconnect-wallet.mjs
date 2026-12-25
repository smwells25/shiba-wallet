// The wallet seam (wallet-seam.mjs) over WalletConnect: Scout puts its
// requests to the real Shiba Wallet app through WalletConnect's relay.
//
// THIS FILE DOES NOT LOAD THE WALLETCONNECT LIBRARY. It talks to an injected
// `client` object with the surface of WalletConnect's client for a connecting
// app (the SignClient of WalletConnect's sign client package, version 2.25.0,
// the copy installed for the app). In a real run the client is made by
// ./walletconnect-client.mjs, the only file of the demonstration that names
// or loads the library. In the checks it is the stand-in of
// ../stand-ins/walletconnect-client.mjs, so no check needs the library or a
// network.
//
// The names this file uses on the client, and where each was read in the
// installed library (the TypeScript source shipped inside each package's own
// source maps, dist/index.cjs.map, and the type definitions of the library's
// types package, dist/types):
//  - client.connect({ optionalNamespaces }) answers { uri, approval }, where
//    approval() is a function answering a promise of the settled session
//    (sign-client src/controllers/engine.ts, connect; types
//    sign-client/engine.d.ts, ConnectParams). The library publishes the
//    proposal to the relay before it answers, so the pairing link exists only
//    once the relay has the proposal. approval() must be called at once: the
//    library's delayed promise (utils src/misc.ts, createDelayedPromise)
//    only resolves if approval() was already waiting when the wallet's answer
//    arrived. A wallet that declines makes approval() reject with the
//    wallet's own { code, message } object (engine.ts,
//    onSessionProposeResponse).
//  - client.request({ topic, chainId, request: { method, params }, expiry })
//    answers the wallet's result, or rejects with the wallet's { code,
//    message } (engine.ts, request and onSessionRequestResponse). `expiry` is
//    in seconds and must lie between 300 and 604,800
//    (SESSION_REQUEST_EXPIRY_BOUNDARIES, sign-client src/constants/engine.ts).
//    A request still waiting when the wallet ends the session is rejected
//    with { code: 6000, message: "User disconnected." } (engine.ts,
//    onSessionDeleteRequest and cleanupPendingSentRequestsForTopic; the code
//    is USER_DISCONNECTED in utils src/errors.ts).
//  - client.disconnect({ topic, reason }) ends a session (engine.ts,
//    disconnect; DisconnectParams).
//  - client.ping({ topic }) asks the wallet to answer (engine.ts, ping).
//  - client.session.getAll() lists the sessions the client has stored (the
//    IStore of types core/store.d.ts).
//  - client.on / client.off for the events "session_delete",
//    "session_expire" and "session_update" (SignClientTypes.Event in types
//    sign-client/client.d.ts).
//  - client.core.relayer.on / off for "relayer_connect",
//    "relayer_disconnect" and "relayer_error" (RELAYER_EVENTS, core
//    src/constants/relayer.ts). After "relayer_disconnect" the library
//    reconnects by itself; after "relayer_error" it closes the connection and
//    does not reconnect (core src/controllers/relayer.ts,
//    onProviderDisconnect and onProviderErrorHandler).
//  - client.core.heartbeat.stop() and client.core.relayer.transportClose()
//    stop the library's timer and close its connection to the relay, so that
//    the process can end.
//
// What the wallet app does with this connection was read in
// app/src/wallet/walletconnect.ts and wc-controller.ts:
//  - It approves only the chain it is active on, and only the methods the
//    connecting app asked for AND it offers for the kind of account the user
//    chose under "Connect as" (decideProposal, using the library's
//    buildApprovedNamespaces). A connection as the regular account offers
//    WC_SUPPORTED_METHODS, which have no wallet_sendCalls,
//    wallet_getCallsStatus or wallet_getCapabilities; a connection as the
//    smart account offers WC_SMART_ACCOUNT_METHODS, which do. So the methods
//    the wallet grants say which kind of account it connected.
//  - It answers wallet_getCapabilities on a smart-account connection, by
//    itself and without showing anything, with
//    { "0xaa36a7": { atomic: { status: "supported" } } } for Ethereum Sepolia
//    (decideGetCapabilities, and wc-controller.ts onRequest). Scout asks it
//    once, right after the connection is made, as a second confirmation.
//
// THE REGULAR ACCOUNT AS THE PAYER (phase 32, slice p32-3b; payer 'regular',
// run.mjs --payer regular, Path 2 only). Scout then proposes only
// eth_signTypedData_v4, the one method Path 2 needs and the only one of
// Scout's methods the app offers on a regular-account connection
// (WC_SUPPORTED_METHODS), and never sends wallet_getCapabilities. With that
// proposal the methods the wallet grants can no longer tell the two kinds
// apart: the library grants the methods that were asked for AND are offered
// (buildApprovedNamespaces in WalletConnect's "utils" package, version
// 2.25.0, src/namespaces.ts, "methodsToAdd"), so the app grants eth_signTypedData_v4 alone whichever
// kind the user chose. What Scout relies on instead, in order:
//  1. the session: Ethereum Sepolia only, exactly one account (the one
//     --account names, when given), eth_signTypedData_v4 granted, and none of
//     wallet_sendCalls, wallet_getCallsStatus and wallet_getCapabilities
//     granted (the app never grants a method it was not asked for, so a
//     wallet that grants them is not behaving as the app does);
//  2. the code at the account: the run's read-only node is asked
//     eth_getCode at "latest" (readCode below). Code means a deployed smart
//     account, or a regular account with an EIP-7702 delegation; either is
//     refused, and the connection is ended;
//  3. the signature: exactly 65 bytes, the length of a regular account's
//     signature (r, s, v). A smart account that is not yet deployed has no
//     code, so it passes 2, but the app signs for it in a longer form (the
//     ERC-1271 envelope wrapped in ERC-6492, by the app's own words on the
//     connection sheet, WcApprovalSheet.tsx); such a signature is not handed
//     to the shop.
// A wallet that lies about these facts can make Scout believe it is paying
// with a regular account; it gains nothing beyond what the user then signs
// on the phone. Scout sends only the one authorisation of the exact amount to
// the exact payee, and the shop does not take Scout's word: the engine
// (verifyX402Payment) reads the code at the payer itself, verifies a payer
// without code by recovering the signer and a payer with code by ERC-1271,
// and the token decides again when the settlement is included.
//
// Nothing is retried. A request that ends without the wallet's answer (a
// time limit, a dropped connection, a session the wallet ended, an answer of
// the wrong shape) ends with one plain sentence, because sending it again
// could show the user a second card.
//
// What such a refusal says about the request (phase 32, slice p32-7e, from
// pass p32-7d's finding 1). A request that was handed to the library and
// ended without the wallet's answer may still be acted on by the phone: it
// lives on the wallet's side until its expiry (requestExpirySeconds below),
// and a payment approved before then is still sent. Such a refusal carries
// `unanswered: true` (and `interrupted: true` when the run was interrupted),
// and one that ends with an answer the program cannot use carries
// `unusable: true`, so that the body can say that the wallet may still have
// acted, in place of saying that it did not, and look for a payment on the
// chain (agent/payment-search.mjs). A refusal the wallet itself gave (its
// JSON-RPC error) and a request that was never handed over carry neither.

/** Ethereum Sepolia, the only chain this demonstration uses (CAIP-2). */
export const SEPOLIA = 'eip155:11155111';
const SEPOLIA_HEX = '0xaa36a7';

/** The methods Scout's body sends through the wallet seam (body.mjs). */
export const BODY_METHODS = Object.freeze(['eth_signTypedData_v4', 'wallet_sendCalls', 'wallet_getCallsStatus']);

/**
 * The one method the connection itself sends, once, right after the wallet
 * has approved it: wallet_getCapabilities, which the wallet answers by itself
 * on a smart-account connection, to confirm the kind of account.
 */
export const CONNECTION_METHODS = Object.freeze(['wallet_getCapabilities']);

/** Everything Scout asks the wallet to allow, and nothing more. */
export const REQUESTED_METHODS = Object.freeze([...BODY_METHODS, ...CONNECTION_METHODS]);

/** Scout listens to no events of the wallet (the body uses none). */
export const REQUESTED_EVENTS = Object.freeze([]);

/**
 * What Scout tells the wallet about itself. The wallet shows the name, the
 * address and the description on its "Connection request" sheet, marked as
 * what the app says about itself (describeVerifyContext in
 * app/src/wallet/walletconnect.ts). The names are the demonstration's made-up
 * ones. The address is under ".example", a top-level name reserved for
 * examples (RFC 2606) that never belongs to a real site, so no real site is
 * named. No icon is given: the app draws none, and an icon address is
 * something a wallet might fetch.
 */
export const SCOUT_METADATA = Object.freeze({
  name: 'Scout (personal agent, demonstration)',
  description:
    'A demonstration on a test network: Scout, a personal agent, buys at Bark & Mortar, the shop of Shiba Supply Co. ' +
    'All three names are made up, and this name is what the app says about itself.',
  url: 'https://scout.shiba-supply-co.example',
  icons: Object.freeze([]),
});

/**
 * The proposal Scout sends: Ethereum Sepolia only, the methods above, no
 * events. Everything is "optional": the library moves "required" namespaces
 * into "optional" ones before sending (engine.ts, connect, "requiredNamespaces
 * are deprecated"), so the app receives every proposal that way.
 */
export const SESSION_PROPOSAL = Object.freeze({
  optionalNamespaces: Object.freeze({
    eip155: Object.freeze({ chains: Object.freeze([SEPOLIA]), methods: REQUESTED_METHODS, events: REQUESTED_EVENTS }),
  }),
});

/** The kinds of account Scout can pay with: the smart account (the default) or the regular account (Path 2 only). */
export const PAYER_KINDS = Object.freeze(['smart', 'regular']);

/** The methods the app offers only on a connection made as the smart account (WC_5792_METHODS in app/src/wallet/walletconnect.ts). */
export const SMART_ONLY_METHODS = Object.freeze(['wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_getCapabilities']);

/** Everything Scout asks the wallet to allow when it pays with the regular account: the one signature of Path 2. */
export const REGULAR_ACCOUNT_METHODS = Object.freeze(['eth_signTypedData_v4']);

/** The proposal Scout sends when it pays with the regular account: as SESSION_PROPOSAL, with that one method. */
export const REGULAR_SESSION_PROPOSAL = Object.freeze({
  optionalNamespaces: Object.freeze({
    eip155: Object.freeze({ chains: Object.freeze([SEPOLIA]), methods: REGULAR_ACCOUNT_METHODS, events: REQUESTED_EVENTS }),
  }),
});

/**
 * Everything Scout asks the wallet to allow when it pays with the smart
 * account by Path 2 only (phase 32, slice p32-6g, from pass p32-5e's finding
 * 4): the one signature Path 2 sends, and wallet_getCapabilities, which the
 * connection sends once to learn that the account is the smart account. Path
 * 2 never sends wallet_sendCalls or wallet_getCallsStatus, so they are not
 * asked for. The kind of the account is still told apart as before: the app
 * offers wallet_getCapabilities only on a connection made as the smart
 * account (WC_5792_METHODS), so a connection made as the regular account
 * grants eth_signTypedData_v4 alone, which checkSession reads as a
 * regular-account connection; and the wallet's own answer to
 * wallet_getCapabilities is the second confirmation.
 */
export const SMART_PATH2_METHODS = Object.freeze(['eth_signTypedData_v4', 'wallet_getCapabilities']);

/**
 * The methods a connection asks the wallet to allow, for the kind of payer
 * and the paths of the run (phase 32, slice p32-6g): no more than the run can
 * send, plus what it needs to learn the kind of the account.
 *  - The regular account (Path 2 only): eth_signTypedData_v4
 *    (REGULAR_ACCOUNT_METHODS); the kind is learned from the node (the code at
 *    the account), not from the wallet.
 *  - The smart account, with Path 1 among the paths: the four methods of
 *    REQUESTED_METHODS, as before this slice.
 *  - The smart account, Path 2 only: SMART_PATH2_METHODS.
 *
 * @param {'smart' | 'regular'} [payer]
 * @param {Array<1|2>} [paths] the paths the run buys by (default both, which asks as before this slice)
 */
export function requestedMethodsFor(payer = 'smart', paths = [1, 2]) {
  if (!PAYER_KINDS.includes(payer)) throw new Error(`The payer is the smart or the regular account, not ${JSON.stringify(payer)}.`);
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => p === 1 || p === 2)) {
    throw new Error(`The paths are a non-empty list of 1 and 2, not ${JSON.stringify(paths)}.`);
  }
  if (payer === 'regular') return REGULAR_ACCOUNT_METHODS;
  return paths.includes(1) ? REQUESTED_METHODS : SMART_PATH2_METHODS;
}

/** The proposal for a kind of payer and the paths of the run (see requestedMethodsFor). */
export function proposalFor(payer = 'smart', paths = [1, 2]) {
  const methods = requestedMethodsFor(payer, paths);
  if (methods === REGULAR_ACCOUNT_METHODS) return REGULAR_SESSION_PROPOSAL;
  if (methods === REQUESTED_METHODS) return SESSION_PROPOSAL;
  return { optionalNamespaces: { eip155: { chains: [SEPOLIA], methods: [...methods], events: [...REQUESTED_EVENTS] } } };
}

/** The length of a regular account's signature: r, s and v (65 bytes). */
export const REGULAR_SIGNATURE_BYTES = 65;

/**
 * The time limits, in milliseconds. Each request to the wallet goes out once;
 * when its limit passes, it ends with a sentence and is not sent again.
 */
export const TIME_LIMITS = Object.freeze({
  /** For the relay to accept the proposal, so that the pairing link exists. */
  publishProposalMs: 30_000,
  /** For the user to paste the link and approve the connection: the link's own lifetime (FIVE_MINUTES, wc_sessionPropose in sign-client src/constants/engine.ts). */
  approvalMs: 300_000,
  /** For a request the user must read and approve with a fingerprint (a signature, a payment). */
  userRequestMs: 300_000,
  /** For a question the wallet answers by itself (wallet_getCallsStatus, wallet_getCapabilities). */
  readRequestMs: 60_000,
  /** For a connection kept from an earlier run to answer a ping. */
  pingMs: 30_000,
  /** How long the relay connection may be down, while a request waits, before the request ends. */
  reconnectGraceMs: 30_000,
  /** For ending the session at the end of a run. */
  endSessionMs: 10_000,
});

/** The library's lower bound for a request's expiry, in seconds (SESSION_REQUEST_EXPIRY_BOUNDARIES.min). */
export const LIBRARY_MIN_EXPIRY_SECONDS = 300;

/**
 * The expiry this program gives a request whose own time limit is `limitMs`,
 * in seconds: 30 seconds after the limit, and never below the library's lower
 * bound. Read in WalletConnect's sign client, version 2.25.0, as installed
 * for the app (the TypeScript source carried in the sign client package's
 * dist/index.cjs.map under app/node_modules; this file does not name the
 * package itself, see walletconnect-client.mjs):
 *  - src/constants/engine.ts, line 67: a request's default lifetime is
 *    FIVE_MINUTES * 3 (900 seconds), used when no expiry is given (engine.ts,
 *    request, line 709); this program always gives one;
 *  - src/constants/engine.ts, lines 138 to 141: SESSION_REQUEST_EXPIRY_BOUNDARIES,
 *    300 seconds to seven days, checked by validateRequestExpiry
 *    (engine.ts, lines 3219 to 3226), which isValidRequest calls;
 *  - src/controllers/engine.ts, lines 717 to 720: the connecting app's own
 *    wait for the answer is a delayed promise of exactly that expiry, which
 *    rejects with "Request expired. Please try again." (utils src/misc.ts,
 *    createDelayedPromise, lines 308 to 331);
 *  - src/controllers/engine.ts, lines 739 and 761: the request carries
 *    `expiryTimestamp`, its moment of expiry; on the wallet's side the
 *    library sets its expirer to that moment (setPendingSessionRequest, lines
 *    1670 to 1676) and, when it passes (the expirer's handler, lines 2773
 *    to 2776), deletes the pending request and emits
 *    session_request_expire (deletePendingSessionRequest, lines 1617 to
 *    1632), on which the app drops the request from its queue
 *    (app/src/wallet/wc-controller.ts, onRequestExpire and dropExpired).
 * So the phone can show a request until this expiry, 30 seconds after the
 * program has stopped waiting, and the app carries on with a request the
 * user has approved whether or not the program still waits for it (in pass
 * p32-7d a payment approved 77 seconds before the program's limit was sent
 * and included, and its answer came too late). The program's own limit is
 * kept below this expiry, so that its plain sentence, not the library's,
 * ends the wait; the body instead looks for a payment whose answer did not
 * arrive (agent/payment-search.mjs) until this expiry plus a margin.
 */
export function requestExpirySeconds(limitMs) {
  return Math.max(LIBRARY_MIN_EXPIRY_SECONDS, Math.ceil(limitMs / 1000) + 30);
}

/** How the body waits for a payment to be included (wallet_getCallsStatus every 3 seconds, at most 60 times). */
export const STATUS_POLLS = Object.freeze({ attempts: 60, intervalMs: 3000 });

/** The wallet's error code for "User disconnected." (USER_DISCONNECTED in the library's utils src/errors.ts). */
export const USER_DISCONNECTED_CODE = 6000;

const USER_METHODS = new Set(['eth_signTypedData_v4', 'wallet_sendCalls']);
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The label of the smart-account choice on the app's sheet: "Smart account ({type})" with aaAccountTypeLabel('kernel-v3.3'). */
export const SMART_ACCOUNT_CHOICE = 'Smart account (Kernel v3.3 (ERC-7579))';

export function regularAccountSentence(account, ended) {
  return (
    `The wallet connected Scout to its regular account${account ? ` (${account})` : ''}, but this demonstration needs the smart account. ` +
    (ended
      ? 'Scout has ended that connection. '
      : 'Scout tried to end that connection; if the phone still lists it under Connected apps, disconnect it there. ') +
    `Run again, paste the new link, and on the phone's "Connection request" sheet, under "Connect as", tap "${SMART_ACCOUNT_CHOICE}" before "Approve connection".`
  );
}

/** The label of the regular-account choice on the app's sheet, which is also its default (app/src/components/WcApprovalSheet.tsx, ProposalBody). */
export const REGULAR_ACCOUNT_CHOICE = 'Regular account (EOA)';

const ENDED = 'Scout has ended that connection. ';
const NOT_ENDED = 'Scout tried to end that connection; if the phone still lists it under Connected apps, disconnect it there. ';

/** What to do on the phone to connect the regular account, for the sentences below and the run's pairing instructions. */
export const REGULAR_ACCOUNT_STEPS =
  `on the phone's "Connection request" sheet, under "Connect as", leave "${REGULAR_ACCOUNT_CHOICE}" chosen (it is the default; tap it if the smart account is chosen) before "Approve connection"`;

/**
 * The refusal of a connection made as the smart account (or as an account
 * with contract code) when the run pays with the regular account.
 * `why` says what showed it.
 */
export function smartAccountSentence(account, ended, why) {
  return (
    `The wallet connected Scout to ${account ? `the account ${account}` : 'an account'}, but ${why}, and this run pays with the regular account (--payer regular). ` +
    (ended ? ENDED : NOT_ENDED) +
    `Run again, paste the new link, and ${REGULAR_ACCOUNT_STEPS}. A regular account upgraded with EIP-7702 has code too and cannot pay as a regular account here.`
  );
}

/**
 * The refusal of a connection whose account is not the one --account names
 * (phase 32, slice p32-3d; before it the sentence always said "make the right
 * account active", which was wrong advice when the right account was active
 * and the other entry of "Connect as" had been chosen, as pass p32-3c saw).
 *
 *  - Paying with the regular account: the granted methods cannot tell the two
 *    kinds of connection apart (Scout asks for one method, which the app
 *    grants to either), so the sentence names both causes, another active
 *    account and the smart-account choice, and what to do.
 *  - Paying with the smart account, and the connection lacks only methods the
 *    app offers only on a smart-account connection: it was made as the
 *    regular account, so the sentence says that the regular-account choice
 *    was left chosen.
 *  - Paying with the smart account, and every method was granted: it was made
 *    as a smart account, so another account was active.
 *  - Anything else: the earlier sentence.
 * Every one of these connections is still refused and ended by the caller.
 */
export function accountMismatchSentence(account, expectedAccount, payer, methods, missing) {
  const opening = `The wallet connected the account ${account}, but this run expects ${expectedAccount} (the --account option)`;
  if (payer === 'regular') {
    return (
      `${opening}, the regular account it pays with. Another account was active on the phone, or "${SMART_ACCOUNT_CHOICE}" was chosen under "Connect as" ` +
      '(the smart account has an address of its own, not the regular account\'s), or both. ' +
      `Run again, paste the new link, make the account whose regular address is ${expectedAccount} the active account, and ${REGULAR_ACCOUNT_STEPS}.`
    );
  }
  if (missing.length === 0) {
    return `${opening}, the smart account it pays with. The connection was made as a smart account, so another account was active on the phone: make the owner of ${expectedAccount} the active account before connecting.`;
  }
  if (methods.includes('eth_signTypedData_v4') && missing.every((m) => SMART_ONLY_METHODS.includes(m))) {
    return (
      `${opening}, the smart account it pays with. The connection does not allow ${missing.join(', ')}, which Shiba Wallet offers only on a connection made as the smart account, ` +
      `so it was made as the regular account: "${REGULAR_ACCOUNT_CHOICE}" (the default) was left chosen under "Connect as". ` +
      `Run again, paste the new link, make sure the owner of ${expectedAccount} is the active account, and on the phone's "Connection request" sheet, under "Connect as", tap "${SMART_ACCOUNT_CHOICE}" before "Approve connection".`
    );
  }
  return `${opening}. On the phone, make the right account active before connecting.`;
}

function plainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A rejection that carries the wallet's own JSON-RPC error (not an error of the library or of this program). */
function isWalletError(error) {
  return plainObject(error) && !(error instanceof Error) && Number.isInteger(error.code) && typeof error.message === 'string';
}

function seconds(ms) {
  return Math.round(ms / 1000);
}

function minutesOrSeconds(ms) {
  const s = seconds(ms);
  return s >= 120 && s % 60 === 0 ? `${s / 60} minutes` : `${s} seconds`;
}

function refusal(code, message, flags = {}) {
  return { ok: false, code, message, ...flags };
}

/** The flag of a request that was handed over and ended without the wallet's answer. */
const UNANSWERED = Object.freeze({ unanswered: true });

/** Checks the shape of a wallet's result for one method; answers null when it is usable, or what is wrong. */
export function resultProblem(method, result) {
  if (method === 'eth_signTypedData_v4') {
    if (typeof result !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(result)) return 'a signature must be 0x-hex';
    if (result.length < 2 + 2 * 65) return 'the signature is shorter than 65 bytes';
    return null;
  }
  if (method === 'wallet_sendCalls') {
    if (!plainObject(result) || typeof result.id !== 'string' || result.id === '') return 'the answer must be an object with a batch id';
    return null;
  }
  if (method === 'wallet_getCallsStatus') {
    if (!plainObject(result) || !Number.isInteger(result.status)) return 'the answer must be an object with a whole-number status';
    if (result.status === 200 || result.status === 500) {
      const hash = Array.isArray(result.receipts) ? result.receipts[0]?.transactionHash : undefined;
      if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return 'an included batch must come with a receipt holding its transaction hash';
    }
    return null;
  }
  if (method === 'wallet_getCapabilities') {
    if (!plainObject(result)) return 'the answer must be an object';
    return null;
  }
  return 'the program does not use this method';
}

/**
 * Checks a settled session against what Scout asked for. Answers
 * { ok: true, account } or { ok: false, regular, smart, account, reason }:
 * `regular` when a run that pays with the smart account got a
 * regular-account connection, `smart` when a run that pays with the regular
 * account got a session that grants a smart-account method (both with
 * reason null: the caller says it), otherwise reason is the sentence.
 *
 * @param {object} session the library's session (SessionTypes.Struct)
 * @param {{ expectedAccount?: string | null, nowSeconds: number, payer?: 'smart' | 'regular', paths?: Array<1|2> }} context
 *   `paths`: the paths of the run (default both); the methods the session must grant are requestedMethodsFor(payer, paths)
 */
export function checkSession(session, { expectedAccount = null, nowSeconds, payer = 'smart', paths = [1, 2] }) {
  if (!PAYER_KINDS.includes(payer)) throw new Error(`The payer is the smart or the regular account, not ${JSON.stringify(payer)}.`);
  const requested = requestedMethodsFor(payer, paths);
  const kindWords = payer === 'regular' ? 'the regular account' : 'the smart account';
  const namespaces = session?.namespaces;
  if (!plainObject(namespaces)) return { ok: false, regular: false, account: null, reason: 'The wallet settled the connection without saying what it allows.' };
  const keys = Object.keys(namespaces);
  if (keys.length !== 1 || keys[0] !== 'eip155') {
    return { ok: false, regular: false, account: null, reason: `The wallet granted ${keys.join(', ') || 'nothing'}, where Scout asked for Ethereum (eip155) only.` };
  }
  const granted = namespaces.eip155;
  const accounts = Array.isArray(granted?.accounts) ? granted.accounts : [];
  const chains = Array.isArray(granted?.chains) ? granted.chains : accounts.map((a) => String(a).split(':').slice(0, 2).join(':'));
  const otherChains = [...new Set(chains.filter((c) => c !== SEPOLIA))];
  if (otherChains.length > 0 || !chains.includes(SEPOLIA)) {
    return {
      ok: false,
      regular: false,
      account: null,
      reason:
        `The wallet connected on ${[...new Set(chains)].join(', ') || 'no chain'}, but this demonstration runs on Ethereum Sepolia (${SEPOLIA}) only. ` +
        'On the phone, turn on Sepolia test mode in Settings, Developer, then run again.',
    };
  }
  if (accounts.length !== 1) {
    return { ok: false, regular: false, account: null, reason: `The wallet connected ${accounts.length} accounts; Scout expects exactly one, ${kindWords}, on Ethereum Sepolia.` };
  }
  const parts = String(accounts[0]).split(':');
  const account = parts[2];
  if (parts.length !== 3 || `${parts[0]}:${parts[1]}` !== SEPOLIA || !ADDRESS.test(account ?? '')) {
    return { ok: false, regular: false, account: null, reason: `The wallet connected the account "${accounts[0]}", which is not an address on Ethereum Sepolia.` };
  }
  const methods = Array.isArray(granted?.methods) ? granted.methods : [];
  const missing = requested.filter((m) => !methods.includes(m));
  if (expectedAccount && account.toLowerCase() !== expectedAccount.toLowerCase()) {
    return { ok: false, regular: false, account, reason: accountMismatchSentence(account, expectedAccount, payer, methods, missing) };
  }
  if (payer === 'regular' && missing.length === 0) {
    // Scout did not ask for these, and the app grants only what it was asked for.
    const smartGranted = SMART_ONLY_METHODS.filter((m) => methods.includes(m));
    if (smartGranted.length > 0) return { ok: false, regular: false, smart: true, account, granted: smartGranted, reason: null };
  }
  if (missing.length > 0) {
    if (payer === 'smart' && methods.includes('eth_signTypedData_v4') && missing.every((m) => SMART_ONLY_METHODS.includes(m))) {
      return { ok: false, regular: true, account, reason: null };
    }
    return {
      ok: false,
      regular: false,
      account,
      reason: `The wallet did not allow ${missing.join(', ')}, which Scout needs. It allowed: ${methods.join(', ') || 'nothing'}.`,
    };
  }
  if (typeof session.expiry === 'number' && session.expiry <= nowSeconds) {
    return { ok: false, regular: false, account, reason: 'The connection the wallet settled has already expired.' };
  }
  return { ok: true, account };
}

/** The wallet's answer to wallet_getCapabilities says "atomic batches supported" on Ethereum Sepolia: the app's answer for a smart account. */
export function capabilitiesSaySmartAccount(result) {
  return plainObject(result) && plainObject(result[SEPOLIA_HEX]) && result[SEPOLIA_HEX].atomic?.status === 'supported';
}

/**
 * Makes the connection and answers the wallet seam over it.
 *
 * @param {object} options
 * @param {object} options.client WalletConnect's client for a connecting app (or the checks' stand-in)
 * @param {(link: string) => void | Promise<void>} [options.onPairingLink] told the pairing link to show the presenter
 * @param {(event: { text: string }) => void} [options.onEvent] told what the connection does
 * @param {string | null} [options.expectedAccount] the account the session must connect, when the caller knows it: the
 *   smart account, or with payer 'regular' the regular account
 * @param {boolean} [options.reuseStored] first look for a connection the client has kept from an earlier run
 * @param {AbortSignal} [options.signal] ends the waiting when the run is interrupted
 * @param {object} [options.limits] TIME_LIMITS, or shorter ones for the checks
 * @param {{ setTimeout: Function, clearTimeout: Function }} [options.timers]
 * @param {() => number} [options.clock] Unix seconds
 * @param {'smart' | 'regular'} [options.payer] the kind of account Scout pays with: the smart account (the default)
 *   or the regular account (Path 2 only; see the header)
 * @param {((address: string) => Promise<unknown>) | null} [options.readCode] with payer 'regular' (required there):
 *   asks the run's read-only node for the code at an address (eth_getCode at "latest"); answers its hex
 * @param {Array<1|2>} [options.paths] the paths the run takes (default both): the connection asks only for the
 *   methods those paths send, plus what it needs to learn the kind of the account (requestedMethodsFor)
 * @returns {Promise<{ ok: true, wallet: object } | { ok: false, reason: string }>}
 */
export async function connectWalletConnectWallet({
  client,
  onPairingLink = () => {},
  onEvent = () => {},
  expectedAccount = null,
  reuseStored = false,
  signal = null,
  limits = TIME_LIMITS,
  timers = { setTimeout, clearTimeout },
  clock = () => Math.floor(Date.now() / 1000),
  payer = 'smart',
  readCode = null,
  paths = [1, 2],
}) {
  if (!PAYER_KINDS.includes(payer)) throw new Error(`The payer is the smart or the regular account, not ${JSON.stringify(payer)}.`);
  requestedMethodsFor(payer, paths); // refuses a malformed list of paths before anything is sent
  const regularPayer = payer === 'regular';
  if (regularPayer && typeof readCode !== 'function') throw new Error('A run that pays with the regular account needs readCode, to ask the node for the code at the connected account.');
  const kindWords = regularPayer ? 'the regular account' : 'the smart account';
  const say = (text) => onEvent({ text });
  /** Every request the connection sent to the client, in order (for the story and the checks). */
  const sent = [];
  const pending = new Set();
  let session = null;
  let ended = null; // the sentence that says why this program stopped using the connection
  let gone = null; // the sentence that says why the connection no longer exists (the wallet ended it, it expired, the relay failed)
  let relayDown = null; // { fatal, graceTimer } while the relay connection is down
  const listeners = [];

  function listen(target, event, handler) {
    target.on(event, handler);
    listeners.push(() => target.off(event, handler));
  }

  function settleAll(answer) {
    for (const entry of [...pending]) entry.finish(answer);
  }

  function endWith(sentence) {
    if (!ended) ended = sentence;
    settleAll(refusal(null, sentence, UNANSWERED));
  }

  function goneWith(sentence) {
    if (!gone) gone = sentence;
    endWith(sentence);
  }

  const interruptedSentence = 'The run was interrupted; the program sends nothing more to the wallet. If the phone still shows a request, decline it there.';

  const droppedSentence = () =>
    `The connection to WalletConnect's relay dropped and did not come back within ${seconds(limits.reconnectGraceMs)} seconds. ` +
    'The wallet may still show the request: decline it on the phone. The program does not send it again.';
  const fatalSentence =
    "The connection to WalletConnect's relay failed and the library closed it. " +
    'The wallet may still show the request: decline it on the phone. The program does not send it again; run again to pair anew.';
  const endedByWalletSentence =
    'The wallet ended the connection before answering (on the phone: Connected apps, Disconnect, or the wallet removed it). ' +
    'The program does not send the request again; run again to pair anew.';

  // The relay connection. After a drop the library reconnects by itself (it
  // schedules transportOpen in onProviderDisconnect), and the relay keeps
  // messages for a while, so a waiting request is given a grace period before
  // it ends. After a fatal error the library closes the connection for good.
  listen(client.core.relayer, 'relayer_disconnect', () => {
    if (relayDown || ended) return;
    relayDown = { fatal: false, graceTimer: null };
    say("The connection to WalletConnect's relay dropped; the library is reconnecting.");
    relayDown.graceTimer = timers.setTimeout(() => {
      if (relayDown) settleAll(refusal(null, droppedSentence(), UNANSWERED));
    }, limits.reconnectGraceMs);
  });
  listen(client.core.relayer, 'relayer_connect', () => {
    if (!relayDown || relayDown.fatal) return;
    timers.clearTimeout(relayDown.graceTimer);
    relayDown = null;
    say("The connection to WalletConnect's relay is back.");
  });
  listen(client.core.relayer, 'relayer_error', () => {
    if (relayDown?.graceTimer) timers.clearTimeout(relayDown.graceTimer);
    relayDown = { fatal: true, graceTimer: null };
    goneWith(fatalSentence);
  });
  const ownTopic = (event) => session && event?.topic === session.topic;
  listen(client, 'session_delete', (event) => {
    if (ownTopic(event)) goneWith(endedByWalletSentence);
  });
  listen(client, 'session_expire', (event) => {
    if (ownTopic(event)) goneWith('The connection with the wallet expired. The program does not send the request again; run again to pair anew.');
  });
  listen(client, 'session_update', (event) => {
    if (ownTopic(event)) endWith('The wallet changed what this connection allows. The program stops using it; run again to pair anew.');
  });

  // An interruption ends every waiting request at once; the session itself is
  // ended by the caller (wallet.end), which still can.
  if (signal) {
    const onInterrupt = () => settleAll(refusal(null, interruptedSentence, { unanswered: true, interrupted: true }));
    signal.addEventListener('abort', onInterrupt, { once: true });
    listeners.push(() => signal.removeEventListener('abort', onInterrupt));
  }

  function unlisten() {
    for (const off of listeners.splice(0)) {
      try {
        off();
      } catch {
        // A client that cannot remove a listener keeps it; nothing else depends on it.
      }
    }
    if (relayDown?.graceTimer) timers.clearTimeout(relayDown.graceTimer);
  }

  /** Waits for a promise, a time limit and the interruption, whichever comes first. */
  function race(promise, ms, onTimeout) {
    return new Promise((resolve) => {
      let done = false;
      const timer = timers.setTimeout(() => {
        if (done) return;
        done = true;
        resolve(onTimeout());
      }, ms);
      const onAbort = () => {
        if (done) return;
        done = true;
        timers.clearTimeout(timer);
        resolve({ interrupted: true });
      };
      if (signal?.aborted) onAbort();
      signal?.addEventListener?.('abort', onAbort, { once: true });
      Promise.resolve(promise).then(
        (value) => {
          if (done) return;
          done = true;
          timers.clearTimeout(timer);
          signal?.removeEventListener?.('abort', onAbort);
          resolve({ value });
        },
        (error) => {
          if (done) return;
          done = true;
          timers.clearTimeout(timer);
          signal?.removeEventListener?.('abort', onAbort);
          resolve({ error });
        },
      );
      // A promise that loses the race may still reject later; that is not an
      // unhandled rejection.
      Promise.resolve(promise).catch(() => undefined);
    });
  }

  /** One request to the wallet, sent once. Answers in the seam's shape. */
  function send(method, params, { chainId = SEPOLIA } = {}) {
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const entry = {
        method,
        finish(answer) {
          if (done) return;
          done = true;
          if (timer !== null) timers.clearTimeout(timer);
          pending.delete(entry);
          resolve(answer);
        },
      };
      if (ended) return entry.finish(refusal(null, ended));
      if (signal?.aborted) return entry.finish(refusal(null, interruptedSentence));
      const limit = USER_METHODS.has(method) ? limits.userRequestMs : limits.readRequestMs;
      pending.add(entry);
      timer = timers.setTimeout(() => {
        entry.finish(
          refusal(
            null,
            USER_METHODS.has(method)
              ? `The wallet did not answer ${method} within ${minutesOrSeconds(limit)}. The request may still be showing on the phone: decline it there. The program does not send it again.`
              : `The wallet did not answer ${method} within ${minutesOrSeconds(limit)}. The program does not ask again.`,
            UNANSWERED,
          ),
        );
      }, limit);
      // The library's own expiry for the request is set a little after this
      // program's limit, so that the plain sentence below is what ends it.
      const expiry = requestExpirySeconds(limit);
      sent.push({ method, chainId });
      let answer;
      try {
        answer = client.request({ topic: session.topic, chainId, request: { method, params }, expiry });
      } catch (error) {
        entry.finish(refusal(null, `The program could not send ${method} to the wallet through WalletConnect's relay: ${error?.message ?? String(error)}`));
        return;
      }
      Promise.resolve(answer).then(
        (result) => {
          const problem = resultProblem(method, result);
          entry.finish(problem ? refusal(null, `The wallet answered ${method} with something the program cannot use: ${problem}.`, { unusable: true }) : { ok: true, result });
        },
        (error) => {
          if (isWalletError(error)) {
            if (error.code === USER_DISCONNECTED_CODE) {
              goneWith(endedByWalletSentence);
              entry.finish(refusal(null, endedByWalletSentence, UNANSWERED));
              return;
            }
            entry.finish(refusal(error.code, error.message.trim() || `The wallet refused without giving a reason (code ${error.code}).`));
            return;
          }
          entry.finish(refusal(null, `The program got no answer to ${method} through WalletConnect's relay: ${error?.message ?? String(error)}`, UNANSWERED));
        },
      );
    });
  }

  /** Ends the session with the wallet (best effort, with a time limit). Answers true when the library confirmed it. */
  async function disconnect(reason) {
    if (!session) return false;
    const outcome = await race(
      Promise.resolve().then(() => client.disconnect({ topic: session.topic, reason: { code: USER_DISCONNECTED_CODE, message: reason } })),
      limits.endSessionMs,
      () => ({ timedOut: true }),
    );
    return 'value' in outcome;
  }

  /** Closes the library's connection to the relay and stops its timer (best effort). */
  async function closeTransport() {
    try {
      client.core.heartbeat.stop();
    } catch {
      // Nothing to stop.
    }
    await race(Promise.resolve().then(() => client.core.relayer.transportClose()), limits.endSessionMs, () => ({ timedOut: true }));
  }

  async function fail(reason) {
    unlisten();
    await closeTransport();
    return { ok: false, reason };
  }

  /** Checks a settled session; on a problem ends it and answers the sentence. */
  async function accept(candidate) {
    const checked = checkSession(candidate, { expectedAccount, nowSeconds: clock(), payer, paths });
    if (checked.ok) return { ok: true, account: checked.account };
    session = candidate;
    const confirmed = await disconnect(
      checked.regular
        ? 'Scout needs the smart account; this connection was made as the regular account.'
        : checked.smart
          ? 'Scout pays with the regular account; this connection allows smart-account methods.'
          : 'Scout cannot use this connection.',
    );
    session = null;
    if (checked.regular) return { ok: false, reason: regularAccountSentence(checked.account, confirmed) };
    if (checked.smart) {
      return {
        ok: false,
        reason: smartAccountSentence(checked.account, confirmed, `it allowed ${checked.granted.join(', ')}, which Scout did not ask for and which Shiba Wallet offers only on a connection made as the smart account`),
      };
    }
    return { ok: false, reason: `${checked.reason} ${confirmed ? 'Scout has ended that connection.' : 'Scout tried to end that connection; if the phone still lists it under Connected apps, disconnect it there.'}` };
  }

  /** The second confirmation: the wallet's own answer to wallet_getCapabilities. */
  async function confirmSmartAccount(account) {
    const answer = await send('wallet_getCapabilities', [account, [SEPOLIA_HEX]]);
    if (answer.ok && capabilitiesSaySmartAccount(answer.result)) return { ok: true };
    const confirmed = await disconnect('Scout needs the smart account.');
    if (answer.ok) return { ok: false, reason: regularAccountSentence(account, confirmed) };
    return {
      ok: false,
      reason: `Scout could not confirm that the wallet connected its smart account: ${answer.message} ${confirmed ? 'Scout has ended that connection.' : 'Scout tried to end that connection; if the phone still lists it under Connected apps, disconnect it there.'}`,
    };
  }

  /**
   * With payer 'regular', in place of the second confirmation: the node is
   * asked for the code at the connected account. No code: a regular account
   * (or a smart account not yet deployed, whose longer signature is refused
   * later). Code: a deployed smart account, or a regular account with an
   * EIP-7702 delegation; the connection is ended.
   */
  async function confirmRegularAccount(account) {
    let code;
    let problem = null;
    try {
      code = await readCode(account);
      if (typeof code !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(code)) problem = 'the node did not answer with hex bytes';
    } catch (error) {
      problem = error?.message ?? String(error);
    }
    if (!problem && code === '0x') {
      say(`The node reports no contract code at ${account}: a regular account, as this run needs.`);
      return { ok: true };
    }
    const confirmed = await disconnect(problem ? 'Scout could not confirm the regular account.' : 'Scout pays with the regular account; this account has contract code.');
    if (problem) {
      return {
        ok: false,
        reason: `Scout could not ask the node whether ${account} has contract code (${problem}), so it cannot tell whether the wallet connected the regular account. ${confirmed ? ENDED : NOT_ENDED}Run again.`,
      };
    }
    return {
      ok: false,
      reason: smartAccountSentence(account, confirmed, `the node reports contract code at that address (${(code.length - 2) / 2} bytes), so it is a smart account (the "Smart account" choice was tapped) or a regular account upgraded with EIP-7702`),
    };
  }

  /** The confirmation of the account's kind, after the session itself was checked. */
  const confirmKind = (account) => (regularPayer ? confirmRegularAccount(account) : confirmSmartAccount(account));

  // ---------------------------------------------------------------------------
  // A connection kept from an earlier run, when the caller asked for one
  // ---------------------------------------------------------------------------

  let reused = false;
  if (reuseStored) {
    const stored = (client.session.getAll() ?? [])
      .filter((s) => s?.self?.metadata?.name === SCOUT_METADATA.name && typeof s.expiry === 'number' && s.expiry > clock() + 60)
      .sort((a, b) => b.expiry - a.expiry);
    let chosen = null;
    for (const candidate of stored) {
      const checked = checkSession(candidate, { expectedAccount, nowSeconds: clock(), payer, paths });
      if (!checked.ok || chosen) {
        // Not usable, or one is already chosen: ended, so that no stale
        // connection stays listed on the phone.
        session = candidate;
        await disconnect('Scout no longer uses this connection.');
        session = chosen;
        continue;
      }
      say(`Found a connection kept from an earlier run, to ${checked.account}; asking the wallet whether it still has it.`);
      session = candidate;
      const ping = await race(Promise.resolve().then(() => client.ping({ topic: candidate.topic })), limits.pingMs, () => ({ timedOut: true }));
      if (ping.interrupted) return fail('The run was interrupted while Scout waited for the wallet.');
      if ('value' in ping) {
        const capable = await confirmKind(checked.account);
        if (!capable.ok) return fail(capable.reason);
        chosen = candidate;
        say('The wallet still has the kept connection; Scout uses it. No new pairing is needed.');
        continue;
      }
      say(
        ping.timedOut
          ? `The wallet did not answer within ${seconds(limits.pingMs)} seconds, so the kept connection is not used; Scout ends it and pairs anew.`
          : `The wallet did not confirm the kept connection (${ping.error?.message ?? 'no reason given'}); Scout ends it and pairs anew.`,
      );
      await disconnect('Scout no longer uses this connection.');
      session = null;
    }
    session = chosen;
    reused = chosen !== null;
  }

  // ---------------------------------------------------------------------------
  // A new pairing
  // ---------------------------------------------------------------------------

  if (!reused) {
    // A copy: the proposals of this module are frozen, and the library is handed an object of its own.
    const proposal = structuredClone(proposalFor(payer, paths));
    const published = await race(
      Promise.resolve().then(() => client.connect(proposal)),
      limits.publishProposalMs,
      () => ({ timedOut: true }),
    );
    if (published.interrupted) return fail('The run was interrupted before the pairing link was ready.');
    if (published.timedOut) return fail(`Scout could not reach WalletConnect's relay within ${seconds(limits.publishProposalMs)} seconds, so there is no pairing link. Check the network and the project id, then run again.`);
    if (published.error) return fail(`Scout could not start a connection through WalletConnect's relay: ${published.error?.message ?? String(published.error)}`);
    const { uri, approval } = published.value ?? {};
    if (typeof uri !== 'string' || !uri.startsWith('wc:') || !uri.includes('@2') || typeof approval !== 'function') {
      return fail('The WalletConnect library did not give a pairing link of the form "wc:…@2…".');
    }
    // approval() is called before the link is shown, so that the wallet's
    // answer is never missed (see the header).
    const settled = approval();
    Promise.resolve(settled).catch(() => undefined);
    await onPairingLink(uri);
    say(`Waiting up to ${minutesOrSeconds(limits.approvalMs)} for the wallet to approve the connection.`);
    const answer = await race(settled, limits.approvalMs, () => ({ timedOut: true }));
    if (answer.interrupted) return fail('The run was interrupted while Scout waited for the wallet to approve the connection.');
    if (answer.timedOut) return fail(`The wallet did not approve the connection within ${minutesOrSeconds(limits.approvalMs)}, and the pairing link has expired. Run again for a new link.`);
    if (answer.error) {
      if (isWalletError(answer.error)) return fail(`The wallet declined the connection: ${answer.error.message.trim() || `code ${answer.error.code}, no reason given`}`);
      return fail(`The connection was not made: ${answer.error?.message ?? String(answer.error)}`);
    }
    const accepted = await accept(answer.value);
    if (!accepted.ok) return fail(accepted.reason);
    session = answer.value;
    const capable = await confirmKind(accepted.account);
    if (!capable.ok) return fail(capable.reason);
  }

  const account = session.namespaces.eip155.accounts[0].split(':')[2];
  const grantedMethods = [...session.namespaces.eip155.methods];
  say(`Connected to ${typeof session.peer?.metadata?.name === 'string' ? `"${session.peer.metadata.name}"` : 'the wallet'} as ${kindWords} ${account} on Ethereum Sepolia.`);

  const wallet = {
    description: `Shiba Wallet over WalletConnect, as ${kindWords} ${account} on Ethereum Sepolia`,
    account,
    payer,
    reused,
    /** Every request this connection sent to the client, in order (method and chain only). */
    sent,
    get topic() {
      return session?.topic ?? null;
    },
    get endedBecause() {
      return ended;
    },
    /** Why the connection no longer exists, or null while it does. */
    get goneBecause() {
      return gone;
    },

    /** The wallet seam: the accounts of the session, as CAIP-10 ids. */
    async accounts() {
      return ended ? [] : [`${SEPOLIA}:${account}`];
    },

    /** The wallet seam: one request in, a result or a refusal out. Never sent twice. */
    async request({ chainId, method, params }) {
      if (chainId !== SEPOLIA) return refusal(null, `This connection serves only Ethereum Sepolia (${SEPOLIA}); the program did not send the request.`);
      if (!BODY_METHODS.includes(method)) return refusal(null, `The program does not send ${method} over this connection.`);
      if (!grantedMethods.includes(method)) return refusal(null, `The wallet did not allow ${method} on this connection; the program did not send it.`);
      const answer = await send(method, params, { chainId });
      if (regularPayer && method === 'eth_signTypedData_v4' && answer.ok && (answer.result.length - 2) / 2 !== REGULAR_SIGNATURE_BYTES) {
        // Not a regular account's signature (a smart account not yet deployed signs in a longer form). Withheld.
        return refusal(
          null,
          `The wallet's signature is ${(answer.result.length - 2) / 2} bytes long, not the ${REGULAR_SIGNATURE_BYTES} bytes of a regular account's signature, so the account it signed for is not a plain regular account ` +
            '(a smart account that is not yet deployed signs in a longer form). The program did not hand the signature to the shop.',
        );
      }
      return answer;
    },

    /**
     * Ends the run's use of the connection. With keep false (the default) the
     * session is ended with the wallet; with keep true it is left for a later
     * run (only when the caller keeps the client's state in a folder). Either
     * way every waiting request ends, and the relay connection is closed.
     * Answers what happened, in one sentence.
     */
    async end({ reason = "Scout's run ended.", keep = false } = {}) {
      // A connection whose terms the wallet changed is never kept.
      const keepIt = keep && !ended;
      endWith(keepIt ? 'The run ended; Scout sends nothing more to the wallet.' : `${reason} Scout ended the connection.`);
      let said;
      if (gone) said = `The connection had already ended: ${gone}`;
      else if (keepIt) said = 'The connection is kept for a later run; on the phone it stays under Connected apps until a run ends it or it is disconnected there.';
      else {
        const confirmed = await disconnect(reason);
        said = confirmed
          ? 'Scout ended the WalletConnect connection and told the wallet through the relay; the phone should no longer list it under Connected apps.'
          : `Scout could not confirm the end of the connection within ${seconds(limits.endSessionMs)} seconds; if the phone still lists it under Connected apps, disconnect it there.`;
      }
      unlisten();
      await closeTransport();
      return said;
    },
  };
  return { ok: true, wallet };
}

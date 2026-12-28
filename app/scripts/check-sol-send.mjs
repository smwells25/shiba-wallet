// Slice 36-46 (C-110 (1) and (2); Q-60): a broadcast that got no usable
// answer, for the send of SOL and for a Bitcoin or Dogecoin send.
//
// The send of SOL (wallet/send.ts sendSol) takes the treatment the Solana
// token send has: anything but a definite refusal (the token send's own test,
// isDefiniteSendRefusal: a JSON-RPC error answer or an HTTP 4xx) is an
// outcome that is not known. It is told with the sentences of an open
// outcome that no list on this phone holds (broadcast.open.title,
// broadcast.tx.openUnlisted) and the transaction's signature, the Send
// screen goes back to the form with the quote dropped (its catch tests
// isBroadcastOutcomeUnknown), and a later hand-over of that quote is refused
// (broadcast.handedOverUnlisted) before a blockhash is asked for or anything
// is signed. Nothing is resent. A definite refusal and a success are as they
// were.
//
// A Bitcoin or Dogecoin broadcast (wallet/send.ts sendUtxo) answered with an
// HTTP 5xx (the transport's typed status, whatever the body), or whose
// connection failed or whose body could not be read, changes only its words:
// broadcast.open.title with broadcast.open, where it said "Could not reach the
// network endpoint. Check your connection." The screen keeps its confirmation
// and quote, and a second approval broadcasts the same bytes, as before.
//
// Everything is offline: globalThis.fetch (and Blockbook's fetchFn) are
// stand-ins, through the engine's real transports. The keys derive from the
// public BIP-39 test phrase ("abandon ... about"). Confusable values are kept
// distinct: two recipients, two amounts, three blockhashes, two quotes.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-sol-send.mjs

import { base58, base64 } from '@scure/base';
import { bitcoinSignetKeyProvider, dogecoinKeyProvider, mnemonicToSeed, solanaKeyProvider } from '@shiba-wallet/core';
import { isSolanaRpcRequestError } from '@shiba-wallet/chains-solana';
import { BITCOIN_SIGNET, DOGECOIN, buildTransfer, isUtxoRequestError, signAndBroadcast } from '@shiba-wallet/chains-utxo';
import { check, failed, passed } from './harness.mjs';
import { en } from '../src/i18n/en.ts';

const SEND = await import('../src/wallet/send.ts');
const OUTCOME = await import('../src/wallet/broadcast-outcome.ts');
const SPL = await import('../src/wallet/spl-tokens.ts');

const seed = mnemonicToSeed('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
const ALICE = solanaKeyProvider.deriveAccount(seed, 0, 0);
const BOB = solanaKeyProvider.deriveAccount(seed, 1, 0);
const CAROL = solanaKeyProvider.deriveAccount(seed, 2, 0);
const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const BLOCKHASHES = [11, 22, 33, 44, 55, 66].map((n) => base58.encode(new Uint8Array(32).fill(n)));
const detailOf = (sentence, technical) => `${sentence}\n\nTechnical detail: ${technical}`;

// ---------------------------------------------------------------------------
// The send of SOL
// ---------------------------------------------------------------------------

function jsonAnswer(id, body, status = 200) {
  const text = JSON.stringify({ jsonrpc: '2.0', id, ...body });
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
}

/** A stand-in Solana endpoint: blockhashes in order, the first sendTransaction answered by `firstAnswer` (null: accepted), later ones accepted. */
function solanaEndpoint(firstAnswer) {
  const log = { blockhashes: 0, sends: [], requests: [] };
  globalThis.fetch = async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    log.requests.push(method);
    if (method === 'getLatestBlockhash') {
      const value = { blockhash: BLOCKHASHES[log.blockhashes], lastValidBlockHeight: 500 + log.blockhashes };
      log.blockhashes += 1;
      return jsonAnswer(id, { result: { context: { slot: 3 }, value } });
    }
    if (method === 'sendTransaction') {
      const wire = base64.decode(params[0]);
      log.sends.push(wire);
      const signature = base58.encode(wire.slice(1, 65));
      if (log.sends.length === 1 && firstAnswer) return firstAnswer(id);
      return jsonAnswer(id, { result: signature });
    }
    throw new Error(`unexpected request ${method}`);
  };
  return log;
}

/** The blockhash a wire transaction names (one signature; the message's recent blockhash follows the header and the account keys). */
function blockhashOf(wire) {
  const message = wire.slice(65);
  const keys = message[3];
  return base58.encode(message.slice(4 + keys * 32, 4 + keys * 32 + 32));
}

function counting(account) {
  const counter = { n: 0 };
  return { counter, signer: { ...account, sign: (bytes) => (counter.n++, account.sign(bytes)) } };
}

const solQuote = (to, amount) => ({ kind: 'sol', to: to.address, amount, balance: 90_000_000n, fee: 5000n, feeIsFallback: false, total: amount + 5000n });

/** A call that may throw under a broken build: its error as the result, so that the row after it fails by name. */
const settled = (promise) => promise.catch((error) => ({ txid: null, error }));

async function errorOf(promise) {
  try {
    await promise;
    return null;
  } catch (e) {
    return e;
  }
}

let accepted = 0;
SEND.addSendAcceptedListener(() => {
  accepted += 1;
});

const OPEN_SOL = {
  'an HTTP 503': { answer: () => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' }), reason: 'server-error', technical: 'RPC HTTP error 503 for sendTransaction' },
  'an HTTP 500': { answer: () => ({ ok: false, status: 500, json: async () => ({}), text: async () => '' }), reason: 'server-error', technical: 'RPC HTTP error 500 for sendTransaction' },
  'an HTTP 599': { answer: () => ({ ok: false, status: 599, json: async () => ({}), text: async () => '' }), reason: 'server-error', technical: 'RPC HTTP error 599 for sendTransaction' },
  'a dropped connection': { answer: () => { throw new TypeError('fetch failed'); }, reason: 'connection', technical: 'fetch failed' },
  'a body that is not JSON': { answer: () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); }, text: async () => '<html>' }), reason: 'connection', technical: 'Unexpected token < in JSON at position 0' },
};

console.log('== The send of SOL: a broadcast with no usable answer ==');
for (const [kind, { answer, reason, technical }] of Object.entries(OPEN_SOL)) {
  const log = solanaEndpoint(answer);
  const { counter, signer } = counting(ALICE);
  const quote = solQuote(BOB, 2_500_000n);
  const acceptedBefore = accepted;
  const e = await errorOf(SEND.sendSol('https://sol.example', signer, quote, DEVNET));
  const signature = log.sends.length === 1 ? base58.encode(log.sends[0].slice(1, 65)) : null;
  check(`SOL, ${kind}: one blockhash, one signature, one broadcast, naming the first blockhash`,
    log.blockhashes === 1 && counter.n === 1 && log.sends.length === 1 && blockhashOf(log.sends[0]) === BLOCKHASHES[0],
    JSON.stringify({ blockhashes: log.blockhashes, signs: counter.n, sends: log.sends.length }));
  check(`SOL, ${kind}: an outcome that is not known (the Send screen's own test), not a success`,
    e !== null && OUTCOME.isBroadcastOutcomeUnknown(e) && e.name === 'BroadcastOutcomeUnknownError' && accepted === acceptedBefore,
    e === null ? 'no error: told as a success' : `${e.name}: ${e.message}`);
  check(`SOL, ${kind}: the error names the transaction's own signature, the network, no list, and why (${reason})`,
    e?.hash === signature && e?.chain === DEVNET && e?.recorded === false && e?.kind === 'tx' && e?.reason === reason && e?.technical === technical,
    JSON.stringify({ hash: e?.hash, signature, chain: e?.chain, recorded: e?.recorded, reason: e?.reason, technical: e?.technical }));
  const told = SEND.describeSendError(e, 'test SOL', 'ETH');
  check(`SOL, ${kind}: told "${en['broadcast.open.title']}" with the sentence that names no list and the signature`,
    told.title === en['broadcast.open.title'] &&
      told.detail === detailOf(en['broadcast.tx.openUnlisted'], `Transaction hash: ${signature}. ${technical}`),
    JSON.stringify(told));
  check(`SOL, ${kind}: never "could not reach" nor "could not be sent"`,
    !/could not reach|could not be sent/i.test(told.title + told.detail), told.title);

  // The second hand-over of the same quote: refused before anything is asked or signed.
  const requestsBefore = log.requests.length;
  const again = await errorOf(SEND.sendSol('https://sol.example', signer, quote, DEVNET));
  check(`SOL, ${kind}: a second hand-over of the same quote is refused, naming the first signature`,
    again?.name === 'BroadcastAlreadyHandedOverError' && again?.hash === signature && again?.listed === false,
    again === null ? 'no error' : `${again.name}: ${again.hash}`);
  check(`SOL, ${kind}: the refused hand-over signs nothing and makes no request`,
    counter.n === 1 && log.requests.length === requestsBefore && log.sends.length === 1 && log.blockhashes === 1,
    JSON.stringify({ signs: counter.n, requests: log.requests.slice(requestsBefore) }));
  const toldAgain = SEND.describeSendError(again, 'test SOL', 'ETH');
  check(`SOL, ${kind}: the refusal is told with the sentence that names no list`,
    toldAgain.title === en['broadcast.handedOver.title'] && toldAgain.detail === en['broadcast.handedOverUnlisted'] && !OUTCOME.isBroadcastOutcomeUnknown(again),
    JSON.stringify(toldAgain));
}

{
  // Two quotes, two recipients, two amounts: the mark is the quote's own.
  const log = solanaEndpoint(() => ({ ok: false, status: 502, json: async () => ({}), text: async () => '' }));
  const { counter, signer } = counting(ALICE);
  const first = solQuote(BOB, 2_500_000n);
  const other = solQuote(CAROL, 3_700_000n);
  const e = await errorOf(SEND.sendSol('https://sol.example', signer, first, DEVNET));
  const sent = await settled(SEND.sendSol('https://sol.example', signer, other, DEVNET));
  const firstSignature = base58.encode(log.sends[0].slice(1, 65));
  const otherSignature = log.sends[1] ? base58.encode(log.sends[1].slice(1, 65)) : null;
  check('SOL: another quote (another recipient and amount) is not refused by the first quote\'s mark; it is signed with the next blockhash',
    sent.txid === otherSignature && counter.n === 2 && log.sends.length === 2 && blockhashOf(log.sends[1]) === BLOCKHASHES[1] && otherSignature !== firstSignature,
    JSON.stringify({ txid: sent.txid, signs: counter.n }));
  const refused = await errorOf(SEND.sendSol('https://sol.example', signer, first, DEVNET));
  check('SOL: the first quote stays refused under its own signature after the other was sent',
    e?.hash === firstSignature && refused?.hash === firstSignature && refused?.hash !== otherSignature && counter.n === 2 && log.sends.length === 2);
  // A new review makes a new quote: the guard is the quote's, as the token
  // send's own (its registry's same-send guard needs a listed record, which a
  // SOL send does not have; that is left to a later slice).
  const fresh = await settled(SEND.sendSol('https://sol.example', signer, solQuote(BOB, 2_500_000n), DEVNET));
  check('SOL: a new quote with the same figures (a new review) is signed anew with a new blockhash; nothing reuses the first bytes',
    log.sends.length === 3 && counter.n === 3 && blockhashOf(log.sends[2]) === BLOCKHASHES[2] && fresh.txid === base58.encode(log.sends[2].slice(1, 65)) && fresh.txid !== firstSignature,
    JSON.stringify({ sends: log.sends.length, signs: counter.n }));
}

{
  // The network named by the caller, and the default network, end up in the error.
  solanaEndpoint(() => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' }));
  const e = await errorOf(SEND.sendSol('https://sol.example', ALICE, solQuote(BOB, 1_000_000n)));
  check('SOL: without a network the error names Solana mainnet, the default', e?.chain === SEND.SOLANA_CHAIN_ID && e?.chain !== DEVNET);
}

console.log('\n== The send of SOL: answers that are usable, as before ==');
const REFUSED_SOL = {
  'a JSON-RPC pre-flight refusal': { answer: (id) => jsonAnswer(id, { error: { code: -32002, message: 'Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.' } }), title: 'The transaction could not be sent.' },
  'a JSON-RPC refusal with a positive code': { answer: (id) => jsonAnswer(id, { error: { code: 7, message: 'refused' } }), title: 'The transaction could not be sent.' },
  'an expired blockhash': { answer: (id) => jsonAnswer(id, { error: { code: -32002, message: 'Transaction simulation failed: Blockhash not found' } }), title: 'The network quote expired. Please review and try again.' },
  'an HTTP 400': { answer: () => ({ ok: false, status: 400, json: async () => ({}), text: async () => '' }), title: 'The transaction could not be sent.' },
  'an HTTP 499': { answer: () => ({ ok: false, status: 499, json: async () => ({}), text: async () => '' }), title: 'The transaction could not be sent.' },
  'an HTTP 429': { answer: () => ({ ok: false, status: 429, json: async () => ({}), text: async () => '' }), title: 'Could not reach the network endpoint. Check your connection.' },
};
for (const [kind, { answer, title }] of Object.entries(REFUSED_SOL)) {
  const log = solanaEndpoint(answer);
  const { counter, signer } = counting(ALICE);
  const quote = solQuote(CAROL, 3_700_000n);
  const e = await errorOf(SEND.sendSol('https://sol.example', signer, quote, DEVNET));
  check(`SOL, ${kind}: the transport's own error, unchanged, and not an outcome that is not known`,
    e !== null && isSolanaRpcRequestError(e) && e.method === 'sendTransaction' && !OUTCOME.isBroadcastOutcomeUnknown(e),
    e === null ? 'no error' : `${e.name}: ${e.message}`);
  check(`SOL, ${kind}: told "${title}" as before`, SEND.describeSendError(e, 'test SOL', 'ETH').title === title, SEND.describeSendError(e, 'test SOL', 'ETH').title);
  const again = await settled(SEND.sendSol('https://sol.example', signer, quote, DEVNET));
  check(`SOL, ${kind}: the same quote may be approved again, as before: a new blockhash, a new signature, sent`,
    counter.n === 2 && log.sends.length === 2 && blockhashOf(log.sends[1]) === BLOCKHASHES[1] &&
      again.txid === base58.encode(log.sends[1].slice(1, 65)) && again.txid !== base58.encode(log.sends[0].slice(1, 65)),
    JSON.stringify({ signs: counter.n, sends: log.sends.length, error: again.error?.message }));
}
{
  const log = solanaEndpoint(null);
  const acceptedBefore = accepted;
  const sent = await settled(SEND.sendSol('https://sol.example', ALICE, solQuote(BOB, 2_500_000n), DEVNET));
  check('SOL, accepted: the node\'s signature, no explorer link on devnet, the listeners told once',
    sent.txid === base58.encode(log.sends[0].slice(1, 65)) && sent.explorerUrl === null && accepted === acceptedBefore + 1);
  const main = await settled(SEND.sendSol('https://sol.example', ALICE, solQuote(BOB, 2_500_000n)));
  check('SOL, accepted on mainnet: the Solscan link', main.txid !== null && main.explorerUrl === `https://solscan.io/tx/${main.txid}`);
}

console.log('\n== One test for both Solana sends ==');
check('the token send\'s test is the one the send of SOL uses (moved, re-exported)', SPL.isDefiniteSendRefusal === OUTCOME.isDefiniteSendRefusal);

// ---------------------------------------------------------------------------
// Bitcoin and Dogecoin: the words of a broadcast with no usable answer
// ---------------------------------------------------------------------------

const UTXO_CHAINS = {
  'Bitcoin signet (Esplora)': { network: BITCOIN_SIGNET, provider: bitcoinSignetKeyProvider, chainId: 'bip122:00000008819873e925422c1ff0f99f7c', blockbook: false },
  'Dogecoin (Blockbook)': { network: DOGECOIN, provider: dogecoinKeyProvider, chainId: SEND.DOGECOIN_CHAIN_ID, blockbook: true },
};

function utxoSetup(chain, amount, recipientIndex) {
  const account = chain.provider.deriveAccount(seed, 0, 0);
  const recipient = chain.provider.deriveAccount(seed, recipientIndex, 0);
  const built = buildTransfer({ network: chain.network, fromAddress: account.address, utxos: [{ txid: '5a'.repeat(32), vout: 2, value: 80_000_000n }], toAddress: recipient.address, amount, feeRate: chain.blockbook ? 1000 : 3 });
  const quote = { kind: 'utxo', to: recipient.address, amount, balance: 80_000_000n, feeRate: 3, feeTarget: 6, fee: built.fee, total: amount + built.fee, built };
  return { account, quote };
}

/** The engine's own txid for a quote, from its cross-check (a transport that answers a wrong id). */
async function engineTxid(quote, account) {
  const e = await errorOf(signAndBroadcast(quote.built, account, { getUtxos: async () => [], broadcastTx: async () => 'x' }));
  return /local txid ([0-9a-f]{64})/.exec(e?.message ?? '')?.[1] ?? null;
}

/** A stand-in indexer: the first broadcast answered by `firstAnswer`, later ones accepted with the engine's txid. */
function indexer(chain, firstAnswer, txid) {
  const bodies = [];
  const fetchFn = async (_url, init) => {
    bodies.push(init.body);
    if (bodies.length === 1 && firstAnswer) return firstAnswer();
    return chain.blockbook ? { ok: true, status: 200, json: async () => ({ result: txid }), text: async () => '' } : { ok: true, status: 200, json: async () => ({}), text: async () => txid };
  };
  globalThis.fetch = fetchFn;
  return { bodies, options: chain.blockbook ? { backend: 'blockbook', fetchFn } : {} };
}

const OPEN_UTXO = {
  'an HTTP 503': { esplora: () => ({ ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' }), blockbook: () => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' }) },
  'an HTTP 500 whose body names a node error': {
    esplora: () => ({ ok: false, status: 500, json: async () => ({}), text: async () => 'sendrawtransaction RPC error: {"code":-26,"message":"insufficient fee"}' }),
    blockbook: () => ({ ok: false, status: 500, json: async () => ({ error: { message: '-26: insufficient fee' } }), text: async () => '' }),
  },
  'an HTTP 599': { esplora: () => ({ ok: false, status: 599, json: async () => ({}), text: async () => '' }), blockbook: () => ({ ok: false, status: 599, json: async () => ({ error: { message: 'gateway' } }), text: async () => '' }) },
  'an HTTP 502 with an HTML body': {
    esplora: () => ({ ok: false, status: 502, json: async () => ({}), text: async () => '<html>502 Bad Gateway</html>' }),
    blockbook: () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token < in JSON at position 0'); }, text: async () => '' }),
  },
  'a dropped connection': { esplora: () => { throw new TypeError('fetch failed'); }, blockbook: () => { throw new TypeError('fetch failed'); } },
  'a body lost while it was read': {
    esplora: () => ({ ok: true, status: 200, json: async () => ({}), text: async () => { throw new TypeError('terminated'); } }),
    blockbook: () => ({ ok: true, status: 200, json: async () => { throw new TypeError('terminated'); }, text: async () => '' }),
  },
};

console.log('\n== Bitcoin and Dogecoin: a broadcast with no usable answer ==');
for (const [chainName, chain] of Object.entries(UTXO_CHAINS)) {
  for (const [kind, answers] of Object.entries(OPEN_UTXO)) {
    const amount = chain.blockbook ? 4_444_444n : 1_234_567n;
    const { account, quote } = utxoSetup(chain, amount, chain.blockbook ? 3 : 1);
    const txid = await engineTxid(quote, account);
    const { bodies, options } = indexer(chain, chain.blockbook ? answers.blockbook : answers.esplora, txid);
    const acceptedBefore = accepted;
    const e = await errorOf(SEND.sendUtxo('https://utxo.example', chain.chainId, account, quote, options));
    const original = e?.original;
    check(`${chainName}, ${kind}: no usable answer, and not told as a success`,
      e?.name === 'UtxoBroadcastOpenError' && original !== undefined && e.message === (original instanceof Error ? original.message : String(original)) && accepted === acceptedBefore,
      e === null ? 'no error: told as a success' : `${e.name}: ${e.message}`);
    const told = SEND.describeSendError(e, chain.blockbook ? 'DOGE' : 'test BTC', 'ETH');
    check(`${chainName}, ${kind}: told "${en['broadcast.open.title']}" with the sentence of an open outcome, not "could not reach"`,
      told.title === en['broadcast.open.title'] && told.detail === detailOf(en['broadcast.open'], e?.message) && !/could not reach|could not be sent/i.test(told.title + told.detail),
      JSON.stringify(told));
    check(`${chainName}, ${kind}: the Send screen keeps its confirmation (not an outcome its catch sends to the form)`,
      e !== null && !OUTCOME.isBroadcastOutcomeUnknown(e));
    const again = await settled(SEND.sendUtxo('https://utxo.example', chain.chainId, account, quote, options));
    check(`${chainName}, ${kind}: a second approval broadcasts the very same bytes and gets the one transfer's txid`,
      bodies.length === 2 && bodies[0] === bodies[1] && again.txid === txid && accepted === acceptedBefore + 1,
      JSON.stringify({ broadcasts: bodies.length, same: bodies[0] === bodies[1], txid: again.txid }));
  }
}

const REFUSED_UTXO = {
  esplora: {
    'an HTTP 400 with the node\'s refusal': { answer: () => ({ ok: false, status: 400, json: async () => ({}), text: async () => 'sendrawtransaction RPC error: {"code":-26,"message":"min relay fee not met"}' }), title: 'The transaction could not be sent.' },
    'an HTTP 499': { answer: () => ({ ok: false, status: 499, json: async () => ({}), text: async () => 'x' }), title: 'The transaction could not be sent.' },
    'an HTTP 429': { answer: () => ({ ok: false, status: 429, json: async () => ({}), text: async () => 'Too Many Requests' }), title: 'Could not reach the network endpoint. Check your connection.' },
    'an answer with no status': { answer: () => ({ ok: false, json: async () => ({}), text: async () => 'stand-in' }), title: 'The transaction could not be sent.' },
  },
  blockbook: {
    'an HTTP 200 with the node\'s error': { answer: () => ({ ok: true, status: 200, json: async () => ({ error: { message: '-26: min relay fee not met' } }), text: async () => '' }), title: 'The transaction could not be sent.' },
    'an HTTP 400 with the node\'s error': { answer: () => ({ ok: false, status: 400, json: async () => ({ error: { message: '-25: bad-txns-inputs-missingorspent' } }), text: async () => '' }), title: 'The transaction could not be sent.' },
    'an HTTP 200 with no result': { answer: () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }), title: 'The transaction could not be sent.' },
  },
};

console.log('\n== Bitcoin and Dogecoin: answers that are usable, as before ==');
for (const [chainName, chain] of Object.entries(UTXO_CHAINS)) {
  for (const [kind, { answer, title }] of Object.entries(REFUSED_UTXO[chain.blockbook ? 'blockbook' : 'esplora'])) {
    const { account, quote } = utxoSetup(chain, 2_222_222n, 2);
    const txid = await engineTxid(quote, account);
    const { bodies, options } = indexer(chain, answer, txid);
    const e = await errorOf(SEND.sendUtxo('https://utxo.example', chain.chainId, account, quote, options));
    check(`${chainName}, ${kind}: the transport's own error, unchanged`, e !== null && isUtxoRequestError(e) && e.name === 'Error', e === null ? 'no error' : `${e.name}: ${e.message}`);
    check(`${chainName}, ${kind}: told "${title}" as before`, SEND.describeSendError(e, 'X', 'ETH').title === title, SEND.describeSendError(e, 'X', 'ETH').title);
    const again = await settled(SEND.sendUtxo('https://utxo.example', chain.chainId, account, quote, options));
    check(`${chainName}, ${kind}: a second approval sends the same bytes, as before`, bodies.length === 2 && bodies[0] === bodies[1] && again.txid === txid, again.error?.message ?? '');
  }
  {
    // An indexer that answers another txid: the engine's cross-check, after the broadcast answered.
    const { account, quote } = utxoSetup(chain, 2_222_222n, 2);
    const wrong = 'ab'.repeat(32);
    const { options } = indexer(chain, null, wrong);
    const e = await errorOf(SEND.sendUtxo('https://utxo.example', chain.chainId, account, quote, options));
    check(`${chainName}, an answered txid that does not match: the cross-check's error, unchanged`,
      e !== null && e.name === 'Error' && /^Backend txid ab/.test(e.message) && SEND.describeSendError(e, 'X', 'ETH').title === 'The transaction could not be sent.',
      e === null ? 'no error' : `${e.name}: ${e.message}`);
  }
  {
    // A failure of the signing, worded like a dropped connection: not the broadcast's, so unchanged.
    const { account, quote } = utxoSetup(chain, 2_222_222n, 2);
    const { bodies, options } = indexer(chain, null, 'unused');
    const failing = { ...account, sign: () => { throw new TypeError('fetch failed'); } };
    const e = await errorOf(SEND.sendUtxo('https://utxo.example', chain.chainId, failing, quote, options));
    check(`${chainName}, a signing that fails before the broadcast: its error unchanged, nothing broadcast`,
      e instanceof TypeError && e.name === 'TypeError' && bodies.length === 0, e === null ? 'no error' : `${e.name}: ${e.message}`);
  }
  {
    const { account, quote } = utxoSetup(chain, 2_222_222n, 2);
    const txid = await engineTxid(quote, account);
    const { options } = indexer(chain, null, txid);
    const sent = await settled(SEND.sendUtxo('https://utxo.example', chain.chainId, account, quote, options));
    check(`${chainName}, accepted: the engine's txid`, sent.txid === txid && /^[0-9a-f]{64}$/.test(txid));
  }
}

console.log(`\ncheck-sol-send: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

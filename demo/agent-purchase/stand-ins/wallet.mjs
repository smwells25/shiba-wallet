// A STAND-IN for Shiba Wallet, for running the demonstration and its checks
// on the Mac with no phone. It implements the agent's wallet seam
// (agent/wallet-seam.mjs) and answers three requests the way a smart-account
// session of the app does over WalletConnect:
//
//  - eth_signTypedData_v4 [address, typedDataJson]: signs the EIP-712 digest
//    as the deployed Kernel v3.3 smart account of the public BIP-39 test
//    phrase, through the engine's own signHashForSmartAccount, after the
//    same two refusals the app makes first (the address is not the
//    session's, the domain's chain is not the active one; parseWcRequest and
//    parseTypedDataV4 in app/src/wallet/walletconnect.ts).
//  - wallet_sendCalls [SendCallsParams]: checks the fields the app's
//    parseSendCalls checks (version "2.0.0", a hex chain id without leading
//    zeros, `from`, `atomicRequired`, a non-empty list of calls), then has
//    the stand-in chain record one transaction, and answers { id }.
//  - wallet_getCallsStatus [id]: answers in the shape of the app's
//    callsStatusFromReceipt (status 200 or 500, with one receipt).
//
// It shows no card and asks no one: it "approves" everything unless it is
// told otherwise. The checks tell it to refuse, to sign other terms than it
// was asked to, to pay another amount or payee, or to let the payment
// revert. The real wallet is the app on the emulator (slice 6c).
//
// The key is the public BIP-39 test phrase (the phrase of all-zero entropy,
// the first English test vector of BIP-39). It is public knowledge and must
// never hold anything of value. It is assembled from its words here so that
// no line holds the whole phrase.
//
// THE REGULAR ACCOUNT (phase 32, slice p32-3b; kind 'regular'). The stand-in
// can also play a connection made as the regular account, as the app serves
// one (app/src/wallet/walletconnect.ts and WalletConnectContext.tsx):
//  - eth_signTypedData_v4 is signed by the regular account's own key over
//    the EIP-712 digest, as 65 bytes r || s || v with v of 27 or 28: the
//    app's signDigest, `toHex(withEthereumV(account.sign(digest)))`
//    (walletconnect.ts), which the app calls for a typed-data request on a
//    connection that is not bound to a smart account (WalletConnectContext.tsx,
//    onApprove). The engine's withEthereumV is the function the app imports.
//  - wallet_sendCalls is refused with the app's code (5101, the WalletConnect
//    library's UNSUPPORTED_METHODS, WC_ERRORS.unsupportedMethods) and its
//    sentence (parseWcRequest), and every other method of the three is
//    refused the same way: the app offers none of them on such a connection.
// The key is the first account of the public test phrase (the same key that
// owns the stand-in smart account, as Account 1's key owns the real one), or
// a private key a check passes in (made by the check itself). Its smart
// account is registered on the stand-in chain too, deployed and empty, so
// that a check can connect it by mistake and be refused.

import {
  ChainRegistry,
  HdKeyring,
  createKernelAccountSpec,
  evmAccountFromPrivateKey,
  evmKeyProvider,
  predictKernelAddress,
  signHashForSmartAccount,
  toBytes,
  toHex,
  toWord,
  typedDataDigest,
  withEthereumV,
} from '../engine.mjs';

/** The kinds of account the stand-in can play: the smart account (the default) or the regular account. */
export const STAND_IN_WALLET_KINDS = Object.freeze(['smart', 'regular']);

/** The app's code for a method it does not offer on a connection (WC_ERRORS.unsupportedMethods: the library's UNSUPPORTED_METHODS, 5101). */
export const UNSUPPORTED_METHODS = 5101;

/** The app's refusal of wallet_sendCalls on a connection that is not a smart account's (parseWcRequest, app/src/wallet/walletconnect.ts). */
export const APP_SEND_CALLS_REFUSAL = 'wallet_sendCalls is offered only on connections made with a smart account.';

export const PUBLIC_TEST_PHRASE = [...Array(11).fill('abandon'), 'about'].join(' ');

const SEND_CALLS_VERSION = '2.0.0';
const HEX_CHAIN_ID = /^0x[1-9a-fA-F][0-9a-fA-F]*$/;

/** EIP-1193's "User Rejected Request" code, which the app also uses for ERC-5792 and ERC-7715 refusals. */
export const USER_REJECTED = 4001;
/** JSON-RPC 2.0 "Invalid params". */
export const INVALID_PARAMS = -32602;

function refusal(code, message) {
  return { ok: false, code, message };
}

/**
 * @param {object} options
 * @param {import('./chain.mjs').StandInChain} options.chain
 * @param {number} [options.accountIndex] account index of the test phrase (0 is the standard one).
 * @param {bigint} [options.balance] test USDC the account holds at the start, in base units.
 * @param {object} [options.behaviour] what the stand-in does differently from an honest, willing wallet
 *   (may be changed between requests):
 *   - refuse: an object of method name -> true, or a function (method) => boolean
 *   - signOtherTerms: (typedData) => typedData, applied before signing
 *   - payOtherCalls: (calls) => calls, applied before paying
 *   - revertPayment: true to record the payment as reverted
 *   - alterSignature: (signature: Uint8Array, { digest }) => Uint8Array, applied to the signature before it is
 *       returned (the checks make a high-s twin, a v of 0 or 1, 64 bytes or another key's signature with it)
 * @param {'smart' | 'regular'} [options.kind] the account the session is made as: the smart account (the default,
 *   as before) or the regular account (see the header)
 * @param {Uint8Array} [options.privateKey] with kind 'regular': the regular account's key, made by the check;
 *   the first account of the public test phrase when absent
 */
export function createStandInWallet({ chain, accountIndex = 0, balance = 5_000_000n, behaviour = {}, kind = 'smart', privateKey = null }) {
  if (!STAND_IN_WALLET_KINDS.includes(kind)) throw new Error(`The stand-in wallet plays a smart or a regular account, not ${JSON.stringify(kind)}.`);
  if (privateKey !== null && kind !== 'regular') throw new Error('A private key is for the regular account only.');
  const regular = kind === 'regular';
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  const owner = privateKey
    ? evmAccountFromPrivateKey(privateKey, 'stand-in regular account (a key made by the check)')
    : HdKeyring.fromMnemonic(PUBLIC_TEST_PHRASE, registry).getAccount('eip155:1', accountIndex);
  // The regular account holds the test USDC and pays; its smart account exists, deployed and empty.
  const smartAccount = chain.addKernelAccount(owner.address, { deployed: true, balance: regular ? 0n : balance });
  if (regular) chain.setBalance(owner.address, balance);
  const account = regular ? owner.address : smartAccount;
  // The spec reads the factory's getAddress; this tiny node answers it with the
  // local prediction, which the spec then checks against its own.
  const spec = createKernelAccountSpec({
    node: async (method) => {
      if (method === 'eth_call') return toHex(toWord(toBytes(predictKernelAddress(owner.address))));
      throw new Error(`unexpected ${method}`);
    },
  });
  const activeChain = `eip155:${chain.chainId}`;
  const batches = new Map();
  let batchCount = 0;
  /** Every request, in order: { method, answer } (for the story and the checks). */
  const log = [];
  /** Every EIP-712 digest the stand-in signed, as 0x-hex, in order. */
  const signedDigests = [];

  const refuses = (method) =>
    typeof behaviour.refuse === 'function' ? behaviour.refuse(method) : Boolean(behaviour.refuse?.[method]);

  async function signTypedData(params) {
    if (!Array.isArray(params) || params.length < 2 || typeof params[0] !== 'string') {
      return refusal(INVALID_PARAMS, 'eth_signTypedData_v4: expected [address, typedData].');
    }
    if (params[0].toLowerCase() !== account.toLowerCase()) {
      return refusal(USER_REJECTED, 'The signing address is not the account this session is connected as.');
    }
    let typed;
    try {
      typed = JSON.parse(typeof params[1] === 'string' ? params[1] : JSON.stringify(params[1]));
    } catch {
      return refusal(USER_REJECTED, 'Typed-data payload is not valid JSON.');
    }
    if (typed?.domain?.chainId !== undefined && BigInt(typed.domain.chainId) !== chain.chainId) {
      return refusal(USER_REJECTED, `This typed data is for chain id ${typed.domain.chainId}, but this wallet only signs for ${activeChain}.`);
    }
    if (refuses('eth_signTypedData_v4')) return refusal(USER_REJECTED, 'The user declined to sign.');
    if (typed.domain?.chainId !== undefined) typed.domain.chainId = BigInt(typed.domain.chainId);
    if (behaviour.signOtherTerms) typed = behaviour.signOtherTerms(structuredClone(typed));
    const digest = typedDataDigest(typed.domain, typed.types, typed.primaryType, typed.message);
    let signature = regular
      ? withEthereumV(owner.sign(digest))
      : (await signHashForSmartAccount(spec, owner, digest, { chainId: chain.chainId, node: chain.transport })).signature;
    if (behaviour.alterSignature) signature = behaviour.alterSignature(signature.slice(), { digest });
    signedDigests.push(toHex(digest));
    return { ok: true, result: toHex(signature) };
  }

  function sendCalls(params) {
    const r = Array.isArray(params) ? params[0] : undefined;
    if (typeof r !== 'object' || r === null || Array.isArray(r)) return refusal(INVALID_PARAMS, 'wallet_sendCalls: expected a params object.');
    if (r.version !== SEND_CALLS_VERSION) return refusal(INVALID_PARAMS, `wallet_sendCalls: version ${JSON.stringify(r.version)} is not supported.`);
    if (typeof r.chainId !== 'string' || !HEX_CHAIN_ID.test(r.chainId) || BigInt(r.chainId) !== chain.chainId) {
      return refusal(INVALID_PARAMS, 'wallet_sendCalls: the chain id is not the active chain, written as hex without leading zeros.');
    }
    if (r.from !== undefined && (typeof r.from !== 'string' || r.from.toLowerCase() !== account.toLowerCase())) {
      return refusal(4100, 'wallet_sendCalls: from is not the account this connection is bound to.');
    }
    if (typeof r.atomicRequired !== 'boolean') return refusal(INVALID_PARAMS, 'wallet_sendCalls: atomicRequired must be true or false.');
    if (!Array.isArray(r.calls) || r.calls.length === 0) return refusal(INVALID_PARAMS, 'wallet_sendCalls: calls must be a non-empty array.');
    let calls;
    try {
      calls = r.calls.map((c) => ({
        to: c.to,
        value: c.value === undefined ? 0n : BigInt(c.value),
        data: c.data === undefined || c.data === '0x' ? new Uint8Array(0) : toBytes(c.data),
      }));
    } catch {
      return refusal(INVALID_PARAMS, 'wallet_sendCalls: a call is malformed.');
    }
    if (refuses('wallet_sendCalls')) return refusal(USER_REJECTED, 'The user declined the payment.');
    if (behaviour.payOtherCalls) calls = behaviour.payOtherCalls(calls);
    const transactionHash = chain.executeBatch(account, calls, { forceRevert: Boolean(behaviour.revertPayment) });
    batchCount += 1;
    const id = toHex(new Uint8Array(32).fill(batchCount)) + transactionHash.slice(2);
    batches.set(id, transactionHash);
    return { ok: true, result: { id } };
  }

  async function callsStatus(params) {
    const id = Array.isArray(params) ? params[0] : undefined;
    const transactionHash = typeof id === 'string' ? batches.get(id) : undefined;
    if (!transactionHash) return refusal(5730, 'wallet_getCallsStatus: unknown bundle id.');
    const receipt = await chain.transport('eth_getTransactionReceipt', [transactionHash]);
    const success = receipt.status === '0x1';
    return {
      ok: true,
      result: {
        version: SEND_CALLS_VERSION,
        id,
        chainId: '0x' + chain.chainId.toString(16),
        atomic: true,
        status: success ? 200 : 500,
        receipts: [
          {
            logs: receipt.logs.map(({ address, data, topics }) => ({ address, data, topics })),
            status: receipt.status,
            blockHash: receipt.blockHash,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed,
            transactionHash: receipt.transactionHash,
          },
        ],
      },
    };
  }

  return {
    /** Says plainly what this is, for the story the command line prints. */
    description: regular
      ? `stand-in wallet: the regular account (no contract code) of ${privateKey ? 'a key made by the check' : 'the public BIP-39 test phrase'}, on the stand-in chain`
      : 'stand-in wallet: the Kernel v3.3 smart account of the public BIP-39 test phrase, on the stand-in chain',
    kind,
    account,
    owner: owner.address,
    /** The smart account of the same key (deployed; empty when the regular account pays). */
    smartAccount,
    behaviour,
    log,
    signedDigests,

    /** The wallet seam: the accounts of the session, as CAIP-10 ids. */
    async accounts() {
      return [`${activeChain}:${account}`];
    },

    /** The wallet seam: one request in, a result or a refusal out. */
    async request({ chainId, method, params }) {
      let answer;
      if (chainId !== activeChain) answer = refusal(INVALID_PARAMS, `This session serves only ${activeChain}.`);
      else if (method === 'eth_signTypedData_v4') answer = await signTypedData(params);
      else if (regular && method === 'wallet_sendCalls') answer = refusal(UNSUPPORTED_METHODS, APP_SEND_CALLS_REFUSAL);
      else if (regular) answer = refusal(UNSUPPORTED_METHODS, `The stand-in regular account does not offer ${method}.`);
      else if (method === 'wallet_sendCalls') answer = sendCalls(params);
      else if (method === 'wallet_getCallsStatus') answer = await callsStatus(params);
      else answer = refusal(4200, `The stand-in wallet does not support ${method}.`);
      log.push({ method, answer });
      return answer;
    },
  };
}

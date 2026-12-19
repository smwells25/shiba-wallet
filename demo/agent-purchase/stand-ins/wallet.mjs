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

import {
  ChainRegistry,
  HdKeyring,
  createKernelAccountSpec,
  evmKeyProvider,
  predictKernelAddress,
  signHashForSmartAccount,
  toBytes,
  toHex,
  toWord,
  typedDataDigest,
} from '../engine.mjs';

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
 */
export function createStandInWallet({ chain, accountIndex = 0, balance = 5_000_000n, behaviour = {} }) {
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  const owner = HdKeyring.fromMnemonic(PUBLIC_TEST_PHRASE, registry).getAccount('eip155:1', accountIndex);
  const account = chain.addKernelAccount(owner.address, { deployed: true, balance });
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
    const signed = await signHashForSmartAccount(spec, owner, digest, { chainId: chain.chainId, node: chain.transport });
    signedDigests.push(toHex(digest));
    return { ok: true, result: toHex(signed.signature) };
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
    description: 'stand-in wallet: the Kernel v3.3 smart account of the public BIP-39 test phrase, on the stand-in chain',
    account,
    owner: owner.address,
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
      else if (method === 'wallet_sendCalls') answer = sendCalls(params);
      else if (method === 'wallet_getCallsStatus') answer = await callsStatus(params);
      else answer = refusal(4200, `The stand-in wallet does not support ${method}.`);
      log.push({ method, answer });
      return answer;
    },
  };
}

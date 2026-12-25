// The wallet seam: the one small interface through which Scout's body talks
// to the user's wallet. Two implementations are planned: the stand-in
// (stand-ins/wallet.mjs, this slice) and a WalletConnect client (slice 6c).
//
// The interface:
//
//   wallet.accounts(): Promise<string[]>
//     The accounts of the session as CAIP-10 ids, for example
//     "eip155:11155111:0xB67b…". (In WalletConnect: the session's
//     namespaces.eip155.accounts.)
//
//   wallet.request({ chainId, method, params }): Promise<WalletAnswer>
//     chainId is CAIP-2 ("eip155:11155111"); method and params are exactly a
//     JSON-RPC request, with the params the engine's modules build
//     (AgentWalletRequest.params), which are the params the app's
//     parseWcRequest accepts. (In WalletConnect: SignClient.request with the
//     session topic, the chainId and { method, params }.)
//
//   WalletAnswer is either
//     { ok: true, result }                 the JSON-RPC result, as the wallet sent it
//     { ok: false, code, message }         the wallet's JSON-RPC error: the user declined,
//                                          or the wallet refused the request
//   and a refusal may carry, besides (phase 32, slice p32-7e):
//     unanswered: true                     the request was handed over, and ended without
//                                          the wallet's answer (a time limit, a dropped
//                                          connection, a session that ended); the wallet
//                                          may still act on it
//     interrupted: true                    with unanswered: the run was interrupted
//     unusable: true                       the wallet answered something the program
//                                          cannot use
//
// The body does not interpret refusal codes: any refusal stops the order, and
// the message is passed to the brain as the reason. It reads the flags only to
// say truly what a refusal means, and, for a payment of Path 1 that may have
// been sent, to look for it on the chain (agent/payment-search.mjs).
//
// The methods the body uses: eth_signTypedData_v4 (result: a 0x-hex
// signature), wallet_sendCalls (result: { id }) and wallet_getCallsStatus
// (result: { status, receipts: [{ transactionHash, … }], … }).

/** Checks that an object has the seam's two functions; throws otherwise. */
export function assertWallet(wallet) {
  if (!wallet || typeof wallet.request !== 'function' || typeof wallet.accounts !== 'function') {
    throw new Error('A wallet must have request({ chainId, method, params }) and accounts().');
  }
  return wallet;
}

/** The flags a refusal may carry, each kept only when it is exactly true. */
const REFUSAL_FLAGS = Object.freeze(['unanswered', 'interrupted', 'unusable']);

/**
 * Reads a wallet's answer strictly: either { ok: true, result } or
 * { ok: false, code, message }, with the flags above when they are true.
 * Anything else becomes a refusal that says the answer was unreadable.
 */
export function readWalletAnswer(answer) {
  if (answer && answer.ok === true && 'result' in answer) return { ok: true, result: answer.result };
  if (answer && answer.ok === false) {
    const flags = {};
    for (const flag of REFUSAL_FLAGS) if (answer[flag] === true) flags[flag] = true;
    return { ok: false, code: Number.isInteger(answer.code) ? answer.code : null, message: String(answer.message ?? 'The wallet refused.'), ...flags };
  }
  return { ok: false, code: null, message: 'The wallet answered with something the program cannot read.' };
}

// Puts the stand-ins and the shop together on this Mac: a stand-in chain, a
// stand-in wallet holding test USDC on it, a stand-in settlement submitter,
// and the shop listening on 127.0.0.1. Used by the command line (run.mjs) and
// by the checks. Nothing here reaches a network.

import { createHash } from 'node:crypto';
import { createShop } from '../shop/shop.mjs';
import { SEPOLIA_TEST_USDC, StandInChain, labelAddress } from './chain.mjs';
import { createStandInSubmitter } from './settlement.mjs';
import { createStandInWallet } from './wallet.mjs';

/** The company's payee on the stand-in chain: a made-up address, not a real account. */
export const STAND_IN_PAYEE = labelAddress('Shiba Supply Co. payee (stand-in)');

/** A clock that stands still unless moved, for the checks; Unix seconds. */
export function manualClock(start = Date.parse('2026-12-19T12:00:00Z') / 1000) {
  let now = start;
  const clock = () => now;
  clock.advance = (seconds) => {
    now += seconds;
  };
  return clock;
}

/**
 * One-time numbers (Path 2's authorisation nonce) that are counted, not
 * random: the n-th call answers the SHA-256 of "<label> <n>", cut or repeated
 * to the length asked. With manualClock() it makes a run of the stand-ins
 * repeat exactly, which the listed-steps brain relies on. For stand-ins only:
 * a real nonce must be random.
 */
export function countingRandomBytes(label = 'stand-in one-time number') {
  let count = 0;
  return (length) => {
    count += 1;
    const out = new Uint8Array(length);
    let filled = 0;
    for (let block = 0; filled < length; block += 1) {
      const digest = createHash('sha256').update(`${label} ${count} ${block}`).digest();
      const take = Math.min(digest.length, length - filled);
      out.set(digest.subarray(0, take), filled);
      filled += take;
    }
    return out;
  };
}

/**
 * @param {object} [options]
 * @param {() => number} [options.clock]
 * @param {object} [options.chainOptions] passed to StandInChain
 * @param {object} [options.walletBehaviour] passed to the stand-in wallet
 * @param {bigint} [options.walletBalance]
 * @param {'smart' | 'regular'} [options.walletKind] the account the stand-in wallet plays: the smart account (the
 *   default) or the regular account (phase 32, slice p32-3b; stand-ins/wallet.mjs)
 * @param {Uint8Array | null} [options.walletKey] with walletKind 'regular': the regular account's key, made by the check
 * @param {boolean} [options.withSubmitter] false to create the shop without Path 2
 * @param {(chain: StandInChain) => Promise<object>} [options.makeSubmitter] makes Path 2's submitter instead of the
 *   stand-in one (the checks of the company's real submitter pass it, with a stand-in node and a generated key)
 * @param {number} [options.port] 0 picks a free port
 * @param {object} [options.shopOptions] passed to createShop
 * @param {((chain: StandInChain) => (method: string, params: unknown[]) => Promise<unknown>) | null} [options.shopTransport]
 *   makes the transport the shop reads the chain through, in place of the stand-in chain's own (a check passes a
 *   node that lags behind the chain; phase 33, slice p33-22c)
 */
export async function createStandInWorld({
  clock = manualClock(),
  chainOptions = {},
  walletBehaviour = {},
  walletBalance = 5_000_000n,
  walletKind = 'smart',
  walletKey = null,
  withSubmitter = true,
  makeSubmitter = null,
  port = 0,
  shopOptions = {},
  shopTransport = null,
} = {}) {
  const chain = new StandInChain({ clock, token: SEPOLIA_TEST_USDC, ...chainOptions });
  const wallet = createStandInWallet({ chain, balance: walletBalance, behaviour: walletBehaviour, kind: walletKind, privateKey: walletKey });
  const submitter = makeSubmitter ? await makeSubmitter(chain) : withSubmitter ? createStandInSubmitter(chain) : null;
  const shop = await createShop({
    chain: { chainId: chain.chainId, transport: shopTransport ? shopTransport(chain) : chain.transport },
    token: chain.token,
    payee: STAND_IN_PAYEE,
    clock,
    settlement: submitter,
    receiptWait: { attempts: 3, intervalMs: 0 },
    ...shopOptions,
  });
  const { url } = await shop.listen(port);
  return {
    clock,
    chain,
    wallet,
    submitter,
    shop,
    url,
    payee: STAND_IN_PAYEE,
    async close() {
      await shop.close();
    },
  };
}

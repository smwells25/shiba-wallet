// Puts the stand-ins and the shop together on this Mac: a stand-in chain, a
// stand-in wallet holding test USDC on it, a stand-in settlement submitter,
// and the shop listening on 127.0.0.1. Used by the command line (run.mjs) and
// by the checks. Nothing here reaches a network.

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
 * @param {object} [options]
 * @param {() => number} [options.clock]
 * @param {object} [options.chainOptions] passed to StandInChain
 * @param {object} [options.walletBehaviour] passed to the stand-in wallet
 * @param {bigint} [options.walletBalance]
 * @param {boolean} [options.withSubmitter] false to create the shop without Path 2
 * @param {number} [options.port] 0 picks a free port
 * @param {object} [options.shopOptions] passed to createShop
 */
export async function createStandInWorld({
  clock = manualClock(),
  chainOptions = {},
  walletBehaviour = {},
  walletBalance = 5_000_000n,
  withSubmitter = true,
  port = 0,
  shopOptions = {},
} = {}) {
  const chain = new StandInChain({ clock, token: SEPOLIA_TEST_USDC, ...chainOptions });
  const wallet = createStandInWallet({ chain, balance: walletBalance, behaviour: walletBehaviour });
  const submitter = withSubmitter ? createStandInSubmitter(chain) : null;
  const shop = await createShop({
    chain: { chainId: chain.chainId, transport: chain.transport },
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

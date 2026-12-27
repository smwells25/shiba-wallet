/**
 * Whether the Bitcoin, Dogecoin and Solana cards are on a main network (real
 * funds) or on a test network, read from the network that serves each slot.
 *
 * The Ethereum network is chosen in Settings → Developer, and the other
 * three families are chosen apart from it: Bitcoin by "Use Bitcoin signet",
 * Solana by "Use Solana devnet", and Dogecoin not at all (the app knows no
 * Dogecoin test network). So the app-wide test-network banner, which follows
 * the Ethereum choice, cannot say by itself what the other cards hold; the
 * banner text (i18n/banner.ts scopedTestnetBannerText) and each card's mark
 * (ui/FundsMark.tsx) are built from the answers here.
 *
 * The network of a slot comes from ./defaults.ts resolveActiveNetworks, the
 * same mapping ./networks.ts getEndpoint uses to pick the endpoint a card's
 * balance is read from and a send is made on. Plain TypeScript with no React
 * Native import, so the offline checks load it under Node's type stripping.
 */
import {
  BITCOIN_MAINNET_SLOT,
  BITCOIN_SIGNET_CAIP2,
  DEFAULT_NETWORKS,
  SOLANA_DEVNET_CAIP2,
  resolveActiveNetworks,
  type NetworkDefault,
} from './defaults.ts';

/** A main network (its funds are real) or a test network (its coins have no value). */
export type FundsScope = 'main' | 'test';

/** The three choices that decide which network serves each slot (the stored preferences of config/prefs.ts). */
export interface NetworkChoices {
  testNetwork: boolean | string | null;
  solanaDevnet: boolean;
  bitcoinSignet: boolean;
}

/** The chain families that are not EVM, in the order the banner names them. */
export type NonEvmFamily = 'bitcoin' | 'dogecoin' | 'solana';

/**
 * The test networks a non-EVM slot can be switched to. Every other network
 * of those slots is treated as a main network, so a network this list does
 * not know is never called a test network: its funds may be real.
 */
export const NON_EVM_TEST_NETWORKS: ReadonlySet<string> = new Set([BITCOIN_SIGNET_CAIP2, SOLANA_DEVNET_CAIP2]);

/** The scope of a non-EVM network, by its own CAIP-2 id (an endpoint's network.chainId). */
export function nonEvmScopeOf(networkChainId: string): FundsScope {
  return NON_EVM_TEST_NETWORKS.has(networkChainId) ? 'test' : 'main';
}

/** The network that serves `slot` under `choices`, or null for a slot the app does not have. */
export function networkOfSlot(slot: string, choices: NetworkChoices): NetworkDefault | null {
  const active = resolveActiveNetworks(choices.testNetwork, choices.solanaDevnet, choices.bitcoinSignet);
  return active.find((a) => a.slot === slot)?.network ?? null;
}

/**
 * The scope of the card of `slot` (a mainnet CAIP-2 id, as accounts and
 * routes carry it): null for the EVM slot, whose test network the banner
 * names, and for a slot the app does not have.
 */
export function slotFundsScope(slot: string, choices: NetworkChoices): FundsScope | null {
  const network = networkOfSlot(slot, choices);
  if (network === null || network.kind === 'evm-jsonrpc') return null;
  return nonEvmScopeOf(network.chainId);
}

/** The slot of each non-EVM family (the mainnet entries of ./defaults.ts). */
export function nonEvmSlots(): Record<NonEvmFamily, string> {
  const bySlot = (pick: (n: NetworkDefault) => boolean): string => {
    const found = DEFAULT_NETWORKS.find(pick);
    if (!found) throw new Error('network-scope: a non-EVM slot is missing from DEFAULT_NETWORKS');
    return found.chainId;
  };
  return {
    bitcoin: bySlot((n) => n.chainId === BITCOIN_MAINNET_SLOT),
    dogecoin: bySlot((n) => n.kind === 'blockbook'),
    solana: bySlot((n) => n.kind === 'solana-jsonrpc'),
  };
}

/** The scope of each non-EVM family under `choices`. */
export function nonEvmScopes(choices: NetworkChoices): Record<NonEvmFamily, FundsScope> {
  const slots = nonEvmSlots();
  const scope = (slot: string): FundsScope => slotFundsScope(slot, choices) ?? 'main';
  return { bitcoin: scope(slots.bitcoin), dogecoin: scope(slots.dogecoin), solana: scope(slots.solana) };
}

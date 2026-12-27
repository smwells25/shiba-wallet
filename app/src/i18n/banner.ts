/**
 * A test network profile's own banner sentence in the active language. The
 * profiles keep their English bannerText (config/evm-chain.ts,
 * wallet/custom-networks.ts; pinned by the check scripts); this reads the
 * network name (and, for a network the user added, its coin) back out of
 * the known English shapes and builds the sentence from the table. A name
 * the user typed is put back unchanged. Any other text is shown as given.
 *
 * The app-wide banner (App.tsx) no longer shows this sentence: it says
 * "Amounts are test ETH" of the whole screen, while the Bitcoin, Dogecoin
 * and Solana cards can be on their main networks. The banner is built by
 * scopedTestnetBannerText below.
 */
import { localize, t, type StringId } from './index.ts';
import type { FundsScope, NonEvmFamily } from '../config/network-scope.ts';

const BUILT_IN = /^TESTNET — (.+) test mode is on\. Amounts are test ETH, not real funds\.$/;
const CUSTOM = /^TESTNET — (.+) test mode is on \(a network you added\)\. Amounts are test (\S+), not real funds\.$/;

export function testnetBannerText(english: string): string {
  const custom = CUSTOM.exec(english);
  if (custom) return t('banner.testnet.custom', { network: custom[1], symbol: custom[2] });
  const builtIn = BUILT_IN.exec(english);
  if (builtIn) return t('banner.testnet', { network: builtIn[1] });
  return localize(english);
}

/**
 * The Solana devnet banner (pass p24-solana finding 2), shown at the top of
 * the Solana screens while Settings → Developer → "Use Solana devnet" is on
 * (components/SolanaDevnetBanner.tsx). It is separate from the TESTNET
 * banner above, which follows the Ethereum network choice only, so it is
 * shown whatever that choice is.
 */
export function solanaDevnetBannerText(): string {
  return t('banner.solanaDevnet');
}

/** The part of the EVM profile the scoped banner reads. */
export interface BannerEvmNetwork {
  testnet: boolean;
  /** The network's full display name ("Ethereum Sepolia", or the name the user gave a network they added). */
  label: string;
  /** The coin as the profile shows it: "test ETH" on a test network. */
  displaySymbol: string;
}

/**
 * The second sentence of the banner, by the scopes of Bitcoin, Dogecoin and
 * Solana (in that order). The app has no Dogecoin test network, so the four
 * combinations here are the ones that occur; any other is answered by
 * 'banner.scope.othersMixed', which claims nothing about any card.
 */
const OTHERS_SENTENCE: Readonly<Record<string, StringId>> = Object.freeze({
  'main|main|main': 'banner.scope.othersMain',
  'test|main|main': 'banner.scope.bitcoinTest',
  'main|main|test': 'banner.scope.solanaTest',
  'test|main|test': 'banner.scope.bitcoinSolanaTest',
});

/**
 * The app-wide test-network banner, in the active language, or null when it
 * is not shown (the EVM network is a main network). Its first sentence says
 * that the EVM network is a test network and that the amounts ON IT are test
 * coins; its second says, for Bitcoin, Dogecoin and Solana, which are on
 * their main networks with real funds and which on a test network, from the
 * scopes the caller read (config/network-scope.ts nonEvmScopes).
 */
export function scopedTestnetBannerText(evm: BannerEvmNetwork, others: Readonly<Record<NonEvmFamily, FundsScope>>): string | null {
  if (!evm.testnet) return null;
  // The coin without the "test " the profile's display symbol carries, so
  // that each language puts its own word for "test" around it.
  const coin = evm.displaySymbol.startsWith('test ') ? evm.displaySymbol.slice('test '.length) : evm.displaySymbol;
  const first = t('banner.scope.evm', { network: evm.label, symbol: coin });
  const key = OTHERS_SENTENCE[`${others.bitcoin}|${others.dogecoin}|${others.solana}`] ?? 'banner.scope.othersMixed';
  return `${first} ${t(key)}`;
}

/**
 * The short mark on a Bitcoin, Dogecoin or Solana card (ui/FundsMark.tsx):
 * "Main network · real funds" or "Test network". `spoken` gives the form a
 * screen reader reads as part of the card's label (a comma for the dot).
 */
export function fundsMarkText(scope: FundsScope, { spoken = false }: { spoken?: boolean } = {}): string {
  // "Test network" is already the entry of the Developer settings' switch, and
  // the tables hold each English text once, so the mark reads that entry.
  if (scope === 'test') return t('settings.dev.testNetwork');
  return t(spoken ? 'network.mark.main.spoken' : 'network.mark.main');
}

import {
  AsyncStorage,
  listStoreKeys,
  parseStoredKeyName,
  readStoreItem,
  removeStoreItem,
  storeProfileOf,
  writeStoreItem,
  STORE_KEYS,
  type KeyValueStore,
  type RemovableKeyValueStore,
} from './store-keys.ts';
import { AssetRegistry, formatAssetId, parseAssetId } from '@shiba-wallet/core';
import type { Asset, FungibleAsset } from '@shiba-wallet/core';
// Explicit .ts extensions: this module is imported by scripts/check-tokens.mjs
// under Node's type stripping, which resolves relative specifiers literally.
import { USDC_MAINNET } from './erc20.ts';
// The engine's Solana token tables (phase 24 item 1). A package import, so
// Node's type stripping and Metro load the same built module.
import {
  KNOWN_SOLANA_TOKENS,
  SOLANA_DEVNET_CAIP2,
  SOLANA_MAINNET_CAIP2,
  solanaFungibleAsset,
} from '@shiba-wallet/chains-solana';
import { EVM_MAINNET, allEvmProfiles, evmProfileByCaip2, evmProfileFor, isBuiltInEvmChain } from '../config/evm-chain.ts';
import { loadPrefs } from '../config/prefs.ts';
import { t, translateIn } from '../i18n/index.ts';

/**
 * The user's tracked ERC-20 token lists, ONE PER EVM CHAIN (phase 13 item
 * 1): Ethereum mainnet (eip155:1), Ethereum Sepolia (eip155:11155111),
 * Base Sepolia (eip155:84532), Arbitrum Sepolia (eip155:421614) and, since
 * phase 18, Hoodi (eip155:560048) and OP Sepolia (eip155:11155420) — every
 * profile in config/evm-chain.ts. Each
 * list is persisted in AsyncStorage as the JSON produced by core's
 * AssetRegistry.toJSON and rehydrated with AssetRegistry.fromJSON. Tokens
 * are identified by CAIP-19 ids (e.g. "eip155:1/erc20:0xA0b8...eB48"), and
 * every consumer reads the list of the ACTIVE profile only, so a Sepolia
 * token can never appear (or be priced, or be sent) in mainnet mode and a
 * mainnet token never in a test mode.
 *
 * STORAGE KEYS AND THE MIGRATION RULE. Ethereum mainnet keeps the original
 * key, shiba-wallet.tokens.v1, byte for byte: an existing user's stored
 * list IS the mainnet list, nothing is copied or rewritten, and the value
 * is only written again when the user adds or removes a mainnet token
 * (which writes the same JSON shape as before). Every other chain has its
 * own key, shiba-wallet.tokens.v1.<CAIP-2> (for example
 * "shiba-wallet.tokens.v1.eip155:11155111"), so editing a test-network list
 * never touches the mainnet value. Each key's list is filtered to its own
 * chain when read; an entry for another chain inside a key (never written
 * by this app) is kept in storage but never shown.
 *
 * AsyncStorage, not expo-secure-store: like RPC endpoints (see
 * config/networks.ts), the token list is public configuration, not secret
 * key material, and keeping it out of secure storage preserves the
 * invariant that wallet/storage.ts is the only module touching the secure
 * store.
 *
 * Persistence semantics, per chain: a MISSING key means "never customized"
 * and yields that chain's defaults — on mainnet exactly one token, USDC
 * (see USDC_MAINNET in ./erc20.ts for the address verification), and on a
 * test network the tokens the wallet knows there (Circle's test USDC and
 * EURC, KNOWN_TEST_NETWORK_TOKENS below). A PRESENT key — even an empty
 * array — is the user's list verbatim, so removing a default sticks across
 * restarts instead of being resurrected.
 *
 * Every function takes an injectable KeyValueStore (AsyncStorage satisfies
 * the interface directly) so scripts/check-tokens.mjs can exercise the
 * exact store logic under Node with an in-memory map.
 */

/** The mainnet key: unchanged since phase 3, so existing lists stay as they are. */
export const MAINNET_TOKENS_KEY = STORE_KEYS.tokens.name;

/** The AsyncStorage key holding one chain's tracked list. */
export function tokenStoreKey(chainCaip2: string): string {
  return chainCaip2 === EVM_MAINNET.caip2 ? MAINNET_TOKENS_KEY : `${MAINNET_TOKENS_KEY}.${chainCaip2}`;
}

/** The subset of the AsyncStorage API the store needs (injectable; declared in the storage seam). */
export type { KeyValueStore } from './store-keys.ts';

/**
 * True when the app has an EVM profile for this CAIP-2 id (only those chains
 * hold tokens) — a built-in one or a network the user added (feature 33,
 * wallet/custom-networks.ts), whose list starts empty (defaultTokensForChain)
 * and is kept under its own key like every test network's.
 */
export function isTokenChain(chainCaip2: string): boolean {
  return evmProfileByCaip2(chainCaip2) !== undefined;
}

/**
 * The list a chain starts with before the user edits it: USDC on mainnet,
 * Circle's test stablecoins on a test network (knownTokensForChain), nothing
 * elsewhere. The staking tokens (KNOWN_STAKING_TOKENS) are known too but
 * deliberately NOT default-tracked: most users of a test network never
 * stake, and a row for a token they do not hold would only add noise.
 */
export function defaultTokensForChain(chainCaip2: string): FungibleAsset[] {
  if (chainCaip2 === EVM_MAINNET.caip2) return [USDC_MAINNET];
  if (isSolanaTokenChain(chainCaip2)) return defaultSolanaTokens(chainCaip2);
  return knownTokensForChain(chainCaip2);
}

/** Type guard for one persisted entry; malformed entries are dropped. */
function isFungibleAsset(value: unknown): value is FungibleAsset {
  if (typeof value !== 'object' || value === null) return false;
  const a = value as Partial<FungibleAsset>;
  return (
    a.kind === 'fungible' &&
    typeof a.symbol === 'string' &&
    typeof a.name === 'string' &&
    typeof a.decimals === 'number' &&
    Number.isInteger(a.decimals) &&
    a.decimals >= 0 &&
    a.decimals <= 255 &&
    typeof a.assetId === 'object' &&
    a.assetId !== null &&
    typeof a.assetId.chainId === 'string' &&
    typeof a.assetId.namespace === 'string' &&
    typeof a.assetId.reference === 'string'
  );
}

/**
 * Loads the registry stored under one chain's key. Corrupt JSON falls back
 * to that chain's defaults without overwriting the stored value (same
 * discipline as config/networks.ts: never let a bad read break the UI,
 * never destroy data on a possibly-transient failure). The registry may
 * contain entries for other chains (see the key rule above); callers list
 * it with the chain filter.
 */
export async function loadTokenRegistry(
  chainCaip2: string,
  store: KeyValueStore = AsyncStorage,
): Promise<AssetRegistry> {
  const defaults = () => AssetRegistry.fromJSON(defaultTokensForChain(chainCaip2));
  let raw: string | null = null;
  try {
    raw = await readStoreItem(store, tokenStoreKey(chainCaip2));
  } catch {
    raw = null;
  }
  if (raw === null) return defaults();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaults();
    // fromJSON validates each CAIP-19 id (formatAssetId throws on bad
    // ids); the guard above drops entries with wrong shapes/decimals.
    return AssetRegistry.fromJSON(parsed.filter(isFungibleAsset));
  } catch {
    return defaults();
  }
}

async function saveTokenRegistry(
  chainCaip2: string,
  registry: AssetRegistry,
  store: KeyValueStore,
): Promise<void> {
  await writeStoreItem(store, tokenStoreKey(chainCaip2), JSON.stringify(registry.toJSON()));
}

/**
 * The CAIP-2 id of the ACTIVE EVM profile, read from the stored preferences
 * (config/prefs.ts testNetwork) in the same store. Used when a caller does
 * not name a chain, so a module that cannot reach React state (for example
 * a component another slice owns) still gets the active profile's list.
 */
export async function activeTokenChain(store: KeyValueStore = AsyncStorage): Promise<string> {
  const prefs = await loadPrefs(store);
  return evmProfileFor(prefs.testNetwork).caip2;
}

/**
 * The tracked ERC-20 tokens on one chain, in stored order. `chainCaip2`
 * defaults to the ACTIVE profile's chain (activeTokenChain); screens pass
 * their own `evmChain.caip2` explicitly so the list always matches the
 * chain they render.
 */
export async function listTokens(
  chainCaip2?: string,
  store: KeyValueStore = AsyncStorage,
): Promise<FungibleAsset[]> {
  const chain = chainCaip2 ?? (await activeTokenChain(store));
  if (!isTokenChain(chain)) return [];
  const registry = await loadTokenRegistry(chain, store);
  return registry
    .list(chain)
    .filter((a): a is FungibleAsset => a.kind === 'fungible' && a.assetId.namespace === 'erc20');
}

/**
 * Adds a token to the list of ITS OWN chain (the asset's CAIP-19 chain id).
 * Refuses chains the app has no profile for, non-ERC-20 assets, and
 * duplicates by CAIP-19 id — contract addresses are normalized to their
 * EIP-55 checksummed form before the asset is built (see
 * validateErc20ContractAddress), so the same contract can never slip in
 * twice under different casings.
 */
export async function addToken(
  asset: FungibleAsset,
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  const chain = asset.assetId.chainId;
  if (!isTokenChain(chain)) {
    throw new Error(`Tokens can only be tracked on ${allEvmProfiles().map((p) => p.label).join(', ')} (got ${chain}).`);
  }
  if (asset.kind !== 'fungible' || asset.assetId.namespace !== 'erc20') {
    throw new Error('Only ERC-20 tokens can be tracked.');
  }
  const registry = await loadTokenRegistry(chain, store);
  const id = formatAssetId(asset.assetId);
  if (registry.get(id)) {
    throw new Error(`This token is already in your list (${id}).`);
  }
  registry.add(asset as Asset);
  await saveTokenRegistry(chain, registry, store);
}

/**
 * Removes a token by CAIP-19 id from the list of the chain the id names.
 * Nothing is special-cased: the default entries are removable like any
 * other, and stay removed (see the persistence semantics above).
 */
export async function removeToken(
  assetId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<boolean> {
  let chain: string;
  try {
    chain = parseAssetId(assetId).chainId;
  } catch {
    return false;
  }
  if (!isTokenChain(chain)) return false;
  const registry = await loadTokenRegistry(chain, store);
  const removed = registry.remove(assetId);
  if (removed) await saveTokenRegistry(chain, registry, store);
  return removed;
}

// ---------------------------------------------------------------------------
// Known test-network tokens (phase 11 item 6 follow-up F1)
// ---------------------------------------------------------------------------

/**
 * Tokens the wallet KNOWS on each test network. Since phase 13 item 1 they
 * are a test network's DEFAULT tracked list (defaultTokensForChain above),
 * and they stay read-only reference data for the approvals manager and the
 * first-interaction risk check (approvals.ts, risk.ts) and the subscription
 * token list (subscriptions.ts), which consult them even when the user has
 * removed them from the tracked list: the live Sepolia USDC → Permit2
 * allowance left by the Uniswap swaps must stay visible either way
 * (emulator pass finding F1, 2026-10-03).
 *
 * Every address was checked against the issuer's documentation AND the
 * chain:
 *  - Circle, "USDC contract addresses"
 *    (https://developers.circle.com/stablecoins/usdc-contract-addresses,
 *    fetched 2026-10-03 and again 2026-10-04): Ethereum Sepolia
 *    0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 and Base Sepolia
 *    0x036CbD53842c5426634e7929541eC2318f3dCF7e; fetched again 2026-10-04
 *    (phase 14 integration): Arbitrum Sepolia
 *    0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d. The EURC page's testnet
 *    table, fetched the same day, lists no Arbitrum Sepolia EURC, so none is
 *    known there;
 *  - Circle, "EURC contract addresses"
 *    (https://developers.circle.com/stablecoins/eurc-contract-addresses,
 *    fetched 2026-10-03 and again 2026-10-04): Ethereum Sepolia
 *    0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4 (also recorded in AGENTS.md,
 *    2026-10-02 WalletConnect retest) and, listed on the page as fetched
 *    2026-10-04 (it was not on the page the day before), Base Sepolia
 *    0x808456652fdb597867f38412077A9182bf77359F;
 *  - live eth_call reads on 2026-10-04 (ethereum-sepolia-rpc.publicnode.com,
 *    which answered eth_chainId 0xaa36a7, and both
 *    base-sepolia-rpc.publicnode.com and sepolia.base.org, which answered
 *    0x14a34): symbol() and name() "USDC" / "EURC", decimals() 6 for all
 *    four; and for Arbitrum Sepolia USDC, both
 *    arbitrum-sepolia-rpc.publicnode.com and sepolia-rollup.arbitrum.io/rpc
 *    (eth_chainId 0x66eee): symbol() "USDC", name() "USD Coin", decimals() 6.
 *  - phase 18 item 1: OP Sepolia USDC 0x5fd84259d66Cd46123540766Be93DFE6D43130D7
 *    from the same Circle USDC page (fetched 2026-10-11 UTC: "| OP Sepolia |
 *    [`0x5fd84259d66Cd46123540766Be93DFE6D43130D7`]…"), read live the same
 *    day through optimism-sepolia-rpc.publicnode.com and sepolia.optimism.io
 *    (both eth_chainId 0xaa37dc): symbol() "USDC", name() "USDC",
 *    decimals() 6. Circle's EURC page (fetched the same day) lists no OP
 *    Sepolia or Hoodi EURC, so none is known there. Hoodi has no Circle
 *    token: Circle's USDC page lists no USDC on Ethereum Hoodi (its "Morph
 *    Hoodi Testnet" row is Morph's own network, a different chain). The
 *    liquid-staking tokens on Sepolia and Hoodi are listed separately in
 *    KNOWN_STAKING_TOKENS below (known, not default-tracked).
 */
export const KNOWN_TEST_NETWORK_TOKENS: Readonly<Record<string, readonly FungibleAsset[]>> = {
  'eip155:11155111': [
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:11155111',
        namespace: 'erc20',
        reference: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
      },
      symbol: 'USDC',
      name: 'USDC',
      decimals: 6,
    },
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:11155111',
        namespace: 'erc20',
        reference: '0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4',
      },
      symbol: 'EURC',
      name: 'EURC',
      decimals: 6,
    },
  ],
  'eip155:84532': [
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:84532',
        namespace: 'erc20',
        reference: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      },
      symbol: 'USDC',
      name: 'USDC',
      decimals: 6,
    },
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:84532',
        namespace: 'erc20',
        reference: '0x808456652fdb597867f38412077A9182bf77359F',
      },
      symbol: 'EURC',
      name: 'EURC',
      decimals: 6,
    },
  ],
  'eip155:421614': [
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:421614',
        namespace: 'erc20',
        reference: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
      },
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
    },
  ],
  'eip155:11155420': [
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:11155420',
        namespace: 'erc20',
        reference: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7',
      },
      symbol: 'USDC',
      name: 'USDC',
      decimals: 6,
    },
  ],
};

/**
 * A known token, optionally marked as REBASING: its balance changes without
 * any transfer (Lido's stETH), so the wallet shows REBASING_TOKEN_NOTE beside
 * it. The flag lives only in this read-only table; a stored tracked entry
 * never carries it, so isRebasingToken looks the (chain, contract) pair up
 * here and a stored list cannot switch the note on or off.
 */
export type KnownToken = FungibleAsset & { readonly rebasing?: true };

/**
 * The liquid-staking tokens the wallet KNOWS on the test networks it offers
 * staking on (phase 18; features 57/58): Lido's stETH and wstETH on Ethereum
 * Sepolia and Hoodi, Rocket Pool's rETH on Hoodi. They are kept OUT of
 * knownTokensForChain on purpose: that list is also the test networks'
 * default tracked list and the token choices of subscriptions and spending
 * limits, and a rebasing token as a subscription asset is a product
 * decision for those owners. The risk card adds them itself (risk.ts,
 * knownStakingTokensForChain), so a stETH transfer is described by its
 * recipient and the first-interaction search covers them.
 *
 * Sources: the addresses are the engine's pinned staking deployments
 * (packages/chains-evm/src/staking.ts LIDO_DEPLOYMENTS and
 * ROCKET_POOL_DEPLOYMENTS: lidofinance/docs 140c583d sepolia.md / hoodi.md
 * and rocket-pool/smartnode 8c1dad70 networks-default.yml; docs/STAKING.md
 * section 4.1); scripts/check-tokens.mjs pins each entry equal to the
 * engine's table. symbol(), name() and decimals() were read live on
 * 2026-10-11 UTC through two endpoints per chain (Sepolia:
 * ethereum-sepolia-rpc.publicnode.com and 0xrpc.io/sep, eth_chainId
 * 0xaa36a7; Hoodi: ethereum-hoodi-rpc.publicnode.com and
 * rpc.hoodi.ethpandaops.io, eth_chainId 0x88bb0): "stETH" / "Liquid staked
 * Ether 2.0" / 18, "wstETH" / "Wrapped liquid staked Ether 2.0" / 18 on
 * both chains, and "rETH" / "Rocket Pool ETH" / 18 on Hoodi.
 *
 * Only stETH rebases (Lido's integration guide, quoted in docs/STAKING.md
 * 5.3: balances "get recalculated daily when the Lido oracle reports";
 * transfers can arrive "1-2 wei less than expected"). wstETH and rETH do not
 * rebase: their value per token changes instead.
 */
export const KNOWN_STAKING_TOKENS: Readonly<Record<string, readonly KnownToken[]>> = {
  'eip155:11155111': [
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:11155111',
        namespace: 'erc20',
        reference: '0x3e3FE7dBc6B4C189E7128855dD526361c49b40Af',
      },
      symbol: 'stETH',
      name: 'Liquid staked Ether 2.0',
      decimals: 18,
      rebasing: true,
    },
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:11155111',
        namespace: 'erc20',
        reference: '0xB82381A3fBD3FaFA77B3a7bE693342618240067b',
      },
      symbol: 'wstETH',
      name: 'Wrapped liquid staked Ether 2.0',
      decimals: 18,
    },
  ],
  'eip155:560048': [
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:560048',
        namespace: 'erc20',
        reference: '0x3508A952176b3c15387C97BE809eaffB1982176a',
      },
      symbol: 'stETH',
      name: 'Liquid staked Ether 2.0',
      decimals: 18,
      rebasing: true,
    },
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:560048',
        namespace: 'erc20',
        reference: '0x7E99eE3C66636DE415D2d7C880938F2f40f94De4',
      },
      symbol: 'wstETH',
      name: 'Wrapped liquid staked Ether 2.0',
      decimals: 18,
    },
    {
      kind: 'fungible',
      assetId: {
        chainId: 'eip155:560048',
        namespace: 'erc20',
        reference: '0x7322c24752f79c05FFD1E2a6FCB97020C1C264F1',
      },
      symbol: 'rETH',
      name: 'Rocket Pool ETH',
      decimals: 18,
    },
  ],
};

/**
 * A pinned staking token's full name by its symbol ("stETH" → "Liquid
 * staked Ether 2.0"), from KNOWN_STAKING_TOKENS on any chain; null for a
 * symbol the table does not hold. Used for what screen readers say (pass
 * p20c finding 6: TalkBack spelled "STETH" and "WSTETH" letter by letter).
 */
export function stakingTokenName(symbol: string): string | null {
  for (const tokens of Object.values(KNOWN_STAKING_TOKENS)) {
    const t = tokens.find((x) => x.symbol === symbol);
    if (t) return t.name;
  }
  return null;
}

/**
 * The one-line note shown beside a rebasing token (Home row, preview). It is
 * the string table's 'home.rebasing' in English; it stays exported under
 * this name because the threat model cites it by name.
 */
export const REBASING_TOKEN_NOTE = translateIn('en', 'home.rebasing');

/**
 * True when the token at `contract` on `chainCaip2` is a known rebasing
 * token (KNOWN_STAKING_TOKENS with rebasing: true). The whole address must
 * match (case-insensitively) on that exact chain.
 */
export function isRebasingToken(chainCaip2: string, contract: string): boolean {
  const lower = contract.toLowerCase();
  return (KNOWN_STAKING_TOKENS[chainCaip2] ?? []).some(
    (t) => t.rebasing === true && t.assetId.reference.toLowerCase() === lower,
  );
}

/** REBASING_TOKEN_NOTE for a known rebasing token, else null (the Home row's and the preview's one line). */
export function rebasingTokenNote(chainCaip2: string, contract: string): string | null {
  return isRebasingToken(chainCaip2, contract) ? REBASING_TOKEN_NOTE : null;
}

/**
 * Deletes the tracked-token list of a network the user added (feature 33),
 * when that network is removed: its key, shiba-wallet.tokens.v1.<CAIP-2>, is
 * removed (or, for a store without removeItem, set to an empty list — the
 * same thing for a custom network, whose default list is empty). Every
 * other key is untouched. Refuses a built-in chain, so a programming error
 * can never delete the mainnet list or a test network's. Returns true when
 * a stored list existed.
 */
export async function forgetTokensForChain(
  chainCaip2: string,
  store: KeyValueStore & { removeItem?: (key: string) => Promise<void> } = AsyncStorage,
): Promise<boolean> {
  if (chainCaip2 === EVM_MAINNET.caip2 || isBuiltInEvmChain(chainCaip2)) {
    throw new Error(`The token list of a built-in network is never deleted (${chainCaip2}).`);
  }
  const key = tokenStoreKey(chainCaip2);
  if ((await readStoreItem(store, key)) === null) return false;
  if (store.removeItem) await removeStoreItem(store, key);
  else await writeStoreItem(store, key, '[]');
  return true;
}

/** The fixed start of every other chain's list key, shiba-wallet.tokens.v1.<CAIP-2> (store-keys.ts tokensPerChain). */
const PER_CHAIN_TOKENS_PREFIX = STORE_KEYS.tokensPerChain.name;

/**
 * Wipe support (pass p23-build finding 1): deletes every tracked-token list
 * of the wallet the store is scoped to, so each network shows its defaults
 * again (a missing key means "never customized", see the persistence notes
 * at the top of this file). Removed: the mainnet key, the key of every EVM
 * profile the app knows now (built-in and registered custom networks), and,
 * when the store can list its keys (AsyncStorage can; a profile-bound view
 * cannot), every other stored list key of the same profile, such as one left
 * by a network that is no longer registered. Another profile's lists (the
 * second wallet of a duress PIN) are never touched. Throws when the store
 * cannot delete keys, because writing an empty list instead would hide the
 * defaults. Returns how many stored lists were deleted.
 */
export async function resetTrackedTokens(
  store: RemovableKeyValueStore & { getAllKeys?: () => Promise<readonly string[]> } = AsyncStorage,
): Promise<number> {
  if (!store.removeItem) throw new Error('This store cannot delete keys, so the tracked-token lists were not reset.');
  const keys = new Set<string>([MAINNET_TOKENS_KEY]);
  for (const profile of allEvmProfiles()) keys.add(tokenStoreKey(profile.caip2));
  // The Solana slot's two lists (phase 24 item 1), named here too so a store
  // that cannot list its keys still loses them.
  for (const caip2 of SOLANA_TOKEN_CHAINS) keys.add(tokenStoreKey(caip2));
  if (store.getAllKeys) {
    const ownPrefix = storeProfileOf(store).keyPrefix;
    const lister = store as { getAllKeys: () => Promise<readonly string[]> };
    for (const raw of await listStoreKeys(lister)) {
      const parsed = parseStoredKeyName(raw);
      if (!parsed || parsed.keyPrefix !== ownPrefix) continue;
      if (parsed.key === MAINNET_TOKENS_KEY || parsed.key.startsWith(PER_CHAIN_TOKENS_PREFIX)) keys.add(parsed.key);
    }
  }
  let removed = 0;
  for (const key of keys) {
    if ((await readStoreItem(store, key)) === null) continue;
    await removeStoreItem(store, key);
    removed += 1;
  }
  return removed;
}

/**
 * The known tokens on one CAIP-2 chain (empty for mainnet and unknown
 * chains): Circle's test stablecoins (KNOWN_TEST_NETWORK_TOKENS). The
 * staking tokens are listed by knownStakingTokensForChain.
 */
export function knownTokensForChain(chainCaip2: string): FungibleAsset[] {
  return [...(KNOWN_TEST_NETWORK_TOKENS[chainCaip2] ?? [])];
}

/**
 * The Tokens screen's test-network sentence, with its example built from
 * the tokens known on that chain (knownTokensForChain), so it names only
 * tokens that exist there: "…(such as test USDC and EURC)…" on Ethereum
 * Sepolia and Base Sepolia, "…(such as test USDC)…" on Arbitrum Sepolia and
 * OP Sepolia (Circle lists no EURC there), and no example on a test network
 * with no known token (Hoodi, a test network you added). Phase 18 emulator
 * finding 7: OP Sepolia's text named EURC, which does not exist there.
 */
export function testNetworkTokenValueSentence(chainCaip2: string): string {
  // Shown on the Tokens screen only; through the string table (slice p29-P), in English exactly the sentences built
  // here before. The symbols go in as they are.
  const symbols = knownTokensForChain(chainCaip2).map((token) => token.symbol);
  if (symbols.length === 0) return t('tokens.testnet.noValueAtAll');
  const list = symbols.length > 1 ? `${symbols.slice(0, -1).join(', ')} ${t('common.and')} ${symbols[symbols.length - 1]!}` : symbols[0]!;
  return t('tokens.testnet.noValueExamples', { list });
}

/** The known liquid-staking tokens on one CAIP-2 chain (KNOWN_STAKING_TOKENS; empty elsewhere). */
export function knownStakingTokensForChain(chainCaip2: string): KnownToken[] {
  return [...(KNOWN_STAKING_TOKENS[chainCaip2] ?? [])];
}

/**
 * The token row's second line: the token's name (when it is not just the
 * symbol again) and "ERC-20". The symbol is the row's title on every row, as
 * USDC and EURC read; a long name such as Lido's "Liquid staked Ether 2.0"
 * goes here, on one line (HomeScreen's token rows; phase 18 item 3 emulator
 * finding 6).
 */
export function tokenRowSubtitle(token: Pick<FungibleAsset, 'symbol' | 'name'>): string {
  return token.name && token.name !== token.symbol ? `${token.name} · ERC-20` : 'ERC-20';
}

// ---------------------------------------------------------------------------
// Solana tracked tokens (phase 24 item 1, feature 43)
// ---------------------------------------------------------------------------

/**
 * The two Solana networks whose tracked lists this wallet keeps: Solana
 * mainnet and Solana devnet, by the engine's CAIP-2 ids
 * (packages/chains-solana tokenTransfer.ts SOLANA_MAINNET_CAIP2 /
 * SOLANA_DEVNET_CAIP2, from the ChainAgnostic namespaces repository
 * solana/caip2.md). Each list is stored like an EVM test network's, under
 * shiba-wallet.tokens.v1.<CAIP-2> (the declared tokensPerChain family in
 * store-keys.ts), as core's AssetRegistry JSON; entries are fungible assets
 * in the CAIP-19 "token" namespace whose reference is the mint address, so
 * the registry stays chain-agnostic.
 */
export const SOLANA_TOKEN_CHAINS: readonly string[] = [SOLANA_MAINNET_CAIP2, SOLANA_DEVNET_CAIP2];

/** True for the two Solana networks above. */
export function isSolanaTokenChain(chainCaip2: string): boolean {
  return SOLANA_TOKEN_CHAINS.includes(chainCaip2);
}

/**
 * The list a Solana network starts with: USDC only — Circle's devnet USDC
 * (4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU) on devnet and Circle's USDC
 * (EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v) on mainnet, both from the
 * engine's KNOWN_SOLANA_TOKENS (Circle's "USDC contract addresses" page,
 * fetched 2026-11-07; the devnet mint read on-chain that day, the mainnet
 * mint NOT read on-chain by the engine slice). Paxos's devnet PYUSD is known
 * to the engine but deliberately not default-tracked. The decimals stored
 * here come from that table; the wallet re-reads the mint before it shows a
 * balance and before every send (spl-tokens.ts), and a send is refused when
 * the mint's own decimals differ.
 */
export function defaultSolanaTokens(chainCaip2: string): FungibleAsset[] {
  return KNOWN_SOLANA_TOKENS.filter((t) => t.caip2 === chainCaip2 && t.symbol === 'USDC').map((t) =>
    solanaFungibleAsset({ caip2: t.caip2, mint: t.mint, symbol: t.symbol, name: t.name, decimals: t.decimals }),
  );
}

/** The tracked tokens of one Solana network, in stored order (that network's defaults when never edited). */
export async function listSolanaTokens(
  chainCaip2: string,
  store: KeyValueStore = AsyncStorage,
): Promise<FungibleAsset[]> {
  if (!isSolanaTokenChain(chainCaip2)) return [];
  const registry = await loadTokenRegistry(chainCaip2, store);
  return registry
    .list(chainCaip2)
    .filter((a): a is FungibleAsset => a.kind === 'fungible' && a.assetId.namespace === 'token');
}

/**
 * Adds a Solana token to the list of its own network (the asset's CAIP-2
 * id). Refuses another chain, an asset outside the CAIP-19 "token"
 * namespace, and a duplicate by CAIP-19 id (the mint address is the
 * reference, and base58 has one spelling, so a mint cannot be added twice).
 */
export async function addSolanaToken(
  asset: FungibleAsset,
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  const chain = asset.assetId.chainId;
  if (!isSolanaTokenChain(chain)) {
    throw new Error(`Solana tokens can only be tracked on Solana mainnet or Solana devnet (got ${chain}).`);
  }
  if (asset.kind !== 'fungible' || asset.assetId.namespace !== 'token') {
    throw new Error('Only fungible Solana tokens can be tracked.');
  }
  const registry = await loadTokenRegistry(chain, store);
  const id = formatAssetId(asset.assetId);
  if (registry.get(id)) throw new Error(`This token is already in your list (${id}).`);
  registry.add(asset as Asset);
  await saveTokenRegistry(chain, registry, store);
}

/** Removes a Solana token by CAIP-19 id from the list of the network the id names. */
export async function removeSolanaToken(
  assetId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<boolean> {
  let chain: string;
  try {
    chain = parseAssetId(assetId).chainId;
  } catch {
    return false;
  }
  if (!isSolanaTokenChain(chain)) return false;
  const registry = await loadTokenRegistry(chain, store);
  const removed = registry.remove(assetId);
  if (removed) await saveTokenRegistry(chain, registry, store);
  return removed;
}

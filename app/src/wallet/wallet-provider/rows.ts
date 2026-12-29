// The public account rows the wallet provider (../WalletContext.tsx) shows,
// and the account list as launch and "Reset account list" load it. Module
// level, with no React: moved from WalletContext.tsx unchanged, and exported
// for the provider and its hooks.
import { mnemonicToSeed } from '@shiba-wallet/core';
import { CHAINS } from '../chains';
import { importedKeyVault, savePublicAccount, type ImportedKeyInfo, type PublicChainEntry } from '../storage';
import { IMPORTED_KEY_PATH, MULTISIG_PATH, WATCH_ONLY_PATH, importedAccountId } from '../account-ids';
import { deriveSignetAddress, signetCacheEntry, type SignetAddress } from '../bitcoin-signet';
import { multisigListEntries, type MultisigAccountEntry } from '../multisig';
import {
  MAX_ACCOUNTS,
  reconcileImportedAccounts,
  reconcileMultisigAccounts,
  reconcileStoredImportedAccounts,
  reconcileStoredMultisigAccounts,
  deriveChainAccounts,
  loadAccounts,
  type AccountsState,
  type ChainAccount,
} from '../accounts';
import type { MultisigAccountInfo } from '../WalletContext';

/**
 * Derives the public data (addresses, paths) of the given accounts on
 * every launch chain from the mnemonic, through the single mapping in
 * ./accounts.ts. The 64-byte seed is zeroed before returning and the
 * DerivedAccount objects (which capture private keys in their sign
 * closures) are dropped inside deriveChainAccounts; only addresses and
 * paths leave this function. Signing re-derives on demand (signWith).
 */
export function derivePublic(
  mnemonic: string,
  indices: number[],
  signetOut?: Record<number, SignetAddress>,
): Record<number, ChainAccount[]> {
  const seed = mnemonicToSeed(mnemonic);
  try {
    const out: Record<number, ChainAccount[]> = {};
    for (const index of indices) {
      out[index] = deriveChainAccounts(seed, index);
      // Phase 28 item 2: the account's Bitcoin signet address (coin type 1)
      // from the same seed, so the switch never needs a prompt for an
      // account derived from now on (./bitcoin-signet.ts).
      if (signetOut) signetOut[index] = deriveSignetAddress(seed, index);
    }
    return out;
  } finally {
    seed.fill(0);
  }
}

export const EVM_SLOT = 'eip155:1';

/** Public data for the secure-storage account cache (no key material). */
export function toPublicEntries(accounts: ChainAccount[]): PublicChainEntry[] {
  return accounts.map(({ chainId, address, path }) => ({ chainId, address, path }));
}

/**
 * Rebuilds ChainAccount rows from cached public entries, in launch-chain
 * order with the current display metadata. null unless every launch chain
 * is present (an incomplete entry is re-derived instead of half-shown).
 */
export function hydratePublic(entries: PublicChainEntry[] | null): ChainAccount[] | null {
  if (!entries) return null;
  const out: ChainAccount[] = [];
  for (const { provider, symbol, accent } of CHAINS) {
    const entry = entries.find((e) => e.chainId === provider.chainId);
    if (!entry) return null;
    out.push({
      chainId: provider.chainId,
      name: provider.name,
      symbol,
      accent,
      address: entry.address,
      path: entry.path,
    });
  }
  return out;
}

/**
 * Best-effort write of the public cache; a failure only costs a later
 * re-derivation. An account's Bitcoin signet address (phase 28 item 2), when
 * known, is stored as one more entry after the launch chains' entries;
 * hydratePublic ignores it (it reads the launch chains only), so an older
 * reader of the cache is unaffected.
 */
export async function cachePublic(
  derived: Record<number, ChainAccount[]>,
  signet: Record<number, SignetAddress> = {},
): Promise<void> {
  for (const [index, accounts] of Object.entries(derived)) {
    const sig = signet[Number(index)];
    const entries = toPublicEntries(accounts);
    await savePublicAccount(Number(index), sig ? [...entries, signetCacheEntry(sig)] : entries).catch(() => undefined);
  }
}

/**
 * The rows of an imported account: its Ethereum address only, labelled with
 * IMPORTED_KEY_PATH instead of a derivation path. There is deliberately no
 * Bitcoin, Dogecoin or Solana row; Home shows those networks as not
 * available for an imported key.
 */
export function importedRows(info: ImportedKeyInfo): ChainAccount[] {
  const evm = CHAINS.find((c) => c.provider.chainId === EVM_SLOT)!;
  return [
    {
      chainId: EVM_SLOT,
      name: evm.provider.name,
      symbol: evm.symbol,
      accent: evm.accent,
      address: info.address,
      path: IMPORTED_KEY_PATH,
    },
  ];
}

/** The imported accounts' rows from the vault's public record (no prompt). */
export function importedRowsFrom(keys: readonly ImportedKeyInfo[]): Record<number, ChainAccount[]> {
  const out: Record<number, ChainAccount[]> = {};
  for (const info of keys) out[importedAccountId(info.slot)] = importedRows(info);
  return out;
}

/** Phrase-derived indices of a list (imported, watch-only and multisig ids are never derived). */
export function derivedIndices(state: AccountsState): number[] {
  return state.accounts.filter((a) => !a.imported && !a.watchOnly && !a.multisig).map((a) => a.index);
}

/**
 * The row of a watch-only account: its Ethereum address only, from the
 * account store, labelled with WATCH_ONLY_PATH instead of a derivation path.
 * Home shows Bitcoin, Dogecoin and Solana as not available for it.
 */
export function watchOnlyRows(address: string): ChainAccount[] {
  const evm = CHAINS.find((c) => c.provider.chainId === EVM_SLOT)!;
  return [
    {
      chainId: EVM_SLOT,
      name: evm.provider.name,
      symbol: evm.symbol,
      accent: evm.accent,
      address,
      path: WATCH_ONLY_PATH,
    },
  ];
}

/** The watch-only accounts' rows from the account store (public data; no prompt, no secure storage). */
export function watchOnlyRowsFrom(state: AccountsState): Record<number, ChainAccount[]> {
  const out: Record<number, ChainAccount[]> = {};
  for (const a of state.accounts) {
    if (a.watchOnly && a.address) out[a.index] = watchOnlyRows(a.address);
  }
  return out;
}

/**
 * The row of a multi-signature account: its Ethereum address only (from the
 * account store, which mirrors the multisig store), labelled with
 * MULTISIG_PATH instead of a derivation path. Home shows Bitcoin, Dogecoin
 * and Solana as not available for it.
 */
export function multisigRows(address: string): ChainAccount[] {
  const evm = CHAINS.find((c) => c.provider.chainId === EVM_SLOT)!;
  return [
    {
      chainId: EVM_SLOT,
      name: evm.provider.name,
      symbol: evm.symbol,
      accent: evm.accent,
      address,
      path: MULTISIG_PATH,
    },
  ];
}

/** The multisig accounts' rows from the account store (public data; no prompt, no secure storage). */
export function multisigRowsFrom(state: AccountsState): Record<number, ChainAccount[]> {
  const out: Record<number, ChainAccount[]> = {};
  for (const a of state.accounts) {
    if (a.multisig && a.address) out[a.index] = multisigRows(a.address);
  }
  return out;
}

/** The account views' facts per multisig id, from the multisig store's entries. */
export function multisigInfoFrom(entries: readonly MultisigAccountEntry[] | null): Record<number, MultisigAccountInfo> {
  const out: Record<number, MultisigAccountInfo> = {};
  for (const e of entries ?? []) out[e.id] = { chain: e.chain, localSigner: e.localSigner, label: e.label };
  return out;
}

/**
 * The account list brought in step with the multisig store (a record always
 * has an entry; an entry whose record is gone is dropped). An unreadable
 * multisig store leaves the list as it is. The result is computed from
 * `state` (so a list reconciled in memory only, e.g. after a failed write,
 * is kept) and persisted only when something changed; a failed write costs
 * nothing but a repeat at the next launch. Never throws.
 */
export async function withStoredMultisigs(
  state: AccountsState,
): Promise<{ state: AccountsState; entries: MultisigAccountEntry[] | null }> {
  const entries = await multisigListEntries().catch(() => null);
  const next = reconcileMultisigAccounts(state, entries);
  if (next.changed) await reconcileStoredMultisigAccounts(entries).catch(() => undefined);
  return { state: next.state, entries };
}

/**
 * The account list as launch loads it: brought in step with the
 * imported-key vault (a key on this phone always has an entry; an entry
 * whose key is gone is dropped) and with the multisig store, plus the
 * imported accounts' rows from the vault's public record. No prompt: the
 * vault's record and the multisig store hold addresses only. Used at launch
 * and after "Reset account list", so both list the same accounts.
 */
export async function loadAccountsWithImported(): Promise<{
  state: AccountsState;
  imported: Record<number, ChainAccount[]>;
  entries: MultisigAccountEntry[] | null;
}> {
  const list = await importedKeyVault.list().catch(() => ({ keys: [] as ImportedKeyInfo[], damaged: true }));
  const withImported = await reconcileStoredImportedAccounts(list.damaged ? null : list.keys.map((k) => k.slot)).catch(
    async () => reconcileImportedAccounts(await loadAccounts(), list.damaged ? null : list.keys.map((k) => k.slot)).state,
  );
  // Multi-signature accounts (phase 18 item 3): every stored multisig is
  // listed as an account; public data only, no prompt.
  const { state, entries } = await withStoredMultisigs(withImported);
  return { state, imported: importedRowsFrom(list.keys), entries };
}

/** Every index the cache can hold (accounts are hidden, never deleted, so indices stay below MAX_ACCOUNTS). */
export const ALL_CACHE_INDICES = Array.from({ length: MAX_ACCOUNTS }, (_, i) => i);

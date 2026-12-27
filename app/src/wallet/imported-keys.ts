// Single private-key import (Tier 1 feature 12; ADR D9 in
// docs/ARCHITECTURE.md). Pure functions over the engine's key code, kept
// free of React Native so scripts/check-key-import.mjs runs this exact file
// under Node's type stripping.
//
// The Chairperson approved the feature (2026-10-04) on the condition that an
// imported account is labelled everywhere as NOT covered by the recovery
// phrase; the sentences shared by every screen live in ./account-ids.ts.

import type { ChainKeyProvider, DerivedAccount } from '@shiba-wallet/core';
import { evmAccountFromPrivateKey, isValidEvmPrivateKey, publicKeyToEvmAddress } from '@shiba-wallet/core';
import { ACCOUNT_CHANGED_MESSAGE } from './accounts.ts';
import { IMPORTED_KEY_EVM_ONLY, IMPORTED_KEY_PATH } from './account-ids.ts';
import { recoveryPhraseWords } from './phrase-input.ts';
import { t, translateIn } from '../i18n/index.ts';

export type ParsedPrivateKey =
  | {
      ok: true;
      /** Canonical form stored in the vault: 0x + 64 lowercase hex. */
      hex: string;
      /** EIP-55 address, computed by core (noble). */
      address: string;
    }
  | { ok: false; error: string };

export const KEY_EMPTY_ERROR = 'Paste or scan an Ethereum private key.';
export const KEY_LOOKS_LIKE_PHRASE_ERROR =
  'This looks like a recovery phrase, not a private key. Only single Ethereum private keys can be ' +
  'imported here; a recovery phrase replaces the whole wallet and is entered when the wallet is set up.';
export const KEY_NOT_HEX_ERROR =
  'A private key contains only the characters 0–9 and a–f (it may start with 0x). Check what was pasted.';
export const KEY_ZERO_ERROR = 'This value is zero, which is not a valid private key.';
export const KEY_OUT_OF_RANGE_ERROR =
  'This value is not a valid Ethereum private key: it is not below the secp256k1 curve order.';
export const KEY_ADDRESS_INSTEAD_ERROR =
  'This is an Ethereum address (40 characters), not a private key (64 characters). An address cannot ' +
  'be imported as an account.';

export function keyLengthError(length: number): string {
  return (
    'An Ethereum private key is 64 hexadecimal characters (32 bytes), optionally starting with 0x. ' +
    `This one has ${length}.`
  );
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Validates pasted, typed or scanned text as an EVM private key, with the
 * engine's own range check (core isValidEvmPrivateKey → @noble/curves
 * secp256k1.utils.isValidSecretKey: 1 ≤ key < n) and address derivation
 * (core publicKeyToEvmAddress). Accepts 64 hex characters with or without
 * 0x, in any letter case, with surrounding whitespace. Nothing else is
 * accepted: no other encodings, no keystore files, no other chains.
 */
export function parsePrivateKeyInput(raw: string): ParsedPrivateKey {
  const text = raw.trim();
  if (text === '') return { ok: false, error: KEY_EMPTY_ERROR };
  // Twelve or more letter-only words, split by the same rule as the Import
  // screen (./phrase-input.ts), so a phrase typed with the iOS double-space
  // full stop is recognised here too.
  const phraseWords = recoveryPhraseWords(text);
  if (phraseWords.length >= 12 && phraseWords.every((w) => /^[a-z]+$/.test(w))) {
    return { ok: false, error: KEY_LOOKS_LIKE_PHRASE_ERROR };
  }
  const body = /^0x/i.test(text) ? text.slice(2) : text;
  if (!/^[0-9a-fA-F]*$/.test(body)) return { ok: false, error: KEY_NOT_HEX_ERROR };
  if (body.length === 40) return { ok: false, error: KEY_ADDRESS_INSTEAD_ERROR };
  if (body.length !== 64) return { ok: false, error: keyLengthError(body.length) };
  const lower = body.toLowerCase();
  const bytes = hexToBytes(lower);
  try {
    if (bytes.every((b) => b === 0)) return { ok: false, error: KEY_ZERO_ERROR };
    if (!isValidEvmPrivateKey(bytes)) return { ok: false, error: KEY_OUT_OF_RANGE_ERROR };
    return { ok: true, hex: `0x${lower}`, address: publicKeyToEvmAddress(bytes) };
  } finally {
    bytes.fill(0);
  }
}

/** An account the import is checked against (public data only). */
export interface ExistingAccount {
  name: string;
  imported: boolean;
  /** True for a watch-only account (feature 10): an address the wallet follows without a key. */
  watchOnly?: boolean;
  evmAddress: string | null;
}

/**
 * Refuses an import whose address is already in the wallet: one of the
 * listed accounts from the recovery phrase (hidden ones included), or an
 * imported key. Returns the plain sentence, or null when the key is new.
 * Only LISTED phrase accounts can be checked; a key that equals a phrase
 * account the user has not added yet cannot be recognised without deriving
 * every possible index.
 */
export function duplicateImportError(address: string, accounts: readonly ExistingAccount[]): string | null {
  const lower = address.toLowerCase();
  const match = accounts.find((a) => a.evmAddress?.toLowerCase() === lower);
  if (!match) return null;
  if (match.imported) {
    return `This key is already imported as ${match.name} (${match.evmAddress}). It was not imported again.`;
  }
  if (match.watchOnly) {
    return (
      `This key controls ${match.name} (${match.evmAddress}), which this wallet only watches. Remove the ` +
      'watch-only account in Settings → Accounts first, then import the key. Nothing was imported.'
    );
  }
  return (
    `This key belongs to ${match.name} (${match.evmAddress}), which already comes from your recovery ` +
    'phrase. It is already in this wallet, so it was not imported.'
  );
}

/**
 * The known gap of duplicateImportError, closed from the other side: a key
 * equal to a phrase account that was not listed yet cannot be recognised at
 * import time (that would need the phrase), but when that phrase account is
 * added later its address is known. Returns the note to show then (the
 * account is added either way: an index is never reused, so refusing would
 * not give the user a different account), or null when the new account's
 * address is not one of the imported ones. The note's title is the string
 * table's 'accounts.importedWas'.
 */
export function phraseAccountSameAsImportedNote(
  added: { name: string; imported: boolean; evmAddress: string | null },
  accounts: readonly ExistingAccount[],
): string | null {
  if (added.imported || !added.evmAddress) return null;
  const lower = added.evmAddress.toLowerCase();
  const match = accounts.find((a) => a.imported && a.evmAddress?.toLowerCase() === lower);
  if (!match) return null;
  return (
    `${added.name} comes from your recovery phrase and has the same Ethereum address (${added.evmAddress}) as ` +
    `${match.name}. That imported key is this phrase account's key, so your recovery phrase does back it up. ` +
    `You can use ${added.name} instead and remove the imported copy in Settings → Accounts. Before removing it, ` +
    'move anything its smart account holds: the phrase account’s smart account has a different address.'
  );
}

/**
 * The signing half of WalletContext.signWith for an imported account, kept
 * pure so the check script runs the exact code: builds the engine's
 * DerivedAccount for the key (core evmAccountFromPrivateKey — the same
 * signing closure as a derived EVM key) and refuses — before any signing —
 * unless the provider is an EVM one and the key controls exactly the
 * address the operation was prepared for. The caller zeroes `keyBytes`
 * after the operation and must not retain the returned account.
 */
export function importedSignerFor(
  provider: ChainKeyProvider,
  keyBytes: Uint8Array,
  expectAddress: string,
): DerivedAccount {
  if (!provider.chainId.startsWith('eip155:')) throw new Error(IMPORTED_KEY_EVM_ONLY);
  const account = evmAccountFromPrivateKey(keyBytes, IMPORTED_KEY_PATH);
  if (account.address.toLowerCase() !== expectAddress.toLowerCase()) {
    throw new Error(ACCOUNT_CHANGED_MESSAGE);
  }
  return account;
}

/** 0x + 64 hex → 32 bytes (the caller zeroes them). */
export function importedKeyBytes(hex: string): Uint8Array {
  if (!/^0x[0-9a-f]{64}$/.test(hex)) throw new Error('The stored imported key is malformed.');
  return hexToBytes(hex.slice(2));
}

// ---------------------------------------------------------------------------
// Screen copy (pinned by scripts/check-key-import.mjs)
// ---------------------------------------------------------------------------

/*
 * The screens' sentences about imported keys live only in the string table:
 * the import screen's 'importKey.intro', 'importKey.warning' and
 * 'importKey.clipboardNote'; the account dialogs' 'accounts.importedWas',
 * 'accounts.removeImported.title', '.confirmTitle' and '.confirmMessage',
 * 'accounts.revealImported.title' and '.message'; the reveal view's
 * 'importedKey.reveal.clipboardNote'.
 */

/**
 * The backup sentence shared by the account switcher and Settings →
 * Accounts (finding 2 of the 2026-10-04 private-key run: Settings opened
 * with "Every account comes from your one recovery phrase" and only then
 * appended the exception).
 *
 * `keyless` names the accounts without a key of their own that the list
 * also shows (the account switcher lists watch-only addresses and
 * multi-signature accounts; phase 18 item 3 emulator finding 7a: with a
 * multisig listed the switcher still said "Every account comes from your one
 * recovery phrase"). With any of them the sentence names every exception, so
 * it stays true as one statement; without them (the default, Settings →
 * Accounts) it is exactly what it was.
 */
export function accountsBackupHint(
  anyImported: boolean,
  keyless: { watchOnly?: boolean; multisig?: boolean } = {},
): string {
  // Through the string table (phase 23 item 8, fourth pass): the kinds and
  // the list's "and" are entries too; in English exactly the sentences this
  // function built before ('accounts.backupHint.imported' and
  // 'accounts.backupHint.phraseOnly' included).
  const others = [keyless.watchOnly ? t('accounts.kind.watchOnly') : null, keyless.multisig ? t('accounts.kind.multisig') : null].filter(
    (k): k is string => k !== null,
  );
  if (others.length === 0) return anyImported ? t('accounts.backupHint.imported') : t('accounts.backupHint.phraseOnly');
  const kinds = [...(anyImported ? [t('accounts.kind.imported')] : []), ...others];
  const listed = kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join(', ')} ${t('common.and')} ${kinds[kinds.length - 1]}`;
  return anyImported
    ? t('accounts.backupHint.exceptImported', { kinds: listed })
    : t('accounts.backupHint.except', { kinds: listed });
}

export const IMPORT_KEY_SAVED_TITLE = 'Private key imported';

/** The message after an import: English, its clipboard sentence included ('importKey.clipboardNote'). */
export function importKeySavedMessage(name: string, address: string, protectionDetail: string | null): string {
  const storage = protectionDetail
    ? ` It is in standard secure storage because biometric protection was not possible (${protectionDetail}); Settings → Recovery phrase protection can try again.`
    : '';
  return (
    `${name} (${address}) was added. Your recovery phrase does NOT back up this account: keep the ` +
    `private key somewhere safe yourself.${storage} ${translateIn('en', 'importKey.clipboardNote')}`
  );
}

/**
 * The first removal dialog. `stranded` is importedRemovalStrandedSentence's
 * sentence about the key's smart account on the current network (null when
 * there is nothing to name); it is appended unchanged.
 */
export function removeImportedMessage(name: string, address: string, stranded: string | null = null): string {
  // Through the string table (phase 23 item 8, fourth pass); `stranded` is
  // appended as given. In English exactly the message this built before.
  return t('accounts.removeImported.message', { name, address }) + (stranded ? ` ${stranded}` : '');
}

/** What the removal dialog knows about the key's smart account (aa.ts OwnerSmartAccountHoldings, by shape). */
export type ImportedRemovalHoldings =
  | { kind: 'none' }
  | { kind: 'smart-account'; network: string; address: string; deployed: boolean; balance: bigint; deposit: bigint }
  | { kind: 'eip7702'; network: string; address: string; deposit: bigint }
  | { kind: 'unknown'; network: string };

/**
 * The removal dialog's sentence about what else the key controls on the
 * current network (finding 5 of the 2026-10-04 private-key run), or null
 * when there is nothing to name: no smart-account settings, or a smart
 * account that is not deployed and holds nothing and has no deposit, or an
 * EIP-7702 upgrade with no deposit. Only the network in use was read, and
 * the sentence says so. `format` renders a wei amount with its unit.
 */
export function importedRemovalStrandedSentence(
  holdings: ImportedRemovalHoldings,
  format: (wei: bigint) => string,
): string | null {
  switch (holdings.kind) {
    case 'none':
      return null;
    case 'unknown':
      return (
        `This key may also control a smart account on ${holdings.network}; it could not be checked just now. ` +
        'Anything that smart account holds, and its EntryPoint deposit, would be stranded too.'
      );
    case 'eip7702':
      if (holdings.deposit <= 0n) return null;
      return (
        `This account is upgraded (EIP-7702) on ${holdings.network}, and the EntryPoint holds a deposit of ` +
        `${format(holdings.deposit)} for it, which only this key can use; it would be stranded too. Other ` +
        'networks were not checked.'
      );
    case 'smart-account':
      if (!holdings.deployed && holdings.balance <= 0n && holdings.deposit <= 0n) return null;
      return (
        `This key also controls the smart account ${holdings.address} on ${holdings.network}` +
        `${holdings.deployed ? '' : ' (not deployed yet)'}, which holds ${format(holdings.balance)} and an ` +
        `EntryPoint deposit of ${format(holdings.deposit)}. Only this key can move them, so they, and any ` +
        'tokens or NFTs that smart account holds, would be stranded too. Other networks were not checked.'
      );
  }
}

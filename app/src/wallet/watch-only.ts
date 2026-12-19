// Watch-only accounts (Tier 1 feature 10): follow any Ethereum address with
// no key. Pure functions and screen copy, kept free of React Native so
// scripts/check-watch-only.mjs runs this exact file under Node's type
// stripping (hence the explicit .ts extensions on relative imports).
//
// What a watch-only account is: an EVM address the user typed, pasted or
// scanned, stored in EIP-55 form with a name in the account store
// (./accounts.ts) and NOTHING else. There is no key for it in secure
// storage, in the imported-key vault or anywhere in memory, so the wallet
// can show its balances, tokens, history and NFTs but can never sign or send
// for it. Its id range (./account-ids.ts) is refused by every derivation
// and imported-key helper, and WalletContext.signWith refuses it before
// anything is read (assertAccountCanSign).

import { EVM_CHAIN_ID, validateRecipient } from './send.ts';
import { extractScannedAddress } from './scan.ts';
import { watchOnlyDuplicateError } from './accounts.ts';
import { t } from '../i18n/index.ts';

export {
  WATCH_ONLY_NOTICE,
  WATCH_ONLY_NO_CHAIN,
  WATCH_ONLY_SIGN_REFUSAL,
  WATCH_ONLY_NAME_SUFFIX,
} from './account-ids.ts';

/** An account the new watch-only address is checked against (public data only). */
export interface KnownAccount {
  /** The name as every screen shows it (with its suffix for imported and watch-only accounts). */
  name: string;
  /** Its Ethereum address, or null when it is not known without the phrase. */
  evmAddress: string | null;
  kind: 'phrase' | 'imported' | 'watch-only' | 'multisig';
}

export type WatchAddressCheck =
  | {
      ok: true;
      /** EIP-55 form, as stored. */
      address: string;
      /** validateRecipient's note, e.g. that an all-lowercase address was given a checksum. */
      note?: string;
    }
  | { ok: false; error: string };

/** Refusal when the address is one of the wallet's own accounts. */
export function watchOnlyOwnAccountError(name: string, address: string): string {
  return (
    `This address is already one of your accounts: ${name} (${address}). The wallet holds its key, so ` +
    'there is nothing to watch.'
  );
}

/** Refusal when the address is one of the wallet's multi-signature accounts. */
export function watchOnlyMultisigError(name: string, address: string): string {
  return (
    `This address is one of your multi-signature accounts: ${name} (${address}). It is already listed in this ` +
    'wallet, so there is nothing to watch.'
  );
}

/**
 * Validates a watch-only address and refuses one already in the wallet.
 *
 *  - Validation is the send flow's own validateRecipient for the EVM slot
 *    (engine-backed EIP-55 through core's toChecksumAddress): a wrong
 *    checksum is refused, an all-lowercase or all-uppercase address is
 *    accepted and stored in EIP-55 form. Nothing else is accepted.
 *  - An address equal (over the 20 bytes) to a recovery-phrase or imported
 *    account is refused ("this address is already one of your accounts"),
 *    and one already watched is refused as a duplicate.
 *
 * Only phrase accounts whose address is known can be checked; a phrase
 * account the user has not added yet cannot be recognised without
 * deriving every possible index (the key import has the same known gap).
 */
export function checkWatchAddress(raw: string, known: readonly KnownAccount[]): WatchAddressCheck {
  const validation = validateRecipient(EVM_CHAIN_ID, raw);
  if (!validation.ok) return { ok: false, error: validation.error };
  const address = validation.normalized;
  const lower = address.toLowerCase();
  const match = known.find((a) => a.evmAddress !== null && a.evmAddress.toLowerCase() === lower);
  if (match) {
    if (match.kind === 'watch-only') return { ok: false, error: watchOnlyDuplicateError(match.name, address) };
    if (match.kind === 'multisig') return { ok: false, error: watchOnlyMultisigError(match.name, address) };
    return { ok: false, error: watchOnlyOwnAccountError(match.name, address) };
  }
  return validation.note ? { ok: true, address, note: validation.note } : { ok: true, address };
}

/**
 * A scanned QR payload as an address candidate: only the "ethereum:" scheme
 * (EIP-681) is stripped, exactly as on the Send screen; anything else is
 * returned trimmed, so checkWatchAddress refuses it with its normal error.
 * Scanning never widens validation.
 */
export function watchAddressFromScan(payload: string): string {
  return extractScannedAddress(EVM_CHAIN_ID, payload);
}

/**
 * The note shown when a newly added recovery-phrase account turns out to
 * have the address of a watch-only account (the user watched one of their
 * own phrase addresses before adding that account). The phrase account is
 * added either way (an index is never reused); the watch-only entry is now
 * redundant. Null when nothing matches.
 */
export function phraseAccountSameAsWatchedNote(
  added: { name: string; evmAddress: string | null },
  watched: readonly { name: string; evmAddress: string | null }[],
): string | null {
  if (!added.evmAddress) return null;
  const lower = added.evmAddress.toLowerCase();
  const match = watched.find((w) => w.evmAddress?.toLowerCase() === lower);
  if (!match) return null;
  return (
    `${added.name} comes from your recovery phrase and has the same address (${added.evmAddress}) as ` +
    `${match.name}. The wallet now holds this address's key, so you can remove the watch-only entry in ` +
    'Settings → Accounts.'
  );
}

/** Title of that note. */
export const PHRASE_ACCOUNT_WAS_WATCHED_TITLE = 'You were watching this address';

// ---------------------------------------------------------------------------
// Which screens a watch-only account may open
// ---------------------------------------------------------------------------

/**
 * Routes that work for a watch-only account: they only READ public data by
 * address (balances, tokens, history, NFTs) or manage the wallet itself
 * (Settings, contacts, adding accounts). It is an allow list on purpose:
 * every other route, including any route added later, is refused for a
 * watch-only account by the route gate (components/WatchOnlyGate.tsx)
 * before the screen mounts, i.e. before any network request or prompt.
 *
 * Two routes are on the list because their screens have a read-only form
 * for a watch-only account:
 *  - Approvals: no Revoke buttons, and the revoke handler refuses first.
 *  - Receive (phase 14 integration): only the watched address, its QR code
 *    and the watch-only notice; Send, "Request an amount", "Prove you own
 *    this address" and the smart-account box are not rendered, and nothing
 *    about smart accounts, upgrades or recovery is read for it.
 */
export const WATCH_ONLY_ALLOWED_ROUTES: readonly string[] = [
  'Home',
  'Activity',
  'Nfts',
  'NftDetail',
  'Tokens',
  'Approvals',
  'Settings',
  'Contacts',
  'ImportKey',
  'Receive',
  // Phase 20 item 1: read-only by design (balances, prices and the
  // on-device watchlist); nothing on either screen can sign.
  'Portfolio',
  'PriceAlerts',
  // Phase 22 item 5: the notifications inbox, read-only (a list of what the
  // wallet showed; an entry opens a screen whose own gate still applies).
  'Inbox',
  // Phase 25 item 2: the risk overview, read-only and request-free (stored
  // and in-memory facts only; its "see <screen>" links are offered only
  // where this list allows the screen).
  'Insights',
];

/**
 * The one route that gives a watch-only account a SIGNING path (phase 22
 * item 3, cold signing): ColdSign prepares a send for the watched address
 * and shows it as QR codes for an OFF-LINE signer that holds the key; the
 * wallet itself never signs (the screen never calls signWith or the device
 * check) and broadcasts only a signature it verified against the watched
 * address. Kept apart from WATCH_ONLY_ALLOWED_ROUTES so that list stays the
 * read-only list; watchOnlyRouteRefusal allows both. For a multisig the
 * route stays refused (MULTISIG_ALLOWED_ROUTES does not list it), and the
 * screen itself refuses every account that holds a key in this wallet.
 */
export const WATCH_ONLY_COLD_SIGN_ROUTES: readonly string[] = ['ColdSign'];

/**
 * Plain names for the refusal sentence; a route not named here is called
 * "This screen" (scripts/check-watch-only.mjs checks that every refused route
 * of App.tsx has a name here).
 */
const ROUTE_FEATURES: Record<string, string> = {
  Send: 'Sending',
  Swap: 'Swapping',
  Receive: 'The receive screen',
  Approvals: 'Revoking token approvals',
  UpgradeAccount: 'The account upgrade',
  Sessions: 'Session keys',
  Guardians: 'Guardians',
  Passkey: 'A passkey signer',
  ProveOwnership: 'Proof of ownership',
  OwnerRotation: 'Changing a smart account owner',
  ApproveRecovery: 'Approving a recovery',
  RecoverAccount: 'Recovering an account',
  Connections: 'Connected apps (WalletConnect and the in-app browser)',
  SpendingLimits: 'Spending limits',
  Inheritance: 'Inheritance (demonstration)',
  // Multi-signature accounts (phase 17 item 1): a watch-only address is not
  // a signer, so it can neither create nor approve nor submit.
  Multisig: 'Multi-signature accounts',
  Staking: 'Staking',
  // The in-app browser (feature 79) connects sites to an account and asks
  // it to sign, so it stays OFF the allow list above.
  Apps: 'The in-app browser (Apps)',
  // Bridging (feature 35, phase 21 item 1) sends from an account with its
  // key, so it stays OFF both allow lists: refused for a watch-only address
  // and for a multi-signature account, by this name.
  Bridge: 'Bridging',
  // Cold signing (phase 22 item 3): allowed for a watch-only account through
  // WATCH_ONLY_COLD_SIGN_ROUTES; named here for the multisig refusal.
  ColdSign: 'Sending with an off-line signer',
  // Wallet handles (phase 23 item 6): registering an ENS name signs from
  // the account, so the route stays OFF both allow lists.
  Handle: 'Wallet handles (ENS names)',
  // Lending (phase 26 item 2): supplying and withdrawing sign from the
  // account, so the route stays OFF both allow lists.
  Lend: 'Lending (Aave)',
  // Solana tokens (phase 24 item 1): a watch-only or multi-signature account
  // has no Solana key in this wallet, so both routes stay OFF both allow
  // lists.
  SolanaTokens: 'Solana tokens',
  SolanaTokenSend: 'Sending Solana tokens',
};

/**
 * The refusal sentence for opening `routeName` while a watch-only account
 * is active, or null when the route is allowed.
 */
export function watchOnlyRouteRefusal(routeName: string): string | null {
  if (WATCH_ONLY_ALLOWED_ROUTES.includes(routeName) || WATCH_ONLY_COLD_SIGN_ROUTES.includes(routeName)) return null;
  const feature = ROUTE_FEATURES[routeName] ?? 'This screen';
  return (
    `${feature} is not available for a watch-only account: the wallet holds no key for this address, ` +
    'so it cannot sign or send anything for it. Switch to one of your own accounts to use it.'
  );
}

/** WalletConnect's refusal while a watch-only account is active (applied in WalletConnectContext). */
export const WATCH_ONLY_WC_REFUSAL =
  'WalletConnect connections are not offered for a watch-only account: the wallet holds no key for ' +
  'this address, so it could not sign anything a dApp asks for. Switch to one of your own accounts to ' +
  'connect.';

/**
 * The address WalletConnect may approve sessions with and serve requests
 * for: the active account's EVM address, or null for a watch-only account
 * (or none), which makes the controller decline requests and the provider
 * refuse proposals.
 */
export function walletConnectAddressFor(
  activeAccount: { watchOnly: boolean; multisig?: boolean } | null,
  evmAddress: string | null,
): string | null {
  // A multi-signature account (phase 17 item 1) is never offered to apps:
  // apps ask for message signatures, which it cannot give honestly
  // (MULTISIG_ERC1271_REFUSAL). `multisig` is optional so callers that do
  // not know the kind yet keep their behaviour.
  if (!activeAccount || activeAccount.watchOnly || activeAccount.multisig === true) return null;
  return evmAddress;
}

// ---------------------------------------------------------------------------
// Which screens a multi-signature account may open (feature 24)
// ---------------------------------------------------------------------------

/**
 * Routes that work while a multi-signature account is the ACTIVE account
 * (WalletContext lists stored multisigs as accounts since phase 18 item 3):
 * read-only screens by address, the wallet's own management, and the
 * Multisig screen, where its operations are built, approved and submitted.
 * Approvals is on the list because its screen has a read-only form for a
 * multisig (no Revoke buttons; the revoke handler refuses first), as for a
 * watch-only account. Everything else — Send and Swap (which would sign with
 * one key), WalletConnect and the in-app browser (Apps: message signatures,
 * and the browser never offers a multisig as a session account), session
 * keys, guardians, inheritance, passkeys, staking, the EIP-7702 upgrade,
 * owner changes, proof of ownership and spending limits — is refused, and so
 * is any route added later (an allow list on purpose).
 */
export const MULTISIG_ALLOWED_ROUTES: readonly string[] = [
  'Home',
  'Activity',
  'Nfts',
  'NftDetail',
  'Tokens',
  'Approvals',
  'Settings',
  'Contacts',
  'ImportKey',
  // Phase 20 item 1: read-only (see WATCH_ONLY_ALLOWED_ROUTES).
  'Portfolio',
  'PriceAlerts',
  // Phase 22 item 5: read-only (see WATCH_ONLY_ALLOWED_ROUTES).
  'Inbox',
  // Phase 25 item 2: read-only (see WATCH_ONLY_ALLOWED_ROUTES).
  'Insights',
  'Receive',
  'Multisig',
];

/**
 * The Send route's refusal for a multisig (the gate shows it with a button
 * to the Multisig screen): a send from a multisig is a signing request the
 * co-signers approve, which only the Multisig screen builds.
 */
export const MULTISIG_SEND_REFUSAL =
  'Sends from a multi-signature account are signing requests for the co-signers; build one on the Multisig screen.';

/**
 * The Tokens screen's sentence in place of its per-token Send buttons while
 * a multisig is the active account (the route gate still refuses Send).
 */
export const MULTISIG_TOKENS_SEND_NOTE =
  'Token sends from a multi-signature account are signing requests for its co-signers; build one on the Multisig screen.';

/**
 * The same for a watch-only account. Phase 24 item B (the pass p22b /
 * f297e8b leftover): it said "…so it cannot send these tokens." although
 * the off-line signer screen sends tokens for a watched address (a cold
 * USDC send was proven in pass p22b); it now says the wallet cannot SIGN,
 * like the other watch-only sentences above and below.
 */
export const WATCH_ONLY_TOKENS_SEND_NOTE =
  'This is a watch-only address: the wallet holds no key for it, so it cannot sign; a token send can be prepared ' +
  'with "Send with an off-line signer" and signed by an off-line signer that holds its key.';

/**
 * Whether the Tokens screen offers Send for the active account: null when it
 * does, else the sentence it shows instead (a watch-only or multisig account;
 * no key of this wallet sends alone for either).
 */
export function tokensSendNote(account: { watchOnly: boolean; multisig?: boolean } | null): string | null {
  if (!account) return null;
  if (account.watchOnly) return WATCH_ONLY_TOKENS_SEND_NOTE;
  if (account.multisig === true) return MULTISIG_TOKENS_SEND_NOTE;
  return null;
}

/** The button under every multisig refusal. */
export const MULTISIG_OPEN_SCREEN_BUTTON = 'Open the Multisig screen';

/** The refusal for opening `routeName` while a multisig is active, or null when allowed. */
export function multisigRouteRefusal(routeName: string): string | null {
  if (MULTISIG_ALLOWED_ROUTES.includes(routeName)) return null;
  if (routeName === 'Send') return MULTISIG_SEND_REFUSAL;
  const feature = ROUTE_FEATURES[routeName] ?? 'This screen';
  return (
    `${feature} is not available for a multi-signature account: no single key in this wallet can sign for it. ` +
    'Build its operations on the Multisig screen, where the co-signers approve them, or switch to one of your ' +
    'own accounts.'
  );
}

// ---------------------------------------------------------------------------
// Screen copy (pinned by scripts/check-watch-only.mjs)
// ---------------------------------------------------------------------------

/** The Settings → Accounts introduction to the add form. */
export const WATCH_ADDRESS_INTRO =
  'Follow any Ethereum address without its key: its balances, tokens, activity and NFTs appear like an ' +
  'account’s, but the wallet cannot sign, swap or recover anything for it. A send on an Ethereum network can ' +
  'still be prepared here and signed by an off-line signer that holds its key.';

// Pass p22b: the short watch-only lines still said "cannot send" after the
// off-line signer screen (cold signing, phase 22 item 3) made a send for a
// watched address possible; like the notice reworded in pass p22a they now
// say the wallet cannot SIGN, and that a send can be prepared for an
// off-line signer. One place for each, pinned by scripts/check-watch-only.mjs.
/** The account switcher's line under a watch-only account. */
export const WATCH_ONLY_SWITCHER_LINE = 'Watch-only — the wallet holds no key; it cannot sign, but a send can be prepared for an off-line signer';
/** Settings → Accounts: what follows the watched address on its row. */
export const WATCH_ONLY_ACCOUNTS_ROW_NOTE = 'watch-only, no key in this wallet — it cannot sign; a send can be prepared for an off-line signer';
/** Settings → Accounts: the hint of the "Watch an address" button. */
export const WATCH_ADDRESS_BUTTON_HINT =
  'Follows an Ethereum address without its key. The wallet cannot sign for it; a send for it can be prepared for an off-line signer.';

/** Said once on the add form: watching an address is visible to the services that answer for it. */
export const WATCH_ADDRESS_PRIVACY_NOTE =
  'Watching an address reveals your interest in it to the network endpoints and indexers this wallet ' +
  'uses (Settings → Network endpoints and the history and NFT indexers), because the wallet asks them ' +
  'about this address.';

/** The account lists' sentence when watch-only accounts exist. */
export const WATCH_ONLY_LIST_HINT =
  'Watch-only accounts are addresses this wallet follows without a key; your recovery phrase has ' +
  'nothing to back up for them.';

export const REMOVE_WATCH_ONLY_TITLE = 'Stop watching this address?';

export function removeWatchOnlyMessage(name: string, address: string): string {
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the message this function built before.
  return t('accounts.stopWatching.message', { name, address });
}

/** Receive for a watch-only account: what the code on the screen is. */
export const WATCHED_ADDRESS_RECEIVE_NOTE =
  'This is the address being watched. Anyone can send to it, but this wallet holds no key for it, so it ' +
  'cannot move anything that arrives there.';

/** Receive's title for a watch-only account. */
export const WATCHED_ADDRESS_TITLE = 'Watched address';

/** Home's footer for a watch-only account. */
export function watchOnlyFooterText(name: string): string {
  // Through the string table (phase 23 item 8, third pass); in English exactly
  // the sentence this function built before.
  return t('home.footer.watchOnly', { name });
}

// ---------------------------------------------------------------------------
// A multi-signature account as the ACTIVE account (phase 18 item 3; pinned by
// scripts/check-multisig.mjs)
// ---------------------------------------------------------------------------

/** Under the account switcher on Home while a multisig is the active account. */
export const MULTISIG_ACCOUNT_NOTICE =
  'Multi-signature account: no single key in this wallet can send from it. Its operations are signing requests ' +
  'that its co-signers approve on the Multisig screen. It cannot sign messages or connect to apps.';

/** Receive for a multisig: what the code on the screen is, and that moving funds out needs the co-signers. */
export const MULTISIG_RECEIVE_NOTE =
  'This is the multi-signature account’s own address. Anyone can send to it, but every operation that moves ' +
  'anything out of it needs its co-signers’ approvals, built on the Multisig screen.';

/**
 * The account switcher's sentence when multi-signature accounts are listed
 * (next to accountsBackupHint and WATCH_ONLY_LIST_HINT): what the recovery
 * phrase does and does not cover for them. A multisig's signer in this
 * wallet is always a recovery-phrase account (multisig.ts
 * MULTISIG_PHRASE_SIGNER_ONLY), and the record is restored with "Add a
 * multisig from a record" on the Multisig screen.
 */
export const MULTISIG_LIST_HINT =
  'Multi-signature accounts have no key of their own: this wallet holds one of their signers, a recovery-phrase ' +
  'account, and every operation also needs the co-signers. On another phone, add one again from its record on ' +
  'the Multisig screen.';

/** The switcher's line under a multisig row and under the header while one is active. */
export const MULTISIG_SWITCHER_LINE = 'Multisig — operations need co-signers; Ethereum networks only';

/**
 * The account switcher's one-line expander above its rows. The full
 * backup text (accountsBackupHint plus WATCH_ONLY_LIST_HINT and
 * MULTISIG_LIST_HINT) opens under it, inside the scrolling list, so it no
 * longer squeezes the rows (emulator re-check of 2026-10-11, finding 1:
 * with a multisig listed, the intro took about eight lines and cut off the
 * last row). Every row the phrase does not back up (imported, watch-only,
 * multisig) keeps its own line saying so.
 */
export const SWITCHER_INTRO_TOGGLE = 'What is backed up?';

/** Under the switcher's list while rows are still below the visible part. */
export const SWITCHER_SCROLL_HINT = 'More accounts below — scroll the list.';

/**
 * True while the switcher's list holds more than it shows and the user has
 * not scrolled to its end: the content is taller than the list's own
 * height and the bottom of the content is still more than 1 point below
 * the visible area (1 point of slack for fractional layout sizes). False
 * before both sizes are known.
 */
export function switcherListOverflows(sizes: { listHeight: number; contentHeight: number; scrollY: number }): boolean {
  const { listHeight, contentHeight, scrollY } = sizes;
  if (!(listHeight > 0) || !(contentHeight > 0)) return false;
  return contentHeight - (scrollY + listHeight) > 1;
}

/**
 * Said on Home and Receive when the active network is not the one the
 * multisig's record belongs to: the Multisig screen lists and builds its
 * operations only on the record's network.
 */
export function multisigOtherNetworkNote(label: string, recordNetwork: string, activeNetwork: string): string {
  return t('home.multisig.otherNetwork', { label, recordNetwork, activeNetwork });
}

/**
 * Which account builds a multisig's operations: the Multisig screen submits
 * and co-signs with this wallet's signer, so that account must be active.
 * `signerName` is null when the signer is not listed in this wallet. The
 * route gate shows this beside its "Open the Multisig screen" button, which
 * works while the multisig is active but only to look at it (phase 18 item
 * 3 emulator finding 7d: the hint used to say "switch …, then open the
 * Multisig screen" right above a button that opened it without switching).
 */
export function multisigSignerHint(label: string, signerName: string | null, signerAddress: string): string {
  const who = signerName ? `${signerName} (${signerAddress})` : signerAddress;
  return (
    `This wallet’s signer for ${label} is ${who}. While ${label} is the active account, the Multisig screen only ` +
    'shows it; to build, approve or submit its operations, switch to that account on Home first.'
  );
}

/**
 * The NFT gallery's sentence about whose NFTs it shows (phase 18 item 3
 * emulator finding 7c: it said "this account's regular address" for a
 * multisig). A watch-only address and a multisig have no regular address
 * with a smart account beside it; for any other account the sentence is
 * the one the gallery always showed.
 */
export function nftsOwnerSentence(account: { watchOnly: boolean; multisig?: boolean }, address: string): string {
  // Shown on the NFTs screen only; through the string table (slice p29-P), in English exactly the sentences returned
  // here before.
  if (account.watchOnly) return t('nfts.owner.watchedAddress', { address });
  if (account.multisig === true) return t('nfts.owner.multisigAddress', { address });
  return t('nfts.owner.regularAddress', { address });
}

/** Home's footer for a multisig account. */
export function multisigFooterText(name: string): string {
  return t('home.footer.multisig', { name });
}

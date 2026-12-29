import { t } from '../i18n/index.ts';
import type { AaSendQuote } from './aa';

/**
 * The account the funds of a confirm leave, as the summary sentence of a
 * confirm names it ("from {source}"). Each kind carries only what its phrase
 * needs:
 *
 *   coin       a Bitcoin, Dogecoin or Solana account: its name, or, when it
 *              has none, the short form of its address (the caller shortens
 *              the address, so this module chooses no format).
 *   regular    an EVM account the recovery phrase or an imported key signs for.
 *   smart      the smart account of an EVM account.
 *   upgraded   an EVM account upgraded in place (EIP-7702).
 *   recovered  a smart account found by its address, not from the phrase.
 *   multisig   a multi-signature smart account, by its name.
 *   watched    a watched address, signed for by an off-line signer.
 *
 * `account` is the name of the account the person chose; null when it has
 * none, and then the phrase leaves the name out rather than saying "—" or
 * "unknown" inside a sentence.
 */
export type PayingSource =
  | { readonly kind: 'coin'; readonly account: string | null; readonly shortAddress: string }
  | { readonly kind: 'regular'; readonly account: string | null }
  | { readonly kind: 'smart'; readonly account: string | null }
  | { readonly kind: 'upgraded'; readonly account: string | null }
  | { readonly kind: 'recovered' }
  | { readonly kind: 'multisig'; readonly name: string }
  | { readonly kind: 'watched'; readonly address: string };

/** A name that can be said in a sentence: a non-empty one, or null. */
function usable(name: string | null): string | null {
  return name !== null && name.trim() !== '' ? name : null;
}

/**
 * The phrase for the paying account in the app's language, as the summary
 * sentence of every confirm uses it in place of {source}. Pure: it reads
 * nothing but the string table.
 */
export function sourcePhrase(source: PayingSource): string {
  switch (source.kind) {
    case 'coin':
      return usable(source.account) ?? source.shortAddress;
    case 'regular': {
      const account = usable(source.account);
      return account === null ? t('confirm.source.regularUnnamed') : t('confirm.source.regular', { account });
    }
    case 'smart': {
      const account = usable(source.account);
      // The unnamed form is today's entry for the same words (send.token.fromSmart).
      return account === null ? t('send.token.fromSmart') : t('confirm.source.smart', { account });
    }
    case 'upgraded': {
      const account = usable(source.account);
      return account === null ? t('confirm.source.upgradedUnnamed') : t('confirm.source.upgraded', { account });
    }
    case 'recovered':
      return t('confirm.source.recovered');
    case 'multisig':
      return t('confirm.source.multisig', { name: source.name });
    case 'watched':
      return t('confirm.source.watched', { address: source.address });
    default: {
      const unknown: never = source;
      throw new Error(`Unknown kind of paying account: ${JSON.stringify(unknown)}`);
    }
  }
}

/**
 * The paying source of a smart-account confirm, read from its quote the way
 * the sender row's label reads it (wallet/aa.ts aaSenderLabel): an account
 * upgraded in place, a recovered smart account, or the smart account of the
 * chosen account. A multi-signature account is named by its own confirm,
 * not here.
 */
export function smartAccountSource(quote: Pick<AaSendQuote, 'eip7702' | 'recovered'>, account: string | null): PayingSource {
  if (quote.eip7702) return { kind: 'upgraded', account };
  if (quote.recovered) return { kind: 'recovered' };
  return { kind: 'smart', account };
}

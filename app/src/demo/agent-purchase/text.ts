// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { activeLanguage, translateIn, type Language, type Params, type StringId } from '../../i18n/index.ts';

/**
 * Small text helpers shared by the demonstration's card and line.
 *
 * The sentences. Since slice p33-26 the card and the line speak the app's
 * language. Their texts are entries of the app's string tables
 * (app/src/i18n/en.ts and es.ts, inside the "demo:agent-purchase" block, so
 * that removing the module removes them too), and approval-card.ts and
 * payment-line.ts reach them through sentencesNow() below. The English
 * constants and functions those two files export are the same English
 * texts, kept for the checks and the demonstration's trials, which compare
 * the phone's English words; check-agent-purchase-app.mjs proves that each
 * table entry is that English text exactly. The Spanish texts are drafts
 * that no native speaker has reviewed.
 *
 * What stays English in Spanish: the times and the amounts the card and the
 * line take from the wallet's shared formatters (formatSummaryTime and
 * formatSummaryAmount in wallet/typed-data-summary.ts, for example
 * "(in 10 min)" and the untracked-token note after an amount in base
 * units), because those formatters serve the built-in typed-data cards too,
 * which are not translated.
 */

/** A sentence of the module by its string id, in one language. */
export type Sentences = (id: StringId, params?: Params) => string;

/** The module's sentences in `language`. */
export function sentencesIn(language: Language): Sentences {
  return (id, params) => translateIn(language, id, params);
}

/**
 * The module's sentences in the app's language as it is now. The card's
 * summariser and the line's annotator call this once at the start of each
 * call, never at load time, so one card or one line is always in one
 * language, and the next one follows a change of language. The approval
 * sheet does not compute an open card or line again when the language
 * changes, but it does every five seconds (wallet/approval-clock.ts), so an
 * open card or line follows a change of language within that time.
 */
export function sentencesNow(): Sentences {
  return sentencesIn(activeLanguage());
}

/**
 * Control characters, and the characters that are invisible or change the
 * direction of text (zero-width spaces and joiners, direction marks,
 * embeddings, overrides and isolates, line and paragraph separators, the
 * byte-order mark). The engine's reader refuses control characters but not
 * the others, so the card replaces them before anything is shown.
 */
const HIDDEN_OR_DIRECTIONAL = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

/** True when `text` holds any of the characters above. */
export function hasHiddenCharacters(text: string): boolean {
  return new RegExp(HIDDEN_OR_DIRECTIONAL.source).test(text);
}

/** `text` with each of the characters above replaced by a space. */
export function visibleText(text: string): string {
  return text.replace(HIDDEN_OR_DIRECTIONAL, ' ');
}

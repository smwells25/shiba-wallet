/**
 * Small text helpers shared by the demonstration's card and line. The
 * sentences themselves live with the code that shows them (approval-card.ts,
 * payment-line.ts). They are English in both languages: the demonstration
 * is not translated.
 */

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

// The one rule for reading a recovery phrase that a person typed or pasted
// (slice p29-I). Every place that reads a typed phrase uses these functions:
// the Import screen (its word count and its validation), WalletContext's
// importExisting, and the private-key form's "this looks like a recovery
// phrase" refusal (./imported-keys.ts parsePrivateKeyInput). Since slice
// p29-J also every place that compares or counts typed recovery WORDS: the
// backup check's single-word fields (./duress.ts backupWordsMatch, through
// typedRecoveryWordIs) and the lock passphrase's recovery-word rule
// (./pin.ts recoveryWordsIn). The rule is not copied anywhere else.
//
// Why: pass p29-B (docs/phases/phase-29.md, iOS 26.5 Simulator) saw the iOS
// keyboard turn two typed spaces into a full stop and a space, so a phrase
// typed with double spaces arrived as "abandon. abandon. ..." and failed
// validation.
//
// The rule, and nothing looser:
//  - A separator is a run of whitespace characters and full stops (".") that
//    contains at least one whitespace character. A full stop with a letter on
//    both sides and no whitespace next to it is never a separator: it stays
//    inside its word, so "aban.don" stays one word and is then refused by the
//    wordlist check. The keyboard always inserts a full stop together with a
//    space, so a full stop on its own between two words was not inserted by it.
//  - A run of whitespace and full stops at the start or at the end of the text
//    is dropped.
//  - The words are lower-cased, as the Import screen and importExisting did
//    before this rule existed. Nothing else is changed: no character is
//    removed from inside a word, and no other punctuation is a separator.
//  - "Whitespace" is JavaScript's \s, as before (it includes the no-break
//    space U+00A0 and the line breaks of a multiline field).
//
// This module only splits and joins. Whether the result is a valid BIP-39
// phrase (words in the English wordlist, 12 to 24 of them, a correct
// checksum) is decided by the engine's isValidMnemonic, which is
// @scure/bip39's validateMnemonic; that library splits the phrase on single
// spaces, which is why the words are joined with exactly one space.
//
// The phrase is a secret: nothing here logs, stores or echoes it.

const SEPARATOR_RUN = /[\s.]+/g;
const WHITESPACE = /\s/;

/**
 * The words of a typed or pasted recovery phrase, lower-cased, by the rule
 * above. An empty list when the text holds no word. The scan is linear in the
 * length of the text (one pass over the separator runs, no backtracking).
 */
export function recoveryPhraseWords(raw: string): string[] {
  const text = raw.toLowerCase();
  const words: string[] = [];
  let word = '';
  let consumed = 0;
  for (const match of text.matchAll(SEPARATOR_RUN)) {
    const start = match.index;
    const run = match[0];
    word += text.slice(consumed, start);
    consumed = start + run.length;
    const atEdge = start === 0 || consumed === text.length;
    if (atEdge || WHITESPACE.test(run)) {
      if (word !== '') words.push(word);
      word = '';
    } else {
      // Full stops only, with a word character on both sides: part of the word.
      word += run;
    }
  }
  word += text.slice(consumed);
  if (word !== '') words.push(word);
  return words;
}

/** The typed phrase as the BIP-39 library reads it: its words joined by single spaces. */
export function normaliseRecoveryPhrase(raw: string): string {
  return recoveryPhraseWords(raw).join(' ');
}

/**
 * True when `typed`, the text of a field that asks for ONE recovery word
 * (the backup check before an app PIN or passphrase is turned on,
 * ./duress.ts backupWordsMatch), is the word `expected`: the rule above
 * yields exactly one word from it, and that word equals `expected` exactly.
 * So "Abandon", " abandon " and the keyboard's "abandon. " match
 * "abandon"; "aban.don" (a full stop inside the word), "abandon abandon"
 * (two words), "abandon!" (any other punctuation) and an empty field do
 * not. `expected` is compared as given (a word of the stored phrase, which
 * is lower case); nothing here logs or echoes either value.
 */
export function typedRecoveryWordIs(typed: string, expected: string): boolean {
  const words = recoveryPhraseWords(typed);
  return words.length === 1 && words[0] === expected;
}

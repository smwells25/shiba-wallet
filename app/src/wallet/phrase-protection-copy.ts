// Plain-language copy for the Settings "Recovery phrase protection"
// section. Pure functions over ./storage.ts's StorageProtection and
// UpgradeResult, kept out of SettingsScreen.tsx so Node can load them
// (type stripping) and scripts/check-settings-protection.mjs can pin every
// string. The wording follows the states documented in ./storage.ts; do
// not reword a status sentence without updating that check.

import {
  PHRASE_UNREADABLE_MESSAGE,
  type StorageProtection,
  type UpgradeResult,
} from './storage.ts';
import { localDateLabel } from '../config/dates.ts';
import { t, translateIn } from '../i18n/index.ts';

/** What the Settings section shows for one storageProtection() result. */
export interface ProtectionStatusView {
  /** The main status sentence, or null when there is nothing to say (no wallet). */
  text: string | null;
  /** A second line (an unprotected copy still being removed), or null. */
  note: string | null;
  /** True when the text is a warning the user must act on (render it as one). */
  warning: boolean;
  /** True when the "Protect with biometrics" button should be offered. */
  showProtectButton: boolean;
  /**
   * Where the imported private keys are (feature 12), or null when there
   * are none. Shown as its own line under the phrase's status.
   */
  importedNote: string | null;
}

// The sentences of this section that a function below hands on live in the
// string table and are asked for in English (the section shows them through
// localize, and some are built into a longer English sentence).

/**
 * The confirm dialog's message (settings.protect.message, in English), plus
 * a sentence when imported private keys would move too (feature 12), because
 * the invalidation rule is final for them: the phrase cannot restore them.
 */
export function protectConfirmMessage(s: StorageProtection | null): string {
  const message = translateIn('en', 'settings.protect.message');
  const k = s?.importedKeys;
  if (!k || k.standard === 0) return message;
  const subject = importedKeysSubject(k.standard, k.total);
  if (k.standard === 1) {
    return (
      `${message} ${subject} in standard storage moves too (it asks for your fingerprint or ` +
      'face again). The same rule applies to it, and your recovery phrase cannot restore it: keep a copy of ' +
      'the private key.'
    );
  }
  return (
    `${message} ${subject} in standard storage move ` +
    'too (each asks for your fingerprint or face again). The same rule applies to them, and your recovery ' +
    'phrase cannot restore them: keep a copy of each private key.'
  );
}

/**
 * The date shown in "protected … (since {date})": YYYY-MM-DD on the
 * device's local calendar (config/dates.ts), the same form and rule the
 * other Settings status lines use for their check dates.
 */
export function protectionDate(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return t('settings.protect.unknownDate');
  return localDateLabel(ms);
}

/** " ({detail})" when the platform gave error text, otherwise nothing. */
function paren(detail: string | null): string {
  return detail ? ` (${detail})` : '';
}

export function protectedText(protectedSince: number | null): string {
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the sentence this function built before.
  return t('settings.protect.protectedSince', { date: protectionDate(protectedSince) });
}

export function platformRefusedText(detail: string | null): string {
  return detail ? t('settings.protect.platformRefusedDetail', { detail }) : t('settings.protect.platformRefused');
}

export function verifyFailedText(detail: string | null): string {
  return detail ? t('settings.protect.verifyFailedDetail', { detail }) : t('settings.protect.verifyFailed');
}

function keysWord(n: number): string {
  return n === 1 ? '1 imported private key' : `${n} imported private keys`;
}

/**
 * The subject of a sentence about `count` of the phone's `total` imported
 * keys, written to read naturally for one key (finding 8 of the 2026-10-04
 * private-key run: "Your 1 imported private key is protected…"): "Your
 * imported private key" when it is the only one, "Your 3 imported private
 * keys" for all of several, "One of your imported private keys" or "2 of
 * your 3 imported private keys" for some of them.
 */
export function importedKeysSubject(count: number, total: number): string {
  if (count >= total) return count === 1 ? 'Your imported private key' : `Your ${count} imported private keys`;
  return count === 1 ? 'One of your imported private keys' : `${count} of your ${total} imported private keys`;
}


/**
 * importedKeysSubject through the string table, for the Settings note below
 * (phase 23 item 8, fourth pass). importedKeysSubject itself stays English:
 * the protect dialog's message (protectConfirmMessage), not migrated yet,
 * builds an English sentence around it.
 */
function importedKeysSubjectText(count: number, total: number): string {
  if (count >= total) return count === 1 ? t('settings.protect.subject.yourOne') : t('settings.protect.subject.yourMany', { count });
  return count === 1 ? t('settings.protect.subject.oneOf') : t('settings.protect.subject.someOf', { count, total });
}

/**
 * Exactly what is protected and what is not among the imported keys
 * (feature 12): a key's protection follows the phrase's when it is saved,
 * and "Protect with biometrics" moves the rest; anything that could not be
 * moved is named here.
 */
export function importedKeysProtectionNote(s: StorageProtection): string | null {
  const k = s.importedKeys;
  if (!k) return null;
  // Through the string table (phase 23 item 8, fourth pass): one entry per
  // number (one key / several) so a translation can agree its verb and
  // pronoun; in English exactly the sentences this function built before.
  if (k.damaged) return t('settings.protect.imported.damaged');
  if (k.total === 0) return null;
  const parts: string[] = [];
  if (k.unreadable > 0) {
    const subject = importedKeysSubjectText(k.unreadable, k.total);
    parts.push(k.unreadable === 1 ? t('settings.protect.imported.unreadableOne', { subject }) : t('settings.protect.imported.unreadableMany', { subject }));
  }
  if (s.phrase === 'protected' || s.phrase === 'unreadable') {
    if (k.standard > 0) {
      const subject = importedKeysSubjectText(k.standard, k.total);
      const one = k.standard === 1;
      parts.push(
        (one ? t('settings.protect.imported.stillStandardOne', { subject }) : t('settings.protect.imported.stillStandardMany', { subject })) +
          (s.canProtectNow ? ` ${one ? t('settings.protect.imported.movesOne') : t('settings.protect.imported.movesMany')}` : ''),
      );
    } else if (k.protected - k.unreadable > 0) {
      const n = k.protected - k.unreadable;
      const subject = importedKeysSubjectText(n, k.total - k.unreadable);
      parts.push(n === 1 ? t('settings.protect.imported.protectedOne', { subject }) : t('settings.protect.imported.protectedMany', { subject }));
    }
  } else if (s.phrase === 'standard') {
    const subject = importedKeysSubjectText(k.total, k.total);
    const one = k.total === 1;
    parts.push(
      s.canProtectNow
        ? one ? t('settings.protect.imported.standardMovesOne', { subject }) : t('settings.protect.imported.standardMovesMany', { subject })
        : one ? t('settings.protect.imported.standardOne', { subject }) : t('settings.protect.imported.standardMany', { subject }),
    );
  }
  parts.push(t('settings.protect.imported.notBackedUp'));
  return parts.join(' ');
}

export function describeProtectionStatus(s: StorageProtection): ProtectionStatusView {
  const importedNote = importedKeysProtectionNote(s);
  const view = (text: string | null, extra: Partial<ProtectionStatusView> = {}): ProtectionStatusView => ({
    text,
    note: null,
    warning: false,
    showProtectButton: s.canProtectNow,
    importedNote,
    ...extra,
  });
  switch (s.phrase) {
    case 'none':
      return view(null, { showProtectButton: false });
    case 'unreadable':
      return view(t('settings.protect.unreadable'), { warning: true, showProtectButton: false });
    case 'protected':
      return view(protectedText(s.protectedSince), {
        note: s.standardCopyPresent ? translateIn('en', 'settings.protect.standardCopy') : null,
        // Offered again only while imported keys remain in standard storage
        // (storage.ts sets canProtectNow for exactly that case).
        showProtectButton: s.canProtectNow,
      });
    case 'standard':
      switch (s.reason) {
        case 'no-strong-biometrics':
          return view(translateIn('en', 'settings.protect.noStrongBiometrics'));
        case 'not-attempted':
          return view(translateIn('en', 'settings.protect.notAttempted'));
        case 'cancelled':
          return view(translateIn('en', 'settings.protect.cancelled'));
        case 'platform-refused':
          return view(platformRefusedText(s.detail));
        case 'verify-failed':
          return view(verifyFailedText(s.detail));
        case 'reverted':
          return view(translateIn('en', 'settings.protect.reverted'));
        case 'policy-off':
          return view(translateIn('en', 'settings.protect.policyOff'));
        default:
          // storage.ts always sets a reason for 'standard'; a missing one
          // reads as the plain standard-storage sentence.
          return view(translateIn('en', 'settings.protect.notAttempted'));
      }
    default:
      return view(null, { showProtectButton: false });
  }
}

/** The sentence about imported keys appended to the outcome alert, or ''. */
export function importedKeysOutcomeSentence(r: UpgradeResult): string {
  const k = r.importedKeys;
  if (!k) return '';
  const moved = k.moved > 0 ? ` ${keysWord(k.moved)} also moved into biometric protection.` : '';
  if (k.remaining === 0) return moved;
  const why = k.cancelled ? 'the prompt was cancelled' : `the move did not finish${paren(k.detail)}`;
  return (
    `${moved} ${keysWord(k.remaining)} ${k.remaining === 1 ? 'is' : 'are'} still in standard secure storage ` +
    `because ${why}; Settings shows which, and you can try again.`
  );
}

/** Alert shown after "Protect with biometrics" ran. */
export function describeUpgradeOutcome(r: UpgradeResult): { title: string; message: string } {
  const base = describePhraseUpgradeOutcome(r);
  const extra = importedKeysOutcomeSentence(r);
  if (!extra) return base;
  if (r.outcome === 'already-protected' && r.importedKeys && r.importedKeys.remaining === 0) {
    return { title: 'Imported keys protected', message: extra.trim() };
  }
  return { title: base.title, message: `${base.message}${extra}` };
}

function describePhraseUpgradeOutcome(r: UpgradeResult): { title: string; message: string } {
  switch (r.outcome) {
    case 'protected':
      return {
        title: 'Recovery phrase protected',
        message:
          'Your recovery phrase is now protected by biometrics. Opening it needs your fingerprint or ' +
          'face every time. Keep your written recovery phrase safe.',
      };
    case 'already-protected':
      return { title: 'Already protected', message: 'Your recovery phrase is already protected by biometrics.' };
    case 'cancelled':
      return {
        title: 'Not protected',
        message: `${translateIn('en', 'settings.protect.cancelled')} Nothing changed: the phrase stays in standard secure storage.`,
      };
    case 'platform-refused':
      return { title: 'Not protected', message: platformRefusedText(r.detail) };
    case 'verify-failed':
      return { title: 'Not protected', message: verifyFailedText(r.detail) };
    case 'no-strong-biometrics':
      return { title: 'Not protected', message: translateIn('en', 'settings.protect.noStrongBiometrics') };
    case 'policy-off':
      return { title: 'Not protected', message: translateIn('en', 'settings.protect.policyOff') };
    case 'no-wallet':
      return { title: 'Not protected', message: 'There is no recovery phrase on this phone to protect.' };
    case 'failed':
    case 'skipped':
    default:
      return {
        title: 'Not protected',
        message:
          `Moving your phrase to biometric protection did not finish${paren(r.detail)}. ` +
          'The status in Settings shows where your phrase is kept now.',
      };
  }
}

/**
 * Alert shown when the Settings reveal could not open the phrase
 * (revealMnemonic() returned null), chosen from a fresh storageProtection()
 * read so the user gets the reason rather than "not found".
 */
export function describeRevealFailure(s: StorageProtection): { title: string; message: string } {
  if (s.phrase === 'unreadable') {
    return { title: 'Recovery phrase unavailable', message: PHRASE_UNREADABLE_MESSAGE };
  }
  if (s.phrase === 'none') {
    return { title: 'Recovery phrase unavailable', message: 'There is no recovery phrase stored on this phone.' };
  }
  if (s.phrase === 'protected') {
    return {
      title: 'Not revealed',
      message:
        'Your recovery phrase could not be opened. If the fingerprint or face prompt was cancelled, ' +
        'try again.',
    };
  }
  return {
    title: 'Not revealed',
    message:
      'Your recovery phrase could not be read from secure storage just now. Try again; your ' +
      'written recovery phrase remains your backup.',
  };
}

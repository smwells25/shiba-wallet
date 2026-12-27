import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Switch, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Button, WarningBox, switchColors, useFieldLabels } from '../../components';
import { useI18n } from '../../i18n/useI18n';
import { t, tx } from '../../i18n/index';
import { useTheme } from '../../theme';
import { useWallet } from '../../wallet/WalletContext';
import { usePrefs } from '../../wallet/PrefsContext';
import { requireLocalAuth } from '../../wallet/biometric';
import { PassphraseField, PinPad } from '../../components/LockGate';
import { appNotifications } from '../../wallet/notifications';
import {
  LOCK_KINDS,
  mismatchMessage,
  newLockSecretRefusal,
  sameLockSecret,
  type LockKind,
} from '../../wallet/pin';
import {
  APP_LOCK_BACKUP_NOTE,
  APP_LOCK_KIND_CHOICES,
  APP_LOCK_KIND_CHOICE_LABEL,
  APP_LOCK_OFF_STATUS,
  APP_LOCK_SWITCH_LABEL,
  DURESS_FUNDING_NOTE,
  DURESS_MUST_DIFFER,
  LOCK_SAME_KIND_NOTE,
  LOCK_STRENGTH_NOTE,
  PASSPHRASE_ADVICE,
  PASSPHRASE_KEYBOARD_NOTE,
  PASSPHRASE_NO_COPY_NOTE,
  PIN_BACKUP_MISMATCH,
  PIN_BACKUP_PROMPT,
  appLockKind,
  backupCheckLabel,
  createBackupFieldsReveal,
  backupCheckPositions,
  backupWordsMatch,
  lockCopy,
} from '../../wallet/duress';
import { styles } from './styles';

/**
 * Settings → Privacy → the app lock ("App PIN" / "App passphrase") and the
 * duress secret (duress wallet Stage 2; docs/DURESS_WALLET.md sections 6.5,
 * 7 and 8.2). A PIN is typed on the app's own PinPad and a passphrase in the
 * PassphraseField (components/LockGate.tsx). A secret typed in one step is
 * held in a ref only until the flow's last step runs, then dropped; the
 * recovery phrase read for the backup check (and, for a duress secret, to
 * derive the second wallet; for a new passphrase, to refuse one built from
 * its words) is held the same way.
 *
 * The lock's KIND covers both slots (section 8.2.6): the duress secret is
 * always the same kind as the app lock. Switching kinds (section 8.2.7) asks
 * for the backup check, the current secret, the new app secret twice and —
 * when a duress secret exists — a new duress secret of the new kind twice,
 * and rewrites both slots in ONE record write.
 *
 * A NEW PASSPHRASE is refused (../wallet/pin.ts newLockSecretRefusal) for
 * its form, for three or more words of the open wallet's recovery phrase,
 * and — for a duress passphrase typed in the same flow as the app
 * passphrase — for being a near copy of it. Every flow that sets a new
 * passphrase therefore opens the recovery phrase through the approval gate
 * first: turning the lock on, adding a duress secret and switching kinds
 * already do so for the backup check; changing a passphrase opens it with
 * one device prompt and no word check (DEVIATION from section 8.2.4, which
 * assumed the phrase is always open: it is not when a secret is only
 * changed).
 *
 * Under the second wallet this section reads exactly as it does in a
 * wallet with an app lock and no duress secret (section 6.4): the lock is
 * on, "Change …" changes the secret that opened this wallet, and no duress
 * secret is shown as set. Adding a duress secret, removing the lock or
 * switching kinds there runs the same steps and ends with
 * PIN_ACTION_NOT_COMPLETED (sections 7.9 and 8.2.7).
 */
type PinFlow = 'pin-on' | 'pin-change' | 'pin-off' | 'duress-add' | 'duress-change' | 'duress-remove' | 'lock-switch';
type PinStage = 'current' | 'new' | 'confirm' | 'duress-new' | 'duress-confirm';
type PinStep =
  | { kind: 'idle' }
  | { kind: 'backup'; flow: PinFlow; positions: [number, number] }
  | { kind: 'pad'; flow: PinFlow; stage: PinStage };

/** The other kind of lock. */
const otherLockKind = (kind: LockKind): LockKind => (kind === 'pin' ? 'phr' : 'pin');

/** The prompt opening the recovery phrase to check a changed passphrase against its words (no word check). */
const PASSPHRASE_PHRASE_CHECK_PROMPT = 'Check the new passphrase against your recovery phrase';

/** The backup-word field's handle (an alias: the source scans read `<TextInput` as a field). */
type BackupWordInput = TextInput;

export function AppPinSection({ scrollTo }: { scrollTo?: (y: number) => void }) {
  const theme = useTheme();
  // Pass p22b: the section title and the switch label follow the language.
  const { localize: localizeText } = useI18n();
  const fieldLabel = useFieldLabels();
  const {
    revealMnemonic,
    turnOnAppPin,
    changeAppPin,
    turnOffAppPin,
    duressPinSet,
    addDuressPin,
    changeDuressPin,
    removeDuressPin,
    switchAppLockKind,
  } = useWallet();
  const { appPinOn, setNotifications } = usePrefs();
  // The lock's kind (a device fact, read with the PIN record at launch).
  const lockKind = useSyncExternalStore(appLockKind.subscribe, appLockKind.get);
  // The kind chosen BEFORE the lock is turned on.
  const [chosenKind, setChosenKind] = useState<LockKind>('pin');
  const [step, setStep] = useState<PinStep>({ kind: 'idle' });
  const [words, setWords] = useState<[string, string]>(['', '']);
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const [duressSet, setDuressSet] = useState(false);
  // The typed secrets and the phrase of the running flow; dropped when it ends.
  const held = useRef<{ phrase: string | null; current: string | null; next: string | null; duressNext: string | null }>({
    phrase: null,
    current: null,
    next: null,
    duressNext: null,
  });
  const dropHeld = () => {
    held.current = { phrase: null, current: null, next: null, duressNext: null };
  };
  // Phase 24 item 4 (finding 7): the backup-word fields are scrolled into
  // view and the first one focused when they appear (duress.ts
  // createBackupFieldsReveal).
  const firstBackupWord = useRef<BackupWordInput>(null);
  const [backupReveal] = useState(createBackupFieldsReveal);

  const refreshDuress = useCallback(() => {
    duressPinSet().then(setDuressSet, () => setDuressSet(false));
  }, [duressPinSet]);
  useFocusEffect(refreshDuress);
  useEffect(() => refreshDuress(), [refreshDuress, appPinOn]);
  // Leaving Settings in the middle of a flow forgets what it held.
  useEffect(() => () => dropHeld(), []);

  /** The kind of secret typed at a step: the current lock's, or the new one's. */
  const stageKind = (flow: PinFlow, stage: PinStage): LockKind => {
    if (stage === 'current') return lockKind;
    if (flow === 'pin-on') return chosenKind;
    if (flow === 'lock-switch') return otherLockKind(lockKind);
    return lockKind;
  };
  /** The kind a flow leaves the lock with. */
  const flowKind = (flow: PinFlow): LockKind => stageKind(flow, 'new');

  const end = (text: string, error: boolean) => {
    dropHeld();
    setWords(['', '']);
    setStep({ kind: 'idle' });
    setResult({ text, error });
    refreshDuress();
  };

  /** Opens the open wallet's phrase through the approval gate (one device prompt); null when refused. */
  const openPhrase = async (prompt: string): Promise<string | null> => {
    const auth = await requireLocalAuth(prompt, { kind: 'phrase' });
    if (!auth.ok) {
      end(auth.message, true);
      return null;
    }
    const phrase = await revealMnemonic();
    if (!phrase) {
      end(tx('The recovery phrase could not be opened. Nothing was changed.'), true);
      return null;
    }
    return phrase;
  };

  /** Reads the open wallet's phrase through the approval gate, then asks for two of its words. */
  const startBackupCheck = async (flow: PinFlow) => {
    setResult(null);
    const phrase = await openPhrase(PIN_BACKUP_PROMPT);
    if (!phrase) return;
    held.current.phrase = phrase;
    const count = phrase.trim().split(/\s+/).length;
    setWords(['', '']);
    backupReveal.arm();
    setStep({ kind: 'backup', flow, positions: backupCheckPositions(count, (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) });
  };

  const submitBackupWords = () => {
    if (step.kind !== 'backup') return;
    const phrase = held.current.phrase;
    if (!phrase || !backupWordsMatch(phrase, step.positions, words)) {
      end(PIN_BACKUP_MISMATCH, true);
      return;
    }
    setWords(['', '']);
    // The phrase stays only while a flow still needs it: to derive the second
    // wallet, or to check a new passphrase against its words.
    if (step.flow !== 'duress-add' && flowKind(step.flow) !== 'phr') held.current.phrase = null;
    setStep({ kind: 'pad', flow: step.flow, stage: step.flow === 'pin-on' ? 'new' : 'current' });
  };

  const finish = async (flow: PinFlow, current: string | null, next: string | null) => {
    const copy = lockCopy(flowKind(flow));
    try {
      if (flow === 'pin-on') {
        // Notifications go off before the lock goes on (section 7.4): the
        // stored choice is cleared and everything scheduled or shown is
        // removed; with the lock on they are forced off anyway.
        await setNotifications(false).catch(() => undefined);
        await appNotifications().disable().catch(() => undefined);
        await turnOnAppPin(next!, chosenKind);
        end(copy.results.on, false);
      } else if (flow === 'pin-change') {
        await changeAppPin(current!, next!);
        end(copy.results.changed, false);
      } else if (flow === 'pin-off') {
        await turnOffAppPin(current!);
        end(copy.results.off, false);
      } else if (flow === 'duress-add') {
        const phrase = held.current.phrase;
        if (!phrase) throw new Error(tx('The recovery phrase is no longer open. Nothing was changed.'));
        await addDuressPin(current!, next!, phrase);
        end(copy.results.duressSet, false);
      } else if (flow === 'duress-change') {
        await changeDuressPin(current!, next!);
        end(copy.results.duressChanged, false);
      } else if (flow === 'lock-switch') {
        await switchAppLockKind(current!, flowKind(flow), next!, held.current.duressNext);
        end(copy.results.switched, false);
      } else {
        await removeDuressPin(current!);
        end(copy.results.duressRemoved, false);
      }
    } catch (e) {
      end(e instanceof Error ? e.message : String(e), true);
    }
    return null;
  };

  /** One PinPad / PassphraseField step: returns the sentence to show (null = moved on). */
  const onPad = async (secret: string): Promise<string | null> => {
    if (step.kind !== 'pad') return null;
    const { flow, stage } = step;
    const kind = stageKind(flow, stage);
    const needsNew = flow !== 'pin-off' && flow !== 'duress-remove';
    const duressFlow = flow.startsWith('duress');
    if (stage === 'current') {
      held.current.current = secret;
      if (!needsNew) return finish(flow, secret, null);
      setStep({ kind: 'pad', flow, stage: 'new' });
      return null;
    }
    if (stage === 'new' || stage === 'duress-new') {
      // For a duress secret, the app secret typed in this same flow: the
      // current one (adding or changing it) or the new one (switching kinds).
      const appSecret = stage === 'duress-new' ? held.current.next : duressFlow ? held.current.current : null;
      const refusal = newLockSecretRefusal(kind, secret, { phrase: held.current.phrase, appSecret });
      if (refusal) return refusal;
      if (kind === 'pin' && appSecret !== null && secret === appSecret) return DURESS_MUST_DIFFER;
      if (stage === 'new') held.current.next = secret;
      else held.current.duressNext = secret;
      setStep({ kind: 'pad', flow, stage: stage === 'new' ? 'confirm' : 'duress-confirm' });
      return null;
    }
    const expected = stage === 'confirm' ? held.current.next : held.current.duressNext;
    if (expected === null || !sameLockSecret(kind, secret, expected)) {
      end(mismatchMessage(kind), true);
      return null;
    }
    // Switching kinds with a duress secret: its replacement of the new kind next.
    if (flow === 'lock-switch' && stage === 'confirm' && duressSet) {
      setStep({ kind: 'pad', flow, stage: 'duress-new' });
      return null;
    }
    return finish(flow, held.current.current, held.current.next);
  };

  const start = (flow: PinFlow) => {
    setResult(null);
    dropHeld();
    const copy = lockCopy(lockKind);
    if (flow === 'pin-on' || flow === 'duress-add' || flow === 'lock-switch') {
      void startBackupCheck(flow);
    } else if (flow === 'pin-off' || flow === 'duress-remove') {
      const title = flow === 'pin-off' ? copy.removeTitle : copy.removeDuressTitle;
      const body = flow === 'duress-remove' ? copy.removeDuressBody : duressSet ? copy.removeWithDuressBody : copy.removeBody;
      Alert.alert(localizeText(title), localizeText(body), [
        { text: tx('Cancel'), style: 'cancel' },
        { text: tx('Continue'), style: 'destructive', onPress: () => setStep({ kind: 'pad', flow, stage: 'current' }) },
      ]);
    } else if (lockKind === 'phr') {
      // Changing a passphrase: the phrase is opened to refuse a new one built
      // from its words (one device prompt, no word check).
      void openPhrase(PASSPHRASE_PHRASE_CHECK_PROMPT).then((phrase) => {
        if (!phrase) return;
        held.current.phrase = phrase;
        setStep({ kind: 'pad', flow, stage: 'current' });
      });
    } else {
      setStep({ kind: 'pad', flow, stage: 'current' });
    }
  };

  const padPrompt = (s: Extract<PinStep, { kind: 'pad' }>): string => {
    const prompts = lockCopy(stageKind(s.flow, s.stage)).prompts;
    if (s.stage === 'current') return prompts.current;
    if (s.stage === 'duress-new') return prompts.chooseDuress;
    if (s.stage === 'duress-confirm') return prompts.chooseDuressAgain;
    const duress = s.flow.startsWith('duress');
    if (s.stage === 'new') return duress ? prompts.chooseDuress : prompts.choose;
    return duress ? prompts.chooseDuressAgain : prompts.chooseAgain;
  };
  const busy = step.kind !== 'idle';
  // The words of the lock that is on, or of the kind chosen to turn on.
  const shownKind: LockKind = appPinOn ? lockKind : chosenKind;
  const copy = lockCopy(shownKind);
  const settingPassphrase = step.kind === 'pad' && step.stage !== 'current' && stageKind(step.flow, step.stage) === 'phr';

  return (
    <View style={styles.section} onLayout={(e) => backupReveal.onSectionLayout(e.nativeEvent.layout.y)}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{localizeText(copy.sectionTitle)}</Text>
      <View style={styles.toggleRow}>
        <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>{localizeText(APP_LOCK_SWITCH_LABEL)}</Text>
        <Switch {...switchColors(theme)}
          accessibilityLabel={localizeText(APP_LOCK_SWITCH_LABEL)}
          accessibilityRole="switch"
          accessibilityState={{ checked: appPinOn, disabled: busy }}
          value={appPinOn}
          disabled={busy}
          onValueChange={(v) => start(v ? 'pin-on' : 'pin-off')}
        />
      </View>
      {!appPinOn && !busy ? (
        <>
          <Text style={[styles.hint, { color: theme.text }]}>{localizeText(APP_LOCK_KIND_CHOICE_LABEL)}</Text>
          <View style={styles.endpointButtons}>
            {LOCK_KINDS.map((k) => (
              <Button
                key={k}
                title={chosenKind === k ? `✓ ${APP_LOCK_KIND_CHOICES[k]}` : APP_LOCK_KIND_CHOICES[k]}
                variant="secondary"
                selected={chosenKind === k}
                onPress={() => setChosenKind(k)}
                style={styles.endpointButton}
              />
            ))}
          </View>
        </>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(appPinOn ? copy.onStatus : APP_LOCK_OFF_STATUS)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.whatNote)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.limitsNote)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(LOCK_STRENGTH_NOTE)}</Text>
      {shownKind === 'phr' ? (
        <>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(PASSPHRASE_ADVICE)}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(PASSPHRASE_KEYBOARD_NOTE)}</Text>
        </>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.costsNote)}</Text>
      {!appPinOn ? <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(APP_LOCK_BACKUP_NOTE)}</Text> : null}
      {appPinOn && !busy ? (
        <View style={styles.endpointButtons}>
          <Button title={copy.changeButton} variant="secondary" onPress={() => start('pin-change')} style={styles.endpointButton} />
          <Button title={copy.switchButton} variant="secondary" onPress={() => start('lock-switch')} style={styles.endpointButton} />
        </View>
      ) : null}

      <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}>{localizeText(copy.duressTitle)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.duressExplanation)}</Text>
      <WarningBox>{copy.duressHonestClaim}</WarningBox>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(DURESS_FUNDING_NOTE)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.duressBackupNote)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(LOCK_SAME_KIND_NOTE)}</Text>
      {appPinOn ? (
        <>
          <Text style={[styles.hint, { color: theme.text }]}>{localizeText(duressSet ? copy.duressSetStatus : copy.duressNotSetStatus)}</Text>
          {!busy ? (
            duressSet ? (
              <View style={styles.endpointButtons}>
                <Button title={copy.changeDuressButton} variant="secondary" onPress={() => start('duress-change')} style={styles.endpointButton} />
                <Button title={copy.removeDuressButton} variant="destructive" onPress={() => start('duress-remove')} style={styles.endpointButton} />
              </View>
            ) : (
              <Button title={copy.addDuressButton} variant="secondary" onPress={() => start('duress-add')} />
            )
          ) : null}
        </>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.duressNeeds)}</Text>
      )}

      {step.kind === 'backup' ? (
        <View style={styles.endpointEditor} onLayout={(e) =>
            backupReveal.onFieldsLayout(e.nativeEvent.layout.y, {
              scrollTo: (y) => scrollTo?.(y),
              focusFirst: () => firstBackupWord.current?.focus(),
            })
          }
        >
          <Text style={[styles.hint, { color: theme.text }]}>
            {t('settings.appLock.typeWords', { words: backupCheckLabel(step.positions) })}
          </Text>
          {step.positions.map((p, i) => {
            const f = fieldLabel(`backup-word-${i}`, t('settings.appLock.wordCaption', { n: p + 1 }));
            // Keeping these two fields out of iOS's password manager (pass
            // p24-ios2 check 2; fixed and seen in the iOS 26.5 Simulator in
            // pass p24-iosfix2). Apple's "About the Password AutoFill
            // workflow" (developer.apple.com/documentation/security, read
            // 2026-11-08): "If you haven't tagged the input field, the system
            // uses heuristics to identify the view's type", and for new
            // passwords "The system suggests a strong, unique password in apps
            // that have an associated domain" — this app declares one
            // (app.json associatedDomains, the passkey placeholder). React
            // Native 0.86.3 maps textContentType "none" to an EMPTY content
            // type, i.e. an untagged field (React/Fabric/Mounting/
            // ComponentViews/TextInput/RCTTextInputUtils.mm 188–189; applied
            // in RCTTextInputComponentView.mm 266–267, and in the old
            // architecture's RCTBaseTextInputView.mm 269–277), so two
            // adjacent secure fields were read as "new password + confirm"
            // and iOS showed "Use Strong Password?" in place of the keyboard
            // — "none" did not disable it despite TextInput.d.ts 217 ("To
            // disable autofill, set textContentType to `none`"). The fix
            // TAGS the fields as UITextContentType.oneTimeCode ("A property
            // that defines the content in a text input area as a one-time
            // code"; RCTTextInputUtils.mm 216 maps "oneTimeCode" to
            // UITextContentTypeOneTimeCode), one of the four kinds Apple lists
            // Password AutoFill as supporting (user names, existing
            // passwords, new passwords, security codes), which takes the
            // fields out of the password heuristics: in the Simulator the
            // keyboard came up with no sheet and no Passwords bar, while
            // "none" with the same props showed the sheet. Secure entry stays,
            // so the words are still masked and cannot be copied (Apple,
            // UITextInputTraits.isSecureTextEntry). Only a security code from
            // an SMS could be offered above the keyboard, which nobody types
            // as a recovery word. On a real iPhone this is unverified.
            return (
              <View key={`w-${p}`} style={styles.endpointEditor}>
                <Text {...f.label} style={[styles.hint, { color: theme.textMuted }]}>{f.text}</Text>
                <TextInput
                  {...f.input}
                  ref={i === 0 ? firstBackupWord : undefined}
                  value={words[i]}
                  onChangeText={(t) => setWords((w) => (i === 0 ? [t, w[1]] : [w[0], t]))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  spellCheck={false}
                  importantForAutofill="no"
                  textContentType="oneTimeCode"
                  secureTextEntry
                  style={[styles.endpointInput, { backgroundColor: theme.card, borderColor: theme.controlBorder, color: theme.text }]}
                />
              </View>
            );
          })}
          <View style={styles.endpointButtons}>
            <Button title="Check" onPress={submitBackupWords} style={styles.endpointButton} />
            <Button title="Cancel" variant="secondary" onPress={() => end(tx('Nothing was changed.'), false)} style={styles.endpointButton} />
          </View>
        </View>
      ) : null}
      {step.kind === 'pad' ? (
        <View style={styles.endpointEditor}>
          {stageKind(step.flow, step.stage) === 'phr' ? (
            <PassphraseField key={`${step.flow}-${step.stage}`} prompt={padPrompt(step)} submitLabel="Continue" onComplete={onPad} />
          ) : (
            <PinPad key={`${step.flow}-${step.stage}`} prompt={padPrompt(step)} onComplete={onPad} />
          )}
          {settingPassphrase ? <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(PASSPHRASE_NO_COPY_NOTE)}</Text> : null}
          <Button title="Cancel" variant="secondary" onPress={() => end(tx('Nothing was changed.'), false)} />
        </View>
      ) : null}
      {result ? (
        <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: result.error ? theme.danger : theme.textMuted }]}>{localizeText(result.text)}</Text>
      ) : null}
    </View>
  );
}

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typeScale } from '../theme-tokens';
import { useI18n } from '../i18n/useI18n';
import {
  coldSignCheckText,
  createPrePromptAnnouncer,
  createPrePromptGuard,
  prePromptStageText,
  type PrePromptGuard,
  type PrePromptStage,
} from '../wallet/pre-prompt-guard';
import { aaGasStandInSentence, aaGasStandInUsed } from '../wallet/aa';

/**
 * One pre-prompt guard per confirm screen (wallet/pre-prompt-guard.ts) and
 * its current stage. The guard is made once (useState's initializer) and
 * read through useSyncExternalStore, so the stage the screen draws is the
 * guard's own, and the second-tap test lives in the guard, not in state.
 */
export function usePrePromptGuard(): { guard: PrePromptGuard; stage: PrePromptStage } {
  const [guard] = useState<PrePromptGuard>(createPrePromptGuard);
  const stage = useSyncExternalStore(guard.subscribe, guard.stage, guard.stage);
  return { guard, stage };
}

/**
 * The busy line under a smart-account confirm's Approve button while the
 * checks before the device prompt run (phase 27 item 2; pass p27-emu1
 * finding 3: the bundler check took 19–26 s with nothing on screen).
 *
 * Screen readers (pass p27-emu2 finding 2: TalkBack announced the line twice
 * per check through the Android live region this note used until then): the
 * line is announced once per distinct sentence on BOTH platforms through
 * AccessibilityInfo.announceForAccessibility (RN 0.86.3 AccessibilityInfo.js
 * 474–480; on Android AccessibilityInfoModule.kt 282–292 sends one
 * TYPE_ANNOUNCEMENT per call), decided by createPrePromptAnnouncer in
 * wallet/pre-prompt-guard.ts, and there is no live region any more, so no
 * second path can speak it. The line is still one accessible element, read
 * once as a stop when the person swipes to it. The announcement on
 * Android in place of the live region is NOT yet heard on a device.
 */
export function PrePromptCheckNote({ stage }: { stage: PrePromptStage }) {
  // Re-render on a language change; the line comes from the table.
  useI18n();
  return <BusyLine text={prePromptStageText(stage)} />;
}

/**
 * The busy line of the off-line signing screen for a smart account (phase
 * 28 item 1): no device prompt follows there, so PrePromptCheckNote's
 * sentence would be untrue; coldSignCheckText says what runs at Show and at
 * Submit instead. Drawn and announced exactly like PrePromptCheckNote.
 */
export function ColdSignCheckNote({ stage, kind }: { stage: PrePromptStage; kind: 'show' | 'submit' }) {
  useI18n();
  return <BusyLine text={coldSignCheckText(stage, kind)} />;
}

/**
 * After a smart-account send (pass p28-emu2): one plain sentence, ONLY when
 * the operation's gas limits came from the estimate checked before the
 * device prompt because the bundler's send-time estimate was unusable
 * (aa.ts aaGasStandInUsed, filled by submitWithPendingRecord from the
 * engine's gasEstimateSource). Nothing for any other operation, so the
 * result screens look exactly as before in the ordinary case.
 */
export function GasStandInNote({ userOpHash }: { userOpHash: string | null | undefined }) {
  const theme = useTheme();
  useI18n();
  if (!aaGasStandInUsed(userOpHash)) return null;
  return <Text style={[styles.text, { color: theme.textMuted }]}>{aaGasStandInSentence()}</Text>;
}

/** The shared row: a spinner and the line, announced once per distinct sentence. */
function BusyLine({ text }: { text: string | null }) {
  const theme = useTheme();
  const [announce] = useState(() =>
    createPrePromptAnnouncer((sentence) => AccessibilityInfo.announceForAccessibility(sentence)),
  );
  useEffect(() => {
    announce(text);
  }, [announce, text]);
  if (text === null) return null;
  return (
    <View accessible accessibilityLabel={text} style={styles.row}>
      <ActivityIndicator color={theme.accent} />
      <Text style={[styles.text, { color: theme.textMuted }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  text: { flex: 1, fontSize: typeScale.callout.fontSize, lineHeight: 20 },
});

import React, { createContext, useContext, useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { createAnnounceFocus, spokenWarningText, type AnnounceFocus } from '../a11y';
import { useI18n } from '../i18n/useI18n.ts';

/**
 * Whether a WarningBox below says "Warning: " before its sentence to a screen
 * reader (pass p33-25a finding 4: on the WalletConnect approval sheet no
 * warning box was announced as a warning; each was plain text). False by
 * default, so every other screen speaks its boxes exactly as before; the
 * approval sheet and its sent view provide true (WcApprovalSheet.tsx). The
 * prefix is the string table's 'spoken.warning' (a11y.ts spokenWarningText),
 * the one the risk lines already use, and the sentence is spoken whole. Only
 * a box whose content is one string gets it: there is no sentence to build a
 * label from otherwise.
 */
export const WarningSpeechContext = createContext(false);

/**
 * Prominent warning panel used for every seed-phrase security notice.
 *
 * `announce` (pass p20c finding 8) is for a box that appears because an
 * action was refused (a form's Review blocked by a funding check): the box
 * becomes one accessible element, Android announces later changes of its
 * text (accessibilityLiveRegion "polite"; Android only — RN 0.86.3
 * Libraries/Components/View/ViewAccessibility.d.ts:245, "Works for Android
 * API >= 19 only"), and the screen reader's focus is moved onto it when it
 * appears or its text changes (AccessibilityInfo.sendAccessibilityEvent with
 * "focus", AccessibilityInfo.d.ts:174–177 and the event types at :41; it
 * takes the view itself, so no findNodeHandle is needed), so a person who
 * activated Review hears why nothing happened instead of staying on the
 * button.
 *
 * The focus is sent only once the box has been laid out, after a short
 * settle delay (a11y.ts createAnnounceFocus; pass p20d finding 2): sent at
 * commit time it moved the focus for a refusal shown at once but not for
 * one that arrived after the asynchronous review, when the form had
 * swapped Review for a spinner and the screen reader was placing its focus
 * again. The same rule serves the DCA, recurring-payment, subscription and
 * session-grant forms, which all render their refusal through this box.
 */
export function WarningBox({ children, announce = false }: { children: React.ReactNode; announce?: boolean }) {
  const theme = useTheme();
  // A sentence that is exactly an English table entry is shown in the chosen
  // language (phase 22 item 6); any other child is shown as given.
  const { localize } = useI18n();
  const shown = typeof children === 'string' ? localize(children) : children;
  // Inside a part of the app that asks for it (WarningSpeechContext), the box
  // is spoken "Warning: " and its sentence (pass p33-25a finding 4).
  const spokenAsWarning = useContext(WarningSpeechContext);
  const spokenProps = spokenAsWarning && typeof shown === 'string' ? { accessibilityLabel: spokenWarningText(shown) } : {};
  const ref = useRef<View>(null);
  const focus = useRef<AnnounceFocus | null>(null);
  // Re-focus when the text changes (a second refusal with other figures).
  const spoken = typeof children === 'string' ? children : null;
  useEffect(() => {
    if (!announce) return;
    const controller = createAnnounceFocus({
      send: () => {
        if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
      },
      schedule: (run, ms) => setTimeout(run, ms),
      cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    focus.current = controller;
    return () => {
      controller.dispose();
      if (focus.current === controller) focus.current = null;
    };
  }, [announce]);
  useEffect(() => {
    focus.current?.textChanged(announce ? (spoken ?? '') : null);
  }, [announce, spoken]);
  return (
    <View
      ref={ref}
      {...(announce
        ? { accessible: true, accessibilityLiveRegion: 'polite' as const, onLayout: () => focus.current?.laidOut() }
        : {})}
      style={[
        styles.warning,
        { backgroundColor: theme.warningSurface, borderColor: theme.warningBorder },
      ]}
    >
      <Text {...spokenProps} style={[styles.warningText, { color: theme.warningText }]}>
        {shown}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  warning: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  warningText: {
    fontSize: 14,
    lineHeight: 20,
  },
});

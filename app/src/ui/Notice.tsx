import React, { useContext, useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { useTheme, type Theme } from '../theme';
import { createAnnounceFocus, spokenWarningText, type AnnounceFocus } from '../a11y';
import { useI18n } from '../i18n/useI18n.ts';
import { lineHeight, radius, space, typeScale } from '../theme-tokens';
import { WarningSpeechContext } from './WarningBox';

/**
 * The tone of a notice.
 *
 * - `danger`: the action the person confirmed did not happen as asked, keys
 *   or control leave the person, real funds on a main network the feature is
 *   not cleared for, or a deception found for this item. Drawn on the danger
 *   surface with a danger border, the body in the text colour and a warning
 *   glyph before it.
 * - `warning`: everything that warns or asks and is not a danger. Drawn
 *   exactly as WarningBox draws.
 * - `info`: a fact that names no risk to funds, keys or privacy, asks for no
 *   answer and reports no failure. Drawn on the card fill with the control
 *   border and the body in the text colour.
 *
 * Which box takes which tone is decided box by box by a reviewed list, never
 * in bulk; a box that names a risk to funds, keys or privacy is never `info`.
 */
export type NoticeTone = 'danger' | 'warning' | 'info';

export type NoticeProps = {
  /**
   * The tone, always written out at the place that draws the notice (there is
   * no default), so that a record of every notice's tone can read it from the
   * source.
   */
  tone: NoticeTone;
  children: React.ReactNode;
  /**
   * For a notice that appears because an action was refused or failed: the
   * box becomes one accessible element, Android announces later changes of
   * its text (a polite live region), and the screen reader's focus is moved
   * onto it once it has been laid out and again when its text changes. The
   * same for every tone.
   */
  announce?: boolean;
};

/**
 * A notice box in one of three tones (NoticeTone).
 *
 * WarningBox (./WarningBox.tsx) is this piece's older twin: it draws the
 * warning tone and nothing else, and every warning box of the app uses it
 * today. Until the slice that applies the tones makes WarningBox a wrapper
 * over Notice, both exist, and scripts/check-confirm-pieces.mjs holds `<Notice
 * tone="warning">` to draw, speak and move the focus exactly as WarningBox
 * did when the record was taken (fixtures/warning-box-before.json), case for
 * case, effects included. A change to one of the two that is not made to the
 * other fails that suite.
 *
 * What a screen reader hears. A string child that is exactly an English entry
 * of the string table is shown in the chosen language, as WarningBox does.
 * Inside a part of the app that provides WarningSpeechContext (the approval
 * sheet), a `warning` or a `danger` notice whose content is one string is
 * spoken "Warning: " and its whole sentence; outside it, both are spoken as
 * their sentence alone. An `info` notice is never spoken as a warning, inside
 * the context or not. OPEN POINT, not decided here: what a `danger` notice
 * says outside that context is decided by the slice that applies the tones,
 * with the reviewers; until then it is spoken exactly as a warning is.
 *
 * The glyph of a danger notice is decoration and is hidden from a screen
 * reader; the tone is not spoken as a word of its own.
 */
export function Notice({ tone, children, announce = false }: NoticeProps) {
  const theme = useTheme();
  const { localize } = useI18n();
  const shown = typeof children === 'string' ? localize(children) : children;
  const speechAsked = useContext(WarningSpeechContext);
  const spokenAsWarning = speechAsked && tone !== 'info';
  const spokenProps = spokenAsWarning && typeof shown === 'string' ? { accessibilityLabel: spokenWarningText(shown) } : {};
  const ref = useRef<View>(null);
  const focus = useRef<AnnounceFocus | null>(null);
  // The focus is moved again when the text changes (a second refusal with
  // other figures); only a string child has a text to compare.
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
  const look = toneLook(theme, tone);
  const boxProps = announce
    ? { accessible: true, accessibilityLiveRegion: 'polite' as const, onLayout: () => focus.current?.laidOut() }
    : {};
  const body = (
    <Text {...spokenProps} style={[styles.text, tone === 'danger' ? styles.dangerText : null, { color: look.text }]}>
      {shown}
    </Text>
  );
  if (tone === 'danger') {
    return (
      <View ref={ref} {...boxProps} style={[styles.box, styles.dangerBox, { backgroundColor: look.fill, borderColor: look.border }]}>
        <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.text, { color: theme.danger }]}>
          ⚠
        </Text>
        {body}
      </View>
    );
  }
  return (
    <View ref={ref} {...boxProps} style={[styles.box, { backgroundColor: look.fill, borderColor: look.border }]}>
      {body}
    </View>
  );
}

/** The fill, border and body colours of a tone, all from the palette. */
function toneLook(theme: Theme, tone: NoticeTone): { fill: string; border: string; text: string } {
  switch (tone) {
    case 'danger':
      return { fill: theme.dangerSurface, border: theme.danger, text: theme.text };
    case 'warning':
      return { fill: theme.warningSurface, border: theme.warningBorder, text: theme.warningText };
    case 'info':
      return { fill: theme.card, border: theme.controlBorder, text: theme.text };
    default: {
      const unknown: never = tone;
      throw new Error(`Unknown notice tone: ${String(unknown)}`);
    }
  }
}

// The box and the text are WarningBox's (a radius of 12, a border of 1, a
// padding of 14, text at 14 on a line of 20); the danger tone lays the glyph
// and the text out in a row.
const styles = StyleSheet.create({
  box: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 14,
  },
  dangerBox: {
    flexDirection: 'row',
    gap: space.sm,
  },
  text: {
    fontSize: typeScale.callout.fontSize,
    lineHeight: lineHeight.callout,
  },
  dangerText: {
    flex: 1,
  },
});

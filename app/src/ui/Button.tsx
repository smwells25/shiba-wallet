import { Pressable, StyleSheet, Text, ViewStyle } from 'react-native';
import { useTheme } from '../theme';
import { localizeIn } from '../i18n/index.ts';
import { useI18n } from '../i18n/useI18n.ts';

/** Primary / secondary / destructive button built from plain components. */
export function Button({
  title: englishTitle,
  onPress,
  variant = 'primary',
  disabled = false,
  selected,
  accessibilityLabel: englishLabel,
  accessibilityHint: englishHint,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'destructive';
  disabled?: boolean;
  /**
   * For buttons used as choice chips (one of several options): whether this
   * option is the chosen one. Exposed to screen readers through
   * accessibilityState. Leave undefined for ordinary action buttons, so no
   * selection state is announced for them.
   */
  selected?: boolean;
  /** Spoken label when the visible title is not enough on its own. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: ViewStyle;
}) {
  const theme = useTheme();
  // Localisation (phase 22 item 6): a title, label or hint that is exactly an
  // English table entry is shown in the chosen language; anything else (an
  // amount, a name, an unmigrated sentence) is shown as given. A choice
  // chip's leading "✓ " is kept and the rest translated (localizeIn).
  const { language } = useI18n();
  const title = localizeIn(language, englishTitle);
  const accessibilityLabel = englishLabel === undefined ? undefined : localizeIn(language, englishLabel);
  const accessibilityHint = englishHint === undefined ? undefined : localizeIn(language, englishHint);
  const background =
    variant === 'primary' ? theme.accent : variant === 'destructive' ? theme.danger : 'transparent';
  const color =
    variant === 'secondary' ? theme.accent : variant === 'destructive' ? theme.onDanger : theme.onAccent;
  // Choice chips mark the chosen option with a leading "✓" for sighted
  // users. Screen readers get the selected state instead, so the mark is
  // left out of the spoken label rather than read aloud as "check mark".
  const spokenLabel =
    accessibilityLabel ?? (selected !== undefined ? title.replace(/^✓\s*/, '') : undefined);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, ...(selected !== undefined ? { selected } : {}) }}
      {...(spokenLabel !== undefined ? { accessibilityLabel: spokenLabel } : {})}
      {...(accessibilityHint !== undefined ? { accessibilityHint } : {})}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: background,
          borderColor: variant === 'secondary' ? theme.accent : background,
          opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
        },
        style,
      ]}
    >
      <Text style={[styles.buttonLabel, { color }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '600',
    // A label that wraps (a long choice chip at phone width) stays centred
    // like a one-line label, instead of two left-aligned lines (pass p20c
    // finding 20).
    textAlign: 'center',
  },
});

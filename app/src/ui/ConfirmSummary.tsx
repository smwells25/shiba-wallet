import { StyleSheet, Text } from 'react-native';
import type { Theme } from '../theme';
import { typeScale } from '../theme-tokens';
import type { DetailRowSpoken } from './DetailRow';

export type ConfirmSummaryProps = {
  /**
   * The summary sentence, shown as given: the screen builds it from its
   * template in the person's language, with the amount that leaves written
   * exactly and in full (never shortened), and masks it under Hide amounts
   * where it should.
   */
  text: string;
  theme: Theme;
  /** What a screen reader is told instead of the text (for a masked amount, the mask in words); given as it is. */
  spoken?: DetailRowSpoken;
};

/**
 * The one sentence at the top of a confirm, which says what the person is
 * about to do ("Send 0.25 USDC to Ana (0x12…34ab) from your smart account on
 * Base Sepolia."). It draws the sentence it is given in the text colour at the
 * bodyStrong step of the type scale, and nothing else: no text, translation or
 * speech of its own.
 */
export function ConfirmSummary({ text, theme, spoken }: ConfirmSummaryProps) {
  return (
    <Text {...spoken} style={[styles.summary, { color: theme.text }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  summary: {
    fontSize: typeScale.bodyStrong.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
  },
});

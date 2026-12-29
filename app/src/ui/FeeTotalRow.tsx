import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../theme';
import { useI18n } from '../i18n/useI18n.ts';
import { DetailRow, type DetailRowLook, type DetailRowSpoken } from './DetailRow';
import { feeOrTotalFigure } from './fee-total-figure.ts';

export type FeeTotalRowProps = {
  look: DetailRowLook;
  theme: Theme;
  /** The row's label, shown as given (the screen translates it). */
  label: string;
  /**
   * The fee or the total in base units. NEVER the amount that leaves, which
   * is always shown exactly in a DetailRow of its own (see fee-total-figure.ts).
   */
  feeOrTotal: bigint;
  /** The decimals of the asset the fee or total is counted in. */
  decimals: number;
  /** The asset's symbol, written after the figure as the screen shows it today. */
  symbol: string;
  /** A line under the value (a fiat value), shown as given; nothing is drawn when it is empty or null. */
  sub?: string | null;
  rowSpoken?: DetailRowSpoken;
  labelSpoken?: DetailRowSpoken;
};

/**
 * A fee or a total on a confirm: a label-and-value row whose figure follows
 * the rule of fee-total-figure.ts.
 *
 * A figure that is shown exactly is drawn by DetailRow, exactly as a
 * DetailRow with that value is drawn. A shortened figure ("≤ 0.123457 ETH")
 * is a button: pressing it shows the exact figure on a line under it
 * ("Exact: 0.123456789012345678 ETH"), and pressing again hides that line.
 * Whether it is shown is not remembered. The button's touch target is at
 * least 48 dp high and wide, so a shortened row can be taller than an exact
 * one.
 *
 * What a screen reader hears from the button: "at most" and the shortened
 * figure, the hint that it shows the exact figure, and whether it is
 * expanded; once expanded, its name also carries the exact line, and on
 * Android the change is announced (a polite live region). The exact line is
 * also the next element after the button, and can be selected.
 */
export function FeeTotalRow({ look, theme, label, feeOrTotal, decimals, symbol, sub = null, rowSpoken, labelSpoken }: FeeTotalRowProps) {
  const [exactShown, setExactShown] = useState(false);
  const { t } = useI18n();
  const figure = feeOrTotalFigure({ feeOrTotal, decimals });
  if (!figure.shortened) {
    return <DetailRow look={look} theme={theme} label={label} value={`${figure.shown} ${symbol}`} sub={sub} rowSpoken={rowSpoken} labelSpoken={labelSpoken} />;
  }
  const atMost = t('confirm.spoken.atMost', { amount: `${figure.figure} ${symbol}` });
  const exactLine = t('confirm.exact', { amount: `${figure.exact} ${symbol}` });
  return (
    <View {...rowSpoken} style={look.divided ? [look.row, { borderColor: theme.border }] : look.row}>
      <Text {...labelSpoken} style={[look.label, { color: theme.textMuted }]}>
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: exactShown }}
        accessibilityLabel={exactShown ? `${atMost}. ${exactLine}` : atMost}
        accessibilityHint={t('confirm.exact.hint')}
        accessibilityLiveRegion="polite"
        onPress={() => setExactShown((was) => !was)}
        style={styles.target}
      >
        <Text style={[look.value, { color: theme.text }]}>{`${figure.shown} ${symbol}`}</Text>
      </Pressable>
      {exactShown ? (
        <Text selectable style={[look.sub, { color: theme.textMuted }]}>
          {exactLine}
        </Text>
      ) : null}
      {sub ? <Text style={[look.sub, { color: theme.textMuted }]}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  target: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
  },
});

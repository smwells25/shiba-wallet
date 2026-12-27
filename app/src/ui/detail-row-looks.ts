import { Platform, StyleSheet } from 'react-native';
import { typeScale } from '../theme-tokens';
import type { DetailRowLook } from './DetailRow';

/**
 * The two looks of a label-and-value row that several screens share
 * (src/ui/DetailRow.tsx). Each is the look those screens drew before the row
 * was shared, value for value; the two differ on purpose and are kept apart
 * until the reviewers of the look decide between them:
 *
 *  - `strong`: a small upper-case label and a value at the bodyStrong step
 *    with tabular figures, 10 points under the row and 4 between its lines
 *    (Swap, Send, and the Staking, Lend, Bridge and handle confirms);
 *  - `plain`: a small label at weight 600 and a value at the body step, 8
 *    points under the row and 2 between its lines (Passkey, Upgrade account,
 *    Sessions and the recovery screens).
 *
 * Both draw a monospaced value at the footnote step, over the value's other
 * properties, and a hairline divider under the row.
 */

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

const styles = StyleSheet.create({
  monoValue: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },
  strongRow: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10, gap: 4 },
  strongLabel: { fontSize: typeScale.caption.fontSize, textTransform: 'uppercase', letterSpacing: 0.5 },
  strongValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.bodyStrong.fontWeight, fontVariant: ['tabular-nums'] },
  strongSub: { fontSize: typeScale.footnote.fontSize, fontVariant: ['tabular-nums'] },
  plainRow: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 8, gap: 2 },
  plainLabel: { fontSize: typeScale.caption.fontSize, fontWeight: '600' },
  plainValue: { fontSize: typeScale.body.fontSize },
  plainSub: { fontSize: typeScale.caption.fontSize, lineHeight: 17 },
});

/**
 * The monospaced value's own properties (the font and the footnote step), for
 * a screen's own look to lay over its value style.
 */
export const monoValueStyle = styles.monoValue;

export const detailRowLooks = {
  strong: {
    row: styles.strongRow,
    divided: true,
    label: styles.strongLabel,
    value: styles.strongValue,
    monoValue: [styles.strongValue, styles.monoValue],
    sub: styles.strongSub,
  },
  plain: {
    row: styles.plainRow,
    divided: true,
    label: styles.plainLabel,
    value: styles.plainValue,
    monoValue: [styles.plainValue, styles.monoValue],
    sub: styles.plainSub,
  },
} as const satisfies Record<string, DetailRowLook>;

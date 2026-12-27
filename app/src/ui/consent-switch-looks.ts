import { StyleSheet } from 'react-native';
import { typeScale } from '../theme-tokens';
import type { ConsentSwitchRowLook } from './ConsentSwitchRow';

/**
 * The look of a consent switch row (src/ui/ConsentSwitchRow.tsx) that several
 * screens share, value for value the look they drew before the row was shared
 * (Send, Swap and the dApp approval sheet): the switch and the sentence side
 * by side, centred, 10 points apart, the sentence at the callout step taking
 * the rest of the row.
 */

const styles = StyleSheet.create({
  standardRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  standardText: { fontSize: typeScale.callout.fontSize, flex: 1 },
});

export const consentSwitchLooks = {
  standard: { row: styles.standardRow, text: styles.standardText },
} as const satisfies Record<string, ConsentSwitchRowLook>;

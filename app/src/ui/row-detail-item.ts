import { maskedSpokenProps } from '../a11y.ts';
import type { ConfirmDetailItem } from './ConfirmDetails';

/** A confirm row as the screens of Staking, Lend, the Bridge and the wallet handle describe it to their Row. */
export type ConfirmRowText = {
  readonly label: string;
  readonly value: string;
  readonly sub?: string | null;
  readonly mono?: boolean;
  /** When set, the row is read as this one sentence. */
  readonly spoken?: string;
};

/**
 * The same row folded under "Details": the label, value and sub line in the
 * app's language and the speech props, exactly as the Row of
 * src/screens/StakingViews.tsx hands them to DetailRow, so a row read the
 * same way above the fold and inside it. `localize` is the app's
 * (useI18n().localize); it is passed in so that this stays a pure function.
 *
 * With a spoken sentence the row is one element read as that sentence and
 * its value is hidden from a screen reader; without one, a masked amount is
 * spoken as "(amount hidden)".
 */
export function rowDetailItem(row: ConfirmRowText, localize: (text: string) => string): ConfirmDetailItem {
  const label = localize(row.label);
  const value = localize(row.value);
  const spoken = row.spoken;
  return {
    kind: 'row',
    label,
    value,
    sub: row.sub ? localize(row.sub) : null,
    mono: row.mono ?? false,
    ...(spoken !== undefined ? { rowSpoken: { accessible: true, accessibilityLabel: spoken } } : {}),
    labelSpoken: { accessibilityLabel: label },
    valueSpoken: spoken !== undefined ? { importantForAccessibility: 'no', accessibilityElementsHidden: true } : maskedSpokenProps(value),
  };
}

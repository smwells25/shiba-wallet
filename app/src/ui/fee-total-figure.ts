/**
 * The display rule for a FEE or a TOTAL on a confirm, and for nothing else.
 *
 * NEVER GIVE THIS FUNCTION THE AMOUNT THAT LEAVES. The amount a person sends
 * (the Amount row, the summary sentence, the device prompt) is always shown
 * exactly and in full, with exactAmountText (src/wallet/aa-wording.ts); that
 * is a standing decision (H-28 in docs/OPEN_ITEMS.md). This function shortens,
 * so it is named for the two figures it may shorten and takes them under the
 * name `feeOrTotal`, which every call writes out.
 *
 * The rule (H-28): a figure of at most six significant digits is shown
 * exactly. A longer one is rounded UP at the sixth significant digit, never
 * down, so that what is shown is an upper bound of what may be paid, and is
 * written with "≤ " before it; trailing zeros are dropped. The sixth
 * significant digit may be left of the decimal point (1234567.89 is shown as
 * "≤ 1234570"). The decimal separator is "." in every language, as for every
 * amount in the app (src/i18n/format.ts). Zero is "0". The exact figure stays
 * available beside the shortened one, for the row that shows it one tap away
 * (src/ui/FeeTotalRow.tsx).
 *
 * Only whole-number arithmetic on bigints is used: no floating point, which
 * would lose digits of an 18-decimal figure, and no bigint exponentiation
 * (powers of ten are made by multiplication, as src/wallet/balances.ts
 * formatUnits does, because `**` on bigints has not been exercised on Hermes
 * by this app). The module imports nothing, so the offline checks load it as
 * it is.
 */

/** The number of significant digits a fee or a total is shown with before it is shortened. */
export const FEE_OR_TOTAL_SIGNIFICANT_DIGITS = 6;

/** The mark written before a shortened figure: the figure shown is an upper bound. */
export const AT_MOST_MARK = '≤ ';

/** A fee or a total as the confirm shows it. */
export type FeeOrTotalFigure = {
  /** The figure shown, without the mark: the exact figure, or the exact figure rounded up at the sixth significant digit. */
  readonly figure: string;
  /** The text shown: `figure`, with "≤ " before it when it was shortened. */
  readonly shown: string;
  /** The exact figure, in full. */
  readonly exact: string;
  /** True when `figure` is not the exact figure (it is then greater than it). */
  readonly shortened: boolean;
};

/**
 * A fee or a total, given in base units with its asset's decimals, as the
 * confirm shows it. Refuses a negative figure, and decimals that are not a
 * whole number of zero or more.
 */
export function feeOrTotalFigure({ feeOrTotal, decimals }: { feeOrTotal: bigint; decimals: number }): FeeOrTotalFigure {
  if (typeof feeOrTotal !== 'bigint') throw new TypeError('A fee or total must be given in base units as a bigint');
  if (feeOrTotal < 0n) throw new RangeError('A fee or total cannot be negative');
  if (!Number.isInteger(decimals) || decimals < 0) throw new RangeError(`Decimals must be a whole number of zero or more, not ${String(decimals)}`);
  const exact = decimalText(feeOrTotal, decimals);
  const dropped = feeOrTotal.toString().length - FEE_OR_TOTAL_SIGNIFICANT_DIGITS;
  if (dropped <= 0) return { figure: exact, shown: exact, exact, shortened: false };
  const unit = powerOfTen(dropped);
  // Nothing but zeros below the sixth significant digit: the figure has at
  // most six significant digits and is shown exactly.
  if (feeOrTotal % unit === 0n) return { figure: exact, shown: exact, exact, shortened: false };
  const roundedUp = (feeOrTotal / unit + 1n) * unit;
  const figure = decimalText(roundedUp, decimals);
  return { figure, shown: `${AT_MOST_MARK}${figure}`, exact, shortened: true };
}

/** 10 to the power `n`, by multiplication. */
function powerOfTen(n: number): bigint {
  let p = 1n;
  for (let i = 0; i < n; i++) p *= 10n;
  return p;
}

/** `value` base units with `decimals` decimals as a decimal text: trailing zeros of the fraction dropped, no point when nothing is left of it. */
function decimalText(value: bigint, decimals: number): string {
  const digits = value.toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

/**
 * The colour palettes behind ./theme.ts, kept free of React Native imports
 * so scripts/check-devmode.mjs can load them under Node's type stripping and
 * compute contrast ratios from the exact values the app uses.
 *
 * CONTRAST (phase 11 item 6 finding D1). WCAG 2.2 success criterion 1.4.3
 * "Contrast (Minimum)" (https://www.w3.org/TR/WCAG22/#contrast-minimum)
 * asks for at least 4.5:1 between text and its background, or 3:1 for
 * large text (at least 18 point, or 14 point bold). Button labels here are
 * 16 px semibold, which is not large text, so 4.5:1 applies. The ratio and
 * relative luminance follow the WCAG 2.2 definitions
 * (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio and
 * #dfn-relative-luminance): (L1 + 0.05) / (L2 + 0.05), with each sRGB
 * channel linearised as c / 12.92 when c <= 0.04045, else
 * ((c + 0.055) / 1.055) ^ 2.4.
 *
 * In dark mode white text on the dark accent (#f0942f) measured about
 * 2.3:1. Darkening the accent enough for white text would also darken the
 * secondary buttons' orange text on the near-black background below 4.5:1,
 * so dark mode keeps the accent and puts dark text on it instead
 * (`onAccent`), and does the same on the danger fill and the orange
 * TESTNET fill.
 *
 * Light mode (phase 12 item 4) keeps white text on its fills and instead
 * darkens the two oranges, keeping their hue and saturation (HSL hue 30°
 * for the accent, 32° for the TESTNET orange) and lowering only lightness,
 * until every use passes 4.5:1. The binding case is orange TEXT on the
 * light background (#f6f7f9), which is slightly darker than white:
 *
 *   pair (light mode)                          before   after
 *   white on accent (primary buttons, chips)   3.11     5.00   (#d97a1a -> #a65d13)
 *   accent text on background (links)         2.90     4.67
 *   accent text on card                        3.11     5.00
 *   white on TESTNET orange (badges)           3.06     5.09   (#e07800 -> #a85a00)
 *   TESTNET orange text on background          2.86     4.75
 *   TESTNET orange text on card                3.06     5.09
 *
 * scripts/check-devmode.mjs recomputes all of these from the values below.
 */
export interface Theme {
  dark: boolean;
  background: string;
  card: string;
  text: string;
  textMuted: string;
  border: string;
  /**
   * The outline of text fields and the track of a switch that is off
   * (pass p20c findings 14 and 18). Unlike `border`, which only separates
   * cards and rows (about 1.2–1.4:1), this marks a control a person has to
   * find, so it keeps WCAG 2.2 success criterion 1.4.11 "Non-text Contrast"
   * (https://www.w3.org/TR/WCAG22/#non-text-contrast): at least 3:1 against
   * both the screen background and a card. scripts/check-devmode.mjs
   * recomputes the ratios (light 3.43 / 3.68, dark 3.92 / 3.49).
   */
  controlBorder: string;
  /** The thumb (knob) of every switch, in both states. */
  switchThumb: string;
  accent: string;
  /** Text and icons drawn ON an accent fill (primary buttons, selected chips). */
  onAccent: string;
  danger: string;
  /** Text drawn on a danger fill (destructive buttons). */
  onDanger: string;
  dangerSurface: string;
  /**
   * Text drawn on dangerSurface (the main-network badge). In the light
   * palette it has the value of `danger`; in the dark palette it is a lighter
   * red than `danger`, because `danger` on the dark danger surface is below
   * 4.5:1 (about 4.32:1) and this one is about 5.14:1.
   */
  onDangerSurface: string;
  warningSurface: string;
  warningBorder: string;
  warningText: string;
  success: string;
  /** The orange fill of TESTNET badges and "test networks only" chips. */
  testnetFill: string;
  /** Text drawn on testnetFill. */
  onTestnetFill: string;
}

/**
 * The TESTNET orange of the dark palette (dark text is drawn on it there).
 * Light mode uses the darker LIGHT_TESTNET_ORANGE so white text and orange
 * text on the light background both pass 4.5:1.
 */
export const TESTNET_ORANGE = '#e07800';

/** Light-mode TESTNET orange: #e07800 with HSL lightness lowered (hue 32°). */
export const LIGHT_TESTNET_ORANGE = '#a85a00';

export const lightTheme: Theme = {
  dark: false,
  background: '#f6f7f9',
  card: '#ffffff',
  text: '#16181d',
  textMuted: '#5c6470',
  border: '#e2e5ea',
  controlBorder: '#7d8693',
  switchThumb: '#ffffff',
  // #d97a1a with HSL lightness lowered from 0.476 to 0.363 (hue 30° kept).
  accent: '#a65d13',
  onAccent: '#ffffff',
  danger: '#c62828',
  onDanger: '#ffffff',
  dangerSurface: '#fdecea',
  onDangerSurface: '#c62828',
  warningSurface: '#fff6e5',
  warningBorder: '#e6b35a',
  warningText: '#7a4a00',
  success: '#2e7d32',
  testnetFill: LIGHT_TESTNET_ORANGE,
  onTestnetFill: '#ffffff',
};

export const darkTheme: Theme = {
  dark: true,
  background: '#101216',
  card: '#1b1e24',
  text: '#eceef2',
  textMuted: '#9aa3b0',
  border: '#2a2e36',
  controlBorder: '#6b7380',
  switchThumb: '#ffffff',
  accent: '#f0942f',
  onAccent: '#101216',
  danger: '#ef5350',
  onDanger: '#101216',
  dangerSurface: '#3a1f1f',
  onDangerSurface: '#f26d6a',
  warningSurface: '#332916',
  warningBorder: '#8a6a2f',
  warningText: '#f0c987',
  success: '#66bb6a',
  testnetFill: TESTNET_ORANGE,
  onTestnetFill: '#101216',
};

function channel(hex: string, offset: number): number {
  const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.2 relative luminance of a #rrggbb colour. */
export function relativeLuminance(hex: string): number {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`Not a #rrggbb colour: ${hex}`);
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** WCAG 2.2 contrast ratio between two #rrggbb colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The dark text used on light fills (the dark theme's background). */
export const TEXT_ON_LIGHT_FILL = '#101216';

/**
 * The text colour for a label drawn on a fixed brand fill (the coin badges
 * on Home: ETH #627eea, BTC #f7931a, DOGE #c2a633, SOL #9945ff): white or
 * TEXT_ON_LIGHT_FILL, whichever contrasts more with the fill. The fills do
 * not change with the theme, so the result holds in both. Pass p20c finding
 * 16: white on Bitcoin's orange was 2.30:1 and on Dogecoin's gold 2.39:1
 * (WCAG 2.2 SC 1.4.3 asks 4.5:1 for 12-px bold text); now 8.16:1 and
 * 7.85:1. scripts/check-devmode.mjs checks every chain's fill.
 */
export function textOnFill(fill: string): string {
  return contrastRatio('#ffffff', fill) >= contrastRatio(TEXT_ON_LIGHT_FILL, fill) ? '#ffffff' : TEXT_ON_LIGHT_FILL;
}

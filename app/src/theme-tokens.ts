/**
 * The shared sizes of the app's look: the type scale, the spacing scale, a
 * few named layout uses of that scale, corner radii and the opacities of a
 * pressable control. Colours are not here; they live in theme-palette.ts.
 *
 * Every value below is one the app's stylesheets already use, and for its
 * role the one they use most, so that a stylesheet can later name a token
 * instead of writing a number without changing what is drawn. Values that are
 * in use but are not tokens (font sizes 17 and 22, gaps of 10 and 14, a
 * radius of 8 or 14, among others) stay written where they are until a later
 * change moves each of them to the nearest token on purpose.
 *
 * This module imports nothing, React Native included, so the offline checks
 * load it under Node's type stripping and compare the exact values, as they
 * do for the palette.
 */

/** The three font weights the stylesheets use for text. */
export const fontWeight = {
  regular: '400',
  semibold: '600',
  bold: '700',
} as const;

/** One step of the type scale: a font size, and the weight the role uses where it sets one. */
export interface TypeStep {
  readonly fontSize: number;
  readonly fontWeight?: (typeof fontWeight)[keyof typeof fontWeight];
}

/**
 * The type scale, largest first. A step without a weight is drawn in the
 * platform's regular weight, as the stylesheets that use that size without a
 * weight are today. Text keeps scaling with the system font size; nothing
 * here caps it.
 */
export const typeScale = {
  display: { fontSize: 32, fontWeight: fontWeight.bold },
  title1: { fontSize: 24, fontWeight: fontWeight.bold },
  title2: { fontSize: 20, fontWeight: fontWeight.bold },
  title3: { fontSize: 18, fontWeight: fontWeight.bold },
  headline: { fontSize: 16, fontWeight: fontWeight.bold },
  bodyStrong: { fontSize: 16, fontWeight: fontWeight.semibold },
  body: { fontSize: 15 },
  callout: { fontSize: 14 },
  footnote: { fontSize: 13 },
  caption: { fontSize: 12 },
  tag: { fontSize: 11, fontWeight: fontWeight.bold },
} as const satisfies Record<string, TypeStep>;

/**
 * The line height the stylesheets pair with a size of the type scale where
 * they set one. It is kept apart from the scale because most uses of these
 * sizes set no line height at all, and adding one would change how they are
 * drawn.
 */
export const lineHeight = {
  body: 21,
  callout: 20,
  footnote: 19,
  caption: 17,
} as const;

/** The spacing scale in density-independent pixels, for gaps, padding and margins. */
export const space = {
  hair: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

/** Named uses of the spacing scale. */
export const layout = {
  /** The side padding of a form screen's scrolling content. */
  gutterForm: space.xl,
  /** The side padding of a list screen's scrolling content. */
  gutterList: space.lg,
  /** The gap between the blocks inside a card. */
  cardGap: space.sm,
  /** The padding under a label-and-value row, above its divider. */
  rowPaddingBottom: space.sm,
  /** The padding below the last element of a scrolling screen. */
  bottomInset: 48,
} as const;

/** Corner radii. */
export const radius = {
  sm: 6,
  md: 10,
  lg: 12,
  xl: 18,
  round: 999,
} as const;

/** The opacity of a pressable control while it is pressed, and while it is disabled. */
export const opacity = {
  pressed: 0.8,
  disabled: 0.4,
} as const;

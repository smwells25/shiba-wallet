import type { ViewStyle } from 'react-native';
import type { Theme } from '../theme';

/** The style of a screen's outermost view: it fills the screen with the theme's background. */
export function screenStyle(theme: Theme): ViewStyle {
  return { flex: 1, backgroundColor: theme.background };
}

/**
 * The layout of a screen's content: the padding around it, the space between
 * the blocks it stacks, and how they are placed. Each property is named after
 * the style property it sets, and each screen passes its own values, so a
 * screen draws exactly the numbers it passes. Nothing here has a value of its
 * own: a property that is left out is not set.
 */
export interface ScreenLayout {
  /** The padding on every side of the content. */
  readonly padding?: number;
  /** The padding above the first block, where it differs from `padding`. */
  readonly paddingTop?: number;
  /** The padding below the last block, where it differs from `padding`. */
  readonly paddingBottom?: number;
  /** The space between the blocks. */
  readonly gap?: number;
  /** 'center' centres the blocks across the width. */
  readonly alignItems?: 'center';
  /** 1 lets the content grow to fill the screen when it is shorter than the screen. */
  readonly flexGrow?: number;
}

/**
 * The style of a screen's content container (a ScrollView's or a FlatList's
 * `contentContainerStyle`, or a view laid out like one) for a layout: the
 * properties the layout sets, with the values it gives, and nothing else.
 */
export function screenContentStyle(layout: ScreenLayout): ViewStyle {
  const style: ViewStyle = {};
  if (layout.padding !== undefined) style.padding = layout.padding;
  if (layout.paddingTop !== undefined) style.paddingTop = layout.paddingTop;
  if (layout.paddingBottom !== undefined) style.paddingBottom = layout.paddingBottom;
  if (layout.gap !== undefined) style.gap = layout.gap;
  if (layout.alignItems !== undefined) style.alignItems = layout.alignItems;
  if (layout.flexGrow !== undefined) style.flexGrow = layout.flexGrow;
  return style;
}

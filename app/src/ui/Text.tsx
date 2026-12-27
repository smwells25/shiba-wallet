import { Text as NativeText, type TextProps as NativeTextProps } from 'react-native';
import { typeScale } from '../theme-tokens';

/** One step of the type scale (src/theme-tokens.ts), by name. */
export type TextVariant = keyof typeof typeScale;

export type TextProps = NativeTextProps & {
  /** The step of the type scale the text is drawn at: its font size, and its weight where the step sets one. */
  variant: TextVariant;
};

/**
 * React Native's Text drawn at one step of the type scale.
 *
 * It renders exactly one native Text, with every prop it is given passed on
 * unchanged (style, the accessibility props, numberOfLines, selectable,
 * onPress and the rest), so a screen reader meets the same element as with
 * React Native's Text. The step's size and weight come first in the style and
 * the caller's style after them, so a style the caller gives wins over the
 * step. It adds nothing else: no colour (screens pass the theme's colour as
 * they do today), no line height, no role.
 */
export function Text({ variant, style, ...rest }: TextProps) {
  return <NativeText {...rest} style={[typeScale[variant], style]} />;
}

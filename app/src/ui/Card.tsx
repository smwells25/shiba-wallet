import { View, type ViewProps } from 'react-native';
import { cardStyle, type CardLayout } from './card-style';

export type CardProps = ViewProps & {
  /** The card's corner radius, padding and gap (src/ui/card-style.ts). */
  layout: CardLayout;
};

/**
 * A card: React Native's View with a one-point border and the radius, padding
 * and gap of `layout`.
 *
 * It renders exactly one View, with every prop it is given passed on
 * unchanged (onLayout, the accessibility props, the test id and the rest).
 * The screen's own `style` (the card's background and border colour, and
 * anything else it sets) comes after the card's style, so it wins. It adds
 * nothing else: no colour of its own.
 */
export function Card({ layout, style, ...view }: CardProps) {
  const card = cardStyle(layout);
  return <View {...view} style={style === undefined ? card : [card, style]} />;
}

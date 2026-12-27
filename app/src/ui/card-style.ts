import type { ViewStyle } from 'react-native';

/**
 * The shape of a card: its corner radius, the padding inside it and the space
 * between the blocks it stacks. Each property is named after the style
 * property it sets, and each screen passes its own values, so a card is drawn
 * with exactly the numbers its screen passes.
 */
export interface CardLayout {
  readonly borderRadius: number;
  readonly padding: number;
  readonly gap: number;
}

/**
 * The style of a card for a layout: a border one point wide, which every card
 * of the app has, and the layout's radius, padding and gap. Colours are not
 * here: a screen gives the card's background and border colour itself (in the
 * Card's `style`), as it did before, and a style given after this one wins,
 * so a screen can still draw a wider border for a chosen card.
 */
export function cardStyle(layout: CardLayout): ViewStyle {
  return { borderWidth: 1, borderRadius: layout.borderRadius, padding: layout.padding, gap: layout.gap };
}

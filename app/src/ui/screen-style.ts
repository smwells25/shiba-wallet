import type { ViewStyle } from 'react-native';
import type { Theme } from '../theme';

/** The style of a screen's outermost view: it fills the screen with the theme's background. */
export function screenStyle(theme: Theme): ViewStyle {
  return { flex: 1, backgroundColor: theme.background };
}

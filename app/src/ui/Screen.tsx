import type { ComponentPropsWithRef } from 'react';
import { ScrollView } from '../components/ScrollView';
import { screenContentStyle, type ScreenLayout } from './screen-style';

export type ScreenProps = ComponentPropsWithRef<typeof ScrollView> & {
  /** The padding, gap and placement of the screen's content (src/ui/screen-style.ts). */
  layout: ScreenLayout;
};

/**
 * A screen's scrolling content: the app's ScrollView (src/components/ScrollView.tsx),
 * whose content container is laid out by `layout`.
 *
 * It renders exactly one ScrollView, with every prop it is given passed on
 * unchanged (style, the keyboard and refresh props, ref, the accessibility
 * props, the handlers and the rest), so a screen gets the same scroll view
 * as when it rendered the ScrollView itself. A `contentContainerStyle` the
 * screen gives as well comes after the layout's style, so it wins. It adds
 * nothing else: no background, no colour, no default padding or gap.
 */
export function Screen({ layout, contentContainerStyle, ...scroll }: ScreenProps) {
  const content = screenContentStyle(layout);
  return <ScrollView {...scroll} contentContainerStyle={contentContainerStyle === undefined ? content : [content, contentContainerStyle]} />;
}

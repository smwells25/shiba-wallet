import { Text, View, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';
import type { Theme } from '../theme';

/**
 * The look of a label-and-value row: the styles of its parts. The shared
 * looks are in src/ui/detail-row-looks.ts; a screen whose rows look like no
 * other passes a look made of its own stylesheet's entries.
 */
export interface DetailRowLook {
  /** The row's own style: its padding, its gap and, for a divided row, the divider's width. */
  readonly row: StyleProp<ViewStyle>;
  /** True when the row has a divider under it; the divider takes the theme's border colour. */
  readonly divided: boolean;
  readonly label: StyleProp<TextStyle>;
  readonly value: StyleProp<TextStyle>;
  /** The value's whole style when it is drawn in the monospaced font (an address, a hash). */
  readonly monoValue: StyleProp<TextStyle>;
  /** The line under the value (a fiat value, a note). */
  readonly sub: StyleProp<TextStyle>;
}

/** What a screen reader is told about one part of the row: React Native's accessibility props, given to that part as they are. */
export type DetailRowSpoken = Pick<ViewProps, 'accessible' | 'accessibilityLabel' | 'importantForAccessibility' | 'accessibilityElementsHidden'>;

export type DetailRowProps = {
  look: DetailRowLook;
  theme: Theme;
  /** The label, shown as given (a screen translates it first where it should be). */
  label: string;
  /** The value, shown as given and selectable. */
  value: string;
  /** A line under the value, shown as given; nothing is drawn when it is empty or null. */
  sub?: string | null;
  /** Draws the value with the look's monoValue style instead of its value style. */
  mono?: boolean;
  /** Given to the row's View: a row read as one sentence is `accessible` with its own label. */
  rowSpoken?: DetailRowSpoken;
  labelSpoken?: DetailRowSpoken;
  valueSpoken?: DetailRowSpoken;
  subSpoken?: DetailRowSpoken;
  /** Makes the sub line selectable too. */
  subSelectable?: boolean;
};

/**
 * A label-and-value row: a View holding the label, the value (selectable) and
 * an optional line under it, drawn with the look's styles and the theme's
 * colours (the label and the sub line muted, the value in the text colour,
 * the divider in the border colour).
 *
 * It only draws. Which strings are translated, what a screen reader hears for
 * each part, and whether the sub line can be selected are the screen's
 * choices, passed in as they are: the piece adds no accessibility prop, no
 * translation and no text of its own.
 */
export function DetailRow({
  look,
  theme,
  label,
  value,
  sub = null,
  mono = false,
  rowSpoken,
  labelSpoken,
  valueSpoken,
  subSpoken,
  subSelectable = false,
}: DetailRowProps) {
  return (
    <View {...rowSpoken} style={look.divided ? [look.row, { borderColor: theme.border }] : look.row}>
      <Text {...labelSpoken} style={[look.label, { color: theme.textMuted }]}>
        {label}
      </Text>
      <Text selectable {...valueSpoken} style={[mono ? look.monoValue : look.value, { color: theme.text }]}>
        {value}
      </Text>
      {sub ? (
        <Text {...(subSelectable ? { selectable: true } : {})} {...subSpoken} style={[look.sub, { color: theme.textMuted }]}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

import type { ReactNode, Ref } from 'react';
import { Text, TextInput, type StyleProp, type TextInputProps, type TextStyle } from 'react-native';
import type { Theme } from '../theme';
import type { FieldA11y, FieldLabel } from './field-labels';

/**
 * The look of a text field: the styles of its label and of its input, and the
 * theme colour the input is filled with. A look shared by several screens is
 * exported beside the stylesheet it is made of (src/ui/text-field-looks.ts for
 * the confirm screens, the recovery looks in src/components/RecoveryViews.tsx);
 * a screen whose fields look like no other's declares a look made of its own
 * stylesheet's entries.
 */
export interface TextFieldLook {
  /** The label's style; the label is drawn in the theme's muted text colour. */
  readonly label: StyleProp<TextStyle>;
  /** The input's style: its border width, radius, padding, size and, for a paste box, its height. */
  readonly input: StyleProp<TextStyle>;
  /** The theme colour the input is filled with, or null for none (what is behind it shows through). */
  readonly fill: 'card' | 'background' | null;
}

/**
 * The props of a text field. Every prop of React Native's TextInput may be
 * given, except its style (the look's) and its spoken name (the field's), and
 * each is passed to the input as it is.
 */
/**
 * A text field's input, as a ref names it (an alias: the source scans read
 * `<TextInput` as a field, also in a type argument).
 */
export type FieldInput = TextInput;

export type TextFieldProps = Omit<TextInputProps, 'style' | 'children' | keyof FieldA11y> & {
  look: TextFieldLook;
  theme: Theme;
  /** The field's label from useFieldLabels: its nativeID goes to the label, its spoken name to the input. */
  field: FieldLabel;
  /** What the label shows, as the screen writes it (the field's text, a <T> element, a sentence). */
  children: ReactNode;
  /** The input's ref (a screen focuses the field with it), passed to the input like every other prop. */
  ref?: Ref<FieldInput>;
};

/**
 * A text field: its label, then the input, side by side in the screen's own
 * layout (they are drawn as a fragment, with no view of their own, so the gap
 * of the view around them stands between them as before).
 *
 * The label spreads `field.label` (the nativeID the input is labelled by) and
 * shows `children` in the theme's muted text colour. The input spreads
 * `field.input` (its spoken name, the label it is labelled by, its hint), then
 * every other prop the screen gives, and takes the look's input style with the
 * theme's text colour, the control border colour and the look's fill.
 *
 * It only draws. It holds no state and adds no prop the screen does not give:
 * the value, the handler, the validation, the keyboard, autofill, spelling and
 * clipboard settings stay with the screen and reach the input unchanged. It
 * reads nothing that is typed.
 */
export function TextField({ look, theme, field, children, ...input }: TextFieldProps) {
  return (
    <>
      <Text {...field.label} style={[look.label, { color: theme.textMuted }]}>
        {children}
      </Text>
      <TextInput
        {...field.input}
        {...input}
        style={[
          look.input,
          look.fill === null
            ? { color: theme.text, borderColor: theme.controlBorder }
            : { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme[look.fill] },
        ]}
      />
    </>
  );
}

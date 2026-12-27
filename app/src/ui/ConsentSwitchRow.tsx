import { Switch, Text, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { t, type StringId } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import type { Theme } from '../theme';
import { switchColors } from './switch-colors';

/**
 * The look of a consent switch row: the row's own style and the sentence's.
 * The shared look is in src/ui/consent-switch-looks.ts; a screen whose row
 * looks like no other passes a look made of its own stylesheet's entries.
 */
export interface ConsentSwitchRowLook {
  readonly row: StyleProp<ViewStyle>;
  readonly text: StyleProp<TextStyle>;
}

/** What a screen reader is told about the sentence beside the switch: React Native's props, given to it as they are. */
export type ConsentSentenceSpoken = Pick<TextProps, 'importantForAccessibility' | 'accessibilityElementsHidden'>;

export type ConsentSwitchRowProps = {
  look: ConsentSwitchRowLook;
  theme: Theme;
  /** The consent's state, held by the screen. */
  value: boolean;
  /** Called with the new state when the switch is flipped; the screen decides what follows. */
  onValueChange: (value: boolean) => void;
  /** The switch's spoken name, as the screen gives it (already in the active language). */
  accessibilityLabel: string;
  /** The string-table entry of the sentence drawn beside the switch. */
  textKey: StringId;
  /** Given to the sentence as it is (a screen that hides it from screen readers). */
  textSpoken?: ConsentSentenceSpoken;
};

/**
 * A row in which the user consents to go on although the wallet advises
 * against it: a switch, in the app's switch colours, and the sentence that
 * says what the consent is, in the text colour.
 *
 * It only draws. The consent's state, when the row is shown, what the switch
 * holds back and when the state is reset stay with the screen; the piece adds
 * no state, no condition and no text but the sentence of `textKey`, which it
 * renders with t() and calls useI18n() for, so that a change of language
 * draws it again at once.
 */
export function ConsentSwitchRow({ look, theme, value, onValueChange, accessibilityLabel, textKey, textSpoken }: ConsentSwitchRowProps) {
  useI18n();
  return (
    <View style={look.row}>
      <Switch {...switchColors(theme)} accessibilityLabel={accessibilityLabel} value={value} onValueChange={onValueChange} />
      <Text {...textSpoken} style={[look.text, { color: theme.text }]}>
        {t(textKey)}
      </Text>
    </View>
  );
}

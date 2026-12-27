import type { SwitchProps } from 'react-native';
import type { Theme } from '../theme';

/**
 * The colours of every Switch in the app (pass p20c finding 14: in dark
 * mode a switch that was off showed only its white thumb, because the
 * platform's default off track nearly matches the dark background). The
 * off track uses the palette's controlBorder (at least 3:1 against the
 * background and a card), the on track the accent. Props from RN 0.86.3
 * Libraries/Components/Switch/Switch.d.ts: thumbColor (:55), trackColor
 * {false, true} (:62–67) and ios_backgroundColor (:103, the colour shown
 * behind an iOS switch that is off). scripts/check-devmode.mjs fails on any
 * <Switch in app/src that does not spread this.
 */
export function switchColors(
  theme: Theme,
): Required<Pick<SwitchProps, 'trackColor' | 'thumbColor' | 'ios_backgroundColor'>> {
  return {
    trackColor: { false: theme.controlBorder, true: theme.accent },
    thumbColor: theme.switchThumb,
    ios_backgroundColor: theme.controlBorder,
  };
}

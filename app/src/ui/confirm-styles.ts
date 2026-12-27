import { Platform, StyleSheet } from 'react-native';
import { layout, space, typeScale } from '../theme-tokens';
import type { ScreenLayout } from './screen-style';

/**
 * The stylesheet of the confirm and form screens of Staking, Lend, Bridge
 * and the wallet handle (their labels, inputs, choice rows, hints, step and
 * success titles, boxes and toggle rows), and the layout of their content. It was the Staking
 * screen's own stylesheet and the other screens borrowed it; it lives here so
 * that it is visibly shared, and a change to it is a change to all of them.
 *
 * Its font sizes are steps of the type scale (src/theme-tokens.ts). A weight
 * is taken from the step too where the step's weight is the one the style
 * uses; where it differs, the style's own weight is written here.
 */

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * The layout of these screens' content: their Screen's, and the views inside
 * a screen that are laid out like it (src/ui/screen-style.ts).
 */
export const confirmContent: ScreenLayout = { padding: space.lg, gap: 14, paddingBottom: layout.bottomInset };

export const confirmStyles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  label: { fontSize: typeScale.footnote.fontSize, fontWeight: '600', marginTop: 4 },
  input: { borderRadius: 10, borderWidth: 1, paddingVertical: 12, paddingHorizontal: 14, fontSize: typeScale.body.fontSize },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choiceButton: { paddingHorizontal: 16 },
  fieldError: { fontSize: typeScale.footnote.fontSize, lineHeight: 18 },
  notice: { fontSize: typeScale.footnote.fontSize, lineHeight: 19, fontWeight: '600' },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  stepTitle: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },
  simulationOk: { fontSize: typeScale.callout.fontSize, fontWeight: '600' },
  successTitle: { fontSize: typeScale.title1.fontSize, fontWeight: typeScale.title1.fontWeight, textAlign: 'center', marginTop: 8 },
  box: { borderRadius: 12, borderWidth: 1, padding: 14 },
  monoText: { fontFamily: mono, fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toggleLabel: { fontSize: typeScale.callout.fontSize, flex: 1 },
});

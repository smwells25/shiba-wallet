import { Platform, StyleSheet } from 'react-native';

/**
 * The stylesheet of the confirm and form screens of Staking, Lend, Bridge
 * and the wallet handle: their content padding, labels, inputs, choice rows,
 * hints, step and success titles, boxes and toggle rows. It was the Staking
 * screen's own stylesheet and the other screens borrowed it; it lives here so
 * that it is visibly shared, and a change to it is a change to all of them.
 */

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

export const confirmStyles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 48 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  label: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  input: { borderRadius: 10, borderWidth: 1, paddingVertical: 12, paddingHorizontal: 14, fontSize: 15 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choiceButton: { paddingHorizontal: 16 },
  fieldError: { fontSize: 13, lineHeight: 18 },
  notice: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 19 },
  stepTitle: { fontSize: 17, fontWeight: '700' },
  simulationOk: { fontSize: 14, fontWeight: '600' },
  successTitle: { fontSize: 26, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  box: { borderRadius: 12, borderWidth: 1, padding: 14 },
  monoText: { fontFamily: mono, fontSize: 13, lineHeight: 19 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toggleLabel: { fontSize: 14, flex: 1 },
});

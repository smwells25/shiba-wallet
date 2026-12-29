// The styles of the connected-app approval sheet (WcApprovalSheet.tsx and the
// files of this folder), shared by the frame, the request bodies and the sent
// view.

import { Platform, StyleSheet } from 'react-native';
import { typeScale } from '../../theme-tokens';

export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** The footer's top padding, and its bottom padding above the bottom safe-area inset. */
export const FOOTER_PADDING = 16;

export const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  card: {
    maxHeight: '88%',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderWidth: 1,
  },
  content: {
    padding: 24,
    gap: 14,
  },
  // The approval sheet's footer (ApprovalFrame): it keeps its own height and
  // the scroll view above it gives way. Its bottom padding is set where it is
  // drawn (FOOTER_PADDING plus the bottom safe-area inset).
  footer: {
    flexShrink: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 24,
    paddingTop: FOOTER_PADDING,
    gap: 14,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 12,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  modalTitle: {
    fontSize: typeScale.title2.fontSize,
    fontWeight: typeScale.title2.fontWeight,
  },
  summaryTitle: {
    fontSize: typeScale.headline.fontSize,
    fontWeight: typeScale.headline.fontWeight,
  },
  fieldRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 8,
    gap: 3,
  },
  fieldLabel: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  fieldValue: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  box: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  monoText: {
    fontFamily: mono,
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  simulationOk: {
    fontSize: typeScale.callout.fontSize,
    fontWeight: '600',
  },
});

import { StyleSheet } from 'react-native';
import { typeScale } from '../../theme-tokens';

/** The one stylesheet of the Settings screen and its sections. */
export const styles = StyleSheet.create({
  content: {
    padding: 24,
    gap: 28,
  },
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: typeScale.title3.fontWeight,
  },
  subTitle: {
    fontSize: typeScale.headline.fontSize,
    fontWeight: typeScale.headline.fontWeight,
  },
  revealBlock: {
    gap: 14,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  about: {
    fontSize: typeScale.caption.fontSize,
    textAlign: 'center',
  },
  endpointRow: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  endpointHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  endpointLabel: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  endpointTag: {
    fontSize: typeScale.caption.fontSize,
    flexShrink: 1,
    marginLeft: 8,
    textAlign: 'right',
  },
  endpointEditor: {
    gap: 10,
  },
  endpointUrl: {
    fontSize: typeScale.footnote.fontSize,
    fontVariant: ['tabular-nums'],
  },
  endpointNote: {
    fontSize: typeScale.caption.fontSize,
    lineHeight: 17,
  },
  endpointInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: typeScale.body.fontSize,
  },
  endpointButtons: {
    flexDirection: 'row',
    gap: 10,
  },
  endpointButton: {
    flex: 1,
  },
  // Choice chips whose labels are several words ("Ethereum Sepolia"): they
  // flow onto more rows instead of squeezing four into one row, where each
  // was too narrow for a single word and the text broke mid-word. With the
  // minimum width, two chips share a row when the row is at least 290
  // points wide, otherwise each takes a row of its own; the width left for
  // the label (140 minus the button's padding and border, about 97 points)
  // is meant to hold the longest single word of these labels at the
  // button's 16-point font, so a label breaks only between words. That was
  // reasoned from the styles, not measured on a device.
  choiceChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  choiceChip: {
    flexGrow: 1,
    flexBasis: '40%',
    minWidth: 140,
    // Pass p20c finding 20: a chip whose label wraps to two lines made its
    // row taller and the neighbour (stretched to the row) kept its label at
    // the top. Every chip now has one minimum height and centres its label
    // vertically, so chips in one row line up whatever their label length
    // (the label itself is centred horizontally in components.tsx).
    minHeight: 56,
    justifyContent: 'center',
  },
  aaField: {
    gap: 8,
  },
  aaFieldLabel: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  aaStatus: {
    fontSize: typeScale.footnote.fontSize,
  },
  aaVerified: {
    fontSize: typeScale.caption.fontSize,
    lineHeight: 17,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleLabel: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  readinessTitle: {
    flexShrink: 1,
  },
  readinessChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 10,
    marginLeft: 8,
  },
  readinessChipText: {
    fontSize: typeScale.caption.fontSize,
    fontWeight: '700',
  },
});

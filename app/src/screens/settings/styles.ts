import { StyleSheet } from 'react-native';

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
    fontSize: 18,
    fontWeight: '700',
  },
  subTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  revealBlock: {
    gap: 14,
  },
  hint: {
    fontSize: 13,
    lineHeight: 19,
  },
  about: {
    fontSize: 12,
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
    fontSize: 15,
    fontWeight: '600',
  },
  endpointTag: {
    fontSize: 12,
    flexShrink: 1,
    marginLeft: 8,
    textAlign: 'right',
  },
  endpointEditor: {
    gap: 10,
  },
  endpointUrl: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  endpointNote: {
    fontSize: 12,
    lineHeight: 17,
  },
  endpointInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 14,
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
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  aaStatus: {
    fontSize: 13,
  },
  aaVerified: {
    fontSize: 12,
    lineHeight: 17,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleLabel: {
    fontSize: 15,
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
    fontSize: 12,
    fontWeight: '700',
  },
});

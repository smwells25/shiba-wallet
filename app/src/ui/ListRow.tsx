import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typeScale } from '../theme-tokens';

/**
 * One row of a list that opens another screen: a title, an optional one-line
 * value under it (the state of what the row opens), and a chevron. The row is
 * at least 48 dp high, Android's minimum touch target.
 *
 * It only draws. The title and the value are shown as given (the screen
 * translates them first); a screen reader hears the row as one button whose
 * label is the title, then the value, and the chevron is hidden from it. A
 * row marked `danger` draws its title in the theme's danger colour.
 */
export function ListRow({
  title,
  value = null,
  onPress,
  danger = false,
}: {
  title: string;
  value?: string | null;
  onPress: () => void;
  danger?: boolean;
}) {
  const theme = useTheme();
  const shown = value !== null && value !== '' ? value : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shown === null ? title : `${title}, ${shown}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: theme.card, borderColor: theme.border, opacity: pressed ? 0.75 : 1 },
      ]}
    >
      <View style={styles.texts}>
        <Text style={[styles.label, { color: danger ? theme.danger : theme.text }]}>{title}</Text>
        {shown !== null ? (
          <Text numberOfLines={1} style={[styles.value, { color: theme.textMuted }]}>
            {shown}
          </Text>
        ) : null}
      </View>
      <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.chevron, { color: theme.textMuted }]}>
        ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  texts: {
    flex: 1,
    gap: 2,
  },
  // The row's own label: not a heading (the row is one button), so not named as a title style.
  label: {
    fontSize: typeScale.bodyStrong.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
  },
  value: {
    fontSize: typeScale.footnote.fontSize,
  },
  chevron: {
    fontSize: typeScale.title2.fontSize,
  },
});

import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
import {
  SPENDING_HONESTY_SENTENCE,
  SPENDING_SECTION_TITLE,
  SPENDING_SETTINGS_HINT,
} from '../../wallet/spending-policy';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Spending limits: the link to their screen.
 */
export function SpendingLimitsSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>{SPENDING_SECTION_TITLE}</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_SETTINGS_HINT)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_HONESTY_SENTENCE)}</Text>
        <Button
          title="Spending limits"
          variant="secondary"
          onPress={() => navigation.navigate('SpendingLimits')}
        />
      </View>
  );
}

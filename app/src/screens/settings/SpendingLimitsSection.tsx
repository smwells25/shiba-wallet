import { Text, View } from 'react-native';
import { Button } from '../../components';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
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
  const { t } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('settings.section.spending')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.spending.hint')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.spending.honesty')}</Text>
        <Button
          title="Spending limits"
          variant="secondary"
          onPress={() => navigation.navigate('SpendingLimits')}
        />
      </View>
  );
}

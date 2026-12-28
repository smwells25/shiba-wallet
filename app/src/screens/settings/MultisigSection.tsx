import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Multi-signature accounts: the link to their screen.
 */
export function MultisigSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Multi-signature accounts</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.multisig.blurb')}</Text>
        <Button title="Multi-signature accounts" variant="secondary" onPress={() => navigation.navigate('Multisig')} />
      </View>
  );
}

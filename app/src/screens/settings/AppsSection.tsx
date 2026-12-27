import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Apps (in-app browser): the link to Apps.
 */
export function AppsSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Apps (in-app browser)</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>A short, fixed list of apps that open inside the wallet, on test networks only. They connect through the same
          approval sheet as WalletConnect. Their connections are listed on the Connected apps screen (open it with the
          &quot;Connected apps&quot; button in the WalletConnect section above, or with &quot;Manage connections&quot; in
          Apps), and a site that is open can be disconnected from the Connection button on its browser bar.</T>
        </Text>
        <Button title="Open Apps" variant="secondary" onPress={() => navigation.navigate('Apps')} />
      </View>
  );
}

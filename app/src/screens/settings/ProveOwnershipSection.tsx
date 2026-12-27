import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Prove address ownership: the link to its screen.
 */
export function ProveOwnershipSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Prove address ownership</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Sign a challenge you were given (or your own statement) with this account or its smart
          account, and share a proof anyone can check. Website logins are not signed here — they go
          through WalletConnect.</T>
        </Text>
        <Button
          title="Prove ownership"
          variant="secondary"
          onPress={() => navigation.navigate('ProveOwnership')}
        />
      </View>
  );
}

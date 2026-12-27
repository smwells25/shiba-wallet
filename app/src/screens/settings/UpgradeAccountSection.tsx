import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Upgrade this account (EIP-7702): the link to its screen.
 */
export function UpgradeAccountSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          <T>Upgrade this account (EIP-7702)</T>
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Turns the active account into a Kernel v3.3 smart account at the same
          address, on the active network, and shows its current status. You can
          undo it at any time. The wallet only ever delegates to the pinned
          Kernel v3.3 contract and never signs an account delegation for a dApp.</T>
        </Text>
        <Button
          title="Upgrade this account"
          variant="secondary"
          onPress={() => navigation.navigate('UpgradeAccount')}
        />
      </View>
  );
}

import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Smart account → Sessions: the link to the Sessions screen.
 */
export function SessionKeysSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Sessions</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Let a separate key on this device (or a dApp, over WalletConnect) make only the calls you
          list, until a deadline you choose. Your Kernel account enforces the limits on-chain, and you
          can revoke a session at any time. Needs a deployed Kernel v3.3 smart account or an upgraded
          account. Sessions and their keys are not part of the recovery phrase: they do not survive a
          wipe or a restore, so revoke them before wiping.</T>
        </Text>
        <Button
          title="Sessions"
          variant="secondary"
          onPress={() => navigation.navigate('Sessions')}
        />
      </View>
  );
}

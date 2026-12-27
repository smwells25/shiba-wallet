import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Guardians (social recovery): the links to the guardian screens.
 */
export function GuardiansSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Guardians (social recovery)</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Let people you choose replace the key of your deployed Kernel smart account if you lose your
          recovery phrase. This is a trade-off, not a safety guarantee: enough guardians together could
          also take the account, and guardians can sign messages as the account from the moment they are
          installed (with no delay and no veto). Not available for an account upgraded with EIP-7702. The
          guardian modules have no published audit of their deployed versions.</T>
        </Text>
        <Button
          title="Guardians for this account"
          variant="secondary"
          onPress={() => navigation.navigate('Guardians')}
        />
        <Button
          title="Inheritance (demonstration)"
          variant="secondary"
          onPress={() => navigation.navigate('Inheritance')}
        />
        <Button
          title="Recover an account with guardians"
          variant="secondary"
          onPress={() => navigation.navigate('RecoverAccount')}
        />
        <Button
          title="Approve a recovery (as a guardian)"
          variant="secondary"
          onPress={() => navigation.navigate('ApproveRecovery')}
        />
      </View>
  );
}

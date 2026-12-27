import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Token approvals: the link to their screen.
 */
export function TokenApprovalsSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Token approvals</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>See which contracts may move your tracked tokens and NFT collections
          without asking you again, and revoke them. Revoking is an ordinary
          transaction with a normal network fee.</T>
        </Text>
        <Button
          title="Token approvals"
          variant="secondary"
          onPress={() => navigation.navigate('Approvals')}
        />
      </View>
  );
}

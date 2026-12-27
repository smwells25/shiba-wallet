import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Contacts: the link to Contacts.
 */
export function ContactsSection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Contacts</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Named addresses for each chain, picked from the Send screen. A name
          is shown only for an exact address match, always with the full
          address; look-alike addresses get a warning instead.</T>
        </Text>
        <Button
          title="Manage contacts"
          variant="secondary"
          onPress={() => navigation.navigate('Contacts')}
        />
      </View>
  );
}

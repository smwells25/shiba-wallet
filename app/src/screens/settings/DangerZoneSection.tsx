import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useTheme } from '../../theme';
import { styles } from './styles';

/**
 * Settings → Danger zone: "Wipe wallet from this device". The wipe and its
 * confirmations, device check included, are the screen's steps (`onWipe`),
 * because the wipe also hides a recovery phrase the Backup section shows.
 */
export function DangerZoneSection({
  onWipe,
}: {
  onWipe: () => void;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Danger zone</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Wiping removes the recovery phrase from this device&apos;s secure
          storage. Your written backup remains the only way to restore the
          wallet.</T>
        </Text>
        <Button title="Wipe wallet from this device" variant="destructive" onPress={onWipe} />
      </View>
  );
}

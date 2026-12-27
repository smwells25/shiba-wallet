import { Text, View } from 'react-native';
import { Button, WarningBox } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
import { passkeyGateNow } from '../../wallet/passkey-native';
import {
  PASSKEY_AUDIT_NOTE,
  PASSKEY_EXPLANATION,
  PASSKEY_SELF_CALL_RISK,
} from '../../wallet/passkeys';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Passkey (device biometrics signer): the link to its screen.
 */
export function PasskeySection({
  navigation,
}: {
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Passkey (device biometrics signer)</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(PASSKEY_EXPLANATION)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(PASSKEY_SELF_CALL_RISK)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Needs a deployed Kernel v3.3 smart account (not an EIP-7702 upgrade).</T> {localize(PASSKEY_AUDIT_NOTE)}
        </Text>
        {(() => {
          const gate = passkeyGateNow();
          return gate.ok ? null : <WarningBox>{gate.reason}</WarningBox>;
        })()}
        <Button title="Passkey for this account" variant="secondary" onPress={() => navigation.navigate('Passkey')} />
      </View>
  );
}

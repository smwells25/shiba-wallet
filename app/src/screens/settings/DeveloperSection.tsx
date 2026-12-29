import { Switch, Text, View } from 'react-native';
import { switchColors } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { type EvmChainProfile } from '../../config/evm-chain';
import { useTheme } from '../../theme';
import {
  minimumFeeRehearsalOffered,
  setMinimumFeeRehearsal,
} from '../../wallet/send';
import { PinCostMeasurement } from '../../components/PinCostMeasurement';
import { pinCostMeasurementOffered } from '../../wallet/pin-cost';
import { styles } from './styles';

/**
 * Settings → Developer: the test-network tools (the minimum-fee rehearsal and
 * the PIN hashing measurement) and the navigation bar's last style attempt.
 * The network choice and the networks you added are on the Networks
 * sub-screen (NetworkChoiceSection).
 */
export function DeveloperSection({
  evmChain,
  minimumFeeArmed,
  navigationBarLine,
}: {
  evmChain: EvmChainProfile;
  minimumFeeArmed: boolean;
  navigationBarLine: string | null;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Developer</T></Text>
        {/* Test networks only (readiness isTestNetwork): never rendered on
            mainnet or on a network the user added as a main network. */}
        {minimumFeeRehearsalOffered(evmChain.caip2) ? (
          <>
            <View style={styles.toggleRow}>
              <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
                {t('settings.dev.minFee.switch')}
              </Text>
              <Switch {...switchColors(theme)}
                accessibilityLabel={t('settings.dev.minFee.switch')}
                accessibilityRole="switch"
                accessibilityState={{ checked: minimumFeeArmed }}
                value={minimumFeeArmed}
                onValueChange={(v) => void setMinimumFeeRehearsal(evmChain.caip2, v)}
              />
            </View>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.dev.minFee.hint')}</Text>
          </>
        ) : null}
        {/* The PIN hashing cost (pass p21f): test networks only, like the
            rehearsal above; it never touches a PIN or the PIN record. */}
        {pinCostMeasurementOffered(evmChain.caip2) ? <PinCostMeasurement /> : null}
        {/* The navigation bar's last style attempt (pass p23-build finding 3):
            the outcome is read here instead of inferred from a silent log.
            Nothing is shown off Android. */}
        {navigationBarLine !== null ? (
          <Text style={[styles.hint, { color: theme.text }]}>{navigationBarLine}</Text>
        ) : null}
      </View>
  );
}

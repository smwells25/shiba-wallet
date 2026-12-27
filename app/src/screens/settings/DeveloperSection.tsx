import { Switch, Text, View } from 'react-native';
import { Button, WarningBox, switchColors } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import {
  EVM_TEST_PROFILES,
  l1CostInGasNote,
  type EvmChainProfile,
  type EvmNetworkChoice,
  type TestNetworkId,
} from '../../config/evm-chain';
import { customNetworkNoteText, developerTestNetworkHint } from '../../wallet/custom-networks';
import { readinessRefusal } from '../../config/readiness';
import { useTheme } from '../../theme';
import { bitcoinSignetText } from '../../wallet/bitcoin-signet';
import {
  MINIMUM_FEE_REHEARSAL_HINT,
  MINIMUM_FEE_REHEARSAL_SWITCH_LABEL,
  minimumFeeRehearsalOffered,
  setMinimumFeeRehearsal,
} from '../../wallet/send';
import { PinCostMeasurement } from '../../components/PinCostMeasurement';
import { pinCostMeasurementOffered } from '../../wallet/pin-cost';
import { CustomNetworksSection } from './CustomNetworksSection';
import { styles } from './styles';

/**
 * Settings → Developer: the test-network choice, the notes for the active
 * network, the test-network tools, the Solana devnet and Bitcoin signet
 * switches, and the networks you added.
 */
export function DeveloperSection({
  testNetwork,
  setTestNetwork,
  evmChain,
  minimumFeeArmed,
  navigationBarLine,
  solanaDevnet,
  setSolanaDevnet,
  bitcoinSignet,
  setBitcoinSignet,
  customNetworks,
}: {
  testNetwork: EvmNetworkChoice | null;
  setTestNetwork: (network: EvmNetworkChoice | null) => Promise<void>;
  evmChain: EvmChainProfile;
  minimumFeeArmed: boolean;
  navigationBarLine: string | null;
  solanaDevnet: boolean;
  setSolanaDevnet: (on: boolean) => Promise<void>;
  bitcoinSignet: boolean;
  setBitcoinSignet: (on: boolean) => Promise<void>;
  customNetworks: readonly EvmChainProfile[];
}) {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Developer</T></Text>
        <Text accessibilityRole="header" style={[styles.toggleLabel, { color: theme.text }]}><T>Test network</T></Text>
        <View style={styles.choiceChips}>
          {[
            { label: tx('Off (mainnet)'), value: null },
            ...EVM_TEST_PROFILES.map((p) => ({ label: p.label, value: p.caip2 as TestNetworkId })),
          ].map((choice) => (
            <Button
              key={choice.label}
              title={testNetwork === choice.value ? `✓ ${choice.label}` : choice.label}
              variant={testNetwork === choice.value ? 'primary' : 'secondary'}
              selected={testNetwork === choice.value}
              accessibilityHint="Chooses which network the app's Ethereum account uses"
              onPress={() => void setTestNetwork(choice.value)}
              style={styles.choiceChip}
            />
          ))}
        </View>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{developerTestNetworkHint()}</Text>
        {/* evmChain.testnet, not the `sepolia` flag: a network the user added
            may be a MAIN network, and must never be called test mode. */}
        {evmChain.testnet ? (
          <Text style={[styles.hint, { color: theme.testnetFill }]}>
            {t('settings.dev.testModeOn', { network: evmChain.label, symbol: evmChain.displaySymbol })}
          </Text>
        ) : null}
        {evmChain.custom && !evmChain.testnet ? (
          <WarningBox>
            {t('settings.dev.customMain', { network: evmChain.label })}
          </WarningBox>
        ) : null}
        {evmChain.custom ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {customNetworkNoteText(evmChain, { smartAccountRefusal: readinessRefusal('kernel-smart-account') })}
          </Text>
        ) : null}
        {evmChain.l1DataFee ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('settings.dev.l2Note', { network: evmChain.label })}
            {evmChain.swapsOffered ? '' : ` ${t('settings.dev.noSwaps', { network: evmChain.label })}`}
          </Text>
        ) : null}
        {evmChain.l1CostInGas ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(l1CostInGasNote(evmChain))}</Text>
        ) : null}
        {/* Test networks only (readiness isTestNetwork): never rendered on
            mainnet or on a network the user added as a main network. */}
        {minimumFeeRehearsalOffered(evmChain.caip2) ? (
          <>
            <View style={styles.toggleRow}>
              <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
                {localize(MINIMUM_FEE_REHEARSAL_SWITCH_LABEL)}
              </Text>
              <Switch {...switchColors(theme)}
                accessibilityLabel={localize(MINIMUM_FEE_REHEARSAL_SWITCH_LABEL)}
                accessibilityRole="switch"
                accessibilityState={{ checked: minimumFeeArmed }}
                value={minimumFeeArmed}
                onValueChange={(v) => void setMinimumFeeRehearsal(evmChain.caip2, v)}
              />
            </View>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MINIMUM_FEE_REHEARSAL_HINT)}</Text>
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
        {/* The Solana slot on devnet (phase 24 item 1): separate from the
            EVM network above, off by default. */}
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
            {t('settings.solanaDevnet.label')}
          </Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={t('settings.solanaDevnet.label')}
            accessibilityRole="switch"
            accessibilityState={{ checked: solanaDevnet }}
            value={solanaDevnet}
            onValueChange={(v) => void setSolanaDevnet(v)}
          />
        </View>
        <Text style={[styles.hint, { color: solanaDevnet ? theme.testnetFill : theme.textMuted }]}>
          {solanaDevnet ? t('settings.solanaDevnet.onNote') : t('settings.solanaDevnet.offNote')}
        </Text>
        {/* The Bitcoin slot on signet (phase 28 item 2): separate from the EVM
            network and from Solana devnet, off by default. Turning it on asks
            for nothing; an account whose signet address is not on this phone
            yet says so on Home, where it is worked out with one prompt. */}
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
            {bitcoinSignetText.switchLabel()}
          </Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={bitcoinSignetText.switchLabel()}
            accessibilityRole="switch"
            accessibilityState={{ checked: bitcoinSignet }}
            value={bitcoinSignet}
            onValueChange={(v) => void setBitcoinSignet(v)}
          />
        </View>
        <Text style={[styles.hint, { color: bitcoinSignet ? theme.testnetFill : theme.textMuted }]}>
          {bitcoinSignet ? bitcoinSignetText.onNote() : bitcoinSignetText.offNote()}
        </Text>
        <CustomNetworksSection customNetworks={customNetworks} choice={testNetwork} onChoose={setTestNetwork} />
      </View>
  );
}

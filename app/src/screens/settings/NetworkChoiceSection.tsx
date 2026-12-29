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
import { CustomNetworksSection } from './CustomNetworksSection';
import { styles } from './styles';

/**
 * Settings → Networks: the network the app's Ethereum account uses (main
 * network, a test network or a network you added), the notes for the active
 * network, the Solana devnet and Bitcoin signet switches, and the networks
 * you added. The sub-screen's header is its title; its first heading is
 * "Test network".
 */
export function NetworkChoiceSection({
  testNetwork,
  setTestNetwork,
  evmChain,
  solanaDevnet,
  setSolanaDevnet,
  bitcoinSignet,
  setBitcoinSignet,
  customNetworks,
}: {
  testNetwork: EvmNetworkChoice | null;
  setTestNetwork: (network: EvmNetworkChoice | null) => Promise<void>;
  evmChain: EvmChainProfile;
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

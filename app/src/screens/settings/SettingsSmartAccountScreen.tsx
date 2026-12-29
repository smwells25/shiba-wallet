import { useCallback, useEffect, useState } from 'react';
import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation';
import { screenStyle } from '../../components';
import { NetworkEndpoint, getAllEndpoints } from '../../config/networks';
import { useTheme } from '../../theme';
import { usePrefs } from '../../wallet/PrefsContext';
import { AccountAbstractionSection } from './AccountAbstractionSection';
import { UpgradeAccountSection } from './UpgradeAccountSection';
import { SessionKeysSection } from './SessionKeysSection';
import { GuardiansSection } from './GuardiansSection';
import { PasskeySection } from './PasskeySection';
import { MultisigSection } from './MultisigSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsSmartAccount'>;

/**
 * Settings → Smart account: Account Abstraction, the EIP-7702 upgrade,
 * sessions, guardians, the passkey signer and multi-signature accounts.
 */
export function SettingsSmartAccountScreen({ navigation }: Props) {
  const theme = useTheme();
  const { testNetwork } = usePrefs();
  const [endpoints, setEndpoints] = useState<NetworkEndpoint[]>([]);

  const reloadEndpoints = useCallback(() => {
    getAllEndpoints().then(setEndpoints, () => setEndpoints([]));
  }, []);

  // testNetwork is a deliberate trigger here even though the effect body does
  // not read it: changing the developer test-network choice (including
  // Sepolia ↔ Base Sepolia, where the on/off `sepolia` flag stays true) must
  // reload the endpoint list at once so the EVM row (and the AA and indexer
  // sections keyed off it) swap to the active network immediately.
  useEffect(() => {
    reloadEndpoints();
  }, [reloadEndpoints, testNetwork]);

  // The EVM-dependent sections (history indexer, Account Abstraction) are
  // keyed by the ACTIVE EVM network so their configuration lands under the
  // active chain id — 'eip155:11155111' in Sepolia test mode. forChainId
  // (the stable slot id) still links each row to its wallet account.
  const evmEndpoints = endpoints.filter((e) => e.network.kind === 'evm-jsonrpc');

  return (
    <ScrollView
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // iOS: a focused field is scrolled above the keyboard and the button
      // under it is one drag away (see ImportKeyScreen.tsx). Android ignores
      // the prop.
      automaticallyAdjustKeyboardInsets
    >
      <AccountAbstractionSection evmEndpoints={evmEndpoints} />

      <UpgradeAccountSection navigation={navigation} />

      <SessionKeysSection navigation={navigation} />

      {/* The place of the agent mandate's entry (docs/AGENT_MANDATE_FEATURE.md
          section 5: below "Sessions", above Guardians). Nothing is drawn
          here until the feature is built. */}

      <GuardiansSection navigation={navigation} />

      <PasskeySection navigation={navigation} />

      <MultisigSection navigation={navigation} />
    </ScrollView>
  );
}

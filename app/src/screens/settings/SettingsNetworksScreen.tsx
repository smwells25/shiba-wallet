import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList, SettingsSectionId } from '../../navigation';
import { screenStyle } from '../../components';
import { NetworkEndpoint, getAllEndpoints } from '../../config/networks';
import { useTheme } from '../../theme';
import { useWallet } from '../../wallet/WalletContext';
import { usePrefs } from '../../wallet/PrefsContext';
import { NetworkChoiceSection } from './NetworkChoiceSection';
import { NetworkEndpointsSection } from './NetworkEndpointsSection';
import { HistoryIndexerSection } from './HistoryIndexerSection';
import { NftIndexerSection } from './NftIndexerSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsNetworks'>;

/**
 * Settings → Networks: the network the Ethereum account uses (test networks
 * and networks you added), Solana devnet, Bitcoin signet, the network
 * endpoints and the history and NFT indexers.
 */
export function SettingsNetworksScreen({ route }: Props) {
  const theme = useTheme();
  // Section anchors (F7): a screen can open Settings at a section
  // (route param `section`). Each anchored section reports its y offset in
  // the scroll content; while a section is pending, every layout pass of
  // that section scrolls to it again, because sections above it (endpoint
  // lists, status lines) finish loading after the first pass and push it
  // down. The user's first drag ends the pending state.
  const scrollRef = useRef<ScrollView>(null);
  const pendingSection = useRef<SettingsSectionId | null>(route.params?.section ?? null);
  const requestedSection = route.params?.section ?? null;
  const sectionOffsets = useRef<Partial<Record<SettingsSectionId, number>>>({});
  const scrollToSection = useCallback((y: number) => {
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  }, []);
  useEffect(() => {
    pendingSection.current = requestedSection;
    // Already laid out (Settings was open and got new params): scroll now.
    const known = requestedSection ? sectionOffsets.current[requestedSection] : undefined;
    if (known !== undefined) scrollToSection(known);
  }, [requestedSection, scrollToSection]);
  const onSectionLayout = useCallback(
    (id: SettingsSectionId, y: number) => {
      sectionOffsets.current[id] = y;
      if (pendingSection.current === id) scrollToSection(y);
    },
    [scrollToSection],
  );
  const { accounts } = useWallet();
  const { testNetwork, setTestNetwork, customNetworks, evmChain } = usePrefs();
  // The Solana slot on devnet and the Bitcoin slot on signet.
  const { solanaDevnet, setSolanaDevnet } = usePrefs();
  const { bitcoinSignet, setBitcoinSignet } = usePrefs();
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
      ref={scrollRef}
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // iOS: a focused field is scrolled above the keyboard and the button
      // under it is one drag away (see ImportKeyScreen.tsx). Android ignores
      // the prop.
      automaticallyAdjustKeyboardInsets
      onScrollBeginDrag={() => {
        pendingSection.current = null;
      }}
    >
      <NetworkChoiceSection
        testNetwork={testNetwork}
        setTestNetwork={setTestNetwork}
        evmChain={evmChain}
        solanaDevnet={solanaDevnet}
        setSolanaDevnet={setSolanaDevnet}
        bitcoinSignet={bitcoinSignet}
        setBitcoinSignet={setBitcoinSignet}
        customNetworks={customNetworks}
      />

      <NetworkEndpointsSection
        onSectionLayout={onSectionLayout}
        endpoints={endpoints}
        accounts={accounts}
        reloadEndpoints={reloadEndpoints}
      />

      <HistoryIndexerSection
        onSectionLayout={onSectionLayout}
        evmEndpoints={evmEndpoints}
        accounts={accounts}
      />

      <NftIndexerSection
        onSectionLayout={onSectionLayout}
        evmEndpoints={evmEndpoints}
        accounts={accounts}
      />
    </ScrollView>
  );
}

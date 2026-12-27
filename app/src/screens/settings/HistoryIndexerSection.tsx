import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { SettingsSectionId } from '../../navigation';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { t, tx } from '../../i18n/index';
import { localDateLabel } from '../../config/dates';
import { NetworkEndpoint } from '../../config/networks';
import type { NetworkDefault } from '../../config/defaults';
import { INSECURE_ENDPOINT_MESSAGE } from '../../config/endpoint-url';
import { useTheme } from '../../theme';
import type { ChainAccount } from '../../wallet/WalletContext';
import {
  clearIndexerUrl,
  getIndexerConfig,
  setIndexerUrl,
  type IndexerConfig,
} from '../../wallet/indexer';
import { AaField } from './fields';
import { styles } from './styles';

/**
 * History-indexer configuration for one EVM chain. Reuses the AaField
 * verify-before-save pattern: saving runs eth_chainId plus a one-transfer
 * alchemy_getAssetTransfers probe (../wallet/indexer.ts), and nothing is
 * persisted when either check fails.
 */
function IndexerChainRow({
  network,
  walletAddress,
}: {
  network: NetworkDefault;
  walletAddress: string | null;
}) {
  const theme = useTheme();
  const [config, setConfig] = useState<IndexerConfig | null>(null);

  const reload = useCallback(() => {
    getIndexerConfig(network.chainId).then(setConfig, () => setConfig(null));
  }, [network.chainId]);

  useEffect(reload, [reload]);

  // The device's local day of the stored UTC timestamp (config/dates.ts).
  const shortDate = (iso: string | null) => localDateLabel(iso);

  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, { color: theme.text }]}>{network.label}</Text>
        <Text style={[styles.endpointTag, { color: theme.textMuted }]}>
          {config?.url ? tx('ready') : tx('not set')}
        </Text>
      </View>
      <AaField
        label="History indexer URL (Transfers API)"
        placeholder="https://…"
        value={config?.url ?? null}
        ignoredReason={config?.ignoredUrlReason ?? null}
        statusLine={
          config?.url
            ? t('settings.indexer.verified', { date: shortDate(config.verifiedAt) })
            : null
        }
        onSave={async (draft) => {
          if (!walletAddress) {
            throw new Error(tx('No wallet address is available to verify the endpoint with.'));
          }
          await setIndexerUrl(network.chainId, draft, walletAddress);
          reload();
        }}
        onClear={async () => {
          await clearIndexerUrl(network.chainId);
          reload();
        }}
      />
    </View>
  );
}

/**
 * Settings → Ethereum history indexer: one row per EVM endpoint. It reports
 * where it is laid out (`onSectionLayout`), so the screen can open at it.
 */
export function HistoryIndexerSection({
  onSectionLayout,
  evmEndpoints,
  accounts,
}: {
  onSectionLayout: (id: SettingsSectionId, y: number) => void;
  evmEndpoints: readonly NetworkEndpoint[];
  accounts: readonly ChainAccount[];
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
      <View style={styles.section} onLayout={(e) => onSectionLayout('history-indexer', e.nativeEvent.layout.y)}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          <T>Ethereum history indexer</T>
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          Transaction history on the Activity screen needs an indexer: a
          standard JSON-RPC endpoint cannot list transactions by address.
          Paste an endpoint that serves the Transfers API
          (alchemy_getAssetTransfers). The URL usually contains your own
          API key — it is stored only on this device and sent only to the
          endpoint itself. Saving verifies the endpoint first and refuses
          URLs for the wrong chain.
          </T>{' '}{localize(INSECURE_ENDPOINT_MESSAGE)}
        </Text>
        {evmEndpoints.map((e) => (
          <IndexerChainRow
            key={e.network.chainId}
            network={e.network}
            walletAddress={
              accounts.find((a) => a.chainId === e.forChainId)?.address ?? null
            }
          />
        ))}
      </View>
  );
}

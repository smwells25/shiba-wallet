import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { SettingsSectionId } from '../../navigation';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { t, tx } from '../../i18n/index';
import { localDateLabel } from '../../config/dates';
import { NetworkEndpoint, getEndpoint } from '../../config/networks';
import type { NetworkDefault } from '../../config/defaults';
import { INSECURE_ENDPOINT_MESSAGE } from '../../config/endpoint-url';
import { useTheme } from '../../theme';
import type { ChainAccount } from '../../wallet/WalletContext';
import {
  clearNftIndexerUrl,
  getNftIndexerConfig,
  setNftIndexerUrl,
  type NftIndexerConfig,
} from '../../wallet/nfts';
import { AaField } from './fields';
import { styles } from './styles';

/**
 * NFT-indexer configuration for one EVM chain (phase 7 item 4), beside the
 * history indexer and with the same verify-before-save UX: saving runs a
 * one-entry getNFTsForOwner probe and binds the indexer's answer to this
 * chain through the configured RPC endpoint (../wallet/nfts.ts); nothing
 * is persisted when any check fails.
 */
function NftIndexerChainRow({
  network,
  walletAddress,
}: {
  network: NetworkDefault;
  walletAddress: string | null;
}) {
  const theme = useTheme();
  const [config, setConfig] = useState<NftIndexerConfig | null>(null);

  const reload = useCallback(() => {
    getNftIndexerConfig(network.chainId).then(setConfig, () => setConfig(null));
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
        label="NFT indexer URL (NFT API base)"
        placeholder="https://…/nft/v3/…"
        value={config?.url ?? null}
        ignoredReason={config?.ignoredUrlReason ?? null}
        statusLine={
          config?.url
            ? t('settings.nftIndexer.verified', { block: config.verifiedBlock ?? '?', network: network.label, date: shortDate(config.verifiedAt) })
            : null
        }
        onSave={async (draft) => {
          if (!walletAddress) {
            throw new Error(tx('No wallet address is available to verify the endpoint with.'));
          }
          const endpoint = await getEndpoint(network.chainId);
          if (!endpoint?.url) {
            throw new Error(t('settings.nftIndexer.noEndpoint', { network: network.label }));
          }
          await setNftIndexerUrl(network.chainId, draft, walletAddress, endpoint.url, {
            chainLabel: network.label,
          });
          reload();
        }}
        onClear={async () => {
          await clearNftIndexerUrl(network.chainId);
          reload();
        }}
      />
    </View>
  );
}

/**
 * Settings → NFT indexer: one row per EVM endpoint. It reports where it is
 * laid out (`onSectionLayout`), so the screen can open at it.
 */
export function NftIndexerSection({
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
      <View style={styles.section} onLayout={(e) => onSectionLayout('nft-indexer', e.nativeEvent.layout.y)}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>NFT indexer</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          The NFTs screen needs an indexer that lists the NFTs an address
          owns (ERC-721 and ERC-1155). Paste the base URL of an endpoint that
          serves Alchemy&apos;s NFT API v3 — it looks like
          https://eth-mainnet.g.alchemy.com/nft/v3/your-key (Sepolia:
          eth-sepolia). This is a separate URL from the history indexer
          above, even when both use the same API key. It is stored only on
          this device and sent only to that host. Saving checks that the
          indexer answers and that it is indexing this network. NFT images
          load from the indexer&apos;s image cache when possible, otherwise
          from the NFT&apos;s own host or the public ipfs.io gateway, which
          see your IP address.
          </T>{' '}{localize(INSECURE_ENDPOINT_MESSAGE)}
        </Text>
        {evmEndpoints.map((e) => (
          <NftIndexerChainRow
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

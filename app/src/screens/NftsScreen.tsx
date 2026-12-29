import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { layout, space, typeScale } from '../theme-tokens';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { OwnedNft } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, screenStyle, switchColors } from '../components';
import { useTheme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { OfflineNotice, TechnicalDetail, describeNetworkError } from '../wallet/connectivity';
import { usePrefs } from '../wallet/PrefsContext';
import { EVM_CHAIN_ID } from '../wallet/send';
import { nftsOwnerSentence } from '../wallet/watch-only';
import { NftImage } from '../components/NftImage';
import { getEndpoint } from '../config/networks';
import {
  getAaConfig,
  loadSmartAccountAddress,
  showsSmartAccountAddressOnSend,
  smartAccountAddressLabel,
  type SmartAccountAddressInfo,
} from '../wallet/aa';
import {
  groupNftsByCollection,
  loadMoreNfts,
  loadNfts,
  nftAssetIdString,
  nftDisplayName,
  nftTileSpokenLabel,
  shortContract,
  standardLabel,
  type NftCollectionGroup,
} from '../wallet/nfts';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { screenContentStyle } from '../ui/screen-style';

type Props = NativeStackScreenProps<RootStackParamList, 'Nfts'>;

type LoadState =
  | { status: 'loading' }
  | { status: 'unconfigured' }
  /** `detail`: a plain sentence; `technical`: cleaned endpoint text for the muted line. */
  | { status: 'error'; detail: string; technical: string | null }
  | { status: 'ok'; nfts: OwnedNft[]; nextCursor?: string; skipped: number };

type Row =
  | { type: 'header'; key: string; group: NftCollectionGroup }
  | { type: 'tiles'; key: string; items: OwnedNft[] };

const COLUMNS = 3;

/** "Smart account (Kernel v3.3)" -> "smart account (Kernel v3.3)" mid-sentence. */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * NFT gallery (phase 7 item 4) for the ACTIVE account on the ACTIVE EVM
 * chain (mainnet, or Sepolia in test mode). Ownership comes from the NFT
 * indexer configured in Settings; without one the screen says so and
 * points there. NFTs are grouped by collection; collections the indexer
 * flags as spam are hidden behind an explicit toggle (spam NFTs commonly
 * carry phishing text). Tapping a tile opens the detail screen.
 */
export function NftsScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const { accounts, activeAccount } = useWallet();
  const { evmChain, hideAmounts } = usePrefs();
  const owner = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  const accountIndex = activeAccount?.index ?? null;
  // A watch-only address and a multi-signature account have no "regular
  // address" with a smart account beside it: the gallery is simply that
  // address's NFTs, and no smart-account address is looked up for them.
  const watchOnly = activeAccount?.watchOnly === true;
  const multisig = activeAccount?.multisig === true;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // A failed "Load more" keeps the items already shown (it used to replace
  // the whole gallery with the error state) and offers a retry below them.
  const [loadMoreError, setLoadMoreError] = useState<{ detail: string; technical: string | null } | null>(null);
  const [showSpam, setShowSpam] = useState(false);

  // The gallery asks the indexer about the account's REGULAR address only
  // (phase 11 item 6 finding F8). When the active account also has a smart
  // account with an address of its own on this chain (Kernel, recovered or
  // SimpleAccount; an EIP-7702 upgrade keeps the regular address and is
  // covered), the header names it as not included. Read-only and node-only
  // through loadSmartAccountAddress (the Receive screen's helper, cached per
  // account + chain); when it cannot be read, nothing extra is shown. The
  // state carries the key it was read for, so a switched account or network
  // never shows a stale address.
  const smartKey =
    owner && accountIndex !== null && !watchOnly && !multisig ? `${evmChain.chainIdDecimal}|${accountIndex}|${owner}` : null;
  const [smart, setSmart] = useState<{ key: string; info: SmartAccountAddressInfo } | null>(null);
  useEffect(() => {
    if (!smartKey || !owner || accountIndex === null) return;
    let cancelled = false;
    (async () => {
      const endpoint = await getEndpoint(EVM_CHAIN_ID);
      if (!endpoint?.url || endpoint.network.kind !== 'evm-jsonrpc') return;
      // AA settings are keyed by the ACTIVE network's CAIP-2 id.
      const config = await getAaConfig(endpoint.network.chainId);
      if (!showsSmartAccountAddressOnSend(config, owner)) return;
      const info = await loadSmartAccountAddress(config, {
        nodeUrl: endpoint.url,
        chainId: BigInt(evmChain.chainIdDecimal),
        accountIndex,
        ownerAddress: owner,
      });
      if (!cancelled && info) setSmart({ key: smartKey, info });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [smartKey, owner, accountIndex, evmChain.chainIdDecimal]);
  const smartInfo = smart && smart.key === smartKey ? smart.info : null;
  // Generation counter: a response from a superseded load (account or mode
  // switch, refresh) never overwrites a newer one.
  const generation = useRef(0);

  const load = useCallback(
    async (refresh: boolean) => {
      if (!owner || accountIndex === null) return;
      const gen = ++generation.current;
      if (refresh) setRefreshing(true);
      try {
        const result = await loadNfts({
          chainId: evmChain.caip2,
          accountIndex,
          owner,
          refresh,
        });
        if (gen !== generation.current) return;
        setState(
          result.status === 'unconfigured'
            ? { status: 'unconfigured' }
            : {
                status: 'ok',
                nfts: result.nfts,
                skipped: result.skipped,
                ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
              },
        );
      } catch (e) {
        if (gen === generation.current) {
          const { detail, technical } = describeNetworkError(e, 'your NFTs');
          setState({ status: 'error', detail, technical });
        }
      } finally {
        if (gen === generation.current) setRefreshing(false);
      }
    },
    [owner, accountIndex, evmChain.caip2],
  );

  // A mode flip (mainnet <-> Sepolia) while this screen sits under
  // Settings must never show the other network's list, even briefly. The
  // list goes back to loading while rendering (React's "adjust state when a
  // prop changes" pattern), and the effect drops any response still in
  // flight for the previous network.
  const [listChain, setListChain] = useState(evmChain.caip2);
  if (listChain !== evmChain.caip2) {
    setListChain(evmChain.caip2);
    setState({ status: 'loading' });
  }
  useEffect(() => {
    generation.current += 1;
  }, [evmChain.caip2]);

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  const onLoadMore = async () => {
    if (!owner || accountIndex === null || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    const gen = generation.current;
    try {
      const result = await loadMoreNfts({ chainId: evmChain.caip2, accountIndex, owner });
      if (gen !== generation.current || result.status !== 'ok') return;
      setState({
        status: 'ok',
        nfts: result.nfts,
        skipped: result.skipped,
        ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
      });
    } catch (e) {
      if (gen === generation.current) {
        const { detail, technical } = describeNetworkError(e, 'more NFTs');
        setLoadMoreError({ detail, technical });
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const groups = useMemo(
    () => (state.status === 'ok' ? groupNftsByCollection(state.nfts, evmChain.caip2) : []),
    [state, evmChain.caip2],
  );
  const spamGroups = groups.filter((g) => g.spam);
  const spamItems = spamGroups.reduce((n, g) => n + g.items.length, 0);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const group of groups) {
      if (group.spam && !showSpam) continue;
      out.push({ type: 'header', key: `h:${group.key}`, group });
      for (let i = 0; i < group.items.length; i += COLUMNS) {
        const items = group.items.slice(i, i + COLUMNS);
        out.push({ type: 'tiles', key: `t:${group.key}:${i}`, items });
      }
    }
    return out;
  }, [groups, showSpam]);

  const header = (
    <View style={styles.headerBlock}>
      <Text style={[styles.networkLine, { color: evmChain.testnet ? theme.testnetFill : theme.textMuted }]}>
        {evmChain.label} · {evmChain.testnet ? tx('TESTNET') : tx('Mainnet')}
        {activeAccount ? ` · ${activeAccount.name}` : ''}
      </Text>
      {owner ? (
        <Text selectable style={[styles.hint, { color: theme.textMuted }]}>
          {nftsOwnerSentence({ watchOnly, multisig }, owner)}
          {/* Slice p29-Q: the smart account's label goes through localize (each of its four forms is an English entry,
              receive.smart.label*), so the Spanish sentence names a "cuenta inteligente"; in English it is unchanged. */}
          {smartInfo
            ? ` ${t('nfts.smartNotIncluded', { label: lowerFirst(localize(smartAccountAddressLabel(smartInfo))), address: smartInfo.address })}`
            : ''}
        </Text>
      ) : null}
      <OfflineNotice />
      {state.status === 'ok' && state.skipped > 0 ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {state.skipped === 1 ? t('nfts.skipped.one', { count: state.skipped }) : t('nfts.skipped.many', { count: state.skipped })}
        </Text>
      ) : null}
      {state.status === 'ok' && spamItems > 0 ? (
        <View style={styles.spamToggle}>
          <Switch {...switchColors(theme)}
            accessibilityLabel={tx('Show items flagged as spam')}
            value={showSpam}
            onValueChange={setShowSpam}
          />
          <Text style={[styles.spamLabel, { color: theme.text }]}>
            {spamItems === 1 ? t('nfts.showSpam.one', { count: spamItems }) : t('nfts.showSpam.many', { count: spamItems })}
          </Text>
        </View>
      ) : null}
    </View>
  );

  if (state.status === 'loading') {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  if (state.status === 'unconfigured') {
    return (
      <View style={[screenStyle(theme), styles.padded]}>
        {header}
        <Text style={[styles.body, { color: theme.text }]}>
          {t('nfts.needIndexer', { network: evmChain.label })}
        </Text>
        <Button
          title="Open NFT indexer settings"
          onPress={() => navigation.navigate('SettingsNetworks', { section: 'nft-indexer' })}
        />
      </View>
    );
  }

  if (state.status === 'error') {
    return (
      <View style={[screenStyle(theme), styles.padded]}>
        {header}
        <Text style={[styles.body, { color: theme.text }]}>
          <T>Your NFTs could not be loaded right now. Check your connection and
          try again.</T>
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{state.detail}</Text>
        <TechnicalDetail text={state.technical} />
        <Button title="Retry" variant="secondary" onPress={() => void load(true)} />
      </View>
    );
  }

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'header') {
      const g = item.group;
      return (
        <View style={styles.groupHeader}>
          <Text accessibilityRole="header" style={[styles.groupTitle, { color: theme.text }]} numberOfLines={2}>
            {g.title}
          </Text>
          <Text style={[styles.groupMeta, { color: theme.textMuted }]}>
            {standardLabel(g.items[0]!.standard)} · {shortContract(g.contract)} · {g.items.length === 1 ? t('nfts.items.one', { count: g.items.length }) : t('nfts.items.many', { count: g.items.length })}
          </Text>
          {g.spam ? (
            <Text style={[styles.spamNote, { color: theme.danger }]}>
              <T>Flagged as spam by the indexer. Spam NFTs often advertise
              scam websites in their names — do not visit them.</T>
            </Text>
          ) : null}
        </View>
      );
    }
    return (
      <View style={styles.tileRow}>
        {item.items.map((nft) => {
          const assetId = nftAssetIdString(evmChain.caip2, nft);
          return (
            <Pressable
              key={assetId}
              accessibilityRole="button"
              accessibilityLabel={nftTileSpokenLabel(nft, evmChain.caip2, hideAmounts)}
              accessibilityHint={tx('Opens the NFT details')}
              onPress={() => navigation.navigate('NftDetail', { assetId })}
              style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.75 : 1 }]}
            >
              <NftImage chainId={evmChain.caip2} nft={nft} variant="thumb" style={styles.tileImage} />
              <Text style={[styles.tileName, { color: theme.text }]} numberOfLines={1}>
                {nftDisplayName(nft, evmChain.caip2)}
              </Text>
              {nft.standard === 'erc1155' ? (
                <Text style={[styles.tileMeta, { color: theme.textMuted }]}>
                  × {hideAmounts ? '••••' : nft.balance.toString()}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
        {Array.from({ length: COLUMNS - item.items.length }, (_, i) => (
          <View key={`pad${i}`} style={styles.tile} />
        ))}
      </View>
    );
  };

  return (
    <FlatList
      style={screenStyle(theme)}
      contentContainerStyle={LIST}
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderRow}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <Text style={[styles.body, { color: theme.textMuted }]}>
          {groups.length > 0
            ? tx('Only spam-flagged items were found; use the switch above to show them.')
            : t('nfts.none', { network: evmChain.label })}
        </Text>
      }
      ListFooterComponent={
        <View style={styles.footer}>
          {loadMoreError ? (
            <>
              <Text style={[styles.hint, { color: theme.text }]}>
                <T>More NFTs could not be loaded. The items above are unchanged.</T>
              </Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>{loadMoreError.detail}</Text>
              <TechnicalDetail text={loadMoreError.technical} />
            </>
          ) : null}
          {state.nextCursor ? (
            loadingMore ? (
              <ActivityIndicator color={theme.accent} />
            ) : (
              <Button
                title={loadMoreError ? 'Try again' : 'Load more'}
                variant="secondary"
                onPress={() => void onLoadMore()}
              />
            )
          ) : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Ownership comes from your NFT indexer and can lag the chain by a
            few blocks; sends re-check ownership on-chain. Images load from
            the indexer&apos;s image cache when possible, otherwise from the
            NFT&apos;s own host or an IPFS gateway, which can see your IP
            address. SVG images are never rendered.</T>
          </Text>
        </View>
      }
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setLoadMoreError(null);
            void load(true);
          }}
          tintColor={theme.textMuted}
          colors={[theme.accent]}
        />
      }
    />
  );
}

const LIST = screenContentStyle({ padding: layout.gutterList, gap: space.sm });

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  padded: { padding: 24, gap: 14 },
  headerBlock: { gap: 8, marginBottom: 4 },
  networkLine: { fontSize: typeScale.footnote.fontSize },
  body: { fontSize: typeScale.body.fontSize, lineHeight: 22 },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  spamToggle: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  spamLabel: { fontSize: typeScale.callout.fontSize, flex: 1 },
  groupHeader: { marginTop: 12, gap: 2 },
  groupTitle: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },
  groupMeta: { fontSize: typeScale.caption.fontSize },
  spamNote: { fontSize: typeScale.caption.fontSize, lineHeight: 17, marginTop: 2 },
  tileRow: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, gap: 4 },
  tileImage: { width: '100%', aspectRatio: 1, borderRadius: 10 },
  tileName: { fontSize: typeScale.footnote.fontSize, fontWeight: '600' },
  tileMeta: { fontSize: typeScale.caption.fontSize },
  footer: { gap: 12, marginTop: 16 },
});

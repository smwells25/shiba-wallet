import React, { useEffect, useMemo, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { parseAssetId } from '@shiba-wallet/core';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, screenStyle } from '../components';
import { useTheme } from '../theme';
import { maskedSpokenProps } from '../a11y';
import { DetailRow, type DetailRowLook } from '../ui/DetailRow';
import { monoValueStyle } from '../ui/detail-row-looks';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { EVM_CHAIN_ID } from '../wallet/send';
import { NftImage } from '../components/NftImage';
import { EnsNameTokenNotice } from '../components/EnsNameTokenNotice';
import {
  fetchNftMetadata,
  formatTokenId,
  getCachedNft,
  nftCollectionTitle,
  nftDisplayName,
  nftExplorerUrl,
  sanitizeNftText,
  standardLabel,
  type MetadataLoad,
} from '../wallet/nfts';
import type { NftSendParams } from '../wallet/send-nft';
import { t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';
import { layout } from '../theme-tokens';

type Props = NativeStackScreenProps<RootStackParamList, 'NftDetail'>;


/**
 * One NFT: image, name, collection, full token id, contract, standard,
 * ERC-1155 balance, explorer link, and the Send entry point. The NFT is
 * looked up in the gallery's in-memory list for the ACTIVE account and
 * chain (wallet/nfts.ts getCachedNft), so the screen can never show an
 * NFT that belongs to another account or network mode. When the indexer
 * had no metadata, the token's own tokenURI is read (same URI rules as
 * images); an unreachable or invalid document gives an honest note.
 */
export function NftDetailScreen({ route, navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const { accounts, activeAccount } = useWallet();
  const { evmChain, hideAmounts } = usePrefs();
  const owner = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  const { assetId } = route.params;
  const assetChain = useMemo(() => {
    try {
      return parseAssetId(assetId).chainId;
    } catch {
      return null;
    }
  }, [assetId]);
  const nft =
    owner && activeAccount && assetChain === evmChain.caip2
      ? getCachedNft(activeAccount.index, evmChain.caip2, owner, assetId)
      : null;
  const [metadata, setMetadata] = useState<MetadataLoad | null>(null);
  // Bumped by "Try again" after a failed metadata read.
  const [metadataTry, setMetadataTry] = useState(0);

  useEffect(() => {
    navigation.setOptions({ title: nft ? nftDisplayName(nft, evmChain.caip2) : 'NFT' });
  }, [navigation, nft, evmChain.caip2]);

  useEffect(() => {
    if (!nft || !nft.metadataMissing || !nft.tokenUri) return;
    let cancelled = false;
    fetchNftMetadata(nft).then(
      (m) => {
        if (!cancelled) setMetadata(m);
      },
      (e) => {
        if (!cancelled) setMetadata({ ok: false, detail: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      cancelled = true;
    };
    // `nft` is the gallery cache's own object for this asset id (the same
    // reference on every render until the gallery reloads), so this runs
    // once per NFT, again after a gallery reload, and on "Try again".
  }, [nft, metadataTry]);

  if (!nft) {
    return (
      <View style={[screenStyle(theme), styles.padded]}>
        <Text style={[styles.body, { color: theme.textMuted }]}>
          {assetChain !== null && assetChain !== evmChain.caip2
            ? tx('This NFT belongs to the other network mode. Switch Sepolia test mode in Settings → Developer to view it.')
            : tx('This NFT is no longer in the loaded list. Go back and pull to refresh.')}
        </Text>
      </View>
    );
  }

  const fetched = metadata?.ok ? metadata.fields : null;
  const name = fetched?.name ?? sanitizeNftText(nft.name) ?? nftDisplayName(nft, evmChain.caip2);
  const description = fetched?.description ?? sanitizeNftText(nft.description, 600);
  const explorer = nftExplorerUrl(evmChain.caip2, nft);
  const sendParams: NftSendParams = {
    assetId,
    standard: nft.standard,
    name: nftDisplayName(nft, evmChain.caip2),
    collection: nftCollectionTitle(nft, evmChain.caip2),
    balance: nft.balance.toString(),
  };

  return (
    <Screen style={screenStyle(theme)} layout={CONTENT}>
      <NftImage
        chainId={evmChain.caip2}
        nft={nft}
        variant="full"
        style={styles.hero}
        extraCandidates={fetched?.image ? [fetched.image] : []}
      />
      <Text style={[styles.name, { color: theme.text }]}>{name}</Text>
      {nft.spam === true ? (
        <WarningBox>
          The indexer flags this collection as spam. Spam NFTs are sent
          unsolicited and often advertise scam websites; do not visit links
          or addresses mentioned in them.
        </WarningBox>
      ) : null}
      {/* A token of ENS's pinned .eth registry IS a .eth name (pass p25-emu1). */}
      <EnsNameTokenNotice chainCaip2={evmChain.caip2} contract={nft.contract} tokenId={nft.tokenId} indexerName={nft.name} />

      <Row label={tx('Collection')} value={nftCollectionTitle(nft, evmChain.caip2)} theme={theme} />
      <Row label={tx('Token ID')} value={formatTokenId(nft.tokenId)} mono theme={theme} />
      <Row label={tx('Contract')} value={nft.contract} mono theme={theme} />
      <Row label={tx('Standard')} value={standardLabel(nft.standard)} theme={theme} />
      {nft.standard === 'erc1155' ? (
        <Row
          label={tx('You hold')}
          value={hideAmounts ? '••••' : nft.balance.toString()}
          theme={theme}
        />
      ) : null}
      <Row label={tx('Network')} value={`${evmChain.label}${evmChain.testnet ? tx(' (TESTNET)') : ''}`} theme={theme} />
      {description ? (
        <View style={[styles.row, { borderColor: theme.border }]}>
          <Text accessibilityLabel={tx('Description')} style={[styles.rowLabel, { color: theme.textMuted }]}><T>Description</T></Text>
          <Text style={[styles.description, { color: theme.text }]}>{description}</Text>
        </View>
      ) : null}
      {nft.metadataMissing && nft.tokenUri && metadata === null ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the token&apos;s metadata…</T></Text>
      ) : null}
      {metadata && !metadata.ok ? (
        <>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('nftDetail.metadataUnavailable', { detail: metadata.detail })}
          </Text>
          <Button
            title="Try again"
            accessibilityLabel="Try reading the metadata again"
            variant="secondary"
            onPress={() => {
              setMetadata(null);
              setMetadataTry((n) => n + 1);
            }}
          />
        </>
      ) : null}
      {nft.metadataMissing && !nft.tokenUri ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The indexer has no metadata for this token and it lists no metadata URI.</T>
        </Text>
      ) : null}

      <Button
        title="Send"
        accessibilityLabel={t('nftDetail.sendLabel', { name })}
        onPress={() => navigation.navigate('Send', { chainId: EVM_CHAIN_ID, nft: sendParams })}
      />
      {explorer ? (
        <Button
          title="View on block explorer"
          variant="secondary"
          onPress={() => void Linking.openURL(explorer)}
        />
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Names, descriptions and images are set by the NFT&apos;s creator and
        are shown as plain text; nothing in them is opened or run.</T>
      </Text>
    </Screen>
  );
}

function Row({
  label,
  value,
  mono: monoFont,
  theme,
}: {
  label: string;
  value: string;
  mono?: boolean;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <DetailRow
      look={ROW_LOOK}
      theme={theme}
      label={label}
      labelSpoken={{ accessibilityLabel: label }}
      value={value}
      // "You hold" under Hide amounts is "••••": spoken "(amount hidden)".
      valueSpoken={maskedSpokenProps(value)}
      mono={monoFont}
    />
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };

const styles = StyleSheet.create({
  padded: { padding: 24 },
  hero: { width: '100%', aspectRatio: 1, borderRadius: 14 },
  name: { fontSize: 22, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 13, lineHeight: 19 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10, gap: 4 },
  rowLabel: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5 },
  rowValue: { fontSize: 16, fontWeight: '600' },
  description: { fontSize: 14, lineHeight: 20 },
});

/**
 * The look of this screen's rows (the row entry is also the attributes
 * block's): an upper-case label and a value at weight 600. These rows draw
 * no second line under the value.
 */
const ROW_LOOK: DetailRowLook = {
  row: styles.row,
  divided: true,
  label: styles.rowLabel,
  value: styles.rowValue,
  monoValue: [styles.rowValue, monoValueStyle],
  sub: null,
};

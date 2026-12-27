import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { layout, typeScale } from '../theme-tokens';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { formatAssetId } from '@shiba-wallet/core';
import type { FungibleAsset } from '@shiba-wallet/core';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, screenStyle, useFieldLabels } from '../components';
import { NoEndpointError, withEndpoint } from '../config/networks';
import { OfflineNotice, TechnicalDetail, describeNetworkError } from '../wallet/connectivity';
import { useTheme } from '../theme';
import { usePrefs } from '../wallet/PrefsContext';
import { useWallet } from '../wallet/WalletContext';
import { EVM_CHAIN_ID } from '../wallet/send';
import { maskAmount } from '../config/prefs';
import { spokenAmount } from '../wallet/balances';
import {
  fetchErc20Metadata,
  validateErc20ContractAddress,
  type Erc20Metadata,
} from '../wallet/erc20';
import { addToken, listTokens, removeToken, testNetworkTokenValueSentence } from '../wallet/tokens';
import { tokenSendFeeSentence } from '../wallet/token-gas';
import { tokensSendNote } from '../wallet/watch-only';
import { T } from '../i18n/T';
import { t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import {
  FIND_TOKENS_WARNING,
  KNOWN_STAKING_TOKEN_TAG,
  TOKEN_NAME_MAX,
  TOKEN_SYMBOL_MAX,
  cleanTokenText,
  discoverUntrackedTokens,
  discoverySummary,
  knownStakingTokenSentence,
  trackDiscoveredPrompt,
  UNTRACKED_TOKEN_TAG,
  type DiscoveredToken,
  type DiscoveryOutcome,
} from '../wallet/token-discovery';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';

type Props = NativeStackScreenProps<RootStackParamList, 'Tokens'>;

/**
 * Fetched metadata strings are attacker-controlled contract output; cap
 * them so a hostile token cannot flood the UI, and strip control,
 * bidirectional and zero-width characters (token-discovery.ts
 * cleanTokenText, the balance-change preview's rule). Same caps apply to
 * manual entry for consistency.
 */
const MAX_SYMBOL_LENGTH = TOKEN_SYMBOL_MAX;
const MAX_NAME_LENGTH = TOKEN_NAME_MAX;

function shortAddress(address: string): string {
  return `${address.slice(0, 10)}…${address.slice(-8)}`;
}

/** The looked-up contract, pending the user's confirmation. */
interface Preview {
  /** EIP-55 checksummed contract address (the CAIP-19 reference). */
  address: string;
  metadata: Erc20Metadata;
}

/**
 * Token management: the tracked ERC-20 list (removable, USDC included —
 * nothing is special) and the add-token flow: paste a contract address
 * (EIP-55-validated through the same engine code as the send screen),
 * auto-fill symbol/name/decimals via eth_call, confirm, done. Legacy
 * bytes32-metadata tokens fall back to manual symbol/name entry; decimals
 * always come from the chain because honest balance display depends on
 * them. Each tracked token row links into the send screen's token mode
 * (phase 4 item 3).
 *
 * Per chain (phase 13 item 1): the screen manages the ACTIVE EVM profile's
 * own list (mainnet, Ethereum Sepolia or Base Sepolia); lookups run against
 * that network's endpoint and a token is always stored under the chain the
 * endpoint that read it serves. "Find my tokens" lists untracked holdings
 * through the configured history indexer (wallet/token-discovery.ts) and
 * adds nothing until the user picks a token.
 */
export function TokensScreen({ navigation }: Props) {
  const theme = useTheme();
  useI18n();
  const fieldLabel = useFieldLabels();
  const { evmChain, hideAmounts } = usePrefs();
  const { accounts, activeAccount } = useWallet();
  const owner = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  // No Send buttons for a watch-only or multi-signature account (Home hides
  // its Send links the same way); one sentence says why. The route gate
  // still refuses the Send screen for them (components/WatchOnlyGate.tsx).
  const sendNote = tokensSendNote(activeAccount);
  const [tokens, setTokens] = useState<FungibleAsset[]>([]);
  const [address, setAddress] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  /** describeNetworkError's cleaned technical text for a failed lookup. */
  const [lookupTechnical, setLookupTechnical] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [manualSymbol, setManualSymbol] = useState('');
  const [manualName, setManualName] = useState('');
  /** The chain the preview was read from (the endpoint's own network). */
  const [previewChain, setPreviewChain] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discovery, setDiscovery] = useState<{ chain: string; outcome: DiscoveryOutcome } | null>(null);
  const [discoveryError, setDiscoveryError] = useState<{ message: string; technical: string | null } | null>(null);

  // The header names the network the list belongs to (each EVM profile has
  // its own tracked tokens).
  useEffect(() => {
    navigation.setOptions({ title: `Tokens · ${evmChain.label}` });
  }, [navigation, evmChain.label]);

  const reload = useCallback(() => {
    listTokens(evmChain.caip2).then(setTokens, () => setTokens([]));
  }, [evmChain.caip2]);

  useEffect(reload, [reload]);

  const resetForm = () => {
    setAddress('');
    setPreview(null);
    setLookupError(null);
    setLookupTechnical(null);
    setManualSymbol('');
    setManualName('');
    setPreviewChain(null);
  };

  const lookUp = async () => {
    setLookupError(null);
    setLookupTechnical(null);
    setPreview(null);
    const validation = validateErc20ContractAddress(address);
    if (!validation.ok) {
      setLookupError(validation.error);
      return;
    }
    setLookingUp(true);
    try {
      // Resolved now, with the shared failover rule (config/networks.ts).
      const { value: metadata, endpoint: used } = await withEndpoint(EVM_CHAIN_ID, (ep) =>
        fetchErc20Metadata(ep.url, validation.normalized),
      );
      // The token is stored under the chain that answered, and only when
      // that is the network on screen (a mode flip mid-lookup is refused).
      if (used.network.chainId !== evmChain.caip2) {
        setLookupError(tx('The network changed while the token was looked up. Look it up again.'));
        return;
      }
      setPreviewChain(used.network.chainId);
      setPreview({ address: validation.normalized, metadata });
      setManualSymbol('');
      setManualName('');
    } catch (e) {
      if (e instanceof NoEndpointError) {
        setLookupError(tx('No Ethereum RPC endpoint configured. Set one in Settings first.'));
      } else {
        const { title, detail, technical } = describeNetworkError(e, 'the token details');
        setLookupError(`${title}\n${detail}`);
        setLookupTechnical(technical);
      }
    } finally {
      setLookingUp(false);
    }
  };

  // An empty decoded string counts as missing too: a token symbol of ""
  // would be indistinguishable from a bug in every list it appears in.
  const fetchedSymbol = cleanTokenText(preview?.metadata.symbol, MAX_SYMBOL_LENGTH) ?? '';
  const fetchedName = cleanTokenText(preview?.metadata.name, MAX_NAME_LENGTH) ?? '';
  const effectiveSymbol =
    fetchedSymbol !== '' ? fetchedSymbol : (cleanTokenText(manualSymbol, MAX_SYMBOL_LENGTH) ?? '');
  const effectiveName =
    fetchedName !== '' ? fetchedName : (cleanTokenText(manualName, MAX_NAME_LENGTH) ?? '');

  const confirmAdd = async () => {
    if (!preview || effectiveSymbol === '' || previewChain !== evmChain.caip2) return;
    const asset: FungibleAsset = {
      kind: 'fungible',
      assetId: {
        chainId: previewChain,
        namespace: 'erc20',
        reference: preview.address,
      },
      symbol: effectiveSymbol,
      // A missing name is the symbol; better than an empty string in lists.
      name: effectiveName === '' ? effectiveSymbol : effectiveName,
      decimals: preview.metadata.decimals,
    };
    try {
      await addToken(asset);
      resetForm();
      reload();
    } catch (e) {
      Alert.alert(tx('Not added'), e instanceof Error ? e.message : tx('Could not add this token.'));
    }
  };

  const findTokens = async () => {
    if (!owner) return;
    const chain = evmChain.caip2;
    setDiscovering(true);
    setDiscovery(null);
    setDiscoveryError(null);
    try {
      const { value: outcome } = await withEndpoint(EVM_CHAIN_ID, (ep) =>
        discoverUntrackedTokens({
          chainCaip2: chain,
          owner,
          rpc: { url: ep.url, chainId: ep.network.chainId },
        }),
      );
      setDiscovery({ chain, outcome });
    } catch (e) {
      if (e instanceof NoEndpointError) {
        setDiscoveryError({ message: t('tokens.noEndpoint', { network: evmChain.label }), technical: null });
      } else {
        const { title, detail, technical } = describeNetworkError(e, 'your token list');
        setDiscoveryError({ message: `${title}\n${detail}`, technical });
      }
    } finally {
      setDiscovering(false);
    }
  };

  /** Asks first (full contract, look-alike warning), then tracks the discovered token. */
  const confirmTrackDiscovered = (found: DiscoveredToken) => {
    const asset = found.asset;
    if (!asset) return;
    const prompt = trackDiscoveredPrompt({ ...found, asset }, evmChain.label);
    Alert.alert(prompt.title, prompt.message, [
      { text: tx('Cancel'), style: 'cancel' },
      { text: prompt.confirm, onPress: () => void trackDiscovered(found) },
    ]);
  };

  /** Tracks one discovered token (the user's explicit pick, after confirmTrackDiscovered). */
  const trackDiscovered = async (found: DiscoveredToken) => {
    if (!found.asset || found.asset.assetId.chainId !== evmChain.caip2) return;
    try {
      await addToken(found.asset);
      setDiscovery((prev) =>
        prev && prev.outcome.status === 'ok'
          ? {
              ...prev,
              outcome: {
                ...prev.outcome,
                tokens: prev.outcome.tokens.filter((t) => t.contract !== found.contract),
                alreadyTracked: prev.outcome.alreadyTracked + 1,
              },
            }
          : prev,
      );
      reload();
    } catch (e) {
      Alert.alert(tx('Not added'), e instanceof Error ? e.message : tx('Could not add this token.'));
    }
  };

  // Results belong to the chain they were found on; after a mode flip they
  // are not shown (and cannot be tracked) on the other network.
  const shownDiscovery = discovery && discovery.chain === evmChain.caip2 ? discovery.outcome : null;

  const onRemove = (token: FungibleAsset) => {
    const id = formatAssetId(token.assetId);
    Alert.alert(
      t('tokens.remove.title', { symbol: token.symbol }),
      tx('This only stops tracking the token in this app. Your balance on the blockchain is not affected, and you can re-add the token any time.'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Remove'),
          style: 'destructive',
          onPress: async () => {
            await removeToken(id);
            reload();
          },
        },
      ],
    );
  };

  const needsManualEntry = preview !== null && fetchedSymbol === '';

  // Pass p28-ios3: in the iOS 26.5 Simulator the address field and "Look up
  // token" stayed under the keyboard and a drag did not bring them up.
  // automaticallyAdjustKeyboardInsets (iOS only; the reasons and sources are
  // on ImportKeyScreen.tsx) adds the keyboard's height as bottom inset and
  // scrolls the focused field above it; the button is then one drag away with
  // the keyboard still open (seen in the Simulator, pass p29-B). Android
  // ignores the prop.
  return (
    <Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('tokens.trackedOn', { network: evmChain.label })}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('tokens.intro', { network: evmChain.label })}
          <T>{sendNote ? '.' : ', and Send starts a token transfer.'}</T> {tokenSendFeeSentence(evmChain.caip2, {
            keyless: activeAccount?.watchOnly === true || activeAccount?.multisig === true,
          })}
          {evmChain.testnet
            ? ` ${testNetworkTokenValueSentence(evmChain.caip2)}`
            : ''}
        </Text>
        {sendNote ? <Text style={[styles.hint, { color: theme.text }]}>{sendNote}</Text> : null}
        {tokens.length === 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>No tokens tracked. Add one below.</T>
          </Text>
        ) : (
          tokens.map((token) => (
            <View
              key={formatAssetId(token.assetId)}
              style={[styles.tokenRow, { backgroundColor: theme.card, borderColor: theme.border }]}
            >
              <View style={styles.tokenInfo}>
                <Text style={[styles.tokenSymbol, { color: theme.text }]}>{token.symbol}</Text>
                <Text style={[styles.tokenName, { color: theme.textMuted }]} numberOfLines={1}>
                  {token.name} · {t('tokens.row.decimals', { count: token.decimals })}
                </Text>
                <Text style={[styles.tokenAddress, { color: theme.textMuted }]}>
                  {shortAddress(token.assetId.reference)}
                </Text>
              </View>
              <View style={styles.rowButtons}>
                {sendNote === null ? (
                  <Button
                    title="Send"
                    accessibilityLabel={t('home.token.send', { symbol: token.symbol })}
                    onPress={() =>
                      navigation.navigate('Send', {
                        chainId: EVM_CHAIN_ID,
                        tokenId: formatAssetId(token.assetId),
                      })
                    }
                    style={styles.removeButton}
                  />
                ) : null}
                <Button
                  title="Remove"
                  accessibilityLabel={t('tokens.row.removeLabel', { symbol: token.symbol })}
                  variant="destructive"
                  onPress={() => onRemove(token)}
                  style={styles.removeButton}
                />
              </View>
            </View>
          ))
        )}
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Find my tokens</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('tokens.find.intro', { network: evmChain.label })}
        </Text>
        <WarningBox>{FIND_TOKENS_WARNING}</WarningBox>
        {discovering ? (
          <ActivityIndicator size="small" color={theme.textMuted} />
        ) : (
          <Button
            title={shownDiscovery ? 'Search again' : 'Find my tokens'}
            variant="secondary"
            onPress={() => void findTokens()}
            disabled={!owner}
          />
        )}
        {discoveryError ? (
          <Text accessibilityLiveRegion="polite" style={[styles.error, { color: theme.danger }]}>
            {discoveryError.message}
          </Text>
        ) : null}
        {discoveryError ? <TechnicalDetail text={discoveryError.technical} /> : null}
        {shownDiscovery && shownDiscovery.status !== 'ok' ? (
          <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.textMuted }]}>
            {shownDiscovery.note}
          </Text>
        ) : null}
        {shownDiscovery && shownDiscovery.status === 'unsupported' ? (
          <TechnicalDetail text={shownDiscovery.technical} />
        ) : null}
        {shownDiscovery && shownDiscovery.status === 'ok' ? (
          <>
            <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.textMuted }]}>
              {discoverySummary(shownDiscovery)}
            </Text>
            {shownDiscovery.tokens.map((found) => (
              <View
                key={found.contract}
                style={[styles.previewCard, { backgroundColor: theme.card, borderColor: theme.border }]}
              >
                <Text style={[styles.untrackedTag, { color: theme.textMuted }]}>
                  <T>{found.knownStaking ? KNOWN_STAKING_TOKEN_TAG : UNTRACKED_TOKEN_TAG}</T>
                </Text>
                <Text accessibilityRole="header" style={[styles.previewTitle, { color: theme.text }]}>
                  {found.symbol ?? tx('Symbol unavailable')}
                  {found.name && found.name !== found.symbol ? ` — ${found.name}` : ''}
                </Text>
                <Text
                  accessibilityLabel={t('tokens.found.balanceSpoken', { amount: hideAmounts ? tx('hidden') : spokenAmount(found.display) })}
                  style={[styles.previewMeta, { color: theme.text }]}
                >
                  {tx('Balance:')} {maskAmount(found.display, hideAmounts)}
                </Text>
                <Text style={[styles.tokenAddress, { color: theme.textMuted }]}>
                  {tx('Contract')} {found.contract}
                </Text>
                {found.knownStaking ? (
                  <Text style={[styles.hint, { color: theme.text }]}>{knownStakingTokenSentence(found.knownStaking)}</Text>
                ) : null}
                {found.lookalikeOf ? (
                  <Text style={[styles.error, { color: theme.danger }]}>
                    {t('tokens.found.lookalike', { symbol: found.lookalikeOf, network: evmChain.label })}
                  </Text>
                ) : null}
                {found.asset ? (
                  <Button
                    title={t('tokens.found.track', { symbol: found.asset.symbol })}
                    accessibilityLabel={t('tokens.found.trackLabel', { symbol: found.asset.symbol, contract: found.contract })}
                    variant="secondary"
                    onPress={() => confirmTrackDiscovered(found)}
                  />
                ) : (
                  <>
                    <Text style={[styles.hint, { color: theme.textMuted }]}>
                      {found.note ?? tx('The contract did not return a readable symbol.')} <T>Add it
                      through the address form below to enter a symbol yourself.</T>
                    </Text>
                    <Button
                      title="Use this address below"
                      variant="secondary"
                      onPress={() => {
                        resetForm();
                        setAddress(found.contract);
                      }}
                    />
                  </>
                )}
              </View>
            ))}
          </>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Add a token</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('tokens.add.intro', { network: evmChain.label })}
        </Text>
        <OfflineNotice />
        <Text {...fieldLabel('token-contract', 'Token contract address').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('token-contract', 'Token contract address').text}</Text>
        <TextInput
          {...fieldLabel('token-contract', 'Token contract address').input}
          value={address}
          onChangeText={(text) => {
            setAddress(text);
            setPreview(null);
            setLookupError(null);
            setLookupTechnical(null);
          }}
          placeholder="0x…"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[
            styles.input,
            { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
          ]}
        />
        {lookupError ? (
          <Text accessibilityLiveRegion="polite" style={[styles.error, { color: theme.danger }]}>
            {lookupError}
          </Text>
        ) : null}
        {lookupError ? <TechnicalDetail text={lookupTechnical} /> : null}
        {lookingUp ? (
          <ActivityIndicator size="small" color={theme.textMuted} />
        ) : preview === null ? (
          <Button title="Look up token" onPress={() => void lookUp()} disabled={address.trim() === ''} />
        ) : null}

        {preview && previewChain === evmChain.caip2 ? (
          <View style={[styles.previewCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text accessibilityRole="header" style={[styles.previewTitle, { color: theme.text }]}>
              {fetchedSymbol !== '' ? fetchedSymbol : tx('Symbol unavailable')}
              {fetchedName !== '' ? ` — ${fetchedName}` : ''}
            </Text>
            <Text style={[styles.tokenAddress, { color: theme.textMuted }]}>{preview.address}</Text>
            <Text style={[styles.previewMeta, { color: theme.textMuted }]}>
              {t('tokens.preview.decimals', { count: preview.metadata.decimals })}
            </Text>
            {needsManualEntry ? (
              <View style={styles.manualBlock}>
                <Text style={[styles.hint, { color: theme.textMuted }]}>
                  {preview.metadata.note ??
                    tx('The contract did not return readable text metadata.')}
                </Text>
                <Text {...fieldLabel('token-symbol', 'Token symbol').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('token-symbol', 'Token symbol').text}</Text>
                <TextInput
                  {...fieldLabel('token-symbol', 'Token symbol').input}
                  value={manualSymbol}
                  onChangeText={setManualSymbol}
                  placeholder={tx('Symbol (e.g. MKR)')}
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={MAX_SYMBOL_LENGTH}
                  style={[
                    styles.input,
                    { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
                  ]}
                />
                <Text {...fieldLabel('token-name', 'Token name (optional)').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('token-name', 'Token name (optional)').text}</Text>
                <TextInput
                  {...fieldLabel('token-name', 'Token name (optional)').input}
                  value={manualName}
                  onChangeText={setManualName}
                  placeholder={tx('For example Maker')}
                  placeholderTextColor={theme.textMuted}
                  autoCorrect={false}
                  maxLength={MAX_NAME_LENGTH}
                  style={[
                    styles.input,
                    { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
                  ]}
                />
              </View>
            ) : null}
            <View style={styles.previewButtons}>
              <Button
                title="Add token"
                onPress={() => void confirmAdd()}
                disabled={effectiveSymbol === ''}
                style={styles.previewButton}
              />
              <Button
                title="Cancel"
                variant="secondary"
                onPress={resetForm}
                style={styles.previewButton}
              />
            </View>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 28 };

const styles = StyleSheet.create({
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: typeScale.title3.fontWeight,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  tokenInfo: {
    flex: 1,
    gap: 3,
  },
  tokenSymbol: {
    fontSize: typeScale.headline.fontSize,
    fontWeight: typeScale.headline.fontWeight,
  },
  tokenName: {
    fontSize: typeScale.footnote.fontSize,
  },
  tokenAddress: {
    fontSize: typeScale.caption.fontSize,
    fontVariant: ['tabular-nums'],
  },
  rowButtons: {
    gap: 6,
  },
  removeButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: typeScale.body.fontSize,
  },
  error: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  previewCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  previewTitle: {
    fontSize: typeScale.headline.fontSize,
    fontWeight: typeScale.headline.fontWeight,
  },
  previewMeta: {
    fontSize: typeScale.footnote.fontSize,
  },
  manualBlock: {
    gap: 10,
  },
  previewButtons: {
    flexDirection: 'row',
    gap: 10,
  },
  previewButton: {
    flex: 1,
  },
  untrackedTag: {
    fontSize: typeScale.tag.fontSize,
    fontWeight: typeScale.tag.fontWeight,
    letterSpacing: 0.6,
  },
});

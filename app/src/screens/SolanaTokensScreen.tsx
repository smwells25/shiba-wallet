import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { layout, typeScale } from '../theme-tokens';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { formatAssetId } from '@shiba-wallet/core';
import type { FungibleAsset } from '@shiba-wallet/core';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, screenStyle, useFieldLabels } from '../components';
import { NoEndpointError, getEndpoint, withEndpoint } from '../config/networks';
import { OfflineNotice, TechnicalDetail, describeNetworkError } from '../wallet/connectivity';
import { useTheme } from '../theme';
import { usePrefs } from '../wallet/PrefsContext';
import { solanaTokenSendLinkHint, solanaTokenSendLinkText } from '../a11y';
import { useWallet } from '../wallet/WalletContext';
import { useSplTokens } from '../wallet/useSplTokens';
import { SolanaDevnetBanner } from '../components/SolanaDevnetBanner';
import { addSolanaToken, listSolanaTokens, removeSolanaToken } from '../wallet/tokens';
import { cleanTokenText, TOKEN_NAME_MAX, TOKEN_SYMBOL_MAX } from '../wallet/token-discovery';
import {
  SOLANA_SLOT_CHAIN_ID,
  previewMint,
  solanaClient,
  solanaNetworkLabel,
  splSendGate,
  splManageBalanceLine,
  splManageRowSpokenLabel,
  splSendLinkShown,
  splTokensFeeSentence,
  tokenProgramLabel,
  splTransferFeeLine,
  trackPrompt,
  trackedAssetFor,
  type MintPreview,
} from '../wallet/spl-tokens';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';

type Props = NativeStackScreenProps<RootStackParamList, 'SolanaTokens'>;

/**
 * Solana tokens (phase 24 item 1, feature 43): the tracked list of the
 * network serving the Solana slot (Solana mainnet, or Solana devnet while
 * Settings → Developer → "Use Solana devnet" is on) and adding a token by
 * its MINT address. The mint is read and classified by the engine
 * (wallet/spl-tokens.ts previewMint → readMintProfile): its decimals always
 * come from the mint, its symbol and name from the mint's own metadata or
 * its Metaplex record (else from the engine's known-token table for that
 * exact mint, else typed by the user), and a mint whose class the engine
 * refuses to send can still be tracked — the confirmation and the Home row
 * say it cannot be sent, in the engine's own words. Nothing is tracked
 * without the Track confirmation naming the full mint.
 */
export function SolanaTokensScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { solanaDevnet, hideAmounts } = usePrefs();
  const { accounts, activeAccount } = useWallet();
  const [network, setNetwork] = useState<string | null>(null);
  const [tokens, setTokens] = useState<FungibleAsset[]>([]);
  const [mintText, setMintText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; technical: string | null } | null>(null);
  const [preview, setPreview] = useState<MintPreview | null>(null);
  const [manualSymbol, setManualSymbol] = useState('');
  const [manualName, setManualName] = useState('');

  // The list belongs to the network the Solana endpoint serves right now. It
  // is read again after a change (version) and when Solana devnet is
  // switched in Settings (solanaDevnet).
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const endpoint = await getEndpoint(SOLANA_SLOT_CHAIN_ID);
      const chain = endpoint?.network.chainId ?? null;
      const list = chain ? await listSolanaTokens(chain) : [];
      if (!cancelled) {
        setNetwork(chain);
        setTokens(list);
      }
    })().catch(() => {
      if (!cancelled) setTokens([]);
    });
    return () => {
      cancelled = true;
    };
  }, [version, solanaDevnet]);

  // Each row's balance, read exactly as Home reads it (useSplTokens: the
  // associated token account through the slot's endpoint), so Send is offered
  // by the same rule as Home's "Send <SYM>" link (spl-tokens.ts
  // splSendLinkShown): hidden at a 0 balance, before the balance is read, on a
  // read error, a refused class or changed decimals (pass p24-recheck
  // finding 3: this screen offered Send for USDC at 0 while Home hid it). A
  // watch-only or multisig account has no Solana key here, so nothing is read.
  const noKey = activeAccount?.watchOnly === true || activeAccount?.multisig === true;
  const solanaOwner = noKey ? undefined : accounts.find((a) => a.chainId === SOLANA_SLOT_CHAIN_ID)?.address;
  const balances = useSplTokens(solanaOwner, solanaDevnet);
  const reloadBalances = balances.reload;
  useFocusEffect(
    useCallback(() => {
      void reloadBalances();
    }, [reloadBalances]),
  );
  // …and again after a token is tracked or removed here (version).
  useEffect(() => {
    if (version > 0) void reloadBalances();
  }, [version, reloadBalances]);

  const label = network ? solanaNetworkLabel(network) : 'Solana';
  useEffect(() => {
    navigation.setOptions({ title: t('splTokens.title', { network: label }) });
  }, [navigation, label]);

  const resetForm = () => {
    setMintText('');
    setPreview(null);
    setError(null);
    setManualSymbol('');
    setManualName('');
  };

  const lookUp = async () => {
    setError(null);
    setPreview(null);
    setBusy(true);
    try {
      const { value, endpoint } = await withEndpoint(SOLANA_SLOT_CHAIN_ID, async (ep) =>
        previewMint(solanaClient(ep.url), ep.network.chainId, mintText, tokens),
      );
      if (endpoint.network.chainId !== network) {
        setError({ message: tx('The Solana network changed while the mint was read. Read it again.'), technical: null });
        return;
      }
      setPreview(value);
    } catch (e) {
      if (e instanceof NoEndpointError) {
        setError({ message: tx('No Solana endpoint is configured. Set one in Settings first.'), technical: null });
      } else if (e instanceof Error && e.name === 'SplTokenRefusal') {
        setError({ message: e.message, technical: null });
      } else {
        const { title, detail, technical } = describeNetworkError(e, 'the mint');
        setError({ message: `${title}\n${detail}`, technical });
      }
    } finally {
      setBusy(false);
    }
  };

  const symbol = preview?.symbol ?? cleanTokenText(manualSymbol, TOKEN_SYMBOL_MAX) ?? '';
  const name = preview?.name ?? cleanTokenText(manualName, TOKEN_NAME_MAX) ?? '';

  const confirmTrack = () => {
    if (!preview || symbol === '' || preview.caip2 !== network) return;
    const prompt = trackPrompt(preview, symbol);
    Alert.alert(prompt.title, prompt.message, [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: prompt.confirm,
        onPress: () => {
          void (async () => {
            try {
              await addSolanaToken(trackedAssetFor(preview, symbol, name));
              resetForm();
              reload();
            } catch (e) {
              Alert.alert(tx('Not added'), e instanceof Error ? e.message : tx('Could not add this token.'));
            }
          })();
        },
      },
    ]);
  };

  const onRemove = (token: FungibleAsset) => {
    Alert.alert(
      t('tokens.remove.title', { symbol: token.symbol }),
      tx('This only stops tracking the token in this app. Your balance on the blockchain is not affected, and you can track the token again any time.'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Remove'),
          style: 'destructive',
          onPress: () => {
            void removeSolanaToken(formatAssetId(token.assetId)).then(reload);
          },
        },
      ],
    );
  };

  const sendRefusal = network ? splSendGate(network) : null;

  // iOS: the focused mint field is scrolled above the keyboard and the rest of
  // the form stays reachable by a drag (automaticallyAdjustKeyboardInsets; see
  // ImportKeyScreen.tsx; seen in the iOS Simulator, pass p29-B). Android
  // ignores the prop.
  return (
    <Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <SolanaDevnetBanner chainId={SOLANA_SLOT_CHAIN_ID} />
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          {t('tokens.trackedOn', { network: label })}
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          SPL Token and Token-2022 balances shown on Home under the Solana row. Solana mainnet and Solana devnet
          keep separate lists. The balance shown is the one in your associated token account, the account a send
          uses. {splTokensFeeSentence(network)}
          {solanaDevnet ? ' This is Solana devnet: its tokens have no value.' : ''}
        </Text>
        {sendRefusal ? <WarningBox>{sendRefusal}</WarningBox> : null}
        {tokens.length === 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>No tokens tracked. Add one below.</T></Text>
        ) : (
          tokens.map((token) => {
            // The balance as Home reads it (useSplTokens), only once it belongs to the network listed here.
            const rowState = balances.network === network ? balances.rows[formatAssetId(token.assetId)] : undefined;
            const balanceLine = splManageBalanceLine(rowState, token.symbol, hideAmounts);
            return (
            <View key={formatAssetId(token.assetId)} style={[styles.tokenRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
              {/* One element for the screen reader, read before Send and Remove (pass p24-solfix2 finding C). */}
              <View
                style={styles.tokenInfo}
                accessible
                accessibilityLabel={splManageRowSpokenLabel({
                  symbol: token.symbol,
                  name: token.name,
                  decimals: token.decimals,
                  mint: token.assetId.reference,
                  balanceLine,
                  balanceHidden: hideAmounts && rowState?.status === 'ok',
                })}
              >
                <Text style={[styles.tokenSymbol, { color: theme.text }]}>{token.symbol}</Text>
                <Text style={[styles.tokenName, { color: theme.textMuted }]} numberOfLines={1}>
                  {token.name} · {t('tokens.row.decimals', { count: token.decimals })}
                </Text>
                {/* The mint stays visible and selectable for copying, but a
                    selectable Text is its own clickable, long-clickable node
                    on Android (TextView.setTextIsSelectable), so TalkBack
                    stopped on it a second time right after the row and read
                    the 44 characters twice (pass p24-solhist finding 2). The
                    row's label already says the mint in full. The Staking
                    balance rows hide their selectable amount the same way. */}
                <Text
                  selectable
                  importantForAccessibility="no"
                  accessibilityElementsHidden
                  style={[styles.tokenAddress, { color: theme.textMuted }]}
                >
                  Mint {token.assetId.reference}
                </Text>
                {balanceLine !== null ? (
                  <Text style={[styles.tokenName, { color: theme.text }]} accessibilityLabel={hideAmounts && rowState?.status === 'ok' ? tx('Balance hidden') : undefined}>
                    {balanceLine}
                  </Text>
                ) : null}
              </View>
              <View style={styles.rowButtons}>
                {splSendLinkShown(rowState, sendRefusal === null) ? (
                  <Button
                    title="Send"
                    accessibilityLabel={solanaTokenSendLinkText(token.symbol, solanaNetworkLabel(token.assetId.chainId))}
                    accessibilityHint={solanaTokenSendLinkHint(token.symbol, solanaNetworkLabel(token.assetId.chainId))}
                    onPress={() => navigation.navigate('SolanaTokenSend', { assetId: formatAssetId(token.assetId) })}
                    style={styles.rowButton}
                  />
                ) : null}
                <Button
                  title="Remove"
                  accessibilityLabel={t('tokens.row.removeLabel', { symbol: token.symbol })}
                  variant="destructive"
                  onPress={() => onRemove(token)}
                  style={styles.rowButton}
                />
              </View>
            </View>
            );
          })
        )}
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Add a token</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('splTokens.add.intro', { network: label })}
        </Text>
        <OfflineNotice />
        <Text {...fieldLabel('spl-mint', 'Mint address').label} style={[styles.hint, { color: theme.textMuted }]}>
          {fieldLabel('spl-mint', 'Mint address').text}
        </Text>
        <TextInput
          {...fieldLabel('spl-mint', 'Mint address').input}
          value={mintText}
          onChangeText={(text) => {
            setMintText(text);
            setPreview(null);
            setError(null);
          }}
          placeholder={tx('Base58 text')}
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
        />
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.danger }]}>
            {error.message}
          </Text>
        ) : null}
        {error ? <TechnicalDetail text={error.technical} /> : null}
        {busy ? (
          <ActivityIndicator size="small" color={theme.textMuted} />
        ) : preview === null ? (
          <Button title="Read the mint" onPress={() => void lookUp()} disabled={mintText.trim() === '' || network === null} />
        ) : null}

        {preview && preview.caip2 === network ? (
          <View style={[styles.previewCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text accessibilityRole="header" style={[styles.previewTitle, { color: theme.text }]}>
              {preview.symbol ?? tx('Symbol unavailable')}
              {preview.name && preview.name !== preview.symbol ? ` — ${preview.name}` : ''}
            </Text>
            <Text selectable style={[styles.tokenAddress, { color: theme.textMuted }]}>{tx('Mint')} {preview.mint}</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {tokenProgramLabel(preview.profile.program)} · {t('splTokens.preview.decimals', { count: preview.decimals })}
            </Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {preview.symbolSource === 'metadata'
                ? tx('Name and symbol: from the mint’s on-chain metadata.')
                : preview.symbolSource === 'known'
                  ? tx('Name and symbol: from this wallet’s list of issuer-documented tokens (no on-chain record names this mint).')
                  : localize(preview.profile.metadataNote ?? 'No on-chain name or symbol was found for this mint.')}
            </Text>
            {preview.transferFee ? (
              <Text style={[styles.hint, { color: theme.text }]}>
                {splTransferFeeLine(preview.transferFee, preview.decimals, preview.symbol)}
              </Text>
            ) : null}
            {preview.lookAlike ? <WarningBox>{t('splTokens.preview.lookAlike', { warning: preview.lookAlike })}</WarningBox> : null}
            {preview.sendRefusal ? (
              <WarningBox>{t('splTokens.preview.sendRefusal', { reason: preview.sendRefusal })}</WarningBox>
            ) : null}
            {preview.profile.classification.notes.map((note) => (
              <Text key={note} style={[styles.hint, { color: theme.text }]}>
                {note}
              </Text>
            ))}
            {preview.symbol === null ? (
              <View style={styles.manualBlock}>
                <Text {...fieldLabel('spl-symbol', 'Token symbol').label} style={[styles.hint, { color: theme.textMuted }]}>
                  {fieldLabel('spl-symbol', 'Token symbol').text}
                </Text>
                <TextInput
                  {...fieldLabel('spl-symbol', 'Token symbol').input}
                  value={manualSymbol}
                  onChangeText={setManualSymbol}
                  placeholder={tx('For example ABC')}
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={TOKEN_SYMBOL_MAX}
                  style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background }]}
                />
                <Text {...fieldLabel('spl-name', 'Token name (optional)').label} style={[styles.hint, { color: theme.textMuted }]}>
                  {fieldLabel('spl-name', 'Token name (optional)').text}
                </Text>
                <TextInput
                  {...fieldLabel('spl-name', 'Token name (optional)').input}
                  value={manualName}
                  onChangeText={setManualName}
                  placeholder={tx('For example Example Coin')}
                  placeholderTextColor={theme.textMuted}
                  autoCorrect={false}
                  maxLength={TOKEN_NAME_MAX}
                  style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background }]}
                />
              </View>
            ) : null}
            <View style={styles.previewButtons}>
              <Button title="Track" onPress={confirmTrack} disabled={symbol === ''} style={styles.previewButton} />
              <Button title="Cancel" variant="secondary" onPress={resetForm} style={styles.previewButton} />
            </View>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 28 };

const styles = StyleSheet.create({
  section: { gap: 12 },
  sectionTitle: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  tokenRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, padding: 14, gap: 12 },
  tokenInfo: { flex: 1, gap: 3 },
  tokenSymbol: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  tokenName: { fontSize: typeScale.footnote.fontSize },
  tokenAddress: { fontSize: typeScale.caption.fontSize, fontVariant: ['tabular-nums'] },
  rowButtons: { gap: 6 },
  rowButton: { paddingVertical: 8, paddingHorizontal: 12 },
  input: { borderRadius: 10, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 12, fontSize: typeScale.body.fontSize },
  previewCard: { borderRadius: 12, borderWidth: 1, padding: 14, gap: 10 },
  previewTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  manualBlock: { gap: 10 },
  previewButtons: { flexDirection: 'row', gap: 10 },
  previewButton: { flex: 1 },
});

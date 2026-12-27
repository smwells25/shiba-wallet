import { useCallback, useEffect, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import type { SettingsSectionId } from '../../navigation';
import { Button, useFieldLabels } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { localize, t, tx } from '../../i18n/index';
import { localDateLabel } from '../../config/dates';
import { NetworkEndpoint, resetEndpoint, setEndpointOverride } from '../../config/networks';
import { describeDefaultChoice, describeDefaultFallbackNote } from '../../config/endpoint-probe';
import { INSECURE_ENDPOINT_MESSAGE } from '../../config/endpoint-url';
import { useTheme } from '../../theme';
import type { ChainAccount } from '../../wallet/WalletContext';
import {
  BLOCKBOOK_API_KEY_HEADER,
  clearBlockbookConfig,
  getBlockbookConfig,
  setBlockbookEndpoint,
  type BlockbookConfig,
} from '../../wallet/blockbook';
import { confirmClear, ignoredUrlStatus } from './fields';
import { styles } from './styles';

/**
 * One chain's endpoint row: shows the effective URL (default or override)
 * and expands into an inline editor with save / reset-to-default. Inline
 * TextInput rather than Alert.prompt because the latter is iOS-only.
 */
function EndpointRow({
  endpoint,
  onChanged,
}: {
  endpoint: NetworkEndpoint;
  onChanged: () => void;
}) {
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const { network, url, isOverride, defaultChoice } = endpoint;
  // Which default candidate is active ("default (2 of 2: host)") and, when
  // the primary failed its probe, a short plain-language note. In-memory
  // state from config/networks.ts; nothing new is stored.
  const tag = isOverride ? t('settings.endpoint.tag.custom') : defaultChoice ? describeDefaultChoice(defaultChoice) : t('settings.endpoint.tag.default');
  const fallbackNote =
    !isOverride && defaultChoice
      ? describeDefaultFallbackNote(defaultChoice, network.defaultUrls)
      : null;

  const beginEdit = () => {
    setDraft(url ?? '');
    setEditing(true);
  };

  const save = async () => {
    try {
      await setEndpointOverride(network.chainId, draft);
      setEditing(false);
      onChanged();
    } catch (e) {
      Alert.alert(tx('Invalid endpoint'), e instanceof Error ? localize(e.message) : tx('Could not save.'));
    }
  };

  const reset = async () => {
    await resetEndpoint(network.chainId);
    setEditing(false);
    onChanged();
  };

  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, { color: theme.text }]}>{network.label}</Text>
        {/* No line limit: the tag names the default endpoint's host, which a
            long test-network host would otherwise cut off; it wraps instead. */}
        <Text style={[styles.endpointTag, { color: theme.textMuted }]}>{tag}</Text>
      </View>
      {editing ? (
        <View style={styles.endpointEditor}>
          <Text {...fieldLabel('endpoint-url', t('settings.endpoint.urlCaption', { network: network.label })).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('endpoint-url', t('settings.endpoint.urlCaption', { network: network.label })).text}</Text>
          <TextInput
            {...fieldLabel('endpoint-url', t('settings.endpoint.urlCaption', { network: network.label })).input}
            value={draft}
            onChangeText={setDraft}
            placeholder="https://…"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={[
              styles.endpointInput,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
            ]}
          />
          <View style={styles.endpointButtons}>
            <Button title="Save" onPress={() => void save()} style={styles.endpointButton} />
            <Button
              title="Cancel"
              variant="secondary"
              onPress={() => setEditing(false)}
              style={styles.endpointButton}
            />
          </View>
          {(isOverride || endpoint.ignoredReason !== undefined || network.defaultUrls.length > 0) && (
            <Button
              title="Reset to default"
              variant="secondary"
              onPress={() =>
                isOverride || endpoint.ignoredReason !== undefined
                  ? confirmClear(t('settings.clear.customEndpoint', { network: network.label }), () => void reset())
                  : void reset()
              }
            />
          )}
        </View>
      ) : (
        <View style={styles.endpointEditor}>
          <Text style={[styles.endpointUrl, { color: theme.textMuted }]} numberOfLines={2}>
            {url ?? tx('Not configured')}
          </Text>
          {!url && network.note ? (
            <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{localize(network.note)}</Text>
          ) : null}
          {endpoint.ignoredReason ? (
            <Text style={[styles.endpointNote, { color: theme.warningText }]}>
              {ignoredUrlStatus(
                endpoint.ignoredReason,
                tx('The default endpoint is used instead; Edit, then Reset to default, removes it.'),
              )}
            </Text>
          ) : null}
          {fallbackNote ? (
            <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{fallbackNote}</Text>
          ) : null}
          <Button title="Edit" variant="secondary" accessibilityLabel={t('settings.endpoint.editLabel', { network: network.label })} onPress={beginEdit} />
        </View>
      )}
    </View>
  );
}

/**
 * The endpoint row for a Blockbook-served chain (Dogecoin): base URL plus
 * an optional API key, saved together behind mandatory verification — the
 * save button runs a live UTXO query for the wallet's own address through
 * the exact request the engine's transport makes, and nothing persists
 * unless it answers with the Blockbook array shape
 * (../wallet/blockbook.ts refuses otherwise). The API key is stored in
 * AsyncStorage on this device only and is sent solely to the configured
 * host, as the api-key request header (BLOCKBOOK_API_KEY_HEADER).
 */
function BlockbookRow({
  endpoint,
  walletAddress,
  onChanged,
}: {
  endpoint: NetworkEndpoint;
  walletAddress: string | null;
  onChanged: () => void;
}) {
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { network } = endpoint;
  const [config, setConfig] = useState<BlockbookConfig | null>(null);
  const [editing, setEditing] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [verifying, setVerifying] = useState(false);

  const reload = useCallback(() => {
    getBlockbookConfig(network.chainId).then(setConfig, () => setConfig(null));
  }, [network.chainId]);

  useEffect(reload, [reload]);

  const beginEdit = () => {
    setUrlDraft(config?.url ?? '');
    setKeyDraft(config?.apiKey ?? '');
    setEditing(true);
  };

  const save = async () => {
    setVerifying(true);
    try {
      if (!walletAddress) {
        throw new Error(tx('No wallet address is available to verify the endpoint with.'));
      }
      await setBlockbookEndpoint(network.chainId, urlDraft, keyDraft, walletAddress);
      setEditing(false);
      reload();
      onChanged();
    } catch (e) {
      Alert.alert(
        tx('Not saved — verification failed'),
        e instanceof Error ? localize(e.message) : tx('Verification failed.'),
      );
    } finally {
      setVerifying(false);
    }
  };

  const clear = async () => {
    await clearBlockbookConfig(network.chainId);
    setEditing(false);
    reload();
    onChanged();
  };

  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, { color: theme.text }]}>{network.label}</Text>
        <Text style={[styles.endpointTag, { color: theme.textMuted }]}>
          {config?.url ? 'blockbook' : tx('not set')}
        </Text>
      </View>
      {editing ? (
        <View style={styles.endpointEditor}>
          <Text accessibilityLabel={tx('Blockbook base URL')} {...fieldLabel('blockbook-url', 'Blockbook base URL').label} style={[styles.aaFieldLabel, { color: theme.textMuted }]}><T>Blockbook base URL</T></Text>
          <TextInput
            {...fieldLabel('blockbook-url', 'Blockbook base URL').input}
            value={urlDraft}
            onChangeText={setUrlDraft}
            placeholder="https://…"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={[
              styles.endpointInput,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
            ]}
          />
          <Text accessibilityLabel={tx('API key (optional)')} {...fieldLabel('blockbook-key', 'API key (optional)').label} style={[styles.aaFieldLabel, { color: theme.textMuted }]}>
            <T>API key (optional)</T>
          </Text>
          <TextInput
            {...fieldLabel('blockbook-key', 'API key (optional)').input}
            value={keyDraft}
            onChangeText={setKeyDraft}
            placeholder={tx('Provider API key, if required')}
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.endpointInput,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
            ]}
          />
          <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
            {t('settings.blockbook.keyNote', { header: BLOCKBOOK_API_KEY_HEADER, symbol: network.symbol })}
          </Text>
          {verifying ? (
            <Text style={[styles.aaStatus, { color: theme.textMuted }]}>
              <T>Verifying before saving…</T>
            </Text>
          ) : (
            <View style={styles.endpointButtons}>
              <Button title="Verify & save" onPress={() => void save()} style={styles.endpointButton} />
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => setEditing(false)}
                style={styles.endpointButton}
              />
            </View>
          )}
        </View>
      ) : (
        <View style={styles.endpointEditor}>
          <Text style={[styles.endpointUrl, { color: theme.textMuted }]} numberOfLines={2}>
            {config?.url ?? tx('Not configured')}
          </Text>
          {config?.url ? (
            <Text style={[styles.aaVerified, { color: theme.success }]}>
              {t('settings.blockbook.verified', { date: localDateLabel(config.verifiedAt) })}{' '}
              {config.apiKey ? tx('API key set.') : tx('No API key.')}
            </Text>
          ) : config?.ignoredUrlReason ? (
            <Text style={[styles.endpointNote, { color: theme.warningText }]}>
              {ignoredUrlStatus(config.ignoredUrlReason, tx('Clear removes it.'))}
            </Text>
          ) : network.note ? (
            <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{localize(network.note)}</Text>
          ) : null}
          <View style={styles.endpointButtons}>
            <Button title="Edit" variant="secondary" accessibilityLabel={t('settings.blockbook.editLabel', { network: network.label })} onPress={beginEdit} style={styles.endpointButton} />
            {config?.url || config?.ignoredUrlReason ? (
              <Button
                title="Clear"
                variant="secondary"
                accessibilityLabel={t('settings.blockbook.clearLabel', { network: network.label })}
                onPress={() => confirmClear(t('settings.clear.blockbook', { network: network.label }), () => void clear())}
                style={styles.endpointButton}
              />
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Settings → Network endpoints: one row per chain. It reports where it is
 * laid out (`onSectionLayout`), so the screen can open at it.
 */
export function NetworkEndpointsSection({
  onSectionLayout,
  endpoints,
  accounts,
  reloadEndpoints,
}: {
  onSectionLayout: (id: SettingsSectionId, y: number) => void;
  endpoints: readonly NetworkEndpoint[];
  accounts: readonly ChainAccount[];
  reloadEndpoints: () => void;
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
      <View style={styles.section} onLayout={(e) => onSectionLayout('network-endpoints', e.nativeEvent.layout.y)}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Network endpoints</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          Where balances are fetched from and where transactions are
          broadcast. Endpoint URLs are public configuration; Dogecoin&apos;s
          Blockbook endpoint may additionally need a provider API key,
          which is stored only on this device and sent only to that host.
          Balances refresh with the new endpoint on the next
          pull-to-refresh. Without a custom endpoint, each chain uses the
          first of its built-in public defaults that answers; if that one
          stops answering, the next is tried automatically.
          </T>{' '}
          {localize(INSECURE_ENDPOINT_MESSAGE)}
        </Text>
        {endpoints.map((endpoint) =>
          endpoint.network.kind === 'blockbook' ? (
            <BlockbookRow
              key={endpoint.network.chainId}
              endpoint={endpoint}
              walletAddress={
                accounts.find((a) => a.chainId === endpoint.forChainId)?.address ?? null
              }
              onChanged={reloadEndpoints}
            />
          ) : (
            <EndpointRow
              key={endpoint.network.chainId}
              endpoint={endpoint}
              onChanged={reloadEndpoints}
            />
          ),
        )}
      </View>
  );
}

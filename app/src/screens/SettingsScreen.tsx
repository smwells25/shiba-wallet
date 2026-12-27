import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Pressable, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { ScrollView } from '../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RootStackParamList, SettingsSectionId } from '../navigation';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import { Button, WarningBox, WordGrid, screenStyle, switchColors, useFieldLabels } from '../components';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { LANGUAGE_CHOICES, localize, t, tx, type LanguageChoice, type StringId } from '../i18n/index';
import { appLanguage } from '../i18n/app-language';
import {
  readinessEnforcementText,
  readinessEvidenceText,
  readinessHintText,
  readinessIntroText,
  readinessReasonText,
  readinessRowNoteText,
  readinessSolanaDevnetText,
  readinessStatusText,
  readinessTitleText,
} from '../i18n/readiness-text';
import { localDateLabel } from '../config/dates';
import { AccountsSection } from '../components/AccountsSection';
import { RecordsBackupSection } from './RecordsBackupSection';
import { NotificationSettingsSection } from '../components/NotificationScheduler';
import {
  NetworkEndpoint,
  getAllEndpoints,
  getEndpoint,
  resetEndpoint,
  setEndpointOverride,
} from '../config/networks';
import { type NetworkDefault } from '../config/defaults';
import { describeDefaultChoice, describeDefaultFallbackNote } from '../config/endpoint-probe';
import { INSECURE_ENDPOINT_MESSAGE } from '../config/endpoint-url';
import { AUTO_LOCK_CHOICES } from '../config/prefs';
import {
  EVM_MAINNET,
  EVM_PROFILES,
  EVM_TEST_PROFILES,
  l1CostInGasNote,
  type EvmChainProfile,
  type EvmNetworkChoice,
  type TestNetworkId,
  evmProfileByCaip2,
  isCustomNetworkId,
} from '../config/evm-chain';
import {
  CUSTOM_NATIVE_DECIMALS,
  CUSTOM_NETWORK_CHAIN_ID_PLACEHOLDER,
  CUSTOM_NETWORK_NAME_PLACEHOLDER,
  CUSTOM_NETWORKS_READ_ONLY_MESSAGE,
  NATIVE_SYMBOL_NOTE,
  addCustomNetwork,
  blockTimeLine,
  customNetworkNoteText,
  developerTestNetworkHint,
  describeRemoval,
  loadCustomNetworks,
  removalConfirmationText,
  removeCustomNetwork,
  resetCustomNetworks,
  supersededCustomNetworkNote,
  testNetworkTickNote,
  testNetworkLabelsShown,
  supersededCustomNetworks,
  type CustomNetworkRecord,
} from '../wallet/custom-networks';

import {
  FEATURE_READINESS,
  readinessGate,
  readinessRefusal,
  type FeatureReadiness,
  type PhraseProtectionState,
} from '../config/readiness';
import { useTheme, type Theme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { bitcoinSignetText } from '../wallet/bitcoin-signet';
import {
  SCREEN_PROTECTION_ALWAYS_NOTE,
  SCREEN_PROTECTION_PLATFORM_NOTE,
  SCREEN_PROTECTION_SWITCH_LABEL,
  SCREEN_PROTECTION_TITLE,
  appScreenProtection,
  describeScreenProtectionStatus,
} from '../wallet/screen-protection';
import { localAuthAvailable, requireLocalAuth } from '../wallet/biometric';
import { WIPE_CHECK_TARGET, wipeAfterDeviceCheck } from './settings/wipe-flow';
import { storageProtection, upgradePhraseProtection, type StorageProtection } from '../wallet/storage';
import {
  PROTECT_BUTTON_TITLE,
  protectConfirmMessage,
  PROTECT_CONFIRM_TITLE,
  describeProtectionStatus,
  describeRevealFailure,
  describeUpgradeOutcome,
} from '../wallet/phrase-protection-copy';
import {
  AA_ACCOUNT_TYPES,
  bundlerVerifiedLine,
  kernelDeploymentNote,
  KERNEL_PREFILL,
  aaAccountTypeLabel,
  aaKernelPrefillFor,
  clearAaBundlerUrl,
  clearAaFactory,
  getAaConfig,
  setAaBundlerUrl,
  setAaFactory,
  setAaKernelFactory,
  setAaPaymaster,
  clearAaPaymaster,
  maskUrlForDisplay,
  type AaAccountType,
  type AaChainConfig,
} from '../wallet/aa';
import {
  WC_PROJECT_ID_CLEAR_A11Y_LABEL,
  WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE,
  WC_PROJECT_ID_CLEAR_CONFIRM_TITLE,
  WC_PROJECT_ID_CLEAR_LABEL,
  clearWcProjectId,
  getWcProjectIdSetting,
  setWcProjectId,
  wcProjectIdStatusLine,
  type WcProjectIdSetting,
} from '../wallet/walletconnect';
import {
  clearIndexerUrl,
  getIndexerConfig,
  setIndexerUrl,
  type IndexerConfig,
} from '../wallet/indexer';
import {
  clearNftIndexerUrl,
  getNftIndexerConfig,
  setNftIndexerUrl,
  type NftIndexerConfig,
} from '../wallet/nfts';
import { clearSwapApiKey, getSwapConfig, setSwapApiKey, type SwapConfig } from '../wallet/swap';
import {
  clearPriceDemoKey,
  getPriceConfig,
  setPriceDemoKey,
  type PriceConfig,
} from '../wallet/prices';
import {
  BLOCKBOOK_API_KEY_HEADER,
  clearBlockbookConfig,
  getBlockbookConfig,
  setBlockbookEndpoint,
  type BlockbookConfig,
} from '../wallet/blockbook';
import {
  EVM_CHAIN_ID,
  MINIMUM_FEE_REHEARSAL_HINT,
  MINIMUM_FEE_REHEARSAL_SWITCH_LABEL,
  minimumFeeRehearsalArmed,
  minimumFeeRehearsalOffered,
  setMinimumFeeRehearsal,
  subscribeMinimumFeeRehearsal,
} from '../wallet/send';
import { exportAllRecordsText, loadRecoveryRecords } from '../wallet/recovery';
import { passkeyGateNow } from '../wallet/passkey-native';
import { PASSKEY_AUDIT_NOTE, PASSKEY_EXPLANATION, PASSKEY_SELF_CALL_RISK } from '../wallet/passkeys';
import { settingsTokensFeeSentence } from '../wallet/token-gas';
import { MULTISIG_LIST_HINT } from '../wallet/watch-only';
import {
  SPENDING_HONESTY_SENTENCE,
  SPENDING_SECTION_TITLE,
  SPENDING_SETTINGS_HINT,
  listSpendingScopes,
} from '../wallet/spending-policy';
import { MULTISIG_SETTINGS_BLURB } from '../wallet/multisig';
import { PassphraseField, PinPad } from '../components/LockGate';
import { AUTO_LOCK_HINT_WITH_PASSPHRASE, AUTO_LOCK_HINT_WITH_PIN } from '../wallet/lock';
import { PinCostMeasurement } from '../components/PinCostMeasurement';
import { TechnicalDetail } from '../wallet/connectivity';
import { pinCostMeasurementOffered } from '../wallet/pin-cost';
import {
  navigationBarOutcomeLine,
  navigationBarStyleOutcome,
  subscribeNavigationBarStyleOutcome,
} from '../wallet/navigation-bar';
import { NOTIFICATIONS_SECTION_TITLE, appNotifications } from '../wallet/notifications';
import { LOCK_KINDS, mismatchMessage, newLockSecretRefusal, sameLockSecret, type LockKind } from '../wallet/pin';
import {
  APP_LOCK_BACKUP_NOTE,
  APP_LOCK_KIND_CHOICES,
  APP_LOCK_KIND_CHOICE_LABEL,
  APP_LOCK_OFF_STATUS,
  APP_LOCK_SWITCH_LABEL,
  AUTO_LOCK_WITH_PASSPHRASE_NOTE,
  AUTO_LOCK_WITH_PIN_NOTE,
  DURESS_FUNDING_NOTE,
  DURESS_MUST_DIFFER,
  LOCK_SAME_KIND_NOTE,
  LOCK_STRENGTH_NOTE,
  NOTIFICATIONS_OFF_WITH_PASSPHRASE,
  NOTIFICATIONS_OFF_WITH_PIN,
  PASSPHRASE_ADVICE,
  PASSPHRASE_KEYBOARD_NOTE,
  PASSPHRASE_NO_COPY_NOTE,
  PIN_BACKUP_MISMATCH,
  PIN_BACKUP_PROMPT,
  SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE,
  SCREEN_PROTECTION_WITH_PIN_NOTE,
  appLockKind,
  backupCheckLabel,
  createBackupFieldsReveal,
  backupCheckPositions,
  backupWordsMatch,
  lockCopy,
  wipeWithLockNote,
} from '../wallet/duress';

/**
 * The chains where the pinned Kernel v3.3 addresses were checked on-chain
 * (config/evm-chain.ts kernelV33Verified), as a plain list for the AA
 * pre-fill note: "Ethereum mainnet, Ethereum Sepolia and Base Sepolia".
 */
const KERNEL_VERIFIED_CHAINS_TEXT = (() => {
  const names = EVM_PROFILES.filter((p) => p.kernelV33Verified).map((p) =>
    p.testnet ? p.label : `${p.label} mainnet`,
  );
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
})();

/**
 * Status line for a stored endpoint URL that fails the https rule on read
 * (saved before the rule existed): the app does not use it, and the user
 * removes it explicitly. `reason` is the stored value's refusal message
 * from config/endpoint-url.ts.
 */
function ignoredUrlStatus(reason: string, removeHint: string): string {
  return t('settings.ignoredUrl', { reason: localize(reason), hint: removeHint });
}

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
 * One editable AA field (bundler URL or factory address) with mandatory
 * save-time verification: the save button runs the checks and the value is
 * only persisted when they pass (../wallet/aa.ts refuses otherwise), so a
 * displayed value is always a verified one.
 */
/**
 * One feature of the mainnet readiness table (config/readiness.ts): its
 * status chip, the plain reason, the checklist ids behind it, and whether
 * this build enforces the status.
 */
function ReadinessRow({
  feature,
  phrase,
  theme,
}: {
  feature: FeatureReadiness;
  /** This phone's phrase storage, so the reason never contradicts the protection section. */
  phrase: PhraseProtectionState;
  theme: Theme;
}) {
  // The checklist ids are for reviewers: collapsed behind one line.
  const [showDetails, setShowDetails] = useState(false);
  const { t } = useI18n();
  const chip =
    feature.status === 'mainnet-ok'
      ? { color: theme.success, border: theme.success, background: theme.card }
      : feature.status === 'testnet-only'
        ? { color: theme.onTestnetFill, border: theme.testnetFill, background: theme.testnetFill }
        : { color: theme.warningText, border: theme.warningBorder, background: theme.warningSurface };
  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, styles.readinessTitle, { color: theme.text }]}>{readinessTitleText(feature)}</Text>
        <View style={[styles.readinessChip, { borderColor: chip.border, backgroundColor: chip.background }]}>
          <Text style={[styles.readinessChipText, { color: chip.color }]}>{readinessStatusText(feature.status)}</Text>
        </View>
      </View>
      {/* Through the string table (phase 22 item 6): in English each line is
          exactly what readinessDisplayReason, READINESS_STATUS_LABEL and
          readinessEvidenceLine give (scripts/check-i18n.mjs). */}
      <Text style={[styles.hint, { color: theme.text }]}>{readinessReasonText(feature, phrase)}</Text>
      <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{readinessEnforcementText(feature)}</Text>
      {readinessRowNoteText(feature) !== null ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{readinessRowNoteText(feature)}</Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showDetails }}
        accessibilityLabel={t('readiness.details')}
        onPress={() => setShowDetails((v) => !v)}
        hitSlop={8}
      >
        <Text style={[styles.endpointNote, { color: theme.accent }]}>
          {showDetails ? t('readiness.details.hide') : t('readiness.details.show')}
        </Text>
      </Pressable>
      {showDetails ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{readinessEvidenceText(feature)}</Text>
      ) : null}
    </View>
  );
}

/**
 * Asks before a stored endpoint, key or address is removed (phase 11 item 6
 * finding F10): Clear is one tap away from Edit, and getting a verified
 * value back means pasting and verifying it again.
 */
function confirmClear(what: string, onConfirm: () => void) {
  Alert.alert(
    t('settings.clear.title', { what }),
    tx('It is removed from this phone. To use it again you will need to paste it and verify it again.'),
    [
      { text: tx('Cancel'), style: 'cancel' },
      { text: tx('Clear'), style: 'destructive', onPress: onConfirm },
    ],
  );
}

function AaField({
  label,
  placeholder,
  value,
  statusLine,
  ignoredReason = null,
  prefill = null,
  prefillNote = null,
  onSave,
  onClear,
  saveLabel = 'Verify & save',
  locked = false,
  clearable,
  clearControl,
}: {
  label: string;
  placeholder: string;
  value: string | null;
  /** Verification status for the stored value (shown when configured). */
  statusLine: string | null;
  /**
   * Set when a URL is stored but fails the https rule on read, so `value`
   * is null: the refusal reason, shown as a warning status line with the
   * Clear button (the only way the stored value is removed).
   */
  ignoredReason?: string | null;
  /**
   * Pinned default the editor starts from when no value is stored yet
   * (phase 4 item 6: the verified Sepolia factory). Saving still runs the
   * full verification — a prefill is a convenience, never a bypass.
   */
  prefill?: string | null;
  /** Explanatory line shown under the editor when the prefill was used. */
  prefillNote?: string | null;
  /** Verifies and persists; throws with a plain message on any failure. */
  onSave: (draft: string) => Promise<void>;
  onClear: () => Promise<void>;
  /** Button label; override when onSave does no network verification. */
  saveLabel?: string;
  /**
   * True when the mainnet readiness table does not allow this setting on
   * this network: Edit is switched off (Clear still works). The setters
   * refuse too, so this is presentation only.
   */
  locked?: boolean;
  /**
   * Whether the remove button is offered. Defaults to "a value or an
   * ignored value is stored"; set it when the shown value can be a
   * built-in default that there is nothing to remove for.
   */
  clearable?: boolean;
  /**
   * Wording of the remove button and its confirmation, for a field whose
   * removal brings back a built-in default rather than leaving nothing.
   * Defaults to "Clear" and the shared confirmClear text.
   */
  clearControl?: {
    label: string;
    accessibilityLabel: string;
    confirmTitle: string;
    confirmMessage: string;
  };
}) {
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [verifying, setVerifying] = useState(false);

  const save = async () => {
    setVerifying(true);
    try {
      await onSave(draft);
      setEditing(false);
    } catch (e) {
      Alert.alert(
        tx('Not saved — verification failed'),
        e instanceof Error ? localize(e.message) : tx('Verification failed.'),
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <View style={styles.aaField}>
      <Text accessibilityLabel={localize(label)} {...fieldLabel('aa', label).label} style={[styles.aaFieldLabel, { color: theme.textMuted }]}>{localize(label)}</Text>
      {editing ? (
        <View style={styles.endpointEditor}>
          <TextInput
            {...fieldLabel('aa', label).input}
            value={draft}
            onChangeText={setDraft}
            placeholder={localize(placeholder)}
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.endpointInput,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
            ]}
          />
          {prefill && draft === prefill && prefillNote ? (
            <Text style={[styles.aaVerified, { color: theme.textMuted }]}>{localize(prefillNote)}</Text>
          ) : null}
          {verifying ? (
            <Text style={[styles.aaStatus, { color: theme.textMuted }]}>
              <T>Verifying before saving…</T>
            </Text>
          ) : (
            <View style={styles.endpointButtons}>
              <Button title={saveLabel} onPress={() => void save()} style={styles.endpointButton} />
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
            {value ? maskUrlForDisplay(value) : tx('Not configured')}
          </Text>
          {value && statusLine ? (
            <Text style={[styles.aaVerified, { color: theme.success }]}>{localize(statusLine)}</Text>
          ) : null}
          {!value && ignoredReason ? (
            <Text style={[styles.aaVerified, { color: theme.warningText }]}>
              {ignoredUrlStatus(ignoredReason, tx('Clear removes it.'))}
            </Text>
          ) : null}
          <View style={styles.endpointButtons}>
            <Button
              title="Edit"
              variant="secondary"
              // "Edit the 0x API key", not a bare "Edit" (pass p20c finding 11).
              accessibilityLabel={t('settings.field.editLabel', { what: localize(label) })}
              disabled={locked}
              onPress={() => {
                // Start from the stored value, else the pinned prefill
                // (the verified Sepolia defaults in test mode).
                setDraft(value ?? prefill ?? '');
                setEditing(true);
              }}
              style={styles.endpointButton}
            />
            {(clearable ?? Boolean(value || ignoredReason)) ? (
              <Button
                title={clearControl?.label ?? 'Clear'}
                variant="secondary"
                accessibilityLabel={clearControl?.accessibilityLabel ?? t('settings.field.clearLabel', { what: localize(label) })}
                onPress={() =>
                  clearControl
                    ? Alert.alert(localize(clearControl.confirmTitle), localize(clearControl.confirmMessage), [
                        { text: tx('Cancel'), style: 'cancel' },
                        { text: clearControl.label, onPress: () => void onClear() },
                      ])
                    : confirmClear(localize(label), () => void onClear())
                }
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
 * AA configuration for one EVM chain: bundler URL + account type + factory
 * address, keyed by the ACTIVE chain's CAIP-2 id (network.chainId is
 * 'eip155:11155111' while Sepolia test mode is on, so mainnet and Sepolia
 * AA setups never share a key). The account type (phase 7 item 1) selects
 * which factory editor and which on-chain verification run: SimpleAccount
 * (docs/AA_STACK.md procedure; pre-filled in Sepolia mode with the pinned
 * factory from config/evm-chain.ts) or Kernel v3.3 (engine
 * verifyKernelDeployment; pre-filled on both networks with the engine's
 * KERNEL_V3_3 factory). Saving always re-runs the verification before
 * anything persists, and saving one type replaces the other. The bundler
 * URL has no prefill on purpose: bundler endpoints embed the user's API
 * key and stay runtime configuration, never shipped defaults.
 */
function AaChainRow({ network }: { network: NetworkDefault }) {
  const theme = useTheme();
  const { evmChain } = usePrefs();
  const [config, setConfig] = useState<AaChainConfig | null>(null);
  // The type whose editor is shown; starts at the stored type.
  const [selectedType, setSelectedType] = useState<AaAccountType | null>(null);

  const reload = useCallback(() => {
    getAaConfig(network.chainId).then(
      (c) => {
        setConfig(c);
        setSelectedType((prev) => prev ?? (c.factory ? c.accountType : 'kernel-v3.3'));
      },
      () => setConfig(null),
    );
  }, [network.chainId]);

  useEffect(reload, [reload]);

  // The device's local day of the stored UTC timestamp (config/dates.ts).
  const shortDate = (iso: string | null) => localDateLabel(iso);
  const simplePrefill = network.chainId === evmChain.caip2 ? evmChain.aaPrefill : null;
  const type: AaAccountType = selectedType ?? 'kernel-v3.3';
  // The stored factory belongs to the selected type only when the types match.
  const storedForType = config?.factory && config.accountType === type ? config : null;
  const otherTypeStored = config?.factory && config.accountType !== type ? config.accountType : null;
  // Mainnet readiness (config/readiness.ts): smart accounts and paymasters
  // are test-network only. The setters in aa.ts refuse on such a network;
  // here the editors are locked and the reason is shown.
  const typeGate = readinessGate(type === 'simple' ? 'simple-account' : 'kernel-smart-account', network.chainId);
  const kernelGate = readinessGate('kernel-smart-account', network.chainId);
  const simpleGate = readinessGate('simple-account', network.chainId);
  const paymasterGate = readinessGate('paymaster', network.chainId);
  const anyTypeAllowed = kernelGate === null || simpleGate === null;

  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, { color: theme.text }]}>{network.label}</Text>
        <Text style={[styles.endpointTag, { color: theme.textMuted }]}>
          {!anyTypeAllowed
            ? tx('test networks only')
            : config && config.bundlerUrl && config.factory
              ? t('settings.aa.ready', { type: localize(aaAccountTypeLabel(config.accountType)) })
              : tx('incomplete')}
        </Text>
      </View>
      {typeGate ? (
        <Text style={[styles.endpointNote, { color: theme.warningText }]}>
          {localize(typeGate.feature.reason)} {localize(typeGate.hint)}
        </Text>
      ) : null}
      <AaField
        label="Bundler URL (ERC-4337 RPC)"
        placeholder="https://…"
        value={config?.bundlerUrl ?? null}
        ignoredReason={config?.bundlerUrlIgnoredReason ?? null}
        locked={!anyTypeAllowed}
        statusLine={
          config?.bundlerUrl
            ? localize(bundlerVerifiedLine(config, network.label, shortDate(config.bundlerVerifiedAt)))
            : null
        }
        onSave={async (draft) => {
          await setAaBundlerUrl(network.chainId, draft);
          reload();
        }}
        onClear={async () => {
          await clearAaBundlerUrl(network.chainId);
          reload();
        }}
      />
      <Text accessibilityLabel={tx('Smart-account type')} style={[styles.aaFieldLabel, { color: theme.textMuted }]}><T>Smart-account type</T></Text>
      <View style={styles.endpointButtons}>
        {AA_ACCOUNT_TYPES.map((t) => (
          <Button
            key={t}
            title={t === type ? `✓ ${aaAccountTypeLabel(t)}` : aaAccountTypeLabel(t)}
            variant={t === type ? 'primary' : 'secondary'}
            selected={t === type}
            onPress={() => setSelectedType(t)}
            style={styles.endpointButton}
          />
        ))}
      </View>
      {type === 'kernel-v3.3' ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          <T>
          Kernel v3.3 is an ERC-7579 modular account with this account&apos;s key as
          its owner (ECDSA validator). It supports message signing for dApps
          (ERC-1271; ERC-6492 before it is deployed).
          </T>{' '}{localize(kernelDeploymentNote(config?.bundlerUrl ?? null))}
        </Text>
      ) : (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          <T>SimpleAccount (the eth-infinitism v0.7 sample) sends and batches calls,
          but it has no ERC-1271 support, so it cannot sign messages or logins
          for dApps.</T>
        </Text>
      )}
      {config && config.eip7702Owners.length > 0 ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          {config.eip7702Owners.length === 1
            ? t('settings.aa.7702owners.one')
            : t('settings.aa.7702owners', { count: config.eip7702Owners.length })}
        </Text>
      ) : null}
      {otherTypeStored ? (
        <Text style={[styles.endpointNote, { color: theme.warningText }]}>
          {t('settings.aa.otherType', { current: localize(aaAccountTypeLabel(otherTypeStored)), next: localize(aaAccountTypeLabel(type)) })}
        </Text>
      ) : null}
      {type === 'kernel-v3.3' && aaKernelPrefillFor(network.chainId) === null ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          {kernelPrefillAbsentNote(network.chainId)}
        </Text>
      ) : null}
      {type === 'kernel-v3.3' ? (
        <AaField
          key="kernel-v3.3"
          label="KernelFactory address (Kernel v3.3)"
          placeholder="0x…"
          value={storedForType?.factory ?? null}
          locked={kernelGate !== null}
          prefill={aaKernelPrefillFor(network.chainId)}
          prefillNote={t('settings.aa.kernelPrefill', {
            chains: KERNEL_VERIFIED_CHAINS_TEXT,
            implementation: KERNEL_PREFILL.implementation,
            metaFactory: KERNEL_PREFILL.metaFactory,
            validator: KERNEL_PREFILL.ecdsaValidator,
          })}
          statusLine={
            storedForType
              ? t('settings.aa.kernelVerified', {
                  implementation: storedForType.factoryImplementation ?? tx('unknown'),
                  accountId: storedForType.kernelAccountId ?? tx('unknown'),
                  date: shortDate(storedForType.factoryVerifiedAt),
                })
              : null
          }
          onSave={async (draft) => {
            const endpoint = await getEndpoint(network.chainId);
            if (!endpoint?.url) {
              throw new Error(t('settings.aa.kernelNoEndpoint', { network: network.label }));
            }
            await setAaKernelFactory(network.chainId, draft, endpoint.url);
            reload();
          }}
          onClear={async () => {
            await clearAaFactory(network.chainId);
            reload();
          }}
        />
      ) : (
        <AaField
          key="simple"
          label="SimpleAccountFactory address"
          placeholder="0x…"
          value={storedForType?.factory ?? null}
          locked={simpleGate !== null}
          prefill={simplePrefill?.factory ?? null}
          prefillNote={
            simplePrefill
              ? t('settings.aa.simplePrefill', { implementation: simplePrefill.implementation, entryPoint: simplePrefill.entryPoint })
              : null
          }
          statusLine={
            storedForType
              ? t('settings.aa.simpleVerified', {
                  implementation: storedForType.factoryImplementation ?? tx('unknown'),
                  date: shortDate(storedForType.factoryVerifiedAt),
                })
              : null
          }
          onSave={async (draft) => {
            const endpoint = await getEndpoint(network.chainId);
            if (!endpoint?.url) {
              throw new Error(t('settings.aa.factoryNoEndpoint', { network: network.label }));
            }
            await setAaFactory(network.chainId, draft, endpoint.url);
            reload();
          }}
          onClear={async () => {
            await clearAaFactory(network.chainId);
            reload();
          }}
        />
      )}
      <AaField
        label="Paymaster URL (ERC-7677, optional)"
        placeholder="https://…"
        value={config?.paymasterUrl ?? null}
        ignoredReason={config?.paymasterUrlIgnoredReason ?? null}
        locked={paymasterGate !== null}
        statusLine={
          config?.paymasterUrl
            ? t('settings.aa.paymasterVerified', { date: shortDate(config.paymasterVerifiedAt) })
            : null
        }
        onSave={async (draft) => {
          await setAaPaymaster(network.chainId, draft, config?.paymasterContext ?? '');
          reload();
        }}
        onClear={async () => {
          await clearAaPaymaster(network.chainId);
          reload();
        }}
      />
      {config?.paymasterUrl ? (
        <AaField
          label="Paymaster context (JSON, optional)"
          placeholder='{"policyId":"…"}'
          value={config?.paymasterContext ?? null}
          locked={paymasterGate !== null}
          statusLine={
            config?.paymasterContext
              ? tx('Sent verbatim to the paymaster with each sponsorship request.')
              : null
          }
          onSave={async (draft) => {
            await setAaPaymaster(network.chainId, config.paymasterUrl!, draft);
            reload();
          }}
          onClear={async () => {
            // On a network where sponsorship is not allowed (mainnet
            // readiness) this save is refused; clear the paymaster URL instead.
            try {
              await setAaPaymaster(network.chainId, config.paymasterUrl!, '');
            } catch (e) {
              Alert.alert(tx('Not saved'), e instanceof Error ? localize(e.message) : String(e));
            }
            reload();
          }}
        />
      ) : null}
    </View>
  );
}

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

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

/**
 * Settings: RPC endpoint configuration per chain, token management entry
 * point, reveal the seed phrase behind a confirmation gate, and wipe the
 * wallet behind a double confirmation.
 */
/**
 * The Account Abstraction note on a network without a pinned Kernel v3.3
 * pre-fill (a network the user added, feature 33).
 */
/**
 * A built-in test network the wallet DID check and found without the Kernel
 * v3.3 contracts (Hoodi, phase 18 item 1: the factory and implementation
 * have no code there). The custom-network wording below would wrongly say
 * "has not checked".
 */
const BUILT_IN_NO_KERNEL_NOTE = (label: string) => t('settings.aa.builtInNoKernel', { network: label });

function kernelPrefillAbsentNote(caip2: string): string {
  const profile = evmProfileByCaip2(caip2);
  if (profile && !isCustomNetworkId(caip2) && !profile.kernelV33Verified) return BUILT_IN_NO_KERNEL_NOTE(profile.label);
  return t('settings.aa.customNoKernel');
}

/** The empty Add form (decimals start at 18, the only value accepted). */
const EMPTY_CUSTOM_FORM = {
  name: '',
  chainId: '',
  rpcUrl: '',
  nativeSymbol: '',
  nativeDecimals: String(CUSTOM_NATIVE_DECIMALS),
  explorerUrl: '',
  testnet: false,
};

/**
 * Settings → Developer → "Networks you added" (feature 33): the custom
 * networks as choice chips (same style as the test-network chips), one row
 * per network with its facts and Remove, and the Add form whose button
 * verifies before anything is saved (wallet/custom-networks.ts). A damaged
 * list is shown read-only with a Reset.
 */
function CustomNetworksSection({
  customNetworks,
  choice,
  onChoose,
}: {
  customNetworks: readonly EvmChainProfile[];
  choice: EvmNetworkChoice | null;
  onChoose: (choice: EvmNetworkChoice | null) => Promise<void>;
}) {
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const [records, setRecords] = useState<CustomNetworkRecord[]>([]);
  const [readOnly, setReadOnly] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_CUSTOM_FORM);
  const [verifying, setVerifying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(() => {
    loadCustomNetworks().then(
      (book) => {
        setRecords(book.networks);
        setReadOnly(book.readOnly);
      },
      () => setRecords([]),
    );
  }, []);
  // The profiles in the registry change after every add, removal or reset.
  useEffect(reload, [reload, customNetworks]);

  const field = (key: keyof typeof EMPTY_CUSTOM_FORM, label: string, placeholder: string, keyboard: 'default' | 'url' | 'number-pad' = 'default') => (
    <View style={styles.aaField}>
      <Text accessibilityLabel={localize(label)} {...fieldLabel(`custom-${String(key)}`, label).label} style={[styles.aaFieldLabel, { color: theme.textMuted }]}>{localize(label)}</Text>
      <TextInput
        {...fieldLabel(`custom-${String(key)}`, label).input}
        value={String(form[key])}
        onChangeText={(text) => setForm((f) => ({ ...f, [key]: text }))}
        // "For example …" (the name, chain id and symbol examples) through
        // its template; the example itself stays as written.
        placeholder={/^For example (.+)$/.test(placeholder) ? t('settings.custom.forExample', { example: /^For example (.+)$/.exec(placeholder)![1] }) : placeholder}
        placeholderTextColor={theme.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboard}
        style={[styles.endpointInput, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background }]}
      />
    </View>
  );

  const save = async () => {
    setVerifying(true);
    setFormError(null);
    try {
      const { record, verification } = await addCustomNetwork(form);
      setForm(EMPTY_CUSTOM_FORM);
      setAdding(false);
      reload();
      Alert.alert(
        tx('Network added'),
        t('settings.custom.added', {
          name: record.name,
          chainId: record.chainId,
          block: verification.headNumber.toString(),
          seconds: Math.max(0, Math.round(verification.headAgeSeconds)),
          blockTime: blockTimeLine(record.blockTimeMs),
        }),
      );
    } catch (e) {
      setFormError(e instanceof Error ? localize(e.message) : String(e));
    } finally {
      setVerifying(false);
    }
  };

  const remove = (record: CustomNetworkRecord) => {
    const caip2 = `eip155:${record.chainId}`;
    const active = choice === caip2;
    Alert.alert(tx('Remove this network?'), removalConfirmationText(record.name, record.chainId, active), [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: tx('Remove'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy(caip2);
            try {
              // Deleting spending limits loosens them, which always asks for
              // the device check (as on the Spending limits screen).
              const scopes = await listSpendingScopes();
              if (scopes.damaged || scopes.scopes.some((x) => x.scope.chain === caip2)) {
                const auth = await requireLocalAuth('Remove the network and its spending limits');
                if (!auth.ok) {
                  Alert.alert(tx('Nothing was removed'), auth.message);
                  return;
                }
              }
              // Back to mainnet in React state first, so no screen keeps
              // using the network while its data is deleted.
              if (active) await onChoose(null);
              const report = await removeCustomNetwork(caip2);
              Alert.alert(
                report.networkRemoved ? tx('Network removed') : tx('Network not removed'),
                describeRemoval(record.name, { ...report, switchedToMainnet: report.switchedToMainnet || active }),
              );
            } catch (e) {
              Alert.alert(tx('Nothing was removed'), e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(null);
              reload();
            }
          })();
        },
      },
    ]);
  };

  const reset = () => {
    Alert.alert(
      tx('Reset custom networks?'),
      t('settings.custom.resetBody'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Reset'),
          style: 'destructive',
          onPress: () => {
            void resetCustomNetworks().then(reload, (e: unknown) =>
              Alert.alert(tx('Not reset'), e instanceof Error ? e.message : String(e)),
            );
          },
        },
      ],
    );
  };

  return (
    <View style={styles.section}>
      {/* A sub-heading (pass p22a finding 4), like "Test network" above it
          and the Notifications sub-heading in Privacy. */}
      <Text accessibilityRole="header" style={[styles.toggleLabel, { color: theme.text }]}><T>Networks you added</T></Text>
      {customNetworks.length > 0 ? (
        <View style={styles.choiceChips}>
          {customNetworks.map((p) => {
            const selected = choice === p.caip2;
            const label = p.testnet ? t('settings.custom.chipTest', { label: p.label }) : p.label;
            return (
              <Button
                key={p.caip2}
                title={selected ? `✓ ${label}` : label}
                variant={selected ? 'primary' : 'secondary'}
                selected={selected}
                accessibilityHint="Chooses which network the app's Ethereum account uses"
                onPress={() => void onChoose(p.caip2 as EvmNetworkChoice)}
                style={styles.choiceChip}
              />
            );
          })}
        </View>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Add any EVM network by its chain id and an RPC endpoint. The wallet checks before saving that the endpoint
        answers as that chain id and that its newest block is recent. A network you add is treated as a MAIN
        network — its funds may be real — unless you mark it as one of the well-known public test networks. Your
        addresses are the same on every EVM network.</T>
      </Text>
      {supersededCustomNetworks().map((entry) => (
        <WarningBox key={`superseded-${entry.chainId}`}>{supersededCustomNetworkNote(entry)}</WarningBox>
      ))}
      {readOnly ? (
        <>
          <WarningBox>{CUSTOM_NETWORKS_READ_ONLY_MESSAGE}</WarningBox>
          <Button title="Reset custom networks" variant="destructive" onPress={reset} />
        </>
      ) : null}
      {records.map((r) => {
        const profile = customNetworks.find((p) => p.caip2 === `eip155:${r.chainId}`);
        return (
          <View key={r.chainId} style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.endpointHeader}>
              <Text style={[styles.endpointLabel, { color: theme.text }]}>{r.name}</Text>
              <Text style={[styles.endpointTag, { color: theme.textMuted }]}>{t('settings.custom.chainId', { chainId: r.chainId })}</Text>
            </View>
            <Text style={[styles.endpointNote, { color: profile?.testnet ? theme.testnetFill : theme.warningText }]}>
              {profile?.testnet
                ? t('settings.custom.treatedTest', { symbol: r.nativeSymbol })
                : tx('Treated as a MAIN network: its funds may be real. Smart-account features are switched off here.')}
            </Text>
            <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
              {t('settings.custom.facts', {
                symbol: r.nativeSymbol,
                decimals: r.nativeDecimals,
                rpc: maskUrlForDisplay(r.rpcUrl),
                explorer: r.explorerUrl ?? tx('none'),
                date: localDateLabel(r.addedAt),
              })}
            </Text>
            <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{blockTimeLine(r.blockTimeMs)}</Text>
            <Button
              title={busy === `eip155:${r.chainId}` ? 'Removing…' : 'Remove'}
              variant="secondary"
              disabled={busy !== null || readOnly}
              onPress={() => remove(r)}
            />
          </View>
        );
      })}
      {adding ? (
        <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {field('name', 'Network name', CUSTOM_NETWORK_NAME_PLACEHOLDER)}
          {field('chainId', 'Chain id (decimal)', CUSTOM_NETWORK_CHAIN_ID_PLACEHOLDER, 'number-pad')}
          {field('rpcUrl', 'RPC endpoint (https)', 'https://…', 'url')}
          {field('nativeSymbol', 'Coin symbol', 'For example ETH')}
          <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{localize(NATIVE_SYMBOL_NOTE)}</Text>
          {field('nativeDecimals', 'Coin decimals', '18', 'number-pad')}
          {field('explorerUrl', 'Block explorer (https, optional)', 'https://…', 'url')}
          <View style={styles.toggleRow}>
            <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, styles.readinessTitle, { color: theme.text }]}><T>This is a test network</T></Text>
            <Switch {...switchColors(theme)}
              accessibilityLabel={tx('This is a test network')}
              accessibilityRole="switch"
              accessibilityState={{ checked: form.testnet }}
              value={form.testnet}
              onValueChange={(v) => setForm((f) => ({ ...f, testnet: v }))}
            />
          </View>
          <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{testNetworkTickNote()}</Text>
          {formError ? <WarningBox>{formError}</WarningBox> : null}
          <View style={styles.endpointButtons}>
            <Button
              title={verifying ? 'Verifying…' : 'Verify and save'}
              onPress={() => void save()}
              disabled={verifying || readOnly}
              style={styles.endpointButton}
            />
            <Button
              title="Cancel"
              variant="secondary"
              disabled={verifying}
              onPress={() => {
                setAdding(false);
                setFormError(null);
              }}
              style={styles.endpointButton}
            />
          </View>
        </View>
      ) : (
        <Button title="Add a custom network" variant="secondary" disabled={readOnly} onPress={() => setAdding(true)} />
      )}
    </View>
  );
}

/**
 * Settings → Privacy → the app lock ("App PIN" / "App passphrase") and the
 * duress secret (duress wallet Stage 2; docs/DURESS_WALLET.md sections 6.5,
 * 7 and 8.2). A PIN is typed on the app's own PinPad and a passphrase in the
 * PassphraseField (components/LockGate.tsx). A secret typed in one step is
 * held in a ref only until the flow's last step runs, then dropped; the
 * recovery phrase read for the backup check (and, for a duress secret, to
 * derive the second wallet; for a new passphrase, to refuse one built from
 * its words) is held the same way.
 *
 * The lock's KIND covers both slots (section 8.2.6): the duress secret is
 * always the same kind as the app lock. Switching kinds (section 8.2.7) asks
 * for the backup check, the current secret, the new app secret twice and —
 * when a duress secret exists — a new duress secret of the new kind twice,
 * and rewrites both slots in ONE record write.
 *
 * A NEW PASSPHRASE is refused (../wallet/pin.ts newLockSecretRefusal) for
 * its form, for three or more words of the open wallet's recovery phrase,
 * and — for a duress passphrase typed in the same flow as the app
 * passphrase — for being a near copy of it. Every flow that sets a new
 * passphrase therefore opens the recovery phrase through the approval gate
 * first: turning the lock on, adding a duress secret and switching kinds
 * already do so for the backup check; changing a passphrase opens it with
 * one device prompt and no word check (DEVIATION from section 8.2.4, which
 * assumed the phrase is always open: it is not when a secret is only
 * changed).
 *
 * Under the second wallet this section reads exactly as it does in a
 * wallet with an app lock and no duress secret (section 6.4): the lock is
 * on, "Change …" changes the secret that opened this wallet, and no duress
 * secret is shown as set. Adding a duress secret, removing the lock or
 * switching kinds there runs the same steps and ends with
 * PIN_ACTION_NOT_COMPLETED (sections 7.9 and 8.2.7).
 */
type PinFlow = 'pin-on' | 'pin-change' | 'pin-off' | 'duress-add' | 'duress-change' | 'duress-remove' | 'lock-switch';
type PinStage = 'current' | 'new' | 'confirm' | 'duress-new' | 'duress-confirm';
type PinStep =
  | { kind: 'idle' }
  | { kind: 'backup'; flow: PinFlow; positions: [number, number] }
  | { kind: 'pad'; flow: PinFlow; stage: PinStage };

/** The other kind of lock. */
const otherLockKind = (kind: LockKind): LockKind => (kind === 'pin' ? 'phr' : 'pin');

/** The prompt opening the recovery phrase to check a changed passphrase against its words (no word check). */
const PASSPHRASE_PHRASE_CHECK_PROMPT = 'Check the new passphrase against your recovery phrase';

/** The backup-word field's handle (an alias: the source scans read `<TextInput` as a field). */
type BackupWordInput = TextInput;

function AppPinSection({ scrollTo }: { scrollTo?: (y: number) => void }) {
  const theme = useTheme();
  // Pass p22b: the section title and the switch label follow the language.
  const { localize: localizeText } = useI18n();
  const fieldLabel = useFieldLabels();
  const {
    revealMnemonic,
    turnOnAppPin,
    changeAppPin,
    turnOffAppPin,
    duressPinSet,
    addDuressPin,
    changeDuressPin,
    removeDuressPin,
    switchAppLockKind,
  } = useWallet();
  const { appPinOn, setNotifications } = usePrefs();
  // The lock's kind (a device fact, read with the PIN record at launch).
  const lockKind = useSyncExternalStore(appLockKind.subscribe, appLockKind.get);
  // The kind chosen BEFORE the lock is turned on.
  const [chosenKind, setChosenKind] = useState<LockKind>('pin');
  const [step, setStep] = useState<PinStep>({ kind: 'idle' });
  const [words, setWords] = useState<[string, string]>(['', '']);
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const [duressSet, setDuressSet] = useState(false);
  // The typed secrets and the phrase of the running flow; dropped when it ends.
  const held = useRef<{ phrase: string | null; current: string | null; next: string | null; duressNext: string | null }>({
    phrase: null,
    current: null,
    next: null,
    duressNext: null,
  });
  const dropHeld = () => {
    held.current = { phrase: null, current: null, next: null, duressNext: null };
  };
  // Phase 24 item 4 (finding 7): the backup-word fields are scrolled into
  // view and the first one focused when they appear (duress.ts
  // createBackupFieldsReveal).
  const firstBackupWord = useRef<BackupWordInput>(null);
  const [backupReveal] = useState(createBackupFieldsReveal);

  const refreshDuress = useCallback(() => {
    duressPinSet().then(setDuressSet, () => setDuressSet(false));
  }, [duressPinSet]);
  useFocusEffect(refreshDuress);
  useEffect(() => refreshDuress(), [refreshDuress, appPinOn]);
  // Leaving Settings in the middle of a flow forgets what it held.
  useEffect(() => () => dropHeld(), []);

  /** The kind of secret typed at a step: the current lock's, or the new one's. */
  const stageKind = (flow: PinFlow, stage: PinStage): LockKind => {
    if (stage === 'current') return lockKind;
    if (flow === 'pin-on') return chosenKind;
    if (flow === 'lock-switch') return otherLockKind(lockKind);
    return lockKind;
  };
  /** The kind a flow leaves the lock with. */
  const flowKind = (flow: PinFlow): LockKind => stageKind(flow, 'new');

  const end = (text: string, error: boolean) => {
    dropHeld();
    setWords(['', '']);
    setStep({ kind: 'idle' });
    setResult({ text, error });
    refreshDuress();
  };

  /** Opens the open wallet's phrase through the approval gate (one device prompt); null when refused. */
  const openPhrase = async (prompt: string): Promise<string | null> => {
    const auth = await requireLocalAuth(prompt, { kind: 'phrase' });
    if (!auth.ok) {
      end(auth.message, true);
      return null;
    }
    const phrase = await revealMnemonic();
    if (!phrase) {
      end(tx('The recovery phrase could not be opened. Nothing was changed.'), true);
      return null;
    }
    return phrase;
  };

  /** Reads the open wallet's phrase through the approval gate, then asks for two of its words. */
  const startBackupCheck = async (flow: PinFlow) => {
    setResult(null);
    const phrase = await openPhrase(PIN_BACKUP_PROMPT);
    if (!phrase) return;
    held.current.phrase = phrase;
    const count = phrase.trim().split(/\s+/).length;
    setWords(['', '']);
    backupReveal.arm();
    setStep({ kind: 'backup', flow, positions: backupCheckPositions(count, (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) });
  };

  const submitBackupWords = () => {
    if (step.kind !== 'backup') return;
    const phrase = held.current.phrase;
    if (!phrase || !backupWordsMatch(phrase, step.positions, words)) {
      end(PIN_BACKUP_MISMATCH, true);
      return;
    }
    setWords(['', '']);
    // The phrase stays only while a flow still needs it: to derive the second
    // wallet, or to check a new passphrase against its words.
    if (step.flow !== 'duress-add' && flowKind(step.flow) !== 'phr') held.current.phrase = null;
    setStep({ kind: 'pad', flow: step.flow, stage: step.flow === 'pin-on' ? 'new' : 'current' });
  };

  const finish = async (flow: PinFlow, current: string | null, next: string | null) => {
    const copy = lockCopy(flowKind(flow));
    try {
      if (flow === 'pin-on') {
        // Notifications go off before the lock goes on (section 7.4): the
        // stored choice is cleared and everything scheduled or shown is
        // removed; with the lock on they are forced off anyway.
        await setNotifications(false).catch(() => undefined);
        await appNotifications().disable().catch(() => undefined);
        await turnOnAppPin(next!, chosenKind);
        end(copy.results.on, false);
      } else if (flow === 'pin-change') {
        await changeAppPin(current!, next!);
        end(copy.results.changed, false);
      } else if (flow === 'pin-off') {
        await turnOffAppPin(current!);
        end(copy.results.off, false);
      } else if (flow === 'duress-add') {
        const phrase = held.current.phrase;
        if (!phrase) throw new Error(tx('The recovery phrase is no longer open. Nothing was changed.'));
        await addDuressPin(current!, next!, phrase);
        end(copy.results.duressSet, false);
      } else if (flow === 'duress-change') {
        await changeDuressPin(current!, next!);
        end(copy.results.duressChanged, false);
      } else if (flow === 'lock-switch') {
        await switchAppLockKind(current!, flowKind(flow), next!, held.current.duressNext);
        end(copy.results.switched, false);
      } else {
        await removeDuressPin(current!);
        end(copy.results.duressRemoved, false);
      }
    } catch (e) {
      end(e instanceof Error ? e.message : String(e), true);
    }
    return null;
  };

  /** One PinPad / PassphraseField step: returns the sentence to show (null = moved on). */
  const onPad = async (secret: string): Promise<string | null> => {
    if (step.kind !== 'pad') return null;
    const { flow, stage } = step;
    const kind = stageKind(flow, stage);
    const needsNew = flow !== 'pin-off' && flow !== 'duress-remove';
    const duressFlow = flow.startsWith('duress');
    if (stage === 'current') {
      held.current.current = secret;
      if (!needsNew) return finish(flow, secret, null);
      setStep({ kind: 'pad', flow, stage: 'new' });
      return null;
    }
    if (stage === 'new' || stage === 'duress-new') {
      // For a duress secret, the app secret typed in this same flow: the
      // current one (adding or changing it) or the new one (switching kinds).
      const appSecret = stage === 'duress-new' ? held.current.next : duressFlow ? held.current.current : null;
      const refusal = newLockSecretRefusal(kind, secret, { phrase: held.current.phrase, appSecret });
      if (refusal) return refusal;
      if (kind === 'pin' && appSecret !== null && secret === appSecret) return DURESS_MUST_DIFFER;
      if (stage === 'new') held.current.next = secret;
      else held.current.duressNext = secret;
      setStep({ kind: 'pad', flow, stage: stage === 'new' ? 'confirm' : 'duress-confirm' });
      return null;
    }
    const expected = stage === 'confirm' ? held.current.next : held.current.duressNext;
    if (expected === null || !sameLockSecret(kind, secret, expected)) {
      end(mismatchMessage(kind), true);
      return null;
    }
    // Switching kinds with a duress secret: its replacement of the new kind next.
    if (flow === 'lock-switch' && stage === 'confirm' && duressSet) {
      setStep({ kind: 'pad', flow, stage: 'duress-new' });
      return null;
    }
    return finish(flow, held.current.current, held.current.next);
  };

  const start = (flow: PinFlow) => {
    setResult(null);
    dropHeld();
    const copy = lockCopy(lockKind);
    if (flow === 'pin-on' || flow === 'duress-add' || flow === 'lock-switch') {
      void startBackupCheck(flow);
    } else if (flow === 'pin-off' || flow === 'duress-remove') {
      const title = flow === 'pin-off' ? copy.removeTitle : copy.removeDuressTitle;
      const body = flow === 'duress-remove' ? copy.removeDuressBody : duressSet ? copy.removeWithDuressBody : copy.removeBody;
      Alert.alert(localizeText(title), localizeText(body), [
        { text: tx('Cancel'), style: 'cancel' },
        { text: tx('Continue'), style: 'destructive', onPress: () => setStep({ kind: 'pad', flow, stage: 'current' }) },
      ]);
    } else if (lockKind === 'phr') {
      // Changing a passphrase: the phrase is opened to refuse a new one built
      // from its words (one device prompt, no word check).
      void openPhrase(PASSPHRASE_PHRASE_CHECK_PROMPT).then((phrase) => {
        if (!phrase) return;
        held.current.phrase = phrase;
        setStep({ kind: 'pad', flow, stage: 'current' });
      });
    } else {
      setStep({ kind: 'pad', flow, stage: 'current' });
    }
  };

  const padPrompt = (s: Extract<PinStep, { kind: 'pad' }>): string => {
    const prompts = lockCopy(stageKind(s.flow, s.stage)).prompts;
    if (s.stage === 'current') return prompts.current;
    if (s.stage === 'duress-new') return prompts.chooseDuress;
    if (s.stage === 'duress-confirm') return prompts.chooseDuressAgain;
    const duress = s.flow.startsWith('duress');
    if (s.stage === 'new') return duress ? prompts.chooseDuress : prompts.choose;
    return duress ? prompts.chooseDuressAgain : prompts.chooseAgain;
  };
  const busy = step.kind !== 'idle';
  // The words of the lock that is on, or of the kind chosen to turn on.
  const shownKind: LockKind = appPinOn ? lockKind : chosenKind;
  const copy = lockCopy(shownKind);
  const settingPassphrase = step.kind === 'pad' && step.stage !== 'current' && stageKind(step.flow, step.stage) === 'phr';

  return (
    <View style={styles.section} onLayout={(e) => backupReveal.onSectionLayout(e.nativeEvent.layout.y)}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{localizeText(copy.sectionTitle)}</Text>
      <View style={styles.toggleRow}>
        <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>{localizeText(APP_LOCK_SWITCH_LABEL)}</Text>
        <Switch {...switchColors(theme)}
          accessibilityLabel={localizeText(APP_LOCK_SWITCH_LABEL)}
          accessibilityRole="switch"
          accessibilityState={{ checked: appPinOn, disabled: busy }}
          value={appPinOn}
          disabled={busy}
          onValueChange={(v) => start(v ? 'pin-on' : 'pin-off')}
        />
      </View>
      {!appPinOn && !busy ? (
        <>
          <Text style={[styles.hint, { color: theme.text }]}>{localizeText(APP_LOCK_KIND_CHOICE_LABEL)}</Text>
          <View style={styles.endpointButtons}>
            {LOCK_KINDS.map((k) => (
              <Button
                key={k}
                title={chosenKind === k ? `✓ ${APP_LOCK_KIND_CHOICES[k]}` : APP_LOCK_KIND_CHOICES[k]}
                variant="secondary"
                selected={chosenKind === k}
                onPress={() => setChosenKind(k)}
                style={styles.endpointButton}
              />
            ))}
          </View>
        </>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(appPinOn ? copy.onStatus : APP_LOCK_OFF_STATUS)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.whatNote)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.limitsNote)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(LOCK_STRENGTH_NOTE)}</Text>
      {shownKind === 'phr' ? (
        <>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(PASSPHRASE_ADVICE)}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(PASSPHRASE_KEYBOARD_NOTE)}</Text>
        </>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.costsNote)}</Text>
      {!appPinOn ? <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(APP_LOCK_BACKUP_NOTE)}</Text> : null}
      {appPinOn && !busy ? (
        <View style={styles.endpointButtons}>
          <Button title={copy.changeButton} variant="secondary" onPress={() => start('pin-change')} style={styles.endpointButton} />
          <Button title={copy.switchButton} variant="secondary" onPress={() => start('lock-switch')} style={styles.endpointButton} />
        </View>
      ) : null}

      <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}>{localizeText(copy.duressTitle)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.duressExplanation)}</Text>
      <WarningBox>{copy.duressHonestClaim}</WarningBox>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(DURESS_FUNDING_NOTE)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.duressBackupNote)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(LOCK_SAME_KIND_NOTE)}</Text>
      {appPinOn ? (
        <>
          <Text style={[styles.hint, { color: theme.text }]}>{localizeText(duressSet ? copy.duressSetStatus : copy.duressNotSetStatus)}</Text>
          {!busy ? (
            duressSet ? (
              <View style={styles.endpointButtons}>
                <Button title={copy.changeDuressButton} variant="secondary" onPress={() => start('duress-change')} style={styles.endpointButton} />
                <Button title={copy.removeDuressButton} variant="destructive" onPress={() => start('duress-remove')} style={styles.endpointButton} />
              </View>
            ) : (
              <Button title={copy.addDuressButton} variant="secondary" onPress={() => start('duress-add')} />
            )
          ) : null}
        </>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(copy.duressNeeds)}</Text>
      )}

      {step.kind === 'backup' ? (
        <View style={styles.endpointEditor} onLayout={(e) =>
            backupReveal.onFieldsLayout(e.nativeEvent.layout.y, {
              scrollTo: (y) => scrollTo?.(y),
              focusFirst: () => firstBackupWord.current?.focus(),
            })
          }
        >
          <Text style={[styles.hint, { color: theme.text }]}>
            {t('settings.appLock.typeWords', { words: backupCheckLabel(step.positions) })}
          </Text>
          {step.positions.map((p, i) => {
            const f = fieldLabel(`backup-word-${i}`, t('settings.appLock.wordCaption', { n: p + 1 }));
            // Keeping these two fields out of iOS's password manager (pass
            // p24-ios2 check 2; fixed and seen in the iOS 26.5 Simulator in
            // pass p24-iosfix2). Apple's "About the Password AutoFill
            // workflow" (developer.apple.com/documentation/security, read
            // 2026-11-08): "If you haven't tagged the input field, the system
            // uses heuristics to identify the view's type", and for new
            // passwords "The system suggests a strong, unique password in apps
            // that have an associated domain" — this app declares one
            // (app.json associatedDomains, the passkey placeholder). React
            // Native 0.86.3 maps textContentType "none" to an EMPTY content
            // type, i.e. an untagged field (React/Fabric/Mounting/
            // ComponentViews/TextInput/RCTTextInputUtils.mm 188–189; applied
            // in RCTTextInputComponentView.mm 266–267, and in the old
            // architecture's RCTBaseTextInputView.mm 269–277), so two
            // adjacent secure fields were read as "new password + confirm"
            // and iOS showed "Use Strong Password?" in place of the keyboard
            // — "none" did not disable it despite TextInput.d.ts 217 ("To
            // disable autofill, set textContentType to `none`"). The fix
            // TAGS the fields as UITextContentType.oneTimeCode ("A property
            // that defines the content in a text input area as a one-time
            // code"; RCTTextInputUtils.mm 216 maps "oneTimeCode" to
            // UITextContentTypeOneTimeCode), one of the four kinds Apple lists
            // Password AutoFill as supporting (user names, existing
            // passwords, new passwords, security codes), which takes the
            // fields out of the password heuristics: in the Simulator the
            // keyboard came up with no sheet and no Passwords bar, while
            // "none" with the same props showed the sheet. Secure entry stays,
            // so the words are still masked and cannot be copied (Apple,
            // UITextInputTraits.isSecureTextEntry). Only a security code from
            // an SMS could be offered above the keyboard, which nobody types
            // as a recovery word. On a real iPhone this is unverified.
            return (
              <View key={`w-${p}`} style={styles.endpointEditor}>
                <Text {...f.label} style={[styles.hint, { color: theme.textMuted }]}>{f.text}</Text>
                <TextInput
                  {...f.input}
                  ref={i === 0 ? firstBackupWord : undefined}
                  value={words[i]}
                  onChangeText={(t) => setWords((w) => (i === 0 ? [t, w[1]] : [w[0], t]))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  spellCheck={false}
                  importantForAutofill="no"
                  textContentType="oneTimeCode"
                  secureTextEntry
                  style={[styles.endpointInput, { backgroundColor: theme.card, borderColor: theme.controlBorder, color: theme.text }]}
                />
              </View>
            );
          })}
          <View style={styles.endpointButtons}>
            <Button title="Check" onPress={submitBackupWords} style={styles.endpointButton} />
            <Button title="Cancel" variant="secondary" onPress={() => end(tx('Nothing was changed.'), false)} style={styles.endpointButton} />
          </View>
        </View>
      ) : null}
      {step.kind === 'pad' ? (
        <View style={styles.endpointEditor}>
          {stageKind(step.flow, step.stage) === 'phr' ? (
            <PassphraseField key={`${step.flow}-${step.stage}`} prompt={padPrompt(step)} submitLabel="Continue" onComplete={onPad} />
          ) : (
            <PinPad key={`${step.flow}-${step.stage}`} prompt={padPrompt(step)} onComplete={onPad} />
          )}
          {settingPassphrase ? <Text style={[styles.hint, { color: theme.textMuted }]}>{localizeText(PASSPHRASE_NO_COPY_NOTE)}</Text> : null}
          <Button title="Cancel" variant="secondary" onPress={() => end(tx('Nothing was changed.'), false)} />
        </View>
      ) : null}
      {result ? (
        <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: result.error ? theme.danger : theme.textMuted }]}>{localizeText(result.text)}</Text>
      ) : null}
    </View>
  );
}

/**
 * Settings → Language (phase 22 item 6): System, English or Español. The
 * choice is stored device-wide through the storage seam
 * (i18n/language-store.ts), so every wallet profile opens in the same
 * language; it is saved first and applied only after the write succeeded.
 */
const LANGUAGE_LABEL_ID: Readonly<Record<LanguageChoice, StringId>> = {
  system: 'settings.language.system',
  en: 'settings.language.en',
  es: 'settings.language.es',
};

function LanguageSection() {
  const theme = useTheme();
  const { language, t } = useI18n();
  const controller = appLanguage();
  const choice = useSyncExternalStore(controller.subscribe, controller.choice, controller.choice);
  // The store's own error text when the last save failed (pass p22b: the
  // device answered the failure sentence with no way to read its cause).
  const [failed, setFailed] = useState<string | null>(null);
  const choose = (next: LanguageChoice) => {
    setFailed(null);
    controller.choose(next).catch((e: unknown) => setFailed(e instanceof Error ? e.message || e.name : String(e)));
  };
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('settings.language.title')}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.intro')}</Text>
      <View style={styles.endpointButtons}>
        {LANGUAGE_CHOICES.map((c) => {
          const label = t(LANGUAGE_LABEL_ID[c]);
          return (
            <Button
              key={c}
              title={choice === c ? `✓ ${label}` : label}
              variant={choice === c ? 'primary' : 'secondary'}
              selected={choice === c}
              accessibilityHint={t('settings.language.choose.hint')}
              onPress={() => choose(c)}
              style={styles.endpointButton}
            />
          );
        })}
      </View>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {t('settings.language.inUse', { language: t(LANGUAGE_LABEL_ID[language]) })}
      </Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.draft')}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.amounts')}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.shared')}</Text>
      {failed !== null ? (
        <>
          <Text style={[styles.hint, { color: theme.danger }]}>{t('settings.language.saveFailed')}</Text>
          <TechnicalDetail text={failed} />
        </>
      ) : null}
    </View>
  );
}

/**
 * Settings → Developer: the Solana devnet switch (phase 24 item 1). Its label
 * and the two notes are table entries since phase 28 item 5
 * (settings.solanaDevnet.*), English unchanged.
 */
export function SettingsScreen({ navigation, route }: Props) {
  const theme = useTheme();
  // Localisation (phase 22 item 6): the screen re-renders when the language
  // changes; its title follows it (in English the route name it showed before).
  const { language, t, tx, localize } = useI18n();
  React.useLayoutEffect(() => {
    navigation.setOptions({ title: t('settings.title') });
  }, [navigation, language, t]);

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
  const { revealMnemonic, wipe, accounts, accountList, watchOnlyAccounts, multisigAccounts } = useWallet();
  // Imported accounts (feature 12, ADR D9): the phrase does not back them up,
  // so the backup, reveal and wipe texts name them.
  const importedAccounts = accountList.filter((a) => a.imported);
  // Accounts the list above shows that have no key of their own.
  const keylessListed = watchOnlyAccounts.length > 0 || multisigAccounts.length > 0;
  const importedNames = importedAccounts.map((a) => a.name).join(', ');
  const {
    testNetwork,
    setTestNetwork,
    customNetworks,
    evmChain,
    hideAmounts,
    setHideAmounts,
    autoLockMs,
    setAutoLockMs,
    showFiat,
    setShowFiat,
    appPinOn,
  } = usePrefs();
  // The app lock's kind (a device fact read at launch): the notes below that
  // name the lock say "PIN" or "passphrase" accordingly (phase 22 polish).
  const settingsLockKind = React.useSyncExternalStore(appLockKind.subscribe, appLockKind.get);
  const navigationBarOutcome = React.useSyncExternalStore(subscribeNavigationBarStyleOutcome, navigationBarStyleOutcome);
  const navigationBarLine = navigationBarOutcomeLine(navigationBarOutcome);
  // Settings → Privacy (phase 17 item 0): the app-wide screen protection.
  const { screenProtection, setScreenProtection } = usePrefs();
  // Settings → Developer (phase 24 item 1): the Solana slot on devnet.
  const { solanaDevnet, setSolanaDevnet } = usePrefs();
  // Settings → Developer (phase 28 item 2): the Bitcoin slot on signet.
  const { bitcoinSignet, setBitcoinSignet } = usePrefs();
  const screenProtectionStatus = React.useSyncExternalStore(
    appScreenProtection().subscribe,
    appScreenProtection().status,
  );
  // Settings → Developer (phase 21 item 3): the one-shot minimum-fee
  // rehearsal, offered on test networks only (send.ts; memory only).
  const minimumFeeArmed = React.useSyncExternalStore(subscribeMinimumFeeRehearsal, () =>
    minimumFeeRehearsalArmed(evmChain.caip2),
  );
  // A failed attempt is also retried whenever Settings comes into view.
  useFocusEffect(
    useCallback(() => {
      void appScreenProtection().retryIfFailed();
    }, []),
  );
  const [revealed, setRevealed] = useState<string | null>(null);

  // Block screenshots while the revealed recovery phrase is on screen
  // (and re-allow when it is hidden or the screen unmounts). Uses a
  // dedicated key so other screens' guards are unaffected.
  useEffect(() => {
    if (revealed) {
      preventScreenCaptureAsync('seed-reveal').catch(() => {});
      return () => {
        allowScreenCaptureAsync('seed-reveal').catch(() => {});
      };
    }
    return undefined;
  }, [revealed]);
  const [endpoints, setEndpoints] = useState<NetworkEndpoint[]>([]);
  const [wcProject, setWcProject] = useState<WcProjectIdSetting | null>(null);
  // Auto-lock is only offered when a local-auth prompt would actually
  // appear; see the note in the Privacy & security section below.
  const [authAvailable, setAuthAvailable] = useState<boolean | null>(null);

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

  useEffect(() => {
    let cancelled = false;
    localAuthAvailable().then(
      (ok) => {
        if (!cancelled) setAuthAvailable(ok);
      },
      () => {
        if (!cancelled) setAuthAvailable(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // The EVM-dependent sections (history indexer, Account Abstraction) are
  // keyed by the ACTIVE EVM network so their configuration lands under the
  // active chain id — 'eip155:11155111' in Sepolia test mode. forChainId
  // (the stable slot id) still links each row to its wallet account.
  const evmEndpoints = endpoints.filter((e) => e.network.kind === 'evm-jsonrpc');

  const reloadWcProjectId = useCallback(() => {
    getWcProjectIdSetting().then(setWcProject, () => setWcProject(null));
  }, []);

  useEffect(reloadWcProjectId, [reloadWcProjectId]);

  const [swapConfig, setSwapConfigState] = useState<SwapConfig | null>(null);
  const reloadSwapConfig = useCallback(() => {
    getSwapConfig().then(setSwapConfigState, () => setSwapConfigState(null));
  }, []);

  useEffect(reloadSwapConfig, [reloadSwapConfig]);

  const [priceConfig, setPriceConfigState] = useState<PriceConfig | null>(null);
  const reloadPriceConfig = useCallback(() => {
    getPriceConfig().then(setPriceConfigState, () => setPriceConfigState(null));
  }, []);

  useEffect(reloadPriceConfig, [reloadPriceConfig]);

  // Where the recovery phrase is kept (wallet/storage.ts). Re-read on
  // focus, after "Protect with biometrics" and after a reveal, because a
  // biometric change elsewhere on the phone can change it at any time.
  const [protection, setProtection] = useState<StorageProtection | null>(null);
  const [protecting, setProtecting] = useState(false);
  const reloadProtection = useCallback(() => {
    storageProtection().then(setProtection, () => setProtection(null));
  }, []);
  useFocusEffect(reloadProtection);
  // The readiness reasons name this phone's phrase storage (F6).
  const phraseState: PhraseProtectionState =
    protection?.phrase === 'protected'
      ? 'protected'
      : protection?.phrase === 'standard' || protection?.phrase === 'unreadable'
        ? 'unprotected'
        : 'unknown';

  const onProtect = () => {
    // PROTECT_CONFIRM_MESSAGE, extended when imported keys move too.
    Alert.alert(localize(PROTECT_CONFIRM_TITLE), localize(protectConfirmMessage(protection)), [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: tx('Protect'),
        onPress: async () => {
          setProtecting(true);
          try {
            const result = await upgradePhraseProtection().catch((e: unknown) => ({
              outcome: 'failed' as const,
              detail: e instanceof Error ? e.message : null,
            }));
            const { title, message } = describeUpgradeOutcome(result);
            Alert.alert(localize(title), localize(message));
          } finally {
            setProtecting(false);
            reloadProtection();
          }
        },
      },
    ]);
  };

  const onReveal = () => {
    Alert.alert(
      tx('Show recovery phrase?'),
      tx('Make sure no one can see your screen. Anyone who sees these words can steal the funds of every account in this wallet.'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Show it'),
          style: 'destructive',
          onPress: async () => {
            // Biometric gate (task 7): revealing the seed requires local
            // authentication whenever the device has enrolled biometrics;
            // devices without biometrics proceed (see wallet/biometric.ts
            // for the full behavior matrix).
            // The gate opens the PHRASE even while an imported account is
            // active, so the one prompt opens what is actually shown.
            const auth = await requireLocalAuth('Reveal recovery phrase', { kind: 'phrase' });
            if (!auth.ok) {
              Alert.alert(tx('Not revealed'), auth.message);
              return;
            }
            const mnemonic = await revealMnemonic();
            if (mnemonic) {
              setRevealed(mnemonic);
              reloadProtection();
            } else {
              // Explain why from a fresh status read (e.g. a biometric
              // change made the protected copy unreadable).
              const status = await storageProtection();
              setProtection(status);
              const { title, message } = describeRevealFailure(status);
              Alert.alert(localize(title), localize(message));
            }
          },
        },
      ],
    );
  };

  const protectionView = protection ? describeProtectionStatus(protection) : null;

  const onWipe = () => {
    // Recovery records (phase 8 item 4) are the only way a restored wallet
    // finds an account whose owner changed, and they live only on this
    // device: offer the export first. Wiping removes nothing on-chain.
    loadRecoveryRecords().then(
      ({ entries }) => {
        const text = exportAllRecordsText(entries);
        if (!text) {
          confirmWipe();
          return;
        }
        Alert.alert(
          tx('Export your recovery records first?'),
          t('settings.wipe.exportBody', { count: entries.length }),
          [
            { text: tx('Cancel'), style: 'cancel' },
            {
              text: tx('Export'),
              onPress: () => {
                Share.share({ message: text, title: 'Recovery records' }).then(
                  () => confirmWipe(),
                  () => confirmWipe(),
                );
              },
            },
            { text: tx('Continue without exporting'), style: 'destructive', onPress: confirmWipe },
          ],
        );
      },
      () => confirmWipe(),
    );
  };

  // The three effects of the wipe's last step (./settings/wipe-flow.ts
  // wipeAfterDeviceCheck). The device check opens no secret
  // (WIPE_CHECK_TARGET); the revealed phrase is hidden only when the wipe
  // really goes ahead; a refused check says that nothing was removed.
  const wipeDeviceCheck = (reason: string) => requireLocalAuth(reason, WIPE_CHECK_TARGET);
  const wipeNow = async () => {
    setRevealed(null);
    await wipe();
  };
  const onWipeRefused = (message: string) => {
    Alert.alert(t('settings.wipe.notWiped.title'), t('settings.wipe.notWiped.body', { reason: message }));
  };

  const confirmWipe = () => {
    // Double confirmation: wiping is irreversible without the paper backup.
    Alert.alert(
      tx('Wipe wallet?'),
      (importedAccounts.length > 0 ? `${t('settings.wipe.imported', { names: importedNames })} ` : '') +
        t('settings.wipe.body') +
        // Pass p23-build finding 1: name the other records the wipe deletes
        // (contacts were kept before the fix) and what it keeps.
        ` ${t('settings.wipe.records')}` +
        (appPinOn ? ` ${localize(wipeWithLockNote(settingsLockKind))}` : ''),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Continue'),
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              tx('Are you absolutely sure?'),
              tx('Without your written recovery phrase, the funds controlled by this wallet will be unrecoverable by anyone, forever.'),
              [
                { text: tx('Keep my wallet'), style: 'cancel' },
                {
                  text: tx('Wipe wallet'),
                  style: 'destructive',
                  // The owner's device check stands between this last
                  // confirmation and the wipe (./settings/wipe-flow.ts): a
                  // cancelled or failed check removes nothing.
                  onPress: () =>
                    void wipeAfterDeviceCheck(t('settings.wipe.checkReason'), {
                      requireAuth: wipeDeviceCheck,
                      wipe: wipeNow,
                      refused: onWipeRefused,
                    }),
                },
              ],
            );
          },
        },
      ],
    );
  };

  return (
    <ScrollView
      ref={scrollRef}
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // iOS: a focused field is scrolled above the keyboard and the button
      // under it is one drag away (see ImportKeyScreen.tsx; seen in the iOS
      // Simulator for the new-account name and the backup-word fields, pass
      // p29-B). Android ignores the prop.
      automaticallyAdjustKeyboardInsets
      onScrollBeginDrag={() => {
        pendingSection.current = null;
      }}
    >
      <AccountsSection onImportKey={() => navigation.navigate('ImportKey')} />

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Backup</T></Text>
        {importedAccounts.length === 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {/* "ALL" only while the list above holds nothing but phrase
                accounts: watch-only addresses and multi-signature accounts
                (listed read-only since phase 18) have no key of their own
                (2026-10-11 re-check, finding 7). */}
            {!keylessListed
              ? tx('One recovery phrase backs up ALL of your accounts — every account in the list above, including hidden ones, on every chain.')
              : tx('One recovery phrase backs up every account in the list above that this wallet holds a key for, including hidden ones, on every chain.')}
          </Text>
        ) : (
          <>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>One recovery phrase backs up every account in the list above
              that comes from it, including hidden ones, on every chain.</T>
            </Text>
            <WarningBox>
              {t('settings.backup.importedNotBackedUp', { names: importedNames })}
            </WarningBox>
          </>
        )}
        {watchOnlyAccounts.length > 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Watch-only addresses have no key in this wallet, so the recovery phrase does not back them up and
            is not needed for them: to watch one again on another phone, add its address again.</T>
          </Text>
        ) : null}
        {multisigAccounts.length > 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MULTISIG_LIST_HINT)}</Text>
        ) : null}
        {revealed ? (
          <View style={styles.revealBlock}>
            <WarningBox>
              {importedAccounts.length === 0
                ? t('settings.reveal.warning')
                : t('settings.reveal.warningImported', { names: importedNames })}
            </WarningBox>
            <WordGrid words={revealed.split(' ')} />
            {/*
              CLIPBOARD HYGIENE (phase 4, item 5.3): there is deliberately
              NO copy button here. The system clipboard is readable by
              other apps (and, on some platforms, synced across devices or
              kept in a clipboard history), and expo-clipboard exposes no
              sensitive-content flag, history exclusion, or expiry
              (verified against docs.expo.dev/versions/v57.0.0/sdk/clipboard
              and the installed 57.0.2 type definitions: SetStringOptions
              has only inputFormat). Writing it down on paper is the
              recovery model; the seed phrase never belongs on the
              clipboard.
            */}
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>These words are shown only — there is deliberately no copy
              button, because anything on the clipboard can be read by
              other apps. Write them down on paper.</T>
            </Text>
            <Button title="Hide recovery phrase" variant="secondary" onPress={() => setRevealed(null)} />
          </View>
        ) : (
          <Button title="Show recovery phrase" variant="secondary" onPress={onReveal} />
        )}
      </View>

      <RecordsBackupSection />

      {protectionView?.text ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Recovery phrase protection</T></Text>
          {protectionView.warning ? (
            <WarningBox>{protectionView.text}</WarningBox>
          ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(protectionView.text)}</Text>
          )}
          {protectionView.note ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(protectionView.note)}</Text>
          ) : null}
          {protectionView.importedNote ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(protectionView.importedNote)}</Text>
          ) : null}
          {protectionView.showProtectButton ? (
            <Button
              title={protecting ? 'Protecting…' : PROTECT_BUTTON_TITLE}
              variant="secondary"
              disabled={protecting}
              onPress={onProtect}
            />
          ) : null}
        </View>
      ) : null}

      <LanguageSection />

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Privacy & security</T></Text>
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}><T>Hide amounts</T></Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={tx('Hide amounts')}
            accessibilityRole="switch"
            accessibilityState={{ checked: hideAmounts }}
            value={hideAmounts}
            onValueChange={(v) => void setHideAmounts(v)}
          />
        </View>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
            Masks every balance and activity amount as •••• (also toggleable
            with the eye on the Home screen). Addresses stay visible.
          </T>
        </Text>
        {authAvailable || appPinOn ? (
          <>
            <Text style={[styles.toggleLabel, { color: theme.text }]}>
              <T>Auto-lock</T>
            </Text>
            <View style={styles.endpointButtons}>
              {AUTO_LOCK_CHOICES.map((choice) =>
                // With an app PIN, "Off" is not offered (docs/DURESS_WALLET.md 2.3 item 7).
                appPinOn && choice.ms === null ? null : (
                  <Button
                    key={choice.label}
                    title={autoLockMs === choice.ms ? `✓ ${choice.label}` : choice.label}
                    variant={autoLockMs === choice.ms ? 'primary' : 'secondary'}
                    selected={autoLockMs === choice.ms}
                    onPress={() => void setAutoLockMs(choice.ms)}
                    style={styles.endpointButton}
                  />
                ),
              )}
            </View>
            {/* With the app PIN on, the lock is the PIN pad, not the device
                prompt (pass p21f finding 5); without it, the sentence below. */}
            {appPinOn ? (
              <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? AUTO_LOCK_HINT_WITH_PASSPHRASE : AUTO_LOCK_HINT_WITH_PIN}</T></Text>
            ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>
              When the app has been in the background at least this long, it
              locks behind the same biometric prompt as sending. While your
              recovery phrase (or the active account&apos;s imported key) is
              protected by biometrics, that prompt accepts only biometrics;
              otherwise your device passcode is offered as a fallback.
              While auto-lock is on, the wallet also starts locked every time
              it is opened afresh (after it was closed, swiped away or stopped
              by the system).
              Screen state is kept — locking never discards what you were
              doing.
              </T>
            </Text>
            )}
            {appPinOn ? <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? AUTO_LOCK_WITH_PASSPHRASE_NOTE : AUTO_LOCK_WITH_PIN_NOTE}</T></Text> : null}
          </>
        ) : authAvailable === false ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>
            Auto-lock with the device prompt is unavailable on this device:
            no biometric hardware or enrollment was found, so the unlock
            prompt could not appear. Set up a device passcode and biometrics
            to enable it, or turn on the app PIN below (it works without
            biometrics, but it is weaker than your device&apos;s own lock
            screen, which already protects the secure storage holding your
            recovery phrase).
            </T>
          </Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>{SCREEN_PROTECTION_TITLE}</T></Text>
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
            <T>{SCREEN_PROTECTION_SWITCH_LABEL}</T>
          </Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={localize(SCREEN_PROTECTION_SWITCH_LABEL)}
            accessibilityRole="switch"
            accessibilityState={{ checked: screenProtection, disabled: appPinOn }}
            value={screenProtection}
            disabled={appPinOn}
            onValueChange={(v) => void setScreenProtection(v)}
          />
        </View>
        {appPinOn ? <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE : SCREEN_PROTECTION_WITH_PIN_NOTE}</T></Text> : null}
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{SCREEN_PROTECTION_PLATFORM_NOTE}</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{SCREEN_PROTECTION_ALWAYS_NOTE}</T></Text>
        <Text
          style={[
            styles.hint,
            { color: screenProtectionStatus.state === 'failed' ? theme.danger : theme.textMuted },
          ]}
        >
          {localize(describeScreenProtectionStatus(screenProtectionStatus))}
        </Text>
        {/* Privacy → Notifications (phase 17 item 2): local reminders, off by default.
            While an app PIN is on, no notification is posted at all and the
            section says why in one sentence (docs/DURESS_WALLET.md 7.4). */}
        {appPinOn ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}><T>{NOTIFICATIONS_SECTION_TITLE}</T></Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? NOTIFICATIONS_OFF_WITH_PASSPHRASE : NOTIFICATIONS_OFF_WITH_PIN}</T></Text>
          </View>
        ) : (
          <NotificationSettingsSection />
        )}
        <Button title="Open the inbox" variant="secondary" accessibilityHint="Lists what the wallet has told you: reminders, alerts, requests from connected apps that it sent, and speed-ups and cancellations" onPress={() => navigation.navigate('Inbox')} />
        <Button title={t('insights.open')} variant="secondary" accessibilityHint={t('insights.open.hint')} onPress={() => navigation.navigate('Insights')} />
      </View>

      <AppPinSection scrollTo={scrollToSection} />

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Prices</T></Text>
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}><T>Show fiat values (USD)</T></Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={tx('Show fiat values (USD)')}
            accessibilityRole="switch"
            accessibilityState={{ checked: showFiat }}
            value={showFiat}
            onValueChange={(v) => void setShowFiat(v)}
          />
        </View>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Shows an approximate US-dollar value next to balances and on the
          send and swap confirmation screens. Prices are fetched from
          CoinGecko (api.coingecko.com), which sees your IP address and
          which assets are being priced — never your addresses or balances.
          Turning this off stops all price requests. Prices are indicative
          only; the exact crypto amount is always the one that counts, and
          test-network assets are never priced.</T>
        </Text>
        {showFiat ? (
          <>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Optional: a free CoinGecko Demo API key (from your CoinGecko
              developer dashboard) gives a higher rate limit than keyless
              requests. It is stored only on this device and sent only to
              api.coingecko.com. Saving runs one live price request with the
              key first, and nothing is saved if it fails. CoinGecko does not
              offer a way to confirm a Demo key is genuine, so a pass means
              the request with the key worked.</T>
            </Text>
            <AaField
              label="CoinGecko Demo API key (optional)"
              placeholder={tx('Demo API key from CoinGecko')}
              value={priceConfig?.demoApiKey ?? null}
              statusLine={
                priceConfig?.demoApiKey
                  ? t('settings.prices.keyChecked', { date: localDateLabel(priceConfig.verifiedAt) })
                  : null
              }
              onSave={async (draft) => {
                await setPriceDemoKey(draft);
                reloadPriceConfig();
              }}
              onClear={async () => {
                await clearPriceDemoKey();
                reloadPriceConfig();
              }}
            />
          </>
        ) : null}
      </View>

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

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Mainnet readiness</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{readinessIntroText()}</Text>
        {FEATURE_READINESS.map((f) => (
          <ReadinessRow key={f.id} feature={f} phrase={phraseState} theme={theme} />
        ))}
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          The ids under “Details for reviewers” (C1–C3, W1–W20 and the finding numbers) refer to the
          project&apos;s threat model: its mainnet-readiness checklist and its list of findings.
          </T>{' '}
          {readinessHintText()} {readinessSolanaDevnetText()}
        </Text>
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          <T>Account Abstraction (experimental)</T>
        </Text>
        <Text style={[styles.hint, { color: theme.warningText }]}>
          <T>Smart accounts, their modules and gas sponsorship are limited to test networks (see
          Mainnet readiness above): on a main network these settings cannot be saved and the
          smart-account options do not appear on the Send, Swap and WalletConnect screens.
          Clearing a setting saved earlier still works.</T>
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          Optional ERC-4337 setup per EVM chain: a bundler endpoint, a
          smart-account type (Kernel v3.3 or SimpleAccount) and its factory.
          Everything is verified before saving — the bundler must answer
          eth_chainId with this network&apos;s chain id and support EntryPoint
          v0.7, and the factory is checked on-chain through your configured
          RPC endpoint. When set, the Send and Swap screens offer
          an experimental &quot;from smart account&quot; toggle (token sends and swaps
          run as one atomic batch), and WalletConnect can connect dApps to
          the smart account. Off by default; nothing changes for regular
          sends.
          </T>{' '}{localize(INSECURE_ENDPOINT_MESSAGE)}
        </Text>
        {evmEndpoints.map((e) => (
          <AaChainRow key={e.network.chainId} network={e.network} />
        ))}
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          <T>Upgrade this account (EIP-7702)</T>
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Turns the active account into a Kernel v3.3 smart account at the same
          address, on the active network, and shows its current status. You can
          undo it at any time. The wallet only ever delegates to the pinned
          Kernel v3.3 contract and never signs an account delegation for a dApp.</T>
        </Text>
        <Button
          title="Upgrade this account"
          variant="secondary"
          onPress={() => navigation.navigate('UpgradeAccount')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Session keys</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Let a separate key on this device (or a dApp, over WalletConnect) make only the calls you
          list, until a deadline you choose. Your Kernel account enforces the limits on-chain, and you
          can revoke a session at any time. Needs a deployed Kernel v3.3 smart account or an upgraded
          account. Sessions and their keys are not part of the recovery phrase: they do not survive a
          wipe or a restore, so revoke them before wiping.</T>
        </Text>
        <Button
          title="Sessions"
          variant="secondary"
          onPress={() => navigation.navigate('Sessions')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Guardians (social recovery)</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Let people you choose replace the key of your deployed Kernel smart account if you lose your
          recovery phrase. This is a trade-off, not a safety guarantee: enough guardians together could
          also take the account, and guardians can sign messages as the account from the moment they are
          installed (with no delay and no veto). Not available for an account upgraded with EIP-7702. The
          guardian modules have no published audit of their deployed versions.</T>
        </Text>
        <Button
          title="Guardians for this account"
          variant="secondary"
          onPress={() => navigation.navigate('Guardians')}
        />
        <Button
          title="Inheritance (demonstration)"
          variant="secondary"
          onPress={() => navigation.navigate('Inheritance')}
        />
        <Button
          title="Recover an account with guardians"
          variant="secondary"
          onPress={() => navigation.navigate('RecoverAccount')}
        />
        <Button
          title="Approve a recovery (as a guardian)"
          variant="secondary"
          onPress={() => navigation.navigate('ApproveRecovery')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Passkey (device biometrics signer)</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(PASSKEY_EXPLANATION)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(PASSKEY_SELF_CALL_RISK)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Needs a deployed Kernel v3.3 smart account (not an EIP-7702 upgrade).</T> {localize(PASSKEY_AUDIT_NOTE)}
        </Text>
        {(() => {
          const gate = passkeyGateNow();
          return gate.ok ? null : <WarningBox>{gate.reason}</WarningBox>;
        })()}
        <Button title="Passkey for this account" variant="secondary" onPress={() => navigation.navigate('Passkey')} />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>WalletConnect</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {`${t('settings.wc.intro', { mainnet: EVM_MAINNET.label, testNetworks: testNetworkLabelsShown() })} `}
          <T>
          Requires a relay project id — create one for free at
          dashboard.reown.com. The id is public app configuration, not a
          secret; no account or personal data from this wallet is involved.
          If a connection was already opened this session, a changed id
          takes effect after the app restarts.
          </T>
        </Text>
        <AaField
          label="Reown / WalletConnect project id"
          placeholder={tx('32-character id from dashboard.reown.com')}
          value={wcProject?.projectId ?? null}
          statusLine={wcProjectIdStatusLine(wcProject)}
          saveLabel="Save"
          // Removing is offered only for an id the user saved: with the
          // built-in id in use there is nothing to remove.
          clearable={wcProject?.source === 'saved'}
          clearControl={{
            label: WC_PROJECT_ID_CLEAR_LABEL,
            accessibilityLabel: WC_PROJECT_ID_CLEAR_A11Y_LABEL,
            confirmTitle: WC_PROJECT_ID_CLEAR_CONFIRM_TITLE,
            confirmMessage: WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE,
          }}
          onSave={async (draft) => {
            await setWcProjectId(draft);
            reloadWcProjectId();
          }}
          onClear={async () => {
            await clearWcProjectId();
            reloadWcProjectId();
          }}
        />
        <Button
          title="Connected apps"
          variant="secondary"
          onPress={() => navigation.navigate('Connections')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Apps (in-app browser)</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>A short, fixed list of apps that open inside the wallet, on test networks only. They connect through the same
          approval sheet as WalletConnect. Their connections are listed on the Connected apps screen (open it with the
          &quot;Connected apps&quot; button in the WalletConnect section above, or with &quot;Manage connections&quot; in
          Apps), and a site that is open can be disconnected from the Connection button on its browser bar.</T>
        </Text>
        <Button title="Open Apps" variant="secondary" onPress={() => navigation.navigate('Apps')} />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Multi-signature accounts</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MULTISIG_SETTINGS_BLURB)}</Text>
        <Button title="Multi-signature accounts" variant="secondary" onPress={() => navigation.navigate('Multisig')} />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Contacts</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Named addresses for each chain, picked from the Send screen. A name
          is shown only for an exact address match, always with the full
          address; look-alike addresses get a warning instead.</T>
        </Text>
        <Button
          title="Manage contacts"
          variant="secondary"
          onPress={() => navigation.navigate('Contacts')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Prove address ownership</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Sign a challenge you were given (or your own statement) with this account or its smart
          account, and share a proof anyone can check. Website logins are not signed here — they go
          through WalletConnect.</T>
        </Text>
        <Button
          title="Prove ownership"
          variant="secondary"
          onPress={() => navigation.navigate('ProveOwnership')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Tokens</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Track ERC-20 tokens on the Home screen: balances, and sending them.</T>{' '}
          {localize(settingsTokensFeeSentence())}{' '}
          {t('settings.tokens.perNetwork', { network: evmChain.label })}
        </Text>
        <Button
          title="Manage tokens"
          variant="secondary"
          onPress={() => navigation.navigate('Tokens')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>{SPENDING_SECTION_TITLE}</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_SETTINGS_HINT)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_HONESTY_SENTENCE)}</Text>
        <Button
          title="Spending limits"
          variant="secondary"
          onPress={() => navigation.navigate('SpendingLimits')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Token approvals</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>See which contracts may move your tracked tokens and NFT collections
          without asking you again, and revoke them. Revoking is an ordinary
          transaction with a normal network fee.</T>
        </Text>
        <Button
          title="Token approvals"
          variant="secondary"
          onPress={() => navigation.navigate('Approvals')}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Swaps</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Swapping (the Swap link on the Home screen) is priced by the 0x
          aggregator and needs your own API key — create one for free at
          dashboard.0x.org. The key is stored only on this device and sent
          only to api.0x.org with quote requests; it is never bundled or
          committed anywhere. Saving verifies the key first with one live
          quote request (nothing is traded), and a rejected key is not
          saved. The feature stays off until a key is saved here.</T>
        </Text>
        <AaField
          label="0x API key"
          placeholder={tx('API key from dashboard.0x.org')}
          value={swapConfig?.apiKey ?? null}
          statusLine={
            swapConfig?.apiKey
              ? t('settings.swaps.keyVerified', { date: localDateLabel(swapConfig.verifiedAt) })
              : null
          }
          onSave={async (draft) => {
            const taker = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address;
            if (!taker) {
              throw new Error(tx('No Ethereum address is available to verify the key with.'));
            }
            await setSwapApiKey(draft, taker);
            reloadSwapConfig();
          }}
          onClear={async () => {
            await clearSwapApiKey();
            reloadSwapConfig();
          }}
        />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Developer</T></Text>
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
        {/* Test networks only (readiness isTestNetwork): never rendered on
            mainnet or on a network the user added as a main network. */}
        {minimumFeeRehearsalOffered(evmChain.caip2) ? (
          <>
            <View style={styles.toggleRow}>
              <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
                {localize(MINIMUM_FEE_REHEARSAL_SWITCH_LABEL)}
              </Text>
              <Switch {...switchColors(theme)}
                accessibilityLabel={localize(MINIMUM_FEE_REHEARSAL_SWITCH_LABEL)}
                accessibilityRole="switch"
                accessibilityState={{ checked: minimumFeeArmed }}
                value={minimumFeeArmed}
                onValueChange={(v) => void setMinimumFeeRehearsal(evmChain.caip2, v)}
              />
            </View>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MINIMUM_FEE_REHEARSAL_HINT)}</Text>
          </>
        ) : null}
        {/* The PIN hashing cost (pass p21f): test networks only, like the
            rehearsal above; it never touches a PIN or the PIN record. */}
        {pinCostMeasurementOffered(evmChain.caip2) ? <PinCostMeasurement /> : null}
        {/* The navigation bar's last style attempt (pass p23-build finding 3):
            the outcome is read here instead of inferred from a silent log.
            Nothing is shown off Android. */}
        {navigationBarLine !== null ? (
          <Text style={[styles.hint, { color: theme.text }]}>{navigationBarLine}</Text>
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

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Danger zone</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Wiping removes the recovery phrase from this device&apos;s secure
          storage. Your written backup remains the only way to restore the
          wallet.</T>
        </Text>
        <Button title="Wipe wallet from this device" variant="destructive" onPress={onWipe} />
      </View>

      <Text style={[styles.about, { color: theme.textMuted }]}>
        <T>Shiba Wallet is non-custodial: keys are generated, stored and used
        only on this device.</T>
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 24,
    gap: 28,
  },
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  subTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  revealBlock: {
    gap: 14,
  },
  hint: {
    fontSize: 13,
    lineHeight: 19,
  },
  about: {
    fontSize: 12,
    textAlign: 'center',
  },
  endpointRow: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  endpointHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  endpointLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  endpointTag: {
    fontSize: 12,
    flexShrink: 1,
    marginLeft: 8,
    textAlign: 'right',
  },
  endpointEditor: {
    gap: 10,
  },
  endpointUrl: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  endpointNote: {
    fontSize: 12,
    lineHeight: 17,
  },
  endpointInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  endpointButtons: {
    flexDirection: 'row',
    gap: 10,
  },
  endpointButton: {
    flex: 1,
  },
  // Choice chips whose labels are several words ("Ethereum Sepolia"): they
  // flow onto more rows instead of squeezing four into one row, where each
  // was too narrow for a single word and the text broke mid-word. With the
  // minimum width, two chips share a row when the row is at least 290
  // points wide, otherwise each takes a row of its own; the width left for
  // the label (140 minus the button's padding and border, about 97 points)
  // is meant to hold the longest single word of these labels at the
  // button's 16-point font, so a label breaks only between words. That was
  // reasoned from the styles, not measured on a device.
  choiceChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  choiceChip: {
    flexGrow: 1,
    flexBasis: '40%',
    minWidth: 140,
    // Pass p20c finding 20: a chip whose label wraps to two lines made its
    // row taller and the neighbour (stretched to the row) kept its label at
    // the top. Every chip now has one minimum height and centres its label
    // vertically, so chips in one row line up whatever their label length
    // (the label itself is centred horizontally in components.tsx).
    minHeight: 56,
    justifyContent: 'center',
  },
  aaField: {
    gap: 8,
  },
  aaFieldLabel: {
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  aaStatus: {
    fontSize: 13,
  },
  aaVerified: {
    fontSize: 12,
    lineHeight: 17,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  readinessTitle: {
    flexShrink: 1,
  },
  readinessChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 10,
    marginLeft: 8,
  },
  readinessChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
});

import { useCallback, useEffect, useState } from 'react';
import { Alert, Switch, Text, TextInput, View } from 'react-native';
import { Button, WarningBox, switchColors, useFieldLabels } from '../../components';
import { T } from '../../i18n/T';
import { localize, t, tx } from '../../i18n/index';
import { localDateLabel } from '../../config/dates';
import type { EvmChainProfile, EvmNetworkChoice } from '../../config/evm-chain';
import {
  CUSTOM_NATIVE_DECIMALS,
  CUSTOM_NETWORK_CHAIN_ID_PLACEHOLDER,
  CUSTOM_NETWORK_NAME_PLACEHOLDER,
  CUSTOM_NETWORKS_READ_ONLY_MESSAGE,
  NATIVE_SYMBOL_NOTE,
  addCustomNetwork,
  blockTimeLine,
  describeRemoval,
  loadCustomNetworks,
  removalConfirmationText,
  removeCustomNetwork,
  resetCustomNetworks,
  supersededCustomNetworkNote,
  testNetworkTickNote,
  supersededCustomNetworks,
  type CustomNetworkRecord,
} from '../../wallet/custom-networks';
import { useTheme } from '../../theme';
import { requireLocalAuth } from '../../wallet/biometric';
import { maskUrlForDisplay } from '../../wallet/aa';
import { listSpendingScopes } from '../../wallet/spending-policy';
import { styles } from './styles';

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
export function CustomNetworksSection({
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

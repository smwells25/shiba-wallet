import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { FungibleAsset } from '@shiba-wallet/core';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, screenStyle, switchColors, useFieldLabels } from '../components';
import { useTheme } from '../theme';
import { maskedSpokenProps } from '../a11y';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { EVM_CHAIN_ID, SOLANA_CHAIN_ID } from '../wallet/send';
import { requireLocalAuth } from '../wallet/biometric';
import { listSolanaTokens, listTokens } from '../wallet/tokens';
import { SOLANA_DEVNET_CAIP2 } from '../config/defaults';
import { solanaNetworkLabel, splNativeSymbol } from '../wallet/spl-tokens';
import { useI18n } from '../i18n/useI18n';
import { T } from '../i18n/T';
import { formatUnits, parseUnits } from '../wallet/balances';
import { evmProfileByCaip2 } from '../config/evm-chain';
import {
  NATIVE_TOKEN,
  SPENDING_HONESTY_SENTENCE,
  SPENDING_LOOSEN_PROMPT,
  SPENDING_NO_ONCHAIN_NOTE,
  SPENDING_NOT_COUNTED_BEFORE_NOTE,
  SPENDING_REMOVE_PROMPT,
  SPENDING_RESET_PROMPT,
  SPENDING_SCREEN_EXPLAINER,
  WINDOW_PRESETS,
  isSolanaScopeChain,
  listSpendingPolicies,
  listSpendingScopes,
  parseCustomWindow,
  policyLooseningReasons,
  policySummary,
  removeSpendingPolicy,
  resetSpendingLimits,
  saveSpendingPolicy,
  spendingHistoryDamaged,
  spendingReadouts,
  solanaSpendingTokenOptions,
  solanaLimitMintSpoken,
  evmLimitRemoveLabel,
  solanaLimitRemoveLabel,
  spendingTokenOptions,
  spentReadoutText,
  windowLabel,
  type SpendingPolicy,
  type SpendingReadout,
  type SpendingScope,
  type WindowUnit,
} from '../wallet/spending-policy';
import { layout, radius, space, typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import type { ScreenLayout } from '../ui/screen-style';
import type { CardLayout } from '../ui/card-style';

type Props = NativeStackScreenProps<RootStackParamList, 'SpendingLimits'>;

const UNITS: WindowUnit[] = ['minutes', 'hours', 'days'];

/**
 * Spending limits (phase 12 item 3): per-token caps over a rolling window
 * for the ACTIVE account on the ACTIVE EVM network, checked by this app
 * before it signs (wallet/spending-policy.ts). Every surface carries the
 * honesty sentence: nothing on-chain enforces these limits.
 */
export function SpendingLimitsScreen({ navigation }: Props) {
  const theme = useTheme();
  const { t, tx, localize, language } = useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, activeAccount } = useWallet();
  const { evmChain, hideAmounts, solanaDevnet } = usePrefs();
  const owner = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  // The Solana section's scope (phase 26 item 3b): the active account's
  // Solana address on Solana devnet, the only network where this wallet
  // offers Solana token sends (spl-tokens.ts splSendGate).
  const solanaOwner = accounts.find((a) => a.chainId === SOLANA_CHAIN_ID)?.address ?? null;
  const solanaScope = useMemo<SpendingScope | null>(
    () => (solanaOwner && solanaDevnet ? { chain: SOLANA_DEVNET_CAIP2, owner: solanaOwner } : null),
    [solanaOwner, solanaDevnet],
  );
  const scope = useMemo<SpendingScope | null>(
    () => (owner ? { chain: evmChain.caip2, owner } : null),
    [owner, evmChain.caip2],
  );

  const [tracked, setTracked] = useState<FungibleAsset[]>([]);
  const [readouts, setReadouts] = useState<SpendingReadout[]>([]);
  const [damaged, setDamaged] = useState(false);
  const [elsewhere, setElsewhere] = useState<{ scope: SpendingScope; count: number }[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Form (add or edit)
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tokenChoice, setTokenChoice] = useState<string>(NATIVE_TOKEN);
  const [capText, setCapText] = useState('');
  const [windowChoice, setWindowChoice] = useState<number | 'custom'>(86400);
  const [customText, setCustomText] = useState('');
  const [customUnit, setCustomUnit] = useState<WindowUnit>('hours');
  const [allowOverride, setAllowOverride] = useState(false);
  const [countFees, setCountFees] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [editingPolicy, setEditingPolicy] = useState<SpendingPolicy | null>(null);
  const options = useMemo(() => {
    const base = spendingTokenOptions(evmChain.caip2, evmChain.displaySymbol, tracked);
    // A limit being edited keeps its token even if that token has since left
    // the tracked list (the token cannot be changed while editing).
    if (editingPolicy && !base.some((o) => o.token === editingPolicy.token)) {
      base.push({
        token: editingPolicy.token,
        symbol: editingPolicy.symbol,
        decimals: editingPolicy.decimals,
        label: `${editingPolicy.symbol} · ${editingPolicy.token.slice(0, 6)}…${editingPolicy.token.slice(-4)}`,
      });
    }
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `language`: the network coin's chip label is built through the string table (spendingTokenOptions, pass p28-emu2), so a language change must rebuild the options although the body does not name it.
  }, [evmChain.caip2, evmChain.displaySymbol, tracked, editingPolicy, language]);
  const chosen = options.find((o) => o.token === tokenChoice) ?? options[0]!;

  useEffect(() => {
    navigation.setOptions({ title: tx('Spending limits') });
  }, [navigation, tx]);

  const reload = useCallback(() => {
    if (!scope) return;
    let cancelled = false;
    Promise.all([
      // The scope's own chain (tokens are per chain since phase 13 item 1).
      listTokens(scope.chain).catch(() => [] as FungibleAsset[]),
      spendingReadouts(scope),
      listSpendingPolicies(scope),
      spendingHistoryDamaged(),
      listSpendingScopes(),
    ]).then(
      ([tokens, r, listing, historyDamaged, scopes]) => {
        if (cancelled) return;
        setTracked(tokens);
        setReadouts(r.readouts);
        setDamaged(r.damaged || listing.damaged || historyDamaged || scopes.damaged);
        setElsewhere(
          scopes.scopes.filter(
            (s) =>
              !(s.scope.chain === scope.chain && s.scope.owner.toLowerCase() === scope.owner.toLowerCase()) &&
              !(solanaScope && s.scope.chain === solanaScope.chain && s.scope.owner === solanaScope.owner),
          ),
        );
        setLoaded(true);
      },
      () => {
        if (!cancelled) {
          setDamaged(true);
          setLoaded(true);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope, solanaScope]);

  useEffect(reload, [reload]);

  const resetForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setEditingPolicy(null);
    setTokenChoice(NATIVE_TOKEN);
    setCapText('');
    setWindowChoice(86400);
    setCustomText('');
    setCustomUnit('hours');
    setAllowOverride(false);
    setCountFees(false);
    setFormError(null);
  };

  const onEdit = (p: SpendingPolicy) => {
    setFormOpen(true);
    setEditingId(p.id);
    setEditingPolicy(p);
    setTokenChoice(p.token);
    setCapText(formatUnits(p.cap, p.decimals, p.decimals));
    const preset = WINDOW_PRESETS.find((w) => w.seconds === p.windowSeconds);
    if (preset) {
      setWindowChoice(preset.seconds);
    } else {
      setWindowChoice('custom');
      if (p.windowSeconds % 86400 === 0) {
        setCustomText(String(p.windowSeconds / 86400));
        setCustomUnit('days');
      } else if (p.windowSeconds % 3600 === 0) {
        setCustomText(String(p.windowSeconds / 3600));
        setCustomUnit('hours');
      } else {
        setCustomText(String(Math.round(p.windowSeconds / 60)));
        setCustomUnit('minutes');
      }
    }
    setAllowOverride(p.allowOverride);
    setCountFees(p.countFees);
    setFormError(null);
  };

  const onSave = async () => {
    if (!scope) return;
    setFormError(null);
    let cap: bigint;
    try {
      cap = parseUnits(capText.trim(), chosen.decimals);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tx('Enter the limit as a number.'));
      return;
    }
    if (cap <= 0n) {
      setFormError(t('spendingSol.capInvalid'));
      return;
    }
    let windowSeconds: number;
    try {
      windowSeconds = windowChoice === 'custom' ? parseCustomWindow(customText, customUnit) : windowChoice;
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tx('Choose a time window.'));
      return;
    }
    // Loosening a saved limit asks for the device check first (finding 10),
    // like "Send anyway" does; a new limit or a tighter one needs none.
    const nextCountFees = chosen.token === NATIVE_TOKEN ? countFees : false;
    if (editingPolicy && editingId === editingPolicy.id) {
      const looser = policyLooseningReasons(editingPolicy, {
        cap,
        windowSeconds,
        allowOverride,
        countFees: nextCountFees,
      });
      if (looser.length > 0) {
        const auth = await requireLocalAuth(SPENDING_LOOSEN_PROMPT);
        if (!auth.ok) {
          setFormError(t('limits.notSavedLoosen', { changes: looser.map(localize).join(', '), message: auth.message }));
          return;
        }
      }
    }
    setBusy(true);
    try {
      await saveSpendingPolicy(
        scope,
        {
          ...(editingId ? { id: editingId } : {}),
          token: chosen.token,
          symbol: chosen.symbol,
          decimals: chosen.decimals,
          cap,
          windowSeconds,
          allowOverride,
          countFees: nextCountFees,
        },
        options.map((o) => o.token),
      );
      resetForm();
      reload();
    } catch (e) {
      setFormError(t('spendingSol.notSaved', { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const onRemove = (p: SpendingPolicy) => {
    if (!scope) return;
    Alert.alert(
      t('spendingSol.remove.title', { symbol: p.symbol }),
      // Masked under Hide amounts like every other readout (finding 10).
      t('limits.remove.body', { summary: policySummary(p, hideAmounts), symbol: p.symbol, network: evmChain.label }),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Remove'),
          style: 'destructive',
          onPress: async () => {
            // Removing a limit asks for the device check first, like "Send anyway".
            const auth = await requireLocalAuth(SPENDING_REMOVE_PROMPT);
            if (!auth.ok) {
              Alert.alert(t('accounts.notRemoved'), auth.message);
              return;
            }
            try {
              await removeSpendingPolicy(scope, p.id);
            } catch (e) {
              Alert.alert(t('accounts.notRemoved'), e instanceof Error ? e.message : String(e));
            }
            if (editingId === p.id) resetForm();
            reload();
          },
        },
      ],
    );
  };

  const onReset = () => {
    Alert.alert(
      tx('Reset spending limits?'),
      t('limits.reset.body'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Reset'),
          style: 'destructive',
          onPress: async () => {
            // Resetting deletes every limit: the same device check as removing one.
            const auth = await requireLocalAuth(SPENDING_RESET_PROMPT);
            if (!auth.ok) {
              Alert.alert(t('settings.custom.notReset'), auth.message);
              return;
            }
            await resetSpendingLimits();
            reload();
          },
        },
      ],
    );
  };

  const inputStyle = [
    styles.input,
    { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
  ];

  if (!scope) {
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <Text style={[styles.body, { color: theme.text }]}><T>No Ethereum account is loaded.</T></Text>
      </Screen>
    );
  }

  return (
    <Screen
      style={screenStyle(theme)}
      layout={CONTENT}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.networkLine, { color: theme.textMuted }]}>
        {activeAccount ? `${activeAccount.name} · ` : ''}
        {owner!.slice(0, 6)}…{owner!.slice(-4)} · {evmChain.label}
      </Text>

      <WarningBox>{SPENDING_HONESTY_SENTENCE}</WarningBox>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_SCREEN_EXPLAINER)}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_NO_ONCHAIN_NOTE)}</Text>

      {damaged ? (
        <View style={styles.block}>
          <WarningBox>{t('limits.damaged')}</WarningBox>
          <Button title="Reset spending limits" variant="destructive" onPress={onReset} />
        </View>
      ) : null}

      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('limits.section.evm', { network: evmChain.label })}</Text>
      {loaded && readouts.length === 0 && !damaged ? (
        <Text style={[styles.body, { color: theme.textMuted }]}>
          <T>No spending limits for this account on this network.</T>
        </Text>
      ) : null}
      {readouts.map((r) => (
        <Card
          key={r.policy.id}
          layout={CARD}
          style={{ backgroundColor: theme.card, borderColor: theme.border }}
        >
          <Text accessibilityRole="header" {...maskedSpokenProps(policySummary(r.policy, hideAmounts))} style={[styles.cardTitle, { color: theme.text }]}>{policySummary(r.policy, hideAmounts)}</Text>
          <Text {...maskedSpokenProps(spentReadoutText(r, hideAmounts))} style={[styles.body, { color: theme.text }]}>{spentReadoutText(r, hideAmounts)}</Text>
          {r.policy.token !== NATIVE_TOKEN ? (
            <Text style={[styles.mono, { color: theme.textMuted }]}>{t('limits.tokenContract', { token: r.policy.token })}</Text>
          ) : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {r.policy.allowOverride
              ? tx('“Send anyway” is allowed (after your device check).')
              : tx('No “Send anyway”: sends over the limit are refused.')}
            {r.policy.token === NATIVE_TOKEN
              ? ` ${r.policy.countFees ? tx('Network fees are counted.') : tx('Network fees are not counted.')}`
              : ''}
          </Text>
          <View style={styles.choiceRow}>
            <Button title="Edit" variant="secondary" onPress={() => onEdit(r.policy)} style={styles.choiceButton} />
            <Button
              title="Remove"
              accessibilityLabel={evmLimitRemoveLabel(r.policy.symbol, evmChain.label)}
              variant="secondary"
              onPress={() => onRemove(r.policy)}
              style={styles.choiceButton}
            />
          </View>
        </Card>
      ))}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_NOT_COUNTED_BEFORE_NOTE)}</Text>

      {formOpen ? (
        <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>
            {editingId ? tx('Edit limit') : tx('New limit')}
          </Text>

          <Text style={[styles.label, { color: theme.textMuted }]}><T>Token</T></Text>
          <View style={styles.choiceRow}>
            {options.map((o) => (
              <Button
                key={o.token}
                title={o.token === chosen.token ? `✓ ${o.label}` : o.label}
                variant={o.token === chosen.token ? 'primary' : 'secondary'}
                selected={o.token === chosen.token}
                disabled={editingId !== null && o.token !== chosen.token}
                onPress={() => {
                  setTokenChoice(o.token);
                  setFormError(null);
                }}
                style={styles.choiceButton}
              />
            ))}
          </View>

          <Text {...fieldLabel('limit', t('spendingSol.limitLabel', { symbol: chosen.symbol })).label} style={[styles.label, { color: theme.textMuted }]}>
            {t('spendingSol.limitLabel', { symbol: chosen.symbol })}
          </Text>
          <TextInput
            {...fieldLabel('limit', t('spendingSol.limitLabel', { symbol: chosen.symbol })).input}
            style={inputStyle}
            value={capText}
            onChangeText={(t) => {
              setCapText(t);
              setFormError(null);
            }}
            placeholder={t('spendingSol.limitPlaceholder', { symbol: chosen.symbol })}
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
          />

          <Text style={[styles.label, { color: theme.textMuted }]}>{t('spendingSol.window')}</Text>
          <View style={styles.choiceRow}>
            {WINDOW_PRESETS.map((w) => (
              <Button
                key={w.seconds}
                title={windowChoice === w.seconds ? `✓ ${windowLabel(w.seconds)}` : windowLabel(w.seconds)}
                variant={windowChoice === w.seconds ? 'primary' : 'secondary'}
                selected={windowChoice === w.seconds}
                onPress={() => setWindowChoice(w.seconds)}
                style={styles.choiceButton}
              />
            ))}
            <Button
              title={windowChoice === 'custom' ? '✓ Custom' : 'Custom'}
              variant={windowChoice === 'custom' ? 'primary' : 'secondary'}
              selected={windowChoice === 'custom'}
              onPress={() => setWindowChoice('custom')}
              style={styles.choiceButton}
            />
          </View>
          {windowChoice === 'custom' ? (
            <>
              <Text {...fieldLabel('custom-window', t('limits.customLength', { unit: localize(customUnit) })).label} style={[styles.label, { color: theme.textMuted }]}>{fieldLabel('custom-window', t('limits.customLength', { unit: localize(customUnit) })).text}</Text>
              <TextInput
                {...fieldLabel('custom-window', t('limits.customLength', { unit: localize(customUnit) })).input}
                style={inputStyle}
                value={customText}
                onChangeText={(t) => {
                  setCustomText(t);
                  setFormError(null);
                }}
                placeholder={tx('Number')}
                placeholderTextColor={theme.textMuted}
                keyboardType="number-pad"
              />
              <View style={styles.choiceRow}>
                {UNITS.map((u) => (
                  <Button
                    key={u}
                    title={customUnit === u ? `✓ ${u}` : u}
                    variant={customUnit === u ? 'primary' : 'secondary'}
                    selected={customUnit === u}
                    onPress={() => setCustomUnit(u)}
                    style={styles.choiceButton}
                  />
                ))}
              </View>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                <T>Between 1 minute and 366 days. The window rolls: a send counts until this much time has passed since it was sent.</T>
              </Text>
            </>
          ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('spendingSol.windowHint', { window: windowLabel(windowChoice) })}</Text>
          )}

          <View style={styles.switchRow}>
            <Switch {...switchColors(theme)}
              value={allowOverride}
              onValueChange={setAllowOverride}
              accessibilityLabel={tx('Allow Send anyway when this limit is reached')}
            />
            <Text style={[styles.switchLabel, { color: theme.text }]}>
              <T>Allow “Send anyway” when this limit is reached (still asks for your device check). Off: sends over the limit are refused.</T>
            </Text>
          </View>
          {chosen.token === NATIVE_TOKEN ? (
            <View style={styles.switchRow}>
              <Switch {...switchColors(theme)}
                value={countFees}
                onValueChange={setCountFees}
                accessibilityLabel={tx('Count network fees in this limit')}
              />
              <Text style={[styles.switchLabel, { color: theme.text }]}>
                <T>Count network fees too (the worst-case fee of each send). Off: only amounts sent count.</T>
              </Text>
            </View>
          ) : null}

          {formError ? <Text style={[styles.error, { color: theme.danger }]}>{formError}</Text> : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_HONESTY_SENTENCE)}</Text>
          <Button
            title={busy ? 'Saving…' : editingId ? 'Save changes' : 'Save limit'}
            onPress={() => void onSave()}
            disabled={busy || damaged}
          />
          <Button title="Cancel" variant="secondary" onPress={resetForm} />
        </Card>
      ) : (
        <Button
          title="Add a spending limit"
          onPress={() => {
            resetForm();
            setFormOpen(true);
          }}
          disabled={damaged || !loaded}
        />
      )}

      <SolanaLimitsSection scope={solanaScope} hasSolanaAccount={solanaOwner !== null} damaged={damaged} onChanged={reload} />

      {elsewhere.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Limits elsewhere</T></Text>
          {elsewhere.map((s) => (
            <Text key={`${s.scope.chain}|${s.scope.owner}`} style={[styles.body, { color: theme.text }]}>
              {t(s.count === 1 ? 'limits.elsewhere.one' : 'limits.elsewhere.many', {
                owner: `${s.scope.owner.slice(0, 6)}…${s.scope.owner.slice(-4)}`,
                network: isSolanaScopeChain(s.scope.chain) ? solanaNetworkLabel(s.scope.chain) : (evmProfileByCaip2(s.scope.chain)?.label ?? s.scope.chain),
                count: s.count,
              })}
            </Text>
          ))}
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Switch to that account and network to see or change them.</T>
          </Text>
        </>
      ) : null}
    </Screen>
  );
}

/**
 * The Solana section (phase 26 item 3b): limits on Solana TOKENS for the
 * active account's Solana address on Solana devnet, keyed by mint
 * (wallet/spending-policy.ts, a Solana scope). Deliberately smaller than the
 * EVM form: the network's tracked Solana tokens only (never SOL), the four
 * window presets, no "Send anyway", no "count network fees" (the fee is SOL,
 * a different asset), no edit — a limit is removed (after the device
 * check, like every loosening) and added again. Shown only while Solana
 * devnet is on: Solana token sends are offered nowhere else.
 */
function SolanaLimitsSection({
  scope,
  hasSolanaAccount,
  damaged,
  onChanged,
}: {
  scope: SpendingScope | null;
  hasSolanaAccount: boolean;
  damaged: boolean;
  onChanged: () => void;
}) {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  const fieldLabel = useFieldLabels();
  const { hideAmounts } = usePrefs();
  const [tokens, setTokens] = useState<FungibleAsset[]>([]);
  const [readouts, setReadouts] = useState<SpendingReadout[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [mint, setMint] = useState<string | null>(null);
  const [capText, setCapText] = useState('');
  const [windowSeconds, setWindowSeconds] = useState(86400);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => {
    if (!scope) return;
    let cancelled = false;
    Promise.all([listSolanaTokens(scope.chain).catch(() => [] as FungibleAsset[]), spendingReadouts(scope)]).then(
      ([list, r]) => {
        if (cancelled) return;
        setTokens(list);
        setReadouts(r.readouts);
        setLoaded(true);
      },
      () => {
        if (!cancelled) setLoaded(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope]);
  useEffect(reload, [reload]);

  const options = useMemo(() => (scope ? solanaSpendingTokenOptions(scope.chain, tokens) : []), [scope, tokens]);
  const chosen = options.find((o) => o.token === mint) ?? options[0] ?? null;

  if (!hasSolanaAccount) {
    return <Text style={[styles.hint, { color: theme.textMuted }]}>{t('spendingSol.noAccount')}</Text>;
  }
  if (!scope) {
    return <Text style={[styles.hint, { color: theme.textMuted }]}>{t('spendingSol.devnetOnly')}</Text>;
  }
  const network = solanaNetworkLabel(scope.chain);
  const coin = splNativeSymbol(scope.chain);

  const onSave = async () => {
    if (!chosen) return;
    setFormError(null);
    let cap: bigint;
    try {
      cap = parseUnits(capText.trim(), chosen.decimals);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : t('spendingSol.capInvalid'));
      return;
    }
    if (cap <= 0n) {
      setFormError(t('spendingSol.capInvalid'));
      return;
    }
    setBusy(true);
    try {
      await saveSpendingPolicy(
        scope,
        { token: chosen.token, symbol: chosen.symbol, decimals: chosen.decimals, cap, windowSeconds, allowOverride: false, countFees: false },
        options.map((o) => o.token),
      );
      setFormOpen(false);
      setCapText('');
      reload();
      onChanged();
    } catch (e) {
      setFormError(t('spendingSol.notSaved', { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const onRemove = (p: SpendingPolicy) => {
    Alert.alert(
      t('spendingSol.remove.title', { symbol: p.symbol }),
      t('spendingSol.remove.body', { summary: policySummary(p, hideAmounts), symbol: p.symbol, network }),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Remove'),
          style: 'destructive',
          onPress: async () => {
            // Removing a limit asks for the device check first, as on the EVM section.
            const auth = await requireLocalAuth(SPENDING_REMOVE_PROMPT);
            if (!auth.ok) {
              Alert.alert(t('accounts.notRemoved'), auth.message);
              return;
            }
            try {
              await removeSpendingPolicy(scope, p.id);
            } catch (e) {
              Alert.alert(t('accounts.notRemoved'), e instanceof Error ? e.message : String(e));
            }
            reload();
            onChanged();
          },
        },
      ],
    );
  };

  const inputStyle = [styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }];
  return (
    <>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
        {t('spendingSol.section.title', { network })}
      </Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {t('spendingSol.intro', { address: `${scope.owner.slice(0, 4)}…${scope.owner.slice(-4)}`, network, coin })}
      </Text>
      {loaded && readouts.length === 0 && !damaged ? (
        <Text style={[styles.body, { color: theme.textMuted }]}>{t('spendingSol.none', { network })}</Text>
      ) : null}
      {readouts.map((r) => (
        <Card key={r.policy.id} layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
          <Text accessibilityRole="header" {...maskedSpokenProps(policySummary(r.policy, hideAmounts))} style={[styles.cardTitle, { color: theme.text }]}>
            {policySummary(r.policy, hideAmounts)}
          </Text>
          <Text {...maskedSpokenProps(spentReadoutText(r, hideAmounts))} style={[styles.body, { color: theme.text }]}>
            {spentReadoutText(r, hideAmounts)}
          </Text>
          {/* Pass p26-emu2 finding 9: the mint visible in full, spoken short; Remove names the limit it removes. */}
          <Text accessibilityLabel={solanaLimitMintSpoken(r.policy.token)} style={[styles.mono, { color: theme.textMuted }]}>{t('spendingSol.mint', { mint: r.policy.token })}</Text>
          <View style={styles.choiceRow}>
            <Button
              title={tx('Remove')}
              accessibilityLabel={solanaLimitRemoveLabel(r.policy.symbol, network)}
              variant="secondary"
              onPress={() => onRemove(r.policy)}
              style={styles.choiceButton}
            />
          </View>
        </Card>
      ))}
      {formOpen && chosen ? (
        <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{t('spendingSol.newTitle')}</Text>
          <Text style={[styles.label, { color: theme.textMuted }]}>{tx('Token')}</Text>
          <View style={styles.choiceRow}>
            {options.map((o) => (
              <Button
                key={o.token}
                title={o.token === chosen.token ? `✓ ${o.label}` : o.label}
                variant={o.token === chosen.token ? 'primary' : 'secondary'}
                selected={o.token === chosen.token}
                onPress={() => {
                  setMint(o.token);
                  setFormError(null);
                }}
                style={styles.choiceButton}
              />
            ))}
          </View>
          <Text {...fieldLabel('sol-limit', t('spendingSol.limitLabel', { symbol: chosen.symbol })).label} style={[styles.label, { color: theme.textMuted }]}>
            {t('spendingSol.limitLabel', { symbol: chosen.symbol })}
          </Text>
          <TextInput
            {...fieldLabel('sol-limit', t('spendingSol.limitLabel', { symbol: chosen.symbol })).input}
            style={inputStyle}
            value={capText}
            onChangeText={(v) => {
              setCapText(v);
              setFormError(null);
            }}
            placeholder={t('spendingSol.limitPlaceholder', { symbol: chosen.symbol })}
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
          />
          <Text style={[styles.label, { color: theme.textMuted }]}>{t('spendingSol.window')}</Text>
          <View style={styles.choiceRow}>
            {WINDOW_PRESETS.map((w) => (
              <Button
                key={w.seconds}
                title={windowSeconds === w.seconds ? `✓ ${windowLabel(w.seconds)}` : windowLabel(w.seconds)}
                variant={windowSeconds === w.seconds ? 'primary' : 'secondary'}
                selected={windowSeconds === w.seconds}
                onPress={() => setWindowSeconds(w.seconds)}
                style={styles.choiceButton}
              />
            ))}
          </View>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('spendingSol.windowHint', { window: windowLabel(windowSeconds) })}</Text>
          {formError ? <Text style={[styles.error, { color: theme.danger }]}>{formError}</Text> : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SPENDING_HONESTY_SENTENCE)}</Text>
          <Button title={busy ? tx('Saving…') : t('spendingSol.save')} onPress={() => void onSave()} disabled={busy || damaged} />
          <Button title={tx('Cancel')} variant="secondary" onPress={() => setFormOpen(false)} />
        </Card>
      ) : options.length === 0 ? (
        loaded ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('spendingSol.noTokens', { network })}</Text> : null
      ) : (
        <Button
          title={t('spendingSol.add')}
          onPress={() => {
            setMint(options[0]!.token);
            setCapText('');
            setWindowSeconds(86400);
            setFormError(null);
            setFormOpen(true);
          }}
          disabled={damaged || !loaded}
        />
      )}
    </>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };
const CARD: CardLayout = { borderRadius: radius.md, padding: space.md, gap: layout.cardGap };

const styles = StyleSheet.create({
  networkLine: {
    fontSize: typeScale.footnote.fontSize,
  },
  sectionTitle: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: '600',
    marginTop: 8,
  },
  block: {
    gap: 10,
  },
  cardTitle: {
    fontSize: typeScale.bodyStrong.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
  },
  body: {
    fontSize: typeScale.body.fontSize,
    lineHeight: 21,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 18,
  },
  mono: {
    fontSize: typeScale.caption.fontSize,
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  },
  label: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: typeScale.body.fontSize,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  choiceButton: {
    paddingHorizontal: 16,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  switchLabel: {
    flex: 1,
    fontSize: typeScale.callout.fontSize,
    lineHeight: 19,
  },
  error: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 18,
  },
});

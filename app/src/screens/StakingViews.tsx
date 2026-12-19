import React, { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { httpTransport as evmHttpTransport, type StakeOutcomePreview } from '@shiba-wallet/chains-evm';
import type { Theme } from '../theme';
import { WarningBox } from '../components';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { localize, t, tx } from '../i18n/index';
import { maskedSpokenProps, spokenSiteName, spokenTokenName, withShortAddresses } from '../a11y';
import { stakingTokenName } from '../wallet/tokens';
import { formatUnits } from '../wallet/balances';
import {
  STETH_REBASING_NOTE,
  previewStakingPlan,
  stakeOutcomeSimulatedLines,
  stakingSummaryLines,
  type QuotedStatement,
  type StakingBalances,
  type StakingPlan,
} from '../wallet/staking';

/**
 * Presentational pieces of the Staking screen (phase 18 item 2): the
 * confirm rows and badge in the send screens' style, a protocol's own risk
 * statement quoted verbatim with its source and date, the balances card,
 * and the staking outcome card ("You send … / You receive ≈ …" from the
 * plan, checked against the asset-diff simulation of the same calls).
 */

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** Full-precision display of an 18-decimal amount (never truncates). */
export function exact18(amount: bigint): string {
  return formatUnits(amount, 18, 18);
}

/** The confirm-screen badge of the send and swap flows (TESTNET / mainnet). */
export function NetworkBadge({ label, testnet, theme }: { label: string; testnet: boolean; theme: Theme }) {
  useI18n();
  if (testnet) {
    return (
      <View style={[styles.badge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
        <Text style={[styles.badgeText, { color: theme.onTestnetFill }]}>{t('send.badge.testnet', { label })}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.badge, { backgroundColor: theme.dangerSurface, borderColor: theme.danger }]}>
      <Text style={[styles.badgeText, { color: theme.danger }]}>{t('send.badge.mainnet', { label })}</Text>
    </View>
  );
}

export function Row({
  label,
  value,
  sub = null,
  mono: monoFont,
  spoken,
  theme,
}: {
  label: string;
  value: string;
  sub?: string | null;
  mono?: boolean;
  /** When set, the row is read as this one sentence (a token's full name instead of its spelled-out symbol). */
  spoken?: string;
  theme: Theme;
}) {
  // A label, value or note that is an English table entry is shown in the
  // chosen language (phase 23 item 8); amounts and addresses pass unchanged.
  const { localize } = useI18n();
  return (
    <View
      style={[styles.row, { borderColor: theme.border }]}
      {...(spoken !== undefined ? { accessible: true, accessibilityLabel: spoken } : {})}
    >
      <Text accessibilityLabel={localize(label)} style={[styles.rowLabel, { color: theme.textMuted }]}>{localize(label)}</Text>
      {/* With a spoken label the row is ONE element. The amount stays
          selectable for sight, but a selectable Text is its own focusable,
          long-clickable node on Android, so TalkBack stopped on it a second
          time ("0.001315… stETH. Actions available", pass p20d finding 3);
          it is hidden from screen readers here, which hear the exact amount
          in the row's label. */}
      <Text
        selectable
        // Without a spoken label (a withdrawal request's "•••• stETH" under
        // Hide amounts) the masked amount is spoken "(amount hidden) stETH".
        {...(spoken !== undefined ? { importantForAccessibility: 'no' as const, accessibilityElementsHidden: true } : maskedSpokenProps(localize(value)))}
        style={[styles.rowValue, { color: theme.text }, monoFont ? { fontFamily: mono, fontSize: 13 } : null]}
      >
        {localize(value)}
      </Text>
      {sub ? <Text style={[styles.rowSub, { color: theme.textMuted }]}>{localize(sub)}</Text> : null}
    </View>
  );
}

/** A protocol's own statement, quoted verbatim, with the source and the date it was read. */
export function QuotedStatementCard({ statement, theme }: { statement: QuotedStatement; theme: Theme }) {
  useI18n();
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      {/* The wallet's own framing line through the string table (slice p29-P). The quoted sentences and the source's
          title are the protocol's own words and stay verbatim in English. */}
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{localize(statement.intro)}</Text>
      {statement.sentences.map((s) => (
        <Text key={s} style={[styles.quote, { color: theme.text, borderColor: theme.border }]}>
          “{s}”
        </Text>
      ))}
      {/* Spoken with the site's name, not the raw URL (pass p20c finding 6). */}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${t('staking.source', { source: statement.source, read: statement.read })} ${spokenSiteName(statement.url)}`}
        accessibilityHint={tx('Opens the source in the browser')}
        onPress={() => void Linking.openURL(statement.url)}
      >
        <Text style={[styles.hint, { color: theme.accent }]}>
          {t('staking.source', { source: statement.source, read: statement.read })} {statement.url}
        </Text>
      </Pressable>
    </View>
  );
}

/** The holder's staking balances (exact figures; Hide amounts masks them). */
export function StakingBalancesCard({
  balances,
  hidden,
  nativeSymbol,
  holderLine,
  theme,
}: {
  balances: StakingBalances;
  hidden: boolean;
  nativeSymbol: string;
  /** Whose balances these are (staking.ts stakingBalancesHolderLine). */
  holderLine: string;
  theme: Theme;
}) {
  useI18n();
  const show = (amount: bigint, symbol: string) => (hidden ? `•••• ${symbol}` : `${exact18(amount)} ${symbol}`);
  // What a screen reader says for a balance row: the token's full name with
  // its symbol ("Liquid staked Ether 2.0 (stETH)"), the amount, the note.
  const say = (amount: bigint, symbol: string, sub: string | null) =>
    `${spokenTokenName(symbol, stakingTokenName(symbol))}: ${hidden ? tx('amount hidden') : exact18(amount)}${sub ? `. ${sub}` : ''}`;
  const lines: { label: string; value: string; sub?: string | null; spoken: string }[] = [];
  if (balances.lido) {
    // The balance rows' notes through the string table (slice p29-P); in English exactly the notes before.
    const stSub = tx('Rebasing: the balance changes when Lido’s oracle reports.');
    lines.push({ label: 'stETH', value: show(balances.lido.stETH, 'stETH'), sub: stSub, spoken: say(balances.lido.stETH, 'stETH', stSub) });
    const wstSub = balances.lido.wstETH > 0n && !hidden ? t('staking.balance.worthAtLidoRate', { amount: exact18(balances.lido.wstETHInStETH) }) : null;
    lines.push({ label: 'wstETH', value: show(balances.lido.wstETH, 'wstETH'), sub: wstSub, spoken: say(balances.lido.wstETH, 'wstETH', wstSub) });
  }
  if (balances.rETH !== null) {
    const rSub =
      balances.rETH > 0n && balances.rethEthValue !== null && !hidden
        ? t('staking.balance.worthAtRocketRate', { amount: exact18(balances.rethEthValue), symbol: nativeSymbol })
        : null;
    lines.push({ label: 'rETH', value: show(balances.rETH, 'rETH'), sub: rSub, spoken: say(balances.rETH, 'rETH', rSub) });
  }
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}><T>Your staking balances</T></Text>
      <Text selectable accessibilityLabel={withShortAddresses(holderLine)} style={[styles.hint, { color: theme.textMuted }]}>
        {holderLine}
      </Text>
      {lines.map((l) => (
        <Row key={l.label} label={l.label} value={l.value} sub={l.sub ?? null} spoken={l.spoken} theme={theme} />
      ))}
      {balances.rethLock?.locked ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('staking.rethLocked', { block: String(balances.rethLock.unlockBlock) })}
        </Text>
      ) : null}
      {balances.requests.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}><T>Lido withdrawal requests</T></Text>
          {balances.requests.map((r) => (
            <Row
              key={String(r.requestId)}
              label={t('staking.requestN', { id: String(r.requestId) })}
              value={hidden ? '•••• stETH' : `${exact18(r.amountOfStETH)} stETH`}
              sub={r.isClaimed ? 'Claimed.' : r.isFinalized ? 'Finalized: ready to claim.' : 'Waiting in Lido’s queue.'}
              theme={theme}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

/**
 * "You send … / You receive ≈ …" for a plan, plus what the asset-diff
 * simulation of the same calls says arrives (the token's own events, by
 * pinned contract address), and the rebasing note when stETH is involved.
 * Informational: the eth_call (or bundler) gate stays the only gate.
 */
export function StakeOutcomeCard({ url, plan, theme, nativeSymbol }: { url: string | null; plan: StakingPlan; theme: Theme; nativeSymbol: string }) {
  useI18n();
  const [preview, setPreview] = useState<StakeOutcomePreview | 'unavailable' | null>(null);
  const key = `${url ?? ''}|${plan.holder}|${plan.calls.map((c) => `${c.to}:${c.value}:${c.data.length}`).join(',')}`;
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setPreview(null);
  }
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    previewStakingPlan(evmHttpTransport(url), plan).then(
      (p) => {
        if (!cancelled) setPreview(p);
      },
      () => {
        if (!cancelled) setPreview('unavailable');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [url, plan]);
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      {stakingSummaryLines(plan).map((line) => (
        <Text key={line} style={[styles.summary, { color: theme.text }]}>
          {line}
        </Text>
      ))}
      {preview === null && url ? <Text style={[styles.hint, { color: theme.textMuted }]}><T>Simulating the outcome…</T></Text> : null}
      {preview === 'unavailable' || !url ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>The outcome simulation is not available from this endpoint right now.</T></Text>
      ) : null}
      {preview && preview !== 'unavailable' ? (
        preview.ok ? (
          <>
            {stakeOutcomeSimulatedLines(preview, nativeSymbol).map((line) => (
              <Text key={line} style={[styles.hint, { color: theme.textMuted }]}>
                {line}
              </Text>
            ))}
            {preview.skippedLogs > 0 ? (
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                {preview.skippedLogs === 1 ? tx('1 event could not be read, so this may be incomplete.') : t('staking.skippedLogs', { count: preview.skippedLogs })}
              </Text>
            ) : null}
          </>
        ) : (
          <WarningBox>{preview.revertReason ? t('staking.simulation.failedReason', { reason: preview.revertReason }) : tx('The simulation of these calls failed.')}</WarningBox>
        )
      ) : null}
      {plan.rebasing ? <Text style={[styles.hint, { color: theme.textMuted }]}>{STETH_REBASING_NOTE}</Text> : null}
    </View>
  );
}

export const stakingStyles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 48 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  label: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  input: { borderRadius: 10, borderWidth: 1, paddingVertical: 12, paddingHorizontal: 14, fontSize: 15 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choiceButton: { paddingHorizontal: 16 },
  fieldError: { fontSize: 13, lineHeight: 18 },
  notice: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 19 },
  stepTitle: { fontSize: 17, fontWeight: '700' },
  simulationOk: { fontSize: 14, fontWeight: '600' },
  successTitle: { fontSize: 26, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  box: { borderRadius: 12, borderWidth: 1, padding: 14 },
  monoText: { fontFamily: mono, fontSize: 13, lineHeight: 19 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toggleLabel: { fontSize: 14, flex: 1 },
});

const styles = StyleSheet.create({
  badge: { borderRadius: 12, borderWidth: 1.5, padding: 12, alignItems: 'center' },
  badgeText: { fontSize: 15, fontWeight: '700' },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10, gap: 4 },
  rowLabel: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5 },
  rowValue: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  rowSub: { fontSize: 13, fontVariant: ['tabular-nums'] },
  card: { borderRadius: 12, borderWidth: 1, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  quote: { fontSize: 14, lineHeight: 20, fontStyle: 'italic', borderLeftWidth: 3, paddingLeft: 10 },
  hint: { fontSize: 13, lineHeight: 19 },
  summary: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
});

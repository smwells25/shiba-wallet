import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { FungibleAsset } from '@shiba-wallet/core';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, WatchOnlyNotice, screenStyle } from '../components';
import { useTheme } from '../theme';
import { usePrefs } from '../wallet/PrefsContext';
import { useWallet, type AccountView } from '../wallet/WalletContext';
import { usePrices } from '../wallet/usePrices';
import { loadNativeBalance } from '../wallet/useBalances';
import { loadTokenBalance } from '../wallet/useTokenBalances';
import { listTokens } from '../wallet/tokens';
import { getAaConfig } from '../wallet/aa';
import { historySmartAccountFor } from '../wallet/activity-sentences';
import { loadPublicAccount } from '../wallet/storage';
import { cachedSlotAddresses } from '../wallet/bitcoin-signet';
import { resolveActiveNetworks } from '../config/defaults';
import { EVM_CHAIN_ID } from '../wallet/send';
import {
  PORTFOLIO_FIAT_OFF_NOTE,
  PORTFOLIO_NOT_COUNTED_NOTE,
  PORTFOLIO_READS_NOTE,
  PORTFOLIO_ROUNDING_NOTE,
  PORTFOLIO_WATCHED_HEADING,
  PORTFOLIO_WATCHED_NOTE,
  amountText,
  computePortfolio,
  formatMoney,
  holdingSpokenLabel,
  planPortfolio,
  portfolioCountedNote,
  portfolioGapLines,
  portfolioPriceIds,
  portfolioPriceSourceLine,
  portfolioSlotsFor,
  runPortfolioReads,
  spokenMoney,
  valueText,
  type GroupTotal,
  type PortfolioAccountInput,
  type PortfolioPlan,
  type PortfolioReadResult,
  type PortfolioReadTask,
  type PortfolioSlot,
} from '../wallet/portfolio';
import { PnlSection } from './PortfolioViews';
import { useI18n } from '../i18n/useI18n';
import { activeStoreProfile } from '../wallet/store-keys';
import { portfolioSnapshotKey, recordPortfolioSnapshot } from '../wallet/insights';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';
import { layout, space } from '../theme-tokens';

type Props = NativeStackScreenProps<RootStackParamList, 'Portfolio'>;

/** The account inputs for the plan (public data only: addresses from the wallet and the public cache). */
async function accountInputs(args: {
  accountList: AccountView[];
  watchOnlyAccounts: AccountView[];
  multisigAccounts: AccountView[];
  activeIndex: number | null;
  activeOthers: Record<string, string>;
  evmCaip2: string;
  bitcoinSignet: boolean;
}): Promise<PortfolioAccountInput[]> {
  const aa = await getAaConfig(args.evmCaip2).catch(() => null);
  const out: PortfolioAccountInput[] = [];
  for (const a of args.accountList) {
    const kind = a.imported ? 'imported' : 'phrase';
    let otherAddresses: Record<string, string> | null = null;
    if (kind === 'phrase') {
      if (a.index === args.activeIndex) otherAddresses = args.activeOthers;
      else {
        // The Bitcoin slot carries the cached SIGNET address while "Use
        // Bitcoin signet" is on (phase 28 item 2), and is left out when that
        // address is not cached: never the mainnet one on a signet endpoint.
        const cached = await loadPublicAccount(a.index).catch(() => null);
        otherAddresses = cachedSlotAddresses(cached, { bitcoinSignet: args.bitcoinSignet, evmSlot: EVM_CHAIN_ID });
      }
    }
    let smartAccount: string | null = null;
    if (a.evmAddress) {
      try {
        smartAccount = historySmartAccountFor(a.evmAddress, a.index, aa);
      } catch {
        smartAccount = null;
      }
    }
    out.push({
      key: `${kind}:${a.index}`,
      // The decoration through the string table (slice p29-P); the plan and its labels are this screen's only.
      name: a.hidden ? t('portfolio.account.hiddenName', { name: a.name }) : a.name,
      kind,
      hidden: a.hidden,
      evmAddress: a.evmAddress,
      otherAddresses,
      smartAccount,
    });
  }
  for (const a of args.multisigAccounts) {
    out.push({
      key: `multisig:${a.index}`,
      name: a.name,
      kind: 'multisig',
      hidden: false,
      evmAddress: a.evmAddress,
      otherAddresses: null,
      smartAccount: null,
      ...(a.multisigInfo ? { multisigChain: a.multisigInfo.chain } : {}),
    });
  }
  for (const a of args.watchOnlyAccounts) {
    out.push({
      key: `watch:${a.index}`,
      name: a.name,
      kind: 'watch',
      hidden: false,
      evmAddress: a.evmAddress,
      otherAddresses: null,
      smartAccount: null,
    });
  }
  return out;
}

/** One balance read through the same loaders (and failover rule) as the Home screen. */
async function readTask(task: PortfolioReadTask): Promise<PortfolioReadResult> {
  if (task.asset.kind === 'native') {
    const load = await loadNativeBalance(task.asset.slot, task.holder.address);
    if (load.status === 'unavailable') return { status: 'unavailable', ...(load.note ? { note: load.note } : {}) };
    return {
      status: 'ok',
      amount: load.amount,
      decimals: load.endpoint.network.decimals,
      networkChainId: load.endpoint.network.chainId,
    };
  }
  const token = task.asset.token!;
  const load = await loadTokenBalance(token.assetId.reference, task.holder.address, { expectedChain: token.assetId.chainId });
  if (load.status === 'unavailable') return { status: 'unavailable', ...(load.note ? { note: load.note } : {}) };
  return { status: 'ok', amount: load.amount, decimals: token.decimals, networkChainId: load.endpoint.network.chainId };
}

/**
 * The portfolio (feature 96) and, below it, profit and loss (feature 97).
 * Read-only for every kind of account: nothing here can sign or send.
 */
export function PortfolioScreen({ navigation }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const { hideAmounts, showFiat, evmChain, solanaDevnet, bitcoinSignet } = usePrefs();
  const { accounts, activeAccount, accountList, watchOnlyAccounts, multisigAccounts } = useWallet();

  // Each slot as the network that serves it now (pass p26-emu1 finding 2):
  // with "Use Solana devnet" on, the Solana slot is Solana devnet (test SOL,
  // no value), never Solana mainnet.
  const slots: PortfolioSlot[] = useMemo(
    () =>
      portfolioSlotsFor(resolveActiveNetworks(null, solanaDevnet, bitcoinSignet), {
        caip2: evmChain.caip2,
        label: evmChain.label,
        displaySymbol: evmChain.displaySymbol,
        testnet: evmChain.testnet,
      }),
    [evmChain.caip2, evmChain.label, evmChain.displaySymbol, evmChain.testnet, solanaDevnet, bitcoinSignet],
  );

  const [plan, setPlan] = useState<PortfolioPlan | null>(null);
  const [results, setResults] = useState<Map<string, PortfolioReadResult>>(new Map());
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const generation = useRef(0);

  const activeOthers = useMemo(
    () => Object.fromEntries(accounts.filter((a) => a.chainId !== EVM_CHAIN_ID).map((a) => [a.chainId, a.address])),
    [accounts],
  );
  const accountsKey = [...accountList, ...watchOnlyAccounts, ...multisigAccounts]
    .map((a) => `${a.index}:${a.evmAddress ?? ''}:${a.hidden ? 1 : 0}`)
    .join(',');

  const load = useCallback(async () => {
    const gen = ++generation.current;
    // No state is set before the first await (an effect starts this load).
    const inputsPromise = accountInputs({
      accountList,
      watchOnlyAccounts,
      multisigAccounts,
      activeIndex: activeAccount && !activeAccount.watchOnly && !activeAccount.multisig ? activeAccount.index : null,
      activeOthers,
      evmCaip2: evmChain.caip2,
      bitcoinSignet,
    });
    try {
      const inputs = await inputsPromise;
      if (gen !== generation.current) return;
      setLoading(true);
      setNow(Date.now());
      const tokens: FungibleAsset[] = await listTokens(evmChain.caip2).catch(() => []);
      const next = planPortfolio({ accounts: inputs, slots, tokens });
      if (gen !== generation.current) return;
      setPlan(next);
      setResults(new Map());
      await runPortfolioReads(next.tasks, readTask, undefined, (key, result) => {
        if (gen === generation.current) setResults((prev) => new Map(prev).set(key, result));
      });
    } finally {
      if (gen === generation.current) setLoading(false);
    }
    // accountsKey covers every account's index, address and hidden flag; the arrays are new on every context render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [accountsKey, activeAccount?.index, activeAccount?.watchOnly, activeAccount?.multisig, activeOthers, evmChain.caip2, slots]);

  useEffect(() => {
    void load().catch(() => undefined);
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const { quotes, refresh: refreshPrices } = usePrices(plan ? portfolioPriceIds(plan) : []);
  const summary = useMemo(() => (plan ? computePortfolio({ plan, results, quotes }) : null), [plan, results, quotes]);
  const pending = plan ? plan.tasks.length - results.size : 0;

  // Phase 25 item 2: the risk overview (Insights) shows the shares of this
  // reading instead of reading the balances again. Only a COMPLETE reading
  // (every planned read answered) is handed over, in memory only, keyed by
  // the storage profile and by exactly these accounts and network.
  useEffect(() => {
    if (!plan || !summary || loading || pending > 0) return;
    recordPortfolioSnapshot({
      profile: activeStoreProfile().id,
      key: portfolioSnapshotKey([...accountList, ...watchOnlyAccounts, ...multisigAccounts], evmChain.caip2),
      summary,
      notRead: plan.notRead.length,
      showFiat,
      at: Date.now(),
    });
    // accountsKey stands for the three account arrays, which are new on every context render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [plan, summary, loading, pending, showFiat, evmChain.caip2, accountsKey]);

  const money = (m: Parameters<typeof formatMoney>[0]) => formatMoney(m, { hidden: hideAmounts });
  const sourceLine = summary ? portfolioPriceSourceLine(summary, now) : null;

  return (
    <Screen
      style={screenStyle(theme)}
      layout={CONTENT}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={() => {
            void load().catch(() => undefined);
            void refreshPrices();
          }}
          tintColor={theme.textMuted}
          colors={[theme.accent]}
        />
      }
    >
      {activeAccount?.watchOnly ? <WatchOnlyNotice /> : null}
      {!showFiat ? <WarningBox>{PORTFOLIO_FIAT_OFF_NOTE}</WarningBox> : null}

      <View
        style={[styles.totalCard, { backgroundColor: theme.card, borderColor: theme.border }]}
        accessible
        accessibilityLabel={
          summary
            ? `${t('portfolio.spoken.netWorthAmount', { amount: spokenMoney(summary.netWorth, { hidden: hideAmounts }) })}${summary.complete && pending === 0 ? '' : t('portfolio.spoken.notCompleteTail')}`
            : t('portfolio.spoken.netWorthLoading')
        }
      >
        <Text style={[styles.totalLabel, { color: theme.textMuted }]}><T>Net worth (US dollars)</T></Text>
        {summary ? (
          <Text style={[styles.total, { color: theme.text }]}>{showFiat ? `≈ ${money(summary.netWorth)}` : '—'}</Text>
        ) : (
          <ActivityIndicator color={theme.textMuted} />
        )}
        {pending > 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {pending === 1 ? t('portfolio.reading.one', { count: pending }) : t('portfolio.reading.many', { count: pending })}
          </Text>
        ) : summary && !summary.complete ? (
          <Text style={[styles.hint, { color: theme.warningText }]}><T>Not complete: see what is not counted below.</T></Text>
        ) : null}
        {sourceLine ? <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceLine}</Text> : null}
      </View>

      <Button title={t('insights.open')} variant="secondary" accessibilityHint={t('insights.open.hint')} onPress={() => navigation.navigate('Insights')} />

      {summary && plan ? (
        <>
          {portfolioGapLines(summary, plan).length > 0 && pending === 0 ? (
            <View style={styles.section}>
              {portfolioGapLines(summary, plan).map((line) => (
                <Text key={line} style={[styles.hint, { color: theme.warningText }]}>
                  {line}
                </Text>
              ))}
            </View>
          ) : null}

          <Section title={tx('By asset')}>
            {summary.byAsset.length === 0 ? <Empty text={tx('No balances found yet.')} /> : null}
            {summary.byAsset.map((a) => (
              <Row
                key={a.asset.id}
                label={t('portfolio.assetOn', { symbol: a.asset.symbol, network: a.asset.networkLabel })}
                amount={amountText(a.amount, a.asset.decimals, a.asset.symbol, hideAmounts)}
                value={valueText(a.status, a.value, hideAmounts)}
                spoken={holdingSpokenLabel({
                  label: t('portfolio.assetOn', { symbol: a.asset.symbol, network: a.asset.networkLabel }),
                  amount: a.amount,
                  decimals: a.asset.decimals,
                  symbol: a.asset.symbol,
                  status: a.status,
                  value: a.value,
                  quote: a.quote,
                  hidden: hideAmounts,
                  nowMs: now,
                })}
              />
            ))}
          </Section>

          <Section title={tx('By network')}>
            {summary.byNetwork.map((g) => (
              <GroupRow key={g.key} group={g} hidden={hideAmounts} />
            ))}
          </Section>

          <Section title={tx('By account')}>
            {summary.byAccount.map((g) => (
              <AccountGroup key={g.key} group={g} hidden={hideAmounts} now={now} />
            ))}
          </Section>

          {summary.watchedByAccount.length > 0 || watchOnlyAccounts.length > 0 ? (
            <Section title={localize(PORTFOLIO_WATCHED_HEADING)}>
              <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PORTFOLIO_WATCHED_NOTE}</T></Text>
              <View
                accessible
                accessibilityLabel={t('portfolio.spoken.watchedTotalAmount', { amount: spokenMoney(summary.watchedTotal, { hidden: hideAmounts }) })}
              >
                <Text style={[styles.rowLabel, { color: theme.text }]}>
                  {tx('Watched total (not counted in your net worth):')} {showFiat ? `≈ ${money(summary.watchedTotal)}` : '—'}
                </Text>
              </View>
              {summary.watchedByAccount.map((g) => (
                <AccountGroup key={g.key} group={g} hidden={hideAmounts} now={now} />
              ))}
            </Section>
          ) : null}
        </>
      ) : null}

      <Section title={tx('What is counted')}>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{portfolioCountedNote(evmChain.label)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PORTFOLIO_NOT_COUNTED_NOTE}</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PORTFOLIO_ROUNDING_NOTE}</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PORTFOLIO_READS_NOTE}</T></Text>
      </Section>

      <PnlSection
        slots={slots}
        solanaDevnet={solanaDevnet}
        bitcoinSignet={bitcoinSignet}
        accounts={accounts}
        activeAccount={activeAccount}
        evmCaip2={evmChain.caip2}
      />
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Empty({ text }: { text: string }) {
  const theme = useTheme();
  return <Text style={[styles.hint, { color: theme.textMuted }]}>{text}</Text>;
}

function Row({ label, amount, value, spoken }: { label: string; amount: string; value: string; spoken: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { backgroundColor: theme.card, borderColor: theme.border }]} accessible accessibilityLabel={spoken}>
      <Text style={[styles.rowLabel, { color: theme.text }]} numberOfLines={2}>
        {label}
      </Text>
      <View style={styles.rowFigures}>
        <Text style={[styles.rowAmount, { color: theme.text }]}>{amount}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{value}</Text>
      </View>
    </View>
  );
}

function GroupRow({ group, hidden }: { group: GroupTotal; hidden: boolean }) {
  const theme = useTheme();
  const extra = group.unvalued > 0 ? ` ${t('portfolio.group.notValuedCount', { count: group.unvalued })}` : '';
  return (
    <View
      style={[styles.row, { backgroundColor: theme.card, borderColor: theme.border }]}
      accessible
      accessibilityLabel={`${group.label}: ${spokenMoney(group.value, { hidden })}${extra}`}
    >
      <Text style={[styles.rowLabel, { color: theme.text }]}>{group.label}</Text>
      <Text style={[styles.rowAmount, { color: theme.text }]}>
        ≈ {formatMoney(group.value, { hidden })}
        {extra}
      </Text>
    </View>
  );
}

function AccountGroup({ group, hidden, now }: { group: GroupTotal; hidden: boolean; now: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.groupCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View accessible accessibilityLabel={`${group.label}: ${spokenMoney(group.value, { hidden })}`}>
        <Text style={[styles.rowLabel, { color: theme.text }]}>{group.label}</Text>
        <Text style={[styles.rowAmount, { color: theme.text }]}>≈ {formatMoney(group.value, { hidden })}</Text>
      </View>
      {group.holdings.map((h) => {
        const where = h.task.holder.role === 'smart' ? tx('smart account') : h.task.asset.networkLabel;
        // The plan's English label of a smart account ("Account 1’s smart account") through the table (slice p29-P).
        const holder = h.task.holder.role === 'smart' ? t('handle.renew.ownerSmart', { name: h.task.holder.accountName }) : h.task.holder.label;
        const label = `${h.task.asset.symbol} · ${where}`;
        return (
          <View
            key={h.task.key}
            style={styles.holding}
            accessible
            accessibilityLabel={holdingSpokenLabel({
              label: `${holder}, ${t('portfolio.assetOn', { symbol: h.task.asset.symbol, network: h.task.asset.networkLabel })}`,
              amount: h.amount,
              decimals: h.decimals,
              symbol: h.task.asset.symbol,
              status: h.status,
              value: h.value,
              quote: h.quote,
              hidden,
              nowMs: now,
            })}
          >
            <Text style={[styles.hint, { color: theme.textMuted }]}>{label}</Text>
            <Text style={[styles.hint, { color: theme.text }]}>
              {amountText(h.amount, h.decimals, h.task.asset.symbol, hidden)} · {valueText(h.status, h.value, hidden)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: space.xl };

const styles = StyleSheet.create({
  section: { gap: 10 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  hint: { fontSize: 13, lineHeight: 19 },
  totalCard: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 6 },
  totalLabel: { fontSize: 13, fontWeight: '600' },
  total: { fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
  row: { borderRadius: 12, borderWidth: 1, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowLabel: { fontSize: 15, fontWeight: '600', flexShrink: 1, flexGrow: 1 },
  rowFigures: { alignItems: 'flex-end', flexShrink: 1 },
  rowAmount: { fontSize: 15, fontVariant: ['tabular-nums'] },
  groupCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  holding: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
});


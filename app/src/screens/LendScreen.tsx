import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { httpTransport as evmHttpTransport, type LendingPosition, type ReserveState } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { spokenShortAddress } from '../a11y';
import { Button, ImportedKeyNotice, TestNetworksOnlyCard, WarningBox, screenStyle, switchColors, useFieldLabels } from '../components';
import { getEndpoint, withEndpoint, type NetworkEndpoint } from '../config/networks';
import { readinessGate } from '../config/readiness';
import { sanitizeEndpointMessage } from '../config/endpoint-probe';
import { useTheme } from '../theme';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { RiskWarnings } from '../components/RiskWarnings';
import { SpendingPolicyNotice } from '../components/SpendingPolicyViews';
import { AaDepositNote } from '../components/AaDepositNote';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../components/TransactionNoteField';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { formatUnits } from '../wallet/balances';
import { EVM_CHAIN_ID } from '../wallet/send';
import {
  aaAccountTypeLabel,
  aaSenderLabel,
  createAaClientFromConfig,
  effectiveAaAccountType,
  getAaConfig,
  isAaConfigured,
  resolveAaSender,
  type AaChainConfig,
  type AaClientBundle,
} from '../wallet/aa';
import {
  LendingRefusal,
  formatLending,
  lendingAccountRefusal,
  lendingActionLabel,
  lendingCallLines,
  lendingOfferFor,
  lendingSimulationText,
  lendingSmartAccountRefusal,
  readLendingView,
} from '../wallet/lending';
import { LendIntro, LendPositionCard, LendReserveCard } from './LendViews';
import { NetworkBadge, Row } from './StakingViews';
import { bindLendActions, useLendFlow } from './lend/useLendFlow';
import { lendSummary } from './lend/lend-summary';
import type { Choice } from './lend/lend-flow';
import { confirmStyles as styles, confirmContent } from '../ui/confirm-styles';
import { ConfirmSummary } from '../ui/ConfirmSummary';
import { ConfirmDetails, type ConfirmDetailItem } from '../ui/ConfirmDetails';
import { FeeTotalRow } from '../ui/FeeTotalRow';
import { detailRowLooks } from '../ui/detail-row-looks';
import { rowDetailItem } from '../ui/row-detail-item';
import { smartAccountSource } from '../wallet/source-phrase';
import { Screen } from '../ui/Screen';
import { TextField } from '../ui/TextField';
import { confirmFieldLook } from '../ui/text-field-looks';

/**
 * The route is registered in navigation.ts (`Lend: undefined`) and App.tsx;
 * the intersection keeps this screen type-correct either way.
 */
type Props = NativeStackScreenProps<RootStackParamList & { Lend: undefined }, 'Lend'>;


const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The smart-account bundle for the Lend screen, built from the node URL it is
 * pinned to (its quotes come from it, so the send is pinned to it like the
 * regular-account path). Null inputs = no smart account. A module-level hook
 * with plain inputs, as the Bridge screen's (the React Compiler cannot keep a
 * component-level memo whose inputs are derived from objects).
 */
function useLendSmartAccount(
  config: AaChainConfig | null,
  url: string | null,
  accountIndex: number | null,
  ownerAddress: string | null,
  chainIdDecimal: string,
): { bundle: AaClientBundle | null; url: string | null; error: string | null } {
  return useMemo(() => {
    if (!config || !url || accountIndex === null || !ownerAddress) return { bundle: null, url: null, error: null };
    try {
      const bundle = createAaClientFromConfig(config, { nodeUrl: url, chainId: BigInt(chainIdDecimal), accountIndex, ownerAddress });
      return { bundle, url, error: null };
    } catch (e) {
      return { bundle: null, url: null, error: errorText(e) };
    }
  }, [config, url, accountIndex, ownerAddress, chainIdDecimal]);
}

/**
 * Lend (feature 61, phase 26 item 2; docs/LENDING_VAULTS.md sections 7 and
 * 10): supply Circle's test USDC to Aave v3's Arbitrum Sepolia test market
 * and withdraw it, modelled on the Staking screen. TEST NETWORKS ONLY
 * (readiness row 'lending', enforced here before any request and again in
 * wallet/lending.ts), and only where the engine pins a market (Arbitrum
 * Sepolia). No borrowing.
 *
 * Every action goes through the EXISTING confirm idioms: the regular account
 * through prepareEvmSend / sendEvm (the exact USDC approval first when the
 * allowance is short, then the supply, quoted again after the approval has
 * taken effect — the Staking wrap's two steps), the smart account through
 * prepareAaCalls / sendAa as one all-or-nothing operation; a withdrawal is
 * one call either way. The plan's calls come from the engine's quote and
 * pass the engine's checkLendingCalls before anything is shown (and again
 * before each quote). Each confirm shows the network badge, the calls in
 * words, the reserve as read, the fee, the balance-change preview, the risk
 * card (Aave v3's pinned Pool named), the spending limits, the eth_call (or
 * bundler) gate, then the device check.
 */
export function LendScreen({ navigation }: Props) {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, signWith, activeAccount } = useWallet();
  const { evmChain, hideAmounts } = usePrefs();
  const account = accounts.find((a) => a.chainId === EVM_CHAIN_ID);
  const caip2 = evmChain.caip2;
  const symbol = evmChain.displaySymbol;
  const gate = readinessGate('lending', caip2);
  const offer = lendingOfferFor(caip2);
  const accountRefusal = lendingAccountRefusal(activeAccount ? { watchOnly: activeAccount.watchOnly, multisig: activeAccount.multisig } : null);

  const [endpoint, setEndpoint] = useState<NetworkEndpoint | null | undefined>(undefined);
  const [reloadTick, setReloadTick] = useState(0);
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [choice, setChoice] = useState<Choice>('supply');
  const [amountText, setAmountText] = useState('');
  const [withdrawAll, setWithdrawAll] = useState(false);
  // The flow's state (the phase, the messages, what a review shows, the results and what the receipt says):
  // lend/useLendFlow.ts; its steps are lend/lend-flow.ts.
  const flow = useLendFlow();
  const { phase, formError, setFormError, setPhase, setPlan, result, setResult, sentNetwork, setSentNetwork, approveTxid, setApproveTxid, outcome, setOutcome, aaResult, setAaResult } = flow;
  const { plan, eoaQuote, aaQuote, quotedUrl, notice } = flow.review;

  const [aaConfig, setAaConfig] = useState<AaChainConfig | null>(null);
  const [aaEnabled, setAaEnabled] = useState(false);

  useEffect(() => {
    navigation.setOptions({ title: t('lend.screenTitle') });
  }, [navigation, t]);

  useEffect(() => {
    let cancelled = false;
    getEndpoint(EVM_CHAIN_ID).then(
      (e) => !cancelled && setEndpoint(e ?? null),
      () => !cancelled && setEndpoint(null),
    );
    return () => {
      cancelled = true;
    };
  }, [caip2]);

  useEffect(() => {
    let cancelled = false;
    getAaConfig(caip2).then(
      (c) => !cancelled && setAaConfig(c),
      () => !cancelled && setAaConfig(null),
    );
    return () => {
      cancelled = true;
    };
  }, [caip2]);

  const url = endpoint && endpoint.network.chainId === caip2 ? endpoint.url : null;
  const ownerAddress = account?.address ?? null;
  // The smart account: only a Kernel v3.3 account set up for this network
  // (wallet/lending.ts lendingSmartAccountRefusal).
  const aaType = aaConfig ? effectiveAaAccountType(aaConfig, ownerAddress) : null;
  const aaConfigured = aaConfig !== null && isAaConfigured(aaConfig, ownerAddress);
  const smartRefusal = lendingSmartAccountRefusal(caip2, aaType, aaConfigured);
  const aaOffered = offer.ok && accountRefusal === null && smartRefusal === null && url !== null;
  const aaActive = aaOffered && aaEnabled;

  const aa = useLendSmartAccount(aaActive ? aaConfig : null, aaActive ? url : null, activeAccount?.index ?? null, ownerAddress, evmChain.chainIdDecimal);

  // The reserve and the position, through the shared failover rule. The
  // holder is the smart account on the smart-account path; the shown data
  // carries the key it was read for, so a stale reading is never shown as
  // current.
  const loadKey = `${caip2}|${ownerAddress ?? ''}|${aa.bundle ? 'aa' : 'eoa'}|${url ?? ''}|${reloadTick}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    state: ReserveState | null;
    position: LendingPosition | null;
    holder: { address: string; smartAccount: boolean } | null;
    error: string | null;
  } | null>(null);
  const canRead = !gate && offer.ok && accountRefusal === null && ownerAddress !== null;
  useEffect(() => {
    if (!canRead || !ownerAddress) return;
    let cancelled = false;
    const bundle = aa.bundle;
    void (async () => {
      try {
        const holder = bundle ? await resolveAaSender(bundle, ownerAddress) : ownerAddress;
        const { value } = await withEndpoint(EVM_CHAIN_ID, async (ep) => readLendingView(evmHttpTransport(ep.url), caip2, holder));
        if (!cancelled) setLoaded({ key: loadKey, state: value.state, position: value.position, holder: { address: holder, smartAccount: bundle !== null }, error: null });
      } catch (e) {
        if (cancelled) return;
        const text = e instanceof LendingRefusal ? e.message : sanitizeEndpointMessage(errorText(e));
        setLoaded({ key: loadKey, state: null, position: null, holder: null, error: text === '' ? t('lend.reserve.noDetails') : text });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canRead, ownerAddress, aa.bundle, caip2, loadKey, t]);
  const current = loaded && loaded.key === loadKey ? loaded : null;
  const loading = canRead && current === null;

  // ------------------------------------------------------------ guards
  if (gate) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        <TestNetworksOnlyCard feature={gate.feature} hint={gate.hint} />
      </Screen>
    );
  }
  if (!offer.ok || accountRefusal || !account) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        <Text style={[styles.hint, { color: theme.text }]}>{!offer.ok ? offer.text : accountRefusal ?? t('lend.refusal.noAccount')}</Text>
      </Screen>
    );
  }
  const deployment = offer.deployment;
  const asset = deployment.asset;
  if (endpoint === undefined) {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  // ------------------------------------------------------------ helpers
  // The handlers of this render: each runs a step of lend/lend-flow.ts with the real effects (lend/useLendFlow.ts).
  const { onReview, onApprove, onSend, aaSendGuarded, backToForm } = bindLendActions(flow, {
    account,
    evmChain,
    symbol,
    url,
    source: aaActive ? 'smart' : 'regular',
    aa,
    aaType,
    aaConfigured,
    deployment,
    choice,
    amountText,
    withdrawAll,
    setEndpoint,
    signWith,
    present: (title, detail) => Alert.alert(title, detail),
  });

  const onMax = () => {
    const position = current?.position;
    if (!position) return;
    setFormError(null);
    setAmountText(formatLending(position.walletBalance, deployment));
  };

  /**
   * The whole plan as one smart-account operation (aaSendGuarded), run under
   * the pre-prompt guard (phase 27 item 2): from the tap until the handler
   * returns the Approve button is disabled and a second tap starts nothing;
   * the busy line shows while the bundler check ('bundler') and the checks
   * after it ('final') run, before the device prompt.
   */
  const onAaSend = () => void prePrompt.guard.run((step) => aaSendGuarded(step));

  const sendingView = (text: string) => (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={theme.accent} />
      <Text style={[styles.hint, { color: theme.textMuted }]}>{text}</Text>
    </View>
  );
  const fmt = (u: bigint) => formatLending(u, deployment);
  const amountRow = plan ? (
    <Row
      label={plan.action.kind === 'supply' ? t('lend.confirm.supplying') : t('lend.confirm.withdrawing')}
      value={plan.quote.all ? t('lend.confirm.all', { amount: fmt(plan.quote.amount), symbol: asset.symbol }) : `${fmt(plan.quote.amount)} ${asset.symbol}`}
      theme={theme}
    />
  ) : null;
  const reserveCard = plan ? <LendReserveCard deployment={deployment} state={plan.state} theme={theme} /> : null;
  // The confirms below follow the one confirm layout: the badge and the title;
  // the summary sentence and the rows a person checks; the fee; everything that
  // warns or asks, as it is; "Details", closed; the buttons.
  const accountName = activeAccount?.name ?? null;
  const callItems = (lines: string[]): ConfirmDetailItem[] => lines.map((line) => ({ kind: 'line', text: line, tone: 'text' }));
  const feeRow = (label: string, fee: bigint) => (
    <FeeTotalRow look={detailRowLooks.strong} theme={theme} label={localize(label)} labelSpoken={{ accessibilityLabel: localize(label) }} feeOrTotal={fee} decimals={18} symbol={symbol} />
  );

  // ------------------------------------------------------------ success
  if (phase === 'success' && (result || aaResult) && plan) {
    return (
      <Screen key="lend-success" style={screenStyle(theme)} layout={confirmContent} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}>{aaResult ? tx('Sent to the bundler ✓') : tx('Sent ✓')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{lendingActionLabel(plan)}.</Text>
        {approveTxid ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('staking.success.approvalTx', { hash: approveTxid })}</Text> : null}
        <Text style={[styles.label, { color: theme.textMuted }]}>{aaResult ? tx('UserOperation hash') : tx('Transaction id')}</Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>
            {aaResult ? aaResult.userOpHash : result!.txid}
          </Text>
        </View>
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={aaResult?.userOpHash} />
        {result?.explorerUrl && evmChain.explorerTxBase ? (
          <Button title="View on block explorer" variant="secondary" onPress={() => void Linking.openURL(result.explorerUrl!)} />
        ) : null}
        {aaResult?.receiptState === 'pending' ? sendingView(tx('Bundling… waiting for the UserOperation receipt.')) : null}
        {aaResult?.receiptState === 'found' && aaResult.success === false ? (
          <WarningBox>{t('staking.success.reverted')}</WarningBox>
        ) : null}
        {aaResult?.receiptState === 'found' && aaResult.txHash ? (
          <>
            <Text style={[styles.label, { color: theme.textMuted }]}><T>Transaction</T></Text>
            <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text selectable style={[styles.monoText, { color: theme.text }]}>
                {aaResult.txHash}
              </Text>
            </View>
            {evmChain.explorerTxBase ? (
              <Button title="View on block explorer" variant="secondary" onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${aaResult.txHash}`)} />
            ) : null}
          </>
        ) : null}
        {outcome.state === 'waiting' && !aaResult ? sendingView(t('lend.success.waiting')) : null}
        {outcome.state === 'timeout' ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.outcome.timeout')}</Text> : null}
        {outcome.lines.map((line) => (
          <Text key={line} accessibilityLiveRegion="polite" style={[styles.simulationOk, { color: theme.text }]}>
            {line}
          </Text>
        ))}
        {sentNetwork && aaResult ? <TransactionNoteField network={sentNetwork} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} /> : null}
        {sentNetwork && !aaResult && result ? <TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} /> : null}
        <Button
          title="Done"
          onPress={() =>
            dismissKeyboardThenClose(() => {
              setResult(null);
              setAaResult(null);
              setSentNetwork(null);
              setApproveTxid(null);
              setPlan(null);
              setAmountText('');
              setWithdrawAll(false);
              setOutcome({ state: 'waiting', lines: [] });
              setPhase('form');
              setReloadTick((n) => n + 1);
            })
          }
        />
      </Screen>
    );
  }

  // ------------------------------------------------- approve (EOA, step 1)
  if ((phase === 'approve' || phase === 'approving') && plan?.approval && eoaQuote) {
    return (
      <Screen key="lend-approve" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 1 of 2 — Approve</T></Text>
        <ConfirmSummary theme={theme} text={lendSummary({ step: 'approve', plan, network: evmChain.label, source: { kind: 'regular', account: accountName } })} />
        {/* The spender is the party that may take the tokens: the row a person checks, as "To" on a send. */}
        <Row label="Token" value={plan.approval.token} mono theme={theme} />
        <Row label="Spender" value={plan.approval.spender} mono theme={theme} />
        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {/* Pass p26-emu2 finding 7: the approval's own preview (the allowance it sets), as the renewal's approval step shows. */}
        <BalanceChangePreview
          url={quotedUrl}
          request={{ from: account.address, to: eoaQuote.to, value: eoaQuote.amount, ...(eoaQuote.data ? { data: eoaQuote.data } : {}) }}
        />
        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />
        {eoaQuote.simulation.ok ? null : (
          <WarningBox>{t('staking.simulation.failed', { reason: lendingSimulationText(eoaQuote.simulation.reason) })}</WarningBox>
        )}
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),
            { kind: 'line', text: t('lend.approve.intro', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol }), tone: 'text' },
            ...(eoaQuote.simulation.ok ? [{ kind: 'line', text: tx('Pre-flight simulation passed (eth_call).') } as const] : []),
          ]}
        />
        {phase === 'approving' ? (
          sendingView(tx('Approving, then waiting for the approval to take effect…'))
        ) : (
          <>
            <Button title={t('lend.approve.button', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })} onPress={() => void onApprove()} disabled={!eoaQuote.simulation.ok} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} />
          </>
        )}
      </Screen>
    );
  }

  // ------------------------------------------------------- confirm (EOA)
  if ((phase === 'confirm' || phase === 'sending') && plan && eoaQuote) {
    return (
      <Screen key="lend-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        {plan.approval ? <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 2 of 2</T></Text> : null}
        {notice ? <Text style={[styles.notice, { color: theme.accent }]}>{notice}</Text> : null}
        <ConfirmSummary theme={theme} text={lendSummary({ step: 'confirm', plan, network: evmChain.label, source: { kind: 'regular', account: accountName } })} />
        {amountRow}
        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}
        {/* The reserve card can say that the reserve is paused or frozen: it stays above "Details", at the head of the warnings. */}
        {reserveCard}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <BalanceChangePreview
          url={quotedUrl}
          request={{ from: account.address, to: eoaQuote.to, value: eoaQuote.amount, ...(eoaQuote.data ? { data: eoaQuote.data } : {}) }}
        />
        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />
        <SpendingPolicyNotice owner={account.address} quote={eoaQuote} from={account.address} {...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {})} />
        {eoaQuote.simulation.ok ? null : (
          <WarningBox>{t('staking.simulation.failed', { reason: lendingSimulationText(eoaQuote.simulation.reason) })}</WarningBox>
        )}
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),
            { kind: 'heading', text: t('lend.calls.title') },
            ...callItems(lendingCallLines({ ...plan, calls: [plan.main] })),
            rowDetailItem({ label: t('lend.reserve.pool'), value: eoaQuote.to, mono: true }, localize),
            { kind: 'line', text: t('staking.worstCase', { gwei: formatUnits(eoaQuote.maxFeePerGas, 9, 9), gas: eoaQuote.gasLimit.toString() }) },
            ...(eoaQuote.simulation.ok ? [{ kind: 'line', text: tx('Pre-flight simulation passed (eth_call).') } as const] : []),
          ]}
        />
        {phase === 'sending' ? (
          sendingView(tx('Signing and broadcasting…'))
        ) : (
          <>
            <Button title={lendingActionLabel(plan)} onPress={() => void onSend()} disabled={!eoaQuote.simulation.ok} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} />
          </>
        )}
      </Screen>
    );
  }

  // ----------------------------------------------- confirm (smart account)
  if ((phase === 'aa-confirm' || phase === 'aa-sending') && plan && aaQuote) {
    const batch = aaQuote.calls.length > 1;
    return (
      <Screen key="lend-aa-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{t('staking.aa.title', { type: localize(aaAccountTypeLabel(aaQuote.accountType)) })}</Text>
        <ConfirmSummary theme={theme} text={lendSummary({ step: 'confirm', plan, network: evmChain.label, source: smartAccountSource(aaQuote, accountName) })} />
        {/* The one line of this review that says the operation also approves Aave's Pool to take funds: it stays above "Details", as the Token and Spender rows of the regular Approve step do. */}
        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}
        {amountRow}
        {/* A sponsored operation costs this account nothing: the row says so in words, as before, and is not a figure. */}
        {aaQuote.sponsored ? <Row label="Network fee" value="Sponsored — you pay 0" theme={theme} /> : feeRow('Max network fee (bundler estimate)', aaQuote.fee)}
        {/* The deposit already held for fees, directly under the fee it explains. */}
        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />
        {reserveCard}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <BalanceChangePreview
          url={url}
          request={{ from: aaQuote.sender, to: aaQuote.calls[0]!.to, value: aaQuote.calls[0]!.value, data: aaQuote.calls[0]!.data }}
          batch={aaQuote.calls.map((c) => ({ from: aaQuote.sender, to: c.to, value: c.value, data: c.data }))}
          note={batch ? t('preview.aaBatch.note') : t('preview.aaNote')}
        />
        <RiskWarnings url={url} wallet={aaQuote.sender} to={plan.main.to} data={plan.main.data} transfersSubmittedByOthers={true} />
        <SpendingPolicyNotice owner={account.address} quote={aaQuote} from={account.address} {...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {})} />
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            rowDetailItem({ label: tx('Owner account (signs)'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.aa.row.owner')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),
            rowDetailItem({ label: aaSenderLabel(aaQuote), value: aaQuote.sender, mono: true }, localize),
            { kind: 'heading', text: t('lend.calls.title') },
            ...callItems(lendingCallLines(plan)),
            ...aaQuote.calls.map((c, i) =>
              rowDetailItem({ label: t('staking.aa.call', { n: i + 1, count: aaQuote.calls.length }), value: c.to, sub: t('swap.aa.calldata', { bytes: c.data.length }), mono: true }, localize),
            ),
            rowDetailItem({ label: t('send.aa.row.smartBalance', { symbol }), value: `${formatUnits(aaQuote.senderBalance, 18, 18)} ${symbol}` }, localize),
            rowDetailItem({ label: tx('Deployment'), value: aaQuote.deployed ? tx('Already deployed') : tx('Will deploy with this operation') }, localize),
            { kind: 'line', text: tx('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).') },
          ]}
        />
        {phase === 'aa-sending' ? (
          sendingView(tx('Signing and submitting to the bundler…'))
        ) : (
          <>
            <Button title={t('staking.aa.button', { action: lendingActionLabel(plan) })} onPress={onAaSend} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
      </Screen>
    );
  }

  // --------------------------------------------------------------- form
  const position = current?.position ?? null;
  const reserve = current?.state ?? null;
  const loadError = current?.error ?? null;
  const amountLabel = t('send.field.amount', { symbol: asset.symbol });
  // iOS: automaticallyAdjustKeyboardInsets keeps the focused amount field above
  // the keyboard and Max and Review one drag away (see ImportKeyScreen.tsx;
  // seen in the iOS Simulator, pass p29-B). Android ignores the prop.
  return (
    <Screen key="lend-form" style={screenStyle(theme)} layout={confirmContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
      <LendIntro deployment={deployment} theme={theme} />

      {aaOffered ? (
        <View style={styles.toggleRow}>
          <Switch {...switchColors(theme)} accessibilityLabel={tx('Use the smart account')} value={aaEnabled} onValueChange={setAaEnabled} />
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}>
            <T>Use the smart account</T>
          </Text>
        </View>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{smartRefusal}</Text>
      )}

      {loading ? <ActivityIndicator color={theme.accent} accessibilityLabel={t('lend.reserve.loading')} /> : null}
      {aa.error ? <WarningBox>{t('lend.smart.setupFailed', { detail: aa.error })}</WarningBox> : null}
      {loadError ? (
        <>
          <WarningBox>{t('lend.reserve.error', { detail: loadError })}</WarningBox>
          <Button title="Try again" variant="secondary" onPress={() => setReloadTick((n) => n + 1)} />
        </>
      ) : null}
      {reserve ? <LendReserveCard deployment={deployment} state={reserve} theme={theme} /> : null}
      {position && current?.holder ? (
        <LendPositionCard deployment={deployment} position={position} holder={current.holder} hidden={hideAmounts} theme={theme} />
      ) : null}

      <View style={styles.choiceRow}>
        {(['supply', 'withdraw'] as Choice[]).map((c) => {
          const label = c === 'supply' ? t('lend.choice.supply') : t('lend.choice.withdraw');
          return (
            <Button
              key={c}
              title={choice === c ? `✓ ${label}` : label}
              variant={choice === c ? 'primary' : 'secondary'}
              selected={choice === c}
              style={styles.choiceButton}
              onPress={() => {
                setChoice(c);
                setWithdrawAll(false);
                setFormError(null);
              }}
            />
          );
        })}
      </View>
      {choice === 'withdraw' ? (
        <View style={styles.toggleRow}>
          <Switch {...switchColors(theme)} accessibilityLabel={t('lend.withdrawAll')} value={withdrawAll} onValueChange={setWithdrawAll} />
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}>
            {t('lend.withdrawAll')}
          </Text>
        </View>
      ) : null}
      {choice === 'withdraw' && withdrawAll ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.withdrawAll.note')}</Text>
      ) : (
        <>
          <TextField
            look={confirmFieldLook}
            theme={theme}
            field={fieldLabel('amount', amountLabel)}
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="decimal-pad"
            placeholder="0.1"
            placeholderTextColor={theme.textMuted}
          >
            {amountLabel}
          </TextField>
          {choice === 'supply' ? (
            <Button title="Max" variant="secondary" disabled={position === null} accessibilityHint={t('lend.max.hint')} onPress={onMax} />
          ) : null}
        </>
      )}
      {formError ? (
        <Text accessibilityLiveRegion="polite" style={[styles.fieldError, { color: theme.danger }]}>
          {formError}
        </Text>
      ) : null}
      {phase === 'preparing' ? sendingView(t('lend.preparing')) : <Button title="Review" onPress={() => void onReview()} disabled={loading} />}
    </Screen>
  );
}

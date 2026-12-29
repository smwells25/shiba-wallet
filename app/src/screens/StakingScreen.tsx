import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { httpTransport as evmHttpTransport } from '@shiba-wallet/chains-evm';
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
  LIDO_RISK_STATEMENT,
  ROCKET_POOL_RISK_STATEMENT,
  readLidoAvailability,
  readRocketPoolAvailability,
  readStakingBalances,
  stakingActionLabel,
  stakingBalancesHolderLine,
  stakingOfferFor,
  stakingSuccessBalanceNote,
  type LidoAvailability,
  type RocketPoolAvailability,
  type StakingBalances,
  type StakingOffer,
} from '../wallet/staking';
import {
  NetworkBadge,
  QuotedStatementCard,
  Row,
  StakeOutcomeCard,
  StakingBalancesCard,
  exact18,
} from './StakingViews';
import type { Choice } from './staking/staking-flow';
import { bindStakingActions, useStakingFlow } from './staking/useStakingFlow';
import { stakingSummary } from './staking/staking-summary';
import { confirmStyles as styles, confirmContent } from '../ui/confirm-styles';
import { ConfirmSummary } from '../ui/ConfirmSummary';
import { ConfirmDetails } from '../ui/ConfirmDetails';
import { FeeTotalRow } from '../ui/FeeTotalRow';
import { detailRowLooks } from '../ui/detail-row-looks';
import { rowDetailItem } from '../ui/row-detail-item';
import { smartAccountSource } from '../wallet/source-phrase';
import { Screen } from '../ui/Screen';
import { TextField } from '../ui/TextField';
import { confirmFieldLook } from '../ui/text-field-looks';

/**
 * The route is registered by the CTO (navigation.ts `Staking: undefined`,
 * App.tsx); the intersection keeps this screen type-correct before and
 * after that line lands.
 */
type Props = NativeStackScreenProps<RootStackParamList & { Staking: undefined }, 'Staking'>;

const CHOICE_LABEL: Record<Choice, string> = {
  'lido-steth': 'Stake → stETH',
  'lido-wsteth': 'Stake → wstETH',
  rocket: 'Stake → rETH',
  wrap: 'Wrap stETH',
  unwrap: 'Unwrap wstETH',
  unstake: 'Unstake (request)',
  claim: 'Claim',
  burn: 'Redeem rETH',
};

/** Which unit the amount field is in, per choice ('none' for Claim). */
function amountUnit(choice: Choice, nativeSymbol: string): string {
  switch (choice) {
    case 'lido-steth':
    case 'lido-wsteth':
    case 'rocket':
      return nativeSymbol;
    case 'wrap':
    case 'unstake':
      return 'stETH';
    case 'unwrap':
      return 'wstETH';
    case 'burn':
      return 'rETH';
    case 'claim':
      return 'none';
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Staking (features 57 and 58, phase 18 item 2; docs/STAKING.md): Lido
 * and, on Hoodi, Rocket Pool, on TEST NETWORKS ONLY (readiness row
 * 'staking', enforced here before any request and again in
 * wallet/staking.ts). A protocol card per available protocol quotes the
 * protocol's own risk statement with its source and date; on Sepolia the
 * "deprecated, no rewards" line comes from Lido's own status and a live
 * oracle read, and Unstake is refused after a live isPaused() read.
 *
 * Every action goes through the EXISTING confirm idioms: the regular
 * account through prepareEvmSend / sendEvm (an exact token approval first
 * when one is needed, as in the swap flow), the smart account (where the
 * Kernel contracts exist; never on Hoodi) through prepareAaCalls / sendAa
 * as one all-or-nothing operation. Each confirm shows the network badge,
 * the fee, the staking outcome ("You send … / You receive ≈ …" with the
 * rebasing note), the balance-change preview, the risk card, the spending
 * limits, the eth_call (or bundler) gate, then the device check.
 *
 * The flow (the phase, the plan and quotes under review, and each step that
 * has an effect) is in staking/staking-flow.ts and staking/useStakingFlow.ts;
 * this file loads the screen's data and lays the views out.
 */
export function StakingScreen({ navigation }: Props) {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, signWith, activeAccount } = useWallet();
  const { evmChain, hideAmounts } = usePrefs();
  const account = accounts.find((a) => a.chainId === EVM_CHAIN_ID);
  const caip2 = evmChain.caip2;
  const symbol = evmChain.displaySymbol;
  const gate = readinessGate('staking', caip2);

  const [endpoint, setEndpoint] = useState<NetworkEndpoint | null | undefined>(undefined);
  const [reloadTick, setReloadTick] = useState(0);

  const flow = useStakingFlow();
  const {
    phase,
    setPhase,
    formError,
    setFormError,
    setPlan,
    result,
    setResult,
    sentNetwork,
    setSentNetwork,
    approveTxid,
    setApproveTxid,
    stethTracked,
    setStethTracked,
    aaResult,
    setAaResult,
  } = flow;
  // What a review shows, handed over by the flow as one object.
  const { plan, eoaQuote, aaQuote, quotedUrl, notice } = flow.review;
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [choice, setChoice] = useState<Choice>('lido-steth');
  const [amountText, setAmountText] = useState('');

  // Smart account (Sepolia only, where the Kernel contracts exist).
  const [aaConfig, setAaConfig] = useState<AaChainConfig | null>(null);
  const [aaEnabled, setAaEnabled] = useState(false);

  useEffect(() => {
    navigation.setOptions({ title: tx('Staking') });
  }, [navigation, tx]);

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

  // The offer is pure (no request): the readiness gate and the pinned tables.
  let offer: StakingOffer | null = null;
  let offerError: string | null = null;
  if (!gate) {
    try {
      offer = stakingOfferFor(caip2);
    } catch (e) {
      offerError = errorText(e);
    }
  }

  const url = endpoint?.url ?? null;
  const aaType = aaConfig ? effectiveAaAccountType(aaConfig, account?.address) : null;
  const aaOffered =
    offer !== null &&
    offer.smartAccountRefusal === null &&
    aaConfig !== null &&
    isAaConfigured(aaConfig, account?.address) &&
    (aaType === 'kernel-v3.3' || aaType === 'kernel-7702') &&
    url !== null;
  const aaActive = aaOffered && aaEnabled;

  // The smart-account bundle, built from the node URL it is pinned to (its
  // quotes come from it, so the send is pinned to it like the EOA path).
  const aa = useMemo((): { bundle: AaClientBundle | null; url: string | null; error: string | null } => {
    if (!aaActive || !url || !aaConfig || !activeAccount || !account) return { bundle: null, url: null, error: null };
    try {
      const bundle = createAaClientFromConfig(aaConfig, {
        nodeUrl: url,
        chainId: BigInt(evmChain.chainIdDecimal),
        accountIndex: activeAccount.index,
        ownerAddress: account.address,
      });
      return { bundle, url, error: null };
    } catch (e) {
      return { bundle: null, url: null, error: `The smart account could not be set up: ${errorText(e)}` };
    }
  }, [aaActive, url, aaConfig, activeAccount, account, evmChain.chainIdDecimal]);

  // Live availability and balances, through the shared failover rule. The
  // holder is the smart account on the smart-account path. The shown data
  // carries the key it was read for, so a stale result is never shown as
  // current (loading = the key differs).
  const offered = offer !== null && (offer.lido !== null || offer.rocketPool !== null);
  const ownerAddress = account?.address ?? null;
  const loadKey = `${caip2}|${ownerAddress ?? ''}|${aa.bundle ? 'aa' : 'eoa'}|${url ?? ''}|${reloadTick}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    lido: LidoAvailability | null;
    rocket: RocketPoolAvailability | null;
    balances: StakingBalances | null;
    /** The address the balances were read for, and whether it is the smart account. */
    holder: { address: string; smartAccount: boolean } | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (gate || !offered || !ownerAddress) return;
    let cancelled = false;
    const bundle = aa.bundle;
    void (async () => {
      try {
        const holder = bundle ? await resolveAaSender(bundle, ownerAddress) : ownerAddress;
        const { value } = await withEndpoint(EVM_CHAIN_ID, async (ep) => {
          const node = evmHttpTransport(ep.url);
          const [l, r] = await Promise.all([readLidoAvailability(node, caip2), readRocketPoolAvailability(node, caip2)]);
          const b = await readStakingBalances(node, caip2, holder, r);
          return { l, r, b };
        });
        if (!cancelled) {
          setLoaded({
            key: loadKey,
            lido: value.l,
            rocket: value.r,
            balances: value.b,
            holder: { address: holder, smartAccount: bundle !== null },
            error: null,
          });
        }
      } catch (e) {
        if (cancelled) return;
        const text = sanitizeEndpointMessage(errorText(e));
        setLoaded({ key: loadKey, lido: null, rocket: null, balances: null, holder: null, error: text === '' ? 'No details were given.' : text });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gate, offered, ownerAddress, aa.bundle, caip2, loadKey]);
  const current = loaded && loaded.key === loadKey ? loaded : null;
  const loading = offered && current === null;
  const lido = current?.lido ?? null;
  const rocket = current?.rocket ?? null;
  const balances = current?.balances ?? null;
  const balancesHolder = current?.holder ?? null;
  const loadError = current?.error ?? null;

  // ------------------------------------------------------------ guards
  if (gate) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        <TestNetworksOnlyCard feature={gate.feature} hint={gate.hint} />
      </Screen>
    );
  }
  if (!account) {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <Text style={{ color: theme.textMuted }}><T>No Ethereum account.</T></Text>
      </View>
    );
  }
  if (endpoint === undefined || offer === null) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        {offerError ? <WarningBox>{offerError}</WarningBox> : <ActivityIndicator size="large" color={theme.accent} />}
      </Screen>
    );
  }
  if (offer.unavailable) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        <Text style={[styles.hint, { color: theme.text }]}>{offer.unavailable}</Text>
      </Screen>
    );
  }

  // ------------------------------------------------------------ the flow
  // The handlers of this render: each runs a step of the flow with the real
  // effects (staking/useStakingFlow.ts). Every message the flow presents goes
  // through `present`, the one presenter: an alert on the device.
  const { onReview, onApprove, onSend, onAaSend, backToForm } = bindStakingActions(flow, {
    account,
    evmChain,
    symbol,
    url,
    source: aaActive ? 'smart' : 'regular',
    aa,
    // A copy the React Compiler can see is a string: it cannot tell what
    // effectiveAaAccountType returns, and a value handed on here that might be
    // an object would keep it from preserving the memo of the session above.
    aaType: aaType === null ? null : (`${aaType}` as NonNullable<typeof aaType>),
    choice,
    amountText,
    setEndpoint,
    signWith,
    present: (title, detail) => Alert.alert(title, detail),
  });

  /**
   * The whole plan as one smart-account operation, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns Approve and Back are
   * disabled and a second tap starts nothing; the busy line shows while the
   * bundler check ('bundler') and then the spending checks ('final') run, before the
   * device prompt.
   */
  const onAaSendTap = () => void prePrompt.guard.run((step) => onAaSend(step));

  const sendingView = (text: string) => (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={theme.accent} />
      <Text style={[styles.hint, { color: theme.textMuted }]}>{text}</Text>
    </View>
  );
  const planNotes = plan
    ? plan.notes.map((n) => (
        <Text key={n} style={[styles.hint, { color: theme.textMuted }]}>
          {n}
        </Text>
      ))
    : null;
  // The confirms below follow the one confirm layout: the badge and the title;
  // the summary sentence and the rows a person checks; the fee (and the
  // worst-case total); everything that warns or asks, as it is; "Details",
  // closed; the buttons.
  const accountName = activeAccount?.name ?? null;
  const feeRow = (label: string, feeOrTotal: bigint) => (
    <FeeTotalRow look={detailRowLooks.strong} theme={theme} label={localize(label)} labelSpoken={{ accessibilityLabel: localize(label) }} feeOrTotal={feeOrTotal} decimals={18} symbol={symbol} />
  );

  // ------------------------------------------------------------ success
  if (phase === 'success' && (result || aaResult) && plan) {
    return (
      <Screen key="staking-success" style={screenStyle(theme)} layout={confirmContent} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}>{aaResult ? tx('Sent to the bundler ✓') : tx('Sent ✓')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{stakingActionLabel(plan.action, symbol)}.</Text>
        {approveTxid ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('staking.success.approvalTx', { hash: approveTxid })}</Text> : null}
        <Text style={[styles.label, { color: theme.textMuted }]}>{aaResult ? tx('UserOperation hash') : tx('Transaction id')}</Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>
            {aaResult ? aaResult.userOpHash : result!.txid}
          </Text>
        </View>
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={aaResult?.userOpHash} />
        {result?.explorerUrl ? (
          <Button title="View on block explorer" variant="secondary" onPress={() => void Linking.openURL(result.explorerUrl!)} />
        ) : null}
        {/* Smart account: the receipt poll, the bundle transaction and its
            explorer link, mirroring SendScreen's smart-account success view
            (waitForAaReceipt / summarizeAaReceipt in wallet/aa.ts). */}
        {aaResult?.receiptState === 'pending' ? sendingView(tx('Bundling… waiting for the UserOperation receipt.')) : null}
        {aaResult?.receiptState === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>No receipt yet. The operation may still be included — keep the UserOperation hash above to look it up later.</T>
          </Text>
        ) : null}
        {aaResult?.receiptState === 'found' ? (
          <>
            {aaResult.success === false ? (
              <WarningBox>
                The bundler reports the operation was included but reverted on-chain. The gas was still charged to the
                smart account. None of the operation’s calls took effect.
              </WarningBox>
            ) : (
              <Text style={[styles.simulationOk, { color: theme.success }]}>
                {aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}
              </Text>
            )}
            {aaResult.txHash ? (
              <>
                <Text style={[styles.label, { color: theme.textMuted }]}><T>Transaction</T></Text>
                <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <Text selectable style={[styles.monoText, { color: theme.text }]}>
                    {aaResult.txHash}
                  </Text>
                </View>
                {evmChain.explorerTxBase ? (
                  <Button
                    title="View on block explorer"
                    variant="secondary"
                    onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${aaResult.txHash}`)}
                  />
                ) : null}
              </>
            ) : (
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                <T>
                The bundler&apos;s receipt did not include a recognizable transaction hash; look the UserOperation hash
                up in an ERC-4337 explorer you trust.
                </T>
              </Text>
            )}
          </>
        ) : null}
        {plan.rebasing ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {stakingSuccessBalanceNote({ smartAccount: aaResult !== null, stethTracked })}
          </Text>
        ) : null}
        {/* The private note (feature 87), as on the Send and Swap success
            views: a smart-account note is kept under the UserOperation hash
            and moved to the bundle transaction when its hash arrives
            (TransactionNoteField calls linkUserOperation). */}
        {sentNetwork && aaResult ? (
          <TransactionNoteField network={sentNetwork} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} />
        ) : null}
        {sentNetwork && !aaResult && result ? (
          <TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} />
        ) : null}
        <Button
          title="Done"
          onPress={() =>
            dismissKeyboardThenClose(() => {
              setResult(null);
              setAaResult(null);
              setSentNetwork(null);
              setStethTracked(null);
              setApproveTxid(null);
              setPlan(null);
              setAmountText('');
              setPhase('form');
              setReloadTick((t) => t + 1);
            })
          }
        />
      </Screen>
    );
  }

  // ------------------------------------------------- approve (EOA, step 1)
  if ((phase === 'approve' || phase === 'approving') && plan?.approval && eoaQuote) {
    return (
      <Screen key="staking-approve" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 1 of 2 — Approve</T></Text>
        <ConfirmSummary theme={theme} text={stakingSummary({ step: 'approve', plan, network: evmChain.label, nativeSymbol: symbol, source: { kind: 'regular', account: accountName } })} />
        {/* The spender is the party that may take the tokens: the rows a person checks, as "To" on a send. */}
        <Row label="Token" value={plan.approval.token} mono theme={theme} />
        <Row label="Spender" value={plan.approval.spender} mono theme={theme} />
        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />
        {eoaQuote.simulation.ok ? null : (
          <WarningBox>{t('staking.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>
        )}
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),
            { kind: 'line', text: t('staking.approve.intro', { contract: localize(plan.contractLabel), symbol: plan.approval.symbol, amount: exact18(plan.approval.amount) }), tone: 'text' },
            ...(eoaQuote.simulation.ok ? [{ kind: 'line', text: tx('Pre-flight simulation passed (eth_call).') } as const] : []),
          ]}
        />
        {phase === 'approving' ? (
          sendingView(tx('Approving, then waiting for the approval to take effect…'))
        ) : (
          <>
            <Button title={t('swap.approveButton', { symbol: plan.approval.symbol })} onPress={() => void onApprove()} disabled={!eoaQuote.simulation.ok} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} />
          </>
        )}
      </Screen>
    );
  }

  // ------------------------------------------------------- confirm (EOA)
  if ((phase === 'confirm' || phase === 'sending') && plan && eoaQuote) {
    return (
      <Screen key="staking-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        {plan.approval ? <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 2 of 2</T></Text> : null}
        {notice ? <Text style={[styles.notice, { color: theme.accent }]}>{notice}</Text> : null}
        <ConfirmSummary theme={theme} text={stakingSummary({ step: 'action', plan, network: evmChain.label, nativeSymbol: symbol, source: { kind: 'regular', account: accountName } })} />
        <StakeOutcomeCard url={quotedUrl} plan={plan} theme={theme} nativeSymbol={symbol} />
        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}
        {eoaQuote.amount > 0n ? feeRow(tx('Total (worst case)'), eoaQuote.total) : null}
        {/* The plan's notes can name a risk of the action: they stay above "Details", at the head of the warnings. */}
        {planNotes}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {/* The outcome card above carries the fuller stETH note when the plan
            involves stETH, so the preview's short row note is left out then
            (phase 19 item 4: the caveat was said twice). */}
        <BalanceChangePreview
          url={quotedUrl}
          request={{ from: account.address, to: eoaQuote.to, value: eoaQuote.amount, ...(eoaQuote.data ? { data: eoaQuote.data } : {}) }}
          rowNotes={!plan.rebasing}
        />
        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />
        <SpendingPolicyNotice
          owner={account.address}
          quote={eoaQuote}
          from={account.address}
          {...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {})}
        />
        {eoaQuote.simulation.ok ? null : (
          <WarningBox>{t('staking.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>
        )}
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),
            rowDetailItem({ label: plan.contractLabel, value: eoaQuote.to, mono: true }, localize),
            { kind: 'line', text: t('staking.worstCase', { gwei: formatUnits(eoaQuote.maxFeePerGas, 9, 9), gas: eoaQuote.gasLimit.toString() }) },
            ...(eoaQuote.simulation.ok ? [{ kind: 'line', text: tx('Pre-flight simulation passed (eth_call).') } as const] : []),
          ]}
        />
        {phase === 'sending' ? (
          sendingView(tx('Signing and broadcasting…'))
        ) : (
          <>
            <Button title={stakingActionLabel(plan.action, symbol)} onPress={() => void onSend()} disabled={!eoaQuote.simulation.ok} />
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
      <Screen key="staking-aa-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{t('staking.aa.title', { type: localize(aaAccountTypeLabel(aaQuote.accountType)) })}</Text>
        <ConfirmSummary theme={theme} text={stakingSummary({ step: 'action', plan, network: evmChain.label, nativeSymbol: symbol, source: smartAccountSource(aaQuote, accountName) })} />
        {/* The one line of this review that says the operation also approves the staking contract to take funds: it stays above "Details", as the Token and Spender rows of the regular Approve step do. */}
        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('staking.aa.batch', { amount: exact18(plan.approval.amount), symbol: plan.approval.symbol, contract: localize(plan.contractLabel) })}
          </Text>
        ) : null}
        <StakeOutcomeCard url={url} plan={plan} theme={theme} nativeSymbol={symbol} />
        {/* A sponsored operation costs this account nothing: the row says so in words, as before, and is not a figure. */}
        {aaQuote.sponsored ? <Row label="Network fee" value="Sponsored — you pay 0" theme={theme} /> : feeRow('Max network fee (bundler estimate)', aaQuote.fee)}
        {/* The deposit already held for fees, directly under the fee it explains. */}
        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />
        {/* The bundler note says the first operation of a new account may fail, and the plan's notes can name a risk: both stay above "Details", at the head of the warnings. */}
        {!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('aa.kernelNote.alchemy')}</Text>
        ) : null}
        {planNotes}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <BalanceChangePreview
          url={url}
          request={{ from: aaQuote.sender, to: aaQuote.calls[0]!.to, value: aaQuote.calls[0]!.value, data: aaQuote.calls[0]!.data }}
          batch={aaQuote.calls.map((c) => ({ from: aaQuote.sender, to: c.to, value: c.value, data: c.data }))}
          note={batch ? t('preview.aaBatch.note') : t('preview.aaNote')}
          rowNotes={!plan.rebasing}
        />
        <RiskWarnings url={url} wallet={aaQuote.sender} to={plan.main.to} data={plan.main.data} transfersSubmittedByOthers={true} />
        <SpendingPolicyNotice
          owner={account.address}
          quote={aaQuote}
          from={account.address}
          {...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {})}
        />
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            rowDetailItem({ label: tx('Owner account (signs)'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.aa.row.owner')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),
            rowDetailItem({ label: aaSenderLabel(aaQuote), value: aaQuote.sender, mono: true }, localize),
            ...aaQuote.calls.map((c, i) =>
              rowDetailItem({
                label: t('staking.aa.call', { n: i + 1, count: aaQuote.calls.length }),
                value: c.to,
                sub: c.value > 0n
                  ? t('swap.aa.calldataValue', { bytes: c.data.length, value: exact18(c.value), symbol })
                  : t('swap.aa.calldata', { bytes: c.data.length }),
                mono: true,
              }, localize),
            ),
            rowDetailItem({ label: t('send.aa.row.smartBalance', { symbol }), value: `${exact18(aaQuote.senderBalance)} ${symbol}` }, localize),
            rowDetailItem({ label: tx('Deployment'), value: aaQuote.deployed ? tx('Already deployed') : tx('Will deploy with this operation') }, localize),
            { kind: 'line', text: tx('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).') },
          ]}
        />
        {phase === 'aa-sending' ? (
          sendingView(tx('Signing and submitting to the bundler…'))
        ) : (
          <>
            <Button title={t('staking.aa.button', { action: stakingActionLabel(plan.action, symbol) })} onPress={onAaSendTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
      </Screen>
    );
  }

  // --------------------------------------------------------------- form
  const lidoOffered = offer.lido !== null;
  const rocketOffered = offer.rocketPool !== null;
  const choices: Choice[] = [
    ...(lidoOffered ? (['lido-steth', 'lido-wsteth'] as Choice[]) : []),
    ...(rocketOffered ? (['rocket'] as Choice[]) : []),
    ...(lidoOffered ? (['wrap', 'unwrap', 'unstake', 'claim'] as Choice[]) : []),
    ...(rocketOffered ? (['burn'] as Choice[]) : []),
  ];
  const unit = amountUnit(choice, symbol);
  const lidoRefusal = choice === 'unstake' ? lido?.unstakeRefusal ?? null : ['lido-steth', 'lido-wsteth'].includes(choice) ? lido?.stakeRefusal ?? null : null;
  const rocketRefusal = choice === 'rocket' ? rocket?.depositRefusal ?? null : null;

  return (
    <Screen key="staking-form" style={screenStyle(theme)} layout={confirmContent} keyboardShouldPersistTaps="handled">
      <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
      <Text style={[styles.hint, { color: theme.text }]}>
        <T>Staking puts test ETH into a liquid-staking protocol and gives you a token for it. These are test networks: the
        tokens have no value.</T>
      </Text>

      {lidoOffered ? (
        <>
          <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>Lido</Text>
          {lido?.honestyLine ? <WarningBox>{lido.honestyLine}</WarningBox> : null}
          {lido && lido.problems.length > 0 ? <WarningBox>{lido.stakeRefusal}</WarningBox> : null}
          <QuotedStatementCard statement={LIDO_RISK_STATEMENT} theme={theme} />
        </>
      ) : null}
      {rocketOffered ? (
        <>
          <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>Rocket Pool</Text>
          <QuotedStatementCard statement={ROCKET_POOL_RISK_STATEMENT} theme={theme} />
        </>
      ) : null}

      {offer.smartAccountRefusal && caip2 === 'eip155:560048' ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{offer.smartAccountRefusal}</Text>
      ) : null}
      {aaOffered ? (
        <View style={styles.toggleRow}>
          {/* Read once (pass p20c finding 6): the switch carries the visible
              label, and the label text itself is hidden from screen readers. */}
          <Switch {...switchColors(theme)}
            accessibilityLabel={tx('Use the smart account')}
            value={aaEnabled}
            onValueChange={setAaEnabled}
          />
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}>
            <T>Use the smart account</T>
          </Text>
        </View>
      ) : null}

      {loading ? <ActivityIndicator color={theme.accent} /> : null}
      {aa.error ? <WarningBox>{aa.error}</WarningBox> : null}
      {loadError ? (
        <>
          <WarningBox>The staking contracts could not be read right now. {loadError}</WarningBox>
          <Button title="Try again" variant="secondary" onPress={() => setReloadTick((t) => t + 1)} />
        </>
      ) : null}
      {balances && balancesHolder ? (
        <StakingBalancesCard
          balances={balances}
          hidden={hideAmounts}
          nativeSymbol={symbol}
          holderLine={stakingBalancesHolderLine(balancesHolder.smartAccount, balancesHolder.address)}
          theme={theme}
        />
      ) : null}

      <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}><T>What to do</T></Text>
      <View style={styles.choiceRow}>
        {choices.map((c) => (
          <Button
            key={c}
            title={choice === c ? `✓ ${CHOICE_LABEL[c]}` : CHOICE_LABEL[c]}
            variant={choice === c ? 'primary' : 'secondary'}
            selected={choice === c}
            style={styles.choiceButton}
            onPress={() => {
              setChoice(c);
              setFormError(null);
            }}
          />
        ))}
      </View>
      {lidoRefusal ? <WarningBox>{lidoRefusal}</WarningBox> : null}
      {rocketRefusal ? <WarningBox>{rocketRefusal}</WarningBox> : null}
      {choice === 'rocket' && rocket ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('staking.rocket.minimum', { minimum: exact18(rocket.state.minimumDeposit), symbol, fee: formatUnits(rocket.state.depositFee, 16, 16) })}
        </Text>
      ) : null}
      {unit !== 'none' ? (
        <>
          <TextField
            look={confirmFieldLook}
            theme={theme}
            field={fieldLabel('amount', t('send.field.amount', { symbol: unit }))}
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="decimal-pad"
            placeholder="0.001"
            placeholderTextColor={theme.textMuted}
          >
            {t('send.field.amount', { symbol: unit })}
          </TextField>
        </>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>Claims every finalized Lido withdrawal request of this account.</T></Text>
      )}
      {formError ? (
        <Text accessibilityLiveRegion="polite" style={[styles.fieldError, { color: theme.danger }]}>
          {formError}
        </Text>
      ) : null}
      {phase === 'preparing' ? (
        sendingView(tx('Reading the protocol and preparing the quote…'))
      ) : (
        <Button title="Review" onPress={() => void onReview()} disabled={lidoRefusal !== null || rocketRefusal !== null} />
      )}
    </Screen>
  );
}

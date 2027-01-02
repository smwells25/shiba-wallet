import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Text, View } from 'react-native';
import { ScrollView } from '../components/ScrollView';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ENS_V2_SEPOLIA, type Call } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, ImportedKeyNotice, TestNetworksOnlyCard, WarningBox, screenStyle, useFieldLabels } from '../components';
import { getEndpoint, type NetworkEndpoint } from '../config/networks';
import { readinessGate } from '../config/readiness';
import { sanitizeEndpointMessage } from '../config/endpoint-probe';
import { useTheme } from '../theme';
import { useI18n } from '../i18n/useI18n';
import { spokenShortAddress } from '../a11y';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { RiskWarnings } from '../components/RiskWarnings';
import { SpendingPolicyNotice } from '../components/SpendingPolicyViews';
import { AaDepositNote } from '../components/AaDepositNote';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../components/TransactionNoteField';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { AsyncStorage } from '../wallet/store-keys';
import { simulationTransport } from '../wallet/simulation';
import {
  EVM_CHAIN_ID,
} from '../wallet/send';
import {
  createAaClientFromConfig,
  effectiveAaAccountType,
  getAaConfig,
  isAaConfigured,
  resolveAaSender,
  type AaChainConfig,
  type AaClientBundle,
} from '../wallet/aa';
import {
  HANDLE_DURATION_DAYS,
  HANDLE_GRACE_DAYS,
  HANDLE_READY_MARGIN_SECONDS,
  HANDLE_SUB_LABEL_DEFAULT,
  HANDLE_USDC,
  HANDLE_WAIT_POLL_MS,
  checkHandleSubLabel,
  forgetPendingHandle,
  formatBlockTime,
  formatUsdc,
  handleAccountRefusal,
  handleCardLiveText,
  handleExpiryLine,
  handleOfferFor,
  handleAccountRowParts,
  handleAccountRowSpoken,
  handleOwnerAccountLabel,
  handleRenewButtonLabel,
  handleOwnerRowSpoken,
  loadPendingHandles,
  ownedLabelOfName,
  pendingFor,
  readHandleProgress,
  readOwnedHandle,
  readRegistrarAllowance,
  readSubnameState,
  refreshPrimaryNameUntil,
  renewPreflightSentence,
  renewalBatchHeading,
  renewalRiskCall,
  reviewRowSpoken,
  smartOwnerRefusal,
  callLineTexts,
  spokenApprovalTx,
  spokenCallLine,
  spokenTxId,
  spokenUserOpHash,
  spokenWithShortAddresses,
  waitingSentence,
  type HandleOwnerKind,
  type HandleProgress,
  type OwnedHandle,
  type PendingHandles,
  type SubnameState,
} from '../wallet/handle';
import { CallLines, Note, handleCard, handleStyles, primaryNames, usePrimaryName } from './HandleViews';
import { NetworkBadge, Row } from './StakingViews';
import { confirmStyles as styles, confirmContent } from '../ui/confirm-styles';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import { TextField } from '../ui/TextField';
import { confirmFieldLook } from '../ui/text-field-looks';
import { jobUsdcOutflow, type Job, type ScrollAnchor } from './handle/handle-flow';
import { bindHandleActions, useHandleFlow } from './handle/useHandleFlow';
import { approvalLineIndexes, handleSummary } from './handle/handle-summary';
import { ConfirmSummary } from '../ui/ConfirmSummary';
import { ConfirmDetails, type ConfirmDetailItem } from '../ui/ConfirmDetails';
import { FeeTotalRow } from '../ui/FeeTotalRow';
import { detailRowLooks } from '../ui/detail-row-looks';
import { smartAccountSource } from '../wallet/source-phrase';

type Props = NativeStackScreenProps<RootStackParamList, 'Handle'>;

/** A name in "Your names": still being read, read (null when this wallet's accounts do not hold it), or a read that failed. */
type OwnedRow = { label: string; value: OwnedHandle | null; error: string | null };

/** How long after its first scroll an anchor keeps following layout changes (a judgement). */
const ANCHOR_SETTLE_MS = 3_000;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The smart account that may own a handle (a Kernel v3.3 account set up on
 * this network; `config` is null otherwise): its client, built from the node
 * URL every read uses, and its address.
 */
function useHandleSmartAccount(
  config: AaChainConfig | null,
  url: string | null,
  accountIndex: number | null,
  owner: string | null,
  chainIdDecimal: string,
): { bundle: AaClientBundle | null; smartAddress: string | null } {
  const bundle = useMemo((): AaClientBundle | null => {
    if (!config || !url || accountIndex === null || !owner) return null;
    try {
      return createAaClientFromConfig(config, { nodeUrl: url, chainId: BigInt(chainIdDecimal), accountIndex, ownerAddress: owner });
    } catch {
      return null;
    }
  }, [config, url, accountIndex, owner, chainIdDecimal]);
  const [resolved, setResolved] = useState<{ bundle: AaClientBundle; address: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!bundle || !owner) return undefined;
    resolveAaSender(bundle, owner).then(
      (a) => !cancelled && setResolved({ bundle, address: a }),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [bundle, owner]);
  return { bundle, smartAddress: bundle && resolved && resolved.bundle === bundle ? resolved.address : null };
}

/**
 * A wallet handle (phase 23 item 6, feature 75; docs/WALLET_HANDLES.md): an
 * ENS .eth name registered on Ethereum Sepolia's ENSv2 contracts, in two
 * steps with the registrar's wait between them. Every call goes through the
 * existing confirm idioms: a regular account through prepareEvmSend /
 * sendEvm, one transaction per call, each with its own confirm and device
 * check (the next one is quoted only once the previous one is included); a
 * smart account through prepareAaCalls / sendAa, one operation per step.
 * Register is pre-flighted (eth_call from the owner against the latest
 * block) before the device prompt, and the wait is read from the latest
 * block's time on the sending endpoint (wallet/handle.ts gateRegister,
 * readHandleProgress). The commitment's secret lives only in the
 * wallet-scoped record; this screen never renders it.
 */
export function HandleScreen({ navigation }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, activeAccount, signWith } = useWallet();
  const { evmChain } = usePrefs();
  const caip2 = evmChain.caip2;
  const symbol = evmChain.displaySymbol;
  const account = accounts.find((a) => a.chainId === EVM_CHAIN_ID);
  const offer = handleOfferFor(caip2);
  const gate = readinessGate('wallet-handle', caip2);
  const accountRefusal = handleAccountRefusal(activeAccount ?? null);

  const [endpoint, setEndpoint] = useState<NetworkEndpoint | null | undefined>(undefined);
  const [aaConfig, setAaConfig] = useState<AaChainConfig | null>(null);
  const [pending, setPending] = useState<PendingHandles | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  // The flow's state (the phase, the messages, what a review shows, the result): handle/useHandleFlow.ts.
  const flow = useHandleFlow();
  const { phase, setPhase, formError, result, setResult, subError, setRenewal, setQuoted, knownLabels, pendingAnchor } = flow;
  const { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice } = flow.review;
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [labelText, setLabelText] = useState('');
  const [ownerKind, setOwnerKind] = useState<HandleOwnerKind>('regular');
  const [subLabel, setSubLabel] = useState(HANDLE_SUB_LABEL_DEFAULT);

  // Pass p23-handle finding 2: every other phase replaces the main view, so
  // coming back to it (after Check, a confirm screen or an included step)
  // mounted a fresh ScrollView at the top, five intro paragraphs above the
  // answer or the registration card. The main view now scrolls to what it
  // was opened for: each anchor reports its offset when laid out, and while
  // an anchor is pending every layout pass of it scrolls there again
  // (content above it can still change height as reads finish), for
  // ANCHOR_SETTLE_MS after the first scroll; the user's first drag ends the
  // pending state earlier (the Settings section-anchor pattern,
  // SettingsScreen.tsx scrollToSection). The time limit keeps a later
  // layout change (the countdown's text every block) from pulling a
  // screen-reader user, who moves without dragging, back to the anchor.
  const mainScroll = useRef<ScrollView>(null);
  const onAnchorLayout = (anchor: ScrollAnchor, y: number) => {
    const pending = pendingAnchor.current;
    if (!pending || pending.anchor !== anchor) return;
    const now = Date.now();
    if (pending.until === null) pending.until = now + ANCHOR_SETTLE_MS;
    else if (now > pending.until) {
      pendingAnchor.current = null;
      return;
    }
    mainScroll.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  };

  useEffect(() => {
    navigation.setOptions({ title: t('handle.title') });
  }, [navigation, t]);

  useEffect(() => {
    let cancelled = false;
    getEndpoint(EVM_CHAIN_ID).then(
      (e) => !cancelled && setEndpoint(e ?? null),
      () => !cancelled && setEndpoint(null),
    );
    getAaConfig(caip2).then(
      (c) => !cancelled && setAaConfig(c),
      () => !cancelled && setAaConfig(null),
    );
    return () => {
      cancelled = true;
    };
  }, [caip2]);

  const url = endpoint && endpoint.network.chainId === caip2 ? endpoint.url : null;
  const address = account?.address ?? null;

  // The smart account (first slice: a Kernel v3.3 account set up on this
  // network; see wallet/handle.ts smartOwnerRefusal).
  const aaType = aaConfig ? effectiveAaAccountType(aaConfig, address) : null;
  const smartRefusal = smartOwnerRefusal(aaType, aaConfig !== null && isAaConfigured(aaConfig, address));
  const { bundle, smartAddress: shownSmartAddress } = useHandleSmartAccount(
    smartRefusal === null ? aaConfig : null,
    url,
    activeAccount?.index ?? null,
    address,
    evmChain.chainIdDecimal,
  );

  // The prepared registrations of this wallet (wallet-scoped, through the seam), re-read on focus.
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setFocusTick((n) => n + 1);
    }, []),
  );
  useEffect(() => {
    let cancelled = false;
    loadPendingHandles(AsyncStorage).then(
      (p) => !cancelled && setPending(p),
      () => !cancelled && setPending({ records: [], damaged: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [reloadTick, focusTick]);
  const record = pending && address ? pendingFor(pending, address) : null;

  // Where the prepared registration stands, from the chain (the latest block
  // of the endpoint it is sent through); re-read every half slot while waiting.
  const progressKey = `${record?.commitment ?? ''}|${url ?? ''}|${reloadTick}`;
  const [progress, setProgress] = useState<{ key: string; value: HandleProgress | null; error: string | null } | null>(null);
  const [pollTick, setPollTick] = useState(0);
  useEffect(() => {
    if (!record || !url) return undefined;
    let cancelled = false;
    readHandleProgress(simulationTransport(url), record).then(
      (value) => !cancelled && setProgress({ key: progressKey, value, error: null }),
      (e) => !cancelled && setProgress({ key: progressKey, value: null, error: sanitizeEndpointMessage(errorText(e)) || errorText(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [record, url, progressKey, pollTick]);
  const current = progress && progress.key === progressKey ? progress : null;
  useEffect(() => {
    if (phase !== 'main' || current?.value?.kind !== 'wait') return undefined;
    const handle = setTimeout(() => setPollTick((n) => n + 1), HANDLE_WAIT_POLL_MS);
    return () => clearTimeout(handle);
  }, [phase, current]);

  // What the ENS registrar may still take (shown with Forget and when no
  // registration is in progress, with the exact-zero revoke).
  const [allowances, setAllowances] = useState<{ key: string; list: { owner: string; kind: HandleOwnerKind; amount: bigint }[] } | null>(null);
  const allowanceKey = `${address ?? ''}|${shownSmartAddress ?? ''}|${url ?? ''}|${reloadTick}`;
  useEffect(() => {
    if (!url || !address || !offer.ok) return undefined;
    let cancelled = false;
    void (async () => {
      const node = simulationTransport(url);
      const owners: { owner: string; kind: HandleOwnerKind }[] = [{ owner: address, kind: 'regular' }];
      if (shownSmartAddress) owners.push({ owner: shownSmartAddress, kind: 'smart' });
      const list = [];
      for (const o of owners) {
        try {
          list.push({ ...o, amount: await readRegistrarAllowance(node, o.owner) });
        } catch {
          // Shown only when read.
        }
      }
      if (!cancelled) setAllowances({ key: allowanceKey, list });
    })();
    return () => {
      cancelled = true;
    };
  }, [url, address, shownSmartAddress, offer.ok, allowanceKey]);
  const openAllowances = allowances && allowances.key === allowanceKey ? allowances.list.filter((a) => a.amount > 0n) : [];

  // The regular account's primary name: the parent of the smart account's sub-name.
  const primary = usePrimaryName(address, caip2);
  const parentName =
    primary?.status === 'ok' && /^[a-z0-9-]+\.eth$/.test(primary.name) ? primary.name : null;
  const smartPrimary = usePrimaryName(shownSmartAddress, caip2);

  // Where the sub-name points now (pass p23-handle finding 10): read forward
  // through the Universal Resolver, after a short pause so a name being
  // typed is not read on every keystroke (600 ms, a judgement), and again on
  // Check now and after each step. A failed read keeps "Add the sub-name".
  const subCheck = checkHandleSubLabel(subLabel);
  const subName = parentName && subCheck.ok ? `${subCheck.label}.${parentName}` : null;
  const subKey = `${subName ?? ''}|${shownSmartAddress ?? ''}|${url ?? ''}|${reloadTick}`;
  const [subState, setSubState] = useState<{ key: string; value: SubnameState } | null>(null);
  useEffect(() => {
    if (!subName || !shownSmartAddress || !url) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      readSubnameState(simulationTransport(url), subName, shownSmartAddress).then(
        (value) => !cancelled && setSubState({ key: subKey, value }),
        () => undefined,
      );
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [subName, shownSmartAddress, url, subKey]);
  const subPoints = subState && subState.key === subKey ? subState.value : null;

  // "Your names" (phase 26 item 1): the .eth names this wallet knows its
  // accounts hold — the regular account's and the smart account's primary
  // names, and any name checked in the form that turned out to be theirs —
  // each read from the .eth registry (wallet/handle.ts readOwnedHandle: held
  // by one of the two accounts, and registered or inside its grace period).
  // A primary name may stop resolving once the name has expired, so a name
  // in its grace period may be found only by checking it in the form.
  const smartPrimaryName = smartPrimary?.status === 'ok' ? smartPrimary.name : null;
  const ownedLabelsKey = [...new Set([ownedLabelOfName(parentName), ownedLabelOfName(smartPrimaryName), ...knownLabels].filter((l): l is string => l !== null))].join(',');
  const ownedKey = `${ownedLabelsKey}|${address ?? ''}|${shownSmartAddress ?? ''}|${url ?? ''}|${reloadTick}`;
  const [owned, setOwned] = useState<{ key: string; rows: OwnedRow[] } | null>(null);
  useEffect(() => {
    if (!url || !address || !offer.ok || ownedLabelsKey === '') return undefined;
    let cancelled = false;
    void (async () => {
      const node = simulationTransport(url);
      const owners: { address: string; kind: HandleOwnerKind }[] = [{ address, kind: 'regular' }];
      if (shownSmartAddress) owners.push({ address: shownSmartAddress, kind: 'smart' });
      const rows: OwnedRow[] = [];
      for (const label of ownedLabelsKey.split(',')) {
        try {
          rows.push({ label, value: await readOwnedHandle(node, label, owners), error: null });
        } catch (e) {
          rows.push({ label, value: null, error: sanitizeEndpointMessage(errorText(e)) || errorText(e) });
        }
      }
      if (!cancelled) setOwned({ key: ownedKey, rows });
    })();
    return () => {
      cancelled = true;
    };
  }, [url, address, shownSmartAddress, offer.ok, ownedLabelsKey, ownedKey]);
  const ownedRows = owned && owned.key === ownedKey ? owned.rows.filter((r) => r.value !== null || r.error !== null) : null;

  // ------------------------------------------------------------- guards
  if (gate) {
    return (
      <Screen key="handle-gate" style={screenStyle(theme)} layout={confirmContent}>
        <TestNetworksOnlyCard feature={gate.feature} hint={gate.hint} />
      </Screen>
    );
  }
  if (!offer.ok || accountRefusal || !account || !address) {
    return (
      <Screen key="handle-refused" style={screenStyle(theme)} layout={confirmContent}>
        <WarningBox>{!offer.ok ? offer.text : (accountRefusal ?? t('handle.refusal.noAccount'))}</WarningBox>
      </Screen>
    );
  }
  if (endpoint === undefined || pending === null) {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  // ------------------------------------------------------------ handlers
  const reload = () => setReloadTick((n) => n + 1);
  // The handlers of this render: each runs a step of handle/handle-flow.ts with the real effects (handle/useHandleFlow.ts).
  const { backToMain, ownerLabelOf, onEoaApprove, aaApproveGuarded, onCheck, onPrepare, onRegisterOrContinue, onForget, onReset, onRevoke, onAddSubname, onTargetReverse, onRenewReview, onRenewContinue } =
    bindHandleActions(flow, {
      address,
      activeAccountName: activeAccount?.name,
      evmChain,
      symbol,
      url,
      bundle,
      aaType,
      shownSmartAddress,
      record,
      parentName,
      labelText,
      setLabelText,
      ownerKind,
      subLabel,
      setEndpoint,
      reload,
      signWith,
      present: (...alert) => Alert.alert(...alert),
    });

  /**
   * A smart-account step (prepare, register, renew, reverse record), under
   * the pre-prompt guard (phase 27 item 2): from the tap until the handler
   * returns the Approve button is disabled and a second tap starts nothing;
   * the busy line shows while the bundler check ('bundler') and then the
   * pre-flight and spending checks ('final') run, before the device prompt.
   */
  const onAaApprove = () => void prePrompt.guard.run((step) => aaApproveGuarded(step));

  const busy = (text: string) => (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={theme.accent} />
      <Text style={[styles.hint, { color: theme.textMuted }]}>{text}</Text>
    </View>
  );
  /** The ENS resolver a job's call lines may name in full (the owner's own resolver, a contract). */
  const jobResolver = (j: Job): string | null => (j.kind === 'subname' ? j.calls[0]!.to : (j.record?.resolver ?? null));
  /** The call a smart-account confirm's risk card describes: a renewal's renew call (renewalRiskCall), else the first call. */
  const aaRiskCall = (j: Job): Call => (j.kind === 'renew' ? renewalRiskCall(j.calls) ?? j.calls[0]! : j.calls[0]!);
  /** The owner of the name a job is for, so the risk card can name that owner's resolver (finding 5). */
  const jobNameOwner = (j: Job): string | null => (j.record ? j.record.owner : j.kind === 'subname' ? address : null);
  const stepTitle = (j: Job) =>
    j.kind === 'prepare' ? t('handle.prepare.title')
    : j.kind === 'register' || j.kind === 'reverse' ? t('handle.register.title')
    : j.kind === 'renewApprove' || j.kind === 'renew' ? t('handle.renew.stepTitle')
    : t('handle.title');
  // The confirms below follow the one confirm layout: the badge and the title;
  // the summary sentence and the lines a person checks (a call line that gives
  // the registrar an allowance among them); the fee; everything that warns or
  // asks, as it is; "Details", closed; the buttons.
  const accountName = activeAccount?.name ?? null;
  const feeRow = (label: string, fee: bigint) => (
    <FeeTotalRow look={detailRowLooks.strong} theme={theme} label={label} labelSpoken={{ accessibilityLabel: label }} feeOrTotal={fee} decimals={18} symbol={symbol} />
  );
  /** A job's call lines for "Details": each as CallLines draws it (numbered among all the job's lines, spoken with short addresses), the approval lines left out. */
  const callItems = (j: Job, approval: readonly number[]): ConfirmDetailItem[] =>
    callLineTexts(j.lines)
      .map((line): ConfirmDetailItem => ({ kind: 'line', text: line, tone: 'text', selectable: true, spoken: { accessibilityLabel: spokenCallLine(line, jobResolver(j)) } }))
      .filter((_item, i) => !approval.includes(i));

  // ------------------------------------------------------------- success
  if (phase === 'success' && result) {
    return (
      <Screen key="handle-success" style={screenStyle(theme)} layout={confirmContent} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}>{result.title}</Text>
        <Text accessibilityLabel={spokenWithShortAddresses(result.body)} style={[styles.hint, { color: theme.text }]}>{result.body}</Text>
        {/* Pass p26-emu2 finding 8: the renewal's approval transaction (regular account, step 1 of 2). */}
        {renewApproveTxid ? (
          <Text accessibilityLabel={spokenApprovalTx(renewApproveTxid)} style={[styles.hint, { color: theme.textMuted }]}>{t('staking.success.approvalTx', { hash: renewApproveTxid })}</Text>
        ) : null}
        {/* Pass p26-emu2 finding 2: a smart account's operation hash beside its bundle transaction, as Lend's success view shows both. */}
        {result.userOpHash ? (
          <View accessible accessibilityLabel={spokenUserOpHash(result.userOpHash)}>
            <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.label, { color: theme.textMuted }]}>{t('send.aa.userOpHash')}</Text>
            <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text selectable importantForAccessibility="no" accessibilityElementsHidden style={[styles.monoText, { color: theme.text }]}>{result.userOpHash}</Text>
            </View>
          </View>
        ) : null}
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={result.userOpHash} />
        {/* Spoken as one stop, "Transaction id 0x1234…abcd" (finding 12); the full id stays visible and selectable. */}
        <View accessible accessibilityLabel={spokenTxId(result.txid)}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.label, { color: theme.textMuted }]}>{t('send.txId')}</Text>
          <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text selectable importantForAccessibility="no" accessibilityElementsHidden style={[styles.monoText, { color: theme.text }]}>{result.txid}</Text>
          </View>
        </View>
        {result.explorerUrl ? <Button title={t('send.explorer')} variant="secondary" onPress={() => void Linking.openURL(result.explorerUrl!)} /> : null}
        <TransactionNoteField network={caip2} txid={result.txid} userOpHash={result.userOpHash ?? null} />
        <Button
          title={t('send.done')}
          onPress={() =>
            dismissKeyboardThenClose(() => {
              const anchor = result.anchor ?? 'card';
              setResult(null);
              backToMain(null, anchor);
            })
          }
        />
      </Screen>
    );
  }

  // ------------------------------------------- confirm (regular account)
  if ((phase === 'tx-confirm' || phase === 'tx-sending') && job && eoaQuote) {
    const txDetails: ConfirmDetailItem[] = [
      ...(job.kind === 'prepare' ? [{ kind: 'line', text: t('handle.prepare.regularNote', { count: 3 }) } as const] : []),
      ...callItems(job, approvalLineIndexes(job)),
      ...(eoaQuote.simulation.ok
        ? [{ kind: 'line', text: job.kind === 'register' ? t('handle.preflight.ok') : job.kind === 'renew' && job.preflightVia === 'eth_call' ? t('handle.renew.preflight.okCall') : t('send.simulation.passed') } as const]
        : []),
    ];
    return (
      <Screen key="handle-tx-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{stepTitle(job)}</Text>
        {job.position ? (
          <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}>
            {t('handle.tx.heading', { index: job.position.index, count: job.position.count })}
          </Text>
        ) : null}
        <ConfirmSummary theme={theme} text={handleSummary({ job, source: { kind: 'regular', account: accountName } })} />
        {/* A call line that gives the registrar an allowance names the spender and the exact amount: it stays above "Details", directly under the summary. */}
        {approvalLineIndexes(job).length > 0 ? <CallLines lines={job.lines} only={approvalLineIndexes(job)} theme={theme} resolver={jobResolver(job)} /> : null}
        {/* Pass p26-emu2 finding 8: the approval this renew step follows. */}
        {job.kind === 'renew' && renewApproveTxid ? (
          <Text accessibilityLabel={spokenApprovalTx(renewApproveTxid)} style={[styles.hint, { color: theme.textMuted }]}>{t('staking.success.approvalTx', { hash: renewApproveTxid })}</Text>
        ) : null}
        <Row label={t('handle.row.owner')} value={activeAccount?.name ?? '—'} sub={address} spoken={`${t('handle.row.owner')}: ${activeAccount?.name ?? ''}, ${spokenShortAddress(address)}`} theme={theme} />
        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {/* The secret note says someone who learned the secret could take the name first: it stays above "Details" in its own look. */}
        {job.kind === 'prepare' && job.prepareIndex === 2 ? <Note text={t('handle.secretNote')} theme={theme} /> : null}
        <BalanceChangePreview
          url={quotedUrl}
          request={{ from: address, to: eoaQuote.to, value: eoaQuote.amount, ...(eoaQuote.data ? { data: eoaQuote.data } : {}) }}
        />
        <RiskWarnings url={quotedUrl} wallet={address} to={eoaQuote.to} data={eoaQuote.data} ensResolverOwner={jobNameOwner(job)} transfersSubmittedByOthers={false} />
        <SpendingPolicyNotice
          owner={address}
          quote={eoaQuote}
          from={address}
          {...(jobUsdcOutflow(job) !== null ? { quoteOutflows: [{ token: HANDLE_USDC.address, amount: jobUsdcOutflow(job)! }] } : {})}
        />
        {eoaQuote.simulation.ok ? null : (
          <WarningBox>{t('send.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>
        )}
        {/* The renewal's approval alone, with a failed simulation, has nothing to fold (its call line is above, the failure is said above): no empty "Details" is drawn. */}
        {txDetails.length > 0 ? <ConfirmDetails theme={theme} look={detailRowLooks.strong} items={txDetails} /> : null}
        {phase === 'tx-sending' ? (
          busy(t('handle.tx.waiting'))
        ) : (
          <>
            <Button title={t('handle.tx.send')} onPress={() => void onEoaApprove()} disabled={!eoaQuote.simulation.ok} />
            <Button title={t('send.back')} variant="secondary" onPress={() => backToMain(null)} />
          </>
        )}
      </Screen>
    );
  }

  // --------------------------------------------- confirm (smart account)
  if ((phase === 'aa-confirm' || phase === 'aa-sending') && job && aaQuote) {
    return (
      <Screen key="handle-aa-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{stepTitle(job)}</Text>
        <ConfirmSummary theme={theme} text={handleSummary({ job, source: smartAccountSource(aaQuote, accountName) })} />
        {/* Pass p26-emu2 finding 3: the renewal batch's one-operation heading, as the Lend confirm has. It says the operation also approves the registrar: it stays above "Details", directly under the summary. */}
        {job.kind === 'renew' && job.renewal && job.calls.length > 1 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{renewalBatchHeading(job.renewal.plan)}</Text>
        ) : null}
        {/* A call line that gives the registrar an allowance names the spender and the exact amount: it stays above "Details", under the summary (and the batch sentence). */}
        {approvalLineIndexes(job).length > 0 ? <CallLines lines={job.lines} only={approvalLineIndexes(job)} theme={theme} resolver={jobResolver(job)} /> : null}
        {/* Phase 27 item 2 (pass p27-emu1 finding 4): the smart account's label with its short address, one spoken stop. */}
        <Row label={t('handle.row.owner')} {...handleAccountRowParts('smart', activeAccount?.name, aaQuote.sender)} spoken={handleOwnerRowSpoken('smart', activeAccount?.name, aaQuote.sender)} theme={theme} />
        {/* A sponsored operation costs this account nothing: the row says 0, as before, and is not a figure. */}
        {aaQuote.sponsored ? <Row label={t('handle.row.feeSmart')} value="0" theme={theme} /> : feeRow(t('handle.row.feeSmart'), aaQuote.fee)}
        {/* The deposit already held for fees, directly under the fee it explains. */}
        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {/* The secret note says someone who learned the secret could take the name first: it stays above "Details" in its own look. */}
        {job.kind === 'prepare' ? <Note text={t('handle.secretNote')} theme={theme} /> : null}
        <BalanceChangePreview
          url={url}
          request={{ from: aaQuote.sender, to: aaQuote.calls[0]!.to, value: aaQuote.calls[0]!.value, data: aaQuote.calls[0]!.data }}
          batch={aaQuote.calls.map((c) => ({ from: aaQuote.sender, to: c.to, value: c.value, data: c.data }))}
        />
        {/* Pass p26-emu2 finding 3: a renewal's card describes the renew call to ENS's pinned registrar, not the batch's approval. */}
        <RiskWarnings url={url} wallet={aaQuote.sender} to={aaRiskCall(job).to} data={aaRiskCall(job).data} ensResolverOwner={jobNameOwner(job)} transfersSubmittedByOthers={true} />
        <SpendingPolicyNotice
          owner={address}
          quote={aaQuote}
          from={address}
          {...(jobUsdcOutflow(job) !== null ? { quoteOutflows: [{ token: HANDLE_USDC.address, amount: jobUsdcOutflow(job)! }] } : {})}
        />
        <ConfirmDetails
          theme={theme}
          look={detailRowLooks.strong}
          items={[
            ...(job.kind === 'prepare' ? [{ kind: 'line', text: t('handle.prepare.smartNote', { count: job.calls.length }) } as const] : []),
            ...callItems(job, approvalLineIndexes(job)),
            // The register pre-flight ran from the smart account's address before this review opened (finding 7).
            ...(job.kind === 'register' && job.preflightOk ? [{ kind: 'line', text: t('handle.preflight.ok') } as const] : []),
            // The renewal's batch was pre-flighted from the smart account before this review opened, and is again before the prompt (phase 26 item 1).
            ...(job.kind === 'renew' && job.preflightVia
              ? [{ kind: 'line', text: job.preflightVia === 'eth_call' ? t('handle.renew.preflight.okCall') : t('handle.renew.preflight.okSim') } as const]
              : []),
          ]}
        />
        {phase === 'aa-sending' ? (
          busy(t('handle.tx.waiting'))
        ) : (
          <>
            <Button title={t('handle.tx.send')} onPress={onAaApprove} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button title={t('send.back')} variant="secondary" onPress={() => backToMain(null)} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
      </Screen>
    );
  }

  if (phase === 'quoting' || phase === 'checking') {
    return <View style={[screenStyle(theme), styles.center]}>{busy(t('handle.checking'))}</View>;
  }

  // ------------------------------------------------------ renewal review
  if (phase === 'renew-review' && renewal) {
    const { quoted: rq, plan: rp, preflight } = renewal;
    const q = rq.quote;
    const payerText = ownerLabelOf(rp.plan.payer, rp.payerKind);
    return (
      <Screen key="handle-renew-review" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{t('handle.renew.title', { name: q.name })}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>{t('handle.renew.price', { amount: formatUsdc(q.total), days: HANDLE_DURATION_DAYS })}</Text>
        {/* Pass p26-emu2 finding 10: each row is one spoken stop, label and value together. */}
        <Row label={q.inGrace ? t('handle.renew.row.currentGrace') : t('handle.renew.row.current')} value={formatBlockTime(q.currentExpiry)} spoken={reviewRowSpoken(q.inGrace ? t('handle.renew.row.currentGrace') : t('handle.renew.row.current'), formatBlockTime(q.currentExpiry))} theme={theme} />
        {q.inGrace ? <Row label={t('handle.renew.row.graceEnds')} value={formatBlockTime(q.graceEndsAt)} spoken={reviewRowSpoken(t('handle.renew.row.graceEnds'), formatBlockTime(q.graceEndsAt))} theme={theme} /> : null}
        <Row label={t('handle.renew.row.new')} value={formatBlockTime(q.newExpiry)} spoken={reviewRowSpoken(t('handle.renew.row.new'), formatBlockTime(q.newExpiry))} theme={theme} />
        <Note text={t('handle.renew.fromNote', { days: HANDLE_DURATION_DAYS })} theme={theme} />
        {/* Phase 27 item 2 (pass p27-emu1 finding 4): the paying account's label with its short address, one spoken stop. */}
        <Row label={t('handle.renew.row.payer')} {...handleAccountRowParts(rp.payerKind, activeAccount?.name, rp.plan.payer)} spoken={handleAccountRowSpoken(t('handle.renew.row.payer'), rp.payerKind, activeAccount?.name, rp.plan.payer)} theme={theme} />
        <Note
          text={t('handle.quote.balance', { who: payerText, amount: formatUsdc(rq.usdcBalance) })}
          spoken={spokenWithShortAddresses(t('handle.quote.balance', { who: payerText, amount: formatUsdc(rq.usdcBalance) }))}
          theme={theme}
        />
        {/* The pinned contracts stay in full in speech, as on every confirm screen. */}
        <Row label={t('handle.row.registrar')} value={ENS_V2_SEPOLIA.ethRegistrar} mono spoken={reviewRowSpoken(t('handle.row.registrar'), ENS_V2_SEPOLIA.ethRegistrar)} theme={theme} />
        <Row label={t('handle.row.usdc')} value={HANDLE_USDC.address} mono spoken={reviewRowSpoken(t('handle.row.usdc'), HANDLE_USDC.address)} theme={theme} />
        <CallLines lines={rp.lines} theme={theme} />
        <Note text={rp.payerKind === 'smart' ? t('handle.renew.smartNote') : t('handle.renew.regularNote')} theme={theme} />
        <Note text={t('handle.renew.noRecord')} theme={theme} />
        {preflight.kind === 'ok' ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            {preflight.via === 'eth_call' ? t('handle.renew.preflight.okCall') : t('handle.renew.preflight.okSim')}
          </Text>
        ) : (
          <WarningBox announce>{renewPreflightSentence(preflight, q.name)}</WarningBox>
        )}
        <BalanceChangePreview
          url={renewal.url}
          request={{ from: rp.plan.payer, to: rp.plan.renew.calls[0]!.to, value: 0n, data: rp.plan.renew.calls[0]!.data }}
          batch={rp.plan.renew.calls.map((c) => ({ from: rp.plan.payer, to: c.to, value: c.value, data: c.data }))}
        />
        <RiskWarnings url={renewal.url} wallet={rp.plan.payer} to={rp.plan.renew.calls[1]!.to} data={rp.plan.renew.calls[1]!.data} transfersSubmittedByOthers={rp.payerKind === 'smart'} />
        <Button title={t('handle.renew.continue')} onPress={() => void onRenewContinue()} disabled={preflight.kind !== 'ok'} />
        <Button
          title={t('send.back')}
          variant="secondary"
          onPress={() => {
            setRenewal(null);
            backToMain(null, 'names');
          }}
        />
      </Screen>
    );
  }

  // -------------------------------------------------------------- review
  if (phase === 'review' && quoted) {
    const q = quoted.quote;
    return (
      <Screen key="handle-review" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{t('handle.prepare.title')}</Text>
        <Text style={[styles.notice, { color: theme.text }]}>{t('handle.quote.available', { name: q.name })}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>{t('handle.quote.fee', { amount: formatUsdc(q.total), days: HANDLE_DURATION_DAYS })}</Text>
        <Note
          text={t('handle.quote.balance', { who: ownerLabelOf(q.owner, ownerKind), amount: formatUsdc(quoted.usdcBalance) })}
          spoken={spokenWithShortAddresses(t('handle.quote.balance', { who: ownerLabelOf(q.owner, ownerKind), amount: formatUsdc(quoted.usdcBalance) }))}
          theme={theme}
        />
        <Row label={t('handle.row.owner')} value={q.owner} mono spoken={`${t('handle.row.owner')}: ${spokenShortAddress(q.owner)}`} theme={theme} />
        <Row label={t('handle.row.registrar')} value={ENS_V2_SEPOLIA.ethRegistrar} mono theme={theme} />
        <Row label={t('handle.row.usdc')} value={HANDLE_USDC.address} mono theme={theme} />
        <Note
          text={quoted.resolver.deployed ? t('handle.quote.resolverExists', { resolver: quoted.resolver.address }) : t('handle.quote.resolverNew', { resolver: quoted.resolver.address })}
          theme={theme}
        />
        <Note text={ownerKind === 'smart' ? t('handle.prepare.smartNote', { count: 3 }) : t('handle.prepare.regularNote', { count: 3 })} theme={theme} />
        <Note text={t('handle.secretNote')} theme={theme} />
        <WarningBox>{t('handle.intro.redeploy')}</WarningBox>
        <Button title={t('handle.prepare.button')} onPress={() => void onPrepare()} />
        <Button
          title={t('send.back')}
          variant="secondary"
          onPress={() => {
            setQuoted(null);
            setPhase('main');
          }}
        />
      </Screen>
    );
  }

  // ---------------------------------------------------------------- main
  const p = current?.value ?? null;
  const allowanceRows = openAllowances.map((a) => (
    <View key={a.owner} style={styles.choiceRow}>
      <Note
        text={t('handle.allowance', { amount: formatUsdc(a.amount), who: ownerLabelOf(a.owner, a.kind) })}
        spoken={spokenWithShortAddresses(t('handle.allowance', { amount: formatUsdc(a.amount), who: ownerLabelOf(a.owner, a.kind) }))}
        theme={theme}
      />
      <Button title={t('handle.button.revoke')} variant="secondary" onPress={() => onRevoke(a.owner, a.kind)} />
    </View>
  ));
  const labelField = fieldLabel('handle-label', t('handle.label.caption'));
  const subField = fieldLabel('handle-sub', t('handle.sub.caption'));
  const showForm = !record && !pending.damaged;
  const liveText = record ? handleCardLiveText(p, record.name) : null;

  return (
    <Screen
      key="handle-main"
      ref={mainScroll}
      onScrollBeginDrag={() => {
        pendingAnchor.current = null;
      }}
      style={screenStyle(theme)}
      layout={confirmContent}
      keyboardShouldPersistTaps="handled"
    >
      <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
      <ImportedKeyNotice show={activeAccount?.imported === true} />
      <Text style={[styles.hint, { color: theme.text }]}>{t('handle.intro')}</Text>
      <Note text={t('handle.intro.public')} theme={theme} />
      <Note text={t('handle.intro.term', { days: HANDLE_DURATION_DAYS, grace: HANDLE_GRACE_DAYS })} theme={theme} />
      <Note text={t('handle.intro.fee', { symbol })} theme={theme} />
      <Note text={t('handle.intro.steps')} theme={theme} />
      <WarningBox>{t('handle.intro.redeploy')}</WarningBox>
      {notice ? (
        <Text accessibilityLiveRegion="polite" onLayout={(e) => onAnchorLayout('notice', e.nativeEvent.layout.y)} style={[styles.notice, { color: theme.accent }]}>
          {notice}
        </Text>
      ) : null}

      {pending.damaged ? (
        <>
          <WarningBox>{t('handle.store.damaged')}</WarningBox>
          <Button title={t('handle.button.reset')} variant="destructive" onPress={onReset} />
        </>
      ) : null}

      {record ? (
        <Card onLayout={(e) => onAnchorLayout('card', e.nativeEvent.layout.y)} layout={handleCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
          <Text accessibilityRole="header" style={[handleStyles.cardTitle, { color: theme.text }]}>{t('handle.card.title')}</Text>
          <Row label={t('handle.row.owner')} value={record.owner} mono spoken={`${t('handle.row.owner')}: ${spokenShortAddress(record.owner)}`} theme={theme} />
          {!url ? <WarningBox>{t('handle.refusal.noBlock')}</WarningBox> : null}
          {current?.error ? <WarningBox>{t('handle.refusal.other', { detail: current.error })}</WarningBox> : null}
          {url && !current ? <ActivityIndicator color={theme.accent} /> : null}
          {p?.kind === 'prepare' ? (
            <>
              <Text style={[styles.hint, { color: theme.text }]}>{t('handle.card.preparing', { name: record.name, done: p.done })}</Text>
              <Button title={t('handle.button.continue')} onPress={() => void onRegisterOrContinue()} />
            </>
          ) : null}
          {/* The card's one polite live region (finding 11): the same sentence
              for the whole wait, changing once to "… can be registered now";
              the countdown below it is a plain Text, so it is not
              re-announced on every 12-second block step. */}
          {liveText !== null ? (
            <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.text }]}>
              {liveText}
            </Text>
          ) : null}
          {p?.kind === 'wait' ? (
            <>
              <Text style={[styles.hint, { color: theme.text }]}>{waitingSentence(record.name, p.readiness)}</Text>
              <Note text={t('handle.card.waitingNote', { margin: HANDLE_READY_MARGIN_SECONDS.toString() })} theme={theme} />
            </>
          ) : null}
          {p?.kind === 'ready' ? <Button title={t('handle.button.register')} onPress={() => void onRegisterOrContinue()} /> : null}
          {p?.kind === 'reverse' ? (
            <>
              <Text
                accessibilityLabel={spokenWithShortAddresses(t('handle.card.reverse', { name: record.name, owner: record.owner }))}
                style={[styles.hint, { color: theme.text }]}
              >
                {t('handle.card.reverse', { name: record.name, owner: record.owner })}
              </Text>
              <Button title={t('handle.button.reverse')} onPress={() => void onRegisterOrContinue()} />
            </>
          ) : null}
          {p?.kind === 'done' ? (
            <Text
              accessibilityLabel={spokenWithShortAddresses(t('handle.card.done', { name: record.name, owner: record.owner }))}
              style={[styles.hint, { color: theme.text }]}
            >
              {t('handle.card.done', { name: record.name, owner: record.owner })}
            </Text>
          ) : null}
          {p?.kind === 'expired' ? <WarningBox>{t('handle.card.expired', { name: record.name })}</WarningBox> : null}
          {p?.kind === 'taken' ? <WarningBox>{t('handle.card.taken', { name: record.name })}</WarningBox> : null}
          <Button title={t('handle.button.check')} variant="secondary" onPress={reload} />
          {p?.kind === 'done' ? (
            <Button
              title={t('send.done')}
              onPress={() => {
                void refreshPrimaryNameUntil(primaryNames, caip2, record.owner, record.name);
                void forgetPendingHandle(AsyncStorage, record.signer).then(() => backToMain(null, 'sub'), () => backToMain(null, 'sub'));
              }}
            />
          ) : (
            <Button title={t('handle.button.forget')} variant="destructive" onPress={onForget} />
          )}
        </Card>
      ) : null}

      {!record || p?.kind === 'expired' || p?.kind === 'taken' ? allowanceRows : null}

      {/* "Your names" (phase 26 item 1): when each name this wallet holds expires, and a 28-day renewal. */}
      {ownedRows && ownedRows.length > 0 ? (
        <Card onLayout={(e) => onAnchorLayout('names', e.nativeEvent.layout.y)} layout={handleCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
          <Text accessibilityRole="header" style={[handleStyles.cardTitle, { color: theme.text }]}>{t('handle.renew.heading')}</Text>
          <Note text={t('handle.renew.intro', { days: HANDLE_DURATION_DAYS })} theme={theme} />
          {ownedRows.map((row) => (
            <View key={row.label} style={handleStyles.nameBlock}>
              <Text accessibilityRole="header" style={[styles.label, { color: theme.text }]}>{row.value?.name ?? `${row.label}.eth`}</Text>
              {row.value ? (
                <>
                  {/* Pass p26-emu2 finding 5: the account's label (as Activity names it) with the short address, one spoken stop. */}
                  <Row
                    label={t('handle.row.owner')}
                    value={handleOwnerAccountLabel(row.value.ownerKind, activeAccount?.name) ?? spokenShortAddress(row.value.owner)}
                    sub={handleOwnerAccountLabel(row.value.ownerKind, activeAccount?.name) === null ? null : spokenShortAddress(row.value.owner)}
                    spoken={handleOwnerRowSpoken(row.value.ownerKind, activeAccount?.name, row.value.owner)}
                    theme={theme}
                  />
                  <Text style={[styles.hint, { color: row.value.state === 'grace' ? theme.warningText : theme.text }]}>{handleExpiryLine(row.value)}</Text>
                  {row.value.ownerKind === 'smart' && !bundle ? (
                    <Note text={t('handle.renew.smartUnavailable', { name: row.value.name })} theme={theme} />
                  ) : (
                    <Button
                      title={t('handle.renew.button', { days: HANDLE_DURATION_DAYS })}
                      accessibilityLabel={handleRenewButtonLabel(row.value.name)}
                      onPress={() => void onRenewReview(row.value!)}
                      disabled={!url}
                    />
                  )}
                </>
              ) : (
                <WarningBox>{t('handle.renew.unread', { name: `${row.label}.eth`, detail: row.error ?? '' })}</WarningBox>
              )}
            </View>
          ))}
        </Card>
      ) : ownedLabelsKey !== '' && url && !ownedRows ? (
        <Note text={t('handle.renew.reading', { name: ownedLabelsKey.split(',').map((l) => `${l}.eth`).join(', ') })} theme={theme} />
      ) : null}

      {showForm ? (
        <>
          {bundle && shownSmartAddress ? (
            <>
              <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}>{t('handle.owner.heading')}</Text>
              <View style={styles.choiceRow}>
                {(['regular', 'smart'] as const).map((k) => (
                  <Button
                    key={k}
                    title={`${ownerKind === k ? '✓ ' : ''}${k === 'regular' ? t('handle.owner.regular') : t('receive.smart.label')}`}
                    variant={ownerKind === k ? 'primary' : 'secondary'}
                    selected={ownerKind === k}
                    style={styles.choiceButton}
                    onPress={() => setOwnerKind(k)}
                  />
                ))}
              </View>
              {ownerKind === 'smart' ? <Note text={t('handle.owner.smartNote')} theme={theme} /> : null}
            </>
          ) : smartRefusal && aaConfig ? (
            <Note text={smartRefusal} theme={theme} />
          ) : null}
          <TextField
            look={confirmFieldLook}
            theme={theme}
            field={labelField}
            value={labelText}
            onChangeText={setLabelText}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t('handle.label.placeholder')}
            placeholderTextColor={theme.textMuted}
          >
            {labelField.text}
          </TextField>
          {formError ? (
            <View onLayout={(e) => onAnchorLayout('answer', e.nativeEvent.layout.y)}>
              <WarningBox announce>{formError}</WarningBox>
            </View>
          ) : null}
          <Button title={t('handle.check')} onPress={() => void onCheck()} disabled={!url} />
        </>
      ) : null}

      {/* The smart account's record-only sub-name, under a name the regular account holds. */}
      {parentName && (!record || p?.kind === 'done') ? (
        <Card onLayout={(e) => onAnchorLayout('sub', e.nativeEvent.layout.y)} layout={handleCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
          <Text accessibilityRole="header" style={[handleStyles.cardTitle, { color: theme.text }]}>{t('handle.sub.heading')}</Text>
          {bundle && shownSmartAddress ? (
            <>
              <Note
                text={t('handle.sub.intro', { sub: `${subLabel.trim() || HANDLE_SUB_LABEL_DEFAULT}.${parentName}`, target: shownSmartAddress, name: parentName })}
                spoken={spokenWithShortAddresses(t('handle.sub.intro', { sub: `${subLabel.trim() || HANDLE_SUB_LABEL_DEFAULT}.${parentName}`, target: shownSmartAddress, name: parentName }))}
                theme={theme}
              />
              {smartPrimary?.status === 'ok' ? <Note text={t('handle.primary.ok', { name: smartPrimary.name })} theme={theme} /> : null}
              <TextField
                look={confirmFieldLook}
                theme={theme}
                field={subField}
                value={subLabel}
                onChangeText={setSubLabel}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={t('handle.sub.placeholder')}
                placeholderTextColor={theme.textMuted}
              >
                {subField.text}
              </TextField>
              {subError ? <WarningBox announce>{subError}</WarningBox> : null}
              {subName && subPoints?.kind === 'points' ? (
                // Finding 10: nothing to add when the record already points here.
                <Note text={t('handle.sub.already', { sub: subName })} theme={theme} />
              ) : (
                <>
                  {subName && subPoints?.kind === 'elsewhere' ? (
                    <Note
                      text={t('handle.sub.elsewhere', { sub: subName, address: subPoints.address })}
                      spoken={spokenWithShortAddresses(t('handle.sub.elsewhere', { sub: subName, address: subPoints.address }))}
                      theme={theme}
                    />
                  ) : null}
                  <Button title={t('handle.sub.button')} onPress={() => void onAddSubname()} />
                </>
              )}
              <Note
                text={t('handle.sub.reverseNote', { sub: `${subLabel.trim() || HANDLE_SUB_LABEL_DEFAULT}.${parentName}`, target: shownSmartAddress })}
                spoken={spokenWithShortAddresses(t('handle.sub.reverseNote', { sub: `${subLabel.trim() || HANDLE_SUB_LABEL_DEFAULT}.${parentName}`, target: shownSmartAddress }))}
                theme={theme}
              />
              <Button title={t('handle.sub.reverseButton')} variant="secondary" onPress={() => void onTargetReverse()} />
            </>
          ) : (
            <Note text={t('handle.sub.unavailable')} theme={theme} />
          )}
        </Card>
      ) : null}
    </Screen>
  );
}

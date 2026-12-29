import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { spokenShortAddress, withShortAddresses } from '../a11y';
import { Button, ImportedKeyNotice, TestNetworksOnlyCard, WarningBox, screenStyle, switchColors, useFieldLabels } from '../components';
import { getEndpoint, type NetworkEndpoint, type UsableEndpoint } from '../config/networks';
import { readinessGate } from '../config/readiness';
import { useTheme } from '../theme';
import { T } from '../i18n/T';
import { localize, t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { RiskWarnings } from '../components/RiskWarnings';
import { SpendingPolicyNotice } from '../components/SpendingPolicyViews';
import { AaDepositNote } from '../components/AaDepositNote';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../components/TransactionNoteField';
import { PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { useWallet } from '../wallet/WalletContext';
import { useOwnEvmAddresses } from '../wallet/useOwnAddresses';
import { usePrefs } from '../wallet/PrefsContext';
import { multisigRouteRefusal, watchOnlyRouteRefusal } from '../wallet/watch-only';
import { evmProfileByCaip2 } from '../config/evm-chain';
import { EVM_CHAIN_ID } from '../wallet/send';
import {
  aaAccountTypeLabel,
  aaSenderLabel,
  createAaClientFromConfig,
  effectiveAaAccountType,
  getAaConfig,
  isAaConfigured,
  type AaChainConfig,
  type AaClientBundle,
} from '../wallet/aa';
import {
  BRIDGE_ASSETS,
  bridgeAmountHint,
  bridgeAmountPlaceholder,
  bridgeApprovePromptTitle,
  bridgeAssetLabel,
  bridgeConfirmModel,
  bridgeMintBlocker,
  bridgeMintCall,
  bridgeMintCallLine,
  bridgeMintCallSpoken,
  bridgeMintRecipientLine,
  bridgeSpokenText,
  usdcRecipientNote,
  usdcSmartRecipientUnavailable,
  bridgeChoiceNote,
  bridgeFormInputsShown,
  bridgeProviderChoiceHint,
  bridgeButtonsNeedProviderLine,
  chosenBridgeProvider,
  bridgeOfferFor,
  bridgePromptTitle,
  bridgeProviderRows,
  bridgeRetryBlocker,
  bridgeRetryCall,
  bridgeSourceFeeLines,
  bridgeSwitchButtonTitle,
  bridgeSwitchTarget,
  defaultBridgeAsset,
  listBridgeTransfers,
  loadBridgeTransfers,
  regularRecipientNote,
  smartAccountRecipientNote,
  subscribeBridgeTransfers,
  upgradedAccountRecipientNote,
  type BridgeAssetChoice,
  type BridgeOffer,
  type BridgePlan,
  type BridgeTransferRecord,
} from '../wallet/bridge';
import { NetworkBadge, Row, exact18 } from './StakingViews';
import { confirmStyles as styles, confirmContent } from '../ui/confirm-styles';
import { BridgeWarning, ProviderRadioRow, TransferStatusCard, TrustStatementCard } from './BridgeViews';
import { Screen } from '../ui/Screen';
import { screenContentStyle } from '../ui/screen-style';
import { TextField } from '../ui/TextField';
import { confirmFieldLook } from '../ui/text-field-looks';
import {
  bindBridgeActions,
  bindRecordStepActions,
  bridgeRecordTrackable,
  errorText,
  useBridgeFlow,
  useBridgeTracking,
  useMintBalance,
  useRecordStep,
} from './bridge/useBridgeFlow';

type Props = NativeStackScreenProps<RootStackParamList, 'Bridge'>;

/**
 * The smart-account bundle, built from the node URL it is pinned to (its
 * quotes come from it, so the send is pinned to it like the regular path),
 * rebuilt only when one of its inputs changes.
 */
function useBridgeAaBundle(
  active: boolean,
  url: string | null,
  aaConfig: AaChainConfig | null,
  accountIndex: number | null,
  ownerAddress: string | null,
  chainIdDecimal: string,
): { bundle: AaClientBundle | null; url: string | null; error: string | null } {
  return useMemo(() => {
    if (!active || !url || !aaConfig || accountIndex === null || ownerAddress === null) return { bundle: null, url: null, error: null };
    try {
      const bundle = createAaClientFromConfig(aaConfig, { nodeUrl: url, chainId: BigInt(chainIdDecimal), accountIndex, ownerAddress });
      return { bundle, url, error: null };
    } catch (e) {
      return { bundle: null, url: null, error: t('bridge.aa.setupFailed', { error: errorText(e) }) };
    }
  }, [active, url, aaConfig, accountIndex, ownerAddress, chainIdDecimal]);
}

/** What the screen offers on `caip2` for one asset, or the sentence why not (pure; no request). */
function offerOrError(caip2: string, asset: BridgeAssetChoice, refused: boolean): { offer: BridgeOffer | null; error: string | null } {
  if (refused) return { offer: null, error: null };
  try {
    return { offer: bridgeOfferFor(caip2, asset), error: null };
  } catch (e) {
    return { offer: null, error: errorText(e) };
  }
}

/**
 * Bridging (feature 35, phase 21 item 1; docs/BRIDGE_PROVIDERS.md): test
 * ETH (LayerZero) or USDC (Circle CCTP, phase 23 item 4) from the active
 * test network to another one, through a provider the USER chooses from
 * every provider the wallet knows for that asset, each shown with its own
 * trust statement, fee and measured time. TEST NETWORKS ONLY (readiness
 * row 'bridge', enforced here before any request and again in
 * wallet/bridge.ts). Watch-only and multi-signature accounts are refused by
 * name (the route gate, and again here).
 *
 * The quote comes from the provider adapter in the engine, is checked by
 * wallet/bridge.ts on its own (pinned pool, value = amount + messaging fee,
 * recipient and destination words, no approval for a native pool), and is
 * then sent through the EXISTING confirm idioms: prepareEvmSend / sendEvm
 * for the regular account, prepareAaCalls / sendAa for the smart account,
 * with the balance-change preview, the risk card, the spending limits and
 * the pre-flight (eth_call or the bundler's estimate) before the device
 * check. Test ETH always goes to the regular account; USDC to the regular
 * account or, when chosen, the smart account (see wallet/bridge.ts for
 * why). The regular account's USDC transfer is two transactions (the exact
 * approval, then the burn), each with its own prompt; the smart account's
 * is one operation. Transfers are followed every 15 seconds while this
 * screen is open, from the chains' own events; an attested CCTP transfer
 * offers its mint on the receiving network.
 */
export function BridgeScreen({ navigation }: Props) {
  const theme = useTheme();
  // Localisation (phase 23 item 8, third pass): re-render on a language change.
  useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, signWith, activeAccount } = useWallet();
  const { evmChain, setTestNetwork } = usePrefs();
  const account = accounts.find((a) => a.chainId === EVM_CHAIN_ID);
  const caip2 = evmChain.caip2;
  const symbol = evmChain.displaySymbol;
  const gate = readinessGate('bridge', caip2);
  const keyless = activeAccount?.watchOnly === true ? watchOnlyRouteRefusal('Bridge') : activeAccount?.multisig === true ? multisigRouteRefusal('Bridge') : null;

  const [endpoint, setEndpoint] = useState<NetworkEndpoint | null | undefined>(undefined);
  // The flow's state (the phase, the form's error and quotes, what a confirm shows, the result): bridge/useBridgeFlow.ts.
  const flow = useBridgeFlow();
  const { phase, formError, setFormError, rowQuotes, setRowQuotes, quoting, result, aaResult, sentNetwork, sentRecordId } = flow;
  const { plan, eoaQuote, aaQuote, quotedUrl, notice, approveTxid } = flow.review;
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [destination, setDestination] = useState<number | null>(null);
  // The asset (the user's input, like the destination chip); the provider is never chosen for the user.
  const [assetPick, setAssetPick] = useState<BridgeAssetChoice | null>(null);
  const [recipientPick, setRecipientPick] = useState<'regular' | 'smart-account'>('regular');
  const [providerId, setProviderId] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');

  const [aaConfig, setAaConfig] = useState<AaChainConfig | null>(null);
  const [aaEnabled, setAaEnabled] = useState(false);

  // A network switch while this screen is open (the mint and delivery
  // panels' button, or Settings pushed on top) keeps the screen mounted:
  // the navigator is keyed on the active account only (App.tsx). The form's
  // choices were made for the previous network, so they start over; the
  // asset falls back to the new network's default (USDC on Base Sepolia).
  const [formNetwork, setFormNetwork] = useState(caip2);
  if (formNetwork !== caip2) {
    setFormNetwork(caip2);
    setAssetPick(null);
    setDestination(null);
    setProviderId(null);
    setRecipientPick('regular');
    setRowQuotes(null);
    setFormError(null);
    setAaEnabled(false);
  }
  // Transfers sent from this screen (stored per wallet; wallet/bridge.ts).
  const [records, setRecords] = useState<BridgeTransferRecord[]>(() => listBridgeTransfers());
  const [recordsReadOnly, setRecordsReadOnly] = useState(false);
  useEffect(() => subscribeBridgeTransfers(() => setRecords(listBridgeTransfers())), []);
  useEffect(() => {
    let cancelled = false;
    loadBridgeTransfers().then(
      (r) => !cancelled && setRecordsReadOnly(r.readOnly),
      () => !cancelled && setRecordsReadOnly(true),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    navigation.setOptions({ title: tx('Bridge (test networks)') });
  }, [navigation]);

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
  const refused = gate !== null || keyless !== null;
  const asset: BridgeAssetChoice = assetPick ?? (refused ? 'native' : defaultBridgeAsset(caip2));
  const assetName = bridgeAssetLabel(asset, symbol);
  const { offer, error: offerError } = offerOrError(caip2, asset, refused);
  const sendableDestinations = offer ? offer.destinations.filter((d) => d.sendable) : [];
  const chosenDestination = destination ?? sendableDestinations[0]?.chainId ?? offer?.destinations[0]?.chainId ?? null;
  const rows = offer && chosenDestination !== null ? bridgeProviderRows(offer, chosenDestination) : [];
  // The user's own choice only (pass p21b, finding 2): no provider is selected until a row is tapped.
  const chosenProvider = chosenBridgeProvider(rows, providerId);
  const providerChoiceHint = bridgeProviderChoiceHint(rows, chosenProvider);
  const buttonsNeedProvider = bridgeButtonsNeedProviderLine(rows, chosenProvider);
  const inputsShown = offer !== null && bridgeFormInputsShown(offer);
  // The note under "Choose a provider", true for this network (p21b follow-up).
  const choiceNote = offer !== null ? bridgeChoiceNote(offer, rows.length) : null;
  const destinationLabel = offer?.destinations.find((d) => d.chainId === chosenDestination)?.label ?? '';

  // The endpoint read for the CURRENT network only: right after a network
  // switch the previous network's endpoint is still in state until the
  // new one is read, and it must not be used as this network's.
  const url = endpoint && endpoint.network.chainId === caip2 ? endpoint.url : null;
  const aaType = aaConfig ? effectiveAaAccountType(aaConfig, account?.address) : null;
  const aaOffered =
    offer !== null &&
    offer.unavailable === null &&
    aaConfig !== null &&
    isAaConfigured(aaConfig, account?.address) &&
    (aaType === 'kernel-v3.3' || aaType === 'kernel-7702') &&
    url !== null;
  const aaActive = aaOffered && aaEnabled;
  // USDC may go to the smart account (CCTP's ERC-20 mint has no 2,300-gas limit) when its address there is
  // known to be the same: a Kernel v3.3 account and a receiving network whose Kernel stack the wallet verified.
  const destinationProfile = chosenDestination !== null ? evmProfileByCaip2(`eip155:${chosenDestination}`) : undefined;
  const smartRecipientPossible = asset === 'usdc' && aaOffered && aaType === 'kernel-v3.3';
  const smartRecipientOffered = smartRecipientPossible && destinationProfile?.kernelV33Verified === true;
  const recipientKind: 'regular' | 'smart-account' = smartRecipientOffered && recipientPick === 'smart-account' ? 'smart-account' : 'regular';
  // Primitive inputs only (the account objects are rebuilt on every render).
  const ownerAddress = account?.address ?? null;
  const accountIndex = activeAccount?.index ?? null;
  const aa = useBridgeAaBundle(aaActive || recipientKind === 'smart-account', url, aaConfig, accountIndex, ownerAddress, evmChain.chainIdDecimal);

  // Tracking: every 15 s while this screen is open, each transfer that is
  // not delivered or failed is asked again (bridge/useBridgeFlow.ts useBridgeTracking).
  const trackingOn = gate === null && keyless === null;
  const chainIdDecimal = evmChain.chainIdDecimal;
  const { checking, checkTransfer } = useBridgeTracking(trackingOn, chainIdDecimal, url);

  // ------------------------------------------------------------ guards
  if (gate) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        <TestNetworksOnlyCard feature={gate.feature} hint={gate.hint} />
      </Screen>
    );
  }
  if (keyless) {
    return (
      <Screen style={screenStyle(theme)} layout={confirmContent}>
        <WarningBox>{keyless}</WarningBox>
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

  // ------------------------------------------------------------ handlers
  const rowQuoteKey = `${chosenDestination ?? ''}|${amountText.trim()}|${aaActive ? 'aa' : 'eoa'}|${caip2}|${asset}|${recipientKind}`;
  // The handlers of this render: each runs a step of bridge/bridge-flow.ts with the real effects (bridge/useBridgeFlow.ts).
  const { currentEndpoint, backToForm, switchNetwork, onResetTransfers, onGetQuotes, onReview, onApprove, onSend, onAaSend, onDone } = bindBridgeActions(flow, {
    owner: account.address,
    evmChain,
    symbol,
    url,
    payer: aaActive ? 'smart' : 'regular',
    recipientKind,
    chosenDestination,
    chosenProvider,
    selectableRowIds: rows.filter((r) => r.selectable).map((r) => r.id),
    asset,
    amountText,
    setAmountText,
    rowQuoteKey,
    bundle: aa.bundle,
    bundleUrl: aa.url,
    aaType,
    setEndpoint,
    setRecordsReadOnly,
    setTestNetwork,
    signWith,
    present: (...alert) => Alert.alert(...alert),
  });

  /**
   * The smart account: the same call as one operation, under the pre-prompt guard (phase 27 item 2, as on the Lend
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

  const transferCards = (only: string | null) =>
    records
      .filter((r) => only === null || r.id === only)
      .map((r) => (
        <TransferStatusCard key={r.id} record={r} symbol={symbol} checking={checking[r.id] === true} theme={theme}>
          {bridgeRecordTrackable(r) ? (
            <Button title="Check now" variant="secondary" onPress={() => void checkTransfer(r)} disabled={checking[r.id] === true} />
          ) : null}
          {bridgeMintCall(r) && !r.retryTxHash ? (
            <MintPanel
              record={r}
              activeCaip2={caip2}
              fromAddress={account.address}
              symbol={symbol}
              explorerTxBase={evmChain.explorerTxBase}
              signWith={signWith}
              currentEndpoint={currentEndpoint}
              balanceUrl={url}
              onSwitchNetwork={switchNetwork}
            />
          ) : null}
          {bridgeRetryCall(r) ? (
            <RetryPanel
              record={r}
              activeCaip2={caip2}
              fromAddress={account.address}
              symbol={symbol}
              explorerTxBase={evmChain.explorerTxBase}
              signWith={signWith}
              currentEndpoint={currentEndpoint}
              onSwitchNetwork={switchNetwork}
            />
          ) : null}
        </TransferStatusCard>
      ));

  // ------------------------------------------------------------ success
  if (phase === 'success' && plan && (result || aaResult)) {
    return (
      <Screen key="bridge-success" style={screenStyle(theme)} layout={confirmContent} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}>{aaResult ? tx('Sent to the bundler ✓') : tx('Sent ✓')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{bridgePromptTitle(plan)}.</Text>
        <Text style={[styles.label, { color: theme.textMuted }]}>{aaResult ? tx('UserOperation hash') : tx('Transaction id (on this network)')}</Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>
            {aaResult ? aaResult.userOpHash : result!.txid}
          </Text>
        </View>
        {result?.explorerUrl ? <Button title="View on block explorer" variant="secondary" onPress={() => void Linking.openURL(result.explorerUrl!)} /> : null}
        {approveTxid ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('staking.success.approvalTx', { hash: approveTxid })}</Text> : null}
        {aaResult?.receiptState === 'pending' ? sendingView(tx('Bundling… waiting for the UserOperation receipt.')) : null}
        {aaResult?.receiptState === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>
              No receipt yet. The operation may still be included — keep the UserOperation hash above to look it up later. The
              transfer below can be followed once the bundle transaction is known.
            </T>
          </Text>
        ) : null}
        {aaResult?.receiptState === 'found' ? (
          aaResult.success === false ? (
            <WarningBox>
              The bundler reports the operation was included but reverted on-chain. The gas was still charged to the smart
              account. Nothing was bridged.
            </WarningBox>
          ) : (
            <Text style={[styles.simulationOk, { color: theme.success }]}>{aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}</Text>
          )
        ) : null}
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Where the transfer is</T></Text>
        {transferCards(sentRecordId)}
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('bridge.records.note')}</Text>
        {recordsReadOnly ? <WarningBox>{t('bridge.records.readOnly')}</WarningBox> : null}
        {sentNetwork && aaResult ? <TransactionNoteField network={sentNetwork} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} /> : null}
        {sentNetwork && !aaResult && result ? <TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} /> : null}
        <Button
          title="Done"
          onPress={() => dismissKeyboardThenClose(onDone)}
        />
      </Screen>
    );
  }

  // ----------------------------------------------- confirm (both accounts)
  const confirmBody = (p: BridgePlan) => {
    const model = bridgeConfirmModel(p);
    return (
      <>
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>
          {t('bridge.confirm.header', { source: p.sourceLabel, destination: p.destinationLabel, provider: p.providerLabel })}
        </Text>
        <Text style={[styles.notice, { color: theme.text }]}>{model.youSend}</Text>
        <Text style={[styles.notice, { color: theme.text }]}>{model.arrives}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{model.minimum}</Text>
        {model.callLines.length > 0 ? (
          <>
            <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}>{t('bridge.confirm.whatIsSigned', { source: p.sourceLabel })}</Text>
            {model.callLines.map((line) => (
              <Text key={line} style={[styles.hint, { color: theme.text }]}>{line}</Text>
            ))}
          </>
        ) : null}
        {model.recipientLines.map((line, i) => (i === 0 ? <Text key={line} style={[styles.hint, { color: theme.text }]}>{line}</Text> : <WarningBox key={line}>{line}</WarningBox>))}
        {model.feeLines.map((f) => (
          <View key={f.label}>
            <Row label={f.label} value={f.value} theme={theme} />
            <Text style={[styles.hint, { color: theme.textMuted }]}>{f.note}</Text>
          </View>
        ))}
        <Row
          label={p.asset === 'usdc' ? 'Leaving your account for the bridge (amount + Circle fee)' : 'Leaving your account for the bridge (amount + fee)'}
          value={model.total}
          theme={theme}
        />

        {model.timeLines.map((line) => (
          <Text key={line} style={[styles.hint, { color: theme.textMuted }]}>{line}</Text>
        ))}
        <TrustStatementCard trust={model.trust} theme={theme} title={t('bridge.confirm.trustTitle', { provider: p.providerLabel })} />
        <Text style={[styles.hint, { color: theme.text }]}>{model.destinationStep}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>{model.approvalLine}</Text>
        <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}><T>Written into the call and checked by this wallet</T></Text>
        {model.pinnedSummary.map((line) => (
          <Text key={line} style={[styles.hint, { color: theme.text }]}>• {line}</Text>
        ))}
        <Text style={[styles.hint, { color: theme.text }]}>{model.pinnedPool}</Text>
        {model.notes.map((n) => (
          <Text key={n} style={[styles.hint, { color: theme.textMuted }]}>{n}</Text>
        ))}
      </>
    );
  };

  // ------------------------------------------- approve (USDC, the regular account, step 1 of 2)
  if ((phase === 'approve' || phase === 'approving') && plan?.approval && eoaQuote) {
    return (
      <Screen key="bridge-approve" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Step 1 of 2 — Approve exactly the amount</T></Text>
        <Row label="From account" value={activeAccount?.name ?? '—'} sub={account.address} spoken={`${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`} theme={theme} />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {confirmBody(plan)}
        <Row label={t('bridge.row.maxFeeApproval', { symbol })} value={`${exact18(eoaQuote.fee)} ${symbol}`} theme={theme} />
        {(() => {
          const sourceFees = bridgeSourceFeeLines(eoaQuote, symbol);
          return (
            <>
              <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceFees.worstCase}</Text>
              {sourceFees.rows.map((r) => (
                <Row key={r.label} label={r.label} value={r.value} theme={theme} />
              ))}
              {sourceFees.note ? <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceFees.note}</Text> : null}
            </>
          );
        })()}
        {/* The same total row as the burn step (pass p23-bridge-recheck
            finding 4). prepareBridgeApprove refuses any amount but 0, so the
            total is the worst-case network fee; the note says so. */}
        <Row label="Total (worst case)" value={`${exact18(eoaQuote.total)} ${symbol}`} sub={t('bridge.approve.totalNote', { symbol })} theme={theme} />
        <BalanceChangePreview url={quotedUrl} request={{ from: account.address, to: eoaQuote.to, value: 0n, ...(eoaQuote.data ? { data: eoaQuote.data } : {}) }} />
        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />
        {eoaQuote.simulation.ok ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}><T>Pre-flight simulation passed (eth_call).</T></Text>
        ) : (
          <WarningBox>{t('staking.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>
        )}
        {phase === 'approving' ? (
          sendingView(tx('Approving, then waiting for the approval to take effect…'))
        ) : (
          <>
            <Button title={bridgeApprovePromptTitle(plan)} onPress={() => void onApprove()} disabled={!eoaQuote.simulation.ok} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} />
          </>
        )}
      </Screen>
    );
  }

  if ((phase === 'confirm' || phase === 'sending') && plan && eoaQuote) {
    return (
      <Screen key="bridge-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        {notice ? <Text style={[styles.hint, { color: theme.success }]}>{localize(notice)}</Text> : null}
        {approveTxid ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('staking.success.approvalTx', { hash: approveTxid })}</Text> : null}
        <Row label="From account" value={activeAccount?.name ?? '—'} sub={account.address} spoken={`${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`} theme={theme} />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        {confirmBody(plan)}
        <Row label={t('bridge.row.maxFeeOn', { source: plan.sourceLabel, symbol })} value={`${exact18(eoaQuote.fee)} ${symbol}`} theme={theme} />
        {(() => {
          const sourceFees = bridgeSourceFeeLines(eoaQuote, symbol);
          return (
            <>
              <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceFees.worstCase}</Text>
              {sourceFees.rows.map((r) => (
                <Row key={r.label} label={r.label} value={r.value} theme={theme} />
              ))}
              {sourceFees.note ? <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceFees.note}</Text> : null}
            </>
          );
        })()}
        <Row label="Total (worst case)" value={`${exact18(eoaQuote.total)} ${symbol}`} theme={theme} />
        <BalanceChangePreview url={quotedUrl} request={{ from: account.address, to: eoaQuote.to, value: eoaQuote.amount, ...(eoaQuote.data ? { data: eoaQuote.data } : {}) }} />
        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />
        <SpendingPolicyNotice owner={account.address} quote={eoaQuote} from={account.address} />
        {eoaQuote.simulation.ok ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}><T>Pre-flight simulation passed (eth_call).</T></Text>
        ) : (
          <WarningBox>{t('staking.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>
        )}
        {phase === 'sending' ? (
          sendingView(tx('Signing and broadcasting…'))
        ) : (
          <>
            <Button title={bridgePromptTitle(plan)} onPress={() => void onSend()} disabled={!eoaQuote.simulation.ok} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} />
          </>
        )}
      </Screen>
    );
  }

  if ((phase === 'aa-confirm' || phase === 'aa-sending') && plan && aaQuote) {
    const first = aaQuote.calls[0]!;
    return (
      <Screen key="bridge-aa-confirm" style={screenStyle(theme)} layout={confirmContent}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}>{t('staking.aa.title', { type: localize(aaAccountTypeLabel(aaQuote.accountType)) })}</Text>
        <Row label="Owner account (signs)" value={activeAccount?.name ?? '—'} sub={account.address} spoken={`${t('send.aa.row.owner')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`} theme={theme} />
        <ImportedKeyNotice show={activeAccount?.imported === true} />
        <Row label={aaSenderLabel(aaQuote)} value={aaQuote.sender} mono theme={theme} />
        {confirmBody(plan)}
        <Row label={t('send.aa.row.smartBalance', { symbol })} value={`${exact18(aaQuote.senderBalance)} ${symbol}`} theme={theme} />
        <Row label="Deployment" value={aaQuote.deployed ? 'Already deployed' : 'Will deploy with this operation'} theme={theme} />
        {!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('aa.kernelNote.alchemy')}</Text> : null}
        <Row
          label={aaQuote.sponsored ? 'Network fee' : 'Max network fee (bundler estimate)'}
          value={aaQuote.sponsored ? 'Sponsored — you pay 0' : `${exact18(aaQuote.fee)} ${symbol}`}
          theme={theme}
        />
        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />
        {/* Pass p28-emu1 finding 4: the total row the regular path's burn and
            approval views have, worded as the Send screen's smart-account
            confirm words it (SendScreen, the self-paid branch): for USDC the
            amount leaves in USDC (shown above, "Leaving your account for the
            bridge") and the network fee in the network's coin, so the row is
            "Total <coin> (worst case)" — the operation's value plus the fee,
            in that coin, which for a CCTP burn (value 0) is the fee alone;
            for test ETH both are the same coin and the row is "Total (worst
            case)". No row adds the two assets together. */}
        <Row
          label={plan.asset === 'usdc' ? t('send.aa.row.totalOfWorst', { symbol }) : 'Total (worst case)'}
          value={`${exact18(aaQuote.total)} ${symbol}`}
          theme={theme}
        />
        <BalanceChangePreview
          url={url}
          request={{ from: aaQuote.sender, to: first.to, value: first.value, data: first.data }}
          batch={aaQuote.calls.length > 1 ? aaQuote.calls.map((c) => ({ from: aaQuote.sender, to: c.to, value: c.value, data: c.data })) : undefined}
          note={t('preview.aaNote')}
        />
        <RiskWarnings url={url} wallet={aaQuote.sender} to={plan.call.to} data={plan.call.data} transfersSubmittedByOthers={true} />
        <SpendingPolicyNotice owner={account.address} quote={aaQuote} from={account.address} />
        <Text style={[styles.simulationOk, { color: theme.success }]}><T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).</T></Text>
        {phase === 'aa-sending' ? (
          sendingView(tx('Signing and submitting to the bundler…'))
        ) : (
          <>
            <Button title={bridgePromptTitle(plan)} onPress={onAaSendTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button title="Back" variant="secondary" onPress={() => backToForm('')} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
      </Screen>
    );
  }

  // --------------------------------------------------------------- form
  const currentRowQuotes = rowQuotes && rowQuotes.key === rowQuoteKey ? rowQuotes.byProvider : {};
  const amountField = fieldLabel('amount', t('send.field.amount', { symbol: assetName }));
  // The form keeps a tap on a button or a provider row while the amount field has the keyboard open (pass p28-emu3):
  // React Native's default ('never') spends that tap on closing the keyboard, so the first tap on the provider row
  // after typing an amount chose nothing and Get quotes and Review stayed disabled. 'handled' is what the Swap form
  // and the note views use (components/TransactionNoteField.tsx NOTE_VIEW_SCROLL_PROPS); a tap on empty space still
  // closes the keyboard. automaticallyAdjustKeyboardInsets (iOS only; see ImportKeyScreen.tsx) keeps the focused
  // amount field above the keyboard and the provider rows and Get quotes one drag away with the keyboard open (seen in
  // the iOS Simulator, pass p29-B); Android ignores it.
  return (
    <Screen key="bridge-form" style={screenStyle(theme)} layout={confirmContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
      <Text style={[styles.hint, { color: theme.text }]}>{t('bridge.intro')}</Text>
      <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}><T>Asset to bridge</T></Text>
      <View style={styles.choiceRow}>
        {BRIDGE_ASSETS.map((a) => (
          <Button
            key={a}
            title={asset === a ? `✓ ${bridgeAssetLabel(a, symbol)}` : bridgeAssetLabel(a, symbol)}
            variant={asset === a ? 'primary' : 'secondary'}
            selected={asset === a}
            style={styles.choiceButton}
            onPress={() => {
              setAssetPick(a);
              setDestination(null);
              setProviderId(null);
              setRecipientPick('regular');
              setFormError(null);
            }}
          />
        ))}
      </View>
      {offer.unavailable ? <WarningBox>{offer.unavailable}</WarningBox> : null}
      <ImportedKeyNotice show={activeAccount?.imported === true} />

      {aaOffered ? (
        <View style={styles.toggleRow}>
          <Switch {...switchColors(theme)} accessibilityLabel={tx('Send from the smart account')} value={aaEnabled} onValueChange={setAaEnabled} />
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}>
            <T>Send from the smart account</T>
          </Text>
        </View>
      ) : null}
      {aa.error ? <WarningBox>{aa.error}</WarningBox> : null}

      {inputsShown && offer.destinations.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}><T>Send to network</T></Text>
          <View style={styles.choiceRow}>
            {offer.destinations.map((d) => (
              <Button
                key={d.chainId}
                title={chosenDestination === d.chainId ? `✓ ${d.label}` : d.label}
                variant={chosenDestination === d.chainId ? 'primary' : 'secondary'}
                selected={chosenDestination === d.chainId}
                style={styles.choiceButton}
                onPress={() => {
                  setDestination(d.chainId);
                  setProviderId(null);
                  setFormError(null);
                }}
              />
            ))}
          </View>
          {destinationLabel && asset === 'usdc' ? (
            <>
              {smartRecipientOffered ? (
                <>
                  <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}><T>Receive the USDC at</T></Text>
                  <View style={styles.choiceRow}>
                    {(['regular', 'smart-account'] as const).map((k) => (
                      <Button
                        key={k}
                        title={`${recipientKind === k ? '✓ ' : ''}${k === 'regular' ? 'Your regular account' : 'Your smart account'}`}
                        variant={recipientKind === k ? 'primary' : 'secondary'}
                        selected={recipientKind === k}
                        style={styles.choiceButton}
                        onPress={() => {
                          setRecipientPick(k);
                          setFormError(null);
                        }}
                      />
                    ))}
                  </View>
                </>
              ) : null}
              {smartRecipientPossible && !smartRecipientOffered ? (
                <Text style={[styles.hint, { color: theme.textMuted }]}>{usdcSmartRecipientUnavailable(destinationLabel)}</Text>
              ) : null}
              <Text
                accessibilityLabel={withShortAddresses(usdcRecipientNote(recipientKind, recipientKind === 'regular' ? account.address : null, destinationLabel))}
                style={[styles.hint, { color: theme.text }]}
              >
                {usdcRecipientNote(recipientKind, recipientKind === 'regular' ? account.address : null, destinationLabel)}
              </Text>
            </>
          ) : destinationLabel ? (
            aaActive && aaType === 'kernel-v3.3' ? (
              <WarningBox>{smartAccountRecipientNote(account.address, destinationLabel)}</WarningBox>
            ) : aaActive ? (
              <Text accessibilityLabel={withShortAddresses(upgradedAccountRecipientNote(account.address, destinationLabel))} style={[styles.hint, { color: theme.text }]}>
                {upgradedAccountRecipientNote(account.address, destinationLabel)}
              </Text>
            ) : (
              <Text accessibilityLabel={withShortAddresses(regularRecipientNote(account.address, destinationLabel))} style={[styles.hint, { color: theme.text }]}>
                {regularRecipientNote(account.address, destinationLabel)}
              </Text>
            )
          ) : null}
        </>
      ) : null}

      {/* No destination chips and no amount where no provider can send from
          this network (pass p21b, finding 7): the sentence above and the
          disabled provider rows below say why. */}
      {inputsShown ? (
        <>
          <TextField
            look={confirmFieldLook}
            theme={theme}
            field={amountField}
            value={amountText}
            onChangeText={(t) => {
              setAmountText(t);
              setFormError(null);
            }}
            keyboardType="decimal-pad"
            placeholder={localize(bridgeAmountPlaceholder(asset))}
            placeholderTextColor={theme.textMuted}
          >
            {amountField.text}
          </TextField>
          {asset === 'native' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('bridge.amount.nativeHint', { symbol })}</Text>
          ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{bridgeAmountHint('usdc')}</Text>
          )}
        </>
      ) : null}

      {choiceNote ? (
        <>
          <Text accessibilityRole="header" style={[styles.label, { color: theme.textMuted }]}><T>Choose a provider</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{choiceNote}</Text>
        </>
      ) : null}
      {providerChoiceHint ? <Text style={[styles.hint, { color: theme.text }]}>{localize(providerChoiceHint)}</Text> : null}
      <View accessibilityRole="radiogroup" style={screenContentStyle(confirmContent)}>
        {rows.map((row) => {
          const q = currentRowQuotes[row.id];
          return (
            <View key={row.id}>
              <ProviderRadioRow
                row={row}
                selected={chosenProvider === row.id}
                quote={typeof q === 'object' ? q : null}
                onSelect={() => setProviderId(row.id)}
                theme={theme}
              />
              {typeof q === 'string' ? <BridgeWarning text={q} /> : null}
            </View>
          );
        })}
      </View>

      {formError ? <BridgeWarning text={formError} announce /> : null}
      {phase === 'preparing' ? (
        sendingView(tx('Reading the provider’s contracts and preparing the quote…'))
      ) : (
        <>
          {buttonsNeedProvider ? <Text style={[styles.hint, { color: theme.text }]}>{buttonsNeedProvider}</Text> : null}
          <Button title={quoting ? 'Getting quotes…' : 'Get quotes'} variant="secondary" onPress={() => void onGetQuotes()} disabled={quoting || chosenProvider === null} />
          <Button title="Review" onPress={() => void onReview()} disabled={quoting || chosenProvider === null} />
        </>
      )}

      {records.length > 0 || recordsReadOnly ? (
        <>
          <Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Transfers sent from this screen</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('bridge.records.note')}</Text>
          {recordsReadOnly ? (
            <>
              <WarningBox>{t('bridge.records.readOnly')}</WarningBox>
              <Button title="Reset the transfer list" variant="secondary" onPress={onResetTransfers} />
            </>
          ) : null}
          {transferCards(null)}
        </>
      ) : null}
    </Screen>
  );
}

/**
 * The delivery transaction for a transfer whose ETH waits in Stargate's
 * pool (UnreceivedTokenCached): retryReceiveToken on the RECEIVING network,
 * value 0, sent from the regular account while that network is the active
 * one; quoted through prepareEvmSend (with its pre-flight) and confirmed
 * with the device check like every other send.
 */
function RetryPanel({
  record,
  activeCaip2,
  fromAddress,
  symbol,
  explorerTxBase,
  signWith,
  currentEndpoint,
  onSwitchNetwork,
}: {
  record: BridgeTransferRecord;
  activeCaip2: string;
  fromAddress: string;
  symbol: string;
  explorerTxBase: string;
  signWith: ReturnType<typeof useWallet>['signWith'];
  currentEndpoint: () => Promise<UsableEndpoint>;
  onSwitchNetwork: (target: NonNullable<ReturnType<typeof bridgeSwitchTarget>>) => void;
}) {
  const theme = useTheme();
  useI18n();
  const step = useRecordStep();
  const { quote, busy, error } = step;
  const blocker = bridgeRetryBlocker(activeCaip2, record);
  if (record.retryTxHash) return null;
  if (blocker) return <BlockerWithSwitch text={blocker} activeCaip2={activeCaip2} record={record} onSwitchNetwork={onSwitchNetwork} />;
  // The panel's handlers: bridge/bridge-flow.ts prepareRecordStep and sendRecordStep, with the real effects (bridge/useBridgeFlow.ts).
  const { prepare, send } = bindRecordStepActions(step, { kind: 'retry', record, fromAddress, symbol, explorerTxBase, signWith, currentEndpoint });
  return (
    <View style={screenContentStyle(confirmContent)}>
      {quote ? (
        <>
          <Row label={t('bridge.row.maxFeeDelivery', { symbol })} value={`${exact18(quote.q.fee)} ${symbol}`} theme={theme} />
          {quote.q.simulation.ok ? (
            <Text style={[styles.simulationOk, { color: theme.success }]}><T>Pre-flight simulation passed (eth_call).</T></Text>
          ) : (
            <WarningBox>{t('staking.simulation.failed', { reason: quote.q.simulation.reason })}</WarningBox>
          )}
          <Button title="Send the delivery transaction" onPress={() => void send()} disabled={busy || !quote.q.simulation.ok} />
        </>
      ) : (
        <Button title="Prepare the delivery transaction" variant="secondary" onPress={() => void prepare()} disabled={busy} />
      )}
      {error ? <WarningBox>{error}</WarningBox> : null}
    </View>
  );
}

/**
 * The mint for a CCTP transfer Circle has attested: receiveMessage(message,
 * attestation) on the RECEIVING network's MessageTransmitterV2, value 0,
 * sent from the regular account while that network is the active one and
 * the account holds its coin there; quoted through prepareEvmSend (with its
 * pre-flight, which refuses a message already minted) and confirmed with the
 * device check like every other send. Anyone else with gas there may send
 * it instead: the USDC goes only to the recipient written into the burn.
 */
function MintPanel({
  record,
  activeCaip2,
  fromAddress,
  symbol,
  explorerTxBase,
  signWith,
  currentEndpoint,
  balanceUrl,
  onSwitchNetwork,
}: {
  record: BridgeTransferRecord;
  activeCaip2: string;
  fromAddress: string;
  symbol: string;
  explorerTxBase: string;
  signWith: ReturnType<typeof useWallet>['signWith'];
  currentEndpoint: () => Promise<UsableEndpoint>;
  /** The active network's endpoint, for reading the regular account's balance there (null while unknown). */
  balanceUrl: string | null;
  onSwitchNetwork: (target: NonNullable<ReturnType<typeof bridgeSwitchTarget>>) => void;
}) {
  const theme = useTheme();
  useI18n();
  const step = useRecordStep();
  const { quote, busy, error } = step;
  const onDestination = activeCaip2 === record.destinationCaip2;
  // The regular account's coin on the receiving network (bridge/useBridgeFlow.ts useMintBalance).
  const balance = useMintBalance(onDestination, fromAddress, balanceUrl);
  // The wallet's own addresses on this (the receiving) network, with names, for the recipient line (pass p28-emu1 finding 3).
  const ownAddresses = useOwnEvmAddresses();
  const blocker = bridgeMintBlocker(activeCaip2, record, balance, symbol);
  const mintCallLine = bridgeMintCallLine(record);
  const mintRecipientLine = bridgeMintRecipientLine(record, fromAddress, ownAddresses);
  if (blocker) return <BlockerWithSwitch text={blocker} activeCaip2={activeCaip2} record={record} onSwitchNetwork={onSwitchNetwork} />;
  // The panel's handlers: bridge/bridge-flow.ts prepareRecordStep and sendRecordStep, with the real effects (bridge/useBridgeFlow.ts).
  const { prepare, send, back } = bindRecordStepActions(step, { kind: 'mint', record, fromAddress, symbol, explorerTxBase, signWith, currentEndpoint });
  return (
    <View style={screenContentStyle(confirmContent)}>
      {quote ? (
        <>
          {/* The mint confirm has the shape of every other bridge step (pass
              p23-mint finding 2): the call in words, the fee rows (with the
              layer 1 data fee on an OP-stack network), the balance-change
              preview and the pinned-contract risk card. */}
          {mintCallLine ? (
            <Text
              accessibilityLabel={bridgeMintCallSpoken(mintCallLine)}
              style={[styles.hint, { color: theme.text }]}
            >
              {mintCallLine}
            </Text>
          ) : null}
          {/* Pass p28-emu1 finding 3: a mint that pays another account (the
              smart account) says so; the preview below is the sending
              account's only. */}
          {mintRecipientLine ? (
            <Text accessibilityLabel={bridgeSpokenText(mintRecipientLine)} style={[styles.hint, { color: theme.text }]}>
              {mintRecipientLine}
            </Text>
          ) : null}
          <Row label={t('bridge.row.maxFeeMint', { symbol })} value={`${exact18(quote.q.fee)} ${symbol}`} theme={theme} />
          {(() => {
            const mintFees = bridgeSourceFeeLines(quote.q, symbol);
            return (
              <>
                <Text style={[styles.hint, { color: theme.textMuted }]}>{mintFees.worstCase}</Text>
                {mintFees.rows.map((r) => (
                  <Row key={r.label} label={r.label} value={r.value} theme={theme} />
                ))}
                {mintFees.note ? <Text style={[styles.hint, { color: theme.textMuted }]}>{mintFees.note}</Text> : null}
              </>
            );
          })()}
          <BalanceChangePreview url={quote.url} request={{ from: fromAddress, to: quote.q.to, value: 0n, ...(quote.q.data ? { data: quote.q.data } : {}) }} />
          <RiskWarnings url={quote.url} wallet={fromAddress} to={quote.q.to} data={quote.q.data} transfersSubmittedByOthers={false} />
          {quote.q.simulation.ok ? (
            <Text style={[styles.simulationOk, { color: theme.success }]}><T>Pre-flight simulation passed (eth_call).</T></Text>
          ) : (
            <WarningBox>{t('staking.simulation.failed', { reason: quote.q.simulation.reason })}</WarningBox>
          )}
          {/* The button keeps the panel's wording ("Mint on <network>", pass
              p23-bridge-recheck finding 3); the device prompt it opens is
              still titled bridgeMintPromptTitle ("Mint the bridged USDC on
              <network>"). Back drops this quote and returns to the panel, as
              Back does on every other bridge confirm. */}
          <Button title={t('bridge.mint.button', { destination: record.destinationLabel })} onPress={() => void send()} disabled={busy || !quote.q.simulation.ok} />
          <Button
            title="Back"
            variant="secondary"
            onPress={back}
            disabled={busy}
          />
        </>
      ) : (
        <Button title={t('bridge.mint.button', { destination: record.destinationLabel })} variant="secondary" onPress={() => void prepare()} disabled={busy} />
      )}
      {error ? <WarningBox>{error}</WarningBox> : null}
    </View>
  );
}

/**
 * Why the mint or delivery cannot be sent from here, spoken with short
 * addresses, and — while the receiving network is not the active one — a
 * button that makes it the active test network (pass p23-cctp: the panel
 * used to say "switch … and come back to this screen", which a transfer to
 * Base Sepolia could not follow). The switch goes through the same
 * preference as Settings → Developer → Test network; this screen stays
 * mounted (the navigator is keyed on the account, App.tsx), so the panel
 * then shows the mint button itself.
 */
function BlockerWithSwitch({
  text,
  activeCaip2,
  record,
  onSwitchNetwork,
}: {
  text: string;
  activeCaip2: string;
  record: BridgeTransferRecord;
  onSwitchNetwork: (target: NonNullable<ReturnType<typeof bridgeSwitchTarget>>) => void;
}) {
  const theme = useTheme();
  useI18n();
  const target = bridgeSwitchTarget(activeCaip2, record);
  return (
    <View style={screenContentStyle(confirmContent)}>
      <Text accessibilityLabel={withShortAddresses(text)} style={[styles.hint, { color: theme.textMuted }]}>{text}</Text>
      {target ? (
        <Button
          title={bridgeSwitchButtonTitle(record.destinationLabel)}
          variant="secondary"
          accessibilityHint={t('bridge.switch.hint', { destination: record.destinationLabel })}

          onPress={() => onSwitchNetwork(target)}
        />
      ) : null}
    </View>
  );
}

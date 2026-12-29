import React, { useEffect } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, StyleSheet, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { formatAssetId } from '@shiba-wallet/core';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, WatchOnlyNotice, screenStyle, switchColors, useFieldLabels } from '../components';
import { t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import { ShareActions } from '../components/RecoveryViews';
import { QrScanner } from '../components/QrScanner';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { RiskWarnings } from '../components/RiskWarnings';
import { SpendingPolicyNotice } from '../components/SpendingPolicyViews';
import { PendingTransactionsSection } from '../components/PendingTransactions';
import { PaymentRequestNotice } from '../components/PaymentRequestViews';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../components/TransactionNoteField';
import { ColdSignCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { useTheme, type Theme } from '../theme';
import { DetailRow, type DetailRowLook } from '../ui/DetailRow';
import { ConsentSwitchRow, type ConsentSwitchRowLook } from '../ui/ConsentSwitchRow';
import { layout, space, typeScale } from '../theme-tokens';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { formatUnits } from '../wallet/balances';
import { EVM_CHAIN_ID, maxAdjustmentSentence, minimumFeeRehearsalFeeLine, minimumFeeRehearsalOf } from '../wallet/send';
import { extractScannedAddress } from '../wallet/scan';
import { cancelRiskLine, feeLine, shortHash } from '../wallet/pending-transactions';
import { coldUserOpDetails, serializeColdUserOpRequest } from '@shiba-wallet/chains-evm';
import { coldAaExpiryLine, coldAaVerifiedLine } from '../wallet/cold-aa';
import {
  COLD_SIGN_INTRO,
  COLD_SIGN_PASTE_LABEL,
  coldSignAccountRefusal,
  coldSignTxFromQuote,
  coldSignVerifiedLine,
  serializeColdSignRequest,
} from '../wallet/cold-signing';
import { COLD_AA_QR_KIND, ColdAaAccountCard, ColdAaConfirm, ColdSignPayloadQr, ColdSignScanButton } from './ColdSignViews';
import { isReplacement } from './coldSign/cold-sign-flow';
import { bindColdSignActions, useColdSignFlow } from './coldSign/useColdSignFlow';
import { T } from '../i18n/T';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';
import { TextField, type TextFieldLook } from '../ui/TextField';

type Props = NativeStackScreenProps<RootStackParamList, 'ColdSign'>;

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

function Row({ label, value, monoValue = false, theme }: { label: string; value: string; monoValue?: boolean; theme: Theme }) {
  return <DetailRow look={ROW_LOOK} theme={theme} label={label} value={value} mono={monoValue} />;
}

/**
 * Cold signing, the QR half (feature 11, phase 22 item 3). For a WATCH-ONLY
 * account only: the send is prepared exactly as on the Send screen (the same
 * validateRecipient, prepareEvmSend / prepareErc20Send quote through the
 * same endpoint and failover rule, the same balance-change preview, risk
 * card, pre-flight gate and spending-limit gate), and then, instead of
 * signing, the unsigned transaction is shown as QR codes for an off-line
 * signer. Its signature is scanned (or pasted) back and checked against the
 * request STORED here (wallet/cold-signing.ts verifyColdSignSignature); only
 * then is it broadcast, through send.ts sendEvmWithSignature, which notifies
 * the same listeners as every regular send (the pending registry, so
 * Activity's card shows it; the spending recorder). With `replace` the
 * same flow speeds up or cancels the watched address's pending transaction
 * (prepareEvmReplacement / checkReplacementBeforeApproval /
 * sendEvmReplacementWithSignature).
 *
 * The flow's state and its effects are in coldSign/useColdSignFlow.ts, its
 * steps in coldSign/cold-sign-flow.ts; this file is the layout.
 *
 * This screen never signs: it never calls signWith, never asks for the
 * device check and never reads the recovery phrase, an imported key or any
 * secure storage. Every other account is refused (coldSignAccountRefusal).
 */
export function ColdSignScreen({ route, navigation }: Props) {
  const theme = useTheme();
  // The off-line smart-account texts (cold-aa.ts) through the string table
  // (phase 23 item 8); the rest of this screen is not migrated yet.
  useI18n();
  const field = useFieldLabels();
  const { accounts, activeAccount } = useWallet();
  const { evmChain } = usePrefs();
  const refusal = coldSignAccountRefusal(activeAccount);
  const account = accounts.find((a) => a.chainId === EVM_CHAIN_ID) ?? null;
  const from = account?.address ?? null;
  const symbol = evmChain.displaySymbol;
  const replace = route.params?.replace ?? null;

  // Phase 27 item 2: the smart-account Show and Submit taps run under the
  // pre-prompt guard, so a second tap starts nothing and both buttons stay
  // disabled until the handler returns. Not the shared busy line: no device
  // prompt follows these checks (Show builds the request for the off-line
  // signer; Submit hands a signed operation to the bundler), so its "before
  // asking you to approve" would be untrue. Since phase 28 item 1 each place
  // shows its own true line instead (ColdSignCheckNote, coldSignCheckText).
  const prePrompt = usePrePromptGuard();
  // A payment link opened while this watch-only account was active (pass
  // p22b, deep-links.ts 'cold-sign'): its values only pre-fill the editable
  // fields, and its lines (DEEP_LINK_PAY_LINE first) show in the "Payment
  // request" box, as on the Send screen.
  const requestPrefill = route.params?.request ?? null;
  // The screen's title, set before the flow's own effects (its mount mark and
  // its reads) run.
  useEffect(() => {
    navigation.setOptions({ title: t('home.link.coldSign') });
  }, [navigation]);
  // The flow's state and its effects (coldSign/useColdSignFlow.ts).
  const flow = useColdSignFlow({
    from,
    refusal,
    evmChain,
    symbol,
    replacing: replace,
    initialTokenId: route.params?.tokenId ?? null,
    requestPrefill,
  });
  const {
    phase,
    setPhase,
    tokens,
    tokenId,
    setTokenId,
    token,
    recipient,
    setRecipient,
    amountText,
    setAmountText,
    maxBusy,
    scannerOpen,
    setScannerOpen,
    error,
    setError,
    quote,
    quotedUrl,
    overrideSimulation,
    setOverrideSimulation,
    request,
    verified,
    setVerified,
    signatureText,
    setSignatureText,
    signatureError,
    setSignatureError,
    result,
    aaConfig,
    smartAccount,
    onSmartAccountSwitch,
    aaRefusal,
    aaOffered,
    aaActive,
    aaAccountView,
    aaQuote,
    aaRequest,
    aaSignature,
    setAaSignature,
    aaResult,
  } = flow;

  if (refusal || !from) {
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <WarningBox>{refusal ?? 'This account has no Ethereum address.'}</WarningBox>
      </Screen>
    );
  }

  const recipientField = field('cold-recipient', 'Recipient address');
  const amountField = field('cold-amount', t('paymentRequest.amountField', { symbol: token ? token.symbol : symbol }));
  const signatureField = field('cold-signature', COLD_SIGN_PASTE_LABEL);
  const fmt = (wei: bigint) => formatUnits(wei, 18, 18);

  // The handlers of this render: each runs a step of coldSign/cold-sign-flow.ts
  // with the real effects (coldSign/useColdSignFlow.ts). Alerts are shown here.
  const { onReview, onMax, onShow, onSignatureText, onBroadcast, onShowBack, onAaReview, onAaShow, onAaSignatureText, onAaSubmit, aaBackToForm } =
    bindColdSignActions(flow, { from, evmChain, symbol, present: (title, detail) => Alert.alert(title, detail) });
  const onAaShowTap = () => void prePrompt.guard.run(() => onAaShow());
  const onAaSubmitTap = () => void prePrompt.guard.run(() => onAaSubmit());

  // ---------------------------------------------------------------- success
  if (phase === 'success' && result) {
    return (
      <Screen key="cold-success" style={screenStyle(theme)} layout={CONTENT} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.success }]}><T>Sent ✓</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The signed transaction was accepted by the network endpoint.</T>
        </Text>
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Transaction id</T></Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>{result.txid}</Text>
        </View>
        {result.explorerUrl ? (
          <Button title="View on block explorer" variant="secondary" onPress={() => void Linking.openURL(result.explorerUrl!)} />
        ) : null}
        <TransactionNoteField network={evmChain.caip2} txid={result.txid} userOpHash={null} />
        <PendingTransactionsSection from={from} onlyHash={result.txid} />
        <Button title="Done" onPress={() => dismissKeyboardThenClose(() => navigation.popToTop())} />
      </Screen>
    );
  }

  // ------------------------------------------- success (smart account)
  // As the Send screen's smart-account success view: the userOpHash, the
  // receipt wait, the bundle transaction and the note field.
  if (phase === 'aa-success' && aaResult) {
    return (
      <Screen key="cold-aa-success" style={screenStyle(theme)} layout={CONTENT} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.success }]}><T>Sent to bundler ✓</T></Text>
        <Text style={[styles.label, { color: theme.textMuted }]}><T>UserOperation hash</T></Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>{aaResult.userOpHash}</Text>
        </View>
        {aaResult.receiptState === 'pending' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Bundling… waiting for the UserOperation receipt.</T></Text>
          </View>
        ) : null}
        {aaResult.receiptState === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>No receipt yet. The operation may still be included — keep the UserOperation hash above to look it up later.</T>
          </Text>
        ) : null}
        {aaResult.receiptState === 'found' ? (
          <>
            {aaResult.success === false ? (
              <WarningBox>
                The bundler reports the operation was included but reverted on-chain. The gas was still charged to the smart account.
              </WarningBox>
            ) : (
              <Text style={[styles.body, { color: theme.success }]}>{aaResult.success === true ? t('send.aa.included.succeeded') : t('send.aa.included')}</Text>
            )}
            {aaResult.txHash ? (
              <>
                <Text style={[styles.label, { color: theme.textMuted }]}><T>Transaction</T></Text>
                <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <Text selectable style={[styles.monoText, { color: theme.text }]}>{aaResult.txHash}</Text>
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
                <T>The bundler&apos;s receipt did not include a recognizable transaction hash; look the UserOperation hash up in
                an ERC-4337 explorer you trust.</T>
              </Text>
            )}
          </>
        ) : null}
        <TransactionNoteField network={evmChain.caip2} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} />
        <Button title="Done" onPress={() => dismissKeyboardThenClose(() => navigation.popToTop())} />
      </Screen>
    );
  }

  // ------------------------------------ show / signature (smart account)
  if ((phase === 'aa-show' || phase === 'aa-sending') && aaRequest && aaQuote) {
    const payload = serializeColdUserOpRequest(aaRequest);
    const details = coldUserOpDetails(aaRequest);
    return (
      <Screen key="cold-aa-show" style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>For the off-line signer</T></Text>
        <Text style={[styles.body, { color: theme.text }]}>{aaRequest.summary}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldAa.qrContents')}</Text>
        <WarningBox>{t('coldAa.checkOnSigner')}</WarningBox>
        <ColdSignPayloadQr payload={payload} caption={t('coldAa.requestCaption')} kind={COLD_AA_QR_KIND} />
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldAa.formatNote')}</Text>
        <ShareActions text={payload} shareTitle={tx('Smart-account signing request')} />
        <Row label={tx('Worst-case network fee in the signed operation')} value={`${fmt(details.worstCaseFee)} ${symbol}`} theme={theme} />
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldAa.feesFixed')}</Text>
        <Text style={[styles.body, { color: theme.text }]}>{coldAaExpiryLine(aaRequest)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('coldSign.aa.requestLine', { id: aaRequest.requestId, hash: aaRequest.userOpHash, digest: aaRequest.signingDigest })}
        </Text>

        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>The signature</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldAa.scanNote')}</Text>
        <ColdSignScanButton
          title={t('coldSign.scanSignature')}
          rationale={t('coldAa.scanRationale')}
          onComplete={onAaSignatureText}
          onError={(message) => {
            setAaSignature(null);
            setSignatureError(message);
          }}
        />
        <TextField
          look={MULTILINE_FIELD_LOOK}
          theme={theme}
          field={signatureField}
          value={signatureText}
          onChangeText={(t) => {
            setSignatureText(t);
            setSignatureError(null);
          }}
          placeholder={tx('Paste the signature JSON')}
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
        >
          {signatureField.text}
        </TextField>
        <Button
          title={t('coldSign.checkPasted')}
          variant="secondary"
          disabled={signatureText.trim() === ''}
          onPress={() => onAaSignatureText(signatureText)}
        />
        {signatureError ? (
          <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.danger }]}>{signatureError}</Text>
        ) : null}
        {aaSignature ? (
          <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.success }]}>{coldAaVerifiedLine(aaRequest.owner)}</Text>
        ) : null}
        {error ? (
          <View style={styles.stack}>
            <Text style={[styles.body, { color: theme.danger }]}>{error.title}</Text>
            <Text style={[styles.body, { color: theme.text }]}>{error.detail}</Text>
          </View>
        ) : null}
        {phase === 'aa-sending' ? (
          <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Submitting the signed operation to the bundler')} />
        ) : (
          <>
            <Button title={t('coldAa.submit')} disabled={!aaSignature || prePrompt.stage !== 'idle'} onPress={onAaSubmitTap} />
            {/* The quote was used for this request: going back means a new review. */}
            <Button title="Back" variant="secondary" onPress={aaBackToForm} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
        {/* Phase 28 item 1: what runs while Submit holds the guard (no device prompt follows on this screen). */}
        <ColdSignCheckNote stage={prePrompt.stage} kind="submit" />
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldAa.reviewAgain')}</Text>
      </Screen>
    );
  }

  // ------------------------------------------------- review (smart account)
  if ((phase === 'aa-review' || phase === 'aa-preparing') && aaQuote) {
    return (
      <Screen key="cold-aa-review" style={screenStyle(theme)} layout={CONTENT}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>Review</T></Text>
        <ColdAaConfirm
          quote={aaQuote}
          owner={from}
          url={quotedUrl}
          symbol={symbol}
          networkLabel={`${evmChain.label} (chain id ${evmChain.chainIdDecimal})`}
          bundlerUrl={aaConfig?.bundlerUrl ?? null}
        />
        {error ? (
          <View style={styles.stack}>
            <Text style={[styles.body, { color: theme.danger }]}>{error.title}</Text>
            <Text style={[styles.body, { color: theme.text }]}>{error.detail}</Text>
          </View>
        ) : null}
        {phase === 'aa-preparing' ? (
          <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Preparing the request for the off-line signer')} />
        ) : (
          <>
            <Button title={t('coldSign.show')} onPress={onAaShowTap} disabled={prePrompt.stage !== 'idle'} />
            <Button title="Back" variant="secondary" onPress={aaBackToForm} disabled={prePrompt.stage !== 'idle'} />
          </>
        )}
        {/* Phase 28 item 1: what runs while Show holds the guard (no device prompt follows on this screen). */}
        <ColdSignCheckNote stage={prePrompt.stage} kind="show" />
      </Screen>
    );
  }

  // ------------------------------------------------------- show / signature
  if ((phase === 'show' || phase === 'sending') && request && quote) {
    const payload = serializeColdSignRequest(request);
    return (
      <Screen key="cold-show" style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled">
        <WatchOnlyNotice />
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>For the off-line signer</T></Text>
        <Text style={[styles.body, { color: theme.text }]}>{request.summary}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldSign.qrContents')}</Text>
        <WarningBox>{t('coldSign.checkOnSigner')}</WarningBox>
        <ColdSignPayloadQr payload={payload} caption="Unsigned transaction for the off-line signer" />
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldSign.format')}</Text>
        <ShareActions text={payload} shareTitle="Unsigned transaction" />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('coldSign.requestLine', { id: request.requestId, hash: request.signingHash })}
        </Text>

        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>The signature</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldSign.scanNote')}</Text>
        <ColdSignScanButton
          title={t('coldSign.scanSignature')}
          rationale={t('coldAa.scanRationale')}
          onComplete={onSignatureText}
          onError={(message) => {
            setVerified(null);
            setSignatureError(message);
          }}
        />
        <TextField
          look={MULTILINE_FIELD_LOOK}
          theme={theme}
          field={signatureField}
          value={signatureText}
          onChangeText={(t) => {
            setSignatureText(t);
            setSignatureError(null);
          }}
          placeholder={tx('Paste the signature JSON')}
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
        >
          {signatureField.text}
        </TextField>
        <Button
          title={t('coldSign.checkPasted')}
          variant="secondary"
          disabled={signatureText.trim() === ''}
          onPress={() => onSignatureText(signatureText)}
        />
        {signatureError ? (
          <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.danger }]}>{signatureError}</Text>
        ) : null}
        {verified ? (
          <>
            <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.success }]}>{coldSignVerifiedLine(request.from)}</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldSign.txIdOnce', { hash: verified.signed.txHash })}</Text>
          </>
        ) : null}
        {error ? (
          <View style={styles.stack}>
            <Text style={[styles.body, { color: theme.danger }]}>{error.title}</Text>
            <Text style={[styles.body, { color: theme.text }]}>{error.detail}</Text>
          </View>
        ) : null}
        {phase === 'sending' ? (
          <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Broadcasting the signed transaction')} />
        ) : (
          <>
            <Button title={t('coldSign.broadcast')} disabled={!verified} onPress={() => void onBroadcast()} />
            <Button title="Back" variant="secondary" onPress={onShowBack} />
          </>
        )}
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldSign.keptWhileOpen')}</Text>
      </Screen>
    );
  }

  // ----------------------------------------------------------------- review
  if (phase === 'review' && quote) {
    const replacement = isReplacement(quote) ? quote : null;
    const cancel = replacement?.replacement.recordedAction === 'cancel';
    const unsignedTx = coldSignTxFromQuote(quote);
    const simulationFailed = !quote.simulation.ok || (quote.kind === 'erc20' && quote.returnedFalse);
    return (
      <Screen key="cold-review" style={screenStyle(theme)} layout={CONTENT}>
        <WatchOnlyNotice />
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
          {replacement ? (cancel ? tx('Cancel the transaction') : tx('Speed up')) : tx('Review')}
        </Text>
        {replacement ? (
          <>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{cancel ? t('pending.replace.cancelExplainer') : t('pending.replace.speedUpExplainer')}</Text>
            <Text style={[styles.body, { color: theme.text }]}>
              {t('pending.replace.replaces', { hash: shortHash(replacement.replacement.replaces), nonce: replacement.nonce.toString() })}{' '}
              {t('coldSign.newFees', {
                fees: feeLine(replacement.maxFeePerGas, replacement.maxPriorityFeePerGas),
                was: feeLine(replacement.replacement.pooled.maxFeePerGas, replacement.replacement.pooled.maxPriorityFeePerGas),
              })}
            </Text>
          </>
        ) : null}
        <Row label={tx('Network')} value={t('multisig.cosign.network', { network: evmChain.label, chainId: quote.chainId.toString() })} theme={theme} />
        <Row label={tx('From (watched address)')} value={from} monoValue theme={theme} />
        {quote.kind === 'erc20' ? (
          <>
            <Row label={tx('To')} value={quote.to} monoValue theme={theme} />
            <Row label={tx('Amount')} value={`${formatUnits(quote.amount, quote.decimals, quote.decimals)} ${quote.symbol}`} theme={theme} />
            <Row label={tx('Token contract')} value={quote.contract} monoValue theme={theme} />
          </>
        ) : (
          <>
            <Row label={tx('To')} value={quote.to} monoValue theme={theme} />
            <Row label={tx('Amount')} value={`${fmt(quote.amount)} ${symbol}`} theme={theme} />
          </>
        )}
        {quote.kind === 'evm' && quote.maxAdjustment ? (
          <WarningBox>{maxAdjustmentSentence(quote, (v) => `${fmt(v)} ${symbol}`)}</WarningBox>
        ) : null}
        <Row label={tx('Nonce')} value={quote.nonce.toString()} theme={theme} />
        <Row label={tx('Network fee (worst case)')} value={`${fmt(quote.fee)} ${symbol}`} theme={theme} />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('coldSign.worstCase', {
            gwei: formatUnits(quote.maxFeePerGas, 9, 9),
            gas: quote.gasLimit.toString(),
            l1: quote.opStack ? t('coldSign.l1') : '',
          })}
        </Text>
        {quote.kind === 'evm' && minimumFeeRehearsalOf(quote) ? (
          <>
            <WarningBox>{t('send.minimumFeeRehearsal.warning')}</WarningBox>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{minimumFeeRehearsalFeeLine(quote)}</Text>
          </>
        ) : null}
        <BalanceChangePreview url={quotedUrl} request={{ from, to: unsignedTx.to!, value: unsignedTx.value, ...(unsignedTx.data ? { data: unsignedTx.data } : {}) }} />
        {cancel ? (
          <Text style={[styles.body, { color: theme.text }]}>{cancelRiskLine(from)}</Text>
        ) : (
          <RiskWarnings
            url={quotedUrl}
            wallet={from}
            to={unsignedTx.to!}
            {...(quote.kind === 'erc20' ? { counterparty: quote.to } : {})}
            {...(unsignedTx.data ? { data: unsignedTx.data } : {})}
            transfersSubmittedByOthers={false}
          />
        )}
        {replacement ? null : <SpendingPolicyNotice owner={from} quote={quote} from={from} />}
        {!simulationFailed ? (
          <Text style={[styles.body, { color: theme.success }]}><T>Pre-flight simulation passed (eth_call).</T></Text>
        ) : (
          <View style={styles.stack}>
            <WarningBox>
              {quote.simulation.ok
                ? 'The token contract reports the transfer would not go through: it returned false instead of reverting.'
                : t('wc.tx.simFailed', { reason: quote.simulation.reason })}
            </WarningBox>
            <ConsentSwitchRow
              look={CONSENT_LOOK}
              theme={theme}
              value={overrideSimulation}
              onValueChange={setOverrideSimulation}
              accessibilityLabel={tx('Prepare it anyway, although the pre-flight simulation failed')}
              textKey="coldSign.anyway"
              textSpoken={{ importantForAccessibility: 'no' }}
            />
          </View>
        )}
        {error ? (
          <View style={styles.stack}>
            <Text style={[styles.body, { color: theme.danger }]}>{error.title}</Text>
            <Text style={[styles.body, { color: theme.text }]}>{error.detail}</Text>
          </View>
        ) : null}
        <Button title={t('coldSign.show')} disabled={simulationFailed && !overrideSimulation} onPress={() => void onShow()} />
        <Button
          title="Back"
          variant="secondary"
          onPress={() => (replacement ? navigation.goBack() : setPhase('form'))}
        />
      </Screen>
    );
  }

  // ------------------------------------------------------------------ form
  if (phase === 'quoting') {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Preparing the quote')} />
      </View>
    );
  }
  return (
    <Screen key="cold-form" style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled">
      <WatchOnlyNotice />
      <Text style={[styles.body, { color: theme.text }]}>{COLD_SIGN_INTRO}</Text>
      {requestPrefill && !replace ? <PaymentRequestNotice lines={requestPrefill.lines} /> : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {t('coldSign.fromLine', { network: evmChain.label, name: activeAccount?.name ?? '', address: from })}
      </Text>
      {replace ? null : (
        <>
          {aaOffered ? (
            <>
              <View style={styles.overrideRow}>
                <Switch {...switchColors(theme)}
                  accessibilityLabel={t('coldAa.switch')}
                  accessibilityHint={t('coldAa.switch.hint')}
                  value={smartAccount}
                  onValueChange={onSmartAccountSwitch}
                />
                <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.body, { color: theme.text, flex: 1 }]}>{t('coldAa.switch')}</Text>
              </View>
              {aaActive ? (
                <ColdAaAccountCard
                  account={aaAccountView?.account ?? null}
                  error={aaAccountView?.error ?? null}
                  symbol={symbol}
                  paymasterConfigured={aaConfig?.paymasterUrl != null}
                />
              ) : null}
            </>
          ) : aaConfig?.bundlerUrl && aaRefusal ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('coldSign.smartRefusal', { reason: aaRefusal })}</Text>
          ) : null}
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>What to send</Text>
          {/* Choice chips (pass p22a finding 2): the chosen asset is drawn
              like every other chip row in the app (Settings → Developer's
              network chips): a leading "✓" and the primary fill, with
              accessibilityState selected for screen readers (Button drops
              the "✓" from the spoken label). */}
          <View style={styles.row}>
            <Button
              title={assetChipTitle(symbol, tokenId === null)}
              variant={tokenId === null ? 'primary' : 'secondary'}
              selected={tokenId === null}
              onPress={() => setTokenId(null)}
            />
            {tokens.map((t) => {
              const id = formatAssetId(t.assetId);
              return (
                <Button
                  key={id}
                  title={assetChipTitle(t.symbol, tokenId === id)}
                  variant={tokenId === id ? 'primary' : 'secondary'}
                  selected={tokenId === id}
                  onPress={() => setTokenId(id)}
                />
              );
            })}
          </View>
          {token ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {t('coldSign.sendingToken', { symbol: token.symbol, contract: token.assetId.reference, fee: symbol })}
            </Text>
          ) : null}
          <TextField
            look={PLAIN_FIELD_LOOK}
            theme={theme}
            field={recipientField}
            value={recipient}
            onChangeText={(t) => {
              setRecipient(t);
              setError(null);
            }}
            placeholder="0x…"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          >
            {recipientField.text}
          </TextField>
          <Button title="Scan an address" variant="secondary" onPress={() => setScannerOpen(true)} />
          <QrScanner
            visible={scannerOpen}
            rationale={tx('The camera reads the recipient\'s address from a QR code.')}
            onScanned={(data) => {
              setScannerOpen(false);
              setRecipient(extractScannedAddress(EVM_CHAIN_ID, data));
            }}
            onClose={() => setScannerOpen(false)}
          />
          <TextField
            look={PLAIN_FIELD_LOOK}
            theme={theme}
            field={amountField}
            value={amountText}
            onChangeText={(t) => {
              setAmountText(t);
              setError(null);
            }}
            placeholder="0.0"
            placeholderTextColor={theme.textMuted}
            keyboardType="decimal-pad"
          >
            {amountField.text}
          </TextField>
          <Button
            title={maxBusy ? '…' : 'Max'}
            variant="secondary"
            onPress={() => void onMax()}
            disabled={maxBusy}
          />
        </>
      )}
      {error ? (
        <View style={styles.stack}>
          <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.danger }]}>{error.title}</Text>
          <Text style={[styles.body, { color: theme.text }]}>{error.detail}</Text>
        </View>
      ) : null}
      {replace ? (
        <Button title="Back" variant="secondary" onPress={() => navigation.goBack()} />
      ) : (
        <Button title="Review" onPress={() => void (aaActive ? onAaReview() : onReview())} />
      )}
    </Screen>
  );

}

/** A choice chip's visible title: "✓ " before the chosen one (as Settings' network chips). */
function assetChipTitle(label: string, chosen: boolean): string {
  return chosen ? `✓ ${label}` : label;
}

const CONTENT: ScreenLayout = { padding: space.lg, gap: space.md, paddingBottom: layout.bottomInset };

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  stack: {
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  rowBlock: {
    gap: 2,
  },
  overrideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heading: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: typeScale.title3.fontWeight,
  },
  body: {
    fontSize: typeScale.body.fontSize,
    lineHeight: 21,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  label: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: '600',
  },
  box: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  monoText: {
    fontFamily: mono,
    fontSize: typeScale.footnote.fontSize,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: typeScale.body.fontSize,
  },
  multiline: {
    minHeight: 96,
    textAlignVertical: 'top',
  },
});

/**
 * The looks of this file's text fields (src/ui/TextField.tsx): the label and
 * input styles of the stylesheet above, the input filled with the card
 * colour, on one line or on several.
 */
const MULTILINE_FIELD_LOOK: TextFieldLook = { label: styles.label, input: [styles.input, styles.multiline], fill: 'card' };
const PLAIN_FIELD_LOOK: TextFieldLook = { label: styles.label, input: styles.input, fill: 'card' };

/**
 * The look of Row: a block with no divider, the label at the footnote
 * step and weight 600, the value in this stylesheet's body or monospaced
 * text. Those entries are the screen's own text styles, so the look is
 * made of them.
 */
const ROW_LOOK: DetailRowLook = {
  row: styles.rowBlock,
  divided: false,
  label: styles.label,
  value: styles.body,
  monoValue: styles.monoText,
  sub: null,
};

/**
 * The look of the consent row under a failed simulation: the switch and the
 * sentence 10 points apart, the sentence in this stylesheet's body text,
 * taking the rest of the row.
 */
const CONSENT_LOOK: ConsentSwitchRowLook = { row: styles.overrideRow, text: [styles.body, { flex: 1 }] };

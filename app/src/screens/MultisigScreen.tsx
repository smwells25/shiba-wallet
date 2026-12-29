import React, { useEffect, useMemo } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { spokenShortAddress } from '../a11y';
import { Button, TestNetworksOnlyCard, WarningBox, screenStyle, useFieldLabels } from '../components';
import {
  InfoRow,
  PasteOrScan,
  PayloadQr,
  RecoveryNetworkBadge,
  ShareActions,
  recoveryLayout as styles,
  recoveryContent,
  recoveryCard,
  recoveryCardFieldLook,
  recoveryFieldLook,
} from '../components/RecoveryViews';
import { useTheme } from '../theme';
import { T } from '../i18n/T';
import { t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import { readinessGate } from '../config/readiness';
import { multisigNetworkVerified } from '../config/evm-chain';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { formatBalanceDisplay, formatUnits } from '../wallet/balances';
import { EVM_CHAIN_ID } from '../wallet/send';
import { removalPendingSentence } from '../wallet/pending-transactions';
import {
  MAX_MULTISIG_COSIGNERS,
  chooseMultisigIndex,
  describeMultisigCall,
  encodeMultisigRequestPayload,
  exportMultisigAccount,
  multisigAddressFor,
  multisigDisplayName,
  multisigConfigOf,
  multisigExportFileName,
  multisigExposureLine,
  multisigFundsLine,
  multisigNotReadyHint,
  multisigOperationCalls,
  multisigPreviewNote,
  multisigRequestShareText,
  multisigRiskTarget,
  multisigShapeLabel,
  multisigSubmitApprovalsLine,
  multisigWeightProgress,
  removeMultisigMessage,
  type OwnAccount,
} from '../wallet/multisig';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { GasStandInNote, PrePromptCheckNote } from '../components/PrePromptCheckNote';
import { RiskWarnings } from '../components/RiskWarnings';
import {
  MultisigCallsView,
  MultisigCosignedHistory,
  MultisigFileExportButton,
  MultisigHonesty,
  MultisigPayloadQr,
  MultisigRefusedFeatures,
  MultisigScanButton,
  MultisigWeightBar,
} from './MultisigViews';
import { MULTISIG_NATIVE as NATIVE, MULTISIG_PHASE_AFTER as AFTER, startDiscardsAnOperation, type MultisigPhase } from './multisig/multisig-flow';
import { bindMultisigActions, useMultisigFlow } from './multisig/useMultisigFlow';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import { cardStyle } from '../ui/card-style';
import { TextField } from '../ui/TextField';

/**
 * Multi-signature accounts (feature 24, phase 17 item 1; docs/MULTISIG.md
 * section 11). Everything a multisig needs lives on this one screen, so it
 * works without the account switcher: create (deploy fresh, never convert),
 * add one from another phone's record, receive (the address and its QR
 * code), build an operation as a signing request for the co-signers (QR,
 * file, copy), collect their approvals (scan, file, paste) with a weight
 * bar, submit through the ordinary smart-account confirm with this
 * wallet's account as the submitter, and the mirror: approve someone else's
 * request as a co-signer. The honesty lines (../wallet/multisig.ts) are on
 * every phase. Test networks only (readiness row 'multisig').
 *
 * The flow (the phases, the transitions and each step that has an effect)
 * lives in ./multisig/multisig-flow.ts; ./multisig/useMultisigFlow.ts binds
 * it to React state and supplies the real effects; this file lays the views
 * out.
 *
 * Keys: none is read until the final step of a submit or a co-signer
 * approval, and then only inside signWith, after the device check
 * (submitMultisigWithGate / cosignWithGate).
 */
export function MultisigScreen() {
  const theme = useTheme();
  // Localisation (phase 23 item 8, third pass): re-render on a language change.
  useI18n();
  const fieldLabel = useFieldLabels();
  const navigation = useNavigation();
  const { accounts, activeAccount, accountList, signWith } = useWallet();
  const { evmChain } = usePrefs();
  const chain = evmChain.caip2;
  // Create is offered only where the Kernel v3.3 contracts and the weighted
  // signer module are known to exist: a built-in network (kernelV33Verified)
  // or one where checkMultisigNetwork passed this session (recorded by the
  // flow, whose counter re-renders the screen after a check is recorded).
  const networkVerified = multisigNetworkVerified(evmChain);
  const nativeSymbol = evmChain.displaySymbol;
  const evm = accounts.find((a) => a.chainId === EVM_CHAIN_ID) ?? null;
  const activeAddress = evm?.address ?? null;
  // A multisig as the active account (listed in the switcher since phase 18
  // item 3) is never this wallet's signer: its address is the multisig's own.
  const phraseSigner =
    activeAccount && !activeAccount.imported && !activeAccount.watchOnly && !activeAccount.multisig ? activeAddress : null;
  const readiness = readinessGate('multisig', chain);

  const ownAccounts = useMemo<OwnAccount[]>(
    () =>
      accountList
        .filter((a) => a.evmAddress)
        .map((a) => ({ name: a.name, address: a.evmAddress!, kind: a.imported ? ('imported' as const) : ('phrase' as const) })),
    [accountList],
  );

  // The title is set before the flow's effects run (it is the first effect of the screen).
  useEffect(() => {
    navigation.setOptions({ title: t('readiness.multisig.title') });
  }, [navigation]);

  const flow = useMultisigFlow({ chain, nativeSymbol, phraseSigner, ownAccounts, signWith });
  const {
    phase,
    prePrompt,
    records,
    cosigned,
    funds,
    nodeUrl,
    setupError,
    tokens,
    error,
    busy,
    localWeight,
    setLocalWeight,
    cosigners,
    setCosigners,
    threshold,
    setThreshold,
    nameInput,
    setNameInput,
    reviewed,
    chainNote,
    recipient,
    setRecipient,
    amount,
    setAmount,
    asset,
    setAsset,
    op,
    approvalInput,
    setApprovalInput,
    submission,
    progress,
    importInput,
    setImportInput,
    importParsed,
    cosignInput,
    setCosignInput,
    cosignReview,
    cosignPayload,
    selected,
    node,
  } = flow;
  const {
    openDetail,
    onReviewCreate,
    onCheckNetwork,
    onCreate,
    startOperation,
    continueOperation,
    onBuildRequest,
    onAddApproval,
    onPickApprovalFile,
    onQuote,
    onSubmitTap,
    confirmBack,
    backToMultisig,
    onReviewImport,
    reviewImport,
    onImport,
    onReviewCosign,
    reviewCosign,
    onCosign,
    cosignDone,
    pickInto,
    scanError,
    removeSelected,
    goTo,
  } = bindMultisigActions(flow, { present: (title, detail) => Alert.alert(title, detail) });

  const symbolFor = (assetKey: string) => (assetKey === NATIVE ? nativeSymbol : tokens.find((t) => t.assetId === assetKey)?.symbol ?? '');
  const readinessCard = readiness ? (
    <TestNetworksOnlyCard feature={readiness.feature} hint={readiness.hint} style={cardStyle(recoveryCard)} titleStyle={styles.ok} bodyStyle={styles.hint} hintStyle={styles.hint} />
  ) : null;
  const badge = <RecoveryNetworkBadge label={evmChain.label} testnet={evmChain.testnet} />;
  // Rendered by each phase ABOVE its actions (never below Back, where it was
  // off-screen; finding 6 of the 2026-10-10 emulator pass).
  const errorBox = error ? <WarningBox>{error}</WarningBox> : null;
  const formatNative = (wei: bigint) => `${formatBalanceDisplay(wei, 18)} ${nativeSymbol}`;

  const back = (to: MultisigPhase) => <Button title="Back" variant="secondary" onPress={() => goTo(to)} />;

  // Each phase places {errorBox} itself, directly above its actions.
  const shell = (
    children: React.ReactNode,
    config: ReturnType<typeof multisigConfigOf> | null = null,
    localSigner: string | null = null,
  ) => (
    <Screen style={screenStyle(theme)} layout={recoveryContent} keyboardShouldPersistTaps="handled">
      {badge}
      {readinessCard}
      {setupError ? <WarningBox>{setupError}</WarningBox> : null}
      {children}
      <MultisigHonesty config={config} localSigner={localSigner} />
    </Screen>
  );

  // ---------------------------------------------------------------------
  // Phases
  // ---------------------------------------------------------------------
  if (phase === 'create') {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>New multi-signature account</T></Text>
        <Text style={[styles.hint, { color: theme.text }]}>{t('multisig.freshDeploy')}</Text>
        {phraseSigner ? (
          <InfoRow
            label={tx('This wallet’s signer (the active account)')}
            value={phraseSigner}
            spokenValue={spokenShortAddress(phraseSigner)}
            sub={activeAccount?.name ?? null}
            monoValue
          />
        ) : (
          <WarningBox>{t('multisig.phraseSignerOnly')}</WarningBox>
        )}
        <TextField
          look={recoveryFieldLook}
          theme={theme}
          field={fieldLabel('local-weight', 'Weight of this wallet’s signer')}
          value={localWeight}
          onChangeText={setLocalWeight}
          keyboardType="number-pad"
        >
          <T>Weight of this wallet’s signer</T>
        </TextField>
        {cosigners.map((c, i) => (
          <Card key={i} layout={recoveryCard} style={{ borderColor: theme.border }}>
            {/* The card's heading names the co-signer; the captions under it say only
                which field (phase 23 item 8): "Co-signer 1. Heading", then "Ethereum
                address", then "0x…. Edit box for Ethereum address", then "Weight".
                Each caption is still the field's labelled-by source. */}
            <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{t('multisig.cosigner.heading', { n: i + 1 })}</Text>
            {/* The Scan button names the co-signer in its spoken label ("Scan QR
                code: Co-signer 2, Ethereum address"; the item-8c follow-up), while
                the visible caption stays "Ethereum address". */}
            <PasteOrScan
              value={c.address}
              onChange={(text) => setCosigners((prev) => prev.map((x, j) => (j === i ? { ...x, address: text.replace(/^ethereum:/i, '').split(/[@?]/)[0]!.trim() } : x)))}
              label="Ethereum address"
              placeholder="0x…"
              rationale={tx('Scan the co-signer’s Ethereum address QR code.')}
              scanLabel={t('multisig.cosigner.scanLabel', { n: i + 1 })}
            />
            <TextField
              look={recoveryFieldLook}
              theme={theme}
              field={fieldLabel(`cosigner-${i}-weight`, 'Weight')}
              value={c.weight}
              onChangeText={(text) => setCosigners((prev) => prev.map((x, j) => (j === i ? { ...x, weight: text } : x)))}
              keyboardType="number-pad"
            >
              {fieldLabel(`cosigner-${i}-weight`, 'Weight').text}
            </TextField>
            {cosigners.length > 1 ? (
              <Button title={t('multisig.cosigner.remove', { n: i + 1 })} variant="secondary" onPress={() => setCosigners((prev) => prev.filter((_, j) => j !== i))} />
            ) : null}
          </Card>
        ))}
        {cosigners.length < MAX_MULTISIG_COSIGNERS ? (
          <Button title="Add a co-signer" variant="secondary" onPress={() => setCosigners((prev) => [...prev, { address: '', weight: '1' }])} />
        ) : null}
        <TextField
          look={recoveryFieldLook}
          theme={theme}
          field={fieldLabel('threshold', 'Threshold: the combined weight every operation needs (at least two signers).')}
          value={threshold}
          onChangeText={setThreshold}
          keyboardType="number-pad"
        >
          <T>Threshold: the combined weight every operation needs (at least two signers).</T>
        </TextField>
        <TextField
          look={recoveryFieldLook}
          theme={theme}
          field={fieldLabel('multisig-name', 'Name (optional)')}
          value={nameInput}
          onChangeText={setNameInput}
          placeholder={tx('For example Family vault')}
          placeholderTextColor={theme.textMuted}
        >
          {fieldLabel('multisig-name', 'Name (optional)').text}
        </TextField>
        {errorBox}
        <Button title="Review" onPress={onReviewCreate} disabled={readiness !== null || !phraseSigner} />
        {back(AFTER.back.create)}
      </>,
    );
  }

  if (phase === 'create-review' && reviewed) {
    let preview: { address: string; index: bigint } | null = null;
    let previewError: string | null = null;
    try {
      const index = chooseMultisigIndex(reviewed.config, chain, records);
      preview = { address: multisigAddressFor(reviewed.config, index), index };
    } catch (e) {
      previewError = e instanceof Error ? e.message : String(e);
    }
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('multisig.review.title', { shape: multisigShapeLabel(reviewed.config) })}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>{t('multisig.freshDeploy')}</Text>
        {preview ? (
          <InfoRow
            label={tx('Account address (not deployed yet)')}
            value={preview.address}
            sub={t('multisig.review.indexNote', { index: preview.index.toString() })}
            monoValue
          />
        ) : null}
        {previewError ? <WarningBox>{previewError}</WarningBox> : null}
        {reviewed.config.signers.map((s) => (
          <InfoRow
            key={s.address}
            label={s.address.toLowerCase() === phraseSigner?.toLowerCase() ? tx('This wallet’s signer') : tx('Co-signer')}
            value={s.address}
            spokenValue={spokenShortAddress(s.address)}
            sub={t('multisig.weightSub', { weight: s.weight })}
            monoValue
          />
        ))}
        <InfoRow label={tx('Threshold')} value={String(reviewed.config.threshold)} />
        {reviewed.warnings.map((w) => (
          <WarningBox key={w}>{w}</WarningBox>
        ))}
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('multisig.deployNote')}</Text>
        {errorBox}
        {busy ? <ActivityIndicator color={theme.accent} /> : <Button title="Create this multisig" onPress={() => void onCreate()} disabled={readiness !== null || !preview || !node} />}
        {back(AFTER.back['create-review'])}
      </>,
      reviewed.config,
      phraseSigner,
    );
  }

  if (phase === 'detail' && selected) {
    const config = multisigConfigOf(selected);
    const exported = exportMultisigAccount(selected);
    const held = funds[selected.address];
    const finished = selected.operations.filter((o) => o.status !== 'collecting');
    const cosignedHere = cosigned.filter((e) => e.chain === selected.chain && e.account.toLowerCase() === selected.address.toLowerCase());
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{multisigDisplayName(selected)}</Text>
        <InfoRow label={tx('Multisig address (receive here)')} value={selected.address} spokenValue={spokenShortAddress(selected.address)} monoValue />
        <PayloadQr
          value={selected.address}
          caption={tx('The multisig account’s address. Anyone can send to it; moving funds out needs the co-signers.')}
          label={t('multisig.detail.qrLabel', { address: spokenShortAddress(selected.address) })}
        />
        <ShareActions text={selected.address} shareTitle="Multisig address" />
        <InfoRow label={tx('Balance')} value={held === undefined ? tx('Loading…') : held.balance === null ? tx('Could not be read') : formatNative(held.balance)} />
        <InfoRow
          label={t('aa.deposit.row')}
          value={held === undefined ? tx('Loading…') : held.deposit === null ? tx('Could not be read') : formatNative(held.deposit)}
          sub={t('multisig.depositNote')}
        />
        <Text style={[styles.hint, { color: theme.text }]}>{chainNote ?? tx('Checking the account on-chain…')}</Text>
        {selected.signers.map((s) => (
          <InfoRow
            key={s.address}
            label={s.address.toLowerCase() === selected.localSigner.toLowerCase() ? tx('This wallet’s signer') : tx('Co-signer')}
            value={s.address}
            spokenValue={spokenShortAddress(s.address)}
            sub={t('multisig.weightSub', { weight: s.weight })}
            monoValue
          />
        ))}
        <InfoRow label={tx('Threshold')} value={`${selected.threshold} (${multisigShapeLabel(selected)})`} sub={t('multisig.create2Index', { index: selected.index })} />
        {selected.localSigner.toLowerCase() !== (phraseSigner ?? '').toLowerCase() ? (
          <WarningBox>{t('multisig.detail.otherSigner', { signer: selected.localSigner })}</WarningBox>
        ) : null}
        {errorBox}
        {op ? (
          <Button title="Continue the operation being approved" onPress={continueOperation} />
        ) : null}
        {/* Only this wallet's signer builds operations: while another
            account (the multisig itself included) is active the button is
            not shown at all, next to the sentence saying which account to
            switch to (item 3 emulator finding 7d). */}
        {selected.localSigner.toLowerCase() === (phraseSigner ?? '').toLowerCase() ? (
          <Button
            title="New operation (send)"
            onPress={() => {
              // Building a new request abandons any operation still collecting
              // approvals (and its approvals). Confirm first so it is never
              // discarded silently (finding 3).
              if (startDiscardsAnOperation(selected)) {
                Alert.alert(
                  tx('Start a new operation?'),
                  tx('The one you are collecting approvals for will be discarded.'),
                  [
                    { text: tx('Cancel'), style: 'cancel' },
                    { text: tx('Discard and start'), style: 'destructive', onPress: startOperation },
                  ],
                );
              } else {
                startOperation();
              }
            }}
            disabled={readiness !== null}
          />
        ) : null}
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Share the account with the co-signers</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>A co-signer adds the same account on their phone from this record (it contains no secrets).</T>
        </Text>
        <MultisigPayloadQr payload={exported.json} caption={tx('Multisig account record')} />
        <ShareActions text={exported.shareText} shareTitle="Multisig account record" />
        <MultisigFileExportButton text={exported.json} fileName={multisigExportFileName('account', selected.chain, selected.address)} dialogTitle={tx('Save the multisig record')} />
        {finished.length > 0 || cosignedHere.length > 0 ? (
          <Card layout={recoveryCard} style={{ borderColor: theme.border }}>
            <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}><T>History</T></Text>
            <MultisigCosignedHistory entries={cosignedHere} />
            {finished.map((o, i) => (
              // Keyed by (index, request id, status): request ids are now
              // deduped at storage, but an operation can still change status
              // in place, and a record stored by an older build may hold two
              // entries for one id — so the key must not be the request id
              // alone (finding 2).
              <Text key={`${i}:${o.requestId}:${o.status}`} selectable style={[styles.hint, { color: theme.textMuted }]}>
                {o.status} · nonce {o.nonce} · request {o.requestId.slice(0, 10)}… · approvals{' '}
                {o.approvalIds.map((a) => `${a.signer.slice(0, 6)}… (${a.approvalId.slice(0, 10)}…)`).join(', ') || tx('none')}
                {o.userOpHash ? ` · userOp ${o.userOpHash}` : ''}
                {o.txHash ? ` · tx ${o.txHash}` : ''}
                {`\n${o.summary}`}
              </Text>
            ))}
          </Card>
        ) : null}
        <MultisigRefusedFeatures />
        <Button
          title="Remove from this wallet"
          variant="secondary"
          onPress={() =>
            Alert.alert(t('multisig.remove.title'), `${removeMultisigMessage(selected)} ${removalPendingSentence()}`, [
              { text: tx('Cancel'), style: 'cancel' },
              {
                text: tx('Remove'),
                style: 'destructive',
                // Its pending-list entries go with it; a step that did not
                // complete is named (the removal stands).
                onPress: removeSelected,
              },
            ])
          }
        />
        {back(AFTER.back.detail)}
      </>,
      config,
      selected.localSigner,
    );
  }

  if (phase === 'send-form' && selected) {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('multisig.send.title', { name: multisigDisplayName(selected) })}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>
          {tx('This builds a signing request for the co-signers; nothing is signed or sent until enough of them approve and you submit.')}
          {selected.deployed.deployed ? '' : ` ${t('multisig.deployNote')}`}
        </Text>
        <View style={styles.toggleRow}>
          {[NATIVE, ...tokens.map((t) => t.assetId)].map((key) => (
            <Button key={key} title={symbolFor(key)} variant="secondary" selected={asset === key} onPress={() => setAsset(key)} />
          ))}
        </View>
        <TextField
          look={recoveryFieldLook}
          theme={theme}
          field={fieldLabel('op-recipient', 'Recipient address')}
          value={recipient}
          onChangeText={setRecipient}
          placeholder={tx('Recipient (0x…)')}
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        >
          {fieldLabel('op-recipient', 'Recipient address').text}
        </TextField>
        <TextField
          look={recoveryFieldLook}
          theme={theme}
          field={fieldLabel('op-amount', t('multisig.field.amountIn', { symbol: symbolFor(asset) }))}
          value={amount}
          onChangeText={setAmount}
          placeholder="0.0"
          placeholderTextColor={theme.textMuted}
          keyboardType="decimal-pad"
        >
          {fieldLabel('op-amount', t('multisig.field.amountIn', { symbol: symbolFor(asset) })).text}
        </TextField>
        {errorBox}
        {busy ? <ActivityIndicator color={theme.accent} /> : <Button title="Build the signing request" onPress={() => void onBuildRequest()} disabled={readiness !== null || !node} />}
        {back(AFTER.back['send-form'])}
      </>,
      multisigConfigOf(selected),
      selected.localSigner,
    );
  }

  if (phase === 'collect' && selected && op) {
    const p = multisigWeightProgress(selected, op);
    const payload = encodeMultisigRequestPayload(selected, op);
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('multisig.collect.title', { name: multisigDisplayName(selected) })}</Text>
        <InfoRow label={tx('Request id (call data and nonce)')} value={op.requestId} monoValue />
        <InfoRow label={tx('Nonce')} value={op.nonce} />
        <MultisigCallsView
          calls={multisigOperationCalls(op)}
          described={multisigOperationCalls(op).map((c) => describeMultisigCall(c, nativeSymbol, tokens))}
          nativeSymbol={nativeSymbol}
        />
        {op.deploys ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('multisig.deployNote')}</Text> : null}
        <MultisigWeightBar progress={p} />
        {p.approvers.map((a) => (
          <Text key={a.address} style={[styles.hint, { color: theme.text }]}>
            {t('multisig.collect.approver', { address: a.address, weight: a.weight })}
          </Text>
        ))}
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>1. Send this request to the co-signers</T></Text>
        <MultisigPayloadQr payload={payload} caption={tx('Multisig signing request')} />
        <ShareActions text={multisigRequestShareText(selected, op)} shareTitle="Multisig signing request" />
        <MultisigFileExportButton text={payload} fileName={multisigExportFileName('request', selected.chain, selected.address)} dialogTitle={tx('Save the signing request')} />
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>2. Add each approval you receive</T></Text>
        {/* Finding 6: the error sits ABOVE the scan / paste / file inputs, so
            it is not pushed off-screen below them when the keyboard is open. */}
        {errorBox}
        <MultisigScanButton
          title={t('multisig.scan.approval')}
          rationale={t('multisig.scan.approvalRationale')}
          note={t('multisig.scan.approvalNote')}
          onComplete={(text) => void onAddApproval(text)}
          onError={scanError}
        />
        {/* A visible caption and a short placeholder (phase 22): the placeholder
            no longer repeats the field's name, so a screen reader says it once. */}
        <TextField
          look={recoveryCardFieldLook}
          theme={theme}
          field={fieldLabel('approval-paste', 'Paste a co-signer’s approval (or a 65-byte signature from another wallet)')}
          value={approvalInput}
          onChangeText={setApprovalInput}
          placeholder={tx('Approval text or a 0x… signature')}
          placeholderTextColor={theme.textMuted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
        >
          {fieldLabel('approval-paste', 'Paste a co-signer’s approval (or a 65-byte signature from another wallet)').text}
        </TextField>
        <Button title="Add approval" variant="secondary" disabled={!approvalInput.trim()} onPress={() => void onAddApproval(approvalInput)} />
        <Button title="Add an approval from a file" variant="secondary" onPress={() => void onPickApprovalFile()} />
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>3. Submit</T></Text>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <Button title="Review and submit" onPress={() => void onQuote()} disabled={!p.ready || readiness !== null || !nodeUrl} />
        )}
        {!p.ready ? <Text style={[styles.hint, { color: theme.textMuted }]}>{multisigNotReadyHint(p)}</Text> : null}
        {back(AFTER.back.collect)}
      </>,
      multisigConfigOf(selected),
      selected.localSigner,
    );
  }

  if ((phase === 'confirm' || phase === 'sending') && selected && op && submission) {
    const q = submission.quote;
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Submit the multisig operation</T></Text>
        <InfoRow label={tx('From multi-signature account (co-signers approved)')} value={q.sender} monoValue />
        <MultisigCallsView calls={q.calls} described={q.calls.map((c) => describeMultisigCall(c, nativeSymbol, tokens))} nativeSymbol={nativeSymbol} />
        {/* The fee rows come BEFORE the preview, in the Send confirm's order
            (fee, total, preview, risk): the preview's note says the fee "is
            shown separately above" (pass p20b finding 7). */}
        <InfoRow
          label={tx('Network fee (worst case, set by you as the submitter)')}
          value={`${formatUnits(q.fee, 18, 18)} ${nativeSymbol}`}
          sub={
            q.deposit !== undefined && q.deposit > 0n
              ? t('multisig.confirm.depositFirst', { deposit: formatUnits(q.deposit, 18, 18), symbol: nativeSymbol })
              : tx('Paid from the multisig’s own balance.')
          }
        />
        <InfoRow label={tx('Total (worst case)')} value={`${formatUnits(q.total, 18, 18)} ${nativeSymbol}`} />
        {/* Phase 20 item 3: the same balance-change preview and risk card as
            the Send confirm, for the calls the co-signers approved, simulated
            from the multisig's own address against the quote's endpoint. */}
        <BalanceChangePreview
          url={nodeUrl}
          request={{ from: q.sender, to: q.calls[0]!.to, value: q.calls[0]!.value, data: q.calls[0]!.data }}
          batch={q.calls.map((c) => ({ from: q.sender, to: c.to, value: c.value, data: c.data }))}
          note={multisigPreviewNote(q.deployed)}
        />
        <RiskWarnings url={nodeUrl} wallet={q.sender} {...multisigRiskTarget(q.calls)} transfersSubmittedByOthers={true} />
        {!q.deployed ? <WarningBox>This operation also deploys the multisig account (its first operation).</WarningBox> : null}
        <Text style={[styles.hint, { color: theme.text }]}>{multisigSubmitApprovalsLine(multisigWeightProgress(selected, op))}</Text>
        {errorBox}
        {phase === 'sending' ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <Button title="Approve and submit" onPress={onSubmitTap} disabled={readiness !== null || prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={confirmBack}
            />
          </>
        )}
      </>,
      multisigConfigOf(selected),
      selected.localSigner,
    );
  }

  if (phase === 'progress' && selected && progress) {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
          {progress.state === 'pending'
            ? tx('Submitted — waiting for inclusion…')
            : progress.state === 'timeout'
              ? tx('Not included yet')
              : progress.success === false
                ? tx('Included, but the operation failed')
                : tx('Done')}
        </Text>
        <InfoRow label={tx('UserOperation hash')} value={progress.userOpHash} monoValue />
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={progress.userOpHash} />
        {progress.txHash ? <InfoRow label={tx('Transaction')} value={progress.txHash} monoValue /> : null}
        {progress.state === 'pending' ? <ActivityIndicator color={theme.accent} /> : null}
        {progress.state === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>
              The bundler has not reported it within two minutes. It may still be included; the UserOperation hash is the
              lookup key.
            </T>
          </Text>
        ) : null}
        {errorBox}
        <Button
          title="Back to the multisig"
          // Re-opened from the stored record, its account read on-chain again
          // (finding 5: a stale "Not deployed yet" after a deploying operation).
          onPress={backToMultisig}
        />
      </>,
      multisigConfigOf(selected),
      selected.localSigner,
    );
  }

  if (phase === 'import') {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Add a multisig from its record</T></Text>
        <Text style={[styles.hint, { color: theme.text }]}>
          <T>
            Scan the account record on another signer’s phone, paste the text they shared, or open its file. The wallet
            checks that the address follows from the signer set and that one of your recovery-phrase accounts is a signer.
          </T>
        </Text>
        <MultisigScanButton
          title={t('multisig.scan.record')}
          rationale={t('multisig.scan.recordRationale')}
          note={t('multisig.scan.recordNote')}
          onComplete={onReviewImport}
          onError={scanError}
        />
        {/* A visible caption and a short placeholder (phase 22): the placeholder
            no longer repeats the field's name, so a screen reader says it once. */}
        <TextField
          look={recoveryCardFieldLook}
          theme={theme}
          field={fieldLabel('record-paste', 'Paste the multisig record')}
          value={importInput}
          onChangeText={setImportInput}
          placeholder={tx('Record text')}
          placeholderTextColor={theme.textMuted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
        >
          {fieldLabel('record-paste', 'Paste the multisig record').text}
        </TextField>
        {errorBox}
        <Button title="Check the record" disabled={!importInput.trim()} onPress={() => onReviewImport(importInput)} />
        <Button title="Open a record file" variant="secondary" onPress={() => void pickInto(reviewImport)} />
        {back(AFTER.back.import)}
      </>,
    );
  }

  if (phase === 'import-review' && importParsed) {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('multisig.import.reviewTitle', { shape: multisigShapeLabel(importParsed.config) })}</Text>
        <InfoRow label={tx('Account')} value={importParsed.facts.account} sub={t('multisig.import.chainAndIndex', { chainId: importParsed.facts.chainId, index: importParsed.facts.index })} monoValue />
        {importParsed.config.signers.map((s) => {
          const own = ownAccounts.find((a) => a.address.toLowerCase() === s.address.toLowerCase());
          return (
            <InfoRow
              key={s.address}
              label={own ? t('multisig.import.ownSigner', { name: own.name }) : tx('Signer')}
              value={s.address}
              spokenValue={spokenShortAddress(s.address)}
              sub={t('multisig.weightSub', { weight: s.weight })}
              monoValue
            />
          );
        })}
        <InfoRow label={tx('Threshold')} value={String(importParsed.config.threshold)} />
        {errorBox}
        {busy ? <ActivityIndicator color={theme.accent} /> : <Button title="Add to this wallet" onPress={() => void onImport()} disabled={readiness !== null || !node} />}
        {back(AFTER.back['import-review'])}
      </>,
      importParsed.config,
      ownAccounts.find((a) => a.kind === 'phrase' && importParsed.config.signers.some((s) => s.address.toLowerCase() === a.address.toLowerCase()))?.address ?? null,
    );
  }

  if (phase === 'cosign-input') {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Approve a request (as a co-signer)</T></Text>
        <Text style={[styles.hint, { color: theme.text }]}>
          <T>
            Scan the signing request on the submitter’s phone (a long request comes in several QR codes; scan each one),
            paste the text they shared, or open its file. You will see the account, the network, the nonce and every call in
            full before anything is signed.
          </T>
        </Text>
        <MultisigScanButton
          title={t('multisig.scan.request')}
          rationale={t('multisig.scan.requestRationale')}
          note={t('multisig.scan.requestNote')}
          onComplete={onReviewCosign}
          onError={scanError}
        />
        {/* A visible caption and a short placeholder (phase 22): the placeholder
            no longer repeats the field's name, so a screen reader says it once. */}
        <TextField
          look={recoveryCardFieldLook}
          theme={theme}
          field={fieldLabel('request-paste', 'Paste the multisig signing request')}
          value={cosignInput}
          onChangeText={setCosignInput}
          placeholder={tx('Request text')}
          placeholderTextColor={theme.textMuted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
        >
          {fieldLabel('request-paste', 'Paste the multisig signing request').text}
        </TextField>
        {errorBox}
        <Button title="Review the request" disabled={!cosignInput.trim()} onPress={() => onReviewCosign(cosignInput)} />
        <Button title="Open a request file" variant="secondary" onPress={() => void pickInto(reviewCosign)} />
        {back(AFTER.back['cosign-input'])}
      </>,
    );
  }

  if (phase === 'cosign-review' && cosignReview) {
    const r = cosignReview;
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Review before you approve</T></Text>
        <InfoRow
          label={tx('Multisig account')}
          value={r.request.account}
          sub={r.knownRecord ? multisigDisplayName(r.knownRecord) : t('multisig.cosign.notInWalletShape', { shape: multisigShapeLabel(r.config) })}
          monoValue
        />
        <InfoRow label={tx('Network')} value={t('multisig.cosign.network', { network: r.networkLabel, chainId: r.request.chainId })} />
        <InfoRow label={tx('Nonce')} value={r.request.nonce} />
        <InfoRow label={tx('Request id (call data and nonce)')} value={r.request.callDataAndNonceHash} monoValue />
        <InfoRow label={tx('You approve as')} value={r.signer.address} spokenValue={spokenShortAddress(r.signer.address)} sub={t('multisig.cosign.weightOf', { weight: r.signer.weight, threshold: r.config.threshold })} monoValue />
        <MultisigCallsView calls={r.calls} described={r.described} nativeSymbol={nativeSymbol} />
        {r.warnings.map((w) => (
          <WarningBox key={w}>{w}</WarningBox>
        ))}
        {errorBox}
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <Button title="Approve as co-signer" onPress={() => void onCosign()} disabled={readiness !== null} />
        )}
        {back(AFTER.back['cosign-review'])}
      </>,
      r.config,
      r.signer.address,
    );
  }

  if (phase === 'cosign-done' && cosignReview && cosignPayload) {
    return shell(
      <>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Approval ready — give it to the submitter</T></Text>
        <Text style={[styles.hint, { color: theme.text }]}>{t('multisig.cosign.doneHint', { nonce: cosignReview.request.nonce })}</Text>
        <MultisigPayloadQr payload={cosignPayload} caption={tx('Multisig approval')} />
        <ShareActions text={cosignPayload} shareTitle="Multisig approval" />
        <MultisigFileExportButton
          text={cosignPayload}
          fileName={multisigExportFileName('approval', cosignReview.chain, cosignReview.request.account)}
          dialogTitle={tx('Save the approval')}
        />
        {errorBox}
        <Button
          title="Done"
          onPress={cosignDone}
        />
      </>,
      cosignReview.config,
      cosignReview.signer.address,
    );
  }

  // 'list' (and any phase whose data is gone). Co-signer approvals for an
  // account with a record show in that record's History instead.
  const cosignedElsewhere = cosigned.filter(
    (e) => !records.some((r) => r.chain === e.chain && r.address.toLowerCase() === e.account.toLowerCase()),
  );
  return shell(
    <>
      {/* The screen's title is already in the header bar (navigation.setOptions
          above), so this visible copy is hidden from screen readers: TalkBack
          read "Multi-signature accounts" twice (pass p20c finding 9). */}
      <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.title, { color: theme.text }]}>
        {t('readiness.multisig.title')}
      </Text>
      <Text style={[styles.hint, { color: theme.text }]}>
        {tx('An account that needs several signers for every operation: this wallet’s account plus co-signers on other phones, each with a weight, and a threshold.')}{' '}
        {t('multisig.freshDeploy')}
      </Text>
      {records.length === 0 ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('multisig.list.none', { network: evmChain.label })}</Text>
      ) : (
        records.map((r) => (
          <Card key={r.id} layout={recoveryCard} style={{ borderColor: theme.border, backgroundColor: theme.card }}>
            <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{multisigDisplayName(r)}</Text>
            <Text selectable accessibilityLabel={spokenShortAddress(r.address)} style={[styles.mono, { color: theme.textMuted }]}>
              {r.address}
            </Text>
            <Text style={[styles.hint, { color: theme.text }]}>
              {multisigFundsLine(funds[r.address], formatNative)} · {r.deployed.deployed ? tx('deployed') : tx('not deployed yet')}
              {r.operations.some((o) => o.status === 'collecting') ? ` · ${tx('an operation is collecting approvals')}` : ''}
            </Text>
            {/* A warning, so never in the muted hint grey (pass p20c finding 17). */}
            <Text style={[styles.hint, { color: theme.warningText }]}>{multisigExposureLine(multisigConfigOf(r), r.localSigner)}</Text>
            <Button title={t('multisig.list.open', { name: r.name })} variant="secondary" onPress={() => openDetail(r)} />
          </Card>
        ))
      )}
      {cosignedElsewhere.length > 0 ? (
        <Card layout={recoveryCard} style={{ borderColor: theme.border }}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}><T>Approved as a co-signer (accounts not in this wallet)</T></Text>

          <MultisigCosignedHistory entries={cosignedElsewhere} />
        </Card>
      ) : null}
      {errorBox}
      {!networkVerified && readiness === null ? (
        <>
          <WarningBox>{t('multisig.unverifiedNetwork')}</WarningBox>
          <Button
            title="Check this network"
            variant="secondary"
            onPress={() => void onCheckNetwork()}
            disabled={readiness !== null || busy || !node}
          />
        </>
      ) : null}
      <Button
        title="Create a multisig"
        onPress={() => goTo(AFTER.menu.create)}
        disabled={readiness !== null || !networkVerified}
      />
      <Button
        title="Add a multisig from a record"
        variant="secondary"
        onPress={() => goTo(AFTER.menu.import)}
        disabled={readiness !== null}
      />
      <Button
        title="Approve a request (as a co-signer)"
        variant="secondary"
        onPress={() => goTo(AFTER.menu.cosign)}
        disabled={readiness !== null}
      />
      <MultisigRefusedFeatures />
    </>,
  );
}

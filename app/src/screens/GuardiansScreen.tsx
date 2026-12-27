import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AsyncStorage } from '../wallet/store-keys';
import { ActivityIndicator, Alert, Linking, Switch, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { KernelGuardianSet } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, TestNetworksOnlyCard, WarningBox, screenStyle, switchColors, useFieldLabels } from '../components';
import { localDateLabel } from '../config/dates';
import { ContactPicker, RecipientContactNotice } from '../components/Contacts';
import {
  GuardianExposureWarning,
  GuardianSetView,
  InfoRow,
  PasteOrScan,
  PayloadQr,
  RecoveryNetworkBadge,
  ShareActions,
  recoveryLayout as styles,
  recoveryContent,
  recoveryCard,
} from '../components/RecoveryViews';
import { RecordFileExportButton } from '../components/RecordFileActions';
import { useTheme } from '../theme';
import { readinessGate } from '../config/readiness';
import { getEndpoint } from '../config/networks';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import { formatUnits } from '../wallet/balances';
import { EVM_CHAIN_ID, describeSendError } from '../wallet/send';
import {
  checkAaQuoteBeforeApproval,
  createAaClientFromConfig,
  describeAaError,
  getAaConfig,
  sendAa,
  type AaClientBundle,
} from '../wallet/aa';
import { AaDepositNote } from '../components/AaDepositNote';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../wallet/pre-prompt-guard';
import { findExactContact, listContacts, matchRecipient, type Contact } from '../wallet/contacts';
import {
  DEFAULT_GUARDIAN_DELAY_SECONDS,
  delayPresetsFor,
  EMPTY_GUARDIAN_DRAFT,
  GUARDIANS_AUDIT_NOTE,
  GUARDIANS_MAINNET_ACK,
  GUARDIANS_MAINNET_CONDITION,
  GUARDIANS_TRADE_OFF,
  NO_VETO_ACK_TEXT,
  OWNER_ROTATION_IMPORTED_NOT_OFFERED,
  PROPOSAL_DISCOVERY_NOTE,
  RECOVERED_NOT_DERIVABLE_NOTE,
  RECOVERY_RECORD_NOTE,
  addWatchedProposal,
  buildGuardianSet,
  ensureFactoryKernelRecord,
  finalizeGuardianOperation,
  formatDuration,
  getRecoveryRecord,
  loadRecoveryRecords,
  markRecordExported,
  prepareGuardianInstallQuote,
  prepareGuardianRemoveQuote,
  prepareGuardianRenewQuote,
  prepareVetoQuote,
  readGuardianStatus,
  readProposalView,
  recordExport,
  removeWatchedProposal,
  resetRecoveryRecords,
  resolveGuardianAccount,
  submitGuardianOperation,
  syncRecordGuardiansFromChain,
  validateGuardianSetForAccount,
  type GuardianAccountResolution,
  type GuardianDraft,
  type GuardianOperationQuote,
  type GuardianStatus,
  type ProposalView,
  type RecoveryRecordEntry,
} from '../wallet/recovery';
import { HEIRS_ON_GUARDIANS_NOTE, INHERITANCE_RISK_STATEMENT, isHeirRecord } from '../wallet/inheritance';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import { cardStyle } from '../ui/card-style';

type Props = NativeStackScreenProps<RootStackParamList, 'Guardians'>;

type Phase = 'overview' | 'form' | 'quoting' | 'confirm' | 'sending' | 'progress' | 'backup';

interface Progress {
  kind: GuardianOperationQuote['kind'];
  userOpHash: string;
  state: 'pending' | 'done' | 'failed' | 'timeout';
  txHash: string | null;
  detail: string | null;
}

/**
 * Guardians (social recovery), phase 8 item 4, app half: set up, review,
 * change and remove the guardians of the active account's DEPLOYED Kernel
 * v3.3 account on the active EVM chain, back up its recovery record, and
 * veto recovery proposals. See ../wallet/recovery.ts for the rules: every
 * operation here is ROOT-signed by the owner through the normal
 * smart-account confirm (bundler estimate gate, network badge, fee,
 * biometric gate, signWith(expectAddress = the owner EOA), sendAa); the
 * mandatory exposure warning is shown on the form, the confirm screen and
 * the status card; a guardian setup is never described as safe.
 */
export function GuardiansScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { accounts, activeAccount, signWith } = useWallet();
  const { evmChain } = usePrefs();
  const evm = accounts.find((a) => a.chainId === EVM_CHAIN_ID) ?? null;
  const owner = evm?.address ?? null;
  const ownerPath = evm?.path ?? null;
  const symbol = evmChain.displaySymbol;
  // Mainnet readiness (config/readiness.ts): guardians are test-network
  // only. Status reads, removing guardians, vetoing and the recovery record
  // stay available; recovery.ts refuses setting up or changing guardians too.
  const readiness = readinessGate('guardians', evmChain.caip2);
  const chain = evmChain.caip2;

  const [bundle, setBundle] = useState<AaClientBundle | null>(null);
  const [resolution, setResolution] = useState<GuardianAccountResolution | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [entry, setEntry] = useState<RecoveryRecordEntry | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recordsUnreadable, setRecordsUnreadable] = useState(false);
  const [status, setStatus] = useState<GuardianStatus | null>(null);
  const [proposals, setProposals] = useState<ProposalView[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsNetworkId, setContactsNetworkId] = useState<string | null>(null);

  const [phase, setPhase] = useState<Phase>('overview');
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [renewing, setRenewing] = useState(false);
  const [drafts, setDrafts] = useState<GuardianDraft[]>([{ ...EMPTY_GUARDIAN_DRAFT }, { ...EMPTY_GUARDIAN_DRAFT }]);
  const [threshold, setThreshold] = useState('2');
  const [delaySeconds, setDelaySeconds] = useState(DEFAULT_GUARDIAN_DELAY_SECONDS);
  const [noVetoAck, setNoVetoAck] = useState(false);
  const [mainnetAck, setMainnetAck] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const [operation, setOperation] = useState<GuardianOperationQuote | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [watchInput, setWatchInput] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    navigation.setOptions({ title: tx('Guardians') });
  }, [navigation]);

  // Countdowns on the proposal list tick once a second.
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const account = resolution?.ok ? resolution.account : null;

  // Resolve the active account's Kernel account; state is set only from
  // promise callbacks (react-hooks lint rules this app follows).
  const setup = useCallback(() => {
    if (!owner || !activeAccount) return;
    loadGuardianContext(owner, activeAccount.index, chain, BigInt(evmChain.chainIdDecimal)).then(
      (ctx) => {
        setSetupError(null);
        setContactsNetworkId(ctx.contactsNetworkId);
        setBundle(ctx.bundle);
        setResolution(ctx.resolution);
      },
      (e: unknown) => setSetupError(e instanceof Error ? e.message : String(e)),
    );
  }, [owner, activeAccount, chain, evmChain.chainIdDecimal]);
  useEffect(setup, [setup]);

  // The account's recovery record: started here for a factory account
  // (the engine checks the CREATE2 lineage); a recovered account brings its
  // own (attached by the recovery flow or imported).
  const reload = useCallback(() => {
    if (!resolution?.ok || !bundle || !owner || !activeAccount) return;
    const r = resolution;
    (async () => {
      let e: RecoveryRecordEntry | null = null;
      let recErr: string | null = null;
      try {
        if (r.kind === 'factory') {
          e = (
            await ensureFactoryKernelRecord({
              chain,
              account: r.account,
              accountIndex: activeAccount.index,
              owner,
              ownerPath,
              factory: bundle.factory,
              implementation: bundle.kernel!.implementation,
              ecdsaValidator: bundle.kernel!.ecdsaValidator,
            })
          ).entry;
        } else {
          e = await getRecoveryRecord(chain, r.account);
        }
      } catch (err) {
        // Shown on screen; the chain status is still read below.
        recErr = `The recovery record could not be read or started: ${err instanceof Error ? err.message : String(err)}`;
      }
      const unreadable = (await loadRecoveryRecords()).unreadable;
      const st = await readGuardianStatus(bundle.node, r.account, e);
      const views = await Promise.all(
        (e?.watched ?? []).map((w) => readProposalView(bundle.node, r.account, w, st.state.set?.threshold ?? null)),
      );
      return { e, st, views, recErr, unreadable };
    })().then(
      ({ e, st, views, recErr, unreadable }) => {
        setRecordError(recErr);
        setRecordsUnreadable(unreadable);
        setEntry(e);
        setStatus(st);
        setProposals(views);
      },
      (err: unknown) => setRecordError(err instanceof Error ? err.message : String(err)),
    );
  }, [resolution, bundle, owner, activeAccount, chain, ownerPath]);
  useEffect(reload, [reload]);

  useEffect(() => {
    if (!contactsNetworkId) return;
    listContacts(contactsNetworkId).then(setContacts, () => setContacts([]));
  }, [contactsNetworkId]);

  /** A guardian's label: the recovery record's, else an EXACT contact match. */
  const labelFor = useCallback(
    (address: string): string | null => {
      const recorded = entry?.metadata.guardians?.guardians.find((g) => g.address.toLowerCase() === address.toLowerCase());
      if (recorded?.label) return recorded.label;
      return contactsNetworkId ? (findExactContact(contactsNetworkId, address, contacts)?.name ?? null) : null;
    },
    [entry, contacts, contactsNetworkId],
  );

  const draftMatches = useMemo(
    () =>
      drafts.map((d) =>
        contactsNetworkId && d.address.trim() ? matchRecipient(contactsNetworkId, d.address.trim(), contacts) : null,
      ),
    [drafts, contacts, contactsNetworkId],
  );

  /** The form's set when it validates (engine rules), for the live exposure warning. */
  const draftSet = useMemo((): { set: KernelGuardianSet; labels: Record<string, string> } | null => {
    if (!account || !owner) return null;
    try {
      const built = buildGuardianSet({ drafts, threshold, delaySeconds, noVetoAcknowledged: noVetoAck });
      return validateGuardianSetForAccount(built.set, { account, owner }) === null ? built : null;
    } catch {
      return null;
    }
  }, [drafts, threshold, delaySeconds, noVetoAck, account, owner]);

  const draftLabelFor = useCallback(
    (address: string) => draftSet?.labels[address.toLowerCase()] ?? labelFor(address),
    [draftSet, labelFor],
  );

  // ------------------------------------------------------------ actions

  const describe = (e: unknown) =>
    (bundle ? describeAaError(e, { accountType: bundle.accountType, deployed: true }) : null) ?? describeSendError(e, symbol, symbol);

  const onReview = async () => {
    if (!bundle || !account || !owner) return;
    setFormError(null);
    if (!evmChain.testnet && !mainnetAck) {
      setFormError(GUARDIANS_MAINNET_CONDITION);
      return;
    }
    let built: { set: KernelGuardianSet; labels: Record<string, string> };
    try {
      built = buildGuardianSet({ drafts, threshold, delaySeconds, noVetoAcknowledged: noVetoAck });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
      return;
    }
    // The engine's refusal is shown verbatim, before any network request.
    const refusal = validateGuardianSetForAccount(built.set, { account, owner });
    if (refusal) {
      setFormError(refusal);
      return;
    }
    setPhase('quoting');
    try {
      const op = renewing
        ? await prepareGuardianRenewQuote(bundle, owner, account, built.set, built.labels)
        : await prepareGuardianInstallQuote(bundle, owner, account, built.set, built.labels);
      setOperation(op);
      setPhase('confirm');
    } catch (e) {
      const { title, detail } = describe(e);
      setFormError(`${title}\n${detail}`);
      setPhase('form');
    }
  };

  const onRemoveQuote = async () => {
    if (!bundle || !account || !owner) return;
    try {
      setOperation(await prepareGuardianRemoveQuote(bundle, owner, account));
      setPhase('confirm');
    } catch (e) {
      const { title, detail } = describe(e);
      Alert.alert(title, detail);
    }
  };

  const onVetoQuote = async (hash: string) => {
    if (!bundle || !account || !owner) return;
    try {
      setOperation(await prepareVetoQuote(bundle, owner, account, hash));
      setPhase('confirm');
    } catch (e) {
      const { title, detail } = describe(e);
      Alert.alert(title, detail);
    }
  };

  /**
   * A guardian operation (install, replace, remove, veto), under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns the confirm's buttons
   * are disabled and a second tap starts nothing; the busy line shows while
   * the bundler check ('bundler') and then the checks after it ('final') run, before
   * the device prompt.
   */
  const onConfirmTap = () => void prePrompt.guard.run((step) => onConfirm(step));
  const onConfirm = async (step: PrePromptStep) => {
    const op = operation;
    if (!op || !bundle || !owner) return;
    const what =
      op.kind === 'install'
        ? 'Approve installing guardians'
        : op.kind === 'renew'
          ? 'Approve changing the guardians'
          : op.kind === 'remove'
            ? 'Approve removing the guardians'
            : 'Approve vetoing this recovery';
    // The bundler's fee floor, BEFORE the device check (aa.ts
    // checkAaQuoteBeforeApproval): a floor that rose above the reviewed fees
    // returns to where the operation was prepared, nothing approved.
    try {
      await checkAaQuoteBeforeApproval(bundle.bundler, op.quote);
    } catch (e) {
      const { title, detail } = describe(e);
      Alert.alert(title, detail);
      setOperation(null);
      setPhase(op.kind === 'install' || op.kind === 'renew' ? 'form' : 'overview');
      return;
    }
    step('final');
    const auth = await requireLocalAuth(what);
    if (!auth.ok) {
      Alert.alert(tx('Not sent'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('sending');
    try {
      const { userOpHash } = await submitGuardianOperation({
        operation: op,
        chain,
        store: AsyncStorage,
        // The OWNER key signs (root validator), only for the owner EOA the
        // quote was prepared for.
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(bundle, signer, q)),
      });
      setProgress({ kind: op.kind, userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void finalizeGuardianOperation({
        bundle,
        userOpHash,
        chain,
        account: op.account,
        kind: op.kind,
        store: AsyncStorage,
      }).then(
        ({ receipt, matches }) =>
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: receipt.success === false ? 'failed' : 'done',
                  txHash: receipt.txHash,
                  detail:
                    op.kind === 'veto'
                      ? null
                      : matches
                        ? tx('The recovery record matches the chain.')
                        : tx('The recovery record does not match the chain as of the including block; use “Update record from chain” in the Recovery record section.'),
                }
              : prev,
          ),
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
    } catch (e) {
      const { title, detail } = describe(e);
      Alert.alert(title, detail);
      // The quote went out once and is used up (aa.ts
      // claimQuoteForSubmission): back to where it was prepared, so the
      // retry quotes again with fresh fees (same destination as Back).
      setOperation(null);
      setPhase(op.kind === 'install' || op.kind === 'renew' ? 'form' : 'overview');
      reload();
    }
  };

  const onWatch = () => {
    if (!account) return;
    addWatchedProposal(chain, account, watchInput).then(
      () => {
        setWatchInput('');
        reload();
      },
      (e: unknown) => Alert.alert(tx('Not added'), e instanceof Error ? e.message : String(e)),
    );
  };

  const startForm = (renew: boolean) => {
    setRenewing(renew);
    setFormError(null);
    if (renew && status?.state.set) {
      const s = status.state.set;
      setDrafts(s.guardians.map((g) => ({ address: g.address, label: labelFor(g.address) ?? '', weight: String(g.weight) })));
      setThreshold(String(s.threshold));
      setDelaySeconds(s.delaySeconds);
      setNoVetoAck(s.delaySeconds === 0);
    }
    setPhase('form');
  };

  // ------------------------------------------------------------ render

  const header = (
    <>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {evmChain.label}
        {evmChain.testnet ? tx(' · TESTNET') : ''}
        {t('upgrade.chainId', { id: evmChain.chainIdDecimal })}
      </Text>
      <InfoRow label="Owner account (signs setup, changes and vetoes)" value={activeAccount?.name ?? tx('Account')} sub={owner} />
      {resolution?.ok ? (
        <InfoRow
          label={resolution.kind === 'recovered' ? 'Recovered Kernel account' : 'Kernel smart account'}
          value={resolution.account}
          sub={resolution.kind === 'recovered' ? localize(RECOVERED_NOT_DERIVABLE_NOTE) : null}
          monoValue
        />
      ) : null}
    </>
  );

  if (phase === 'backup' && entry) {
    const exp = recordExport(entry.metadata);
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Back up the recovery record</T></Text>
        <Text style={[styles.hint, { color: theme.text }]}><T>{RECOVERY_RECORD_NOTE}</T></Text>
        <PayloadQr value={exp.qrValue} caption={t('guardians.recordCaptionFor', { account: entry.metadata.account, bytes: exp.bytes })} />
        <RecordFileExportButton metadata={entry.metadata} />
        <ShareActions text={exp.shareText} shareTitle="Recovery record" />
        <Button
          title="I saved it somewhere other than this phone"
          onPress={() => {
            markRecordExported(entry.metadata.chainId, entry.metadata.account).then(
              (e) => {
                setEntry(e);
                setPhase('overview');
              },
              (err: unknown) => Alert.alert(tx('Not saved'), err instanceof Error ? err.message : String(err)),
            );
          }}
        />
        <Button title="Later" variant="secondary" onPress={() => setPhase('overview')} />
      </Screen>
    );
  }

  if (phase === 'progress' && progress) {
    const sentTitle =
      progress.kind === 'install'
        ? tx('Guardian setup sent to the bundler')
        : progress.kind === 'renew'
          ? tx('Guardian change sent to the bundler')
          : progress.kind === 'remove'
            ? tx('Guardian removal sent to the bundler')
            : tx('Veto sent to the bundler');
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.success }]}>{sentTitle}</Text>
        <InfoRow label="UserOperation hash" value={progress.userOpHash} monoValue />
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={progress.userOpHash} />
        {progress.state === 'pending' ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Bundling… waiting for the receipt.</T></Text>
          </View>
        ) : null}
        {progress.state === 'done' ? (
          <Text style={[styles.ok, { color: theme.success }]}>
            {tx('Included on-chain — succeeded.')}
            {progress.detail ? ` ${progress.detail}` : ''}
          </Text>
        ) : null}
        {progress.state === 'failed' ? <WarningBox>{`${tx('Included, but the operation reverted.')} ${progress.detail ?? ''}`}</WarningBox> : null}
        {progress.state === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Not included within two minutes. It may still be included; the Guardians screen reads the chain.</T>
          </Text>
        ) : null}
        {progress.txHash && evmChain.explorerTxBase ? (
          <Button
            title="View bundle transaction"
            variant="secondary"
            onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${progress.txHash}`)}
          />
        ) : null}
        {progress.state === 'done' && (progress.kind === 'install' || progress.kind === 'renew') ? (
          <>
            <WarningBox>
              Back up the updated recovery record now. It lists your guardians and every owner this account has
              had; a restored wallet needs it once an owner has changed.
            </WarningBox>
            <Button
              title="Back up the recovery record"
              onPress={() => {
                setProgress(null);
                getRecoveryRecord(chain, account ?? '').then((e) => {
                  setEntry(e);
                  setPhase(e ? 'backup' : 'overview');
                }, () => setPhase('overview'));
              }}
            />
          </>
        ) : null}
        <Button
          title="Done"
          variant={progress.state === 'done' && progress.kind !== 'veto' && progress.kind !== 'remove' ? 'secondary' : 'primary'}
          onPress={() => {
            setProgress(null);
            setOperation(null);
            setPhase('overview');
            reload();
          }}
        />
      </Screen>
    );
  }

  if ((phase === 'confirm' || phase === 'sending') && operation) {
    const q = operation.quote;
    const title =
      operation.kind === 'install'
        ? tx('Install these guardians?')
        : operation.kind === 'renew'
          ? tx('Replace the guardians?')
          : operation.kind === 'remove'
            ? tx('Remove all guardians?')
            : tx('Veto this recovery?');
    const opLine =
      operation.kind === 'install'
        ? tx('2 calls to your own account: installModule (WeightedECDSAValidator, allowed to call only doRecovery) and installModule (RecoveryAction)')
        : operation.kind === 'renew'
          ? tx('One call from your account to the guardian contract: renew (replaces the whole list, threshold and delay)')
          : operation.kind === 'remove'
            ? tx('3 calls to your own account: uninstallValidation, revoke doRecovery access, uninstallModule (RecoveryAction)')
            : t('guardians.op.veto', { hash: String(operation.proposalHash) });
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent}>
        <RecoveryNetworkBadge label={evmChain.label} testnet={evmChain.testnet} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
        {header}
        {operation.set ? (
          <>
            <GuardianSetView set={operation.set} labelFor={(a) => operation.labels[a.toLowerCase()] ?? labelFor(a)} />
            <GuardianExposureWarning set={operation.set} labelFor={(a) => operation.labels[a.toLowerCase()] ?? labelFor(a)} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>{GUARDIANS_AUDIT_NOTE}</T></Text>
            {!evmChain.testnet ? <WarningBox>{GUARDIANS_MAINNET_CONDITION}</WarningBox> : null}
          </>
        ) : null}
        {operation.kind === 'remove' ? (
          <Text style={[styles.hint, { color: theme.text }]}>
            <T>After this, nobody can recover the account with guardians, and guardians can no longer sign messages as
            the account. Your recovery phrase still controls it.</T>
          </Text>
        ) : null}
        {operation.kind === 'veto' ? (
          <Text style={[styles.hint, { color: theme.text }]}>
            <T>The proposal is marked rejected and can never execute. A veto stops only this proposal: the guardians
            can propose again. Ask them what happened, and if you no longer trust them, remove or replace them.</T>
          </Text>
        ) : null}
        <InfoRow label="Operation" value={opLine} sub={tx('Signed by your account key as the account\'s root validator.')} />
        <InfoRow
          label={q.sponsored ? 'Network fee' : 'Max network fee (bundler estimate)'}
          value={q.sponsored ? tx('Sponsored — the account pays 0') : `${formatUnits(q.fee, 18, 18)} ${symbol}`}
        />
        <InfoRow label="Account balance" value={`${formatUnits(q.senderBalance, 18, 18)} ${symbol}`} />
        <AaDepositNote fee={q.fee} deposit={q.deposit} sponsored={q.sponsored} symbol={symbol} />
        <Text style={[styles.ok, { color: theme.success }]}>
          <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).</T>
        </Text>
        {phase === 'sending' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Signing and sending…</T></Text>
          </View>
        ) : (
          <>
            <Button
              title={
                operation.kind === 'install'
                  ? 'Install guardians'
                  : operation.kind === 'renew'
                    ? 'Replace guardians'
                    : operation.kind === 'remove'
                      ? 'Remove guardians'
                      : 'Veto'
              }
              variant={operation.kind === 'remove' || operation.kind === 'veto' ? 'destructive' : 'primary'}
              onPress={onConfirmTap}
              disabled={prePrompt.stage !== 'idle'}
            />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                const back = operation.kind === 'install' || operation.kind === 'renew' ? 'form' : 'overview';
                setOperation(null);
                setPhase(back);
              }}
            />
          </>
        )}
      </Screen>
    );
  }

  if ((phase === 'form' || phase === 'quoting') && account) {
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{renewing ? tx('Change guardians') : tx('Set up guardians')}</Text>
        {header}
        <Text style={[styles.hint, { color: theme.text }]}><T>{GUARDIANS_TRADE_OFF}</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Each guardian is an Ethereum address (a key held by someone you trust). Recovery needs guardians whose
          weights add up to the threshold.</T>
        </Text>
        {drafts.map((d, i) => (
          <Card key={i} layout={recoveryCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
            <Text {...fieldLabel(`guardian-${i}`, t('guardians.addressN', { n: i + 1 })).label} style={[styles.hint, { color: theme.textMuted }]}>{t('approveRec.guardianN', { n: i + 1 })}</Text>
            <TextInput
              {...fieldLabel(`guardian-${i}`, t('guardians.addressN', { n: i + 1 })).input}
              value={d.address}
              onChangeText={(t) => setDrafts((p) => p.map((x, j) => (j === i ? { ...x, address: t } : x)))}
              placeholder={tx('Guardian address (0x…)')}
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            {draftMatches[i] && draftMatches[i]!.kind !== 'none' ? (
              <RecipientContactNotice match={draftMatches[i]!} address={d.address.trim()} />
            ) : null}
            <Button
              title="Pick from contacts"
              accessibilityLabel={t('guardians.pickN', { n: i + 1 })}
              variant="secondary"
              onPress={() => setPickerFor(i)}
            />
            <Text {...fieldLabel(`guardian-${i}-label`, `Guardian ${i + 1} label (optional)`).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel(`guardian-${i}-label`, `Guardian ${i + 1} label (optional)`).text}</Text>
            <TextInput
              {...fieldLabel(`guardian-${i}-label`, `Guardian ${i + 1} label (optional)`).input}
              value={d.label}
              onChangeText={(t) => setDrafts((p) => p.map((x, j) => (j === i ? { ...x, label: t } : x)))}
              placeholder={tx('Stored in the recovery record')}
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            <Text {...fieldLabel(`guardian-${i}-weight`, `Guardian ${i + 1} weight`).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel(`guardian-${i}-weight`, `Guardian ${i + 1} weight`).text}</Text>
            <TextInput
              {...fieldLabel(`guardian-${i}-weight`, `Guardian ${i + 1} weight`).input}
              value={d.weight}
              onChangeText={(t) => setDrafts((p) => p.map((x, j) => (j === i ? { ...x, weight: t } : x)))}
              placeholder={tx('1 or more')}
              placeholderTextColor={theme.textMuted}
              keyboardType="number-pad"
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            {drafts.length > 1 ? (
              <Button
                title="Remove this guardian"
                accessibilityLabel={t('guardians.removeN', { n: i + 1 })}
                variant="secondary"
                onPress={() => setDrafts((p) => p.filter((_, j) => j !== i))}
              />
            ) : null}
          </Card>
        ))}
        <Button title="Add another guardian" variant="secondary" onPress={() => setDrafts((p) => [...p, { ...EMPTY_GUARDIAN_DRAFT }])} />
        <Text {...fieldLabel('threshold', 'Threshold (total weight needed to recover)').label} style={[styles.hint, { color: theme.textMuted }]}><T>Threshold (total weight needed to recover)</T></Text>
        <TextInput
          {...fieldLabel('threshold', 'Threshold (total weight needed to recover)').input}
          value={threshold}
          onChangeText={setThreshold}
          keyboardType="number-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Delay between the guardians’ on-chain approval and the change of owner. During the delay you can veto
          from this wallet.</T>
        </Text>
        {delayPresetsFor(evmChain.testnet).map((p) => (
          <Button
            key={p.seconds}
            title={delaySeconds === p.seconds ? `✓ ${p.label}` : p.label}
            selected={delaySeconds === p.seconds}
            accessibilityLabel={t('guardians.delayA11y', { label: localize(p.label) })}
            variant={delaySeconds === p.seconds ? 'primary' : 'secondary'}
            onPress={() => setDelaySeconds(p.seconds)}
          />
        ))}
        {delaySeconds === 0 ? (
          <View style={styles.toggleRow}>
            <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}><T>{NO_VETO_ACK_TEXT}</T></Text>
            <Switch {...switchColors(theme)} accessibilityLabel={localize(NO_VETO_ACK_TEXT)} value={noVetoAck} onValueChange={setNoVetoAck} />
          </View>
        ) : null}
        {draftSet ? (
          <GuardianExposureWarning set={draftSet.set} labelFor={draftLabelFor} />
        ) : (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>The warning about what these guardians could do appears here once the list is complete.</T>
          </Text>
        )}
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{GUARDIANS_AUDIT_NOTE}</T></Text>
        {!evmChain.testnet ? (
          <>
            <WarningBox>{GUARDIANS_MAINNET_CONDITION}</WarningBox>
            <View style={styles.toggleRow}>
              <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}><T>{GUARDIANS_MAINNET_ACK}</T></Text>
              <Switch {...switchColors(theme)} accessibilityLabel={localize(GUARDIANS_MAINNET_ACK)} value={mainnetAck} onValueChange={setMainnetAck} />
            </View>
          </>
        ) : null}
        {formError ? <WarningBox>{formError}</WarningBox> : null}
        {phase === 'quoting' ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the account and asking the bundler…</T></Text>
          </View>
        ) : (
          <>
            <Button title="Review" onPress={() => void onReview()} />
            <Button title="Cancel" variant="secondary" onPress={() => setPhase('overview')} />
          </>
        )}
        <ContactPicker
          visible={pickerFor !== null}
          contacts={contacts}
          networkLabel={evmChain.label}
          onPick={(c) => {
            const index = pickerFor;
            setPickerFor(null);
            if (index !== null) {
              setDrafts((p) => p.map((x, j) => (j === index ? { ...x, address: c.address, label: x.label || c.name } : x)));
            }
          }}
          onClose={() => setPickerFor(null)}
        />
      </Screen>
    );
  }

  // ------------------------------------------------------------ overview
  const set = status?.state.set ?? null;
  const configured = status?.state.validatorInitialized === true;
  return (
    <Screen style={screenStyle(theme)} layout={recoveryContent} keyboardShouldPersistTaps="handled">
      {readiness ? <TestNetworksOnlyCard feature={readiness.feature} hint={readiness.hint} style={cardStyle(recoveryCard)} titleStyle={styles.ok} bodyStyle={styles.hint} hintStyle={styles.hint} /> : null}
      {header}
      {!owner ? <Text style={[styles.error, { color: theme.danger }]}><T>No Ethereum address for this account.</T></Text> : null}
      {setupError ? <Text style={[styles.error, { color: theme.danger }]}>{setupError}</Text> : null}
      {resolution === null && !setupError && owner ? <ActivityIndicator color={theme.accent} /> : null}
      {resolution && !resolution.ok ? <WarningBox>{resolution.reason}</WarningBox> : null}
      {recordError ? <WarningBox>{recordError}</WarningBox> : null}
      {recordsUnreadable ? (
        <Button
          title="Reset recovery records"
          variant="destructive"
          onPress={() =>
            Alert.alert(
              tx('Reset recovery records?'),
              tx('The unreadable records on this device are cleared. Nothing on-chain changes: guardians stay installed and owners stay as they are. Records you backed up off-device can be imported again.'),
              [
                { text: tx('Cancel'), style: 'cancel' },
                { text: tx('Reset'), style: 'destructive', onPress: () => void resetRecoveryRecords().then(reload, reload) },
              ],
            )
          }
        />
      ) : null}
      {resolution?.ok ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Guardians</T></Text>
          {status === null ? <ActivityIndicator color={theme.accent} /> : null}
          {status && !configured ? (
            <>
              <Text style={[styles.hint, { color: theme.text }]}><T>No guardians are set up for this account.</T></Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}><T>{GUARDIANS_TRADE_OFF}</T></Text>
              <Button title="Set up guardians" onPress={() => startForm(false)} disabled={readiness !== null} />
            </>
          ) : null}
          {status && configured && set ? (
            <>
              <Text style={[styles.ok, { color: status.state.active ? theme.text : theme.danger }]}>
                {status.state.active
                  ? tx('Guardians are installed and can recover this account.')
                  : tx('Guardians are only partly installed on-chain (recovery would not work). Remove them and set them up again.')}
              </Text>
              {isHeirRecord(entry) ? (
                // One set per account (inheritance.ts): an heir set is managed on the Inheritance screen,
                // where removal also vetoes the takeovers it knows about.
                <>
                  <WarningBox>{INHERITANCE_RISK_STATEMENT}</WarningBox>
                  <Text style={[styles.hint, { color: theme.text }]}><T>{HEIRS_ON_GUARDIANS_NOTE}</T></Text>
                  <GuardianSetView set={set} labelFor={labelFor} title="Heirs" memberNoun="Heir" />
                  <Button title="Open Inheritance (demonstration)" variant="secondary" onPress={() => navigation.navigate('Inheritance')} />
                </>
              ) : (
                <>
                  <GuardianSetView set={set} labelFor={labelFor} />
                  <GuardianExposureWarning set={set} labelFor={labelFor} />
                  <Text style={[styles.hint, { color: theme.textMuted }]}><T>{GUARDIANS_AUDIT_NOTE}</T></Text>
                  <Button
                    title="Change guardians (renew)"
                    variant="secondary"
                    onPress={() => startForm(true)}
                    disabled={readiness !== null}
                  />
                  <Button title="Remove guardians" variant="destructive" onPress={() => void onRemoveQuote()} />
                </>
              )}
            </>
          ) : null}

          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Recovery proposals (veto)</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PROPOSAL_DISCOVERY_NOTE}</T></Text>
          {proposals.length === 0 ? <Text style={[styles.hint, { color: theme.textMuted }]}><T>None watched.</T></Text> : null}
          {proposals.map((p) => {
            const left = p.state?.status === 'approved' ? Math.max(0, p.state.validAfter - now) : null;
            return (
              <Card key={p.hash} layout={recoveryCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
                <InfoRow label="Proposal id" value={p.hash} monoValue />
                {p.newOwner ? <InfoRow label="Proposed new owner" value={p.newOwner} monoValue /> : null}
                <Text style={[styles.ok, { color: p.canVeto ? theme.danger : theme.text }]}>{p.text}</Text>
                {left !== null && left > 0 ? (
                  <Text style={[styles.hint, { color: theme.text }]}>{t('guardians.timeLeft', { delay: formatDuration(left) })}</Text>
                ) : null}
                {p.canVeto ? (
                  <Button
                    title="Veto"
                    accessibilityLabel={t('guardians.vetoA11y', { id: p.hash.slice(0, 10) })}
                    variant="destructive"
                    onPress={() => void onVetoQuote(p.hash)}
                  />
                ) : null}
                <Button
                  title="Stop watching"
                  accessibilityLabel={t('guardians.stopA11y', { id: p.hash.slice(0, 10) })}
                  variant="secondary"
                  onPress={() => void removeWatchedProposal(chain, resolution.account, p.hash).then(reload, reload)}
                />
              </Card>
            );
          })}
          <PasteOrScan
            value={watchInput}
            onChange={setWatchInput}
            label="Paste a recovery request or a proposal id (0x…)"
            placeholder="Request text or a 0x… id"
            rationale="Scan the recovery request your guardian showed you."
          />
          <Button title="Watch this proposal" variant="secondary" disabled={!watchInput.trim() || !entry} onPress={onWatch} />

          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Recovery record</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>{RECOVERY_RECORD_NOTE}</T></Text>
          {entry ? (
            <>
              <Text style={[styles.hint, { color: entry.exportedAt ? theme.text : theme.danger }]}>
                {entry.exportedAt
                  ? `Backed up off-device ${localDateLabel(entry.exportedAt)}.`
                  : tx('Not backed up since its last change.')}
              </Text>
              {status?.recordCheck ? (
                status.recordCheck.ok ? (
                  <Text style={[styles.ok, { color: theme.success }]}><T>Matches the chain ✓</T></Text>
                ) : (
                  <>
                    <WarningBox>{t('guardians.differs', { problems: status.recordCheck.problems.join('; ') })}</WarningBox>
                    <Button
                      title="Update record from chain"
                      variant="secondary"
                      onPress={() => {
                        if (!bundle) return;
                        syncRecordGuardiansFromChain(bundle.node, chain, resolution.account).then(reload, (e: unknown) =>
                          Alert.alert(tx('Not updated'), e instanceof Error ? e.message : String(e)),
                        );
                      }}
                    />
                  </>
                )
              ) : null}
              <Button title="Back up the recovery record" variant="secondary" onPress={() => setPhase('backup')} />
            </>
          ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>No record for this account on this device. Import it on the Recover screen (Settings → Guardians (social
              recovery) → Recover an account with guardians).</T>
            </Text>
          )}
          <Button title="Refresh" variant="secondary" onPress={reload} />
        </>
      ) : null}
      {owner && activeAccount?.imported ? (
        // An imported key's account: owner changes from or to an imported
        // key are refused (recovery.ts OWNER_ROTATION_IMPORTED_REFUSAL), so
        // the button is not offered at all.
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Owner key</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>{OWNER_ROTATION_IMPORTED_NOT_OFFERED}</T></Text>
        </>
      ) : owner ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Owner key</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {resolution?.ok && resolution.kind === 'recovered'
              ? tx('This recovered account is controlled by this account’s key. You can hand it to another of your accounts (for example the one you normally use); the address stays the same.')
              : tx('Hand this Kernel account to the key of another of your accounts. The address stays the same; the current key stops working for it. Unfinished owner changes are also finished there.')}
          </Text>
          <Button title="Change owner…" variant="secondary" onPress={() => navigation.navigate('OwnerRotation')} />
        </>
      ) : null}
    </Screen>
  );
}

/**
 * The active account's guardian context: its AA bundle from the verified
 * configuration (with the owner, so a recovered or 7702 account gets its own
 * bundle), whether guardians can live there, and the contacts network id.
 */
async function loadGuardianContext(
  owner: string,
  accountIndex: number,
  caip2: string,
  chainId: bigint,
): Promise<{ bundle: AaClientBundle | null; resolution: GuardianAccountResolution; contactsNetworkId: string }> {
  const endpoint = await getEndpoint(EVM_CHAIN_ID);
  if (!endpoint?.url) throw new Error('No RPC endpoint is configured for this network.');
  const config = await getAaConfig(caip2);
  let bundle: AaClientBundle;
  try {
    bundle = createAaClientFromConfig(config, { nodeUrl: endpoint.url, chainId, accountIndex, ownerAddress: owner });
  } catch (e) {
    return {
      bundle: null,
      resolution: {
        ok: false,
        reason: `${e instanceof Error ? e.message : String(e)} Guardians need a verified bundler and a deployed Kernel v3.3 account.`,
      },
      contactsNetworkId: endpoint.network.chainId,
    };
  }
  return { bundle, resolution: await resolveGuardianAccount(bundle, owner), contactsNetworkId: endpoint.network.chainId };
}


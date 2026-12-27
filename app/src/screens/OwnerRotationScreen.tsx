import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AsyncStorage } from '../wallet/store-keys';
import { ActivityIndicator, Alert, Linking, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { KernelRecoveryMetadata } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, TestNetworksOnlyCard, WarningBox, screenStyle, switchColors } from '../components';
import {
  GuardianSetView,
  InfoRow,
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
  type AaChainConfig,
  type AaClientBundle,
} from '../wallet/aa';
import { AaDepositNote } from '../components/AaDepositNote';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../wallet/pre-prompt-guard';
import {
  OWNER_ROTATION_EXPLANATION,
  OWNER_ROTATION_OLD_KEY_WARNING,
  RECOVERED_NOT_DERIVABLE_NOTE,
  RECOVERY_RECORD_NOTE,
  checkOwnerRotationTarget,
  evmAccountPath,
  finalizeOwnerRotation,
  getRecoveryRecord,
  listPendingOwnerRotations,
  markRecordExported,
  prepareOwnerRotationQuote,
  recordExport,
  resolveOwnerRotationAccount,
  submitOwnerRotation,
  waitAndFinalizeOwnerRotation,
  type OwnerRotationOutcome,
  type OwnerRotationQuote,
  type OwnerRotationResolution,
  type PendingOwnerRotation,
  type WalletOwnerAccount,
} from '../wallet/recovery';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import { cardStyle } from '../ui/card-style';

type Props = NativeStackScreenProps<RootStackParamList, 'OwnerRotation'>;

type Phase = 'overview' | 'quoting' | 'confirm' | 'sending' | 'progress';

interface Progress {
  userOpHash: string;
  rotation: OwnerRotationQuote;
  previous: KernelRecoveryMetadata | null;
  recordError: string | null;
  outcome: OwnerRotationOutcome | null;
  receiptTx: string | null;
}

/**
 * "Change owner" (phase 8 follow-up): hands the active account's DEPLOYED
 * Kernel v3.3 account — derived from this account, or a recovered account
 * attached to it — to the EVM key of ANOTHER account of this wallet. The
 * in-app form of scripts/testnet/kernel-rotate-owner.mjs: one root operation
 * running the engine's ownerRotationCalls (and, if chosen, the guardian
 * removal), through the normal smart-account confirm (bundler estimate gate,
 * network badge, fee, biometric gate, signWith(current owner), sendAa). After
 * inclusion the owner is re-read on-chain, the recovery record gets the
 * owner-rotation entry, and the account is attached to the new owner's
 * account (../wallet/recovery.ts finalizeOwnerRotation). Refused: SimpleAccount,
 * EIP-7702 upgrades, undeployed and foreign-owned accounts, a new owner that is
 * the current owner, a guardian, or not one of this wallet's accounts.
 */
export function OwnerRotationScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const { accounts, activeAccount, accountList, signWith, switchAccount } = useWallet();
  const { evmChain } = usePrefs();
  const evm = accounts.find((a) => a.chainId === EVM_CHAIN_ID) ?? null;
  const owner = evm?.address ?? null;
  const ownerPath = evm?.path ?? null;
  const symbol = evmChain.displaySymbol;
  const chain = evmChain.caip2;
  // Mainnet readiness (config/readiness.ts): owner changes are test-network
  // only. Status reads and finishing an owner change already sent stay
  // available; recovery.ts refuses a new owner change too.
  const readiness = readinessGate('owner-rotation', chain);

  const [bundle, setBundle] = useState<AaClientBundle | null>(null);
  const [config, setConfig] = useState<AaChainConfig | null>(null);
  const [resolution, setResolution] = useState<OwnerRotationResolution | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingOwnerRotation[]>([]);
  const [pendingNote, setPendingNote] = useState<string | null>(null);
  const [target, setTarget] = useState<WalletOwnerAccount | null>(null);
  const [removeGuardians, setRemoveGuardians] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('overview');
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [rotation, setRotation] = useState<OwnerRotationQuote | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [backupMeta, setBackupMeta] = useState<KernelRecoveryMetadata | null>(null);

  useEffect(() => {
    navigation.setOptions({ title: tx('Change owner') });
  }, [navigation]);

  /**
   * Every account of this wallet from the recovery phrase with an EVM key:
   * the only allowed new owners. Imported accounts are left out (ADR D9):
   * the phrase does not back up their keys, so the smart account could be
   * lost with this phone (recovery.ts refuses them as targets too).
   */
  const walletOwners = useMemo<WalletOwnerAccount[]>(
    () =>
      accountList
        .filter((a) => a.evmAddress && !a.imported)
        .map((a) => ({ index: a.index, name: a.name, address: a.evmAddress!, path: evmAccountPath(a.index) })),
    [accountList],
  );

  const setup = useCallback(() => {
    if (!owner || !activeAccount) return;
    (async () => {
      const endpoint = await getEndpoint(EVM_CHAIN_ID);
      if (!endpoint?.url) throw new Error('No RPC endpoint is configured for this network.');
      const cfg = await getAaConfig(chain);
      const pend = await listPendingOwnerRotations(chain, walletOwners);
      let b: AaClientBundle | null = null;
      let r: OwnerRotationResolution;
      try {
        b = createAaClientFromConfig(cfg, {
          nodeUrl: endpoint.url,
          chainId: BigInt(evmChain.chainIdDecimal),
          accountIndex: activeAccount.index,
          ownerAddress: owner,
        });
        r = await resolveOwnerRotationAccount(b, owner);
      } catch (e) {
        r = {
          ok: false,
          reason: `${e instanceof Error ? e.message : String(e)} Changing the owner needs a verified bundler and a deployed Kernel v3.3 account.`,
        };
      }
      return { b, cfg, r, pend };
    })().then(
      ({ b, cfg, r, pend }) => {
        setSetupError(null);
        setBundle(b);
        setConfig(cfg);
        setResolution(r);
        setPending(pend);
      },
      (e: unknown) => setSetupError(e instanceof Error ? e.message : String(e)),
    );
  }, [owner, activeAccount, chain, evmChain.chainIdDecimal, walletOwners]);
  useEffect(setup, [setup]);

  const account = resolution?.ok ? resolution.account : null;
  const guardianSet = resolution?.ok ? resolution.state.set : null;
  const guardiansPresent = resolution?.ok
    ? resolution.state.validationInstalled || resolution.state.validatorInitialized || resolution.state.recoveryRouted
    : false;

  /** Local refusal per candidate (no network), shown under each choice. */
  const refusalFor = useCallback(
    (w: WalletOwnerAccount): string | null =>
      account && owner && config
        ? checkOwnerRotationTarget({
            account,
            currentOwner: owner,
            newOwner: w.address,
            walletOwners,
            guardians: guardianSet?.guardians ?? null,
            config,
          })
        : null,
    [account, owner, config, walletOwners, guardianSet],
  );

  const describe = (e: unknown) =>
    (bundle ? describeAaError(e, { accountType: bundle.accountType, deployed: true }) : null) ?? describeSendError(e, symbol, symbol);

  const nameOf = (address: string): string | null =>
    walletOwners.find((w) => w.address.toLowerCase() === address.toLowerCase())?.name ?? null;

  // ------------------------------------------------------------ actions

  const onReview = async () => {
    if (!bundle || !owner || !activeAccount || !config || !target) return;
    setFormError(null);
    setPhase('quoting');
    try {
      const q = await prepareOwnerRotationQuote(bundle, {
        ownerAddress: owner,
        ownerIndex: activeAccount.index,
        ownerPath,
        newOwner: target,
        walletOwners,
        removeGuardians,
        chain,
        config,
      });
      setRotation(q);
      setPhase('confirm');
    } catch (e) {
      const { title, detail } = describe(e);
      setFormError(`${title}\n${detail}`);
      setPhase('overview');
    }
  };

  /**
   * The owner change, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns the confirm's buttons
   * are disabled and a second tap starts nothing; the busy line shows while
   * the bundler check ('bundler') and then the checks after it ('final') run, before
   * the device prompt.
   */
  const onConfirmTap = () => void prePrompt.guard.run((step) => onConfirm(step));
  const onConfirm = async (step: PrePromptStep) => {
    const r = rotation;
    if (!r || !bundle || !owner || !config) return;
    // The bundler's fee floor, BEFORE the device check (aa.ts
    // checkAaQuoteBeforeApproval): when it rose above the reviewed fees,
    // Review prices the change again, nothing approved.
    try {
      await checkAaQuoteBeforeApproval(bundle.bundler, r.quote);
    } catch (e) {
      const { title, detail } = describe(e);
      Alert.alert(title, detail);
      setRotation(null);
      setPhase('overview');
      return;
    }
    step('final');
    const auth = await requireLocalAuth('Approve changing the owner key');
    if (!auth.ok) {
      Alert.alert(tx('Not sent'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('sending');
    try {
      const { userOpHash, previous, recordError } = await submitOwnerRotation({
        rotation: r,
        chain,
        store: AsyncStorage,
        // The CURRENT owner key signs (root validator), only for the owner
        // EOA the quote was prepared for.
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(bundle, signer, q)),
      });
      setProgress({ userOpHash, rotation: r, previous, recordError, outcome: null, receiptTx: null });
      setPhase('progress');
      void waitAndFinalizeOwnerRotation({ bundle, rotation: r, userOpHash, chain, previous, config }).then(
        ({ receipt, outcome }) =>
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash ? { ...prev, outcome, receiptTx: receipt?.txHash ?? null } : prev,
          ),
        (e: unknown) =>
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? { ...prev, outcome: { state: 'unverified', problems: [e instanceof Error ? e.message : String(e)] } }
              : prev,
          ),
      );
    } catch (e) {
      const { title, detail } = describe(e);
      Alert.alert(title, detail);
      // The quote went out once and is used up (aa.ts
      // claimQuoteForSubmission): Review prices the change again.
      setRotation(null);
      setPhase('overview');
    }
  };

  const recheck = (p: { account: string; previousOwner: string; newOwner: WalletOwnerAccount; userOpHash: string | null; removeGuardians: boolean; previous?: KernelRecoveryMetadata | null }, abandon = false) => {
    if (!bundle || !config) return;
    finalizeOwnerRotation({
      node: bundle.node,
      chain,
      account: p.account,
      previousOwner: p.previousOwner,
      newOwner: p.newOwner,
      removeGuardians: p.removeGuardians,
      userOpHash: p.userOpHash,
      previous: p.previous ?? null,
      config,
      abandon,
    }).then(
      (outcome) => {
        setPendingNote(outcomeText(outcome, p.newOwner.name));
        if (progress && progress.rotation.account === p.account) setProgress({ ...progress, outcome });
        setup();
      },
      (e: unknown) => Alert.alert(tx('Not checked'), e instanceof Error ? e.message : String(e)),
    );
  };

  // ------------------------------------------------------------ render

  const header = (
    <>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {evmChain.label}
        {evmChain.testnet ? tx(' · TESTNET') : ''}
        {t('upgrade.chainId', { id: evmChain.chainIdDecimal })}
      </Text>
      <InfoRow label="Current owner (signs this change)" value={activeAccount?.name ?? tx('Account')} sub={owner} />
      {resolution?.ok ? (
        <InfoRow
          label={resolution.kind === 'recovered' ? 'Recovered Kernel account (address stays the same)' : 'Kernel smart account (address stays the same)'}
          value={resolution.account}
          sub={resolution.kind === 'recovered' ? localize(RECOVERED_NOT_DERIVABLE_NOTE) : null}
          monoValue
        />
      ) : null}
    </>
  );

  if (backupMeta) {
    const exp = recordExport(backupMeta);
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Back up the updated recovery record</T></Text>
        <Text style={[styles.hint, { color: theme.text }]}><T>{RECOVERY_RECORD_NOTE}</T></Text>
        <PayloadQr value={exp.qrValue} caption={t('guardians.recordCaptionFor', { account: backupMeta.account, bytes: exp.bytes })} />
        <RecordFileExportButton metadata={backupMeta} />
        <ShareActions text={exp.shareText} shareTitle="Recovery record" />
        <Button
          title="I saved it somewhere other than this phone"
          onPress={() => {
            markRecordExported(backupMeta.chainId, backupMeta.account).then(
              () => setBackupMeta(null),
              (err: unknown) => Alert.alert(tx('Not saved'), err instanceof Error ? err.message : String(err)),
            );
          }}
        />
        <Button title="Later" variant="secondary" onPress={() => setBackupMeta(null)} />
      </Screen>
    );
  }

  if (phase === 'progress' && progress) {
    const o = progress.outcome;
    const newName = progress.rotation.newOwner.name;
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.success }]}><T>Owner change sent to the bundler</T></Text>
        <InfoRow label="UserOperation hash" value={progress.userOpHash} monoValue />
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={progress.userOpHash} />
        {progress.recordError ? (
          <WarningBox>
            {t('rotation.recordNotUpdated', { error: progress.recordError })}
          </WarningBox>
        ) : null}
        {o === null ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Bundling… waiting for the receipt, then reading the owner on-chain.</T></Text>
          </View>
        ) : (
          <Text style={[styles.ok, { color: o.state === 'done' ? theme.success : o.state === 'pending' ? theme.text : theme.danger }]}>
            {outcomeText(o, newName)}
          </Text>
        )}
        {o?.state === 'done' && !o.recordCheck.ok ? (
          <WarningBox>{t('rotation.recordDiffers', { problems: o.recordCheck.problems.join('; ') })}</WarningBox>
        ) : null}
        {evmChain.explorerTxBase && (progress.receiptTx || (o?.state === 'done' && o.txHash)) ? (
          <Button
            title="View bundle transaction"
            variant="secondary"
            onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${progress.receiptTx ?? (o?.state === 'done' ? o.txHash : '')}`)}
          />
        ) : null}
        {o?.state === 'pending' || o?.state === 'unverified' ? (
          <Button
            title="Check again"
            variant="secondary"
            onPress={() =>
              recheck({
                account: progress.rotation.account,
                previousOwner: progress.rotation.currentOwner,
                newOwner: progress.rotation.newOwner,
                userOpHash: progress.userOpHash,
                removeGuardians: progress.rotation.removeGuardians,
                previous: progress.previous,
              })
            }
          />
        ) : null}
        {o?.state === 'done' ? (
          <>
            <WarningBox>
              Back up the updated recovery record now: it lists the new owner, and a wallet restored from your phrase may
              need it to find this account.
            </WarningBox>
            <Button
              title="Back up the recovery record"
              onPress={() => {
                getRecoveryRecord(chain, progress.rotation.account).then(
                  (e) => (e ? setBackupMeta(e.metadata) : Alert.alert(tx('No record'), tx('There is no recovery record for this account on this device.'))),
                  (err: unknown) => Alert.alert(tx('Not read'), err instanceof Error ? err.message : String(err)),
                );
              }}
            />
            <Button
              title={t('rotation.switchTo', { name: newName })}
              variant="secondary"
              onPress={() => void switchAccount(progress.rotation.newOwner.index)}
            />
          </>
        ) : null}
        <Button
          title="Done"
          variant="secondary"
          onPress={() => {
            setProgress(null);
            setRotation(null);
            setPhase('overview');
            setup();
          }}
        />
      </Screen>
    );
  }

  if ((phase === 'confirm' || phase === 'sending') && rotation) {
    const q = rotation.quote;
    const callCount = rotation.calls.length;
    return (
      <Screen style={screenStyle(theme)} layout={recoveryContent}>
        <RecoveryNetworkBadge label={evmChain.label} testnet={evmChain.testnet} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Change the owner key?</T></Text>
        {header}
        <InfoRow label="Current owner (stops working for this account)" value={rotation.currentOwner} sub={nameOf(rotation.currentOwner)} monoValue />
        <InfoRow
          label="New owner (one of your accounts)"
          value={rotation.newOwner.address}
          sub={`${rotation.newOwner.name} · ${rotation.newOwner.path}`}
          monoValue
        />
        <WarningBox>{OWNER_ROTATION_OLD_KEY_WARNING}</WarningBox>
        {rotation.removeGuardians ? (
          <Text style={[styles.hint, { color: theme.text }]}>
            <T>The guardians are removed in the same operation: afterwards nobody can recover this account with guardians,
            and they can no longer sign messages as the account.</T>
          </Text>
        ) : rotation.guardians ? (
          <>
            <Text style={[styles.hint, { color: theme.text }]}>
              <T>The guardians stay as they are. Together they can still replace the owner — including the new one.</T>
            </Text>
            <GuardianSetView set={rotation.guardians} />
          </>
        ) : null}
        {rotation.attach ? (
          <Text style={[styles.hint, { color: theme.text }]}>
            {rotation.newOwnerOwnSmartAccount
              ? t('rotation.attachOwnSmart', { name: rotation.newOwner.name, smart: rotation.newOwnerOwnSmartAccount })
              : t('rotation.attach', { name: rotation.newOwner.name })}
          </Text>
        ) : (
          <Text style={[styles.hint, { color: theme.text }]}>
            {t('rotation.ownSmart', { name: rotation.newOwner.name })}
          </Text>
        )}
        <InfoRow
          label="Operation"
          value={
            rotation.removeGuardians
              ? t('rotation.opWithGuardians', { count: callCount })
              : tx('2 calls from your account to the owner validator: onUninstall, then onInstall(new owner)')
          }
          sub={tx('Signed by the current owner key as the account\'s root validator.')}
        />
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
            <Button title="Change owner" variant="destructive" onPress={onConfirmTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                setRotation(null);
                setPhase('overview');
              }}
            />
          </>
        )}
      </Screen>
    );
  }

  // ------------------------------------------------------------ overview
  return (
    <Screen style={screenStyle(theme)} layout={recoveryContent} keyboardShouldPersistTaps="handled">
      {readiness ? <TestNetworksOnlyCard feature={readiness.feature} hint={readiness.hint} style={cardStyle(recoveryCard)} titleStyle={styles.ok} bodyStyle={styles.hint} hintStyle={styles.hint} /> : null}
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Change the owner key</T></Text>
      {header}
      {OWNER_ROTATION_EXPLANATION.map((line) => (
        <Text key={line} style={[styles.hint, { color: theme.text }]}>
          {line}
        </Text>
      ))}
      {!owner ? <Text style={[styles.error, { color: theme.danger }]}><T>No Ethereum address for this account.</T></Text> : null}
      {setupError ? <WarningBox>{setupError}</WarningBox> : null}
      {resolution === null && !setupError && owner ? <ActivityIndicator color={theme.accent} /> : null}
      {resolution && !resolution.ok ? <WarningBox>{resolution.reason}</WarningBox> : null}

      {pending.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Unfinished owner changes</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>The app was closed before these were confirmed. Check reads the owner on-chain and finishes the change (or
            tells you it is still pending).</T>
          </Text>
          {pending.map((p) => (
            <Card key={p.account} layout={recoveryCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
              <InfoRow label="Account" value={p.account} monoValue />
              <InfoRow label="From" value={p.previousOwner} sub={nameOf(p.previousOwner)} monoValue />
              <InfoRow label="To" value={p.newOwner.address} sub={p.newOwner.name} monoValue />
              <Button
                title="Check and finish"
                variant="secondary"
                disabled={!bundle}
                onPress={() => recheck({ ...p, removeGuardians: false })}
              />
              <Button
                title="Forget (only if it never went through)"
                variant="secondary"
                disabled={!bundle}
                onPress={() =>
                  Alert.alert(
                    tx('Forget this owner change?'),
                    tx('Only allowed while the chain still shows the previous owner. The recovery record goes back to the previous owner.'),
                    [
                      { text: tx('Keep'), style: 'cancel' },
                      { text: tx('Forget'), style: 'destructive', onPress: () => recheck({ ...p, removeGuardians: false }, true) },
                    ],
                  )
                }
              />
            </Card>
          ))}
          {pendingNote ? <Text style={[styles.hint, { color: theme.text }]}>{pendingNote}</Text> : null}
        </>
      ) : pendingNote ? (
        <Text style={[styles.hint, { color: theme.text }]}>{pendingNote}</Text>
      ) : null}

      {resolution?.ok ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>New owner</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>Choose which of your accounts’ keys will own this account.</T></Text>
          {walletOwners.map((w) => {
            const refusal = refusalFor(w);
            const chosen = target?.index === w.index;
            const isCurrent = owner !== null && w.address.toLowerCase() === owner.toLowerCase();
            return (
              <Card key={w.index} layout={recoveryCard} style={{ backgroundColor: theme.card, borderColor: chosen ? theme.accent : theme.border }}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>
                  {chosen ? '✓ ' : ''}
                  {w.name}
                  {isCurrent ? tx(' (current owner)') : ''}
                </Text>
                <Text selectable style={[styles.mono, { color: theme.textMuted }]}>
                  {w.address}
                </Text>
                {refusal && !isCurrent ? <Text style={[styles.hint, { color: theme.textMuted }]}>{refusal}</Text> : null}
                {!refusal ? (
                  <Button
                    title={chosen ? 'Chosen' : 'Make this the new owner'}
                    selected={chosen}
                    accessibilityLabel={t('rotation.makeA11y', { name: w.name })}
                    variant={chosen ? 'primary' : 'secondary'}
                    onPress={() => setTarget(w)}
                    disabled={readiness !== null}
                  />
                ) : null}
              </Card>
            );
          })}
          {walletOwners.length < 2 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>This wallet has only one account. Add another account (Settings → Accounts) to hand this account to it.</T>
            </Text>
          ) : null}
          {guardiansPresent ? (
            <View style={styles.toggleRow}>
              <Text style={[styles.toggleLabel, { color: theme.text }]}>
                <T>Also remove the guardians in the same operation (otherwise they stay unchanged and can still replace the
                new owner)</T>
              </Text>
              <Switch {...switchColors(theme)}
                accessibilityLabel={tx('Also remove the guardians in the same operation')}
                value={removeGuardians}
                onValueChange={setRemoveGuardians}
              />
            </View>
          ) : null}
          {formError ? <WarningBox>{formError}</WarningBox> : null}
          {phase === 'quoting' ? (
            <View style={styles.center}>
              <ActivityIndicator color={theme.accent} />
              <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the account and asking the bundler…</T></Text>
            </View>
          ) : (
            <Button title="Review" disabled={!target || readiness !== null} onPress={() => void onReview()} />
          )}
        </>
      ) : null}
      <Button title="Refresh" variant="secondary" onPress={setup} />
    </Screen>
  );
}

function outcomeText(o: OwnerRotationOutcome, newName: string): string {
  switch (o.state) {
    case 'done':
      return (
        o.txHash ? t('rotation.outcome.done', { name: newName }) : t('rotation.outcome.doneNoHash', { name: newName })
      );
    case 'pending':
      return tx('Not confirmed yet: the chain still shows the previous owner. It may still be included; check again later.');
    case 'failed':
      return o.detail;
    case 'other-owner':
      return t('rotation.outcome.otherOwner', { owner: o.owner });
    case 'unverified':
      return t('rotation.outcome.unverified', { problems: o.problems.join('; ') });
  }
}


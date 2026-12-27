import React, { useCallback, useEffect, useState } from 'react';
import { AsyncStorage } from '../wallet/store-keys';
import { ActivityIndicator, Alert, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { layout, radius, space, typeScale } from '../theme-tokens';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { KERNEL_WEBAUTHN_VALIDATOR } from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, ImportedKeyNotice, screenStyle, TestNetworksOnlyCard, WarningBox } from '../components';
import { useTheme, type Theme } from '../theme';
import { getEndpoint } from '../config/networks';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import { formatUnits } from '../wallet/balances';
import { EVM_CHAIN_ID, describeSendError } from '../wallet/send';
import {
  aaGasEstimateField,
  aaQuoteHasPrePromptEstimate,
  checkAaQuoteBeforeApproval,
  createAaClientFromConfig,
  describeAaError,
  getAaConfig,
  notifyAaOperationSent,
  sendAa,
  summarizeAaReceipt,
  type AaClientBundle,
  type AaSendQuote,
} from '../wallet/aa';
import { AaDepositNote } from '../components/AaDepositNote';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../wallet/pre-prompt-guard';
import { loadPasskeyNative } from '../wallet/passkey-native';
import { readinessGate } from '../config/readiness';
import {
  PASSKEY_AUDIT_NOTE,
  PASSKEY_EXPLANATION,
  PASSKEY_OS_CLEANUP_NOTE,
  PASSKEY_SELF_CALL_RISK,
  PASSKEY_WIPE_NOTE,
  createPasskeyBundle,
  finalizePasskeyInstall,
  finalizePasskeyRemove,
  installPasskey,
  makePasskeyAssert,
  passkeyRecordForAccount,
  passkeyStatusText,
  passkeyTestCalls,
  passkeyUserName,
  preparePasskeyCalls,
  preparePasskeyInstall,
  preparePasskeyRemove,
  readPasskeyStatus,
  reconcilePasskeyRecord,
  registerPasskey,
  removePasskey,
  resetPasskeys,
  resolvePasskeyAccount,
  sendPasskeyCalls,
  type PasskeyAccountResolution,
  type PasskeyBundle,
  type PasskeyChainStatus,
  type PasskeyGate,
  type PasskeyInstallPlan,
  type PasskeyNative,
  type PasskeyRecord,
  type PasskeyRegistration,
} from '../wallet/passkeys';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import type { ScreenLayout } from '../ui/screen-style';
import type { CardLayout } from '../ui/card-style';

type Props = NativeStackScreenProps<RootStackParamList, 'Passkey'>;

type Phase =
  | 'main'
  | 'registering'
  | 'quoting'
  | 'confirm-install'
  | 'confirm-test'
  | 'confirm-remove'
  | 'sending'
  | 'progress';

interface Progress {
  kind: 'install' | 'test' | 'remove';
  userOpHash: string;
  state: 'pending' | 'done' | 'failed' | 'timeout';
  txHash: string | null;
  detail: string | null;
}

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  // Polyfilled from expo-crypto in src/polyfills.ts (first import of the app).
  globalThis.crypto.getRandomValues(out);
  return out;
}

const short = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-8)}`;

/**
 * Passkey (phase 8 item 3, app half): add, test and remove a device passkey
 * as an ADDITIONAL signer on the active account's deployed Kernel v3.3 smart
 * account on the active EVM chain. See ../wallet/passkeys.ts for the rules:
 * the install and the removal are ordinary ROOT-signed smart-account
 * operations through the normal confirm idioms (bundler estimate gate,
 * network badge, fee, biometric gate, signWith with expectAddress = the
 * owner EOA, sendAa); the test operation is signed by the passkey alone
 * through the platform prompt and never touches the owner key. Adding and
 * testing need the native module and a configured rpId (the gate note is
 * shown otherwise); removing an installed passkey needs only the recovery
 * phrase, so it works everywhere.
 */
export function PasskeyScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const { accounts, activeAccount, signWith } = useWallet();
  const { evmChain } = usePrefs();
  const owner = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  const symbol = evmChain.displaySymbol;
  // Mainnet readiness (config/readiness.ts): passkeys are test-network only.
  // Status reads and removal stay available; passkeys.ts refuses the
  // install, the test operation and dApp signatures too.
  const readiness = readinessGate('passkeys', evmChain.caip2);

  const [gate, setGate] = useState<PasskeyGate | null>(null);
  const [native, setNative] = useState<PasskeyNative | null>(null);
  const [bundle, setBundle] = useState<AaClientBundle | null>(null);
  const [resolution, setResolution] = useState<PasskeyAccountResolution | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [record, setRecord] = useState<PasskeyRecord | null>(null);
  const [status, setStatus] = useState<PasskeyChainStatus | null>(null);
  const [phase, setPhase] = useState<Phase>('main');
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingInstall, setPendingInstall] = useState<{ registration: PasskeyRegistration; plan: PasskeyInstallPlan } | null>(null);
  const [pendingTest, setPendingTest] = useState<{ pbundle: PasskeyBundle; quote: AaSendQuote } | null>(null);
  const [pendingRemove, setPendingRemove] = useState<AaSendQuote | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);

  useEffect(() => {
    navigation.setOptions({ title: tx('Passkey') });
  }, [navigation]);

  useEffect(() => {
    loadPasskeyNative().then(
      (r) => {
        setGate(r.gate);
        setNative(r.native);
      },
      (e: unknown) =>
        setGate({ ok: false, kind: 'native-missing', reason: e instanceof Error ? e.message : String(e) }),
    );
  }, []);

  const account = resolution?.ok ? resolution.account : null;

  const setup = useCallback(() => {
    if (!owner || !activeAccount) return;
    loadPasskeyContext(owner, activeAccount.index, evmChain.caip2, BigInt(evmChain.chainIdDecimal)).then(
      (ctx) => {
        setSetupError(null);
        setBundle(ctx.bundle);
        setResolution(ctx.resolution);
      },
      (e: unknown) => setSetupError(e instanceof Error ? e.message : String(e)),
    );
  }, [owner, activeAccount, evmChain.caip2, evmChain.chainIdDecimal]);
  useEffect(setup, [setup]);

  const reloadStatus = useCallback(() => {
    if (!account || !bundle) return;
    passkeyRecordForAccount(evmChain.caip2, account).then(
      (r) => {
        setRecord(r);
        if (!r) {
          void readPasskeyStatus(bundle.node, account, null).then(setStatus);
          return;
        }
        // A receipt wait that ended early leaves 'installing'; the chain decides.
        reconcilePasskeyRecord(bundle.node, r, AsyncStorage).then(
          (out) => {
            setRecord(out.record);
            setStatus(out.status);
          },
          () => void readPasskeyStatus(bundle.node, account, r).then(setStatus),
        );
      },
      () => setRecord(null),
    );
  }, [account, bundle, evmChain.caip2]);
  useEffect(reloadStatus, [reloadStatus]);

  const describe = (e: unknown) => {
    const { title, detail } =
      describeAaError(e, { accountType: 'kernel-v3.3', deployed: true }) ?? describeSendError(e, symbol, symbol);
    return `${title}\n${detail}`;
  };

  // ------------------------------------------------------------ actions

  const onAdd = async () => {
    if (!gate?.ok || !native || !bundle || !account || !owner || !activeAccount) return;
    setActionError(null);
    setPhase('registering');
    let registration: PasskeyRegistration;
    try {
      registration = await registerPasskey(native, {
        rpId: gate.rpId,
        challenge: randomBytes(32),
        userId: randomBytes(16),
        userName: passkeyUserName(activeAccount.name, account, evmChain.label),
        excludeIds: record ? [record.credentialId] : [],
      });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
      setPhase('main');
      return;
    }
    setPhase('quoting');
    try {
      const plan = await preparePasskeyInstall(bundle, owner, account, registration);
      setPendingInstall({ registration, plan });
      setPhase('confirm-install');
    } catch (e) {
      // The platform already created the passkey; it is unused until installed.
      setActionError(`${describe(e)}\n\n${PASSKEY_OS_CLEANUP_NOTE}`);
      setPhase('main');
    }
  };

  /**
   * Adding the passkey, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns the confirm's buttons
   * are disabled and a second tap starts nothing; the busy line shows while
   * the bundler check ('bundler') and then the checks after it ('final') run, before
   * the device prompt.
   */
  const onInstallTap = () => void prePrompt.guard.run((step) => onInstall(step));
  const onInstall = async (step: PrePromptStep) => {
    const p = pendingInstall;
    if (!p || !bundle || !account || !owner || !activeAccount || !gate?.ok) return;
    // The bundler's fee floor, BEFORE the device check (aa.ts
    // checkAaQuoteBeforeApproval): when it rose above the reviewed fees, the
    // same registration is quoted again, nothing approved.
    try {
      await checkAaQuoteBeforeApproval(bundle.bundler, p.plan.quote);
    } catch (e) {
      Alert.alert(tx('Not added'), describe(e));
      setPendingInstall(null);
      setPhase('quoting');
      try {
        const plan = await preparePasskeyInstall(bundle, owner, account, p.registration);
        setPendingInstall({ registration: p.registration, plan });
        setPhase('confirm-install');
      } catch (requoteError) {
        setActionError(`${describe(requoteError)}\n\n${PASSKEY_OS_CLEANUP_NOTE}`);
        setPhase('main');
      }
      return;
    }
    step('final');
    const auth = await requireLocalAuth('Approve adding this passkey to your smart account');
    if (!auth.ok) {
      Alert.alert(tx('Not added'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('sending');
    try {
      const { record: saved, userOpHash } = await installPasskey({
        plan: p.plan,
        registration: p.registration,
        chain: evmChain.caip2,
        account,
        owner,
        accountIndex: activeAccount.index,
        rpId: gate.rpId,
        store: AsyncStorage,
        // The OWNER key signs the install (root validator), only for the
        // owner EOA the quote was prepared for.
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(bundle, signer, q)),
      });
      setPendingInstall(null);
      setProgress({ kind: 'install', userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void finalizePasskeyInstall(bundle, saved, AsyncStorage).then(
        ({ receipt, status: st }) =>
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? { ...prev, state: receipt.success === false ? 'failed' : 'done', txHash: receipt.txHash, detail: passkeyStatusText(st) }
              : prev,
          ),
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
    } catch (e) {
      Alert.alert(tx('Not added'), describe(e));
      // The quote went out once and is used up (aa.ts
      // claimQuoteForSubmission): quote the same registration again, so the
      // confirm shows fresh fees instead of re-sending the old figures.
      setPendingInstall(null);
      setPhase('quoting');
      try {
        const plan = await preparePasskeyInstall(bundle, owner, account, p.registration);
        setPendingInstall({ registration: p.registration, plan });
        setPhase('confirm-install');
      } catch (requoteError) {
        setActionError(`${describe(requoteError)}\n\n${PASSKEY_OS_CLEANUP_NOTE}`);
        setPhase('main');
      }
    }
    reloadStatus();
  };

  const onTestQuote = async () => {
    if (!gate?.ok || !native || !bundle || !record) return;
    setActionError(null);
    setPhase('quoting');
    try {
      const pbundle = createPasskeyBundle(bundle, record, makePasskeyAssert(native, record));
      const quote = await preparePasskeyCalls(pbundle, passkeyTestCalls(record), { displayTo: record.owner });
      setPendingTest({ pbundle, quote });
      setPhase('confirm-test');
    } catch (e) {
      setActionError(describe(e));
      setPhase('main');
    }
  };

  /**
   * The passkey test, under the pre-prompt guard (phase 28 item 1, as on the
   * Lend screen): from the tap until the handler returns the confirm's
   * buttons are disabled and a second tap starts nothing. Before the
   * platform passkey prompt, checkAaQuoteBeforeApproval reads the bundler's
   * fee floor and runs the bundler estimate the passkey quote carries
   * (passkeys.ts preparePasskeyCalls → aa.ts carryPrePromptEstimate), so an
   * impossible (zero) estimate is refused here with nothing signed, not
   * after the person answered the passkey prompt.
   */
  const onTestTap = () => void prePrompt.guard.run((step) => onTest(step));
  const onTest = async (step: PrePromptStep) => {
    const t = pendingTest;
    if (!t) return;
    // The busy line names the bundler's gas estimate only when the check
    // really runs one (a passkey quote carries it since phase 28 item 1).
    step(aaQuoteHasPrePromptEstimate(t.quote) ? 'bundler' : 'final');
    try {
      await checkAaQuoteBeforeApproval(t.pbundle.bundler, t.quote);
    } catch (checkError) {
      Alert.alert(tx('Passkey test not sent'), describe(checkError));
      setPendingTest(null);
      setPhase('main');
      return;
    }
    step('final');
    // No app-level biometric gate here: the platform passkey prompt that
    // follows IS the user-verification step, and the validator rejects any
    // assertion without the UV flag on-chain.
    setPhase('sending');
    try {
      const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(t.pbundle, t.quote, {
        chain: t.pbundle.passkey.record.chain,
        sender: t.quote.sender,
        owner: t.pbundle.passkey.record.owner,
        bundler: t.pbundle.bundler,
        kind: 'other',
        resend: null,
      });
      // Accepted by the bundler: announce it once so Activity's pending card
      // lists it with "Check status" (phase 21 item 4). sendPasskeyCalls does
      // not go through aa.ts sendAa and announces nothing itself; the Send
      // screen's passkey path records its own operation (with its "Send
      // again" pre-fill), so the announcement lives here, not in
      // sendPasskeyCalls. A refused submit throws above and never gets here.
      notifyAaOperationSent({
        chain: t.pbundle.passkey.record.chain,
        userOpHash,
        sender: t.quote.sender,
        owner: t.pbundle.passkey.record.owner,
        bundler: t.pbundle.bundler,
        sentAt: Date.now(),
        kind: 'other',
        resend: null,
        // Pass p28-emu2: kept with the pending record when the stand-in was used.
        ...aaGasEstimateField(gasEstimateSource),
      });
      setPendingTest(null);
      setProgress({ kind: 'test', userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void t.pbundle.client.waitForReceipt(userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
        (raw) => {
          const s = summarizeAaReceipt(raw);
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash ? { ...prev, state: s.success === false ? 'failed' : 'done', txHash: s.txHash } : prev,
          );
        },
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
    } catch (e) {
      Alert.alert(tx('Passkey test not sent'), describe(e));
      // Used-up quote: back to the main view; "Test" quotes again.
      setPendingTest(null);
      setPhase('main');
    }
  };

  const onRemoveQuote = async () => {
    if (!bundle || !account || !owner) return;
    setActionError(null);
    setPhase('quoting');
    try {
      setPendingRemove(await preparePasskeyRemove(bundle, owner, account));
      setPhase('confirm-remove');
    } catch (e) {
      setActionError(describe(e));
      setPhase('main');
    }
  };

  /**
   * Removing the passkey, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns the confirm's buttons
   * are disabled and a second tap starts nothing; the busy line shows while
   * the bundler check ('bundler') and then the checks after it ('final') run, before
   * the device prompt.
   */
  const onRemoveTap = () => void prePrompt.guard.run((step) => onRemove(step));
  const onRemove = async (step: PrePromptStep) => {
    const quote = pendingRemove;
    if (!quote || !bundle || !account || !owner) return;
    // The bundler's fee floor, BEFORE the device check (see onInstall).
    try {
      await checkAaQuoteBeforeApproval(bundle.bundler, quote);
    } catch (e) {
      Alert.alert(tx('Not removed'), describe(e));
      setPendingRemove(null);
      setPhase('main');
      return;
    }
    step('final');
    const auth = await requireLocalAuth('Approve removing the passkey from your smart account');
    if (!auth.ok) {
      Alert.alert(tx('Not removed'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('sending');
    try {
      const { userOpHash } = await removePasskey({
        chain: evmChain.caip2,
        account,
        quote,
        store: AsyncStorage,
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(bundle, signer, q)),
      });
      setPendingRemove(null);
      setProgress({ kind: 'remove', userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void finalizePasskeyRemove(bundle, evmChain.caip2, account, userOpHash, AsyncStorage).then(
        ({ receipt, status: st, forgotten }) =>
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: receipt.success === false ? 'failed' : 'done',
                  txHash: receipt.txHash,
                  detail: forgotten ? t('passkey.removedForgotten', { note: localize(PASSKEY_OS_CLEANUP_NOTE) }) : passkeyStatusText(st),
                }
              : prev,
          ),
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
    } catch (e) {
      Alert.alert(tx('Not removed'), describe(e));
      // Used-up quote: back to the main view; "Remove" quotes again.
      setPendingRemove(null);
      setPhase('main');
    }
  };

  const onResetList = () => {
    Alert.alert(
      tx('Reset the saved passkey details?'),
        tx('This only clears what this device remembers. Passkeys installed in your smart accounts stay installed; remove them on this screen first if you no longer want them.'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        { text: tx('Reset'), style: 'destructive', onPress: () => void resetPasskeys().then(reloadStatus, reloadStatus) },
      ],
    );
  };

  // ------------------------------------------------------------ render

  const header = (
    <>
      <Text style={[styles.networkLine, { color: theme.textMuted }]}>
        {evmChain.label}
        {evmChain.testnet ? tx(' · TESTNET') : ''}
        {t('upgrade.chainId', { id: evmChain.chainIdDecimal })}
      </Text>
      <Row label={tx('Owner account (adds and removes the passkey)')} value={activeAccount?.name ?? tx('Account')} sub={owner} theme={theme} />
      <ImportedKeyNotice show={activeAccount?.imported === true} />
      {account ? <Row label={tx('Kernel smart account (address unchanged)')} value={account} mono theme={theme} /> : null}
    </>
  );

  if (phase === 'progress' && progress) {
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.success }]}>{t(progress.kind === 'install' ? 'passkey.sent.install' : progress.kind === 'remove' ? 'passkey.sent.remove' : 'passkey.sent.test')}</Text>
        <Text style={[styles.label, { color: theme.textMuted }]}><T>UserOperation hash</T></Text>
        <Text selectable style={[styles.monoText, { color: theme.text }]}>{progress.userOpHash}</Text>
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={progress.userOpHash} />
        {progress.kind === 'test' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>Signed by the passkey only; your recovery phrase was not used.</T></Text>
        ) : null}
        {progress.state === 'pending' ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Bundling… waiting for the receipt.</T></Text>
          </View>
        ) : null}
        {progress.state === 'done' ? (
          <Text style={[styles.ok, { color: theme.success }]}>
            {t('send.aa.included.succeeded')}
            {progress.detail ? ` ${progress.detail}.` : ''}
          </Text>
        ) : null}
        {progress.state === 'failed' ? (
          <WarningBox>Included, but the operation reverted.{progress.detail ? ` ${progress.detail}.` : ''}</WarningBox>
        ) : null}
        {progress.state === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Not included within two minutes. It may still be included; this screen reads the status from the chain.</T>
          </Text>
        ) : null}
        {progress.txHash && evmChain.explorerTxBase ? (
          <Button
            title="View bundle transaction"
            variant="secondary"
            onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${progress.txHash}`)}
          />
        ) : null}
        <Button
          title="Done"
          onPress={() => {
            setProgress(null);
            setPhase('main');
            reloadStatus();
          }}
        />
      </Screen>
    );
  }

  const feeRows = (q: AaSendQuote) => (
    <>
      <Row
        label={q.sponsored ? tx('Network fee') : tx('Max network fee (bundler estimate)')}
        value={q.sponsored ? tx('Sponsored — the account pays 0') : `${formatUnits(q.fee, 18, 18)} ${symbol}`}
        theme={theme}
      />
      <Row label={tx('Smart account balance')} value={`${formatUnits(q.senderBalance, 18, 18)} ${symbol}`} theme={theme} />
      <AaDepositNote fee={q.fee} deposit={q.deposit} sponsored={q.sponsored} symbol={symbol} />
      <Text style={[styles.ok, { color: theme.success }]}><T>Bundler gas estimate passed (eth_estimateUserOperationGas).</T></Text>
    </>
  );

  const busy = (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={theme.accent} />
      <Text style={[styles.hint, { color: theme.textMuted }]}><T>Signing and sending…</T></Text>
    </View>
  );

  if ((phase === 'confirm-install' || (phase === 'sending' && pendingInstall)) && pendingInstall) {
    const { registration, plan } = pendingInstall;
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Add this passkey to your smart account?</T></Text>
        {header}
        <Text style={[styles.hint, { color: theme.text }]}><T>{PASSKEY_EXPLANATION}</T></Text>
        <WarningBox>{PASSKEY_SELF_CALL_RISK}</WarningBox>
        {!evmChain.testnet ? <WarningBox>{PASSKEY_AUDIT_NOTE}</WarningBox> : null}
        <Row label={tx('Passkey public key (P-256)')} value={`x ${short('0x' + registration.publicKey.x.toString(16).padStart(64, '0'))}`} mono theme={theme} />
        <Row label={tx('Credential id')} value={registration.credentialIdB64} mono theme={theme} />
        <Row
          label={tx('Validator module')}
          value={KERNEL_WEBAUTHN_VALIDATOR.address}
          sub={t('passkey.validatorSub', { version: KERNEL_WEBAUTHN_VALIDATOR.version })}
          mono
          theme={theme}
        />
        <Row
          label={tx('Signature check')}
          value={plan.usePrecompiled ? tx('P-256 precompile (0x100) on this chain') : tx('Daimo P-256 verifier contract (no precompile here)')}
          sub={plan.usePrecompiled ? null : tx('Each passkey operation then costs roughly 315,000 more gas.')}
          theme={theme}
        />
        {registration.backupEligible ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Your phone may sync this passkey to your other devices (iCloud Keychain / Google Password Manager); any
            device that has it can sign for the smart account.</T>
          </Text>
        ) : null}
        <Row
          label={tx('Install operation')}
          value={t('passkey.install.value', { symbol })}
          sub={tx('Signed by your account key (recovery phrase) as the account\'s root validator.')}
          theme={theme}
        />
        {feeRows(plan.quote)}
        {phase === 'sending' ? (
          busy
        ) : (
          <>
            <Button title="Add passkey" onPress={onInstallTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Cancel"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                setPendingInstall(null);
                setActionError(PASSKEY_OS_CLEANUP_NOTE);
                setPhase('main');
              }}
            />
          </>
        )}
      </Screen>
    );
  }

  if ((phase === 'confirm-test' || (phase === 'sending' && pendingTest)) && pendingTest) {
    const q = pendingTest.quote;
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Test the passkey</T></Text>
        {header}
        <Row
          label={tx('Test operation')}
          value={t('passkey.test.value', { symbol })}
          sub={t('passkey.test.sub', { to: q.to })}
          theme={theme}
        />
        <Row label={tx('Signer')} value={tx('This phone\'s passkey (platform prompt follows)')} sub={tx('Your recovery phrase is not used.')} theme={theme} />
        {feeRows(q)}
        {phase === 'sending' ? (
          busy
        ) : (
          <>
            <Button title="Sign with passkey and send" onPress={onTestTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                setPendingTest(null);
                setPhase('main');
              }}
            />
          </>
        )}
      </Screen>
    );
  }

  if ((phase === 'confirm-remove' || (phase === 'sending' && pendingRemove)) && pendingRemove) {
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Remove the passkey</T></Text>
        {header}
        <Row
          label={tx('Operation')}
          value={tx('2 calls to your own account: uninstallValidation for the passkey validator, then revoke its access')}
          sub={tx('Signed by your account key (recovery phrase). Afterwards the passkey can no longer sign for this account.')}
          theme={theme}
        />
        {feeRows(pendingRemove)}
        {phase === 'sending' ? (
          busy
        ) : (
          <>
            <Button title="Remove passkey" variant="destructive" onPress={onRemoveTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                setPendingRemove(null);
                setPhase('main');
              }}
            />
          </>
        )}
      </Screen>
    );
  }

  const installedHere = status?.kind === 'active' && record?.localStatus === 'installed';
  const somethingOnChain = status?.kind === 'active' || status?.kind === 'other' || status?.kind === 'partial';
  return (
    <Screen style={screenStyle(theme)} layout={CONTENT}>
      {readiness ? <TestNetworksOnlyCard feature={readiness.feature} hint={readiness.hint} /> : null}
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Passkey (device biometrics signer)</T></Text>
      <Text style={[styles.hint, { color: theme.text }]}><T>{PASSKEY_EXPLANATION}</T></Text>
      {gate && !gate.ok ? <WarningBox>{gate.reason}</WarningBox> : null}
      {header}
      <WarningBox>{PASSKEY_SELF_CALL_RISK}</WarningBox>
      <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PASSKEY_AUDIT_NOTE}</T></Text>
      {!owner ? <Text style={[styles.error, { color: theme.danger }]}><T>No Ethereum address for this account.</T></Text> : null}
      {setupError ? <Text style={[styles.error, { color: theme.danger }]}>{setupError}</Text> : null}
      {resolution === null && !setupError && owner ? <ActivityIndicator color={theme.accent} /> : null}
      {resolution && !resolution.ok ? <WarningBox>{resolution.reason}</WarningBox> : null}
      {actionError ? <WarningBox>{actionError}</WarningBox> : null}
      {phase === 'registering' || phase === 'quoting' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {phase === 'registering' ? tx('Waiting for the passkey prompt…') : tx('Reading the account and asking the bundler…')}
          </Text>
        </View>
      ) : null}
      {resolution?.ok && phase === 'main' ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Status</T></Text>
          <Text style={[styles.status, { color: installedHere ? theme.success : theme.text }]}>
            {status ? passkeyStatusText(status) : tx('Reading status…')}
          </Text>
          {record ? (
            <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
              <Row label={tx('Credential id')} value={record.credentialId} mono theme={theme} />
              <Row label={tx('Relying party (rpId)')} value={record.rpId} theme={theme} />
              <Row
                label={tx('Added')}
                value={new Date(record.createdAt).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')}
                sub={t('passkey.localState', { state: record.localStatus, verifier: record.usePrecompiled ? t('passkey.localState.precompile') : t('passkey.localState.daimo') })}
                theme={theme}
              />
            </Card>
          ) : null}
          {status?.kind === 'none' ? (
            <Button title="Add passkey" onPress={() => void onAdd()} disabled={!gate?.ok || !native || readiness !== null} />
          ) : null}
          {installedHere ? (
            <Button title="Test passkey" variant="secondary" onPress={() => void onTestQuote()} disabled={!gate?.ok || !native || readiness !== null} />
          ) : null}
          {somethingOnChain ? <Button title="Remove passkey" variant="destructive" onPress={() => void onRemoveQuote()} /> : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>{PASSKEY_WIPE_NOTE}</T></Text>
          <Button title="Refresh status" variant="secondary" onPress={reloadStatus} />
          <Button title="Reset saved passkey details" variant="secondary" onPress={onResetList} />
        </>
      ) : null}
    </Screen>
  );
}

/**
 * The active account's passkey context: its AA bundle (from the verified
 * configuration, with the owner so an EIP-7702-upgraded account is
 * recognised and refused) and whether a passkey can live there.
 */
async function loadPasskeyContext(
  owner: string,
  accountIndex: number,
  caip2: string,
  chainId: bigint,
): Promise<{ bundle: AaClientBundle | null; resolution: PasskeyAccountResolution }> {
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
        reason: `${e instanceof Error ? e.message : String(e)} Passkeys need a verified bundler and a deployed Kernel v3.3 account.`,
      },
    };
  }
  return { bundle, resolution: await resolvePasskeyAccount(bundle, owner) };
}

function NetworkBadge({ label, testnet, theme }: { label: string; testnet: boolean; theme: Theme }) {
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

function Row({
  label,
  value,
  sub = null,
  mono: monoFont,
  theme,
}: {
  label: string;
  value: string;
  sub?: string | null;
  mono?: boolean;
  theme: Theme;
}) {
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <Text style={[styles.rowLabel, { color: theme.textMuted }]}>{label}</Text>
      <Text selectable style={[styles.rowValue, { color: theme.text }, monoFont ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null]}>
        {value}
      </Text>
      {sub ? (
        <Text selectable style={[styles.rowSub, { color: theme.textMuted }]}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };
const CARD: CardLayout = { borderRadius: radius.lg, padding: space.md, gap: layout.cardGap };

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  title: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },
  sectionTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight, marginTop: 8 },
  networkLine: { fontSize: typeScale.footnote.fontSize },
  label: { fontSize: typeScale.footnote.fontSize, fontWeight: '600', marginTop: 4 },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  ok: { fontSize: typeScale.body.fontSize, fontWeight: '600' },
  status: { fontSize: typeScale.body.fontSize, fontWeight: '600' },
  error: { fontSize: typeScale.callout.fontSize, lineHeight: 20 },
  monoText: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },
  badge: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  badgeText: { fontSize: typeScale.footnote.fontSize, fontWeight: '700', textAlign: 'center' },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 8, gap: 2 },
  rowLabel: { fontSize: typeScale.caption.fontSize, fontWeight: '600' },
  rowValue: { fontSize: typeScale.body.fontSize },
  rowSub: { fontSize: typeScale.caption.fontSize, lineHeight: 17 },
});

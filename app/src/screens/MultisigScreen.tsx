import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { httpTransport, type JsonRpcTransport } from '@shiba-wallet/chains-evm';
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
} from '../components/RecoveryViews';
import { pickRecordFile } from '../components/RecordFileActions';
import { useTheme } from '../theme';
import { T } from '../i18n/T';
import { localize, t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import { readinessGate } from '../config/readiness';
import { MULTISIG_UNVERIFIED_NETWORK_NOTE, multisigNetworkVerified, recordMultisigNetworkCheck } from '../config/evm-chain';
import { getEndpoint } from '../config/networks';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import { formatBalanceDisplay, formatUnits, parseUnits } from '../wallet/balances';
import { EVM_CHAIN_ID, validateRecipient } from '../wallet/send';
import { removalPendingFailure, removalPendingSentence } from '../wallet/pending-transactions';
import { listTokens } from '../wallet/tokens';
import {
  aaErc20TransferCalls,
  getAaConfig,
  waitForAaReceipt,
  type AaClientBundle,
  type AaSendQuote,
} from '../wallet/aa';
import {
  MAX_MULTISIG_COSIGNERS,
  MULTISIG_DEPLOY_NOTE,
  MULTISIG_DEPOSIT_NOTE,
  MULTISIG_DEPOSIT_ROW_LABEL,
  MULTISIG_FRESH_DEPLOY_NOTE,
  MULTISIG_PHRASE_SIGNER_ONLY,
  MULTISIG_SCAN_APPROVAL_NOTE,
  MULTISIG_SCAN_APPROVAL_RATIONALE,
  MULTISIG_SCAN_APPROVAL_TITLE,
  MULTISIG_SCAN_RECORD_NOTE,
  MULTISIG_SCAN_RECORD_RATIONALE,
  MULTISIG_SCAN_RECORD_TITLE,
  MULTISIG_SCAN_REQUEST_NOTE,
  MULTISIG_SCAN_REQUEST_RATIONALE,
  MULTISIG_SCAN_REQUEST_TITLE,
  MULTISIG_TITLE,
  MultisigAuthCancelledError,
  REMOVE_MULTISIG_TITLE,
  addMultisigApproval,
  asSentence,
  buildMultisigConfig,
  checkMultisigNetwork,
  chooseMultisigIndex,
  cosignWithGate,
  createMultisigRecord,
  describeMultisigCall,
  encodeMultisigRequestPayload,
  exportMultisigAccount,
  importMultisigRecord,
  listMultisigCosignerApprovals,
  listMultisigRecords,
  multisigAddressFor,
  multisigDisplayName,
  multisigConfigOf,
  multisigExportFileName,
  multisigExposureLine,
  multisigFileRefusal,
  multisigFileText,
  multisigFundsLine,
  multisigNotReadyHint,
  multisigOperationCalls,
  multisigPreviewNote,
  multisigRequestShareText,
  multisigRiskTarget,
  multisigShapeLabel,
  multisigSubmitApprovalsLine,
  multisigSubmitErrorText,
  multisigWeightProgress,
  parseMultisigAccountImport,
  prepareMultisigRequest,
  prepareMultisigSubmission,
  readMultisigFunds,
  recordMultisigOutcome,
  refreshMultisigDeployment,
  refreshMultisigListDeployments,
  removeMultisigMessage,
  removeMultisigRecord,
  reviewMultisigRequestAsCosigner,
  saveMultisigOperation,
  submitMultisigWithGate,
  type KnownToken,
  type MultisigConfigCheck,
  type MultisigCosignedEntry,
  type MultisigCosignReview,
  type MultisigCosignerDraft,
  type MultisigFunds,
  type MultisigLastQuote,
  type MultisigOperationRecord,
  type MultisigRecord,
  type OwnAccount,
} from '../wallet/multisig';
import { BalanceChangePreview } from '../components/BalanceChangePreview';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../wallet/pre-prompt-guard';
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
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import { cardStyle } from '../ui/card-style';

type Phase =
  | 'list'
  | 'create'
  | 'create-review'
  | 'detail'
  | 'send-form'
  | 'collect'
  | 'confirm'
  | 'sending'
  | 'progress'
  | 'import'
  | 'import-review'
  | 'cosign-input'
  | 'cosign-review'
  | 'cosign-done';

interface Progress {
  userOpHash: string;
  state: 'pending' | 'done' | 'timeout';
  success: boolean | null;
  txHash: string | null;
}

const NATIVE = 'native';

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
  // or one where checkMultisigNetwork passed this session (recorded below).
  // (The counter only re-renders the screen after a check is recorded.)
  const [, setNetworkCheckNonce] = useState(0);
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

  const [phase, setPhase] = useState<Phase>('list');
  // Phase 27 item 2: the submit confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [records, setRecords] = useState<MultisigRecord[]>([]);
  // Requests this phone approved as a co-signer on this network (History).
  const [cosigned, setCosigned] = useState<MultisigCosignedEntry[]>([]);
  // Balance and EntryPoint deposit per multisig address (each null when unreadable).
  const [funds, setFunds] = useState<Record<string, MultisigFunds>>({});
  const [nodeUrl, setNodeUrl] = useState<string | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<(KnownToken & { assetId: string })[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form.
  const [localWeight, setLocalWeight] = useState('1');
  const [cosigners, setCosigners] = useState<MultisigCosignerDraft[]>([{ address: '', weight: '1' }]);
  const [threshold, setThreshold] = useState('2');
  const [nameInput, setNameInput] = useState('');
  const [reviewed, setReviewed] = useState<(MultisigConfigCheck & { ok: true }) | null>(null);

  // Detail / operations.
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [chainNote, setChainNote] = useState<string | null>(null);
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [asset, setAsset] = useState<string>(NATIVE);
  const [op, setOp] = useState<MultisigOperationRecord | null>(null);
  const [approvalInput, setApprovalInput] = useState('');
  const [submission, setSubmission] = useState<{ bundle: AaClientBundle; quote: AaSendQuote } | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  // The last accepted quote per operation, for the funding figure when a
  // later estimate is refused with AA21 (multisigFundingFigure).
  const [lastQuote, setLastQuote] = useState<(MultisigLastQuote & { recordId: number }) | null>(null);

  // Import and co-sign.
  const [importInput, setImportInput] = useState('');
  const [importParsed, setImportParsed] = useState<ReturnType<typeof parseMultisigAccountImport> | null>(null);
  const [cosignInput, setCosignInput] = useState('');
  const [cosignReview, setCosignReview] = useState<MultisigCosignReview | null>(null);
  const [cosignPayload, setCosignPayload] = useState<string | null>(null);

  const selected = records.find((r) => r.id === selectedId) ?? null;
  const node = useMemo<JsonRpcTransport | null>(() => (nodeUrl ? httpTransport(nodeUrl) : null), [nodeUrl]);

  useEffect(() => {
    navigation.setOptions({ title: localize(MULTISIG_TITLE) });
  }, [navigation]);

  useEffect(() => {
    getEndpoint(EVM_CHAIN_ID).then(
      (endpoint) => {
        if (!endpoint?.url) setSetupError('No RPC endpoint is configured for this network.');
        else {
          setSetupError(null);
          setNodeUrl(endpoint.url);
        }
      },
      (e: unknown) => setSetupError(e instanceof Error ? e.message : String(e)),
    );
    listTokens(chain).then(
      (list) =>
        setTokens(
          list.flatMap((t) =>
            t.assetId.namespace === 'erc20'
              ? [{ assetId: `erc20:${t.assetId.reference}`, contract: t.assetId.reference, symbol: t.symbol, decimals: t.decimals }]
              : [],
          ),
        ),
      () => setTokens([]),
    );
  }, [chain]);

  const reload = useCallback(async () => {
    const list = await listMultisigRecords(chain);
    setRecords(list);
    setCosigned(await listMultisigCosignerApprovals({ chain }));
    if (node) {
      const entries = await Promise.all(list.map(async (r) => [r.address, await readMultisigFunds(node, r.address)] as const));
      setFunds(Object.fromEntries(entries));
    }
    return list;
  }, [chain, node]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      reload()
        .then(async (list) => {
          // The list's "deployed / not deployed yet" follows the chain, not
          // only the record (finding 3 of the item 3 emulator pass): one
          // eth_getCode read per record still stored as not deployed; a
          // deployment found is stored and the list re-read. A failed read
          // keeps the stored facts and never blocks the list.
          if (!node || !active) return;
          const changed = await refreshMultisigListDeployments(node, list);
          if (changed.length > 0 && active) await reload();
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      return () => {
        active = false;
      };
    }, [reload, setError, node]),
  );

  const symbolFor = (assetKey: string) => (assetKey === NATIVE ? nativeSymbol : tokens.find((t) => t.assetId === assetKey)?.symbol ?? '');
  const readinessCard = readiness ? (
    <TestNetworksOnlyCard feature={readiness.feature} hint={readiness.hint} style={cardStyle(recoveryCard)} titleStyle={styles.ok} bodyStyle={styles.hint} hintStyle={styles.hint} />
  ) : null;
  const badge = <RecoveryNetworkBadge label={evmChain.label} testnet={evmChain.testnet} />;
  // Rendered by each phase ABOVE its actions (never below Back, where it was
  // off-screen; finding 6 of the 2026-10-10 emulator pass).
  const errorBox = error ? <WarningBox>{error}</WarningBox> : null;
  const formatNative = (wei: bigint) => `${formatBalanceDisplay(wei, 18)} ${nativeSymbol}`;

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  /**
   * Re-reads the account on-chain (refreshMultisigDeployment: a deployment
   * the record did not know yet is stored) and shows the result, so the
   * detail view never keeps a stale "Not deployed yet".
   */
  const refreshChainNote = (record: MultisigRecord) => {
    if (!node) return;
    refreshMultisigDeployment(node, record).then(
      ({ note }) => {
        setChainNote(note);
        void reload().catch(() => undefined);
      },
      (e: unknown) => setChainNote(t('multisig.detail.chainReadFailed', { error: e instanceof Error ? e.message : String(e) })),
    );
  };

  const openDetail = (record: MultisigRecord) => {
    setSelectedId(record.id);
    setError(null);
    setChainNote(null);
    setOp(record.operations.find((o) => o.status === 'collecting') ?? null);
    setPhase('detail');
    refreshChainNote(record);
  };

  // ---------------------------------------------------------------------
  // Create
  // ---------------------------------------------------------------------
  const onReviewCreate = () => {
    setError(null);
    if (!phraseSigner) {
      setError(MULTISIG_PHRASE_SIGNER_ONLY);
      return;
    }
    const check = buildMultisigConfig({ localSigner: phraseSigner, localWeight, cosigners, threshold }, ownAccounts);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setReviewed(check);
    setPhase('create-review');
  };

  /** Runs the multisig network check on the active endpoint and remembers a pass for this session. */
  const onCheckNetwork = async () => {
    if (!node) return;
    setBusy(true);
    setError(null);
    try {
      const problems = await checkMultisigNetwork(node, chain);
      recordMultisigNetworkCheck(chain, problems);
      setNetworkCheckNonce((n) => n + 1);
      if (problems.length > 0) throw new Error(problems.join(' '));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const onCreate = async () => {
    if (!reviewed || !phraseSigner || !node) return;
    setBusy(true);
    setError(null);
    try {
      const problems = await checkMultisigNetwork(node, chain);
      recordMultisigNetworkCheck(chain, problems);
      setNetworkCheckNonce((n) => n + 1);
      if (problems.length > 0) throw new Error(problems.join(' '));
      const record = await createMultisigRecord({ chain, config: reviewed.config, localSigner: phraseSigner, name: nameInput });
      await reload();
      setReviewed(null);
      setCosigners([{ address: '', weight: '1' }]);
      setNameInput('');
      openDetail(record);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------
  // Operations (submitting side)
  // ---------------------------------------------------------------------
  const onBuildRequest = async () => {
    if (!selected || !node) return;
    setError(null);
    const to = validateRecipient(EVM_CHAIN_ID, recipient);
    if (!to.ok) {
      setError(to.error);
      return;
    }
    let calls;
    try {
      if (asset === NATIVE) {
        calls = [{ to: to.normalized, value: parseUnits(amount, 18), data: new Uint8Array(0) }];
      } else {
        const token = tokens.find((t) => t.assetId === asset);
        if (!token) throw new Error('Choose a token tracked on this network.');
        calls = aaErc20TransferCalls(token.contract, to.normalized, parseUnits(amount, token.decimals));
      }
    } catch (e) {
      fail(e);
      return;
    }
    setBusy(true);
    try {
      const built = await prepareMultisigRequest({ record: selected, calls, node, nativeSymbol, tokens });
      await reload();
      setOp(built);
      setApprovalInput('');
      setPhase('collect');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Adds one approval from pasted, scanned or file text: the same
   * addMultisigApproval (signature recovered and checked against the signer
   * set for this exact request) whatever the text came from. Throws.
   */
  const addApproval = async (text: string) => {
    if (!selected || !op) return;
    setError(null);
    const { op: next } = addMultisigApproval(selected, op, text);
    await saveMultisigOperation(selected.id, next);
    setOp(next);
    setApprovalInput('');
    await reload();
  };

  const onAddApproval = async (text: string) => {
    try {
      await addApproval(text);
    } catch (e) {
      fail(e);
    }
  };

  const onPickApprovalFile = () => pickInto(addApproval);

  const onQuote = async () => {
    if (!selected || !op || !nodeUrl) return;
    setError(null);
    setBusy(true);
    try {
      const config = await getAaConfig(chain);
      if (!config.bundlerUrl) throw new Error('No bundler is configured for this network (Settings → Account Abstraction).');
      const prepared = await prepareMultisigSubmission({ record: selected, op, nodeUrl, bundlerUrl: config.bundlerUrl });
      setLastQuote({ recordId: selected.id, requestId: op.requestId, fee: prepared.quote.fee, amount: prepared.quote.amount });
      setSubmission(prepared);
      setPhase('confirm');
    } catch (e) {
      setError(await submitErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  /**
   * The quote / submit error for the selected operation
   * (multisigSubmitErrorText): the funding advice only for funding refusals,
   * and on an AA21 the figure from the last accepted quote of this operation
   * (or the recorded figures) with the balance and deposit read just now.
   */
  const submitErrorText = async (e: unknown): Promise<string> => {
    if (!selected || !op) return e instanceof Error ? e.message : String(e);
    const last = lastQuote && lastQuote.recordId === selected.id && lastQuote.requestId === op.requestId ? lastQuote : null;
    const current = node ? await readMultisigFunds(node, selected.address) : null;
    return multisigSubmitErrorText(e, { record: selected, deploys: op.deploys, symbol: nativeSymbol, lastQuote: last, funds: current });
  };

  /**
   * "Approve and submit", under the pre-prompt guard (phase 27 item 2, as
   * on the Lend screen). submitMultisigWithGate runs the bundler check
   * (checkAaQuoteBeforeApproval) and then asks requireAuth; the confirm
   * stays on screen meanwhile, with its buttons disabled and the busy line
   * ('bundler', then 'final' just before the prompt), and a second tap
   * starts nothing. The spinner ('sending') replaces it once the device
   * prompt is approved (before this item it replaced it at the tap, with no
   * line, and two taps in one frame could both start).
   */
  const onSubmitTap = () => void prePrompt.guard.run((step) => onSubmit(step));
  const onSubmit = async (step: PrePromptStep) => {
    if (!selected || !op || !submission) return;
    setError(null);
    const requireLocalAuthAfterChecks = async (title: string) => {
      step('final');
      const auth = await requireLocalAuth(title);
      if (auth.ok) {
        // Pass p28-emu5 finding 2: the 'approved' line is drawn before the
        // signing key is prepared (pre-prompt-guard.ts afterDeviceApproval).
        await afterDeviceApproval(step);
        setPhase('sending');
      }
      return auth;
    };
    try {
      const { userOpHash } = await submitMultisigWithGate({
        record: selected,
        op,
        bundle: submission.bundle,
        quote: submission.quote,
        requireAuth: requireLocalAuthAfterChecks,
        signWith,
      });
      setProgress({ userOpHash, state: 'pending', success: null, txHash: null });
      setPhase('progress');
      await reload();
      const submitted = selected;
      const requestId = op.requestId;
      waitForAaReceipt(submission.bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
        async ({ summary }) => {
          await recordMultisigOutcome(submitted.id, requestId, summary).catch(() => undefined);
          // A deploying operation's receipt: read the account again now, so
          // the detail view says "Deployed" when the user goes back.
          const list = await reload().catch(() => null);
          refreshChainNote(list?.find((r) => r.id === submitted.id) ?? submitted);
          setProgress((p) => (p && p.userOpHash === userOpHash ? { ...p, state: 'done', success: summary.success, txHash: summary.txHash } : p));
        },
        () => setProgress((p) => (p && p.userOpHash === userOpHash ? { ...p, state: 'timeout' } : p)),
      );
    } catch (e) {
      setSubmission(null);
      if (e instanceof MultisigAuthCancelledError) {
        Alert.alert(tx('Not sent'), e.message);
        setPhase('collect');
        return;
      }
      setError(await submitErrorText(e));
      setPhase('collect');
    }
  };

  // ---------------------------------------------------------------------
  // Import and co-sign
  // ---------------------------------------------------------------------
  /** Reads an account record from pasted, scanned or file text (the same parser for all three). Throws. */
  const reviewImport = (text: string) => {
    setError(null);
    setImportParsed(parseMultisigAccountImport(text));
    setPhase('import-review');
  };

  const onReviewImport = (text: string) => {
    try {
      reviewImport(text);
    } catch (e) {
      setError(asSentence(e instanceof Error ? e.message : String(e)));
    }
  };

  const onImport = async () => {
    if (!importParsed || !node) return;
    setBusy(true);
    setError(null);
    try {
      if (importParsed.chain !== chain) {
        throw new Error(t('multisig.import.otherChain', { chainId: importParsed.facts.chainId }));
      }
      const problems = await checkMultisigNetwork(node, chain);
      recordMultisigNetworkCheck(chain, problems);
      setNetworkCheckNonce((n) => n + 1);
      if (problems.length > 0) throw new Error(problems.join(' '));
      const record = await importMultisigRecord(importParsed, ownAccounts);
      await reload();
      setImportInput('');
      setImportParsed(null);
      openDetail(record);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Reads a signing request from pasted, scanned or file text with the same
   * checks for all three (reviewMultisigRequestAsCosigner: the engine
   * re-derives the hashes, the account address and the call data). Throws.
   */
  const reviewCosign = (text: string) => {
    setError(null);
    setCosignReview(
      reviewMultisigRequestAsCosigner(text, { activeChain: chain, activeAddress: phraseSigner, ownAccounts, records, nativeSymbol, tokens }),
    );
    setPhase('cosign-review');
  };

  const onReviewCosign = (text: string) => {
    try {
      reviewCosign(text);
    } catch (e) {
      setError(asSentence(e instanceof Error ? e.message : String(e)));
    }
  };

  const onCosign = async () => {
    if (!cosignReview) return;
    setError(null);
    setBusy(true);
    try {
      const { payload } = await cosignWithGate({ review: cosignReview, requireAuth: requireLocalAuth, signWith });
      setCosignPayload(payload);
      setPhase('cosign-done');
      // History now lists it ("Approved as co-signer: …").
      void reload().catch(() => undefined);
    } catch (e) {
      if (e instanceof MultisigAuthCancelledError) Alert.alert(tx('Not approved'), e.message);
      else fail(e);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Opens one .json file and hands its text to `accept` (the same reader as
   * pasted text). A file the checks refuse is reported as "This file was not
   * accepted. <reason>." (multisigFileRefusal).
   */
  const pickInto = async (accept: (text: string) => void | Promise<void>) => {
    setError(null);
    let picked: Awaited<ReturnType<typeof pickRecordFile>>;
    try {
      picked = await pickRecordFile();
    } catch (e) {
      // A read failure (e.g. Expo Go denying a cache copy) must show the plain
      // refusal sentence, never the raw native rejection (finding 1).
      setError(multisigFileRefusal(e));
      return;
    }
    if (!picked) return;
    try {
      await accept(multisigFileText(picked.text, picked));
    } catch (e) {
      setError(multisigFileRefusal(e));
    }
  };

  const scanError = (message: string) => setError(asSentence(message));

  const back = (to: Phase) => (
    <Button
      title="Back"
      variant="secondary"
      onPress={() => {
        setError(null);
        setPhase(to);
      }}
    />
  );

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
        <Text style={[styles.hint, { color: theme.text }]}>{localize(MULTISIG_FRESH_DEPLOY_NOTE)}</Text>
        {phraseSigner ? (
          <InfoRow
            label={tx('This wallet’s signer (the active account)')}
            value={phraseSigner}
            spokenValue={spokenShortAddress(phraseSigner)}
            sub={activeAccount?.name ?? null}
            monoValue
          />
        ) : (
          <WarningBox>{MULTISIG_PHRASE_SIGNER_ONLY}</WarningBox>
        )}
        <Text {...fieldLabel('local-weight', 'Weight of this wallet’s signer').label} style={[styles.hint, { color: theme.textMuted }]}><T>Weight of this wallet’s signer</T></Text>
        <TextInput
          {...fieldLabel('local-weight', 'Weight of this wallet’s signer').input}
          value={localWeight}
          onChangeText={setLocalWeight}
          keyboardType="number-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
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
            <Text {...fieldLabel(`cosigner-${i}-weight`, 'Weight').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel(`cosigner-${i}-weight`, 'Weight').text}</Text>
            <TextInput
              {...fieldLabel(`cosigner-${i}-weight`, 'Weight').input}
              value={c.weight}
              onChangeText={(text) => setCosigners((prev) => prev.map((x, j) => (j === i ? { ...x, weight: text } : x)))}
              keyboardType="number-pad"
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            {cosigners.length > 1 ? (
              <Button title={t('multisig.cosigner.remove', { n: i + 1 })} variant="secondary" onPress={() => setCosigners((prev) => prev.filter((_, j) => j !== i))} />
            ) : null}
          </Card>
        ))}
        {cosigners.length < MAX_MULTISIG_COSIGNERS ? (
          <Button title="Add a co-signer" variant="secondary" onPress={() => setCosigners((prev) => [...prev, { address: '', weight: '1' }])} />
        ) : null}
        <Text {...fieldLabel('threshold', 'Threshold: the combined weight every operation needs (at least two signers).').label} style={[styles.hint, { color: theme.textMuted }]}><T>Threshold: the combined weight every operation needs (at least two signers).</T></Text>
        <TextInput
          {...fieldLabel('threshold', 'Threshold: the combined weight every operation needs (at least two signers).').input}
          value={threshold}
          onChangeText={setThreshold}
          keyboardType="number-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        <Text {...fieldLabel('multisig-name', 'Name (optional)').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('multisig-name', 'Name (optional)').text}</Text>
        <TextInput
          {...fieldLabel('multisig-name', 'Name (optional)').input}
          value={nameInput}
          onChangeText={setNameInput}
          placeholder={tx('For example Family vault')}
          placeholderTextColor={theme.textMuted}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        {errorBox}
        <Button title="Review" onPress={onReviewCreate} disabled={readiness !== null || !phraseSigner} />
        {back('list')}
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
        <Text style={[styles.hint, { color: theme.text }]}>{localize(MULTISIG_FRESH_DEPLOY_NOTE)}</Text>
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
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MULTISIG_DEPLOY_NOTE)}</Text>
        {errorBox}
        {busy ? <ActivityIndicator color={theme.accent} /> : <Button title="Create this multisig" onPress={() => void onCreate()} disabled={readiness !== null || !preview || !node} />}
        {back('create')}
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
          label={localize(MULTISIG_DEPOSIT_ROW_LABEL)}
          value={held === undefined ? tx('Loading…') : held.deposit === null ? tx('Could not be read') : formatNative(held.deposit)}
          sub={localize(MULTISIG_DEPOSIT_NOTE)}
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
          <Button title="Continue the operation being approved" onPress={() => setPhase('collect')} />
        ) : null}
        {/* Only this wallet's signer builds operations: while another
            account (the multisig itself included) is active the button is
            not shown at all, next to the sentence saying which account to
            switch to (item 3 emulator finding 7d). */}
        {selected.localSigner.toLowerCase() === (phraseSigner ?? '').toLowerCase() ? (
          <Button
            title="New operation (send)"
            onPress={() => {
              const start = () => {
                setRecipient('');
                setAmount('');
                setAsset(NATIVE);
                setError(null);
                setPhase('send-form');
              };
              // Building a new request abandons any operation still collecting
              // approvals (and its approvals). Confirm first so it is never
              // discarded silently (finding 3).
              if (selected.operations.some((o) => o.status === 'collecting')) {
                Alert.alert(
                  tx('Start a new operation?'),
                  tx('The one you are collecting approvals for will be discarded.'),
                  [
                    { text: tx('Cancel'), style: 'cancel' },
                    { text: tx('Discard and start'), style: 'destructive', onPress: start },
                  ],
                );
              } else {
                start();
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
            Alert.alert(localize(REMOVE_MULTISIG_TITLE), `${removeMultisigMessage(selected)} ${removalPendingSentence()}`, [
              { text: tx('Cancel'), style: 'cancel' },
              {
                text: tx('Remove'),
                style: 'destructive',
                onPress: () => {
                  removeMultisigRecord(selected.id).then(
                    (pending) => {
                      // Phase 26 item 4: its pending-list entries went with it; a
                      // step that did not complete is named (the removal stands).
                      const failure = removalPendingFailure(pending);
                      if (failure) Alert.alert(failure.title, failure.body);
                      setSelectedId(null);
                      setPhase('list');
                      void reload();
                    },
                    fail,
                  );
                },
              },
            ])
          }
        />
        {back('list')}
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
          {selected.deployed.deployed ? '' : ` ${localize(MULTISIG_DEPLOY_NOTE)}`}
        </Text>
        <View style={styles.toggleRow}>
          {[NATIVE, ...tokens.map((t) => t.assetId)].map((key) => (
            <Button key={key} title={symbolFor(key)} variant="secondary" selected={asset === key} onPress={() => setAsset(key)} />
          ))}
        </View>
        <Text {...fieldLabel('op-recipient', 'Recipient address').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('op-recipient', 'Recipient address').text}</Text>
        <TextInput
          {...fieldLabel('op-recipient', 'Recipient address').input}
          value={recipient}
          onChangeText={setRecipient}
          placeholder={tx('Recipient (0x…)')}
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        <Text {...fieldLabel('op-amount', t('multisig.field.amountIn', { symbol: symbolFor(asset) })).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('op-amount', t('multisig.field.amountIn', { symbol: symbolFor(asset) })).text}</Text>
        <TextInput
          {...fieldLabel('op-amount', t('multisig.field.amountIn', { symbol: symbolFor(asset) })).input}
          value={amount}
          onChangeText={setAmount}
          placeholder="0.0"
          placeholderTextColor={theme.textMuted}
          keyboardType="decimal-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        {errorBox}
        {busy ? <ActivityIndicator color={theme.accent} /> : <Button title="Build the signing request" onPress={() => void onBuildRequest()} disabled={readiness !== null || !node} />}
        {back('detail')}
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
        {op.deploys ? <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MULTISIG_DEPLOY_NOTE)}</Text> : null}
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
          title={MULTISIG_SCAN_APPROVAL_TITLE}
          rationale={MULTISIG_SCAN_APPROVAL_RATIONALE}
          note={MULTISIG_SCAN_APPROVAL_NOTE}
          onComplete={(text) => void onAddApproval(text)}
          onError={scanError}
        />
        {/* A visible caption and a short placeholder (phase 22): the placeholder
            no longer repeats the field's name, so a screen reader says it once. */}
        <Text {...fieldLabel('approval-paste', 'Paste a co-signer’s approval (or a 65-byte signature from another wallet)').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('approval-paste', 'Paste a co-signer’s approval (or a 65-byte signature from another wallet)').text}</Text>
        <TextInput
          {...fieldLabel('approval-paste', 'Paste a co-signer’s approval (or a 65-byte signature from another wallet)').input}
          value={approvalInput}
          onChangeText={setApprovalInput}
          placeholder={tx('Approval text or a 0x… signature')}
          placeholderTextColor={theme.textMuted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
        />
        <Button title="Add approval" variant="secondary" disabled={!approvalInput.trim()} onPress={() => void onAddApproval(approvalInput)} />
        <Button title="Add an approval from a file" variant="secondary" onPress={() => void onPickApprovalFile()} />
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>3. Submit</T></Text>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <Button title="Review and submit" onPress={() => void onQuote()} disabled={!p.ready || readiness !== null || !nodeUrl} />
        )}
        {!p.ready ? <Text style={[styles.hint, { color: theme.textMuted }]}>{multisigNotReadyHint(p)}</Text> : null}
        {back('detail')}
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
              onPress={() => {
                setSubmission(null);
                setPhase('collect');
              }}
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
          onPress={() => {
            setSubmission(null);
            setProgress(null);
            // Re-open from the stored record and read the account on-chain
            // again (finding 5: a stale "Not deployed yet" after a deploying
            // operation).
            const id = selected.id;
            reload().then(
              (list) => openDetail(list.find((r) => r.id === id) ?? selected),
              () => openDetail(selected),
            );
          }}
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
          title={MULTISIG_SCAN_RECORD_TITLE}
          rationale={MULTISIG_SCAN_RECORD_RATIONALE}
          note={MULTISIG_SCAN_RECORD_NOTE}
          onComplete={onReviewImport}
          onError={scanError}
        />
        {/* A visible caption and a short placeholder (phase 22): the placeholder
            no longer repeats the field's name, so a screen reader says it once. */}
        <Text {...fieldLabel('record-paste', 'Paste the multisig record').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('record-paste', 'Paste the multisig record').text}</Text>
        <TextInput
          {...fieldLabel('record-paste', 'Paste the multisig record').input}
          value={importInput}
          onChangeText={setImportInput}
          placeholder={tx('Record text')}
          placeholderTextColor={theme.textMuted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
        />
        {errorBox}
        <Button title="Check the record" disabled={!importInput.trim()} onPress={() => onReviewImport(importInput)} />
        <Button title="Open a record file" variant="secondary" onPress={() => void pickInto(reviewImport)} />
        {back('list')}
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
        {back('import')}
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
          title={MULTISIG_SCAN_REQUEST_TITLE}
          rationale={MULTISIG_SCAN_REQUEST_RATIONALE}
          note={MULTISIG_SCAN_REQUEST_NOTE}
          onComplete={onReviewCosign}
          onError={scanError}
        />
        {/* A visible caption and a short placeholder (phase 22): the placeholder
            no longer repeats the field's name, so a screen reader says it once. */}
        <Text {...fieldLabel('request-paste', 'Paste the multisig signing request').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('request-paste', 'Paste the multisig signing request').text}</Text>
        <TextInput
          {...fieldLabel('request-paste', 'Paste the multisig signing request').input}
          value={cosignInput}
          onChangeText={setCosignInput}
          placeholder={tx('Request text')}
          placeholderTextColor={theme.textMuted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
        />
        {errorBox}
        <Button title="Review the request" disabled={!cosignInput.trim()} onPress={() => onReviewCosign(cosignInput)} />
        <Button title="Open a request file" variant="secondary" onPress={() => void pickInto(reviewCosign)} />
        {back('list')}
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
        {back('cosign-input')}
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
          onPress={() => {
            setCosignInput('');
            setCosignReview(null);
            setCosignPayload(null);
            setPhase('list');
          }}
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
        {localize(MULTISIG_TITLE)}
      </Text>
      <Text style={[styles.hint, { color: theme.text }]}>
        {tx('An account that needs several signers for every operation: this wallet’s account plus co-signers on other phones, each with a weight, and a threshold.')}{' '}
        {localize(MULTISIG_FRESH_DEPLOY_NOTE)}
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
          <WarningBox>{MULTISIG_UNVERIFIED_NETWORK_NOTE}</WarningBox>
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
        onPress={() => {
          setError(null);
          setPhase('create');
        }}
        disabled={readiness !== null || !networkVerified}
      />
      <Button
        title="Add a multisig from a record"
        variant="secondary"
        onPress={() => {
          setError(null);
          setPhase('import');
        }}
        disabled={readiness !== null}
      />
      <Button
        title="Approve a request (as a co-signer)"
        variant="secondary"
        onPress={() => {
          setError(null);
          setPhase('cosign-input');
        }}
        disabled={readiness !== null}
      />
      <MultisigRefusedFeatures />
    </>,
  );
}

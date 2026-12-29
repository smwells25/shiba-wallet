import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { httpTransport, type JsonRpcTransport } from '@shiba-wallet/chains-evm';
import { pickRecordFile } from '../../components/RecordFileActions';
import { t, translateIn, tx } from '../../i18n/index';
import { recordMultisigNetworkCheck } from '../../config/evm-chain';
import { getEndpoint } from '../../config/networks';
import { requireLocalAuth } from '../../wallet/biometric';
import { parseUnits } from '../../wallet/balances';
import { EVM_CHAIN_ID, validateRecipient } from '../../wallet/send';
import { removalPendingFailure } from '../../wallet/pending-transactions';
import { listTokens } from '../../wallet/tokens';
import { aaErc20TransferCalls, getAaConfig, waitForAaReceipt } from '../../wallet/aa';
import {
  MultisigAuthCancelledError,
  addMultisigApproval,
  asSentence,
  buildMultisigConfig,
  checkMultisigNetwork,
  cosignWithGate,
  createMultisigRecord,
  importMultisigRecord,
  listMultisigCosignerApprovals,
  listMultisigRecords,
  multisigFileRefusal,
  multisigFileText,
  multisigSubmitErrorText,
  parseMultisigAccountImport,
  prepareMultisigRequest,
  prepareMultisigSubmission,
  readMultisigFunds,
  recordMultisigOutcome,
  refreshMultisigDeployment,
  refreshMultisigListDeployments,
  removeMultisigRecord,
  reviewMultisigRequestAsCosigner,
  saveMultisigOperation,
  submitMultisigWithGate,
  type MultisigConfigCheck,
  type MultisigCosignedEntry,
  type MultisigCosignReview,
  type MultisigCosignerDraft,
  type MultisigFunds,
  type MultisigOperationRecord,
  type MultisigRecord,
  type OwnAccount,
} from '../../wallet/multisig';
import { usePrePromptGuard } from '../../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../../wallet/pre-prompt-guard';
import {
  MULTISIG_NATIVE,
  MULTISIG_PHASE_AFTER,
  addApproval as addApprovalStep,
  buildRequest,
  checkNetwork,
  collectingOperation,
  cosign,
  create,
  followListDeployments,
  importRecord,
  loadLists,
  quoteSubmission,
  readChainNote,
  readFileInto,
  recordAgain,
  removeRecord,
  requestCalls,
  reviewCreate,
  submit,
  submitErrorText,
  type MultisigPhase,
  type MultisigProgress,
  type MultisigQuoteSeen,
  type MultisigSignWith,
  type MultisigSubmission,
  type MultisigToken,
} from './multisig-flow';

/** What the screen hands the hook: the network and the accounts of the moment, and the wallet's signWith. */
export interface MultisigFlowInput {
  chain: string;
  nativeSymbol: string;
  /** The active account's address when it is one of this wallet's recovery-phrase accounts, else null. */
  phraseSigner: string | null;
  ownAccounts: OwnAccount[];
  signWith: MultisigSignWith;
}

/**
 * The Multisig screen's state and effects: the endpoint and the tracked
 * tokens of the network, the lists read on focus (and the deployments found
 * since), and the state of every view. The steps are in multisig-flow.ts;
 * bindMultisigActions binds them to this state.
 */
export function useMultisigFlow(input: MultisigFlowInput) {
  const { chain } = input;
  // The counter only re-renders the screen after a network check is recorded.
  const [, setNetworkCheckNonce] = useState(0);
  const [phase, setPhase] = useState<MultisigPhase>('list');
  // The submit confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [records, setRecords] = useState<MultisigRecord[]>([]);
  // Requests this phone approved as a co-signer on this network (History).
  const [cosigned, setCosigned] = useState<MultisigCosignedEntry[]>([]);
  // Balance and EntryPoint deposit per multisig address (each null when unreadable).
  const [funds, setFunds] = useState<Record<string, MultisigFunds>>({});
  const [nodeUrl, setNodeUrl] = useState<string | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<MultisigToken[]>([]);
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
  const [asset, setAsset] = useState<string>(MULTISIG_NATIVE);
  const [op, setOp] = useState<MultisigOperationRecord | null>(null);
  const [approvalInput, setApprovalInput] = useState('');
  const [submission, setSubmission] = useState<MultisigSubmission | null>(null);
  const [progress, setProgress] = useState<MultisigProgress | null>(null);
  // The last accepted quote per operation, for the funding figure when a
  // later estimate is refused with AA21 (multisigFundingFigure).
  const [lastQuote, setLastQuote] = useState<MultisigQuoteSeen | null>(null);

  // Import and co-sign.
  const [importInput, setImportInput] = useState('');
  const [importParsed, setImportParsed] = useState<ReturnType<typeof parseMultisigAccountImport> | null>(null);
  const [cosignInput, setCosignInput] = useState('');
  const [cosignReview, setCosignReview] = useState<MultisigCosignReview | null>(null);
  const [cosignPayload, setCosignPayload] = useState<string | null>(null);

  const selected = records.find((r) => r.id === selectedId) ?? null;
  const node = useMemo<JsonRpcTransport | null>(() => (nodeUrl ? httpTransport(nodeUrl) : null), [nodeUrl]);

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

  const reload = useCallback(
    () =>
      loadLists(
        chain,
        node,
        { listMultisigRecords, listMultisigCosignerApprovals, readMultisigFunds },
        { records: setRecords, cosigned: setCosigned, funds: setFunds },
      ),
    [chain, node],
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      reload()
        // The list's "deployed / not deployed yet" follows the chain, not
        // only the record: a deployment found is stored and the list re-read.
        // A failed read keeps the stored facts and never blocks the list.
        .then((list) => followListDeployments(list, node, () => active, { refreshMultisigListDeployments }, reload))
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      return () => {
        active = false;
      };
    }, [reload, setError, node]),
  );

  return {
    ...input,
    setNetworkCheckNonce,
    phase,
    setPhase,
    prePrompt,
    records,
    cosigned,
    funds,
    nodeUrl,
    setupError,
    tokens,
    error,
    setError,
    busy,
    setBusy,
    localWeight,
    setLocalWeight,
    cosigners,
    setCosigners,
    threshold,
    setThreshold,
    nameInput,
    setNameInput,
    reviewed,
    setReviewed,
    selectedId,
    setSelectedId,
    chainNote,
    setChainNote,
    recipient,
    setRecipient,
    amount,
    setAmount,
    asset,
    setAsset,
    op,
    setOp,
    approvalInput,
    setApprovalInput,
    submission,
    setSubmission,
    progress,
    setProgress,
    lastQuote,
    setLastQuote,
    importInput,
    setImportInput,
    importParsed,
    setImportParsed,
    cosignInput,
    setCosignInput,
    cosignReview,
    setCosignReview,
    cosignPayload,
    setCosignPayload,
    selected,
    node,
    reload,
  };
}

/** The state and effects useMultisigFlow gives the screen. */
export type MultisigFlowState = ReturnType<typeof useMultisigFlow>;

/** What the screen hands the actions: the one presenter of a message. */
export interface MultisigScreenContext {
  present: (title: string, detail: string) => void;
}

/**
 * The screen's actions, bound to the hook's state of this render: each calls
 * a step of multisig-flow.ts with the real effects and applies its outcome.
 */
export function bindMultisigActions(flow: MultisigFlowState, ctx: MultisigScreenContext) {
  const {
    chain,
    nativeSymbol,
    phraseSigner,
    ownAccounts,
    signWith,
    setNetworkCheckNonce,
    setPhase,
    prePrompt,
    records,
    nodeUrl,
    tokens,
    setError,
    setBusy,
    localWeight,
    cosigners,
    setCosigners,
    threshold,
    nameInput,
    setNameInput,
    reviewed,
    setReviewed,
    setSelectedId,
    setChainNote,
    recipient,
    setRecipient,
    amount,
    setAmount,
    asset,
    setAsset,
    op,
    setOp,
    setApprovalInput,
    submission,
    setSubmission,
    setProgress,
    lastQuote,
    setLastQuote,
    setImportInput,
    importParsed,
    setImportParsed,
    setCosignInput,
    cosignReview,
    setCosignReview,
    setCosignPayload,
    selected,
    node,
    reload,
  } = flow;
  const { present } = ctx;
  const AFTER = MULTISIG_PHASE_AFTER;

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const networkChecked = () => setNetworkCheckNonce((n) => n + 1);
  const networkEffects = { checkMultisigNetwork, recordMultisigNetworkCheck };

  /** Reads the record's account on-chain again and shows the result, so the detail view never keeps a stale "Not deployed yet". */
  const refreshChainNote = (record: MultisigRecord) =>
    readChainNote(record, node, { refreshMultisigDeployment }, {
      note: setChainNote,
      reloaded: () => void reload().catch(() => undefined),
      failed: (e) => setChainNote(t('multisig.detail.chainReadFailed', { error: e instanceof Error ? e.message : String(e) })),
    });

  const openDetail = (record: MultisigRecord) => {
    setSelectedId(record.id);
    setError(null);
    setChainNote(null);
    setOp(collectingOperation(record));
    setPhase(AFTER.open);
    refreshChainNote(record);
  };

  // Create.
  const onReviewCreate = () => {
    setError(null);
    const outcome = reviewCreate(phraseSigner, { localWeight, cosigners, threshold }, ownAccounts, { buildMultisigConfig });
    if (outcome.kind === 'no-phrase-signer') {
      setError(translateIn('en', 'multisig.phraseSignerOnly'));
      return;
    }
    if (outcome.kind === 'refused') {
      setError(outcome.error);
      return;
    }
    setReviewed(outcome.check);
    setPhase(AFTER.reviewCreate.reviewed);
  };

  /** Runs the multisig network check on the active endpoint and remembers a pass for this session. */
  const onCheckNetwork = async () => {
    if (!node) return;
    setBusy(true);
    setError(null);
    try {
      await checkNetwork(node, chain, networkEffects, networkChecked);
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
    const outcome = await create({ reviewed, phraseSigner, node, chain, name: nameInput }, { ...networkEffects, createMultisigRecord }, networkChecked, reload);
    if (outcome.kind === 'created') {
      setReviewed(null);
      setCosigners([{ address: '', weight: '1' }]);
      setNameInput('');
      openDetail(outcome.record);
    } else {
      fail(outcome.error);
    }
    setBusy(false);
  };

  // Operations (the submitting side).
  const startOperation = () => {
    setRecipient('');
    setAmount('');
    setAsset(MULTISIG_NATIVE);
    setError(null);
    setPhase(AFTER.start);
  };

  const continueOperation = () => setPhase(AFTER.continue);

  const onBuildRequest = async () => {
    if (!selected || !node) return;
    setError(null);
    const calls = requestCalls({ recipient, amount, asset, tokens }, { validateRecipient, parseUnits, aaErc20TransferCalls, keyChain: EVM_CHAIN_ID });
    if (calls.kind === 'invalid-recipient') {
      setError(calls.error);
      return;
    }
    if (calls.kind === 'refused') {
      fail(calls.error);
      return;
    }
    setBusy(true);
    const outcome = await buildRequest({ record: selected, calls: calls.calls, node, nativeSymbol, tokens }, { prepareMultisigRequest }, reload);
    if (outcome.kind === 'built') {
      setOp(outcome.op);
      setApprovalInput('');
      setPhase(AFTER.buildRequest.built);
    } else {
      fail(outcome.error);
    }
    setBusy(false);
  };

  /** Adds one approval from pasted, scanned or file text. Throws. */
  const addApproval = async (text: string) => {
    if (!selected || !op) return;
    setError(null);
    const next = await addApprovalStep(selected, op, text, { addMultisigApproval, saveMultisigOperation });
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

  const errorText = (e: unknown) =>
    submitErrorText(e, { record: selected, op, lastQuote, node, nativeSymbol }, { readMultisigFunds, multisigSubmitErrorText });

  const onQuote = async () => {
    if (!selected || !op || !nodeUrl) return;
    setError(null);
    setBusy(true);
    const outcome = await quoteSubmission({ record: selected, op, nodeUrl, chain }, { getAaConfig, prepareMultisigSubmission });
    if (outcome.kind === 'quoted') {
      setLastQuote(outcome.seen);
      setSubmission(outcome.submission);
      setPhase(AFTER.quote.quoted);
    } else {
      setError(await errorText(outcome.error));
    }
    setBusy(false);
  };

  /**
   * "Approve and submit", under the pre-prompt guard: the confirm stays on
   * screen with its buttons disabled and the busy line while the bundler
   * check runs ('bundler', then 'final' just before the prompt), and a second
   * tap starts nothing. The spinner ('sending') replaces it once the device
   * prompt is approved, after the 'approved' line is drawn.
   */
  const onSubmitTap = () => void prePrompt.guard.run((step) => onSubmit(step));
  const onSubmit = async (step: PrePromptStep) => {
    if (!selected || !op || !submission) return;
    setError(null);
    const requireLocalAuthAfterChecks = async (title: string) => {
      step('final');
      const auth = await requireLocalAuth(title);
      if (auth.ok) {
        await afterDeviceApproval(step);
        setPhase(AFTER.submit.approved);
      }
      return auth;
    };
    const outcome = await submit(
      { record: selected, op, submission, requireAuth: requireLocalAuthAfterChecks, signWith },
      { submitMultisigWithGate, waitForAaReceipt, recordMultisigOutcome },
      (userOpHash) => {
        setProgress({ userOpHash, state: 'pending', success: null, txHash: null });
        setPhase(AFTER.submit.submitted);
      },
      { reload, chainNote: refreshChainNote, progress: setProgress },
    );
    if (outcome.kind === 'submitted') return;
    setSubmission(null);
    if (outcome.error instanceof MultisigAuthCancelledError) {
      present(tx('Not sent'), outcome.error.message);
      setPhase(AFTER.submit.cancelled);
      return;
    }
    setError(await errorText(outcome.error));
    setPhase(AFTER.submit.failed);
  };

  const confirmBack = () => {
    setSubmission(null);
    setPhase(AFTER.confirmBack);
  };

  /** Back to the multisig from the progress view: re-opened from the stored record, its account read on-chain again. */
  const backToMultisig = () => {
    if (!selected) return;
    setSubmission(null);
    setProgress(null);
    const held = selected;
    reload().then(
      (list) => openDetail(recordAgain(list, held.id, held)),
      () => openDetail(held),
    );
  };

  // Import and co-sign.
  /** Reads an account record from pasted, scanned or file text (the same parser for all three). Throws. */
  const reviewImport = (text: string) => {
    setError(null);
    setImportParsed(parseMultisigAccountImport(text));
    setPhase(AFTER.reviewImport);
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
    const outcome = await importRecord({ parsed: importParsed, chain, node, ownAccounts }, { ...networkEffects, importMultisigRecord }, networkChecked, reload);
    if (outcome.kind === 'imported') {
      setImportInput('');
      setImportParsed(null);
      openDetail(outcome.record);
    } else if (outcome.kind === 'other-chain') {
      setError(t('multisig.import.otherChain', { chainId: outcome.chainId }));
    } else {
      fail(outcome.error);
    }
    setBusy(false);
  };

  /** Reads a signing request from pasted, scanned or file text with the same checks for all three. Throws. */
  const reviewCosign = (text: string) => {
    setError(null);
    setCosignReview(
      reviewMultisigRequestAsCosigner(text, { activeChain: chain, activeAddress: phraseSigner, ownAccounts, records, nativeSymbol, tokens }),
    );
    setPhase(AFTER.reviewCosign);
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
    const outcome = await cosign({ review: cosignReview, requireAuth: requireLocalAuth, signWith }, { cosignWithGate });
    if (outcome.kind === 'approved') {
      setCosignPayload(outcome.payload);
      setPhase(AFTER.cosign.approved);
      // History now lists it ("Approved as co-signer: …").
      void reload().catch(() => undefined);
    } else if (outcome.error instanceof MultisigAuthCancelledError) {
      present(tx('Not approved'), outcome.error.message);
    } else {
      fail(outcome.error);
    }
    setBusy(false);
  };

  const cosignDone = () => {
    setCosignInput('');
    setCosignReview(null);
    setCosignPayload(null);
    setPhase(AFTER.done);
  };

  /** Opens one .json file and hands its text to `accept`; a refused file is reported in a plain sentence. */
  const pickInto = async (accept: (text: string) => void | Promise<void>) => {
    setError(null);
    const outcome = await readFileInto(accept, { pickRecordFile, multisigFileText, multisigFileRefusal });
    if (outcome.kind === 'refused') setError(outcome.message);
  };

  const onPickApprovalFile = () => pickInto(addApproval);

  const scanError = (message: string) => setError(asSentence(message));

  /** Removes the selected record from this wallet (the screen asks first). */
  const removeSelected = () => {
    if (!selected) return;
    void removeRecord(selected.id, { removeMultisigRecord, removalPendingFailure }).then((outcome) => {
      if (outcome.kind === 'failed') {
        fail(outcome.error);
        return;
      }
      if (outcome.failure) present(outcome.failure.title, outcome.failure.body);
      setSelectedId(null);
      setPhase(AFTER.remove.removed);
      void reload();
    });
  };

  /** A move to another view that clears the error: Back, and the list's three ways in. */
  const goTo = (to: MultisigPhase) => {
    setError(null);
    setPhase(to);
  };

  return {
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
  };
}

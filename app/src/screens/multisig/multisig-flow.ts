/**
 * The Multisig screen's flow, apart from its layout and from React.
 *
 * The screen creates a multi-signature account (a fresh deployment, never a
 * conversion), adds one from another phone's record, shows its address,
 * builds an operation as a signing request for the co-signers, collects their
 * approvals, and submits the operation with this wallet's account as the
 * submitter; as a co-signer it reviews someone else's request and approves
 * it. The checks of every form, record, request, approval and review, and the
 * two gated steps that sign (submitMultisigWithGate and cosignWithGate), are
 * those of wallet/multisig.ts.
 *
 * Each step that has an effect is a function here that RECEIVES its effects
 * (the multisig store, the node, the bundler's quote, the gated steps, the
 * file picker), returns an outcome, and presents nothing: the hook in
 * useMultisigFlow.ts binds these steps to the screen's state, supplies the
 * real effects and hands the message of each outcome to the screen's
 * presenter. Where the screen applied what it read between two reads (the
 * lists, the chain note, the receipt), the step hands each value to a
 * callback at that moment, so the state is set in the same order as before.
 *
 * No key is read here: the only steps that sign are `submit` and `cosign`,
 * and they hand the device prompt and the wallet's signWith, as they receive
 * them, to the gated steps of wallet/multisig.ts, which ask the prompt first
 * and call signWith only after it is approved. scripts/check-multisig-flow.mjs
 * runs each step with recording fakes and holds the whole screen to a record
 * of what it did before this module existed.
 *
 * This file imports types only: it loads nothing of React Native, storage,
 * the key vault or the network, so the checks load it under Node as it is.
 */
import type { JsonRpcTransport } from '@shiba-wallet/chains-evm';
import type { pickRecordFile } from '../../components/RecordFileActions.tsx';
import type { parseUnits } from '../../wallet/balances.ts';
import type { validateRecipient } from '../../wallet/send.ts';
import type { removalPendingFailure } from '../../wallet/pending-transactions.ts';
import type { AaClientBundle, AaSendQuote, aaErc20TransferCalls, getAaConfig, waitForAaReceipt } from '../../wallet/aa.ts';
import type {
  KnownToken,
  MultisigConfigCheck,
  MultisigCosignedEntry,
  MultisigCosignerDraft,
  MultisigCosignReview,
  MultisigFunds,
  MultisigLastQuote,
  MultisigOperationRecord,
  MultisigRecord,
  OwnAccount,
  addMultisigApproval,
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
  saveMultisigOperation,
  submitMultisigWithGate,
} from '../../wallet/multisig.ts';
import type { recordMultisigNetworkCheck } from '../../config/evm-chain.ts';

/** The views of the Multisig screen, one at a time. */
export type MultisigPhase =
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

/**
 * The phase each action and each outcome leads to. An outcome that only
 * sets an error, or presents a message, stays on the view it is on.
 */
export const MULTISIG_PHASE_AFTER = {
  /** The list's three ways in. */
  menu: { create: 'create', import: 'import', cosign: 'cosign-input' },
  /** Back, from each view that has a Back button. */
  back: {
    create: 'list',
    'create-review': 'create',
    detail: 'list',
    'send-form': 'detail',
    collect: 'detail',
    import: 'list',
    'import-review': 'import',
    'cosign-input': 'list',
    'cosign-review': 'cosign-input',
  },
  /** A record opened (from the list, after a create or an import, or back from a submission). */
  open: 'detail',
  /** The create form reviewed. */
  reviewCreate: { reviewed: 'create-review' },
  /** "New operation (send)", after the discard is confirmed where one is being collected. */
  start: 'send-form',
  /** "Continue the operation being approved". */
  continue: 'collect',
  /** The signing request built. */
  buildRequest: { built: 'collect' },
  /** "Review and submit": the quote for submission. */
  quote: { quoted: 'confirm' },
  /** Back from the confirm. */
  confirmBack: 'collect',
  /** The submission: the device prompt approved, the operation sent, or not. */
  submit: { approved: 'sending', submitted: 'progress', cancelled: 'collect', failed: 'collect' },
  /** An account record read for import. */
  reviewImport: 'import-review',
  /** A signing request read for approval as a co-signer. */
  reviewCosign: 'cosign-review',
  /** The co-signer's approval made. */
  cosign: { approved: 'cosign-done' },
  /** Done, after the co-signer's approval. */
  done: 'list',
  /** The record removed from this wallet. */
  remove: { removed: 'list' },
} as const satisfies {
  menu: Record<'create' | 'import' | 'cosign', MultisigPhase>;
  back: Partial<Record<MultisigPhase, MultisigPhase>>;
  open: MultisigPhase;
  reviewCreate: Record<string, MultisigPhase>;
  start: MultisigPhase;
  continue: MultisigPhase;
  buildRequest: Record<string, MultisigPhase>;
  quote: Record<string, MultisigPhase>;
  confirmBack: MultisigPhase;
  submit: Record<string, MultisigPhase>;
  reviewImport: MultisigPhase;
  reviewCosign: MultisigPhase;
  cosign: Record<string, MultisigPhase>;
  done: MultisigPhase;
  remove: Record<string, MultisigPhase>;
};

/** The key of the native coin among the assets an operation can send. */
export const MULTISIG_NATIVE = 'native';

/** What the progress view shows of a submitted operation. */
export interface MultisigProgress {
  userOpHash: string;
  state: 'pending' | 'done' | 'timeout';
  success: boolean | null;
  txHash: string | null;
}

/** The last accepted quote, with the record it was made for. */
export type MultisigQuoteSeen = MultisigLastQuote & { recordId: number };

/** The bundle and quote of a submission, kept from "Review and submit" to the confirm. */
export interface MultisigSubmission {
  bundle: AaClientBundle;
  quote: AaSendQuote;
}

/** A tracked token, keyed as the asset toggle keys it. */
export type MultisigToken = KnownToken & { assetId: string };

type SubmitParams = Parameters<typeof submitMultisigWithGate>[0];
/** The device prompt a gated step asks before signWith. */
export type MultisigRequireAuth = SubmitParams['requireAuth'];
/** The wallet's signWith, handed to the gated steps as it is. */
export type MultisigSignWith = SubmitParams['signWith'];

/** The operation of a record still collecting approvals, if any. */
export function collectingOperation(record: MultisigRecord): MultisigOperationRecord | null {
  return record.operations.find((o) => o.status === 'collecting') ?? null;
}

/** Whether a new operation would discard one that is collecting approvals (and its approvals). */
export function startDiscardsAnOperation(record: MultisigRecord): boolean {
  return record.operations.some((o) => o.status === 'collecting');
}

/** The record with `id` in a list read again, or the one held when the list no longer has it. */
export function recordAgain(list: MultisigRecord[], id: number, held: MultisigRecord): MultisigRecord {
  return list.find((r) => r.id === id) ?? held;
}

/** The progress after a receipt (`summary`), or after the wait for one ran out (null); only for its own operation. */
export function receiptApplied(
  prev: MultisigProgress | null,
  userOpHash: string,
  summary: { success: boolean | null; txHash: string | null } | null,
): MultisigProgress | null {
  if (!(prev && prev.userOpHash === userOpHash)) return prev;
  return summary ? { ...prev, state: 'done', success: summary.success, txHash: summary.txHash } : { ...prev, state: 'timeout' };
}

// ---------------------------------------------------------------------------
// The lists
// ---------------------------------------------------------------------------

/** Where the lists are shown, each as soon as it is read. */
export interface MultisigListsShown {
  records: (list: MultisigRecord[]) => void;
  cosigned: (entries: MultisigCosignedEntry[]) => void;
  funds: (byAddress: Record<string, MultisigFunds>) => void;
}

/**
 * Reads this network's multisig records, then the requests this phone
 * approved as a co-signer, then (with a node) each record's balance and
 * EntryPoint deposit, showing each as it is read. Returns the records.
 */
export async function loadLists(
  chain: string,
  node: JsonRpcTransport | null,
  effects: {
    listMultisigRecords: typeof listMultisigRecords;
    listMultisigCosignerApprovals: typeof listMultisigCosignerApprovals;
    readMultisigFunds: typeof readMultisigFunds;
  },
  show: MultisigListsShown,
): Promise<MultisigRecord[]> {
  const list = await effects.listMultisigRecords(chain);
  show.records(list);
  show.cosigned(await effects.listMultisigCosignerApprovals({ chain }));
  if (node) {
    const entries = await Promise.all(list.map(async (r) => [r.address, await effects.readMultisigFunds(node, r.address)] as const));
    show.funds(Object.fromEntries(entries));
  }
  return list;
}

/**
 * After the lists are read on focus: one deployment read per record still
 * stored as not deployed, and the lists read again when one was found
 * deployed. Nothing is read once the screen is left (`isActive`).
 */
export async function followListDeployments(
  list: MultisigRecord[],
  node: JsonRpcTransport | null,
  isActive: () => boolean,
  effects: { refreshMultisigListDeployments: typeof refreshMultisigListDeployments },
  reload: () => Promise<unknown>,
): Promise<void> {
  if (!node || !isActive()) return;
  const changed = await effects.refreshMultisigListDeployments(node, list);
  if (changed.length > 0 && isActive()) await reload();
}

/**
 * Reads a record's account on-chain again (a deployment the record did not
 * know yet is stored), then shows the note and reads the lists again; a read
 * that fails is shown as such.
 */
export function readChainNote(
  record: MultisigRecord,
  node: JsonRpcTransport | null,
  effects: { refreshMultisigDeployment: typeof refreshMultisigDeployment },
  show: { note: (note: string) => void; failed: (error: unknown) => void; reloaded: () => void },
): void {
  if (!node) return;
  effects.refreshMultisigDeployment(node, record).then(
    ({ note }) => {
      show.note(note);
      show.reloaded();
    },
    (e: unknown) => show.failed(e),
  );
}

// ---------------------------------------------------------------------------
// Create, the network check and import
// ---------------------------------------------------------------------------

/** The create form as the person filled it. */
export interface MultisigCreateForm {
  localWeight: string;
  cosigners: MultisigCosignerDraft[];
  threshold: string;
}

/** The create form checked: refused without a recovery-phrase signer, refused by the config check, or reviewed. */
export function reviewCreate(
  phraseSigner: string | null,
  form: MultisigCreateForm,
  ownAccounts: OwnAccount[],
  effects: { buildMultisigConfig: typeof buildMultisigConfig },
): { kind: 'no-phrase-signer' } | { kind: 'refused'; error: string } | { kind: 'reviewed'; check: MultisigConfigCheck & { ok: true } } {
  if (!phraseSigner) return { kind: 'no-phrase-signer' };
  const check = effects.buildMultisigConfig({ localSigner: phraseSigner, localWeight: form.localWeight, cosigners: form.cosigners, threshold: form.threshold }, ownAccounts);
  if (!check.ok) return { kind: 'refused', error: check.error };
  return { kind: 'reviewed', check };
}

type NetworkEffects = {
  checkMultisigNetwork: typeof checkMultisigNetwork;
  recordMultisigNetworkCheck: typeof recordMultisigNetworkCheck;
};

/**
 * The multisig network check on the active endpoint: its result is recorded
 * for this session (`checked` follows), and the problems found are thrown as
 * one sentence.
 */
export async function checkNetwork(node: JsonRpcTransport, chain: string, effects: NetworkEffects, checked: () => void): Promise<void> {
  const problems = await effects.checkMultisigNetwork(node, chain);
  effects.recordMultisigNetworkCheck(chain, problems);
  checked();
  if (problems.length > 0) throw new Error(problems.join(' '));
}

/** Create: the network check, then the record stored, then the lists read again. */
export async function create(
  input: { reviewed: MultisigConfigCheck & { ok: true }; phraseSigner: string; node: JsonRpcTransport; chain: string; name: string },
  effects: NetworkEffects & { createMultisigRecord: typeof createMultisigRecord },
  checked: () => void,
  reload: () => Promise<unknown>,
): Promise<{ kind: 'created'; record: MultisigRecord } | { kind: 'failed'; error: unknown }> {
  const { reviewed, phraseSigner, node, chain, name } = input;
  try {
    await checkNetwork(node, chain, effects, checked);
    const record = await effects.createMultisigRecord({ chain, config: reviewed.config, localSigner: phraseSigner, name });
    await reload();
    return { kind: 'created', record };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/** Import: a record of another network refused, then the network check, the record stored and the lists read again. */
export async function importRecord(
  input: { parsed: ReturnType<typeof parseMultisigAccountImport>; chain: string; node: JsonRpcTransport; ownAccounts: OwnAccount[] },
  effects: NetworkEffects & { importMultisigRecord: typeof importMultisigRecord },
  checked: () => void,
  reload: () => Promise<unknown>,
): Promise<{ kind: 'other-chain'; chainId: string } | { kind: 'imported'; record: MultisigRecord } | { kind: 'failed'; error: unknown }> {
  const { parsed, chain, node, ownAccounts } = input;
  if (parsed.chain !== chain) return { kind: 'other-chain', chainId: parsed.facts.chainId };
  try {
    await checkNetwork(node, chain, effects, checked);
    const record = await effects.importMultisigRecord(parsed, ownAccounts);
    await reload();
    return { kind: 'imported', record };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// Operations (the submitting side)
// ---------------------------------------------------------------------------

/**
 * The calls of a new operation from the send form: the recipient checked
 * first, then the amount (in the coin, or in the chosen tracked token).
 */
export function requestCalls(
  input: { recipient: string; amount: string; asset: string; tokens: MultisigToken[] },
  effects: {
    validateRecipient: typeof validateRecipient;
    parseUnits: typeof parseUnits;
    aaErc20TransferCalls: typeof aaErc20TransferCalls;
    keyChain: string;
  },
):
  | { kind: 'invalid-recipient'; error: string }
  | { kind: 'refused'; error: unknown }
  | { kind: 'calls'; calls: Parameters<typeof prepareMultisigRequest>[0]['calls'] } {
  const to = effects.validateRecipient(effects.keyChain, input.recipient);
  if (!to.ok) return { kind: 'invalid-recipient', error: to.error };
  try {
    if (input.asset === MULTISIG_NATIVE) {
      return { kind: 'calls', calls: [{ to: to.normalized, value: effects.parseUnits(input.amount, 18), data: new Uint8Array(0) }] };
    }
    const token = input.tokens.find((t) => t.assetId === input.asset);
    if (!token) throw new Error('Choose a token tracked on this network.');
    return { kind: 'calls', calls: effects.aaErc20TransferCalls(token.contract, to.normalized, effects.parseUnits(input.amount, token.decimals)) };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/** The signing request built (the operation stored as collecting), then the lists read again. */
export async function buildRequest(
  input: Parameters<typeof prepareMultisigRequest>[0],
  effects: { prepareMultisigRequest: typeof prepareMultisigRequest },
  reload: () => Promise<unknown>,
): Promise<{ kind: 'built'; op: MultisigOperationRecord } | { kind: 'failed'; error: unknown }> {
  try {
    const built = await effects.prepareMultisigRequest({ record: input.record, calls: input.calls, node: input.node, nativeSymbol: input.nativeSymbol, tokens: input.tokens });
    await reload();
    return { kind: 'built', op: built };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * One approval added from pasted, scanned or file text (the same check
 * whatever the text came from) and the operation stored. Throws.
 */
export async function addApproval(
  record: MultisigRecord,
  op: MultisigOperationRecord,
  text: string,
  effects: { addMultisigApproval: typeof addMultisigApproval; saveMultisigOperation: typeof saveMultisigOperation },
): Promise<MultisigOperationRecord> {
  const { op: next } = effects.addMultisigApproval(record, op, text);
  await effects.saveMultisigOperation(record.id, next);
  return next;
}

/** "Review and submit": the bundler configured for the network, then the quote for submission. */
export async function quoteSubmission(
  input: { record: MultisigRecord; op: MultisigOperationRecord; nodeUrl: string; chain: string },
  effects: { getAaConfig: typeof getAaConfig; prepareMultisigSubmission: typeof prepareMultisigSubmission },
): Promise<{ kind: 'quoted'; submission: MultisigSubmission; seen: MultisigQuoteSeen } | { kind: 'failed'; error: unknown }> {
  const { record, op, nodeUrl, chain } = input;
  try {
    const config = await effects.getAaConfig(chain);
    if (!config.bundlerUrl) throw new Error('No bundler is configured for this network (Settings → Account Abstraction).');
    const prepared = await effects.prepareMultisigSubmission({ record, op, nodeUrl, bundlerUrl: config.bundlerUrl });
    return { kind: 'quoted', submission: prepared, seen: { recordId: record.id, requestId: op.requestId, fee: prepared.quote.fee, amount: prepared.quote.amount } };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * The words of a quote's or a submission's failure for the operation on
 * view: the funding advice only for funding refusals, and on an AA21 the
 * figure from the last accepted quote of this same operation (or the
 * recorded figures) with the balance and deposit read just now.
 */
export async function submitErrorText(
  e: unknown,
  input: { record: MultisigRecord | null; op: MultisigOperationRecord | null; lastQuote: MultisigQuoteSeen | null; node: JsonRpcTransport | null; nativeSymbol: string },
  effects: { readMultisigFunds: typeof readMultisigFunds; multisigSubmitErrorText: typeof multisigSubmitErrorText },
): Promise<string> {
  const { record, op, lastQuote, node, nativeSymbol } = input;
  if (!record || !op) return e instanceof Error ? e.message : String(e);
  const last = lastQuote && lastQuote.recordId === record.id && lastQuote.requestId === op.requestId ? lastQuote : null;
  const current = node ? await effects.readMultisigFunds(node, record.address) : null;
  return effects.multisigSubmitErrorText(e, { record, deploys: op.deploys, symbol: nativeSymbol, lastQuote: last, funds: current });
}

/** What follows a submission's receipt, or the end of the wait for one. */
export interface MultisigReceiptShown {
  reload: () => Promise<MultisigRecord[]>;
  chainNote: (record: MultisigRecord) => void;
  progress: (update: (prev: MultisigProgress | null) => MultisigProgress | null) => void;
}

/**
 * Waits for the operation's receipt: the outcome is stored on the record
 * (best effort), the lists are read again, the record's account is read
 * on-chain again, and the progress view says done; or it says the wait ran
 * out.
 */
export function followReceipt(
  input: { bundle: AaClientBundle; userOpHash: string; record: MultisigRecord; requestId: string },
  effects: { waitForAaReceipt: typeof waitForAaReceipt; recordMultisigOutcome: typeof recordMultisigOutcome },
  show: MultisigReceiptShown,
): void {
  const { bundle, userOpHash, record, requestId } = input;
  effects.waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
    async ({ summary }) => {
      await effects.recordMultisigOutcome(record.id, requestId, summary).catch(() => undefined);
      const list = await show.reload().catch(() => null);
      show.chainNote(list?.find((r) => r.id === record.id) ?? record);
      show.progress((p) => receiptApplied(p, userOpHash, summary));
    },
    () => show.progress((p) => receiptApplied(p, userOpHash, null)),
  );
}

/**
 * "Approve and submit": the gated submission of wallet/multisig.ts, handed
 * the device prompt and signWith as they are received (it asks the prompt
 * first and calls signWith only once it is approved). Once sent, the
 * progress view is shown (`sent`), the lists are read again and the receipt
 * is awaited; a failure of the lists' read after the send is a failure of
 * the step, as it was.
 */
export async function submit(
  input: {
    record: MultisigRecord;
    op: MultisigOperationRecord;
    submission: MultisigSubmission;
    requireAuth: MultisigRequireAuth;
    signWith: MultisigSignWith;
  },
  effects: {
    submitMultisigWithGate: typeof submitMultisigWithGate;
    waitForAaReceipt: typeof waitForAaReceipt;
    recordMultisigOutcome: typeof recordMultisigOutcome;
  },
  sent: (userOpHash: string) => void,
  show: MultisigReceiptShown,
): Promise<{ kind: 'submitted'; userOpHash: string } | { kind: 'failed'; error: unknown }> {
  const { record, op, submission, requireAuth, signWith } = input;
  try {
    const { userOpHash } = await effects.submitMultisigWithGate({
      record,
      op,
      bundle: submission.bundle,
      quote: submission.quote,
      requireAuth,
      signWith,
    });
    sent(userOpHash);
    await show.reload();
    followReceipt({ bundle: submission.bundle, userOpHash, record, requestId: op.requestId }, effects, show);
    return { kind: 'submitted', userOpHash };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

// ---------------------------------------------------------------------------
// The co-signer's approval, files and removal
// ---------------------------------------------------------------------------

/**
 * "Approve as co-signer": the gated approval of wallet/multisig.ts, handed
 * the device prompt and signWith as they are received, for the review on
 * view.
 */
export async function cosign(
  input: { review: MultisigCosignReview; requireAuth: MultisigRequireAuth; signWith: MultisigSignWith },
  effects: { cosignWithGate: typeof cosignWithGate },
): Promise<{ kind: 'approved'; payload: string } | { kind: 'failed'; error: unknown }> {
  try {
    const { payload } = await effects.cosignWithGate({ review: input.review, requireAuth: input.requireAuth, signWith: input.signWith });
    return { kind: 'approved', payload };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * Opens one .json file and hands its text to `accept` (the same reader as
 * pasted text). A file that cannot be read, or that the checks refuse, is
 * refused with the plain sentence of multisigFileRefusal.
 */
export async function readFileInto(
  accept: (text: string) => void | Promise<void>,
  effects: { pickRecordFile: typeof pickRecordFile; multisigFileText: typeof multisigFileText; multisigFileRefusal: typeof multisigFileRefusal },
): Promise<{ kind: 'none' } | { kind: 'accepted' } | { kind: 'refused'; message: string }> {
  let picked: Awaited<ReturnType<typeof pickRecordFile>>;
  try {
    picked = await effects.pickRecordFile();
  } catch (e) {
    return { kind: 'refused', message: effects.multisigFileRefusal(e) };
  }
  if (!picked) return { kind: 'none' };
  try {
    await accept(effects.multisigFileText(picked.text, picked));
    return { kind: 'accepted' };
  } catch (e) {
    return { kind: 'refused', message: effects.multisigFileRefusal(e) };
  }
}

/**
 * The record removed from this wallet, with its pending-list entries; a step
 * of that which did not complete is named (the removal stands).
 */
export async function removeRecord(
  id: number,
  effects: { removeMultisigRecord: typeof removeMultisigRecord; removalPendingFailure: typeof removalPendingFailure },
): Promise<{ kind: 'removed'; failure: { title: string; body: string } | null } | { kind: 'failed'; error: unknown }> {
  let pending: Awaited<ReturnType<typeof removeMultisigRecord>>;
  try {
    pending = await effects.removeMultisigRecord(id);
  } catch (error) {
    return { kind: 'failed', error };
  }
  return { kind: 'removed', failure: effects.removalPendingFailure(pending) };
}

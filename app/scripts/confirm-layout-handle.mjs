// A helper for check-confirm-layout-handle.mjs (not a suite): Handle's
// review steps in the one confirm layout, as a layout definition for
// confirm-layout-kit.mjs (its rules, its mutants and the suite that plants
// them).
//
// Handle's review steps (src/screens/HandleScreen.tsx, run by its flow table
// handle-trace.mjs in every scenario), held to the same order, warnings, fold
// and record rules as every screen; besides: on every view whose transaction
// or operation gives a contract an allowance, the call line that names the
// spender and the exact amount is above the fold, directly under the summary
// (under the batch sentence when that is drawn) and above the fee, and no
// other call line is; the table stands in for Handle's own CallLines and Note
// (src/screens/HandleViews.tsx), so both are also drawn for real, taken from
// the tree by ui-pieces-eval.mjs with the props each view handed them:
// CallLines draws exactly the approval lines, numbered as among all the
// step's lines, selectable and spoken, and nothing else, and Note draws its
// text whole; the batch sentence of a smart account's renewal is directly
// under the summary and never folded; the secret note of the commitment
// stays above "Details"; a revoke, which grants nothing, says in its summary
// that the approval is removed and names the ENS registrar, with its call
// line folded; one summary sentence naming the paying account where the step
// pays or prepares (Handle's sentences name no network); on every register
// and renew view the summary carries, with all six decimal places, the amount
// the step's call line and the spending check are handed; the fee is handed
// to the fee rule in the world's base units, a smart account's deposit note
// directly under it; every fee row is handed the exact figure the record held
// before the layout.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ROOT } from './source-query.mjs';
import { I18N, THEME, draw } from './ui-pieces-eval.mjs';
import * as HANDLE from './handle-trace.mjs';
import { SOURCE_PHRASE_REL, approvalLineProblems, approvalWords, figuresProblems, json, reviewsOf, ruleFold, ruleOrder, ruleRecord, ruleWarnings, shortenedViews, textOf } from './confirm-layout-kit.mjs';

const HANDLE_SCREEN_REL = 'src/screens/HandleScreen.tsx';
const HANDLE_SUMMARY_REL = 'src/screens/handle/handle-summary.ts';
const HANDLE_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'handle-trace-before.json');
/** Handle's own pieces, which its flow table stands in for: CallLines and Note are drawn from this file by the rules below. */
const HANDLE_VIEWS_REL = 'src/screens/HandleViews.tsx';
/** The engine package the code of HandleViews.tsx imports (through src/wallet/handle.ts), given to the evaluator as itself. */
const HANDLE_PACKAGES = ['@shiba-wallet/chains-evm'];
const HANDLE_REVIEW_KEYS = new Set(['handle-tx-confirm', 'handle-aa-confirm']);

/**
 * Handle as a screen of the layout: its flow table and world rule, its review
 * steps, the smart-account step, its record, the string-table entry of its
 * batch sentence, the slot of its own pieces, its warning sentence, and the
 * views on which nothing is left to fold.
 */
export const SCREEN = {
  id: 'handle', name: 'Handle', table: HANDLE, worldRule: HANDLE.HANDLE_WORLD_RULE, keys: HANDLE_REVIEW_KEYS, aaKey: 'handle-aa-confirm', record: HANDLE_RECORD_FILE, approvalKey: 'handle.renew.aaBatch',
  slot: (piece) => handleSlot(piece),
  warningLines: (v) => handleWarningLines(v),
  foldMayBeEmpty: (v) => handleFoldMayBeEmpty(v),
};
const SCREENS = { handle: SCREEN };

const handleReviews = (tree) => reviewsOf(tree, SCREENS.handle);
const ruleHandleOrder = (tree) => ruleOrder(tree, SCREENS.handle);
const ruleHandleWarnings = (tree) => ruleWarnings(tree, SCREENS.handle);
const ruleHandleFold = (tree) => ruleFold(tree, SCREENS.handle);
const ruleHandleRecord = (tree) => ruleRecord(tree, SCREENS.handle);

/** The calldata of the table's stand-in calls, each named by what it does (handle-trace.mjs). */
const HANDLE_DATA = HANDLE.WORLD_CONSTANTS.DATA;
/** The calls that give the ENS registrar an allowance of USDC (a revoke sets it to zero and gives none). */
const HANDLE_ALLOWANCE_CALLS = new Set([HANDLE_DATA.approve, HANDLE_DATA.renewApprove]);
/** The account every scenario of the table makes active (handle-trace.mjs, its wallet's activeAccount). */
const HANDLE_ACCOUNT_NAME = 'Main account';

/**
 * The calldata of the calls a Handle review step sends, in order, as the
 * balance preview is handed them: a smart account's batch, or a regular
 * account's one transaction.
 */
function handleCallsOf(v) {
  const preview = v.pieces.find((p) => p.type === 'BalanceChangePreview')?.props;
  if (!preview) return [];
  return preview.batch ? preview.batch.map((c) => c.data) : [preview.request.data];
}

/** What a Handle review step does, by its calls: 'register', 'renew', 'renewApprove', 'prepare', or 'other' (a record or a revoke). */
function handleKindOf(v) {
  const calls = handleCallsOf(v);
  if (calls.includes(HANDLE_DATA.register)) return 'register';
  if (calls.includes(HANDLE_DATA.renew)) return 'renew';
  if (calls.length === 1 && calls[0] === HANDLE_DATA.renewApprove) return 'renewApprove';
  if ([HANDLE_DATA.createResolver, HANDLE_DATA.setAddress, HANDLE_DATA.approve, HANDLE_DATA.commit].some((d) => calls.includes(d))) return 'prepare';
  return 'other';
}

/**
 * The slots of Handle's own pieces: the call lines drawn above the fold (only
 * the approval lines are) and the line naming the approval a renewal follows
 * are lines a person checks (S); a sponsored smart-account fee, a Row that
 * says 0, is the fee (F); the secret note is with what warns or asks (W).
 */
function handleSlot(piece) {
  const type = String(piece.type);
  if (type === 'CallLines') return 1;
  if (type === 'Text' && textOf(piece).startsWith(I18N.t('staking.success.approvalTx', { hash: '\u0000' }).split('\u0000')[0])) return 1;
  if (type === 'Row' && piece.props.label === I18N.t('handle.row.feeSmart')) return 2;
  if (type === 'Note' && piece.props.text === I18N.t('handle.secretNote')) return 3;
  return undefined;
}

/** The secret note of the commitment: a warning, drawn above "Details" on every step that sends the commitment. */
function handleWarningLines(v) {
  const note = I18N.t('handle.secretNote');
  return { texts: new Set([note]), required: handleCallsOf(v).includes(HANDLE_DATA.commit) ? [note] : [] };
}

/** A regular account's renewal approval alone, refused for a failed simulation, has nothing to fold: its call line and the failure are above. */
function handleFoldMayBeEmpty(v) {
  const calls = handleCallsOf(v);
  return v.key === 'handle-tx-confirm' && calls.length === 1 && calls[0] === HANDLE_DATA.renewApprove && v.pieces.some((p) => p.type === 'WarningBox');
}

/**
 * One summary sentence; where the step pays or prepares (register, renew, the
 * renewal's approval, prepare) it names the paying account as the source
 * phrase does, and elsewhere (a record, a revoke) no account. Handle's
 * sentences name no network: the badge above them does.
 */
async function ruleHandleSummary(tree) {
  const problems = [];
  const { sourcePhrase } = await import(pathToFileURL(join(APP_ROOT, SOURCE_PHRASE_REL)).href);
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const summaries = v.pieces.filter((p) => p.type === 'ConfirmSummary');
    if (summaries.length !== 1) {
      problems.push(`${where}: ${summaries.length} summary sentences, not one`);
      continue;
    }
    const text = summaries[0].props.text;
    const owner = v.pieces.find((p) => p.type === 'Row' && p.props.label === I18N.t('handle.row.owner'));
    if (!owner || !String(owner.props.value).startsWith(HANDLE_ACCOUNT_NAME)) problems.push(`${where}: the owner row does not name the table's account ${json(HANDLE_ACCOUNT_NAME)}`);
    const phrase = sourcePhrase({ kind: v.key === SCREENS.handle.aaKey ? 'smart' : 'regular', account: HANDLE_ACCOUNT_NAME });
    const pays = handleKindOf(v) !== 'other';
    if (pays && !text.includes(phrase)) problems.push(`${where}: the summary does not name the paying account as ${json(phrase)}: ${json(text)}`);
    if (!pays && text.includes(HANDLE_ACCOUNT_NAME)) problems.push(`${where}: a step that pays nothing names an account in its summary: ${json(text)}`);
  }
  return problems;
}

/**
 * On every view whose transaction or operation gives a contract an
 * allowance, the call line that names the spender and the exact amount is
 * above the fold: drawn by CallLines with only the approval lines, directly
 * under the summary (under the batch sentence when that is drawn), above the
 * fee and above "Details"; its text names the registrar in full and the exact
 * amount; it is not also folded; and no other call line is drawn above the
 * fold.
 */
async function ruleHandleApproval(tree) {
  const problems = [];
  const { callLineTexts } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/handle.ts')).href);
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const { REGISTRAR, FEE, RENEW_FEE } = HANDLE.WORLD_CONSTANTS;
  const batchWords = approvalWords(SCREENS.handle);
  let held = 0;
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const calls = handleCallsOf(v);
    const approvals = calls.map((d, i) => (HANDLE_ALLOWANCE_CALLS.has(d) ? i : -1)).filter((i) => i >= 0);
    const drawn = v.pieces.filter((p) => p.type === 'CallLines');
    if (approvals.length === 0) {
      if (drawn.length > 0) problems.push(`${where}: a step that gives no allowance draws call lines above the fold`);
      continue;
    }
    held += 1;
    if (drawn.length !== 1) {
      problems.push(`${where}: the step gives an allowance and ${drawn.length} call lines are drawn above the fold, not one`);
      continue;
    }
    const lines = drawn[0].props;
    if (json(lines.only) !== json(approvals)) problems.push(`${where}: the call lines above the fold are ${json(lines.only)}, not exactly the approval lines ${json(approvals)}`);
    const summary = v.pieces.findIndex((p) => p.type === 'ConfirmSummary');
    const under = v.pieces[summary + 1]?.type === 'Text' && textOf(v.pieces[summary + 1]).startsWith(batchWords) ? summary + 2 : summary + 1;
    const at = v.pieces.indexOf(drawn[0]);
    if (summary < 0 || at !== under) problems.push(`${where}: the approval line is not directly under the summary (or under the batch sentence)`);
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow' || (p.type === 'Row' && p.props.label === I18N.t('handle.row.feeSmart')));
    if (fee >= 0 && at > fee) problems.push(`${where}: the approval line is drawn below the fee`);
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (fold >= 0 && at > fold) problems.push(`${where}: the approval line is drawn below "Details"`);
    const texts = callLineTexts(lines.lines);
    const folded = new Set((v.pieces[fold]?.props.items ?? []).map((i) => i.text));
    for (const i of approvals) {
      const amount = calls[i] === HANDLE_DATA.renewApprove ? RENEW_FEE : FEE;
      const exact = `exactly ${formatUnits(amount, 6, 6)} USDC (${amount} base units)`;
      if (!texts[i].includes(REGISTRAR) || !texts[i].includes(exact)) problems.push(`${where}: the approval line does not name the registrar ${REGISTRAR} and ${json(exact)}: ${json(texts[i])}`);
      if (folded.has(texts[i])) problems.push(`${where}: the approval line is also folded under "Details"`);
    }
  }
  if (held === 0) problems.push('no review step gives an allowance, so nothing is held (the table lost its approvals)');
  return problems;
}

/**
 * The approval call line as the real CallLines draws it: the component is
 * taken from this tree's src/screens/HandleViews.tsx by ui-pieces-eval.mjs
 * and drawn with the props each review view handed it, because the flow table
 * stands in for it and records only those props, while the component decides
 * which lines are visible. On every view that gives an allowance, it draws
 * exactly the lines at the approval indexes, in order: each with the text
 * callLineTexts gives it among all the step's lines (its number kept),
 * selectable, and spoken as spokenCallLine says with the props' resolver; each
 * drawn text names the registrar and the exact amount; and it draws nothing
 * else.
 */
async function ruleHandleApprovalDrawn(tree) {
  const problems = [];
  const { callLineTexts, spokenCallLine } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/handle.ts')).href);
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const { REGISTRAR, FEE, RENEW_FEE } = HANDLE.WORLD_CONSTANTS;
  const CallLines = await (await tree.packageEvaluator(HANDLE_PACKAGES)).component(HANDLE_VIEWS_REL, 'CallLines');
  let held = 0;
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const calls = handleCallsOf(v);
    const approvals = calls.map((d, i) => (HANDLE_ALLOWANCE_CALLS.has(d) ? i : -1)).filter((i) => i >= 0);
    const pieces = v.pieces.filter((p) => p.type === 'CallLines');
    // A step without an allowance, or with other than one CallLines, is the placement rule's to report.
    if (approvals.length === 0 || pieces.length !== 1) continue;
    held += 1;
    const props = pieces[0].props;
    const all = callLineTexts(props.lines);
    const texts = [];
    const others = [];
    const walk = (n) => {
      if (typeof n === 'string') others.push(json(n));
      else if (n.el === 'Text') texts.push(n);
      else if (n.el === 'View') (n.children ?? []).forEach(walk);
      else others.push(n.el);
    };
    draw(CallLines({ ...props, theme: THEME })).forEach(walk);
    if (others.length > 0) problems.push(`${where}: CallLines draws ${others.join(', ')} besides its lines`);
    if (texts.length !== approvals.length) {
      problems.push(`${where}: CallLines draws ${texts.length} line(s), not exactly the ${approvals.length} approval line(s) at ${json(approvals)} of ${all.length}`);
      continue;
    }
    approvals.forEach((i, k) => {
      const node = texts[k];
      const children = node.children ?? [];
      const text = children.length === 1 && typeof children[0] === 'string' ? children[0] : null;
      if (text !== all[i]) problems.push(`${where}: CallLines draws ${json(text ?? children)} where line ${i + 1} of ${all.length} is ${json(all[i])}`);
      if (node.props?.selectable !== true) problems.push(`${where}: the drawn approval line is not selectable`);
      const spoken = spokenCallLine(all[i], props.resolver ?? null);
      if (node.props?.accessibilityLabel !== spoken) problems.push(`${where}: the drawn approval line is spoken ${json(node.props?.accessibilityLabel)}, not ${json(spoken)}`);
      const amount = calls[i] === HANDLE_DATA.renewApprove ? RENEW_FEE : FEE;
      const exact = `exactly ${formatUnits(amount, 6, 6)} USDC (${amount} base units)`;
      if (text === null || !text.includes(REGISTRAR) || !text.includes(exact)) problems.push(`${where}: the drawn approval line does not name the registrar ${REGISTRAR} and ${json(exact)}: ${json(text)}`);
    });
  }
  if (held === 0) problems.push('no review step gives an allowance, so nothing is drawn (the table lost its approvals)');
  return problems;
}

/**
 * Handle's notes as the real Note draws them (taken from this tree's
 * src/screens/HandleViews.tsx, as CallLines is above): on every review view,
 * each Note the screen hands a text draws exactly one Text holding that text
 * whole, spoken as the `spoken` prop says when the screen gives one and
 * otherwise with no label of its own, so the rules that judge a note by its
 * props (the secret note above "Details") judge what is drawn.
 */
async function ruleHandleNotesDrawn(tree) {
  const problems = [];
  const Note = await (await tree.packageEvaluator(HANDLE_PACKAGES)).component(HANDLE_VIEWS_REL, 'Note');
  let held = 0;
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    for (const piece of v.pieces.filter((p) => p.type === 'Note')) {
      held += 1;
      const nodes = draw(Note({ ...piece.props, theme: THEME }));
      const node = nodes.length === 1 && typeof nodes[0] !== 'string' && nodes[0].el === 'Text' ? nodes[0] : null;
      const children = node?.children ?? [];
      const text = children.length === 1 && typeof children[0] === 'string' ? children[0] : null;
      if (node === null || text !== piece.props.text) problems.push(`${where}: Note handed ${json(piece.props.text)} draws ${json(nodes)}`);
      else if (node.props?.accessibilityLabel !== piece.props.spoken) problems.push(`${where}: Note handed the spoken text ${json(piece.props.spoken)} is spoken ${json(node.props?.accessibilityLabel)}`);
    }
  }
  if (held === 0) problems.push('no review step draws a Note, so nothing is drawn (the table lost its secret note)');
  return problems;
}

/**
 * A revoke sets the registrar's allowance back to zero and grants nothing:
 * its call line is folded, no call line is drawn above the fold, and its
 * summary says that the approval is removed and names the ENS registrar.
 */
async function ruleHandleRevoke(tree) {
  const problems = [];
  let held = 0;
  for (const v of await handleReviews(tree)) {
    if (!handleCallsOf(v).includes(HANDLE_DATA.revoke)) continue;
    held += 1;
    const where = `"${v.name}" (${v.key})`;
    const summary = v.pieces.find((p) => p.type === 'ConfirmSummary')?.props.text ?? '';
    if (!/\bremove\b/i.test(summary) || !summary.includes('approval') || !summary.includes('ENS registrar')) problems.push(`${where}: the summary does not say that the approval is removed and name the ENS registrar: ${json(summary)}`);
    if (v.pieces.some((p) => p.type === 'CallLines')) problems.push(`${where}: a call line is drawn above the fold on a step that grants nothing`);
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    if (!items.some((i) => (i.text ?? '').includes('back to 0 USDC'))) problems.push(`${where}: the revoke's call line is not folded under "Details"`);
  }
  if (held === 0) problems.push('no revoke view, so nothing is held (the table lost its revoke scenarios)');
  return problems;
}

/** The batch sentence of a smart account's renewal (approval and renewal in one operation): directly under the summary, never folded, and nowhere else. */
async function ruleHandleBatch(tree) {
  const problems = [];
  for (const v of await handleReviews(tree)) {
    const calls = handleCallsOf(v);
    const batch = v.key === SCREENS.handle.aaKey && calls.includes(HANDLE_DATA.renew) && calls.length > 1;
    problems.push(...approvalLineProblems(v, SCREENS.handle, batch));
  }
  return problems;
}

/**
 * The fee, handed to the fee rule in the world's base units with 18
 * decimals: a regular account's as "Max network fee (paid in …)", a smart
 * account's as the bundler's estimate with the deposit note directly under
 * it; a sponsored operation's a Row that says 0.
 */
async function ruleHandleFee(tree) {
  const problems = [];
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const amounts = HANDLE.HANDLE_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const zero = v.pieces.filter((p) => p.type === 'Row' && p.props.label === I18N.t('handle.row.feeSmart'));
    if (v.key === SCREENS.handle.aaKey && v.world.sponsored) {
      if (fees.length !== 0 || zero.length !== 1 || zero[0].props.value !== '0') problems.push(`${where}: a sponsored operation does not show its fee as 0`);
      continue;
    }
    if (fees.length !== 1 || zero.length !== 0) {
      problems.push(`${where}: ${fees.length} fee rows handed to the fee rule and ${zero.length} rows that say 0, not one fee`);
      continue;
    }
    const fee = fees[0].props;
    const aa = v.key === SCREENS.handle.aaKey;
    const want = aa ? amounts.smartAccountFee : amounts.longFee ?? amounts.eoaFee;
    if (fee.feeOrTotal !== want || fee.decimals !== 18) problems.push(`${where}: the fee rule is handed ${String(fee.feeOrTotal)} with ${fee.decimals} decimals, not the world's fee ${String(want)} with 18`);
    const label = aa ? I18N.t('handle.row.feeSmart') : I18N.t('send.row.maxFeePaidIn', { symbol: fee.symbol });
    if (fee.label !== label) problems.push(`${where}: the fee is labelled ${json(fee.label)}, not ${json(label)}`);
    if (aa) {
      const deposit = v.pieces[v.pieces.indexOf(fees[0]) + 1];
      if (deposit?.type !== 'AaDepositNote' || deposit.props.symbol !== fee.symbol) problems.push(`${where}: the deposit note is not directly under the fee, with the fee's symbol ${json(fee.symbol)}`);
    }
  }
  return problems;
}

const ruleHandleFigures = async (tree) => figuresProblems(tree, 'handle', await handleReviews(tree));

/**
 * Handle's amount that leaves is said by the summary sentence, above the fee
 * and above "Details". On every register and renew view (and the renewal's
 * approval), the summary carries the amount with all six decimal places of
 * USDC (formatUnits with 6), and it is the amount the step's call line says
 * the registrar takes and, for register and renew, the amount the spending
 * check is handed (quoteOutflows): one figure, said three times. Every view
 * whose fee is shortened is one of these, or sends nothing.
 */
async function ruleHandleExactAmount(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const reviews = await handleReviews(tree);
  let held = 0;
  for (const v of reviews) {
    const kind = handleKindOf(v);
    if (!['register', 'renew', 'renewApprove'].includes(kind)) continue;
    held += 1;
    const where = `"${v.name}" (${v.key})`;
    const summaryAt = v.pieces.findIndex((p) => p.type === 'ConfirmSummary');
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (summaryAt < 0 || (fee >= 0 && summaryAt > fee) || (fold >= 0 && summaryAt > fold)) {
      problems.push(`${where}: the summary is not above the fee and above "Details"`);
      continue;
    }
    const summary = v.pieces[summaryAt].props.text;
    // The call line of the paying call: "which takes exactly X USDC" (register, renew) or "Approve exactly X USDC" (the approval), wherever it is drawn.
    const above = v.pieces.filter((p) => p.type === 'CallLines').flatMap((p) => p.props.lines);
    const folded = (v.pieces[fold]?.props.items ?? []).map((i) => i.text ?? '');
    const said = [...above, ...folded].flatMap((line) => [...line.matchAll(/(?:takes exactly|Approve exactly) (\d+\.\d{6}) USDC/g)].map((m) => m[1]));
    const outflow = v.pieces.find((p) => p.type === 'SpendingPolicyNotice')?.props.quoteOutflows?.[0]?.amount ?? null;
    const figures = new Set(said);
    if (outflow !== null) figures.add(formatUnits(outflow, 6, 6));
    if (kind !== 'renewApprove' && outflow === null) problems.push(`${where}: the spending check is handed no USDC for a step that pays`);
    if (figures.size !== 1) {
      problems.push(`${where}: the call line and the spending check give ${json([...figures])}, not one amount`);
      continue;
    }
    const [exact] = figures;
    if (!new RegExp(`(^|[^\\d.])${exact.replace('.', '\\.')} USDC($|[^\\d])`).test(summary)) problems.push(`${where}: the summary does not say ${exact} USDC exactly: ${json(summary)}`);
  }
  if (held === 0) problems.push('no register or renew view, so nothing is held');
  const shortened = await shortenedViews(tree, reviews);
  if (shortened.length === 0) problems.push('no view has a shortened fee (the table lost its long-fee scenario)');
  // A shortened view that is none of those sends nothing: no USDC handed to the spending check and no coin in any call
  // (an allowance it gives is said exactly by its approval line, which the approval rule holds above the fold).
  for (const v of shortened) {
    if (['register', 'renew', 'renewApprove'].includes(handleKindOf(v))) continue;
    const preview = v.pieces.find((p) => p.type === 'BalanceChangePreview')?.props;
    const values = preview ? (preview.batch ?? [preview.request]).map((c) => c.value ?? 0n) : [];
    const outflows = v.pieces.find((p) => p.type === 'SpendingPolicyNotice')?.props.quoteOutflows ?? [];
    if (outflows.length > 0 || values.some((x) => x !== 0n)) problems.push(`"${v.name}" (${v.key}): the fee is shortened on a step that sends an amount its summary does not say`);
  }
  return problems;
}

const RULE = {
  handleOrder: 'Handle: every review step is drawn in the order of the one layout, the approval call lines with the rows a person checks and the secret note at the head of the warnings',
  handleWarnings: 'Handle: nothing that warns or asks is folded, the secret note is drawn above "Details" on every step that sends the commitment, and a press refused for a failed simulation has its warning above it',
  handleFold: 'Handle: every review step has one "Details", handed only its theme, look and items, except a renewal\'s approval refused for a failed simulation, which has nothing to fold',
  handleSummary: 'Handle: every review step has one summary sentence, naming the paying account where the step pays or prepares and no account elsewhere',
  handleApproval: 'Handle: on every view whose transaction or operation gives a contract an allowance, the line that names the spender and the exact amount is above the fold, directly under the summary (or the batch sentence) and above the fee, and no other call line is',
  handleApprovalDrawn: 'Handle: the real CallLines, drawn with the props of every view that gives an allowance, draws exactly the approval lines, each numbered as among all the step\'s lines, selectable, spoken as spokenCallLine says and naming the registrar and the exact amount, and nothing else',
  handleNotesDrawn: 'Handle: the real Note, drawn with the props of every review view, draws one Text holding its text whole, spoken as its spoken prop says',
  handleRevoke: 'Handle: a revoke grants nothing: its summary says that the approval is removed and names the ENS registrar, its call line is folded, and no call line is drawn above the fold',
  handleBatch: 'Handle: the batch sentence of a smart account\'s renewal is directly under the summary, never folded, and nowhere else',
  handleFee: 'Handle: the fee is handed to the fee rule in the world\'s base units with 18 decimals, and a smart account\'s deposit note is directly under its fee',
  handleExactAmount: 'Handle: on every register and renew view the summary carries, with all six decimals, the amount the call line and the spending check are handed; a view whose fee is shortened sends nothing else',
  handleFigures: 'Handle: every fee row is handed the exact figure the record held before the layout (the figure its press shows), view by view',
  handleRecord: 'Handle: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
};
const RULES = [
  [RULE.handleOrder, ruleHandleOrder],
  [RULE.handleWarnings, ruleHandleWarnings],
  [RULE.handleFold, ruleHandleFold],
  [RULE.handleSummary, ruleHandleSummary],
  [RULE.handleApproval, ruleHandleApproval],
  [RULE.handleApprovalDrawn, ruleHandleApprovalDrawn],
  [RULE.handleNotesDrawn, ruleHandleNotesDrawn],
  [RULE.handleRevoke, ruleHandleRevoke],
  [RULE.handleBatch, ruleHandleBatch],
  [RULE.handleFee, ruleHandleFee],
  [RULE.handleRecord, ruleHandleRecord],
  [RULE.handleExactAmount, ruleHandleExactAmount],
  [RULE.handleFigures, ruleHandleFigures],
];

/** Handle's pieces, as HandleScreen.tsx writes them. */
const HANDLE_TX_APPROVAL_LINES = '        {/* A call line that gives the registrar an allowance names the spender and the exact amount: it stays above "Details", directly under the summary. */}\n        {approvalLineIndexes(job).length > 0 ? <CallLines lines={job.lines} only={approvalLineIndexes(job)} theme={theme} resolver={jobResolver(job)} /> : null}\n';
const HANDLE_AA_APPROVAL_LINES = '        {/* A call line that gives the registrar an allowance names the spender and the exact amount: it stays above "Details", under the summary (and the batch sentence). */}\n        {approvalLineIndexes(job).length > 0 ? <CallLines lines={job.lines} only={approvalLineIndexes(job)} theme={theme} resolver={jobResolver(job)} /> : null}\n';
const HANDLE_TX_CALL_ITEMS = '\n      ...callItems(job, approvalLineIndexes(job)),\n';
const HANDLE_AA_CALL_ITEMS = '            ...callItems(job, approvalLineIndexes(job)),\n            // The register pre-flight';
const HANDLE_BATCH = "        {job.kind === 'renew' && job.renewal && job.calls.length > 1 ? (\n          <Text style={[styles.hint, { color: theme.textMuted }]}>{renewalBatchHeading(job.renewal.plan)}</Text>\n        ) : null}\n";
const HANDLE_DEPOSIT = '        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />\n';
const HANDLE_IMPORTED = '        <ImportedKeyNotice show={activeAccount?.imported === true} />\n';
const HANDLE_TX_SECRET = "        {job.kind === 'prepare' && job.prepareIndex === 2 ? <Note text={t('handle.secretNote')} theme={theme} /> : null}\n";
const HANDLE_TX_FAILED_BOX = "        {eoaQuote.simulation.ok ? null : (\n          <WarningBox>{t('send.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>\n        )}\n";
const HANDLE_TX_DETAILS_END = '        : []),\n    ];\n';
const HANDLE_TX_FOLD = '{txDetails.length > 0 ? <ConfirmDetails theme={theme} look={detailRowLooks.strong} items={txDetails} /> : null}';
const HANDLE_AA_FOLD = "        <ConfirmDetails\n          theme={theme}\n          look={detailRowLooks.strong}\n          items={[\n            ...(job.kind === 'prepare' ? [{ kind: 'line', text: t('handle.prepare.smartNote'";

/** CallLines' own code (src/screens/HandleViews.tsx): the lines it takes, and the filter that keeps the ones it is handed in `only`. */
const HANDLE_CALL_MAP = '{callLineTexts(lines).map((line, i) =>';
const HANDLE_CALL_FILTER = 'only === undefined || only.includes(i) ? (';

const MUTANTS = [
  { id: 'handle-approval-line-folded', what: 'Handle\'s approval call line of a regular account folded under "Details"', rules: [RULE.handleApproval, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_APPROVAL_LINES, ''], [HANDLE_SCREEN_REL, HANDLE_TX_CALL_ITEMS, '\n      ...callItems(job, []),\n']] },
  { id: 'handle-approval-line-below-fee', what: 'Handle\'s approval call line of a smart account drawn below the fee and its deposit note', rules: [RULE.handleApproval, RULE.handleOrder],
    edits: [[HANDLE_SCREEN_REL, HANDLE_AA_APPROVAL_LINES, ''], [HANDLE_SCREEN_REL, HANDLE_DEPOSIT, `${HANDLE_DEPOSIT}${HANDLE_AA_APPROVAL_LINES}`]] },
  { id: 'handle-revoke-summary-other', what: 'the revoke\'s summary built from another kind\'s sentence', rules: [RULE.handleRevoke, RULE.handleRecord],
    edits: [[HANDLE_SUMMARY_REL, "      return t('confirm.summary.handle.revoke');", "      return t('confirm.summary.handle.reverse', { name: job.name });"]] },
  { id: 'handle-batch-line-folded', what: 'the batch sentence of a smart account\'s renewal folded under "Details"', rules: [RULE.handleBatch, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_BATCH, ''], [HANDLE_SCREEN_REL, HANDLE_AA_CALL_ITEMS, `            ...(job.kind === 'renew' && job.renewal && job.calls.length > 1 ? [{ kind: 'line', text: renewalBatchHeading(job.renewal.plan) } as const] : []),\n${HANDLE_AA_CALL_ITEMS}`]] },
  { id: 'handle-batch-line-under-approval', what: 'the batch sentence drawn under the approval call line instead of under the summary', rules: [RULE.handleBatch, RULE.handleOrder],
    edits: [[HANDLE_SCREEN_REL, `${HANDLE_BATCH}${HANDLE_AA_APPROVAL_LINES}`, `${HANDLE_AA_APPROVAL_LINES}${HANDLE_BATCH}`]] },
  { id: 'handle-secret-note-folded', what: 'the secret note of the commitment folded under "Details"', rules: [RULE.handleWarnings, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_SECRET, ''], [HANDLE_SCREEN_REL, HANDLE_TX_CALL_ITEMS, `${HANDLE_TX_CALL_ITEMS}      ...(job.kind === 'prepare' && job.prepareIndex === 2 ? [{ kind: 'line', text: t('handle.secretNote') } as const] : []),\n`]] },
  { id: 'handle-warning-folded', what: 'Handle\'s failed simulation said under "Details" instead of above it', rules: [RULE.handleWarnings, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_FAILED_BOX, ''], [HANDLE_SCREEN_REL, HANDLE_TX_DETAILS_END, "        : [{ kind: 'line', text: t('send.simulation.failed', { reason: eoaQuote.simulation.reason }) } as const]),\n    ];\n"]] },
  { id: 'handle-empty-fold-drawn', what: 'an empty "Details" drawn for a renewal\'s approval refused for a failed simulation', rules: [RULE.handleFold, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_FOLD, '<ConfirmDetails theme={theme} look={detailRowLooks.strong} items={txDetails} />']] },
  { id: 'handle-fold-missing', what: 'the smart account\'s details drawn without the fold', rules: [RULE.handleFold],
    edits: [[HANDLE_SCREEN_REL, HANDLE_AA_FOLD, HANDLE_AA_FOLD.replace('<ConfirmDetails', '<View')]] },
  { id: 'handle-summary-other-source', what: 'Handle\'s smart-account summary built for the regular account', rules: [RULE.handleSummary, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, 'handleSummary({ job, source: smartAccountSource(aaQuote, accountName) })', "handleSummary({ job, source: { kind: 'regular', account: accountName } })"]] },
  { id: 'handle-summary-register-shortened', what: 'the amount of the register summary shortened', rules: [RULE.handleExactAmount, RULE.handleRecord],
    edits: [[HANDLE_SUMMARY_REL, 'amount: formatUsdc(BigInt(job.record.total)), source: from', 'amount: formatUsdc(BigInt(job.record.total)).slice(0, 4), source: from']] },
  { id: 'handle-summary-renew-other-amount', what: 'the renewal summary saying one base unit less than the call', rules: [RULE.handleExactAmount, RULE.handleRecord],
    edits: [[HANDLE_SUMMARY_REL, 'days: HANDLE_DURATION_DAYS, amount: formatUsdc(job.renewal.plan.total)', 'days: HANDLE_DURATION_DAYS, amount: formatUsdc(job.renewal.plan.total - 1n)']] },
  { id: 'handle-fee-rounded-down', what: 'the regular account\'s fee rounded down before the fee rule', rules: [RULE.handleFee, RULE.handleFigures],
    edits: [[HANDLE_SCREEN_REL, "{feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}", "{feeRow(t('send.row.maxFeePaidIn', { symbol }), (eoaQuote.fee / 10n ** 12n) * 10n ** 12n)}"]] },
  { id: 'handle-smart-fee-one-unit-more', what: 'the smart account\'s fee handed to the fee rule one base unit above the quote', rules: [RULE.handleFigures, RULE.handleFee],
    edits: [[HANDLE_SCREEN_REL, "feeRow(t('handle.row.feeSmart'), aaQuote.fee)", "feeRow(t('handle.row.feeSmart'), aaQuote.fee + 1n)"]] },
  { id: 'handle-deposit-note-away', what: 'the deposit note drawn under the imported-key notice instead of the fee', rules: [RULE.handleFee, RULE.handleOrder],
    edits: [[HANDLE_SCREEN_REL, `${HANDLE_DEPOSIT}${HANDLE_IMPORTED}`, `${HANDLE_IMPORTED}${HANDLE_DEPOSIT}`]] },
  { id: 'handle-call-lines-filter-inverted', what: 'CallLines drawing every call line except the approval', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, HANDLE_CALL_FILTER, HANDLE_CALL_FILTER.replace('only.includes(i)', '!only.includes(i)')]] },
  { id: 'handle-call-lines-filter-dropped', what: 'CallLines drawing every call line whatever it is handed', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, HANDLE_CALL_FILTER, HANDLE_CALL_FILTER.replace('only === undefined || only.includes(i)', 'only === undefined || only !== undefined')]] },
  { id: 'handle-call-lines-renumbered', what: 'CallLines numbering the lines it draws from 1 among themselves', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, HANDLE_CALL_MAP, "{callLineTexts(only === undefined ? lines : lines.filter((_, k) => only.includes(k))).map((line, i) =>"],
      [HANDLE_VIEWS_REL, HANDLE_CALL_FILTER, HANDLE_CALL_FILTER.replace('only === undefined || only.includes(i)', 'only === undefined || i < only.length')]] },
  { id: 'handle-call-lines-not-spoken', what: 'CallLines drawing the lines without their spoken label', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, ' accessibilityLabel={spokenCallLine(line, resolver)}', '']] },
  { id: 'handle-note-shortened', what: 'Note drawing only the first 40 characters of its text', rules: [RULE.handleNotesDrawn],
    edits: [[HANDLE_VIEWS_REL, '      {text}\n    </Text>', '      {text.slice(0, 40)}\n    </Text>']] },
];

/** Handle's layout definition: every mutant is planted by its one suite. */
export const HANDLE_LAYOUT = {
  label: 'Handle',
  screen: SCREEN,
  RULES,
  MUTANTS,
  suites: [{ file: 'check-confirm-layout-handle.mjs', rules: true, mutants: MUTANTS.map((m) => m.id) }],
};

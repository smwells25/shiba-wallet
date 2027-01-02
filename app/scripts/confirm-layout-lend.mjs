// A helper for check-confirm-layout-lend.mjs (not a suite): Lend's review
// steps in the one confirm layout, as a layout definition for
// confirm-layout-kit.mjs (its rules, its mutants and the suite that plants
// them).
//
// Lend's review steps (src/screens/LendScreen.tsx, run by its flow table
// lend-trace.mjs in every scenario): the order of the layout; nothing that
// warns or asks under "Details"; the line that says a smart-account
// operation also approves Aave's Pool kept above the fold, directly under the
// summary; one "Details", handed only its items; the summary sentence naming
// the network of the badge, the exact amount and the paying account; the fee
// handed to the fee rule in the world's base units, and the amount that
// leaves never; on every view whose fee is shortened, the amount that leaves
// drawn exactly; every fee row handed the exact figure the record held
// before the layout; and every review step drawn as the flow record holds it.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ROOT } from './source-query.mjs';
import { I18N } from './ui-pieces-eval.mjs';
import * as LEND from './lend-trace.mjs';
import { SPONSORED_LABEL, approvalLineProblems, figuresProblems, reviewsOf, ruleFold, ruleOrder, ruleRecord, ruleWarnings, shortenedViews, summaryProblems } from './confirm-layout-kit.mjs';

const LEND_SCREEN_REL = 'src/screens/LendScreen.tsx';
const LEND_SUMMARY_REL = 'src/screens/lend/lend-summary.ts';
const LEND_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'lend-trace-before.json');
const LEND_REVIEW_KEYS = new Set(['lend-approve', 'lend-confirm', 'lend-aa-confirm']);

/** Lend as a screen of the layout: its flow table and world rule, its review steps, the smart-account step, its record, and the string-table entry of its approval line. */
export const SCREEN = { id: 'lend', name: 'Lend', table: LEND, worldRule: LEND.LEND_WORLD_RULE, keys: LEND_REVIEW_KEYS, aaKey: 'lend-aa-confirm', record: LEND_RECORD_FILE, approvalKey: 'lend.aa.batch' };
const SCREENS = { lend: SCREEN };
const lendReviews = (tree) => reviewsOf(tree, SCREENS.lend);

const ruleLendOrder = (tree) => ruleOrder(tree, SCREENS.lend);
const ruleLendWarnings = (tree) => ruleWarnings(tree, SCREENS.lend);
const ruleLendFold = (tree) => ruleFold(tree, SCREENS.lend);
const ruleLendRecord = (tree) => ruleRecord(tree, SCREENS.lend);

async function ruleLendSummary(tree) {
  const problems = [];
  const numbers = (text) => text.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const v of await lendReviews(tree)) {
    const s = await summaryProblems(v, SCREENS.lend);
    problems.push(...s.problems);
    if (s.text === null) continue;
    const text = s.text;
    // The exact amount: the approval's, as its button says it, or the amount row's, every figure of it.
    const amountFrom = v.key === 'lend-approve'
      ? v.pieces.find((p) => p.type === 'Button')?.props.title ?? ''
      : v.pieces.find((p) => p.type === 'Row')?.props.value ?? '';
    const figures = numbers(amountFrom);
    if (figures.length === 0) problems.push(`"${v.name}" (${v.key}): no amount found to hold the summary to (${json(amountFrom)})`);
    for (const f of figures) if (!new RegExp(`(^|[^\\d.])${f.replace('.', '\\.')}($|[^\\d])`).test(text)) problems.push(`"${v.name}" (${v.key}): the summary does not give the amount ${f} exactly: ${json(text)}`);
  }
  return problems;
}

async function ruleLendFee(tree) {
  const problems = [];
  for (const v of await lendReviews(tree)) {
    const amounts = LEND.LEND_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const sponsored = v.pieces.filter((p) => p.type === 'Row' && p.props.label === SPONSORED_LABEL);
    const where = `"${v.name}" (${v.key})`;
    if (fees.length + sponsored.length !== 1) {
      problems.push(`${where}: ${fees.length} fee rows and ${sponsored.length} sponsored rows, not one fee`);
      continue;
    }
    if (v.key === 'lend-aa-confirm' && v.world.sponsored) {
      if (sponsored.length !== 1 || sponsored[0].props.value !== 'Sponsored — you pay 0') problems.push(`${where}: a sponsored operation does not say "Sponsored — you pay 0"`);
      continue;
    }
    if (fees.length !== 1) {
      problems.push(`${where}: the fee is not handed to the fee rule`);
      continue;
    }
    const fee = fees[0].props;
    const want = v.key === 'lend-aa-confirm' ? amounts.smartAccountFee : amounts.longFee ?? amounts.preparedFee;
    if (fee.feeOrTotal !== want) problems.push(`${where}: the fee rule is handed ${String(fee.feeOrTotal)}, not the world's fee ${String(want)}`);
    if (fee.decimals !== 18) problems.push(`${where}: the fee rule is handed ${fee.decimals} decimals, not 18`);
    const symbolLabel = I18N.t('send.row.maxFeePaidIn', { symbol: fee.symbol });
    if (v.key !== 'lend-aa-confirm' && fee.label !== symbolLabel) problems.push(`${where}: the fee is labelled ${json(fee.label)}, not ${json(symbolLabel)}`);
    const deposit = v.pieces.find((p) => p.type === 'AaDepositNote');
    if (v.key === 'lend-aa-confirm' && (!deposit || deposit.props.symbol !== fee.symbol)) problems.push(`${where}: the fee's symbol ${json(fee.symbol)} is not the deposit note's`);
    if (v.key !== 'lend-approve') {
      const row = v.pieces.find((p) => p.type === 'Row');
      const words = [I18N.t('lend.confirm.supplying'), I18N.t('lend.confirm.withdrawing')];
      if (!row || !words.includes(row.props.label)) problems.push(`${where}: the amount that leaves is not a Row of its own before the fee`);
    }
  }
  return problems;
}

async function ruleLendApprovalLine(tree) {
  const problems = [];
  for (const v of await lendReviews(tree)) {
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    // An operation that approves the Pool has two calls: the approval and the supply.
    const approves = v.key === 'lend-aa-confirm' && items.filter((i) => i.kind === 'row' && /^Call \d+ of 2$/.test(i.label)).length === 2;
    problems.push(...approvalLineProblems(v, SCREENS.lend, approves));
  }
  return problems;
}

const ruleLendFigures = async (tree) => figuresProblems(tree, 'lend', await lendReviews(tree));

/**
 * On every view of Lend whose fee is shortened, the amount that leaves is
 * drawn exactly, above the fold and above the fee: the amount Row
 * ("Supplying" / "Withdrawing"), whose value is the amount in full
 * (formatUnits with every decimal place of the asset) or the whole-position
 * sentence holding it. An approval sends nothing, so its step is not held here.
 */
async function ruleLendExactAmount(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const views = (await shortenedViews(tree, await lendReviews(tree))).filter((v) => v.key !== 'lend-approve');
  if (views.length === 0) return ['no view that sends has a shortened fee, so nothing is held (the table lost its long-fee scenario)'];
  const { symbol, decimals } = LEND.ASSET;
  for (const v of views) {
    const where = `"${v.name}" (${v.key})`;
    const amounts = LEND.LEND_WORLD_RULE.confusables(v.world).amount;
    const at = v.pieces.findIndex((p) => p.type === 'Row' && [I18N.t('lend.confirm.supplying'), I18N.t('lend.confirm.withdrawing')].includes(p.props.label));
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (at < 0 || (fee >= 0 && at > fee) || (fold >= 0 && at > fold)) {
      problems.push(`${where}: the fee is shortened and the amount that leaves is not a Row above the fee and above "Details"`);
      continue;
    }
    const row = v.pieces[at].props;
    const candidates = row.label === I18N.t('lend.confirm.supplying') ? [amounts.typed] : [amounts.typedWithdraw, amounts.supplied];
    const exact = candidates.flatMap((u) => {
      const amount = formatUnits(u, decimals, decimals);
      return [`${amount} ${symbol}`, I18N.t('lend.confirm.all', { amount, symbol })];
    });
    if (!exact.includes(row.value)) problems.push(`${where}: the fee is shortened and the amount that leaves is drawn ${json(row.value)}, not exactly (${json(exact)})`);
  }
  return problems;
}

const RULE = {
  lendOrder: 'Lend: every review step is drawn in the order of the one layout (badge and title, summary and rows, fee, what warns or asks, "Details", buttons)',
  lendWarnings: 'Lend: nothing that warns or asks is folded, and a press refused for a failed simulation has its warning above "Details"',
  lendFold: 'Lend: every review step has one "Details", handed only its theme, look and items',
  lendSummary: 'Lend: every review step has one summary sentence naming the network of the badge, the exact amount and the paying account',
  lendApproval: 'Lend: a smart-account operation that also approves the Pool says so above "Details", directly under the summary, and nowhere else',
  lendFee: 'Lend: every review step shows one fee, handed to the fee rule in the world\'s base units with 18 decimals, and the amount that leaves is a Row of its own',
  lendRecord: 'Lend: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
  lendExactAmount: 'Lend: on every view whose fee is shortened, the amount that leaves is drawn exactly in its own Row, above the fee and above "Details"',
  lendFigures: 'Lend: every fee row is handed the exact figure the record held before the layout (the figure its press shows), view by view',
};
const RULES = [
  [RULE.lendOrder, ruleLendOrder],
  [RULE.lendWarnings, ruleLendWarnings],
  [RULE.lendFold, ruleLendFold],
  [RULE.lendSummary, ruleLendSummary],
  [RULE.lendFee, ruleLendFee],
  [RULE.lendApproval, ruleLendApprovalLine],
  [RULE.lendRecord, ruleLendRecord],
  [RULE.lendExactAmount, ruleLendExactAmount],
  [RULE.lendFigures, ruleLendFigures],
];

/** The folded "From account" row of Lend's regular steps, as the screen writes it. */
const FROM_ROW = "            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),\n";
const FAILED_BOX = "        {eoaQuote.simulation.ok ? null : (\n          <WarningBox>{t('staking.simulation.failed', { reason: lendingSimulationText(eoaQuote.simulation.reason) })}</WarningBox>\n        )}\n";
const DETAILS_OPEN = '        <ConfirmDetails\n          theme={theme}\n          look={detailRowLooks.strong}\n          items={[\n';
const APPROVE_INTRO = "            { kind: 'line', text: t('lend.approve.intro'";
/** The approve step from its failed-simulation box to the start of its first folded line. */
const APPROVE_FAILED_BOX = `${FAILED_BOX}${DETAILS_OPEN}${FROM_ROW}${APPROVE_INTRO}`;
const FAILED_LINE = "            ...(eoaQuote.simulation.ok ? [] : [{ kind: 'line', text: t('staking.simulation.failed', { reason: lendingSimulationText(eoaQuote.simulation.reason) }) } as const]),\n";

const MUTANTS = [
  { id: 'lend-step-changed', what: 'Lend\'s approve step goes back with a message (one step\'s argument changed)', rules: [RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, "<Button title=\"Back\" variant=\"secondary\" onPress={() => backToForm('')} />\n          </>\n        )}\n      </Screen>\n    );\n  }\n\n  // ------------------------------------------------------- confirm (EOA)", "<Button title=\"Back\" variant=\"secondary\" onPress={() => backToForm('back')} />\n          </>\n        )}\n      </Screen>\n    );\n  }\n\n  // ------------------------------------------------------- confirm (EOA)"]] },
  { id: 'lend-warning-folded', what: 'the approval\'s failed simulation said under "Details" instead of above it', rules: [RULE.lendWarnings, RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, APPROVE_FAILED_BOX, `${DETAILS_OPEN}${FROM_ROW}${FAILED_LINE}${APPROVE_INTRO}`]] },
  { id: 'lend-reserve-below-fold', what: 'the reserve card (paused or frozen) drawn after "Details"', rules: [RULE.lendOrder, RULE.lendWarnings],
    edits: [[LEND_SCREEN_REL, "        {/* The reserve card can say that the reserve is paused or frozen: it stays above \"Details\", at the head of the warnings. */}\n        {reserveCard}\n", ''],
      [LEND_SCREEN_REL, "        {phase === 'sending' ? (", "        {reserveCard}\n        {phase === 'sending' ? ("]] },
  { id: 'lend-fold-missing', what: 'the approve step\'s details drawn without the fold', rules: [RULE.lendFold],
    edits: [[LEND_SCREEN_REL, `${DETAILS_OPEN}${FROM_ROW}${APPROVE_INTRO}`, `${DETAILS_OPEN.replace('<ConfirmDetails', '<View')}${FROM_ROW}${APPROVE_INTRO}`]] },
  { id: 'lend-summary-other-source', what: 'the smart account\'s summary built for the regular account', rules: [RULE.lendSummary, RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, 'source: smartAccountSource(aaQuote, accountName)', "source: { kind: 'regular', account: accountName }"]] },
  { id: 'lend-summary-shortened', what: 'the summary\'s amount shortened', rules: [RULE.lendSummary],
    edits: [[LEND_SUMMARY_REL, 'const amount = `${formatLending(plan.quote.amount, d)} ${d.asset.symbol}`;', 'const amount = `${formatLending(plan.quote.amount, d).slice(0, 4)} ${d.asset.symbol}`;']] },
  { id: 'lend-amount-fee-rule', what: 'the amount that leaves handed to the fee rule', rules: [RULE.lendFee],
    edits: [[LEND_SCREEN_REL, `    <Row
      label={plan.action.kind === 'supply' ? t('lend.confirm.supplying') : t('lend.confirm.withdrawing')}
      value={plan.quote.all ? t('lend.confirm.all', { amount: fmt(plan.quote.amount), symbol: asset.symbol }) : \`\${fmt(plan.quote.amount)} \${asset.symbol}\`}
      theme={theme}
    />`, `    <FeeTotalRow
      look={detailRowLooks.strong}
      label={plan.action.kind === 'supply' ? t('lend.confirm.supplying') : t('lend.confirm.withdrawing')}
      feeOrTotal={plan.quote.amount}
      decimals={asset.decimals}
      symbol={asset.symbol}
      theme={theme}
    />`]] },
  { id: 'lend-fee-rounded-down', what: 'the fee rounded down before the fee rule', rules: [RULE.lendFee],
    edits: [[LEND_SCREEN_REL, 'feeOrTotal={fee} decimals={18}', 'feeOrTotal={(fee / 10n ** 12n) * 10n ** 12n} decimals={18}']] },
  { id: 'lend-fee-after-warnings', what: 'the regular confirm\'s fee drawn after the warnings', rules: [RULE.lendOrder],
    edits: [[LEND_SCREEN_REL, "        {amountRow}\n        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        {/* The reserve card", "        {amountRow}\n        {/* The reserve card"],
      [LEND_SCREEN_REL, "<RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />\n        <SpendingPolicyNotice", "<RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />\n        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        <SpendingPolicyNotice"]] },
  { id: 'lend-approval-line-folded', what: 'the smart account\'s approval line folded under "Details"', rules: [RULE.lendApproval, RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, `        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}
`, ''], [LEND_SCREEN_REL, "            ...callItems(lendingCallLines(plan)),\n", "            ...(batch && plan.approval ? [{ kind: 'line', text: t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol }) } as const] : []),\n            ...callItems(lendingCallLines(plan)),\n"]] },
  { id: 'lend-approval-line-below-amount', what: 'the smart account\'s approval line drawn under the amount row', rules: [RULE.lendApproval],
    edits: [[LEND_SCREEN_REL, `        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}
        {amountRow}`, `        {amountRow}
        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}`]] },
  { id: 'lend-detail-dropped', what: 'the worst-case line dropped from "Details"', rules: [RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, "            { kind: 'line', text: t('staking.worstCase', { gwei: formatUnits(eoaQuote.maxFeePerGas, 9, 9), gas: eoaQuote.gasLimit.toString() }) },\n", '']] },
  { id: 'lend-amount-shortened', what: 'the amount that leaves shortened in Lend\'s amount row', rules: [RULE.lendExactAmount],
    edits: [[LEND_SCREEN_REL, ': `${fmt(plan.quote.amount)} ${asset.symbol}`}', ': `${fmt(plan.quote.amount).slice(0, 4)} ${asset.symbol}`}']] },
  { id: 'lend-fee-one-unit-more', what: 'the fee handed to the fee rule one base unit above the quote', rules: [RULE.lendFigures],
    edits: [[LEND_SCREEN_REL, 'feeOrTotal={fee} decimals={18}', 'feeOrTotal={fee + 1n} decimals={18}']] },
  { id: 'lend-sentence-reworded', what: 'a sentence of today reworded (the bundler\'s estimate)', rules: [RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, "{ kind: 'line', text: tx('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).') }", "{ kind: 'line', text: 'The bundler checked the operation.' }"]] },
];

/** Lend's layout definition: every mutant is planted by its one suite. */
export const LEND_LAYOUT = {
  label: 'Lend',
  screen: SCREEN,
  RULES,
  MUTANTS,
  suites: [{ file: 'check-confirm-layout-lend.mjs', rules: true, mutants: MUTANTS.map((m) => m.id) }],
};

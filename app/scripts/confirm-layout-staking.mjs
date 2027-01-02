// A helper for check-confirm-layout-staking.mjs (not a suite): Staking's
// review steps in the one confirm layout, as a layout definition for
// confirm-layout-kit.mjs (its rules, its mutants and the suite that plants
// them).
//
// Staking's review steps (src/screens/StakingScreen.tsx, run by its flow
// table staking-trace.mjs in every scenario), held to the same order,
// warnings, fold, summary and record rules as Lend's; besides: the plan's
// notes and the bundler note of a smart account not deployed yet stay above
// "Details" at the head of the warnings; the approval's Token and Spender
// rows stay above the fee; the line that says a smart-account operation also
// approves the staking contract is directly under the summary and never
// folded; the fee and the worst-case total are handed to the fee rule in the
// world's base units, and a smart account's deposit note is directly under
// its fee; on every view whose fee or total is shortened, the outcome card
// says exactly what leaves; every fee and total row is handed the exact
// figure the record held before the layout.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ROOT } from './source-query.mjs';
import { I18N } from './ui-pieces-eval.mjs';
import * as STAKING from './staking-trace.mjs';
import { SPONSORED_LABEL, approvalLineProblems, figuresProblems, json, reviewsOf, ruleFold, ruleOrder, ruleRecord, ruleWarnings, shortenedViews, summaryProblems, textOf } from './confirm-layout-kit.mjs';

const STAKING_SCREEN_REL = 'src/screens/StakingScreen.tsx';
const STAKING_SUMMARY_REL = 'src/screens/staking/staking-summary.ts';
const STAKING_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'staking-trace-before.json');
const STAKING_REVIEW_KEYS = new Set(['staking-approve', 'staking-confirm', 'staking-aa-confirm']);

/**
 * The sentences of a Staking review view that stay above "Details" at the
 * head of the warnings because they can name a risk: the plan's notes (as the
 * outcome card's plan holds them) and the bundler note on a smart account
 * that is not deployed yet.
 */
function stakingWarningLines(v) {
  const plan = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan ?? null;
  const notes = plan?.notes ?? [];
  const kernel = I18N.t('aa.kernelNote.alchemy');
  const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
  const title = v.pieces.find((p) => p.type === 'Text' && p.props.accessibilityRole === 'header');
  const deploys = items.some((i) => i.kind === 'row' && i.value === 'Will deploy with this operation') && textOf(title).includes('kernel-v3.3');
  return { texts: new Set([...notes, kernel]), required: [...(deploys ? [kernel] : []), ...(v.key === 'staking-approve' ? [] : notes)] };
}

/** Staking as a screen of the layout: its flow table and world rule, its review steps, the smart-account step, its record, the string-table entry of its approval line, and its warning sentences. */
export const SCREEN = {
  id: 'staking', name: 'Staking', table: STAKING, worldRule: STAKING.STAKING_WORLD_RULE, keys: STAKING_REVIEW_KEYS, aaKey: 'staking-aa-confirm', record: STAKING_RECORD_FILE, approvalKey: 'staking.aa.batch',
  warningLines: (v) => stakingWarningLines(v),
};
const SCREENS = { staking: SCREEN };

const stakingReviews = (tree) => reviewsOf(tree, SCREENS.staking);
const ruleStakingOrder = (tree) => ruleOrder(tree, SCREENS.staking);
const ruleStakingWarnings = (tree) => ruleWarnings(tree, SCREENS.staking);
const ruleStakingFold = (tree) => ruleFold(tree, SCREENS.staking);
const ruleStakingRecord = (tree) => ruleRecord(tree, SCREENS.staking);

async function ruleStakingSummary(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  for (const v of await stakingReviews(tree)) {
    const s = await summaryProblems(v, SCREENS.staking);
    problems.push(...s.problems);
    if (s.text === null) continue;
    // The exact amount, every decimal place: the approval's (the token amount typed), or what the outcome card says is sent.
    const amounts = STAKING.STAKING_WORLD_RULE.confusables(v.world).amount;
    const sent = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan?.youSend ?? null;
    const exact = v.key === 'staking-approve'
      ? formatUnits(amounts.typedToken, 18, 18)
      : sent ? formatUnits(sent.amount, sent.decimals, sent.decimals) : null;
    if (exact !== null && !new RegExp(`(^|[^\\d.])${exact.replace('.', '\\.')}($|[^\\d])`).test(s.text)) problems.push(`"${v.name}" (${v.key}): the summary does not give the amount ${exact} exactly: ${json(s.text)}`);
  }
  return problems;
}

async function ruleStakingFee(tree) {
  const problems = [];
  for (const v of await stakingReviews(tree)) {
    const amounts = STAKING.STAKING_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const sponsored = v.pieces.filter((p) => p.type === 'Row' && p.props.label === SPONSORED_LABEL);
    const where = `"${v.name}" (${v.key})`;
    if (v.key === 'staking-aa-confirm') {
      if (v.world.sponsored) {
        if (fees.length !== 0 || sponsored.length !== 1 || sponsored[0].props.value !== 'Sponsored — you pay 0') problems.push(`${where}: a sponsored operation does not say "Sponsored — you pay 0" as its one fee`);
        continue;
      }
      if (fees.length !== 1 || sponsored.length !== 0) {
        problems.push(`${where}: ${fees.length} fee rows and ${sponsored.length} sponsored rows, not one fee handed to the fee rule`);
        continue;
      }
      const fee = fees[0].props;
      if (fee.feeOrTotal !== amounts.smartAccountFee || fee.decimals !== 18) problems.push(`${where}: the fee rule is handed ${String(fee.feeOrTotal)} with ${fee.decimals} decimals, not the world's fee ${String(amounts.smartAccountFee)} with 18`);
      const at = v.pieces.indexOf(fees[0]);
      const deposit = v.pieces[at + 1];
      if (deposit?.type !== 'AaDepositNote' || deposit.props.symbol !== fee.symbol) problems.push(`${where}: the deposit note is not directly under the fee, with the fee's symbol ${json(fee.symbol)}`);
      continue;
    }
    // A regular account: the fee, and (when the transaction sends the network's coin) the worst-case total, both through the fee rule in the world's base units.
    const plan = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan ?? null;
    const value = v.key === 'staking-approve' ? 0n : plan?.main?.value ?? 0n;
    const symbol = fees[0]?.props.symbol;
    const want = [{ label: I18N.t('send.row.maxFeePaidIn', { symbol }), feeOrTotal: amounts.longFee ?? amounts.preparedFee }];
    if (value > 0n) want.push({ label: I18N.localize('Total (worst case)'), feeOrTotal: value + (amounts.longTotalExtra ?? amounts.preparedTotalExtra) });
    const got = fees.map((f) => ({ label: f.props.label, feeOrTotal: f.props.feeOrTotal }));
    const same = got.length === want.length && got.every((g, i) => g.label === want[i].label && g.feeOrTotal === want[i].feeOrTotal);
    if (!same || sponsored.length !== 0) problems.push(`${where}: the fee rule is handed ${json(got.map((g) => [g.label, String(g.feeOrTotal)]))}, not ${json(want.map((w) => [w.label, String(w.feeOrTotal)]))}`);
    if (fees.some((f) => f.props.decimals !== 18)) problems.push(`${where}: the fee rule is handed decimals other than 18`);
  }
  return problems;
}

async function ruleStakingApproval(tree) {
  const problems = [];
  for (const v of await stakingReviews(tree)) {
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    // A smart-account operation approves the staking contract when its plan has an approval and it holds more than one call.
    const plan = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan ?? null;
    const approves = v.key === 'staking-aa-confirm' && plan?.approval != null && items.filter((i) => i.kind === 'row' && /^Call \d+ of \d+$/.test(i.label)).length > 1;
    problems.push(...approvalLineProblems(v, SCREENS.staking, approves));
    // The regular approval: the token and the spender are rows a person checks, above the fee, never folded.
    if (v.key === 'staking-approve') {
      const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
      for (const label of ['Token', 'Spender']) {
        const at = v.pieces.findIndex((p) => p.type === 'Row' && p.props.label === label);
        if (at < 0 || (fee >= 0 && at > fee)) problems.push(`"${v.name}" (${v.key}): the ${label} row is not drawn above the fee`);
        if (items.some((i) => i.label === label)) problems.push(`"${v.name}" (${v.key}): the ${label} row is folded under "Details"`);
      }
    }
  }
  return problems;
}

const ruleStakingFigures = async (tree) => figuresProblems(tree, 'staking', await stakingReviews(tree));

/**
 * On every view of Staking whose fee or total is shortened, the amount that
 * leaves is drawn exactly, above the fee and above "Details": by the outcome
 * card, whose first lines are the plan's summary lines
 * (stakingSummaryLines, drawn first by StakeOutcomeCard in StakingViews.tsx),
 * among them "You send" and the amount in full (formatUnits with all 18
 * decimal places) — the network's coin the transaction sends, or else the
 * token the plan sends. A view that sends nothing (a claim) has no amount to
 * hold; an approval sends nothing, so its step is not held here.
 */
async function ruleStakingExactAmount(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const summaryLines = await tree.evaluator().component('src/wallet/staking.ts', 'stakingSummaryLines');
  if (!tree.text('src/screens/StakingViews.tsx').includes('{stakingSummaryLines(plan).map((line) => (')) problems.push('StakeOutcomeCard does not draw the plan\'s summary lines');
  const views = (await shortenedViews(tree, await stakingReviews(tree))).filter((v) => v.key !== 'staking-approve');
  if (views.length === 0) return ['no view that sends has a shortened fee or total, so nothing is held'];
  for (const v of views) {
    const where = `"${v.name}" (${v.key})`;
    const at = v.pieces.findIndex((p) => p.type === 'StakeOutcomeCard');
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (at < 0 || (fee >= 0 && at > fee) || (fold >= 0 && at > fold)) {
      problems.push(`${where}: a figure is shortened and the outcome card, which says what leaves, is not above the fee and above "Details"`);
      continue;
    }
    const { plan, nativeSymbol } = v.pieces[at].props;
    const sent = plan.main.value > 0n
      ? `You send ${formatUnits(plan.main.value, 18, 18)} ${nativeSymbol}`
      : plan.youSend ? `You send ${formatUnits(plan.youSend.amount, plan.youSend.decimals, plan.youSend.decimals)} ${plan.youSend.symbol}` : null;
    if (sent === null) continue;
    const drawn = summaryLines(plan);
    if (!drawn.includes(sent)) problems.push(`${where}: a figure is shortened and the outcome card does not say exactly ${json(sent)}: ${json(drawn)}`);
  }
  return problems;
}

const RULE = {
  stakingOrder: 'Staking: every review step is drawn in the order of the one layout, the plan\'s notes and the bundler note at the head of the warnings',
  stakingWarnings: 'Staking: nothing that warns or asks is folded, the plan\'s notes and the bundler note are drawn above "Details", and a press refused for a failed simulation has its warning above it',
  stakingFold: 'Staking: every review step has one "Details", handed only its theme, look and items',
  stakingSummary: 'Staking: every review step has one summary sentence naming the network of the badge, the exact amount and the paying account',
  stakingApproval: 'Staking: the token and spender rows of the approval stay above the fee, and a smart-account operation that also approves says so directly under the summary, nowhere else',
  stakingFee: 'Staking: the fee, and the worst-case total when the coin is sent, are handed to the fee rule in the world\'s base units with 18 decimals; a smart account\'s deposit note is directly under its fee',
  stakingExactAmount: 'Staking: on every view whose fee or total is shortened, the amount that leaves is drawn exactly by the outcome card ("You send …"), above the fee and above "Details"',
  stakingFigures: 'Staking: every fee and total row is handed the exact figure the record held before the layout (the figure its press shows), view by view',
  stakingRecord: 'Staking: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
};
const RULES = [
  [RULE.stakingOrder, ruleStakingOrder],
  [RULE.stakingWarnings, ruleStakingWarnings],
  [RULE.stakingFold, ruleStakingFold],
  [RULE.stakingSummary, ruleStakingSummary],
  [RULE.stakingApproval, ruleStakingApproval],
  [RULE.stakingFee, ruleStakingFee],
  [RULE.stakingRecord, ruleStakingRecord],
  [RULE.stakingExactAmount, ruleStakingExactAmount],
  [RULE.stakingFigures, ruleStakingFigures],
];

/** The opening of a "Details" fold as the screens write it. */
const DETAILS_OPEN = '        <ConfirmDetails\n          theme={theme}\n          look={detailRowLooks.strong}\n          items={[\n';
/** Staking's smart-account approval line, as the screen draws it directly under the summary. */
const STAKING_BATCH = `        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('staking.aa.batch', { amount: exact18(plan.approval.amount), symbol: plan.approval.symbol, contract: localize(plan.contractLabel) })}
          </Text>
        ) : null}
`;
const STAKING_BATCH_ITEM = "            ...(batch && plan.approval ? [{ kind: 'line', text: t('staking.aa.batch', { amount: exact18(plan.approval.amount), symbol: plan.approval.symbol, contract: localize(plan.contractLabel) }) } as const] : []),\n";
const STAKING_AA_OUTCOME = '        <StakeOutcomeCard url={url} plan={plan} theme={theme} nativeSymbol={symbol} />\n';
const STAKING_CALLS = '            ...aaQuote.calls.map((c, i) =>\n';
const STAKING_KERNEL = `        {!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('aa.kernelNote.alchemy')}</Text>
        ) : null}
`;
const STAKING_BUNDLER_LINE = "            { kind: 'line', text: tx('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).') },\n";
const STAKING_PLAN_NOTES = '        {/* The plan\'s notes can name a risk of the action: they stay above "Details", at the head of the warnings. */}\n        {planNotes}\n';
const STAKING_FROM_ROW = "            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),\n";
const STAKING_FAILED_BOX = "        {eoaQuote.simulation.ok ? null : (\n          <WarningBox>{t('staking.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>\n        )}\n";
const STAKING_FAILED_LINE = "            ...(eoaQuote.simulation.ok ? [] : [{ kind: 'line', text: t('staking.simulation.failed', { reason: eoaQuote.simulation.reason }) } as const]),\n";
const STAKING_APPROVE_INTRO = "            { kind: 'line', text: t('staking.approve.intro'";
const STAKING_APPROVE_FEE = "        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        <RiskWarnings url={quotedUrl}";

const MUTANTS = [
  { id: 'staking-approval-line-folded', what: 'Staking\'s smart-account approval line folded under "Details"', rules: [RULE.stakingApproval, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, STAKING_BATCH, ''], [STAKING_SCREEN_REL, STAKING_CALLS, `${STAKING_BATCH_ITEM}${STAKING_CALLS}`]] },
  { id: 'staking-approval-line-below-outcome', what: 'Staking\'s smart-account approval line drawn under the outcome card', rules: [RULE.stakingApproval],
    edits: [[STAKING_SCREEN_REL, `${STAKING_BATCH}${STAKING_AA_OUTCOME}`, `${STAKING_AA_OUTCOME}${STAKING_BATCH}`]] },
  { id: 'staking-token-row-folded', what: 'the Token row of Staking\'s approval folded under "Details"', rules: [RULE.stakingApproval, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, '        <Row label="Token" value={plan.approval.token} mono theme={theme} />\n', ''],
      [STAKING_SCREEN_REL, STAKING_APPROVE_INTRO, `            rowDetailItem({ label: 'Token', value: plan.approval.token, mono: true }, localize),\n${STAKING_APPROVE_INTRO}`]] },
  { id: 'staking-kernel-note-folded', what: 'the bundler note of a smart account not deployed yet folded under "Details"', rules: [RULE.stakingWarnings, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, STAKING_KERNEL, ''],
      [STAKING_SCREEN_REL, STAKING_BUNDLER_LINE, `            ...(!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? [{ kind: 'line', text: t('aa.kernelNote.alchemy') } as const] : []),\n${STAKING_BUNDLER_LINE}`]] },
  { id: 'staking-plan-notes-below-fold', what: 'the plan\'s notes of the regular confirm drawn after "Details"', rules: [RULE.stakingWarnings, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, STAKING_PLAN_NOTES, ''], [STAKING_SCREEN_REL, "        {phase === 'sending' ? (", "        {planNotes}\n        {phase === 'sending' ? ("]] },
  { id: 'staking-warning-folded', what: 'the approval\'s failed simulation said under "Details" instead of above it', rules: [RULE.stakingWarnings, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, `${STAKING_FAILED_BOX}${DETAILS_OPEN}${STAKING_FROM_ROW}${STAKING_APPROVE_INTRO}`, `${DETAILS_OPEN}${STAKING_FROM_ROW}${STAKING_FAILED_LINE}${STAKING_APPROVE_INTRO}`]] },
  { id: 'staking-fold-missing', what: 'Staking\'s approve step drawn without the fold', rules: [RULE.stakingFold],
    edits: [[STAKING_SCREEN_REL, `${DETAILS_OPEN}${STAKING_FROM_ROW}${STAKING_APPROVE_INTRO}`, `${DETAILS_OPEN.replace('<ConfirmDetails', '<View')}${STAKING_FROM_ROW}${STAKING_APPROVE_INTRO}`]] },
  { id: 'staking-summary-other-source', what: 'Staking\'s smart-account summary built for the regular account', rules: [RULE.stakingSummary, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, 'source: smartAccountSource(aaQuote, accountName)', "source: { kind: 'regular', account: accountName }"]] },
  { id: 'staking-summary-shortened', what: 'the approval\'s amount shortened in Staking\'s summary', rules: [RULE.stakingSummary],
    edits: [[STAKING_SUMMARY_REL, 'amount: formatUnits(approval.amount, 18, 18),', 'amount: formatUnits(approval.amount, 18, 18).slice(0, 4),']] },
  { id: 'staking-total-without-amount', what: 'the worst-case total handed to the fee rule without the amount sent', rules: [RULE.stakingFee],
    edits: [[STAKING_SCREEN_REL, "feeRow(tx('Total (worst case)'), eoaQuote.total)", "feeRow(tx('Total (worst case)'), eoaQuote.total - eoaQuote.amount)"]] },
  { id: 'staking-sent-shortened', what: 'the outcome card\'s "You send" amount shortened to six decimal places', rules: [RULE.stakingExactAmount],
    edits: [['src/wallet/staking.ts', "`${label} ${a.approximate ? '≈ ' : ''}${formatUnits(a.amount, a.decimals, a.decimals)} ${a.symbol}`", "`${label} ${a.approximate ? '≈ ' : ''}${formatUnits(a.amount, a.decimals, 6)} ${a.symbol}`"]] },
  { id: 'staking-total-one-unit-more', what: 'the worst-case total handed to the fee rule one base unit above the quote', rules: [RULE.stakingFigures],
    edits: [[STAKING_SCREEN_REL, "feeRow(tx('Total (worst case)'), eoaQuote.total)", "feeRow(tx('Total (worst case)'), eoaQuote.total + 1n)"]] },
  { id: 'staking-fee-after-warnings', what: 'the approval\'s fee drawn after the warnings', rules: [RULE.stakingOrder],
    edits: [[STAKING_SCREEN_REL, STAKING_APPROVE_FEE, "        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        <RiskWarnings url={quotedUrl}"]] },
];

/** Staking's layout definition: every mutant is planted by its one suite. */
export const STAKING_LAYOUT = {
  label: 'Staking',
  screen: SCREEN,
  RULES,
  MUTANTS,
  suites: [{ file: 'check-confirm-layout-staking.mjs', rules: true, mutants: MUTANTS.map((m) => m.id) }],
};

// A helper for check-confirm-layout-bridge.mjs and its three companions
// check-confirm-layout-bridge-2.mjs, -bridge-3.mjs and -bridge-4.mjs (not a
// suite): the Bridge's review steps in the one confirm layout, as a layout
// definition for confirm-layout-kit.mjs (its rules, its mutants and the suite
// that plants each). The Bridge's flow table is the slowest of the layout's
// screens and every one of its mutants changes one of its screen files, so
// its mutants are divided among four suites, each running the table at most
// eight times.
//
// The Bridge's review steps (src/screens/BridgeScreen.tsx, run by its flow
// table bridge-trace.mjs in every scenario), held to the same order,
// warnings, fold and record rules as every screen; besides: the adapter's
// notes stay above "Details" at the head of the warnings, and the recipient's
// warnings, the provider's trust statement and the time lines above it on
// every review; the line on the approval (or the pool's lack of one) is above
// the fee and never folded; one summary sentence naming the sending network,
// the receiving network and the provider as the route's header names them
// (the plan's networks; the badge names the same sending network except on a
// confirm left open while the active network changed), the exact amount and
// the paying account (the approval step in its own words); every fee and
// total handed to the fee rule in the world's base units with the decimals
// and symbol of its figure (a provider's fee line only when the model gives
// its figure), a sponsored operation's row "Network fee" kept in words, a
// smart account's deposit note directly under its fee, and the row of what
// leaves the account for the bridge never; on an OP-stack sending network
// the worst-case sentence, the layer 1 data fee, the operator fee and the
// sentence that the layer 1 fee cannot be capped together above "Details";
// and the delivery and mint panels, which confirm a transaction inside a
// transfer card, hand their fee to the fee rule and keep the order of the
// layout (the lines a person checks, the fee, what warns, the buttons).

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ROOT } from './source-query.mjs';
import { I18N } from './ui-pieces-eval.mjs';
import * as BRIDGE from './bridge-trace.mjs';
import { SLOTS, SOURCE_PHRASE_REL, SPONSORED_LABEL, figuresProblems, json, piecesOfView, reviewsOf, ruleFold, ruleOrder, ruleRecord, ruleWarnings, shortenedViews, summaryProblems, textOf } from './confirm-layout-kit.mjs';

const BRIDGE_SCREEN_REL = 'src/screens/BridgeScreen.tsx';
const BRIDGE_SUMMARY_REL = 'src/screens/bridge/bridge-summary.ts';
const BRIDGE_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'bridge-trace-before.json');
const BRIDGE_REVIEW_KEYS = new Set(['bridge-approve', 'bridge-confirm', 'bridge-aa-confirm']);

/**
 * The Bridge as a screen of the layout: its flow table and world rule, its
 * review steps, the smart-account step, its record, the string-table entry of
 * its approval line, the slot of its own pieces, its warning sentences, and
 * the network its summary names.
 */
export const SCREEN = {
  id: 'bridge', name: 'Bridge', table: BRIDGE, worldRule: BRIDGE.BRIDGE_WORLD_RULE, keys: BRIDGE_REVIEW_KEYS, aaKey: 'bridge-aa-confirm', record: BRIDGE_RECORD_FILE, approvalKey: 'bridge.cctp.exactApproval',
  slot: (piece, at) => bridgeSlot(piece, at),
  warningLines: (v) => bridgeWarningLines(v),
  // The sending network is the plan's, as the route's header names it: the
  // badge already names the new network on a confirm left open while the
  // active network changed in Settings, and the calls are still the plan's.
  summaryNetwork: (v) => bridgeRoute(v)?.source,
};
const SCREENS = { bridge: SCREEN };

const bridgeReviews = (tree) => reviewsOf(tree, SCREENS.bridge);
const ruleBridgeOrder = (tree) => ruleOrder(tree, SCREENS.bridge);
const ruleBridgeFold = (tree) => ruleFold(tree, SCREENS.bridge);
const ruleBridgeRecord = (tree) => ruleRecord(tree, SCREENS.bridge);
const BRIDGE_WORLD = BRIDGE.WORLD_CONSTANTS;
/** The network's coin on every network of the table (their profiles' symbol). */
const BRIDGE_SYMBOL = 'test ETH';
/** The provider's fee line of the table's stand-in confirm model (bridge-trace.mjs). */
const BRIDGE_PROVIDER_FEE = 'Messaging fee (stand-in)';
/** The provider's fee line of the stand-in confirm model in a world with `usdcFee`: Circle's fee in USDC, 6 decimals. */
const BRIDGE_USDC_FEE = 'Circle fee (stand-in)';
/** The row of a sponsored smart-account operation, as BridgeScreen.tsx writes it: words, not a figure. */
const BRIDGE_SPONSORED_VALUE = 'Sponsored — you pay 0';
/** The rows of an OP-stack sending network's own fees (wallet/bridge.ts bridgeSourceFeeLines). */
const L1_DATA_FEE_LABEL = 'Layer 1 data fee (estimate)';
const OPERATOR_FEE_LABEL = 'Operator fee (worst case)';
/**
 * The approval line of the table's stand-in confirm model (bridge-trace.mjs):
 * the exact approval of a CCTP plan, or the pool's lack of one.
 */
const BRIDGE_APPROVAL_LINE = /^(Exact approval of \d+|No approval) \(stand-in\)\.$/;
const BRIDGE_LEAVING = /^Leaving your account for the bridge \(amount \+ (fee|Circle fee)\)$/;

/** A sentence of the string table as a pattern, each of `names` caught in order. */
function templatePattern(key, names) {
  const marks = Object.fromEntries(names.map((n, i) => [n, String.fromCharCode(1 + i)]));
  let text = I18N.t(key, marks).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const mark of Object.values(marks)) text = text.replace(mark, '(.+)');
  return new RegExp(`^${text}$`);
}

/** The route a Bridge review's header names: { source, destination, provider }, or null when no header names one. */
function bridgeRoute(v) {
  const header = templatePattern('bridge.confirm.header', ['source', 'destination', 'provider']);
  const match = v.pieces.map((p) => (p.type === 'Text' && p.props.accessibilityRole === 'header' ? textOf(p).match(header) : null)).find(Boolean);
  return match ? { source: match[1], destination: match[2], provider: match[3] } : null;
}

/** The words the sending network's layer 1 note starts with (wallet/bridge.ts bridgeSourceFeeLines): it stays with the fee rows. */
const l1NoteWords = () => I18N.t('bridge.l1.note', { estimate: '\u0000', symbol: '\u0000', percent: '\u0000' }).split('\u0000')[0];
/** The words the worst-case sentence of a layer-2 network starts with: it points at the layer 1 row "below" it, so it stays with the fee rows. */
const l1WorstCaseWords = () => I18N.t('bridge.worstCase.l1', { gwei: '\u0000', gas: '\u0000' }).split('\u0000')[0];

/**
 * The slots of the Bridge's own pieces: every Row of a review is a fee or
 * what leaves the account for the bridge (F); a sentence right after the
 * summary and before the fees is a line a person checks (S); the layer 1
 * note, which says that fee cannot be capped, and a layer-2 network's
 * worst-case sentence, which points at the layer 1 row under it, stay with the
 * fee rows (F).
 */
function bridgeSlot(piece, at) {
  const type = String(piece.type);
  if (type === 'Row') return 2;
  if (type === 'Text' && at.seenSummary && !at.seenDetails) {
    if (at.last <= 1) return 1;
    if (at.last === 2 && (textOf(piece).startsWith(l1NoteWords()) || textOf(piece).startsWith(l1WorstCaseWords()))) return 2;
  }
  return undefined;
}

/**
 * The sentences of a Bridge review that can name a risk and stay above
 * "Details" at the head of the warnings: the adapter's notes (MODEL_NOTE in a
 * world with `modelNotes`) and the bundler note of a smart account not
 * deployed yet.
 */
function bridgeWarningLines(v) {
  const kernel = I18N.t('aa.kernelNote.alchemy');
  const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
  const title = v.pieces.find((p) => p.type === 'Text' && p.props.accessibilityRole === 'header');
  const deploys = items.some((i) => i.kind === 'row' && i.value === 'Will deploy with this operation') && textOf(title).includes('kernel-v3.3');
  return { texts: new Set([BRIDGE_WORLD.MODEL_NOTE, kernel]), required: [...(v.world.modelNotes ? [BRIDGE_WORLD.MODEL_NOTE] : []), ...(deploys ? [kernel] : [])] };
}

/** The index of the last fee piece of a review (a fee or total, a Row, the deposit note), or -1. */
const lastFeeAt = (v) => v.pieces.reduce((at, p, i) => (['FeeTotalRow', 'Row', 'AaDepositNote'].includes(String(p.type)) ? i : at), -1);
const foldAt = (v) => {
  const at = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
  return at < 0 ? v.pieces.length : at;
};

/**
 * The warnings of every review: nothing that warns is folded (the shared
 * rule); the provider's trust statement is drawn above "Details" on every
 * review; and where the model has them, the adapter's note is the first
 * piece after the fees (the head of the warnings) and the recipient's warning
 * a box above "Details".
 */
async function ruleBridgeWarnings(tree) {
  const problems = await ruleWarnings(tree, SCREENS.bridge);
  let noted = 0;
  for (const v of await bridgeReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const fold = foldAt(v);
    const trust = v.pieces.findIndex((p) => p.type === 'TrustStatementCard');
    if (trust < 0 || trust > fold) problems.push(`${where}: the provider's trust statement is not drawn above "Details"`);
    // A time line can say that the mint on the receiving network is a transaction someone has to send (CCTP): it is never folded.
    const time = v.pieces.findIndex((p) => p.type === 'Text' && textOf(p) === BRIDGE_WORLD.TIME_LINE);
    if (time < 0 || time > fold) problems.push(`${where}: the time line is not drawn above "Details"`);
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    if (items.some((i) => i.text === BRIDGE_WORLD.TIME_LINE)) problems.push(`${where}: the time line is folded under "Details"`);
    if (!v.world.modelNotes) continue;
    noted += 1;
    const note = v.pieces.findIndex((p) => p.type === 'Text' && textOf(p) === BRIDGE_WORLD.MODEL_NOTE);
    if (note < 0 || note !== lastFeeAt(v) + 1) problems.push(`${where}: the adapter's note is not at the head of the warnings, directly under the fees`);
    const box = v.pieces.findIndex((p) => p.type === 'WarningBox' && textOf(p) === BRIDGE_WORLD.MODEL_RECIPIENT_WARNING);
    if (box < 0 || box > fold) problems.push(`${where}: the recipient's warning is not a box above "Details"`);
  }
  if (noted === 0) problems.push('no review carries the adapter\'s notes, so nothing is held (the table lost its scenario)');
  return problems;
}

/**
 * One summary sentence, exactly the template of its step built from what the
 * review names: the approval step's in its own words, every other step's
 * naming the amount with every decimal place (the world's amount of the
 * asset the route moves), the paying account as the folded account row names
 * it, and the sending network, the receiving network and the provider as the
 * route's header names them. The sending network is the plan's source, where
 * its calls are signed; it is the badge's on every review but a confirm left
 * open while the active network changed in Settings, where the badge names
 * the new network and the summary still names the plan's.
 */
async function ruleBridgeSummary(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const { sourcePhrase } = await import(pathToFileURL(join(APP_ROOT, SOURCE_PHRASE_REL)).href);
  for (const v of await bridgeReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const s = await summaryProblems(v, SCREENS.bridge);
    problems.push(...s.problems);
    if (s.text === null) continue;
    const route = bridgeRoute(v);
    if (!route) {
      problems.push(`${where}: no header names the route`);
      continue;
    }
    const { source, destination, provider } = route;
    const usdc = provider === 'Circle CCTP (USDC)';
    const amount = usdc ? `${formatUnits(BRIDGE_WORLD.USDC_AMOUNT, 6, 6)} USDC` : `${formatUnits(BRIDGE_WORLD.NATIVE_AMOUNT, 18, 18)} ${BRIDGE_SYMBOL}`;
    const accountRow = (v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? []).find((i) => i.kind === 'row' && /^(From account|Owner account \(signs\))$/.test(i.label));
    const from = sourcePhrase({ kind: v.key === SCREENS.bridge.aaKey ? 'smart' : 'regular', account: accountRow && accountRow.value !== '—' ? accountRow.value : null });
    const want = v.key === 'bridge-approve'
      ? I18N.t('confirm.summary.bridge.approve', { amount, source: from, network: source })
      : I18N.t('confirm.summary.bridge.send', { amount, source: from, network: source, destination, provider });
    if (s.text !== want) problems.push(`${where}: the summary is ${json(s.text)}, not ${json(want)}`);
  }
  return problems;
}

/**
 * The line on the approval (CCTP's exact approval, or the pool's lack of
 * one): above the fees and above "Details" on every review, never folded.
 */
async function ruleBridgeApproval(tree) {
  const problems = [];
  for (const v of await bridgeReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const at = v.pieces.findIndex((p) => p.type === 'Text' && BRIDGE_APPROVAL_LINE.test(textOf(p)));
    const fee = v.pieces.findIndex((p) => ['FeeTotalRow', 'Row'].includes(String(p.type)));
    if (at < 0 || (fee >= 0 && at > fee) || at > foldAt(v)) problems.push(`${where}: the approval line is not drawn above the fees and above "Details"`);
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    if (items.some((i) => BRIDGE_APPROVAL_LINE.test(i.text ?? ''))) problems.push(`${where}: the approval line is folded under "Details"`);
  }
  return problems;
}

/**
 * The fees and totals of every review, each handed to the fee rule with the
 * decimals and the symbol its figure is written in, in order: the provider's
 * fee when the model gives its figure (in the network's coin with 18 decimals
 * in a world with `longFee`, in USDC with 6 in a world with `usdcFee`;
 * otherwise it stays the Row it was), then the step's own fee, on an OP-stack
 * sending network the layer 1 data fee and the operator fee, and the step's
 * worst-case total (the fee plus what the transaction sends, as the balance
 * preview is handed it). A sponsored smart-account operation has no fee row:
 * its row "Network fee" says in words that the account pays nothing, as it
 * did, and is never a figure. What leaves the account for the bridge is one
 * Row, never the fee rule. A smart account's deposit note is directly under
 * its fee, or under the sponsored row.
 */
async function ruleBridgeFee(tree) {
  const problems = [];
  for (const v of await bridgeReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const amounts = BRIDGE.BRIDGE_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const rows = v.pieces.filter((p) => p.type === 'Row');
    if (fees.some((f) => BRIDGE_LEAVING.test(f.props.label))) problems.push(`${where}: what leaves the account for the bridge is handed to the fee rule`);
    if (rows.filter((r) => BRIDGE_LEAVING.test(r.props.label)).length !== 1) problems.push(`${where}: what leaves the account for the bridge is not one Row`);
    const preview = v.pieces.find((p) => p.type === 'BalanceChangePreview')?.props;
    const sent = preview ? (preview.batch ?? [preview.request]).reduce((n, c) => n + (c.value ?? 0n), 0n) : 0n;
    const source = bridgeRoute(v)?.source;
    const coin = (label, amount) => [label, amount, 18, BRIDGE_SYMBOL];
    const eoa = amounts.opStackFee ?? amounts.longFee ?? amounts.eoaFee;
    const layer1 = v.world.opStack ? [coin(I18N.localize(L1_DATA_FEE_LABEL), amounts.l1DataFee), coin(I18N.localize(OPERATOR_FEE_LABEL), amounts.operatorFee)] : [];
    const usdc = v.pieces.some((p) => p.type === 'Text' && p.props.accessibilityRole === 'header' && textOf(p).endsWith('through Circle CCTP (USDC)'));
    const want = v.world.usdcFee ? [[BRIDGE_USDC_FEE, amounts.usdcFee, 6, 'USDC']] : v.world.longFee ? [coin(BRIDGE_PROVIDER_FEE, amounts.longFee)] : [];
    if (v.key === 'bridge-approve') want.push(coin(I18N.t('bridge.row.maxFeeApproval', { symbol: BRIDGE_SYMBOL }), eoa), ...layer1, coin(I18N.localize('Total (worst case)'), eoa));
    else if (v.key === 'bridge-confirm') want.push(coin(I18N.t('bridge.row.maxFeeOn', { source, symbol: BRIDGE_SYMBOL }), eoa), ...layer1, coin(I18N.localize('Total (worst case)'), eoa + sent));
    else {
      const aaFee = v.world.sponsored ? 0n : amounts.smartAccountFee;
      if (!v.world.sponsored) want.push(coin(I18N.localize('Max network fee (bundler estimate)'), aaFee));
      want.push(coin(usdc ? I18N.t('send.aa.row.totalOfWorst', { symbol: BRIDGE_SYMBOL }) : I18N.localize('Total (worst case)'), aaFee + sent));
    }
    const got = fees.map((f) => [f.props.label, f.props.feeOrTotal, f.props.decimals, f.props.symbol]);
    const shown = (list) => json(list.map(([l, x, d, sym]) => [l, String(x), d, sym]));
    const same = got.length === want.length && got.every((g, i) => g.every((x, k) => x === want[i][k]));
    if (!same) problems.push(`${where}: the fee rule is handed ${shown(got)} ([label, amount, decimals, symbol]), not ${shown(want)}`);
    if (!v.world.longFee && !v.world.usdcFee && !rows.some((r) => r.props.label === BRIDGE_PROVIDER_FEE)) problems.push(`${where}: the provider's fee, which the model gives no figure for, is not the Row it was`);
    if (v.key === SCREENS.bridge.aaKey) {
      const sponsoredRows = rows.filter((r) => r.props.label === SPONSORED_LABEL);
      if (v.world.sponsored && (sponsoredRows.length !== 1 || sponsoredRows[0].props.value !== BRIDGE_SPONSORED_VALUE)) {
        problems.push(`${where}: a sponsored operation does not have the one row "${SPONSORED_LABEL}" saying ${json(BRIDGE_SPONSORED_VALUE)}`);
      }
      if (!v.world.sponsored && sponsoredRows.length > 0) problems.push(`${where}: an operation that is not sponsored has the row "${SPONSORED_LABEL}"`);
      const fee = v.world.sponsored ? sponsoredRows[0] : fees.find((f) => f.props.label === I18N.localize('Max network fee (bundler estimate)'));
      const next = fee ? v.pieces[v.pieces.indexOf(fee) + 1] : null;
      if (next?.type !== 'AaDepositNote' || next.props.symbol !== BRIDGE_SYMBOL) problems.push(`${where}: the deposit note is not directly under the fee`);
    }
  }
  return problems;
}

/**
 * On an OP-stack sending network, the regular account's steps draw the
 * network's own fees together, above "Details" and with nothing of them
 * folded: the worst-case sentence (which points at the layer 1 row "below"
 * it) directly above the layer 1 data fee row, the operator fee row directly
 * under that, and directly under them the sentence that the layer 1 data fee
 * cannot be capped. Elsewhere the worst-case sentence (the one without the
 * layer 1 clause) is folded under "Details", and neither layer 1 row nor
 * that sentence is drawn.
 */
async function ruleBridgeLayer1(tree) {
  const problems = [];
  let opStack = 0;
  for (const v of await bridgeReviews(tree)) {
    if (v.key === SCREENS.bridge.aaKey) continue;
    const where = `"${v.name}" (${v.key})`;
    const fold = foldAt(v);
    const at = (test) => v.pieces.findIndex(test);
    const worst = at((p) => p.type === 'Text' && textOf(p).startsWith(l1WorstCaseWords()));
    const note = at((p) => p.type === 'Text' && textOf(p).startsWith(l1NoteWords()));
    const l1 = at((p) => p.type === 'FeeTotalRow' && p.props.label === I18N.localize(L1_DATA_FEE_LABEL));
    const operator = at((p) => p.type === 'FeeTotalRow' && p.props.label === I18N.localize(OPERATOR_FEE_LABEL));
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    const folded = items.filter((i) => typeof i.text === 'string' && (i.text.startsWith(l1WorstCaseWords()) || i.text.startsWith(l1NoteWords())));
    if (!v.world.opStack) {
      if (l1 >= 0 || operator >= 0 || note >= 0 || worst >= 0) problems.push(`${where}: a layer 1 fee or its sentence is drawn on a network that has none`);
      const plainWorst = I18N.t('staking.worstCase', { gwei: '\u0000', gas: '\u0000' }).split('\u0000')[0];
      if (!items.some((i) => typeof i.text === 'string' && i.text.startsWith(plainWorst))) problems.push(`${where}: the worst-case sentence is not folded under "Details"`);
      continue;
    }
    opStack += 1;
    if (folded.length > 0) problems.push(`${where}: a sentence of the layer 1 data fee is folded under "Details": ${json(folded[0].text.slice(0, 60))}`);
    const ok = worst >= 0 && l1 === worst + 1 && operator === l1 + 1 && note === operator + 1 && note < fold;
    if (!ok) problems.push(`${where}: the worst-case sentence, the layer 1 data fee, the operator fee and the sentence that the layer 1 fee cannot be capped are not drawn together in that order above "Details" (at ${json({ worst, l1, operator, note, fold })})`);
  }
  if (opStack === 0) problems.push('no regular review is on an OP-stack sending network, so nothing is held (the table lost its scenario)');
  return problems;
}

/**
 * On every view whose fee or total is shortened, the amount that leaves is
 * said exactly above the fees and above "Details": by the summary (whose
 * exact amount the summary rule holds) and by the Row of what leaves the
 * account for the bridge, a text the fee rule never shortens.
 */
async function ruleBridgeExactAmount(tree) {
  const problems = [];
  const views = await shortenedViews(tree, await bridgeReviews(tree));
  if (views.length === 0) return ['no view has a shortened fee or total, so nothing is held (the table lost its long-fee scenario)'];
  for (const v of views) {
    const where = `"${v.name}" (${v.key})`;
    const summary = v.pieces.findIndex((p) => p.type === 'ConfirmSummary');
    const leaving = v.pieces.findIndex((p) => p.type === 'Row' && BRIDGE_LEAVING.test(p.props.label));
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = foldAt(v);
    if (summary < 0 || summary > fee || summary > fold) problems.push(`${where}: a figure is shortened and the summary is not above the fees and above "Details"`);
    if (leaving < 0 || leaving > fold || String(v.pieces[leaving].props.value).includes('≤')) problems.push(`${where}: a figure is shortened and what leaves for the bridge is not drawn in full above "Details"`);
  }
  return problems;
}

/**
 * The views that draw a delivery or mint panel's quoted step: { name, world,
 * key, index, pieces (the whole view's, for the figures), panels (each
 * panel's own pieces, in order) }. A panel is the innermost View around its
 * fee.
 */
async function bridgePanelViews(tree) {
  const labels = ['bridge.row.maxFeeDelivery', 'bridge.row.maxFeeMint'].map((k) => templatePattern(k, ['symbol']));
  const isPanelFee = (e) => ['Row', 'FeeTotalRow'].includes(String(e.type)) && labels.some((re) => re.test(String(e.props?.label)));
  const within = (el) => {
    const set = new Set();
    const mark = (n) => {
      if (n === null || n === undefined || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(mark);
      set.add(n);
      mark(n.props?.children);
    };
    mark(el.props?.children);
    return set;
  };
  const out = [];
  for (const run of await tree.runsOf(SCREENS.bridge)) {
    run.views.forEach((els, index) => {
      const fees = els.filter(isPanelFee);
      if (fees.length === 0) return;
      const panels = fees.map((fee) => {
        const around = els.filter((e) => e.type === 'View').map((e) => within(e)).filter((set) => set.has(fee)).sort((a, b) => a.size - b.size)[0] ?? new Set();
        return { fee, pieces: piecesOfView(els.filter((e) => around.has(e))) };
      });
      out.push({ name: run.name, world: run.world, key: els.find((e) => e.type === 'Screen')?.key ?? null, index, pieces: piecesOfView(els), panels });
    });
  }
  return out;
}

/**
 * The delivery and mint panels: the fee handed to the fee rule in the world's
 * base units with 18 decimals (never a Row), and the panel's pieces in the
 * order of the layout: the lines a person checks, the fee (with its own
 * sentences), what warns, the buttons; the error box under the buttons stays
 * where it was.
 */
async function ruleBridgePanels(tree) {
  const problems = [];
  const views = await bridgePanelViews(tree);
  if (!views.some((v) => v.panels.some((p) => textOf(p.fee.props.label).includes('delivery'))) || !views.some((v) => v.panels.some((p) => textOf(p.fee.props.label).includes('mint')))) {
    problems.push('the table reaches no delivery panel or no mint panel with its fee');
  }
  const W = new Set(['BalanceChangePreview', 'RiskWarnings', 'WarningBox']);
  for (const v of views) {
    const amounts = BRIDGE.BRIDGE_WORLD_RULE.confusables(v.world).amount;
    for (const { fee, pieces } of v.panels) {
      const where = `"${v.name}" view ${v.index}, the panel "${fee.props.label}"`;
      if (fee.type !== 'FeeTotalRow') problems.push(`${where}: the fee is not handed to the fee rule`);
      else if (fee.props.feeOrTotal !== (amounts.longFee ?? amounts.eoaFee) || fee.props.decimals !== 18) problems.push(`${where}: the fee rule is handed ${String(fee.props.feeOrTotal)} with ${fee.props.decimals} decimals, not the world's fee with 18`);
      // A sentence takes the slot it stands in: before the fee a line a person checks, after it the fee's own
      // sentences, after the first warning the pre-flight's (in the place of its failure box).
      let last = 1;
      let pressed = false;
      for (const p of pieces) {
        const type = String(p.type);
        if (pressed && type === 'WarningBox') continue;
        const slot = type === 'Button' ? 5 : W.has(type) ? 3 : type === 'FeeTotalRow' || type === 'Row' ? 2 : type === 'Text' ? Math.max(last, 1) : null;
        if (slot === null) {
          problems.push(`${where}: a piece this suite has no slot for: ${type}`);
          break;
        }
        if (slot < last) {
          problems.push(`${where}: ${type} (${SLOTS[slot]}) is drawn after ${SLOTS[last]}`);
          break;
        }
        last = slot;
        if (type === 'Button') pressed = true;
      }
    }
  }
  return problems;
}

const ruleBridgeFigures = async (tree) => figuresProblems(tree, 'bridge', [...(await bridgeReviews(tree)), ...(await bridgePanelViews(tree))]);

const RULE = {
  bridgeOrder: 'Bridge: every review step is drawn in the order of the one layout, the lines a person checks under the summary and the adapter\'s notes at the head of the warnings',
  bridgeWarnings: 'Bridge: nothing that warns or asks is folded; the trust statement, the recipient\'s warning and the time lines are above "Details" and the adapter\'s note heads the warnings; a press refused for a failed simulation has its warning above',
  bridgeFold: 'Bridge: every review step has one "Details", handed only its theme, look and items',
  bridgeSummary: 'Bridge: every review step has one summary sentence, its step\'s template naming the exact amount, the paying account, and the sending network, receiving network and provider of the route',
  bridgeApproval: 'Bridge: the line on the approval is drawn above the fees and above "Details" on every review step, and never folded',
  bridgeFee: 'Bridge: every fee and total is handed to the fee rule in the world\'s base units with the decimals and symbol of its figure (a provider\'s fee only with its figure), a sponsored operation keeps its row "Network fee" in words, what leaves for the bridge stays one Row, and a smart account\'s deposit note is directly under its fee',
  bridgeLayer1: 'Bridge: on an OP-stack sending network the worst-case sentence, the layer 1 data fee, the operator fee and the sentence that the layer 1 fee cannot be capped are drawn together above "Details", never folded',
  bridgeExactAmount: 'Bridge: on every view whose fee or total is shortened, the summary and the Row of what leaves for the bridge are drawn in full above the fees and above "Details"',
  bridgePanels: 'Bridge: the delivery and mint panels hand their fee to the fee rule in the world\'s base units and keep the order of the layout',
  bridgeFigures: 'Bridge: every fee and total row of the reviews and the panels is handed the exact figure the record held before the layout (the figure its press shows), view by view',
  bridgeRecord: 'Bridge: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
};
const RULES = [
  [RULE.bridgeOrder, ruleBridgeOrder],
  [RULE.bridgeWarnings, ruleBridgeWarnings],
  [RULE.bridgeFold, ruleBridgeFold],
  [RULE.bridgeSummary, ruleBridgeSummary],
  [RULE.bridgeApproval, ruleBridgeApproval],
  [RULE.bridgeFee, ruleBridgeFee],
  [RULE.bridgeLayer1, ruleBridgeLayer1],
  [RULE.bridgeRecord, ruleBridgeRecord],
  [RULE.bridgeExactAmount, ruleBridgeExactAmount],
  [RULE.bridgePanels, ruleBridgePanels],
  [RULE.bridgeFigures, ruleBridgeFigures],
];

/** The Bridge's pieces, as BridgeScreen.tsx writes them. */
const BRIDGE_NOTES = "      notes: model.notes.map((n) => (\n";
const BRIDGE_FEE_NOTE_ITEMS = "      ...model.feeLines.map((f) => ({ kind: 'line', text: f.note }) as const),\n";
const BRIDGE_TIME_LINES = "          {model.timeLines.map((line) => (\n            <Text key={line} style={[styles.hint, { color: theme.textMuted }]}>{line}</Text>\n          ))}\n";
const BRIDGE_RECIPIENT_BOXES = '          {recipientWarnings.map((line) => (\n            <WarningBox key={line}>{line}</WarningBox>\n          ))}\n';
const BRIDGE_APPROVAL = '          <Text style={[styles.hint, { color: theme.text }]}>{model.approvalLine}</Text>\n';
const BRIDGE_POOL_ITEM = "      { kind: 'line', text: model.pinnedPool, tone: 'text' },\n";
const BRIDGE_LEAVING_ROW = `          <Row
            label={p.asset === 'usdc' ? 'Leaving your account for the bridge (amount + Circle fee)' : 'Leaving your account for the bridge (amount + fee)'}
            value={model.total}
            theme={theme}
          />`;
const BRIDGE_CONFIRM_FEE = "feeRowOf(theme, t('bridge.row.maxFeeOn', { source: plan.sourceLabel, symbol }), eoaQuote.fee, symbol)";
const BRIDGE_CONFIRM_TOTAL = "        {feeRowOf(theme, tx('Total (worst case)'), eoaQuote.total, symbol)}\n";
const BRIDGE_CONFIRM_RISK = '        <RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />\n        <SpendingPolicyNotice owner={account.address} quote={eoaQuote} from={account.address} />\n';
const BRIDGE_CONFIRM_CAUTIONS = '        {parts.cautions}\n        <BalanceChangePreview url={quotedUrl} request={{ from: account.address, to: eoaQuote.to, value: eoaQuote.amount,';
const BRIDGE_CONFIRM_FOLD_END = "            ...preflightPassed(eoaQuote.simulation.ok),\n          ]}\n        />\n        {phase === 'sending' ? (";
const BRIDGE_CONFIRM_FOLD = '        <ConfirmDetails\n          theme={theme}\n          look={detailRowLooks.strong}\n          items={[\n            ...(approveTxid';
const BRIDGE_AA_DEPOSIT = '        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />\n';
const BRIDGE_AA_TOTAL = "        {feeRowOf(theme, plan.asset === 'usdc' ? t('send.aa.row.totalOfWorst', { symbol }) : tx('Total (worst case)'), aaQuote.total, symbol)}\n";
const BRIDGE_DELIVERY_FEE = "          {feeRowOf(theme, t('bridge.row.maxFeeDelivery', { symbol }), quote.q.fee, symbol)}";
const BRIDGE_MINT_FEE = "          {feeRowOf(theme, t('bridge.row.maxFeeMint', { symbol }), quote.q.fee, symbol)}\n";
const BRIDGE_MINT_RISK = '          <RiskWarnings url={quote.url} wallet={fromAddress} to={quote.q.to} data={quote.q.data} transfersSubmittedByOthers={false} />\n';
const BRIDGE_FIGURE_DECIMALS = 'decimals={figure.decimals}';
const BRIDGE_SPONSORED_ROW = '{aaQuote.sponsored ? <Row label="Network fee"';
const BRIDGE_KERNEL_NOTE = "        {!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? <Text style={[styles.hint, { color: theme.textMuted }]}>{t('aa.kernelNote.alchemy')}</Text> : null}\n";
const BRIDGE_L1_NOTE = '          {sourceFees.note ? <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceFees.note}</Text> : null}\n';
const BRIDGE_L1_WORST_CASE = '{q.opStack ? <Text style={[styles.hint, { color: theme.textMuted }]}>{sourceFees.worstCase}</Text> : null}';

const MUTANTS = [
  { id: 'bridge-note-folded', what: 'the adapter\'s notes folded under "Details"', rules: [RULE.bridgeWarnings, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_NOTES, '      notes: ([] as string[]).map((n) => (\n'], [BRIDGE_SCREEN_REL, BRIDGE_FEE_NOTE_ITEMS, `${BRIDGE_FEE_NOTE_ITEMS}      ...model.notes.map((n) => ({ kind: 'line', text: n }) as const),\n`]] },
  { id: 'bridge-recipient-warning-folded', what: 'the recipient\'s warning folded under "Details" as a line', rules: [RULE.bridgeWarnings, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_RECIPIENT_BOXES, ''], [BRIDGE_SCREEN_REL, BRIDGE_FEE_NOTE_ITEMS, `${BRIDGE_FEE_NOTE_ITEMS}      ...recipientWarnings.map((line) => ({ kind: 'line', text: line }) as const),\n`]] },
  { id: 'bridge-trust-below-fold', what: 'the trust statement and the recipient\'s warnings drawn after "Details" on the regular confirm', rules: [RULE.bridgeWarnings, RULE.bridgeOrder],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_CONFIRM_CAUTIONS, BRIDGE_CONFIRM_CAUTIONS.replace('        {parts.cautions}\n', '')], [BRIDGE_SCREEN_REL, BRIDGE_CONFIRM_FOLD_END, BRIDGE_CONFIRM_FOLD_END.replace("        {phase === 'sending' ? (", "        {parts.cautions}\n        {phase === 'sending' ? (")]] },
  { id: 'bridge-fold-missing', what: 'the regular confirm\'s details drawn without the fold', rules: [RULE.bridgeFold],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_CONFIRM_FOLD, BRIDGE_CONFIRM_FOLD.replace('<ConfirmDetails', '<View')]] },
  { id: 'bridge-summary-other-source', what: 'the smart account\'s summary built for the regular account', rules: [RULE.bridgeSummary, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, 'source: smartAccountSource(aaQuote, accountName)', "source: { kind: 'regular', account: accountName }"]] },
  { id: 'bridge-summary-badge-network', what: 'the summary naming the network of the badge, not the plan\'s sending network', rules: [RULE.bridgeSummary, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, "bridgeSummary({ step: 'send', plan, source: { kind: 'regular', account: accountName } })", "bridgeSummary({ step: 'send', plan: { ...plan, sourceLabel: evmChain.label }, source: { kind: 'regular', account: accountName } })"]] },
  { id: 'bridge-summary-shortened', what: 'the amount of the summary shortened', rules: [RULE.bridgeSummary],
    edits: [[BRIDGE_SUMMARY_REL, '`${formatUnits(amount, decimals, decimals)} ${bridgeAssetLabel(plan.asset, plan.nativeSymbol)}`', '`${formatUnits(amount, decimals, decimals).slice(0, 4)} ${bridgeAssetLabel(plan.asset, plan.nativeSymbol)}`']] },
  { id: 'bridge-summary-destination', what: 'the summary naming the sending network as the receiving one', rules: [RULE.bridgeSummary, RULE.bridgeRecord],
    edits: [[BRIDGE_SUMMARY_REL, '    destination: plan.destinationLabel,\n', '    destination: network,\n']] },
  { id: 'bridge-approval-line-folded', what: 'the line on the approval folded under "Details"', rules: [RULE.bridgeApproval, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_APPROVAL, ''], [BRIDGE_SCREEN_REL, BRIDGE_POOL_ITEM, `${BRIDGE_POOL_ITEM}      { kind: 'line', text: model.approvalLine, tone: 'text' },\n`]] },
  { id: 'bridge-leaving-fee-rule', what: 'what leaves the account for the bridge handed to the fee rule', rules: [RULE.bridgeFee],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_LEAVING_ROW, "          {feeRowOf(theme, p.asset === 'usdc' ? 'Leaving your account for the bridge (amount + Circle fee)' : 'Leaving your account for the bridge (amount + fee)', p.call.value + p.messagingFee, symbol)}"]] },
  { id: 'bridge-fee-rounded-down', what: 'the regular confirm\'s fee rounded down before the fee rule', rules: [RULE.bridgeFee, RULE.bridgeFigures],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_CONFIRM_FEE, BRIDGE_CONFIRM_FEE.replace('eoaQuote.fee, symbol)', '(eoaQuote.fee / 10n ** 12n) * 10n ** 12n, symbol)')]] },
  { id: 'bridge-provider-fee-no-figure', what: 'the provider\'s fee drawn as a Row although the model gives its figure', rules: [RULE.bridgeFee, RULE.bridgeFigures],
    edits: [[BRIDGE_SCREEN_REL, '{model.feeLines.map((f) => feeFigureRow(theme, f.label, f.value, f.figure))}', '{model.feeLines.map((f) => feeFigureRow(theme, f.label, f.value, null))}']] },
  { id: 'bridge-total-after-warnings', what: 'the regular confirm\'s worst-case total drawn after the risk card', rules: [RULE.bridgeOrder],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_CONFIRM_TOTAL, ''], [BRIDGE_SCREEN_REL, BRIDGE_CONFIRM_RISK, `${BRIDGE_CONFIRM_RISK}${BRIDGE_CONFIRM_TOTAL}`]] },
  { id: 'bridge-deposit-note-away', what: 'the deposit note drawn under the total instead of the fee', rules: [RULE.bridgeFee],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_AA_DEPOSIT, ''], [BRIDGE_SCREEN_REL, BRIDGE_AA_TOTAL, `${BRIDGE_AA_TOTAL}${BRIDGE_AA_DEPOSIT}`]] },
  { id: 'bridge-detail-dropped', what: 'the fee notes dropped from "Details"', rules: [RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_FEE_NOTE_ITEMS, '']] },
  { id: 'bridge-time-folded', what: 'the time lines folded under "Details"', rules: [RULE.bridgeWarnings, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_TIME_LINES, ''], [BRIDGE_SCREEN_REL, BRIDGE_FEE_NOTE_ITEMS, `${BRIDGE_FEE_NOTE_ITEMS}      ...model.timeLines.map((line) => ({ kind: 'line', text: line }) as const),\n`]] },
  { id: 'bridge-sentence-reworded', what: 'a sentence of today reworded (the pre-flight simulation)', rules: [RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, "[{ kind: 'line', text: tx('Pre-flight simulation passed (eth_call).') } as const]", "[{ kind: 'line', text: 'The simulation passed.' } as const]"]] },
  { id: 'bridge-delivery-fee-row', what: 'the delivery panel\'s fee drawn as a Row again', rules: [RULE.bridgePanels, RULE.bridgeFigures],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_DELIVERY_FEE, "          <Row label={t('bridge.row.maxFeeDelivery', { symbol })} value={`${exact18(quote.q.fee)} ${symbol}`} theme={theme} />"]] },
  { id: 'bridge-mint-fee-after-risk', what: 'the mint panel\'s fee drawn after its risk card', rules: [RULE.bridgePanels],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_MINT_FEE, ''], [BRIDGE_SCREEN_REL, BRIDGE_MINT_RISK, `${BRIDGE_MINT_RISK}${BRIDGE_MINT_FEE}`]] },
  { id: 'bridge-mint-fee-one-unit-more', what: 'the mint panel\'s fee handed to the fee rule one base unit above the quote', rules: [RULE.bridgeFigures, RULE.bridgePanels],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_MINT_FEE, BRIDGE_MINT_FEE.replace('quote.q.fee, symbol)', 'quote.q.fee + 1n, symbol)')]] },
  { id: 'bridge-summary-above-nothing', what: 'the summary drawn under the fees on the approval step', rules: [RULE.bridgeExactAmount, RULE.bridgeOrder],
    edits: [[BRIDGE_SCREEN_REL, "        <ConfirmSummary theme={theme} text={bridgeSummary({ step: 'approve', plan, source: { kind: 'regular', account: accountName } })} />\n", ''],
      [BRIDGE_SCREEN_REL, "        {feeRowOf(theme, tx('Total (worst case)'), eoaQuote.total, symbol, t('bridge.approve.totalNote', { symbol }))}\n", "        {feeRowOf(theme, tx('Total (worst case)'), eoaQuote.total, symbol, t('bridge.approve.totalNote', { symbol }))}\n        <ConfirmSummary theme={theme} text={bridgeSummary({ step: 'approve', plan, source: { kind: 'regular', account: accountName } })} />\n"]] },
  { id: 'bridge-figure-decimals-18', what: 'a fee figure handed to the fee rule with 18 decimals whatever its own (Circle\'s fee in USDC has 6)', rules: [RULE.bridgeFee, RULE.bridgeFigures, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_FIGURE_DECIMALS, 'decimals={18}']] },
  { id: 'bridge-sponsored-fee-rule', what: 'a sponsored operation\'s fee handed to the fee rule instead of the row "Network fee"', rules: [RULE.bridgeFee, RULE.bridgeFigures, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_SPONSORED_ROW, '{false ? <Row label="Network fee"']] },
  { id: 'bridge-kernel-note-gone', what: 'the bundler note of a Kernel account not deployed yet not drawn', rules: [RULE.bridgeWarnings, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_KERNEL_NOTE, '']] },
  { id: 'bridge-l1-note-gone', what: 'the sentence that the layer 1 data fee cannot be capped not drawn', rules: [RULE.bridgeLayer1, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_L1_NOTE, '']] },
  { id: 'bridge-l1-worst-case-gone', what: 'the worst-case sentence of an OP-stack network not drawn above its layer 1 rows', rules: [RULE.bridgeLayer1, RULE.bridgeRecord],
    edits: [[BRIDGE_SCREEN_REL, BRIDGE_L1_WORST_CASE, '{null}']] },
];

/**
 * The Bridge's layout definition. Every mutant changes a screen file, so each
 * costs a run of the flow table: the suite that runs the rules (one more run)
 * plants seven, the second and the third seven each, and the fourth the five
 * that hold the OP-stack fees, a sponsored operation, an account not deployed
 * yet and a fee figure of other decimals.
 */
export const BRIDGE_LAYOUT = {
  label: 'the Bridge',
  screen: SCREEN,
  RULES,
  MUTANTS,
  suites: [
    { file: 'check-confirm-layout-bridge.mjs', rules: true, mutants: MUTANTS.slice(0, 7).map((m) => m.id) },
    { file: 'check-confirm-layout-bridge-2.mjs', rules: false, mutants: MUTANTS.slice(7, 14).map((m) => m.id) },
    { file: 'check-confirm-layout-bridge-3.mjs', rules: false, mutants: MUTANTS.slice(14, 21).map((m) => m.id) },
    { file: 'check-confirm-layout-bridge-4.mjs', rules: false, mutants: MUTANTS.slice(21).map((m) => m.id) },
  ],
};

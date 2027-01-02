// Entirely OFFLINE: mutants of the Send screen's parts (the screen's file, its
// send step, src/screens/send/send-flow.ts, and its quoting,
// src/screens/send/quote-flow.ts), each planted in the part that holds its
// anchor (send-flow-rules.mjs overlayOf) and held to the row of
// check-send-flow.mjs that it names.
//
// check-send-flow.mjs holds every scenario of the current tree to the record
// (fixtures/send-trace-before.json) and holds the rows of the rules over every
// scenario; this suite runs each mutant on the scenarios that can catch it and
// requires the row it names to fail there. The scenarios of a family, and
// those with a cancelled device prompt or a refusal of the spending gate, are
// read from the record, which check-send-flow.mjs requires the current tree to
// give event for event.
//
// Sections 1 to 3 each begin with the verdict they use, held on two made-up
// mutants of the send step that it must not count as caught: a comment, which
// changes nothing any scenario records, and a statement cut short, which does
// not load. A verdict that counted either as caught would count a mutant as
// caught that proves nothing.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs; each is a row of check-send-flow.mjs,
//      section 0). When one does not hold, the rest of this suite is not run.
//   1. The gates moved or dropped, for every family and source, each failing
//      the GATE ORDER of the families it names.
//   2. A cancelled device prompt and a refusal of the spending gate that do not
//      end the send, each failing A REFUSAL ENDS THE SEND.
//   3. Mutants of the screen's steps, each caught by the record in the
//      scenarios it names.
//   4. A wrong value or effect handed by the screen to the Review or to Max
//      (planted in the screen's calls of the steps, where it hands them over;
//      the type of the hand-off alone does not refuse these), each caught by
//      the record in the scenarios it names.
//
// The key read moved before the device prompt is planted by
// check-send-flow-key-mutants.mjs. A mutant that cannot be built is a FAIL
// line, never a pass. A mutant that does not load is not a catch.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-send-flow-mutants.mjs

import { check, failed, passed } from './harness.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import {
  BTC, ENDS, EXPECTED_GATES, PASSKEY_SEND_AT, PROMPT_AT,
  endProblems, gateProblems, overlayOf, plantedText, scenariosSending, screenMutant, screenVerdict, sendsByFamily, theRecord, tracesOf,
} from './send-flow-rules.mjs';

console.log("check-send-flow-mutants: 0. the rules of the helper's stand-in React and loader, on which the record rests");
const RULES = await probeRows(FLOW_TRACE);
/** Whether the rows of the helper's rules all hold (and there is at least one). */
const rulesHold = (rows) => rows.length > 0 && rows.every(([, ok]) => ok);
check(`the helper's rules hold (${RULES.length}; each is a row of check-send-flow.mjs, section 0)`, rulesHold(RULES), RULES.filter(([, ok]) => !ok).map(([name]) => name).join('; '));
check('…mutant caught: a rule that does not hold, or no rule at all, is not taken as the rules holding', !rulesHold([...RULES, ['a planted rule', false, '']]) && !rulesHold([]));
if (!rulesHold(RULES)) {
  check('the mutants are planted only through a helper that keeps the rules above', false, 'the rest of this suite was not run');
  console.log(`\ncheck-send-flow-mutants: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
const RECORD = theRecord();
const BY_FAMILY = sendsByFamily(RECORD);
/** The scenarios that send for a family, in the record. */
const scenariosOf = (...families) => scenariosSending(BY_FAMILY, ...families);

console.log('\ncheck-send-flow-mutants: 1. the gates moved or dropped, for every family and source');

// ---- The gates moved or dropped, for every family and source, caught by the order of the gates (planted in send-flow.ts).
/**
 * The verdict on a mutant of the gates: caught when a send of `families` does not pass its gates in order, and not
 * caught when every send does or when the mutant does not load.
 */
async function gateVerdict(pairs, families) {
  const { overlay, why, planted } = overlayOf(pairs);
  if (overlay === null) return { planted, caught: false, loadError: undefined, detail: why };
  const names = scenariosOf(...families);
  const traces = await tracesOf(overlay, names);
  const problems = gateProblems(traces, families);
  // A mutant that does not load is not a catch; a run the mutant stops (a held call it no longer makes) is one.
  const loadError = problems.find((p) => p.includes('did not run (["error","load:'));
  return { planted, caught: names.length > 0 && problems.length > 0 && !loadError, loadError, detail: loadError ?? problems[0] ?? 'every send passed its gates in order' };
}
async function gateMutant(what, pairs, families) {
  const { planted, caught, detail } = await gateVerdict(pairs, families);
  check(`MUTANT (${what}) [planted in ${plantedText(planted)}] fails the GATE ORDER of ${families.join(', ')}`, caught, detail);
}
// Two made-up mutants of the send step that no verdict may count as caught: a comment, which changes nothing any
// scenario records, and a statement cut short, which does not load.
const NOTHING_CHANGED = [[PROMPT_AT, `  // A planted comment that changes nothing.\n${PROMPT_AT}`]];
const NOT_LOADING = [[PROMPT_AT, `  const auth = await ;\n${PROMPT_AT}`]];
{
  const unchanged = await gateVerdict(NOTHING_CHANGED, ['Ethereum, regular account']);
  check("the gates' verdict: a planted change that no scenario records (a comment) is not counted as caught", !unchanged.caught && unchanged.loadError === undefined, unchanged.detail);
  const unloaded = await gateVerdict(NOT_LOADING, ['Ethereum, regular account']);
  check("the gates' verdict: a planted change that does not load is not counted as caught", !unloaded.caught && unloaded.loadError !== undefined, unloaded.detail);
}
const SPENDING_AT = "  if (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa') {";
const AUTH_REFUSED_AT = "  if (!auth.ok) {\n    Alert.alert(tx('Not sent'), auth.message);\n    return;\n  }";
const LATE_GATE = "{ const w = await spendingGateForQuote({ chain: evmChain.caip2, owner: quotedFrom, from: quotedFrom, quote, url: sendUrl, authenticateOverride: false }); if (!w) return; }";
/** The spending gate skipped for the family of `cond` and asked after the device prompt instead. */
const gateAfterPrompt = (cond) => [
  [SPENDING_AT, `  if (!(${cond}) && (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa')) {`],
  [AUTH_REFUSED_AT, `${AUTH_REFUSED_AT}\n  if (${cond}) ${LATE_GATE}`],
];
await gateMutant('the spending gate moved after the device prompt: Ethereum', gateAfterPrompt("quote.kind === 'evm'"), ['Ethereum, regular account', 'Ethereum, imported key']);
await gateMutant('the spending gate moved after the device prompt: token', gateAfterPrompt("quote.kind === 'erc20'"), ['token, regular account']);
await gateMutant('the spending gate moved after the device prompt: NFT', gateAfterPrompt("quote.kind === 'nft'"), ['NFT, regular account']);
await gateMutant('the spending gate moved after the device prompt: smart account', gateAfterPrompt("quote.kind === 'aa'"), ['smart account, owner key', 'smart account, owner key, token', 'smart account, fee in USDC']);
await gateMutant("the spending gate dropped on the passkey's path", [[SPENDING_AT, "  if (!(quote.kind === 'aa' && quote.passkey) && (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa')) {"]], ['smart account, passkey', 'smart account, passkey, token']);
await gateMutant('a spending gate given to Bitcoin, Dogecoin and Solana', [[SPENDING_AT, "  if (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa' || quote.kind === 'utxo' || quote.kind === 'sol') {"]], ['Bitcoin', 'Bitcoin signet', 'Dogecoin', 'Solana', 'Solana devnet']);
const PROMPT_DROPPED = (cond) => [[PROMPT_AT, `  const auth = (${cond}) ? { ok: true as const, gated: true } : await requireLocalAuth(`]];
await gateMutant('the device prompt dropped: Bitcoin and Bitcoin signet', PROMPT_DROPPED(`quote.kind === 'utxo' && route.params.chainId === ${BTC}`), ['Bitcoin', 'Bitcoin signet']);
await gateMutant('the device prompt dropped: Dogecoin', PROMPT_DROPPED(`quote.kind === 'utxo' && route.params.chainId !== ${BTC}`), ['Dogecoin']);
await gateMutant('the device prompt dropped: Solana', PROMPT_DROPPED("quote.kind === 'sol'"), ['Solana', 'Solana devnet']);
await gateMutant('the device prompt dropped: Ethereum, token and NFT', PROMPT_DROPPED("quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft'"), ['Ethereum, regular account', 'Ethereum, imported key', 'token, regular account', 'NFT, regular account']);
await gateMutant('the device prompt dropped: smart account', PROMPT_DROPPED("quote.kind === 'aa'"), ['smart account, owner key', 'smart account, owner key, token', 'smart account, fee in USDC', 'smart account, fee in USDC, no estimate before the prompt']);
await gateMutant("a device prompt given to the passkey's path", [[PASSKEY_SEND_AT, `      await requireLocalAuth('passkey');\n${PASSKEY_SEND_AT}`]], ['smart account, passkey', 'smart account, passkey, token']);
const BUNDLER_AT = '    if (preBundle) {';
await gateMutant("the bundler's check dropped: smart account with the owner's key", [[BUNDLER_AT, '    if (preBundle && (quote.passkey || quote.tokenGas)) {']], ['smart account, owner key', 'smart account, owner key, token']);
await gateMutant("the bundler's check dropped: fee in USDC", [[BUNDLER_AT, '    if (preBundle && !quote.tokenGas) {']], ['smart account, fee in USDC', 'smart account, fee in USDC, no estimate before the prompt']);
await gateMutant("the bundler's check dropped: passkey", [[BUNDLER_AT, '    if (preBundle && !quote.passkey) {']], ['smart account, passkey', 'smart account, passkey, token']);
await gateMutant('the "approved" stage dropped: smart account', [["  if (quote.kind === 'aa') await afterDeviceApproval(step);", "  if (quote.kind === 'aa' && quote.tokenGas) await afterDeviceApproval(step);"]], ['smart account, owner key', 'smart account, owner key, token']);
await gateMutant('the endpoint read at the send dropped: every family', [['    currentUrl = (await getEndpoint(route.params.chainId))?.url ?? null;', '    currentUrl = quotedUrl;']], Object.keys(EXPECTED_GATES));
await gateMutant("the bundler's check after the spending gate: smart account", [
  [BUNDLER_AT, '    if (false) {'],
  ['    if (!withinLimits) return;\n  }', "    if (!withinLimits) return;\n  }\n  if (quote.kind === 'aa' && aaBundle.current) await checkAaQuoteBeforeApproval(aaBundle.current.bundler, quote);"],
], ['smart account, owner key', 'smart account, fee in USDC', 'smart account, passkey']);


console.log("\ncheck-send-flow-mutants: 2. a refusal that does not end the send");
// ---- A refusal not ending the send (planted in send-flow.ts).
/**
 * The verdict on a mutant of a refusal: caught when, in a scenario of `names`, something of the send follows the
 * refusal. A mutant that does not load is not caught either: its runs hold no event after the refusal.
 */
async function refusalVerdict(pairs, names) {
  const { overlay, why, planted } = overlayOf(pairs);
  const problems = overlay === null ? [why] : endProblems(await tracesOf(overlay, names));
  return { planted, caught: overlay !== null && problems.length > 0, detail: problems[0] ?? 'nothing followed the refusal' };
}
const CANCELLED = Object.keys(RECORD).filter((n) => RECORD[n].some((e) => e[0] === 'auth' && e[1] === 'cancel'));
const LIMIT_REFUSED = Object.keys(RECORD).filter((n) => RECORD[n].some((e) => e[0] === 'spending' && e[1] === false));
{
  const unchanged = await refusalVerdict(NOTHING_CHANGED, CANCELLED);
  check("the refusals' verdict: a planted change that no scenario records (a comment) is not counted as caught", !unchanged.caught, unchanged.detail);
  const unloaded = await refusalVerdict(NOT_LOADING, CANCELLED);
  check("the refusals' verdict: a planted change that does not load is not counted as caught", !unloaded.caught, unloaded.detail);
}
{
  const { planted, caught, detail } = await refusalVerdict([[AUTH_REFUSED_AT, "  if (!auth.ok) {\n    Alert.alert(tx('Not sent'), auth.message);\n  }"]], CANCELLED);
  check(`MUTANT (a cancelled device prompt not ending the send) [planted in ${plantedText(planted)}] fails "${ENDS.slice(0, 40)}…"`, caught, detail);
}
{
  const { planted, caught, detail } = await refusalVerdict([['    if (!withinLimits) return;', '    void withinLimits;']], LIMIT_REFUSED);
  check(`MUTANT (a refusal of the spending gate not ending the send) [planted in ${plantedText(planted)}] fails "${ENDS.slice(0, 40)}…"`, caught, detail);
}

console.log("\ncheck-send-flow-mutants: 3. mutants of the screen's steps caught by the record");
{
  const unchanged = await screenVerdict(NOTHING_CHANGED, ['evm: reviewed, sent, Done']);
  check("the record's verdict (screenMutant): a planted change that no scenario records (a comment) is not counted as caught", !unchanged.caught && unchanged.loadError === undefined, unchanged.detail);
  const unloaded = await screenVerdict(NOT_LOADING, ['evm: reviewed, sent, Done']);
  check("the record's verdict (screenMutant): a planted change that does not load is not counted as caught", !unloaded.caught && unloaded.loadError !== undefined, unloaded.detail);
}
// ---- Mutants of the screen's steps caught by the record (each planted in the part that holds its anchor).
await screenMutant('the endpoint compared at the send dropped', [['  if (endpointChanged) {', '  if (false) {']],
  ['evm: the endpoint changed between the review and the send', 'btc: the endpoint changed between the review and the send', 'aa: the endpoint changed between the review and the send', 'passkey: the endpoint changed between the review and the send']);
// The send step receives the address the quote was prepared for and knows no other account: the mutant that signs
// with the active account's address is planted where the screen hands that address to the step.
const HANDED_FROM_AT = '        quotedFrom,\n        quotedUrl,\n        route,\n';
await screenMutant("the active account's address handed to the send step instead of the review's (regular account)", [[HANDED_FROM_AT, "        quotedFrom: quote?.kind === 'aa' ? quotedFrom : account.address,\n        quotedUrl,\n        route,\n"]],
  ['evm: the account changed between the review and the send', 'btc: the account changed between the review and the send']);
await screenMutant("the active account's address handed to the send step instead of the review's (smart account)", [[HANDED_FROM_AT, "        quotedFrom: quote?.kind === 'aa' ? account.address : quotedFrom,\n        quotedUrl,\n        route,\n"]],
  ['aa: the account changed between the review and the send']);
await screenMutant('a signet send signed for the slot (Bitcoin mainnet)', [["  const signChainId = quote.kind === 'utxo' ? utxoSignChainFor(route.params.chainId, endpoint?.network.chainId) : route.params.chainId;", '  const signChainId = route.params.chainId;']],
  ['signet: reviewed and sent with the signet key']);
await screenMutant("Solana's send not given the network of its endpoint", [['sendSol(sendUrl, signer, quote, endpoint?.network.chainId)', 'sendSol(sendUrl, signer, quote, undefined)']],
  ['sol: reviewed and sent', 'sol: devnet: reviewed and sent']);
await screenMutant("the quote's endpoint kept as the one asked first, not the one that answered", [['    setQuotedFrom(account.address);\n    setQuotedUrl(quoteUrl);', '    setQuotedFrom(account.address);\n    setQuotedUrl(start.url);']],
  ['evm: the quote failed over to another endpoint, chosen at the send too, sent through it', 'evm: the quote failed over to another endpoint, the first one chosen again at the send']);
await screenMutant('the minimum-fee rehearsal not used up after its send', [['    consumeMinimumFeeRehearsal(quote);', '    void quote;']], ['evm: the minimum-fee rehearsal armed, sent and used up']);
await screenMutant("the NFT gallery's cache not cleared after a send", [['      invalidateNftCache(activeAccount.index, evmChain.caip2);', '      void activeAccount;']], ['nft: a single NFT reviewed and sent']);
await screenMutant('the "Send again" pin not used up by the owner\'s send', [['      // The "Send again" pin is used up by this send.\n      setResendPinParam(null);', '']],
  ['"Send again" of a dropped operation: pinned and used up']);
await screenMutant('the charge above the approved limit treated as any failure', [["    if (quote.kind === 'aa' && quote.tokenGas && e instanceof TokenGasChargeAboveLimitError) {", '    if (false) {']],
  ['usdc fee: the charge rose above the approved limit']);
await screenMutant('a broadcast with no answer kept on the confirm', [["    if (quote.kind === 'aa' || isBroadcastOutcomeUnknown(e)) {", "    if (quote.kind === 'aa') {"]],
  ['evm: the broadcast gets no answer in time, back to the form', 'btc: the broadcast gets no answer in time']);
await screenMutant("the bundler's refusal not followed by a new review", [['        void onReview();\n        return;', '        return;']],
  ['aa: the bundler check refuses before the prompt, quoted again', 'passkey: the bundler check refuses before the prompt']);
await screenMutant("the passkey's own prompt not counted as the spending gate's authentication", [["      authenticateOverride: quote.kind === 'aa' && quote.passkey === true,", '      authenticateOverride: false,']],
  ['passkey: switched on, reviewed, sent (no device prompt, no key)']);
await screenMutant("the passkey's accepted spend not recorded", [['      void recordAcceptedSpend({', '      void ({']], ['passkey: switched on, reviewed, sent (no device prompt, no key)']);
await screenMutant("the receipt's wait shortened", [['      void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(\n        ({ raw, summary }) => {', '      void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 60_000, pollMs: 3_000 }).then(\n        ({ raw, summary }) => {']],
  ['aa: the switch, the address, reviewed, sent, the receipt found']);
await screenMutant("the NFT's prompt not naming the item", [['        item: nftParams?.name ??', '        item: undefined ??']], ['nft: a single NFT reviewed and sent']);
await screenMutant("the smart account's prompt in the slot's symbol", [['        ? sendApprovalPromptTitle(quote, evmChain.displaySymbol, nativeDecimals)', "        ? sendApprovalPromptTitle(quote, 'ETH', nativeDecimals)"]],
  ['aa: the switch, the address, reviewed, sent, the receipt found']);
await screenMutant('the network of the endpoint not compared at the review', [['    if (fresh.network.chainId !== network?.chainId) {', '    if (false) {']], ['evm: the network changed under the form, then reviewed']);
await screenMutant("the name's answer at the review not compared", [["      if (recheck.kind !== 'same') {", '      if (false) {']], ['name: changed at the review', 'name: refused at the review']);
await screenMutant("a payment request for a token kept on the coin's screen", [['    if (wantedToken !== (tokenId ?? null)) {', '    if (false) {']], ["request: pasted for a token replaces the screen with the token's"]);
await screenMutant('the recipient validated for the slot instead of Bitcoin signet', [['  const recipientChainId = bitcoinSignetNetworkFor(route.params.chainId, bitcoinSignet)?.chainId ?? route.params.chainId;', '  const recipientChainId = route.params.chainId;']],
  ['signet: refused: a mainnet address', 'signet: reviewed and sent with the signet key']);
await screenMutant('a Max figure not passed to the quote', [['          fromMax,\n          // What Max reserved', '          fromMax: false,\n          // What Max reserved']], ['evm: Max, lowered at the review']);
await screenMutant("the endpoint's late answer applied after a network change", [['        if (!cancelled) setEndpoint(e ?? null);', '        setEndpoint(e ?? null);']], ['late: the endpoint of the old network after a network change']);
await screenMutant("the smart-account address of another key shown", [['  const aaAddressView = aaAddressState && aaAddressState.key === aaAddressKey ? aaAddressState : null;', '  const aaAddressView = aaAddressState;']],
  ['late: the smart-account address after a network change, the new one not yet read']);
await screenMutant('the confirm\'s From row naming the active account instead of the quoted address', [['        <Row label="From account" value={fromName} sub={quotedFrom} theme={theme} />\n        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        <Row label="To" value={quote.to} mono theme={theme} />\n        <RecipientContactNotice match={contactMatchFor(quote.to)} address={quote.to} />\n        {renderNameNote(quote.to)}\n        <Row\n          label="Amount"\n          value={`${exact(quote.amount, decimals)} ${symbol}`}', '        <Row label="From account" value={fromName} sub={account.address} theme={theme} />\n        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        <Row label="To" value={quote.to} mono theme={theme} />\n        <RecipientContactNotice match={contactMatchFor(quote.to)} address={quote.to} />\n        {renderNameNote(quote.to)}\n        <Row\n          label="Amount"\n          value={`${exact(quote.amount, decimals)} ${symbol}`}']],
  ['evm: the account changed between the review and the send']);

console.log("\ncheck-send-flow-mutants: 4. a wrong value or effect handed to the Review or to Max");
// ---- A wrong value or effect handed to the Review or to Max by the screen (planted in the screen's calls of the
// steps, where the screen hands them over; the type of the hand-off alone does not refuse these).
await screenMutant("Max's record of the regular path handed to Max as a record nobody reads", [['        aaConfig,\n        lastEvmMax,\n        lastAaMax,\n        lastTokenGasMax,\n      },\n      {\n        currentEndpoint,', '        aaConfig,\n        lastEvmMax: { current: null },\n        lastAaMax,\n        lastTokenGasMax,\n      },\n      {\n        currentEndpoint,']],
  ['evm: Max, lowered at the review']);
await screenMutant("the native coin's decimals handed to Max in place of the amount's", [['    maxStep(\n      {\n        url,\n        route,\n        account,\n        validation,\n        decimals,\n', '    maxStep(\n      {\n        url,\n        route,\n        account,\n        validation,\n        decimals: nativeDecimals,\n']],
  ['token: Max, then reviewed']);
await screenMutant('the smart account left out of the choices handed to Max', [['    maxStep(\n      {\n        url,\n        route,\n        account,\n        validation,\n        decimals,\n        token,\n        nft,\n        aaActive,\n', '    maxStep(\n      {\n        url,\n        route,\n        account,\n        validation,\n        decimals,\n        token,\n        nft,\n        aaActive: false,\n']],
  ['aa: Max, then reviewed']);
await screenMutant("the form error's setter handed to Max in place of the amount's", [['        setMaxBusy,\n        setAmountText,\n      },\n    );', '        setMaxBusy,\n        setAmountText: setFormError,\n      },\n    );']],
  ['evm: Max, then reviewed and sent']);
await screenMutant("Max's record of the regular path handed to the Review as a record nobody wrote", [['        lastEvmMax,\n        lastAaMax,\n        lastTokenGasMax,\n        amountText,\n', '        lastEvmMax: { current: null },\n        lastAaMax,\n        lastTokenGasMax,\n        amountText,\n']],
  ['evm: Max, lowered at the review']);
await screenMutant('the smart-account bundle handed to the Review as a ref the send step never reads', [['        evmChain,\n        aaBundle,\n        EVM_CHAIN_ID,\n', '        evmChain,\n        aaBundle: { current: null },\n        EVM_CHAIN_ID,\n']],
  ['aa: the switch, the address, reviewed, sent, the receipt found']);
await screenMutant("the name's lookup handed to the Review as none", [['        nameKey,\n        nameView,\n        nameState,\n', '        nameKey,\n        nameView: null,\n        nameState,\n']],
  ['name: changed at the review']);
await screenMutant("the endpoint's setter handed to the Review in place of the address's", [['        setQuote,\n        setQuotedFrom,\n        setQuotedUrl,\n', '        setQuote,\n        setQuotedFrom: setQuotedUrl,\n        setQuotedUrl,\n']],
  ['evm: reviewed, sent, Done']);

console.log(`\ncheck-send-flow-mutants: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

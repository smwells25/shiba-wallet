// A helper for check-send-flow.mjs, check-send-flow-mutants.mjs and
// check-send-flow-key-mutants.mjs (not a suite): what the three suites of the
// Send screen's flow share.
//
//   the record        fixtures/send-trace-before.json, read once, and the
//                     traces of the current tree's scenarios (tracesOf), with
//                     the first difference between two traces
//   the rules         keyProblems and NO_KEY (no key before the device
//                     prompt), endProblems and ENDS (a refusal ends the send),
//                     and the order of the gates before every send for every
//                     family and source (EXPECTED_GATES, sendsByFamily,
//                     gateProblems); each takes the traces it reads, so a
//                     suite applies it to the current tree or to a mutant
//   the mutants       the parts of the screen a mutant may be planted in
//                     (MUTANT_PARTS), the planting of a mutant in the one part
//                     that holds its anchor (overlayOf), and a mutant caught
//                     by the record (screenMutant), which counts its row
//                     through harness.mjs's check
//
// check-send-flow.mjs holds the rows of the rules over every scenario of the
// current tree; the two mutant suites plant the mutants of the screen's parts
// and hold each to the row it names.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from './harness.mjs';
import { APP_ROOT } from './source-query.mjs';
import { T, WORLD_CONSTANTS, runScenario, scenarios } from './send-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_FILE = join(HERE, 'fixtures', 'send-trace-before.json');
export const SCREEN_FILE = 'src/screens/SendScreen.tsx';
export const FLOW_FILE = 'src/screens/send/send-flow.ts';
// The screen's quoting (the Review and Max), beside the send step.
export const QUOTE_FILE = 'src/screens/send/quote-flow.ts';
export const json = (v) => JSON.stringify(v);
export const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');

let record = null;
/** The recorded trace of every scenario, by name (read from the fixture once). */
export const theRecord = () => (record ??= JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).scenarios);

/** The traces of the scenarios of a tree (all, or those of `names`), with `overlay` texts in place of files. */
export async function tracesOf(overlay = null, names = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) {
    if (names !== null && !names.includes(name)) continue;
    out[name] = await runScenario(scenario, { overlay });
  }
  return out;
}

/** The first difference between two traces, as text; '' when they are the same. */
export function firstDifference(want, got) {
  const n = Math.max(want.length, got.length);
  for (let i = 0; i < n; i += 1) {
    if (json(want[i]) !== json(got[i])) return `event ${i}: recorded ${json(want[i]) ?? '(none)'}, now ${json(got[i]) ?? '(none)'}`;
  }
  return '';
}

// ---- No key before the device prompt.
export const PASSKEY_PRESSES = [T.passkeySendEvm, T.passkeySendUsdc];
export const FINAL_PRESSES = [T.sendEvm, T.sendBtc, T.sendSignet, T.sendDoge, T.sendSol, T.sendSolDevnet, T.sendUsdc, T.sendNft, T.aaSendEvm, T.aaSendUsdc, ...PASSKEY_PRESSES];
export const KEY_OPENINGS = ['readPhrase', 'importedKeyVault.read'];
/** The sends that use the key signWith hands out. */
export const KEY_SENDS = ['sendEvm', 'sendErc20', 'sendNft', 'sendSol', 'sendUtxo', 'sendAa'];
/**
 * The scenarios of `traces` in which a device prompt comes before a final
 * press, signWith comes without an approved device prompt after the latest
 * final press, a key is opened outside a signWith of that press, a send that
 * signs comes without that signWith, the passkey's press reaches a device
 * prompt, signWith or a key, or the run stopped; as lines.
 */
export function keyProblems(traces) {
  const out = [];
  for (const [name, t] of Object.entries(traces)) {
    const stopped = t.find((e) => e[0] === 'error');
    if (stopped) out.push(`${name}: did not run (${json(stopped).slice(0, 160)})`);
    let pressed = false;
    let passkey = false;
    let approved = false;
    let signing = false;
    t.forEach((e, i) => {
      if (e[0] === 'press' && FINAL_PRESSES.includes(e[1])) {
        pressed = true;
        passkey = PASSKEY_PRESSES.includes(e[1]);
        approved = false;
        signing = false;
      }
      if (e[0] === 'auth' && e[1] === 'ok') approved = true;
      if (e[0] !== 'call') return;
      if (e[1] === 'requireLocalAuth') {
        if (!pressed) out.push(`${name}: event ${i}: the device prompt before the final press`);
        if (passkey) out.push(`${name}: event ${i}: the device prompt on the passkey's path`);
      }
      if (e[1] === 'signWith') {
        if (passkey) out.push(`${name}: event ${i}: signWith on the passkey's path`);
        else if (!pressed || !approved) out.push(`${name}: event ${i}: signWith ${pressed ? 'without an approved device prompt after the final press' : 'before the final press'}`);
        signing = true;
      }
      if (KEY_OPENINGS.includes(e[1]) && (!signing || passkey)) out.push(`${name}: event ${i}: ${e[1]} outside signWith`);
      if (KEY_SENDS.includes(e[1]) && !signing) out.push(`${name}: event ${i}: ${e[1]} without signWith`);
    });
  }
  return out;
}
export const NO_KEY = 'NO KEY BEFORE THE DEVICE PROMPT: in every scenario of every family and source (Ethereum and its test networks, the token, the NFT, Bitcoin, Bitcoin signet, Dogecoin, Solana and its devnet; the regular account, an imported key, the smart account with the owner\'s key, with the fee in USDC and with the passkey), no device prompt before the final press, no signWith before an approved device prompt of that press, no key opened (the phrase or an imported key) outside that signWith, no send that signs without it, no device prompt, signWith or key on the passkey\'s path, and every scenario ran (an import of the key vault, which has no stand-in, stops every run)';

// ---- A cancelled device prompt, or a spending gate that refuses, ends the send.
export const AFTER_PROMPT = ['signWith', ...KEY_OPENINGS, ...KEY_SENDS, 'sendPasskeyCalls', 'afterDeviceApproval'];
/** The scenarios in which anything of the send follows a refused prompt, or anything after the gate follows its refusal, before the next press; as lines. */
export function endProblems(traces) {
  const out = [];
  for (const [name, t] of Object.entries(traces)) {
    let refusedPrompt = false;
    let refusedLimit = false;
    t.forEach((e, i) => {
      if (e[0] === 'press') {
        refusedPrompt = false;
        refusedLimit = false;
      }
      if (e[0] === 'auth' && e[1] !== 'ok') refusedPrompt = true;
      if (e[0] === 'spending' && e[1] === false) refusedLimit = true;
      if (e[0] !== 'call') return;
      if (refusedPrompt && AFTER_PROMPT.includes(e[1])) out.push(`${name}: event ${i}: ${e[1]} after the device prompt was refused`);
      if (refusedLimit && ['requireLocalAuth', ...AFTER_PROMPT].includes(e[1])) out.push(`${name}: event ${i}: ${e[1]} after the spending gate refused`);
    });
  }
  return out;
}
export const ENDS = 'A REFUSAL ENDS THE SEND: in every scenario, nothing of the send (signWith, a key, a send, the "approved" stage) follows a cancelled or failed device prompt, and nothing from the device prompt on follows a refusal of the spending gate, until the next press';

// ---- The order of the gates before every signature, per family and source.
export const SENDS = [...KEY_SENDS, 'sendPasskeyCalls'];
const GATE_CALLS = new Set(['guard.run', 'getEndpoint', 'aaQuoteHasPrePromptEstimate', 'checkAaQuoteBeforeApproval', 'spendingGateForQuote', 'requireLocalAuth', 'afterDeviceApproval', 'signWith', ...KEY_OPENINGS, ...SENDS]);
export const SLOT = WORLD_CONSTANTS.SLOT;
/** The family and source of a send, from its call. */
function familyOf(scenarioName, call) {
  const [, name, args] = call;
  if (name === 'sendEvm') return 'Ethereum, regular account';
  if (name === 'sendErc20') return 'token, regular account';
  if (name === 'sendNft') return 'NFT, regular account';
  if (name === 'sendUtxo') return args[1] === SLOT.btc ? 'Bitcoin' : args[1] === SLOT.doge ? 'Dogecoin' : 'Bitcoin signet';
  if (name === 'sendSol') return String(args[0]).includes('etwtrabz') ? 'Solana devnet' : 'Solana';
  const quote = args[name === 'sendAa' ? 2 : 1] ?? {};
  if (name === 'sendPasskeyCalls') return quote.token ? 'smart account, passkey, token' : 'smart account, passkey';
  if (quote.tokenGas) return scenarios()[scenarioName]?.world?.circle ? 'smart account, fee in USDC, no estimate before the prompt' : 'smart account, fee in USDC';
  const ownerKeySource = 'smart account, owner key';
  return quote.token ? `${ownerKeySource}, token` : ownerKeySource;
}
/** The gates between a send's final press and the send, as names ('step:<stage>', 'auth:<answer>', 'spending:<answer>' for those events). */
function gatesBefore(t, at) {
  let from = at;
  while (from > 0 && !(t[from][0] === 'press' && FINAL_PRESSES.includes(t[from][1]))) from -= 1;
  const out = [];
  for (const e of t.slice(from + 1, at + 1)) {
    if (e[0] === 'auth') out.push(`auth:${e[1]}`);
    else if (e[0] === 'spending') out.push(`spending:${e[1]}`);
    else if (e[0] === 'call' && e[1] === 'step') out.push(`step:${e[2][0]}`);
    else if (e[0] === 'call' && GATE_CALLS.has(e[1])) out.push(e[1]);
  }
  return out;
}
const AA_GATES = (first, key, send) => ['guard.run', 'getEndpoint', 'aaQuoteHasPrePromptEstimate', `step:${first}`, 'checkAaQuoteBeforeApproval', 'step:final', 'spendingGateForQuote', 'spending:true', ...(key ? ['requireLocalAuth', 'auth:ok', 'afterDeviceApproval', 'step:approved', 'signWith', 'readPhrase'] : []), send];
const EVM_GATES = (key, send) => ['getEndpoint', 'spendingGateForQuote', 'spending:true', 'requireLocalAuth', 'auth:ok', 'signWith', key, send];
const OTHER_GATES = (send) => ['getEndpoint', 'requireLocalAuth', 'auth:ok', 'signWith', 'readPhrase', send];
/** The gates every family and source passes, in order, from the final press to the send. */
export const EXPECTED_GATES = {
  'Ethereum, regular account': EVM_GATES('readPhrase', 'sendEvm'),
  'Ethereum, imported key': EVM_GATES('importedKeyVault.read', 'sendEvm'),
  'token, regular account': EVM_GATES('readPhrase', 'sendErc20'),
  'NFT, regular account': EVM_GATES('readPhrase', 'sendNft'),
  Bitcoin: OTHER_GATES('sendUtxo'),
  'Bitcoin signet': OTHER_GATES('sendUtxo'),
  Dogecoin: OTHER_GATES('sendUtxo'),
  Solana: OTHER_GATES('sendSol'),
  'Solana devnet': OTHER_GATES('sendSol'),
  'smart account, owner key': AA_GATES('bundler', true, 'sendAa'),
  'smart account, owner key, token': AA_GATES('bundler', true, 'sendAa'),
  'smart account, fee in USDC': AA_GATES('bundler', true, 'sendAa'),
  'smart account, fee in USDC, no estimate before the prompt': AA_GATES('final', true, 'sendAa'),
  'smart account, passkey': AA_GATES('bundler', false, 'sendPasskeyCalls'),
  'smart account, passkey, token': AA_GATES('bundler', false, 'sendPasskeyCalls'),
};
/** Every send of `traces` by family: { family: [{ name, gates }] }. */
export function sendsByFamily(traces) {
  const out = {};
  for (const [name, t] of Object.entries(traces)) {
    t.forEach((e, i) => {
      if (e[0] !== 'call' || !SENDS.includes(e[1])) return;
      const gates = gatesBefore(t, i);
      let family = familyOf(name, e);
      if (family === 'Ethereum, regular account' && gates.includes('importedKeyVault.read')) family = 'Ethereum, imported key';
      (out[family] ??= []).push({ name, gates });
    });
  }
  return out;
}
/** The sends of `traces` whose gates are not those of their family, as lines (for the families of `only`, or all). */
export function gateProblems(traces, only = null) {
  const out = [];
  for (const [family, sends] of Object.entries(sendsByFamily(traces))) {
    if (only !== null && !only.includes(family)) continue;
    const want = EXPECTED_GATES[family];
    if (!want) {
      out.push(`a send of no known family: ${family} (${sends[0].name})`);
      continue;
    }
    for (const s of sends) if (json(s.gates) !== json(want)) out.push(`${s.name} (${family}): ${json(s.gates)}`);
  }
  for (const [name, t] of Object.entries(traces)) {
    const stopped = t.find((e) => e[0] === 'error');
    if (stopped) out.push(`${name}: did not run (${json(stopped).slice(0, 160)})`);
  }
  return out;
}
/** The scenarios of `traces` that send for one of `families` (sendsByFamily), each named once. */
export const scenariosSending = (byFamily, ...families) => [...new Set(families.flatMap((f) => (byFamily[f] ?? []).map((s) => s.name)))];

// ---- Mutants of the screen's parts.
/** The scenarios of `names` run with `overlay`, as "name: first difference" for each that differs from the record. */
async function differing(overlay, names) {
  const all = scenarios();
  const recorded = theRecord();
  const out = [];
  for (const name of names) {
    if (!all[name] || !recorded[name]) throw new Error(`no scenario named ${name}`);
    const d = firstDifference(recorded[name], await runScenario(all[name], { overlay }));
    if (d) out.push(`${name}: ${d}`);
  }
  return out;
}
/**
 * `text` with each [from, to] applied in order; null (with the reason) when an
 * anchor is not found exactly once in the text it is applied to, so a mutant
 * never lands on another place than the one it names.
 */
function applyPairs(rel, text, pairs) {
  let out = text;
  for (const [from, to] of pairs) {
    const n = out.split(from).length - 1;
    if (n !== 1) return { text: null, why: `mutant not built: anchor found ${n} times in ${rel}: ${from.slice(0, 100)}` };
    out = out.replace(from, () => to);
  }
  return { text: out, why: '' };
}
// The parts of the Send screen a mutant may be planted in: the screen's file (the layout, the state and the calls
// of the steps), the send step and the quoting (the Review and Max).
export const MUTANT_PARTS = [SCREEN_FILE, FLOW_FILE, QUOTE_FILE];
/**
 * The overlay of a mutant of the screen's parts: [[from, to], ...], each pair applied in the one part that holds its
 * anchor. Null with the reason when an anchor is found in no part, in more than one, or more than once in its part.
 * `planted` names the part of each pair, in order.
 */
export function overlayOf(pairs) {
  const texts = Object.fromEntries(MUTANT_PARTS.map((rel) => [rel, readApp(rel)]));
  const planted = [];
  for (const [from, to] of pairs) {
    const holders = MUTANT_PARTS.filter((rel) => texts[rel].includes(from));
    if (holders.length !== 1) {
      return { overlay: null, planted, why: `mutant not built: anchor found in ${holders.length} parts (${holders.join(', ') || 'none'}): ${from.slice(0, 100)}` };
    }
    const { text, why } = applyPairs(holders[0], texts[holders[0]], [[from, to]]);
    if (text === null) return { overlay: null, planted, why };
    texts[holders[0]] = text;
    planted.push(holders[0]);
  }
  const overlay = Object.fromEntries(MUTANT_PARTS.filter((rel) => texts[rel] !== readApp(rel)).map((rel) => [rel, texts[rel]]));
  return { overlay, planted, why: '' };
}
/** The parts a mutant was planted in, by file name, for its line. */
export const plantedText = (planted) => [...new Set(planted)].map((rel) => rel.split('/').pop()).join(' and ') || 'no part';
/**
 * The verdict on a mutant of the screen's parts: caught when a scenario of `names` differs from the record, and not
 * caught when every one runs as recorded or when the mutant does not load. Returns the parts it was planted in, the
 * verdict, the load error (when the mutant did not load) and the detail for its line.
 */
export async function screenVerdict(pairs, names) {
  const { overlay, why, planted } = overlayOf(pairs);
  if (overlay === null) return { planted, caught: false, loadError: undefined, detail: why };
  let diffs;
  try {
    diffs = await differing(overlay, names);
  } catch (e) {
    return { planted, caught: false, loadError: undefined, detail: `threw: ${e.message}` };
  }
  const loadError = diffs.find((d) => d.includes('["error","load:'));
  return { planted, caught: diffs.length > 0 && !loadError, loadError, detail: loadError ? `the mutant did not load: ${loadError}` : diffs[0] ?? 'every scenario named ran as recorded' };
}
/** A mutant of the screen's parts, caught when a scenario of `names` differs from the record (a mutant that does not load is not a catch). */
export async function screenMutant(what, pairs, names) {
  const { planted, caught, detail } = await screenVerdict(pairs, names);
  check(`MUTANT (${what}) [planted in ${plantedText(planted)}] is caught by the record`, caught, detail);
}

// ---- Anchors shared by the key mutants and the gate mutants (both planted in send-flow.ts).
export const PROMPT_AT = '  const auth = await requireLocalAuth(';
export const PASSKEY_SEND_AT = '      const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(';
// The chain ids a mutant's condition names, written into it as text (the flow file imports none of them).
export const BTC = json(SLOT.btc);
export const SIGNET = json(/export const BITCOIN_SIGNET_CAIP2 = '([^']+)';/.exec(readApp('src/config/defaults.ts'))?.[1] ?? 'not found');

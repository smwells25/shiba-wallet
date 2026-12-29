// Phase 31 step 7: the WalletConnect approval sheet's extension points,
// entirely OFFLINE (no network, no device). They stay when any optional
// module that uses them is removed, and so does this suite.
//
//  1. Additional typed-data summarisers (src/wallet/typed-data-summary.ts
//     registerTypedDataSummarizer): asked only for a request no built-in
//     summary recognises, after the built-in exact matches and before the
//     generic card; a summariser that throws, answers wrongly or competes
//     with another changes nothing; with nothing registered the whole
//     existing typed-data suite passes unchanged (run here as a child
//     process, once as it is and once with silent summarisers registered).
//  2. wallet_sendCalls annotators (src/wallet/wc-extensions.ts): at most one
//     line each, a plain statement or a warning, dropped when malformed or
//     when the annotator throws; they get copies; the sheet shows the lines
//     under the account rows, above the calls, the fee and the buttons.
//  3. Observers of what happened on a connection: a throwing observer stops
//     nothing; each gets its own copy; the controller reports a connection
//     that is gone; the request handling reports a typed-data request only
//     after its signature was handed back, and a batch after it was sent.
//  4. The signing rows of the typed-data and personal_sign sheets on a
//     smart-account connection: the smart account is the signing account and
//     the owner the key that signs for it (as on the batch sheet).
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wc-extensions.mjs

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseTypedDataV4 } from '../src/wallet/walletconnect.ts';
import {
  ADDITIONAL_SUMMARY_LIMITS,
  registerTypedDataSummarizer,
  summarizeTypedData,
} from '../src/wallet/typed-data-summary.ts';
import {
  MAX_ANNOTATION_LENGTH,
  annotateSendCalls,
  connectionRefOf,
  hasSendCallsAnnotators,
  notifyWcEvent,
  registerSendCallsAnnotator,
  registerWcEventObserver,
} from '../src/wallet/wc-extensions.ts';
import { WcController } from '../src/wallet/wc-controller.ts';
import { check, failed, passed } from './harness.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const read = (p) => readFileSync(join(APP, p), 'utf8');

const SIGNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'; // standard test mnemonic, account 0
const ROUTER = '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const NOW = 1_790_000_000;
const TRACKED = [{ assetId: { chainId: 'eip155:1', namespace: 'erc20', reference: USDC }, symbol: 'USDC', decimals: 6 }];
const opts = (over = {}) => ({ signer: SIGNER, nowSec: NOW, chainCaip2: 'eip155:1', trackedTokens: TRACKED, hidden: false, ...over });
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
const same = (a, b) => json(a) === json(b);

/** A v4 request parsed by the app's own parser, as the sheet receives it. */
function parsed(domain, types, primaryType, message) {
  const fields = { name: 'string', version: 'string', chainId: 'uint256', verifyingContract: 'address' };
  const EIP712Domain = Object.keys(fields).filter((k) => domain[k] !== undefined).map((k) => ({ name: k, type: fields[k] }));
  return parseTypedDataV4(json({ types: { EIP712Domain, ...types }, primaryType, domain, message }), 'eip155:1');
}

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};
const USDC_DOMAIN = { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: USDC };
const permit = parsed(USDC_DOMAIN, PERMIT_TYPES, 'Permit', { owner: SIGNER, spender: ROUTER, value: 1_500_000n, nonce: 0n, deadline: BigInt(NOW + 600) });
const AUTH_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};
const erc3009 = parsed(USDC_DOMAIN, AUTH_TYPES, 'TransferWithAuthorization', {
  from: SIGNER, to: ROUTER, value: 2_000_000n, validAfter: 0n, validBefore: BigInt(NOW + 600), nonce: `0x${'ab'.repeat(32)}`,
});
// A recognised schema whose values cannot be read (a spender that is not an address): the built-in code owns it.
const unreadablePermit = {
  domain: USDC_DOMAIN,
  types: PERMIT_TYPES,
  primaryType: 'Permit',
  message: { owner: SIGNER, spender: 'not an address', value: '1', nonce: '0', deadline: '1' },
};
const mail = parsed({ name: 'Ether Mail', version: '1', chainId: 1 }, { Mail: [{ name: 'contents', type: 'string' }] }, 'Mail', { contents: 'Hello' });

const validSummary = (over = {}) => ({
  title: 'An additional summary',
  explanation: 'What signing does, in one sentence.',
  rows: [{ label: 'Thing', value: 'A value' }, { label: 'Address', value: ROUTER, mono: true }],
  spenders: [ROUTER],
  spenderRole: 'recipient',
  warnings: ['A warning line.'],
  ...over,
});

// ---------------------------------------------------------------------------
console.log('check-wc-extensions: typed-data summarisers, nothing registered');
// ---------------------------------------------------------------------------
const baseline = {
  permit: summarizeTypedData(permit, opts()),
  erc3009: summarizeTypedData(erc3009, opts()),
  unreadablePermit: summarizeTypedData(unreadablePermit, opts()),
  mail: summarizeTypedData(mail, opts()),
};
check('nothing registered: built-in kinds and the generic card as before',
  baseline.permit.kind === 'erc2612-permit' && baseline.erc3009.kind === 'erc3009-transfer' &&
    baseline.unreadablePermit.kind === 'generic' && baseline.mail.kind === 'generic');

/** Runs the existing typed-data suite in a child process; `preload` is module source run first, or null. */
function runTypedDataSuite(preload) {
  const args = preload === null ? [] : ['--import', `data:text/javascript,${encodeURIComponent(preload)}`];
  const result = spawnSync(process.execPath, [...args, join(HERE, 'check-typed-data.mjs')], { cwd: APP, encoding: 'utf8', env: process.env });
  const out = `${result.stdout}\n${result.stderr}`;
  const m = /check-typed-data: (\d+) passed, (\d+) failed/.exec(out);
  return { status: result.status, passed: m ? Number(m[1]) : -1, failed: m ? Number(m[2]) : -1, out };
}
{
  const plain = runTypedDataSuite(null);
  check(`the whole existing typed-data suite passes unchanged with nothing registered (${plain.passed} checks)`,
    plain.status === 0 && plain.failed === 0 && plain.passed >= 198, plain.out.slice(-400));
  const summaryUrl = pathToFileURL(join(APP, 'src/wallet/typed-data-summary.ts')).href;
  const preload = [
    `import { registerTypedDataSummarizer } from ${JSON.stringify(summaryUrl)};`,
    'let asked = 0;',
    'registerTypedDataSummarizer(() => { asked += 1; return null; });',
    "registerTypedDataSummarizer(() => { asked += 1; throw new Error('a summariser that throws'); });",
    "process.on('exit', () => { process.stdout.write(`\\npreload: summarisers asked ${asked} times\\n`); });",
  ].join('\n');
  const silent = runTypedDataSuite(preload);
  const asked = Number(/preload: summarisers asked (\d+) times/.exec(silent.out)?.[1] ?? -1);
  check(`…and again with a summariser that answers nothing and one that throws registered (${silent.passed} checks; they were asked ${asked} times, so they were in the same module)`,
    silent.status === 0 && silent.failed === 0 && silent.passed === plain.passed && asked > 0, silent.out.slice(-400));
}

// ---------------------------------------------------------------------------
console.log('check-wc-extensions: typed-data summarisers, with summarisers registered');
// ---------------------------------------------------------------------------
{
  const seen = [];
  const greedy = (td, o) => {
    seen.push(td.primaryType);
    return validSummary({ title: `Greedy: ${td.primaryType}`, explanation: `Signer ${o.signer}.` });
  };
  const off = registerTypedDataSummarizer(greedy);
  check('a built-in summary is never displaced: the permit and the ERC-3009 message are summarised exactly as with nothing registered',
    same(summarizeTypedData(permit, opts()), baseline.permit) && same(summarizeTypedData(erc3009, opts()), baseline.erc3009));
  check('a recognised schema with unreadable values keeps the generic card and never reaches a summariser',
    same(summarizeTypedData(unreadablePermit, opts()), baseline.unreadablePermit));
  check('…the summariser was not asked about any of those three', seen.length === 0, seen.join());
  const s = summarizeTypedData(mail, opts());
  check('a request no built-in summary knows is asked, and the answer is shown with the kind "additional"',
    s.kind === 'additional' && s.title === 'Greedy: Mail' && s.explanation === `Signer ${SIGNER}.` && seen.join() === 'Mail');
  check('…its rows, payee, role and warnings are kept as given', same(s.rows, validSummary().rows) && same(s.spenders, [ROUTER]) && s.spenderRole === 'recipient' && same(s.warnings, ['A warning line.']));

  const second = registerTypedDataSummarizer(() => validSummary({ title: 'Second claimant' }));
  check('two summarisers answering the same request: the generic card (neither is chosen)', same(summarizeTypedData(mail, opts()), baseline.mail));
  second();
  check('unregistering a summariser removes it', summarizeTypedData(mail, opts()).title === 'Greedy: Mail');
  off();
  check('with every summariser unregistered the generic card is back', same(summarizeTypedData(mail, opts()), baseline.mail));
}
{
  const off1 = registerTypedDataSummarizer(() => {
    throw new Error('boom');
  });
  check('a summariser that throws counts as answering nothing (the generic card)', same(summarizeTypedData(mail, opts()), baseline.mail));
  const off2 = registerTypedDataSummarizer(() => validSummary());
  check('…and does not stop another summariser from answering', summarizeTypedData(mail, opts()).kind === 'additional');
  off1();
  off2();
}
{
  const L = ADDITIONAL_SUMMARY_LIMITS;
  const bad = [
    ['an empty title', validSummary({ title: '' })],
    ['a title over the limit', validSummary({ title: 'x'.repeat(L.title + 1) })],
    ['a control character in the explanation', validSummary({ explanation: 'line\nbreak' })],
    ['a direction override in a row value', validSummary({ rows: [{ label: 'Payee', value: 'abc\u202edef' }] })],
    ['a zero-width space in a warning', validSummary({ warnings: ['look\u200balike'] })],
    ['too many rows', validSummary({ rows: Array.from({ length: L.rows + 1 }, (_, i) => ({ label: `r${i}`, value: 'v' })) })],
    ['a row that is not an object', validSummary({ rows: ['a row'] })],
    ['a row value that is not text', validSummary({ rows: [{ label: 'n', value: 5 }] })],
    ['a payee that is not a full address', validSummary({ spenders: ['0x1234'] })],
    ['an unknown role', validSummary({ spenderRole: 'owner' })],
    ['a warning that is not text', validSummary({ warnings: [null] })],
    ['not an object at all', 'a string'],
  ];
  for (const [what, answer] of bad) {
    const off = registerTypedDataSummarizer(() => answer);
    check(`an answer with ${what} is not used (the generic card)`, same(summarizeTypedData(mail, opts()), baseline.mail));
    off();
  }
}
{
  // A summariser gets copies: changing them changes nothing for the caller or the next summariser.
  const td = parsed({ name: 'Ether Mail', version: '1', chainId: 1 }, { Mail: [{ name: 'contents', type: 'string' }] }, 'Mail', { contents: 'Hello' });
  const before = json({ domain: td.domain, types: td.types, primaryType: td.primaryType, message: td.message });
  const o = opts();
  const optsBefore = json(o);
  let sawMessage = null;
  const off1 = registerTypedDataSummarizer((t, x) => {
    t.message.contents = 'changed';
    t.domain.name = 'changed';
    x.trackedTokens.length = 0;
    x.signer = ROUTER;
    return null;
  });
  const off2 = registerTypedDataSummarizer((t, x) => {
    sawMessage = `${t.message.contents}|${t.domain.name}|${x.trackedTokens.length}|${x.signer}`;
    return null;
  });
  summarizeTypedData(td, o);
  check('a summariser that changes its request and options changes nothing for the caller',
    json({ domain: td.domain, types: td.types, primaryType: td.primaryType, message: td.message }) === before && json(o) === optsBefore);
  check('…nor for the next summariser', sawMessage === `Hello|Ether Mail|1|${SIGNER}`, String(sawMessage));
  off1();
  off2();
  // The answer is copied too: changing the object a summariser returned, afterwards, changes nothing shown.
  const answer = validSummary();
  const off3 = registerTypedDataSummarizer(() => answer);
  const shown = summarizeTypedData(mail, opts());
  answer.rows.push({ label: 'late', value: 'late' });
  answer.warnings.length = 0;
  check('the summary shown is a copy of the answer', shown.rows.length === 2 && shown.warnings.length === 1);
  off3();
}
{
  const src = read('src/wallet/typed-data-summary.ts');
  const fn = src.slice(src.indexOf('export function summarizeTypedData('), src.indexOf('\n}\n', src.indexOf('export function summarizeTypedData(')));
  check('source: summarizeTypedData asks the built-in matches first, then the summarisers, then the generic card',
    fn.indexOf('builtInSummarizer(td)') > 0 && fn.indexOf('builtInSummarizer(td)') < fn.indexOf('askAdditional(td, opts)') &&
      fn.indexOf('askAdditional(td, opts)') < fn.lastIndexOf('return summarizeGeneric(td)'));
  check('source: a recognised schema returns before the summarisers are reached (its own result or the generic card)',
    /if \(builtIn !== null\) \{[\s\S]*?return builtIn\(td, opts\);[\s\S]*?return summarizeGeneric\(td\);\s*\}/.test(fn));
}

// ---------------------------------------------------------------------------
console.log('check-wc-extensions: wallet_sendCalls annotators');
// ---------------------------------------------------------------------------
const CONNECTION = { topic: 'topic-1', chain: 'eip155:11155111', account: ROUTER, owner: SIGNER };
const input = () => ({
  calls: [{ to: USDC, valueWei: 0n, data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb, 1, 2, 3]) }],
  connection: { ...CONNECTION },
  nowSec: NOW,
  trackedTokens: TRACKED,
  hidden: false,
});
check('nothing registered: no annotator, no line', !hasSendCallsAnnotators() && annotateSendCalls(input()).length === 0);
{
  const off1 = registerSendCallsAnnotator(() => ({ tone: 'statement', text: 'First line.' }));
  const off2 = registerSendCallsAnnotator(() => {
    throw new Error('boom');
  });
  const off3 = registerSendCallsAnnotator(() => ({ tone: 'warning', text: 'Second line.' }));
  const off4 = registerSendCallsAnnotator(() => null);
  const lines = annotateSendCalls(input());
  check('each annotator adds at most one line, in the order they were added; one that throws or answers null adds nothing',
    hasSendCallsAnnotators() && same(lines, [{ tone: 'statement', text: 'First line.' }, { tone: 'warning', text: 'Second line.' }]), json(lines));
  for (const off of [off1, off2, off3, off4]) off();
  check('unregistering every annotator: no line again', !hasSendCallsAnnotators() && annotateSendCalls(input()).length === 0);
}
{
  const bad = [
    ['an unknown tone', { tone: 'block', text: 'x' }],
    ['an empty text', { tone: 'statement', text: '' }],
    ['a text over the limit', { tone: 'statement', text: 'x'.repeat(MAX_ANNOTATION_LENGTH + 1) }],
    ['a control character', { tone: 'warning', text: 'a\nb' }],
    ['a direction override', { tone: 'warning', text: 'a\u202eb' }],
    ['several lines in an array', [{ tone: 'statement', text: 'a' }, { tone: 'statement', text: 'b' }]],
    ['extra members that could ask for more (a button, a block)', null],
  ];
  for (const [what, answer] of bad) {
    if (answer === null) {
      const off = registerSendCallsAnnotator(() => ({ tone: 'warning', text: 'Shown.', block: true, button: 'Cancel', calls: [] }));
      const lines = annotateSendCalls(input());
      check(`an answer with ${what} is shown as its tone and text only`, same(lines, [{ tone: 'warning', text: 'Shown.' }]), json(lines));
      off();
      continue;
    }
    const off = registerSendCallsAnnotator(() => answer);
    check(`an answer with ${what} is dropped`, annotateSendCalls(input()).length === 0);
    off();
  }
}
{
  const original = input();
  const dataBefore = [...original.calls[0].data];
  let seenByNext = null;
  const off1 = registerSendCallsAnnotator((x) => {
    x.calls[0].data[0] = 0;
    x.calls[0].to = SIGNER;
    x.calls.push({ to: SIGNER, valueWei: 1n, data: new Uint8Array() });
    x.connection.account = SIGNER;
    return null;
  });
  const off2 = registerSendCallsAnnotator((x) => {
    seenByNext = `${x.calls.length}|${x.calls[0].to}|${x.calls[0].data[0]}|${x.connection.account}`;
    return null;
  });
  annotateSendCalls(original);
  check('an annotator that changes the calls changes nothing for the caller',
    original.calls.length === 1 && original.calls[0].to === USDC && same([...original.calls[0].data], dataBefore) && original.connection.account === ROUTER);
  check('…nor for the next annotator', seenByNext === `1|${USDC}|169|${ROUTER}`, String(seenByNext));
  off1();
  off2();
}
{
  const sheet = wcSheetText();
  const body = sheet.slice(sheet.indexOf('function SmartAccountTxBody('), sheet.indexOf('\n}\n', sheet.indexOf('function SmartAccountTxBody(')));
  const at = (s) => body.indexOf(s);
  check('the sheet: the lines sit under the account rows and above the batch hint, the calls, the preview, the risk warnings and the buttons',
    at('<Field label="Sending smart account"') > 0 && at('<Field label="Sending smart account"') < at('<SendCallsAnnotations') &&
      at('<SendCallsAnnotations') < at("'wc.batch.askedOne'") && at('<SendCallsAnnotations') < at('<TxFields') &&
      at('<SendCallsAnnotations') < at('<BalanceChangePreview') && at('<SendCallsAnnotations') < at('<RiskWarnings') &&
      at('<SendCallsAnnotations') < at('<ApproveButton frame={frame} title={batch'));
  // Slice p32-1k: the scroll view is drawn by ApprovalFrame, keyed by the request's key that the sheet hands it.
  check('the sheet opens each request at the top (its scroll view is keyed by the request)',
    sheet.includes('<ScrollView\n        key={frame.itemKey}') && sheet.includes('    itemKey: item.key,\n'));
  check('the sheet asks the annotators only for a wallet_sendCalls batch', /\{parsed\.kind === 'calls' \? \(\s*<SendCallsAnnotations/.test(body));
  const comp = sheet.slice(sheet.indexOf('function SendCallsAnnotations('), sheet.indexOf('\n}\n', sheet.indexOf('function SendCallsAnnotations(')));
  check('the sheet shows a line only as text: a warning box for a warning, a plain box otherwise; the annotators\' answers reach nothing else',
    comp.includes("line.tone === 'warning'") && comp.includes('<WarningBox key={`${i}-${line.text}`}>{line.text}</WarningBox>') &&
      comp.includes('{line.text}</Text>') && !/onApprove|onReject|txQuote|setOverride|disabled/.test(comp));
  check('the extension module stores nothing and imports nothing but types',
    read('src/wallet/wc-extensions.ts').split('\n').filter((l) => /^import\b/.test(l)).every((l) => l.startsWith('import type ')) &&
      !/AsyncStorage|SecureStore|writeStoreItem|setItem/.test(read('src/wallet/wc-extensions.ts')));
}

// ---------------------------------------------------------------------------
console.log('check-wc-extensions: observers of what happened on a connection');
// ---------------------------------------------------------------------------
{
  let threw = null;
  try {
    notifyWcEvent({ kind: 'connection-ended', topic: 'x' });
  } catch (error) {
    threw = error;
  }
  check('nothing registered: an event is sent to no one and nothing throws', threw === null);
  const got = [];
  const off1 = registerWcEventObserver((e) => {
    e.calls[0].to = SIGNER;
    throw new Error('boom');
  });
  const off2 = registerWcEventObserver((e) => got.push(e));
  const event = { kind: 'calls-sent', connection: { ...CONNECTION }, calls: input().calls, nowSec: NOW };
  notifyWcEvent(event);
  check('an observer that throws does not stop the next one, and each gets its own copy',
    got.length === 1 && got[0].calls[0].to === USDC && event.calls[0].to === USDC && got[0] !== event && got[0].calls[0].data !== event.calls[0].data);
  off1();
  off2();
}
{
  check('connectionRefOf: topic, chain, the bound account and the owner of a smart-account connection',
    same(connectionRefOf({ event: { topic: 't' }, chain: 'eip155:11155111', address: ROUTER, smart: { owner: SIGNER } }), { topic: 't', chain: 'eip155:11155111', account: ROUTER, owner: SIGNER }) &&
      connectionRefOf({ event: { topic: 't' }, chain: 'eip155:1', address: SIGNER, smart: null }).owner === null);
}
{
  // The controller reports a connection that is no longer active, after a successful read only.
  let sessions = { a: {}, b: {} };
  let failing = false;
  const client = {
    getActiveSessions: () => {
      if (failing) throw new Error('unreadable');
      return sessions;
    },
  };
  const ctl = new WcController(client, () => ({}));
  const ended = [];
  const off = registerWcEventObserver((e) => {
    if (e.kind === 'connection-ended') ended.push(e.topic);
  });
  ctl.refreshSessions();
  check('the first read of the connections ends nothing', ended.length === 0);
  sessions = { a: {} };
  ctl.refreshSessions();
  check('a connection gone from the next read is reported once', same(ended, ['b']));
  failing = true;
  ctl.refreshSessions();
  check('a failed read ends nothing', same(ended, ['b']));
  failing = false;
  sessions = {};
  ctl.refreshSessions();
  check('…and the next successful read is compared with the last successful one', same(ended, ['b', 'a']));
  off();
}
{
  const src = read('src/wallet/WalletConnectContext.tsx');
  const def = src.slice(src.indexOf('function notifyTypedDataSigned('), src.indexOf('\n}\n', src.indexOf('function notifyTypedDataSigned(')));
  check('the typed-data event is sent for eth_signTypedData_v4 only, never for personal_sign', def.includes("if (item.parsed.kind !== 'typed_data') return;"));
  const uses = [...src.matchAll(/notifyTypedDataSigned\(item\);/g)].map((m) => m.index);
  const respondedFirst = uses.every((i) => {
    const before = src.slice(Math.max(0, i - 400), i);
    return /await respondApproved\(composite, item\.event\.topic, item\.event\.id, [^;]+\);\s*controller\.complete\(item\.key\);\s*$/.test(before);
  });
  check('it is sent in the three signing paths (owner key and passkey of a smart account, a regular account), each right after the signature was handed back',
    uses.length === 3 && respondedFirst);
  const sent = src.indexOf("kind: 'calls-sent'");
  check('the batch event is sent after the batch went out (sentOrOpen), before the dApp is answered',
    sent > src.indexOf('const batchSent = await sentOrOpen(') && sent < src.indexOf('await saveCallsRecord({', sent) && src.indexOf('const batchSent = await sentOrOpen(') > 0);
}

// ---------------------------------------------------------------------------
console.log('check-wc-extensions: the message sheets\' signing rows on a smart-account connection');
// ---------------------------------------------------------------------------
// The sheet's account label of a smart-account request is the OWNER's
// (WalletConnectContext.tsx), while the dApp receives the smart account's
// signature (SmartSigningNote). The typed-data and personal_sign sheets name
// the smart account as the signing account and the owner as the key that
// signs for it, as the batch sheet does.
{
  const ctx = read('src/wallet/WalletConnectContext.tsx');
  check('the context labels a smart-account request with its owner account',
    ctx.includes('// Smart-account requests are labeled with their OWNER account.') && ctx.includes("head.type === 'request' ? (head.smart ? head.smart.owner : head.address) : ethAddress;"));
  const sheet = wcSheetText();
  const fnOf = (name) => sheet.slice(sheet.indexOf(`function ${name}(`), sheet.indexOf('\n}\n', sheet.indexOf(`function ${name}(`)));
  const rows = fnOf('SigningAccountRows');
  const at = (s) => rows.indexOf(s);
  check('a regular-account connection keeps its row: "Signing account" with the account label',
    /if \(!smart\) \{\s*return accountLabel \? <Field label="Signing account" value=\{accountLabel\} theme=\{theme\} \/> : null;\s*\}/.test(rows));
  check('a smart-account connection: "Signing smart account" with the smart account\'s address in full, first',
    at('<Field label="Signing smart account" value={smart.address} monoValue theme={theme} />') > at('if (!smart)'));
  check('…then the owner as the key that signs: "Owner (signs)", or "Owner key" when the passkey signs instead',
    at('<Field label="Signing smart account"') < at('<Field label="Owner key" value={accountLabel} theme={theme} />') &&
      rows.includes("accountLabel && messageSigner === 'passkey' ? (") &&
      rows.includes("accountLabel && messageSigner !== 'passkey' ? (") &&
      rows.includes('<Field label="Owner (signs)" value={accountLabel} theme={theme} />'));
  // The typed-data branch of the choice of body, with the body it draws when
  // that body is a component of its own (TypedDataBody).
  const typedBranch = sheet.slice(sheet.indexOf("if (parsed.kind === 'typed_data') {"), sheet.indexOf("if (smart || parsed.kind === 'calls') {"));
  const typed = /<TypedDataBody\b/.test(typedBranch) ? typedBranch + fnOf('TypedDataBody') : typedBranch;
  const personal = fnOf('PersonalSignBody');
  const USE = '<SigningAccountRows smart={smart} accountLabel={accountLabel} messageSigner={messageSigner} theme={theme} />';
  for (const [name, body] of [['the typed-data sheet', typed], ['the personal_sign sheet', personal]]) {
    check(`${name}: the rows come right after "From dApp" and the old single row is gone`,
      body.includes(`<Field label="From dApp" value={dappName} theme={theme} />\n${body.includes('        <Field label="From dApp"') ? '        ' : '      '}${USE}`) &&
        !body.includes('<Field label="Signing account"'));
    check(`${name}: every other statement stays (the smart-signing note, the passkey choice)`,
      body.includes('{smart ? <SmartSigningNote smart={smart} theme={theme} /> : null}') &&
        body.includes('<PasskeySignerChoice smart={smart} theme={theme} signer={messageSigner} setSigner={setMessageSigner} />'));
  }
  check('the typed-data sheet keeps its warning and the raw message', typed.includes('Typed-data signatures can authorize on-chain actions later (token') && typed.includes('{JSON.stringify(typedData.message, null, 2)}'));
  check('the personal_sign sheet keeps its EIP-191 hint', personal.includes('Signing proves account ownership to the dApp (EIP-191).'));
  check('the batch sheet is unchanged: "Sending smart account" and "Owner (signs)"',
    fnOf('SmartAccountTxBody').includes('<Field label="Sending smart account" value={smart.address} monoValue theme={theme} />') &&
      fnOf('SmartAccountTxBody').includes('{accountLabel ? <Field label="Owner (signs)" value={accountLabel} theme={theme} /> : null}'));
}

console.log(`\ncheck-wc-extensions: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;

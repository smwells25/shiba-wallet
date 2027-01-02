// Entirely OFFLINE: the titles of the device prompts (the system's
// fingerprint, face or passcode prompt) outside the key vault's file.
//
// Every device prompt outside src/wallet/storage.ts asks for its title in the
// app's language, through the string table: the English of each title is the
// text the prompt showed before (in both languages), and a Spanish user now
// sees an unreviewed Spanish draft. The key vault's own tables of prompts
// (storage.ts PROMPTS and RECORDS_BACKUP_PROMPTS) read the string table in
// the app's language as well; check-vault-prompts.mjs holds them, and here a
// title read from them, imported from storage.ts, counts as translated. This
// suite shows:
//
//   1. by behaviour, in English and in Spanish: the wallet modules that build
//      a prompt's title (the send, the Solana token send, the bridge, the
//      revocations, the replacement of a pending transaction, the unlock)
//      answer the English exactly as before, with values (amounts, symbols,
//      names) placed as they are, even values that look like a placeholder
//      or a replacement pattern; in Spanish they answer the draft; the
//      bridge's titles for its buttons and its confirm stay English;
//   2. by behaviour of wallet/biometric.ts with stand-ins for the device: the
//      fallback prompt is given the title unchanged and its Cancel button in
//      the app's language ("Cancel", "Cancelar");
//   3. by the structure of every file under src: no call of a device prompt
//      (requireLocalAuth, a read of the recovery phrase, or a gate handed one)
//      outside storage.ts passes an English literal, an English template, an
//      English constant or translateIn('en', …) as the title, but the places
//      listed as left for later, each found exactly as often as listed;
//   4. a wiring pin: every place under src that asks for a prompt entry, with
//      the values it hands to it, as written now, and every prompt entry asked
//      for by one of them.
//
// The English of every entry, and its Spanish draft, is pinned by
// check-i18n.mjs (the group of the device prompts); the order of each prompt
// before its signature is held by the suites of each flow, each anchored on
// the call as it is written now.

import ts from 'typescript';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, passed, failed } from './harness.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const I = await import('../src/i18n/index.ts');
const { en } = await import('../src/i18n/en.ts');
const { es } = await import('../src/i18n/es.ts');

/** Runs `f` with the app's language set to `language`, then back to English. */
async function inLanguage(language, f) {
  I.setActiveLanguage(language);
  try {
    return await f();
  } finally {
    I.setActiveLanguage('en');
  }
}

// Distinct values: characters a template could misread ({name}, $&) must come out as they went in.
const ODD = 'Café & Co {name} $&';

// ---------------------------------------------------------------------------
console.log('check-device-prompts: the titles built by the wallet modules, in English and in Spanish');
// ---------------------------------------------------------------------------
{
  const AW = await import('../src/wallet/aa-wording.ts');
  const SPL = await import('../src/wallet/spl-tokens.ts');
  const BR = await import('../src/wallet/bridge.ts');
  const SES = await import('../src/wallet/sessions.ts');
  const PEN = await import('../src/wallet/pending-transactions.ts');
  const LOCK = await import('../src/wallet/lock.ts');
  const plan = (amountIn, asset, destinationLabel, providerLabel, senderKind) =>
    ({ quote: { amountIn }, nativeSymbol: 'test ETH', destinationLabel, providerLabel, senderKind, asset });
  const PLANS = {
    nativeRegular: plan(1000000000000000n, 'native', 'Arbitrum Sepolia', 'Stargate', 'eoa'),
    nativeSmart: plan(1000000000000000n, 'native', 'OP Sepolia', 'Stargate', 'smart-account'),
    usdcOdd: plan(2500000n, 'usdc', ODD, 'Circle CCTP', 'eoa'),
    usdcSmartOdd: plan(2500000n, 'usdc', 'Base Sepolia', ODD, 'smart-account'),
  };
  const APPROVAL = { approval: { amount: 1234567n }, asset: 'usdc', nativeSymbol: 'test ETH' };
  const unlockTitle = async () => {
    const calls = [];
    await LOCK.attemptUnlock(async (...args) => {
      calls.push(args);
      return { ok: true, gated: true };
    });
    return calls.length === 1 && calls[0].length === 1 ? calls[0][0] : JSON.stringify(calls);
  };
  // [what, the title it builds, English, Spanish]
  const CASES = [
    ['a regular send of the network coin', () => AW.sendApprovalPromptTitle({ kind: 'evm', amount: 1500000000000000000n }, 'test ETH', 18),
      'Approve sending 1.5 test ETH', 'Aprobar el envío de 1.5 test ETH'],
    ['a regular send of an ERC-20 token (its own symbol and decimals)', () => AW.sendApprovalPromptTitle({ kind: 'erc20', amount: 1000001n, symbol: 'USDC', decimals: 6 }, 'test ETH', 18),
      'Approve sending 1.000001 USDC', 'Aprobar el envío de 1.000001 USDC'],
    ['a send whose symbol looks like a placeholder and a replacement pattern', () => AW.sendApprovalPromptTitle({ kind: 'sol', amount: 15n }, ODD, 1),
      `Approve sending 1.5 ${ODD}`, `Aprobar el envío de 1.5 ${ODD}`],
    ['a smart account\'s send', () => AW.sendApprovalPromptTitle({ kind: 'aa', amount: 10n, eip7702: false, recovered: false }, 'test ETH', 18),
      'Approve sending 0.00000000000000001 test ETH from your smart account', 'Aprobar el envío de 0.00000000000000001 test ETH desde tu cuenta inteligente'],
    ['an upgraded account\'s send', () => AW.sendApprovalPromptTitle({ kind: 'aa', amount: 10n ** 18n, eip7702: true, recovered: false }, 'test ETH', 18),
      'Approve sending 1 test ETH from your upgraded account', 'Aprobar el envío de 1 test ETH desde tu cuenta mejorada'],
    ['a recovered smart account\'s send of a token', () => AW.sendApprovalPromptTitle({ kind: 'aa', amount: 0n, token: { amount: 2500000n, decimals: 6, symbol: 'USDC' }, eip7702: false, recovered: true }, 'test ETH', 18),
      'Approve sending 2.5 USDC from your recovered smart account', 'Aprobar el envío de 2.5 USDC desde tu cuenta inteligente recuperada'],
    ['a Solana token send', () => SPL.splApprovalPromptTitle({ symbol: 'USDC', quote: { amount: 1500000n, decimals: 6 } }),
      'Approve sending 1.5 USDC', 'Aprobar el envío de 1.5 USDC'],
    ['the bridge\'s exact approval (the prompt asks with t)', () => BR.bridgeApprovePromptTitle(APPROVAL, I.t),
      'Approve exactly 1.234567 USDC for Circle’s TokenMessengerV2', 'Aprobar exactamente 1.234567 USDC para el TokenMessengerV2 de Circle'],
    ['the bridge\'s send from a regular account', () => BR.bridgePromptTitle(PLANS.nativeRegular, I.t),
      'Bridge 0.001 test ETH to Arbitrum Sepolia through Stargate', 'Transferir por el puente 0.001 test ETH a Arbitrum Sepolia a través de Stargate'],
    ['the bridge\'s send from a smart account', () => BR.bridgePromptTitle(PLANS.nativeSmart, I.t),
      'Bridge 0.001 test ETH to OP Sepolia through Stargate from your smart account', 'Transferir por el puente 0.001 test ETH a OP Sepolia a través de Stargate desde tu cuenta inteligente'],
    ['the bridge\'s send to a network with an odd name', () => BR.bridgePromptTitle(PLANS.usdcOdd, I.t),
      `Bridge 2.5 USDC to ${ODD} through Circle CCTP`, `Transferir por el puente 2.5 USDC a ${ODD} a través de Circle CCTP`],
    ['the bridge\'s send through a provider with an odd name, from a smart account', () => BR.bridgePromptTitle(PLANS.usdcSmartOdd, I.t),
      `Bridge 2.5 USDC to Base Sepolia through ${ODD} from your smart account`, `Transferir por el puente 2.5 USDC a Base Sepolia a través de ${ODD} desde tu cuenta inteligente`],
    ['the bridge\'s mint', () => BR.bridgeMintPromptTitle({ destinationLabel: 'Base Sepolia' }),
      'Mint the bridged USDC on Base Sepolia', 'Acuñar los USDC transferidos en Base Sepolia'],
    ['the bridge\'s retry', () => BR.bridgeRetryPromptTitle({ destinationLabel: ODD }),
      `Deliver bridged test ETH waiting in Stargate’s pool on ${ODD}`, `Entregar los test ETH transferidos que esperan en el pool de Stargate en ${ODD}`],
    ['the revocation of a subscription', () => SES.revokeApprovalPrompt({ source: 'subscription' }),
      'Approve revoking this subscription', 'Aprobar la revocación de esta suscripción'],
    ['the revocation of a session (no source)', () => SES.revokeApprovalPrompt({ source: undefined }),
      'Approve revoking this session', 'Aprobar la revocación de esta sesión'],
    ['the speed-up of a pending transaction', () => PEN.replacementPromptTitle('speed-up'),
      'Approve speeding up the transaction', 'Aprobar acelerar la transacción'],
    ['the cancellation of a pending transaction', () => PEN.replacementPromptTitle('cancel'),
      'Approve cancelling the transaction', 'Aprobar cancelar la transacción'],
    ['the unlock (one device check, no target)', unlockTitle, 'Unlock Shiba Wallet', 'Desbloquear Shiba Wallet'],
  ];
  for (const [what, make, english, spanish] of CASES) {
    const inEnglish = await inLanguage('en', make);
    const inSpanish = await inLanguage('es', make);
    check(`${what}: the English as before, the Spanish draft`, inEnglish === english && inSpanish === spanish, JSON.stringify([inEnglish, inSpanish]));
  }
  const buttons = await inLanguage('es', () => [BR.bridgePromptTitle(PLANS.nativeSmart), BR.bridgeApprovePromptTitle(APPROVAL)]);
  check('the bridge\'s titles for its buttons and its confirm stay English when the app is in Spanish (only the prompts ask with t)',
    buttons[0] === 'Bridge 0.001 test ETH to OP Sepolia through Stargate from your smart account' &&
      buttons[1] === 'Approve exactly 1.234567 USDC for Circle’s TokenMessengerV2', JSON.stringify(buttons));
}

// ---------------------------------------------------------------------------
console.log('check-device-prompts: the fallback prompt of wallet/biometric.ts');
// ---------------------------------------------------------------------------
{
  // A copy of biometric.ts with expo-local-authentication and ./storage replaced by stand-ins: the phrase is in
  // standard storage (the module's own prompt is shown), the phone has biometrics, and the device records the options
  // it is given and answers a cancel.
  const dir = mkdtempSync(join(tmpdir(), 'shiba-device-prompts-'));
  try {
    const i18nUrl = pathToFileURL(join(APP, 'src/i18n/index.ts')).href;
    writeFileSync(join(dir, 'local-auth.mjs'), [
      'export const calls = [];',
      'export async function hasHardwareAsync() { return true; }',
      'export async function isEnrolledAsync() { return true; }',
      "export async function authenticateAsync(options) { calls.push(options); return { success: false, error: 'user_cancel' }; }",
      '',
    ].join('\n'));
    writeFileSync(join(dir, 'storage.mjs'), "export async function openPhraseForApproval() { return { kind: 'fallback' }; }\n");
    let src = readFileSync(join(APP, 'src/wallet/biometric.ts'), 'utf8');
    const swaps = [
      ["import * as LocalAuthentication from 'expo-local-authentication';", "import * as LocalAuthentication from './local-auth.mjs';"],
      ["import { openPhraseForApproval, type ApprovalTarget } from './storage';", "import { openPhraseForApproval } from './storage.mjs';\ntype ApprovalTarget = unknown;"],
      ["import { t } from '../i18n/index';", `import { t } from '${i18nUrl}';`],
    ];
    const missing = swaps.filter(([from]) => src.split(from).length !== 2);
    check('the stand-ins can be put in place (each import of biometric.ts found once)', missing.length === 0, missing.map(([from]) => from).join('; '));
    for (const [from, to] of swaps) src = src.replace(from, to);
    writeFileSync(join(dir, 'biometric.ts'), src);
    const device = await import(pathToFileURL(join(dir, 'local-auth.mjs')).href);
    const bio = await import(pathToFileURL(join(dir, 'biometric.ts')).href);
    const ask = async (language) => {
      device.calls.length = 0;
      const outcome = await inLanguage(language, () => bio.requireLocalAuth(`Approve sending 1.5 ${ODD}`));
      return { options: device.calls.slice(), outcome };
    };
    const inEnglish = await ask('en');
    const inSpanish = await ask('es');
    const optionsOk = (r, cancel) => r.options.length === 1 && Object.keys(r.options[0]).join() === 'promptMessage,disableDeviceFallback,cancelLabel' &&
      r.options[0].promptMessage === `Approve sending 1.5 ${ODD}` && r.options[0].disableDeviceFallback === false && r.options[0].cancelLabel === cancel;
    check('in English: one prompt, the title unchanged, the passcode fallback kept, "Cancel"', optionsOk(inEnglish, 'Cancel'), JSON.stringify(inEnglish));
    check('in Spanish: the same prompt with "Cancelar" (the entry common.cancel)', optionsOk(inSpanish, 'Cancelar') && es['common.cancel'] === 'Cancelar' && en['common.cancel'] === 'Cancel',
      JSON.stringify(inSpanish));
    check('a cancel is refused with the cancel sentence of the app\'s language', inEnglish.outcome.ok === false && inEnglish.outcome.message === en['auth.cancelled'] &&
      inSpanish.outcome.ok === false && inSpanish.outcome.message === es['auth.cancelled']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
console.log('check-device-prompts: no English title is handed to a device prompt (every file under src)');
// ---------------------------------------------------------------------------
/** The callees that show a device prompt with their first argument as its title. */
const PROMPT_CALLEES = new Set(['requireLocalAuth', 'readPhrase', 'openPhrase', 'params.requireAuth', 'deps.requireAuth', 'steps.requireAuth']);
/** The callee of lock.ts attemptUnlock, the unlock's device check. */
const LOCK_FILE = 'src/wallet/lock.ts';
/**
 * The calls left as they are, each [file, the title's text, how often]. None
 * is left: the key vault's tables, the last ones, read the string table too.
 */
const LEFT = [];
/**
 * The key vault's tables of titles, whose entries read the string table in
 * the app's language when they are used (held by check-vault-prompts.mjs). A
 * title read from one counts as translated only where the file imports the
 * table under its own name from storage.ts.
 */
const VAULT_TABLES = new Set(['PROMPTS', 'RECORDS_BACKUP_PROMPTS']);
const VAULT_FILE = 'src/wallet/storage.ts';
/** The vault's tables a file imports from storage.ts under their own names. */
function vaultTablesOf(rel, sf) {
  const out = new Set();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.moduleSpecifier.text.startsWith('.')) continue;
    const target = posix.normalize(posix.join(posix.dirname(rel), st.moduleSpecifier.text)).replace(/(\.ts)?$/, '.ts');
    const named = st.importClause?.namedBindings;
    if (target !== VAULT_FILE || st.importClause?.isTypeOnly || !named || !ts.isNamedImports(named)) continue;
    for (const s of named.elements) if (!s.isTypeOnly && !s.propertyName && VAULT_TABLES.has(s.name.text)) out.add(s.name.text);
  }
  return out;
}

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const UPPER = /^[A-Z][A-Z0-9_]*$/;
/**
 * Why a title is English, or null: a literal, a template, an English constant, or translateIn('en', …). `vaultTables`
 * are the key vault's tables the file imports from storage.ts; an entry read from one of them is translated.
 */
function englishTitle(arg, vaultTables = new Set()) {
  let e = arg;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) e = e.expression;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return 'an English literal';
  if (ts.isTemplateExpression(e)) return 'an English template';
  if (ts.isConditionalExpression(e)) return englishTitle(e.whenTrue, vaultTables) ?? englishTitle(e.whenFalse, vaultTables);
  if (ts.isIdentifier(e) && UPPER.test(e.text)) return 'an English constant';
  if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && vaultTables.has(e.expression.text)) return null;
  if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && UPPER.test(e.expression.text)) return 'a constant\'s English';
  if (ts.isCallExpression(e) && e.expression.getText() === 'translateIn' && e.arguments[0] && ts.isStringLiteral(e.arguments[0]) && e.arguments[0].text === 'en') {
    return "translateIn('en', …)";
  }
  return null;
}

/** Every device prompt call outside storage.ts and the i18n tables: { calls, english: [{ file, line, title, why }] }. */
function scan(overlay = {}) {
  const calls = [];
  const english = [];
  for (const path of sourceFiles(join(APP, 'src'))) {
    const rel = relative(APP, path).split('\\').join('/');
    if (rel === 'src/wallet/storage.ts' || rel.startsWith('src/i18n/')) continue;
    const text = overlay[rel] ?? readFileSync(path, 'utf8');
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const vaultTables = vaultTablesOf(rel, sf);
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(sf);
        if ((PROMPT_CALLEES.has(callee) || (rel === LOCK_FILE && callee === 'auth')) && node.arguments.length > 0) {
          const arg = node.arguments[0];
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          calls.push({ file: rel, line, title: arg.getText(sf) });
          const why = englishTitle(arg, vaultTables);
          if (why) english.push({ file: rel, line, title: arg.getText(sf), why });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { calls, english };
}

/** The English titles not listed as left, and the listed places not found as often as listed. */
function problems(result, left = LEFT) {
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const out = [];
  for (const [file, title, times] of left) {
    const found = result.english.filter((x) => x.file === file && norm(x.title) === norm(title)).length;
    if (found !== times) out.push(`${file}: ${title} is found ${found} times, not ${times}`);
  }
  for (const x of result.english) {
    if (!left.some(([file, title]) => x.file === file && norm(x.title) === norm(title))) out.push(`${x.file}:${x.line} ${x.why}: ${x.title.slice(0, 100)}`);
  }
  return out;
}

const result = scan();
const found = problems(result);
check(`the scan finds ${result.calls.length} device prompt calls outside storage.ts, and none hands an English title (${LEFT.length} places listed as left)`,
  result.calls.length >= 60 && found.length === 0, found.slice(0, 5).join('; '));
// The titles read from the key vault's tables, as written: imported from storage.ts, they count as translated.
const vaultTitles = result.calls.filter((c) => /^(PROMPTS|RECORDS_BACKUP_PROMPTS)\./.test(c.title)).map((c) => `${c.file} ${c.title}`);
check('…the three titles read from the key vault\'s table (AccountsSection.tsx twice, the wallet provider\'s signing.ts once) are among the calls and count as translated',
  JSON.stringify(vaultTitles) === JSON.stringify(['src/components/AccountsSection.tsx PROMPTS.importedKeyRemove', 'src/components/AccountsSection.tsx PROMPTS.importedKeyReveal', 'src/wallet/wallet-provider/signing.ts PROMPTS.signFallback']),
  JSON.stringify(vaultTitles));
// The Lend flow's three prompts, as written: the approval's entry, the action's label in the app's language (not
// lendingActionTitle, its English reading, which the scan above cannot tell from a label) and the smart account's entry.
const lendTitles = result.calls.filter((c) => c.file === 'src/screens/lend/useLendFlow.ts').map((c) => c.title.replace(/\s+/g, ' ').trim());
check('…the Lend flow\'s three prompts ask the table: the approval\'s entry, lendingActionLabel(plan), and the smart account\'s entry around it',
  JSON.stringify(lendTitles) === JSON.stringify(["t('lend.prompt.approve', { amount: formatLending(approval.amount, deployment), symbol: approval.symbol })", 'lendingActionLabel(plan)', "t('prompt.lend.fromSmart', { action: lendingActionLabel(plan) })"]),
  JSON.stringify(lendTitles));

// Mutants of the scan: each is a copy of a file in memory, never the file itself.
{
  // The Send screen's device prompt is in its send step, which the screen's onSend calls.
  const SEND = 'src/screens/send/send-flow.ts';
  const sendText = readFileSync(join(APP, SEND), 'utf8');
  const anchor = '  const auth = await requireLocalAuth(\n';
  const at = sendText.split(anchor).length - 1;
  check('the anchor of the scan\'s mutants is found once in send/send-flow.ts', at === 1, String(at));
  const caughtWith = (name, to, pattern) => {
    const r = problems(scan({ [SEND]: sendText.replace(anchor, to) }));
    check(`mutant caught: ${name}`, at === 1 && r.some((p) => pattern.test(p)), r.slice(0, 3).join('; '));
  };
  caughtWith('a literal title', "  const auth0 = await requireLocalAuth('Approve sending');\n" + anchor, /an English literal: 'Approve sending'/);
  caughtWith('a template title', '  const auth0 = await requireLocalAuth(`Approve sending ${symbol}`);\n' + anchor, /an English template/);
  caughtWith('an English constant', '  const auth0 = await requireLocalAuth(SEND_PROMPT);\n' + anchor, /an English constant: SEND_PROMPT/);
  caughtWith("the English entry through translateIn('en', …)", "  const auth0 = await requireLocalAuth(translateIn('en', 'prompt.send.amount', { amount: '1', symbol }));\n" + anchor, /translateIn\('en', …\)/);
  caughtWith('one branch of a choice left English', "  const auth0 = await requireLocalAuth(quote.kind === 'nft' ? t('prompt.send.nft', { item: '' }) : 'Approve sending');\n" + anchor, /an English literal/);
  const lock = readFileSync(join(APP, LOCK_FILE), 'utf8');
  const lockAnchor = "  const outcome = await auth(t('prompt.lock.unlock'));";
  const r = problems(scan({ [LOCK_FILE]: lock.replace(lockAnchor, "  const outcome = await auth('Unlock Shiba Wallet');") }));
  check('mutant caught: the unlock asked with its English again', lock.split(lockAnchor).length === 2 && r.some((p) => /lock\.ts:\d+ an English literal/.test(p)), r.slice(0, 3).join('; '));
  // The signing fallback's prompt is read in the wallet provider's signing.ts (src/wallet/wallet-provider/).
  const SIGNING = 'src/wallet/wallet-provider/signing.ts';
  const walletContext = readFileSync(join(APP, SIGNING), 'utf8');
  const leftFrom = 'readPhrase(PROMPTS.signFallback)';
  // The list of places left is empty now; its rule is shown on a list that names one place the code no longer has.
  const r2 = problems(scan({ [SIGNING]: walletContext.replace(leftFrom, "readPhrase(t('prompt.unused'))") }),
    [[SIGNING, 'PROMPTS.signFallback', 1]]);
  check('mutant caught: a place listed as left that is no longer there (the list can only shrink with the code)',
    walletContext.split(leftFrom).length === 2 && r2.some((p) => /is found 0 times, not 1/.test(p)), r2.slice(0, 3).join('; '));
  // The vault's tables count as translated only when imported from storage.ts under their own names.
  const ACCOUNTS = 'src/components/AccountsSection.tsx';
  const accounts = readFileSync(join(APP, ACCOUNTS), 'utf8');
  const importFrom = "import { PROMPTS, dropPhraseTicket } from '../wallet/storage';";
  const r3 = problems(scan({ [ACCOUNTS]: accounts.replace(importFrom, "import { dropPhraseTicket } from '../wallet/storage';\nimport { PROMPTS } from './prompt-titles';") }));
  check('mutant caught: a table named PROMPTS imported from another file than storage.ts (its titles count as English)',
    accounts.split(importFrom).length === 2 && r3.some((p) => /AccountsSection\.tsx:\d+ a constant's English: PROMPTS\.importedKeyRemove/.test(p)), r3.slice(0, 3).join('; '));
  const otherTable = problems(scan({ [SIGNING]: walletContext.replace(leftFrom, 'readPhrase(SIGN_PROMPTS.signFallback)') }));
  check('mutant caught: a title read from another upper-case table than the vault\'s (the wallet provider\'s signing.ts)',
    walletContext.split(leftFrom).length === 2 && otherTable.some((p) => /signing\.ts:\d+ a constant's English: SIGN_PROMPTS\.signFallback/.test(p)), otherTable.slice(0, 3).join('; '));
}

// ---------------------------------------------------------------------------
console.log('check-device-prompts: every place that asks for a prompt entry, as written now');
// ---------------------------------------------------------------------------
// Wiring pin (each file named below): a change of what a prompt asks for, or of the values it hands to its entry, is
// made here on purpose, with the English of the prompt shown unchanged where it is meant to be.
/** [file, the text of the call that asks for a prompt.* entry, white space as one space], in file and text order. */
const PROMPT_USES = [
  ["src/screens/ApprovalsScreen.tsx", "t('prompt.approvals.revokeAllowance', { symbol: revoke.item.symbol })"],
  ["src/screens/ApprovalsScreen.tsx", "t('prompt.approvals.revokeOperator', { collection: revoke.item.title })"],
  ["src/screens/ApproveRecoveryScreen.tsx", "t('prompt.recovery.approveAsGuardian')"],
  ["src/screens/ApproveRecoveryScreen.tsx", "t('prompt.recovery.submitAsGuardian')"],
  ["src/screens/GuardiansScreen.tsx", "t('prompt.guardians.install')"],
  ["src/screens/GuardiansScreen.tsx", "t('prompt.guardians.change')"],
  ["src/screens/GuardiansScreen.tsx", "t('prompt.guardians.remove')"],
  ["src/screens/GuardiansScreen.tsx", "t('prompt.guardians.veto')"],
  ["src/screens/InheritanceScreen.tsx", "t('prompt.heirs.add')"],
  ["src/screens/InheritanceScreen.tsx", "t('prompt.heirs.remove')"],
  ["src/screens/InheritanceScreen.tsx", "t('prompt.heirs.veto')"],
  ["src/screens/OwnerRotationScreen.tsx", "t('prompt.owner.change')"],
  ["src/screens/PasskeyScreen.tsx", "t('prompt.passkey.add')"],
  ["src/screens/PasskeyScreen.tsx", "t('prompt.passkey.remove')"],
  ["src/screens/ProveOwnershipScreen.tsx", "t('prompt.proof.sign')"],
  ["src/screens/RecoverAccountScreen.tsx", "t('prompt.recovery.sendApprovals')"],
  ["src/screens/SessionsScreen.tsx", "t('prompt.sessions.grant')"],
  ["src/screens/SessionsScreen.tsx", "t('prompt.recurring.approve')"],
  ["src/screens/SessionsScreen.tsx", "t('prompt.subscription.approve')"],
  ["src/screens/SessionsScreen.tsx", "t('prompt.dca.approve')"],
  ["src/screens/SessionsScreen.tsx", "t('prompt.subscription.showKey')"],
  ["src/screens/SessionsScreen.tsx", "t('prompt.sessions.test')"],
  ["src/screens/SpendingLimitsScreen.tsx", "t('prompt.spending.loosen')"],
  ["src/screens/SpendingLimitsScreen.tsx", "t('prompt.spending.remove')"],
  ["src/screens/SpendingLimitsScreen.tsx", "t('prompt.spending.reset')"],
  ["src/screens/SpendingLimitsScreen.tsx", "t('prompt.spending.remove')"],
  ["src/screens/UpgradeAccountScreen.tsx", "t('prompt.upgrade.upgrade')"],
  ["src/screens/UpgradeAccountScreen.tsx", "t('prompt.upgrade.undo')"],
  ["src/screens/lend/useLendFlow.ts", "t('prompt.lend.fromSmart', { action: lendingActionLabel(plan) })"],
  ["src/screens/send/send-flow.ts", "t(quote.standard === 'erc1155' ? 'prompt.send.nftCount' : 'prompt.send.nft', { count: quote.standard === 'erc1155' ? quote.amount.toString() : '', item: nftParams?.name ?? t('prompt.send.nftToken', { tokenId: quote.tokenId.toString(), contract: quote.contract }), })"],
  ["src/screens/send/send-flow.ts", "t(quote.standard === 'erc1155' ? 'prompt.send.nftCount' : 'prompt.send.nft', { count: quote.standard === 'erc1155' ? quote.amount.toString() : '', item: nftParams?.name ?? t('prompt.send.nftToken', { tokenId: quote.tokenId.toString(), contract: quote.contract }), })"],
  ["src/screens/send/send-flow.ts", "t('prompt.send.nftToken', { tokenId: quote.tokenId.toString(), contract: quote.contract })"],
  ["src/screens/settings/AppPinSection.tsx", "t('prompt.appLock.backup')"],
  ["src/screens/settings/AppPinSection.tsx", "t('prompt.appLock.passphraseCheck')"],
  ["src/screens/settings/CustomNetworksSection.tsx", "t('prompt.customNetwork.remove')"],
  ["src/screens/settings/SettingsAccountsScreen.tsx", "t('prompt.phrase.reveal')"],
  ["src/screens/staking/useStakingFlow.ts", "t('prompt.staking.approve', { amount: exact18(approval.amount), symbol: approval.symbol, contract: plan.contractLabel })"],
  ["src/screens/staking/useStakingFlow.ts", "t('prompt.staking.fromSmart', { action: stakingActionLabel(plan.action, symbol) })"],
  ["src/screens/swap/useSwapFlow.ts", "t('prompt.swap.approve', { amount: exact(quote.sellAmount, sellDecimals), symbol: sellSymbol })"],
  ["src/screens/swap/useSwapFlow.ts", "t('prompt.swap.swap', { amount: exact(quote.sellAmount, sellDecimals), sell: sellSymbol, buy: buySymbol })"],
  ["src/screens/swap/useSwapFlow.ts", "t('prompt.swap.swapSmart', { amount: exact(quote.sellAmount, sellDecimals), sell: sellSymbol, buy: buySymbol })"],
  ["src/wallet/WalletConnectContext.tsx", "t('prompt.wc.connect', { name: item.summary.name })"],
  ["src/wallet/WalletConnectContext.tsx", "t('prompt.wc.transaction', { dapp })"],
  ["src/wallet/WalletConnectContext.tsx", "t('prompt.wc.batch', { dapp })"],
  ["src/wallet/WalletConnectContext.tsx", "t('prompt.wc.session', { dapp })"],
  ["src/wallet/WalletConnectContext.tsx", "t('prompt.wc.sign', { dapp })"],
  ["src/wallet/WalletContext.tsx", "t('prompt.signet.derive')"],
  ["src/wallet/aa-wording.ts", "'prompt.send.fromUpgraded'"],
  ["src/wallet/aa-wording.ts", "'prompt.send.fromRecovered'"],
  ["src/wallet/aa-wording.ts", "'prompt.send.fromSmart'"],
  ["src/wallet/aa-wording.ts", "t('prompt.send.amount', { amount: exactAmountText(quote.amount, quote.decimals), symbol: quote.symbol })"],
  ["src/wallet/aa-wording.ts", "t('prompt.send.amount', { amount: exactAmountText(quote.amount, decimals), symbol })"],
  ["src/wallet/bridge.ts", "text('prompt.bridge.approve', { amount, asset: bridgeAssetLabel(plan.asset, plan.nativeSymbol) })"],
  ["src/wallet/bridge.ts", "text(plan.senderKind === 'smart-account' ? 'prompt.bridge.sendSmart' : 'prompt.bridge.send', values)"],
  ["src/wallet/bridge.ts", "text(plan.senderKind === 'smart-account' ? 'prompt.bridge.sendSmart' : 'prompt.bridge.send', values)"],
  ["src/wallet/bridge.ts", "t('prompt.bridge.mint', { destination: record.destinationLabel })"],
  ["src/wallet/bridge.ts", "t('prompt.bridge.retry', { destination: record.destinationLabel })"],
  ["src/wallet/lock.ts", "t('prompt.lock.unlock')"],
  ["src/wallet/multisig.ts", "t('prompt.multisig.submit', { weight: multisigWeightProgress(record, op).weight, threshold: record.threshold })"],
  ["src/wallet/multisig.ts", "t('prompt.multisig.cosign')"],
  ["src/wallet/pending-transactions.ts", "t('prompt.pending.speedUp')"],
  ["src/wallet/pending-transactions.ts", "t('prompt.pending.cancel')"],
  ["src/wallet/sessions.ts", "t('prompt.revoke.subscription')"],
  ["src/wallet/sessions.ts", "t('prompt.revoke.recurring')"],
  ["src/wallet/sessions.ts", "t('prompt.revoke.dca')"],
  ["src/wallet/sessions.ts", "t('prompt.revoke.session')"],
  ["src/wallet/spending-gate.ts", "t('prompt.spending.over')"],
  ["src/wallet/spl-tokens.ts", "t('prompt.send.amount', { amount: formatBaseUnits(q.quote.amount, q.quote.decimals), symbol: q.symbol })"],
  ["src/wallet/storage.ts", "t('prompt.vault.protectWrite')"],
  ["src/wallet/storage.ts", "t('prompt.vault.protectCheckNewWallet')"],
  ["src/wallet/storage.ts", "t('prompt.vault.signFallback')"],
  ["src/wallet/storage.ts", "t('prompt.vault.sessionKeyWrite')"],
  ["src/wallet/storage.ts", "t('prompt.vault.sessionKeyRead')"],
  ["src/wallet/storage.ts", "t('prompt.vault.checkExisting')"],
  ["src/wallet/storage.ts", "t('prompt.vault.importedKeyWrite')"],
  ["src/wallet/storage.ts", "t('prompt.vault.importedKeyCheck')"],
  ["src/wallet/storage.ts", "t('prompt.vault.importedKeySign')"],
  ["src/wallet/storage.ts", "t('prompt.vault.importedKeyReveal')"],
  ["src/wallet/storage.ts", "t('prompt.vault.importedKeyRemove')"],
  ["src/wallet/storage.ts", "t('prompt.recordsBackup.export')"],
  ["src/wallet/storage.ts", "t('prompt.recordsBackup.import')"],
  ["src/wallet/wallet-provider/useAccountActions.ts", "t('prompt.wallet.newAccount')"],
  ["src/wallet/wallet-provider/useAccountActions.ts", "t('prompt.wallet.checkImport')"],
  ["src/wallet/wallet-provider/useLaunchLoader.ts", "t('prompt.wallet.loadAccounts')"],
  ["src/wallet/wallet-provider/useLaunchLoader.ts", "t('prompt.wallet.loadAccounts')"],
  ["src/wallet/wallet-provider/useWalletCreation.ts", "t('prompt.phrase.reveal')"],
];

/** Every use of a prompt.* id under src outside the i18n tables, in the order of PROMPT_USES. */
function promptUses(overlay = {}) {
  const out = [];
  for (const path of sourceFiles(join(APP, 'src')).sort()) {
    const rel = relative(APP, path).split('\\').join('/');
    if (rel.startsWith('src/i18n/')) continue;
    const text = overlay[rel] ?? readFileSync(path, 'utf8');
    if (!text.includes("'prompt.")) continue;
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isStringLiteral(node) && node.text.startsWith('prompt.')) {
        let e = node.parent;
        while (e && !ts.isCallExpression(e)) e = e.parent;
        out.push([rel, (e ?? node).getText(sf).replace(/\s+/g, ' ')]);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}
const usesProblems = (uses) => {
  const out = [];
  for (let i = 0; i < Math.max(uses.length, PROMPT_USES.length); i++) {
    const [a, b] = [uses[i], PROMPT_USES[i]];
    if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) out.push(`use ${i + 1}: now ${JSON.stringify(a ?? null)}, pinned ${JSON.stringify(b ?? null)}`);
  }
  return out;
};
const uses = promptUses();
const usesFound = usesProblems(uses);
check(`wiring: the ${PROMPT_USES.length} places that ask for a prompt entry, each with the values it hands on, as pinned`, usesFound.length === 0, usesFound.slice(0, 3).join('; '));
const idsUsed = new Set(uses.flatMap(([, call]) => [...call.matchAll(/'(prompt\.[A-Za-z.]+)'/g)].map((m) => m[1])));
const unused = Object.keys(en).filter((id) => id.startsWith('prompt.') && !idsUsed.has(id));
check('every prompt entry of the table is asked for by one of these places', unused.length === 0, unused.join(', '));
{
  const G = 'src/screens/GuardiansScreen.tsx';
  const g = readFileSync(join(APP, G), 'utf8');
  const from = "? t('prompt.guardians.install')\n        : op.kind === 'renew'\n          ? t('prompt.guardians.change')";
  const to = "? t('prompt.guardians.change')\n        : op.kind === 'renew'\n          ? t('prompt.guardians.install')";
  const r = usesProblems(promptUses({ [G]: g.replace(from, to) }));
  check('mutant caught: two prompts of one screen swapped (installing and changing the guardians)', g.split(from).length === 2 && r.length > 0, r.slice(0, 2).join('; '));
  const W = 'src/screens/swap/useSwapFlow.ts';
  const w = readFileSync(join(APP, W), 'utf8');
  const wFrom = "t('prompt.swap.swap', { amount: exact(quote.sellAmount, sellDecimals), sell: sellSymbol, buy: buySymbol })";
  const r2 = usesProblems(promptUses({ [W]: w.replace(wFrom, "t('prompt.swap.swap', { amount: exact(quote.sellAmount, sellDecimals), sell: buySymbol, buy: sellSymbol })") }));
  check('mutant caught: a template\'s two values swapped (what the swap sells and what it buys)', w.split(wFrom).length === 2 && r2.length > 0, r2.slice(0, 2).join('; '));
}

console.log(`\ncheck-device-prompts: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

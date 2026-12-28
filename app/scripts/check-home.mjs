// Home screen behaviour fixed after the in-app Base Sepolia run of phase 12
// (AGENTS.md, phase 12 item 1 second half, findings 2, 3, 4, 6 and 7).
//
// OFFLINE: fakes only. It imports the exact app modules through Node's type
// stripping and pins:
//
//  - finding 7: every EOA broadcast path reports through
//    send.ts addSendAcceptedListener only after the node accepted the
//    transaction; home-refresh.ts marks Home's balances stale once per
//    accepted send and reloads them now and once more later on focus;
//  - finding 2: the three eligibility hooks re-check when the AA
//    configuration changes, an operation is accepted, or Home asks (focus
//    and pull-to-refresh) — checked in the hook and screen sources, since
//    the hooks themselves need React;
//  - finding 3: a dust balance keeps its "< 0.000001" form, Hide amounts
//    still masks it, and its fiat value is computed from the exact amount;
//  - finding 4: the Swap link is hidden where swaps are not offered (Base
//    Sepolia); since phase 13 item 1 the token section shows the active
//    network's own tracked list on every profile (the old test-mode note
//    that hid tokens is gone);
//  - finding 6: displayed dates use the device's local calendar day.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-home.mjs
//
// The signing key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), which is public knowledge.

import { readFileSync } from 'node:fs';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { addSendAcceptedListener, notifySendAccepted, sendEvm } from '../src/wallet/send.ts';
import { FOLLOW_UP_RELOAD_MS, createSendRefreshTracker, reloadNowAndLater } from '../src/wallet/home-refresh.ts';
import { formatBalanceDisplay, spokenAmount } from '../src/wallet/balances.ts';
import { maskAmount } from '../src/config/prefs.ts';
import { formatFiat } from '../src/wallet/prices.ts';
import * as evmChainModule from '../src/config/evm-chain.ts';
import { EVM_BASE_SEPOLIA, EVM_MAINNET, EVM_SEPOLIA } from '../src/config/evm-chain.ts';
import { localDateLabel } from '../src/config/dates.ts';
import { protectionDate } from '../src/wallet/phrase-protection-copy.ts';
import { valueReexportSpecifiers } from './harness.mjs';
import { appSource } from './source-query.mjs';
import ts from 'typescript';
import { callSites, declarationsIn, elementsIn, guardsOf, mutantCaught, mutantTree, readScreen, removed, screenParts } from './screen-parts.mjs';

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// ---------------------------------------------------------------------------
// Finding 7: reload balances after a send
// ---------------------------------------------------------------------------

console.log('balances reload after a send (finding 7):');

{
  // A tracker over two fake sources.
  const listeners = [new Set(), new Set()];
  const sources = listeners.map((set) => (fn) => {
    set.add(fn);
    return () => set.delete(fn);
  });
  const tracker = createSendRefreshTracker(sources);
  check('not stale before anything happened', tracker.takeStale() === false);
  const stop = tracker.start();
  check('start subscribes to every source', listeners[0].size === 1 && listeners[1].size === 1);
  for (const fn of listeners[1]) fn();
  check('an accepted send marks the balances stale', tracker.takeStale() === true);
  check('takeStale clears the mark (one reload per send)', tracker.takeStale() === false);
  for (const fn of listeners[0]) fn();
  for (const fn of listeners[0]) fn();
  check('several sends before the next focus need one reload', tracker.takeStale() === true && tracker.takeStale() === false);
  stop();
  check('stop unsubscribes from every source', listeners[0].size === 0 && listeners[1].size === 0);
}

{
  // reloadNowAndLater with fake timers.
  const timers = [];
  const calls = [];
  const cancel = reloadNowAndLater(
    () => calls.push('now'),
    () => calls.push('later'),
    FOLLOW_UP_RELOAD_MS,
    {
      set: (fn, ms) => {
        timers.push({ fn, ms, cleared: false });
        return timers.length - 1;
      },
      clear: (handle) => {
        timers[handle].cleared = true;
      },
    },
  );
  check('the first reload runs at once', calls.join(',') === 'now');
  check(`one follow-up reload is scheduled ${FOLLOW_UP_RELOAD_MS} ms later`, timers.length === 1 && timers[0].ms === FOLLOW_UP_RELOAD_MS);
  timers[0].fn();
  check('the follow-up runs the later reload', calls.join(',') === 'now,later');
  cancel();
  check('cancel clears the follow-up timer (Home lost focus)', timers[0].cleared === true);
  const same = [];
  reloadNowAndLater(() => same.push(1), undefined, 5, { set: (fn) => fn(), clear: () => undefined });
  check('later defaults to the same reload', same.length === 2);
}

{
  // The real signal: sendEvm notifies only after the node accepted.
  let accepted = 0;
  const stop = addSendAcceptedListener(() => {
    accepted += 1;
  });
  const seed = mnemonicToSeed(
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  );
  const signer = evmKeyProvider.deriveAccount(seed, 0, 0);
  seed.fill(0);
  const quote = {
    kind: 'evm',
    to: '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    amount: 1n,
    balance: 10n ** 18n,
    nonce: 0n,
    chainId: 84532n,
    gasLimit: 21000n,
    maxFeePerGas: 3_000_000n,
    maxPriorityFeePerGas: 1_000_000n,
    fee: 63_000_000_000n,
    total: 63_000_000_001n,
    simulation: { ok: true },
  };
  let refuse = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const { id, method } = JSON.parse(init.body);
    if (method !== 'eth_sendRawTransaction') throw new Error(`unexpected ${method}`);
    const body = refuse
      ? { jsonrpc: '2.0', id, error: { code: -32000, message: 'insufficient funds for gas * price + value' } }
      : { jsonrpc: '2.0', id, result: '0x' + 'ab'.repeat(32) };
    return { ok: true, json: async () => body };
  };
  await sendEvm('https://offline.fake/rpc', signer, quote, null);
  check('sendEvm reports an accepted transaction', accepted === 1, String(accepted));
  refuse = true;
  await sendEvm('https://offline.fake/rpc', signer, quote, null).catch(() => undefined);
  check('sendEvm reports nothing when the node refused', accepted === 1, String(accepted));
  globalThis.fetch = realFetch;
  notifySendAccepted();
  check('notifySendAccepted reaches subscribers', accepted === 2);
  const throwing = addSendAcceptedListener(() => {
    throw new Error('listener bug');
  });
  let threw = false;
  try {
    notifySendAccepted();
  } catch {
    threw = true;
  }
  check('a failing listener never breaks the send path', !threw && accepted === 3);
  throwing();
  stop();
  notifySendAccepted();
  check('unsubscribed listeners are not called', accepted === 3);

  const sendSource = source('../src/wallet/send.ts');
  const after = (fn, marker) => {
    const start = sendSource.indexOf(`export async function ${fn}(`);
    const body = sendSource.slice(start, sendSource.indexOf('\n}\n', start));
    return body.indexOf(marker) !== -1 && body.indexOf('notifySendAccepted();') > body.indexOf(marker);
  };
  // Since phase 23 item 8 sendEvm broadcasts through broadcastRecorded (the
  // pending record first, then the bounded eth_sendRawTransaction).
  const recordedBody = sendSource.slice(sendSource.indexOf('async function broadcastRecorded('), sendSource.indexOf('\n}\n', sendSource.indexOf('async function broadcastRecorded(')));
  check('sendEvm notifies after eth_sendRawTransaction', after('sendEvm', 'await broadcastRecorded(') && recordedBody.includes('.sendRawTransaction(args.rawHex)'));
  check('sendUtxo notifies after the broadcast', after('sendUtxo', 'signAndBroadcast('));
  check('sendSol notifies after sendTransaction', after('sendSol', 'sendTransaction('));
  // Slice p33-21a: both now broadcast through send.ts broadcastUnlisted (the regular transaction's outcome rules,
  // without a pending record); the notification still follows the accepted broadcast and nothing else.
  const bodyOf = (src, fn) => {
    const start = src.indexOf(`export async function ${fn}(`);
    return start === -1 ? '' : src.slice(start, src.indexOf('\n}\n', start));
  };
  const setCodeBody = bodyOf(source('../src/wallet/delegation.ts'), 'sendSetCodeTx');
  const approveBody = bodyOf(source('../src/wallet/recovery.ts'), 'sendApproveWithSig');
  check(
    'the set-code (EIP-7702) and approveWithSig transactions notify too, after their broadcast (send.ts broadcastUnlisted)',
    setCodeBody.includes('  }\n  invalidateAccountDelegation(quote.from);\n  notifySendAccepted();') &&
      setCodeBody.indexOf('txid = await broadcastUnlisted({') !== -1 &&
      setCodeBody.indexOf('txid = await broadcastUnlisted({') < setCodeBody.indexOf('notifySendAccepted();') &&
      approveBody.includes('const txid = await broadcastUnlisted({') && approveBody.includes('  });\n  notifySendAccepted();\n  return txid;') &&
      approveBody.indexOf('const txid = await broadcastUnlisted({') < approveBody.indexOf('notifySendAccepted();') &&
      !setCodeBody.includes('sendRawTransaction(') && !approveBody.includes('sendRawTransaction('),
  );
}

{
  const home = source('../src/screens/HomeScreen.tsx');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: Home tracks accepted EOA sends and smart-account operations',
    home.includes('createSendRefreshTracker([addSendAcceptedListener, addAaSentListener])'),
  );
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: Home reloads only on focus when a send was accepted, then once more later',
    home.includes('if (!sendTracker.current.takeStale()) return undefined;') && home.includes('return reloadNowAndLater('),
  );
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: the reload goes through the per-row fetch (each row keeps its own retry state)',
    home.includes('for (const account of accounts) void refreshOne(account.chainId);'),
  );
}

// ---------------------------------------------------------------------------
// Finding 2: account-tool links re-check
// ---------------------------------------------------------------------------

console.log('account-tool eligibility re-checks (finding 2):');

for (const [file, name] of [
  ['../src/wallet/useSessionEligibility.ts', 'useSessionEligibility'],
  ['../src/wallet/useRecoveryInfo.ts', 'useRecoveryInfo'],
  ['../src/wallet/usePasskeyInfo.ts', 'usePasskeyInfo'],
]) {
  const text = source(file);
  check(
    `${name} re-runs on AA state changes and on the caller's refresh key`,
    text.includes('const revision = useAaStateRevision();') &&
      text.includes('evmChain.chainIdDecimal, revision, refreshKey]);') &&
      text.includes('accountIndex: number | null, refreshKey = 0)'),
  );
  check(`${name} still gates on isAaConfigured (readiness unchanged)`, text.includes('isAaConfigured(config, owner)'));
  check(
    `${name} keys its answer by chain, owner and index only (the old answer stays while re-checking)`,
    text.includes("const key = `${evmChain.caip2}|${owner ?? ''}|${accountIndex ?? ''}`;"),
  );
}
{
  const revision = source('../src/wallet/useAaStateRevision.ts');
  check('useAaStateRevision subscribes through subscribeAaStateChanges', revision.includes('subscribeAaStateChanges(() => setRevision('));
  const home = source('../src/screens/HomeScreen.tsx');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: Home passes its refresh counter to all three hooks',
    // Feature 10: the owner and index are null for a watch-only account (no
    // smart-account checks for an address the wallet cannot sign for), and
    // otherwise exactly the active account's address and index as before.
    // Phase 18 item 3: the same for a multisig account (noKey).
    home.includes('const toolsOwner = noKey ? null : evmAccount?.address;') &&
      home.includes('const toolsIndex = noKey ? null : (activeAccount?.index ?? null);') &&
      home.includes('useSessionEligibility(toolsOwner, toolsIndex, toolsRefresh)') &&
      home.includes('useRecoveryInfo(toolsOwner, toolsIndex, toolsRefresh)') &&
      home.includes('usePasskeyInfo(toolsOwner, toolsIndex, toolsRefresh)'),
  );
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: the counter grows on focus (after the first) and on pull-to-refresh',
    home.includes('if (focusedBefore.current) setToolsRefresh((value) => value + 1);') &&
      /onRefresh=\{\(\) => \{[^}]*setToolsRefresh\(\(value\) => value \+ 1\);/s.test(home),
  );
  const aa = source('../src/wallet/aa.ts');
  // The files aa.ts re-exports values from (aa-submit.ts, aa-config.ts and the
  // other modules split out of it) are part of the module it offers: the one
  // write path lies in one of them, and there is no other write in any.
  const aaPartSpecs = valueReexportSpecifiers(aa);
  const aaFiles = ['aa.ts', ...aaPartSpecs.map((spec) => spec.slice(2))];
  const aaTexts = aaFiles.map((file) => source(`../src/wallet/${file}`));
  const otherWrite = /writeStoreItem\(store, AA_CONFIG_KEY|store\.setItem\(AA_CONFIG_KEY/;
  const oneWritePath = (texts) => {
    const homes = texts.filter((text) => text.includes('async function saveConfigMap('));
    if (homes.length !== 1) return false;
    const home = homes[0];
    const save = home.slice(home.indexOf('async function saveConfigMap('), home.indexOf('export type AaConfigChangedListener'));
    // The write goes through the storage seam (store-keys.ts writeStoreItem).
    return save.indexOf('await writeStoreItem(store, AA_CONFIG_KEY') !== -1 &&
      save.indexOf('notifyAaConfigChanged();') > save.indexOf('await writeStoreItem(store, AA_CONFIG_KEY') &&
      !otherWrite.test(home.replace(save, '')) && texts.every((text) => text === home || !otherWrite.test(text));
  };
  check(
    'every AA config write notifies after it succeeded (one write path, in aa.ts or in one of the files it re-exports, aa-submit.ts among them)',
    aaPartSpecs.includes('./aa-submit.ts') && oneWritePath(aaTexts),
  );
  const missed = aaFiles.filter((_file, i) => oneWritePath(aaTexts.map((text, j) => (j === i ? `${text}\nawait writeStoreItem(store, AA_CONFIG_KEY, '{}');\n` : text))));
  check(
    `…mutant caught: a second write of the AA configuration in any of ${aaFiles.join(', ')} is refused`,
    aaFiles.length > 1 && missed.length === 0,
    missed.length > 0 ? `not caught in ${missed.join(', ')}` : '',
  );
}

// ---------------------------------------------------------------------------
// Finding 3: dust balances
// ---------------------------------------------------------------------------

console.log('dust balances (finding 3):');

{
  const DUST = 107_672_250_846n;
  const display = formatBalanceDisplay(DUST, 18);
  check('Home shows the live dust as "< 0.000001", not "0"', display === '< 0.000001', display);
  check('Hide amounts still masks it', maskAmount(display, true) === '••••');
  check('the screen reader hears "less than 0.000001"', spokenAmount(display) === 'less than 0.000001');
  const quote = { assetId: 'x', currency: 'usd', price: '2500', provider: 'coingecko', updatedAtMs: 0, fetchedAtMs: 0 };
  const fiat = formatFiat(quote, DUST, 18, { hidden: false, nowMs: 0 });
  check('fiat is computed from the exact amount ("< $0.01"), not from the display text', fiat?.text === '< $0.01', JSON.stringify(fiat));
  check('Hide amounts masks the fiat line too', formatFiat(quote, DUST, 18, { hidden: true, nowMs: 0 })?.text === '≈ ••••');
  check(
    'Home native and token rows use formatBalanceDisplay',
    source('../src/wallet/useBalances.ts').includes('display: formatBalanceDisplay(load.amount, used.network.decimals),') &&
      source('../src/wallet/useTokenBalances.ts').includes('display: formatBalanceDisplay(load.amount, token.decimals),'),
  );
  // Phase 22 item 6: the sentence is the string-table template 'Balance {amount} {symbol}{fiat}{stale}'.
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home speaks the balance through spokenAmount', source('../src/screens/HomeScreen.tsx').includes("t('home.balance.spoken', { amount: spokenAmount(state.display), symbol: state.symbol,"));
}

// A test token must never be shown with a value in dollars. tokenPriceAssetId
// returns null for every test-network token, so the rule, asked of Home's parts
// as structure (screen-parts.mjs), is that every token price id Home uses comes
// from it: the tokens' entries of the list handed to usePrices, and the price
// id given to fiatFor on every TokenRow.
function homeTokenPriceSources(q) {
  const parts = screenParts(q, 'Home');
  const unwrap = (n) => {
    while (n && ts.isParenthesizedExpression(n)) n = n.expression;
    return n;
  };
  // The declaration of a name in Home's parts, when there is exactly one.
  const declared = (name) => {
    const d = declarationsIn(q, parts, name);
    return d.length === 1 ? d[0].node.initializer ?? null : null;
  };
  // An expression that can only be null or a tokenPriceAssetId result: the
  // calls of tokenPriceAssetId in it, or null when something else can come out.
  const helperCalls = (node, depth = 0) => {
    const n = unwrap(node);
    if (!n || depth > 8) return null;
    if (n.kind === ts.SyntaxKind.NullKeyword) return [];
    if (ts.isCallExpression(n)) return q.normalized(n.expression) === 'tokenPriceAssetId' ? [n] : null;
    if (ts.isConditionalExpression(n)) {
      const a = helperCalls(n.whenTrue, depth + 1);
      const b = helperCalls(n.whenFalse, depth + 1);
      return a && b ? [...a, ...b] : null;
    }
    if (ts.isIdentifier(n)) return helperCalls(declared(n.text), depth + 1);
    return null;
  };
  const problems = [];
  const listed = [];
  const rows = [];
  const lists = callSites(q, parts, 'usePrices');
  if (lists.length === 0) problems.push('no usePrices call');
  for (const c of lists) {
    let list = unwrap(c.node.arguments[0]);
    if (list && ts.isIdentifier(list)) list = unwrap(declared(list.text));
    if (!list || !ts.isArrayLiteralExpression(list)) {
      problems.push(`the price list of ${c.text} is not an array written in Home`);
      continue;
    }
    for (const el of list.elements) {
      const inner = ts.isSpreadElement(el) ? unwrap(el.expression) : null;
      const callee = inner && ts.isCallExpression(inner) ? q.normalized(inner.expression) : '';
      if (callee === 'nativePriceIds') continue;
      const fn = /\.map$/.test(callee) ? unwrap(inner.arguments[0]) : null;
      const body = fn && ts.isArrowFunction(fn) && !ts.isBlock(fn.body) ? fn.body : null;
      const calls = body ? helperCalls(body) : null;
      if (!calls || calls.length === 0) problems.push(`a price-list entry not from tokenPriceAssetId: ${q.normalized(el)}`);
      else listed.push(...calls);
    }
  }
  const tokenRows = elementsIn(q, parts, 'TokenRow');
  if (tokenRows.length === 0) problems.push('no TokenRow');
  for (const e of tokenRows) {
    const attr = e.node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(e.node.getSourceFile()) === 'fiat');
    const value = attr && attr.initializer && ts.isJsxExpression(attr.initializer) ? unwrap(attr.initializer.expression) : null;
    if (value && value.kind === ts.SyntaxKind.NullKeyword) continue;
    const priceId = value && ts.isCallExpression(value) && q.normalized(value.expression) === 'fiatFor' ? value.arguments[1] : null;
    const calls = priceId ? helperCalls(priceId) : null;
    if (!calls || calls.length === 0) problems.push(`a token row's fiat not priced through tokenPriceAssetId: ${value ? q.normalized(value) : '(none)'}`);
    else rows.push(...calls);
  }
  return { problems, listed, rows };
}
function homeTokenPricingProblems(q) {
  return homeTokenPriceSources(q).problems;
}

// ---------------------------------------------------------------------------
// Finding 4: profile-specific copy and the Swap link
// ---------------------------------------------------------------------------

console.log('test-network copy and the Swap link (finding 4):');

check('the hide-tokens note is gone (tokens are per chain since phase 13 item 1)', !('testModeTokenNote' in evmChainModule));
check('swaps offered on mainnet (kept)', EVM_MAINNET.swapsOffered === true);
check('swaps offered on Ethereum Sepolia (unchanged since phase 5)', EVM_SEPOLIA.swapsOffered === true);
check('swaps NOT offered on Base Sepolia (0x lists no Base Sepolia)', EVM_BASE_SEPOLIA.swapsOffered === false);
{
  const home = source('../src/screens/HomeScreen.tsx');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home gates the Swap link on the active profile', home.includes('isEvm && evmChain.swapsOffered'));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: Home lists the ACTIVE chain\'s tokens on every profile (no testnet gate)',
    home.includes('useTokenBalances(\n    evmAccount?.address,\n    evmChain.caip2,\n  )') &&
      !home.includes('showTokens') &&
      !home.includes('tracked tokens are mainnet assets'),
  );
  const pricing = homeTokenPricingProblems(appSource);
  check('Home prices tokens only through tokenPriceAssetId (test tokens stay unpriced): every token price id in the price list and on every token row (structure over Home\'s parts)',
    pricing.length === 0, pricing.join('; '));
  check('…mutant caught: the price list prices tokens by their asset id',
    ...mutantCaught(appSource, [{ node: (q) => homeTokenPriceSources(q).listed, to: 'formatAssetId(t.assetId)', what: "the tokens' entries of Home's price list" }],
      (t) => homeTokenPricingProblems(t).length > 0));
  check('…mutant caught: a token row priced by its asset id',
    ...mutantCaught(appSource, [{ node: (q) => homeTokenPriceSources(q).rows, to: 'formatAssetId(token.assetId)', what: "the price id of Home's token rows" }],
      (t) => homeTokenPricingProblems(t).length > 0));
}

// ---------------------------------------------------------------------------
// Finding 6: local dates
// ---------------------------------------------------------------------------

console.log('displayed dates are the local day (finding 6):');

{
  const savedTz = process.env.TZ;
  // 01:12 UTC on 4 October is still 3 October in New York (UTC−4).
  const LATE_EVENING_EASTERN = '2026-10-04T01:12:00.000Z';
  process.env.TZ = 'America/New_York';
  check('New York: a check at 21:12 local reads 2026-10-03', localDateLabel(LATE_EVENING_EASTERN) === '2026-10-03', localDateLabel(LATE_EVENING_EASTERN));
  check('New York: milliseconds work the same way', localDateLabel(Date.parse(LATE_EVENING_EASTERN)) === '2026-10-03');
  check('New York: protectionDate follows the same rule', protectionDate(Date.parse(LATE_EVENING_EASTERN)) === '2026-10-03');
  process.env.TZ = 'UTC';
  check('UTC: the same instant reads 2026-10-04', localDateLabel(LATE_EVENING_EASTERN) === '2026-10-04');
  process.env.TZ = 'Asia/Tokyo';
  check('Tokyo (UTC+9): 20:00 UTC on 3 October reads 2026-10-04', localDateLabel('2026-10-03T20:00:00.000Z') === '2026-10-04');
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
  check('missing value → "unknown date"', localDateLabel(null) === 'unknown date' && localDateLabel(undefined) === 'unknown date' && localDateLabel('') === 'unknown date');
  check('unparseable value → "unknown date"', localDateLabel('not a date') === 'unknown date' && protectionDate(Number.NaN) === 'unknown date');
  check('the format stays YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(localDateLabel('2026-01-05T12:00:00.000Z')));
  const settings = readScreen(appSource, 'Settings', 'ScrollView');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check(
    'wiring: Settings shows no UTC day slices any more',
    !settings.includes('.slice(0, 10)') && (settings.match(/localDateLabel\(/g) ?? []).length >= 6,
  );
  check('Guardians backup date uses the local day', source('../src/screens/GuardiansScreen.tsx').includes('Backed up off-device ${localDateLabel(entry.exportedAt)}.'));
}

// ---------------------------------------------------------------------------
console.log('check-home: the Multisig link only where the multisig contracts are known (custom networks)');
// ---------------------------------------------------------------------------
{
  const home = source('../src/screens/HomeScreen.tsx');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home: the Multisig link needs a test network AND multisigNetworkVerified(evmChain)',
    home.includes("evmChain.testnet && multisigNetworkVerified(evmChain)\n            ? cardLink('multisig', 'Multisig', () => navigation.navigate('Multisig'), 'Opens the multi-signature accounts')") &&
      /import \{[^}]*\bmultisigNetworkVerified\b[^}]*\} from '\.\.\/config\/evm-chain';/.test(home));
  const { multisigNetworkVerified, recordMultisigNetworkCheck, setCustomEvmProfiles, MULTISIG_UNVERIFIED_NETWORK_NOTE } = evmChainModule;
  check('the note (exact)', MULTISIG_UNVERIFIED_NETWORK_NOTE ===
    "Multi-signature accounts need the Kernel v3.3 contracts and ZeroDev's weighted signer module on this network; the wallet has not verified them here.");
  check('built-in profiles (Kernel v3.3 verified) are offered', [EVM_SEPOLIA, EVM_BASE_SEPOLIA].every((p) => multisigNetworkVerified(p)));
  // A network the user added (Holesky; Hoodi became a built-in profile in phase 18 item 1).
  const hoodi = { ...EVM_SEPOLIA, caip2: 'eip155:17000', chainIdDecimal: '17000', label: 'Holesky', kernelV33Verified: false,
    custom: { rpcUrl: 'https://rpc.holesky.example', nativeSymbol: 'ETH', explorerBase: null, blockTimeMs: null, testnetRequested: true } };
  setCustomEvmProfiles([hoodi]);
  check('a network the user added is NOT offered before a check passed', multisigNetworkVerified(hoodi) === false);
  recordMultisigNetworkCheck(hoodi.caip2, ['The weighted signer module 0x… has no code on this network.']);
  check('…nor after a failed check', multisigNetworkVerified(hoodi) === false);
  recordMultisigNetworkCheck(hoodi.caip2, []);
  check('…and IS offered after a passed check (this session)', multisigNetworkVerified(hoodi) === true);
  recordMultisigNetworkCheck(hoodi.caip2, ['problem']);
  check('a later failed check withdraws it', multisigNetworkVerified(hoodi) === false);
  recordMultisigNetworkCheck(hoodi.caip2, []);
  setCustomEvmProfiles([]);
  check('removing (or changing) the custom networks forgets a passed check', multisigNetworkVerified(hoodi) === false);
  recordMultisigNetworkCheck(EVM_SEPOLIA.caip2, ['problem']);
  check('a failed check never withdraws a built-in verified profile (the profile flag decides there)', multisigNetworkVerified(EVM_SEPOLIA) === true);
  recordMultisigNetworkCheck(EVM_SEPOLIA.caip2, []);
}

// ---------------------------------------------------------------------------
console.log('check-home: a multi-signature account as the active account (phase 18 item 3)');
// ---------------------------------------------------------------------------
// Source checks (the screen needs React): the links for a multisig are only
// Activity, Receive (the address), Multisig (its operations), Tokens, NFTs
// and Approvals (read-only); its EVM card shows the balance and the
// EntryPoint deposit; the other networks say why they are not available.
//
// The notices that tell the truth about a multisig (it needs co-signers, its
// operations live on another network, the other chains are not available) are
// asked of Home's parts as structure (screen-parts.mjs), so they hold when the
// screen is split up. The links are wiring: the route gate (WatchOnlyGate.tsx)
// refuses every signing route for a multisig whatever Home links to.
function homeMultisigSafetyProblems(q) {
  const problems = [];
  const need = (what, ok) => {
    if (!ok) problems.push(what);
  };
  const parts = screenParts(q, 'Home');
  const decl = (name) => declarationsIn(q, parts, name).map((d) => d.init);
  const under = (e, condition) => {
    const g = guardsOf(q, e.node)[0];
    return Boolean(g) && g.condition === condition && g.branch === 'then';
  };
  const boxes = elementsIn(q, parts, 'WarningBox');
  need('multisig from the active account', decl('multisig').join() === 'activeAccount?.multisig === true');
  need('the notice under the switcher', boxes.some((e) => e.childText === "{t('home.multisig.notice')}" && under(e, 'multisig')));
  need('the other-network note', boxes.some((e) => e.childText === '{multisigNetworkNote}' && under(e, 'multisigNetworkNote')) &&
    decl('multisigNetworkNote').some((init) => /^multisigInfo && multisigInfo\.chain !== evmChain\.caip2 \? multisigOtherNetworkNote\(/.test(init ?? '')));
  need('Bitcoin, Dogecoin and Solana not available', elementsIn(q, parts, 'UnavailableChains')
    .some((e) => e.text('sentence') === 'MULTISIG_NO_CHAIN' && under(e, 'multisig')));
  return problems;
}
// wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
function homeMultisigProblems(home) {
  const problems = [];
  const need = (what, ok) => {
    if (!ok) problems.push(what);
  };
  need('multisig from the active account', home.includes('const multisig = activeAccount?.multisig === true;'));
  need('noKey covers multisig', home.includes('const noKey = watchOnly || multisig;'));
  need('no Send link (chain card)', /\{noKey\s*\?\s*null\s*:\s*cardLink\('send'/.test(home));
  need('no Send link (token rows)', /\.\.\.\(noKey\s*\?\s*\{\}\s*:\s*\{ onSend:/.test(home));
  need('no Swap link', home.includes('isEvm && evmChain.swapsOffered && !noKey'));
  need('no Upgrade link', /\{isEvm && !noKey\s*\?\s*cardLink\(\s*'upgrade'/.test(home));
  need('no account tools (Sessions, Guardians, Inheritance, Apps, Staking, Passkey)', home.includes('const tools = isEvm && !noKey'));
  need('the tool checks get no owner or index', home.includes('const toolsOwner = noKey ? null') && home.includes('const toolsIndex = noKey ? null'));
  need('no delegation read', home.includes('useAccountDelegation(noKey ? undefined'));
  need('the Multisig operations link',
    home.includes("{isEvm && multisig\n            ? cardLink('multisig-operations', 'Multisig', () => navigation.navigate('Multisig'), 'Opens this multisig’s operations')"));
  need('Activity, NFTs and Approvals stay linked', /cardLink\('activity'/.test(home) && /isEvm \? cardLink\('nfts'/.test(home) && /cardLink\('approvals', 'Approvals'/.test(home));
  need('the EntryPoint deposit read with the Multisig screen\'s reader', home.includes('readMultisigFunds(httpTransport(endpoint.url), multisigAddress)'));
  need('the deposit row', home.includes("{t('aa.deposit.row')}:{' '}") && home.includes('maskAmount(formatBalanceDisplay(shownDeposit.deposit, 18), hideAmounts)'));
  need('no guardian-recovery link', /\{noKey \? null : \(\s*<>\s*\{activeAccount\?\.imported \? null : \(/.test(home));
  need('the multisig footer', home.includes('{multisigFooterText(activeAccount.name)}'));
  return problems;
}
{
  const home = source('../src/screens/HomeScreen.tsx');
  const safety = homeMultisigSafetyProblems(appSource);
  check('Home for a multisig: the notice, the other-network note and the chains that are not available', safety.length === 0, safety.join('; '));
  const problems = homeMultisigProblems(home);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home for a multisig: read-only links + Multisig, balance and deposit, no signing links', problems.length === 0, problems.join('; '));
  for (const [name, from, to] of [
    ['M-h1 Send offered from a multisig (noKey without multisig)', 'const noKey = watchOnly || multisig;', 'const noKey = watchOnly;'],
    ['M-h2 the Multisig operations link dropped', "cardLink('multisig-operations',", "cardLink('multisig-gone',"],
    ['M-h3 the deposit row dropped', "{t('aa.deposit.row')}:{' '}", ''],
  ]) {
    // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    check(`wiring: mutation anchor present (${name})`, home.includes(from));
    // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    check(`wiring: ${name}: caught`, homeMultisigProblems(home.replace(from, to)).length > 0);
  }
  // Each mutant is derived from the element the safety rule locates, so it follows the screen through a rewrite.
  const homeBox = (text) => (q) => elementsIn(q, screenParts(q, 'Home'), 'WarningBox').filter((e) => e.childText === text);
  const sentenceOf = (e) => e.node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(e.node.getSourceFile()) === 'sentence')?.initializer?.expression;
  for (const [name, edit] of [
    ['M-h4 the notice dropped', { node: (q) => homeBox("{t('home.multisig.notice')}")(q).map((e) => e.element), to: removed, what: "Home's multisig notice" }],
    ['M-h5 the other-network note shown as plain text',
      { node: (q) => homeBox('{multisigNetworkNote}')(q).map((e) => e.element), to: (text) => text.replaceAll('WarningBox', 'Text'), what: "Home's other-network note" }],
    ['M-h6 the other chains given the watch-only sentence',
      { node: (q) => elementsIn(q, screenParts(q, 'Home'), 'UnavailableChains').filter((e) => e.text('sentence') === 'MULTISIG_NO_CHAIN').map(sentenceOf), to: 'WATCH_ONLY_NO_CHAIN', what: "Home's UnavailableChains for a multisig" }],
  ]) {
    const built = mutantTree(appSource, [edit]);
    check(`mutation anchor present (${name})`, Boolean(built.tree), built.reason ?? '');
    check(`${name}: caught`, ...mutantCaught(appSource, [edit], (t) => homeMultisigSafetyProblems(t).length > 0));
  }
  const {
    multisigFooterText,
    multisigOtherNetworkNote,
  } = await import('../src/wallet/watch-only.ts');
  const { MULTISIG_NO_CHAIN } = await import('../src/wallet/account-ids.ts');
  // The notice, the Receive sentence and the switcher line live only in the string table.
  const { en } = await import('../src/i18n/en.ts');
  check('the notice (exact)', en['home.multisig.notice'] ===
    'Multi-signature account: no single key in this wallet can send from it. Its operations are signing requests that its co-signers approve on the Multisig screen. It cannot sign messages or connect to apps.');
  check('the Receive sentence (exact)', en['receive.multisig.note'] ===
    'This is the multi-signature account’s own address. Anyone can send to it, but every operation that moves anything out of it needs its co-signers’ approvals, built on the Multisig screen.');
  check('the switcher line (exact)', en['accounts.switcher.multisigLine'] === 'Multisig — operations need co-signers; Ethereum networks only');
  check('the not-available sentence (exact)', MULTISIG_NO_CHAIN ===
    'Not available for a multi-signature account. A multisig is an Ethereum smart account; it has no address on this network.');
  check('the other-network note (exact)', multisigOtherNetworkNote('Multisig 2 (2-of-3)', 'Ethereum Sepolia', 'Base Sepolia') ===
    'Multisig 2 (2-of-3) is recorded on Ethereum Sepolia, and the Multisig screen builds its operations only there. The active network here is Base Sepolia; send to this address only on Ethereum Sepolia.');
  check('the footer (exact start)', multisigFooterText('Multisig 2 (2-of-3)').startsWith(
    'Multisig 2 (2-of-3) is a multi-signature account: its operations are built on the Multisig screen and need its co-signers’ approvals.'));
}

// Phase 18 emulator finding 5: Hoodi's Home offered "Lost a recovery phrase?
// Recover an account with guardians" although Hoodi has no Kernel v3.3 stack
// (no guardian modules, no RecoveryAction). The footer link now follows the
// profile's kernelV33Verified.
console.log('check-home: the guardian-recovery footer only where Kernel v3.3 is verified');
{
  const home = source('../src/screens/HomeScreen.tsx');
  const GATE = '{!evmChain.kernelV33Verified ? null : (';
  // The footer link's block: the kernelV33Verified gate wraps the existing
  // watch-only / multisig (noKey) and imported-key gates, which stay as they
  // were, then the link text.
  const footerGated = (src) => {
    const at = src.indexOf('Lost a recovery phrase? Recover an account with guardians');
    const gate = src.lastIndexOf(GATE, at);
    return at > 0 && gate > 0 &&
      /^\{!evmChain\.kernelV33Verified \? null : \(\s*<>\s*\{noKey \? null : \(\s*<>\s*\{activeAccount\?\.imported \? null : \(\s*<Pressable/.test(src.slice(gate, at));
  };
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the footer link sits inside the kernelV33Verified gate, around the noKey and imported-key gates', footerGated(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: mutation: the footer without the kernelV33Verified gate is caught',
    !footerGated(home.replace(GATE, '{false ? null : (')));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the link text appears once (no second, ungated copy)',
    home.split('Lost a recovery phrase? Recover an account with guardians').length === 2);
  const { EVM_PROFILES } = evmChainModule;
  const shown = EVM_PROFILES.filter((p) => p.kernelV33Verified).map((p) => p.label).join(', ');
  const hidden = EVM_PROFILES.filter((p) => !p.kernelV33Verified).map((p) => p.label).join(', ');
  check('the footer shows on Ethereum, Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia and OP Sepolia; hidden on Hoodi',
    shown === 'Ethereum, Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia' && hidden === 'Hoodi', `${shown} | ${hidden}`);
}

// Phase 18 item 3 emulator finding 6: the staking token rows were titled by
// the token NAME ("Liquid staked Ether 2.0", cut off) and the badges cut the
// symbol to four characters ("stET", "wstE").
console.log('Home token rows: symbol as the title, the name below, the whole symbol in the badge:');
{
  const { tokenRowSubtitle, knownStakingTokensForChain, knownTokensForChain } = await import('../src/wallet/tokens.ts');
  const steth = knownStakingTokensForChain('eip155:11155111').find((t) => t.symbol === 'stETH');
  check('subtitle: the name and ERC-20 when the name differs from the symbol (exact)',
    tokenRowSubtitle(steth) === 'Liquid staked Ether 2.0 · ERC-20' && tokenRowSubtitle({ symbol: 'USDC', name: 'USD Coin' }) === 'USD Coin · ERC-20');
  check('subtitle: just "ERC-20" when the name is the symbol again (Sepolia USDC and EURC) or empty',
    knownTokensForChain('eip155:11155111').every((t) => tokenRowSubtitle(t) === 'ERC-20') && tokenRowSubtitle({ symbol: 'X', name: '' }) === 'ERC-20');
  const home = source('../src/screens/HomeScreen.tsx');
  const row = home.slice(home.indexOf('function TokenRow('), home.indexOf('function UnavailableChains('));
  const rowProblems = (src) => [
    /<Text style=\{\[styles\.tokenName, \{ color: theme\.text \}\]\} numberOfLines=\{1\}>\s*\{token\.symbol\}\s*<\/Text>/.test(src) || 'the title is the symbol',
    // Two lines since the 2026-10-11 re-check (finding 8: the wstETH name was cut off).
    /<Text style=\{\[styles\.tokenKind, \{ color: theme\.textMuted \}\]\} numberOfLines=\{2\}>\s*\{tokenRowSubtitle\(token\)\}/.test(src) || 'the name on the second line, up to two lines',
    /<Text style=\{\[styles\.tokenBadgeText, \{ color: theme\.textMuted \}\]\} numberOfLines=\{1\}>\s*\{token\.symbol\}\s*<\/Text>/.test(src) || 'the whole symbol in the badge',
    !src.includes('token.symbol.slice(0, 4)') || 'no four-character cut',
    !/\{token\.name\}/.test(src) || 'the name is not the title',
  ].filter((x) => x !== true);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: TokenRow: symbol title, name subtitle, the whole symbol in the badge (source)', rowProblems(row).length === 0, rowProblems(row).join('; '));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant: the old four-character badge is caught', rowProblems(row.replace(/\{token\.symbol\}(\s*<\/Text>\s*<\/View>\s*<View style=\{styles\.cardBody\})/, '{token.symbol.slice(0, 4)}$1')).length > 0);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant: the old one-line subtitle is caught',
    rowProblems(row.replace(/(styles\.tokenKind, \{ color: theme\.textMuted \}\]\} )numberOfLines=\{2\}/, '$1numberOfLines={1}')).length > 0);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant: the old name title is caught', rowProblems(row.replace(/(styles\.tokenName[^>]*>\s*)\{token\.symbol\}/, '$1{token.name}')).length > 0);
  const badge = home.slice(home.indexOf('  tokenBadge: {'), home.indexOf('  tokenBadgeText: {'));
  check('the badge is a pill from 36 to 72 px wide with side padding, 36 px high (fits "wstETH")',
    /minWidth: 36,/.test(badge) && /maxWidth: 72,/.test(badge) && /height: 36,/.test(badge) && /paddingHorizontal: 5,/.test(badge) && !/\bwidth: 36,/.test(badge.replace('minWidth', 'min')));
}

// Pass p20c (TalkBack, 2026-10-14) findings 3, 4 and 13.
console.log('Home: one spoken element per token row, the Hide amounts switch, links spoken as shown (pass p20c):');
{
  const { tokenRowSpokenLabel, spokenLinkText } = await import('../src/a11y.ts');
  const home = source('../src/screens/HomeScreen.tsx');
  const row = home.slice(home.indexOf('function TokenRow('), home.indexOf('function UnavailableChains('));
  // (3) The label: symbol, second line, balance — the same order on every row.
  check('finding 3: a token row is spoken symbol → second line → balance (exact)',
    tokenRowSpokenLabel({ symbol: 'wstETH', subtitle: 'Wrapped liquid staked Ether 2.0 · ERC-20', balance: 'Balance 0.000564 wstETH' }) ===
      'wstETH, Wrapped liquid staked Ether 2.0, ERC-20. Balance 0.000564 wstETH' &&
      tokenRowSpokenLabel({ symbol: 'USDC', subtitle: 'ERC-20', balance: 'Balance hidden' }) === 'USDC, ERC-20. Balance hidden');
  const rowOk = (src) =>
    /<View\s+style=\{\[styles\.tokenRow, [^\]]*\]\}\s+accessible\s+accessibilityLabel=\{tokenRowSpokenLabel\(\{/.test(src) &&
    src.includes('balance: balanceSpokenText(state, hidden, fiat),') &&
    src.includes("const hideChildren = { importantForAccessibility: 'no-hide-descendants' as const, accessibilityElementsHidden: true };") &&
    src.includes('<View style={[styles.tokenBadge, { borderColor: theme.border }]} {...hideChildren}>') &&
    src.includes('<View style={styles.cardBody} {...hideChildren}>') &&
    /<View \{\.\.\.hideChildren\}>\s*<BalanceCell /.test(src) &&
    src.includes("accessibilityActions: [{ name: 'activate', label: retry ? tx('Retry') : t('home.token.send', { symbol: token.symbol }) }],") &&
    src.includes("if (e.nativeEvent.actionName === 'activate') action();");
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …the row is ONE accessible element: badge, text and balance hidden from screen readers, Send (or Retry) its action (source)', rowOk(row));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the badge spoken again as its own item',
    !rowOk(row.replace('<View style={[styles.tokenBadge, { borderColor: theme.border }]} {...hideChildren}>', '<View style={[styles.tokenBadge, { borderColor: theme.border }]}>')));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …BalanceCell and the row share one balance sentence (balanceSpokenText), the ok case unchanged ("Balance 0.5 ETH, about $1,234.56")',
    home.includes('accessibilityLabel={balanceSpokenText(state, hidden, fiat)}') &&
      home.includes("return t('home.balance.spoken', { amount: spokenAmount(state.display), symbol: state.symbol, fiat: spokenFiat, stale: spokenStale });") &&
      home.includes("if (hidden) return tx('Balance hidden');"));
  // (4) Hide amounts: a switch with its state.
  const toggleOk = (src) =>
    /accessibilityRole="switch"\s+accessibilityLabel=(?:"Hide amounts"|\{tx\('Hide amounts'\)\})\s+accessibilityState=\{\{ checked: hideAmounts \}\}/.test(src) &&
    !src.includes("accessibilityLabel={hideAmounts ? 'Show amounts' : 'Hide amounts'}");
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: finding 4: the Hide amounts toggle is a switch named "Hide amounts" with checked = hideAmounts (source)', toggleOk(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the old plain button', !toggleOk(home.replace(/accessibilityRole="switch"\s+accessibilityLabel=(?:"Hide amounts"|\{tx\('Hide amounts'\)\})\s+accessibilityState=\{\{ checked: hideAmounts \}\}/, "accessibilityRole=\"button\"\n                accessibilityLabel={hideAmounts ? 'Show amounts' : 'Hide amounts'}")));
  // (13) Links: the spoken name is the visible text.
  check('finding 13: spokenLinkText drops only the decorative arrow and check mark (exact)',
    spokenLinkText('Send ↗') === 'Send' && spokenLinkText('Passkey ✓') === 'Passkey' && spokenLinkText('Upgraded ✓') === 'Upgraded' &&
      spokenLinkText('Inheritance (demonstration)') === 'Inheritance (demonstration)');
  const calls = [...home.matchAll(/cardLink\(\s*'([^']+)',\s*('[^']*'|[^,]+\?[^,]+),/g)].map((m) => [m[1], m[2]]);
  const linksOk = (src) =>
    src.includes('const cardLink = (key: string, text: string, onPress: () => void, hint?: string) => (') &&
    src.includes('accessibilityLabel={spokenLinkText(text)}') &&
    src.includes("cardLink('inheritance', 'Inheritance (demonstration)', () => navigation.navigate('Inheritance'))");
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …every Home link is spoken as its visible text: cardLink takes the text once and speaks spokenLinkText(text); Inheritance reads "Inheritance (demonstration)" (source)',
    linksOk(home) && calls.length >= 14, `${calls.length} calls`);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the old Inheritance link spoken "Inheritance"',
    !linksOk(home.replace("cardLink('inheritance', 'Inheritance (demonstration)',", "cardLink('inheritance', 'Inheritance', 'Inheritance (demonstration)',")));
  // Pass p20d finding 6: the chain card's Send hint said "Sends ETH" on a
  // test network; it names the coin as the network does ("test ETH").
  const { sendLinkHint } = await import('../src/a11y.ts');
  const { EVM_TEST_PROFILES: testProfiles } = await import('../src/config/evm-chain.ts');
  const sepoliaProfile = testProfiles.find((p) => p.caip2 === 'eip155:11155111');
  check('p20d finding 6: sendLinkHint names the coin it is given: "Sends test ETH" with Sepolia\'s displaySymbol, "Sends ETH" on mainnet (exact)',
    sendLinkHint(sepoliaProfile.displaySymbol) === 'Sends test ETH' && sendLinkHint('ETH') === 'Sends ETH' && sendLinkHint('stETH') === 'Sends stETH');
  // Since pass p24-solfix2 finding D the Solana card says "test SOL" while devnet is on (the pin moved with it).
  const hintOk = (src) =>
    src.includes('sendLinkHint(isEvm ? evmChain.displaySymbol : solanaDevnetLine ? SOLANA_DEVNET_NETWORK.symbol : item.symbol),') &&
    src.includes(": sendLinkHint(token.symbol),") && !/`Sends \$\{/.test(src);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …Home: the chain card\'s Send link takes the profile\'s displaySymbol on the EVM card; token rows their own symbol; no hint is built from a hard-coded "Sends ${…}" (source)', hintOk(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the old hint from the chain row\'s symbol',
    !hintOk(home.replace('sendLinkHint(isEvm ? evmChain.displaySymbol : solanaDevnetLine ? SOLANA_DEVNET_NETWORK.symbol : item.symbol),', '`Sends ${item.symbol}`,')));
  // Pass p24-solfix2 finding D: the devnet Solana card's Send hint said "Sends SOL" while the card reads "test SOL".
  const { SOLANA_DEVNET_NETWORK } = await import('../src/config/defaults.ts');
  const devnetHintOk = (src) =>
    src.includes('sendLinkHint(isEvm ? evmChain.displaySymbol : solanaDevnetLine ? SOLANA_DEVNET_NETWORK.symbol : item.symbol),') &&
    src.includes("const solanaDevnetLine = item.chainId === SOLANA_CHAIN_ID && solanaDevnet ? localize(SOLANA_DEVNET_CARD_LINE) : null;") &&
    SOLANA_DEVNET_NETWORK.symbol === 'test SOL' && sendLinkHint(SOLANA_DEVNET_NETWORK.symbol) === 'Sends test SOL';
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: p24-solfix2 finding D: the Solana card\'s Send hint is "Sends test SOL" while Solana devnet is on (the devnet network\'s own symbol), "Sends SOL" otherwise (source and exact)', devnetHintOk(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the card hint back to the slot\'s symbol ("Sends SOL" on devnet)',
    !devnetHintOk(home.replace('sendLinkHint(isEvm ? evmChain.displaySymbol : solanaDevnetLine ? SOLANA_DEVNET_NETWORK.symbol : item.symbol),', 'sendLinkHint(isEvm ? evmChain.displaySymbol : item.symbol),')));
  // Pass p24-unblock finding 5: the Ethereum token row and the Solana token row both read "Send USDC" (label and
  // hint "Sends USDC"), so neither a screen reader nor the pass's driver could tell the networks apart. The Solana
  // row's link now names its network; the EVM row's pinned label and hint are unchanged.
  const { solanaTokenSendLinkText, solanaTokenSendLinkHint } = await import('../src/a11y.ts');
  const solanaLink =
    "          accessibilityLabel={solanaTokenSendLinkText(token.symbol, networkLabel)}\n" +
    "          accessibilityHint={solanaTokenSendLinkHint(token.symbol, networkLabel)}\n" +
    "          onPress={onSend}\n          hitSlop={8}\n        >\n" +
    "          <Text style={[styles.manageTokens, { color: theme.accent }]}>{solanaTokenSendLinkText(token.symbol, networkLabel)} ↗</Text>";
  const evmLink = "accessibilityLabel={t('home.token.send', { symbol: token.symbol })}";
  const linkOk = (src) => src.includes(solanaLink) && !src.includes('accessibilityLabel={`Send ${token.symbol}`}') && src.includes(evmLink) && src.includes(': sendLinkHint(token.symbol),');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: p24-unblock finding 5: the Solana token row\'s Send link names its network in its text, label and hint ("Send USDC on Solana devnet ↗", "Sends USDC on Solana devnet"); the Ethereum token row keeps its pinned "Send USDC" (source and exact)',
    linkOk(home) && solanaTokenSendLinkText('USDC', 'Solana devnet') === 'Send USDC on Solana devnet' &&
      solanaTokenSendLinkHint('USDC', 'Solana devnet') === 'Sends USDC on Solana devnet' && solanaTokenSendLinkText('USDC', 'Solana') === 'Send USDC on Solana');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the old Solana label "Send ${token.symbol}" restored',
    !linkOk(home.replace('accessibilityLabel={solanaTokenSendLinkText(token.symbol, networkLabel)}', 'accessibilityLabel={`Send ${token.symbol}`}')));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the Solana hint back to sendLinkHint (no network)',
    !linkOk(home.replace('accessibilityHint={solanaTokenSendLinkHint(token.symbol, networkLabel)}', 'accessibilityHint={sendLinkHint(token.symbol)}')));
}

// ---------------------------------------------------------------------------
console.log('check-home: phase 23 item 8 — the third localisation pass (the rest of Home)');
// ---------------------------------------------------------------------------
{
  const home = source('../src/screens/HomeScreen.tsx');
  const I = await import('../src/i18n/index.ts');
  const { en } = await import('../src/i18n/en.ts');
  const { delegationLabelSuffix } = await import('../src/wallet/delegation.ts');
  const wiredOk = (src) =>
    (src.match(/t\('home\.delegation\.line', \{ name: activeAccount\.name, suffix: delegationLabelSuffix\(delegation\.status\), network: evmChain\.label \}\)/g) ?? []).length === 3 &&
    src.includes("`${tx('Warning:')} ${t('home.delegation.line',") && src.includes("tx('Tap to review.')") &&
    src.includes("accessibilityHint={tx('Opens the account upgrade screen')}") && src.includes("accessibilityHint={tx('Opens the account upgrade screen to review this')}") &&
    src.includes("accessibilityHint={tx('Opens the guardians screen')}") && src.includes("t('home.recovered.line', {") &&
    src.includes("t('home.delegation.foreign')") &&
    src.includes("? `${t('aa.deposit.row')}: ${tx('hidden')}`") && src.includes("? tx('loading')") && src.includes("? tx('loading…')") &&
    (src.match(/tx\('could not be read'\)/g) ?? []).length === 2;
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the account-upgrade, recovered-account and multisig-deposit lines go through the string table (source)', wiredOk(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the warning line built in English again', !wiredOk(home.replace("`${tx('Warning:')} ${t('home.delegation.line',", "`Warning: ${t('home.delegation.line',")));
  check('the English is the line Home showed before: "Account 1 · upgraded (Kernel v3.3) on Ethereum Sepolia"',
    I.t('home.delegation.line', { name: 'Account 1', suffix: delegationLabelSuffix({ kind: 'kernel-v3.3' }), network: 'Ethereum Sepolia' }) === 'Account 1 · upgraded (Kernel v3.3) on Ethereum Sepolia' &&
      delegationLabelSuffix({ kind: 'contract' }) === ' · holds contract code' && delegationLabelSuffix({ kind: 'plain' }) === '' &&
      en['home.recovered.line'] === '{name} · recovered account {address} on {network} (not found from your recovery phrase alone; keep its record backed up)');
  check('…and in Spanish the suffix and the line follow the language (the account and network names unchanged)', (() => {
    I.setActiveLanguage('es');
    try {
      return delegationLabelSuffix({ kind: 'kernel-v3.3' }) === ' · mejorada (Kernel v3.3)' &&
        I.t('home.delegation.line', { name: 'Account 1', suffix: delegationLabelSuffix({ kind: 'kernel-v3.3' }), network: 'Ethereum Sepolia' }) === 'Account 1 · mejorada (Kernel v3.3) en Ethereum Sepolia';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
}

// ---------------------------------------------------------------------------
console.log('check-home: phase 25 item 0c — the Solana card hides Send at a read balance of 0 lamports');
// ---------------------------------------------------------------------------
{
  const { solSendLinkShown, splSendLinkShown } = await import('../src/wallet/spl-tokens.ts');
  const okState = (amount) => ({ status: 'ok', display: '0', symbol: 'SOL', amount, decimals: 9, networkChainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' });
  check('Send hidden when the read SOL balance is exactly 0 lamports', solSendLinkShown(okState(0n)) === false);
  check('Send shown at 1 lamport and at 0.05 SOL', solSendLinkShown(okState(1n)) === true && solSendLinkShown(okState(50_000_000n)) === true);
  check('Send shown before the read (no state, loading)', solSendLinkShown(undefined) === true && solSendLinkShown({ status: 'loading' }) === true);
  check('Send shown after a failed read (the balance is not known to be 0)', solSendLinkShown({ status: 'error', message: 'fetch failed' }) === true);
  check('the token-row rule it mirrors still hides a 0 associated balance (splSendLinkShown unchanged)',
    splSendLinkShown({ status: 'ok', associated: 0n, sendRefusal: null, decimalsChanged: false }, true) === false &&
      splSendLinkShown({ status: 'ok', associated: 1n, sendRefusal: null, decimalsChanged: false }, true) === true);
  const home = source('../src/screens/HomeScreen.tsx');
  // Pass p25-emu2 finding 9 joined the Dogecoin rule to the same condition (its own section below); the Solana rule is unchanged.
  const SOL_RULE = "{(item.chainId === SOLANA_CHAIN_ID && !solSendLinkShown(balances[item.chainId])) ||\n          !dogecoinSendLinkShown(item.chainId, balances[item.chainId]) ? null : (\n            <React.Fragment key=\"send\">\n              {noKey\n                ? null\n                : cardLink('send', 'Send ↗', () =>";
  const wired = (src) => src.includes(SOL_RULE) && /import \{[^}]*\bsolSendLinkShown,[^}]*\} from '\.\.\/wallet\/spl-tokens';/.test(src);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home applies it to the Solana card only, around the unchanged noKey rule (source)', wired(home) && /\{noKey\s*\?\s*null\s*:\s*cardLink\('send'/.test(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …the Ethereum card is not given the rule (only the Solana chain id is compared)',
    (home.match(/solSendLinkShown\(/g) ?? []).length === 1 && !/item\.chainId === EVM_CHAIN_ID && !solSendLinkShown/.test(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the rule dropped (Send offered at 0 SOL again)',
    !wired(home.replace('{(item.chainId === SOLANA_CHAIN_ID && !solSendLinkShown(balances[item.chainId])) ||', '{(false) ||')));
}

// ---------------------------------------------------------------------------
console.log('check-home: pass p25-emu2 finding 9 — the Dogecoin card offers no Send without an endpoint');
// ---------------------------------------------------------------------------
{
  const { DOGECOIN_CHAIN_ID, EVM_CHAIN_ID: EVM, SOLANA_CHAIN_ID: SOL, dogecoinNoEndpointLine, dogecoinSendLinkShown } = await import('../src/wallet/send.ts');
  const { DEFAULT_NETWORKS } = await import('../src/config/defaults.ts');
  const unavailable = { status: 'unavailable', note: 'No public keyless Dogecoin API is known.' };
  const doge = DEFAULT_NETWORKS.find((n) => n.chainId === DOGECOIN_CHAIN_ID);
  check('Dogecoin ships with no default endpoint (config/defaults.ts), so the card starts at "no endpoint"', doge !== undefined && doge.defaultUrl === null && doge.defaultUrls.length === 0);
  check('Send hidden on the Dogecoin card while its balance is "unavailable" (no endpoint configured)', dogecoinSendLinkShown(DOGECOIN_CHAIN_ID, unavailable) === false);
  check('Send shown on the Dogecoin card before the read, while loading, after a read error and with a balance',
    dogecoinSendLinkShown(DOGECOIN_CHAIN_ID, undefined) && dogecoinSendLinkShown(DOGECOIN_CHAIN_ID, { status: 'loading' }) &&
      dogecoinSendLinkShown(DOGECOIN_CHAIN_ID, { status: 'error', message: 'HTTP 500' }) &&
      dogecoinSendLinkShown(DOGECOIN_CHAIN_ID, { status: 'ok', display: '1', symbol: 'DOGE', amount: 100000000n, decimals: 8, networkChainId: DOGECOIN_CHAIN_ID }));
  check('…no other card is given the rule (Ethereum, Bitcoin and Solana keep Send at "unavailable")',
    [EVM, SOL, 'bip122:000000000019d6689c085ae165831e93'].every((id) => dogecoinSendLinkShown(id, unavailable) === true));
  check('the line in its place', dogecoinNoEndpointLine() === 'Sending DOGE needs a Dogecoin Blockbook endpoint: add one under Settings → Network endpoints.');
  const { t: tr, setActiveLanguage: setLang } = await import('../src/i18n/index.ts');
  setLang('es');
  const es = dogecoinNoEndpointLine();
  setLang('en');
  check('…in Spanish through the string table', es === 'Para enviar DOGE hace falta un punto de conexión Blockbook de Dogecoin: añade uno en Ajustes → Puntos de conexión de red.' && tr('home.dogecoin.noEndpoint') === dogecoinNoEndpointLine());
  const home = source('../src/screens/HomeScreen.tsx');
  const dogeWired = (src) =>
    src.includes('!dogecoinSendLinkShown(item.chainId, balances[item.chainId]) ? null : (\n            <React.Fragment key="send">') &&
    src.includes('{!noKey && !dogecoinSendLinkShown(item.chainId, balances[item.chainId]) ? (\n          <Text style={[styles.address, { color: theme.textMuted }]}>{dogecoinNoEndpointLine()}</Text>') &&
    /import \{[^}]*\bdogecoinNoEndpointLine, dogecoinSendLinkShown\b[^}]*\} from '\.\.\/wallet\/send';/.test(src);
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home hides the Dogecoin Send link and shows the line instead (only where a key exists to send with; source)', dogeWired(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …the balance cell\'s "no endpoint" wording is unchanged', home.includes("<Text style={[styles.balanceSymbol, { color: theme.textMuted }]}><T>no endpoint</T></Text>"));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the Send link no longer hidden', !dogeWired(home.replace('          !dogecoinSendLinkShown(item.chainId, balances[item.chainId]) ? null : (', '          false ? null : (')));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the line not drawn', !dogeWired(home.replace('{dogecoinNoEndpointLine()}', '{null}')));
}

// Phase 25 polish (the risk-overview follow-up): a "Risk overview" link in
// Home's Portfolio / Price alerts / Inbox row, built like its neighbours
// (cardLink: spokenLinkText for the label, localize for the hint), for every
// account kind the Insights route admits.
console.log('check-home: the Risk overview link');
{
  const home = source('../src/screens/HomeScreen.tsx');
  const { t, setActiveLanguage, activeLanguage } = await import('../src/i18n/index.ts');
  const { spokenLinkText } = await import('../src/a11y.ts');
  const { WATCH_ONLY_ALLOWED_ROUTES, MULTISIG_ALLOWED_ROUTES, watchOnlyRouteRefusal, multisigRouteRefusal } = await import('../src/wallet/watch-only.ts');
  const LINK = "{cardLink('insights', 'Risk overview', () => navigation.navigate('Insights'), 'Lists what the wallet already knows about where your value sits and what could put it at risk; makes no network request')}";
  const INBOX = "{cardLink('inbox', inboxLinkText(inboxUnread), () => navigation.navigate('Inbox'),";
  const inRow = (src) => {
    const rowStart = src.indexOf("{cardLink('portfolio', 'Portfolio'");
    const rowEnd = src.indexOf('</View>', rowStart);
    const linkAt = src.indexOf(LINK);
    return rowStart > 0 && linkAt > src.indexOf(INBOX) && linkAt < rowEnd &&
      !/(watchOnly|multisig|noKey|imported)\s*\?[^}]*Risk overview/.test(src.slice(rowStart, rowEnd)) &&
      (src.match(/navigation\.navigate\('Insights'\)/g) ?? []).length === 1;
  };
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home: the Risk overview link is in the Portfolio / Price alerts / Inbox row, after Inbox, unconditional, the only way into Insights (source)', inRow(home));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the link removed', !inRow(home.replace(LINK, '')));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the link put behind a watch-only condition',
    !inRow(home.replace(LINK, `{watchOnly ? null : ${LINK.slice(1, -1)}}`)));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the link opening Portfolio instead',
    !inRow(home.replace(LINK, LINK.replace("navigate('Insights')", "navigate('Portfolio')"))));
  check('the link text and hint are the i18n entries Portfolio and Settings use (insights.open, insights.open.hint)',
    t('insights.open') === 'Risk overview' &&
      t('insights.open.hint') === 'Lists what the wallet already knows about where your value sits and what could put it at risk; makes no network request');
  check('spoken label "Risk overview" in English', spokenLinkText('Risk overview') === 'Risk overview');
  const before = activeLanguage();
  setActiveLanguage('es');
  const esLabel = spokenLinkText('Risk overview');
  const esText = t('insights.open');
  setActiveLanguage(before);
  check('…and in Spanish the link speaks the Spanish entry (localize finds the English text)',
    esLabel === esText && esLabel !== 'Risk overview', esLabel);
  check('the Insights route is on both read-only allow lists (watch-only and multisig accounts can open it)',
    WATCH_ONLY_ALLOWED_ROUTES.includes('Insights') && MULTISIG_ALLOWED_ROUTES.includes('Insights') &&
      watchOnlyRouteRefusal('Insights') === null && multisigRouteRefusal('Insights') === null);
}

// Phase 28 item 2 (Bitcoin signet): with the switch off Home's Bitcoin card is exactly as before (its symbol, its
// badge, its Send hint); on signet the row's own "test BTC" feeds the unchanged hint, the badge keeps "BTC", the card
// says which network it shows, and the reload key and price ids follow the switch.
{
  const SIG = await import('../src/wallet/bitcoin-signet.ts');
  const PRICES = await import('../src/wallet/prices.ts');
  const homeSrc = readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('phase 28: Home\'s Send hint line is unchanged (the signet row carries "test BTC" itself), the badge strips only "test "',
    homeSrc.includes('sendLinkHint(isEvm ? evmChain.displaySymbol : solanaDevnetLine ? SOLANA_DEVNET_NETWORK.symbol : item.symbol),') &&
      SIG.badgeSymbol('test BTC') === 'BTC' && SIG.badgeSymbol('BTC') === 'BTC' && SIG.badgeSymbol('ETH') === 'ETH');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('phase 28: the Bitcoin card names signet on its own line only with the switch on, and the reload key follows the switch',
    homeSrc.includes("const btcSignetLine = bitcoinSignetNetworkFor(item.chainId, bitcoinSignet) ? bitcoinSignetText.cardLine() : null;") &&
      homeSrc.includes("${bitcoinSignet ? '|bitcoin-signet' : ''}") &&
      SIG.bitcoinSignetNetworkFor('bip122:000000000019d6689c085ae165831e93', true)?.label === 'Bitcoin signet' &&
      SIG.bitcoinSignetNetworkFor('bip122:000000000019d6689c085ae165831e93', false) === null);
  check('phase 28: Home\'s native price ids — switch off identical to before, switch on no Bitcoin price',
    JSON.stringify(PRICES.nativePriceIds(false, false, false)) === JSON.stringify(PRICES.nativePriceIds(false, false)) &&
      PRICES.nativePriceIds(false, false, true)[1] === null);
}

console.log(`\ncheck-home: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

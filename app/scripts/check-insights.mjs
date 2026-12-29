// Phase 25 item 2, feature 99: portfolio insights and the risk overview
// (src/wallet/insights.ts, src/screens/InsightsScreen.tsx).
//
// OFFLINE. Drives the exact module the screen runs under Node's type
// stripping, with fakes for every source: a Portfolio reading built by the
// real portfolio.ts from hand-made balances and quotes, Approvals-screen
// items in the shapes approvals.ts produces, stored pending records, a
// storageProtection() result, spending scopes, a price-alert book and the
// endpoint peek. Covers every line's computation, the honesty rules (a
// failed read is "could not be read", never a figure; test assets never in a
// share; Hide amounts masks every amount, value and share; the masks and the
// addresses spoken in words), the memory-only snapshots (keyed by profile,
// accounts, network and owner), config/networks.ts peekEndpointHealth (no
// probe, overrides named), the source pins (the route, the Portfolio button,
// the Settings row, the Approvals and Portfolio hand-overs, one HomeScreen
// link (added by the phase 25 polish, pinned in check-home), no request of
// the module's or the screen's own), and ends with
// mutants written from scratch copies of insights.ts (never git checkout).
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-insights.mjs

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as I from '../src/wallet/insights.ts';
import * as P from '../src/wallet/portfolio.ts';
import { USDC_MAINNET } from '../src/wallet/erc20.ts';
import { KNOWN_TEST_NETWORK_TOKENS } from '../src/wallet/tokens.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { STORE_KEYS } from '../src/wallet/store-keys.ts';
import { peekEndpointHealth, getEndpoint } from '../src/config/networks.ts';
import { DEFAULT_NETWORKS } from '../src/config/defaults.ts';
import { MULTISIG_ALLOWED_ROUTES, WATCH_ONLY_ALLOWED_ROUTES, multisigRouteRefusal, watchOnlyRouteRefusal } from '../src/wallet/watch-only.ts';
import { appSource } from './source-query.mjs';
import { readScreen } from './screen-parts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
}

const MASK = '••••';
const A = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const SPENDER = '0x1111111254EEB25477B68fb85Ed929f73A960582';
const OPERATOR = '0x00000000000000ADc04C56Bf30aC9d3c0aAF14dC';
const NOW = 1_800_000_000_000;
const ETH_ID = 'eip155:1/slip44:60';
const USDC_ID = `eip155:1/erc20:${USDC_MAINNET.assetId.reference}`;
const BTC_SLOT = 'bip122:000000000019d6689c085ae165831e93';
const BTC_ID = `${BTC_SLOT}/slip44:0`;
const SEPOLIA = 'eip155:11155111';
const MAX = 2n ** 256n - 1n;

// ---------------------------------------------------------------------------
// A Portfolio reading, built by the real portfolio.ts (the screen's own path)
// ---------------------------------------------------------------------------
const slots = [
  { slot: 'eip155:1', networkChainId: 'eip155:1', label: 'Ethereum', symbol: 'ETH', decimals: 18, testnet: false, evm: true },
  { slot: BTC_SLOT, networkChainId: BTC_SLOT, label: 'Bitcoin', symbol: 'BTC', decimals: 8, testnet: false, evm: false },
];
const accountInputs = [
  { key: 'phrase:0', name: 'Account 1', kind: 'phrase', hidden: false, evmAddress: A(1), otherAddresses: { [BTC_SLOT]: 'bc1qa' }, smartAccount: null },
  { key: 'watch:3221225472', name: 'Watched 1', kind: 'watch', hidden: false, evmAddress: A(9), otherAddresses: null, smartAccount: null },
];
const plan = P.planPortfolio({ accounts: accountInputs, slots, tokens: [USDC_MAINNET] });
const ok = (amount, decimals, networkChainId) => ({ status: 'ok', amount, decimals, networkChainId });
const resultsFor = (overrides = {}) => {
  const r = new Map();
  for (const t of plan.tasks) {
    const k = `${t.holder.label}|${t.asset.symbol}`;
    const preset = {
      'Account 1|ETH': ok(1_000_000_000_000_000_000n, 18, 'eip155:1'), // 1 ETH at $3,000 = $3,000
      'Account 1|USDC': ok(1_000_000_000n, 6, 'eip155:1'), // 1,000 USDC at $1 = $1,000
      'Account 1|BTC': ok(1_000_000n, 8, BTC_SLOT), // 0.01 BTC at $100,000 = $1,000
      'Watched 1|ETH': ok(100_000_000_000_000_000_000n, 18, 'eip155:1'), // 100 ETH, never counted
      'Watched 1|USDC': ok(0n, 6, 'eip155:1'),
    };
    r.set(t.key, overrides[k] ?? preset[k]);
  }
  return r;
};
const quotes = new Map([
  [ETH_ID, { assetId: ETH_ID, currency: 'usd', price: '3000', provider: 'coingecko', updatedAtMs: NOW, fetchedAtMs: NOW }],
  [USDC_ID, { assetId: USDC_ID, currency: 'usd', price: '1', provider: 'coingecko', updatedAtMs: NOW, fetchedAtMs: NOW }],
  [BTC_ID, { assetId: BTC_ID, currency: 'usd', price: '100000', provider: 'coingecko', updatedAtMs: NOW, fetchedAtMs: NOW }],
]);
const summary = P.computePortfolio({ plan, results: resultsFor(), quotes });
const snapshot = (over = {}) => ({ profile: 'primary', key: 'K', summary, notRead: 0, showFiat: true, at: NOW - 3 * 60_000, ...over });

const ctx = (over = {}) => ({
  hidden: false,
  nowMs: NOW,
  profile: 'primary',
  portfolioKey: 'K',
  evm: { caip2: 'eip155:1', label: 'Ethereum', testnet: false },
  solanaDevnet: false,
  account: { name: 'Account 1', evmAddress: A(1) },
  counts: { watched: 1, imported: 1, multisig: 0, hidden: 2 },
  appLock: { on: false, kind: 'pin' },
  autoLockMs: 60_000,
  ...over,
});
const texts = (section) => section.lines.map((l) => l.text);

// ===========================================================================
console.log('check-insights: concentration (shares of the counted net worth)');
// ===========================================================================
{
  const sec = I.concentrationSection(snapshot(), ctx());
  const t = texts(sec);
  check('net worth is $5,000 from the real portfolio.ts, the watched 100 ETH not counted', P.formatMoney(summary.netWorth, { hidden: false }) === '$5,000.00', P.formatMoney(summary.netWorth, { hidden: false }));
  check('by asset, largest first: ETH 60.0%, USDC 20.0%, BTC 20.0% (exact fractions, a tenth of a percent for display)',
    t.includes('ETH on Ethereum: 60.0% of the counted net worth ($3,000.00)') &&
      t.includes('USDC on Ethereum: 20.0% of the counted net worth ($1,000.00)') &&
      t.includes('BTC on Bitcoin: 20.0% of the counted net worth ($1,000.00)') &&
      t.indexOf('ETH on Ethereum: 60.0% of the counted net worth ($3,000.00)') < t.indexOf('USDC on Ethereum: 20.0% of the counted net worth ($1,000.00)'), t);
  check('by network: Ethereum 80.0%, Bitcoin 20.0%',
    t.includes('Ethereum: 80.0% of the counted net worth ($4,000.00)') && t.includes('Bitcoin: 20.0% of the counted net worth ($1,000.00)'), t);
  check('the rounding sentence and the watched sentence are stated', t.includes(en['insights.concentration.rounding']) && t.includes(en['insights.concentration.watched']));
  check('the source names the Portfolio screen and its age', sec.source === 'Source: the Portfolio screen, read 3 min ago.' && sec.link === 'Portfolio', sec.source);
  check('no watched figure appears anywhere (100 ETH = $300,000)', !t.some((x) => x.includes('300,000')));

  const hid = I.concentrationSection(snapshot(), ctx({ hidden: true }));
  check('Hide amounts: every share and every value is the mask', hid.lines.filter((l) => l.id.startsWith('asset:') || l.id.startsWith('network:')).every((l) => l.text === `${l.text.split(':')[0]}: ${MASK} of the counted net worth (${MASK})`) && !texts(hid).some((x) => /\d+\.\d%|\$\d/.test(x)), texts(hid));
  check('…and the screen reader hears "(amount hidden)", never the bullets', hid.lines.every((l) => !l.spoken.includes(MASK)) && hid.lines.some((l) => l.spoken.includes('(amount hidden) of the counted net worth ((amount hidden))')));

  check('no reading in this session: a statement naming the Portfolio screen, no figure',
    JSON.stringify(texts(I.concentrationSection(null, ctx()))) === JSON.stringify([en['insights.concentration.none']]) && I.concentrationSection(null, ctx()).source === 'Source: the Portfolio screen.');
  check('Show fiat values off at the reading: no share is worked out', JSON.stringify(texts(I.concentrationSection(snapshot({ showFiat: false }), ctx()))) === JSON.stringify([en['insights.concentration.fiatOff']]));

  // A failed read: the share is of what was counted, and the line says so (never a figure for the failed balance).
  const failedSummary = P.computePortfolio({ plan, results: resultsFor({ 'Account 1|BTC': { status: 'error', message: 'fetch failed' } }), quotes });
  const f = texts(I.concentrationSection(snapshot({ summary: failedSummary, notRead: 2 }), ctx()));
  check('a failed read: "did not count every balance … (3)" first, BTC absent, ETH 75.0% of what was counted',
    f[0] === 'The Portfolio screen did not count every balance (balances not read or that could not be read: 3), so these are shares of what was counted.' &&
      !f.some((x) => x.startsWith('BTC')) && f.includes('ETH on Ethereum: 75.0% of the counted net worth ($3,000.00)'), f);

  // Test assets are never in a share; a test-network-only portfolio has nothing priced.
  const tplan = P.planPortfolio({
    accounts: accountInputs.slice(0, 1),
    slots: [{ slot: 'eip155:1', networkChainId: SEPOLIA, label: 'Ethereum Sepolia', symbol: 'test ETH', decimals: 18, testnet: true, evm: true }],
    tokens: [KNOWN_TEST_NETWORK_TOKENS[SEPOLIA][0]],
  });
  const tres = new Map(tplan.tasks.map((t) => [t.key, ok(5n * 10n ** 18n, t.asset.decimals, t.asset.networkChainId)]));
  const tsum = P.computePortfolio({ plan: tplan, results: tres, quotes });
  const tt = texts(I.concentrationSection(snapshot({ summary: tsum }), ctx()));
  check('a test-network portfolio: nothing priced, the test assets named "test, no value", no share and no dollar figure',
    tt.includes(en['insights.concentration.nothingPriced']) && tt.includes('Not in the shares, test-network assets (test, no value): test ETH and USDC.') && !tt.some((x) => /%|\$/.test(x)), tt);
  // An unpriced main-network asset is named, not valued.
  const npSummary = P.computePortfolio({ plan, results: resultsFor(), quotes: new Map([[ETH_ID, quotes.get(ETH_ID)], [USDC_ID, quotes.get(USDC_ID)]]) });
  const np = texts(I.concentrationSection(snapshot({ summary: npSummary }), ctx()));
  check('an unpriced asset (BTC with no quote): named, not in the shares; ETH 75.0%',
    np.includes('Not in the shares, assets CoinGecko has no price for: BTC.') && np.includes('ETH on Ethereum: 75.0% of the counted net worth ($3,000.00)'), np);

  check('shareText: a third reads 33.3%, two thirds 66.7% (half up), a tiny share "less than 0.1%", a zero whole no share',
    I.shareText({ n: 1n, d: 3n }, { n: 1n, d: 1n }, false) === '33.3%' && I.shareText({ n: 2n, d: 3n }, { n: 1n, d: 1n }, false) === '66.7%' &&
      I.shareText({ n: 1n, d: 100_000n }, { n: 1n, d: 1n }, false) === 'less than 0.1%' && I.shareText({ n: 1n, d: 1n }, { n: 0n, d: 1n }, false) === null &&
      I.shareText({ n: 1n, d: 1n }, { n: 1n, d: 1n }, false) === '100.0%' && I.shareText({ n: 1n, d: 2000n }, { n: 1n, d: 1n }, false) === '0.1%');
}

// ===========================================================================
console.log('check-insights: token approvals (unlimited ones first)');
// ===========================================================================
const scan = {
  chainCaip2: 'eip155:1', owner: A(1), headBlock: 20_000_000n, scannedFromBlock: 19_928_000n,
  tokens: [], collections: [], erc20: [], operators: [], logsScanned: 3, skippedLogs: 0, refused: null, exhausted: false,
};
const erc20 = (symbol, decimals, live, spender = SPENDER) => ({
  kind: 'erc20', key: `${symbol}|${spender}`.toLowerCase(), chainCaip2: 'eip155:1', owner: A(1), contract: A(77), loggedBlock: 1n, loggedTxHash: '0x00',
  symbol, decimals, spender, loggedValue: 5n, live,
});
const items = [
  erc20('AAA', 6, { status: 'ok', value: 12_500_000n }),
  erc20('DAI', 18, { status: 'ok', value: 0n }), // revoked: not active
  erc20('ZZZ', 6, { status: 'ok', value: MAX }),
  erc20('USDC', 6, { status: 'error', message: 'timeout' }), // unconfirmed
  { kind: 'operator', key: 'nft|op', chainCaip2: 'eip155:1', owner: A(1), contract: A(78), loggedBlock: 2n, loggedTxHash: '0x01', title: 'Shibas', operator: OPERATOR, loggedApproved: true, live: { status: 'ok', value: true } },
];
const approvalsSnap = { profile: 'primary', chainCaip2: 'eip155:1', owner: A(1), scan, items, at: NOW - 30_000 };
{
  const sec = I.approvalsSection(approvalsSnap, ctx());
  const t = texts(sec);
  const lines = sec.lines.filter((l) => l.id.startsWith('item:')).map((l) => l.text);
  check('counts: 3 active, of which 1 unlimited (the revoked and the unreadable one are not active)', t[0] === 'Active approvals: 3, of which unlimited: 1.', t[0]);
  check('the unlimited approval is listed first, then the others in the Approvals screen\'s order',
    lines[0] === `ZZZ: Unlimited ZZZ, approved to ${SPENDER}` && lines[1] === `AAA: 12.5 AAA, approved to ${SPENDER}` && lines[2] === `Shibas: Can transfer ALL your items in this collection, approved to ${OPERATOR}` && lines.length === 3, lines);
  check('an approval whose state could not be read is counted as such, never as a figure', t.includes('Approvals whose current state could not be read (not counted as active): 1.') && !t.some((x) => x.startsWith('USDC:')));
  check('the searched range is stated (the Approvals screen\'s own sentence)', t.some((x) => x.startsWith('Searched approval events in blocks 19928000–20000000')));
  check('the source names the search, the account, the network and its age', sec.source === 'Source: the Approvals screen’s search for Account 1 on Ethereum, read less than a minute ago.', sec.source);
  check('spoken: addresses shortened (0x1111…0582), never the full 42 characters', sec.lines.find((l) => l.id.startsWith('item:')).spoken === 'ZZZ: Unlimited ZZZ, approved to 0x1111…0582');
  const hid = I.approvalsSection(approvalsSnap, ctx({ hidden: true }));
  const h = hid.lines.filter((l) => l.id.startsWith('item:'));
  check('Hide amounts: a finite allowance is masked, "Unlimited" stays (a risk marker, as on the Approvals screen)',
    h[1].text === `AAA: ${MASK} AAA, approved to ${SPENDER}` && h[0].text.startsWith('ZZZ: Unlimited ZZZ') && h[1].spoken === 'AAA: (amount hidden) AAA, approved to 0x1111…0582');
  check('no search in this session: a statement naming Approvals, no figure', JSON.stringify(texts(I.approvalsSection(null, ctx()))) === JSON.stringify([en['insights.approvals.none'].replace('{account}', 'Account 1').replace('{network}', 'Ethereum')]));
  check('no account with an Ethereum address: said so', texts(I.approvalsSection(null, ctx({ account: null })))[0] === en['insights.approvals.noAccount']);
  const none = texts(I.approvalsSection({ ...approvalsSnap, items: [items[1]] }, ctx()));
  check('only a revoked approval: 0 active and "No active approval was found in the blocks … searched"', none[0] === 'Active approvals: 0, of which unlimited: 0.' && none.includes(en['insights.approvals.noneActive']));
  const refused = texts(I.approvalsSection({ ...approvalsSnap, scan: { ...scan, refused: { fromBlock: 1n, toBlock: 2n, message: 'archive' } } }, ctx()));
  check('a refused older search keeps the Approvals screen\'s "NOT shown" sentence', refused.some((x) => x.includes('Approvals granted before the searched range are NOT shown')));
}

// ===========================================================================
console.log('check-insights: the session snapshots (memory only, keyed)');
// ===========================================================================
{
  I.forgetInsightSnapshots();
  const key = I.portfolioSnapshotKey([{ index: 0, evmAddress: A(1).toUpperCase().replace('0X', '0x'), hidden: false }], 'eip155:1');
  check('the key is the network, every account index, address (lower case) and hidden flag', key === `eip155:1|0:${A(1)}:0`, key);
  I.recordPortfolioSnapshot(snapshot({ key }));
  check('the reading is found for the same profile and key', I.latestPortfolioSnapshot('primary', key) !== null);
  check('…never for another profile (the duress wallet\'s profile w2 sees nothing)', I.latestPortfolioSnapshot('w2', key) === null);
  check('…never for other accounts or another network', I.latestPortfolioSnapshot('primary', I.portfolioSnapshotKey([{ index: 0, evmAddress: A(1), hidden: true }], 'eip155:1')) === null &&
    I.latestPortfolioSnapshot('primary', I.portfolioSnapshotKey([{ index: 0, evmAddress: A(1), hidden: false }], SEPOLIA)) === null);
  I.recordApprovalsSnapshot(approvalsSnap);
  check('the approvals search is found by profile, network and owner (any case)', I.latestApprovalsSnapshot('primary', 'eip155:1', A(1).toUpperCase().replace('0X', '0x')) === approvalsSnap);
  check('…never for another profile, network or owner', I.latestApprovalsSnapshot('w2', 'eip155:1', A(1)) === null && I.latestApprovalsSnapshot('primary', SEPOLIA, A(1)) === null && I.latestApprovalsSnapshot('primary', 'eip155:1', A(2)) === null);
  for (let i = 0; i < 12; i += 1) I.recordApprovalsSnapshot({ ...approvalsSnap, owner: A(100 + i) });
  check(`at most ${I.MAX_APPROVAL_SNAPSHOTS} searches are remembered, the oldest dropped first`, I.latestApprovalsSnapshot('primary', 'eip155:1', A(1)) === null && I.latestApprovalsSnapshot('primary', 'eip155:1', A(111)) !== null && I.latestApprovalsSnapshot('primary', 'eip155:1', A(103)) === null && I.latestApprovalsSnapshot('primary', 'eip155:1', A(104)) !== null);
  I.forgetInsightSnapshots();
  check('forgetInsightSnapshots clears both', I.latestPortfolioSnapshot('primary', key) === null && I.latestApprovalsSnapshot('primary', 'eip155:1', A(111)) === null);
}

// ===========================================================================
console.log('check-insights: the phrase, the lock and auto-lock');
// ===========================================================================
const protection = (over = {}) => ({
  phrase: 'standard', reason: 'not-attempted', detail: null, biometricsAvailable: true, protectedSince: null, standardCopyPresent: false,
  sessionKeys: 'standard', policy: 'opt-in', canProtectNow: true, importedKeys: { total: 0, standard: 0, protected: 0, unreadable: 0, damaged: false }, ...over,
});
{
  const { describeProtectionStatus } = await import('../src/wallet/phrase-protection-copy.ts');
  const reads = { protection: { status: 'ok', value: protection() } };
  const k = texts(I.keysSection(reads, ctx()));
  check('the phrase line is the sentence Settings shows (describeProtectionStatus)', k[0] === describeProtectionStatus(protection()).text);
  const imp = protection({ importedKeys: { total: 1, standard: 1, protected: 0, unreadable: 0, damaged: false } });
  const ki = texts(I.keysSection({ protection: { status: 'ok', value: imp } }, ctx()));
  check('an imported key: its storage line follows (Settings\' own note, incl. "does not back up")', ki[1] === describeProtectionStatus(imp).importedNote && /does not back up/i.test(ki[1]), ki);
  check('a failed read: "could not be read", nothing about the phrase\'s state', JSON.stringify(texts(I.keysSection({ protection: { status: 'error', message: 'x' } }, ctx())).slice(0, 1)) === JSON.stringify([en['insights.protection.error']]));
  check('no app lock: "no app PIN or passphrase is on" (the device\'s own prompt)', k.includes(en['insights.lock.off']));
  check('an app PIN / passphrase / not read yet', texts(I.keysSection(reads, ctx({ appLock: { on: true, kind: 'pin' } }))).includes(en['insights.lock.pin']) &&
    texts(I.keysSection(reads, ctx({ appLock: { on: true, kind: 'phr' } }))).includes(en['insights.lock.passphrase']) &&
    texts(I.keysSection(reads, ctx({ appLock: { on: null, kind: 'pin' } }))).includes(en['insights.lock.unknown']));
  check('auto-lock on at 5 min / off', texts(I.keysSection(reads, ctx({ autoLockMs: 300_000 }))).includes('Auto-lock is on: after 5 min in the background, and every time the wallet starts afresh.') &&
    texts(I.keysSection(reads, ctx({ autoLockMs: null }))).includes(en['insights.autoLock.off']));
  check('no duress PIN is ever mentioned (a line about it would give the second wallet away)', !Object.entries(en).some(([id, v]) => id.startsWith('insights.') && /duress|second wallet|decoy/i.test(v)));
}

// ===========================================================================
console.log('check-insights: transactions waiting (the stored pending list)');
// ===========================================================================
const tx = (hash, nonce, sentAt, action = 'send', from = A(1), chain = 'eip155:1') => ({
  kind: 'tx', chain, hash, nonce, from, to: A(2), value: '1', data: '0x', maxFeePerGas: '1', maxPriorityFeePerGas: '1', gasLimit: '21000', sentAt, action, replaces: null,
});
// Pass p25-emu2 finding 8: the section counted every stored regular-account
// and smart-account record of every network and account as "waiting", with
// no network or account named. It now counts exactly what each network's and
// account's Activity cards list (the cards' own selectors), splits by age
// with the cards' own ten-minute rules, and names network and account.
const MIN = 60_000;
const SEPOLIA_ID = 'eip155:11155111';
const BASE_SEPOLIA_ID = 'eip155:84532';
const OP_SEPOLIA_ID = 'eip155:11155420';
const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const SOL_A1 = 'EK5jKrBRwvQXXsSERGN6jEoYaofE2PNiZWQoaCLtrYPv';
const ACC2 = '0xAbCdEf0000000000000000000000000000000007'; // labelled in mixed case, stored lower case
const h = (c) => `0x${c.repeat(64)}`;
const op = (hash, owner, sentAt, chain = SEPOLIA_ID) => ({ kind: 'userop', chain, userOpHash: hash, sender: A(3), owner, sentAt, resend: null });
const sol = (signature, sentAt) => ({
  kind: 'solana', chain: DEVNET, signature, sender: SOL_A1, mint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', amount: '1000000', decimals: 6, symbol: 'USDC', recipient: '9WMgKdmRJBZy8WQ6Q9T6VjJN4wyT9jQenDvfvLFe471n', sentAt,
});
const marker = { kind: 'marker', chain: SEPOLIA_ID, from: A(1), nonce: '4', outcome: 'replaced', minedHash: h('e'), original: h('f'), markedAt: NOW - 30 * MIN };
const resolved = { kind: 'resolved', chain: SEPOLIA_ID, from: A(1), nonce: '3', outcome: 'cancelled', minedHash: h('9'), block: '1', success: true, original: h('8'), hashes: [h('8'), h('9')], resolvedAt: NOW - 30 * MIN };
const pendingRecords = [
  tx(h('a'), '5', NOW - 20 * MIN, 'send', A(1), SEPOLIA_ID), // an old original …
  tx(h('b'), '5', NOW - 1 * MIN, 'speed-up', A(1), SEPOLIA_ID), // … sped up a minute ago: one nonce, one card, waiting
  tx(h('c'), '9', NOW - 30 * MIN, 'send', A(1), BASE_SEPOLIA_ID), // another network, older than 10 minutes
  op(h('d'), ACC2.toLowerCase(), NOW - 2 * MIN), // another account's smart-account operation, waiting
  op(h('1'), A(1), NOW - 11 * MIN), // older than 10 minutes
  op(h('2'), A(1), NOW - 10 * MIN), // exactly 10 minutes: the card offers "Send again" from here (>=)
  marker,
  resolved,
  sol('5sig1', NOW - 1 * MIN),
  sol('5sig2', NOW - 10 * MIN), // exactly 10 minutes: the card does not call it dropped yet (>)
  sol('5sig3', NOW - 11 * MIN),
  tx(h('7'), '2', NOW - 40 * MIN, 'send', A(8), OP_SEPOLIA_ID), // a removed account's transaction
];
const pendingCtx = (over = {}) =>
  ctx({ pendingAccounts: [{ address: A(1), name: 'Account 1' }, { address: ACC2, name: 'Account 2' }, { address: SOL_A1, name: 'Account 1' }], ...over });
const pendingTexts = (records, over) => texts(I.pendingSection({ pending: { status: 'ok', value: { records, readOnly: false } } }, pendingCtx(over)));
const WANT_PENDING = [
  'Pending on this phone, every account and network: waiting (sent less than 10 minutes ago): 4; sent more than 10 minutes ago and not seen included since: 5.',
  'Ethereum Sepolia, Account 1: regular-account transactions waiting: 1; smart-account operations sent more than 10 minutes ago: 2.',
  'Ethereum Sepolia, Account 2: smart-account operations waiting: 1.',
  'OP Sepolia, 0x0000…0008 (not an account in this wallet now): regular-account transactions sent more than 10 minutes ago: 1.',
  'Base Sepolia, Account 1: regular-account transactions sent more than 10 minutes ago: 1.',
  'Solana devnet, Account 1: Solana token sends waiting: 2; Solana token sends sent more than 10 minutes ago: 1.',
  en['insights.pending.oldNote'],
  en['insights.pending.otherNote'].replace('{max}', '64'),
  en['insights.pending.note'],
];
{
  const t = pendingTexts(pendingRecords);
  check('every line exact: the summary, one line per network and account, then the notes', JSON.stringify(t) === JSON.stringify(WANT_PENDING), t);
  check('an EVM nonce group on another network is counted on its own line (Base Sepolia), not with the open network', t.includes(WANT_PENDING[4]));
  check('a smart-account operation of another account is counted under that account (Account 2), labelled by address in any case', t.includes(WANT_PENDING[2]));
  check('a speed-up shares its original\'s nonce: one card, counted once, waiting by its newest broadcast', t[1].includes('regular-account transactions waiting: 1;'));
  check('a Solana token send is counted (it was not counted at all before), by its sender', t.includes(WANT_PENDING[5]));
  check('an address that is not an account in this wallet now is shown short and named as such, with its note', t[3].includes('0x0000…0008 (not an account in this wallet now)') && t.includes(WANT_PENDING[7]));
  check('a record older than 10 minutes is never called waiting: the old-entries note says "most likely dropped"', t.includes(en['insights.pending.oldNote']) && en['insights.pending.oldNote'].includes('most likely dropped') && en['insights.pending.oldNote'].includes('is not counted as waiting'));
  check('the old-entries note is left out when nothing is older than 10 minutes', !pendingTexts([op(h('d'), A(1), NOW - MIN)]).includes(en['insights.pending.oldNote']));
  check('the other-address note is left out when every address is an account here', !pendingTexts([op(h('d'), A(1), NOW - MIN)]).includes(WANT_PENDING[7]));
  check('a marker and a settled notice are never waiting: alone they read "nothing is waiting"',
    JSON.stringify(pendingTexts([marker, resolved])) === JSON.stringify([en['insights.pending.none']]));
  check('the "nothing is waiting" sentence names Solana token sends too', en['insights.pending.none'].includes('Solana token send'));
  check('without account labels every address is named "not an account in this wallet now" (never guessed)',
    pendingTexts([op(h('d'), A(1), NOW - MIN)], { pendingAccounts: undefined })[1] === 'Ethereum Sepolia, 0x0000…0001 (not an account in this wallet now): smart-account operations waiting: 1.');
  check('a network the wallet does not know is named by its CAIP-2 id', pendingTexts([tx(h('a'), '1', NOW - MIN, 'send', A(1), 'eip155:999999')])[1] === 'eip155:999999, Account 1: regular-account transactions waiting: 1.');
  // The cards' own rules at the ten-minute boundary, called (not copied).
  const { checkUserOperation, solanaStatusFrom } = await import('../src/wallet/pending-transactions.ts');
  const noRecord = async () => null;
  const atTen = await checkUserOperation(noRecord, { userOpHash: h('2'), sentAt: NOW - 10 * MIN }, NOW);
  const underTen = await checkUserOperation(noRecord, { userOpHash: h('2'), sentAt: NOW - 10 * MIN + 1 }, NOW);
  check('the smart-account boundary is the card\'s: at exactly 10 minutes the card offers "Send again" and the overview counts it older',
    atTen.state === 'unknown' && atTen.resendOffered === true && underTen.resendOffered === false && I.pendingPlaces([op(h('2'), A(1), NOW - 10 * MIN)], NOW)[0].opOld === 1 && I.pendingPlaces([op(h('2'), A(1), NOW - 10 * MIN + 1)], NOW)[0].opWaiting === 1);
  check('the Solana boundary is the card\'s: at exactly 10 minutes not yet dropped, a millisecond later dropped',
    solanaStatusFrom(null, { sentAt: NOW - 10 * MIN }, NOW).dropped === false && I.pendingPlaces([sol('x', NOW - 10 * MIN)], NOW)[0].solWaiting === 1 &&
    solanaStatusFrom(null, { sentAt: NOW - 10 * MIN - 1 }, NOW).dropped === true && I.pendingPlaces([sol('x', NOW - 10 * MIN - 1)], NOW)[0].solOld === 1);
  check('the summary\'s two figures add up to every card the per-place lines count',
    I.pendingPlaces(pendingRecords, NOW).reduce((n, p) => n + p.txWaiting + p.txOld + p.opWaiting + p.opOld + p.solWaiting + p.solOld, 0) === 9);
  const hiddenLines = I.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx({ hidden: true })).lines;
  check('the lines hold no amount, so Hide amounts changes nothing in them', JSON.stringify(hiddenLines.map((l) => l.text)) === JSON.stringify(WANT_PENDING));
  const spokenCtx = pendingCtx({ pendingAccounts: [] });
  const spoken = I.pendingSection({ pending: { status: 'ok', value: { records: [tx(h('a'), '1', NOW - MIN, 'send', `0x${'ab'.repeat(20)}`, SEPOLIA_ID)], readOnly: false } } }, spokenCtx).lines[1];
  check('an address is shown and spoken short (never the full 42 characters)', spoken.text.includes('0xabab…abab') && !/0x[0-9a-fA-F]{40}/.test(spoken.text + spoken.spoken));
  const mod = read('src/wallet/insights.ts');
  check('the counting goes through the cards\' own selectors (nonceGroups, userOpsFor, solanaTransfersFor) and the Solana card\'s own status rule',
    /for \(const g of nonceGroups\(records, chain, account\)\)/.test(mod) && /for \(const op of userOpsFor\(records, chain, account\)\)/.test(mod) &&
    /for \(const s of solanaTransfersFor\(records, chain, account\)\)/.test(mod) && mod.includes('solanaStatusFrom(null, s, nowMs)'));
  const screen = read('src/screens/InsightsScreen.tsx');
  check('the screen names accounts as Activity does (activityAccountLabels over the accounts with a key, the watched ones and the multisigs) and passes them',
    /activityAccountLabels\(\s+\[\.\.\.accountList, \.\.\.watchOnlyAccounts\]/.test(screen) && screen.includes('pendingAccounts,'));
  check('the Spanish place line keeps its placeholders and reads as Spanish',
    es['insights.pending.place'] === '{network}, cuenta {account}: {parts}.' && es['insights.pending.oldNote'].includes('descartado'));
  check('a damaged list: said so first', texts(I.pendingSection({ pending: { status: 'ok', value: { records: [], readOnly: true } } }, ctx()))[0] === en['insights.pending.readOnly']);
  check('a failed read: "could not be read", no count', JSON.stringify(texts(I.pendingSection({ pending: { status: 'error', message: 'x' } }, ctx()))) === JSON.stringify([en['insights.pending.error']]));
  check('its link is Activity', I.pendingSection({ pending: { status: 'error', message: 'x' } }, ctx()).link === 'Activity');
}

// ===========================================================================
console.log('check-insights: network endpoints (the last check, never a probe)');
// ===========================================================================
{
  const primary = 'https://primary.example/rpc';
  const peeks = [
    { label: 'Ethereum', defaultUrls: [primary, 'https://second.example'], overrideUrl: null, choice: { url: 'https://second.example', index: 1, total: 2, healthy: true, primaryUnreachable: true, primaryFailureKind: 'stale' } },
    { label: 'Bitcoin', defaultUrls: ['https://btc.example'], overrideUrl: null, choice: { url: 'https://btc.example', index: 0, total: 1, healthy: true, primaryUnreachable: false } },
    { label: 'Solana', defaultUrls: ['https://sol.example'], overrideUrl: null, choice: null },
    { label: 'Dogecoin', defaultUrls: [], overrideUrl: null, choice: null },
    { label: 'Ethereum Sepolia', defaultUrls: [primary], overrideUrl: 'https://my.node.example:8545/path', choice: null },
    { label: 'Base', defaultUrls: [primary, 'https://b.example'], overrideUrl: null, choice: { url: primary, index: 0, total: 2, healthy: false, primaryUnreachable: true } },
  ];
  const t = texts(I.endpointsSection({ endpoints: { status: 'ok', value: peeks } }));
  check('a stale primary: the Settings fallback sentence, named', t[0] === 'Ethereum: The primary default (primary.example) is behind the chain right now (its newest block is older than expected), so a fallback default is in use. The primary is tried again on the next app launch or whenever the fallback fails.', t[0]);
  check('a primary that passed', t[1] === 'Bitcoin: the primary default (btc.example) passed the last check.');
  check('not checked yet in this session', t[2] === 'Solana: not checked yet in this session (the wallet checks the default endpoints the first time it reads from the network).');
  check('no endpoint set', t[3] === 'Dogecoin: no endpoint is set.');
  check('the user\'s own endpoint: named by host, never checked', t[4] === 'Ethereum Sepolia: your own endpoint (my.node.example); the wallet does not check it in the background.');
  check('none answered', t[5] === 'Base: None of the 2 default endpoints answered the last check (the primary is primary.example). Requests may fail until one recovers; you can set a custom endpoint with Edit.', t[5]);
  check('a failed read', JSON.stringify(texts(I.endpointsSection({ endpoints: { status: 'error', message: 'x' } }))) === JSON.stringify([en['insights.endpoint.error']]));

  // config/networks.ts peekEndpointHealth: storage plus the resolver's cache, no probe.
  const mem = new Map();
  const store = { getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => void mem.set(k, v) };
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches += 1;
    throw new TypeError('fetch failed: offline fake');
  };
  try {
    const before = await peekEndpointHealth({ store });
    check('peekEndpointHealth lists every active network and makes NO request', fetches === 0 && before.length === DEFAULT_NETWORKS.length && before.every((p) => p.choice === null), { fetches, n: before.length });
    const eth = DEFAULT_NETWORKS.find((n) => n.kind === 'evm-jsonrpc');
    mem.set(STORE_KEYS.rpcEndpoints.name, JSON.stringify({ [eth.chainId]: 'https://own.example/rpc' }));
    const own = (await peekEndpointHealth({ store })).find((p) => p.networkChainId === eth.chainId);
    check('an override is reported as the user\'s own endpoint, with no choice and no request', own.overrideUrl === 'https://own.example/rpc' && own.choice === null && fetches === 0);
    mem.delete(STORE_KEYS.rpcEndpoints.name);
    await getEndpoint(eth.chainId, { store }); // the wallet's own first read probes the defaults (the fake answers nothing)
    const probed = fetches;
    const after = (await peekEndpointHealth({ store })).find((p) => p.networkChainId === eth.chainId);
    check('after the wallet\'s own read, the peek returns that check\'s choice (unhealthy here) and asks nothing more',
      probed > 0 && fetches === probed && after.choice !== null && after.choice.healthy === false && after.choice.primaryUnreachable === true, { probed, fetches, choice: after.choice });
    check('…and the line is the Settings sentence for it', I.endpointsSection({ endpoints: { status: 'ok', value: [after] } }).lines[0].text.includes('None of the'));
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ===========================================================================
console.log('check-insights: accounts, limits, alerts and the network in use');
// ===========================================================================
{
  const a = texts(I.accountsSection(ctx()));
  check('watched, imported (not backed up), multisig and hidden counts', a[0] === 'Watched addresses (no key in this wallet, never counted in your net worth): 1.' &&
    a[1] === 'Accounts from imported private keys (not backed up by your recovery phrase; keep each key yourself): 1.' &&
    a[2] === 'Multi-signature accounts (their co-signers share control): 0.' && a[3] === 'Hidden accounts (hidden from the list, still in the wallet): 2.', a);
  const book = { watchlist: ['x', 'y'], alerts: [{}, {}, {}], nextId: 4, damaged: false };
  const scopes = { scopes: [{ scope: { chain: 'eip155:1', owner: A(1).toUpperCase().replace('0X', '0x') }, count: 2 }, { scope: { chain: SEPOLIA, owner: A(1) }, count: 1 }], damaged: false };
  const l = texts(I.limitsSection({ spendingScopes: { status: 'ok', value: scopes }, priceAlerts: { status: 'ok', value: book } }, ctx()));
  check('limits: 2 pairs, 3 limits, enforced by this app; 2 for the active account on this network', l[0] === 'Spending limits are set for 2 account and network pairs (3 limits); this app enforces them, not the chain.' && l[1] === 'For Account 1 on Ethereum: 2 limits.', l);
  check('alerts: 3 set, 2 prices followed', l[2] === 'Price alerts set: 3; prices followed: 2.');
  const none = texts(I.limitsSection({ spendingScopes: { status: 'ok', value: { scopes: [], damaged: false } }, priceAlerts: { status: 'ok', value: { ...book, alerts: [] } } }, ctx()));
  check('no limit set', none[0] === en['insights.limits.none'] && none[1] === 'Price alerts set: 0; prices followed: 2.');
  const bad = texts(I.limitsSection({ spendingScopes: { status: 'ok', value: { scopes: [], damaged: true } }, priceAlerts: { status: 'error', message: 'x' } }, ctx()));
  check('damaged limits and an unreadable alert book: "could not be read", no count', JSON.stringify(bad) === JSON.stringify([en['insights.limits.error'], en['insights.alerts.error']]));
  check('a main network / a test network / Solana devnet on',
    texts(I.networkSection(ctx()))[0] === 'Ethereum is a main network: its funds are real.' &&
      JSON.stringify(texts(I.networkSection(ctx({ evm: { caip2: SEPOLIA, label: 'Ethereum Sepolia', testnet: true }, solanaDevnet: true })))) ===
        JSON.stringify(['Ethereum Sepolia is a test network: its coins and tokens have no value.', en['insights.network.solanaDevnet']]));
}

// ===========================================================================
console.log('check-insights: readInsights settles every source on its own');
// ===========================================================================
{
  const reads = await I.readInsights({
    protection: async () => protection(),
    pending: async () => {
      throw new Error('store unavailable');
    },
    spendingScopes: async () => ({ scopes: [], damaged: false }),
    priceAlerts: async () => ({ watchlist: [], alerts: [], nextId: 1, damaged: false }),
    endpoints: async () => [],
  });
  check('one failing source is "error" and the others are read', reads.pending.status === 'error' && reads.pending.message === 'store unavailable' && reads.protection.status === 'ok' && reads.spendingScopes.status === 'ok');
  const all = I.buildInsightSections({ reads, portfolio: null, approvals: null, ctx: ctx() });
  check('the sections keep a fixed order', all.map((s) => s.id).join() === 'network,concentration,approvals,keys,pending,endpoints,accounts,limits');
  check('every section has a source line beginning "Source:"', all.every((s) => s.source.startsWith('Source:')));
  check('every line\'s spoken form holds no mask and no full address', all.every((s) => s.lines.every((l) => !l.spoken.includes(MASK) && !/0x[0-9a-fA-F]{40}/.test(l.spoken))));
}

// ===========================================================================
console.log('check-insights: strings (English and the Spanish draft)');
// ===========================================================================
{
  const ids = Object.keys(en).filter((id) => id.startsWith('insights.'));
  const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  check(`${ids.length} insights ids, each with a Spanish draft that differs from the English and keeps its placeholders`,
    ids.length >= 70 && ids.every((id) => typeof es[id] === 'string' && es[id] !== en[id] || id === 'insights.endpoint.fallback') && ids.every((id) => ph(en[id]) === ph(es[id])));
  const src = read('src/wallet/insights.ts') + read('src/screens/InsightsScreen.tsx') + read('src/screens/PortfolioScreen.tsx') + readScreen(appSource, 'Settings', 'ScrollView');
// Not a wiring pin (decided for an index of Settings): every insights sentence must be shown somewhere; Settings
// is read whole (every part), so a section moved to a sub-screen is still searched.
  check('every insights id is used by its id in the source', ids.every((id) => src.includes(`'${id}'`)));
  check('no sentence gives advice beyond naming a screen to open (no "should", "must", "we recommend")', ids.every((id) => !/\b(should|must|recommend)\b/i.test(en[id])));
}

// ===========================================================================
console.log('check-insights: source pins (the route, the entries, no request of its own)');
// ===========================================================================
{
  const app = read('App.tsx');
  const nav = read('src/navigation.ts');
  const portfolio = read('src/screens/PortfolioScreen.tsx');
  const settings = readScreen(appSource, 'Settings', 'ScrollView');
  const approvals = read('src/screens/ApprovalsScreen.tsx');
  const home = read('src/screens/HomeScreen.tsx');
  const screen = read('src/screens/InsightsScreen.tsx');
  const mod = read('src/wallet/insights.ts');
  const networks = read('src/config/networks.ts');
  // Slice p29-N: the title goes through the string accessor (tx), whose English is exactly "Risk overview"; the anchor
  // moved with it.
  check('App.tsx registers the route "Insights" titled "Risk overview"', app.includes(`<Stack.Screen name="Insights" component={InsightsScreen} options={{ title: tx('Risk overview') }} />`));
  check('navigation.ts declares Insights with no params', /\n  Insights: undefined;\n/.test(nav));
  check('Portfolio: a "Risk overview" button opens Insights', portfolio.includes(`<Button title={t('insights.open')} variant="secondary" accessibilityHint={t('insights.open.hint')} onPress={() => navigation.navigate('Insights')} />`));
  check('Portfolio hands over only a COMPLETE reading (every read answered), keyed by profile and accounts',
    /if \(!plan \|\| !summary \|\| loading \|\| pending > 0\) return;\s+recordPortfolioSnapshot\(\{\s+profile: activeStoreProfile\(\)\.id,\s+key: portfolioSnapshotKey\(/.test(portfolio));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings → Privacy: the row after "Open the inbox"', /navigation\.navigate\('Inbox'\)\} \/>\n\s+<Button title=\{t\('insights\.open'\)\} variant="secondary" accessibilityHint=\{t\('insights\.open\.hint'\)\} onPress=\{\(\) => navigation\.navigate\('Insights'\)\} \/>/.test(settings));
  check('Approvals hands over every shown list, keyed by profile, network and owner', /if \(state\.status !== 'ok' \|\| !owner\) return;\s+recordApprovalsSnapshot\(\{\s+profile: activeStoreProfile\(\)\.id,\s+chainCaip2: state\.scan\.chainCaip2,\s+owner,/.test(approvals));
  // The phase 25 polish added the Home link this slice left out; its pins
  // are in check-home.mjs. Here: exactly one way into Insights from Home.
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: HomeScreen: exactly one Insights link (the polish slice\'s; pinned in check-home)', (home.match(/navigation\.navigate\('Insights'\)/g) ?? []).length === 1);
  check('the module makes no request and writes nothing (no fetch, transport, endpoint lookup, probe, store write or signer)',
    !/\bfetch\(|Transport|getEndpoint|getAllEndpoints|probeEndpoint|resolve\(|writeStoreItem|setItem|signWith|requireLocalAuth|eth_/.test(mod));
  check('the screen makes no request: no balance, price, approvals scan or endpoint resolution, nothing that signs',
    !/\bfetch\(|usePrices|loadNativeBalance|loadTokenBalance|startApprovalScan|readLiveApprovals|getEndpoint|getAllEndpoints|httpTransport|signWith|requireLocalAuth|prepareEvmSend/.test(screen) && screen.includes('peekEndpointHealth()'));
  const peekBody = networks.slice(networks.indexOf('export async function peekEndpointHealth'), networks.indexOf('export async function peekEndpointHealth') + 1400);
  check('peekEndpointHealth only peeks the resolver (never resolve / resolveNetworkUrl / a probe)', peekBody.includes('defaultResolver.peek(network.chainId)') && !/defaultResolver\.resolve|resolveNetworkUrl|probeEndpoint|resolveSlot/.test(peekBody));
  check('headings are headings', (screen.match(/accessibilityRole="header"/g) ?? []).length === 1 && screen.includes('{section.title}'));
  check('masks and addresses are spoken through the a11y helpers (spokenMaskedText, withShortAddresses)', mod.includes('spoken: spokenMaskedText(withShortAddresses(text))') && screen.includes('accessibilityLabel: l.spoken'));
  check('nothing is coloured by an invented rule: no danger or warning colour, no WarningBox of its own', !/theme\.danger|warningText|WarningBox/.test(screen));
  check('the "see <screen>" links are offered only where the route gate allows them', screen.includes('watchOnlyRouteRefusal(route) === null') && screen.includes('multisigRouteRefusal(route) === null'));
  check('the route is on both read-only allow lists (watch-only and multisig)', WATCH_ONLY_ALLOWED_ROUTES.includes('Insights') && MULTISIG_ALLOWED_ROUTES.includes('Insights') && watchOnlyRouteRefusal('Insights') === null && multisigRouteRefusal('Insights') === null);
}

// ===========================================================================
console.log('Mutation checks (scratch copies of insights.ts)');
// ===========================================================================
const MUTANT_DIR = join(HERE, `.mutants-insights-${process.pid}`);
let mutantCount = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
async function importMutant(from, to) {
  const relPath = 'src/wallet/insights.ts';
  const original = read(relPath);
  if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  const source = original.replace(from, to);
  const originalDir = dirname(join(APP, relPath));
  const rewritten = source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-insights.ts`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}
{
  const firstItem = (M) => M.approvalsSection(approvalsSnap, ctx()).lines.find((l) => l.id.startsWith('item:')).text;
  const m1 = await importMutant('return [...active.filter((i) => isUnlimitedNow(i)), ...active.filter((i) => !isUnlimitedNow(i))];', 'return active;');
  check('mutant caught: unlimited approvals no longer first', !firstItem(m1).startsWith('ZZZ: Unlimited'));
  const m2 = await importMutant('  if (hidden) return maskAmount(\'\', true);\n', '');
  check('mutant caught: Hide amounts no longer masks the shares', /\d\.\d%/.test(texts(m2.concentrationSection(snapshot(), ctx({ hidden: true }))).join()));
  const m3 = await importMutant("  if (missing > 0) out.push(line('incomplete', t('insights.concentration.incomplete', { count: missing })));\n", '');
  const failedSummary = P.computePortfolio({ plan, results: resultsFor({ 'Account 1|BTC': { status: 'error', message: 'x' } }), quotes });
  check('mutant caught: a failed read no longer said (the shares look complete)', !texts(m3.concentrationSection(snapshot({ summary: failedSummary }), ctx()))[0].startsWith('The Portfolio screen did not count'));
  const m4 = await importMutant("  if (!snapshot.showFiat) return { ...base, lines: [line('fiat-off', t('insights.concentration.fiatOff'))], source };\n", '');
  check('mutant caught: a reading made with fiat off is shown as shares', texts(m4.concentrationSection(snapshot({ showFiat: false }), ctx()))[0] !== en['insights.concentration.fiatOff']);
  const m5 = await importMutant("  return { id, text, spoken: spokenMaskedText(withShortAddresses(text)) };", '  return { id, text, spoken: text };');
  check('mutant caught: the bullets and the full address spoken', m5.approvalsSection(approvalsSnap, ctx({ hidden: true })).lines.some((l) => l.spoken.includes(MASK) || /0x[0-9a-fA-F]{40}/.test(l.spoken)));
  const m6 = await importMutant('    for (const g of nonceGroups(records, chain, account)) {', "    for (const g of records.filter((r) => r.kind === 'tx' && r.chain === chain && r.from === account).map((r) => ({ latest: r }))) {");
  const recs = [tx(`0x${'a'.repeat(64)}`, '5', NOW - 60_000), tx(`0x${'b'.repeat(64)}`, '5', NOW - 30_000, 'speed-up')];
  check('mutant caught: a speed-up counted as a second waiting transaction', JSON.stringify(texts(m6.pendingSection({ pending: { status: 'ok', value: { records: recs, readOnly: false } } }, ctx()))).includes('transactions waiting: 2'));
  const m7 = await importMutant('  return s && s.key === key ? s : null;', '  return s ?? null;');
  m7.recordPortfolioSnapshot(snapshot({ key: 'A' }));
  check('mutant caught: a reading for other accounts or another network is shown', m7.latestPortfolioSnapshot('primary', 'B') !== null);
  const m8 = await importMutant('  const s = portfolioSnapshots.get(profile);', '  const s = [...portfolioSnapshots.values()].pop();');
  m8.recordPortfolioSnapshot(snapshot({ profile: 'primary', key: 'K' }));
  check('mutant caught: the duress wallet\'s profile sees the primary wallet\'s reading', m8.latestPortfolioSnapshot('w2', 'K') !== null);
  const m9 = await importMutant('    if (e.overrideUrl !== null) {', '    if (false) {');
  check('mutant caught: the user\'s own endpoint reported as a default', !m9.endpointsSection({ endpoints: { status: 'ok', value: [{ label: 'X', defaultUrls: ['https://d.example'], overrideUrl: 'https://own.example', choice: null }] } }).lines[0].text.includes('your own endpoint'));
  const m10 = await importMutant('    ctx.appLock.on === null\n      ? t(\'insights.lock.unknown\')\n      : !ctx.appLock.on', '    !ctx.appLock.on');
  check('mutant caught: a lock not read yet reported as off', texts(m10.keysSection({ protection: { status: 'ok', value: protection() } }, ctx({ appLock: { on: null, kind: 'pin' } }))).includes(en['insights.lock.off']));
  const m11 = await importMutant('  if ((num % den) * 2n >= den) tenths += 1n;\n', '');
  check('mutant caught: two thirds truncated to 66.6%', m11.shareText({ n: 2n, d: 3n }, { n: 1n, d: 1n }, false) === '66.6%');
  const m12 = await importMutant('  const net = s.netWorth;', '  const net = s.watchedTotal;');
  check('mutant caught: shares taken of a total that includes the watched addresses', !texts(m12.concentrationSection(snapshot(), ctx())).includes('ETH on Ethereum: 60.0% of the counted net worth ($3,000.00)'));
  // Pass p25-emu2 finding 8: markers and settled notices counted beside the cards.
  const m13 = await importMutant('    for (const g of nonceGroups(records, chain, account)) {',
    "    for (const g of [...nonceGroups(records, chain, account), ...records.filter((r) => (r.kind === 'marker' || r.kind === 'resolved') && r.chain === chain && r.from === account).map(() => ({ latest: { sentAt: nowMs } }))]) {");
  check('mutant caught: a marker and a settled notice counted beside a waiting nonce', texts(m13.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx()))[1] !== WANT_PENDING[1]);
  const m14 = await importMutant('      if (nowMs - g.latest.sentAt > USEROP_UNKNOWN_AFTER_MS) p.txOld += 1;', '      if (nowMs - g.original.sentAt > USEROP_UNKNOWN_AFTER_MS) p.txOld += 1;');
  check('mutant caught: a nonce just sped up counted older by its original', texts(m14.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx()))[1] !== WANT_PENDING[1]);
  const m15 = await importMutant("      if (unseen.state === 'not-seen' && unseen.dropped) p.solOld += 1;", '      if (false) p.solOld += 1;');
  check('mutant caught: an old Solana send called waiting', texts(m15.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx()))[5] !== WANT_PENDING[5]);
  const m16 = await importMutant('    keys.set(`${r.chain}|${account}`, { chain: r.chain, account });', '    keys.set(r.chain, { chain: r.chain, account });');
  check('mutant caught: two accounts on one network merged into one line', !texts(m16.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx())).includes(WANT_PENDING[2]));
  const m17 = await importMutant('  return found ? found.name : null;', '  return null;');
  check('mutant caught: the accounts of this wallet named as unknown addresses', texts(m17.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx()))[1] !== WANT_PENDING[1]);
  const m18 = await importMutant('      if (nowMs - op.sentAt >= USEROP_UNKNOWN_AFTER_MS) p.opOld += 1;', '      if (nowMs - op.sentAt > USEROP_UNKNOWN_AFTER_MS) p.opOld += 1;');
  check('mutant caught: the smart-account boundary moved off the card\'s (exactly 10 minutes called waiting)', m18.pendingPlaces([op(h('2'), A(1), NOW - 10 * MIN)], NOW)[0].opOld === 0);
  const m19 = await importMutant("  if (old > 0) out.push(line('old', t('insights.pending.oldNote')));\n", '');
  check('mutant caught: entries older than 10 minutes shown with no word that they are not waiting', !texts(m19.pendingSection({ pending: { status: 'ok', value: { records: pendingRecords, readOnly: false } } }, pendingCtx())).includes(en['insights.pending.oldNote']));
  check(`${mutantCount} mutants written and each caught above`, mutantCount >= 19);
}

// Pass p26-emu1 finding 1: with Account 2 active, Account 1's own Solana devnet send read "Solana devnet, EK5j…rYPv (not an
// account in this wallet now)" — only the active account's Solana address was known. Every recovery-phrase account's Solana
// address now comes from the public-address cache (the Portfolio screen's rule), read with no prompt and no request; an
// account whose address is not cached is named, and an unmatched Solana entry is then never called "not an account".
console.log('check-insights: every phrase account\'s Solana address names its pending entries (pass p26-emu1 finding 1)');
{
  const SOLANA_SLOT = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
  const SOL_A2 = '9WMgKdmRJBZy8WQ6Q9T6VjJN4wyT9jQenDvfvLFe471n';
  const STRANGER = '6TgSKzjg3SQSeqrDR95D7RNncYh63FPzRcDWX6T4455t'; // the dev devnet wallet (packages/chains-solana/test/fixtures/devnet-fee-mint-2026-11-09.json), not an account here
  const cache = {
    0: [{ chainId: 'eip155:1', address: A(1) }, { chainId: SOLANA_SLOT, address: SOL_A1 }],
    1: [{ chainId: 'eip155:1', address: ACC2 }, { chainId: SOLANA_SLOT, address: SOL_A2 }],
  };
  const asked = [];
  const loadCached = async (index) => {
    asked.push(index);
    return cache[index] ?? null;
  };
  const accounts = [
    { index: 0, name: 'Account 1', imported: false },
    { index: 1, name: 'Account 2', imported: false },
    { index: 2147483648, name: 'Imported 1 (imported key)', imported: true },
  ];
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error('no request expected');
  };
  const found = await I.pendingSolanaAccounts({ accounts, active: { index: 1, solanaAddress: SOL_A2 }, loadCached, solanaSlot: SOLANA_SLOT });
  check('Account 2 active: Account 1\'s Solana address from the cache, Account 2\'s as derived; the imported account and the active one are never read',
    JSON.stringify(found) === JSON.stringify({ labels: [{ address: SOL_A1, name: 'Account 1' }, { address: SOL_A2, name: 'Account 2' }], uncached: [] }) &&
      JSON.stringify(asked) === '[0]', found);
  const solCtx = (f, over = {}) => ctx({ pendingAccounts: [{ address: A(1), name: 'Account 1' }, ...f.labels], pendingSolanaUncached: f.uncached, ...over });
  const solText = (records, f, over) => texts(I.pendingSection({ pending: { status: 'ok', value: { records, readOnly: false } } }, solCtx(f, over)));
  const a1send = sol('5sigA1', NOW - MIN); // sender SOL_A1 (Account 1)
  const lines1 = solText([a1send], found);
  check('the p26-emu1 case: Account 1\'s devnet send, Account 2 active → "Solana devnet, Account 1: Solana token sends waiting: 1." and no other-address note',
    lines1[1] === 'Solana devnet, Account 1: Solana token sends waiting: 1.' && !lines1.includes(en['insights.pending.otherNote'].replace('{max}', '64')) && !lines1.some((l) => l.includes('not an account')), lines1);
  const stranger = { ...sol('5sigX', NOW - MIN), sender: STRANGER };
  const lines2 = solText([stranger], found);
  check('an address that truly matches no account (every phrase account\'s Solana address known) keeps "(not an account in this wallet now)" and its note',
    lines2[1] === 'Solana devnet, 6TgS…455t (not an account in this wallet now): Solana token sends waiting: 1.' && lines2.includes(en['insights.pending.otherNote'].replace('{max}', '64')) &&
      !lines2.includes(en['insights.pending.solanaUncachedNote']), lines2);
  asked.length = 0;
  const partial = await I.pendingSolanaAccounts({ accounts, active: { index: 1, solanaAddress: SOL_A2 }, loadCached: async (i) => (asked.push(i), null), solanaSlot: SOLANA_SLOT });
  check('an account whose cache entry is missing is reported by name, not guessed', JSON.stringify(partial) === JSON.stringify({ labels: [{ address: SOL_A2, name: 'Account 2' }], uncached: ['Account 1'] }), partial);
  const failing = await I.pendingSolanaAccounts({ accounts, active: null, loadCached: async () => { throw new Error('secure store unavailable'); }, solanaSlot: SOLANA_SLOT });
  check('a cache read that fails counts as not on record (never throws)', JSON.stringify(failing) === JSON.stringify({ labels: [], uncached: ['Account 1', 'Account 2'] }), failing);
  const lines3 = solText([a1send], partial);
  check('a Solana entry while some account\'s Solana address is not on record: named as possibly that account, NOT "not an account in this wallet now", with its own note and without the other-address note',
    lines3[1] === 'Solana devnet, EK5j…rYPv (it matches none of the Solana addresses this phone has on record; the Solana address of Account 1 is not on record here, so it may be one of those): Solana token sends waiting: 1.' &&
      lines3.includes(en['insights.pending.solanaUncachedNote']) && !lines3.includes(en['insights.pending.otherNote'].replace('{max}', '64')), lines3);
  const lines4 = solText([tx(h('a'), '1', NOW - MIN, 'send', A(8), SEPOLIA_ID)], partial);
  check('…an EVM address that matches no account is still "not an account in this wallet now" (EVM addresses are all known)',
    lines4[1].startsWith('Ethereum Sepolia, 0x0000…0008 (not an account in this wallet now):') && !lines4.includes(en['insights.pending.solanaUncachedNote']), lines4);
  check('zero network requests to name the accounts', requests === 0);
  globalThis.fetch = realFetch;
  check('the cache entry is read by the Solana slot\'s id (a Solana address is one key on mainnet and devnet)', found.labels[0].address === SOL_A1 && cache[0][0].address !== SOL_A1);
  const screen = read('src/screens/InsightsScreen.tsx');
  const screenPin = (src) =>
    src.includes('loadCached: loadPublicAccount,') && src.includes('solanaSlot: SOLANA_CHAIN_ID,') && src.includes('pendingSolanaUncached,') &&
    src.includes(': accountList.filter((a) => !a.imported && a.index !== activeIndex).map((a) => a.name);') &&
    src.includes('? solanaAccounts.labels') &&
    read('src/screens/PortfolioScreen.tsx').includes('const cached = await loadPublicAccount(a.index).catch(() => null);');
  check('the screen reads the cache the Portfolio way (loadPublicAccount, the Solana slot id), labels every account found and passes the not-cached names on (source)', screenPin(screen));
  check('…mutant caught: the screen back on the active account\'s Solana address alone', !screenPin(screen.replace('? solanaAccounts.labels', '? []')));
  const run = async (M, f) => texts(M.pendingSection({ pending: { status: 'ok', value: { records: [a1send], readOnly: false } } }, solCtx(f)));
  const n1 = await importMutant('    if (a.imported) continue;\n', '');
  const r1 = await n1.pendingSolanaAccounts({ accounts, active: { index: 1, solanaAddress: SOL_A2 }, loadCached: async (i) => cache[i] ?? null, solanaSlot: SOLANA_SLOT });
  check('mutant caught: an imported account looked up (and reported as not on record)', r1.uncached.includes('Imported 1 (imported key)'));
  const n2 = await importMutant('    const maybeUncached = name === null && !isEvmAddress(p.account) && uncached.length > 0;', '    const maybeUncached = false;');
  check('mutant caught: an entry from an account not on record called "not an account in this wallet now"', (await run(n2, partial))[1].includes('(not an account in this wallet now)'));
  const n3 = await importMutant('    const address = cached?.find((c) => c.chainId === args.solanaSlot)?.address ?? null;', '    const address = cached?.[0]?.address ?? null;');
  const r3 = await n3.pendingSolanaAccounts({ accounts, active: { index: 1, solanaAddress: SOL_A2 }, loadCached: async (i) => cache[i] ?? null, solanaSlot: SOLANA_SLOT });
  check('mutant caught: the cache read without the Solana slot (Account 1 labelled by its EVM address)', (await run(n3, r3))[1] !== 'Solana devnet, Account 1: Solana token sends waiting: 1.');
  const n4 = await importMutant('    if (args.active && args.active.index === a.index && args.active.solanaAddress) {', '    if (false) {');
  const r4 = await n4.pendingSolanaAccounts({ accounts, active: { index: 1, solanaAddress: SOL_A2 }, loadCached: async (i) => (i === 0 ? cache[0] : null), solanaSlot: SOLANA_SLOT });
  check('mutant caught: the active account\'s derived address ignored (Account 2 reported as not on record)', r4.uncached.includes('Account 2'));
  const n5 = await importMutant("  if (uncachedSolana) out.push(line('solana-uncached', t('insights.pending.solanaUncachedNote')));\n", '');
  check('mutant caught: the not-on-record note dropped', !(await run(n5, partial)).includes(en['insights.pending.solanaUncachedNote']));
}

// Phase 26 item 4: DEMO.md step 51 names the screens' own labels — Portfolio's "Risk overview" button, and in Settings → Privacy
// (the section titled SCREEN_PROTECTION_TITLE = "Privacy", ending before the app-lock section) the "Risk overview" button
// directly after "Open the inbox" — so the walk-through cannot drift from the app.
console.log('check-insights: DEMO step 51 names the exact labels (phase 26 item 4)');
{
  const demo = readFileSync(join(APP, '..', 'docs', 'DEMO.md'), 'utf8');
  const step = (d) => d.slice(d.indexOf('### Step 51.'), d.indexOf('### Step 52.'));
  const settings = readScreen(appSource, 'Settings', 'ScrollView');
  const portfolio = read('src/screens/PortfolioScreen.tsx');
  const ok = (d, set) =>
    en['insights.open'] === 'Risk overview' &&
    read('src/wallet/screen-protection.ts').includes("export const SCREEN_PROTECTION_TITLE = 'Privacy';") &&
    set.includes('<Button title="Open the inbox" variant="secondary"') &&
    set.indexOf("<Button title={t('insights.open')} variant=\"secondary\"") > set.indexOf('<Button title="Open the inbox" variant="secondary"') &&
    set.indexOf("<Button title={t('insights.open')} variant=\"secondary\"") - set.indexOf('<Button title="Open the inbox" variant="secondary"') < 400 &&
    set.indexOf('<T>{SCREEN_PROTECTION_TITLE}</T>') >= 0 && set.indexOf('<T>{SCREEN_PROTECTION_TITLE}</T>') < set.indexOf('<Button title="Open the inbox" variant="secondary"') &&
    set.indexOf('<Button title="Open the inbox" variant="secondary"') < set.indexOf('<AppPinSection scrollTo={scrollToSection} />') &&
    portfolio.includes("<Button title={t('insights.open')} variant=\"secondary\"") &&
    step(d).includes(`Portfolio → **${en['insights.open']}**`) &&
    step(d).includes(`Settings → **Privacy & security** → **${en['insights.open']}**, the button directly after **Open the inbox**`);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: DEMO step 51: Portfolio → Risk overview, and Settings → Privacy & security → Risk overview right after "Open the inbox" — the labels the source draws', ok(demo, settings));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the old vague wording ("the row after") back in the step',
    !ok(demo.replace('Settings → **Privacy & security** → **Risk overview**, the button directly after **Open the inbox**', 'Settings → Privacy, the row after "Open the inbox"'), settings));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the Settings button moved away from "Open the inbox"',
    !ok(demo, settings.replace("<Button title={t('insights.open')} variant=\"secondary\"", '{/* moved */}')));
}

// Phase 28 item 2 (Bitcoin signet): the network section says the Bitcoin row is on signet, with no value, only while
// the switch is on; without the flag the section is exactly as before.
{
  const ctx = { evm: { caip2: 'eip155:1', label: 'Ethereum', testnet: false }, solanaDevnet: false };
  const on = I.networkSection({ ...ctx, bitcoinSignet: true });
  const off = I.networkSection(ctx);
  check('phase 28: the signet line (English exact) only with the switch on; the section unchanged without the flag',
    on.lines.map((l) => l.text).includes('Bitcoin signet is on: the Bitcoin row shows test BTC, which has no value.') &&
      off.lines.length === on.lines.length - 1 && JSON.stringify(off) === JSON.stringify(I.networkSection({ ...ctx, bitcoinSignet: false })));
  const screenSrc = readFileSync(new URL('../src/screens/InsightsScreen.tsx', import.meta.url), 'utf8');
  check('phase 28: the screen passes the switch', screenSrc.includes('          bitcoinSignet,\n          account:'));
}

console.log(`\ncheck-insights: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

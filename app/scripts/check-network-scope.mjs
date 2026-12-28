// Entirely OFFLINE: the app-wide test-network banner names its scope, and each
// Bitcoin, Dogecoin and Solana card on Home, Receive and Send carries a mark
// that says "Main network · real funds" or "Test network".
//
// The Ethereum network is chosen apart from the other three families, so the
// banner, which is shown while the EVM network is a test network, used to say
// "Amounts are test ETH, not real funds." above Bitcoin, Dogecoin and Solana
// cards that can be on their main networks. This suite shows:
//
//   1. src/config/network-scope.ts, by behaviour, for every combination of
//      the three network choices: each card's scope is the scope of the
//      network ./defaults.ts resolveActiveNetworks gives its slot (the
//      mapping config/networks.ts getEndpoint uses for balances and sends),
//      Bitcoin follows "Use Bitcoin signet", Solana "Use Solana devnet",
//      Dogecoin is always a main network, the EVM slot has no mark, and no
//      answer depends on the EVM choice; an unknown network is never called
//      a test network;
//   2. src/i18n/banner.ts scopedTestnetBannerText, by behaviour: no banner
//      on an EVM main network; on each EVM test network, the exact text for
//      each combination of the other three that can occur (English, and the
//      Spanish draft), and a rule that the banner never says "not real funds"
//      of anything but the EVM network and names every family on a main
//      network as real funds; the mark's words;
//   3. by the structure of App.tsx and of Home, Receive and Send
//      (./screen-parts.mjs for Home and Send): the banner is built from the
//      preferences' three choices; each card's mark is read from its own
//      network (the slot's on Home and Receive, the send's endpoint on Send),
//      is part of the card's accessible label, and is never under "Hide
//      amounts";
//   4. src/ui/FundsMark.tsx: the colour expression and the words, each run
//      for both scopes, draw a main network's mark in the theme's warning
//      text colour and a test network's in its test-network colour, with
//      fundsMarkText of the scope the mark was given; the two colours differ
//      in both palettes.
//
// Each rule is shown to fail on a mutant: the banner says "not real funds"
// while a card is on a main network, the mark is taken from the Ethereum
// profile, and the others listed below.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-network-scope.mjs

import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { declarationsIn, elementsIn, functionIn, guardsOf, mutantCaught, screenParts } from './screen-parts.mjs';
import * as scope from '../src/config/network-scope.ts';
import * as banner from '../src/i18n/banner.ts';
import { setActiveLanguage } from '../src/i18n/index.ts';
import {
  BITCOIN_MAINNET_SLOT,
  BITCOIN_SIGNET_CAIP2,
  DEFAULT_NETWORKS,
  SOLANA_DEVNET_CAIP2,
  resolveActiveNetworks,
} from '../src/config/defaults.ts';
import { EVM_MAINNET, EVM_TEST_PROFILES } from '../src/config/evm-chain.ts';

const loader = mutantLoader({ root: APP_ROOT, tag: 'network-scope' });
async function mutantOf(rel, pairs) {
  try {
    return { mod: await loader.mutate(rel, pairs) };
  } catch (e) {
    return { reason: `mutant could not be built: ${e && e.message}` };
  }
}

const EVM_SLOT = 'eip155:1';
const DOGE_SLOT = DEFAULT_NETWORKS.find((n) => n.kind === 'blockbook').chainId;
const SOLANA_SLOT = DEFAULT_NETWORKS.find((n) => n.kind === 'solana-jsonrpc').chainId;
/** Every EVM choice the preferences can hold: main network (null and false), the legacy true, and each test profile. */
const EVM_CHOICES = [null, false, true, ...EVM_TEST_PROFILES.map((p) => p.caip2)];
const COMBOS = EVM_CHOICES.flatMap((testNetwork) => [false, true].flatMap((solanaDevnet) => [false, true].map((bitcoinSignet) => ({ testNetwork, solanaDevnet, bitcoinSignet }))));

// ---------------------------------------------------------------------------
// 1. Each card's scope
// ---------------------------------------------------------------------------

/** Problems of a network-scope module (the real one or a mutant) over every combination. */
function scopeProblems(mod) {
  const problems = [];
  for (const c of COMBOS) {
    const label = JSON.stringify(c);
    const active = resolveActiveNetworks(c.testNetwork, c.solanaDevnet, c.bitcoinSignet);
    const expect = {
      [EVM_SLOT]: null,
      [BITCOIN_MAINNET_SLOT]: c.bitcoinSignet ? 'test' : 'main',
      [DOGE_SLOT]: 'main',
      [SOLANA_SLOT]: c.solanaDevnet ? 'test' : 'main',
    };
    for (const [slot, want] of Object.entries(expect)) {
      const got = mod.slotFundsScope(slot, c);
      if (got !== want) problems.push(`${label} ${slot}: ${got}, expected ${want}`);
      // The same answer as the network the endpoint resolver picks for the slot.
      const network = active.find((a) => a.slot === slot).network;
      const fromNetwork = network.kind === 'evm-jsonrpc' ? null : mod.nonEvmScopeOf(network.chainId);
      if (got !== fromNetwork) problems.push(`${label} ${slot}: ${got}, but its network ${network.chainId} is ${fromNetwork}`);
    }
    const all = mod.nonEvmScopes(c);
    if (all.bitcoin !== expect[BITCOIN_MAINNET_SLOT] || all.dogecoin !== 'main' || all.solana !== expect[SOLANA_SLOT]) problems.push(`${label} nonEvmScopes ${JSON.stringify(all)}`);
  }
  if (mod.slotFundsScope('bip122:unknown', COMBOS[0]) !== null) problems.push('an unknown slot has a scope');
  if (mod.nonEvmScopeOf('solana:unknown-network') !== 'main') problems.push('an unknown network is called a test network');
  if (mod.nonEvmScopeOf(BITCOIN_SIGNET_CAIP2) !== 'test' || mod.nonEvmScopeOf(SOLANA_DEVNET_CAIP2) !== 'test') problems.push('signet or devnet is not a test network');
  return problems;
}

console.log('check-network-scope: each card\'s scope from the network that serves it (src/config/network-scope.ts)');
{
  check(`${COMBOS.length} combinations (EVM choice × Solana devnet × Bitcoin signet): Bitcoin test only on signet, Solana test only on devnet, Dogecoin always main, no mark on the EVM slot, each the scope of the network resolveActiveNetworks gives the slot; an unknown network is a main network`,
    scopeProblems(scope).length === 0, scopeProblems(scope).slice(0, 4).join('; '));
  const byEvm = new Map();
  for (const c of COMBOS) {
    const key = `${c.solanaDevnet}|${c.bitcoinSignet}`;
    const answer = JSON.stringify(scope.nonEvmScopes(c));
    if (!byEvm.has(key)) byEvm.set(key, new Set());
    byEvm.get(key).add(answer);
  }
  check('…no card\'s scope depends on the EVM choice (one answer per Solana and Bitcoin choice, whatever the EVM network)', [...byEvm.values()].every((s) => s.size === 1));
  // The endpoint resolver and this module ask the same mapping with the same three choices.
  const q = appSource;
  const argsOf = (rel, fnName) => q.calls(q.findFunction(rel, fnName)).filter((c) => c.callee === 'resolveActiveNetworks').map((c) => c.node.arguments.map((a) => a.getText()).join(', '));
  const endpointArgs = argsOf('src/config/networks.ts', 'getEndpoint');
  const scopeArgs = argsOf('src/config/network-scope.ts', 'networkOfSlot');
  check('config/networks.ts getEndpoint and network-scope.ts networkOfSlot both resolve the slots with resolveActiveNetworks(testNetwork, solanaDevnet, bitcoinSignet)',
    endpointArgs.length === 1 && /prefs\.testNetwork, prefs\.solanaDevnet, prefs\.bitcoinSignet/.test(String(endpointArgs[0])) &&
      scopeArgs.length === 1 && /choices\.testNetwork, choices\.solanaDevnet, choices\.bitcoinSignet/.test(String(scopeArgs[0])),
    `${JSON.stringify(endpointArgs)} ${JSON.stringify(scopeArgs)}`);

  for (const [name, pairs] of [
    ['MN1 the mark taken from the Ethereum profile', [['  const network = networkOfSlot(slot, choices);\n  if (network === null || network.kind === \'evm-jsonrpc\') return null;\n  return nonEvmScopeOf(network.chainId);',
      "  const network = networkOfSlot(slot, choices);\n  if (network === null || network.kind === 'evm-jsonrpc') return null;\n  return choices.testNetwork ? 'test' : 'main';"]]],
    ['MN2 signet missing from the test networks', [['new Set([BITCOIN_SIGNET_CAIP2, SOLANA_DEVNET_CAIP2])', 'new Set([SOLANA_DEVNET_CAIP2])']]],
    ['MN3 an unknown network called a test network', [["NON_EVM_TEST_NETWORKS.has(networkChainId) ? 'test' : 'main'", "networkChainId.endsWith('5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') || networkChainId === 'bip122:000000000019d6689c085ae165831e93' || networkChainId === 'bip122:1a91e3dace36e2be3bf030a65679fe82' ? 'main' : 'test'"]]],
    ['MN4 the devnet choice ignored', [['resolveActiveNetworks(choices.testNetwork, choices.solanaDevnet, choices.bitcoinSignet)', 'resolveActiveNetworks(choices.testNetwork, false, choices.bitcoinSignet)']]],
  ]) {
    const m = await mutantOf('src/config/network-scope.ts', pairs);
    check(`${name}: built`, Boolean(m.mod), m.reason ?? '');
    let caught = false;
    try {
      caught = m.mod ? scopeProblems(m.mod).length > 0 : false;
    } catch {
      caught = false;
    }
    check(`${name}: caught`, caught);
  }
}

// ---------------------------------------------------------------------------
// 2. The banner's text and the mark's words
// ---------------------------------------------------------------------------

const FAMILY_NAME = { bitcoin: 'Bitcoin', dogecoin: 'Dogecoin', solana: 'Solana' };
/** The combinations of the other three that occur (the app has no Dogecoin test network). */
const OTHERS = [
  { bitcoin: 'main', dogecoin: 'main', solana: 'main' },
  { bitcoin: 'test', dogecoin: 'main', solana: 'main' },
  { bitcoin: 'main', dogecoin: 'main', solana: 'test' },
  { bitcoin: 'test', dogecoin: 'main', solana: 'test' },
];
const CUSTOM_TEST = { testnet: true, label: 'Linea Sepolia', displaySymbol: 'test ETH' };
const CUSTOM_TEST_OTHER_COIN = { testnet: true, label: 'My Chain', displaySymbol: 'test XYZ' };
const CUSTOM_MAIN = { testnet: false, label: 'Polygon PoS', displaySymbol: 'POL' };

const EN_SECOND = {
  'main|main|main': 'Bitcoin, Dogecoin and Solana are on their main networks: real funds.',
  'test|main|main': 'Bitcoin is on its test network (signet). Dogecoin and Solana are on their main networks: real funds.',
  'main|main|test': 'Solana is on its test network (devnet). Bitcoin and Dogecoin are on their main networks: real funds.',
  'test|main|test': 'Bitcoin and Solana are on their test networks (signet and devnet). Dogecoin is on its main network: real funds.',
};
const ES_SECOND = {
  'main|main|main': 'Bitcoin, Dogecoin y Solana están en sus redes principales: fondos reales.',
  'test|main|main': 'Bitcoin está en su red de prueba (signet). Dogecoin y Solana están en sus redes principales: fondos reales.',
  'main|main|test': 'Solana está en su red de prueba (devnet). Bitcoin y Dogecoin están en sus redes principales: fondos reales.',
  'test|main|test': 'Bitcoin y Solana están en sus redes de prueba (signet y devnet). Dogecoin está en su red principal: fondos reales.',
};
const keyOf = (o) => `${o.bitcoin}|${o.dogecoin}|${o.solana}`;
const enFirst = (label, coin) => `TESTNET — ${label} is a test network: amounts on it are test ${coin}, not real funds.`;
const esFirst = (label, coin) => `RED DE PRUEBA: ${label} es una red de prueba; sus importes son ${coin} de prueba, no fondos reales.`;

/**
 * The safety rule, on English text: the banner says "not real funds" only of
 * the EVM network (in its first sentence, which names it), never "Amounts
 * are test" of the whole screen, and names every family on a main network
 * in a sentence that says "main network" and "real funds".
 */
function truthProblems(text, evm, others) {
  const problems = [];
  if (/Amounts are test/.test(text)) problems.push('says "Amounts are test" of the whole screen');
  const sentences = text.split(/(?<=\.)\s+/);
  const notReal = sentences.filter((s) => /not real funds/.test(s));
  if (notReal.length !== 1 || !notReal[0].includes(evm.label)) problems.push(`"not real funds" is not said of ${evm.label} alone: ${JSON.stringify(notReal)}`);
  for (const [family, s] of Object.entries(others)) {
    const about = sentences.filter((x) => x.includes(FAMILY_NAME[family]));
    if (s === 'main' && !about.some((x) => /main network/.test(x) && /real funds\.$/.test(x) && !/not real funds/.test(x) && !/test network/.test(x.split(FAMILY_NAME[family])[0].slice(-40)))) {
      problems.push(`${FAMILY_NAME[family]} is on its main network and is not named as real funds`);
    }
    if (s === 'test' && !about.some((x) => /test network/.test(x) && x.indexOf(FAMILY_NAME[family]) < x.indexOf('test network'))) {
      problems.push(`${FAMILY_NAME[family]} is on a test network and is not named so`);
    }
  }
  return problems;
}

/** Problems of a banner module's builder (the real one or a mutant), in English. */
function bannerProblems(mod) {
  const problems = [];
  setActiveLanguage('en');
  for (const others of OTHERS) {
    if (mod.scopedTestnetBannerText(EVM_MAINNET, others) !== null) problems.push(`a banner on the EVM main network (${keyOf(others)})`);
    if (mod.scopedTestnetBannerText(CUSTOM_MAIN, others) !== null) problems.push(`a banner on a main network the user added (${keyOf(others)})`);
    for (const evm of [...EVM_TEST_PROFILES, CUSTOM_TEST, CUSTOM_TEST_OTHER_COIN]) {
      const text = mod.scopedTestnetBannerText(evm, others);
      const coin = evm.displaySymbol.replace(/^test /, '');
      const want = `${enFirst(evm.label, coin)} ${EN_SECOND[keyOf(others)]}`;
      if (text !== want) problems.push(`${evm.label} ${keyOf(others)}: ${JSON.stringify(text)}`);
      for (const p of text === null ? ['no banner'] : truthProblems(text, evm, others)) problems.push(`${evm.label} ${keyOf(others)}: ${p}`);
    }
  }
  return problems;
}

console.log('check-network-scope: the banner names its scope (src/i18n/banner.ts scopedTestnetBannerText)');
{
  const problems = bannerProblems(banner);
  check(`no banner on a main EVM network (built-in or added); on each of the ${EVM_TEST_PROFILES.length} built-in test networks and on networks the user added, the exact English for each of the ${OTHERS.length} combinations of Bitcoin, Dogecoin and Solana, which says "not real funds" only of the EVM network and names each family on a main network as real funds`,
    problems.length === 0, problems.slice(0, 4).join('; '));
  setActiveLanguage('es');
  const esWrong = OTHERS.filter((o) => banner.scopedTestnetBannerText(EVM_TEST_PROFILES[0], o) !== `${esFirst(EVM_TEST_PROFILES[0].label, 'ETH')} ${ES_SECOND[keyOf(o)]}`);
  const esCustom = banner.scopedTestnetBannerText(CUSTOM_TEST_OTHER_COIN, OTHERS[0]);
  setActiveLanguage('en');
  check('…the Spanish draft of each combination, and a typed network name and coin put back unchanged',
    esWrong.length === 0 && esCustom === `${esFirst('My Chain', 'XYZ')} ${ES_SECOND['main|main|main']}`, `${esWrong.map(keyOf).join(', ')} ${esCustom}`);
  const mixed = banner.scopedTestnetBannerText(EVM_TEST_PROFILES[0], { bitcoin: 'main', dogecoin: 'test', solana: 'main' });
  check('…a combination with no sentence of its own (a Dogecoin test network, which the app does not have) claims nothing about any card',
    mixed === `${enFirst(EVM_TEST_PROFILES[0].label, 'ETH')} Each Bitcoin, Dogecoin and Solana card says whether its network is a main network with real funds.`, String(mixed));
  check('the rule above fails the old banner ("TESTNET — Sepolia test mode is on. Amounts are test ETH, not real funds.") under main-network cards',
    truthProblems('TESTNET — Sepolia test mode is on. Amounts are test ETH, not real funds.', EVM_TEST_PROFILES[0], OTHERS[0]).length > 0);

  for (const [name, pairs] of [
    ['MB1 the banner says "not real funds" of the whole screen while the cards are on main networks (the old sentence)',
      [["  const first = t('banner.scope.evm', { network: evm.label, symbol: coin });", "  const first = t('banner.testnet', { network: evm.label });"]]],
    ['MB2 Bitcoin on signet, the banner says all three are on main networks', [["  'test|main|main': 'banner.scope.bitcoinTest',", "  'test|main|main': 'banner.scope.othersMain',"]]],
    ['MB3 Bitcoin and Solana on main networks, the banner says Solana is on devnet', [["  'main|main|main': 'banner.scope.othersMain',", "  'main|main|main': 'banner.scope.solanaTest',"]]],
    ['MB4 a banner on the EVM main network', [['  if (!evm.testnet) return null;\n', '']]],
    ['MB5 the second sentence dropped', [['  return `${first} ${t(key)}`;', '  return `${first}`;']]],
  ]) {
    const m = await mutantOf('src/i18n/banner.ts', pairs);
    check(`${name}: built`, Boolean(m.mod), m.reason ?? '');
    let caught = false;
    try {
      caught = m.mod ? bannerProblems(m.mod).length > 0 : false;
    } catch {
      caught = false;
    }
    setActiveLanguage('en');
    check(`${name}: caught`, caught);
  }

  // The mark's words.
  const WANT = { en: ['Main network · real funds', 'Main network, real funds', 'Test network'], es: ['Red principal · fondos reales', 'Red principal, fondos reales', 'Red de prueba'] };
  const marks = {};
  for (const lang of ['en', 'es']) {
    setActiveLanguage(lang);
    marks[lang] = [banner.fundsMarkText('main'), banner.fundsMarkText('main', { spoken: true }), banner.fundsMarkText('test')];
  }
  setActiveLanguage('en');
  check('the mark: "Main network · real funds" (spoken "Main network, real funds") or "Test network"; the Spanish draft likewise',
    JSON.stringify(marks) === JSON.stringify(WANT), JSON.stringify(marks));
  const ids = ['banner.scope.evm', 'banner.scope.othersMain', 'banner.scope.bitcoinTest', 'banner.scope.solanaTest', 'banner.scope.bitcoinSolanaTest',
    'banner.scope.othersMixed', 'network.mark.main', 'network.mark.main.spoken'];
  const noSpanish = ids.filter((id) => typeof appSource.catalogEntry(id).es !== 'string' || appSource.catalogEntry(id).es === appSource.catalogEntry(id).en);
  check(`…each of the ${ids.length} new entries has a Spanish draft of its own`, noSpanish.length === 0, noSpanish.join(', '));
}

// ---------------------------------------------------------------------------
// 3. Where the banner and the marks are drawn
// ---------------------------------------------------------------------------

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Problems of App.tsx's banner (empty when every rule holds). */
function appBannerProblems(q) {
  const problems = [];
  const fn = q.findFunction('App.tsx', 'TestnetBanner');
  const text = norm(fn.node.getText());
  if (!text.includes('const text = scopedTestnetBannerText(evmChain, nonEvmScopes({ testNetwork, solanaDevnet, bitcoinSignet }));')) problems.push('the banner is not built by scopedTestnetBannerText from the EVM profile and nonEvmScopes of the three choices');
  if (!text.includes('const { evmChain, testNetwork, solanaDevnet, bitcoinSignet } = usePrefs();')) problems.push('the three choices are not the preferences\' own');
  if (!text.includes('if (text === null) return null;')) problems.push('a null text is drawn');
  if (/testnetBannerText\(/.test(text)) problems.push('the profile\'s own sentence is still drawn');
  const shown = q.jsxElements('App.tsx', 'Text').filter((e) => e.within === 'TestnetBanner');
  if (shown.length !== 1 || shown[0].childText !== '{text}') problems.push(`the banner draws ${JSON.stringify(shown.map((e) => e.childText))}`);
  return problems;
}

/**
 * Whether an element or one of its JSX ancestors is accessible and its label says the spoken mark. The ancestors are
 * read through a component of the screen's own file that wraps its children (source-query.mjs, parentElement with
 * { throughLocal }), so an accessible element of such a wrapper is seen; an ancestor that is a component of the file
 * which cannot be seen through counts as no label.
 */
function labelledAround(q, el) {
  for (let p = q.parentElement(el, { throughLocal: true }); p; p = q.parentElement(p, { throughLocal: true })) {
    if (p.opaque) return false;
    const label = norm(p.text('accessibilityLabel'));
    const spread = p.spreads?.map(norm).join(' ') ?? '';
    if ((label + spread).includes('fundsMarkText(fundsScope, { spoken: true })') || (label + spread).includes('fundsMarkText(fundsScope, {spoken: true})')) return true;
    if (p.has('accessible') && !p.has('accessibilityLabel') && !spread.includes('accessibilityLabel')) return 'concatenated';
  }
  return false;
}

/** Problems of the marks on Home, Receive and Send. */
function cardMarkProblems(q) {
  const problems = [];
  const CHOICES = 'slotFundsScope(item.chainId, { testNetwork, solanaDevnet, bitcoinSignet })';
  // Home.
  const home = screenParts(q, 'Home');
  const homeScope = declarationsIn(q, home, 'fundsScope').map((d) => norm(d.init));
  if (!homeScope.includes(norm(CHOICES).replace(/\s+/g, ' '))) problems.push(`Home: the card's scope is ${JSON.stringify(homeScope)}`);
  const homePrefs = declarationsIn(q, home, '{ hideAmounts, setHideAmounts, evmChain, sepolia, showFiat, solanaDevnet, bitcoinSignet, testNetwork }');
  if (homePrefs.length !== 1 || norm(homePrefs[0].init) !== 'usePrefs()') problems.push('Home: the three choices are not the preferences\' own');
  const homeMarks = elementsIn(q, home, 'FundsMark');
  const cardMark = homeMarks.filter((e) => e.within === 'renderChainCard');
  if (cardMark.length !== 1 || cardMark[0].text('scope') !== 'fundsScope') problems.push('Home: the chain card does not draw FundsMark with its own scope');
  else if (labelledAround(q, cardMark[0]) !== true) problems.push('Home: the card\'s accessible label does not say the mark');
  const pending = homeMarks.filter((e) => e.within === 'BitcoinSignetPendingCard');
  if (pending.length !== 1 || labelledAround(q, pending[0]) === false) problems.push('Home: the pending Bitcoin signet card does not draw the mark inside its accessible element');
  // The pending card reads its own scope (the Bitcoin slot under the preferences' choices), so the call that
  // draws it stays as it was.
  const pendingFn = functionIn(q, home, 'BitcoinSignetPendingCard');
  const inPending = (d) => d.rel === pendingFn.rel && d.node.getStart() >= pendingFn.node.getStart() && d.node.getEnd() <= pendingFn.node.getEnd();
  const pendingScope = homeScope.length === 0 ? [] : declarationsIn(q, home, 'fundsScope').filter(inPending).map((d) => norm(d.init));
  if (JSON.stringify(pendingScope) !== JSON.stringify(['slotFundsScope(BITCOIN_MAINNET_SLOT, { testNetwork, solanaDevnet, bitcoinSignet })'])) problems.push(`Home: the pending card's scope is ${JSON.stringify(pendingScope)}`);
  const pendingPrefs = declarationsIn(q, home, '{ testNetwork, solanaDevnet, bitcoinSignet }').filter(inPending).map((d) => norm(d.init));
  if (JSON.stringify(pendingPrefs) !== JSON.stringify(['usePrefs()'])) problems.push('Home: the pending card\'s three choices are not the preferences\' own');
  // Receive (no split parts: the route file).
  const receive = ['src/screens/ReceiveScreen.tsx'];
  const receiveScope = declarationsIn(q, receive, 'fundsScope').map((d) => norm(d.init));
  if (JSON.stringify(receiveScope) !== JSON.stringify(['slotFundsScope(route.params.chainId, { testNetwork, solanaDevnet, bitcoinSignet })'])) problems.push(`Receive: the scope is ${JSON.stringify(receiveScope)}`);
  const receivePrefs = declarationsIn(q, receive, '{ evmChain, solanaDevnet, bitcoinSignet, testNetwork }');
  if (receivePrefs.length !== 1 || norm(receivePrefs[0].init) !== 'usePrefs()') problems.push('Receive: the three choices are not the preferences\' own');
  const receiveMarks = elementsIn(q, receive, 'FundsMark');
  if (receiveMarks.length !== 1 || receiveMarks[0].text('scope') !== 'fundsScope' || labelledAround(q, receiveMarks[0]) !== true) problems.push('Receive: the mark is not drawn inside an element whose label says it');
  // Send: the scope of the network of the endpoint this send is made on.
  const send = screenParts(q, 'Send');
  const sendScope = declarationsIn(q, send, 'fundsScope').map((d) => norm(d.init));
  if (JSON.stringify(sendScope) !== JSON.stringify(['network && !isEvmKind ? nonEvmScopeOf(network.chainId) : null'])) problems.push(`Send: the scope is ${JSON.stringify(sendScope)}`);
  const sendNetwork = declarationsIn(q, send, 'network').map((d) => norm(d.init));
  if (!sendNetwork.includes('endpoint?.network')) problems.push(`Send: network is ${JSON.stringify(sendNetwork)}`);
  const sendMarks = elementsIn(q, send, 'FundsMark');
  if (sendMarks.length !== 1 || sendMarks[0].text('scope') !== 'fundsScope' || labelledAround(q, sendMarks[0]) !== true) problems.push('Send: the mark is not drawn inside an element whose label says it');
  // Never behind Hide amounts, on any of the three screens.
  for (const el of [...homeMarks, ...receiveMarks, ...sendMarks]) {
    const guards = guardsOf(q, el.node).map((g) => g.condition);
    if (guards.some((c) => /hideAmounts/.test(c))) problems.push(`${el.rel}:${el.line} the mark sits under ${guards.find((c) => /hideAmounts/.test(c))}`);
  }
  return problems;
}

console.log('check-network-scope: App.tsx draws the scoped banner; Home, Receive and Send draw each card\'s mark from its own network');
{
  const q = appSource;
  const safe = (fn) => {
    try {
      return fn(q);
    } catch (e) {
      return [`the rule threw: ${e && e.message}`];
    }
  };
  const appProblems = safe(appBannerProblems);
  check('App.tsx: the banner is scopedTestnetBannerText of the EVM profile and nonEvmScopes of the preferences\' three choices, drawn as one text, nothing when it is null', appProblems.length === 0, appProblems.join('; '));
  const cardProblems = safe(cardMarkProblems);
  check('Home, Receive and Send: each Bitcoin, Dogecoin and Solana card\'s mark is read from its own network (the slot on Home and Receive, the endpoint on Send), is said in the card\'s accessible label, and is never under Hide amounts',
    cardProblems.length === 0, cardProblems.join('; '));

  // A rule that throws on a mutant is reported by mutantCaught as a failed check with the reason, never as caught.
  const appCaught = (t) => appBannerProblems(t).length > 0;
  const cardsCaught = (t) => cardMarkProblems(t).length > 0;
  for (const [name, edits, caught] of [
    ['MA1 App.tsx draws the profile\'s own sentence again ("Amounts are test ETH, not real funds.")',
      [['App.tsx', 'const text = scopedTestnetBannerText(evmChain, nonEvmScopes({ testNetwork, solanaDevnet, bitcoinSignet }));',
        "const text = testnetBannerText(evmChain.bannerText ?? 'TESTNET — Sepolia test mode is on. Amounts are test ETH, not real funds.');"]], appCaught],
    ['MA2 App.tsx: the banner ignores the Solana and Bitcoin choices', [['App.tsx', 'nonEvmScopes({ testNetwork, solanaDevnet, bitcoinSignet })', 'nonEvmScopes({ testNetwork, solanaDevnet: false, bitcoinSignet: false })']], appCaught],
    ['MH1 Home: the mark taken from the Ethereum profile', [['src/screens/HomeScreen.tsx', 'const fundsScope = slotFundsScope(item.chainId, { testNetwork, solanaDevnet, bitcoinSignet });', "const fundsScope = isEvm ? null : evmChain.testnet ? ('test' as const) : ('main' as const);"]], cardsCaught],
    ['MH2 Home: the mark left out of the card\'s label', [['src/screens/HomeScreen.tsx', "${fundsScope ? `, ${fundsMarkText(fundsScope, { spoken: true })}` : ''}", '']], cardsCaught],
    ['MH3 Home: the mark hidden with the amounts', [['src/screens/HomeScreen.tsx', '              {fundsScope ? <FundsMark scope={fundsScope} /> : null}\n            </View>', '              {fundsScope && !hideAmounts ? <FundsMark scope={fundsScope} /> : null}\n            </View>']], cardsCaught],
    ['MH4 Home: the pending Bitcoin signet card\'s mark taken from the Ethereum profile', [['src/screens/HomeScreen.tsx', 'const fundsScope = slotFundsScope(BITCOIN_MAINNET_SLOT, { testNetwork, solanaDevnet, bitcoinSignet });', "const fundsScope = evmChain.testnet ? ('test' as const) : ('main' as const);"]], cardsCaught],
    ['MR1 Receive: the mark taken from the Ethereum profile', [['src/screens/ReceiveScreen.tsx', 'const fundsScope = slotFundsScope(route.params.chainId, { testNetwork, solanaDevnet, bitcoinSignet });', "const fundsScope = isEvmSlot ? null : evmChain.testnet ? ('test' as const) : ('main' as const);"]], cardsCaught],
    ['MR2 Receive: the mark a stray stop (no label around it)', [['src/screens/ReceiveScreen.tsx', 'accessible accessibilityLabel={`${networkName}, ${fundsMarkText(fundsScope, { spoken: true })}`}', '']], cardsCaught],
    // The labelled element stays around the mark, but a wrapper written in the screen's file puts the mark in an
    // accessible element of its own, without the label, which the label of the element around it no longer covers.
    ['MR3 Receive: the mark moved into a component of the file that groups it in an accessible element without the label',
      [['src/screens/ReceiveScreen.tsx', '<FundsMark scope={fundsScope} />', '<OwnGroup><FundsMark scope={fundsScope} /></OwnGroup>'],
        ['src/screens/ReceiveScreen.tsx', 'export function ReceiveScreen({ route, navigation }: Props) {', 'function OwnGroup({ children }: { children: React.ReactNode }) {\n  return <View accessible>{children}</View>;\n}\n\nexport function ReceiveScreen({ route, navigation }: Props) {']],
      (t) => cardMarkProblems(t).includes('Receive: the mark is not drawn inside an element whose label says it')],
    ['MS1 Send: the mark taken from the Ethereum profile', [['src/screens/SendScreen.tsx', 'const fundsScope = network && !isEvmKind ? nonEvmScopeOf(network.chainId) : null;', "const fundsScope = network && !isEvmKind ? (evmChain.testnet ? ('test' as const) : ('main' as const)) : null;"]], cardsCaught],
    ['MS2 Send: the mark dropped', [['src/screens/SendScreen.tsx', '        {fundsScope ? <FundsMark scope={fundsScope} /> : null}\n', '']], cardsCaught],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, caught));
  }
}

// ---------------------------------------------------------------------------
// 4. The mark itself (src/ui/FundsMark.tsx): its colour and its words follow the scope it is given
// ---------------------------------------------------------------------------

const MARK = 'src/ui/FundsMark.tsx';

/**
 * The value of an expression of FundsMark for one scope: the expression's own
 * text, compiled to JavaScript and run with `scope`, a `theme` whose every
 * colour reads as its own name ("theme.warningText") and a fundsMarkText that
 * returns the arguments it was given. Any other name the expression uses
 * throws, which the caller reports.
 */
function evaluateFor(exprText, scopeValue) {
  const js = ts.transpile(`(${exprText})`, { target: ts.ScriptTarget.ES2022 }).trim().replace(/^["']use strict["'];\s*/, '').replace(/;$/, '');
  const theme = new Proxy({}, { get: (_t, name) => `theme.${String(name)}` });
  const fundsMarkText = (...args) => JSON.stringify(args);
  return new Function('scope', 'theme', 'fundsMarkText', `"use strict"; return ${js};`)(scopeValue, theme, fundsMarkText);
}

/** Problems of the mark (empty when a main network's mark is in warningText, a test network's in testnetFill, with fundsMarkText(scope)). */
function fundsMarkProblems(q) {
  const problems = [];
  const def = q.findFunction(MARK, 'FundsMark');
  const sf = def.node.getSourceFile();
  // The prop: { scope }, under its own name.
  const param = def.node.parameters?.[0];
  const props = param && ts.isObjectBindingPattern(param.name) ? param.name.elements.map((e) => e.getText(sf)) : null;
  if (JSON.stringify(props) !== JSON.stringify(['scope'])) problems.push(`FundsMark's props are ${JSON.stringify(props)}, not { scope }`);
  // theme is the app's theme.
  const themeDecl = [];
  const texts = [];
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === 'theme') themeDecl.push(n.initializer?.getText(sf));
    if ((ts.isJsxElement(n) && n.openingElement.tagName.getText(sf) === 'Text') || (ts.isJsxSelfClosingElement(n) && n.tagName.getText(sf) === 'Text')) texts.push(n);
    ts.forEachChild(n, visit);
  };
  visit(def.node);
  if (JSON.stringify(themeDecl) !== JSON.stringify(['useTheme()'])) problems.push(`theme is ${JSON.stringify(themeDecl)}, not useTheme()`);
  const fromModule = (name) => q.imports(MARK).find((i) => i.local === name && !i.typeOnly)?.module ?? null;
  if (!/^\.\.\/theme$/.test(fromModule('useTheme') ?? '')) problems.push(`useTheme comes from ${fromModule('useTheme')}`);
  if (!/^\.\.\/i18n\/banner(\.ts)?$/.test(fromModule('fundsMarkText') ?? '')) problems.push(`fundsMarkText comes from ${fromModule('fundsMarkText')}`);
  if (texts.length !== 1 || !ts.isJsxElement(texts[0])) {
    problems.push(`FundsMark draws ${texts.length} Text elements (expected one, with its words as children)`);
    return problems;
  }
  const text = texts[0];
  // The colour: the one `color` of the style, for each scope.
  const style = text.openingElement.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'style');
  const colours = [];
  const findColour = (n) => {
    if (ts.isPropertyAssignment(n) && n.name.getText(sf) === 'color') colours.push(n.initializer.getText(sf));
    ts.forEachChild(n, findColour);
  };
  if (style) findColour(style);
  // The stylesheet entry the Text uses carries no colour of its own (which would be the colour where the inline one is absent).
  const sheetColour = /\bcolor\s*:/.test(q.text(MARK).slice(q.text(MARK).indexOf('StyleSheet.create')));
  if (sheetColour) problems.push('the stylesheet of the mark sets a colour of its own');
  if (colours.length !== 1) problems.push(`the mark's style sets ${colours.length} colours (expected one)`);
  else {
    for (const [s, want] of [['main', 'theme.warningText'], ['test', 'theme.testnetFill']]) {
      let got;
      try {
        got = evaluateFor(colours[0], s);
      } catch (e) {
        got = `(${e && e.message})`;
      }
      if (got !== want) problems.push(`a ${s} network's mark is drawn in ${got}, not ${want}`);
    }
  }
  // The words: the Text's one child is fundsMarkText of the scope it was given, in its drawn form (no `spoken`).
  const children = text.children.filter((c) => !(ts.isJsxText(c) && c.getText(sf).trim() === ''));
  if (children.length !== 1 || !ts.isJsxExpression(children[0]) || !children[0].expression) problems.push(`the mark's children are ${JSON.stringify(children.map((c) => c.getText(sf)))}`);
  else {
    for (const s of ['main', 'test']) {
      let got;
      try {
        got = evaluateFor(children[0].expression.getText(sf), s);
      } catch (e) {
        got = `(${e && e.message})`;
      }
      if (got !== JSON.stringify([s])) problems.push(`a ${s} network's mark draws fundsMarkText called with ${got}, not ${JSON.stringify([s])}`);
    }
  }
  return problems;
}

console.log('check-network-scope: the mark draws a main network in the warning text colour and a test network in the test-network colour, with the words of its own scope');
{
  const q = appSource;
  let problems;
  try {
    problems = fundsMarkProblems(q);
  } catch (e) {
    problems = [`the rule threw: ${e && e.message}`];
  }
  check('FundsMark({ scope }): a main network\'s mark is in theme.warningText and a test network\'s in theme.testnetFill (the expression run for each scope), and it draws fundsMarkText(scope) for the scope it was given',
    problems.length === 0, problems.join('; '));
  // The two colours differ in both palettes, so the colour tells the marks apart wherever the words are not read.
  const palette = await import('../src/theme-palette.ts');
  const same = ['lightTheme', 'darkTheme'].filter((n) => palette[n].warningText === palette[n].testnetFill);
  check('…the warning text colour and the test-network colour are different colours in the light and the dark palette', same.length === 0, same.join(', '));
  const markCaught = (t) => fundsMarkProblems(t).length > 0;
  const COLOUR = "color: scope === 'main' ? theme.warningText : theme.testnetFill";
  const WORDS = '{fundsMarkText(scope)}';
  for (const [name, edits] of [
    ['MF1 the two colours swapped', [[MARK, COLOUR, "color: scope === 'main' ? theme.testnetFill : theme.warningText"]]],
    ['MF2 one colour for both (the warning text colour)', [[MARK, COLOUR, 'color: theme.warningText']]],
    ['MF3 one colour for both (the test-network colour)', [[MARK, COLOUR, "color: scope === 'main' ? theme.testnetFill : theme.testnetFill"]]],
    ['MF4 the words taken from the other scope', [[MARK, WORDS, "{fundsMarkText(scope === 'main' ? 'test' : 'main')}"]]],
    ['MF5 the words of a main network on every mark', [[MARK, WORDS, "{fundsMarkText('main')}"]]],
    ['MF6 the spoken form drawn instead of the mark', [[MARK, WORDS, '{fundsMarkText(scope, { spoken: true })}']]],
    ['MF7 a colour set in the stylesheet as well', [[MARK, '    fontWeight: fontWeight.semibold,\n', '    fontWeight: fontWeight.semibold,\n    color: undefined,\n']]],
  ]) {
    check(`${name}: caught`, ...mutantCaught(q, edits, markCaught));
  }
  const m = await mutantOf('src/theme-palette.ts', [["  testnetFill: TESTNET_ORANGE,", "  testnetFill: '#f0c987',"]]);
  check('MF8 the dark palette\'s test-network colour made the warning text colour: built', Boolean(m.mod), m.reason ?? '');
  check('MF8 the dark palette\'s test-network colour made the warning text colour: caught', m.mod ? m.mod.darkTheme.warningText === m.mod.darkTheme.testnetFill : false);
}

console.log(`\ncheck-network-scope: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

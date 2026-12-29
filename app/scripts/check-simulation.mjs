/**
 * Verification for the balance-change preview (phase 6, item 1): the app
 * glue in src/wallet/simulation.ts over the engine's eth_simulateV1-based
 * simulateAssetChanges. Fully offline: a fake JSON-RPC node behind
 * globalThis.fetch answers eth_simulateV1 and the eth_call metadata reads.
 * Nothing is signed or broadcast.
 *
 * There is deliberately no simulation-URL store to check: the preview runs
 * against the active chain's existing node endpoint (config/networks.ts),
 * so no new persisted setting exists that could hold a bad value.
 *
 * Run from app/: node scripts/check-simulation.mjs
 */
import { AbiCoder, getAddress, id, zeroPadValue } from 'ethers';
import {
  APPROVAL_EVENT_TOPIC,
  APPROVAL_FOR_ALL_EVENT_TOPIC,
  EIP7708_TRANSFER_LOG_ADDRESS,
  MAX_UINT256,
  NATIVE_TRANSFER_PSEUDO_ADDRESS,
  TRANSFER_EVENT_TOPIC,
  TRANSFER_SINGLE_EVENT_TOPIC,
  encodeFunctionCall,
  toHex,
} from '@shiba-wallet/chains-evm';
import {
  MAX_METADATA_LOOKUPS,
  describeAssetChanges,
  groupThousands,
  revertedNote,
  runBalancePreview,
  sanitizeSymbol,
  shortAddress,
  simulationTransport,
  skippedLogsNote,
} from '../src/wallet/simulation.ts';
import { USDC_MAINNET } from '../src/wallet/erc20.ts';
import { maskAmount } from '../src/config/prefs.ts';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const PREVIEW_MALFORMED_NOTE = EN_TABLE['preview.malformed'];
const PREVIEW_NO_ENDPOINT_NOTE = EN_TABLE['preview.noEndpoint'];
const PREVIEW_UNSUPPORTED_NOTE = EN_TABLE['preview.unsupported'];

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.log('  FAIL', name, detail !== undefined ? `\n       got: ${JSON.stringify(detail)}` : '');
  }
}

const coder = AbiCoder.defaultAbiCoder();
const ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
const DEX = '0x1111111111111111111111111111111111111111';
const SPENDER = getAddress('0xdef1c0ded9bec7f1a1670819833240f027b25eff');
const USDC = USDC_MAINNET.assetId.reference; // tracked by default on eip155:1
const PEPE = '0x6982508145454Ce325dDbE47a25d4ec3d2311933';
const BROKEN = '0x3333333333333333333333333333333333333333';
const NFT = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
const MAINNET = 'eip155:1';
const SEPOLIA = 'eip155:11155111';
const URL = 'https://fake-node.invalid/rpc';

const topicOf = (a) => zeroPadValue(a, 32).toLowerCase();
const word = (v) => coder.encode(['uint256'], [v]);
const log = (address, topics, data = '0x') => ({ address: address.toLowerCase(), topics, data });
const block = (calls) => [{ number: '0x1', calls }];
const okCall = (logs) => ({ returnData: '0x', gasUsed: '0x5208', status: '0x1', logs });

// Selectors computed by the engine, not pasted.
const SEL_DECIMALS = toHex(encodeFunctionCall('decimals()', []));
const SEL_SYMBOL = toHex(encodeFunctionCall('symbol()', []));
const SEL_NAME = toHex(encodeFunctionCall('name()', []));

/**
 * Fake node. `simulate(params)` returns the eth_simulateV1 JSON-RPC body
 * (result or error) plus an optional HTTP status; eth_call answers token
 * metadata for PEPE and reverts decimals() for BROKEN.
 */
const requests = [];
function installFakeNode(simulate) {
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body });
    const reply = (payload, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ jsonrpc: '2.0', id: body.id, ...payload }),
    });
    if (body.method === 'eth_simulateV1') {
      const { status, ...payload } = simulate(body.params);
      return reply(payload, status ?? 200);
    }
    if (body.method === 'eth_call') {
      const { to, data } = body.params[0];
      const token = to.toLowerCase();
      if (token === PEPE.toLowerCase() || token === USDC.toLowerCase()) {
        const sym = token === PEPE.toLowerCase() ? 'PEPE' : 'SEPUSDC';
        if (data === SEL_DECIMALS) return reply({ result: word(token === PEPE.toLowerCase() ? 18n : 6n) });
        if (data === SEL_SYMBOL) return reply({ result: coder.encode(['string'], [sym]) });
        if (data === SEL_NAME) return reply({ result: coder.encode(['string'], [`${sym} token`]) });
      }
      return reply({ error: { code: 3, message: 'execution reverted' } });
    }
    return reply({ error: { code: -32601, message: 'Method not found' } });
  };
}

const TRACKED = [USDC_MAINNET];
const texts = (lines) => lines.map((l) => l.text);

// ---------------------------------------------------------------- helpers
console.log('check-simulation: formatting helpers');
check('groupThousands whole', groupThousands('3412') === '3,412');
check('groupThousands fraction untouched', groupThousands('1234567.123456') === '1,234,567.123456');
check('groupThousands small', groupThousands('0.1') === '0.1');
check('shortAddress', shortAddress(SPENDER) === '0xDef1…5EfF', shortAddress(SPENDER));
check('sanitizeSymbol strips control chars', sanitizeSymbol('US\nDC‮') === 'USDC');
check('sanitizeSymbol truncates', sanitizeSymbol('A'.repeat(40)) === `${'A'.repeat(16)}…`);
check('sanitizeSymbol empty -> null', sanitizeSymbol('\n\t') === null);
check('masking helper', maskAmount('0.1', true) === '••••' && maskAmount('0.1', false) === '0.1');

// ---------------------------------------------------------------- transport
console.log('check-simulation: transport');
installFakeNode(() => ({ status: 400, error: { code: -32600, message: 'Unsupported method: eth_simulateV1 on ETH_MAINNET' } }));
{
  let error;
  try {
    await simulationTransport(URL)('eth_simulateV1', []);
  } catch (e) {
    error = e;
  }
  check('HTTP 400 JSON-RPC error body kept (code)', error?.code === -32600, error?.message);
  check('HTTP 400 JSON-RPC error body kept (message)', /Unsupported method/.test(error?.message ?? ''));
}
globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new Error('not json'); } });
{
  let error;
  try {
    await simulationTransport(URL)('eth_simulateV1', []);
  } catch (e) {
    error = e;
  }
  check('HTTP 502 without body -> status error', error?.message === 'RPC HTTP error 502 for eth_simulateV1', error?.message);
}

// ---------------------------------------------------------------- native send
console.log('check-simulation: native ETH send');
requests.length = 0;
installFakeNode(() => ({
  result: block([okCall([log(NATIVE_TRANSFER_PSEUDO_ADDRESS, [TRANSFER_EVENT_TOPIC, topicOf(ME), topicOf(DEX)], word(10n ** 17n))])]),
}));
{
  const state = await runBalancePreview({
    url: URL,
    wallet: ME,
    calls: [{ from: ME, to: DEX, value: 10n ** 17n }],
    chainCaip2: MAINNET,
    trackedTokens: TRACKED,
  });
  check('native: ok', state.status === 'ok', state);
  const sim = requests.find((r) => r.body.method === 'eth_simulateV1');
  check('request: method + latest', sim?.body.params[1] === 'latest');
  check('request: traceTransfers true', sim?.body.params[0].traceTransfers === true);
  check('request: no validation key', !('validation' in (sim?.body.params[0] ?? {})));
  check(
    'request: call object',
    JSON.stringify(sim?.body.params[0].blockStateCalls[0].calls[0]) ===
      JSON.stringify({ from: ME, to: DEX, value: '0x16345785d8a0000' }),
    sim?.body.params[0].blockStateCalls,
  );
  const lines = describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'ETH', hidden: false });
  check('native: "You send 0.1 ETH"', JSON.stringify(texts(lines)) === JSON.stringify(['You send 0.1 ETH']), texts(lines));
  check('native: tone out', lines[0]?.tone === 'out');
  const masked = describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'ETH', hidden: true });
  check('native hidden: masked', masked[0]?.text === 'You send •••• ETH', masked[0]?.text);
  const testnet = describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'test ETH', hidden: false });
  check('native: profile symbol', testnet[0]?.text === 'You send 0.1 test ETH');
}

// ---------------------------------------------------------------- EIP-7708
// Since the Glamsterdam upgrade (Sepolia, 2026-10-06) every ETH movement also
// carries the protocol's own Transfer-shaped log from the system address
// 0xff…fe (EIP-7708). The 2026-10-09 rehearsal saw the preview of a 0.002
// test ETH send show a second, bogus row "You send 2000000000000000 raw units
// of token 0xffff…FFfE (decimals unreadable)". Read-only probes the same day
// (packages/chains-evm/test/fixtures/eip7708-sepolia) found three node
// behaviours for one plain transfer under traceTransfers: the protocol log
// only (reth), the 0xeeee… pseudo-log followed by the protocol log (geth
// 1.17.7), and the pseudo-log only (any node before the fork). The preview
// must read ONE native row in every case and never look the address up as a
// token.
console.log('check-simulation: EIP-7708 protocol ETH-transfer logs (Sepolia after Glamsterdam)');
{
  const KERNEL = '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA';
  const amount = 2_000_000_000_000_000n; // 0.002 test ETH, the rehearsal's send
  const pseudo = log(NATIVE_TRANSFER_PSEUDO_ADDRESS, [TRANSFER_EVENT_TOPIC, topicOf(ME), topicOf(KERNEL)], word(amount));
  const proto = log(EIP7708_TRANSFER_LOG_ADDRESS, [TRANSFER_EVENT_TOPIC, topicOf(ME), topicOf(KERNEL)], word(amount));
  const received = log(KERNEL, [id('Received(address,uint256)')], coder.encode(['address', 'uint256'], [ME, amount]));
  const behaviours = {
    'protocol log only (reth)': [proto, received],
    'pseudo-log then protocol log (geth 1.17.7)': [pseudo, proto, received],
    'pseudo-log only (before the fork)': [pseudo, received],
  };
  check('EIP7708_TRANSFER_LOG_ADDRESS is the system address', EIP7708_TRANSFER_LOG_ADDRESS === '0xfffffffffffffffffffffffffffffffffffffffe');
  for (const [name, logs] of Object.entries(behaviours)) {
    requests.length = 0;
    installFakeNode(() => ({ result: block([okCall(logs)]) }));
    const state = await runBalancePreview({
      url: URL,
      wallet: ME,
      calls: [{ from: ME, to: KERNEL, value: amount }],
      chainCaip2: SEPOLIA,
      trackedTokens: [],
    });
    const lines = texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'test ETH', hidden: false }));
    check(`7708 ${name}: exactly one row "You send 0.002 test ETH"`, JSON.stringify(lines) === JSON.stringify(['You send 0.002 test ETH']), lines);
    check(`7708 ${name}: no "raw units of token 0xffff…FFfE" row`, !lines.some((l) => /raw units|0xffff/i.test(l)), lines);
    check(`7708 ${name}: no token metadata read for 0xff…fe`,
      !requests.some((r) => r.body.method === 'eth_call' && r.body.params[0].to.toLowerCase() === EIP7708_TRANSFER_LOG_ADDRESS), requests.map((r) => r.body.method));
    check(`7708 ${name}: one native change, no erc20`, state.changes.filter((c) => c.type === 'native').length === 1 && !state.changes.some((c) => c.type === 'erc20'), state.changes.map((c) => c.type));
  }
}

// ---------------------------------------------------------------- swap
console.log('check-simulation: swap (ETH -> tracked USDC, untracked PEPE, broken token)');
installFakeNode(() => ({
  result: block([
    okCall([
      log(NATIVE_TRANSFER_PSEUDO_ADDRESS, [TRANSFER_EVENT_TOPIC, topicOf(ME), topicOf(DEX)], word(10n ** 18n)),
      log(USDC, [TRANSFER_EVENT_TOPIC, topicOf(DEX), topicOf(ME)], word(3_412_180_000n)),
      log(USDC, [TRANSFER_EVENT_TOPIC, topicOf(DEX), topicOf(ME)], word(1n)), // summed with the above
      log(PEPE, [TRANSFER_EVENT_TOPIC, topicOf(DEX), topicOf(ME)], word(123_456_789n * 10n ** 18n + 5n)),
      log(BROKEN, [TRANSFER_EVENT_TOPIC, topicOf(DEX), topicOf(ME)], word(1_000_000n)),
      log(NFT, [TRANSFER_EVENT_TOPIC, topicOf(ME), topicOf(DEX), word(1234n)]),
      log(NFT, [TRANSFER_SINGLE_EVENT_TOPIC, topicOf(DEX), topicOf(DEX), topicOf(ME)], coder.encode(['uint256', 'uint256'], [7n, 5n])),
      log(USDC, [TRANSFER_EVENT_TOPIC], coder.encode(['address', 'address', 'uint256'], [ME, DEX, 1n])), // non-standard
      log(DEX, [id('Swap(address,uint256)'), topicOf(ME)], word(1n)), // unrelated event
    ]),
  ]),
}));
{
  const state = await runBalancePreview({
    url: URL,
    wallet: ME,
    calls: [{ from: ME, to: DEX, value: 10n ** 18n, data: new Uint8Array([1, 2, 3, 4]) }],
    chainCaip2: MAINNET,
    trackedTokens: TRACKED,
  });
  check('swap: ok', state.status === 'ok', state);
  check('swap: tracked USDC meta from store (no eth_call needed)', state.meta[USDC.toLowerCase()]?.tracked === true);
  check('swap: PEPE meta via eth_call', state.meta[PEPE.toLowerCase()]?.symbol === 'PEPE' && state.meta[PEPE.toLowerCase()]?.decimals === 18);
  check('swap: broken decimals -> null (never guessed)', state.meta[BROKEN.toLowerCase()]?.decimals === null);
  check('swap: skipped non-standard log counted', state.skippedLogs === 1);
  const lines = texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'ETH', hidden: false }));
  const expected = [
    'You send 1 ETH',
    `You send NFT #1234 (${shortAddress(NFT)})`,
    'You receive 3,412.180001 USDC',
    `You receive 123,456,789.000000000000000005 PEPE (untracked token ${shortAddress(PEPE)})`,
    `You receive 1000000 raw units of token ${shortAddress(BROKEN)} (decimals unreadable)`,
    `You receive 5 × NFT #7 (${shortAddress(NFT)})`,
  ];
  check('swap: plain-language lines (exact, grouped, summed)', JSON.stringify(lines) === JSON.stringify(expected), lines);
  const hidden = texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'ETH', hidden: true }));
  check(
    'swap hidden: every amount masked, ids visible',
    JSON.stringify(hidden) ===
      JSON.stringify([
        'You send •••• ETH',
        `You send NFT #1234 (${shortAddress(NFT)})`,
        'You receive •••• USDC',
        `You receive •••• PEPE (untracked token ${shortAddress(PEPE)})`,
        `You receive •••• raw units of token ${shortAddress(BROKEN)} (decimals unreadable)`,
        `You receive •••• × NFT #7 (${shortAddress(NFT)})`,
      ]),
    hidden,
  );
  check('skipped note text', skippedLogsNote(1).startsWith('1 token event used a non-standard format'));
}

// ---------------------------------------------------------------- approvals
console.log('check-simulation: approvals');
installFakeNode(() => ({
  result: block([
    okCall([
      log(USDC, [APPROVAL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER)], word(MAX_UINT256)),
      log(USDC, [APPROVAL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER)], word(12_500_000n)),
      log(USDC, [APPROVAL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER)], word(0n)),
      log(USDC, [APPROVAL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER)], word(MAX_UINT256 - 1n)),
      log(NFT, [APPROVAL_FOR_ALL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER)], word(1n)),
      log(NFT, [APPROVAL_FOR_ALL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER)], word(0n)),
      log(NFT, [APPROVAL_EVENT_TOPIC, topicOf(ME), topicOf(SPENDER), word(42n)]),
      log(NFT, [APPROVAL_EVENT_TOPIC, topicOf(ME), topicOf('0x0000000000000000000000000000000000000000'), word(43n)]),
    ]),
  ]),
}));
{
  const state = await runBalancePreview({
    url: URL,
    wallet: ME,
    calls: [{ from: ME, to: USDC, value: 0n }],
    chainCaip2: MAINNET,
    trackedTokens: TRACKED,
  });
  check('approvals: ok', state.status === 'ok', state);
  const lines = describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'ETH', hidden: false });
  const sp = shortAddress(SPENDER);
  const nft = shortAddress(NFT);
  const expected = [
    [`Approval: ${sp} may spend UNLIMITED USDC`, 'warning'],
    [`Approval: ${sp} may spend up to 12.5 USDC`, 'approval'],
    [`Approval revoked: ${sp} may no longer spend USDC`, 'neutral'],
    [
      `Approval: ${sp} may spend up to ${groupThousands('115792089237316195423570985008687907853269984665640564039457584007913129.639934')} USDC (effectively unlimited)`,
      'warning',
    ],
    [`Approval: ${sp} may transfer ALL your NFTs in ${nft}`, 'warning'],
    [`Approval revoked: ${sp} may no longer transfer your NFTs in ${nft}`, 'neutral'],
    [`Approval: ${sp} may transfer your NFT #42 (${nft})`, 'approval'],
    [`Approval cleared for your NFT #43 (${nft})`, 'neutral'],
  ];
  const got = lines.map((l) => [l.text, l.tone]);
  check('approvals: lines + tones (unlimited flagged as warning)', JSON.stringify(got) === JSON.stringify(expected), got);
  const hidden = texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'ETH', hidden: true }));
  check('approvals hidden: UNLIMITED stays visible', hidden[0] === `Approval: ${sp} may spend UNLIMITED USDC`, hidden[0]);
  check('approvals hidden: finite amount masked', hidden[1] === `Approval: ${sp} may spend up to •••• USDC`, hidden[1]);
}

// ---------------------------------------------------------------- active-chain rule
console.log('check-simulation: Sepolia never borrows mainnet token metadata');
installFakeNode(() => ({
  result: block([okCall([log(USDC, [TRANSFER_EVENT_TOPIC, topicOf(DEX), topicOf(ME)], word(2_000_000n))])]),
}));
{
  requests.length = 0;
  const state = await runBalancePreview({
    url: URL,
    wallet: ME,
    calls: [{ from: ME, to: DEX, value: 0n }],
    chainCaip2: SEPOLIA,
    trackedTokens: TRACKED, // mainnet-only entry at the same address
  });
  check('sepolia: tracked=false for same-address contract', state.meta?.[USDC.toLowerCase()]?.tracked === false, state.meta);
  check('sepolia: metadata read on-chain instead', requests.some((r) => r.body.method === 'eth_call'));
  const lines = texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'test ETH', hidden: false }));
  check('sepolia: labeled untracked with on-chain symbol', lines[0] === `You receive 2 SEPUSDC (untracked token ${shortAddress(USDC)})`, lines);
}

// ---------------------------------------------------------------- metadata cap
console.log('check-simulation: metadata lookup cap');
{
  const many = Array.from({ length: MAX_METADATA_LOOKUPS + 3 }, (_, i) => `0x${(i + 16).toString(16).padStart(40, '0')}`);
  installFakeNode(() => ({
    result: block([okCall(many.map((t) => log(t, [TRANSFER_EVENT_TOPIC, topicOf(DEX), topicOf(ME)], word(1n))))]),
  }));
  requests.length = 0;
  const state = await runBalancePreview({ url: URL, wallet: ME, calls: [{ from: ME, to: DEX }], chainCaip2: MAINNET, trackedTokens: [] });
  const decimalsCalls = requests.filter((r) => r.body.method === 'eth_call' && r.body.params[0].data === SEL_DECIMALS).length;
  check('cap: at most MAX_METADATA_LOOKUPS decimals() reads', decimalsCalls === MAX_METADATA_LOOKUPS, decimalsCalls);
  check('cap: every token still listed (raw units)', state.changes.length === many.length);
}

// ---------------------------------------------------------------- smart account
console.log('check-simulation: smart-account (AA) path');
{
  const SENDER = '0xB8370410CCFc0c8A6069a60ccFBeb6D2e2130fa2';
  installFakeNode(() => ({
    result: block([okCall([log(NATIVE_TRANSFER_PSEUDO_ADDRESS, [TRANSFER_EVENT_TOPIC, topicOf(SENDER), topicOf(DEX)], word(5n * 10n ** 15n))])]),
  }));
  requests.length = 0;
  const state = await runBalancePreview({
    url: URL,
    wallet: SENDER,
    calls: [{ from: SENDER, to: DEX, value: 5n * 10n ** 15n }],
    chainCaip2: SEPOLIA,
    trackedTokens: TRACKED,
  });
  const sim = requests.find((r) => r.body.method === 'eth_simulateV1');
  check('aa: simulated from the smart-account sender', sim?.body.params[0].blockStateCalls[0].calls[0].from === SENDER);
  const lines = texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'test ETH', hidden: false }));
  check('aa: relative to the smart account', lines[0] === 'You send 0.005 test ETH', lines);
}

// ---------------------------------------------------------------- degradation
console.log('check-simulation: honest degradation');
const base = { wallet: ME, calls: [{ from: ME, to: DEX, value: 1n }], chainCaip2: MAINNET, trackedTokens: TRACKED };
{
  const s = await runBalancePreview({ ...base, url: null });
  check('no endpoint -> unavailable note', s.status === 'unavailable' && s.note === PREVIEW_NO_ENDPOINT_NOTE, s);
}
installFakeNode(() => ({ error: { code: -32601, message: 'Method not found' } })); // publicnode's live shape
{
  const s = await runBalancePreview({ ...base, url: URL });
  check('method not found -> unsupported note', s.status === 'unavailable' && s.note === PREVIEW_UNSUPPORTED_NOTE, s);
  check(
    'unsupported note wording',
    PREVIEW_UNSUPPORTED_NOTE === 'Balance-change preview unavailable: this RPC endpoint does not support eth_simulateV1.',
  );
}
installFakeNode(() => ({ status: 400, error: { code: -32600, message: 'Unsupported method: eth_simulateV1 on ETH_MAINNET' } }));
{
  const s = await runBalancePreview({ ...base, url: URL });
  check('HTTP 400 "Unsupported method" -> unsupported note', s.status === 'unavailable' && s.note === PREVIEW_UNSUPPORTED_NOTE, s);
}
installFakeNode(() => ({ result: { not: 'an array' } }));
{
  const s = await runBalancePreview({ ...base, url: URL });
  check('malformed -> malformed note', s.status === 'unavailable' && s.note === PREVIEW_MALFORMED_NOTE, s);
}
installFakeNode(() => ({ error: { code: -38014, message: 'insufficient funds for gas * price + value: have 0 want 1' } }));
{
  const s = await runBalancePreview({ ...base, url: URL });
  check('other RPC error -> error with message', s.status === 'error' && /insufficient funds/.test(s.message), s);
}
installFakeNode(() => ({
  result: block([
    {
      returnData: '0x',
      logs: [],
      gasUsed: '0x8da9',
      status: '0x0',
      error: {
        code: 3,
        message: 'execution reverted: ERC20: transfer amount exceeds balance',
        data: '0x08c379a0' + coder.encode(['string'], ['ERC20: transfer amount exceeds balance']).slice(2),
      },
    },
  ]),
}));
{
  const s = await runBalancePreview({ ...base, url: URL });
  check('revert -> reverted with decoded reason', s.status === 'reverted' && s.reason === 'reverted: ERC20: transfer amount exceeds balance', s);
  check('reverted note mentions the fee', /apart from the network fee/.test(revertedNote('x')));
}
globalThis.fetch = async () => {
  throw new TypeError('Network request failed');
};
{
  const s = await runBalancePreview({ ...base, url: URL });
  check('network failure -> error, never throws', s.status === 'error' && s.message === 'Network request failed', s);
}
installFakeNode(() => ({ result: block([okCall([])]) }));
{
  const s = await runBalancePreview({ ...base, url: URL });
  const lines = describeAssetChanges(s.changes, s.meta, { nativeSymbol: 'ETH', hidden: false });
  check('no wallet-relevant events -> no lines', s.status === 'ok' && lines.length === 0);
}

// ------------------------------------------------- rebasing token note
// Phase 18 polish: a preview row whose token is a KNOWN rebasing token on the
// chain the preview ran on (Lido's stETH; tokens.ts KNOWN_STAKING_TOKENS)
// carries tokens.ts REBASING_TOKEN_NOTE under it. The row's text is
// unchanged. The live stake of 2026-10-11 (block 11889090) minted
// 999,999,999,999,999 stETH for 0.001 test ETH: the case below.
console.log('check-simulation: the rebasing note under a stETH row (phase 18)');
{
  const { REBASING_TOKEN_NOTE } = await import('../src/wallet/tokens.ts');
  const SEPOLIA = 'eip155:11155111';
  const STETH = '0x3e3FE7dBc6B4C189E7128855dD526361c49b40Af'; // Lido stETH on Ethereum Sepolia (lidofinance/docs 140c583d)
  const WSTETH = '0xB82381A3fBD3FaFA77B3a7bE693342618240067b';
  const native = { type: 'native', callIndex: 0, direction: 'out', from: ME, to: STETH, amount: 1_000_000_000_000_000n };
  const minted = { type: 'erc20', callIndex: 0, direction: 'in', token: STETH, from: '0x0000000000000000000000000000000000000000', to: ME, amount: 999_999_999_999_999n };
  const meta = { [STETH.toLowerCase()]: { symbol: 'stETH', decimals: 18, tracked: true } };
  const lines = describeAssetChanges([native, minted], meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA });
  check('stETH stake: the rows read exactly as before',
    JSON.stringify(texts(lines)) === JSON.stringify(['You send 0.001 test ETH', 'You receive 0.000999999999999999 stETH']), texts(lines));
  check('stETH stake: the stETH row carries the rebasing note', lines[1]?.note === REBASING_TOKEN_NOTE, lines[1]);
  check('the note text', REBASING_TOKEN_NOTE === 'Rebasing token: the balance changes by itself; the preview can be off by a wei or two.');
  check('stETH stake: the native row carries no note (no key at all)', !('note' in lines[0]), lines[0]);
  const out = describeAssetChanges([{ ...minted, direction: 'out', from: ME, to: WSTETH }], meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA });
  check('stETH sent (wrap): the outgoing row carries the note too', out[0]?.text === 'You send 0.000999999999999999 stETH' && out[0]?.note === REBASING_TOKEN_NOTE, out);
  const hidden = describeAssetChanges([minted], meta, { nativeSymbol: 'test ETH', hidden: true, chainCaip2: SEPOLIA });
  check('Hide amounts: amount masked, note still shown', hidden[0]?.text === 'You receive •••• stETH' && hidden[0]?.note === REBASING_TOKEN_NOTE, hidden);
  const wst = describeAssetChanges([{ ...minted, token: WSTETH }], { [WSTETH.toLowerCase()]: { symbol: 'wstETH', decimals: 18, tracked: true } }, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA });
  check('wstETH (not rebasing): no note', wst.length === 1 && !('note' in wst[0]), wst);
  const otherChain = describeAssetChanges([minted], meta, { nativeSymbol: 'ETH', hidden: false, chainCaip2: 'eip155:1' });
  check('the same address on another chain: no note (the whole address on that exact chain)', !('note' in otherChain[0]), otherChain);
  const noChain = describeAssetChanges([minted], meta, { nativeSymbol: 'test ETH', hidden: false });
  check('no chain given (older callers): no note', !('note' in noChain[0]), noChain);
  const lookalike = describeAssetChanges([{ ...minted, token: `${STETH.slice(0, -1)}B` }], {}, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA });
  check('a look-alike contract (last digit changed): no note', !('note' in lookalike[0]), lookalike);
  const approval = describeAssetChanges([{ type: 'erc20-approval', callIndex: 0, token: STETH, owner: ME, spender: WSTETH, amount: 500_000_000_000_000n, unlimited: false }], meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA });
  check('an stETH approval row: no note (no balance moves)', approval.length === 1 && approval[0].text.startsWith('Approval: ') && !('note' in approval[0]), approval);
  // The card renders it (React Native; source check).
  const { readFileSync } = await import('node:fs');
  const card = readFileSync(new globalThis.URL('../src/components/BalanceChangePreview.tsx', import.meta.url), 'utf8');
  const cardOk = (src) =>
    /describeAssetChanges\(state\.changes, state\.meta, \{[\s\S]{0,300}chainCaip2: evmChain\.caip2,[\s\S]{0,40}\}\)/.test(src) &&
    src.includes("{line.note ? <Text style={[styles.muted, { color: theme.textMuted }]}>{line.note}</Text> : null}");
  check('BalanceChangePreview passes the active chain and renders the note under its row', cardOk(card));
  check('mutant caught: the card without the chain', !cardOk(card.replace('            chainCaip2: evmChain.caip2,\n', '')));

  // Phase 19 item 4: the Staking confirm already shows the fuller stETH note
  // (staking.ts STETH_REBASING_NOTE), so it asks the preview for rows
  // without the short one; every other caller keeps it (the default).
  const quiet = describeAssetChanges([native, minted], meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA, rowNotes: false });
  check('rowNotes: false — the same rows, and no rebasing note on the stETH row',
    JSON.stringify(texts(quiet)) === JSON.stringify(texts(lines)) && quiet.every((l) => !('note' in l)), quiet);
  const explicitOn = describeAssetChanges([native, minted], meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: SEPOLIA, rowNotes: true });
  check('…rowNotes: true and an absent rowNotes both keep the note (the default for every other screen)',
    explicitOn[1]?.note === REBASING_TOKEN_NOTE && lines[1]?.note === REBASING_TOKEN_NOTE);
  const rowNotesOk = (src) =>
    src.includes('  rowNotes = true,\n}: {') &&
    /describeAssetChanges\(state\.changes, state\.meta, \{[\s\S]{0,300}chainCaip2: evmChain\.caip2,\s*rowNotes,\s*\}\)/.test(src) &&
    src.includes('[state, evmChain.displaySymbol, evmChain.caip2, hideAmounts, rowNotes],');
  check('BalanceChangePreview takes rowNotes (default true) and hands it to describeAssetChanges (source)', rowNotesOk(card));
  check('…mutant caught: the card ignoring the prop', !rowNotesOk(card.replace('            rowNotes,\n', '')));
  check('…mutant caught: the prop defaulting to false', !rowNotesOk(card.replace('  rowNotes = true,\n}: {', '  rowNotes = false,\n}: {')));
  // Only the Staking screen turns it off.
  const { readdirSync } = await import('node:fs');
  const srcRoot = new globalThis.URL('../src/', import.meta.url);
  const offenders = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const u = new globalThis.URL(e.name + (e.isDirectory() ? '/' : ''), dir);
      if (e.isDirectory()) walk(u);
      else if (/\.tsx?$/.test(e.name) && /rowNotes=\{/.test(readFileSync(u, 'utf8')) && !u.pathname.endsWith('/screens/StakingScreen.tsx')) offenders.push(u.pathname);
    }
  };
  walk(srcRoot);
  check('…no screen other than Staking passes rowNotes (everywhere else the row note stays)', offenders.length === 0, offenders);
}

// Phase 20 item 0 finding 7: the Hoodi stake preview called Lido's stETH
// "untracked token 0x3508…176a" although the wallet pins it
// (tokens.ts KNOWN_STAKING_TOKENS). Shapes of the live in-app stake (block
// 3,799,786: 0.01 test ETH in, 9,999,999,999,999,999 stETH minted) and of the
// withdrawal request (block 3,799,852: stETH to the queue, Approval to 0).
console.log('check-simulation: pinned staking tokens are named by symbol (phase 20)');
{
  const { resolveTokenMeta } = await import('../src/wallet/simulation.ts');
  const PINNED_STAKING_TOKEN_TAG = EN_TABLE['preview.token.pinnedStaking'];
  const HOODI = 'eip155:560048';
  const H_STETH = '0x3508A952176b3c15387C97BE809eaffB1982176a';
  const H_QUEUE = '0xfe56573178f1bcdf53F01A6E9977670dcBBD9186';
  const ZERO = '0x0000000000000000000000000000000000000000';
  requests.length = 0;
  installFakeNode(() => ({
    result: block([okCall([
      log(NATIVE_TRANSFER_PSEUDO_ADDRESS, [TRANSFER_EVENT_TOPIC, topicOf(ME), topicOf(H_STETH)], word(10_000_000_000_000_000n)),
      log(H_STETH, [TRANSFER_EVENT_TOPIC, topicOf(ZERO), topicOf(ME)], word(9_999_999_999_999_999n)),
    ])]),
  }));
  const state = await runBalancePreview({ url: URL, wallet: ME, calls: [{ from: ME, to: H_STETH, value: 10_000_000_000_000_000n }], chainCaip2: HOODI, trackedTokens: [] });
  const lines = state.status === 'ok' ? texts(describeAssetChanges(state.changes, state.meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: HOODI, rowNotes: false })) : [];
  check('Hoodi stake: "You receive 0.009999999999999999 stETH (pinned staking token)", not "untracked token"',
    JSON.stringify(lines) === JSON.stringify(['You send 0.01 test ETH', 'You receive 0.009999999999999999 stETH (pinned staking token)']), lines);
  check('…its symbol and decimals come from the pinned table: no eth_call to the token', !requests.some((r) => r.body.method === 'eth_call'), requests.map((r) => r.body.method));
  check('the tag text', PINNED_STAKING_TOKEN_TAG === '(pinned staking token)');
  const reqChanges = [
    { type: 'erc20-approval', callIndex: 0, token: H_STETH, owner: ME, spender: H_QUEUE, amount: 0n, unlimited: false },
    { type: 'erc20', callIndex: 0, direction: 'out', token: H_STETH, from: ME, to: H_QUEUE, amount: 5_000_000_000_000_000n },
    { type: 'erc721', callIndex: 0, direction: 'in', token: H_QUEUE, from: ZERO, to: ME, tokenId: 5329n },
  ];
  const reqMeta = await resolveTokenMeta(reqChanges, { url: URL, chainCaip2: HOODI, trackedTokens: [] });
  const reqLines = texts(describeAssetChanges(reqChanges, reqMeta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: HOODI, rowNotes: false }));
  check('Hoodi withdrawal request: the stETH sent, the NFT and the revoked approval name stETH as pinned',
    JSON.stringify(reqLines) === JSON.stringify([
      'You send 0.005 stETH (pinned staking token)',
      `You receive NFT #5329 (${shortAddress(H_QUEUE)})`,
      `Approval revoked: ${shortAddress(H_QUEUE)} may no longer spend stETH (pinned staking token)`,
    ]), reqLines);
  const tracked = await resolveTokenMeta(reqChanges, {
    url: URL, chainCaip2: HOODI,
    trackedTokens: [{ kind: 'fungible', assetId: { chainId: HOODI, namespace: 'erc20', reference: H_STETH }, symbol: 'stETH', name: 'Liquid staked Ether 2.0', decimals: 18 }],
  });
  check('a tracked stETH keeps the plain symbol (tracked wins)', tracked[H_STETH.toLowerCase()]?.tracked === true && !tracked[H_STETH.toLowerCase()]?.pinned &&
    texts(describeAssetChanges([reqChanges[1]], tracked, { nativeSymbol: 'test ETH', hidden: false }))[0] === 'You send 0.005 stETH');
  requests.length = 0;
  const lookalike = `${H_STETH.slice(0, -1)}b`;
  const other = await resolveTokenMeta([{ ...reqChanges[1], token: lookalike }], { url: URL, chainCaip2: HOODI, trackedTokens: [] });
  check('a look-alike address (last digit changed) is not pinned', other[lookalike.toLowerCase()]?.pinned !== true && requests.some((r) => r.body.method === 'eth_call'));
  const otherChain = await resolveTokenMeta([reqChanges[1]], { url: URL, chainCaip2: 'eip155:11155111', trackedTokens: [] });
  check('Hoodi’s stETH address on another chain is not pinned there', otherChain[H_STETH.toLowerCase()]?.pinned !== true);
}

// Pass p26-emu2 finding 6: the Lend previews called Aave's aToken "untracked token
// 0x460b…1216". The pinned lending reserve's aToken (the engine's
// LENDING_DEPLOYMENTS, Arbitrum Sepolia) is named "aArbSepUSDC (pinned lending
// token)" on exactly its chain, from the table, with no eth_call. The shape of
// the live supply (block 327753539: 100,000 USDC to the pool's aToken,
// 100,000 aArbSepUSDC minted to Account 1).
console.log('check-simulation: the pinned lending token is named by symbol (pass p26-emu2 finding 6)');
{
  const sim = await import('../src/wallet/simulation.ts');
  const { LENDING_DEPLOYMENTS } = await import('@shiba-wallet/chains-evm');
  const { mkdirSync, rmSync, writeFileSync, readFileSync } = await import('node:fs');
  const { dirname, join, resolve } = await import('node:path');
  const { pathToFileURL, fileURLToPath } = await import('node:url');
  const ARB = 'eip155:421614';
  const dep = LENDING_DEPLOYMENTS[ARB];
  const A_TOKEN = dep.aToken.address;
  const USDC_ARB = dep.asset.address;
  const ZERO = '0x0000000000000000000000000000000000000000';
  const trackedUsdc = [{ kind: 'fungible', assetId: { chainId: ARB, namespace: 'erc20', reference: USDC_ARB }, symbol: 'USDC', name: 'USD Coin', decimals: 6 }];
  const supply = [
    { type: 'erc20', callIndex: 0, direction: 'out', token: USDC_ARB, from: ME, to: A_TOKEN, amount: 100_000n },
    { type: 'erc20', callIndex: 0, direction: 'in', token: A_TOKEN, from: ZERO, to: ME, amount: 100_000n },
  ];
  requests.length = 0;
  const meta = await sim.resolveTokenMeta(supply, { url: URL, chainCaip2: ARB, trackedTokens: trackedUsdc });
  const lines = texts(describeAssetChanges(supply, meta, { nativeSymbol: 'test ETH', hidden: false, chainCaip2: ARB }));
  check('Arbitrum Sepolia supply: "You receive 0.1 aArbSepUSDC (pinned lending token)", not "untracked token 0x460b…1216"',
    JSON.stringify(lines) === JSON.stringify(['You send 0.1 USDC', 'You receive 0.1 aArbSepUSDC (pinned lending token)']), lines);
  check('…symbol and decimals from the engine’s table (aArbSepUSDC, 6), no eth_call to the token, and not marked as a staking token',
    dep.aToken.symbol === 'aArbSepUSDC' && meta[A_TOKEN.toLowerCase()]?.pinnedLending === true && meta[A_TOKEN.toLowerCase()]?.pinned !== true &&
      meta[A_TOKEN.toLowerCase()]?.decimals === 6 && !requests.some((r) => r.body.method === 'eth_call'), requests.map((r) => r.body.method));
  check('the tag text', EN_TABLE['preview.token.pinnedLending'] === '(pinned lending token)');
  const withdrawAll = [{ type: 'erc20', callIndex: 0, direction: 'out', token: A_TOKEN, from: ME, to: ZERO, amount: 100_000n }];
  check('a withdrawal sends the pinned aToken by name',
    texts(describeAssetChanges(withdrawAll, await sim.resolveTokenMeta(withdrawAll, { url: URL, chainCaip2: ARB, trackedTokens: [] }), { nativeSymbol: 'test ETH', hidden: false }))[0] === 'You send 0.1 aArbSepUSDC (pinned lending token)');
  const tracked = await sim.resolveTokenMeta(withdrawAll, { url: URL, chainCaip2: ARB, trackedTokens: [{ kind: 'fungible', assetId: { chainId: ARB, namespace: 'erc20', reference: A_TOKEN }, symbol: 'aArbSepUSDC', name: 'aToken', decimals: 6 }] });
  check('a tracked aToken keeps the plain symbol (tracked wins)', tracked[A_TOKEN.toLowerCase()]?.tracked === true && tracked[A_TOKEN.toLowerCase()]?.pinnedLending !== true);
  requests.length = 0;
  const lookalike = `${A_TOKEN.slice(0, -1)}7`;
  const other = await sim.resolveTokenMeta([{ ...withdrawAll[0], token: lookalike }], { url: URL, chainCaip2: ARB, trackedTokens: [] });
  check('a look-alike address (last digit changed) is not pinned (its metadata is read from the chain)', other[lookalike.toLowerCase()]?.pinnedLending !== true && requests.some((r) => r.body.method === 'eth_call'));
  const otherChain = await sim.resolveTokenMeta(withdrawAll, { url: URL, chainCaip2: 'eip155:11155111', trackedTokens: [] });
  check('the aToken’s address on another chain is not pinned there', otherChain[A_TOKEN.toLowerCase()]?.pinnedLending !== true);
  // Mutant: the chain dropped — the Arbitrum Sepolia table would label any chain's contract at that address.
  const here = dirname(fileURLToPath(import.meta.url));
  const srcPath = join(here, '..', 'src', 'wallet', 'simulation.ts');
  const original = readFileSync(srcPath, 'utf8');
  const from = 'const lendingAToken = tracked || pinned ? undefined : lendingDeploymentFor(options.chainCaip2)?.aToken;';
  check('mutation anchor present (the lending aToken lookup by chain)', original.includes(from));
  const dir = join(here, `.mutants-simulation-lending-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  try {
    const file = join(dir, 'simulation.ts');
    writeFileSync(file, original.replace(from, "const lendingAToken = tracked || pinned ? undefined : lendingDeploymentFor('eip155:421614')?.aToken;")
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(dirname(srcPath), spec)).href}'`));
    const m = await import(pathToFileURL(file).href);
    const mm = await m.resolveTokenMeta(withdrawAll, { url: URL, chainCaip2: 'eip155:11155111', trackedTokens: [] });
    check('M-lend caught: a lookup that ignores the chain pins the address on Sepolia too (the check above would fail)', mm[A_TOKEN.toLowerCase()]?.pinnedLending === true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Phase 24 (the masked-amount follow-up to pass p24-solhist finding 1): under
// Hide amounts a preview row such as "You send •••• USDC" was spoken
// "You send 4 Bullet USDC". The card's row Texts now carry a spoken label
// with the mask in words (a11y.ts maskedSpokenProps), only when masked. A
// warning row is always spoken "Warning: " and its line (spokenWarningText,
// which also puts the mask in words), so the "⚠" glyph is not read aloud.
console.log('check-simulation: masked preview rows are spoken "(amount hidden)" (phase 24)');
{
  const a11y = await import('../src/a11y.ts');
  const { readFileSync } = await import('node:fs');
  const T = '0x5555555555555555555555555555555555555555';
  const metaM = { [T.toLowerCase()]: { symbol: 'USDC', decimals: 6, tracked: true } };
  const changes = [
    { type: 'native', callIndex: 0, direction: 'out', from: ME, to: DEX, amount: 1_000_000_000_000_000n },
    { type: 'erc20', callIndex: 0, direction: 'in', token: T, from: DEX, to: ME, amount: 1_500_000n },
    { type: 'erc1155', callIndex: 0, direction: 'in', token: NFT, from: DEX, to: ME, tokenId: 7n, amount: 3n },
    { type: 'erc20-approval', callIndex: 0, token: T, owner: ME, spender: SPENDER, amount: 2_000_000n, unlimited: false },
    { type: 'erc20-approval', callIndex: 0, token: T, owner: ME, spender: SPENDER, amount: 2n ** 255n, unlimited: false },
  ];
  const opts = (hidden) => ({ nativeSymbol: 'ETH', hidden });
  const hidden = describeAssetChanges(changes, metaM, opts(true));
  const shown = describeAssetChanges(changes, metaM, opts(false));
  // What the card hands to the Text: the line itself, or "⚠ " + the line on a warning row.
  const asShown = (l) => (l.tone === 'warning' ? `⚠ ${l.text}` : l.text);
  // What the card gives a screen reader: an ordinary row's label from
  // maskedSpokenProps (only when masked); a warning row's from
  // spokenWarningText ("Warning: " and the line, the mask in words), always.
  const spokenOf = (l) => (l.tone === 'warning' ? a11y.spokenWarningText(l.text) : a11y.maskedSpokenProps(l.text).accessibilityLabel);
  const spoken = hidden.map(spokenOf);
  check('with Hide amounts on every row holding an amount carries a mask (the rows under test)',
    hidden.length === 5 && hidden.every((l) => l.text.includes(a11y.AMOUNT_MASK)), texts(hidden));
  check('…and each is spoken with "(amount hidden)" and never "••••"',
    spoken.every((x) => typeof x === 'string' && x.includes('(amount hidden)') && !x.includes('••••')), spoken);
  check('…exactly: "You send (amount hidden) ETH", "You receive (amount hidden) USDC", "You receive (amount hidden) × NFT #7 (…)"',
    spoken[0] === 'You send (amount hidden) ETH' && spoken[1] === 'You receive (amount hidden) USDC' &&
      spoken[2] === `You receive (amount hidden) × NFT #7 (${shortAddress(NFT)})`, spoken);
  check('…the effectively-unlimited warning row is spoken "Warning: " instead of the glyph, with the mask in words',
    spoken[4] === `Warning: Approval: ${shortAddress(SPENDER)} may spend up to (amount hidden) USDC (effectively unlimited)`, spoken[4]);
  check('with Hide amounts off no ordinary row gets a label of its own (read exactly as before), and the warning row is spoken "Warning: " and its line',
    shown.every((l) => l.tone === 'warning' ? spokenOf(l) === `Warning: ${l.text}` : Object.keys(a11y.maskedSpokenProps(asShown(l))).length === 0) &&
      shown.some((l) => l.tone === 'warning'), shown);
  check('…and the visible rows differ only by the mask', JSON.stringify(texts(hidden)) !== JSON.stringify(texts(shown)) &&
    hidden.every((l, i) => !shown[i].text.includes('••••') && l.tone === shown[i].tone));
  const card = readFileSync(new globalThis.URL('../src/components/BalanceChangePreview.tsx', import.meta.url), 'utf8');
  const WARN = '<Text accessibilityLabel={spokenWarningText(text)} style={[styles.line, styles.bold, { color: theme.warningText }]}>⚠ {text}</Text>';
  const LINE = '<Text {...maskedSpokenProps(text)} style={[styles.line, { color }]}>{text}</Text>';
  const pin = (src) => src.includes("import { maskedSpokenProps, spokenWarningText } from '../a11y';") && src.includes(WARN) && src.includes(LINE);
  check('BalanceChangePreview spreads maskedSpokenProps on the ordinary row Text, and names the warning row with spokenWarningText of its line, the glyph shown but not spoken (source)', pin(card));
  check('…mutant caught: the ordinary row without the helper',
    !pin(card.replace(LINE, '<Text style={[styles.line, { color }]}>{text}</Text>')));
  check('…mutant caught: the warning row without its spoken label (the glyph read aloud again)',
    !pin(card.replace(WARN, '<Text style={[styles.line, styles.bold, { color: theme.warningText }]}>⚠ {text}</Text>')));
  check('…mutant caught: the warning row back on maskedSpokenProps of the glyph and the line',
    !pin(card.replace(WARN, '<Text {...maskedSpokenProps(`⚠ ${text}`)} style={[styles.line, styles.bold, { color: theme.warningText }]}>⚠ {text}</Text>')));
}

console.log(`\ncheck-simulation: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

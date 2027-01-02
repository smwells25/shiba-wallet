// Exercises the app's ERC-4337 smart-account glue (src/wallet/aa.ts)
// end-to-end with FAKE transports only — no network access, nothing is
// signed against a live chain, nothing is broadcast. Mirrors the fake
// transport style of packages/chains-evm/test/smart-account.test.ts.
//
// Covered: config store round-trip (save/clear/corrupt fallback), factory
// verification accept + every reject case (the exact aa-smoke.mjs checks),
// bundler verification accept/reject, counterfactual address resolution
// through the spec's getAddress, the full stub -> estimate -> sign -> send
// pipeline producing a userOpHash, receipt polling, and the defensive
// receipt-shape summarizer.
//
// Like check-tokens.mjs, it imports the actual TypeScript modules the app
// runs via Node's native type stripping. Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-aa.mjs
//
// The owner key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), whose addresses are public knowledge.

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { ENTRYPOINT_V07, selector, toHex } from '@shiba-wallet/chains-evm';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AA_FUNDING_TITLE,
  AA_ESTIMATE_RETRIES,
  AA_IMPOSSIBLE_ESTIMATE_TITLE,
  AA_IMPOSSIBLE_ESTIMATE_SENTENCE,
  isImpossibleGasEstimateError,
  aaCanPaySelf,
  aaFeeFromBalance,
  aaMaxAdjustmentSentence,
  prepareAaCalls,
  AA_MAX_TRIM_ROUNDS,
  aaFundingMessage,
  aaEstimateFundingMessage,
  AaFundingError,
  QUOTE_FAILED_TITLE,
  aaSendApprovalPrompt,
  addAaConfigChangedListener,
  bundlerVerifiedLine,
  subscribeAaStateChanges,
  describeAaError,
  retitleQuoteFailure,
  applyPriorityFeeFloor,
  bundlerPriorityFeeFloor,
  bundlerFeeFloor,
  quoteFeesOverFloor,
  withFeeFloorHeadroom,
  feeFloorShortfall,
  signedFeeGuard,
  AA_GAS_ESTIMATE_MARGIN_PERCENT,
  aaGasEstimateMarginPercentFor,
  withAaGasEstimateMargin,
  aaQuoteGasFromEstimate,
  aaWorstCaseSentence,
  aaQuoteSpendInput,
  isBundlerFeeFloorRefusal,
  AaFeeRoseError,
  AA_FEE_ROSE_TITLE,
  AA_GAS_GREW_TITLE,
  AA_REVIEW_AGAIN_TITLE,
  aaSelfPaidFeeSentence,
  aaQuoteHasPrePromptEstimate,
  aaPreCheckedEstimateFor,
  carryPrePromptEstimate,
  registerPrePromptEstimate,
  checkAaQuoteBeforeApproval,
  AA_FEE_FLOOR_HEADROOM_PERCENT,
  AA_QUOTE_ALREADY_USED,
  maskUrlForDisplay,
  clearAaBundlerUrl,
  clearAaFactory,
  clearAaPaymaster,
  AA_MAX_PROBE_VALUE_WEI,
  maxAaSend,
  maxAaSendDetails,
  setAaPaymaster,
  verifyAaPaymaster,
  paymasterProbeTransport,
  createAaClient,
  getAaConfig,
  isAaConfigured,
  hasCompleteAaSettings,
  prepareAaSend,
  sendAa,
  setAaBundlerUrl,
  setAaFactory,
  setAaKernelFactory,
  summarizeAaReceipt,
  verifyAaFactory,
  waitForAaReceipt,
  exactAmountText,
  sendApprovalPromptTitle,
  sendFormTokenFeeSentence,
  tokenGasThroughPhrase,
} from '../src/wallet/aa.ts';
import { EVM_CHAIN_ID, describeSendError, minimumFeeRehearsalArmed, setMinimumFeeRehearsal } from '../src/wallet/send.ts';
import { addAaOperationSentListener } from '../src/wallet/aa.ts';
// Pass p28-emu2: which estimate an accepted operation's gas limits came from.
import { aaGasEstimateField, aaGasStandInSentence, aaGasStandInUsed, submitWithPendingRecord } from '../src/wallet/aa.ts';
// The funnel takes, for each submission, the lane guard's answer (aa-submit.ts AaLaneDecision, made by
// assertAaLaneFree and accepted once). The checks that call submitWithPendingRecord directly ask the guard about a
// lane on which nothing is recorded, so the answer comes without a single read; `mod` is the module (or mutant copy)
// whose funnel will take it.
import { assertAaLaneFree } from '../src/wallet/aa.ts';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const AA_DEPOSIT_NOTE = EN_TABLE['aa.deposit.note'];
const AA_SELF_PAID_FEE_SENTENCE = EN_TABLE['aa.fee.selfPaid'];

const NO_READ = async () => {
  throw new Error('no read expected');
};
const laneDecision = (mod = { assertAaLaneFree }) =>
  mod.assertAaLaneFree({ chain: 'eip155:999999', sender: '0x' + 'de'.repeat(20), key: 0n, node: NO_READ, bundler: NO_READ });
import { statedFeeMinimumScope as aaStatedFeeMinimumScope } from '../src/wallet/aa.ts';
import { loadPendingRegistry, pendingUserOpRecorder } from '../src/wallet/pending-transactions.ts';
import { formatUnits, parseUnits } from '../src/wallet/balances.ts';
import {
  flushSpendingWrites,
  installSpendingRecorder,
  listSpendRecords,
  saveSpendingPolicy,
} from '../src/wallet/spending-policy.ts';
import { EVM_BASE_SEPOLIA, EVM_SEPOLIA } from '../src/config/evm-chain.ts';
import { check, failed, passed, valueReexportSpecifiers, writeModuleCopies } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';

// The English of a string-table entry (src/i18n/en.ts read by structure), with its placeholders filled:
// the sentences of wallet/broadcast-outcome.ts live only in the table.
const catalogEnglish = (key, params) => appSource.catalogText(key, 'en', params);
import { branchesIn, callSites, callsUnder, catchAround, elementsIn, functionIn, inOrder, mutantCaught, partHolding, partsText, readScreen, removed, screenParts } from './screen-parts.mjs';
import { runScenario as runLendScenario, scenarios as lendScenarios } from './lend-trace.mjs';
import { runScenario as runHandleScenario, scenarios as handleScenarios } from './handle-trace.mjs';

// Pins on the Send screen come in two kinds. A SAFETY pin (the device check and
// its title, the order of the gates before it, what the confirm shows as signed)
// is asked by structure over the screen's parts (scripts/screen-parts.mjs), so it
// holds when the screen is rebuilt or split. A WIRING pin only says where a piece
// of text sits today: its name starts with "wiring: " and a comment above it
// says so; a rebuild of the screen may drop or move it on purpose.
const SEND_ROUTE = 'src/screens/SendScreen.tsx';
// The Send screen's send step (the gates, the device check, the signatures), which the screen's onSend calls.
const SEND_STEP = 'src/screens/send/send-flow.ts';
const SEND_QUOTE = 'src/screens/send/quote-flow.ts';

// Smart accounts and paymasters are 'testnet-only' in the mainnet readiness
// table (src/config/readiness.ts, phase 9 item 6), so the configuration
// store is exercised under the Sepolia key, where they are allowed. The
// mainnet refusals are checked at the end of this file and in
// check-readiness.mjs.
const AA_CHAIN = EVM_SEPOLIA.caip2;

async function checkRejects(name, promiseFn, messagePart) {
  try {
    const value = await promiseFn();
    check(name, false, `expected an error, got ${JSON.stringify(value)}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, message.includes(messagePart), `error was: ${message}`);
  }
}

// Mutation checks load a deliberately broken copy of an app module. The copy
// lives in a scratch directory next to this script; its relative imports are
// rewritten to absolute file URLs of the real modules, so only the mutated
// file differs. The directory is removed when the script exits.
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MUTANT_DIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-aa-${process.pid}`);
let mutantCount = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
// Every mutant here is a copy of aa.ts. It comes with a fresh copy of each
// file aa.ts re-exports values from (aa-submit.ts and the other modules split
// out of aa.ts, which import one another's copies), so that it has state and
// imports of its own, as a copy of the whole module had; each [from, to] pair
// replaces the first occurrence of its anchor, which may lie in any of those
// files (harness.mjs writeModuleCopies refuses an anchor found in none). A
// mutant that cannot be built is one FAIL line naming its anchors; the checks
// that follow then run on the real module (so a check that the mutant is
// caught fails as well), and the suite goes on to its summary.
async function importAaMutant(pairs) {
  mutantCount += 1;
  try {
    return await import(writeModuleCopies({ root: APP_ROOT, dir: MUTANT_DIR, prefix: `m${mutantCount}`, rel: 'src/wallet/aa.ts', pairs }).url);
  } catch (e) {
    check(`a mutant of aa.ts could be built (${pairs.map(([from]) => JSON.stringify(from.slice(0, 60))).join(', ')})`, false, String(e && e.message));
    return import('../src/wallet/aa.ts');
  }
}

function memoryStore() {
  const mem = new Map();
  return {
    getItem: async (key) => (mem.has(key) ? mem.get(key) : null),
    setItem: async (key, value) => {
      mem.set(key, value);
    },
  };
}

// ---------------------------------------------------------------------------
// Fixtures and fake transports (in-memory JSON-RPC, no network)
// ---------------------------------------------------------------------------

// All-lowercase inputs (no checksum) that aa.ts normalizes via EIP-55.
const FACTORY_INPUT = '0x' + '55'.repeat(20);
const IMPL = '0x' + '66'.repeat(20);
const SENDER = '0x' + '77'.repeat(20);
const RECIPIENT = '0x' + 'aa'.repeat(20);
const USEROP_HASH = '0x' + 'ab'.repeat(32);
const TX_HASH = '0x' + 'cd'.repeat(32);

const sel = (signature) => toHex(selector(signature));
const pad32 = (address) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * Fake node transport: serves eth_getCode / eth_call for the factory
 * verification and counterfactual resolution, plus the chain-id, balance
 * and fee methods prepareAaSend uses. Base fee 1 gwei, priority 1 gwei,
 * so suggestFees yields maxFeePerGas = 3 gwei.
 */
function fakeNode({
  factoryHasCode = true,
  implHasCode = true,
  entryPoint = ENTRYPOINT_V07,
  chainId = '0x1',
  senderDeployed = false,
  senderBalance = 10n ** 18n, // 1 ETH
  deposit = null, // EntryPoint deposit; null = the read fails (as before)
  nonce = 7n, // EntryPoint.getNonce's answer (key 0, this sequence)
  calls = [],
} = {}) {
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_chainId') return chainId;
    if (method === 'eth_getBalance') {
      return '0x' + senderBalance.toString(16);
    }
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_getCode') {
      const [address] = params;
      if (same(address, FACTORY_INPUT)) return factoryHasCode ? '0x6001' : '0x';
      if (same(address, IMPL)) return implHasCode ? '0x6002' : '0x';
      if (same(address, SENDER)) return senderDeployed ? '0x6003' : '0x';
      return '0x';
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, FACTORY_INPUT) && data.startsWith(sel('accountImplementation()'))) {
        return pad32(IMPL);
      }
      if (same(to, FACTORY_INPUT) && data.startsWith(sel('getAddress(address,uint256)'))) {
        return pad32(SENDER);
      }
      if (same(to, IMPL) && data.startsWith(sel('entryPoint()'))) {
        return pad32(entryPoint);
      }
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        return '0x' + nonce.toString(16).padStart(2, '0');
      }
      if (deposit !== null && same(to, ENTRYPOINT_V07) && data.startsWith(sel('balanceOf(address)'))) {
        return '0x' + deposit.toString(16).padStart(64, '0');
      }
      throw new Error(`fake node: unexpected eth_call to ${to} data ${data.slice(0, 10)}`);
    }
    throw new Error(`fake node: unexpected method ${method}`);
  };
  transport.calls = calls;
  return transport;
}

/**
 * Fake bundler transport; records the submitted RpcUserOperation. Answers
 * eth_chainId (ERC-7769) with `chainIdHex` — Sepolia by default, the chain
 * AA_CHAIN saves under; `null` makes it refuse the method like a bundler
 * that does not serve it.
 */
function fakeBundler({
  supported = [ENTRYPOINT_V07],
  receipt = null,
  receiptAfterPolls = 0,
  chainIdHex = '0xaa36a7',
} = {}) {
  const calls = [];
  let polls = 0;
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_chainId') {
      if (chainIdHex === null) throw new Error('RPC error -32601: Method not found (eth_chainId)');
      return chainIdHex;
    }
    if (method === 'eth_supportedEntryPoints') return supported;
    if (method === 'eth_estimateUserOperationGas') {
      return {
        callGasLimit: '0x111',
        verificationGasLimit: '0x222',
        preVerificationGas: '0x333',
      };
    }
    if (method === 'eth_sendUserOperation') {
      transport.lastOp = params[0];
      return USEROP_HASH;
    }
    if (method === 'eth_getUserOperationReceipt') {
      polls += 1;
      return polls > receiptAfterPolls ? receipt : null;
    }
    throw new Error(`fake bundler: unexpected method ${method}`);
  };
  transport.calls = calls;
  return transport;
}

function ownerAccount() {
  const seed = mnemonicToSeed(
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  );
  const account = evmKeyProvider.deriveAccount(seed, 0, 0);
  seed.fill(0);
  return account;
}

// ---------------------------------------------------------------------------
// 1. Config store round-trip with save-time verification
// ---------------------------------------------------------------------------

console.log('AA config store (in-memory KeyValueStore, exact app store code):');

const store = memoryStore();
const fresh = await getAaConfig(AA_CHAIN, store);
check(
  'fresh store: everything null, not configured',
  fresh.bundlerUrl === null &&
    fresh.factory === null &&
    fresh.factoryImplementation === null &&
    !isAaConfigured(fresh),
);

const goodBundler = fakeBundler();
const supported = await setAaBundlerUrl(AA_CHAIN, ' https://bundler.example/rpc/ ', {
  store,
  transportFor: () => goodBundler,
});
check(
  'bundler URL saves after eth_supportedEntryPoints includes v0.7',
  supported.length === 1 && supported[0] === ENTRYPOINT_V07,
);
let config = await getAaConfig(AA_CHAIN, store);
check(
  'saved bundler URL is trimmed of whitespace and trailing slashes',
  config.bundlerUrl === 'https://bundler.example/rpc',
  config.bundlerUrl,
);
check('bundler verification timestamp recorded', typeof config.bundlerVerifiedAt === 'string');

await checkRejects(
  'bundler without v0.7 support is refused',
  () =>
    setAaBundlerUrl(AA_CHAIN, 'https://bad.example', {
      store,
      transportFor: () => fakeBundler({ supported: ['0x' + '99'.repeat(20)] }),
    }),
  'does not support EntryPoint v0.7',
);
config = await getAaConfig(AA_CHAIN, store);
check(
  'failed bundler save persisted nothing (previous URL kept)',
  config.bundlerUrl === 'https://bundler.example/rpc',
);
check(
  'the saved bundler was asked eth_chainId before eth_supportedEntryPoints',
  goodBundler.calls[0]?.method === 'eth_chainId' && goodBundler.calls[1]?.method === 'eth_supportedEntryPoints',
  JSON.stringify(goodBundler.calls.map((c) => c.method)),
);

// Bundler chain check (ERC-7769 eth_chainId), both directions between the
// two test networks and against mainnet. Every refusal persists nothing.
{
  const BASE = EVM_BASE_SEPOLIA.caip2;
  const chainStore = memoryStore();
  await setAaBundlerUrl(BASE, 'https://bundler.example/base', {
    store: chainStore,
    transportFor: () => fakeBundler({ chainIdHex: '0x14a34' }),
  });
  check('Base Sepolia bundler (eth_chainId 0x14a34) saves under Base Sepolia', (await getAaConfig(BASE, chainStore)).bundlerUrl === 'https://bundler.example/base');
  await checkRejects(
    'Sepolia bundler saved under Base Sepolia is refused with a plain sentence',
    () => setAaBundlerUrl(BASE, 'https://bundler.example/sepolia', { store: chainStore, transportFor: () => fakeBundler({ chainIdHex: '0xaa36a7' }) }),
    'This bundler serves Ethereum Sepolia (chain id 11155111), but you are saving it for Base Sepolia (chain id 84532). Nothing was saved.',
  );
  check('… and Base Sepolia keeps its previous bundler', (await getAaConfig(BASE, chainStore)).bundlerUrl === 'https://bundler.example/base');
  const sepStore = memoryStore();
  await checkRejects(
    'Base Sepolia bundler saved under Ethereum Sepolia is refused',
    () => setAaBundlerUrl(AA_CHAIN, 'https://bundler.example/base', { store: sepStore, transportFor: () => fakeBundler({ chainIdHex: '0x14a34' }) }),
    'This bundler serves Base Sepolia (chain id 84532), but you are saving it for Ethereum Sepolia (chain id 11155111). Nothing was saved.',
  );
  await checkRejects(
    'a mainnet bundler saved under Ethereum Sepolia is refused',
    () => setAaBundlerUrl(AA_CHAIN, 'https://bundler.example/main', { store: sepStore, transportFor: () => fakeBundler({ chainIdHex: '0x1' }) }),
    'This bundler serves Ethereum (chain id 1), but you are saving it for Ethereum Sepolia',
  );
  await checkRejects(
    'a mainnet bundler saved under Base Sepolia is refused, naming the URL to paste',
    () => setAaBundlerUrl(BASE, 'https://bundler.example/main', { store: sepStore, transportFor: () => fakeBundler({ chainIdHex: '0x1' }) }),
    'Paste the bundler URL for Base Sepolia (bundler URLs are per network; for example a ZeroDev URL ends in /chain/84532).',
  );
  await checkRejects(
    'an unknown chain id is named by number',
    () => setAaBundlerUrl(AA_CHAIN, 'https://bundler.example/other', { store: sepStore, transportFor: () => fakeBundler({ chainIdHex: '0x2105' }) }),
    'This bundler serves chain id 8453, but',
  );
  await checkRejects(
    'a bundler that does not answer eth_chainId is refused',
    () => setAaBundlerUrl(AA_CHAIN, 'https://bundler.example/nochain', { store: sepStore, transportFor: () => fakeBundler({ chainIdHex: null }) }),
    'The bundler did not answer eth_chainId, so the wallet cannot confirm which network it serves. Nothing was saved.',
  );
  await checkRejects(
    'a malformed eth_chainId answer is refused',
    () => setAaBundlerUrl(AA_CHAIN, 'https://bundler.example/odd', { store: sepStore, transportFor: () => fakeBundler({ chainIdHex: 'sepolia' }) }),
    'is not a chain id',
  );
  const wrong = fakeBundler({ chainIdHex: '0x14a34' });
  await setAaBundlerUrl(AA_CHAIN, 'https://bundler.example/x', { store: sepStore, transportFor: () => wrong }).catch(() => {});
  check('a chain mismatch stops before eth_supportedEntryPoints', !wrong.calls.some((c) => c.method === 'eth_supportedEntryPoints'));
  const after = await getAaConfig(AA_CHAIN, sepStore);
  check('every chain refusal persisted nothing', after.bundlerUrl === null);
}

await checkRejects(
  'non-http(s) bundler URL is refused before any RPC',
  () => setAaBundlerUrl(AA_CHAIN, 'ftp://x', { store }),
  'Endpoints must use https://',
);

// Plain http:// endpoints (not loopback) are refused before any transport
// is built, so an API key in the URL never travels in clear text and the
// stored configuration is unchanged.
{
  const HTTPS_SENTENCE = 'Endpoints must use https:// (plain http:// is accepted only for localhost or 10.0.2.2 during development).';
  let transportsBuilt = 0;
  const counting = () => {
    transportsBuilt += 1;
    return fakeBundler();
  };
  await checkRejects(
    'plain http:// bundler URL is refused with the https sentence',
    () => setAaBundlerUrl(AA_CHAIN, 'http://bundler.example/rpc', { store, transportFor: counting }),
    HTTPS_SENTENCE,
  );
  await checkRejects(
    'plain http:// private-network bundler (192.168.x.x) is refused too',
    () => setAaBundlerUrl(AA_CHAIN, 'http://192.168.1.20:4337', { store, transportFor: counting }),
    HTTPS_SENTENCE,
  );
  await checkRejects(
    'plain http:// node URL for the SimpleAccount factory check is refused',
    () => setAaFactory(AA_CHAIN, FACTORY_INPUT, 'http://node.example', { store, transportFor: counting }),
    HTTPS_SENTENCE,
  );
  await checkRejects(
    'plain http:// node URL for the Kernel factory check is refused',
    () => setAaKernelFactory(AA_CHAIN, '0x2577507b78c2008Ff367261CB6285d44ba5eF2E9', 'http://node.example', { store, transportFor: counting }),
    HTTPS_SENTENCE,
  );
  check('http refusals built no transport (no request was possible)', transportsBuilt === 0);
  const unchanged = await getAaConfig(AA_CHAIN, store);
  check(
    'http refusals persisted nothing (previous bundler URL kept)',
    unchanged.bundlerUrl === 'https://bundler.example/rpc' && unchanged.factory === null,
  );

  // Loopback development exception: a local bundler over http:// on ::1.
  const loopStore = memoryStore();
  await setAaBundlerUrl(AA_CHAIN, 'http://[::1]:4337/', { store: loopStore, transportFor: () => fakeBundler() });
  check(
    'loopback http://[::1] bundler accepted after verification',
    (await getAaConfig(AA_CHAIN, loopStore)).bundlerUrl === 'http://[::1]:4337',
  );
}

const verification = await setAaFactory(AA_CHAIN, FACTORY_INPUT, 'https://node.example', {
  store,
  transportFor: () => fakeNode(),
});
config = await getAaConfig(AA_CHAIN, store);
check(
  'factory saves after all three on-chain checks pass',
  config.factory !== null && isAaConfigured(config),
);
check(
  'stored factory matches the input (EIP-55 normalized form)',
  typeof config.factory === 'string' && same(config.factory, FACTORY_INPUT),
  config.factory,
);
check(
  'implementation address recorded for the status line',
  same(verification.implementation, IMPL) &&
    same(config.factoryImplementation, IMPL),
);

// Reject cases run against a separate store: each must persist nothing.
const rejectStore = memoryStore();
await checkRejects(
  'factory with no code is refused (check 1)',
  () =>
    setAaFactory(AA_CHAIN, FACTORY_INPUT, 'https://node.example', {
      store: rejectStore,
      transportFor: () => fakeNode({ factoryHasCode: false }),
    }),
  'has no code on this chain',
);
await checkRejects(
  'implementation with no code is refused (check 2)',
  () =>
    setAaFactory(AA_CHAIN, FACTORY_INPUT, 'https://node.example', {
      store: rejectStore,
      transportFor: () => fakeNode({ implHasCode: false }),
    }),
  'has no code',
);
await checkRejects(
  'implementation with the wrong entryPoint() is refused (check 3)',
  () =>
    setAaFactory(AA_CHAIN, FACTORY_INPUT, 'https://node.example', {
      store: rejectStore,
      transportFor: () => fakeNode({ entryPoint: '0x' + '88'.repeat(20) }),
    }),
  'expected v0.7',
);
await checkRejects(
  'factory address with a bad EIP-55 checksum is refused before any RPC',
  () =>
    setAaFactory(
      AA_CHAIN,
      // USDC's address with the last-but-one character's case flipped —
      // the same known-bad checksum fixture check-tokens.mjs uses.
      '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eb48',
      'https://node.example',
      { store: rejectStore, transportFor: () => fakeNode() },
    ),
  'checksum',
);
const rejected = await getAaConfig(AA_CHAIN, rejectStore);
check(
  'every refused factory save persisted nothing',
  rejected.factory === null && rejected.factoryImplementation === null,
);

// verifyAaFactory is also callable standalone (Settings uses it via setAaFactory).
const standalone = await verifyAaFactory(fakeNode(), FACTORY_INPUT);
check('standalone verifyAaFactory returns the implementation', same(standalone.implementation, IMPL));

await clearAaFactory(AA_CHAIN, store);
await clearAaBundlerUrl(AA_CHAIN, store);
config = await getAaConfig(AA_CHAIN, store);
check(
  'clear removes both fields and their verification records',
  config.bundlerUrl === null && config.factory === null && !isAaConfigured(config),
);

const corrupt = { getItem: async () => '{not json', setItem: async () => {} };
const fromCorrupt = await getAaConfig(AA_CHAIN, corrupt);
check('corrupt storage behaves as unconfigured', !isAaConfigured(fromCorrupt));

// ---------------------------------------------------------------------------
// 2. Counterfactual resolution + quote through the bundler estimate
// ---------------------------------------------------------------------------

console.log('\nQuote (counterfactual address, deployment state, bundler fee):');

const owner = ownerAccount();
const AMOUNT = 123_456_789n;

function makeBundle(nodeOptions = {}, bundlerOptions = {}) {
  const node = fakeNode(nodeOptions);
  const bundler = fakeBundler(bundlerOptions);
  const bundle = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY_INPUT,
    transportFor: (url) => (url === 'https://node.example' ? node : bundler),
  });
  return { bundle, node, bundler };
}

const { bundle, bundler } = makeBundle();
const quote = await prepareAaSend(bundle, owner.address, RECIPIENT, AMOUNT);
check(
  "sender resolved via the spec's getAddress (factory view call)",
  same(quote.sender, SENDER),
  quote.sender,
);
check('undeployed account reported as "will deploy"', quote.deployed === false);
check('smart-account balance read (1 ETH fake)', quote.senderBalance === 10n ** 18n);
const gasTotal = 0x111n + 0x222n + 0x333n;
// Phase 29 item 1 (a): the displayed fee is the estimate's gas total plus the
// gas-estimate margin (1 % of 1,638 gas = 16.38, rounded up to 17), times the
// max fee per gas; the limits themselves are the estimate's.
const FAKE_MARGIN = 17n;
check(
  'fee = (callGas + verificationGas + preVerificationGas + the 1 % margin, rounded up) × maxFeePerGas',
  quote.fee === (gasTotal + FAKE_MARGIN) * quote.maxFeePerGas && quote.maxFeePerGas === 3_000_000_000n,
  `fee=${quote.fee} maxFeePerGas=${quote.maxFeePerGas}`,
);
check(
  'the quote states the estimate\'s own gas total, the margin and its percentage (from AA_GAS_ESTIMATE_MARGIN_PERCENT); the limits carry no margin',
  quote.gasMargin?.estimateGasTotal === gasTotal && quote.gasMargin?.margin === FAKE_MARGIN && quote.gasMargin?.percent === AA_GAS_ESTIMATE_MARGIN_PERCENT &&
    AA_GAS_ESTIMATE_MARGIN_PERCENT === 1n &&
    quote.callGasLimit === 0x111n && quote.verificationGasLimit === 0x222n && quote.preVerificationGas === 0x333n,
  JSON.stringify(quote.gasMargin, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
);
check('total = amount + fee', quote.total === AMOUNT + quote.fee);

// Phase 21 item 3: Settings → Developer's minimum-fee rehearsal touches only
// the regular-account path. With it armed on Sepolia, a Sepolia smart-account
// quote is key-for-key the quote made with it off.
{
  const sepoliaQuote = async () => {
    const node = fakeNode({ chainId: '0xaa36a7' });
    const bundler = fakeBundler();
    const b = createAaClient({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      chainId: 11155111n,
      transportFor: (url) => (url === 'https://node.example' ? node : bundler),
    });
    return prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
  };
  const json = (o) => JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? Array.from(v) : v));
  setMinimumFeeRehearsal(AA_CHAIN, false);
  const off = await sepoliaQuote();
  setMinimumFeeRehearsal(AA_CHAIN, true);
  const on = await sepoliaQuote();
  check('minimum-fee rehearsal armed on Sepolia: the Sepolia smart-account quote is key-for-key unchanged (and is not the 1-wei price)',
    minimumFeeRehearsalArmed(AA_CHAIN) && json(on) === json(off) && Object.keys(on).join() === Object.keys(off).join() && on.maxPriorityFeePerGas > 1n);
  check('…and the smart-account quote does not consume the option', minimumFeeRehearsalArmed(AA_CHAIN));
  setMinimumFeeRehearsal(AA_CHAIN, false);
}
check(
  'estimation went to the bundler transport (eth_estimateUserOperationGas)',
  bundler.calls.some((c) => c.method === 'eth_estimateUserOperationGas'),
);

await checkRejects(
  'quote refuses a node endpoint on the wrong chain',
  async () => {
    const { bundle: wrongChain } = makeBundle({ chainId: '0xaa36a7' });
    return prepareAaSend(wrongChain, owner.address, RECIPIENT, AMOUNT);
  },
  'Endpoint is chain id',
);

await checkRejects(
  'quote refuses when the SMART ACCOUNT balance cannot cover amount + fee',
  async () => {
    const { bundle: poor } = makeBundle({ senderBalance: 1000n });
    return prepareAaSend(poor, owner.address, RECIPIENT, AMOUNT);
  },
  'smart account pays its own gas',
);

// ---------------------------------------------------------------------------
// 3. Full pipeline: stub -> estimate -> sign -> send -> receipt
// ---------------------------------------------------------------------------

console.log('\nSend pipeline (SmartAccountClient.sendCalls with fakes, offline):');

const specReceipt = {
  userOpHash: USEROP_HASH,
  success: true,
  receipt: { transactionHash: TX_HASH, blockNumber: '0x1' },
};
const { bundle: sendBundle, bundler: sendBundlerT } = makeBundle(
  {},
  { receipt: specReceipt, receiptAfterPolls: 2 },
);
const sendQuote = await prepareAaSend(sendBundle, owner.address, RECIPIENT, AMOUNT);
// Phase 12 item 3: the spending-limit recorder listens through
// addAaSentListener and records only operations the bundler accepted.
const spendMem = new Map();
const spendStore = { getItem: async (k) => spendMem.get(k) ?? null, setItem: async (k, v) => void spendMem.set(k, v) };
const spendScope = { chain: `eip155:${sendBundle.chainId}`, owner: owner.address };
await saveSpendingPolicy(
  spendScope,
  { token: '0x0000000000000000000000000000000000000000', symbol: 'ETH', decimals: 18, cap: 10n ** 18n, windowSeconds: 86400 },
  [],
  { store: spendStore },
);
const stopSpendRecorder = installSpendingRecorder(spendStore);
// Base Sepolia finding 2: Home's eligibility hooks re-check through
// subscribeAaStateChanges, which must fire on an ACCEPTED operation.
let aaStateChanges = 0;
const stopAaState = subscribeAaStateChanges(() => {
  aaStateChanges += 1;
});
const { userOpHash } = await sendAa(sendBundle, owner, sendQuote);
check('sendCalls returns the bundler-issued userOpHash', userOpHash === USEROP_HASH);
check('subscribeAaStateChanges fired once for the accepted operation', aaStateChanges === 1, String(aaStateChanges));
await new Promise((r) => setTimeout(r, 10));
await flushSpendingWrites();
{
  const records = (await listSpendRecords(spendScope, spendStore)).records;
  check(
    'spending limits: bundler-accepted op recorded (amount + worst-case fee, userOpHash ref)',
    records.some((r) => r.kind === 'transfer' && r.amount === AMOUNT && r.ref === USEROP_HASH) &&
      records.some((r) => r.kind === 'fee' && r.amount === sendQuote.fee),
    JSON.stringify(records, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  );
  // Phase 29 item 1 (a): a limit that counts network fees counts the DISPLAYED
  // worst case, with the gas-estimate margin (the conservative side), not the
  // signed operation's smaller worst case.
  const signedOp = sendBundlerT.lastOp;
  const signedWorst = (BigInt(signedOp.callGasLimit) + BigInt(signedOp.verificationGasLimit) + BigInt(signedOp.preVerificationGas)) * BigInt(signedOp.maxFeePerGas);
  check(
    'spending limits: the fee counted is the margined worst case ((estimate + margin) × max fee), above the signed one by exactly the margin; aaQuoteSpendInput says so',
    records.some((r) => r.kind === 'fee' && r.amount === (gasTotal + FAKE_MARGIN) * sendQuote.maxFeePerGas) &&
      aaQuoteSpendInput(sendQuote).fee === sendQuote.fee && sendQuote.fee - signedWorst === FAKE_MARGIN * sendQuote.maxFeePerGas,
  );
  {
    // MUTANT: the spending input counts the fee without the margin (the
    // signed limits' worst case). Both the spending review and the recorded
    // spend read aaQuoteSpendInput (spending-policy.ts and aa.ts sendAa).
    const spendAnchor = '  return { spender: quote.sender, calls: quote.calls, fee: quote.sponsored ? 0n : quote.fee };';
    const bare = await importAaMutant([[spendAnchor,
      '  return { spender: quote.sender, calls: quote.calls, fee: quote.sponsored ? 0n : quote.fee - ((quote as AaSendQuote).gasMargin?.margin ?? 0n) * (quote as AaSendQuote).maxFeePerGas };']]);
    check('MUTANT (the spending input without the margin) is caught: it counts the signed worst case, so the check above would fail',
      bare.aaQuoteSpendInput(sendQuote).fee === signedWorst && bare.aaQuoteSpendInput(sendQuote).fee !== sendQuote.fee);
  }
  const rejectNode = fakeNode({});
  const acceptingBundler = fakeBundler({});
  const rejectingBundler = async (method, params) => {
    if (method === 'eth_sendUserOperation') throw new Error("RPC error -32500: AA21 didn't pay prefund (eth_sendUserOperation)");
    return acceptingBundler(method, params);
  };
  const rejectBundle = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY_INPUT,
    transportFor: (url) => (url === 'https://node.example' ? rejectNode : rejectingBundler),
  });
  const rejectQuote = await prepareAaSend(rejectBundle, owner.address, RECIPIENT, AMOUNT);
  let refused = false;
  try {
    await sendAa(rejectBundle, owner, rejectQuote);
  } catch {
    refused = true;
  }
  await new Promise((r) => setTimeout(r, 10));
  await flushSpendingWrites();
  check(
    'spending limits: bundler-refused op not recorded',
    refused && (await listSpendRecords(spendScope, spendStore)).records.length === records.length,
  );
  check('subscribeAaStateChanges did not fire for the refused operation', aaStateChanges === 1, String(aaStateChanges));
}
stopSpendRecorder();
stopAaState();

// ---------------------------------------------------------------------------
// Phase 20 item 3: every operation the bundler accepted through sendAa fires
// the operation-sent event exactly once (with the caller's kind), a refused
// one never, and the recorder WalletContext registers stores it in the
// pending registry (secret-free, no bundler URL).
// ---------------------------------------------------------------------------
{
  const events = [];
  const pendMem = new Map();
  const pendStore = { getItem: async (k) => pendMem.get(k) ?? null, setItem: async (k, v) => void pendMem.set(k, v) };
  const record = pendingUserOpRecorder(pendStore);
  const stopOps = addAaOperationSentListener((e) => {
    events.push(e);
    return record(e);
  });
  const { bundle: okBundle } = makeBundle({}, { receipt: specReceipt, receiptAfterPolls: 2 });
  const okQuote = await prepareAaSend(okBundle, owner.address, RECIPIENT, AMOUNT);
  await sendAa(okBundle, owner, okQuote, { kind: 'swap' });
  check('operation-sent: fired exactly once for an accepted sendAa', events.length === 1, String(events.length));
  const e0 = events[0];
  check(
    'operation-sent: chain, hash, sender, owner, bundler transport, time and the caller\'s kind',
    e0 && e0.chain === `eip155:${okBundle.chainId}` && e0.userOpHash === USEROP_HASH && same(e0.sender, okQuote.sender) &&
      same(e0.owner, owner.address) && e0.bundler === okBundle.bundler && Number.isSafeInteger(e0.sentAt) && e0.kind === 'swap' && e0.resend === null,
  );
  const { bundle: plainBundle } = makeBundle({}, { receipt: specReceipt, receiptAfterPolls: 2 });
  const plainQuote = await prepareAaSend(plainBundle, owner.address, RECIPIENT, AMOUNT);
  await sendAa(plainBundle, owner, plainQuote);
  check("operation-sent: a caller passing no kind is recorded as 'other'", events.length === 2 && events[1].kind === 'other');
  const rejectNode2 = fakeNode({});
  const accepting2 = fakeBundler({});
  const rejecting2 = async (method, params) => {
    if (method === 'eth_sendUserOperation') throw new Error("RPC error -32500: AA21 didn't pay prefund (eth_sendUserOperation)");
    return accepting2(method, params);
  };
  const rejectBundle2 = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY_INPUT,
    transportFor: (url) => (url === 'https://node.example' ? rejectNode2 : rejecting2),
  });
  const rejectQuote2 = await prepareAaSend(rejectBundle2, owner.address, RECIPIENT, AMOUNT);
  const refused2 = await sendAa(rejectBundle2, owner, rejectQuote2, { kind: 'staking' }).then(() => null, (e) => e);
  check('operation-sent: a refused submission fires nothing', refused2 !== null && events.length === 2, String(events.length));
  await new Promise((r) => setTimeout(r, 10));
  const reg = await loadPendingRegistry(pendStore);
  const ops = reg.records.filter((r) => r.kind === 'userop');
  check(
    // Both fake operations share the fake bundler's hash: one record, and the
    // later 'other' never overwrites the earlier specific origin.
    'operation-sent → registry: one record per operation hash, its specific origin kept, under the owner',
    ops.length === 1 && ops[0].origin === 'swap' && ops[0].userOpHash === USEROP_HASH.toLowerCase() && ops[0].owner === owner.address.toLowerCase(),
    JSON.stringify(ops),
  );
  check('operation-sent → registry: no bundler URL or transport stored', !pendMem.get('shiba-wallet.pending-tx.v1')?.includes('bundler.example'));
  stopOps();
  const { bundle: afterStop } = makeBundle({}, { receipt: specReceipt, receiptAfterPolls: 2 });
  await sendAa(afterStop, owner, await prepareAaSend(afterStop, owner.address, RECIPIENT, AMOUNT));
  check('operation-sent: an unsubscribed listener hears nothing more', events.length === 2);
}

// ---------------------------------------------------------------------------
// Phase 23 item 8: a bundler that never answers eth_sendUserOperation. The
// operation is recorded BEFORE the request leaves the device (the beforeSend
// hook), the engine's httpTransport gives up after BROADCAST_TIMEOUT_MS, the
// outcome is reported as unknown (never "not sent"), the record stays, the
// quote cannot go out again; a bundler refusal removes the record this
// attempt created. Fake timers (node:test) and a fetch that never answers.
// ---------------------------------------------------------------------------
{
  console.log('\nPhase 23 item 8: the bounded eth_sendUserOperation');
  const { mock } = await import('node:test');
  const { httpTransport, BROADCAST_TIMEOUT_MS } = await import('@shiba-wallet/chains-evm');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const { addAaBroadcastRecorder } = await import('../src/wallet/aa.ts');
  const { pendingUserOpBroadcastRecorder, parseRegistry } = await import('../src/wallet/pending-transactions.ts');
  const realSetTimeout = globalThis.setTimeout;
  const realDelay = (ms) => new Promise((r) => realSetTimeout(r, ms));
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const NOT_SENT = /not sent|nothing was sent|could not be sent|was not sent/i;
  const KEY = 'shiba-wallet.pending-tx.v1';
  const pstore = () => {
    const map = new Map();
    return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
  };
  const opsIn = (text) => (text ? parseRegistry(text).records.filter((r) => r.kind === 'userop') : []);

  // The fake bundler behind the engine's real httpTransport: `send` decides
  // eth_sendUserOperation ('silent' = never answers).
  function bundlerOverFetch(send, store) {
    const inner = fakeBundler({});
    const seen = [];
    let reachedResolve;
    const reached = new Promise((r) => (reachedResolve = r));
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      const entry = { method, hasSignal: init.signal !== undefined, signal: init.signal, registryAtSend: null };
      seen.push(entry);
      let body;
      if (method === 'eth_sendUserOperation') {
        entry.registryAtSend = store.map.get(KEY) ?? null;
        reachedResolve(entry);
        if (send === 'silent') return new Promise(() => undefined);
        try {
          body = { jsonrpc: '2.0', id, result: send(params[0]) };
        } catch (e) {
          body = { jsonrpc: '2.0', id, error: { code: -32500, message: e.message } };
        }
      } else {
        try {
          body = { jsonrpc: '2.0', id, result: await inner(method, params) };
        } catch (e) {
          body = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
        }
      }
      return { ok: true, status: 200, json: async () => body };
    };
    return { fetchFn, seen, reached };
  }
  function bundleWith(fetchFn) {
    const node = fakeNode({});
    return createAaClient({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      transportFor: (url) => (url === 'https://node.example' ? node : httpTransport(url, fetchFn)),
    });
  }

  const store = pstore();
  const stopRecorder = addAaBroadcastRecorder(pendingUserOpBroadcastRecorder(store));
  const accepted = [];
  const stopOps = addAaOperationSentListener((e) => void accepted.push(e));
  const silent = bundlerOverFetch('silent', store);
  const silentBundle = bundleWith(silent.fetchFn);
  const q = await prepareAaSend(silentBundle, owner.address, RECIPIENT, AMOUNT);
  mock.timers.enable({ apis: ['setTimeout'] });
  let err;
  let entry;
  try {
    const p = sendAa(silentBundle, owner, q, { kind: 'swap' }).then(() => null, (e) => e);
    entry = await Promise.race([silent.reached, realDelay(5_000).then(() => null)]);
    const atSend = opsIn(entry?.registryAtSend);
    check('the operation is recorded BEFORE eth_sendUserOperation is sent (the registry at the moment of the fetch)',
      atSend.length === 1 && atSend[0].origin === 'swap' && same(atSend[0].owner, owner.address) && same(atSend[0].sender, q.sender));
    check('…only the broadcast carries an abort signal (the estimate and the floor read did not)',
      entry?.hasSignal === true && silent.seen.filter((x) => x.hasSignal).length === 1);
    mock.timers.tick(BROADCAST_TIMEOUT_MS - 1);
    await flush();
    let settled = false;
    p.then(() => (settled = true));
    await flush();
    check('…still waiting one millisecond before the limit', settled === false);
    mock.timers.tick(1);
    err = await p;
    check('at 60 s: BroadcastOutcomeUnknownError for the operation, listed, under the recorded hash',
      err?.name === 'BroadcastOutcomeUnknownError' && err.kind === 'userop' && err.recorded === true && err.hash === atSend[0]?.userOpHash);
    check('…the request was aborted', entry?.signal.aborted === true);
  } finally {
    mock.timers.reset();
  }
  check('…the record stays (Pending on this phone lists it with Check status)', opsIn(store.map.get(KEY)).length === 1);
  check('…no operation-sent event (that channel still means "the bundler accepted it")', accepted.length === 0);
  const dAa = describeAaError(err, { accountType: q.accountType, deployed: q.deployed, sender: q.sender });
  check('describeAaError: the outcome-unknown title and the operation sentence, never "not sent"',
    dAa?.title === catalogEnglish('broadcast.unknown.title') && dAa.detail.startsWith(catalogEnglish('broadcast.userop.unknown', { seconds: 60 })) && !NOT_SENT.test(dAa.title + dAa.detail));
  const again = await sendAa(silentBundle, owner, q, { kind: 'swap' }).then(() => null, (e) => e);
  check('the same quote again: refused before anything is signed or sent (claimQuoteForSubmission)',
    again?.message === AA_QUOTE_ALREADY_USED && silent.seen.filter((x) => x.method === 'eth_sendUserOperation').length === 1);
  check('…and the check before approval refuses it too', (await checkAaQuoteBeforeApproval(silentBundle.bundler, q).then(() => null, (e) => e))?.message === AA_QUOTE_ALREADY_USED);

  // A bundler refusal removes the record this attempt created.
  const refStore = pstore();
  const stopRef = addAaBroadcastRecorder(pendingUserOpBroadcastRecorder(refStore));
  stopRecorder();
  const refusing = bundlerOverFetch(() => {
    throw new Error("AA21 didn't pay prefund");
  }, refStore);
  const refBundle = bundleWith(refusing.fetchFn);
  const rq = await prepareAaSend(refBundle, owner.address, RECIPIENT, AMOUNT);
  const refused = await sendAa(refBundle, owner, rq, { kind: 'staking' }).then(() => null, (e) => e);
  const rEntry = refusing.seen.find((x) => x.method === 'eth_sendUserOperation');
  check('a refused operation WAS recorded before the request…', opsIn(rEntry?.registryAtSend).length === 1);
  check('…and is removed after the refusal: no card claims it was sent', opsIn(refStore.map.get(KEY)).length === 0);
  check('…the bundler\'s error unchanged (describeAaError still names the prefund)', /AA21/.test(refused?.message ?? '') && describeAaError(refused, { accountType: rq.accountType, deployed: rq.deployed, sender: rq.sender })?.title === AA_FUNDING_TITLE);
  check('…no operation-sent event', accepted.length === 0);

  // A record that already existed (an earlier attempt whose outcome is
  // unknown) is never removed by a later refusal of the same operation.
  // Slice p29-G: the earlier record is made older than the waiting age (and
  // this fake bundler cannot answer eth_getUserOperationByHash), so the
  // "an earlier operation is still waiting" guard lets the later attempt
  // through to the bundler, whose refusal this part is about.
  const keepStore = pstore();
  {
    const reg = JSON.parse(store.map.get(KEY));
    for (const r of reg.records ?? []) r.sentAt -= 11 * 60 * 1000;
    keepStore.map.set(KEY, JSON.stringify(reg));
  }
  const stopKeep = addAaBroadcastRecorder(pendingUserOpBroadcastRecorder(keepStore));
  stopRef();
  const known = bundlerOverFetch(() => {
    throw new Error('AA25 invalid account nonce: User operation already present in mempool');
  }, keepStore);
  const knownBundle = bundleWith(known.fetchFn);
  const kq = await prepareAaSend(knownBundle, owner.address, RECIPIENT, AMOUNT);
  await sendAa(knownBundle, owner, kq, { kind: 'swap' }).then(() => null, (e) => e);
  const kAt = opsIn(known.seen.find((x) => x.method === 'eth_sendUserOperation')?.registryAtSend);
  check('the identical operation refused later ("already present"): the earlier record is kept',
    kAt.length === 1 && kAt[0].userOpHash === err?.hash && opsIn(keepStore.map.get(KEY)).length === 1);

  // With no recorder registered (the record could not be written), the
  // sentence says it is not listed.
  stopKeep();
  const bare = bundlerOverFetch('silent', pstore());
  const bareBundle = bundleWith(bare.fetchFn);
  const bq = await prepareAaSend(bareBundle, owner.address, RECIPIENT, AMOUNT);
  mock.timers.enable({ apis: ['setTimeout'] });
  let bareErr;
  try {
    const p = sendAa(bareBundle, owner, bq).then(() => null, (e) => e);
    await Promise.race([bare.reached, realDelay(5_000)]);
    mock.timers.tick(BROADCAST_TIMEOUT_MS);
    bareErr = await p;
  } finally {
    mock.timers.reset();
  }
  check('nothing recorded: the unlisted sentence (look it up in an explorer), still never "not sent"',
    bareErr?.recorded === false && bareErr.message === catalogEnglish('broadcast.userop.unknownUnlisted', { seconds: 60 }) && !NOT_SENT.test(bareErr.message));
  stopOps();
}

// ---------------------------------------------------------------------------
// The bounded-broadcast follow-ups: an HTTP 5xx or a dropped connection on
// eth_sendUserOperation is an open outcome like the timeout (the record
// stays, never "not sent"), and the spending limits count the operation
// before it is handed over (released after a definite refusal, kept on an
// open outcome, counted once on acceptance even when the bundler returns a
// userOpHash other than the device's). The engine's real httpTransport over a
// fake fetch; the app's real spending recorder over an in-memory store.
// ---------------------------------------------------------------------------
{
  console.log('\nThe bounded-broadcast follow-ups: open outcomes and spending counts on eth_sendUserOperation');
  const { httpTransport } = await import('@shiba-wallet/chains-evm');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const { addAaBroadcastRecorder, sendAa: sendAaReal } = await import('../src/wallet/aa.ts');
  const { pendingUserOpBroadcastRecorder, parseRegistry } = await import('../src/wallet/pending-transactions.ts');
  const spending = await import('../src/wallet/spending-policy.ts');
  const { isEndpointFailure } = await import('../src/config/endpoint-probe.ts');
  const NOT_SENT = /not sent|nothing was sent|could not be sent|was not sent/i;
  const KEY = 'shiba-wallet.pending-tx.v1';
  const memStore = () => {
    const map = new Map();
    return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
  };
  const opsIn = (text) => (text ? parseRegistry(text).records.filter((r) => r.kind === 'userop') : []);
  const spendStore = memStore();
  // The fake node answers eth_chainId 0x1, so the bundle (and the limits) are on chain 1.
  const scope = { chain: 'eip155:1', owner: owner.address };
  await spending.saveSpendingPolicy(scope, { token: spending.NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 10n ** 30n, windowSeconds: 86400, countFees: true }, [spending.NATIVE_TOKEN], { store: spendStore });
  const uninstall = spending.installSpendingRecorder(spendStore);
  const countedFor = async (hash) => (await spending.listSpendRecords(scope, spendStore)).records.filter((r) => r.ref.toLowerCase() === hash.toLowerCase());
  // `onSend(id)` answers eth_sendUserOperation (a Response-like object, or it throws).
  let laneMoves = 0;
  function bundleAnswering(onSend, store) {
    const inner = fakeBundler({});
    const seen = [];
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      if (method === 'eth_sendUserOperation') {
        const at = opsIn(store.map.get(KEY));
        seen.push({ at, countedAtSend: at[0] ? await countedFor(at[0].userOpHash) : [] });
        return onSend(id);
      }
      let body;
      try {
        body = { jsonrpc: '2.0', id, result: await inner(method, params) };
      } catch (e) {
        body = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
      }
      return { ok: true, status: 200, json: async () => body };
    };
    // Slice p29-G: each operation here starts after the previous one moved
    // the account's lane on (its EntryPoint sequence one higher), so the
    // "an earlier operation is still waiting" guard lets it through.
    const node = fakeNode({ nonce: 7n + BigInt(laneMoves++) });
    const bundle = createAaClient({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      transportFor: (url) => (url === 'https://node.example' ? node : httpTransport(url, fetchFn)),
    });
    return { bundle, seen };
  }
  const store = memStore();
  const stopRec = addAaBroadcastRecorder(pendingUserOpBroadcastRecorder(store));

  // 502.
  const b502 = bundleAnswering(async () => ({ ok: false, status: 502, json: async () => ({}) }), store);
  const q1 = await prepareAaSend(b502.bundle, owner.address, RECIPIENT, AMOUNT);
  check('(the bundle is on chain 1, the limits\' scope)', b502.bundle.chainId === 1n);
  const e1 = await sendAaReal(b502.bundle, owner, q1, { kind: 'send' }).then(() => null, (e) => e);
  const h1 = b502.seen[0]?.at[0]?.userOpHash;
  check('HTTP 502 on eth_sendUserOperation: BroadcastOutcomeUnknownError (reason server-error), listed under the device userOpHash',
    e1?.name === 'BroadcastOutcomeUnknownError' && e1.kind === 'userop' && e1.reason === 'server-error' && e1.recorded === true && e1.hash === h1, String(e1?.message));
  check('…the record stays', opsIn(store.map.get(KEY)).some((r) => r.userOpHash === h1));
  const d1 = describeAaError(e1, { accountType: q1.accountType, deployed: q1.deployed, sender: q1.sender });
  check('describeAaError: "No usable answer from the network.", the operation\'s open sentence (the bundler may have accepted it), the raw cause, never "not sent"',
    d1?.title === catalogEnglish('broadcast.open.title') && d1.detail.startsWith(catalogEnglish('broadcast.userop.open')) && d1.detail.includes('RPC HTTP error 502 for eth_sendUserOperation') &&
      !/within 60 seconds/.test(d1.detail) && !NOT_SENT.test(d1.title + d1.detail));
  check('…never an endpoint failure', !isEndpointFailure(e1));
  const c1 = await countedFor(h1 ?? '#');
  check('SPENDING: the operation was counted before eth_sendUserOperation (value and worst-case fee) and stays counted on the open outcome',
    b502.seen[0]?.countedAtSend.length === 2 && c1.length === 2 && c1.find((r) => r.kind === 'transfer')?.amount === AMOUNT && c1.find((r) => r.kind === 'fee')?.amount === q1.fee);

  // A dropped connection.
  const bDrop = bundleAnswering(async () => {
    throw Object.assign(new Error('fetch failed: java.io.IOException: unexpected end of stream'), { name: 'FetchError' });
  }, store);
  const q2 = await prepareAaSend(bDrop.bundle, owner.address, RECIPIENT, AMOUNT + 1n);
  const e2 = await sendAaReal(bDrop.bundle, owner, q2, { kind: 'send' }).then(() => null, (e) => e);
  const h2 = bDrop.seen[0]?.at.find((r) => r.userOpHash !== h1)?.userOpHash;
  check('a dropped connection on eth_sendUserOperation: open outcome (reason connection), counted and kept',
    e2?.name === 'BroadcastOutcomeUnknownError' && e2.reason === 'connection' && /unexpected end of stream/.test(e2.technical) && (await countedFor(h2 ?? '#')).length === 2);

  // A bundler refusal: released.
  const bRef = bundleAnswering(async (id) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, error: { code: -32500, message: "AA21 didn't pay prefund" } }) }), store);
  const q3 = await prepareAaSend(bRef.bundle, owner.address, RECIPIENT, AMOUNT + 2n);
  const e3 = await sendAaReal(bRef.bundle, owner, q3, { kind: 'send' }).then(() => null, (e) => e);
  const h3 = bRef.seen[0]?.at.find((r) => r.userOpHash !== h1 && r.userOpHash !== h2)?.userOpHash;
  check('a bundler refusal (a JSON-RPC error): counted at the request, released after it, the record removed',
    /AA21/.test(e3?.message ?? '') && e3?.name !== 'BroadcastOutcomeUnknownError' && bRef.seen[0]?.countedAtSend.length === 2 &&
      (await countedFor(h3 ?? '#')).length === 0 && !opsIn(store.map.get(KEY)).some((r) => r.userOpHash === h3));

  // Accepted: the fake bundler returns its own fixed hash (USEROP_HASH), not
  // the device's — the count moves to it and sendAa's sent listener
  // (aaSentRecorder, recording under the returned hash) adds nothing.
  const bOk = bundleAnswering(async (id) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, result: USEROP_HASH }) }), store);
  const q4 = await prepareAaSend(bOk.bundle, owner.address, RECIPIENT, AMOUNT + 3n);
  const r4 = await sendAaReal(bOk.bundle, owner, q4, { kind: 'send' });
  await spending.flushSpendingWrites();
  const h4 = bOk.seen[0]?.at.find((r) => ![h1, h2, h3].includes(r.userOpHash))?.userOpHash;
  check('accepted with the bundler\'s own userOpHash: counted ONCE, under the returned hash, nothing left under the device hash',
    r4.userOpHash === USEROP_HASH && h4 !== USEROP_HASH && (await countedFor(USEROP_HASH)).length === 2 && (await countedFor(h4 ?? '#')).length === 0);

  stopRec();
  uninstall();
}

// ---------------------------------------------------------------------------
// Slice p31-10: an error answer to eth_sendUserOperation is a refusal only
// without evidence that the bundler holds the operation. aa.ts
// submitWithPendingRecord asks the bundler ONCE for the device's userOpHash
// (eth_getUserOperationByHash, bounded by BROADCAST_LOOKUP_TIMEOUT_MS): found
// = accepted (the record stays, the spend is the accepted operation's, the
// operation-sent event fires once); null, a failed lookup or no answer in
// time = a refusal exactly as before. The engine's real httpTransport over a
// fake fetch; the app's real pending recorder and spending recorder over
// in-memory stores.
// ---------------------------------------------------------------------------
{
  console.log('\nSlice p31-10: an error answer from the bundler, then one lookup of the operation by its hash');
  const { mock } = await import('node:test');
  const { httpTransport } = await import('@shiba-wallet/chains-evm');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const { addAaBroadcastRecorder, sendAa: sendAaReal } = await import('../src/wallet/aa.ts');
  const { pendingUserOpBroadcastRecorder, parseRegistry } = await import('../src/wallet/pending-transactions.ts');
  const spending = await import('../src/wallet/spending-policy.ts');
  const realSetTimeout = globalThis.setTimeout;
  const realDelay = (ms) => new Promise((r) => realSetTimeout(r, ms));
  const flush = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  };
  const KEY = 'shiba-wallet.pending-tx.v1';
  const memStore = () => {
    const map = new Map();
    return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
  };
  const opsIn = (text) => (text ? parseRegistry(text).records.filter((r) => r.kind === 'userop') : []);
  const spendStore = memStore();
  const scope = { chain: 'eip155:1', owner: owner.address };
  await spending.saveSpendingPolicy(scope, { token: spending.NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 10n ** 30n, windowSeconds: 86400, countFees: true }, [spending.NATIVE_TOKEN], { store: spendStore });
  const uninstall = spending.installSpendingRecorder(spendStore);
  const countedFor = async (hash) => {
    await spending.flushSpendingWrites();
    return (await spending.listSpendRecords(scope, spendStore)).records.filter((r) => r.ref.toLowerCase() === hash.toLowerCase());
  };
  const store = memStore();
  const stopRec = addAaBroadcastRecorder(pendingUserOpBroadcastRecorder(store));
  const accepted = [];
  const stopOps = addAaOperationSentListener((e) => void accepted.push(e));
  // `onSend()` answers eth_sendUserOperation, `onLookup(hash)` answers
  // eth_getUserOperationByHash ({ result } or { error }; 'silent' = never
  // answers); every other bundler method goes to the fake bundler. The
  // registry and the spend history at the moment of the send are captured.
  let laneMoves = 0;
  function bundleFor(onSend, onLookup) {
    const inner = fakeBundler({});
    const seen = [];
    let lookupResolve;
    const lookupReached = new Promise((r) => (lookupResolve = r));
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      const entry = { method, params, hasSignal: init.signal !== undefined };
      seen.push(entry);
      let body;
      if (method === 'eth_sendUserOperation') {
        const at = opsIn(store.map.get(KEY));
        entry.hash = at[at.length - 1]?.userOpHash;
        entry.countedAtSend = entry.hash ? await countedFor(entry.hash) : [];
        const answer = onSend();
        if (answer.status) return { ok: false, status: answer.status, json: async () => ({}) };
        body = answer;
      } else if (method === 'eth_getUserOperationByHash') {
        lookupResolve(entry);
        if (onLookup === 'silent') return new Promise(() => undefined);
        body = onLookup(params[0]);
      } else {
        try {
          body = { result: await inner(method, params) };
        } catch (e) {
          body = { error: { code: -32000, message: e.message } };
        }
      }
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, ...body }) };
    };
    // Each operation starts after the previous one moved the account's lane
    // on (its EntryPoint sequence one higher), so the "an earlier operation
    // is still waiting" guard (slice p29-G) lets it through.
    const node = fakeNode({ nonce: 100n + BigInt(laneMoves++) });
    const bundle = createAaClient({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      transportFor: (url) => (url === 'https://node.example' ? node : httpTransport(url, fetchFn)),
    });
    const lookups = () => seen.filter((x) => x.method === 'eth_getUserOperationByHash');
    const sendHash = () => seen.find((x) => x.method === 'eth_sendUserOperation')?.hash;
    return { bundle, seen, lookups, sendHash, lookupReached };
  }
  const refusal = { error: { code: -32602, message: 'AA25 invalid account nonce' } };
  const run = async (amountStep, onSend, onLookup) => {
    const b = bundleFor(onSend, onLookup);
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT + amountStep);
    const before = accepted.length;
    let result = null;
    let error = null;
    try {
      result = await sendAaReal(b.bundle, owner, q, { kind: 'send' });
    } catch (e) {
      error = e;
    }
    return { b, q, result, error, hash: b.sendHash(), events: accepted.length - before };
  };

  // Found: accepted.
  const a = await run(10n, () => refusal, () => ({ result: { userOperation: { sender: SENDER }, entryPoint: ENTRYPOINT_V07, blockNumber: null } }));
  check('a bundler error, then the operation found by its hash: sendAa returns the device userOpHash, the operation-sent event fires once',
    a.error === null && typeof a.hash === 'string' && a.result?.userOpHash === a.hash && a.events === 1 && accepted[accepted.length - 1]?.userOpHash === a.hash, String(a.error?.message));
  check('…exactly ONE lookup, of the device userOpHash, at the operation\'s own bundler, with no abort signal of its own',
    a.b.lookups().length === 1 && a.b.lookups()[0].params[0] === a.hash && a.b.lookups()[0].hasSignal === false);
  check('…the record stays (Pending on this phone lists it)', opsIn(store.map.get(KEY)).some((r) => r.userOpHash === a.hash));
  check('…SPENDING: counted at the request and kept, ONCE (the acceptance bookkeeping; the sent listener adds nothing)',
    a.b.seen.find((x) => x.method === 'eth_sendUserOperation')?.countedAtSend.length === 2 && (await countedFor(a.hash ?? '#')).length === 2);
  check('…no stand-in note is claimed for it (gasEstimateSource not known on this path)', a.result?.gasEstimateSource === undefined);

  // sendAa's own reading of submitWithPendingRecord's answer: an operation found by the lookup after an error
  // answer goes on under the device's userOpHash (the hash looked up), with no gasEstimateSource and no gasEstimate
  // on its operation-sent event; the result keeps its two keys. Each choice has a mutant of aa.ts that fails it.
  const foundRun = async (mod) => {
    const inner = fakeBundler({});
    const lookups = [];
    const bundler = async (method, params) => {
      if (method === 'eth_sendUserOperation') throw new Error('RPC error -32602: AA25 invalid account nonce (eth_sendUserOperation)');
      if (method === 'eth_getUserOperationByHash') {
        lookups.push(params[0]);
        return { userOperation: { sender: SENDER }, entryPoint: ENTRYPOINT_V07 };
      }
      return inner(method, params);
    };
    const node = fakeNode({ nonce: 100n + BigInt(laneMoves++) });
    const events = [];
    const off = mod.addAaOperationSentListener((e) => void events.push(e));
    try {
      const fbundle = mod.createAaClient({
        nodeUrl: 'https://node.example',
        bundlerUrl: 'https://bundler.example',
        factory: FACTORY_INPUT,
        transportFor: (url) => (url === 'https://node.example' ? node : bundler),
      });
      const q = await mod.prepareAaSend(fbundle, owner.address, RECIPIENT, AMOUNT + 30n + BigInt(laneMoves));
      const result = await mod.sendAa(fbundle, owner, q, { kind: 'send' }).then((r) => r, (e) => ({ error: e }));
      return { result, events, lookups };
    } catch (e) {
      return { result: { error: e }, events, lookups };
    } finally {
      off();
    }
  };
  const foundOk = (r) =>
    r.lookups.length === 1 && r.result?.userOpHash === r.lookups[0] && r.result.gasEstimateSource === undefined &&
    JSON.stringify(Object.keys(r.result)) === '["userOpHash","gasEstimateSource"]' &&
    r.events.length === 1 && r.events[0].userOpHash === r.lookups[0] && !('gasEstimate' in r.events[0]);
  const foundDetail = (r) => `${r.result?.error?.message ?? JSON.stringify(r.result ?? null)} lookups=${r.lookups.length} events=${r.events.length}`;
  const realFound = await foundRun({ addAaOperationSentListener, createAaClient, prepareAaSend, sendAa: sendAaReal });
  check('sendAa, found after an error answer: the device userOpHash, gasEstimateSource undefined, one operation-sent event with no gasEstimate key',
    foundOk(realFound), foundDetail(realFound));
  // A mutant of aa.ts, run through foundRun; a failure to build or load it is the check's own failure line.
  const foundMutant = async (name, from, to) => {
    let r;
    try {
      r = await foundRun(await importAaMutant([[from, to]]));
    } catch (e) {
      check(name, false, `the mutant could not be run: ${e?.message ?? e}`);
      return;
    }
    check(name, !foundOk(r), foundDetail(r));
  };
  await foundMutant('M-F1 caught: sendAa claiming the pre-checked stand-in for an operation found after an error answer fails the check "sendAa, found after an error answer"',
    "    const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;\n",
    "    const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : 'pre-checked';\n");
  await foundMutant('M-F2 caught: sendAa treating an operation found after an error answer as refused fails the check "sendAa, found after an error answer"',
    "    const userOpHash = submitted.accepted === 'answer' ? submitted.result.userOpHash : submitted.userOpHash;\n",
    "    if (submitted.accepted !== 'answer') throw new Error('refused');\n    const userOpHash = submitted.result.userOpHash;\n");

  // An HTTP 4xx answer, then found: accepted too.
  const a2 = await run(11n, () => ({ status: 409 }), () => ({ result: { userOperation: { sender: SENDER } } }));
  check('an HTTP 409 answer, then found by its hash: accepted, listed, counted once',
    a2.error === null && a2.result?.userOpHash === a2.hash && a2.events === 1 && opsIn(store.map.get(KEY)).some((r) => r.userOpHash === a2.hash) &&
      (await countedFor(a2.hash ?? '#')).length === 2, String(a2.error?.message));

  // Null: a refusal exactly as before.
  const b = await run(12n, () => ({ error: { code: -32500, message: "AA21 didn't pay prefund" } }), () => ({ result: null }));
  check('a bundler error, then null: the original error unchanged (describeAaError still names the prefund), no event',
    /AA21/.test(b.error?.message ?? '') && b.error?.name !== 'BroadcastOutcomeUnknownError' && b.events === 0 &&
      describeAaError(b.error, { accountType: b.q.accountType, deployed: b.q.deployed, sender: b.q.sender })?.title === AA_FUNDING_TITLE);
  check('…one lookup; the record removed; the spend counted at the request and released',
    b.b.lookups().length === 1 && !opsIn(store.map.get(KEY)).some((r) => r.userOpHash === b.hash) &&
      b.b.seen.find((x) => x.method === 'eth_sendUserOperation')?.countedAtSend.length === 2 && (await countedFor(b.hash ?? '#')).length === 0);

  // A failed lookup: a refusal exactly as before.
  const c = await run(13n, () => refusal, () => ({ error: { code: -32601, message: 'Method not found' } }));
  check('a bundler error, then a lookup that failed: a refusal as before (error unchanged, record removed, spend released)',
    /AA25/.test(c.error?.message ?? '') && c.error?.name !== 'BroadcastOutcomeUnknownError' && c.events === 0 && c.b.lookups().length === 1 &&
      !opsIn(store.map.get(KEY)).some((r) => r.userOpHash === c.hash) && (await countedFor(c.hash ?? '#')).length === 0);
  const c2 = await run(14n, () => refusal, () => ({ result: [1, 2] }));
  check('…an answer that is neither null nor an object counts as a failed lookup: a refusal as before',
    /AA25/.test(c2.error?.message ?? '') && c2.events === 0 && !opsIn(store.map.get(KEY)).some((r) => r.userOpHash === c2.hash));

  // The lookup's own time limit.
  const tb = bundleFor(() => refusal, 'silent');
  const tq = await prepareAaSend(tb.bundle, owner.address, RECIPIENT, AMOUNT + 15n);
  mock.timers.enable({ apis: ['setTimeout'] });
  let tErr;
  let early;
  try {
    const p = sendAaReal(tb.bundle, owner, tq, { kind: 'send' }).then(() => null, (e) => e);
    await Promise.race([tb.lookupReached, realDelay(5_000)]);
    await flush();
    mock.timers.tick(outcome.BROADCAST_LOOKUP_TIMEOUT_MS - 1);
    await flush();
    let settled = false;
    p.then(() => (settled = true));
    await flush();
    early = settled;
    mock.timers.tick(1);
    tErr = await p;
  } finally {
    mock.timers.reset();
  }
  const tHash = tb.sendHash();
  check('a bundler error, then a lookup that never answers: still waiting one millisecond before BROADCAST_LOOKUP_TIMEOUT_MS', early === false);
  check('…at 5 s: a refusal as before (error unchanged, record removed, spend released)',
    /AA25/.test(tErr?.message ?? '') && tErr?.name !== 'BroadcastOutcomeUnknownError' && !opsIn(store.map.get(KEY)).some((r) => r.userOpHash === tHash) &&
      (await countedFor(tHash ?? '#')).length === 0);

  // submitWithPendingRecord itself: what it answers when the lookup found the operation (the device's userOpHash
  // and the signed userOp the hook received, marked as found after an error, never dressed as the submission's
  // own result), and when the bundler accepted it (the submission's own result, untouched).
  const fakeOp = { sender: SENDER, nonce: 5n, signature: '0x1234' };
  const deviceHash = `0x${'5a'.repeat(32)}`;
  const lookupsSeen = [];
  const base = (answer) => ({
    chain: 'eip155:1', sender: SENDER, owner: owner.address, kind: 'cold-aa', resend: null,
    bundler: async (method, params) => {
      lookupsSeen.push({ method, params });
      if (typeof answer === 'function') return answer();
      return answer;
    },
  });
  const direct = await submitWithPendingRecord(base({ userOperation: { sender: SENDER } }), await laneDecision(), async (beforeSend) => {
    await beforeSend(fakeOp, deviceHash);
    throw new Error('RPC error -32602: AA25 invalid account nonce (eth_sendUserOperation)');
  }).then((r) => r, (e) => e);
  const directOk = (d) => d?.accepted === 'found-after-error' && d.userOpHash === deviceHash && d.userOp === fakeOp && JSON.stringify(Object.keys(d)) === '["accepted","userOpHash","userOp"]';
  check('submitWithPendingRecord, found: answers { accepted: "found-after-error", userOpHash, userOp } from the hook (no submission result), after one eth_getUserOperationByHash',
    directOk(direct) && lookupsSeen.length === 1 && lookupsSeen[0].method === 'eth_getUserOperationByHash' &&
      lookupsSeen[0].params[0] === deviceHash && opsIn(store.map.get(KEY)).some((r) => r.userOpHash === deviceHash), direct?.message ?? JSON.stringify(direct ?? null, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
  const engineResult = { userOpHash: `0x${'5c'.repeat(32)}`, userOp: fakeOp, gasEstimateSource: 'send-time' };
  const answered = await submitWithPendingRecord(base(() => { throw new Error('no lookup expected'); }), await laneDecision(), async (beforeSend) => {
    await beforeSend({ ...fakeOp, nonce: 7n }, `0x${'5c'.repeat(32)}`);
    return engineResult;
  }).then((r) => r, (e) => e);
  check('submitWithPendingRecord, accepted: answers { accepted: "answer", result } with the submission\'s own result (the same object), no lookup',
    answered?.accepted === 'answer' && answered.result === engineResult && JSON.stringify(Object.keys(answered)) === '["accepted","result"]' && lookupsSeen.length === 1,
    answered?.message);
  {
    // M-F3: the fabricated result restored (the found operation dressed as the submission's own result).
    let m3 = null;
    let m3Error = null;
    try {
      const from = "        return { accepted: 'found-after-error', userOpHash: done.event.userOpHash, userOp: done.op };\n";
      m3 = await importAaMutant([[from, "        return { accepted: 'answer', result: { userOpHash: done.event.userOpHash, userOp: done.op } as unknown as T };\n"]]);
    } catch (e) {
      m3Error = e;
    }
    const m3Base = { ...base(null), bundler: async () => ({ userOperation: { sender: SENDER } }) };
    const m3Direct = m3 && (await m3.submitWithPendingRecord(m3Base, await laneDecision(m3), async (beforeSend) => {
      await beforeSend(fakeOp, deviceHash);
      throw new Error('RPC error -32602: AA25 invalid account nonce (eth_sendUserOperation)');
    }).then((r) => r, (e) => e));
    check('M-F3 caught: the fabricated result restored fails the check "submitWithPendingRecord, found" above',
      m3 !== null && !directOk(m3Direct), m3Error ? `the mutant could not be built: ${m3Error.message}` : JSON.stringify(m3Direct ?? null, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
  }
  const beforeHook = await submitWithPendingRecord(base(() => { throw new Error('no lookup expected'); }), await laneDecision(), async () => {
    throw new Error('estimate failed');
  }).then(() => null, (e) => e);
  check('…a failure before the hook makes no lookup (nothing was handed over)', beforeHook?.message === 'estimate failed' && lookupsSeen.length === 1);
  const throwing = await submitWithPendingRecord(base(() => { throw new Error('lookup exploded'); }), await laneDecision(), async (beforeSend) => {
    await beforeSend({ ...fakeOp, nonce: 6n }, `0x${'5b'.repeat(32)}`);
    throw new Error('refused');
  }).then(() => null, (e) => e);
  check('…a lookup that throws: the original error rethrown unchanged, the record removed',
    throwing?.message === 'refused' && !opsIn(store.map.get(KEY)).some((r) => r.userOpHash === `0x${'5b'.repeat(32)}`));

  stopOps();
  stopRec();
  uninstall();
}

const op = sendBundlerT.lastOp;
check('submitted op sender is the counterfactual account', same(op.sender, SENDER));
check('undeployed send carries factory + factoryData', same(op.factory, FACTORY_INPUT) && typeof op.factoryData === 'string' && op.factoryData.length > 2);
check('nonce came from EntryPoint.getNonce (0x7)', op.nonce === '0x7');
check(
  'signature is 65 bytes and not the stub',
  typeof op.signature === 'string' &&
    op.signature.length === 132 &&
    op.signature !== '0x' + '01'.repeat(64) + '1b',
);
const bundlerOrder = sendBundlerT.calls.map((c) => c.method);
check(
  'bundler saw estimate before send (stub -> estimate -> sign -> send)',
  bundlerOrder.indexOf('eth_estimateUserOperationGas') <
    bundlerOrder.indexOf('eth_sendUserOperation'),
  JSON.stringify(bundlerOrder),
);

const { summary } = await waitForAaReceipt(sendBundle, userOpHash, {
  timeoutMs: 5000,
  pollMs: 1,
});
check('receipt poll waited through null polls and found the receipt', summary.txHash === TX_HASH);
check('receipt success flag surfaced', summary.success === true);

// ---------------------------------------------------------------------------
// 4. Defensive receipt summarizer (bundler-dependent shapes)
// ---------------------------------------------------------------------------

console.log('\nReceipt-shape handling (never fabricate):');

check(
  'spec shape: nested receipt.transactionHash + boolean success',
  (() => {
    const s = summarizeAaReceipt(specReceipt);
    return s.txHash === TX_HASH && s.success === true;
  })(),
);
check(
  'hex success "0x1"/"0x0" maps to true/false',
  summarizeAaReceipt({ success: '0x1' }).success === true &&
    summarizeAaReceipt({ success: '0x0' }).success === false,
);
check(
  'flattened top-level transactionHash is accepted',
  summarizeAaReceipt({ transactionHash: TX_HASH }).txHash === TX_HASH,
);
check(
  'malformed hash (too short) yields null, not a guess',
  summarizeAaReceipt({ receipt: { transactionHash: '0x1234' } }).txHash === null,
);
check(
  'unknown shapes yield all-null',
  (() => {
    const a = summarizeAaReceipt(null);
    const b = summarizeAaReceipt('0xnothing');
    const c = summarizeAaReceipt({ weird: true, success: 'yes' });
    return (
      a.txHash === null && a.success === null &&
      b.txHash === null && b.success === null &&
      c.txHash === null && c.success === null
    );
  })(),
);

// ---------------------------------------------------------------------------
// Phase 5, item 2: ERC-7677 paymaster config + sponsored quotes + AA Max
// ---------------------------------------------------------------------------
console.log('\ncheck-aa: paymaster configuration');
await (async () => {
  const pmStore = memoryStore();
  const okTransport = () => async (method) => {
    if (method === 'pm_getPaymasterStubData') {
      return { paymaster: '0x' + '66'.repeat(20), paymasterData: '0x00' };
    }
    throw new Error(`unexpected ${method}`);
  };
  await setAaPaymaster(AA_CHAIN, 'https://pm.example/rpc/', '{"policyId":"p1"}', {
    store: pmStore,
    transportFor: okTransport,
  });
  const cfg = await getAaConfig(AA_CHAIN, pmStore);
  check('paymaster url saved trimmed', cfg.paymasterUrl === 'https://pm.example/rpc');
  check('paymaster context persisted', cfg.paymasterContext === '{"policyId":"p1"}');
  check('paymaster verify timestamp set', typeof cfg.paymasterVerifiedAt === 'string');

  // A structured policy error still verifies (endpoint speaks 7677).
  const policyErrorTransport = () => async () => {
    throw new Error('RPC error -32521: policy rejected this operation (pm_getPaymasterStubData)');
  };
  await setAaPaymaster(AA_CHAIN, 'https://pm2.example', '', {
    store: pmStore,
    transportFor: policyErrorTransport,
  });
  check('policy-error endpoint accepted', (await getAaConfig(AA_CHAIN, pmStore)).paymasterUrl === 'https://pm2.example');

  // Rejections persist nothing.
  const before = await getAaConfig(AA_CHAIN, pmStore);
  await checkRejects(
    'method-not-found endpoint refused',
    () => setAaPaymaster(AA_CHAIN, 'https://not-pm.example', '', {
      store: pmStore,
      transportFor: () => async () => { throw new Error('RPC error -32601: method not found'); },
    }),
    'not an ERC-7677 paymaster',
  );
  await checkRejects(
    'unreachable endpoint refused',
    () => setAaPaymaster(AA_CHAIN, 'https://down.example', '', {
      store: pmStore,
      transportFor: () => async () => { throw new Error('fetch failed: ECONNREFUSED'); },
    }),
    'unreachable',
  );
  await checkRejects(
    'invalid context JSON refused',
    () => setAaPaymaster(AA_CHAIN, 'https://pm.example', 'not-json', {
      store: pmStore,
      transportFor: okTransport,
    }),
    'valid JSON',
  );
  await checkRejects(
    'non-http url refused',
    () => setAaPaymaster(AA_CHAIN, 'ftp://pm.example', '', { store: pmStore, transportFor: okTransport }),
    'Endpoints must use https://',
  );
  await checkRejects(
    'plain http:// paymaster refused with the https sentence',
    () => setAaPaymaster(AA_CHAIN, 'http://pm.example/rpc', '', { store: pmStore, transportFor: okTransport }),
    'Endpoints must use https:// (plain http:// is accepted only for localhost or 10.0.2.2 during development).',
  );
  const after = await getAaConfig(AA_CHAIN, pmStore);
  check('rejections persisted nothing', after.paymasterUrl === before.paymasterUrl
    && after.paymasterContext === before.paymasterContext);
  // Loopback development exception for a local paymaster.
  await setAaPaymaster(AA_CHAIN, 'http://127.0.0.1:3000', '', { store: pmStore, transportFor: okTransport });
  check(
    'loopback http://127.0.0.1 paymaster accepted after the probe',
    (await getAaConfig(AA_CHAIN, pmStore)).paymasterUrl === 'http://127.0.0.1:3000',
  );

  await clearAaPaymaster(AA_CHAIN, pmStore);
  check('clear removes paymaster config', (await getAaConfig(AA_CHAIN, pmStore)).paymasterUrl === null);

  // verifyAaPaymaster direct accept path.
  let accepted = true;
  try { await verifyAaPaymaster(async () => ({ ok: true }), 1n, null); } catch { accepted = false; }
  check('verify accepts a result response', accepted);
})();

// ---------------------------------------------------------------------------
// Phase 10, item 2: ZeroDev's paymaster refusal shapes (observed live on
// Sepolia 2026-10-02 with scripts/testnet/paymaster-probe.mjs). The project
// RPC answers HTTP 400 with a bare {"error":"<text>"} body, not a JSON-RPC
// error object, both for a policy refusal and for an unknown method. The
// engine's httpTransport hid that body, so a reachable ERC-7677 endpoint was
// reported as "unreachable or not JSON-RPC".
// ---------------------------------------------------------------------------
console.log('\ncheck-aa: paymaster probe transport (ZeroDev refusal shapes)');
await (async () => {
  const ZERODEV_POLICY_REFUSAL =
    'userOp did not match any gas sponsoring policies or (no ERC20 gas token data present)';
  const ZERODEV_UNSUPPORTED = 'Unsupported method: pm_getPaymasterStubData. See available methods at';
  const fakeFetch = (status, body) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (typeof body === 'string') throw new SyntaxError('Unexpected token');
      return body;
    },
  });
  const via = (status, body) => (url) => paymasterProbeTransport(url, fakeFetch(status, body));

  // The transport itself keeps the server's words.
  const policyMessage = await paymasterProbeTransport('https://pm.example', fakeFetch(400, { error: ZERODEV_POLICY_REFUSAL }))(
    'pm_getPaymasterStubData',
    [],
  ).then(() => 'resolved', (e) => e.message);
  check(
    'HTTP 400 bare-string error keeps the policy text verbatim',
    policyMessage === `RPC error (no code): ${ZERODEV_POLICY_REFUSAL} (pm_getPaymasterStubData)`,
    policyMessage,
  );
  const objectMessage = await paymasterProbeTransport(
    'https://pm.example',
    fakeFetch(400, { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } }),
  )('pm_getPaymasterStubData', []).then(() => 'resolved', (e) => e.message);
  check(
    'HTTP 400 JSON-RPC error object keeps code and message',
    objectMessage === 'RPC error -32601: Method not found (pm_getPaymasterStubData)',
    objectMessage,
  );
  const okResult = await paymasterProbeTransport(
    'https://pm.example',
    fakeFetch(200, { jsonrpc: '2.0', id: 1, result: { paymaster: '0x' + '66'.repeat(20), paymasterData: '0x' } }),
  )('pm_getPaymasterStubData', []);
  check('HTTP 200 result is returned', okResult?.paymaster === '0x' + '66'.repeat(20));

  // Save-time verification with those shapes.
  const store = memoryStore();
  await setAaPaymaster(AA_CHAIN, 'https://zd.example/api/v3/p/chain/11155111', '', {
    store,
    transportFor: via(400, { error: ZERODEV_POLICY_REFUSAL }),
  });
  check(
    'ZeroDev "no matching gas sponsoring policy" refusal is accepted as a structured policy error',
    (await getAaConfig(AA_CHAIN, store)).paymasterUrl === 'https://zd.example/api/v3/p/chain/11155111',
  );
  const before = await getAaConfig(AA_CHAIN, store);
  await checkRejects(
    'ZeroDev "Unsupported method" text (HTTP 400, no code) is refused as not a paymaster',
    () => setAaPaymaster(AA_CHAIN, 'https://zd-bundler-only.example', '', {
      store,
      transportFor: via(400, { error: ZERODEV_UNSUPPORTED }),
    }),
    'not an ERC-7677 paymaster',
  );
  await checkRejects(
    'HTTP 502 with a non-JSON body is still refused as unreachable',
    () => setAaPaymaster(AA_CHAIN, 'https://gateway-down.example', '', {
      store,
      transportFor: via(502, '<html>Bad gateway</html>'),
    }),
    'unreachable',
  );
  await checkRejects(
    'HTTP 200 without a result or error is refused',
    () => setAaPaymaster(AA_CHAIN, 'https://odd.example', '', {
      store,
      transportFor: via(200, { jsonrpc: '2.0', id: 1 }),
    }),
    'unreachable',
  );
  const after = await getAaConfig(AA_CHAIN, store);
  check('refused shapes persisted nothing', after.paymasterUrl === before.paymasterUrl);

  // The DEFAULT transport (no transportFor) is the body-preserving one: with
  // httpTransport this exact answer was refused as "unreachable".
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch(400, { error: ZERODEV_POLICY_REFUSAL });
  try {
    const defaultStore = memoryStore();
    await setAaPaymaster(AA_CHAIN, 'https://zd-default.example', '', { store: defaultStore });
    check(
      'setAaPaymaster default transport accepts the ZeroDev policy refusal',
      (await getAaConfig(AA_CHAIN, defaultStore)).paymasterUrl === 'https://zd-default.example',
    );
  } catch (e) {
    check('setAaPaymaster default transport accepts the ZeroDev policy refusal', false, e.message);
  } finally {
    globalThis.fetch = realFetch;
  }
})();

console.log('\ncheck-aa: sponsored quote, pipeline, and AA Max');
await (async () => {
  const FACTORY = '0x' + '55'.repeat(20);
  const SENDER_WORD = '0x' + '00'.repeat(12) + 'ab'.repeat(20);
  const pmCalls = [];
  const transportFor = (url) => async (method, params) => {
    if (url.includes('pm.example')) {
      pmCalls.push(method);
      if (method === 'pm_getPaymasterStubData' || method === 'pm_getPaymasterData') {
        // A paymaster verification limit, as ERC-7677 paymasters give for
        // EntryPoint v0.7: without one anywhere the operation would carry 0,
        // which the engine now refuses as impossible (gasLimitProblems).
        return { paymaster: '0x' + '66'.repeat(20), paymasterData: '0x01', paymasterVerificationGasLimit: '0x400' };
      }
      throw new Error(`unexpected pm ${method}`);
    }
    if (url.includes('bundler')) {
      if (method === 'eth_supportedEntryPoints') return [ENTRYPOINT_V07];
      if (method === 'eth_estimateUserOperationGas') {
        return { callGasLimit: '0x100', verificationGasLimit: '0x200', preVerificationGas: '0x300' };
      }
      if (method === 'eth_sendUserOperation') return '0x' + 'ab'.repeat(32);
      throw new Error(`unexpected bundler ${method}`);
    }
    // node
    if (method === 'eth_chainId') return '0x1';
    if (method === 'eth_getCode') return '0x6001';
    if (method === 'eth_call') {
      const to = params[0].to;
      if (to === FACTORY) return SENDER_WORD;
      return '0x2'; // EntryPoint.getNonce
    }
    if (method === 'eth_getBalance') return '0xde0b6b3a7640000'; // 1 ETH
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x5f5e100';
    throw new Error(`unexpected node ${method}`);
  };

  const sponsored = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY,
    chainId: 1n,
    transportFor,
    paymaster: { url: 'https://pm.example', contextJson: '{"policyId":"p1"}' },
  });
  check('bundle reports sponsorship', sponsored.sponsored === true);

  const quote = await prepareAaSend(sponsored, '0x' + '11'.repeat(20), '0x' + '22'.repeat(20), 10n ** 17n);
  check('sponsored quote has zero user fee', quote.fee === 0n && quote.sponsored === true);
  check('sponsored total equals the amount', quote.total === 10n ** 17n);

  // Nearly the whole balance passes under sponsorship (fee not charged).
  const bigAmount = 10n ** 18n; // exactly the balance
  const bigQuote = await prepareAaSend(sponsored, '0x' + '11'.repeat(20), '0x' + '22'.repeat(20), bigAmount);
  check('sponsored balance check is amount-only', bigQuote.total === bigAmount);

  const maxSponsored = await maxAaSend(sponsored, '0x' + '11'.repeat(20), '0x' + '22'.repeat(20));
  check('sponsored max = full balance', maxSponsored === 10n ** 18n);

  const selfPaid = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY,
    chainId: 1n,
    transportFor,
  });
  const maxSelf = await maxAaSend(selfPaid, '0x' + '11'.repeat(20), '0x' + '22'.repeat(20));
  // This fake node answers every EntryPoint eth_call with 0x2, so the
  // EntryPoint deposit reads as 2 wei: the account must top up its deposit
  // during validation and the quote carries aa.ts's
  // AA_DEPOSIT_TOPUP_VERIFICATION_GAS (40,000) on the verification limit.
  const gasTotal = 0x100n + 0x200n + 40_000n + 0x300n;
  // Phase 29 item 1 (a): Max reserves the displayed worst case, which adds the
  // 1 % gas-estimate margin to that total (415.36 gas, rounded up to 416).
  const worst = (gasTotal + 416n) * (2n * 1_000_000_000n + 100_000_000n);
  check('self-paid max = balance minus the displayed worst-case fee (the estimate plus its 1 % margin)', maxSelf === 10n ** 18n - worst);

  // Sponsored pipeline: the engine's two-phase 7677 flow must hit the
  // paymaster transport before and after estimation.
  const seedOwner = (() => {
    const seed = mnemonicToSeed('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
    return evmKeyProvider.deriveAccount(seed, 0, 0);
  })();
  pmCalls.length = 0;
  await sendAa(sponsored, seedOwner, quote);
  check('pipeline called stub then final paymaster data',
    pmCalls[0] === 'pm_getPaymasterStubData' && pmCalls.includes('pm_getPaymasterData'));

  // Bundler priority-fee floor (found live on Sepolia 2026-10-01: the node
  // suggested 0.001 gwei, Alchemy's bundler required 0.1 gwei).
  console.log('\npriority-fee floor');
  const low = { maxFeePerGas: 2_001_000_000n, maxPriorityFeePerGas: 1_000_000n };
  check('no floor leaves fees unchanged', applyPriorityFeeFloor(low, null) === low);
  check('floor below suggestion leaves fees unchanged',
    applyPriorityFeeFloor(low, 500_000n) === low);
  const raised = applyPriorityFeeFloor(low, 100_000_000n);
  check('floor above suggestion raises the priority fee to the floor',
    raised.maxPriorityFeePerGas === 100_000_000n);
  check('raising the priority fee raises maxFeePerGas by the same amount (base allowance kept)',
    raised.maxFeePerGas === 2_001_000_000n + 99_000_000n);
  check('floor from a bundler that serves rundler_maxPriorityFeePerGas',
    (await bundlerPriorityFeeFloor(async (m) => (m === 'rundler_maxPriorityFeePerGas' ? '0x5f5e100' : null)))
      === 100_000_000n);
  check('no floor from a bundler that rejects the method',
    (await bundlerPriorityFeeFloor(async () => { throw new Error('method not found'); })) === null);
  check('no floor from a malformed answer',
    (await bundlerPriorityFeeFloor(async () => 'not-hex')) === null);
  check('floor from a Pimlico-compatible bundler (standard tier) when rundler is absent',
    (await bundlerPriorityFeeFloor(async (m) => {
      if (m === 'rundler_maxPriorityFeePerGas') throw new Error('-32601');
      if (m === 'pimlico_getUserOperationGasPrice') {
        return { slow: { maxPriorityFeePerGas: '0x1' }, standard: { maxPriorityFeePerGas: '0x119fb8' }, fast: { maxPriorityFeePerGas: '0x2' } };
      }
      return null;
    })) === 0x119fb8n);
  check('rundler answer wins when both are served',
    (await bundlerPriorityFeeFloor(async (m) =>
      m === 'rundler_maxPriorityFeePerGas' ? '0x5f5e100' : { standard: { maxPriorityFeePerGas: '0x1' } },
    )) === 100_000_000n);
  check('malformed Pimlico tier yields no floor',
    (await bundlerPriorityFeeFloor(async (m) =>
      m === 'rundler_maxPriorityFeePerGas' ? null : { standard: { maxPriorityFeePerGas: 12 } },
    )) === null);
  check('the existing fake bundler (no such method) leaves the quote on the node suggestion',
    quote.maxPriorityFeePerGas === 100_000_000n);

  // Send-time fee floor (the 2026-10-04 emulator run: ZeroDev refused a
  // revoke AFTER the biometric prompt with "maxPriorityFeePerGas must be at
  // least 32305086 (current maxPriorityFeePerGas: 29835424)"). Quotes carry
  // AA_FEE_FLOOR_HEADROOM_PERCENT over the floor; sendAa never raises the
  // fees, re-reads the floor before signing and refuses when even the
  // headroom no longer meets it; a quote is submitted at most once.
  console.log('\nsend-time fee floor');
  {
    // The CTO raised the headroom from 25 % to 100 % on 2026-10-04 (AGENTS.md,
    // phase 13 fee-floor fixes): with 100 % the quote is exactly twice the floor.
    check('headroom is the stated 100 %', AA_FEE_FLOOR_HEADROOM_PERCENT === 100n);
    check('withFeeFloorHeadroom doubles exactly (29835424 → 59670848; 3 → 6; 100 → 200; 0 → 0)',
      withFeeFloorHeadroom(29_835_424n) === 59_670_848n && withFeeFloorHeadroom(3n) === 6n && withFeeFloorHeadroom(100n) === 200n && withFeeFloorHeadroom(0n) === 0n);
    const node = { maxFeePerGas: 2_001_000_000n, maxPriorityFeePerGas: 1_000_000n };
    check('no floor: fees returned unchanged (same object)', quoteFeesOverFloor(node, null) === node);
    const q1 = quoteFeesOverFloor(node, { maxPriorityFeePerGas: 29_835_424n, maxFeePerGas: null });
    check('priority floor + 100 %, base allowance kept on maxFeePerGas',
      q1.maxPriorityFeePerGas === 59_670_848n && q1.maxFeePerGas === 2_001_000_000n + (59_670_848n - 1_000_000n));
    const high = { maxFeePerGas: 9_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n };
    check('a suggestion already at or above floor + 100 % is unchanged (same object)',
      quoteFeesOverFloor(high, { maxPriorityFeePerGas: 1_000_000_000n, maxFeePerGas: 4_500_000_000n }) === high);
    check('…but a floor one wei higher raises it (twice the floor is above the suggestion)',
      quoteFeesOverFloor(high, { maxPriorityFeePerGas: 1_000_000_001n, maxFeePerGas: null }).maxPriorityFeePerGas === 2_000_000_002n);
    const q2 = quoteFeesOverFloor(node, { maxPriorityFeePerGas: 1n, maxFeePerGas: 4_000_000_000n });
    check('an Alto-style maxFeePerGas minimum is met with the same headroom', q2.maxFeePerGas === 8_000_000_000n && q2.maxPriorityFeePerGas === 1_000_000n);
    check('the observed refusal is a shortfall (floor 32305086 above the quoted 29835424)',
      /at least 32305086 wei .* above the 29835424 wei/.test(
        feeFloorShortfall({ maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 29_835_424n }, { maxPriorityFeePerGas: 32_305_086n, maxFeePerGas: null }) ?? ''));
    check('…and with the headroom quote it is not (8 % drift fits in 100 %)',
      feeFloorShortfall(quoteFeesOverFloor(node, { maxPriorityFeePerGas: 29_835_424n, maxFeePerGas: null }), { maxPriorityFeePerGas: 32_305_086n, maxFeePerGas: null }) === null);
    check('a floor exactly at the quoted fee passes; one wei above does not',
      feeFloorShortfall(q1, { maxPriorityFeePerGas: q1.maxPriorityFeePerGas, maxFeePerGas: q1.maxFeePerGas }) === null &&
        feeFloorShortfall(q1, { maxPriorityFeePerGas: q1.maxPriorityFeePerGas + 1n, maxFeePerGas: null }) !== null &&
        feeFloorShortfall(q1, { maxPriorityFeePerGas: 1n, maxFeePerGas: q1.maxFeePerGas + 1n }) !== null);
    check('unknown floor: no shortfall', feeFloorShortfall(q1, null) === null);
    const pim = await bundlerFeeFloor(async (m) => {
      if (m === 'rundler_maxPriorityFeePerGas') throw new Error('-32601');
      return { standard: { maxPriorityFeePerGas: '0x1ecf4a8', maxFeePerGas: '0x77359400' } };
    });
    check('bundlerFeeFloor reads both standard-tier fees (Pimlico style)', pim?.maxPriorityFeePerGas === 0x1ecf4a8n && pim?.maxFeePerGas === 2_000_000_000n);
    const pimNoMax = await bundlerFeeFloor(async (m) => (m === 'rundler_maxPriorityFeePerGas' ? null : { standard: { maxPriorityFeePerGas: '0x10', maxFeePerGas: 7 } }));
    check('a malformed maxFeePerGas leaves only that half unknown', pimNoMax?.maxPriorityFeePerGas === 16n && pimNoMax?.maxFeePerGas === null);
    const run = await bundlerFeeFloor(async (m) => (m === 'rundler_maxPriorityFeePerGas' ? '0x5f5e100' : null));
    check('Rundler: priority floor only', run?.maxPriorityFeePerGas === 100_000_000n && run?.maxFeePerGas === null);
    check('isBundlerFeeFloorRefusal: Alto priority + max-fee texts and Rundler text; not other errors',
      isBundlerFeeFloorRefusal('RPC error -32602: maxPriorityFeePerGas must be at least 32305086 (current maxPriorityFeePerGas: 29835424) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)') &&
        isBundlerFeeFloorRefusal('maxFeePerGas must be at least 5 (current maxFeePerGas: 4)') &&
        isBundlerFeeFloorRefusal('precheck failed: maxPriorityFeePerGas is 1000000 but must be at least 100000000') &&
        !isBundlerFeeFloorRefusal("RPC error -32500: AA21 didn't pay prefund"));
    const raw = describeAaError(new Error('RPC error -32602: maxPriorityFeePerGas must be at least 32305086 (current maxPriorityFeePerGas: 29835424) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)'), { accountType: 'kernel-v3.3', deployed: true });
    check('describeAaError: a bundler floor refusal gets the "review again" title and keeps the bundler text',
      raw?.title === AA_FEE_ROSE_TITLE && /must be at least 32305086/.test(raw.detail) && /Review it again/.test(raw.detail));

    // A bundler whose floor (Pimlico style) and estimate can move between
    // the quote and the send, around the module's fake bundler.
    function movingBundler() {
      const base = fakeBundler({});
      const state = { priority: 29_835_424n, maxFee: null, estimate: null };
      const t = async (method, params) => {
        if (method === 'rundler_maxPriorityFeePerGas') throw new Error('RPC error -32601: method not found');
        if (method === 'pimlico_getUserOperationGasPrice') {
          base.calls.push({ method, params });
          return { standard: { maxPriorityFeePerGas: '0x' + state.priority.toString(16), ...(state.maxFee !== null ? { maxFeePerGas: '0x' + state.maxFee.toString(16) } : {}) } };
        }
        if (method === 'eth_estimateUserOperationGas' && state.estimate) {
          base.calls.push({ method, params });
          return state.estimate;
        }
        return base(method, params);
      };
      t.state = state;
      t.base = base;
      return t;
    }
    function movingBundle(nodeOptions = {}) {
      const mb = movingBundler();
      const n = fakeNode(nodeOptions);
      const b = createAaClient({
        nodeUrl: 'https://node.example',
        bundlerUrl: 'https://bundler.example',
        factory: FACTORY_INPUT,
        transportFor: (url) => (url === 'https://node.example' ? n : mb),
      });
      return { b, mb };
    }
    const sent = (mb) => mb.base.calls.filter((c) => c.method === 'eth_sendUserOperation').length;

    // Within the headroom: signed with exactly the quoted fees.
    {
      const { b, mb } = movingBundle();
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      check('quote: priority = floor + 25 % (the node suggested 1 gwei, so the floor applies only when higher)',
        qq.maxPriorityFeePerGas === 1_000_000_000n && qq.maxFeePerGas === 3_000_000_000n);
      mb.state.priority = 1_000_000_001n; // the floor now sits above the quoted priority
      const estimatesBefore = mb.base.calls.filter((c) => c.method === 'eth_estimateUserOperationGas').length;
      const r = await sendAa(b, owner, qq).then(() => null, (e) => e);
      check('floor above the quoted priority at send time → AaFeeRoseError, nothing estimated or sent',
        r instanceof AaFeeRoseError && sent(mb) === 0 &&
          mb.base.calls.filter((c) => c.method === 'eth_estimateUserOperationGas').length === estimatesBefore);
      check('…describeAaError gives the fee-rose title', describeAaError(r, { accountType: 'simple', deployed: false })?.title === AA_FEE_ROSE_TITLE);
      mb.state.priority = 29_835_424n;
      const again = await sendAa(b, owner, qq).then(() => null, (e) => e);
      check('the same quote cannot be re-sent after the refusal (the screen must re-quote)', again?.message === AA_QUOTE_ALREADY_USED && sent(mb) === 0);
    }
    {
      const { b, mb } = movingBundle();
      mb.state.priority = 2_000_000_000n; // floor above the node's 1 gwei suggestion
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      check('quote with a floor above the suggestion: priority 4 gwei (floor × 2), maxFee 3 gwei + 3 gwei',
        qq.maxPriorityFeePerGas === 4_000_000_000n && qq.maxFeePerGas === 6_000_000_000n);
      check('the displayed worst case is priced at those fees (the fee-floor headroom is inside it), with the 1 % gas-estimate margin', qq.fee === (0x111n + 0x222n + 0x333n + 17n) * 6_000_000_000n);
      mb.state.priority = 2_160_000_000n; // +8 %, as observed live
      await sendAa(b, owner, qq);
      const op = mb.base.lastOp;
      check('8 % floor drift: sent, signed with EXACTLY the quoted fees (never raised)',
        sent(mb) === 1 && BigInt(op.maxPriorityFeePerGas) === qq.maxPriorityFeePerGas && BigInt(op.maxFeePerGas) === qq.maxFeePerGas);
      const signedWorst = (BigInt(op.callGasLimit) + BigInt(op.verificationGasLimit) + BigInt(op.preVerificationGas)) * BigInt(op.maxFeePerGas);
      check('the signed worst case is at most the displayed one, below it by exactly the margin (the margin is never signed)',
        signedWorst <= qq.fee && qq.fee - signedWorst === qq.gasMargin.margin * qq.maxFeePerGas && qq.gasMargin.margin === 17n);
    }
    {
      const { b, mb } = movingBundle();
      mb.state.priority = 2_000_000_000n;
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      mb.state.priority = 4_000_000_001n; // one wei above the quoted priority
      const r = await sendAa(b, owner, qq).then(() => null, (e) => e);
      check('one wei above the quoted priority → refused before signing', r instanceof AaFeeRoseError && sent(mb) === 0);
    }
    {
      const { b, mb } = movingBundle();
      mb.state.maxFee = 3_000_000_000n;
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      check('an Alto maxFeePerGas floor raises the quoted maxFeePerGas by 100 %', qq.maxFeePerGas === 6_000_000_000n);
      mb.state.maxFee = 6_000_000_001n;
      const r = await sendAa(b, owner, qq).then(() => null, (e) => e);
      check('a maxFeePerGas floor above the quoted one at send → refused, nothing sent', r instanceof AaFeeRoseError && /maximum fee/.test(r.message) && sent(mb) === 0);
    }
    {
      // The client re-estimates at send. Phase 29 item 1 (a): growth up to the
      // displayed margin (17 gas here) is signed, with the fresh estimate's own
      // limits; one gas more is refused before signing.
      const { b: bm, mb: mbm } = movingBundle();
      const qm = await prepareAaSend(bm, owner.address, RECIPIENT, AMOUNT);
      mbm.state.estimate = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x' + (0x333n + 17n).toString(16) };
      const rm = await sendAa(bm, owner, qm).then(() => null, (e) => e);
      const om = mbm.base.lastOp;
      check('re-estimate grown by exactly the margin (17 gas) → signed and sent',
        rm === null && sent(mbm) === 1, rm?.message);
      check('…the signed limits are the fresh estimate\'s exactly (the margin is never added to a limit), and the signed worst case equals the displayed fee',
        om !== undefined && BigInt(om.callGasLimit) === 0x111n && BigInt(om.verificationGasLimit) === 0x222n && BigInt(om.preVerificationGas) === 0x333n + 17n &&
          (BigInt(om.callGasLimit) + BigInt(om.verificationGasLimit) + BigInt(om.preVerificationGas)) * BigInt(om.maxFeePerGas) === qm.fee);
      const { b, mb } = movingBundle();
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      mb.state.estimate = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x' + (0x333n + 18n).toString(16) };
      const r = await sendAa(b, owner, qq).then(() => null, (e) => e);
      check('re-estimate one gas above the margin → AaFeeRoseError (reason gas) before signing, nothing sent',
        r instanceof AaFeeRoseError && r.reason === 'gas' && /fresh gas estimate/.test(r.message) && sent(mb) === 0);
      const { b: b2, mb: mb2 } = movingBundle();
      const q2b = await prepareAaSend(b2, owner.address, RECIPIENT, AMOUNT);
      mb2.state.estimate = { callGasLimit: '0x110', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
      await sendAa(b2, owner, q2b);
      check('a lower re-estimate is signed (worst case below the displayed one)', sent(mb2) === 1);
    }
    check('signedFeeGuard ignores paymaster operations (sponsored / USDC fee are capped elsewhere)',
      (() => {
        try {
          signedFeeGuard({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }, 0n)({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, callGasLimit: 10n, verificationGasLimit: 10n, preVerificationGas: 10n, paymaster: '0x' + '11'.repeat(20) });
          return true;
        } catch {
          return false;
        }
      })());
    check('signedFeeGuard refuses fees that differ from the quote',
      (() => {
        try {
          signedFeeGuard({ maxFeePerGas: 2n, maxPriorityFeePerGas: 1n }, 10n ** 18n)({ maxFeePerGas: 3n, maxPriorityFeePerGas: 1n, callGasLimit: 1n, verificationGasLimit: 1n, preVerificationGas: 1n });
          return false;
        } catch (e) {
          return e instanceof AaFeeRoseError;
        }
      })());
  }

  // The 2026-10-04 private-key run (commit 44eef11): two smart-account sends
  // were refused AFTER the biometric prompt with "The network fee rose".
  // The refusal text compared the bundler's NEW standard-tier price with
  // the QUOTED fee, which already carried the 25 % headroom (the quoted
  // priority fees 108460172 and 67431797 are ceil(1.25 × 86768137) and
  // ceil(1.25 × 53945437)), so the standard tier had risen by 40.0 % and
  // 26.3 % since the quote — past the headroom, not +12 % and +1 % as the
  // two printed numbers suggested. Read-only probes of the same bundler the
  // same evening showed that tier jumping with almost every block (aa.ts
  // bundlerFeeFloor). The fixes checked here: the send-time comparison uses
  // the bundler's LOWEST advertised tier (slow), the check also runs BEFORE
  // the device check (checkAaQuoteBeforeApproval, which does not use up the
  // quote), and the refusal causes have distinct titles.
  console.log('\nfee floor: the 2026-10-04 refusals, the lowest tier and the pre-approval check');
  {
    // A Pimlico-style bundler around the module's fake bundler, whose slow
    // and standard tiers can move independently between quote and send.
    function tieredBundler() {
      const base = fakeBundler({});
      const state = { standard: 29_835_424n, slow: null, standardMax: null, slowMax: null, estimate: null };
      const tier = (p, m) => ({ maxPriorityFeePerGas: '0x' + p.toString(16), ...(m !== null ? { maxFeePerGas: '0x' + m.toString(16) } : {}) });
      const t = async (method, params) => {
        if (method === 'rundler_maxPriorityFeePerGas') throw new Error('RPC error -32601: method not found');
        if (method === 'pimlico_getUserOperationGasPrice') {
          base.calls.push({ method, params });
          return {
            ...(state.slow !== null ? { slow: tier(state.slow, state.slowMax) } : {}),
            standard: tier(state.standard, state.standardMax),
          };
        }
        if (method === 'eth_estimateUserOperationGas' && state.estimate) {
          base.calls.push({ method, params });
          return state.estimate;
        }
        // Slice p33-13b: a submission refused with this text (a fee-floor refusal stating a minimum).
        if (method === 'eth_sendUserOperation' && state.refuseSend) {
          base.calls.push({ method, params });
          throw new Error(state.refuseSend);
        }
        return base(method, params);
      };
      t.state = state;
      t.base = base;
      return t;
    }
    function tieredBundle() {
      const tb = tieredBundler();
      const n = fakeNode({});
      const b = createAaClient({
        nodeUrl: 'https://node.example',
        bundlerUrl: 'https://bundler.example',
        factory: FACTORY_INPUT,
        transportFor: (url) => (url === 'https://node.example' ? n : tb),
      });
      return { b, tb };
    }
    const sends = (tb) => tb.base.calls.filter((c) => c.method === 'eth_sendUserOperation').length;
    const estimates = (tb) => tb.base.calls.filter((c) => c.method === 'eth_estimateUserOperationGas').length;
    // The node's own suggestion in the emulator run: Sepolia's publicnode
    // answers eth_maxPriorityFeePerGas with 0.001 gwei (probe of 2026-10-04).
    const sepoliaNode = { maxFeePerGas: 2n * 1_000_000_000n + 1_000_000n, maxPriorityFeePerGas: 1_000_000n };

    // The two live refusals, reconstructed exactly. They were quoted under
    // the old 25 % headroom (the recorded quoted fees are ceil(1.25 × the
    // quote-time standard tier)); the standard tier then rose +40.0 % and
    // +26.3 %. Under the 100 % headroom both rises must pass.
    const live = [
      { name: 'first refusal', quoteStandard: 86_768_137n, quoted25: 108_460_172n, sendStandard: 121_510_234n },
      { name: 'second refusal', quoteStandard: 53_945_437n, quoted25: 67_431_797n, sendStandard: 68_112_565n },
    ];
    for (const c of live) {
      check(`${c.name}: the recorded quoted priority fee ${c.quoted25} was ceil(1.25 × ${c.quoteStandard}) (the old 25 % rule)`,
        (c.quoteStandard * 125n + 99n) / 100n === c.quoted25);
      const q = quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: c.quoteStandard, maxFeePerGas: null });
      check(`${c.name}: under the 100 % rule the quote is 2 × ${c.quoteStandard} = ${2n * c.quoteStandard}`,
        q.maxPriorityFeePerGas === 2n * c.quoteStandard, String(q.maxPriorityFeePerGas));
      const risePermille = ((c.sendStandard - c.quoteStandard) * 1000n) / c.quoteStandard;
      check(`${c.name}: the standard tier had risen ${Number(risePermille) / 10} % since the quote (above the old 25 %, within the new 100 %)`,
        risePermille > 250n && risePermille <= 1000n);
    }
    // ZeroDev's slow tier is the standard one / 1.05 (probes of 2026-10-04:
    // slow, standard and fast always in the ratio 1 : 1.05 : 1.10).
    const slowOf = (standard) => (standard * 100n) / 105n;
    const q2 = quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: live[1].quoteStandard, maxFeePerGas: null });
    const q1 = quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: live[0].quoteStandard, maxFeePerGas: null });
    for (const [c, q] of [[live[0], q1], [live[1], q2]]) {
      check(`${c.name} (+${Number(((c.sendStandard - c.quoteStandard) * 1000n) / c.quoteStandard) / 10} %): NOT a shortfall now, compared with the standard tier alone`,
        feeFloorShortfall(q, { maxPriorityFeePerGas: c.sendStandard, maxFeePerGas: null }) === null);
      check(`${c.name}: NOT a shortfall now with the slow tier the bundler also returned (${slowOf(c.sendStandard)})`,
        feeFloorShortfall(q, { maxPriorityFeePerGas: c.sendStandard, maxFeePerGas: null, lowest: { maxPriorityFeePerGas: slowOf(c.sendStandard), maxFeePerGas: null } }) === null);
    }
    // A rise above 100 % still refuses when only the standard tier is known,
    // and the slow-tier comparison refuses one wei above the quoted fee.
    const over = (live[0].quoteStandard * 201n) / 100n; // +101 %
    const s1 = feeFloorShortfall(q1, { maxPriorityFeePerGas: over, maxFeePerGas: null });
    check(`a +101 % rise of the standard tier (${over}, no slow tier) is a shortfall, worded as the bundler’s minimum`,
      s1 !== null && s1.startsWith(`The bundler's minimum fee rose: it now asks for a priority fee of at least ${over} wei`), s1 ?? '');
    check('slow-tier comparison: a slow tier exactly at the quoted fee passes; one wei above refuses (the standard tier far above does not matter)',
      feeFloorShortfall(q1, { maxPriorityFeePerGas: 10n * q1.maxPriorityFeePerGas, maxFeePerGas: null, lowest: { maxPriorityFeePerGas: q1.maxPriorityFeePerGas, maxFeePerGas: null } }) === null &&
        feeFloorShortfall(q1, { maxPriorityFeePerGas: 10n * q1.maxPriorityFeePerGas, maxFeePerGas: null, lowest: { maxPriorityFeePerGas: q1.maxPriorityFeePerGas + 1n, maxFeePerGas: null } }) !== null);
    check('slow-tier comparison on maxFeePerGas: one wei above the quoted maximum fee refuses',
      feeFloorShortfall(q1, { maxPriorityFeePerGas: 1n, maxFeePerGas: 10n * q1.maxFeePerGas, lowest: { maxPriorityFeePerGas: 1n, maxFeePerGas: q1.maxFeePerGas + 1n } }) !== null &&
        feeFloorShortfall(q1, { maxPriorityFeePerGas: 1n, maxFeePerGas: 10n * q1.maxFeePerGas, lowest: { maxPriorityFeePerGas: 1n, maxFeePerGas: q1.maxFeePerGas } }) === null);

    // The stated rule: any rise of the standard tier up to 100 % between the
    // quote and the send never refuses (exact bigint, rounding included),
    // with or without a slow tier; a rise of 101 % with no slow tier, and one
    // wei above the quoted fee, do.
    let ruleHolds = true;
    let firstAboveRefused = true;
    let overHundredRefused = true;
    let overHundredCases = 0;
    for (const f of [1n, 3n, 999n, 29_835_424n, 53_945_437n, 86_768_137n, 108_460_172n, 1_000_000_001n, 117_170_432n]) {
      const q = quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: f, maxFeePerGas: f * 15n });
      for (const pct of [0n, 1n, 12n, 24n, 25n, 26n, 40n, 50n, 90n, 99n, 100n]) {
        const risen = (f * (100n + pct)) / 100n;
        const floorNow = { maxPriorityFeePerGas: risen, maxFeePerGas: (f * 15n * (100n + pct)) / 100n };
        if (feeFloorShortfall(q, floorNow) !== null) ruleHolds = false;
        if (feeFloorShortfall(q, { ...floorNow, lowest: { maxPriorityFeePerGas: slowOf(risen), maxFeePerGas: slowOf(floorNow.maxFeePerGas) } }) !== null) ruleHolds = false;
      }
      if (feeFloorShortfall(q, { maxPriorityFeePerGas: q.maxPriorityFeePerGas + 1n, maxFeePerGas: null }) === null) firstAboveRefused = false;
      // +101 % lands strictly above 2f only once f ≥ 100 (integer division),
      // and refuses only where the floor set the quote (not the node's own
      // higher suggestion).
      if (f >= 100n && q.maxPriorityFeePerGas === 2n * f) {
        overHundredCases += 1;
        if (feeFloorShortfall(q, { maxPriorityFeePerGas: (f * 201n) / 100n, maxFeePerGas: null }) === null) overHundredRefused = false;
      }
    }
    check('the stated rule: a standard-tier rise of 0 to 100 % between quote and send never refuses (nine floors, eleven steps, both fees)', ruleHolds);
    check('…one wei above the quoted priority fee always refuses', firstAboveRefused);
    check('…and a +101 % rise of the standard tier with no slow tier refuses (every floor ≥ 100 wei that set the quote: six of nine)', overHundredRefused && overHundredCases === 6);
    check('the CTO’s reading of the two runs (+12 % and +1 % over the quote-time floor) passes',
      feeFloorShortfall(quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: 108_460_172n, maxFeePerGas: null }), { maxPriorityFeePerGas: 121_510_234n, maxFeePerGas: null }) === null &&
        feeFloorShortfall(quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: 67_431_797n, maxFeePerGas: null }), { maxPriorityFeePerGas: 68_112_565n, maxFeePerGas: null }) === null);

    // bundlerFeeFloor reads the slow tier as `lowest` (and never trusts one above the standard tier).
    const read = (answer) => bundlerFeeFloor(async (m) => (m === 'rundler_maxPriorityFeePerGas' ? null : answer));
    const both = await read({ slow: { maxPriorityFeePerGas: '0x3dddcae', maxFeePerGas: '0x5a8d1c11' }, standard: { maxPriorityFeePerGas: '0x40f1c66', maxFeePerGas: '0x5f2f3f3e' } });
    check('bundlerFeeFloor: standard tier for quoting, slow tier as `lowest`',
      both?.maxPriorityFeePerGas === 0x40f1c66n && both?.maxFeePerGas === 0x5f2f3f3en && both?.lowest?.maxPriorityFeePerGas === 0x3dddcaen && both?.lowest?.maxFeePerGas === 0x5a8d1c11n);
    const inverted = await read({ slow: { maxPriorityFeePerGas: '0x50', maxFeePerGas: '0x10' }, standard: { maxPriorityFeePerGas: '0x40', maxFeePerGas: '0x20' } });
    check('a slow priority fee above the standard one is ignored (no `lowest`)', inverted !== null && inverted.lowest === undefined);
    const maxAbove = await read({ slow: { maxPriorityFeePerGas: '0x10', maxFeePerGas: '0x30' }, standard: { maxPriorityFeePerGas: '0x40', maxFeePerGas: '0x20' } });
    check('a slow maxFeePerGas above the standard one is not trusted (the standard value is kept)', maxAbove?.lowest?.maxPriorityFeePerGas === 0x10n && maxAbove?.lowest?.maxFeePerGas === 0x20n);
    const badSlow = await read({ slow: { maxPriorityFeePerGas: 7 }, standard: { maxPriorityFeePerGas: '0x40' } });
    check('a malformed slow tier is ignored', badSlow?.maxPriorityFeePerGas === 0x40n && badSlow.lowest === undefined);
    check('quotes are priced over the STANDARD tier, never the slow one',
      quoteFeesOverFloor(sepoliaNode, { ...both, lowest: { maxPriorityFeePerGas: 1n, maxFeePerGas: null } }).maxPriorityFeePerGas === withFeeFloorHeadroom(0x40f1c66n));

    // End to end through sendAa and the pre-approval check (scaled ×20 so the
    // floor sits above the fake node's 1 gwei suggestion).
    for (const c of live) {
      const { b, tb } = tieredBundle();
      tb.state.standard = c.quoteStandard * 20n;
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      check(`scaled ${c.name}: quoted at standard × 2`, qq.maxPriorityFeePerGas === withFeeFloorHeadroom(c.quoteStandard * 20n) && qq.maxPriorityFeePerGas === c.quoteStandard * 40n);
      tb.state.standard = c.sendStandard * 20n;
      tb.state.slow = slowOf(c.sendStandard * 20n);
      const pre = await checkAaQuoteBeforeApproval(b.bundler, qq).then(() => null, (e) => e);
      check(`scaled ${c.name}: the pre-approval check now passes (the live rise fits in 100 %)`, pre === null);
      await sendAa(b, owner, qq);
      check(`…and sendAa signs and sends it with exactly the quoted fees`, sends(tb) === 1 && BigInt(tb.base.lastOp.maxPriorityFeePerGas) === qq.maxPriorityFeePerGas && BigInt(tb.base.lastOp.maxFeePerGas) === qq.maxFeePerGas);
      check('…and the signed worst case is the displayed one less exactly its margin (the margin is never signed)',
        (BigInt(tb.base.lastOp.callGasLimit) + BigInt(tb.base.lastOp.verificationGasLimit) + BigInt(tb.base.lastOp.preVerificationGas) + qq.gasMargin.margin) * BigInt(tb.base.lastOp.maxFeePerGas) === qq.fee);
    }
    {
      // A rise past the headroom: the standard tier +120 %, so even the slow
      // tier (+109.5 %) is above the quoted fee.
      const { b, tb } = tieredBundle();
      tb.state.standard = live[0].quoteStandard * 20n;
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      const estimatesBefore = estimates(tb);
      tb.state.standard = (live[0].quoteStandard * 20n * 220n) / 100n;
      tb.state.slow = slowOf(tb.state.standard);
      const pre = await checkAaQuoteBeforeApproval(b.bundler, qq).then(() => null, (e) => e);
      check('a +120 % rise (slow tier above the quote): the PRE-APPROVAL check refuses (reason floor), before anything is estimated, signed or sent',
        pre instanceof AaFeeRoseError && pre.reason === 'floor' && estimates(tb) === estimatesBefore && sends(tb) === 0);
      const described = describeAaError(pre, { accountType: 'simple', deployed: false });
      check('…titled "The network fee rose. Please review again." with the bundler’s-minimum sentence and "Nothing was signed or sent"',
        described?.title === AA_FEE_ROSE_TITLE && /^The bundler's minimum fee rose: /.test(described.detail) && described.detail.includes('Nothing was signed or sent.'));
      tb.state.standard = live[0].quoteStandard * 20n;
      tb.state.slow = null;
      const again = await checkAaQuoteBeforeApproval(b.bundler, qq).then(() => null, (e) => e);
      check('the pre-approval check does not use the quote up: when the floor falls back, it passes', again === null);
      await sendAa(b, owner, qq);
      check('…and the same quote can still be sent once', sends(tb) === 1);
      const used = await checkAaQuoteBeforeApproval(b.bundler, qq).then(() => null, (e) => e);
      check('a quote already submitted is refused by the pre-approval check (reason used, its own title), no bundler request',
        used instanceof AaFeeRoseError && used.reason === 'used' && used.message === AA_QUOTE_ALREADY_USED &&
          describeAaError(used, { accountType: 'simple', deployed: false })?.title === AA_REVIEW_AGAIN_TITLE);
    }
    {
      // The send-time check stays the last line of defence (a floor that rises
      // while the prompt is up), and the gas-estimate refusal has its own title.
      const { b, tb } = tieredBundle();
      tb.state.standard = 2_000_000_000n;
      const qq = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      await checkAaQuoteBeforeApproval(b.bundler, qq);
      // Quoted at 4 gwei (2 gwei × 2); the slow tier then reads 4.2 gwei.
      tb.state.standard = 4_410_000_000n;
      tb.state.slow = 4_200_000_000n;
      const late = await sendAa(b, owner, qq).then(() => null, (e) => e);
      check('send time: a floor that rose after the pre-approval check is still refused before signing (reason floor)',
        late instanceof AaFeeRoseError && late.reason === 'floor' && sends(tb) === 0);
      const { b: b2, tb: tb2 } = tieredBundle();
      const q2b = await prepareAaSend(b2, owner.address, RECIPIENT, AMOUNT);
      // One gas above the 17-gas margin (phase 29 item 1 (a)).
      tb2.state.estimate = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x' + (0x333n + 18n).toString(16) };
      const grew = await sendAa(b2, owner, q2b).then(() => null, (e) => e);
      const g = describeAaError(grew, { accountType: 'simple', deployed: false });
      check('a grown gas estimate: reason gas, title "The gas estimate grew. Please review again.", detail names both worst cases',
        grew instanceof AaFeeRoseError && grew.reason === 'gas' && g?.title === AA_GAS_GREW_TITLE && AA_GAS_GREW_TITLE === 'The gas estimate grew. Please review again.' &&
          /^The gas estimate grew: the bundler's fresh gas estimate makes the worst-case fee \d+ wei, above the \d+ wei you reviewed\./.test(g.detail) && sends(tb2) === 0, g?.detail);
      check('the two causes never share a title', AA_FEE_ROSE_TITLE !== AA_GAS_GREW_TITLE && AA_GAS_GREW_TITLE !== AA_REVIEW_AGAIN_TITLE);
      check('a bundler’s own floor refusal (after signing) keeps the network-fee title and says the minimum fee rose',
        /minimum fee rose after you reviewed it/.test(describeAaError(new Error('RPC error -32602: maxPriorityFeePerGas must be at least 5 (current maxPriorityFeePerGas: 4)'), { accountType: 'simple', deployed: true })?.detail ?? ''));
    }
    {
      // Slice p33-13b: the minimum a bundler states in a refusal is remembered only for the USDC-fee route (an operation
      // with Pimlico's token paymaster). A SELF-PAID operation refused the same way teaches nothing: its next quote is
      // priced over the advertised floor exactly as before, which on that route the bundler honoured.
      const sfm = await import('../src/wallet/stated-fee-minimum.ts');
      sfm.forgetStatedFeeMinimums();
      const PM = '0x' + '77'.repeat(20);
      const { b, tb } = tieredBundle();
      const before = await prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
      const stated = before.maxPriorityFeePerGas * 10n;
      tb.state.refuseSend = `RPC error -32602: maxPriorityFeePerGas must be at least ${stated} (current maxPriorityFeePerGas: ${before.maxPriorityFeePerGas}) - use pimlico_getUserOperationGasPrice to get the current gas price (eth_sendUserOperation)`;
      const refused = await sendAa(b, owner, before).then(() => null, (e) => e);
      const { b: again } = tieredBundle();
      const after = await prepareAaSend(again, owner.address, RECIPIENT, AMOUNT);
      check('p33-13b: a self-paid operation refused with a stated minimum: the same refusal and words as before, nothing remembered, the next self-paid quote unchanged',
        refused !== null && refused.message === tb.state.refuseSend && describeAaError(refused, { accountType: 'simple', deployed: true })?.title === AA_FEE_ROSE_TITLE &&
          sfm.statedFeeMinimumFor(aaStatedFeeMinimumScope(b, null)) === null && sfm.statedFeeMinimumFor(aaStatedFeeMinimumScope(b, PM)) === null &&
          after.maxFeePerGas === before.maxFeePerGas && after.maxPriorityFeePerGas === before.maxPriorityFeePerGas && after.maxPriorityFeePerGas < stated,
        refused?.message);
      // And a self-paid quote does not read a minimum remembered for a paymaster route on the same address.
      sfm.rememberStatedFeeMinimum(aaStatedFeeMinimumScope(b, PM), tb.state.refuseSend, before);
      const { b: third } = tieredBundle();
      const still = await prepareAaSend(third, owner.address, RECIPIENT, AMOUNT);
      check('p33-13b: a minimum remembered for a paymaster route does not raise a self-paid quote through the same bundler address',
        sfm.statedFeeMinimumFor(aaStatedFeeMinimumScope(b, PM))?.maxPriorityFeePerGas === stated &&
          still.maxPriorityFeePerGas === before.maxPriorityFeePerGas && still.maxFeePerGas === before.maxFeePerGas);
      sfm.forgetStatedFeeMinimums();
    }

    // Who pays a self-paid fee (finding 7): the sentence follows the deposit.
    const fmt = (wei) => `${wei} wei`;
    check('no deposit: the plain sentence', aaSelfPaidFeeSentence({ fee: 100n, deposit: 0n }, fmt) === AA_SELF_PAID_FEE_SENTENCE &&
      aaSelfPaidFeeSentence({ fee: 100n }, fmt) === 'The smart account pays its own gas from its own balance.');
    check('deposit covers the worst case: nothing for gas from the balance',
      aaSelfPaidFeeSentence({ fee: 100n, deposit: 100n }, fmt) ===
        "The smart account's EntryPoint deposit (100 wei) covers this whole worst-case fee, so nothing for gas comes from its balance; the deposit is reduced by what the operation actually uses.");
    check('smaller deposit: it pays first, the balance tops it up, the unused part stays in the deposit',
      aaSelfPaidFeeSentence({ fee: 100n, deposit: 30n }, fmt) ===
        "The fee comes first from the smart account's EntryPoint deposit (30 wei); its balance tops the deposit up by the rest of the worst case, up to 70 wei. What the operation does not use stays in the deposit for later fees; it does not return to the balance.");
    check('the deposit note says it cannot be sent and is not withdrawable here', /cannot be sent as an amount \(Max leaves it out\)/.test(AA_DEPOSIT_NOTE) && /does not offer a way to withdraw it/.test(AA_DEPOSIT_NOTE));

    // Mutation checks: broken copies of aa.ts must fail the checks above.
    const loadAaMutant = async (from, to) => importAaMutant([[from, to]]);
    {
      const m = await loadAaMutant('const min = floor.lowest ?? floor;', 'const min = floor;');
      // A +105 % rise of the standard tier: above the quote, while its slow
      // tier (+95.2 %) is below it.
      const risen = (live[1].quoteStandard * 205n) / 100n;
      const floorNow = { maxPriorityFeePerGas: risen, maxFeePerGas: null, lowest: { maxPriorityFeePerGas: slowOf(risen), maxFeePerGas: null } };
      check('M1 caught: comparing with the standard tier (the old code) refuses a +105 % standard rise whose slow tier fits; the real code passes it',
        m.feeFloorShortfall(q2, floorNow) !== null && feeFloorShortfall(q2, floorNow) === null);
    }
    {
      const m = await loadAaMutant('return (value * (100n + AA_FEE_FLOOR_HEADROOM_PERCENT) + 99n) / 100n;', 'return value;');
      const q = m.quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: 53_945_437n, maxFeePerGas: null });
      check('M2 caught: without the headroom a 1 % rise refuses (the rule check above would fail)',
        m.feeFloorShortfall(q, { maxPriorityFeePerGas: (53_945_437n * 101n) / 100n, maxFeePerGas: null }) !== null);
    }
    {
      const m = await loadAaMutant(
        "  if (submittedQuotes.has(quote)) throw new AaFeeRoseError(AA_QUOTE_ALREADY_USED, 'used');\n  const lane = quoteLanes.get(quote);\n  if (lane) await assertAaLaneFree(lane);\n  await assertQuoteFeesMeetBundlerFloor(bundler, {",
        "  claimQuoteForSubmission(quote);\n  await assertQuoteFeesMeetBundlerFloor(bundler, {",
      );
      const quote = { maxFeePerGas: 10n, maxPriorityFeePerGas: 10n };
      const okBundler = async () => ({ standard: { maxPriorityFeePerGas: '0x1' } });
      await m.checkAaQuoteBeforeApproval(okBundler, quote);
      const second = await m.checkAaQuoteBeforeApproval(okBundler, quote).then(() => null, (e) => e);
      check('M3 caught: a pre-approval check that claims the quote makes the real send impossible', second !== null);
      const real = { maxFeePerGas: 10n, maxPriorityFeePerGas: 10n };
      await checkAaQuoteBeforeApproval(okBundler, real);
      check('…while the real check leaves it usable', (await checkAaQuoteBeforeApproval(okBundler, real).then(() => null, (e) => e)) === null);
    }
    {
      const m = await loadAaMutant("    if (isHexQuantity(slowPriority) && BigInt(slowPriority) <= floor.maxPriorityFeePerGas) {", '    if (isHexQuantity(slowPriority)) {');
      const mm = await m.bundlerFeeFloor(async (x) => (x === 'rundler_maxPriorityFeePerGas' ? null : { slow: { maxPriorityFeePerGas: '0x50' }, standard: { maxPriorityFeePerGas: '0x40' } }));
      check('M4 caught: trusting a slow tier above the standard one yields a `lowest` the real code refuses to set', mm?.lowest !== undefined);
    }
    {
      const m = await loadAaMutant('export const AA_FEE_FLOOR_HEADROOM_PERCENT = 100n;', 'export const AA_FEE_FLOOR_HEADROOM_PERCENT = 25n;');
      const qm = m.quoteFeesOverFloor(sepoliaNode, { maxPriorityFeePerGas: live[0].quoteStandard, maxFeePerGas: null });
      check('M2b caught: with the old 25 % headroom the first live rise (+40 %) refuses again, as it did on the emulator',
        qm.maxPriorityFeePerGas === live[0].quoted25 && m.feeFloorShortfall(qm, { maxPriorityFeePerGas: live[0].sendStandard, maxFeePerGas: null }) !== null);
    }
    {
      const m = await loadAaMutant("  if (error.reason === 'gas') return AA_GAS_GREW_TITLE;\n", '');
      check('M5 caught: without the gas title a grown estimate reads as a fee rise',
        m.aaFeeRoseTitle(new m.AaFeeRoseError('x', 'gas')) !== AA_GAS_GREW_TITLE);
    }
  }

  // The floor is re-read BEFORE the device check on every screen that takes
  // the biometric gate itself (source order), so "The network fee rose"
  // arrives before the user approves anything; the in-sendAa check stays.
  console.log('\nfee floor checked before the device check on every smart-account screen (source)');
  {
    const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
    // `body` must contain the check, and the check must come before the gate.
    const before = (body, gate) => {
      const c = body.indexOf('checkAaQuoteBeforeApproval(');
      const g = body.indexOf(gate);
      return c >= 0 && g >= 0 && c < g;
    };
    const handler = (src, start, end) => {
      const i = src.indexOf(start);
      const j = src.indexOf(end, i + start.length);
      return i >= 0 && j > i ? src.slice(i, j) : '';
    };
    const send = partsText(appSource, screenParts(appSource, 'Send'));
    // Send, by structure over the screen's parts: in the function that approves a send (sendStep, which onSend calls), the floor check comes
    // before the spending-limit gate, the passkey path and the device prompt; and when the check refuses, its catch
    // block sends the form back and quotes again at once (setPhase('form'), then onReview()), and returns, so nothing
    // after it (the gate, the prompt, the signature) runs on the refused quote.
    const floorCatch = (q) => {
      const floor = callsUnder(q, functionIn(q, screenParts(q, 'Send'), 'sendStep'), 'checkAaQuoteBeforeApproval');
      return floor.length === 1 ? catchAround(floor[0].node) : null;
    };
    const sendFloorOrderOk = (q) => {
      const fn = functionIn(q, screenParts(q, 'Send'), 'sendStep');
      const block = floorCatch(q);
      if (!block) return false;
      const inCatch = q.calls(block);
      const formAt = inCatch.findIndex((c) => c.callee === 'setPhase' && c.node.arguments.length === 1 && q.normalized(c.node.arguments[0]) === "'form'");
      const reviewAt = inCatch.findIndex((c) => c.callee === 'onReview');
      const last = block.statements[block.statements.length - 1];
      return inOrder(q, fn, ['checkAaQuoteBeforeApproval', 'spendingGateForQuote']) && inOrder(q, fn, ['checkAaQuoteBeforeApproval', 'sendPasskeyCalls']) &&
        inOrder(q, fn, ['checkAaQuoteBeforeApproval', 'requireLocalAuth']) && formAt >= 0 && reviewAt > formAt && last !== undefined && q.normalized(last) === 'return;';
    };
    check('Send: before the spending-limit gate, the passkey path and the biometric prompt; a refusal re-quotes at once', sendFloorOrderOk(appSource));
    check('…mutant caught: the refusal that no longer returns (the stale quote would go on to the prompt)',
      ...mutantCaught(appSource, [{ node: (q) => floorCatch(q)?.statements.at(-1), to: removed, what: "the last statement of the floor check's catch block in Send's sendStep" }],
        (t) => !sendFloorOrderOk(t)));
    // The send step as text, for the M6 mutant below (which moves the check in the real file).
    const onSend = handler(read(`../${SEND_STEP}`), 'export async function sendStep(', '\n}\n');
    // The Swap screen's smart-account step is in src/screens/swap/swap-flow.ts
    // (check-swap-flow.mjs runs it and checks the same order by behaviour).
    const swapFlow = read('../src/screens/swap/swap-flow.ts');
    const swapStep = (src) => handler(src, 'export async function swapFromSmartAccount(', "progress({ kind: 'signing' });");
    const swapFloorFirst = (src) => before(swapStep(src), 'requireLocalAuth(') && before(swapStep(src), 'spendingGateForQuote(');
    check('Swap (smart account): before the spending-limit gate and the biometric prompt', swapFloorFirst(swapFlow));
    {
      const floorCall = '  try {\n    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);\n  } catch (error) {\n    return { kind: \'floor-rose\', error };\n  }\n';
      const authCall = '  if (!auth.ok) return { kind: \'not-approved\', message: auth.message };\n';
      const movedSwap = swapFlow.replace(floorCall, '').replace(authCall, `${authCall}${floorCall}`);
      check('…mutant caught: the Swap smart-account step that checks the floor after the biometric prompt',
        swapFlow.includes(floorCall) && swapFlow.includes(authCall) && movedSwap !== swapFlow && !swapFloorFirst(movedSwap));
    }
    for (const [name, file, start, gate] of [
      // Phase 27 item 2: each handler takes the pre-prompt guard's step (form changed in place).
      ['Guardians', '../src/screens/GuardiansScreen.tsx', 'const onConfirm = async (step: PrePromptStep) => {', 'requireLocalAuth(what)'],
      ['Change owner', '../src/screens/OwnerRotationScreen.tsx', 'const onConfirm = async (step: PrePromptStep) => {', "requireLocalAuth(t('prompt.owner.change'))"],
      ['Passkey install', '../src/screens/PasskeyScreen.tsx', 'const onInstall = async (step: PrePromptStep) => {', "requireLocalAuth(t('prompt.passkey.add'))"],
      ['Passkey remove', '../src/screens/PasskeyScreen.tsx', 'const onRemove = async (step: PrePromptStep) => {', "requireLocalAuth(t('prompt.passkey.remove'))"],
      ['Session grant', '../src/screens/SessionsScreen.tsx', 'const onInstall = async (step: PrePromptStep) => {', "requireLocalAuth(t('prompt.sessions.grant'))"],
      ['Session / subscription revoke', '../src/screens/SessionsScreen.tsx', 'const onRevoke = async (step: PrePromptStep) => {', 'requireLocalAuth(revokeApprovalPrompt('],
      ['Guardian submit (Approve a recovery)', '../src/screens/ApproveRecoveryScreen.tsx', 'const onSubmit = async (step: PrePromptStep) => {', "requireLocalAuth(t('prompt.recovery.submitAsGuardian'))"],
    ]) {
      const src = read(file);
      check(`${name}: before the biometric prompt`, src.includes(start) && before(src.slice(src.indexOf(start)), gate));
    }
    const wc = read('../src/wallet/WalletConnectContext.tsx');
    const wcApprove = handler(wc, "item.parsed.kind === 'permissions') &&\n        !txApprovalAllowed(txQuote, overrideSimulation)", 'if (!controller.beginApproval(item.key)) return;');
    check('WalletConnect sheet (smart-account transactions, batches and grants): before the biometric prompt',
      /item\.smart && \(txQuote\?\.status === 'ready-aa' \|\| txQuote\?\.status === 'ready-permission'\)/.test(wcApprove) && before(wcApprove, 'requireLocalAuth(promptTitle)'));
    check('sendAa, the passkey submit and the guardian submit keep the send-time floor check (last line of defence)',
      /claimQuoteForSubmission\(quote\);\s*const fees = [^\n]*\n\s*await assertQuoteFeesMeetBundlerFloor\(bundle\.bundler, fees\);/.test(read('../src/wallet/aa.ts')) &&
        /await assertQuoteFeesMeetBundlerFloor\(bundle\.bundler, fees\);/.test(read('../src/wallet/passkeys.ts')) &&
        /await assertQuoteFeesMeetBundlerFloor\(args\.bundler, fees\);/.test(read('../src/wallet/recovery.ts')));
    // Mutation: the same predicate on a copy with the check moved after the gate must fail.
    // Phase 28 item 5: the "Not sent" title goes through the table (tx('Not sent'), English unchanged).
    const gateEnd = "if (!auth.ok) {\n    Alert.alert(tx('Not sent'), auth.message);\n    return;\n  }";
    const moved = onSend
      .replace('await checkAaQuoteBeforeApproval(preBundle.bundler, quote);', '')
      .replace(gateEnd, `${gateEnd}\n  await checkAaQuoteBeforeApproval(preBundle.bundler, quote);`);
    check('M6 anchor present (the mutation really moved the check)', onSend.includes(gateEnd) && moved !== onSend);
    // The same move made in the screen's file, asked through the structural rule above.
    // The floor check's own statement is located (derived); the place after the prompt is a literal anchor.
    const floorStatement = (q) => callsUnder(q, functionIn(q, screenParts(q, 'Send'), 'sendStep'), 'checkAaQuoteBeforeApproval').map((c) => c.node.parent.parent);
    const [movedCaught, movedDetail] = mutantCaught(appSource, [
      { node: floorStatement, to: removed, what: "the floor check's statement in Send's sendStep" },
      [SEND_STEP, gateEnd, `${gateEnd}\n  await checkAaQuoteBeforeApproval(preBundle.bundler, quote);`],
    ], (t) => !sendFloorOrderOk(t));
    check('M6 caught: a Send handler that checks the floor after the biometric prompt fails the order check', !before(moved, 'requireLocalAuth(') && movedCaught, movedDetail);
    // A device check before every signature on the Send screen: each call of signWith in the screen's parts comes
    // after a call of requireLocalAuth in the same function (the passkey path signs through sendPasskeyCalls, whose
    // platform prompt is the user's check, and calls no signWith).
    const signAfterPromptOk = (q) => {
      const signs = callSites(q, screenParts(q, 'Send'), 'signWith');
      return signs.length >= 1 && signs.every((s) => {
        const fn = functionIn(q, screenParts(q, 'Send'), s.within);
        return callsUnder(q, fn, 'requireLocalAuth').some((a) => a.node.getStart() < s.node.getStart());
      });
    };
    check('Send: every signature (signWith) in the screen comes after the device check (requireLocalAuth) in the same function', signAfterPromptOk(appSource));
    // The device check's calls are located (derived); the place after the signatures is a literal anchor.
    const deviceChecks = (q) => callSites(q, screenParts(q, 'Send'), 'requireLocalAuth').map((c) => c.node);
    const stub = 'Promise.resolve({ ok: true as const, message: "" })';
    check('…mutant caught: the device check replaced by a stub that always says yes',
      ...mutantCaught(appSource, [{ node: deviceChecks, to: stub, what: 'the requireLocalAuth calls in Send' }], (t) => !signAfterPromptOk(t)));
    check('…mutant caught: the device check moved after the signatures',
      ...mutantCaught(appSource, [
        { node: deviceChecks, to: stub, what: 'the requireLocalAuth calls in Send' },
        [SEND_STEP, "    setPhase('success');\n  } catch (e) {\n    // USDC fee", "    setPhase('success');\n    await requireLocalAuth('late');\n  } catch (e) {\n    // USDC fee"],
      ], (t) => !signAfterPromptOk(t)));
    // The deposit row on every self-paid smart-account confirm (finding 7).
    // On the Send screen the element is looked for in every part of the screen, by structure.
    const sendDepositNoteOk = (q) => elementsIn(q, screenParts(q, 'Send'), 'AaDepositNote').length > 0;
    for (const f of ['../src/screens/SendScreen.tsx', '../src/screens/SwapScreen.tsx', '../src/screens/GuardiansScreen.tsx', '../src/screens/OwnerRotationScreen.tsx', '../src/screens/PasskeyScreen.tsx', '../src/screens/SessionsScreen.tsx', '../src/components/WcApprovalSheet.tsx']) {
      check(`${f.split('/').pop()}: the confirm shows the EntryPoint deposit (AaDepositNote)`,
        // The approval sheet is read whole: its file and the files of its folder (wc-sheet-source.mjs).
        f.endsWith('/SendScreen.tsx') ? sendDepositNoteOk(appSource) : /<AaDepositNote\b/.test(f.endsWith('/WcApprovalSheet.tsx') ? wcSheetText() : read(f)));
    }
    check('…mutant caught: the Send confirm without its deposit note',
      ...mutantCaught(appSource, [{ node: (q) => elementsIn(q, screenParts(q, 'Send'), 'AaDepositNote').map((e) => e.element), to: removed, what: 'the AaDepositNote elements in Send' }],
        (t) => !sendDepositNoteOk(t)));
    // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    // Phase 23 item 8: the sentence is shown through the string table
    // (localize), its English unchanged (scripts/check-i18n.mjs).
    check('wiring: Send confirm: the plain "own balance" sentence only when there is no deposit',
      /quote\.deposit !== undefined && quote\.deposit > 0n \? '' : ` \$\{t\('aa\.fee\.selfPaid'\)\}`/.test(send) && !/The smart account pays ' \+\s*'its own gas from its own balance\.'/.test(send));
  }

  // After a failed smart-account submission no screen may keep a confirm
  // whose button re-sends the used-up quote (the 2026-10-04 run: re-tapping
  // re-sent the stale fees). Source checks; sendAa itself also refuses a
  // second submission of the same quote (checked above).
  console.log('\nretry re-quotes on every smart-account screen (source)');
  {
    const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
    // Send, by structure over the screen's parts: in sendStep (which onSend calls), the catch block around the passkey submission, and the
    // branch of the catch block around the owner's signature that a smart-account quote (or an unknown broadcast
    // outcome) takes, each drop the quote and go back to the form (setQuote(null), setQuotedUrl(null),
    // setPhase('form')); that branch returns before the plain retry (setPhase('confirm')).
    const dropsQuote = (q, block) => {
      const c = q.calls(block);
      const at = (callee, arg) => c.findIndex((x) => x.callee === callee && x.node.arguments.length === 1 && q.normalized(x.node.arguments[0]) === arg);
      return at('setQuote', 'null') >= 0 && at('setQuotedUrl', 'null') >= 0 && at('setPhase', "'form'") >= 0;
    };
    // The catch blocks the rule reads, located once for the rule and for its mutants.
    const retryParts = (q) => {
      const fn = functionIn(q, screenParts(q, 'Send'), 'sendStep');
      const passkey = callsUnder(q, fn, 'sendPasskeyCalls');
      const passkeyCatch = passkey.length === 1 ? catchAround(passkey[0].node) : null;
      const ownerCatch = callsUnder(q, fn, 'signWith').map((s) => catchAround(s.node))[0] ?? null;
      const used = ownerCatch ? branchesIn(q, ownerCatch, "quote.kind === 'aa' || isBroadcastOutcomeUnknown(e)") : [];
      return { passkeyCatch, used: used.length === 1 ? used[0] : null };
    };
    const sendRetryOk = (q) => {
      const fn = functionIn(q, screenParts(q, 'Send'), 'sendStep');
      const passkey = callsUnder(q, fn, 'sendPasskeyCalls');
      const owner = callsUnder(q, fn, 'signWith');
      if (passkey.length !== 1 || owner.length === 0) return false;
      const passkeyCatch = catchAround(passkey[0].node);
      const ownerCatches = owner.map((s) => catchAround(s.node));
      if (!passkeyCatch || ownerCatches.some((b) => b === null || b !== ownerCatches[0])) return false;
      const used = branchesIn(q, ownerCatches[0], "quote.kind === 'aa' || isBroadcastOutcomeUnknown(e)");
      if (used.length !== 1) return false;
      const thenBlock = used[0].then;
      const last = thenBlock.statements ? thenBlock.statements[thenBlock.statements.length - 1] : null;
      const retry = callsUnder(q, ownerCatches[0], 'setPhase').filter((s) => s.args[0] === "'confirm'");
      return dropsQuote(q, passkeyCatch) && dropsQuote(q, thenBlock) && last !== null && q.normalized(last) === 'return;' &&
        retry.length === 1 && retry[0].node.getStart() > used[0].node.getEnd();
    };
    check('Send (owner and passkey paths): quote dropped, back to the form', sendRetryOk(appSource));
    check('…mutant caught: a smart-account failure that goes back to the confirm with the used-up quote',
      ...mutantCaught(appSource, [{ node: (q) => retryParts(q).used?.node.expression, to: 'isBroadcastOutcomeUnknown(e)', what: "the smart-account branch of the owner signature's catch block in Send" }],
        (t) => !sendRetryOk(t)));
    check('…mutant caught: the passkey failure that keeps its quote',
      ...mutantCaught(appSource, [{ node: (q) => (retryParts(q).passkeyCatch ? callsUnder(q, retryParts(q).passkeyCatch, 'setQuote').filter((c) => c.args[0] === 'null').map((c) => c.node) : null), to: 'void 0', what: "setQuote(null) in the passkey submission's catch block in Send" }],
        (t) => !sendRetryOk(t)));
    // The Swap screen: swap-flow.ts gives the outcome 'failed', useSwapFlow.ts shows it, drops the quote and moves to
    // the phase SWAP_PHASE_AFTER names for it (check-swap-flow.mjs holds the whole screen to its recorded behaviour,
    // including the scenario of a failed smart-account submission).
    const { SWAP_PHASE_AFTER: swapAfter } = await import('../src/screens/swap/swap-flow.ts');
    const swapHook = read('../src/screens/swap/useSwapFlow.ts');
    const swapDropsQuote = (hook, after) => {
      const onAaSwap = hook.slice(hook.indexOf('const onAaSwap = async (step: PrePromptStep) => {'));
      return after.smartSwap.failed === 'review' &&
        /case 'failed': \{\s*const \{ title, detail \} =\s*describeAaError\([^\n]*\?\?\s*describeSendError\(outcome\.error, sellSymbol, evmChain\.displaySymbol\);\s*Alert\.alert\(title, detail\);[\s\S]{0,300}setAaQuote\(null\);\s*go\(AFTER\.smartSwap\.failed\);/.test(onAaSwap);
    };
    check('Swap (smart account): quote dropped, back to the review', swapDropsQuote(swapHook, swapAfter));
    check('…mutant caught: the Swap failure that keeps its used-up quote',
      !swapDropsQuote(swapHook.replace("        setAaQuote(null);\n        go(AFTER.smartSwap.failed);", '        go(AFTER.smartSwap.failed);'), swapAfter));
    check('…mutant caught: the Swap failure that goes back to the smart-account confirm',
      !swapDropsQuote(swapHook, { ...swapAfter, smartSwap: { ...swapAfter.smartSwap, failed: 'aa-confirm' } }));
    check('Guardians: operation dropped, back to where it was prepared',
      /setOperation\(null\);\s*setPhase\(op\.kind === 'install' \|\| op\.kind === 'renew' \? 'form' : 'overview'\);/.test(read('../src/screens/GuardiansScreen.tsx')));
    check('Change owner: rotation dropped, back to the overview',
      /setRotation\(null\);\s*setPhase\('overview'\);/.test(read('../src/screens/OwnerRotationScreen.tsx')));
    const pk = read('../src/screens/PasskeyScreen.tsx');
    check('Passkey: install re-quoted from the same registration; test and remove back to main',
      /setPendingInstall\(null\);\s*setPhase\('quoting'\);[\s\S]{0,200}preparePasskeyInstall\(bundle, owner, account, p\.registration\)/.test(pk) &&
        /setPendingTest\(null\);\s*setPhase\('main'\);/.test(pk) && /setPendingRemove\(null\);\s*setPhase\('main'\);/.test(pk));
    check('Guardian submit (Approve a recovery): submission dropped, back to the review',
      /setSubmission\(null\);\s*setPhase\('review'\);/.test(read('../src/screens/ApproveRecoveryScreen.tsx')));
    const sheet = wcSheetText();
    check('WalletConnect sheet: an attempt that leaves the request on the sheet re-quotes a smart-account request',
      /await onApprove\(txQuote, overrideSimulation, undefined, messageSigner, identityAck, prePromptStep\);\s*\/\/[^\n]*\n\s*if \(smartQuote && currentItemKey\.current === key\) setAaQuoteGeneration\(\(g\) => g \+ 1\);/.test(sheet) &&
        sheet.includes('quotedInputs.generation !== aaQuoteGeneration') &&
        // The provider computes the sheet's props and hands them to its host (WcSheetHost), which spreads them.
        read('../src/wallet/WalletConnectContext.tsx').includes('onApprove: (q, o, c, signer, ack, step) => onApprove(head, q, o, c, signer, ack, step),'));
  }

  // Stored endpoint URLs embed API keys; Settings must never render them.
  console.log('\nstored URL display masking');
  check('path key is elided', maskUrlForDisplay('https://eth-sepolia.g.alchemy.com/v2/SECRETKEY123')
    === 'https://eth-sepolia.g.alchemy.com/…');
  check('query key is elided', maskUrlForDisplay('https://rpc.example.com/?apikey=SECRET')
    === 'https://rpc.example.com/?…');
  check('bare host unchanged', maskUrlForDisplay('https://rpc.example.com') === 'https://rpc.example.com');
  check('port kept', maskUrlForDisplay('http://10.0.2.2:8545/key') === 'http://10.0.2.2:8545/…');
  check('non-URL values untouched', maskUrlForDisplay('0x2577507b78c2008Ff367261CB6285d44ba5eF2E9')
    === '0x2577507b78c2008Ff367261CB6285d44ba5eF2E9');
  check('malformed URL still never leaks past the host',
    maskUrlForDisplay('https://host.example/%%%SECRET') === 'https://host.example/…');
})();

// ---------------------------------------------------------------------------
// Phase 9 item 6: mainnet readiness refusals (persist nothing, no request)
// ---------------------------------------------------------------------------
console.log('\ncheck-aa: mainnet readiness gate');
await (async () => {
  const gateStore = memoryStore();
  let requests = 0;
  const counting = () => async () => {
    requests += 1;
    throw new Error('no request expected');
  };
  await checkRejects(
    'mainnet bundler save refused with the readiness reason',
    () => setAaBundlerUrl(EVM_CHAIN_ID, 'https://bundler.example/rpc', { store: gateStore, transportFor: counting }),
    'only on test networks',
  );
  await checkRejects(
    'mainnet SimpleAccount factory save refused',
    () => setAaFactory(EVM_CHAIN_ID, FACTORY_INPUT, 'https://node.example', { store: gateStore, transportFor: counting }),
    'only on test networks',
  );
  await checkRejects(
    'mainnet paymaster save refused',
    () => setAaPaymaster(EVM_CHAIN_ID, 'https://pm.example', '', { store: gateStore, transportFor: counting }),
    'Turn on a test network (Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi or OP Sepolia)',
  );
  const after = await getAaConfig(EVM_CHAIN_ID, gateStore);
  check(
    'mainnet refusals persisted nothing and made no request',
    after.bundlerUrl === null && after.factory === null && after.paymasterUrl === null && requests === 0,
  );
  // A complete Sepolia configuration copied under the mainnet key (as if
  // saved before the gate existed) still reads as NOT configured there.
  const sepCfg = await getAaConfig(AA_CHAIN, store);
  check('getAaConfig records the chain it was read for', sepCfg.chain === AA_CHAIN && after.chain === EVM_CHAIN_ID);
  const legacyMainnet = memoryStore();
  await legacyMainnet.setItem(
    'shiba-wallet.aa-config.v1',
    JSON.stringify({
      [EVM_CHAIN_ID]: {
        bundlerUrl: 'https://bundler.example/rpc',
        bundlerVerifiedAt: 'x',
        factory: FACTORY_INPUT,
        factoryImplementation: IMPL,
        factoryVerifiedAt: 'x',
      },
    }),
  );
  const legacy = await getAaConfig(EVM_CHAIN_ID, legacyMainnet);
  check(
    'a complete mainnet configuration stored before the gate reads as unavailable',
    legacy.bundlerUrl !== null && legacy.factory !== null && !isAaConfigured(legacy) && hasCompleteAaSettings(legacy),
  );
  check('a hand-built configuration without a chain counts as gated', !isAaConfigured({ ...legacy, chain: null }));
})();

console.log('\ncheck-aa: funding check before the bundler, quote titles, approval prompt (phase 11 item 2)');
await (async () => {
  // A: the wallet's own funding check runs before any bundler call.
  const { bundle: empty, bundler: emptyBundler } = makeBundle({ senderBalance: 0n });
  let err = null;
  try {
    await prepareAaSend(empty, owner.address, RECIPIENT, AMOUNT);
  } catch (e) {
    err = e;
  }
  check('unfunded smart account: AaFundingError naming the smart-account address', err instanceof AaFundingError && same(err.sender, SENDER) && err.message.includes(err.sender), String(err));
  check('…and telling the user to fund that address, not the owner', /Fund the smart account address 0x[0-9a-fA-F]{40} \(not the owner address\)/.test(err?.message ?? ''));
  check('…with ZERO bundler calls (no estimate, no fee-floor probe)', emptyBundler.calls.length === 0, JSON.stringify(emptyBundler.calls.map((c) => c.method)));
  const { bundle: exact, bundler: exactBundler } = makeBundle({ senderBalance: AMOUNT });
  await checkRejects('self-paid: a balance equal to the amount cannot also pay gas (refused pre-estimate)', () => prepareAaSend(exact, owner.address, RECIPIENT, AMOUNT), 'Fund the smart account address');
  check('…still zero bundler calls', exactBundler.calls.length === 0);
  const { bundle: probeEmpty, bundler: probeBundler } = makeBundle({ senderBalance: 0n });
  await checkRejects('AA Max on an empty smart account: the funding message, no bundler call', () => maxAaSend(probeEmpty, owner.address, RECIPIENT), 'Fund the smart account address');
  check('…zero bundler calls for the Max probe', probeBundler.calls.length === 0);
  const { bundle: short } = makeBundle({ senderBalance: AMOUNT + 1n });
  let postErr = null;
  try {
    await prepareAaSend(short, owner.address, RECIPIENT, AMOUNT);
  } catch (e) {
    postErr = e;
  }
  check('amount + 1 wei passes the pre-check; the post-estimate check names the worst-case fee and the address', postErr instanceof AaFundingError && postErr.message.includes('a worst-case fee of') && postErr.message.includes(postErr.sender));
  check('describeAaError gives both the funding title', describeAaError(err, { accountType: 'simple', deployed: false })?.title === AA_FUNDING_TITLE && describeAaError(postErr, { accountType: 'simple', deployed: false })?.title === 'Your smart account needs funds first.');

  // Finding 8 of the phase 12 rehearsal: the deploy sentence only for an
  // account that is not deployed yet, and the EntryPoint deposit counted.
  const DEPLOY_SENTENCE = 'A smart account can receive funds before it is deployed; the first send deploys it.';
  check('undeployed account: the funding message keeps the deploy sentence', (err?.message ?? '').includes(DEPLOY_SENTENCE));
  const { bundle: deployedEmpty } = makeBundle({ senderBalance: 0n, senderDeployed: true });
  let deployedErr = null;
  try {
    await prepareAaSend(deployedEmpty, owner.address, RECIPIENT, AMOUNT);
  } catch (e) {
    deployedErr = e;
  }
  check('DEPLOYED account: refused with the funding message but WITHOUT the deploy sentence',
    deployedErr instanceof AaFundingError && /Fund the smart account address/.test(deployedErr.message) && !deployedErr.message.includes(DEPLOY_SENTENCE), String(deployedErr));
  const base = { sender: SENDER, amount: 5n, fee: 3n, balance: 4n, sponsored: false };
  check('aaFundingMessage: deployed true / null omit the deploy sentence, false keeps it',
    !aaFundingMessage({ ...base, deployed: true }).includes(DEPLOY_SENTENCE) && !aaFundingMessage({ ...base, deployed: null }).includes(DEPLOY_SENTENCE) && aaFundingMessage({ ...base, deployed: false }).includes(DEPLOY_SENTENCE));
  check('aaFundingMessage names a non-zero EntryPoint deposit and that it pays only the fee',
    aaFundingMessage({ ...base, deposit: 2n }).includes('plus its EntryPoint deposit of 2 wei (the deposit can pay only the fee, not the amount)') && !aaFundingMessage({ ...base, deposit: 0n }).includes('deposit'));
  check('aaCanPaySelf: the deposit pays the fee first, the balance the rest and the amount',
    aaCanPaySelf({ amount: 10n, fee: 5n, balance: 10n, deposit: 5n }) && !aaCanPaySelf({ amount: 10n, fee: 5n, balance: 10n, deposit: 4n }) &&
      aaCanPaySelf({ amount: 10n, fee: 5n, balance: 11n, deposit: 4n }) && !aaCanPaySelf({ amount: 11n, fee: 0n, balance: 10n, deposit: 100n }) &&
      !aaCanPaySelf({ amount: 10n, fee: 5n, balance: 10n, deposit: null }));
  // Balance exactly the amount: refused without a deposit (above), accepted
  // when the deposit covers the worst-case fee.
  const { bundle: withDeposit, bundler: depositBundler } = makeBundle({ senderBalance: AMOUNT, deposit: 10n ** 17n });
  const depQuote = await prepareAaSend(withDeposit, owner.address, RECIPIENT, AMOUNT);
  check('balance == amount + a deposit that covers the fee: quoted (the deposit is counted)', depQuote.amount === AMOUNT && depositBundler.calls.some((c) => c.method === 'eth_estimateUserOperationGas'));
  const { bundle: tinyDeposit } = makeBundle({ senderBalance: AMOUNT, deposit: 1n });
  let partialErr = null;
  try {
    await prepareAaSend(tinyDeposit, owner.address, RECIPIENT, AMOUNT);
  } catch (e) {
    partialErr = e;
  }
  check('a deposit smaller than the fee: refused after the estimate, naming the deposit',
    partialErr instanceof AaFundingError && partialErr.message.includes('a worst-case fee of') && partialErr.message.includes('EntryPoint deposit of 1 wei'), String(partialErr));
  const { bundle: overDeposit, bundler: overBundler } = makeBundle({ senderBalance: AMOUNT - 1n, deposit: 10n ** 17n });
  await checkRejects('the deposit never pays the amount: amount above the balance is refused before the bundler', () => prepareAaSend(overDeposit, owner.address, RECIPIENT, AMOUNT), 'Fund the smart account address');
  check('…with zero bundler calls', overBundler.calls.length === 0);

  // Sponsored: only the amount must be covered, and the pre-check runs
  // before both the bundler and the paymaster.
  const seen = [];
  const sponsoredBundle = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY_INPUT,
    paymaster: { url: 'https://pm.example', contextJson: null },
    transportFor: (url) => {
      if (url === 'https://node.example') return fakeNode({ senderBalance: 10n });
      return async (method) => {
        seen.push(`${url} ${method}`);
        throw new Error(`unexpected ${method}`);
      };
    },
  });
  await checkRejects('sponsored: an amount above the balance is refused before bundler and paymaster', () => prepareAaSend(sponsoredBundle, owner.address, RECIPIENT, 11n), 'gas is sponsored, but the amount is not');
  check('…zero bundler/paymaster calls', seen.length === 0, seen.join(', '));

  // Estimation-failure title: nothing was sent while quoting.
  const generic = describeSendError(new Error('RPC error -32500: something odd (eth_estimateUserOperationGas)'), 'test ETH');
  check('describeSendError still says "could not be sent" (send-time wording unchanged)', generic.title === 'The transaction could not be sent.');
  const retitled = retitleQuoteFailure(generic);
  check('quote step: "The quote could not be prepared." with the detail unchanged', retitled.title === 'The quote could not be prepared.' && QUOTE_FAILED_TITLE === retitled.title && retitled.detail === generic.detail);
  const specific = describeSendError(new Error('Amount is below the dust limit'), 'test ETH');
  check('specific titles are kept on the quote step', retitleQuoteFailure(specific).title === specific.title);
  const sendSource = partsText(appSource, screenParts(appSource, 'Send'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen re-titles quote failures (review and Max) through retitleQuoteFailure', (sendSource.match(/retitleQuoteFailure\(/g) ?? []).length >= 2);

  // C: the smart-account biometric prompt names the amount and asset.
  check('prompt: "Approve sending 0.0001 test ETH from your smart account"', aaSendApprovalPrompt({}, '0.0001 test ETH') === 'Approve sending 0.0001 test ETH from your smart account');
  check('prompt for a token send from the smart account', aaSendApprovalPrompt({ eip7702: undefined, recovered: undefined }, '1.5 USDC') === 'Approve sending 1.5 USDC from your smart account');
  check('prompt for an EIP-7702 upgraded account', aaSendApprovalPrompt({ eip7702: { upgrade: false, delegate: '0x' + '11'.repeat(20) } }, '0.0001 test ETH') === 'Approve sending 0.0001 test ETH from your upgraded account');
  check('prompt for a recovered smart account', aaSendApprovalPrompt({ recovered: true }, '2 test ETH') === 'Approve sending 2 test ETH from your recovered smart account');
})();

// ---------------------------------------------------------------------------
// Arbitrum in-app pass, finding 1: the biometric prompt must name the QUOTED
// amount. When the quote lowered a Max amount (maxAdjustment), the form still
// holds the higher figure; the prompt read that figure while the signed
// transaction used the lowered one. Finding 2: the Send form's token box
// names the fee mode Review will quote.
// ---------------------------------------------------------------------------

console.log('Send approval prompt from the quote, and the form fee sentence:');
await (async () => {
  // The live case (Arbitrum Sepolia, EOA Max with the fee in ETH): the form
  // held 0.00399415320266 test ETH and the quote lowered it.
  const typedLive = '0.00399415320266';
  const loweredLive = parseUnits('0.00399414135866', 18);
  const evmTrim = { kind: 'evm', amount: loweredLive, maxAdjustment: { requested: parseUnits(typedLive, 18) } };
  const evmTitle = sendApprovalPromptTitle(evmTrim, 'test ETH', 18);
  check('trimmed EOA Max: the prompt names the lowered amount', evmTitle === 'Approve sending 0.00399414135866 test ETH', evmTitle);
  check('trimmed EOA Max: the prompt is not the form-text title shown in the live run', evmTitle !== `Approve sending ${typedLive} test ETH`);

  // Untrimmed quotes: for an amount typed in canonical form the title is
  // byte-identical to the earlier one built from the typed text.
  for (const [typed, decimals, symbol] of [
    ['0.0001', 18, 'test ETH'],
    ['2', 18, 'ETH'],
    ['1.5', 18, 'test ETH'],
    ['0.000000000000000001', 18, 'test ETH'],
    ['123.456', 18, 'ETH'],
    ['0.0001', 8, 'BTC'],
    ['12.5', 8, 'DOGE'],
    ['0.25', 9, 'SOL'],
  ]) {
    const amount = parseUnits(typed, decimals);
    const kind = symbol === 'BTC' || symbol === 'DOGE' ? 'utxo' : symbol === 'SOL' ? 'sol' : 'evm';
    const title = sendApprovalPromptTitle({ kind, amount }, symbol, decimals);
    check(`untrimmed ${kind} quote for ${typed} ${symbol}: unchanged text`, title === `Approve sending ${typed} ${symbol}`, title);
  }
  const erc20Title = sendApprovalPromptTitle({ kind: 'erc20', amount: 2_000_000n, symbol: 'USDC', decimals: 6 }, 'USDC', 6);
  check('ERC-20 quote: "Approve sending 2 USDC" (unchanged text)', erc20Title === 'Approve sending 2 USDC', erc20Title);
  check('ERC-20 quote: the token fields of the quote decide the amount text', sendApprovalPromptTitle({ kind: 'erc20', amount: 1_500_000n, symbol: 'USDC', decimals: 6 }, 'test ETH', 18) === 'Approve sending 1.5 USDC');

  // Smart-account quotes: the from-wording is unchanged, the amount is the quote's.
  const aaPlain = { kind: 'aa', amount: parseUnits('0.0001', 18) };
  check('smart account: "…from your smart account" unchanged', sendApprovalPromptTitle(aaPlain, 'test ETH', 18) === 'Approve sending 0.0001 test ETH from your smart account');
  check('upgraded account: "…from your upgraded account" unchanged', sendApprovalPromptTitle({ ...aaPlain, eip7702: { upgrade: false, delegate: '0x' + '11'.repeat(20) } }, 'test ETH', 18) === 'Approve sending 0.0001 test ETH from your upgraded account');
  check('recovered account: "…from your recovered smart account" unchanged', sendApprovalPromptTitle({ ...aaPlain, recovered: true }, 'test ETH', 18) === 'Approve sending 0.0001 test ETH from your recovered smart account');
  // The phase 13 live smart-account Max trim (not sent there).
  const aaTrim = {
    kind: 'aa',
    amount: parseUnits('0.002513727360327474', 18),
    maxAdjustment: { requested: parseUnits('0.002515568514493859', 18) },
  };
  const aaTrimTitle = sendApprovalPromptTitle(aaTrim, 'test ETH', 18);
  check('trimmed smart-account Max: the prompt names the lowered amount', aaTrimTitle === 'Approve sending 0.002513727360327474 test ETH from your smart account', aaTrimTitle);
  // USDC-fee path: the USDC Max is balance minus the worst-case fee, and a
  // re-quote can lower it; the token fields carry the amount.
  const tokenTrim = {
    kind: 'aa',
    amount: 0n,
    token: { contract: '0x' + '22'.repeat(20), recipient: '0x' + '33'.repeat(20), amount: 1_428_730n, symbol: 'USDC', decimals: 6 },
    maxAdjustment: { requested: 1_488_800n },
    tokenGas: { symbol: 'USDC' },
  };
  const tokenTrimTitle = sendApprovalPromptTitle(tokenTrim, 'test ETH', 18);
  check('smart-account USDC send with the USDC fee: the prompt names the quoted token amount', tokenTrimTitle === 'Approve sending 1.42873 USDC from your smart account', tokenTrimTitle);
  check('smart-account token send: the same text as before for an untrimmed 1.5 USDC', sendApprovalPromptTitle({ ...tokenTrim, maxAdjustment: undefined, token: { ...tokenTrim.token, amount: 1_500_000n } }, 'test ETH', 18) === 'Approve sending 1.5 USDC from your smart account');

  // The prompt's amount text is the confirm's Amount-row text.
  for (const [a, d] of [[1n, 18], [10n ** 18n, 18], [123_456_789n, 6], [0n, 8], [3_994_141_358_660_000n, 18]]) {
    check(`exactAmountText(${a}, ${d}) equals the confirm's formatUnits(amount, decimals, decimals)`, exactAmountText(a, d) === formatUnits(a, d, d));
  }

  // SendScreen: the title comes from the quote, never from the form text. Asked by structure over the screen's
  // parts: the one device check of the screen, its title argument (normalized), and the confirm's exact().
  const sendSource = partsText(appSource, screenParts(appSource, 'Send'));
  const promptOf = (q) => {
    const sites = callSites(q, screenParts(q, 'Send'), 'requireLocalAuth');
    return { count: sites.length, title: sites.length === 1 ? (sites[0].args[0] ?? '') : '' };
  };
  const promptRules = {
    one: (p) => p.count === 1,
    noAmountText: (p) => p.title !== '' && !/\bamountText\b/.test(p.title),
    aaTitle: (p) => p.title.includes('sendApprovalPromptTitle(quote, evmChain.displaySymbol, nativeDecimals)'),
    otherTitle: (p) => p.title.includes('sendApprovalPromptTitle(quote, symbol, decimals)'),
  };
  const exactOk = (q) => {
    const fn = functionIn(q, screenParts(q, 'Send'), 'exact');
    const body = fn.node.body;
    return Boolean(body && body.statements && body.statements.length === 1 && q.normalized(body.statements[0]) === 'return exactAmountText(amount, decimals);');
  };
  const prompt = promptOf(appSource);
  check('SendScreen: one send-approval requireLocalAuth call found', promptRules.one(prompt), String(prompt.count));
  check('SendScreen: the approval title never reads the amount field (amountText)', promptRules.noAmountText(prompt), prompt.title);
  check('SendScreen: the smart-account title is sendApprovalPromptTitle with the native symbol and decimals of the confirm', promptRules.aaTitle(prompt));
  check('SendScreen: the other coin and token titles are sendApprovalPromptTitle', promptRules.otherTitle(prompt));
  check('SendScreen: the confirm\'s exact() is exactAmountText (same text as the prompt)', exactOk(appSource));
  check('…mutant caught: a second device check in the screen (in Max)',
    ...mutantCaught(appSource, [[SEND_QUOTE, 'export async function maxStep(input: QuoteStepValues, effects: MaxStepEffects): Promise<void> {\n', "export async function maxStep(input: QuoteStepValues, effects: MaxStepEffects): Promise<void> {\n  const auth = await requireLocalAuth('x');\n"]], (t) => !promptRules.one(promptOf(t))));
  check('…mutant caught: a title built from the amount field',
    ...mutantCaught(appSource, [[SEND_STEP, '        : sendApprovalPromptTitle(quote, symbol, decimals),', '        : `Approve sending ${amountText} ${symbol}`,']], (t) => !promptRules.noAmountText(promptOf(t))));
  check('…mutant caught: the smart-account title with the token\'s symbol and decimals',
    ...mutantCaught(appSource, [[SEND_STEP, 'sendApprovalPromptTitle(quote, evmChain.displaySymbol, nativeDecimals)', 'sendApprovalPromptTitle(quote, symbol, decimals)']], (t) => !promptRules.aaTitle(promptOf(t))));
  check('…mutant caught: exact() that rounds the amount',
    ...mutantCaught(appSource, [{ node: (q) => functionIn(q, screenParts(q, 'Send'), 'exact').node.body?.statements?.[0], to: 'return formatUnits(amount, decimals, 6);', what: "the body of Send's exact()" }],
      (t) => !exactOk(t)));

  // Mutant: a title that names what the form held (the requested amount)
  // instead of the quote's amount must fail the checks above.
  const promptAnchor = "  return t('prompt.send.amount', { amount: exactAmountText(quote.amount, decimals), symbol });\n}";
  const m = await importAaMutant([[promptAnchor, "  return t('prompt.send.amount', { amount: exactAmountText(quote.maxAdjustment?.requested ?? quote.amount, decimals), symbol });\n}"]]);
  check('M-P1 caught: a title from the form figure names the pre-trim amount (the trimmed-Max check above would fail)',
    m.sendApprovalPromptTitle(evmTrim, 'test ETH', 18) === `Approve sending ${typedLive} test ETH`);

  // Finding 2: the form's token box.
  check('form fee sentence, ETH fee: unchanged text', sendFormTokenFeeSentence({ nativeSymbol: 'test ETH', tokenSymbol: 'USDC', feeToken: null }) === 'The network fee is paid in test ETH, not in USDC.');
  check('form fee sentence, USDC fee through Circle',
    sendFormTokenFeeSentence({ nativeSymbol: 'test ETH', tokenSymbol: 'USDC', feeToken: { symbol: 'USDC', throughPhrase: tokenGasThroughPhrase({ kind: 'circle' }) } }) ===
      'The network fee is paid in USDC through Circle\u2019s paymaster, not in test ETH; Review shows the most it can cost.');
  check('form fee sentence, USDC fee through the ERC-7677 paymaster',
    sendFormTokenFeeSentence({ nativeSymbol: 'test ETH', tokenSymbol: 'EURC', feeToken: { symbol: 'USDC', throughPhrase: tokenGasThroughPhrase({ kind: 'erc7677', vendor: 'Pimlico' }) } }) ===
      'The network fee is paid in USDC through Pimlico\u2019s paymaster, not in test ETH; Review shows the most it can cost.');
  const tokenGasSource = readFileSync(new URL('../src/wallet/token-gas.ts', import.meta.url), 'utf8');
  // Phase 23 item 8 (fourth pass): the confirm's phrases come through the
  // string table; their English entries are the form's phrases, and the
  // confirm lines' values equal tokenGasThroughPhrase for both sources.
  const { en: EN } = await import('../src/i18n/en.ts');
  const { tokenGasConfirmLines: tgLinesFor } = await import('../src/wallet/token-gas.ts');
  const tgFixture = (source, vendor) => ({ decimals: 6, symbol: 'USDC', maxTokenCharge: 1n, tokenBalance: 1n, source, nativeTokenPrice: 1n, feeSpreadBips: 0n,
    paymaster: '0x31BE08D380A21fc740883c0BC434FcFc88740b58', estimationGasCeiling: 1n, paymasterVerificationGasLimit: 1n, paymasterPostOpGasLimit: 1n, additionalGasCharge: 1n,
    ...(vendor ? { erc7677: { vendor, staked: true, allowanceBefore: 0n, headroomPercent: 25n } } : {}) });
  const tgCtx = { chainCaip2: 'eip155:84532', nativeSymbol: 'test ETH', maxFeePerGas: 1n };
  check('the form\'s paymaster phrases are the confirm\'s throughPhrase values (token-gas.ts)',
    tokenGasSource.includes("throughPhrase: t('tokenGas.circle.through')") && tokenGasSource.includes("throughPhrase: t('tokenGas.erc7677.through', { vendor })") &&
      EN['tokenGas.circle.through'] === 'Circle\u2019s paymaster' && EN['tokenGas.erc7677.through'] === '{vendor}\u2019s paymaster' &&
      tgLinesFor(tgFixture('circle'), tgCtx).throughPhrase === tokenGasThroughPhrase({ kind: 'circle' }) &&
      tgLinesFor(tgFixture('erc7677', 'Pimlico'), tgCtx).throughPhrase === tokenGasThroughPhrase({ kind: 'erc7677', vendor: 'Pimlico' }));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen: the token box takes the USDC wording only when the USDC fee is active',
    sendSource.includes("tokenGasActive && tokenGasOfferNow?.kind === 'available'\n                  ? { symbol: TOKEN_GAS_SYMBOL, throughPhrase: tokenGasThroughPhrase(tokenGasOfferNow.source) }\n                  : null,"));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen: the fixed ETH sentence is gone from the token box', !sendSource.includes('fee is paid in {evmChain.displaySymbol}, not in {token.symbol}.'));
})();

// ---------------------------------------------------------------------------
// Base Sepolia findings 2 and 5: config-changed notifications, the bundler
// chain id recorded at save time, and the Settings wording.
// ---------------------------------------------------------------------------

console.log('AA config notifications and the bundler status line:');
await (async () => {
  const s2 = memoryStore();
  let writes = 0;
  const stop = addAaConfigChangedListener(() => {
    writes += 1;
  });
  let stateChanges = 0;
  const stopState = subscribeAaStateChanges(() => {
    stateChanges += 1;
  });
  await setAaBundlerUrl(EVM_BASE_SEPOLIA.caip2, 'https://bundler.example/base', {
    store: s2,
    transportFor: () => fakeBundler({ chainIdHex: '0x14a34' }),
  });
  check('a successful bundler save notifies config listeners once', writes === 1, String(writes));
  check('subscribeAaStateChanges also fires on a config write', stateChanges === 1, String(stateChanges));
  let c = await getAaConfig(EVM_BASE_SEPOLIA.caip2, s2);
  check('the bundler chain id reported at save time is recorded (84532)', c.bundlerChainIdVerified === '84532', String(c.bundlerChainIdVerified));
  check(
    'status line names the reported chain id and the network',
    bundlerVerifiedLine(c, 'Base Sepolia', '2026-10-03') ===
      'Verified ✓ — the bundler reported chain id 84532 (Base Sepolia) and eth_supportedEntryPoints includes EntryPoint v0.7 (checked 2026-10-03)',
    bundlerVerifiedLine(c, 'Base Sepolia', '2026-10-03'),
  );
  await setAaBundlerUrl(EVM_BASE_SEPOLIA.caip2, 'https://bundler.example/sepolia', {
    store: s2,
    transportFor: () => fakeBundler({ chainIdHex: '0xaa36a7' }),
  }).catch(() => undefined);
  check('a refused bundler save (wrong chain) notifies nobody', writes === 1, String(writes));
  await clearAaBundlerUrl(EVM_BASE_SEPOLIA.caip2, s2);
  check('clearing the bundler notifies config listeners', writes === 2, String(writes));
  c = await getAaConfig(EVM_BASE_SEPOLIA.caip2, s2);
  check('clearing the bundler also clears the recorded chain id', c.bundlerUrl === null && c.bundlerChainIdVerified === null);
  stop();
  stopState();
  await setAaBundlerUrl(EVM_BASE_SEPOLIA.caip2, 'https://bundler.example/base', {
    store: s2,
    transportFor: () => fakeBundler({ chainIdHex: '0x14a34' }),
  });
  check('unsubscribed listeners are not called', writes === 2 && stateChanges === 2, `${writes}/${stateChanges}`);

  // A bundler saved before the chain-id check existed carries no chain id.
  const legacy = memoryStore();
  await legacy.setItem(
    'shiba-wallet.aa-config.v1',
    JSON.stringify({ [AA_CHAIN]: { bundlerUrl: 'https://bundler.example/old', bundlerVerifiedAt: '2026-10-01T23:30:00.000Z' } }),
  );
  const old = await getAaConfig(AA_CHAIN, legacy);
  check('legacy bundler entry reads with no recorded chain id', old.bundlerUrl !== null && old.bundlerChainIdVerified === null);
  check(
    'legacy status line does not claim the chain-id check ran',
    bundlerVerifiedLine(old, 'Ethereum Sepolia', '2026-10-01') ===
      'Verified ✓ — eth_supportedEntryPoints includes EntryPoint v0.7 (checked 2026-10-01). Saved before the chain-id check existed: save it again to confirm which network it serves.',
  );
  await legacy.setItem(
    'shiba-wallet.aa-config.v1',
    JSON.stringify({ [AA_CHAIN]: { bundlerUrl: 'https://bundler.example/old', bundlerChainIdVerified: '0xaa36a7' } }),
  );
  check('a malformed stored chain id is ignored (decimal digits only)', (await getAaConfig(AA_CHAIN, legacy)).bundlerChainIdVerified === null);

  const settingsSource = readScreen(appSource, 'Settings', 'ScrollView');
  check(
    'Settings renders the bundler line through bundlerVerifiedLine with the local date',
    settingsSource.includes('bundlerVerifiedLine(config, network.label, shortDate(config.bundlerVerifiedAt))') &&
      settingsSource.includes('const shortDate = (iso: string | null) => localDateLabel(iso);') &&
      !settingsSource.includes('iso.slice(0, 10)'),
  );
})();

console.log('\ncheck-aa: smart-account Max slack (phase 13 item 4): a Max amount is lowered, never raised, when the fee rose');
await (async () => {
  // A bundler whose estimate can be changed between Max and Review, and
  // which records the value of every call it was asked to price.
  const MAXFEE = 3_000_000_000n; // fakeNode: base 1 gwei × 2 + priority 1 gwei
  const gasSet = { cgl: 100_000n, vgl: 200_000n, pvg: 50_000n };
  const estimates = [];
  // The displayed worst case (phase 29 item 1 (a)): the estimate's gas total
  // plus its 1 % margin, rounded up, times the max fee (written out here, not
  // through aa.ts's helper).
  const priced = (g) => {
    const total = g.cgl + g.vgl + g.pvg;
    return (total + (total + 99n) / 100n) * MAXFEE;
  };
  function tunableBundle(nodeOptions = {}, onEstimate = null) {
    const node = fakeNode(nodeOptions);
    const bundler = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas') {
        estimates.push(params[0].callData);
        if (onEstimate) onEstimate();
        return { callGasLimit: '0x' + gasSet.cgl.toString(16), verificationGasLimit: '0x' + gasSet.vgl.toString(16), preVerificationGas: '0x' + gasSet.pvg.toString(16) };
      }
      throw new Error(`tunable bundler: unexpected ${method}`);
    };
    return createAaClient({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      transportFor: (url) => (url === 'https://node.example' ? node : bundler),
    });
  }
  const BAL = 10n ** 16n; // 0.01 ETH
  const keysOf = (q) => JSON.stringify(q, (_k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? toHex(v) : v));

  // Steady fee: the fromMax quote equals the plain quote, key for key.
  gasSet.vgl = 200_000n;
  const steady = tunableBundle({ senderBalance: BAL });
  const steadyMax = await maxAaSend(steady, owner.address, RECIPIENT);
  check('Max = balance − the worst-case fee of the probe (deposit not counted)', steadyMax === BAL - priced(gasSet), String(steadyMax));
  const plain = await prepareAaSend(steady, owner.address, RECIPIENT, steadyMax);
  const marked = await prepareAaSend(steady, owner.address, RECIPIENT, steadyMax, { fromMax: true });
  check('fee steady: the fromMax quote is identical to the plain quote (no maxAdjustment)', keysOf(plain) === keysOf(marked) && !('maxAdjustment' in marked), keysOf(marked));

  // The fee rose between Max and Review (the Base finding, smart-account side).
  gasSet.vgl = 200_000n;
  const maxBefore = await maxAaSend(tunableBundle({ senderBalance: BAL }), owner.address, RECIPIENT);
  gasSet.vgl = 260_000n; // +60k gas at 3 gwei
  const rose = tunableBundle({ senderBalance: BAL });
  await checkRejects('fee rose, TYPED amount (no fromMax): refused as before, never lowered', () => prepareAaSend(rose, owner.address, RECIPIENT, maxBefore), 'Fund the smart account address');
  estimates.length = 0;
  const trimmed = await prepareAaSend(rose, owner.address, RECIPIENT, maxBefore, { fromMax: true });
  check('fee rose, fromMax: amount lowered to balance − the new worst-case fee', trimmed.amount === BAL - priced(gasSet) && trimmed.amount < maxBefore && trimmed.amount + trimmed.fee === BAL, `${trimmed.amount} ${trimmed.fee}`);
  check('…the signed call carries the lowered value and maxAdjustment records the Max figure', trimmed.calls.length === 1 && trimmed.calls[0].value === trimmed.amount && trimmed.maxAdjustment?.requested === maxBefore && trimmed.total === trimmed.amount + trimmed.fee);
  check('…re-estimated with the lowered amount (two estimates: Max figure, then the lowered one)', estimates.length === 2 && estimates[0] !== estimates[1]);
  const sentence = aaMaxAdjustmentSentence(trimmed, (v) => `${v} wei`);
  check('the confirm sentence names both amounts and the reason',
    sentence === `The amount was lowered from ${maxBefore} wei to ${trimmed.amount} wei because the network fee rose after you tapped Max. The amount plus the worst-case fee now fits the smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.`,
    sentence);
  check('no sentence without an adjustment', aaMaxAdjustmentSentence(plain, String) === null);

  // The fee fell: the Max amount is kept (never raised).
  gasSet.vgl = 200_000n;
  const maxHigh = await maxAaSend(tunableBundle({ senderBalance: BAL }), owner.address, RECIPIENT);
  gasSet.vgl = 150_000n;
  const fell = await prepareAaSend(tunableBundle({ senderBalance: BAL }), owner.address, RECIPIENT, maxHigh, { fromMax: true });
  check('fee fell: the Max amount is kept, no maxAdjustment', fell.amount === maxHigh && !('maxAdjustment' in fell) && fell.total < BAL);

  // DEPOSIT RULE: a Max amount must fit beside the FULL fee even when the
  // deposit could pay it; a typed amount may still use the deposit.
  gasSet.vgl = 200_000n;
  const maxDep = await maxAaSend(tunableBundle({ senderBalance: BAL, deposit: 10n ** 18n }), owner.address, RECIPIENT);
  check('Max ignores a large EntryPoint deposit (it stays as the fee reserve)', maxDep === BAL - priced(gasSet), String(maxDep));
  gasSet.vgl = 260_000n;
  const depTrim = await prepareAaSend(tunableBundle({ senderBalance: BAL, deposit: 10n ** 18n }), owner.address, RECIPIENT, maxDep, { fromMax: true });
  check('fee rose with a large deposit, fromMax: still lowered to balance − fee', depTrim.amount === BAL - priced(gasSet) && depTrim.maxAdjustment?.requested === maxDep);
  const depTyped = await prepareAaSend(tunableBundle({ senderBalance: BAL, deposit: 10n ** 18n }), owner.address, RECIPIENT, maxDep);
  check('…while the same amount TYPED is quoted unchanged (the deposit pays the fee, aaCanPaySelf)', depTyped.amount === maxDep && !('maxAdjustment' in depTyped) && depTyped.deposit === 10n ** 18n);

  // Contract calls are never lowered.
  gasSet.vgl = 260_000n;
  await checkRejects('fromMax on a call with calldata: refused, value unchanged',
    () => prepareAaCalls(tunableBundle({ senderBalance: BAL }), owner.address, [{ to: RECIPIENT, value: maxBefore, data: new Uint8Array([1, 2, 3, 4]) }], { fromMax: true }),
    'Fund the smart account address');

  // The balance fell to (or below) the Max figure: priced through a zero-value probe first.
  gasSet.vgl = 200_000n;
  estimates.length = 0;
  const fallen = await prepareAaSend(tunableBundle({ senderBalance: BAL / 2n }), owner.address, RECIPIENT, BAL, { fromMax: true });
  check('balance below the Max figure: lowered to the new balance − fee via a probe first', fallen.amount === BAL / 2n - priced(gasSet) && fallen.maxAdjustment?.requested === BAL && estimates.length === 2);
  await checkRejects('…and refused with the funding message when the fee alone exceeds the balance',
    () => prepareAaSend(tunableBundle({ senderBalance: priced(gasSet) }), owner.address, RECIPIENT, BAL, { fromMax: true }), 'Fund the smart account address');

  // A bundler whose estimate keeps rising: bounded rounds, then refused.
  gasSet.vgl = 200_000n;
  const climbMax = await maxAaSend(tunableBundle({ senderBalance: BAL }), owner.address, RECIPIENT);
  gasSet.vgl = 260_000n;
  estimates.length = 0;
  const climbing = tunableBundle({ senderBalance: BAL }, () => { gasSet.vgl += 10_000n; });
  await checkRejects('estimate rising on every pricing: refused after the bounded rounds', () => prepareAaSend(climbing, owner.address, RECIPIENT, climbMax, { fromMax: true }), 'Fund the smart account address');
  check(`…at most 1 + ${AA_MAX_TRIM_ROUNDS} estimates`, AA_MAX_TRIM_ROUNDS === 3 && estimates.length === 4, String(estimates.length));

  check('aaFeeFromBalance: the deposit pays first; null counts as zero', aaFeeFromBalance(5n, 3n) === 2n && aaFeeFromBalance(5n, 9n) === 0n && aaFeeFromBalance(5n, null) === 5n);

  // Phase 24 follow-up: the Max probe carries a NON-ZERO value. The Kernel
  // account moves the amount with an inner CALL, which the EVM charges more
  // for a non-zero value (CALL_VALUE: 9,000 before Glamsterdam, 11,300
  // after; execution-specs forks/prague and forks/amsterdam vm/gas.py), so a
  // bundler prices a zero-value transfer lower than the transfer Max then
  // fills in (SimpleAccount's execute makes the same kind of CALL, and the
  // bundles here are SimpleAccount ones). This bundler does the same:
  // callGasLimit is 11,300 lower when the call's value is 0. The value word
  // is read back from the calldata: SimpleAccount execute(address,uint256,
  // bytes) (0xb61d27f6) has it at bytes 36–68; Kernel execute(bytes32,bytes)
  // (0xe9ae5c53) at bytes 120–152 (selector, mode, offset, length, target).
  {
    const CALL_VALUE_GAS = 11_300n;
    const valueOfCallData = (hex) => {
      const at = hex.startsWith('0xb61d27f6') ? 36 : hex.startsWith('0xe9ae5c53') ? 120 : null;
      if (at === null) throw new Error(`value-aware bundler: unknown execute selector ${hex.slice(0, 10)}`);
      return BigInt('0x' + hex.slice(2 + 2 * at, 2 + 2 * (at + 32)));
    };
    const valueAware = { cgl: 100_000n, vgl: 200_000n, pvg: 50_000n };
    const valueEstimates = [];
    const valueAwareBundle = () => {
      const node = fakeNode({ senderBalance: BAL });
      const bundler = async (method, params) => {
        if (method === 'eth_estimateUserOperationGas') {
          const value = valueOfCallData(params[0].callData);
          valueEstimates.push(value);
          const cgl = value === 0n ? valueAware.cgl - CALL_VALUE_GAS : valueAware.cgl;
          return { callGasLimit: '0x' + cgl.toString(16), verificationGasLimit: '0x' + valueAware.vgl.toString(16), preVerificationGas: '0x' + valueAware.pvg.toString(16) };
        }
        throw new Error(`value-aware bundler: unexpected ${method}`);
      };
      return createAaClient({
        nodeUrl: 'https://node.example',
        bundlerUrl: 'https://bundler.example',
        factory: FACTORY_INPUT,
        transportFor: (url) => (url === 'https://node.example' ? node : bundler),
      });
    };
    // Displayed worst cases (phase 29 item 1 (a)): the gas plus its 1 % margin, rounded up, × the max fee.
    const shown = (gas, maxFee) => (gas + (gas + 99n) / 100n) * maxFee;
    const nonZeroFee = shown(valueAware.cgl + valueAware.vgl + valueAware.pvg, MAXFEE);
    const zeroFee = shown(valueAware.cgl - CALL_VALUE_GAS + valueAware.vgl + valueAware.pvg, MAXFEE);
    valueEstimates.length = 0;
    const vMax = await maxAaSend(valueAwareBundle(), owner.address, RECIPIENT);
    check('the smart-account Max probe asks the bundler once, for a 1-wei transfer (AA_MAX_PROBE_VALUE_WEI)',
      AA_MAX_PROBE_VALUE_WEI === 1n && valueEstimates.length === 1 && valueEstimates[0] === 1n, valueEstimates.join(','));
    check('…so Max reserves the gas of a NON-ZERO transfer: balance − (callGasLimit with the CALL value charge + the rest, plus the 1 % margin) × max fee',
      vMax === BAL - nonZeroFee, `${vMax} vs ${BAL - nonZeroFee}`);
    valueEstimates.length = 0;
    const vQuote = await prepareAaSend(valueAwareBundle(), owner.address, RECIPIENT, vMax, { fromMax: true });
    check('at Review, with the same per-gas fee and balance, the Max amount is kept: no maxAdjustment, so no "the network fee rose" sentence',
      vQuote.amount === vMax && !('maxAdjustment' in vQuote) && aaMaxAdjustmentSentence(vQuote, String) === null && vQuote.total === BAL && valueEstimates.length === 1 && valueEstimates[0] === vMax,
      `${vQuote.amount} / ${valueEstimates.join(',')}`);
    // The old zero-value probe (a mutant of aa.ts): Max reserved 11,300 gas
    // too little, so Review lowered the amount and the sentence blamed a fee
    // rise that did not happen (the per-gas fee is the same MAXFEE).
    // Slice p29-H: the probe passes the Send screen's lane option on.
    const probeAnchor = '    probe = await prepareAaSend(bundle, ownerAddress, to, AA_MAX_PROBE_VALUE_WEI, laneOption);';
    const zeroProbe = await importAaMutant([[probeAnchor, '    probe = await prepareAaSend(bundle, ownerAddress, to, 0n, laneOption);']]);
    const oldMax = await zeroProbe.maxAaSend(valueAwareBundle(), owner.address, RECIPIENT);
    const oldQuote = await prepareAaSend(valueAwareBundle(), owner.address, RECIPIENT, oldMax, { fromMax: true });
    check('MUTANT (the zero-value Max probe) is caught: it reserves the zero-value fee, and Review lowers the amount with the false "the network fee rose" sentence at an unchanged per-gas fee',
      oldMax === BAL - zeroFee && oldQuote.maxAdjustment?.requested === oldMax && oldQuote.amount === BAL - nonZeroFee &&
        oldQuote.maxFeePerGas === MAXFEE && /because the network fee rose after you tapped Max/.test(aaMaxAdjustmentSentence(oldQuote, String) ?? ''),
      `${oldMax} / ${oldQuote.amount}`);
    // A smart account that cannot move even 1 wei (an empty one): the 1-wei
    // probe is refused and the zero-value probe gives the same refusal as
    // before, with no bundler call.
    valueEstimates.length = 0;
    await checkRejects('an empty smart account: Max still gives the old funding message (the zero-value fallback), no bundler call',
      () => maxAaSend((() => {
        const node = fakeNode({ senderBalance: 0n });
        return createAaClient({ nodeUrl: 'https://node.example', bundlerUrl: 'https://bundler.example', factory: FACTORY_INPUT, transportFor: (url) => (url === 'https://node.example' ? node : async () => { valueEstimates.push('called'); throw new Error('no bundler call expected'); }) });
      })(), owner.address, RECIPIENT), 'Fund the smart account address');
    check('…and the bundler was never asked', valueEstimates.length === 0, valueEstimates.join(','));
    // The balance fell below a Max figure: the trim's own probe is a 1-wei
    // transfer too, so one estimate prices the probe and one the lowered
    // amount, and the lowered amount fits beside the non-zero fee.
    valueEstimates.length = 0;
    const fell = await (async () => {
      const node = fakeNode({ senderBalance: BAL / 2n });
      const bundler = async (method, params) => {
        if (method !== 'eth_estimateUserOperationGas') throw new Error(`unexpected ${method}`);
        const value = valueOfCallData(params[0].callData);
        valueEstimates.push(value);
        const cgl = value === 0n ? valueAware.cgl - CALL_VALUE_GAS : valueAware.cgl;
        return { callGasLimit: '0x' + cgl.toString(16), verificationGasLimit: '0x' + valueAware.vgl.toString(16), preVerificationGas: '0x' + valueAware.pvg.toString(16) };
      };
      const b = createAaClient({ nodeUrl: 'https://node.example', bundlerUrl: 'https://bundler.example', factory: FACTORY_INPUT, transportFor: (url) => (url === 'https://node.example' ? node : bundler) });
      return prepareAaSend(b, owner.address, RECIPIENT, BAL, { fromMax: true });
    })();
    check('balance below the Max figure: the trim probes with 1 wei, then prices the lowered amount once (two estimates) and it fits',
      valueEstimates.length === 2 && valueEstimates[0] === 1n && fell.amount === BAL / 2n - nonZeroFee && fell.total === BAL / 2n && fell.maxAdjustment?.requested === BAL,
      `${valueEstimates.join(',')} / ${fell.amount}`);

    // The trim sentence's REASON (the regular-account mechanism of send.ts
    // maxEvmSendDetails / maxAdjustmentReason, for the smart account): Max
    // returns what it reserved, Review compares it with what it needs now,
    // and the sentence says why the amount was lowered. The amount itself
    // never depends on the reservation.
    const RES_GAS = valueAware.cgl + valueAware.vgl + valueAware.pvg;
    const GAS_SENTENCE = (from, to) => `The amount was lowered from ${from} to ${to} because the gas needed for this transfer from your smart account is more than was reserved when you tapped Max; the fee per unit of gas did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.`;
    const BALANCE_SENTENCE = (from, to) => `The amount was lowered from ${from} to ${to} because your smart account's balance is lower than when you tapped Max; the network fee did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.`;
    const FEE_SENTENCE = (from, to) => `The amount was lowered from ${from} to ${to} because the network fee rose after you tapped Max. The amount plus the worst-case fee now fits the smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.`;
    // A value-aware bundle whose node can report another balance or base fee.
    const valueAwareWith = ({ balance = BAL, baseFeeHex = null } = {}) => {
      const inner = fakeNode({ senderBalance: balance });
      const node = async (method, params) => (method === 'eth_getBlockByNumber' && baseFeeHex ? { baseFeePerGas: baseFeeHex } : inner(method, params));
      const bundler = async (method, params) => {
        if (method !== 'eth_estimateUserOperationGas') throw new Error(`value-aware bundler: unexpected ${method}`);
        const value = valueOfCallData(params[0].callData);
        const cgl = value === 0n ? valueAware.cgl - CALL_VALUE_GAS : valueAware.cgl;
        return { callGasLimit: '0x' + cgl.toString(16), verificationGasLimit: '0x' + valueAware.vgl.toString(16), preVerificationGas: '0x' + valueAware.pvg.toString(16) };
      };
      return createAaClient({ nodeUrl: 'https://node.example', bundlerUrl: 'https://bundler.example', factory: FACTORY_INPUT, transportFor: (url) => (url === 'https://node.example' ? node : bundler) });
    };
    const details = await maxAaSendDetails(valueAwareWith(), owner.address, RECIPIENT);
    check('maxAaSendDetails: the same amount as maxAaSend, and the reservation = the 1-wei probe\'s whole gas (no margin), its max fee per gas and its displayed worst-case fee (with the margin)',
      details.amount === vMax && details.reserved.gasTotal === RES_GAS && details.reserved.maxFeePerGas === MAXFEE && details.reserved.fee === nonZeroFee,
      `${details.amount} ${details.reserved.gasTotal} ${details.reserved.maxFeePerGas} ${details.reserved.fee}`);
    const unchanged = await prepareAaSend(valueAwareWith(), owner.address, RECIPIENT, details.amount, { fromMax: true, maxReserved: details.reserved });
    check('…handed to Review with nothing changed: the amount is kept, no maxAdjustment, no sentence (a reservation never changes the quote by itself)',
      unchanged.amount === details.amount && !('maxAdjustment' in unchanged) && aaMaxAdjustmentSentence(unchanged, String) === null);
    // THE REPRODUCED CASE OF b7bd8df: a zero-value probe (the old Max) reserved
    // 11,300 gas too little. Its reservation, taken from the zero-probe mutant
    // of aa.ts, handed to the real Review: the amount is lowered exactly as
    // before, and the reason is 'gas', never "the network fee rose".
    const oldDetails = await zeroProbe.maxAaSendDetails(valueAwareWith(), owner.address, RECIPIENT);
    check('…the old zero-value Max reserved 11,300 gas less (the CALL value charge) at the same per-gas fee',
      oldDetails.amount === BAL - zeroFee && oldDetails.reserved.gasTotal === RES_GAS - CALL_VALUE_GAS && oldDetails.reserved.maxFeePerGas === MAXFEE && oldDetails.reserved.fee === zeroFee);
    const gasQuote = await prepareAaSend(valueAwareWith(), owner.address, RECIPIENT, oldDetails.amount, { fromMax: true, maxReserved: oldDetails.reserved });
    const gasSentence = aaMaxAdjustmentSentence(gasQuote, (v) => `${v} wei`);
    check('the old zero-value reservation at Review: lowered to balance − the non-zero fee, reason "gas", the gas sentence, never "the network fee rose"',
      gasQuote.amount === BAL - nonZeroFee && gasQuote.maxAdjustment?.requested === oldDetails.amount && gasQuote.maxAdjustment?.reason === 'gas' &&
        gasSentence === GAS_SENTENCE(`${oldDetails.amount} wei`, `${gasQuote.amount} wei`) && !/network fee rose/.test(gasSentence ?? ''),
      gasSentence);
    // The same lowering WITHOUT a reservation keeps the old sentence (every old pin holds).
    const noReason = await prepareAaSend(valueAwareWith(), owner.address, RECIPIENT, oldDetails.amount, { fromMax: true });
    check('…the same Review without a reservation: the same amount, no reason, the old "fee rose" sentence',
      noReason.amount === gasQuote.amount && !('reason' in noReason.maxAdjustment) &&
        aaMaxAdjustmentSentence(noReason, (v) => `${v} wei`) === FEE_SENTENCE(`${oldDetails.amount} wei`, `${noReason.amount} wei`));
    // The per-gas fee rose (base fee 1 → 2 gwei, so 3 → 5 gwei): reason "fee", the old sentence.
    const feeQuote = await prepareAaSend(valueAwareWith({ baseFeeHex: '0x77359400' }), owner.address, RECIPIENT, details.amount, { fromMax: true, maxReserved: details.reserved });
    check('the per-gas fee rose after Max: lowered to balance − the new fee, reason "fee", the old sentence',
      feeQuote.maxFeePerGas === 5_000_000_000n && feeQuote.amount === BAL - shown(RES_GAS, 5_000_000_000n) && feeQuote.maxAdjustment?.reason === 'fee' &&
        aaMaxAdjustmentSentence(feeQuote, (v) => `${v} wei`) === FEE_SENTENCE(`${details.amount} wei`, `${feeQuote.amount} wei`),
      `${feeQuote.maxFeePerGas} ${feeQuote.amount} ${feeQuote.maxAdjustment?.reason}`);
    // Only the balance fell (by 1,000 wei, still above the Max figure): reason "balance".
    const balQuote = await prepareAaSend(valueAwareWith({ balance: BAL - 1000n }), owner.address, RECIPIENT, details.amount, { fromMax: true, maxReserved: details.reserved });
    check('only the balance fell (1,000 wei): lowered by exactly 1,000 wei, reason "balance", the balance sentence, never "the network fee rose"',
      balQuote.amount === details.amount - 1000n && balQuote.fee === nonZeroFee && balQuote.maxAdjustment?.reason === 'balance' &&
        aaMaxAdjustmentSentence(balQuote, (v) => `${v} wei`) === BALANCE_SENTENCE(`${details.amount} wei`, `${balQuote.amount} wei`));
    // The balance fell below the Max figure (the trim's own 1-wei probe branch): reason "balance".
    const fellQuote = await prepareAaSend(valueAwareWith({ balance: BAL / 2n }), owner.address, RECIPIENT, details.amount, { fromMax: true, maxReserved: details.reserved });
    check('the balance fell below the Max figure (the probe branch): lowered to the new balance − fee, reason "balance"',
      fellQuote.amount === BAL / 2n - nonZeroFee && fellQuote.maxAdjustment?.reason === 'balance' && fellQuote.maxAdjustment?.requested === details.amount);
    // A TYPED amount is never lowered, reservation or not.
    await checkRejects('a typed amount (no fromMax) with a reservation: refused as before, never lowered',
      () => prepareAaSend(valueAwareWith({ balance: BAL - 1000n }), owner.address, RECIPIENT, details.amount, { maxReserved: details.reserved }), 'Fund the smart account address');
    // IN-SUITE MUTANTS (aa.ts): the reason ignored by the sentence, and the
    // reservation ignored by the quote. Both must give the false "the network
    // fee rose" sentence for the reproduced case above.
    const reasonAnchor = "  const reason = quote.maxAdjustment.reason ?? 'fee';";
    const ignoresReason = await importAaMutant([[reasonAnchor, "  const reason = 'fee';"]]);
    check('MUTANT (the reason ignored by aaMaxAdjustmentSentence) is caught: it says "the network fee rose" for the reproduced gas case',
      /because the network fee rose after you tapped Max/.test(ignoresReason.aaMaxAdjustmentSentence(gasQuote, String) ?? '') && !/network fee rose/.test(gasSentence ?? ''));
    const quoteAnchor = '          maxAdjustment: options.maxReserved\n';
    const dropsReserved = await importAaMutant([[quoteAnchor, '          maxAdjustment: false\n']]);
    const dropped = await dropsReserved.prepareAaSend(valueAwareWith(), owner.address, RECIPIENT, oldDetails.amount, { fromMax: true, maxReserved: oldDetails.reserved });
    check('MUTANT (the reservation ignored by prepareAaCalls) is caught: no reason, so the false "the network fee rose" sentence',
      dropped.maxAdjustment?.reason === undefined && /because the network fee rose after you tapped Max/.test(dropsReserved.aaMaxAdjustmentSentence(dropped, String) ?? ''));
  }

  // SendScreen wiring (source checks): a separate last-Max record for the
  // smart-account path, fromMax passed only on the plain native AA quote,
  // the sentence on the confirm.
  const send = partsText(appSource, screenParts(appSource, 'Send'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen keeps a separate lastAaMax record (with the smart-account reservation), cleared on every Max tap',
    /const lastAaMax = useRef<LastAaMaxResult \| null>\(null\);/.test(send) && /lastEvmMax\.current = null;\s*\n\s*lastAaMax\.current = null;/.test(send));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …set only after the smart-account native Max (not the passkey or token path), with what Max reserved',
    /const details = await maxAaSendDetails\(bundle, account\.address, validation\.normalized, \{ lanes: sendScreenLanes\(\) \}\);\s*max = details\.amount;[\s\S]{0,500}lastAaMax\.current = \{[\s\S]{0,200}reserved: details\.reserved,/.test(send));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …and the reservation passed to prepareAaSend only while the form holds that Max figure',
    /prepareAaSend\(bundle, account\.address, validation\.normalized, amount, \{[\s\S]{0,600}amountIsLastMax\(lastAaMax\.current, \{[\s\S]{0,200}\}\) && lastAaMax\.current\?\.reserved\s*\? \{ maxReserved: lastAaMax\.current\.reserved \}/.test(send));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …and passed as fromMax only to prepareAaSend',
    // Slice p29-H: the Send screen's lane option comes first (with its comment).
    /prepareAaSend\(bundle, account\.address, validation\.normalized, amount, \{\s*\/\/ The Send screen's own send[^\n]*\n\s*lanes: sendScreenLanes\(\),\s*fromMax: amountIsLastMax\(lastAaMax\.current,/.test(send));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the confirm shows aaMaxAdjustmentSentence for a lowered smart-account Max', /quote\.kind === 'aa' && quote\.maxAdjustment[\s\S]{0,200}aaMaxAdjustmentSentence\(quote,/.test(send));
})();

console.log('\ncheck-aa: impossible (zero) gas estimates are refused before any confirm or signature');
await (async () => {
  // The answer ZeroDev's Arbitrum Sepolia endpoint gave in bursts on
  // 2026-10-09 (verificationGasLimit 0x0 with a constant callGasLimit
  // 0xcb36), and a real one.
  const REAL = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
  const ZERO = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0x333' };
  const NO_WAIT = { attempts: 3, delayMs: 0 };
  // A bundle whose bundler answers `script` in turn (the last answer
  // repeats); script() can be replaced between the quote and the send.
  const scripted = (initial, options = {}, aaModule = null) => {
    // `hash` (pass p28-emu2): the userOpHash the bundler answers, when a check needs one of its own.
    const state = { answers: initial, next: 0, estimates: 0, sends: 0, nonce: null, sentOp: null, hash: null };
    // The account's EntryPoint nonce can be changed between the check and the
    // send (state.nonce; pass p27-emu2 finding 1); otherwise fakeNode's 0x07.
    const node0 = fakeNode({});
    const node = async (method, params) => {
      if (state.nonce !== null && method === 'eth_call' && same(params[0].to, ENTRYPOINT_V07) && params[0].data.startsWith(sel('getNonce(address,uint192)'))) {
        return state.nonce;
      }
      // The account's EntryPoint deposit when a check sets one (phase 29 item 1 (a)); otherwise the read fails, as before.
      if (state.deposit !== undefined && state.deposit !== null && method === 'eth_call' && same(params[0].to, ENTRYPOINT_V07) && params[0].data.startsWith(sel('balanceOf(address)'))) {
        return '0x' + state.deposit.toString(16).padStart(64, '0');
      }
      return node0(method, params);
    };
    const base = fakeBundler({});
    const bundler = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas') {
        state.estimates += 1;
        const answer = state.answers[Math.min(state.next, state.answers.length - 1)];
        state.next += 1;
        return answer;
      }
      if (method === 'eth_sendUserOperation') {
        state.sends += 1;
        state.sentOp = params[0];
        if (state.hash) return state.hash;
      }
      // A bundler fee floor when a check sets one (pass p26-emu2 finding 1: the floor check runs before the pre-prompt estimate).
      if (method === 'pimlico_getUserOperationGasPrice' && state.floor) return { slow: state.floor, standard: state.floor, fast: state.floor };
      return base(method, params);
    };
    const create = aaModule ? aaModule.createAaClient : createAaClient;
    const bundle = create({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      transportFor: (url) => (url === 'https://node.example' ? node : bundler),
      ...options,
    });
    const answer = (answers) => {
      state.answers = answers;
      state.next = 0;
    };
    return { bundle, state, answer };
  };
  // An owner whose signatures are counted.
  let signatures = 0;
  const countingOwner = { ...owner, sign: (hash) => { signatures += 1; return owner.sign(hash); } };

  check('the retry policy is 4 attempts, 2 s apart, and a bundle uses it by default',
    AA_ESTIMATE_RETRIES.attempts === 4 && AA_ESTIMATE_RETRIES.delayMs === 2_000 &&
      scripted([REAL]).bundle.estimateRetries === AA_ESTIMATE_RETRIES);

  // Quote time: a burst that ends within the retries gives the same quote as a clean answer.
  const clean = scripted([REAL], { estimateRetries: NO_WAIT });
  const cleanQuote = await prepareAaSend(clean.bundle, owner.address, RECIPIENT, AMOUNT);
  const flaky = scripted([ZERO, REAL], { estimateRetries: NO_WAIT });
  const flakyQuote = await prepareAaSend(flaky.bundle, owner.address, RECIPIENT, AMOUNT);
  check('zero once, then real: asked twice and quoted exactly as a clean first answer',
    flaky.state.estimates === 2 && flakyQuote.fee === cleanQuote.fee && flakyQuote.total === cleanQuote.total,
    `estimates=${flaky.state.estimates} fee=${flakyQuote.fee} vs ${cleanQuote.fee}`);

  // Quote time: a burst that outlasts the retries never reaches a confirm.
  const stuck = scripted([ZERO], { estimateRetries: NO_WAIT });
  const stuckError = await prepareAaSend(stuck.bundle, owner.address, RECIPIENT, AMOUNT).then(() => null, (e) => e);
  check('zero on every attempt: the quote is refused with the engine’s ImpossibleGasEstimateError after 3 asks',
    isImpossibleGasEstimateError(stuckError) && stuckError.attempts === 3 && stuck.state.estimates === 3 && stuck.state.sends === 0,
    stuckError?.message);
  check('…naming the zero field', /verificationGasLimit is 0/.test(stuckError?.message ?? ''));
  const described = describeAaError(stuckError, { accountType: 'simple', deployed: false });
  check('describeAaError: the impossible-estimate title',
    described?.title === AA_IMPOSSIBLE_ESTIMATE_TITLE && AA_IMPOSSIBLE_ESTIMATE_TITLE === 'The bundler’s gas estimate was impossible.');
  check('…the plain sentence first, then the technical detail',
    described?.detail?.startsWith(AA_IMPOSSIBLE_ESTIMATE_SENTENCE + '\n\nTechnical detail: The bundler answered an impossible gas estimate') &&
      AA_IMPOSSIBLE_ESTIMATE_SENTENCE ===
        'The bundler answered with an impossible gas estimate (zero gas). This happens in bursts on some networks; wait a few seconds and review again. The operation was not signed or sent.');
  check('…kept on the quote step (retitleQuoteFailure leaves a specific title alone)',
    described !== null && retitleQuoteFailure(described).title === AA_IMPOSSIBLE_ESTIMATE_TITLE);
  check('an ordinary error that merely mentions a zero limit is not mistaken for it',
    describeAaError(new Error('verificationGasLimit is 0'), { accountType: 'simple', deployed: false }) === null &&
      !isImpossibleGasEstimateError(new Error('ImpossibleGasEstimateError')));
  for (const [field, answer] of [
    ['callGasLimit 0', { ...REAL, callGasLimit: '0x0' }],
    ['preVerificationGas 0', { ...REAL, preVerificationGas: '0x0' }],
    ['a missing verificationGasLimit (read as 0)', { callGasLimit: '0x111', preVerificationGas: '0x333' }],
  ]) {
    const b = scripted([answer], { estimateRetries: NO_WAIT });
    const e = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT).then(() => null, (x) => x);
    check(`${field}: refused at the quote`, isImpossibleGasEstimateError(e) && b.state.estimates === 3, e?.message);
  }

  // Send time (sendCalls re-estimates while signing): a zero answer then is
  // refused before the owner signs anything, and nothing is submitted.
  const late = scripted([REAL], { estimateRetries: NO_WAIT });
  const lateQuote = await prepareAaSend(late.bundle, owner.address, RECIPIENT, AMOUNT);
  late.answer([ZERO]);
  signatures = 0;
  const lateError = await sendAa(late.bundle, countingOwner, lateQuote).then(() => null, (e) => e);
  check('zero at send time on every attempt: refused before signing; nothing signed or submitted',
    isImpossibleGasEstimateError(lateError) && signatures === 0 && late.state.sends === 0 && late.state.estimates === 1 + 3,
    `${lateError?.message} signatures=${signatures} sends=${late.state.sends} estimates=${late.state.estimates}`);
  check('…and the screens show the same plain wording',
    describeAaError(lateError, { accountType: 'simple', deployed: false })?.title === AA_IMPOSSIBLE_ESTIMATE_TITLE);
  const recovering = scripted([REAL], { estimateRetries: NO_WAIT });
  const recoveringQuote = await prepareAaSend(recovering.bundle, owner.address, RECIPIENT, AMOUNT);
  recovering.answer([ZERO, REAL]);
  signatures = 0;
  const sent = await sendAa(recovering.bundle, countingOwner, recoveringQuote).then((r) => r, (e) => e);
  check('zero once at send time, then real: asked again, signed once and submitted once',
    sent?.userOpHash === USEROP_HASH && signatures === 1 && recovering.state.sends === 1 && recovering.state.estimates === 1 + 2,
    `${sent?.message ?? ''} signatures=${signatures} sends=${recovering.state.sends}`);

  // Mutation checks: broken copies of aa.ts must fail the checks above.
  const mutant = async (from, to) => importAaMutant([[from, to]]);
  {
    // M-I1: the quote's estimate unchecked (the code before this fix).
    const m = await mutant(
      // The fallback reads aaEstimateRetriesFor since pass p26-emu2 finding 1 (the anchor follows; the mutant is unchanged).
      'estimated = await new BundlerClient(bundle.bundler, ENTRYPOINT_V07).estimateUserOperationGasChecked(\n        op,\n        bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),\n      );',
      'estimated = await new BundlerClient(bundle.bundler, ENTRYPOINT_V07).estimateUserOperationGas(op);',
    );
    const b = scripted([ZERO], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT).then((x) => x, () => null);
    check('M-I1 caught: an unchecked quote estimate lets a zero estimate reach the confirm (the refusal check above would fail)',
      q !== null && b.state.estimates === 1);
  }
  {
    // M-I2: describeAaError without the mapping.
    const m = await mutant('  if (isImpossibleGasEstimateError(error)) {\n', '  if (false) {\n');
    check('M-I2 caught: without the mapping the impossible-estimate title is not shown',
      m.describeAaError(stuckError, { accountType: 'simple', deployed: false })?.title !== AA_IMPOSSIBLE_ESTIMATE_TITLE);
  }
  {
    // M-I3: the bundle's client built without the retry policy falls back
    // to the engine default (2 s waits), so the no-wait policy is not used.
    const m = await mutant('    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,\n    estimateRetries,\n    ...(paymasterTransport', '    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,\n    estimateRetries: { attempts: 1, delayMs: 0 },\n    ...(paymasterTransport');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    b.answer([ZERO, REAL]);
    const r = await m.sendAa(b.bundle, owner, q).then(() => 'sent', (e) => e);
    check('M-I3 caught: a client that ignores the bundle’s retry policy does not ask again at send time (the recovery check above would fail)',
      isImpossibleGasEstimateError(r) && b.state.sends === 0);
  }

  // ---------------------------------------------------------------------
  // Pass p26-emu2 finding 1: on Arbitrum Sepolia ZeroDev answered impossible
  // (zero) limits in bursts; the guard refused every time, but two refusals
  // came at SEND time, after the device prompt. checkAaQuoteBeforeApproval
  // (run by every screen before the prompt) now also asks ONE checked
  // estimate of the quoted operation, and the burst networks get a longer
  // retry policy.
  console.log('\ncheck-aa: the pre-prompt estimate and the per-chain retry policy (pass p26-emu2 finding 1)');
  const preSigs = () => signatures;
  {
    // A burst that starts after the quote: refused BEFORE the prompt, nothing signed or sent.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const atQuote = b.state.estimates;
    b.answer([ZERO]);
    signatures = 0;
    const e = await checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    check('pre-prompt: zero on every attempt → the engine’s ImpossibleGasEstimateError from checkAaQuoteBeforeApproval, after the bundle’s 3 asks; nothing signed or sent',
      isImpossibleGasEstimateError(e) && e.attempts === 3 && b.state.estimates === atQuote + 3 && b.state.sends === 0 && preSigs() === 0,
      `${e?.message} estimates=${b.state.estimates - atQuote}`);
    const d = describeAaError(e, { accountType: q.accountType, deployed: q.deployed });
    check('…shown with AA_IMPOSSIBLE_ESTIMATE_TITLE and "The operation was not signed or sent." (the screens call describeAaError on this refusal)',
      d?.title === AA_IMPOSSIBLE_ESTIMATE_TITLE && d.detail.startsWith(AA_IMPOSSIBLE_ESTIMATE_SENTENCE) && d.detail.includes('The operation was not signed or sent.'));
    // The refusal does not use the quote up: once the burst ends the same quote is sent.
    b.answer([REAL]);
    const pre2 = await checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    const r = await sendAa(b.bundle, owner, q).then((x) => x, (x) => x);
    check('…and does not use the quote up: when the burst ends the check passes and the same quote is sent once',
      pre2 === null && r?.userOpHash === USEROP_HASH && b.state.sends === 1);
  }
  {
    // A clean bundler: exactly ONE more estimate before the prompt, and the quote's figures unchanged.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const before = { estimates: b.state.estimates, fee: q.fee, total: q.total, calls: q.calls };
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    check('pre-prompt: a clean answer → exactly one more eth_estimateUserOperationGas, nothing sent, the quote unchanged',
      b.state.estimates === before.estimates + 1 && b.state.sends === 0 && q.fee === before.fee && q.total === before.total && q.calls === before.calls);
    // Phase 27 item 2 (rollout): the busy line says "the bundler's gas estimate" only for a quote whose check runs one.
    check('phase 27 item 2: aaQuoteHasPrePromptEstimate is true for the quote prepareAaCalls made and false for a copy of it (the passkey wrapper\'s shape)',
      aaQuoteHasPrePromptEstimate(q) === true && aaQuoteHasPrePromptEstimate({ ...q }) === false);
    // A short burst inside the retries passes.
    const b2 = scripted([REAL], { estimateRetries: NO_WAIT });
    const q2 = await prepareAaSend(b2.bundle, owner.address, RECIPIENT, AMOUNT);
    const at2 = b2.state.estimates;
    b2.answer([ZERO, REAL]);
    const pass2 = await checkAaQuoteBeforeApproval(b2.bundle.bundler, q2).then(() => null, (x) => x);
    check('pre-prompt: zero once then real → asked twice and passes (the retry rides out a short burst)', pass2 === null && b2.state.estimates === at2 + 2);
  }
  {
    // The fee-floor check still comes first: a floor above the quote refuses with no estimate asked.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const at = b.state.estimates;
    b.state.floor = { maxFeePerGas: '0x' + (q.maxFeePerGas * 10n).toString(16), maxPriorityFeePerGas: '0x' + (q.maxPriorityFeePerGas * 10n).toString(16) };
    const e = await checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    check('pre-prompt: the fee-floor check runs first — a floor ten times the quote refuses (reason floor) before any estimate is asked',
      e instanceof AaFeeRoseError && e.reason === 'floor' && b.state.estimates === at);
  }
  {
    // A quote not made by prepareAaCalls (a guardian-recovery submission, a hand-built object) is checked exactly as before.
    const b = scripted([ZERO], { estimateRetries: NO_WAIT });
    const plain = { maxFeePerGas: 3n, maxPriorityFeePerGas: 1n };
    const e = await checkAaQuoteBeforeApproval(b.bundle.bundler, plain).then(() => null, (x) => x);
    check('pre-prompt: a quote prepareAaCalls did not make asks no estimate (the behaviour before this fix)', e === null && b.state.estimates === 0);
    check('phase 27 item 2: …and aaQuoteHasPrePromptEstimate says so (false), so a busy line never claims a gas estimate for it', aaQuoteHasPrePromptEstimate(plain) === false);
  }
  {
    // The per-chain retry policy.
    const { aaEstimateRetriesFor, AA_ESTIMATE_RETRIES_BURSTY, AA_BURSTY_ESTIMATE_CHAIN_IDS } = await import('../src/wallet/aa.ts');
    check('per chain: Arbitrum Sepolia (421614) gets 8 asks 3 s apart; every other chain keeps the same AA_ESTIMATE_RETRIES object (4 × 2 s)',
      AA_ESTIMATE_RETRIES_BURSTY.attempts === 8 && AA_ESTIMATE_RETRIES_BURSTY.delayMs === 3_000 &&
        AA_BURSTY_ESTIMATE_CHAIN_IDS.length === 1 && AA_BURSTY_ESTIMATE_CHAIN_IDS[0] === 421_614n &&
        aaEstimateRetriesFor(421_614n) === AA_ESTIMATE_RETRIES_BURSTY &&
        [11_155_111n, 84_532n, 11_155_420n, 560_048n, 1n].every((id) => aaEstimateRetriesFor(id) === AA_ESTIMATE_RETRIES));
    const arb = scripted([REAL], { chainId: 421_614n });
    const sep = scripted([REAL], { chainId: 11_155_111n });
    const own = scripted([REAL], { chainId: 421_614n, estimateRetries: NO_WAIT });
    check('per chain: a bundle built for Arbitrum Sepolia carries the longer policy, one for Sepolia the old one, and an explicit policy still wins',
      arb.bundle.estimateRetries === AA_ESTIMATE_RETRIES_BURSTY && sep.bundle.estimateRetries === AA_ESTIMATE_RETRIES && own.bundle.estimateRetries === NO_WAIT);
    // aa.ts is read with the files it re-exports values from (aa-submit.ts, aa-config.ts and the other modules split out
    // of it), which are part of the module it offers.
    const walletText = (f) => readFileSync(new URL(`../src/wallet/${f}`, import.meta.url), 'utf8');
    const aaParts = valueReexportSpecifiers(walletText('aa.ts')).map((spec) => spec.slice(2));
    const files = ['aa.ts', 'token-gas.ts', 'passkeys.ts', 'recovery.ts', ...aaParts];
    const sources = files.map(walletText);
    const aaFamily = ['aa.ts', ...aaParts];
    const constructorDefaults = (texts) => texts.reduce((n, src, i) => n + (aaFamily.includes(files[i]) ? (src.match(/options\.estimateRetries \?\? aaEstimateRetriesFor\(/g) ?? []).length : 0), 0);
    const noFlatFallback = (texts) => texts.every((src) => !/\?\? AA_ESTIMATE_RETRIES\b|estimateRetries: AA_ESTIMATE_RETRIES\b|,\s*AA_ESTIMATE_RETRIES,\s*\)/.test(src));
    check('per chain (source): the three bundle constructors default to aaEstimateRetriesFor, and no client or estimate falls back to the flat AA_ESTIMATE_RETRIES any more',
      constructorDefaults(sources) === 3 && aaParts.includes('aa-submit.ts') && noFlatFallback(sources), `${constructorDefaults(sources)} constructor defaults`);
    const flatMissed = files.filter((_f, i) => noFlatFallback(sources.map((src, j) => (j === i ? `${src}\nconst retries = bundle.estimateRetries ?? AA_ESTIMATE_RETRIES;\n` : src))));
    check(`…mutant caught: a fallback to the flat AA_ESTIMATE_RETRIES in any of ${files.join(', ')} is refused`,
      aaParts.length > 1 && flatMissed.length === 0, flatMissed.length > 0 ? `not caught in ${flatMissed.join(', ')}` : '');
    const oneDefaultGone = sources.map((src) => src.replace('options.estimateRetries ?? aaEstimateRetriesFor(', 'options.estimateRetries ?? AA_ESTIMATE_RETRIES_BURSTY ?? aaEstimateRetriesFor('));
    check('…mutant caught: a bundle constructor that no longer defaults to aaEstimateRetriesFor is refused', constructorDefaults(oneDefaultGone) !== 3);
    // The screens run the pre-prompt check before the device prompt (Lend and the wallet handle, the pass's two screens).
    // The Handle screen's, by behaviour, wherever its smart-account step is written: the screen run under Node
    // (handle-trace.mjs, the table check-handle-flow.mjs holds to its record). After "Approve and send" on the smart
    // account's confirm, the check is asked once, with the session's bundler and the quote of the confirm (the last
    // one set), and the device prompt comes after it.
    const HANDLE_RUN = 'prepare (smart): one operation, then the wait';
    const handleCheckProblem = async (overlay = null) => {
      const trace = await runHandleScenario(handleScenarios()[HANDLE_RUN], { overlay });
      const bad = trace.find((e) => e[0] === 'error');
      if (bad) return `the scenario did not run: ${JSON.stringify(bad)}`;
      const pressed = trace.findIndex((e) => e[0] === 'press' && e[1] === 'Approve and send');
      const quote = trace.slice(0, pressed).filter((e) => e[0] === 'set' && e[1] === 'aaQuote').at(-1)?.[2];
      const after = trace.slice(pressed);
      const checks = after.filter((e) => e[0] === 'call' && e[1] === 'checkAaQuoteBeforeApproval');
      const checkAt = after.findIndex((e) => e[0] === 'call' && e[1] === 'checkAaQuoteBeforeApproval');
      const promptAt = after.findIndex((e) => e[0] === 'call' && e[1] === 'requireLocalAuth');
      const ok = pressed > 0 && typeof quote === 'string' && checks.length === 1 && JSON.stringify(checks[0][2]) === JSON.stringify(['#bundler', quote]) &&
        checkAt >= 0 && promptAt > checkAt;
      return ok ? '' : `the check ${JSON.stringify(checks)}, at ${checkAt}; the prompt at ${promptAt}; the quote of the confirm ${quote}`;
    };
    const handleProblem = await handleCheckProblem();
    check('the Handle screen calls checkAaQuoteBeforeApproval with the session\'s bundler and the quote from prepareAaCalls, once, before its device prompt (behaviour)', handleProblem === '', handleProblem);
    {
      const anchor = 'await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);';
      const rel = partHolding(appSource, screenParts(appSource, 'Handle'), anchor);
      const text = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
      const found = text.split(anchor).length === 2 ? await handleCheckProblem({ [rel]: text.replace(anchor, () => 'await Promise.resolve();') }) : 'mutant not built';
      check('MUTANT (the Handle smart-account confirm without the bundler\'s check) is caught (behaviour)', found !== '' && !found.startsWith('the scenario did not run') && found !== 'mutant not built', found);
    }
    // The Lend screen's, by behaviour, wherever its smart-account step is written: the screen run under Node
    // (lend-trace.mjs, the table check-lend-flow.mjs holds to its record). After the confirm is pressed, the check is
    // asked once, with the session's bundler and the quote the review was prepared with (the last one set), and the
    // device prompt comes after it.
    const LEND_RUN = 'smart: success, sponsored';
    const lendCheckProblem = async (overlay = null) => {
      const trace = await runLendScenario(lendScenarios()[LEND_RUN], { overlay });
      const bad = trace.find((e) => e[0] === 'error');
      if (bad) return `the scenario did not run: ${JSON.stringify(bad)}`;
      const pressed = trace.findIndex((e) => e[0] === 'press' && String(e[1]).endsWith('from smart account'));
      const quote = trace.slice(0, pressed).filter((e) => e[0] === 'set' && e[1] === 'aaQuote').at(-1)?.[2];
      const after = trace.slice(pressed);
      const checks = after.filter((e) => e[0] === 'call' && e[1] === 'checkAaQuoteBeforeApproval');
      const checkAt = after.findIndex((e) => e[0] === 'call' && e[1] === 'checkAaQuoteBeforeApproval');
      const promptAt = after.findIndex((e) => e[0] === 'call' && e[1] === 'requireLocalAuth');
      const ok = pressed > 0 && typeof quote === 'string' && checks.length === 1 && JSON.stringify(checks[0][2]) === JSON.stringify(['#bundler', quote]) &&
        checkAt >= 0 && promptAt > checkAt;
      return ok ? '' : `the check ${JSON.stringify(checks)}, at ${checkAt}; the prompt at ${promptAt}; the quote of the review ${quote}`;
    };
    const lendProblem = await lendCheckProblem();
    check('the Lend screen calls checkAaQuoteBeforeApproval with the session\'s bundler and the quote of the review, once, before its device prompt (behaviour)', lendProblem === '', lendProblem);
    {
      const anchor = 'await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);';
      const rel = partHolding(appSource, screenParts(appSource, 'Lend'), anchor);
      const text = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
      const found = text.split(anchor).length === 2 ? await lendCheckProblem({ [rel]: text.replace(anchor, () => 'await Promise.resolve();') }) : 'mutant not built';
      check('MUTANT (the Lend smart-account confirm without the bundler\'s check) is caught (behaviour)', found !== '' && !found.startsWith('the scenario did not run') && found !== 'mutant not built', found);
    }
  }
  {
    // M-P1: the pre-prompt estimate not run.
    // Phase 28 item 1: the check now keeps or drops the passing estimate itself (the anchor changed in place; the mutant still removes the run).
    // Phase 29 item 1 (a): the entry carries the signing client too (the anchor follows; the mutant still removes the run).
    const m = await mutant('  const entry = prePromptEstimates.get(quote);\n  if (entry) {\n', '  const entry = undefined;\n  if (entry) {\n');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    b.answer([ZERO]);
    const e = await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    check('M-P1 caught: without the pre-prompt estimate a zero burst passes the check and reaches the prompt', e === null);
  }
  {
    // M-P2: the pre-prompt estimate unchecked.
    const m = await mutant(
      // Pass p27-emu2 finding 1: the stub is named and the answer kept (the anchor follows; the mutant is unchanged).
      '    const estimate = await new BundlerClient(bundle.bundler, ENTRYPOINT_V07).estimateUserOperationGasChecked(\n      stubNow,\n      bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),\n    );',
      '    const estimate = await new BundlerClient(bundle.bundler, ENTRYPOINT_V07).estimateUserOperationGas(\n      stubNow,\n    );',
    );
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    b.answer([ZERO]);
    const e = await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    // Since phase 29 item 1 (a) the pre-prompt comparison may still refuse this zero answer as a larger worst case
    // (its callGasLimit is far above the quote's); what the mutant loses is the impossible-estimate refusal itself.
    check('M-P2 caught: an unchecked pre-prompt estimate lets the zero answer past the impossible-estimate refusal', !isImpossibleGasEstimateError(e), e?.message);
  }
  {
    // M-P3: the per-chain policy ignored.
    const m = await mutant('  return AA_BURSTY_ESTIMATE_CHAIN_IDS.includes(chainId) ? AA_ESTIMATE_RETRIES_BURSTY : AA_ESTIMATE_RETRIES;', '  return AA_ESTIMATE_RETRIES;');
    const b = scripted([REAL], { chainId: 421_614n }, m);
    check('M-P3 caught: without the per-chain rule an Arbitrum Sepolia bundle keeps the short policy', b.bundle.estimateRetries.attempts === 4);
  }
  {
    // M-P4: the estimate moved before the fee-floor check.
    const m = await mutant(
      "  if (submittedQuotes.has(quote)) throw new AaFeeRoseError(AA_QUOTE_ALREADY_USED, 'used');\n  const lane = quoteLanes.get(quote);\n  if (lane) await assertAaLaneFree(lane);\n  await assertQuoteFeesMeetBundlerFloor(bundler, {",
      "  if (submittedQuotes.has(quote)) throw new AaFeeRoseError(AA_QUOTE_ALREADY_USED, 'used');\n  const lane = quoteLanes.get(quote);\n  if (lane) await assertAaLaneFree(lane);\n  { const early = prePromptEstimates.get(quote); if (early) await early.check(); }\n  await assertQuoteFeesMeetBundlerFloor(bundler, {",
    );
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const at = b.state.estimates;
    b.state.floor = { maxFeePerGas: '0x' + (q.maxFeePerGas * 10n).toString(16), maxPriorityFeePerGas: '0x' + (q.maxPriorityFeePerGas * 10n).toString(16) };
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    check('M-P4 caught: an estimate before the floor check asks the bundler although the floor refuses (the order check above would fail)', b.state.estimates > at);
  }

  // ---------------------------------------------------------------------
  // Pass p27-emu2 finding 1 (what was left of F-97): the pre-prompt estimate
  // passed, the device prompt was answered, and then the send-time estimate
  // inside sendCalls answered zeros on all 8 attempts. sendAa now hands the
  // engine the estimate the pre-prompt check passed (aaPreCheckedEstimateFor
  // → sendCalls' preCheckedEstimate); the engine asks once at send time and
  // uses it only when that answer is impossible, for the very same stub
  // operation, within 90 s.
  console.log('\ncheck-aa: the pre-checked estimate stands in for an impossible send-time estimate (pass p27-emu2 finding 1)');
  const BIG = { callGasLimit: '0x111111', verificationGasLimit: '0x222222', preVerificationGas: '0x333333' };
  {
    // Good once at the pre-prompt check, zeros forever after.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    check('pass p27-emu2: no pre-checked estimate before the pre-prompt check runs', aaPreCheckedEstimateFor(q) === undefined);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    const kept = aaPreCheckedEstimateFor(q);
    check('pass p27-emu2: …one after it passes, for the stub operation it asked about, with the bundle\'s chain and EntryPoint v0.7',
      kept !== undefined && kept.estimate.verificationGasLimit === 0x222n && kept.chainId === b.bundle.chainId && kept.entryPoint === ENTRYPOINT_V07 &&
        kept.op.nonce === 7n && Math.abs(Date.now() - kept.checkedAtMs) < 60_000);
    const at = b.state.estimates;
    b.answer([ZERO]);
    signatures = 0;
    const r = await sendAa(b.bundle, countingOwner, q).then((x) => x, (x) => x);
    check('pass p27-emu2: good at the pre-prompt check, zeros forever after → sent once, signed once, the bundler asked ONCE at send time (no retries)',
      r?.userOpHash === USEROP_HASH && signatures === 1 && b.state.sends === 1 && b.state.estimates === at + 1,
      `${r?.message ?? ''} signatures=${signatures} sends=${b.state.sends} estimates=${b.state.estimates - at}`);
    const op = b.state.sentOp;
    check('…with the limits of the pre-prompt estimate (equal to the quote\'s) and exactly the quoted fees',
      op !== null && BigInt(op.callGasLimit) === q.callGasLimit && BigInt(op.verificationGasLimit) === q.verificationGasLimit &&
        BigInt(op.preVerificationGas) === q.preVerificationGas && BigInt(op.maxFeePerGas) === q.maxFeePerGas &&
        BigInt(op.maxPriorityFeePerGas) === q.maxPriorityFeePerGas,
      JSON.stringify(op));
    check('…and never above the displayed fee (the signed worst case ≤ quote.fee)',
      op !== null && (BigInt(op.callGasLimit) + BigInt(op.verificationGasLimit) + BigInt(op.preVerificationGas)) * BigInt(op.maxFeePerGas) <= q.fee);
  }
  {
    // A pre-prompt estimate ABOVE the quote. Until phase 29 item 1 (a) it passed
    // the pre-prompt check and only signedFeeGuard refused it, after the
    // prompt; now the check compares the worst case the client would sign
    // for it with the displayed fee and refuses before the prompt.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    b.answer([BIG]);
    signatures = 0;
    let deviceCheckReached = false;
    const e = await (async () => {
      await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
      deviceCheckReached = true;
      await sendAa(b.bundle, countingOwner, q);
    })().then(() => null, (x) => x);
    check('phase 29 item 1 (a): a larger pre-prompt estimate is refused BEFORE the prompt (reason gas, the same words as signedFeeGuard); the device check is never reached, nothing signed or sent, no estimate kept',
      e instanceof AaFeeRoseError && e.reason === 'gas' &&
        e.message === `The gas estimate grew: the bundler's fresh gas estimate makes the worst-case fee ${(0x111111n + 0x222222n + 0x333333n) * q.maxFeePerGas} wei, above the ${q.fee} wei you reviewed. Nothing was signed or sent. Review the operation again: the new quote shows the higher fee, and the wallet never signs more than the worst-case fee you approved.` &&
        !deviceCheckReached && signatures === 0 && b.state.sends === 0 && aaPreCheckedEstimateFor(q) === undefined &&
        describeAaError(e, { accountType: 'simple', deployed: false })?.title === AA_GAS_GREW_TITLE,
      e?.message);
    // The comparison removed (a mutant of aa.ts): the larger estimate passes
    // the check and is kept; signedFeeGuard still refuses it after the prompt
    // (the stand-in can never sign more than was shown), which is the late
    // refusal the comparison exists to bring forward.
    const m = await mutant(
      '    if (passed && entry.signingClient && !quote.sponsored && !quote.tokenGas) {',
      '    if (false && passed && entry.signingClient && !quote.sponsored && !quote.tokenGas) {',
    );
    const mb = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const mq = await m.prepareAaSend(mb.bundle, owner.address, RECIPIENT, AMOUNT);
    mb.answer([BIG]);
    const pre = await m.checkAaQuoteBeforeApproval(mb.bundle.bundler, mq).then(() => null, (x) => x);
    mb.answer([ZERO]);
    signatures = 0;
    const late = await m.sendAa(mb.bundle, countingOwner, mq).then(() => null, (x) => x);
    check('MUTANT (the pre-prompt comparison removed) is caught: the larger estimate passes the check (the refusal above would fail) and is refused only by signedFeeGuard after the prompt; nothing signed or sent',
      pre === null && late?.name === 'AaFeeRoseError' && late.reason === 'gas' && signatures === 0 && mb.state.sends === 0, late?.message);
  }
  {
    // Phase 29 item 1 (a): growth inside the margin, before and after the prompt.
    const GROWN = (gas) => ({ callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x' + (0x333n + gas).toString(16) });
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    b.answer([GROWN(17n)]);
    const pre = await checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    signatures = 0;
    await sendAa(b.bundle, countingOwner, q);
    const op = b.state.sentOp;
    check('phase 29 item 1 (a): a fresh estimate grown by exactly the margin passes the pre-prompt check and is signed once, with the fresh estimate\'s own limits (no margin in any limit)',
      pre === null && signatures === 1 && b.state.sends === 1 && q.gasMargin.margin === 17n &&
        BigInt(op.callGasLimit) === 0x111n && BigInt(op.verificationGasLimit) === 0x222n && BigInt(op.preVerificationGas) === 0x333n + 17n &&
        (BigInt(op.callGasLimit) + BigInt(op.verificationGasLimit) + BigInt(op.preVerificationGas)) * BigInt(op.maxFeePerGas) === q.fee,
      pre?.message);
    const b2 = scripted([REAL], { estimateRetries: NO_WAIT });
    const q2 = await prepareAaSend(b2.bundle, owner.address, RECIPIENT, AMOUNT);
    b2.answer([GROWN(18n)]);
    signatures = 0;
    const e2 = await checkAaQuoteBeforeApproval(b2.bundle.bundler, q2).then(() => null, (x) => x);
    check('…one gas above the margin is refused before the prompt (reason gas), nothing signed or sent',
      e2 instanceof AaFeeRoseError && e2.reason === 'gas' && signatures === 0 && b2.state.sends === 0, e2?.message);

    // Mutants of the margin itself, each through the send-time guard (no pre-prompt check), growth of exactly the margin.
    const grownSend = async (mod) => {
      const mb = scripted([REAL], { estimateRetries: NO_WAIT }, mod);
      const mq = await mod.prepareAaSend(mb.bundle, owner.address, RECIPIENT, AMOUNT);
      mb.answer([GROWN(17n)]);
      const r = await mod.sendAa(mb.bundle, owner, mq).then(() => null, (x) => x);
      return { r, mb, mq };
    };
    const real = await grownSend({ prepareAaSend, sendAa, createAaClient });
    check('the same growth through sendAa alone (no pre-prompt check): signed and sent', real.r === null && real.mb.state.sends === 1);
    const noMargin = await grownSend(await mutant('export const AA_GAS_ESTIMATE_MARGIN_PERCENT = 1n;', 'export const AA_GAS_ESTIMATE_MARGIN_PERCENT = 0n;'));
    check('MUTANT (the margin removed) is caught: growth of 17 gas is refused after the prompt (reason gas)',
      noMargin.r?.name === 'AaFeeRoseError' && noMargin.r.reason === 'gas' && noMargin.mb.state.sends === 0);
    const bareGuard = await grownSend(await mutant(
      // Slice p29-H: the guard is built once before the call (the anchor follows; the mutant is unchanged).
      '    const feeGuard = signedFeeGuard(fees, quote.sponsored ? 0n : quote.fee);',
      '    const feeGuard = signedFeeGuard(fees, quote.sponsored ? 0n : quote.gasMargin.estimateGasTotal * quote.maxFeePerGas);',
    ));
    check('MUTANT (signedFeeGuard compared with the bare estimate) is caught: growth inside the margin is refused (reason gas)',
      bareGuard.r?.name === 'AaFeeRoseError' && bareGuard.r.reason === 'gas' && bareGuard.mb.state.sends === 0);
    // The margin applied to a limit (as padding on the signing client): the
    // displayed fee would then be signed in full and the margin charged as
    // unused preVerificationGas. The limits check catches it.
    const padded = await grownSend(await mutant(
      '    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,\n    estimateRetries,\n    ...(paymasterTransport',
      '    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,\n    gasPaddingPct: { preVerification: 101 },\n    estimateRetries,\n    ...(paymasterTransport',
    ));
    const pop = padded.mb.state.sentOp;
    check('MUTANT (the margin applied to a limit) is caught: the signed preVerificationGas is not the fresh estimate\'s (the limits check above would fail)',
      pop === null || BigInt(pop.preVerificationGas) !== 0x333n + 17n);

    // A deposit between the bare prefund and the margined one (1,638 and
    // 1,655 gas at the quoted max fee): the quote decides the top-up headroom
    // on the margined prefund, so it carries the 40,000 gas, and a fresh
    // estimate inside the margin, which crosses the deposit, is still signed.
    const between = async (mod) => {
      const mb = scripted([REAL], { estimateRetries: NO_WAIT }, mod);
      mb.state.deposit = 1_640n * 3_000_000_000n;
      const mq = await mod.prepareAaSend(mb.bundle, owner.address, RECIPIENT, AMOUNT);
      mb.answer([GROWN(17n)]);
      const pre = await mod.checkAaQuoteBeforeApproval(mb.bundle.bundler, mq).then(() => null, (x) => x);
      const r = pre ?? (await mod.sendAa(mb.bundle, owner, mq).then(() => null, (x) => x));
      return { pre, r, mb, mq };
    };
    const dep = await between({ prepareAaSend, sendAa, checkAaQuoteBeforeApproval, createAaClient });
    const dop = dep.mb.state.sentOp;
    check('phase 29 item 1 (a): a deposit between the bare and the margined prefund → the quote carries the top-up headroom (decided on the margined prefund), and a fresh estimate inside the margin passes the pre-prompt check and is signed with the headroom, at or below the displayed fee',
      dep.mq.maxFeePerGas === 3_000_000_000n && dep.mq.depositTopUpHeadroom === 40_000n && dep.mq.verificationGasLimit === 0x222n + 40_000n &&
        dep.mq.gasMargin.estimateGasTotal === 1_638n + 40_000n && dep.pre === null && dep.r === null && dep.mb.state.sends === 1 &&
        BigInt(dop.verificationGasLimit) === 0x222n + 40_000n &&
        (BigInt(dop.callGasLimit) + BigInt(dop.verificationGasLimit) + BigInt(dop.preVerificationGas)) * BigInt(dop.maxFeePerGas) <= dep.mq.fee,
      `${dep.pre?.message ?? ''} ${dep.r?.message ?? ''}`);
    const bareDecision = await between(await mutant(
      'args.deposit < marginedPrefund',
      'args.deposit < operationGasTotal(padded) * padded.maxFeePerGas',
    ));
    check('MUTANT (the headroom decided on the bare prefund) is caught: the quote leaves the headroom out, and the fresh estimate that crosses the deposit is refused (reason gas) with nothing sent',
      bareDecision.mq.depositTopUpHeadroom === 0n && bareDecision.r?.name === 'AaFeeRoseError' && bareDecision.r.reason === 'gas' && bareDecision.mb.state.sends === 0);

    // Each fee path carries the margin: prepareAaCalls and Max (the passkey,
    // recovery and cold paths are pinned in their own suites).
    const noQuoteMargin = await mutant(
      '      marginPercent: aaGasEstimateMarginPercentFor(bundle.chainId),',
      '      marginPercent: 0n,',
    );
    const nb = scripted([REAL], { estimateRetries: NO_WAIT }, noQuoteMargin);
    const nq = await noQuoteMargin.prepareAaSend(nb.bundle, owner.address, RECIPIENT, AMOUNT);
    check('MUTANT (prepareAaCalls without the margin) is caught: its fee is the bare (1,638 gas) worst case, not the pinned (1,638 + 17) one',
      nq.fee === 1_638n * nq.maxFeePerGas && nq.fee !== (1_638n + 17n) * nq.maxFeePerGas);
    const maxBundle = () => scripted([REAL], { estimateRetries: NO_WAIT }).bundle;
    const md = await maxAaSendDetails(maxBundle(), owner.address, RECIPIENT);
    check('Max reserves the probe quote\'s own displayed fee, margin included: amount = balance − (1,638 + 17) gas × max fee',
      md.reserved.fee === (1_638n + 17n) * 3_000_000_000n && md.amount === 10n ** 18n - md.reserved.fee && md.reserved.gasTotal === 1_638n);
    const noMaxMargin = await mutant('  const worstCase = probe.fee;', '  const worstCase = gasTotal * probe.maxFeePerGas;');
    const mmd = await noMaxMargin.maxAaSendDetails(scripted([REAL], { estimateRetries: NO_WAIT }, noMaxMargin).bundle, owner.address, RECIPIENT);
    check('MUTANT (Max recomputing the fee without the margin) is caught: it reserves 17 gas × max fee less (the Max check above would fail)',
      md.reserved.fee - mmd.reserved.fee === 17n * 3_000_000_000n && mmd.amount !== md.amount);
  }
  {
    // The helpers themselves (phase 29 item 1 (a)).
    check('withAaGasEstimateMargin: the margin is rounded UP to whole gas (1,638 → 17; 100 → 1; 101 → 2; 0 → 0), exact at 0 % (no margin)',
      withAaGasEstimateMargin(1_638n, 1n).margin === 17n && withAaGasEstimateMargin(1_638n, 1n).total === 1_655n &&
        withAaGasEstimateMargin(100n, 1n).margin === 1n && withAaGasEstimateMargin(101n, 1n).margin === 2n && withAaGasEstimateMargin(0n, 1n).margin === 0n &&
        withAaGasEstimateMargin(427_020n, 1n).margin === 4_271n && withAaGasEstimateMargin(1_638n, 0n).margin === 0n);
    check('withAaGasEstimateMargin refuses a negative total or percentage',
      [() => withAaGasEstimateMargin(-1n, 1n), () => withAaGasEstimateMargin(1n, -1n)].every((f) => { try { f(); return false; } catch { return true; } }));
    check('aaGasEstimateMarginPercentFor: every chain returns AA_GAS_ESTIMATE_MARGIN_PERCENT for now (1 %)',
      [1n, 11_155_111n, 84_532n, 421_614n, 11_155_420n, 42_161n, 8_453n].every((c) => aaGasEstimateMarginPercentFor(c) === AA_GAS_ESTIMATE_MARGIN_PERCENT));
    // Pass p28-emu5's refused supply: 427,020 gas, growth of 3 gas (0.0007 %), inside a 1 % margin of 4,271 gas.
    const stubOp = { sender: SENDER, nonce: 0n, callData: new Uint8Array(0), callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n, maxFeePerGas: 50_743_460_000n, maxPriorityFeePerGas: 1n, signature: new Uint8Array(0) };
    const est = { callGasLimit: 200_000n, verificationGasLimit: 150_000n, preVerificationGas: 77_020n };
    const quoted = aaQuoteGasFromEstimate({ op: stubOp, estimate: est, deposit: null, depositTopUpVerificationGas: 40_000n, marginPercent: 1n });
    check('aaQuoteGasFromEstimate: the p28-emu5 shape (427,020 gas) → limits unchanged, margin 4,271 gas, worst case (427,020 + 4,271) × max fee; a 3-gas growth now fits',
      quoted.limits.preVerificationGas === 77_020n && quoted.headroom === 0n && quoted.gasMargin.estimateGasTotal === 427_020n && quoted.gasMargin.margin === 4_271n &&
        quoted.worstCase === 431_291n * 50_743_460_000n && (427_020n + 3n) * 50_743_460_000n <= quoted.worstCase);
    const prefundAt = (gas) => gas * stubOp.maxFeePerGas;
    const withDeposit = (deposit) => aaQuoteGasFromEstimate({ op: stubOp, estimate: est, deposit, depositTopUpVerificationGas: 40_000n, marginPercent: 1n });
    check('aaQuoteGasFromEstimate: the headroom is added for a deposit below the MARGINED prefund (even one at or above the bare prefund) and not at or above it; never with a paymaster or no headroom configured',
      withDeposit(prefundAt(431_291n) - 1n).headroom === 40_000n && withDeposit(prefundAt(427_020n)).headroom === 40_000n &&
        withDeposit(prefundAt(431_291n)).headroom === 0n && withDeposit(0n).limits.verificationGasLimit === 190_000n &&
        withDeposit(0n).gasMargin.estimateGasTotal === 467_020n && withDeposit(0n).gasMargin.margin === 4_671n &&
        aaQuoteGasFromEstimate({ op: { ...stubOp, paymaster: '0x' + '11'.repeat(20) }, estimate: est, deposit: 0n, depositTopUpVerificationGas: 40_000n, marginPercent: 1n }).headroom === 0n &&
        aaQuoteGasFromEstimate({ op: stubOp, estimate: est, deposit: 0n, depositTopUpVerificationGas: 0n, marginPercent: 1n }).headroom === 0n);
    check('aaQuoteGasFromEstimate pads as the signing client would (engine signedGasLimits) before the margin',
      aaQuoteGasFromEstimate({ op: stubOp, estimate: est, gasPaddingPct: { verification: 110, preVerification: 115 }, deposit: null, depositTopUpVerificationGas: 40_000n, marginPercent: 1n }).gasMargin.estimateGasTotal ===
        200_000n + 165_000n + 88_573n);
    // The confirm's sentence: the estimate, the margin from the quote (and so from the constant), and the product.
    const sq = { callGasLimit: 0x111n, verificationGasLimit: 0x222n, preVerificationGas: 0x333n, gasMargin: { estimateGasTotal: 1_638n, margin: 17n, percent: AA_GAS_ESTIMATE_MARGIN_PERCENT } };
    check('the worst-case sentence states the max fee × the margined gas, the estimate, the margin and its percentage, that nothing above is signed, and that the margin is never charged (English exact)',
      aaWorstCaseSentence(sq, '3') === 'Worst case at 3 gwei max fee × 1655 gas: the gas limits from the bundler’s estimate (1638 gas) plus a 1% margin (17 gas) in case the estimate moves slightly before signing. Nothing above this amount is ever signed. The margin is not part of the signed operation, so it is never charged.',
      aaWorstCaseSentence(sq, '3'));
    check('…the percentage comes from the quote (from the constant), never a literal: another percentage is stated as given',
      /plus a 7% margin \(70 gas\)/.test(aaWorstCaseSentence({ ...sq, gasMargin: { estimateGasTotal: 1_000n, margin: 70n, percent: 7n } }, '3')) &&
        /× 1070 gas/.test(aaWorstCaseSentence({ ...sq, gasMargin: { estimateGasTotal: 1_000n, margin: 70n, percent: 7n } }, '3')));
    const coldSrc = readFileSync(new URL('../src/screens/ColdSignViews.tsx', import.meta.url), 'utf8');
    // The Send half by structure over the screen's parts: the worst case is stated through aaWorstCaseSentence with
    // the quote and its max fee in gwei, exactly; no part builds it from the old string-table entry.
    const sendWorstCaseOk = (q) => {
      const parts = screenParts(q, 'Send');
      return callSites(q, parts, 'aaWorstCaseSentence').some((c) => c.args.join(', ') === 'quote, exact(quote.maxFeePerGas, 9)') &&
        !callSites(q, parts, 't').some((c) => c.args[0] === "'send.aa.worstCase'");
    };
    check('the Send confirm and the off-line signing confirm state the figure through aaWorstCaseSentence (no hand-built product left)',
      sendWorstCaseOk(appSource) && coldSrc.includes('aaWorstCaseSentence(quote, formatUnits(quote.maxFeePerGas, 9, 9))') &&
        !coldSrc.includes('(bundler eth_estimateUserOperationGas)'));
    check('…mutant caught: the Send confirm stating the worst case at a rounded fee',
      ...mutantCaught(appSource, [{ node: (q) => callSites(q, screenParts(q, 'Send'), 'aaWorstCaseSentence').filter((c) => c.args.join(', ') === 'quote, exact(quote.maxFeePerGas, 9)').map((c) => c.node.arguments[1]),
        to: 'formatUnits(quote.maxFeePerGas, 9, 2)', what: "Send's aaWorstCaseSentence call with the exact max fee" }], (t) => !sendWorstCaseOk(t)));
  }
  {
    // The account's nonce changed after the check: another operation, no stand-in, the old refusal.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    const at = b.state.estimates;
    b.state.nonce = '0x08';
    b.answer([ZERO]);
    signatures = 0;
    const e = await sendAa(b.bundle, countingOwner, q).then(() => null, (x) => x);
    check('pass p27-emu2: a changed nonce → no stand-in; the bundle\'s 3 asks and the engine\'s ImpossibleGasEstimateError, nothing signed or sent',
      isImpossibleGasEstimateError(e) && e.attempts === 3 && b.state.estimates === at + 3 && signatures === 0 && b.state.sends === 0, e?.message);
  }
  {
    // The quote's calls changed after the check (another callData): no stand-in.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    q.calls = [{ ...q.calls[0], value: q.calls[0].value + 1n }];
    b.answer([ZERO]);
    signatures = 0;
    const e = await sendAa(b.bundle, countingOwner, q).then(() => null, (x) => x);
    check('pass p27-emu2: changed callData → no stand-in; the old refusal, nothing signed or sent',
      isImpossibleGasEstimateError(e) && e.attempts === 3 && signatures === 0 && b.state.sends === 0, e?.message);
  }
  {
    // A stale pre-checked estimate (91 s later): no stand-in.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.answer([ZERO]);
    signatures = 0;
    const realNow = Date.now;
    const shifted = realNow() + 91_000;
    Date.now = () => shifted;
    let e;
    try {
      e = await sendAa(b.bundle, countingOwner, q).then(() => null, (x) => x);
    } finally {
      Date.now = realNow;
    }
    check('pass p27-emu2: a pre-checked estimate 91 s old → no stand-in; the old refusal, nothing signed or sent',
      isImpossibleGasEstimateError(e) && e.attempts === 3 && signatures === 0 && b.state.sends === 0, e?.message);
  }
  {
    // A failing check leaves no estimate behind; sponsored, USDC-fee and passkey quotes never get one.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    const had = aaPreCheckedEstimateFor(q) !== undefined;
    b.answer([ZERO]);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    check('pass p27-emu2: a later pre-prompt check that fails leaves no pre-checked estimate behind', had && aaPreCheckedEstimateFor(q) === undefined);
    b.answer([REAL]);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    const kinds = [];
    for (const [key, value] of [['sponsored', true], ['tokenGas', { source: 'circle' }]]) {
      const before = q[key];
      q[key] = value;
      kinds.push(aaPreCheckedEstimateFor(q) === undefined);
      if (before === undefined) delete q[key];
      else q[key] = before;
    }
    check('pass p27-emu2: never for a sponsored or USDC-fee quote (a paymaster changes the operation the bundler estimates)',
      kinds.every(Boolean) && aaPreCheckedEstimateFor(q) !== undefined);
    // Phase 28 item 1: a passkey quote may have one now (its pre-prompt estimate is of the passkey spec's own stub operation,
    // with no paymaster; sendPasskeyCalls passes it). The flag alone no longer withholds it.
    q.passkey = true;
    check('phase 28 item 1: a passkey quote whose pre-prompt check passed keeps its estimate (no paymaster takes part)', aaPreCheckedEstimateFor(q) !== undefined);
    delete q.passkey;
  }
  {
    // Without the pre-prompt check sendAa passes nothing: the behaviour before this fix (pinned above at "zero at send time on every attempt").
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const at = b.state.estimates;
    b.answer([ZERO]);
    const e = await sendAa(b.bundle, owner, q).then(() => null, (x) => x);
    check('pass p27-emu2: no pre-prompt check → no stand-in; the bundle\'s 3 asks and the old refusal', isImpossibleGasEstimateError(e) && b.state.estimates === at + 3 && b.state.sends === 0);
  }
  // ---------------------------------------------------------------------
  // Pass p28-emu2: nothing showed whether the stand-in was ever used on a
  // real send. The engine now reports which estimate the signed limits came
  // from (sendCalls' gasEstimateSource); sendAa returns it, puts it on the
  // operation-sent event (so the pending record keeps it) and, through
  // submitWithPendingRecord, remembers the accepted hash for the result
  // screens (aaGasStandInUsed). The sentence is shown ONLY for the stand-in.
  console.log('\ncheck-aa: which estimate the signed gas limits came from, and the sentence after the send (pass p28-emu2)');
  const hashP28 = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(32);
  const sendCollecting = async (sendFn) => {
    const events = [];
    const off = addAaOperationSentListener((e) => void events.push(e));
    try {
      const r = await sendFn().then((x) => x, (x) => x);
      return { r, events };
    } finally {
      off();
    }
  };
  {
    // A usable send-time answer after the pre-prompt check: the fresh estimate, no sentence.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.state.hash = hashP28(0xc1);
    const { r, events } = await sendCollecting(() => sendAa(b.bundle, owner, q));
    check('pass p28-emu2: a usable send-time answer → sendAa reports "send-time", the hash is not remembered, the event has no gasEstimate key',
      r?.userOpHash === hashP28(0xc1) && r.gasEstimateSource === 'send-time' && !aaGasStandInUsed(r.userOpHash) &&
        events.length === 1 && !('gasEstimate' in events[0]), r?.message);
  }
  {
    // No pre-prompt check: no stand-in is possible, the fresh estimate.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    b.state.hash = hashP28(0xc2);
    const { r, events } = await sendCollecting(() => sendAa(b.bundle, owner, q));
    check('pass p28-emu2: no pre-prompt check → "send-time", nothing remembered, no gasEstimate on the event',
      r?.gasEstimateSource === 'send-time' && !aaGasStandInUsed(hashP28(0xc2)) && events.length === 1 && !('gasEstimate' in events[0]), r?.message);
  }
  {
    // The stand-in: good at the pre-prompt check, zeros at send time.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.answer([ZERO]);
    b.state.hash = hashP28(0xc3);
    const { r, events } = await sendCollecting(() => sendAa(b.bundle, owner, q));
    check('pass p28-emu2: the stand-in used → sendAa reports "pre-checked", the hash is remembered (any letter case), the event carries gasEstimate "pre-checked"',
      r?.userOpHash === hashP28(0xc3) && r.gasEstimateSource === 'pre-checked' && aaGasStandInUsed(hashP28(0xc3)) &&
        aaGasStandInUsed(hashP28(0xc3).replace(/c/g, 'C')) && events.length === 1 && events[0].gasEstimate === 'pre-checked', r?.message);
    const store = memoryStore();
    await pendingUserOpRecorder(store)(events[0]);
    const reg = await loadPendingRegistry(store);
    check('…and the pending registry keeps it with the record (Activity\'s pending card reads it there)',
      reg.records.length === 1 && reg.records[0].gasEstimate === 'pre-checked' && reg.records[0].userOpHash === hashP28(0xc3));
  }
  check('pass p28-emu2: aaGasEstimateField gives the event key only for "pre-checked"',
    JSON.stringify(aaGasEstimateField('pre-checked')) === '{"gasEstimate":"pre-checked"}' &&
      JSON.stringify(aaGasEstimateField('send-time')) === '{}' && JSON.stringify(aaGasEstimateField(undefined)) === '{}');
  check('pass p28-emu2: nothing is remembered for an unknown, empty or missing hash',
    !aaGasStandInUsed(null) && !aaGasStandInUsed(undefined) && !aaGasStandInUsed('') && !aaGasStandInUsed(hashP28(0xc9)));
  check('pass p28-emu2: the sentence, exactly (wallet/aa.ts aaGasStandInSentence, English)',
    aaGasStandInSentence() === 'The bundler’s gas estimate at send time was unusable, so the estimate checked before you approved was used for this operation’s gas limits. Nothing else changed.');
  {
    // submitWithPendingRecord directly: only an accepted result with gasEstimateSource 'pre-checked' is remembered;
    // a refused one, a 'send-time' one and one without the field (the cold-signing submit) never are; at most 64.
    const base = { chain: 'eip155:11155111', sender: owner.address, owner: owner.address, bundler: async () => null, kind: 'other', resend: null };
    await submitWithPendingRecord(base, await laneDecision(), async () => ({ userOpHash: hashP28(0xd1), gasEstimateSource: 'send-time' }));
    await submitWithPendingRecord(base, await laneDecision(), async () => ({ userOpHash: hashP28(0xd2) }));
    await submitWithPendingRecord(base, await laneDecision(), async () => { throw new Error('refused'); }).catch(() => null);
    check('pass p28-emu2: submitWithPendingRecord remembers neither a "send-time" result nor one without the field',
      !aaGasStandInUsed(hashP28(0xd1)) && !aaGasStandInUsed(hashP28(0xd2)));
    const many = Array.from({ length: 70 }, (_, i) => '0x' + (0xe000 + i).toString(16).padStart(64, '0'));
    for (const h of many) await submitWithPendingRecord(base, await laneDecision(), async () => ({ userOpHash: h, gasEstimateSource: 'pre-checked' }));
    check('pass p28-emu2: …remembers each "pre-checked" result, the last 64 only (memory bound)',
      many.slice(6).every((h) => aaGasStandInUsed(h)) && many.slice(0, 6).every((h) => !aaGasStandInUsed(h)));
  }
  {
    // M-S1: every accepted operation remembered (the 'pre-checked' condition dropped) — the sentence would show after
    // an ordinary send.
    const m = await mutant("  if ((result as { gasEstimateSource?: unknown } | null)?.gasEstimateSource === 'pre-checked' && typeof returned === 'string') {",
      "  if (typeof returned === 'string') {");
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.state.hash = hashP28(0xc4);
    const r = await m.sendAa(b.bundle, owner, q).then((x) => x, (x) => x);
    check('M-S1 caught: remembering every accepted operation would show the sentence after an ordinary send (the "send-time" check above would fail)',
      r?.gasEstimateSource === 'send-time' && m.aaGasStandInUsed(hashP28(0xc4)));
  }
  {
    // M-S2: sendAa no longer puts the field on the event — the pending card would never say so.
    const m = await mutant('      ...aaGasEstimateField(gasEstimateSource),\n    });\n    return { userOpHash, gasEstimateSource };',
      '    });\n    return { userOpHash, gasEstimateSource };');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.answer([ZERO]);
    const events = [];
    const off = m.addAaOperationSentListener((e) => void events.push(e));
    const r = await m.sendAa(b.bundle, owner, q).then((x) => x, (x) => x);
    off();
    check('M-S2 caught: without the field the event of a stand-in send carries no gasEstimate (the check above would fail)',
      r?.gasEstimateSource === 'pre-checked' && events.length === 1 && !('gasEstimate' in events[0]));
  }
  // Source: every app caller of sendCalls takes the source and announces it; every result screen draws the note; the
  // note and the pending card show the sentence only for the stand-in.
  {
    const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    const TAKES_SOURCE = "const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;";
    const callers = {
      // The submission's answer is read by its kind (aa.ts AaSubmission): the source comes from the engine's result.
      'wallet/aa.ts': ['const submitted = await submitWithPendingRecord(', TAKES_SOURCE, '...aaGasEstimateField(gasEstimateSource),', 'return { userOpHash, gasEstimateSource };'],
      'wallet/sessions.ts': ['const submitted = await submitWithPendingRecord(', TAKES_SOURCE, '...aaGasEstimateField(gasEstimateSource),', 'return { userOpHash, client, gasEstimateSource };'],
      'wallet/recovery.ts': ['const submitted = await submitWithPendingRecord(', TAKES_SOURCE, '...aaGasEstimateField(gasEstimateSource),', 'return { userOpHash, client, gasEstimateSource };'],
      'wallet/passkeys.ts': ['const submitted = listAs ? await submitWithPendingRecord(listAs, laneDecision, submit, spend ?? null) : ({ accepted: \'answer\', result: await submit() } as const);', TAKES_SOURCE, 'return { userOpHash, signature: userOp.signature, gasEstimateSource };'],
      'screens/PasskeyScreen.tsx': ['const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(t.pbundle, t.quote, {', '...aaGasEstimateField(gasEstimateSource),'],
      // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this row on purpose.
      // The passkey send is in the screen's send step; the record it remembers is built in the screen.
      'screens/send/send-flow.ts': ['const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(', 'rememberUserOperation(quote, userOpHash, gasEstimateSource);'],
      'screens/SendScreen.tsx': ['...aaGasEstimateField(gasEstimateSource),'],
    };
    const callersOk = Object.entries(callers).every(([f, needles]) => needles.every((n) => src(f).includes(n)));
    check('pass p28-emu2: every app caller of sendCalls (sendAa, sendSessionCalls, submitGuardianRecovery, sendPasskeyCalls and its two callers) takes gasEstimateSource and passes it on (source)',
      callersOk, Object.entries(callers).filter(([f, needles]) => !needles.every((n) => src(f).includes(n))).map(([f]) => f).join(', '));
    const notes = {
      // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this row on purpose.
      'screens/SendScreen.tsx': 'aaResult.userOpHash', 'screens/SwapScreen.tsx': 'aaResult.userOpHash', 'screens/StakingScreen.tsx': 'aaResult?.userOpHash',
      'screens/LendScreen.tsx': 'aaResult?.userOpHash', 'screens/HandleScreen.tsx': 'result.userOpHash', 'screens/SessionsScreen.tsx': 'progress.userOpHash',
      'screens/PasskeyScreen.tsx': 'progress.userOpHash', 'screens/GuardiansScreen.tsx': 'progress.userOpHash', 'screens/InheritanceScreen.tsx': 'progress.userOpHash',
      'screens/OwnerRotationScreen.tsx': 'progress.userOpHash', 'screens/MultisigScreen.tsx': 'progress.userOpHash',
      'screens/ApproveRecoveryScreen.tsx': 'submitted.userOpHash', 'components/WcApprovalSheet.tsx': 'result.userOpHash',
    };
    // The approval sheet is read whole: its file and the files of its folder (wc-sheet-source.mjs).
    const srcOrSheet = (f) => (f === 'components/WcApprovalSheet.tsx' ? wcSheetText() : src(f));
    const notesOk = (read) => Object.entries(notes).every(([f, expr]) => (read(f).split(`<GasStandInNote userOpHash={${expr}} />`).length - 1) === 1);
    check(`pass p28-emu2: the ${Object.keys(notes).length} smart-account result views each draw the note once, for the hash they show (source; the Bridge screen is left to the agent fixing it)`,
      notesOk(srcOrSheet), Object.entries(notes).filter(([f, expr]) => !srcOrSheet(f).includes(`<GasStandInNote userOpHash={${expr}} />`)).map(([f]) => f).join(', '));
    const noteSrc = src('components/PrePromptCheckNote.tsx');
    const gateOk = (s0) => /export function GasStandInNote\(\{ userOpHash \}: \{ userOpHash: string \| null \| undefined \}\) \{\n  const theme = useTheme\(\);\n  useI18n\(\);\n  if \(!aaGasStandInUsed\(userOpHash\)\) return null;\n  return <Text style=\{\[styles\.text, \{ color: theme\.textMuted \}\]\}>\{aaGasStandInSentence\(\)\}<\/Text>;\n\}/.test(s0);
    check('pass p28-emu2: GasStandInNote draws the sentence only when aaGasStandInUsed(userOpHash), nothing otherwise (source)', gateOk(noteSrc));
    check('pass p28-emu2 (mutant): the note drawn without the gate is caught', !gateOk(noteSrc.replace('  if (!aaGasStandInUsed(userOpHash)) return null;\n', '')));
    const cardSrc = src('components/PendingTransactions.tsx');
    const cardOk = (s0) => s0.includes("{record.gasEstimate === 'pre-checked' ? (\n            <Text style={[styles.muted, { color: theme.textMuted }]}>{aaGasStandInSentence()}</Text>\n          ) : null}") &&
      (s0.match(/aaGasStandInSentence\(\)/g) ?? []).length === 1;
    check('pass p28-emu2: Activity\'s pending card says it only for a record whose gasEstimate is "pre-checked" (source)', cardOk(cardSrc));
    check('pass p28-emu2 (mutant): the card line shown for every record is caught',
      !cardOk(cardSrc.replace("{record.gasEstimate === 'pre-checked' ? (", '{true ? (')));
  }

  {
    // M-P5: sendAa does not hand the pre-checked estimate to the engine (the code before this fix).
    const m = await mutant(
      '          ...(aaPreCheckedEstimateFor(quote) ? { preCheckedEstimate: aaPreCheckedEstimateFor(quote) } : {}),\n',
      '',
    );
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.answer([ZERO]);
    const r = await m.sendAa(b.bundle, owner, q).then(() => 'sent', (x) => x);
    check('M-P5 caught: without the hand-over the send-time zero burst wastes the prompt again (the check above would fail)', isImpossibleGasEstimateError(r) && b.state.sends === 0);
  }
  {
    // M-P6: a failing check keeps the estimate of an earlier passing one.
    const m = await mutant('    prePromptPassed.delete(quote);\n', '');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    b.answer([ZERO]);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q).then(() => null, (x) => x);
    check('M-P6 caught: without the delete a failed check leaves an estimate behind (the check above would fail)', m.aaPreCheckedEstimateFor(q) !== undefined);
  }
  {
    // M-P7: a sponsored quote gets one.
    // Phase 28 item 1: the passkey exclusion was removed (the anchor changed in place; the mutant still drops "sponsored").
    const m = await mutant('  if (quote.sponsored || quote.tokenGas) return undefined;\n', '  if (quote.tokenGas) return undefined;\n');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    q.sponsored = true;
    check('M-P7 caught: a sponsored quote would get a pre-checked estimate (the check above would fail)', m.aaPreCheckedEstimateFor(q) !== undefined);
  }

  // ---------------------------------------------------------------------
  // Phase 28 item 1: the pre-prompt estimate for quotes the other wrappers
  // make. registerPrePromptEstimate (the ERC-7677 USDC-fee quote, the guardian
  // recovery submission) and carryPrePromptEstimate (the passkey quote, a
  // copy of a prepareAaCalls quote) give checkAaQuoteBeforeApproval the same
  // run-after-the-floor estimate, keep what the check returns (null: nothing)
  // and say so through aaQuoteHasPrePromptEstimate.
  console.log('\ncheck-aa: the pre-prompt estimate for the other quote wrappers (phase 28 item 1)');
  {
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const copy = { ...q, passkey: true };
    check('phase 28 item 1: a copy has no pre-prompt estimate until carryPrePromptEstimate gives it the original\'s',
      aaQuoteHasPrePromptEstimate(copy) === false && (carryPrePromptEstimate(q, copy), aaQuoteHasPrePromptEstimate(copy) === true));
    const at = b.state.estimates;
    await checkAaQuoteBeforeApproval(b.bundle.bundler, copy);
    const kept = aaPreCheckedEstimateFor(copy);
    check('phase 28 item 1: the carried check asks the bundler once and keeps its estimate for the COPY (the stand-in sendPasskeyCalls passes)',
      b.state.estimates === at + 1 && kept !== undefined && kept.op.nonce === 7n && aaPreCheckedEstimateFor(q) === undefined);
    b.answer([ZERO]);
    const e = await checkAaQuoteBeforeApproval(b.bundle.bundler, copy).then(() => null, (x) => x);
    check('phase 28 item 1: …and a zero burst at the carried check throws the engine\'s ImpossibleGasEstimateError before any prompt, leaving no estimate behind',
      isImpossibleGasEstimateError(e) && aaPreCheckedEstimateFor(copy) === undefined && b.state.sends === 0, e?.message);
    const nothing = {};
    carryPrePromptEstimate({}, nothing);
    check('phase 28 item 1: carrying from an object without an estimate gives nothing', aaQuoteHasPrePromptEstimate(nothing) === false);
  }
  {
    // registerPrePromptEstimate: run after the floor check, the null result keeps nothing, a throw passes on.
    const b = scripted([REAL], { estimateRetries: NO_WAIT });
    const q = await prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const wrapper = { maxFeePerGas: q.maxFeePerGas, maxPriorityFeePerGas: q.maxPriorityFeePerGas };
    let runs = 0;
    registerPrePromptEstimate(wrapper, async () => {
      runs += 1;
      return null;
    });
    check('phase 28 item 1: a registered wrapper says it has a pre-prompt estimate', aaQuoteHasPrePromptEstimate(wrapper) === true);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, wrapper);
    check('phase 28 item 1: the registered check runs once at checkAaQuoteBeforeApproval and its null result keeps nothing', runs === 1 && aaPreCheckedEstimateFor(wrapper) === undefined);
    b.state.floor = { maxFeePerGas: '0x' + (q.maxFeePerGas * 10n).toString(16), maxPriorityFeePerGas: '0x' + (q.maxPriorityFeePerGas * 10n).toString(16) };
    const floorError = await checkAaQuoteBeforeApproval(b.bundle.bundler, wrapper).then(() => null, (x) => x);
    check('phase 28 item 1: the fee-floor check still runs first for a registered wrapper (no estimate asked when the floor refuses)',
      floorError instanceof AaFeeRoseError && floorError.reason === 'floor' && runs === 1);
    b.state.floor = null;
    const plain = { maxFeePerGas: q.maxFeePerGas, maxPriorityFeePerGas: q.maxPriorityFeePerGas };
    const zeroError = new Error('stub');
    registerPrePromptEstimate(plain, async () => {
      throw zeroError;
    });
    const thrown = await checkAaQuoteBeforeApproval(b.bundle.bundler, plain).then(() => null, (x) => x);
    check('phase 28 item 1: what a registered check throws is thrown by checkAaQuoteBeforeApproval (the screens refuse before the prompt)', thrown === zeroError);
    const keep = { maxFeePerGas: q.maxFeePerGas, maxPriorityFeePerGas: q.maxPriorityFeePerGas };
    const fake = { op: { nonce: 1n }, estimate: {}, checkedAtMs: 1, chainId: 1n, entryPoint: ENTRYPOINT_V07 };
    registerPrePromptEstimate(keep, async () => fake);
    await checkAaQuoteBeforeApproval(b.bundle.bundler, keep);
    check('phase 28 item 1: a registered check that returns an estimate has it kept for the send (aaPreCheckedEstimateFor)', aaPreCheckedEstimateFor(keep) === fake);
  }
  {
    // M-P8: carryPrePromptEstimate gives nothing (the code before this slice: the passkey quote had no estimate).
    // Phase 29 item 1 (a): the carried entry holds the signing client too (the anchor follows; the mutant is unchanged).
    const m = await mutant('  if (entry) prePromptEstimates.set(to, entry);\n', '');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    const copy = { ...q, passkey: true };
    m.carryPrePromptEstimate(q, copy);
    b.answer([ZERO]);
    const e = await m.checkAaQuoteBeforeApproval(b.bundle.bundler, copy).then(() => null, (x) => x);
    check('M-P8 caught: without the carry a passkey quote reaches the prompt through a zero burst (the check above would fail)', e === null);
  }
  {
    // M-P9: the kept estimate dropped (the check's result ignored).
    const m = await mutant('    if (passed) prePromptPassed.set(quote, passed);\n', '');
    const b = scripted([REAL], { estimateRetries: NO_WAIT }, m);
    const q = await m.prepareAaSend(b.bundle, owner.address, RECIPIENT, AMOUNT);
    await m.checkAaQuoteBeforeApproval(b.bundle.bundler, q);
    check('M-P9 caught: without keeping the passing estimate there is no stand-in for sendAa (the p27-emu2 checks above would fail)', m.aaPreCheckedEstimateFor(q) === undefined);
  }
})();

// ---------------------------------------------------------------------------
// AA21 from the ESTIMATE of an operation that sends nothing (a set-up)
// ---------------------------------------------------------------------------
// Finding 2 of the 2026-10-09 recurring-payments rehearsal: the subscription
// install (two zero-value self-calls) was refused at
// eth_estimateUserOperationGas with AA21, and the app said "…sending 0 wei
// plus its network fee exceeds the balance…", naming no amount to fund.
await (async () => {
  console.log('\nAA21 at the estimate of a zero-value set-up:');
  const AA21 = "RPC error -32500: validation reverted: AA21 didn't pay prefund (eth_estimateUserOperationGas)";
  const OLD_SENTENCE = 'sending 0 wei plus its network fee';
  const make = (aaModule = null) => {
    const node = fakeNode({ senderDeployed: true, senderBalance: 5_000_000_000_000_000n, deposit: 346_697_572_982_424n });
    const base = fakeBundler({});
    const bundler = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas') throw new Error(AA21);
      return base(method, params);
    };
    return (aaModule ? aaModule.createAaClient : createAaClient)({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY_INPUT,
      transportFor: (url) => (url === 'https://node.example' ? node : bundler),
      estimateRetries: { attempts: 1, delayMs: 0 },
    });
  };
  // The install's shape: zero-value self-calls (installValidations, grantAccess).
  const setUp = [
    { to: SENDER, value: 0n, data: new Uint8Array([1, 2, 3, 4]) },
    { to: SENDER, value: 0n, data: new Uint8Array([5, 6, 7, 8]) },
  ];
  const run = (m = null) =>
    (m ?? { prepareAaCalls }).prepareAaCalls(make(m), owner.address, setUp, { displayTo: SENDER }).then(() => null, (e) => e);
  const e = await run();
  const msg = e?.message ?? '';
  check('refused as an AaFundingError naming the smart account', e instanceof AaFundingError && same(e.sender, SENDER), String(e));
  check('never the old "sending 0 wei plus its network fee" sentence', !msg.includes(OLD_SENTENCE) && !/sending 0 wei/.test(msg), msg);
  check('says the bundler refused to estimate because the account cannot pay the network fee',
    msg.startsWith(`The bundler refused to estimate this operation because the smart account ${e?.sender} cannot pay the operation's network fee.`), msg);
  check('names what it holds (balance and EntryPoint deposit, exact wei)',
    msg.includes('It holds 5000000000000000 wei plus an EntryPoint deposit of 346697572982424 wei'), msg);
  check('says the exact fee is unknown because the estimate itself was refused',
    msg.includes('The exact fee is not known, because the bundler refused the estimate itself.'), msg);
  check('says what to do: fund the smart-account address, then review again',
    msg.includes(`Fund the smart account address ${e?.sender} (not the owner address), then review again.`), msg);
  check("keeps the bundler's text as technical detail, verbatim and last", msg.endsWith(`\n\nThe bundler's message: ${AA21}`), msg);
  const described = describeAaError(e, { accountType: 'simple', deployed: true });
  check('describeAaError: the funding title, the message as the detail', described?.title === AA_FUNDING_TITLE && described.detail === msg);
  check('aaEstimateFundingMessage: no deposit → no deposit clause; undeployed → the deploy sentence',
    aaEstimateFundingMessage({ sender: SENDER, balance: 0n, deposit: 0n, deployed: false }).includes('It holds 0 wei, and') &&
      aaEstimateFundingMessage({ sender: SENDER, balance: 0n, deployed: false }).endsWith('the first operation deploys it.') &&
      !aaEstimateFundingMessage({ sender: SENDER, balance: 0n, deployed: true }).includes('deployed'));
  check('aaFundingMessage with a zero amount (the pre-check) never says "sending 0 wei" either',
    !/sending 0 wei/.test(aaFundingMessage({ sender: SENDER, amount: 0n, fee: null, balance: 0n, sponsored: false })) &&
      aaFundingMessage({ sender: SENDER, amount: 0n, fee: null, balance: 0n, sponsored: false }).startsWith(
        'Insufficient funds: the smart account pays its own gas (no paymaster), and this operation’s network fee exceeds the balance of 0 wei'));
  check('control: a send WITH an amount keeps the amount sentence',
    aaFundingMessage({ sender: SENDER, amount: 5n, fee: null, balance: 4n, sponsored: false }).includes('sending 5 wei plus its network fee'));
  // Mutant: the estimate catch without the set-up branch (the code before this fix, with the old sentence).
  const anchorFrom = 'const sendsNothing = candidate.every((c) => c.value === 0n);';
  const m1 = await importAaMutant([
    [anchorFrom, 'const sendsNothing = false;'],
    ['  if (p.amount === 0n) {\n    // An operation that sends no native currency', '  if (false) {\n    // An operation that sends no native currency'],
  ]);
  const e1 = await run(m1);
  check('MUTANT caught: the old catch says "sending 0 wei plus its network fee", which the checks above refuse',
    (e1?.message ?? '').includes(OLD_SENTENCE) && !(e1?.message ?? '').startsWith('The bundler refused to estimate'), e1?.message);
})();

// ---------------------------------------------------------------------------
// Phase 17 item 1 pins: the multi-signature account type changes nothing for
// the existing types, and is refused wherever it does not belong (the full
// multisig checks are in check-multisig.mjs).
// ---------------------------------------------------------------------------
await (async () => {
  const aa = await import('../src/wallet/aa.ts');
  check('pin: aaSenderLabel unchanged for the existing types',
    aa.aaSenderLabel({}) === 'From smart account' && aa.aaSenderLabel({ eip7702: { upgrade: false, delegate: '0x' } }) === 'From (your own address)' &&
      aa.aaSenderLabel({ recovered: true }) === 'From recovered smart account (not found from your recovery phrase alone)' &&
      aa.aaSenderLabel({ accountType: 'kernel-v3.3' }) === 'From smart account');
  check('pin: aaSenderLabel names the multi-signature sender', aa.aaSenderLabel({ accountType: 'kernel-multisig' }) === 'From multi-signature account (co-signers approved)');
  check('pin: message signing stays Kernel-only (never the multisig)', aa.aaAccountTypeSignsMessages('kernel-v3.3') && aa.aaAccountTypeSignsMessages('kernel-7702') && !aa.aaAccountTypeSignsMessages('simple') && !aa.aaAccountTypeSignsMessages('kernel-multisig'));
  check('pin: AA_ACCOUNT_TYPES (the Settings choices) does not offer the multisig', aa.AA_ACCOUNT_TYPES.join() === 'simple,kernel-v3.3');
  let refused = null;
  try {
    aa.createAaClient({ nodeUrl: 'https://node.example', bundlerUrl: 'https://bundler.example', factory: '0x' + '55'.repeat(20), accountType: 'kernel-multisig', transportFor: () => async () => '0x' });
  } catch (e) {
    refused = e;
  }
  check('pin: createAaClient refuses the multisig type (only createMultisigAaClient builds it)', refused instanceof Error && refused.message.includes('createMultisigAaClient'));

  // Finding 4 of the 2026-10-10 multisig emulator pass: the multisig's own
  // funding sentences (no "smart account", no "owner address"); the
  // smart-account sentences above are unchanged.
  const MS = '0x944caA404e389b18b2fe251e969EdD7A220d0d38';
  check('pin: the funding titles — smart account unchanged, the multisig its own',
    aa.AA_FUNDING_TITLE === 'Your smart account needs funds first.' && aa.AA_MULTISIG_FUNDING_TITLE === 'This multisig account needs funds first.' &&
      aa.aaFundingTitleFor('kernel-multisig') === aa.AA_MULTISIG_FUNDING_TITLE && aa.aaFundingTitleFor('kernel-v3.3') === aa.AA_FUNDING_TITLE && aa.aaFundingTitleFor('simple') === aa.AA_FUNDING_TITLE);
  check('pin: multisig funding message with an amount and a deposit, exact',
    aa.aaFundingMessage({ sender: MS, amount: 100n, fee: 50n, balance: 120n, sponsored: false, deployed: true, deposit: 7n, multisig: true }) ===
      `Insufficient funds: the multisig pays its own network fee from its balance and EntryPoint deposit, and sending 100 wei plus a worst-case fee of 50 wei exceeds the balance of 120 wei held by the multisig ${MS} plus its EntryPoint deposit of 7 wei (the deposit can pay only the fee, not the amount). Fund the multisig address ${MS}, then review again.`);
  check('pin: multisig funding message with no amount, undeployed, exact',
    aa.aaFundingMessage({ sender: MS, amount: 0n, fee: null, balance: 0n, sponsored: false, deployed: false, multisig: true }) ===
      `Insufficient funds: the multisig pays its own network fee from its balance and EntryPoint deposit, and this operation’s network fee exceeds the balance of 0 wei held by the multisig ${MS}. Fund the multisig address ${MS}, then review again. A multisig can receive funds before it is deployed; its first operation deploys it.`);
  check('pin: the same facts without the flag keep the smart-account sentence byte for byte',
    aa.aaFundingMessage({ sender: MS, amount: 0n, fee: null, balance: 0n, sponsored: false, deployed: false }) ===
      `Insufficient funds: the smart account pays its own gas (no paymaster), and this operation’s network fee exceeds the balance of 0 wei held by the smart account ${MS}. Fund the smart account address ${MS} (not the owner address), then review again. A smart account can receive funds before it is deployed; the first send deploys it.`);
  check('pin: multisig estimate-refusal message, exact',
    aa.aaEstimateFundingMessage({ sender: MS, balance: 3n, deposit: 0n, deployed: false, multisig: true }) ===
      `The bundler refused to estimate this operation because the multisig ${MS} cannot pay the operation's network fee: the multisig pays its own network fee from its balance and EntryPoint deposit. It holds 3 wei, and the network fee must be available up front, before the operation runs. The exact fee is not known, because the bundler refused the estimate itself. Fund the multisig address ${MS}, then review again. A multisig can receive funds before it is deployed; its first operation deploys it.`);
  const raw = "RPC error -32500: AA21 didn't pay prefund";
  const msD = aa.describeAaError(new Error(raw), { accountType: 'kernel-multisig', deployed: true, sender: MS });
  check('pin: a raw AA21 for the multisig type gets the multisig title and sentence, the bundler’s words kept',
    msD?.title === aa.AA_MULTISIG_FUNDING_TITLE &&
      msD.detail === `The multisig ${MS} cannot pay for this operation's network fee: the multisig pays its own network fee from its balance and EntryPoint deposit, and they are too small. Fund the multisig address ${MS}, then try again.\n\nThe bundler's message: ${raw}`);
  const kD = aa.describeAaError(new Error(raw), { accountType: 'kernel-v3.3', deployed: true, sender: MS });
  check('pin: …the Kernel smart account keeps its own AA21 wording', kD?.title === aa.AA_FUNDING_TITLE && kD.detail.includes('(not the owner address)'));
})();

// ---------------------------------------------------------------------------
// Duress wallet (docs/DURESS_WALLET.md section 5.2): the decoy wallet (a
// second storage profile) shows the SAME bundler, factory and paymaster
// rows as the real wallet — they are device settings, read from the primary
// profile's copy of shiba-wallet.aa-config.v1 — but never the real wallet's
// EIP-7702 owners or recovered accounts, which stay per wallet.
// ---------------------------------------------------------------------------
await (async () => {
  const aa = await import('../src/wallet/aa.ts');
  const seam = await import('../src/wallet/store-keys.ts');
  const { ethers } = await import('ethers');
  const KEY = 'shiba-wallet.aa-config.v1';
  const DECOY_KEY = 'shiba-wallet.profile-w2.aa-config.v1';
  const CHAIN = 'eip155:11155111';
  const REAL_OWNER = '0x772e00000000000000000000000000000000F44F'.toLowerCase();
  const DECOY_OWNER = '0x69f0000000000000000000000000000000007e8a';
  const LINKED = '0x1d723b78e1d0d84fd0531e2686285fb1b6414106';
  const map = new Map();
  const store = {
    map,
    getItem: async (k) => (map.has(k) ? map.get(k) : null),
    setItem: async (k, v) => {
      map.set(k, v);
    },
  };
  const realEntry = {
    bundlerUrl: 'https://bundler.example/sepolia',
    bundlerVerifiedAt: '2026-10-15T00:00:00.000Z',
    bundlerChainIdVerified: '11155111',
    accountType: 'kernel-v3.3',
    factory: '0x2577507b78c2008Ff367261CB6285d44ba5eF2E9',
    factoryImplementation: '0xd6CEDDe84be40893d153Be9d467CD6aD37875b28',
    kernelMetaFactory: '0xd703aaE79538628d27099B8c4f621bE4CCd142d5',
    kernelValidator: '0x845ADb2C711129d4f3966735eD98a9F09fC4cE57',
    kernelAccountId: 'kernel.advanced.v0.3.3',
    factoryVerifiedAt: '2026-10-15T00:00:00.000Z',
    eip7702Owners: [ethers.getAddress(REAL_OWNER)],
    recoveredAccounts: [{ owner: ethers.getAddress('0x' + '11'.repeat(20)), account: ethers.getAddress(LINKED), attachedAt: 'x' }],
  };
  const realText = JSON.stringify({ [CHAIN]: realEntry });
  map.set(KEY, realText);
  const rowOf = (c) => JSON.stringify([c.bundlerUrl, c.bundlerVerifiedAt, c.bundlerChainIdVerified, c.accountType, c.factory, c.factoryImplementation, c.kernelMetaFactory, c.kernelValidator, c.kernelAccountId, c.factoryVerifiedAt, c.paymasterUrl]);
  const realView = await aa.getAaConfig(CHAIN, store);
  try {
    seam.setActiveStoreProfile({ id: 'second', keyPrefix: 'w2' });
    const decoyView = await aa.getAaConfig(CHAIN, store);
    check('decoy: right after it is created, it shows the SAME bundler / factory row as the real wallet (no missing bundler)',
      rowOf(decoyView) === rowOf(realView) && decoyView.bundlerUrl === realEntry.bundlerUrl && aa.hasCompleteAaSettings(decoyView));
    check('decoy: none of the real wallet\'s EIP-7702 owners or recovered accounts are visible',
      decoyView.eip7702Owners.length === 0 && decoyView.recoveredAccounts.length === 0 && aa.recoveredAccountFor(decoyView, realEntry.recoveredAccounts[0].owner) === null);
    // A per-wallet write in the decoy lands in the decoy's own copy only.
    await aa.setAccountEip7702(CHAIN, DECOY_OWNER, true, store);
    check('decoy: its own 7702 owner is stored under its prefix with ONLY per-wallet fields; the real wallet\'s record is byte for byte unchanged',
      map.get(KEY) === realText && JSON.stringify(Object.keys(JSON.parse(map.get(DECOY_KEY))[CHAIN])) === JSON.stringify(['eip7702Owners']) &&
        aa.isEip7702Owner(await aa.getAaConfig(CHAIN, store), DECOY_OWNER));
    // A device-setting change made in the decoy applies to both wallets.
    await aa.clearAaBundlerUrl(CHAIN, store);
    const afterClear = JSON.parse(map.get(KEY))[CHAIN];
    check('decoy: clearing the bundler clears the shared setting (in the primary copy) and keeps the real wallet\'s own links',
      afterClear.bundlerUrl === undefined && afterClear.factory === realEntry.factory &&
        JSON.stringify(afterClear.eip7702Owners) === JSON.stringify(realEntry.eip7702Owners) && afterClear.recoveredAccounts.length === 1 &&
        !('bundlerUrl' in JSON.parse(map.get(DECOY_KEY))[CHAIN]));
    // A primary copy that cannot be read is never overwritten from the decoy.
    map.set(KEY, '{not json');
    const refused = await aa.setAccountEip7702(CHAIN, DECOY_OWNER, false, store).then(() => null, (e) => e);
    check('decoy: an unreadable primary copy refuses the write (the real wallet\'s links are never lost)',
      refused?.message === aa.AA_SHARED_SETTINGS_UNREADABLE && map.get(KEY) === '{not json' &&
        aa.AA_SHARED_SETTINGS_UNREADABLE === 'The smart-account settings stored on this phone could not be read, so nothing was saved.');
  } finally {
    seam.setActiveStoreProfile(seam.PRIMARY_STORE_PROFILE);
  }
  map.set(KEY, realText);
  check('primary: reads exactly as before (both halves come from its own record)', rowOf(await aa.getAaConfig(CHAIN, store)) === rowOf(realView) &&
    (await aa.getAaConfig(CHAIN, store)).eip7702Owners.length === 1);
  await aa.setAccountEip7702(CHAIN, DECOY_OWNER, true, store);
  const primaryAfter = JSON.parse(map.get(KEY))[CHAIN];
  check('primary: a write keeps the whole entry in its one record (no split, key order kept)',
    JSON.stringify(Object.keys(primaryAfter)) === JSON.stringify(Object.keys(realEntry)) && primaryAfter.eip7702Owners.length === 2);
  check('the endpoint fields are exactly the device settings of an entry (no owner or account field among them)',
    JSON.stringify(aa.AA_ENDPOINT_FIELDS) === JSON.stringify(['bundlerUrl', 'bundlerVerifiedAt', 'bundlerChainIdVerified', 'accountType', 'factory', 'factoryImplementation', 'kernelMetaFactory', 'kernelValidator', 'kernelAccountId', 'factoryVerifiedAt', 'paymasterUrl', 'paymasterContext', 'paymasterVerifiedAt']));
})();

// Pass p24-recheck finding 2: a bundler (or node) that answered HTTP 401 or
// 403 refused this app's access. ZeroDev answered HTTP 403 {"error":"Access
// denied: Neither IP nor domain is on the allowlist."}, and Max on the smart
// account said "Could not reach the network endpoint. Check your connection."
// The error is made by the engine's own httpTransport over a fake fetch.
await (async () => {
  console.log('\nAn endpoint that refused this app’s access (pass p24-recheck finding 2):');
  const { httpTransport } = await import('@shiba-wallet/chains-evm');
  const refusedBy = async (status, method) =>
    httpTransport('https://refusing.example/rpc', async () => ({ ok: false, status, json: async () => ({}) }))(method, []).then(
      () => null,
      (e) => e,
    );
  const e403 = await refusedBy(403, 'eth_estimateUserOperationGas');
  check('the engine words the answer "RPC HTTP error 403 for eth_estimateUserOperationGas"', e403?.message === 'RPC HTTP error 403 for eth_estimateUserOperationGas');
  const d = describeAaError(e403, { accountType: 'kernel-v3.3', deployed: null, bundlerUrl: 'https://rpc.zerodev.app/api/v3/x/chain/11155111' });
  check('describeAaError: the access title and sentence with the technical line, never "Could not reach" (exact)',
    d?.title === "The endpoint refused this app's access." &&
      d?.detail ===
        "The network endpoint answered HTTP 403 (access denied) instead of serving the request: the service does not allow this app, address or network to use it. Nothing was sent. Check the endpoint's settings (for a ZeroDev project, its allowlist) or save another endpoint in Settings." +
          '\n\nTechnical detail: RPC HTTP error 403 for eth_estimateUserOperationGas.' &&
      !/Could not reach|Check your connection/.test(`${d?.title} ${d?.detail}`), JSON.stringify(d));
  const d401 = describeAaError(await refusedBy(401, 'eth_chainId'), { accountType: 'kernel-v3.3', deployed: true });
  check('…HTTP 401: the same title, the credentials sentence',
    d401?.title === "The endpoint refused this app's access." && d401.detail.startsWith('The network endpoint answered HTTP 401 (unauthorized) instead of serving the request:'));
  check('…every other status is left to the other describers (HTTP 503, HTTP 400, a JSON-RPC error)',
    describeAaError(await refusedBy(503, 'eth_estimateUserOperationGas'), { accountType: 'kernel-v3.3', deployed: true }) === null &&
      describeAaError(await refusedBy(400, 'eth_estimateUserOperationGas'), { accountType: 'kernel-v3.3', deployed: true }) === null &&
      describeAaError(new Error('RPC error -32602: invalid params (eth_estimateUserOperationGas)'), { accountType: 'kernel-v3.3', deployed: true }) === null);
  check('…a 503 still reads as unreachable on the send path (only 401 and 403 changed)',
    describeSendError(await refusedBy(503, 'eth_estimateUserOperationGas'), 'test ETH').title === 'Could not reach the network endpoint. Check your connection.');
  const branch = '  const accessRefused = describeEndpointAccessRefusal(error);\n  if (accessRefused) {\n';
  const m = await importAaMutant([[branch, '  const accessRefused = null;\n  if (accessRefused) {\n']]);
  check('MUTANT caught: without the branch describeAaError gives no access title (the Max error fell to "Could not reach" in the pass)',
    m.describeAaError(e403, { accountType: 'kernel-v3.3', deployed: null })?.title !== "The endpoint refused this app's access.");
})();

// ---------------------------------------------------------------------------
// Phase 27 item 2 (rollout): the Send and Change-owner confirms run the smart-account approval under the
// pre-prompt guard (wallet/pre-prompt-guard.ts), as the Lend screen does: the
// handler runs inside guard.run, "final" comes after the bundler check and
// before the device prompt, the confirm's buttons are disabled while the guard
// is not idle, and the busy line (PrePromptCheckNote) is rendered (source pins).
// ---------------------------------------------------------------------------
{
  const { readFileSync: readGuardSrc } = await import('node:fs');
  const guardOrder = (src, handlerStart, checkCall, gate) => {
    const h = src.indexOf(handlerStart);
    const c = src.indexOf(checkCall, h);
    const f = src.indexOf("step('final');", c);
    const g = src.indexOf(gate, f);
    return h > 0 && c > h && f > c && g > f;
  };
  const guardScreen0 = partsText(appSource, screenParts(appSource, 'Send'));
  // Send, by structure over the screen's parts: one usePrePromptGuard, the approval tapped through guard.run with
  // onSend, onSend calling the send step once, and in the send step the floor check, then step('final'), then the
  // spending-limit gate and the device prompt.
  const sendGuardOk = (q) => {
    const parts = screenParts(q, 'Send');
    const fn = functionIn(q, parts, 'sendStep');
    const c = q.calls(fn);
    const floorAt = c.findIndex((x) => x.callee === 'checkAaQuoteBeforeApproval');
    const finalAt = c.findIndex((x, i) => i > floorAt && x.callee === 'step' && x.node.arguments.length === 1 && q.normalized(x.node.arguments[0]) === "'final'");
    const gateAt = c.findIndex((x, i) => i > finalAt && x.callee === 'spendingGateForQuote');
    const promptAt = c.findIndex((x, i) => i > finalAt && x.callee === 'requireLocalAuth');
    return callSites(q, parts, 'usePrePromptGuard').length === 1 &&
      callSites(q, parts, 'run').some((r) => /\.guard\.run$/.test(r.name ?? '') && callsUnder(q, r.node, 'onSend').length === 1) &&
      callsUnder(q, functionIn(q, parts, 'onSend'), 'sendStep').length === 1 &&
      floorAt >= 0 && finalAt > floorAt && gateAt > finalAt && promptAt > finalAt;
  };
  check("phase 27 item 2: Send (smart account) \u2014 onSend runs under the guard: the bundler check, then \"final\", then the device prompt", sendGuardOk(appSource));
  check('…mutant caught: Send\'s "final" step set before the bundler check',
    ...mutantCaught(appSource, [
      // The step('final') statement in onSend is located (derived); the earlier place is a literal anchor.
      { node: (q) => callsUnder(q, functionIn(q, screenParts(q, 'Send'), 'sendStep'), 'step').filter((c) => c.args[0] === "'final'").map((c) => c.node.parent), to: removed, what: "step('final') in Send's sendStep" },
      [SEND_STEP, '    const preBundle = aaBundle.current;\n', "    const preBundle = aaBundle.current;\n    step('final');\n"],
    ], (t) => !sendGuardOk(t)));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check("wiring: phase 27 item 2: Send (smart account) \u2014 the line names the gas estimate only when the check runs one (passkey and USDC-fee quotes: \"final\")", guardScreen0.includes("step(preBundle && aaQuoteHasPrePromptEstimate(quote) ? 'bundler' : 'final');"));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check("wiring: phase 27 item 2: Send (smart account) \u2014 Approve and Back disabled while the guard runs, the busy line between them", guardScreen0.includes("              onPress={onAaSendTap}\n              disabled={prePrompt.stage !== 'idle'}\n            />\n            <PrePromptCheckNote stage={prePrompt.stage} />\n            <Button title=\"Back\" variant=\"secondary\" onPress={() => setPhase('form')} disabled={prePrompt.stage !== 'idle'} />"));
  const guardScreen1 = readGuardSrc(new URL("../src/screens/OwnerRotationScreen.tsx", import.meta.url), 'utf8');
  check("phase 27 item 2: Change owner \u2014 onConfirm runs under the guard: the bundler check, then \"final\", then the device prompt",
    guardScreen1.includes('const prePrompt = usePrePromptGuard();') && guardScreen1.includes("const onConfirmTap = () => void prePrompt.guard.run((step) => onConfirm(step));") &&
      guardOrder(guardScreen1, "const onConfirm = async (step: PrePromptStep) => {", "await checkAaQuoteBeforeApproval(bundle.bundler, r.quote);", "requireLocalAuth(t('prompt.owner.change'))"));
  check("phase 27 item 2: Change owner \u2014 Change owner and Back disabled while the guard runs, the busy line under it", guardScreen1.includes("<Button title=\"Change owner\" variant=\"destructive\" onPress={onConfirmTap} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />\n            <Button\n              title=\"Back\"\n              variant=\"secondary\"\n              disabled={prePrompt.stage !== 'idle'}\n              onPress={() => {\n                setRotation(null);"));
  check("phase 27 item 2: Change owner \u2014 no confirm button still calls the handler outside the guard",
    ["onPress={() => void onConfirm()}"].every((old) => !guardScreen1.includes(old)));
}

// Slice p29-G: the bundler refusal observed live on 2026-12-18 (ZeroDev,
// Ethereum Sepolia, a second operation on the same nonce) gets its own title
// and a sentence that says nothing was sent but never that nothing was
// signed, with the bundler's text kept; and a quote submitted once is still
// refused as such (not as "an earlier operation is still waiting").
{
  console.log('\ncheck-aa: slice p29-G, the waiting-operation refusals');
  const live = new Error('RPC error -32602: AA25 invalid account nonce: Another UserOperation with same sender and nonce is already being processed (eth_sendUserOperation)');
  const d = describeAaError(live, { accountType: 'kernel-v3.3', deployed: true, sender: SENDER });
  check('slice p29-G: the live AA25 "same sender and nonce" refusal: "The bundler is still handling an earlier operation from this account", "Nothing was sent.", never "nothing was signed", the bundler text kept',
    d?.title === 'The bundler is still handling an earlier operation from this account' && d.detail.includes('Nothing was sent.') && !/nothing was signed|not signed/i.test(d.detail) && d.detail.includes(live.message));
  check('slice p29-G: the refusal is not mistaken for the prefund or the Kernel deployment mappings', d?.title !== AA_FUNDING_TITLE && !/deploy/i.test(d?.title ?? ''));
  const aaSrcG = readFileSync(join(APP_ROOT, 'src/wallet/aa.ts'), 'utf8');
  const sendAaG = aaSrcG.slice(aaSrcG.indexOf('export async function sendAa('), aaSrcG.indexOf('claimQuoteForSubmission(quote);', aaSrcG.indexOf('export async function sendAa(')));
  check('slice p29-G: sendAa refuses a used quote before the lane guard (the same quote again keeps AA_QUOTE_ALREADY_USED)',
    sendAaG.indexOf('refuseUsedQuote(quote);') > 0 && sendAaG.indexOf('refuseUsedQuote(quote);') < sendAaG.indexOf('await assertAaLaneFree('));
}
// Slice p33-13c: where the bundle is built, the quote-side route of the ERC-7677
// USDC fee (aa.ts AaClientBundle.erc7677QuoteBundler, derived by
// zerodev-provider-route.ts from a ZeroDev project RPC). It exists only for such
// an address, is made on its first request, and no self-paid or sponsored
// operation asks it anything (check-token-gas.mjs covers the USDC-fee routes).
{
  console.log('\ncheck-aa: slice p33-13c, the quote-side route on the bundle');
  const aa = await import('../src/wallet/aa.ts');
  const sfm = await import('../src/wallet/stated-fee-minimum.ts');
  const KEY = 'p33x13cAaStandInKey41d2';
  const ZD = `https://rpc.zerodev.app/api/v3/${KEY}/chain/11155111`;
  const NODE = 'https://node.example';
  const PM = 'https://pm.example';
  const build = (bundlerUrl, extra = {}) => {
    const asked = [];
    const node = fakeNode({});
    const bundler = fakeBundler({ receipt: { userOpHash: USEROP_HASH, success: true, receipt: { transactionHash: TX_HASH, blockNumber: '0x1' } } });
    const pmCalls = [];
    const pm = async (method) => {
      pmCalls.push(method);
      if (method === 'pm_getPaymasterStubData' || method === 'pm_getPaymasterData') {
        return { paymaster: '0x' + '66'.repeat(20), paymasterData: '0x01', paymasterVerificationGasLimit: '0x400' };
      }
      throw new Error(`unexpected pm ${method}`);
    };
    const other = [];
    const b = aa.createAaClient({
      nodeUrl: NODE,
      bundlerUrl,
      factory: FACTORY_INPUT,
      ...extra,
      transportFor: (u) => {
        asked.push(u);
        if (u === NODE) return node;
        if (u === bundlerUrl) return bundler;
        if (u === PM) return pm;
        return async (method) => {
          other.push(method);
          throw new Error('no such stand-in');
        };
      },
    });
    return { b, asked, node, bundler, pmCalls, other };
  };
  const z = build(ZD);
  check('p33-13c: a bundle for a ZeroDev project RPC carries the quote-side route as a transport; creating it asked for the node and the address only (the route is made on first use)',
    typeof z.b.erc7677QuoteBundler === 'function' && z.asked.join(' ') === `${NODE} ${ZD}` && z.b.bundlerKey === sfm.bundlerKeyFor(ZD));
  const keysOf = (b) => Object.keys(b).sort().join();
  const plainKeys = keysOf(build('https://bundler.example').b);
  check('p33-13c: no route for another address, a ZeroDev address naming its own provider, or plain http: the bundle has exactly the fields of before',
    ['https://bundler.example', `${ZD}?provider=GELATO`, `${ZD}?Provider=PIMLICO`, ZD.replace('https://', 'http://'), `https://rpc.zerodev.app.example/api/v3/${KEY}`]
      .every((u) => build(u).b.erc7677QuoteBundler === undefined) && !plainKeys.includes('erc7677QuoteBundler') &&
      keysOf(z.b) === [...plainKeys.split(','), 'erc7677QuoteBundler'].sort().join(),
    `${plainKeys} | ${keysOf(z.b)}`);
  check('p33-13c: an EIP-7702 bundle never has the route (the USDC fee is not offered for it)',
    build(ZD, { accountType: 'kernel-7702' }).b.erc7677QuoteBundler === undefined);
  const textIn = (value) => {
    const out = [];
    const walked = new Set();
    const walk = (v, depth) => {
      if (v === null || v === undefined || depth > 12) return;
      if (typeof v === 'string') return void out.push(v);
      if (typeof v !== 'object' || walked.has(v) || ArrayBuffer.isView(v)) return;
      walked.add(v);
      for (const k of Object.keys(v)) {
        out.push(k);
        walk(v[k], depth + 1);
      }
    };
    walk(value, 0);
    return out;
  };
  const zText = textIn(z.b);
  check('p33-13c: the bundle holds no text with the address or its key (the route is a transport; the stated-fee key is a hash)',
    zText.length > 20 && zText.includes(z.b.bundlerKey) && !zText.some((x) => x.includes(KEY) || x.includes('provider=') || x.includes('rpc.zerodev.app')));

  // Self-paid and sponsored operations through a ZeroDev bundle: quote, check, send and receipt never reach the route.
  for (const [label, extra] of [['self-paid', {}], ['sponsored', { paymaster: { url: PM, contextJson: null } }]]) {
    const s = build(ZD, extra);
    // A failure anywhere in the path (for example a broken copy that asks the
    // route, whose stand-in refuses) fails this check instead of stopping the suite.
    const summary = await (async () => {
      const q = await prepareAaSend(s.b, owner.address, RECIPIENT, AMOUNT);
      await checkAaQuoteBeforeApproval(s.b.bundler, q);
      const { userOpHash: h } = await sendAa(s.b, owner, q);
      return (await waitForAaReceipt(s.b, h, { timeoutMs: 5000, pollMs: 1 })).summary;
    })().catch((e) => ({ success: false, error: e?.message }));
    const bundlerMethods = s.bundler.calls.map((c) => c.method);
    check(`p33-13c: a ${label} operation through a ZeroDev bundle: quoted, checked, sent and found, and the route was never made or asked`,
      summary?.success === true && s.asked.every((u) => [NODE, ZD, PM].includes(u)) && s.other.length === 0 &&
        bundlerMethods.includes('eth_estimateUserOperationGas') && bundlerMethods.includes('eth_sendUserOperation') &&
        (label === 'sponsored' ? s.pmCalls.includes('pm_getPaymasterData') : s.pmCalls.length === 0),
      `${s.asked.map((u) => u.replace(KEY, '<key>')).join(' ')}; other: ${s.other.join(',')}`);
  }

  // The two questions, on their own: with no route, the bundler itself (the same object) and its floor, as before.
  const floorStandIn = (answer) => {
    const calls = [];
    const t = async (method) => {
      calls.push(method);
      if (method === 'rundler_maxPriorityFeePerGas') throw new Error('RPC error -32601: method not found');
      if (answer instanceof Error) throw answer;
      return answer;
    };
    t.calls = calls;
    return t;
  };
  const tiers = (p, m) => ({ standard: { maxPriorityFeePerGas: '0x' + p.toString(16), maxFeePerGas: '0x' + m.toString(16) } });
  const plainT = floorStandIn(tiers(2n, 577_118n));
  const routeT = floorStandIn(tiers(23_100_000n, 23_734_399n));
  // Missing functions make these checks fail rather than stop the suite.
  const estimateBundler = typeof aa.erc7677QuoteEstimateBundler === 'function' ? aa.erc7677QuoteEstimateBundler : () => null;
  const quoteFloor = typeof aa.erc7677QuoteFeeFloor === 'function' ? aa.erc7677QuoteFeeFloor : async () => null;
  check('p33-13c: the estimate goes to the route when there is one, else to the bundler itself (the same transport object)',
    estimateBundler({ bundler: plainT, erc7677QuoteBundler: routeT }) === routeT && estimateBundler({ bundler: plainT }) === plainT);
  const viaRoute = await quoteFloor({ bundler: plainT, erc7677QuoteBundler: routeT });
  check('p33-13c: the floor comes from the route when it answers, and the plain address is not asked',
    viaRoute?.maxPriorityFeePerGas === 23_100_000n && viaRoute.maxFeePerGas === 23_734_399n && plainT.calls.length === 0 && routeT.calls.length === 2);
  const deadRoute = floorStandIn(new Error('RPC error -32603: down'));
  const fallback = await quoteFloor({ bundler: plainT, erc7677QuoteBundler: deadRoute });
  const emptyRoute = floorStandIn({});
  const fallback2 = await quoteFloor({ bundler: plainT, erc7677QuoteBundler: emptyRoute });
  check('p33-13c: a route that fails or gives no usable floor: the plain address\'s floor, as before',
    fallback?.maxFeePerGas === 577_118n && fallback.maxPriorityFeePerGas === 2n && fallback2?.maxFeePerGas === 577_118n && deadRoute.calls.length === 2 && emptyRoute.calls.length === 2);
  const plainOnly = floorStandIn(tiers(2n, 577_118n));
  const noRoute = await quoteFloor({ bundler: plainOnly });
  check('p33-13c: with no route the floor is exactly bundlerFeeFloor of the bundler, asked once',
    JSON.stringify(noRoute, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) === JSON.stringify(await bundlerFeeFloor(floorStandIn(tiers(2n, 577_118n))), (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) &&
      plainOnly.calls.join() === 'rundler_maxPriorityFeePerGas,pimlico_getUserOperationGasPrice');
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

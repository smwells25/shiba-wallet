// Exercises the approvals manager and risk-warning glue
// (src/wallet/approvals.ts and src/wallet/risk.ts) entirely OFFLINE: a fake
// JSON-RPC node behind global fetch answers every request the real code
// makes (eth_blockNumber, eth_getLogs with the documented filter shape,
// eth_call for allowance()/isApprovedForAll()/approve()/setApprovalForAll(),
// eth_getCode at latest and at historical blocks, eth_getTransactionByHash,
// the fee/nonce/gas queries of the send flow, eth_sendRawTransaction).
//
// Covered: Approval and ApprovalForAll discovery over newest-first windows;
// the live allowance()/isApprovedForAll re-read overriding stale logs;
// "Unlimited" exactly at type(uint256).max vs exact amounts in the token's
// decimals; the active / could-not-confirm / revoked partition; the
// endpoint-depth refusal (publicnode's -32602 "Archive requests require a
// personal token") keeping newer results and stopping the scan; revoke
// calldata equal to ethers' encoding; an offline revoke sign+broadcast
// decoded field by field with ethers; the approve-returned-false gate and
// the Tether zero-first note; classifyRecipient tags incl. an EIP-7702
// delegated EOA; the first-interaction evidence rules (zero-value and
// foreign-sender Transfer logs never count); the archive-unavailable rule
// (no historical eth_getCode -> never a "new contract" line); the contacts
// exact-match display; and the balance-change preview line for a revoke.
// Nothing here touches a real endpoint and nothing is broadcast.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-approvals.mjs
//
// The signing key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), which is public knowledge.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Interface, Transaction, id as ethersId, zeroPadValue, getAddress } from 'ethers';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { CCTP_DEPOSIT_FOR_BURN_SELECTOR, CCTP_RECEIVE_MESSAGE_SELECTOR, CCTP_V2_TESTNET, CCTP_V2_TESTNET_USDC, ENS_V2_SEPOLIA, ENS_V2_SEPOLIA_USDC, LENDING_DEPLOYMENTS, LIDO_DEPLOYMENTS, MAX_UINT256, ROCKET_POOL_DEPLOYMENTS, STAKING_SELECTORS, ensOwnedResolverSalt, predictVerifiableProxyAddress, rocketContractAddressKey, toHex } from '@shiba-wallet/chains-evm';
import {
  APPROVAL_WINDOW_BLOCKS,
  USDT_MAINNET,
  ZERO_FIRST_NOTE,
  collectionsFromNfts,
  describeApprovalAmount,
  extendApprovalScan,
  formatAllowance,
  isUnlimitedNow,
  partitionApprovals,
  prepareRevoke,
  readLiveApprovals,
  refusedNote,
  revokeAssetChange,
  revokeCalldata,
  revokedReason,
  scannedRangeNote,
  sendRevoke,
  spenderDisplay,
  startApprovalScan,
  tokensForChain,
  zeroFirstNoteFor,
  approvalsTransport,
  alternateSearchNote,
  approvalTokensForChain,
  approvalsScopeNote,
  knownTokenRefsForChain,
  nothingToCheckNote,
  testnetTokensNote,
} from '../src/wallet/approvals.ts';
import { KNOWN_TEST_NETWORK_TOKENS, knownTokensForChain } from '../src/wallet/tokens.ts';
import { findAlternateDefaultUrl, otherDefaultCandidates } from '../src/config/endpoint-probe.ts';
import {
  ERC20_APPROVE_SELECTOR_HEX,
  FIRST_INTERACTION_FALLBACK_BLOCKS,
  NEW_CONTRACT_THRESHOLD_BLOCKS,
  SET_APPROVAL_FOR_ALL_SELECTOR_HEX,
  ERC20_TRANSFER_SELECTOR_HEX,
  approvalChangesFromCalldata,
  erc20TransferRecipientFromCalldata,
  tokenTransferTarget,
  dappCallRiskTarget,
  approxDuration,
  classifyAddresses,
  computeRiskLines,
  gatherRiskFacts,
  findOwnAddress,
  ownAccountText,
  ownWalletAddresses,
  searchNativeInteraction,
  pinnedStakingContracts,
  pinnedBridgeContracts,
  bridgeContractAt,
  bridgeContractText,
  bridgeApprovalText,
  pinnedSpenderApprovalTarget,
  pinnedEnsContracts,
  pinnedLendingContracts,
  lendingContractAt,
  lendingContractText,
  ensContractAt,
  ensContractText,
  resolvedRocketDepositPoolAt,
  stakingContractAt,
  stakingContractText,
  withStakingTokens,
} from '../src/wallet/risk.ts';
import { walletAddressesFor } from '../src/wallet/activity-sentences.ts';
import { KERNEL_V3_3 } from '@shiba-wallet/chains-evm';
import { describeAssetChanges } from '../src/wallet/simulation.ts';
import { USDC_MAINNET } from '../src/wallet/erc20.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { setActiveLanguage } from '../src/i18n/index.ts';
import { check, failed, passed } from './harness.mjs';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const CONTRACT_AGE_UNKNOWN_LINE = en['risk.age.uncheckedLine'];

// The Button title of the search through another endpoint lives only in the string table; it is read from it by
// key, under the name its module exported it by before.
const SEARCH_OLDER_ELSEWHERE_TITLE = en['approvals.searchElsewhere'];
import { appSource } from './source-query.mjs';
import { WC_SHEET_FILES, wcSheetText } from './wc-sheet-source.mjs';
import { partHolding, partsText, screenParts } from './screen-parts.mjs';

async function checkRejects(name, promiseFn, pattern) {
  try {
    const value = await promiseFn();
    check(name, false, `expected a rejection, got ${String(value)}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, pattern.test(message), `error was: ${message}`);
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const seed = mnemonicToSeed(
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
);
const signer = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);
const ME = signer.address; // 0x9858EfFD232B4033E47d90003D41EC34EcaEda94

const MAINNET = 'eip155:1';
const SEPOLIA = 'eip155:11155111';
const RPC = 'http://offline.fake/rpc';

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDT = USDT_MAINNET;
const COLL = getAddress('0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85'); // a collection address
// EIP-55 test-vector addresses from the EIP text, used as spenders/operators.
const ROUTER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; // "contract"
const DRAINER = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'; // EOA
const DELEGATED = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'; // 7702-delegated EOA
const MARKET = '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb'; // NFT operator (contract)
const DELEGATE_TARGET = '0x63c0c19a282a1b52b07dd5a65b58948a07dae32b';

const APPROVAL_TOPIC = ethersId('Approval(address,address,uint256)');
const APPROVAL_FOR_ALL_TOPIC = ethersId('ApprovalForAll(address,address,bool)');
const TRANSFER_TOPIC = ethersId('Transfer(address,address,uint256)');
const topicOf = (a) => zeroPadValue(a, 32).toLowerCase();
const word = (n) => '0x' + n.toString(16).padStart(64, '0');
const hash = (n) => '0x' + n.toString(16).padStart(64, '0');

const erc20Iface = new Interface([
  'function approve(address spender, uint256 value) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
]);
const nftIface = new Interface([
  'function setApprovalForAll(address operator, bool approved)',
  'function isApprovedForAll(address owner, address operator) view returns (bool)',
]);
const SEL = {
  allowance: erc20Iface.getFunction('allowance').selector,
  approve: erc20Iface.getFunction('approve').selector,
  setApprovalForAll: nftIface.getFunction('setApprovalForAll').selector,
  isApprovedForAll: nftIface.getFunction('isApprovedForAll').selector,
};

const HEAD = 1_000_000n;
const GWEI = 1_000_000_000n;
const ARCHIVE_ERROR = 'Archive requests require a personal token. Get one at: https://www.allnodes.com/publicnode';

// ---------------------------------------------------------------------------
// Fake JSON-RPC node behind global fetch
// ---------------------------------------------------------------------------

let node;
let lastRawTx = null;
let calls = [];

function defaultNode() {
  return {
    chainId: '0x1',
    head: HEAD,
    /** Blocks behind head that eth_getLogs / historical eth_getCode will serve (null = archive). */
    depth: null,
    logs: [],
    allowances: {}, // `${token}|${owner}|${spender}` lowercase -> bigint
    allowanceRevert: new Set(), // tokens whose allowance() reverts
    operators: {}, // `${coll}|${owner}|${op}` -> boolean
    codes: {}, // address -> code at latest
    deployedAt: {}, // address -> first block with code
    txFrom: {}, // tx hash -> from
    approveResult: word(1n),
    ethBalance: 10n ** 17n,
    nonce: '0x7',
  };
}

function refuseIfTooDeep(block) {
  if (node.depth !== null && node.head - block > node.depth) {
    throw { code: -32602, message: ARCHIVE_ERROR };
  }
}

function logMatches(log, filter) {
  const from = BigInt(filter.fromBlock);
  const to = BigInt(filter.toBlock);
  if (log.blockNumber < from || log.blockNumber > to) return false;
  if (filter.address) {
    const addrs = (Array.isArray(filter.address) ? filter.address : [filter.address]).map((a) => a.toLowerCase());
    if (!addrs.includes(log.address.toLowerCase())) return false;
  }
  return filter.topics.every((t, i) => t === null || t === undefined || log.topics[i]?.toLowerCase() === t.toLowerCase());
}

function blockArg(tag) {
  return tag === 'latest' || tag === undefined ? node.head : BigInt(tag);
}

function rpcResult(method, params) {
  switch (method) {
    case 'eth_chainId':
      return node.chainId;
    case 'eth_blockNumber':
      return '0x' + node.head.toString(16);
    case 'eth_getBalance':
      return '0x' + node.ethBalance.toString(16);
    case 'eth_getTransactionCount':
      return node.nonce;
    case 'eth_getBlockByNumber':
      return { baseFeePerGas: '0x' + GWEI.toString(16) };
    case 'eth_maxPriorityFeePerGas':
      return '0x' + GWEI.toString(16);
    case 'eth_estimateGas':
      return '0xb000'; // 45056
    case 'eth_getLogs': {
      const filter = params[0];
      refuseIfTooDeep(BigInt(filter.fromBlock));
      return node.logs
        .filter((l) => logMatches(l, filter))
        .map((l) => ({
          address: l.address.toLowerCase(),
          topics: l.topics,
          data: l.data,
          blockNumber: '0x' + l.blockNumber.toString(16),
          logIndex: '0x' + l.logIndex.toString(16),
          transactionHash: l.txHash,
          removed: false,
        }));
    }
    case 'eth_getCode': {
      const [address, tag] = params;
      const block = blockArg(tag);
      if (tag !== 'latest') refuseIfTooDeep(block);
      const a = address.toLowerCase();
      const deployed = node.deployedAt[a];
      if (deployed !== undefined && block < deployed) return '0x';
      return node.codes[a] ?? '0x';
    }
    case 'eth_getTransactionByHash':
      return node.txFrom[params[0]] ? { hash: params[0], from: node.txFrom[params[0]] } : null;
    case 'eth_call': {
      const { to, data } = params[0];
      const sel = data.slice(0, 10);
      if (sel === SEL.allowance) {
        if (node.allowanceRevert.has(to.toLowerCase())) throw { code: 3, message: 'execution reverted' };
        const [owner, spender] = erc20Iface.decodeFunctionData('allowance', data);
        return word(node.allowances[`${to}|${owner}|${spender}`.toLowerCase()] ?? 0n);
      }
      if (sel === SEL.isApprovedForAll) {
        const [owner, op] = nftIface.decodeFunctionData('isApprovedForAll', data);
        return word(node.operators[`${to}|${owner}|${op}`.toLowerCase()] ? 1n : 0n);
      }
      if (sel === SEL.approve) return node.approveResult;
      if (sel === SEL.setApprovalForAll) return '0x';
      throw { code: -32000, message: `unexpected eth_call ${sel}` };
    }
    case 'eth_sendRawTransaction':
      lastRawTx = params[0];
      return '0x' + 'cd'.repeat(32);
    default:
      throw { code: -32601, message: `unexpected method ${method}` };
  }
}

globalThis.fetch = async (_url, init) => {
  const { method, params, id } = JSON.parse(init.body);
  calls.push({ method, params });
  let body;
  try {
    body = { jsonrpc: '2.0', id, result: rpcResult(method, params) };
  } catch (e) {
    body = { jsonrpc: '2.0', id, error: { code: e.code ?? -32000, message: e.message } };
  }
  return { ok: true, status: 200, json: async () => body };
};

let logIndexCounter = 0;
function approvalLog(token, spender, value, block, txNo) {
  return {
    address: token,
    topics: [APPROVAL_TOPIC, topicOf(ME), topicOf(spender)],
    data: word(value),
    blockNumber: block,
    logIndex: logIndexCounter++,
    txHash: hash(txNo),
  };
}
function operatorLog(coll, operator, approved, block, txNo) {
  return {
    address: coll,
    topics: [APPROVAL_FOR_ALL_TOPIC, topicOf(ME), topicOf(operator)],
    data: word(approved ? 1n : 0n),
    blockNumber: block,
    logIndex: logIndexCounter++,
    txHash: hash(txNo),
  };
}
function transferLog(token, from, to, value, block, txNo) {
  return {
    address: token,
    topics: [TRANSFER_TOPIC, topicOf(from), topicOf(to)],
    data: word(value),
    blockNumber: block,
    logIndex: logIndexCounter++,
    txHash: hash(txNo),
  };
}
const allowanceKey = (token, spender) => `${token}|${ME}|${spender}`.toLowerCase();

const TOKENS = [
  { address: USDC, symbol: 'USDC', decimals: 6 },
  { address: USDT, symbol: 'USDT', decimals: 6 },
];
const COLLECTIONS = [{ address: COLL, title: 'Test Collection' }];

// ---------------------------------------------------------------------------
// 1. Inputs: tracked tokens per chain, collections from the NFT list
// ---------------------------------------------------------------------------

console.log('inputs:');
{
  const mainnetTokens = tokensForChain([USDC_MAINNET], MAINNET);
  check('tracked USDC is a mainnet approval token', mainnetTokens.length === 1 && mainnetTokens[0].address === USDC && mainnetTokens[0].decimals === 6);
  check('Sepolia: mainnet tokens never scanned (tokens hidden in test mode)', tokensForChain([USDC_MAINNET], SEPOLIA).length === 0);
  // F1: the test-network tokens the wallet knows (Circle's docs + live reads).
  const sep = approvalTokensForChain([USDC_MAINNET], SEPOLIA);
  check('Sepolia scan tokens = known USDC + EURC (Circle addresses), never the mainnet USDC',
    sep.length === 2 &&
      sep[0].address === '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' && sep[0].symbol === 'USDC' && sep[0].decimals === 6 &&
      sep[1].address === '0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4' && sep[1].symbol === 'EURC' && sep[1].decimals === 6,
    JSON.stringify(sep));
  const base = approvalTokensForChain([], 'eip155:84532');
  check('Base Sepolia scan tokens = known USDC 0x036CbD53842c5426634e7929541eC2318f3dCF7e + EURC 0x808456652fdb597867f38412077A9182bf77359F',
    base.length === 2 && base[0].address === '0x036CbD53842c5426634e7929541eC2318f3dCF7e' && base[0].decimals === 6 &&
      base[1].address === '0x808456652fdb597867f38412077A9182bf77359F' && base[1].symbol === 'EURC' && base[1].decimals === 6,
    JSON.stringify(base));
  check('mainnet scan tokens = tracked only (no known list on mainnet)', JSON.stringify(approvalTokensForChain([USDC_MAINNET], MAINNET)) === JSON.stringify(mainnetTokens) && knownTokensForChain(MAINNET).length === 0);
  check('known list addresses are EIP-55 checksummed', Object.values(KNOWN_TEST_NETWORK_TOKENS).flat().every((t) => getAddress(t.assetId.reference) === t.assetId.reference));
  check('known tokens carry their own CAIP-2 chain', Object.entries(KNOWN_TEST_NETWORK_TOKENS).every(([chain, list]) => list.every((t) => t.assetId.chainId === chain && t.assetId.namespace === 'erc20')));
  const trackedSepUsdc = { ...USDC_MAINNET, assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238' }, symbol: 'MyUSDC' };
  const merged = approvalTokensForChain([trackedSepUsdc], SEPOLIA);
  check('a tracked entry for a known contract is not scanned twice (tracked wins)', merged.length === 2 && merged[0].symbol === 'MyUSDC');
  // Notes: never tell the user to configure an indexer that is configured.
  const nftOn = { nftIndexerConfigured: true };
  check('empty state with an NFT indexer configured never asks to configure one',
    !/configure an NFT indexer/i.test(nothingToCheckNote({ testnet: true, ...nftOn })) && !/configure an NFT indexer/i.test(nothingToCheckNote({ testnet: false, ...nftOn })));
  check('empty state without an NFT indexer points at Settings → Networks → NFT indexer', /Settings → Networks → NFT indexer/.test(nothingToCheckNote({ testnet: true, nftIndexerConfigured: false })) && /Settings → Networks → NFT indexer/.test(nothingToCheckNote({ testnet: false, nftIndexerConfigured: false })));
  // Tokens are tracked per network since phase 13 item 1, so every network's
  // empty state offers Manage tokens and the test-network note no longer
  // claims tracked tokens are mainnet assets.
  check('test-network empty state offers Manage tokens (tokens are per network now)', /Manage tokens/.test(nothingToCheckNote({ testnet: true, nftIndexerConfigured: false })) && /Manage tokens/.test(nothingToCheckNote({ testnet: true, nftIndexerConfigured: true })));
  check('no approvals copy says tracked tokens are mainnet assets',
    ![approvalsScopeNote(true), approvalsScopeNote(false), nothingToCheckNote({ testnet: true, nftIndexerConfigured: true }), testnetTokensNote('Base Sepolia', knownTokenRefsForChain('eip155:84532')), testnetTokensNote('X', [])].some((t) => /mainnet assets|hidden on test networks/.test(t)));
  check('the Approvals screen offers Manage tokens on every network and scans the active chain\'s list',
    (() => { const src = readFileSync(new URL('../src/screens/ApprovalsScreen.tsx', import.meta.url), 'utf8'); return !src.includes('{!evmChain.testnet ? (\n              <Button title="Manage tokens"') && src.includes('listTokens(evmChain.caip2)'); })());
  const tnote = testnetTokensNote('Ethereum Sepolia', knownTokenRefsForChain(SEPOLIA));
  check('test-network note names the known tokens and addresses, not the NFT indexer', /USDC, EURC/.test(tnote) && tnote.includes('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238') && !/NFT indexer/.test(tnote) && /even if you do not track them/.test(tnote), tnote);
  check('scope note on a test network mentions Permit2 honestly', /Permit2/.test(approvalsScopeNote(true)) && approvalsScopeNote(false).startsWith('Only tokens you track'));
  const nft = (contract, spam, name) => ({
    contract, tokenId: 1n, standard: 'erc721', balance: 1n, spam, collectionName: name, contractName: null,
    name: null, description: null, media: {}, tokenUri: null,
  });
  const { collections, spamSkipped } = collectionsFromNfts([
    nft(COLL, false, 'Test Collection'),
    nft(COLL, false, 'Test Collection'),
    nft(DRAINER, true, 'FREE CLAIM'),
  ]);
  check('collections deduplicated, spam left out and counted', collections.length === 1 && collections[0].address === COLL && spamSkipped === 1);
}

// ---------------------------------------------------------------------------
// 2. Scan + live re-read
// ---------------------------------------------------------------------------

console.log('scan and live state:');
node = defaultNode();
node.logs = [
  // USDC: unlimited approval to ROUTER, still live.
  approvalLog(USDC, ROUTER, MAX_UINT256, HEAD - 100n, 1),
  // USDC: DRAINER logged 500 USDC in an OLDER window, then nothing — but the
  // live allowance is 0 (spent down without an Approval event).
  approvalLog(USDC, DRAINER, 500_000_000n, HEAD - 12_000n, 2),
  // USDT: logged 100 then re-approved to 40 later; live 25 (partly spent).
  approvalLog(USDT, DELEGATED, 100_000_000n, HEAD - 5_000n, 3),
  approvalLog(USDT, DELEGATED, 40_000_000n, HEAD - 4_000n, 4),
  // USDT: approved then revoked (latest log 0).
  approvalLog(USDT, ROUTER, 7n, HEAD - 3_000n, 5),
  approvalLog(USDT, ROUTER, 0n, HEAD - 2_000n, 6),
  // NFT collection: operator approval live; a second one revoked.
  operatorLog(COLL, MARKET, true, HEAD - 50n, 7),
  operatorLog(COLL, DRAINER, true, HEAD - 60n, 8),
  operatorLog(COLL, DRAINER, false, HEAD - 40n, 9),
  // Another owner's approval must never show up (owner topic filter).
  { ...approvalLog(USDC, ROUTER, 1n, HEAD - 10n, 10), topics: [APPROVAL_TOPIC, topicOf(DRAINER), topicOf(ROUTER)] },
];
node.allowances[allowanceKey(USDC, ROUTER)] = MAX_UINT256;
node.allowances[allowanceKey(USDC, DRAINER)] = 0n;
node.allowances[allowanceKey(USDT, DELEGATED)] = 25_000_000n;
node.operators[`${COLL}|${ME}|${MARKET}`.toLowerCase()] = true;
node.codes[ROUTER.toLowerCase()] = '0x6080604052';
node.codes[MARKET.toLowerCase()] = '0x60806040';
node.codes[DELEGATED.toLowerCase()] = '0xef0100' + DELEGATE_TARGET.slice(2);

calls = [];
const transport = approvalsTransport(RPC);
let scan = await startApprovalScan({ transport, owner: ME, chainCaip2: MAINNET, tokens: TOKENS, collections: COLLECTIONS, windows: 2 });
const getLogs = calls.filter((c) => c.method === 'eth_getLogs');
check('windows are 9,000 blocks', APPROVAL_WINDOW_BLOCKS === 9000n);
check('first window is the newest (head-8999..head)', BigInt(getLogs[0].params[0].toBlock) === HEAD && BigInt(getLogs[0].params[0].fromBlock) === HEAD - 8999n);
check('second window directly below the first', getLogs.some((c) => BigInt(c.params[0].toBlock) === HEAD - 9000n && BigInt(c.params[0].fromBlock) === HEAD - 17999n));
check('Approval filter = [topic0, owner topic], per token address', getLogs.some((c) => c.params[0].address === USDC.toLowerCase() && c.params[0].topics[0] === APPROVAL_TOPIC && c.params[0].topics[1] === topicOf(ME)));
check('ApprovalForAll filter on the collection', getLogs.some((c) => c.params[0].address === COLL.toLowerCase() && c.params[0].topics[0] === APPROVAL_FOR_ALL_TOPIC));
check('2 windows x 3 contracts = 6 log queries', getLogs.length === 6, String(getLogs.length));
check('range covers 18,000 blocks, nothing refused', scan.scannedFromBlock === HEAD - 17999n && scan.refused === null);
check('latest record per (token, spender): USDT/DELEGATED is the 40 USDT log', scan.erc20.find((r) => r.spender === DELEGATED)?.value === 40_000_000n);
check('another owner\'s Approval log never discovered', scan.erc20.length === 4, String(scan.erc20.length));
check('operator latest record wins (DRAINER revoked)', scan.operators.find((r) => r.operator === DRAINER)?.approved === false);
check('scanned-range note names the blocks and an approximate duration', scannedRangeNote(scan).includes(`${HEAD - 17999n}–${HEAD}`) && scannedRangeNote(scan).includes('the last 18,000 blocks') && scannedRangeNote(scan).includes('about 3 days'), scannedRangeNote(scan));

calls = [];
let items = await readLiveApprovals(transport, scan);
check('every discovered pair re-read live (4 allowance + 2 isApprovedForAll eth_calls)', calls.filter((c) => c.method === 'eth_call').length === 6);
let part = partitionApprovals(items);
const byKey = (list, contract, who) => list.find((i) => i.contract === contract && (i.kind === 'erc20' ? i.spender : i.operator) === who);
const usdcRouter = byKey(part.active, USDC, ROUTER);
check('unlimited USDC approval is active and shown "Unlimited USDC"', usdcRouter && describeApprovalAmount(usdcRouter, false) === 'Unlimited USDC' && isUnlimitedNow(usdcRouter));
const usdtDelegated = byKey(part.active, USDT, DELEGATED);
check('live allowance overrides the logged value (25, not 40)', usdtDelegated && usdtDelegated.loggedValue === 40_000_000n && describeApprovalAmount(usdtDelegated, false) === '25 USDT');
check('operator approval active with the whole-collection wording', byKey(part.active, COLL, MARKET) && describeApprovalAmount(byKey(part.active, COLL, MARKET), false) === 'Can transfer ALL your items in this collection');
check('3 active approvals', part.active.length === 3, String(part.active.length));
check('3 in the revoked section (logged revoke, used-up, operator revoked)', part.revoked.length === 3 && part.unconfirmed.length === 0);
check('USDC/DRAINER: logged 500 but live 0 -> revoked section, "used up" reason', byKey(part.revoked, USDC, DRAINER) && /used up/.test(revokedReason(byKey(part.revoked, USDC, DRAINER))));
check('USDT/ROUTER logged revoke -> "Revoked"', revokedReason(byKey(part.revoked, USDT, ROUTER)) === 'Revoked');
check('Tether zero-first note on USDT items only', zeroFirstNoteFor(usdtDelegated) === ZERO_FIRST_NOTE && zeroFirstNoteFor(usdcRouter) === null);
check('zero-first note never on Sepolia', zeroFirstNoteFor({ ...usdtDelegated, chainCaip2: SEPOLIA }) === null);

// Formatting
check('exact amount in token decimals with grouping', formatAllowance(1_234_567_890_123n, 6, 'USDC', false) === '1,234,567.890123 USDC');
check('MAX-1 is NOT "unlimited" (no invented threshold)', formatAllowance(MAX_UINT256 - 1n, 6, 'USDC', false).startsWith('115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457,584,007,913,129.639934'));
check('Hide amounts masks finite allowances', formatAllowance(5_000_000n, 6, 'USDC', true) === '•••• USDC');
check('Hide amounts never hides "Unlimited"', formatAllowance(MAX_UINT256, 6, 'USDC', true) === 'Unlimited USDC');

// Failed live read: shown as could-not-confirm, never as active, logged value labeled.
node.allowanceRevert.add(USDT.toLowerCase());
items = await readLiveApprovals(transport, scan);
part = partitionApprovals(items);
const unconf = byKey(part.unconfirmed, USDT, DELEGATED);
check('failed allowance() read -> "could not confirm", not active', unconf && !byKey(part.active, USDT, DELEGATED));
check('could-not-confirm shows the logged value labeled as such', /could not be read \(last logged: 40 USDT\)/.test(describeApprovalAmount(unconf, false)), describeApprovalAmount(unconf, false));
node.allowanceRevert.clear();

// Phase 24 (the masked-amount follow-up to pass p24-solhist finding 1): a
// masked allowance ("•••• USDC") was spoken "4 Bullet USDC". The screen's
// Row value and the card's amount Text now speak it "(amount hidden) USDC"
// through a11y.ts maskedSpokenProps, only when masked.
{
  const a11y = await import('../src/a11y.ts');
  const masked = describeApprovalAmount(unconf, true);
  const finite = formatAllowance(5_000_000n, 6, 'USDC', true);
  const spokenFinite = a11y.maskedSpokenProps(finite).accessibilityLabel;
  const spokenUnconf = a11y.maskedSpokenProps(masked).accessibilityLabel;
  check('Hide amounts: a masked allowance is spoken "(amount hidden) USDC", never "••••"',
    spokenFinite === '(amount hidden) USDC' && !spokenFinite.includes('••••'), spokenFinite);
  check('…the could-not-confirm line speaks its masked logged value the same way',
    spokenUnconf === 'Current allowance could not be read (last logged: (amount hidden) USDT)', spokenUnconf);
  check('…"Unlimited" (never masked) and every unmasked amount get no label of their own',
    Object.keys(a11y.maskedSpokenProps(formatAllowance(MAX_UINT256, 6, 'USDC', true))).length === 0 &&
      Object.keys(a11y.maskedSpokenProps(formatAllowance(5_000_000n, 6, 'USDC', false))).length === 0 &&
      Object.keys(a11y.maskedSpokenProps(describeApprovalAmount(unconf, false))).length === 0);
  const HERE0 = dirname(fileURLToPath(import.meta.url));
  const screen = readFileSync(join(HERE0, '..', 'src', 'screens', 'ApprovalsScreen.tsx'), 'utf8');
  // The Row hands the value's speech to the shared row (src/ui/DetailRow.tsx),
  // which spreads valueSpoken on the value; check-ui-pieces.mjs draws it.
  const ROW = "valueSpoken={value === '—' ? { accessibilityLabel: 'not available' } : maskedSpokenProps(value)}";
  const CARD = '{...maskedSpokenProps(describeApprovalAmount(item, hideAmounts))}';
  const pin = (src) => src.includes("import { maskedSpokenProps } from '../a11y';") && src.includes(ROW) && src.includes(CARD);
  check('ApprovalsScreen speaks the masked allowance through maskedSpokenProps on the Row value and the card amount (source)', pin(screen));
  check('…mutant caught: the Row value without the helper',
    !pin(screen.replace(ROW, "valueSpoken={value === '—' ? { accessibilityLabel: 'not available' } : {}}")));
  check('…mutant caught: the card amount without the helper', !pin(screen.replace(CARD, '')));
}

// ---------------------------------------------------------------------------
// 3. Endpoint depth refusal (publicnode-like)
// ---------------------------------------------------------------------------

console.log('endpoint depth refusal:');
node.depth = 10_000n;
scan = await startApprovalScan({ transport, owner: ME, chainCaip2: MAINNET, tokens: TOKENS, collections: COLLECTIONS });
check('newest window scanned, second refused', scan.scannedFromBlock === HEAD - 8999n && scan.refused?.fromBlock === HEAD - 17999n);
check('refusal message carried verbatim', scan.refused?.message.includes('Archive requests require a personal token'));
check('newer results kept (USDC/ROUTER found)', scan.erc20.some((r) => r.spender === ROUTER && r.token === USDC));
check('approval in the refused range NOT invented (USDC/DRAINER at head-12000 absent)', !scan.erc20.some((r) => r.spender === DRAINER));
const note = refusedNote(scan);
check('refused note says older approvals are not shown and points to Settings', /NOT shown/.test(note) && /Settings → Networks → Network endpoints/.test(note));
// F4: the endpoint's code and first sentence only — no link, no advertisement.
check('refused note keeps the JSON-RPC code and first sentence', note.includes('JSON-RPC error -32602: Archive requests require a personal token'), note);
check('refused note drops the provider advertisement and URL', !/allnodes|https?:|get one at/i.test(note), note);
check('without another default endpoint the note does not offer one', !/another built-in endpoint/.test(note));
check('with another default endpoint the note offers it', /another built-in endpoint below/.test(refusedNote(scan, { alternateAvailable: true })));
const before = scan.scannedFromBlock;
scan = await extendApprovalScan(scan, { transport });
check('extending against the same endpoint stays refused, range unchanged', scan.scannedFromBlock === before && scan.refused !== null);
// "Search older with another endpoint": the refused window is re-run
// through another default candidate that serves older logs.
{
  const archive = async (method, params) => {
    const saved = node.depth;
    node.depth = null; // this endpoint keeps full history
    try {
      return rpcResult(method, params);
    } catch (e) {
      throw new Error(e.message);
    } finally {
      node.depth = saved;
    }
  };
  const elsewhere = await extendApprovalScan(scan, { transport: archive });
  check('alternate endpoint: the refused window is searched again from the same block', elsewhere.refused === null && elsewhere.scannedFromBlock < before);
  check('alternate endpoint: the older approval is now found (USDC/DRAINER at head-12000)', elsewhere.erc20.some((r) => r.spender === DRAINER && r.token === USDC));
  check('alternate notes', SEARCH_OLDER_ELSEWHERE_TITLE === 'Search older with another endpoint' && /another built-in endpoint \(b\.example\)/.test(alternateSearchNote('b.example', false)) && /also refused/.test(alternateSearchNote('b.example', true)));
}
// Phase 25 polish (pass p25-emu1 finding 4): Sepolia's Pocket default
// refuses a window larger than 5,000 blocks with its own limit in the text
// (read live 2026-11-09: 9,000 refused, 5,000 and 5,001 served, also 20,000
// and 60,000 blocks behind the head). The refused range is asked once more
// with windows of that size, and the scan keeps the smaller size.
{
  const POCKET_TEXT = 'query block range exceeds server limit, narrow your filter: 5000';
  const pocketLike = (limit, { refuseAll = false } = {}) => {
    const log = [];
    const tp = async (method, params) => {
      if (method === 'eth_getLogs') {
        log.push(params[0]);
        const span = BigInt(params[0].toBlock) - BigInt(params[0].fromBlock) + 1n;
        // Thrown exactly as simulationTransport throws a JSON-RPC error.
        if (refuseAll || span > limit) throw new Error(`RPC error -32602: ${POCKET_TEXT} (eth_getLogs)`);
      }
      const saved = node.depth;
      node.depth = null; // this endpoint serves older logs (as Pocket did)
      try {
        return rpcResult(method, params);
      } finally {
        node.depth = saved;
      }
    };
    return { tp, log };
  };
  const spanOf = (f) => BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n;
  const { tp, log } = pocketLike(5_000n);
  const elsewhere = await extendApprovalScan(scan, { transport: tp });
  check('window limit: the alternate search now succeeds on a 5,000-block endpoint',
    elsewhere.refused === null && elsewhere.scannedFromBlock === before - 40_000n && elsewhere.windowBlocks === 5_000n,
    `${elsewhere.scannedFromBlock} ${elsewhere.windowBlocks} ${elsewhere.refused?.message}`);
  check('window limit: one round at 9,000 blocks (refused), then every query at 5,000',
    log.length === 3 + 8 * 3 && log.slice(0, 3).every((f) => spanOf(f) === 9_000n)
    && log.slice(3).every((f) => spanOf(f) === 5_000n), String(log.length));
  check('window limit: the narrowed retry starts at the refused window\'s top block',
    log.length > 3 && BigInt(log[3].toBlock) === before - 1n && BigInt(log[3].fromBlock) === before - 5_000n);
  check('window limit: the older approval is found through the narrowed windows (USDC/DRAINER at head-12000)',
    elsewhere.erc20.some((r) => r.spender === DRAINER && r.token === USDC));
  check('window limit: the retried range keeps one record per (token, spender)',
    elsewhere.erc20.filter((r) => r.spender === DRAINER).length === 1);
  const { tp: tp2, log: log2 } = pocketLike(5_000n);
  const further = await extendApprovalScan(elsewhere, { transport: tp2 });
  check('window limit: a later step keeps 5,000-block windows (no 9,000 query, no retry)',
    log2.length === 8 * 3 && log2.every((f) => spanOf(f) === 5_000n) && further.scannedFromBlock === before - 80_000n);
  const { tp: tp3, log: log3 } = pocketLike(5_000n, { refuseAll: true });
  const refusedAgain = await extendApprovalScan(scan, { transport: tp3 });
  check('window limit: only ONE retry — a refused narrowed window stops the step',
    log3.length === 6 && refusedAgain.refused !== null && refusedAgain.refused.fromBlock === before - 5_000n
    && refusedAgain.scannedFromBlock === before && refusedAgain.refused.message.includes(POCKET_TEXT));
  // A depth refusal (no stated size limit) is never retried with smaller windows.
  const depthLog = [];
  const depthOnly = async (method, params) => {
    if (method === 'eth_getLogs') {
      depthLog.push(params[0]);
      throw new Error('RPC error 4444: pruned history unavailable (eth_getLogs)');
    }
    return rpcResult(method, params);
  };
  const pruned = await extendApprovalScan(scan, { transport: depthOnly });
  check('window limit: a pruned-history refusal is not retried (one window asked)',
    depthLog.length === 3 && depthLog.every((f) => spanOf(f) === 9_000n) && pruned.refused !== null && pruned.windowBlocks === undefined);
}
// Which candidate is "another": after the current one first, never around an override.
{
  const list = ['https://a.example', 'https://b.example', 'https://c.example'];
  check('other candidates: after the current first, then before', JSON.stringify(otherDefaultCandidates(list, 'https://b.example', false)) === JSON.stringify(['https://c.example', 'https://a.example']));
  check('other candidates: none around a user override', otherDefaultCandidates(list, 'https://b.example', true).length === 0);
  check('other candidates: a single default has no alternative', otherDefaultCandidates(['https://only.example'], 'https://only.example', false).length === 0);
  const probeFetch = async (url) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: url.startsWith('https://c.') ? '0x5' : '0x1' }),
  });
  const alt = await findAlternateDefaultUrl({ kind: 'evm-jsonrpc', chainId: MAINNET, defaultUrls: list }, 'https://a.example', false, { fetchFn: probeFetch });
  check('alternate: the first other candidate that proves the same chain', alt === 'https://b.example', String(alt));
  const wrongChainOnly = await findAlternateDefaultUrl({ kind: 'evm-jsonrpc', chainId: MAINNET, defaultUrls: ['https://a.example', 'https://c.example'] }, 'https://a.example', false, { fetchFn: probeFetch });
  check('alternate: a candidate answering for another chain is never used', wrongChainOnly === null);
}
node.depth = 0n;
await checkRejects('unusable endpoint (head unreadable) throws', () => startApprovalScan({ transport: async () => 'nope', owner: ME, chainCaip2: MAINNET, tokens: TOKENS, collections: [] }), /malformed/);
const none = await startApprovalScan({ transport, owner: ME, chainCaip2: MAINNET, tokens: TOKENS, collections: [] });
check('nothing scannable -> "No blocks could be searched yet."', scannedRangeNote(none) === 'No blocks could be searched yet.' && none.refused !== null);
node.depth = null;

// Whole-history exhaustion on a short chain
{
  const short = defaultNode();
  short.head = 12_000n;
  node = short;
  const s = await startApprovalScan({ transport, owner: ME, chainCaip2: SEPOLIA, tokens: [], collections: COLLECTIONS });
  check('scan reaching block 0 is marked exhausted', s.exhausted && s.scannedFromBlock === 0n && /whole history/.test(scannedRangeNote(s)));
}

// F1 end to end: on Sepolia the known USDC is scanned, so the live
// effectively-unlimited USDC → Permit2 allowance a Uniswap swap leaves
// behind is listed as active (Permit2: one CREATE2 address on every chain,
// engine activity-decode.ts).
{
  node = defaultNode();
  node.chainId = '0xaa36a7';
  const SEP_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
  node.logs = [approvalLog(SEP_USDC, PERMIT2, MAX_UINT256, HEAD - 40_000n, 40)];
  node.allowances[allowanceKey(SEP_USDC, PERMIT2)] = MAX_UINT256;
  const tokens = approvalTokensForChain([USDC_MAINNET], SEPOLIA);
  const s = await startApprovalScan({ transport, owner: ME, chainCaip2: SEPOLIA, tokens, collections: [] });
  const live = partitionApprovals(await readLiveApprovals(transport, s));
  const permit2 = live.active.find((i) => i.kind === 'erc20' && i.spender === PERMIT2);
  check('Sepolia: the USDC → Permit2 allowance is found through the known token list', permit2 !== undefined && permit2.contract === SEP_USDC);
  check('…and shown as "Unlimited USDC" (live allowance = max uint256)', permit2 && isUnlimitedNow(permit2) && describeApprovalAmount(permit2, false) === 'Unlimited USDC');
  check('…within the default 72,000-block step (40,000 blocks back)', s.scannedFromBlock <= HEAD - 40_000n);
}

// Phase 25 polish (the honesty-half follow-up): an operator approval on ENS's
// pinned .eth registry is titled as the gallery titles it, "ENS names (ENSv2
// .eth registry)", not the indexer's "Unnamed collection". Only that contract
// on Ethereum Sepolia; a look-alike, or the same address on another network,
// keeps the title it was given.
{
  node = defaultNode();
  node.chainId = '0xaa36a7';
  const REGISTRY = getAddress(ENS_V2_SEPOLIA.ethRegistry);
  const lookAlike = getAddress((REGISTRY.slice(0, -1) + (REGISTRY.slice(-1).toLowerCase() === '4' ? '5' : '4')).toLowerCase());
  const ENS_TITLE = 'ENS names (ENSv2 .eth registry)';
  node.logs = [operatorLog(REGISTRY, MARKET, true, HEAD - 50n, 71), operatorLog(lookAlike, MARKET, true, HEAD - 60n, 72)];
  node.operators[`${REGISTRY}|${ME}|${MARKET}`.toLowerCase()] = true;
  node.operators[`${lookAlike}|${ME}|${MARKET}`.toLowerCase()] = true;
  const unnamed = (a) => `Unnamed collection (${a.slice(0, 6)}…${a.slice(-4)})`;
  const ownedOf = (contract) => ({ contract, tokenId: 1n, standard: 'erc1155', balance: 1n, name: null, description: null, collectionName: null, contractName: null, contractSymbol: null, tokenUri: null, metadataMissing: false, media: {}, spam: null });
  // What ApprovalsScreen builds today (no network passed): the indexer's titles.
  const fromScreen = collectionsFromNfts([ownedOf(REGISTRY), ownedOf(lookAlike)]).collections;
  const scanFor = async (chainCaip2) => startApprovalScan({ transport, owner: ME, chainCaip2, tokens: [], collections: fromScreen, windows: 1 });
  const sepItems = await readLiveApprovals(transport, await scanFor(SEPOLIA));
  const reg = sepItems.find((i) => i.contract.toLowerCase() === REGISTRY.toLowerCase());
  const look = sepItems.find((i) => i.contract.toLowerCase() === lookAlike.toLowerCase());
  check('Approvals: the ENS .eth registry\'s operator approval is titled "ENS names (ENSv2 .eth registry)" on Sepolia',
    reg?.title === ENS_TITLE, reg?.title);
  check('…a look-alike one hex digit off keeps "Unnamed collection"', look?.title === unnamed(lookAlike), look?.title);
  const mainItems = await readLiveApprovals(transport, await scanFor(MAINNET));
  check('…the same address on mainnet keeps "Unnamed collection"',
    mainItems.find((i) => i.contract.toLowerCase() === REGISTRY.toLowerCase())?.title === unnamed(REGISTRY));
  check('collectionsFromNfts with the network titles the registry as the gallery does',
    collectionsFromNfts([ownedOf(REGISTRY)], SEPOLIA).collections[0]?.title === ENS_TITLE
    && collectionsFromNfts([ownedOf(REGISTRY)]).collections[0]?.title === unnamed(REGISTRY));
  check('the Approvals title is the gallery\'s own i18n entry (nft.ens.collection)',
    reg?.title === (await import('../src/i18n/index.ts')).t('nft.ens.collection'));
}

// ---------------------------------------------------------------------------
// 4. Revoke: calldata, quote, gate, sign + broadcast
// ---------------------------------------------------------------------------

console.log('revoke:');
node = defaultNode();
node.allowances[allowanceKey(USDC, ROUTER)] = MAX_UINT256;
node.operators[`${COLL}|${ME}|${MARKET}`.toLowerCase()] = true;
node.logs = [approvalLog(USDC, ROUTER, MAX_UINT256, HEAD - 1n, 11), operatorLog(COLL, MARKET, true, HEAD - 2n, 12)];
scan = await startApprovalScan({ transport, owner: ME, chainCaip2: MAINNET, tokens: TOKENS, collections: COLLECTIONS, windows: 1 });
items = await readLiveApprovals(transport, scan);
const erc20Item = items.find((i) => i.kind === 'erc20');
const opItem = items.find((i) => i.kind === 'operator');
check('ERC-20 revoke calldata == ethers approve(spender, 0)', toHex(revokeCalldata(erc20Item)) === erc20Iface.encodeFunctionData('approve', [ROUTER, 0n]));
check('operator revoke calldata == ethers setApprovalForAll(operator, false)', toHex(revokeCalldata(opItem)) === nftIface.encodeFunctionData('setApprovalForAll', [MARKET, false]));
check('preview line for an ERC-20 revoke', describeAssetChanges([revokeAssetChange(erc20Item)], {}, { nativeSymbol: 'ETH', hidden: false })[0]?.text.startsWith('Approval revoked: 0x5aAe…eAed may no longer spend'));
check('preview line for an operator revoke', describeAssetChanges([revokeAssetChange(opItem)], {}, { nativeSymbol: 'ETH', hidden: false })[0]?.text === 'Approval revoked: 0xD122…9aDb may no longer transfer your NFTs in 0x57f1…eA85');

const rq = await prepareRevoke({ url: RPC, from: ME, item: erc20Item, expectedCaip2: MAINNET });
check('quote targets the token contract with value 0 and the revoke calldata', rq.quote.to === USDC && rq.quote.amount === 0n && toHex(rq.quote.data) === toHex(revokeCalldata(erc20Item)));
check('eth_call gate ran and passed (true word)', rq.quote.simulation.ok && rq.returnedFalse === false);
check('fee = gas x maxFee (45056 x 3 gwei)', rq.quote.fee === 45056n * 3n * GWEI);

node.approveResult = word(0n);
const rqFalse = await prepareRevoke({ url: RPC, from: ME, item: erc20Item, expectedCaip2: MAINNET });
check('approve() returning false blocks like a revert', rqFalse.returnedFalse === true);
node.approveResult = '0x';
const rqEmpty = await prepareRevoke({ url: RPC, from: ME, item: erc20Item, expectedCaip2: MAINNET });
check('Tether-style empty return data passes', rqEmpty.returnedFalse === false && rqEmpty.quote.simulation.ok);
node.approveResult = word(1n);
const rqOp = await prepareRevoke({ url: RPC, from: ME, item: opItem, expectedCaip2: MAINNET });
check('operator revoke: returnedFalse never applies', rqOp.returnedFalse === false && rqOp.quote.to === COLL);

await checkRejects('chain mismatch refused before any quote', () => prepareRevoke({ url: RPC, from: ME, item: erc20Item, expectedCaip2: SEPOLIA }), /eip155:1, but the wallet is on eip155:11155111/);
await checkRejects('another account refused', () => prepareRevoke({ url: RPC, from: DRAINER, item: erc20Item, expectedCaip2: MAINNET }), /different account/);
node.chainId = '0xaa36a7';
await checkRejects('endpoint on the wrong chain refused (prepareEvmSend check)', () => prepareRevoke({ url: RPC, from: ME, item: erc20Item, expectedCaip2: MAINNET }), /chain id 11155111, expected 1/);
node.chainId = '0x1';

const sent = await sendRevoke(RPC, signer, rq, 'https://etherscan.io/tx/');
const tx = Transaction.from(lastRawTx);
check('raw tx: to = token contract', tx.to === USDC, tx.to);
check('raw tx: value 0', tx.value === 0n);
check('raw tx: calldata decodes to approve(ROUTER, 0)', (() => { const d = erc20Iface.decodeFunctionData('approve', tx.data); return d[0] === ROUTER && d[1] === 0n; })());
check('raw tx: recovered sender is the wallet', tx.from === ME, tx.from);
check('raw tx: chain id 1, nonce 7, type 2, quoted fees and gas', tx.chainId === 1n && tx.nonce === 7 && tx.type === 2 && tx.maxFeePerGas === rq.quote.maxFeePerGas && tx.gasLimit === 45056n);
check('success: txid + etherscan link', sent.txid === '0x' + 'cd'.repeat(32) && sent.explorerUrl === `https://etherscan.io/tx/${sent.txid}`);

lastRawTx = null;
await sendRevoke(RPC, signer, rqOp, 'https://etherscan.io/tx/');
const txOp = Transaction.from(lastRawTx);
check('operator raw tx decodes to setApprovalForAll(MARKET, false) on the collection', (() => { const d = nftIface.decodeFunctionData('setApprovalForAll', txOp.data); return txOp.to === COLL && d[0] === MARKET && d[1] === false && txOp.from === ME; })());

// ---------------------------------------------------------------------------
// 5. Address tags and contacts display
// ---------------------------------------------------------------------------

console.log('tags and contacts:');
node = defaultNode();
node.codes[ROUTER.toLowerCase()] = '0x6080604052';
node.codes[DELEGATED.toLowerCase()] = '0xef0100' + DELEGATE_TARGET.slice(2);
const tags = await classifyAddresses(transport, [ROUTER, DRAINER, DELEGATED, ROUTER.toLowerCase()]);
check('contract tag', tags[ROUTER.toLowerCase()] === 'contract');
check('EOA tag', tags[DRAINER.toLowerCase()] === 'EOA');
check('EIP-7702 delegated EOA tag', tags[DELEGATED.toLowerCase()] === 'delegated EOA');
const failing = await classifyAddresses(async () => { throw new Error('down'); }, [ROUTER]);
check('failed lookup -> no tag (null), never guessed', failing[ROUTER.toLowerCase()] === null);

const contacts = [{ networkId: MAINNET, name: 'Uniswap router', address: ROUTER, createdAt: '' }];
const exact = spenderDisplay(MAINNET, ROUTER.toLowerCase(), contacts, tags);
check('exact contact match (case-insensitive) -> name WITH full address, no tag', exact.name === 'Uniswap router' && exact.address === ROUTER.toLowerCase() && exact.tag === null);
const near = spenderDisplay(MAINNET, '0x5aae' + '0'.repeat(32) + 'eaed', contacts, {});
check('look-alike address never labeled with the contact name', near.name === null, JSON.stringify(near));
check('Sepolia contact never labels a mainnet spender', spenderDisplay(SEPOLIA, ROUTER, contacts, tags).name === null);
const plain = spenderDisplay(MAINNET, DELEGATED, contacts, tags);
check('non-contact -> full address + code tag', plain.name === null && plain.address === DELEGATED && plain.tag === 'delegated EOA');

// ---------------------------------------------------------------------------
// 6. Risk lines
// ---------------------------------------------------------------------------

console.log('risk lines:');
check('approve selector derived from the engine = ethers', ERC20_APPROVE_SELECTOR_HEX === SEL.approve);
check('setApprovalForAll selector from the engine = ethers', SET_APPROVAL_FOR_ALL_SELECTOR_HEX === SEL.setApprovalForAll);
{
  const unlimitedData = erc20Iface.encodeFunctionData('approve', [ROUTER, MAX_UINT256]);
  const changes = approvalChangesFromCalldata(USDC, ME, unlimitedData);
  check('calldata decode: unlimited approve', changes.length === 1 && changes[0].type === 'erc20-approval' && changes[0].unlimited && changes[0].spender === ROUTER);
  check('calldata decode: finite approve is not unlimited', approvalChangesFromCalldata(USDC, ME, erc20Iface.encodeFunctionData('approve', [ROUTER, 5n]))[0].unlimited === false);
  check('calldata decode: setApprovalForAll(true)', approvalChangesFromCalldata(COLL, ME, nftIface.encodeFunctionData('setApprovalForAll', [MARKET, true]))[0]?.approved === true);
  check('calldata decode: trailing bytes -> nothing decoded', approvalChangesFromCalldata(USDC, ME, unlimitedData + '00').length === 0);
  check('calldata decode: dirty address word -> nothing', approvalChangesFromCalldata(USDC, ME, SEL.approve + 'ff'.repeat(12) + ROUTER.slice(2).toLowerCase() + 'ff'.repeat(32)).length === 0);
  check('calldata decode: non-bool flag -> nothing', approvalChangesFromCalldata(COLL, ME, SEL.setApprovalForAll + word(BigInt(MARKET)).slice(2) + word(2n).slice(2)).length === 0);

  // Calldata-only (no endpoint): the unlimited warning still appears.
  const offline = await gatherRiskFacts({ url: null, wallet: ME, to: USDC, data: unlimitedData, chainCaip2: MAINNET, trackedTokens: [] });
  const offLines = computeRiskLines(offline);
  check('no endpoint: unlimited-approval warning from calldata alone', offLines.length === 1 && offLines[0].type === 'unlimited-approval' && offLines[0].tone === 'warning');

  // Preview changes take precedence over calldata decoding.
  const pre = await gatherRiskFacts({ url: null, wallet: ME, to: USDC, data: unlimitedData, assetChanges: [], chainCaip2: MAINNET, trackedTokens: [] });
  check('preview changes ([]) take precedence over calldata', computeRiskLines(pre).length === 0);

  const opFacts = await gatherRiskFacts({ url: null, wallet: ME, to: COLL, data: nftIface.encodeFunctionData('setApprovalForAll', [MARKET, true]), chainCaip2: MAINNET, trackedTokens: [] });
  check('operator approval warning', computeRiskLines(opFacts).some((l) => l.type === 'operator-approval' && l.tone === 'warning'));
}

// Network-backed facts
node = defaultNode();
node.codes[ROUTER.toLowerCase()] = '0x6080604052';
node.codes[DELEGATED.toLowerCase()] = '0xef0100' + DELEGATE_TARGET.slice(2);
{
  const facts = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DELEGATED, chainCaip2: MAINNET, trackedTokens: [] });
  const lines = computeRiskLines(facts);
  check('delegated EOA -> notice naming the delegate', lines.some((l) => l.type === 'delegated-eoa' && l.tone === 'notice' && l.text.includes(getAddress(DELEGATE_TARGET))));
  check('delegated EOA -> no second class line repeating it', !lines.some((l) => l.type === 'recipient-class'));
  check('no tokens and no indexer -> no search, but an honest "could not be checked" line', facts.firstInteraction === undefined && !calls.some((c) => c.method === 'eth_getLogs' && Array.isArray(c.params[0].address)) && lines.some((l) => l.type === 'first-interaction-unchecked' && /could not be checked/.test(l.text) && /history indexer/.test(l.text)), lines.map((l) => l.text).join(' | '));
}
{
  const facts = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, data: '0xa9059cbb' + '00'.repeat(64), chainCaip2: MAINNET, trackedTokens: [] });
  check('calldata to an address with no code -> warning', computeRiskLines(facts).some((l) => l.type === 'no-code-recipient-with-calldata' && l.tone === 'warning'));
  const plainSend = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: [] });
  const plainLines = computeRiskLines(plainSend);
  check('plain ETH send to an EOA -> no warnings, only notices', plainLines.every((l) => l.tone === 'notice'));
  check('plain ETH send to an EOA -> the card still says what the recipient is', plainLines.some((l) => l.type === 'recipient-class' && /regular account with no contract code/.test(l.text) && l.text.includes(DRAINER)));
  const brokenClass = await gatherRiskFacts({ transport: async () => { throw new Error('down'); }, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: [] });
  check('classification failed -> a line saying it could not be checked (never silent)', computeRiskLines(brokenClass).some((l) => l.type === 'recipient-class' && /could not be checked on this endpoint/.test(l.text)));
}

// Contract age: archive unavailable -> never "new contract".
{
  node = defaultNode();
  node.codes[ROUTER.toLowerCase()] = '0x6080604052';
  node.deployedAt[ROUTER.toLowerCase()] = HEAD - 100n; // genuinely young
  node.depth = 64n; // publicnode-like: historical eth_getCode refused beyond 64 blocks
  const facts = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: MAINNET, trackedTokens: [] });
  check('archive refused -> contract age unknown, no "new contract" line', facts.contractAge === undefined && !computeRiskLines(facts).some((l) => l.type === 'new-contract'));
  check('class still known (contract) when only the age check failed', facts.recipientClass?.kind === 'contract');

  node.depth = null; // archive-capable endpoint
  const young = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: MAINNET, trackedTokens: [] });
  const youngLine = computeRiskLines(young).find((l) => l.type === 'new-contract');
  check('archive available + 100-block-old contract -> "new contract" warning', youngLine && youngLine.tone === 'warning' && /deployed only 100 blocks ago/.test(youngLine.text), youngLine?.text);
  check('age search bounded to the chain threshold (50,400 blocks)', NEW_CONTRACT_THRESHOLD_BLOCKS[MAINNET] === 50_400n && calls.some((c) => c.method === 'eth_getCode' && c.params[1] === '0x' + (HEAD - 50_400n).toString(16)));

  node.deployedAt[ROUTER.toLowerCase()] = HEAD - 60_000n; // older than the threshold
  const old = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: MAINNET, trackedTokens: [] });
  check('contract older than the threshold -> no "new contract" line', old.contractAge?.result.atOrBefore === true && !computeRiskLines(old).some((l) => l.type === 'new-contract'));

  // Base Sepolia: 7 days at 2-second blocks = 302,400 blocks (risk.ts).
  check('Base Sepolia threshold is 302,400 blocks (7 days of 2-second blocks)', NEW_CONTRACT_THRESHOLD_BLOCKS['eip155:84532'] === 302_400n && 7n * 86_400n / 2n === 302_400n);
  calls.length = 0;
  const baseOld = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: 'eip155:84532', trackedTokens: [] });
  check(
    'Base Sepolia: a 60,000-block-old contract (about 33 hours there) is still "new"',
    computeRiskLines(baseOld).some((l) => l.type === 'new-contract' && /deployed only 60000 blocks ago/.test(l.text)),
    JSON.stringify(computeRiskLines(baseOld).map((l) => l.text)),
  );
  check('Base Sepolia: age search starts 302,400 blocks back', calls.some((c) => c.method === 'eth_getCode' && c.params[1] === '0x' + (HEAD - 302_400n).toString(16)));

  // Arbitrum Sepolia (phase 14 integration): 7 days at the measured 0.25 s.
  check('Arbitrum Sepolia threshold is 2,419,200 blocks (7 days of 0.25-second blocks)',
    NEW_CONTRACT_THRESHOLD_BLOCKS['eip155:421614'] === 2_419_200n && (7n * 86_400n * 4n) === 2_419_200n);
  calls.length = 0;
  const arbYoung = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: 'eip155:421614', trackedTokens: [] });
  check('Arbitrum Sepolia: a 60,000-block-old contract (about 4 hours there) is still "new"',
    computeRiskLines(arbYoung).some((l) => l.type === 'new-contract' && /deployed only 60000 blocks ago/.test(l.text)),
    JSON.stringify(computeRiskLines(arbYoung).map((l) => l.text)));
  // The fake head (1,000,000) is below the threshold, so the search starts
  // at block 0 (risk.ts clamps head − threshold at 0) and not at 302,400 back.
  check('Arbitrum Sepolia: age search starts at max(0, head − 2,419,200) = block 0 here', HEAD < 2_419_200n &&
    calls.some((c) => c.method === 'eth_getCode' && c.params[1] === '0x0') && !calls.some((c) => c.method === 'eth_getCode' && c.params[1] === '0x' + (HEAD - 302_400n).toString(16)));
  check('Arbitrum Sepolia durations use 0.25 s blocks (72,000 blocks = about 5 hours; 2,419,200 = about 7 days)',
    approxDuration(72_000n, 'eip155:421614') === 'about 5 hours' && approxDuration(2_419_200n, 'eip155:421614') === 'about 7 days' &&
      approxDuration(72_000n, 'eip155:11155111') === 'about 10 days');

  const otherChain = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: 'eip155:999', trackedTokens: [] });
  check('chain without a threshold -> no age check at all', otherChain.contractAge === undefined);
}

// First interaction evidence rules.
{
  node = defaultNode();
  const TRACKED = [{ address: USDC, symbol: 'USDC' }];
  // Spoofed: zero-value Transfer naming me, and a non-zero one from a tx I did not send.
  node.logs = [
    transferLog(USDC, ME, DRAINER, 0n, HEAD - 10n, 20),
    transferLog(USDC, ME, DRAINER, 5n, HEAD - 20n, 21),
  ];
  node.txFrom[hash(21)] = ROUTER; // someone else sent it
  const spoofed = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: TRACKED });
  check('zero-value and foreign-sender Transfer logs are not evidence', spoofed.firstInteraction?.known === false && spoofed.firstInteraction.rejectedCandidates === 2);
  const notice = computeRiskLines(spoofed).find((l) => l.type === 'first-interaction-unknown');
  check('first-interaction notice names what was searched', notice && notice.tone === 'notice' && notice.text.includes('Searched: USDC transfers in blocks') && notice.text.includes(`the last 72,000 blocks`), notice?.text);
  const q = calls.find((c) => c.method === 'eth_getLogs' && c.params[0].topics[0] === TRANSFER_TOPIC);
  check('first-interaction query is contract-filtered with [Transfer, me, target]', q && q.params[0].address === USDC.toLowerCase() && q.params[0].topics[1] === topicOf(ME) && q.params[0].topics[2] === topicOf(DRAINER));

  // Genuine: non-zero transfer in a tx I sent.
  node.logs.push(transferLog(USDC, ME, DRAINER, 7n, HEAD - 30n, 22));
  node.txFrom[hash(22)] = ME;
  const real = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: TRACKED });
  check('confirmed earlier transfer -> known, no notice', real.firstInteraction?.known === true && !computeRiskLines(real).some((l) => l.type === 'first-interaction-unknown'));

  // Counterparty differs from `to` (token transfer): search uses the counterparty.
  calls = [];
  await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: USDC, counterparty: DRAINER, data: '0xa9059cbb' + '00'.repeat(64), chainCaip2: MAINNET, trackedTokens: TRACKED });
  check('token transfer: first-interaction searches the counterparty, not the token', calls.some((c) => c.method === 'eth_getLogs' && c.params[0].topics[2] === topicOf(DRAINER)));

  // Endpoint depth: the 72k lookback is refused, the 9k fallback answers.
  node.logs = [];
  node.depth = 10_000n;
  const shallow = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: TRACKED });
  const scanned = shallow.firstInteraction ? shallow.firstInteraction.scannedToBlock - shallow.firstInteraction.scannedFromBlock + 1n : null;
  check('refused 72k lookback falls back to a 9,000-block search', scanned === FIRST_INTERACTION_FALLBACK_BLOCKS, String(scanned));
  check('fallback notice states the smaller range', computeRiskLines(shallow).some((l) => l.text.includes('the last 9,000 blocks, about 30 hours')));
  node.depth = 0n;
  const blind = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: TRACKED });
  const blindLines = computeRiskLines(blind);
  check('every search refused -> no "first time" claim, an honest could-not-check line instead', blind.firstInteraction === undefined && !blindLines.some((l) => l.type === 'first-interaction-unknown') && blindLines.some((l) => l.type === 'first-interaction-unchecked' && /refused the token-transfer search/.test(l.text)), blindLines.map((l) => l.text).join(' | '));
  node.depth = null;

  const self = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ME, chainCaip2: MAINNET, trackedTokens: TRACKED });
  check('self-send -> no first-interaction search', self.firstInteraction === undefined);
}

// F2 (phase 11 item 6): risk checks on test networks.
{
  // (a) Contract age when the endpoint refuses the 50,400-block depth.
  node = defaultNode();
  node.chainId = '0xaa36a7';
  node.codes[ROUTER.toLowerCase()] = '0x6080604052';
  node.deployedAt[ROUTER.toLowerCase()] = HEAD - 150n; // the emulator case: about 150 blocks old
  node.depth = 256n; // pruned beyond 256 blocks
  calls = [];
  const young = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: SEPOLIA, trackedTokens: [] });
  const youngLines = computeRiskLines(young);
  check('pruned endpoint: the shallow probe finds a 150-block-old contract -> "new contract" warning',
    youngLines.some((l) => l.type === 'new-contract' && l.tone === 'warning' && /deployed only 150 blocks ago/.test(l.text)), youngLines.map((l) => l.text).join(' | '));
  check('pruned endpoint: the full-depth search was tried first',
    calls.some((c) => c.method === 'eth_getCode' && c.params[1] === '0x' + (HEAD - 50_400n).toString(16)));
  check('pruned endpoint: the search then ran inside the served depth (256 blocks)',
    calls.some((c) => c.method === 'eth_getCode' && c.params[1] === '0x' + (HEAD - 256n).toString(16)));

  node.deployedAt[ROUTER.toLowerCase()] = HEAD - 5_000n; // older than the served depth
  const atLeast = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: SEPOLIA, trackedTokens: [] });
  const atLeastLine = computeRiskLines(atLeast).find((l) => l.type === 'contract-age-unknown');
  check('older than the served depth -> one neutral age line, never "new contract"',
    atLeastLine && atLeastLine.tone === 'notice' && atLeastLine.text.startsWith(CONTRACT_AGE_UNKNOWN_LINE) &&
      /at least the last 256 blocks \(about 51 minutes\)/.test(atLeastLine.text) && !computeRiskLines(atLeast).some((l) => l.type === 'new-contract'),
    atLeastLine?.text);

  node.depth = 0n; // no historical state at all
  const none = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ROUTER, data: '0x12345678', chainCaip2: SEPOLIA, trackedTokens: [] });
  const noneLines = computeRiskLines(none);
  check('no historical state -> exactly "Contract age could not be checked on this endpoint."',
    noneLines.some((l) => l.type === 'contract-age-unknown' && l.text === 'Contract age could not be checked on this endpoint.'));
  check('a never-used contract recipient always gets a card with its classification',
    noneLines.some((l) => l.type === 'recipient-class' && /goes to a contract/.test(l.text) && l.text.includes(ROUTER)));
  node.depth = null;

  // (b) First interaction over the known Sepolia tokens.
  node = defaultNode();
  node.chainId = '0xaa36a7';
  calls = [];
  const SEP_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const sepTokens = approvalTokensForChain([USDC_MAINNET], SEPOLIA).map((t) => ({ address: t.address, symbol: t.symbol }));
  const sepFacts = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: SEPOLIA, trackedTokens: sepTokens });
  const q = calls.find((c) => c.method === 'eth_getLogs');
  // Since phase 18 item 3 the chain's known staking tokens (tokens.ts
  // KNOWN_STAKING_TOKENS: stETH and wstETH on Sepolia) are searched too.
  check('Sepolia first-interaction search covers the known USDC and EURC, then stETH and wstETH',
    q && Array.isArray(q.params[0].address) && q.params[0].address.includes(SEP_USDC.toLowerCase()) &&
      JSON.stringify(q.params[0].address) === JSON.stringify([SEP_USDC, '0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4', LIDO_DEPLOYMENTS[SEPOLIA].stETH, LIDO_DEPLOYMENTS[SEPOLIA].wstETH].map((a) => a.toLowerCase())),
    JSON.stringify(q?.params[0].address));
  const sepNotice = computeRiskLines(sepFacts).find((l) => l.type === 'first-interaction-unknown');
  check('Sepolia notice names USDC, EURC, stETH, wstETH and says ETH needs an indexer', sepNotice && /USDC, EURC, stETH, wstETH transfers/.test(sepNotice.text) && /without a history indexer/.test(sepNotice.text), sepNotice?.text);

  // (c) Native ETH through the history indexer.
  const indexerCalls = [];
  const indexer = (transfers, pageKey) => async (method, params) => {
    indexerCalls.push({ method, params });
    if (method !== 'alchemy_getAssetTransfers') throw new Error('unexpected ' + method);
    return { transfers, ...(pageKey ? { pageKey } : {}) };
  };
  const sentToDrainer = { from: ME.toLowerCase(), to: DRAINER.toLowerCase(), category: 'external', hash: hash(90) };
  const sentElsewhere = { from: ME.toLowerCase(), to: ROUTER.toLowerCase(), category: 'external', hash: hash(91) };
  const known = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: SEPOLIA, trackedTokens: sepTokens, indexerTransport: indexer([sentElsewhere, sentToDrainer]) });
  check('an earlier ETH transfer listed by the indexer -> known, no first-interaction line', known.nativeInteraction?.known === true && !computeRiskLines(known).some((l) => /^first-interaction/.test(l.type)));
  const query = indexerCalls[0]?.params[0];
  check('indexer query: fromAddress = the wallet, external + internal, newest first, 1,000 max', query && query.fromAddress === ME && query.toAddress === undefined && JSON.stringify(query.category) === '["external","internal"]' && query.order === 'desc' && query.maxCount === '0x3e8' && query.excludeZeroValue === false, JSON.stringify(query));
  const complete = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: SEPOLIA, trackedTokens: [], indexerTransport: indexer([sentElsewhere]) });
  const completeLine = computeRiskLines(complete).find((l) => l.type === 'first-interaction-unknown');
  check('none found over the whole sent history -> notice says every ETH transfer was searched', completeLine && /every ETH transfer you sent, through your history indexer/.test(completeLine.text) && !/without a history indexer/.test(completeLine.text), completeLine?.text);
  const partial = await searchNativeInteraction(indexer([sentElsewhere, sentElsewhere], 'next-page'), ME, DRAINER);
  check('more pages exist -> the scope says only the latest N were searched', partial.complete === false && partial.checkedTransfers === 2);
  const spoofIn = await searchNativeInteraction(indexer([{ from: DRAINER.toLowerCase(), to: ME.toLowerCase(), category: 'external' }]), ME, DRAINER);
  check('a transfer FROM the counterparty is not evidence of sending to it', spoofIn.known === false);
  // Base Sepolia: no tracked tokens and no known staking tokens there.
  const failedIndexer = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: 'eip155:84532', trackedTokens: [], indexerTransport: async () => { throw new Error('indexer down'); } });
  const failedLine = computeRiskLines(failedIndexer).find((l) => /^first-interaction/.test(l.type));
  check('indexer down and no tokens -> "could not be checked", naming the indexer', failedLine?.type === 'first-interaction-unchecked' && /history indexer did not answer/.test(failedLine.text), failedLine?.text);
  const sepNoTracked = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: SEPOLIA, trackedTokens: [], indexerTransport: async () => { throw new Error('indexer down'); } })).find((l) => /^first-interaction/.test(l.type));
  check('Sepolia with no tracked tokens still searches the known staking tokens', /Searched: stETH, wstETH transfers/.test(sepNoTracked?.text ?? ''), sepNoTracked?.text);
  await checkRejects('a malformed indexer answer is an error, not "no transfers"', () => searchNativeInteraction(async () => ({ nope: true }), ME, DRAINER), /no transfers array/);
}

// Ordering: warnings before notices.
{
  node = defaultNode();
  node.codes[DELEGATED.toLowerCase()] = '0xef0100' + DELEGATE_TARGET.slice(2);
  const facts = await gatherRiskFacts({
    transport, url: RPC, wallet: ME, to: DELEGATED,
    assetChanges: [{ type: 'erc20-approval', callIndex: 0, token: USDC, owner: ME, spender: ROUTER, amount: MAX_UINT256, unlimited: true }],
    chainCaip2: MAINNET, trackedTokens: [],
  });
  const lines = computeRiskLines(facts);
  check('warnings first, then notices', lines.map((l) => l.tone).join(',') === 'warning,notice,notice', lines.map((l) => l.type).join(','));
}


// Finding 13 of the phase 12 rehearsal: the wallet's own addresses (other
// accounts' EOAs, own Kernel / recovered smart accounts) are never treated
// as first-time or unknown counterparties.
console.log('own accounts on the risk card:');
{
  const ACCOUNT2 = DRAINER; // stands in for Account 2's EOA
  const RECOVERED = '0x1D723b78e1D0D84Fd0531e2686285fb1B6414106';
  const aa = { accountType: 'kernel-v3.3', factory: KERNEL_V3_3.factory, factoryImplementation: null, kernelValidator: null, recoveredAccounts: [{ owner: ACCOUNT2, account: RECOVERED }] };
  const own = ownWalletAddresses([{ index: 0, name: 'Account 1', evmAddress: ME }, { index: 1, name: 'Account 2', evmAddress: ACCOUNT2 }, { index: 2, name: 'Account 3', evmAddress: null }], aa);
  const kernel1 = walletAddressesFor(ME, 0, aa)[1];
  const kernel2 = walletAddressesFor(ACCOUNT2, 1, aa)[1];
  check('ownWalletAddresses: each EOA, its Kernel counterfactual (account index as salt) and a recovered account, named',
    own.length === 5 && own[0].address === ME && own[0].label === 'Account 1' && own[1].address === kernel1 && own[1].label === 'Account 1’s smart account' &&
      own[2].label === 'Account 2' && own[3].address === kernel2 && findOwnAddress(RECOVERED.toLowerCase(), own)?.label === 'Account 2’s smart account',
    JSON.stringify(own));
  check('…EOAs only when the chain has no Kernel configuration', ownWalletAddresses([{ index: 0, name: 'Account 1', evmAddress: ME }], null).length === 1);

  node = defaultNode();
  node.codes[kernel1.toLowerCase()] = '0x363d3d373d3d363d7f';
  node.deployedAt[kernel1.toLowerCase()] = HEAD - 10n; // the own smart account was deployed moments ago
  const TRACKED = [{ address: USDC, symbol: 'USDC' }];
  calls = [];
  const toOwnSmart = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: kernel1, chainCaip2: MAINNET, trackedTokens: TRACKED, ownAccounts: own });
  const ownLines = computeRiskLines(toOwnSmart);
  check('send to the own (freshly deployed) smart account: one calm own-account line, no "new contract", no first-time line',
    ownLines.length === 1 && ownLines[0].tone === 'notice' && ownLines[0].text === ownAccountText(own[1]) && /one of your own accounts in this wallet: Account 1’s smart account/.test(ownLines[0].text),
    ownLines.map((l) => l.text).join(' | '));
  check('…and neither the age search nor the first-interaction search ran', !calls.some((c) => c.method === 'eth_getLogs') && toOwnSmart.contractAge === undefined && toOwnSmart.firstInteractionApplicable === false);

  calls = [];
  const toAccount2 = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ACCOUNT2, chainCaip2: MAINNET, trackedTokens: TRACKED, ownAccounts: own });
  const a2 = computeRiskLines(toAccount2);
  check('send to Account 2’s EOA: named as Account 2, no first-interaction line, no search',
    a2.length === 1 && /your own accounts in this wallet: Account 2 \(/.test(a2[0].text) && !a2.some((l) => l.type.startsWith('first-interaction')) && !calls.some((c) => c.method === 'eth_getLogs'),
    a2.map((l) => l.text).join(' | '));

  const tokenToOwn = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: USDC, counterparty: kernel2, data: '0xa9059cbb' + '00'.repeat(64), chainCaip2: MAINNET, trackedTokens: TRACKED, ownAccounts: own });
  const tl = computeRiskLines(tokenToOwn);
  check('token transfer to an own smart account: "The recipient is one of your own accounts…", no first-interaction line',
    tl.some((l) => l.text === `The recipient is one of your own accounts in this wallet: Account 2’s smart account (${kernel2}).`) && !tl.some((l) => l.type.startsWith('first-interaction')),
    tl.map((l) => l.text).join(' | '));

  // Mutation guard: without the own list the same send is a first-time
  // counterparty again, so the checks above really depend on ownAccounts.
  const stranger = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ACCOUNT2, chainCaip2: MAINNET, trackedTokens: TRACKED }));
  check('control: the same address without ownAccounts gets the first-interaction notice', stranger.some((l) => l.type === 'first-interaction-unknown'));

  const riskSrc = (await import('node:fs')).readFileSync(new URL('../src/components/RiskWarnings.tsx', import.meta.url), 'utf8');
  check('RiskWarnings passes ownAccounts built from every account and the chain’s AA configuration', /ownWalletAddresses\(accountList, aa\)/.test(riskSrc) && /ownAccounts,/.test(riskSrc) && /getAaConfig\(evmChain\.caip2\)/.test(riskSrc));
  const sendSrc = partsText(appSource, screenParts(appSource, 'Send'));
  // The success contact is read in the one part of the Send screen that holds its start, up to the offer in that part.
  const SUCCESS_CONTACT_AT = 'const renderSuccessContact';
  const successPart = appSource.text(partHolding(appSource, screenParts(appSource, 'Send'), SUCCESS_CONTACT_AT));
  const successContactAt = successPart.indexOf(SUCCESS_CONTACT_AT);
  const offerAt = successContactAt < 0 ? -1 : successPart.indexOf('<SaveContactInline', successContactAt);
  const succ = offerAt > successContactAt ? successPart.slice(successContactAt, offerAt) : '';
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: success screen: an own address is named and returns BEFORE "Save as contact" is offered', /findOwnAddress\(address, ownAddresses\)/.test(succ) && /if \(own\) \{/.test(succ) && /one of your own accounts in this wallet/.test(succ));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: scan offer on the form skips own addresses too', /!\(route\.params\.chainId === EVM_CHAIN_ID && findOwnAddress\(validation\.normalized, ownAddresses\)\)/.test(sendSrc));

  // Finding 8 of the 2026-10-10 multisig emulator pass: a send to the
  // wallet's own (counterfactual) multisig read as "a regular account with no
  // contract code" and "first time sending". The stored multisigs of the
  // active network join the own-address set, named "Multisig 1 (2-of-3)".
  const MSIG = '0x944caA404e389b18b2fe251e969EdD7A220d0d38';
  const MSIG_OWN = { address: MSIG, label: 'Multisig 1 (2-of-3)' };
  const withMsig = ownWalletAddresses([{ index: 0, name: 'Account 1', evmAddress: ME }], aa, [MSIG_OWN, { address: ME, label: 'duplicate' }]);
  check('ownWalletAddresses: the extra multisig entries come after the accounts’, named, duplicates skipped',
    withMsig.length === 3 && withMsig[2].address === MSIG && withMsig[2].label === 'Multisig 1 (2-of-3)' && withMsig[0].label === 'Account 1', JSON.stringify(withMsig));
  node = defaultNode();
  calls = [];
  const loadOwnMultisigs = async (chain) => (chain === MAINNET ? [MSIG_OWN] : []);
  const toMsig = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: MSIG, chainCaip2: MAINNET, trackedTokens: TRACKED, ownAccounts: own, loadOwnMultisigs });
  const msLines = computeRiskLines(toMsig);
  check('send to the wallet’s own counterfactual multisig: one calm line "one of your own accounts in this wallet: Multisig 1 (2-of-3)"',
    msLines.length === 1 && msLines[0].text === `This transaction goes to one of your own accounts in this wallet: Multisig 1 (2-of-3) (${MSIG}).`,
    msLines.map((l) => l.text).join(' | '));
  check('…no "regular account with no contract code", no first-interaction line, no searches', !msLines.some((l) => /regular account with no contract code/.test(l.text)) &&
    !msLines.some((l) => l.type.startsWith('first-interaction')) && toMsig.firstInteractionApplicable === false && !calls.some((c) => c.method === 'eth_getLogs'));
  const tokenToMsig = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: USDC, counterparty: MSIG, data: '0xa9059cbb' + '00'.repeat(64), chainCaip2: MAINNET, trackedTokens: TRACKED, ownAccounts: own, loadOwnMultisigs }));
  check('a token transfer to the own multisig names it as the recipient, no first-interaction line',
    tokenToMsig.some((l) => l.text === `The recipient is one of your own accounts in this wallet: Multisig 1 (2-of-3) (${MSIG}).`) && !tokenToMsig.some((l) => l.type.startsWith('first-interaction')),
    tokenToMsig.map((l) => l.text).join(' | '));
  const msigStranger = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: MSIG, chainCaip2: MAINNET, trackedTokens: TRACKED, ownAccounts: own, loadOwnMultisigs: null }));
  check('control: without the multisig list the same send is "a regular account with no contract code" plus the first-interaction notice',
    msigStranger.some((l) => /regular account with no contract code/.test(l.text)) && msigStranger.some((l) => l.type === 'first-interaction-unknown'), msigStranger.map((l) => l.text).join(' | '));
  const otherChain = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: MSIG, chainCaip2: SEPOLIA, trackedTokens: TRACKED, ownAccounts: own, loadOwnMultisigs }));
  check('…and the list is per network (a multisig stored for another network is not "own" here)', !otherChain.some((l) => /one of your own accounts/.test(l.text)));
  const riskModSrc = (await import('node:fs')).readFileSync(new URL('../src/wallet/risk.ts', import.meta.url), 'utf8');
  check('gatherRiskFacts loads the stored multisigs of options.chainCaip2 by default (RiskWarnings passes no loader)',
    /options\.loadOwnMultisigs === undefined \? ownMultisigAddresses : options\.loadOwnMultisigs/.test(riskModSrc) && /await loadMultisigs\(options\.chainCaip2\)/.test(riskModSrc) && /import \{ ownMultisigAddresses \} from '\.\/multisig\.ts';/.test(riskModSrc));
}

// Emulator-run finding 1 (phase 13): a transfer of a tracked or KNOWN token
// is described in terms of its recipient on BOTH paths (regular account and
// smart account), with no contract-age or "goes to a contract" line about
// the token contract; every other contract keeps the existing lines.
console.log('token transfers on the risk card:');
{
  const transferIface = new Interface(['function transfer(address to, uint256 value) returns (bool)']);
  const transferTo = (r, n = 5n) => transferIface.encodeFunctionData('transfer', [r, n]);
  check('transfer selector derived from the engine = ethers', ERC20_TRANSFER_SELECTOR_HEX === transferIface.getFunction('transfer').selector);
  const SEP_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const SMART = '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA'; // stands in for a Kernel account (the sender on the AA path)
  const sepKnown = approvalTokensForChain([], SEPOLIA).map((t) => ({ address: t.address, symbol: t.symbol }));
  check('tokenTransferTarget: known Sepolia USDC + transfer(counterparty) -> the token',
    tokenTransferTarget(SEP_USDC, DRAINER, transferTo(DRAINER), sepKnown)?.symbol === 'USDC');
  check('tokenTransferTarget: calldata naming another recipient -> null', tokenTransferTarget(SEP_USDC, DRAINER, transferTo(ROUTER), sepKnown) === null);
  check('tokenTransferTarget: approve calldata -> null', tokenTransferTarget(SEP_USDC, DRAINER, erc20Iface.encodeFunctionData('approve', [DRAINER, 5n]), sepKnown) === null);
  check('tokenTransferTarget: no counterparty -> null', tokenTransferTarget(SEP_USDC, undefined, transferTo(DRAINER), sepKnown) === null);
  check('tokenTransferTarget: the MAINNET USDC address is not a known token on Sepolia -> null', tokenTransferTarget(USDC, DRAINER, transferTo(DRAINER), sepKnown) === null);
  check('erc20TransferRecipientFromCalldata: trailing bytes -> null', erc20TransferRecipientFromCalldata(transferTo(DRAINER) + '00') === null);

  // The emulator case: Ethereum Sepolia, publicnode-like pruned state (no
  // historical eth_getCode at all), USDC (a known token) to a regular account.
  node = defaultNode();
  node.chainId = '0xaa36a7';
  node.codes[SEP_USDC.toLowerCase()] = '0x6080604052';
  node.depth = 0n;
  const gather = (wallet, extra = {}) => gatherRiskFacts({ transport, url: RPC, wallet, to: SEP_USDC, counterparty: DRAINER, data: transferTo(DRAINER), chainCaip2: SEPOLIA, trackedTokens: sepKnown, ...extra });
  const eoaLines = computeRiskLines(await gather(ME));
  const expected = `This sends USDC through its token contract ${SEP_USDC} to a regular account with no contract code on this network (${DRAINER}).`;
  check('regular-account USDC send: the card opens with the transfer, recipient described',
    eoaLines.some((l) => l.type === 'recipient-class' && l.text === expected), eoaLines.map((l) => l.text).join(' | '));
  check('…no "goes to a contract" line about the token contract', !eoaLines.some((l) => /goes to a contract/.test(l.text)));
  check('…no contract-age line (the token contract is known on this chain)', !eoaLines.some((l) => l.type === 'contract-age-unknown' || l.type === 'new-contract'));
  check('…no warning at all for a plain transfer to a regular account', eoaLines.every((l) => l.tone === 'notice'));
  check('…the first-interaction line still covers the recipient', eoaLines.some((l) => /^first-interaction/.test(l.type)));
  const aaLines = computeRiskLines(await gather(SMART));
  check('smart-account USDC send: exactly the same card as the regular-account send',
    JSON.stringify(aaLines) === JSON.stringify(eoaLines), `${aaLines.map((l) => l.text).join(' | ')} VS ${eoaLines.map((l) => l.text).join(' | ')}`);

  // Controls: every other contract keeps the existing lines.
  const untracked = computeRiskLines(await gather(ME, { trackedTokens: [] }));
  check('control: an UNTRACKED token keeps "goes to a contract" and the contract-age line',
    untracked.some((l) => l.text === `This transaction goes to a contract (${SEP_USDC}).`) && untracked.some((l) => l.type === 'contract-age-unknown'),
    untracked.map((l) => l.text).join(' | '));
  const otherRecipient = computeRiskLines(await gather(ME, { data: transferTo(ROUTER) }));
  check('control: calldata paying someone other than the shown recipient keeps the contract lines',
    otherRecipient.some((l) => /goes to a contract/.test(l.text)) && !otherRecipient.some((l) => /^This sends /.test(l.text)));
  delete node.codes[SEP_USDC.toLowerCase()];
  const noCode = computeRiskLines(await gather(ME));
  check('control: a known token address WITHOUT code keeps the no-code warning',
    noCode.some((l) => l.type === 'no-code-recipient-with-calldata' && l.tone === 'warning') && !noCode.some((l) => /^This sends /.test(l.text)));
  node.codes[SEP_USDC.toLowerCase()] = '0x6080604052';

  // The recipient is the card's subject: its class, delegation and age.
  node.depth = null;
  node.codes[ROUTER.toLowerCase()] = '0x6080604052';
  node.deployedAt[ROUTER.toLowerCase()] = HEAD - 150n;
  const toYoung = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: SEP_USDC, counterparty: ROUTER, data: transferTo(ROUTER), chainCaip2: SEPOLIA, trackedTokens: sepKnown }));
  check('a young contract RECIPIENT gets the "new contract" warning (about the recipient, not the token)',
    toYoung.some((l) => l.type === 'new-contract' && l.subject === ROUTER) && toYoung.some((l) => l.text === `This sends USDC through its token contract ${SEP_USDC} to a contract (${ROUTER}).`),
    toYoung.map((l) => l.text).join(' | '));
  node.codes[DELEGATED.toLowerCase()] = '0xef0100' + DELEGATE_TARGET.slice(2);
  const toDelegated = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: SEP_USDC, counterparty: DELEGATED, data: transferTo(DELEGATED), chainCaip2: SEPOLIA, trackedTokens: sepKnown }));
  check('a delegated RECIPIENT keeps the delegated-account notice', toDelegated.some((l) => l.type === 'delegated-eoa' && l.subject === DELEGATED) && toDelegated.some((l) => l.text === `This sends USDC through its token contract ${SEP_USDC} to ${DELEGATED}.`), toDelegated.map((l) => l.text).join(' | '));
  const blindRecipient = computeRiskLines(await gatherRiskFacts({
    transport: async (method, params) => { if (method === 'eth_getCode' && params[0].toLowerCase() === DRAINER.toLowerCase()) throw new Error('down'); return transport(method, params); },
    url: RPC, wallet: ME, to: SEP_USDC, counterparty: DRAINER, data: transferTo(DRAINER), chainCaip2: SEPOLIA, trackedTokens: sepKnown,
  }));
  check('recipient class unreadable -> the transfer line says it could not be checked (never silent)',
    blindRecipient.some((l) => l.text === `This sends USDC through its token contract ${SEP_USDC} to ${DRAINER}. Whether ${DRAINER} is a contract or a regular account could not be checked on this endpoint.`),
    blindRecipient.map((l) => l.text).join(' | '));

  // Mainnet: a TRACKED token, sent to one of the wallet's own accounts.
  const ownList = [{ address: SMART, label: 'Account 1’s smart account' }];
  node.codes[USDC.toLowerCase()] = '0x6080604052';
  const toOwn = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: USDC, counterparty: SMART, data: transferTo(SMART), chainCaip2: MAINNET, trackedTokens: [{ address: USDC, symbol: 'USDC' }], ownAccounts: ownList }));
  check('tracked USDC to an own smart account: one opening line naming the own account, nothing else',
    toOwn.length === 1 && toOwn[0].text === `This sends USDC through its token contract ${USDC} to one of your own accounts in this wallet: Account 1’s smart account (${SMART}).`,
    toOwn.map((l) => l.text).join(' | '));
  const sym = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: USDC, counterparty: SMART, data: transferTo(SMART), chainCaip2: MAINNET, trackedTokens: [{ address: USDC, symbol: 'US‮DC' }], ownAccounts: ownList }));
  check('the tracked symbol is cleaned with the preview rule (bidi override stripped)', /^This sends USDC through/.test(sym[0]?.text ?? ''), sym[0]?.text);
}

console.log('pinned staking contracts on the risk card:');
{
  const HOODI = 'eip155:560048';
  const SEP_STETH = LIDO_DEPLOYMENTS[SEPOLIA].stETH;
  const SEP_WSTETH = LIDO_DEPLOYMENTS[SEPOLIA].wstETH;
  const HOODI_QUEUE = LIDO_DEPLOYMENTS[HOODI].withdrawalQueue;
  const HOODI_RETH = ROCKET_POOL_DEPLOYMENTS[HOODI].rETH;
  // The addresses as docs/STAKING.md 4.1 lists them (lidofinance/docs
  // 140c583d; rocket-pool/smartnode 8c1dad70), pinned here independently.
  check('the engine table holds the documented Sepolia stETH / wstETH',
    SEP_STETH === '0x3e3FE7dBc6B4C189E7128855dD526361c49b40Af' && SEP_WSTETH === '0xB82381A3fBD3FaFA77B3a7bE693342618240067b');
  check('the engine table holds the documented Hoodi withdrawal queue / rETH',
    HOODI_QUEUE === '0xfe56573178f1bcdf53F01A6E9977670dcBBD9186' && HOODI_RETH === '0x7322c24752f79c05FFD1E2a6FCB97020C1C264F1');
  const all = pinnedStakingContracts();
  check('seven pinned staking contracts (Lido x3 on Sepolia and Hoodi, rETH on Hoodi)', all.length === 7,
    all.map((c) => `${c.chain}:${c.name}`).join(', '));
  check('no Rocket Pool deposit pool or RocketStorage among them (not pinned / never a target)',
    !all.some((c) => c.address.toLowerCase() === ROCKET_POOL_DEPLOYMENTS[HOODI].storage.toLowerCase()));
  check('no staking contract is pinned on mainnet', !all.some((c) => c.chain === MAINNET));
  check('stakingContractAt: exact address on its chain', stakingContractAt(SEPOLIA, SEP_STETH)?.name === 'stETH');
  check('withStakingTokens: adds stETH and wstETH on Sepolia after the caller\'s tokens, once each',
    withStakingTokens([{ address: SEP_STETH.toLowerCase(), symbol: 'stETH (tracked)' }], SEPOLIA).map((t) => t.symbol).join() === 'stETH (tracked),wstETH' &&
      withStakingTokens([], 'eip155:84532').length === 0 && withStakingTokens([], MAINNET).length === 0);
  check('stakingContractAt: lowercase address matches', stakingContractAt(SEPOLIA, SEP_STETH.toLowerCase())?.name === 'stETH');
  // A look-alike: the same first 39 hex digits, the last one changed.
  const lookAlike = SEP_STETH.slice(0, -1) + (SEP_STETH.slice(-1).toLowerCase() === 'f' ? '0' : 'f');
  check('stakingContractAt: a look-alike (last digit changed) -> null', stakingContractAt(SEPOLIA, lookAlike) === null);
  check('stakingContractAt: the Sepolia stETH address on Hoodi -> null', stakingContractAt(HOODI, SEP_STETH) === null);
  check('stakingContractAt: the Hoodi rETH address on Sepolia -> null', stakingContractAt(SEPOLIA, HOODI_RETH) === null);
  check('stakingContractAt: a malformed address -> null', stakingContractAt(SEPOLIA, SEP_STETH + '00') === null);
  check('the line for Sepolia stETH',
    stakingContractText(stakingContractAt(SEPOLIA, SEP_STETH)) ===
      `This transaction goes to Lido's stETH contract on Ethereum Sepolia (${SEP_STETH}), pinned by this wallet from Lido's published list of deployed contracts.`);
  check('the line for Hoodi rETH',
    stakingContractText(stakingContractAt(HOODI, HOODI_RETH)) ===
      `This transaction goes to Rocket Pool's rETH contract on Hoodi (${HOODI_RETH}), pinned by this wallet from Rocket Pool's published list of deployed contracts.`);
  check('the line for the Hoodi withdrawal queue names it', /^This transaction goes to Lido's withdrawal queue contract on Hoodi \(/.test(stakingContractText(stakingContractAt(HOODI, HOODI_QUEUE))));

  // The card, gathered over the fake node. Every pinned contract and the
  // look-alike hold code deployed 150 blocks ago (a "new contract" by the
  // threshold), with archive depth, so the generic path WOULD warn.
  node = defaultNode();
  node.chainId = '0xaa36a7';
  for (const a of [SEP_STETH, SEP_WSTETH, lookAlike, HOODI_QUEUE, HOODI_RETH]) {
    node.codes[a.toLowerCase()] = '0x6080604052';
    node.deployedAt[a.toLowerCase()] = HEAD - 150n;
  }
  const submit = STAKING_SELECTORS.submit + '00'.repeat(32);
  const sepKnown = approvalTokensForChain([], SEPOLIA).map((t) => ({ address: t.address, symbol: t.symbol }));
  const gatherStake = (to, chainCaip2 = SEPOLIA, extra = {}) =>
    gatherRiskFacts({ transport, url: RPC, wallet: ME, to, data: submit, chainCaip2, trackedTokens: sepKnown, ...extra });
  calls = [];
  const stake = computeRiskLines(await gatherStake(SEP_STETH));
  check('Lido stake on Sepolia: exactly one line, naming the pinned contract',
    stake.length === 1 && stake[0].text === stakingContractText(stakingContractAt(SEPOLIA, SEP_STETH)) && stake[0].tone === 'notice',
    stake.map((l) => l.text).join(' | '));
  check('…no "goes to a contract", no new-contract or age line, no first-interaction line',
    !stake.some((l) => /goes to a contract \(/.test(l.text) || l.type === 'new-contract' || l.type === 'contract-age-unknown' || /^first-interaction/.test(l.type)));
  check('…and no first-interaction search ran (no eth_getLogs)', !calls.some((c) => c.method === 'eth_getLogs'));
  const wrapShortcut = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: SEP_WSTETH, chainCaip2: SEPOLIA, trackedTokens: sepKnown }));
  check('ETH straight to wstETH (the stake-and-wrap shortcut): the wstETH line',
    wrapShortcut.length === 1 && /^This transaction goes to Lido's wstETH contract on Ethereum Sepolia/.test(wrapShortcut[0].text), wrapShortcut.map((l) => l.text).join(' | '));
  const approveForWrap = computeRiskLines(await gatherStake(SEP_STETH, SEPOLIA, { data: erc20Iface.encodeFunctionData('approve', [SEP_WSTETH, MAX_UINT256]) }));
  check('an approval on stETH keeps its approval warning beside the staking line',
    approveForWrap.some((l) => l.tone === 'warning' && /^unlimited-approval|approval/.test(l.type)) &&
      approveForWrap.some((l) => l.text === stakingContractText(stakingContractAt(SEPOLIA, SEP_STETH))),
    approveForWrap.map((l) => `${l.type}: ${l.text}`).join(' | '));
  node.chainId = '0x88bb0';
  const burn = computeRiskLines(await gatherStake(HOODI_RETH, HOODI, { data: STAKING_SELECTORS.burn + '00'.repeat(31) + '01' }));
  check('rETH burn on Hoodi: the Rocket Pool line only',
    burn.length === 1 && burn[0].text === stakingContractText(stakingContractAt(HOODI, HOODI_RETH)), burn.map((l) => l.text).join(' | '));
  node.chainId = '0xaa36a7';

  // Controls: anything but the exact pinned pair keeps the generic lines.
  const lookAlikeLines = computeRiskLines(await gatherStake(lookAlike));
  check('control: a LOOK-ALIKE address keeps "goes to a contract", the new-contract warning and the first-interaction line',
    lookAlikeLines.some((l) => l.text === `This transaction goes to a contract (${lookAlike}).`) &&
      lookAlikeLines.some((l) => l.type === 'new-contract') &&
      lookAlikeLines.some((l) => /^first-interaction/.test(l.type)) &&
      !lookAlikeLines.some((l) => /pinned by this wallet/.test(l.text)),
    lookAlikeLines.map((l) => l.text).join(' | '));
  const otherChain = computeRiskLines(await gatherStake(HOODI_RETH, SEPOLIA));
  check('control: the Hoodi rETH address on Sepolia keeps the generic lines',
    otherChain.some((l) => /goes to a contract \(/.test(l.text)) && !otherChain.some((l) => /pinned by this wallet/.test(l.text)));
  delete node.codes[SEP_STETH.toLowerCase()];
  const noCode = computeRiskLines(await gatherStake(SEP_STETH));
  check('control: the pinned address WITHOUT code keeps the no-code warning and no staking line',
    noCode.some((l) => l.type === 'no-code-recipient-with-calldata' && l.tone === 'warning') && !noCode.some((l) => /pinned by this wallet/.test(l.text)),
    noCode.map((l) => l.text).join(' | '));
  node.codes[SEP_STETH.toLowerCase()] = '0x6080604052';
  const blind = computeRiskLines(await gatherStake(SEP_STETH, SEPOLIA, {
    transport: async (method, params) => { if (method === 'eth_getCode') throw new Error('down'); return transport(method, params); },
  }));
  check('control: code unreadable -> "could not be checked" and the first-interaction line, never the staking line',
    blind.some((l) => /could not be checked on this endpoint/.test(l.text)) && blind.some((l) => /^first-interaction/.test(l.type)) && !blind.some((l) => /pinned by this wallet/.test(l.text)),
    blind.map((l) => l.text).join(' | '));

  // Mutation checks on a rewritten copy of risk.ts.
  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-approvals-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let mutantCount = 0;
  const importRiskMutant = async (from, to) => {
    const relPath = 'src/wallet/risk.ts';
    const original = readFileSync(join(HERE, '..', relPath), 'utf8');
    if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    const originalDir = dirname(join(HERE, '..', relPath));
    const rewritten = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    mutantCount += 1;
    const file = join(MUTANT_DIR, `m${mutantCount}-risk.ts`);
    writeFileSync(file, rewritten);
    return import(pathToFileURL(file).href);
  };
  // 1. A prefix match (the first 39 hex digits) labels the look-alike.
  const m1 = await importRiskMutant(
    "pinnedStakingContracts().find((c) => c.chain === chainCaip2 && c.address.toLowerCase() === lower)",
    "pinnedStakingContracts().find((c) => c.chain === chainCaip2 && c.address.toLowerCase().slice(0, 41) === lower.slice(0, 41))",
  );
  const m1Lines = m1.computeRiskLines(await m1.gatherRiskFacts({ transport, url: RPC, wallet: ME, to: lookAlike, data: submit, chainCaip2: SEPOLIA, trackedTokens: sepKnown, loadOwnMultisigs: null }));
  check('mutant (look-alike labelled as the pinned contract) is caught',
    m1Lines.some((l) => /pinned by this wallet/.test(l.text)) && !m1Lines.some((l) => l.type === 'new-contract'));
  // 2. The chain is ignored: the Hoodi address is labelled on Sepolia.
  const m2 = await importRiskMutant(
    "pinnedStakingContracts().find((c) => c.chain === chainCaip2 && c.address.toLowerCase() === lower)",
    "pinnedStakingContracts().find((c) => c.address.toLowerCase() === lower)",
  );
  check('mutant (chain not compared) is caught', m2.stakingContractAt(SEPOLIA, HOODI_RETH) !== null);
  // 3. The code check is dropped: a code-less pinned address gets the calm line.
  const m3 = await importRiskMutant("if (stakingRef && toClass.kind === 'contract') {", 'if (stakingRef) {');
  delete node.codes[SEP_STETH.toLowerCase()];
  const m3Lines = m3.computeRiskLines(await m3.gatherRiskFacts({ transport, url: RPC, wallet: ME, to: SEP_STETH, data: submit, chainCaip2: SEPOLIA, trackedTokens: sepKnown, loadOwnMultisigs: null }));
  node.codes[SEP_STETH.toLowerCase()] = '0x6080604052';
  check('mutant (code not required) is caught', m3Lines.some((l) => /pinned by this wallet/.test(l.text)));

  // Phase 20 item 0 finding 4: Rocket Pool's deposit pool is RESOLVED from
  // the pinned RocketStorage, not pinned. The card re-reads the registry at
  // the check and names the pool only when `to` is what it names now.
  const RS = ROCKET_POOL_DEPLOYMENTS[HOODI].storage;
  const POOL = '0x425E6f83e27f1676AD78BC39dA79C2C7b33d3Fd8'; // resolved live on 2026-10-11 and 2026-10-12
  const SETTINGS = '0x86B455e24A9B5541D7703d07A8CE634f0309d2D2';
  const OTHER_POOL = '0x' + '5a'.repeat(20);
  for (const a of [RS, POOL, SETTINGS, OTHER_POOL]) {
    node.codes[a.toLowerCase()] = '0x6080604052';
    node.deployedAt[a.toLowerCase()] = HEAD - 128n;
  }
  const keyOf = (name) => toHex(rocketContractAddressKey(name)).slice(2).toLowerCase();
  let registryReads = 0;
  const withRegistry = (pool) => async (method, params) => {
    if (method === 'eth_call' && params?.[0]?.to?.toLowerCase() === RS.toLowerCase()) {
      registryReads += 1;
      const key = params[0].data.slice(10).toLowerCase();
      const answer = key === keyOf('rocketDepositPool') ? pool : key === keyOf('rocketTokenRETH') ? HOODI_RETH : key === keyOf('rocketDAOProtocolSettingsDeposit') ? SETTINGS : null;
      if (!answer) throw new Error('unexpected registry key');
      return zeroPadValue(answer, 32);
    }
    return transport(method, params);
  };
  const deposit = STAKING_SELECTORS.rocketDeposit;
  node.chainId = '0x88bb0';
  const POOL_LINE = `This transaction goes to Rocket Pool's deposit pool (${POOL}), resolved just now from Rocket Pool's pinned RocketStorage contract on Hoodi.`;
  calls = [];
  registryReads = 0;
  const dep = computeRiskLines(await gatherRiskFacts({ transport: withRegistry(POOL), url: RPC, wallet: ME, to: POOL, data: deposit, chainCaip2: HOODI, trackedTokens: [], loadOwnMultisigs: null }));
  check('Rocket Pool deposit on Hoodi: exactly one line naming the deposit pool as resolved just now from RocketStorage',
    dep.length === 1 && dep[0].text === POOL_LINE && dep[0].tone === 'notice', dep.map((l) => l.text).join(' | '));
  check('…no "goes to a contract", no contract-age line, no first-interaction line or search; the registry was read at the check',
    !dep.some((l) => /goes to a contract \(/.test(l.text) || l.type === 'new-contract' || l.type === 'contract-age-unknown' || /^first-interaction/.test(l.type)) &&
      !calls.some((c) => c.method === 'eth_getLogs') && registryReads === 3);
  const lower = computeRiskLines(await gatherRiskFacts({ transport: withRegistry(POOL), url: RPC, wallet: ME, to: POOL.toLowerCase(), data: deposit, chainCaip2: HOODI, trackedTokens: [], loadOwnMultisigs: null }));
  check('…a lower-case `to` matches the resolved address too', lower.length === 1 && lower[0].text === POOL_LINE);
  // Mutant-style control: RocketStorage now names ANOTHER pool, so the old
  // address must not be described as the deposit pool.
  const moved = computeRiskLines(await gatherRiskFacts({ transport: withRegistry(OTHER_POOL), url: RPC, wallet: ME, to: POOL, data: deposit, chainCaip2: HOODI, trackedTokens: [], loadOwnMultisigs: null }));
  check('control: when RocketStorage resolves a DIFFERENT pool, the card keeps the generic lines (never a stale value)',
    moved.some((l) => l.text === `This transaction goes to a contract (${POOL}).`) && !moved.some((l) => /deposit pool/.test(l.text)), moved.map((l) => l.text).join(' | '));
  const unread = computeRiskLines(await gatherRiskFacts({
    transport: async (method, params) => { if (method === 'eth_call' && params?.[0]?.to?.toLowerCase() === RS.toLowerCase()) throw new Error('down'); return transport(method, params); },
    url: RPC, wallet: ME, to: POOL, data: deposit, chainCaip2: HOODI, trackedTokens: [], loadOwnMultisigs: null,
  }));
  check('control: registry unreadable -> the generic lines, no deposit-pool line', !unread.some((l) => /deposit pool/.test(l.text)) && unread.some((l) => /goes to a contract \(/.test(l.text)));
  const liar = await resolvedRocketDepositPoolAt(async (method, params) => {
    if (method === 'eth_call' && params?.[0]?.to?.toLowerCase() === RS.toLowerCase() && params[0].data.slice(10).toLowerCase() === keyOf('rocketTokenRETH')) return zeroPadValue('0x' + '77'.repeat(20), 32);
    return withRegistry(POOL)(method, params);
  }, HOODI, POOL);
  check('control: a registry whose rETH differs from the pinned one is not trusted for the pool', liar === null);
  node.chainId = '0xaa36a7';
  const onSepolia = await resolvedRocketDepositPoolAt(withRegistry(POOL), SEPOLIA, POOL);
  check('control: no Rocket Pool deployment on Sepolia -> null, without reading anything', onSepolia === null);
  // Mutant: the comparison with `to` removed, so anything on Hoodi would be called the deposit pool.
  const m4 = await importRiskMutant(
    'if (contracts.depositPool.toLowerCase() !== address.toLowerCase()) return null;',
    '',
  );
  node.chainId = '0x88bb0';
  const m4Lines = m4.computeRiskLines(await m4.gatherRiskFacts({ transport: withRegistry(OTHER_POOL), url: RPC, wallet: ME, to: POOL, data: deposit, chainCaip2: HOODI, trackedTokens: [], loadOwnMultisigs: null }));
  node.chainId = '0xaa36a7';
  check('mutant (resolved address not compared with `to`) is caught', m4Lines.some((l) => /deposit pool/.test(l.text)));
}

console.log('pinned bridge contracts on the risk card (pass p23-cctp finding 4):');
{
  const ARB = 'eip155:421614';
  const TM = CCTP_V2_TESTNET.tokenMessengerV2;
  const ARB_USDC = CCTP_V2_TESTNET_USDC[421614];
  // The address as docs/BRIDGING.md section 17 and Circle's testnet table list it, pinned here independently.
  check('the engine table holds Circle’s documented TokenMessengerV2 and Arbitrum Sepolia USDC',
    TM === '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA' && ARB_USDC === '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d');
  const MT = CCTP_V2_TESTNET.messageTransmitterV2;
  check('the engine table holds Circle’s documented MessageTransmitterV2 (pass p23-mint: the mint’s target)', MT === '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275');
  const all = pinnedBridgeContracts();
  const FOUR = ['eip155:11155111', 'eip155:11155420', 'eip155:421614', 'eip155:84532'].sort().join();
  check('eight pinned bridge contracts: TokenMessengerV2 and MessageTransmitterV2 (pass p23-mint) on Ethereum, OP, Arbitrum and Base Sepolia, none on mainnet',
    all.length === 8 &&
      all.filter((c) => c.name === 'TokenMessengerV2').every((c) => c.address === TM) &&
      all.filter((c) => c.name === 'MessageTransmitterV2').every((c) => c.address === MT) &&
      all.filter((c) => c.name === 'TokenMessengerV2').map((c) => c.chain).sort().join() === FOUR &&
      all.filter((c) => c.name === 'MessageTransmitterV2').map((c) => c.chain).sort().join() === FOUR && !all.some((c) => c.chain === MAINNET));
  // A look-alike: the same first 39 hex digits, the last one changed (lower case, so ethers takes it unchecksummed).
  const tmLookAlike = (TM.slice(0, -1) + (TM.slice(-1).toLowerCase() === 'a' ? 'b' : 'a')).toLowerCase();
  check('bridgeContractAt: exact pair only (lower case matches; a look-alike, mainnet and a malformed address do not)',
    bridgeContractAt(ARB, TM)?.name === 'TokenMessengerV2' && bridgeContractAt(ARB, TM.toLowerCase()) !== null &&
      bridgeContractAt(ARB, tmLookAlike) === null && bridgeContractAt(MAINNET, TM) === null && bridgeContractAt(ARB, TM + '00') === null);
  const BURN_LINE = `This transaction goes to Circle’s TokenMessengerV2 on Arbitrum Sepolia (${TM}), pinned by this wallet from Circle’s published test-network addresses.`;
  check('the burn line (exact)', bridgeContractText(bridgeContractAt(ARB, TM)) === BURN_LINE);
  const APPROVE_LINE = `This approves Circle’s TokenMessengerV2 on Arbitrum Sepolia (${TM}), pinned by this wallet from Circle’s published test-network addresses, to take USDC from this account through its token contract ${ARB_USDC}.`;
  check('the approval line (exact)', bridgeApprovalText({ contract: ARB_USDC, symbol: 'USDC', spender: bridgeContractAt(ARB, TM) }) === APPROVE_LINE);
  const MINT_LINE = `This transaction goes to Circle’s MessageTransmitterV2 on Arbitrum Sepolia (${MT}), pinned by this wallet from Circle’s published test-network addresses.`;
  check('the mint line (exact, pass p23-mint)', bridgeContractAt(ARB, MT) !== null && bridgeContractText(bridgeContractAt(ARB, MT)) === MINT_LINE);
  check('…and on Base Sepolia (the receiving network of the live mint), exact',
    bridgeContractAt('eip155:84532', MT) !== null && bridgeContractText(bridgeContractAt('eip155:84532', MT)) === `This transaction goes to Circle’s MessageTransmitterV2 on Base Sepolia (${MT}), pinned by this wallet from Circle’s published test-network addresses.`);
  const mtLookAlike = (MT.slice(0, -1) + (MT.slice(-1).toLowerCase() === 'a' ? 'b' : 'a')).toLowerCase();
  check('bridgeContractAt for MessageTransmitterV2: exact pair only (a look-alike one digit off and mainnet do not)',
    bridgeContractAt(ARB, MT)?.name === 'MessageTransmitterV2' && bridgeContractAt(ARB, mtLookAlike) === null && bridgeContractAt(MAINNET, MT) === null);

  // The card over the fake node: every address holds code deployed 150 blocks
  // ago (a "new contract" by the threshold), so the generic path WOULD warn.
  node = defaultNode();
  node.chainId = '0x66eee';
  const OTHER_TOKEN = '0x' + '6b'.repeat(20);
  for (const a of [TM, tmLookAlike, MT, mtLookAlike, ARB_USDC, OTHER_TOKEN]) {
    node.codes[a.toLowerCase()] = '0x6080604052';
    node.deployedAt[a.toLowerCase()] = HEAD - 150n;
  }
  const arbKnown = approvalTokensForChain([], ARB).map((t) => ({ address: t.address, symbol: t.symbol }));
  check('Arbitrum Sepolia USDC is among the known tokens the card is given', arbKnown.some((t) => t.address.toLowerCase() === ARB_USDC.toLowerCase()));
  const approveTo = (spender, amount = 1_000_000n) => erc20Iface.encodeFunctionData('approve', [spender, amount]);
  const burnData = CCTP_DEPOSIT_FOR_BURN_SELECTOR + '00'.repeat(32 * 7);
  const generic = (lines, address) => lines.some((l) => l.text === `This transaction goes to a contract (${address}).`) || lines.some((l) => l.type === 'new-contract' || l.type === 'contract-age-unknown' || /^first-interaction/.test(l.type));
  calls = [];
  const burn = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: TM, data: burnData, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('the burn: exactly one line naming Circle’s pinned TokenMessengerV2', burn.length === 1 && burn[0].text === BURN_LINE && burn[0].tone === 'notice', burn.map((l) => l.text).join(' | '));
  check('…no "goes to a contract", no age line, no first-interaction line, no search', !generic(burn, TM) && !calls.some((c) => c.method === 'eth_getLogs'));
  // The mint (pass p23-mint finding 2): receiveMessage(message, attestation) to MessageTransmitterV2.
  const mintData = CCTP_RECEIVE_MESSAGE_SELECTOR + '00'.repeat(32 * 4);
  calls = [];
  const mintCard = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: MT, data: mintData, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('the mint: exactly one line naming Circle’s pinned MessageTransmitterV2 (pass p23-mint)', mintCard.length === 1 && mintCard[0].text === MINT_LINE && mintCard[0].tone === 'notice', mintCard.map((l) => l.text).join(' | '));
  check('…no "goes to a contract", no age line, no first-interaction line, no search', !generic(mintCard, MT) && !calls.some((c) => c.method === 'eth_getLogs'));
  const mintLookAlike = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: mtLookAlike, data: mintData, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: the mint call to a MessageTransmitterV2 LOOK-ALIKE (one digit off) keeps the generic lines and no pinned line',
    generic(mintLookAlike, mtLookAlike) && !mintLookAlike.some((l) => /pinned by this wallet/.test(l.text)), mintLookAlike.map((l) => l.text).join(' | '));
  const approveMt = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(MT), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: approve(MessageTransmitterV2) on USDC is NOT described by the spender (it takes no tokens): the generic lines, no pinned line',
    generic(approveMt, ARB_USDC) && !approveMt.some((l) => /pinned by this wallet/.test(l.text)) && pinnedSpenderApprovalTarget(ARB_USDC, approveTo(MT), ARB, []) === null,
    approveMt.map((l) => l.text).join(' | '));
  calls = [];
  const approve = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(TM), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('the approval: the card describes the SPENDER (one line), never the USDC contract', approve.length === 1 && approve[0].text === APPROVE_LINE, approve.map((l) => l.text).join(' | '));
  check('…no "goes to a contract", no age line, no first-transfer search about the token contract', !generic(approve, ARB_USDC) && !calls.some((c) => c.method === 'eth_getLogs'));
  const untracked = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(TM), chainCaip2: ARB, trackedTokens: [], loadOwnMultisigs: null }));
  check('…also when the USDC is not on the tracked list (Circle’s USDC is pinned by the CCTP table)', untracked.length === 1 && untracked[0].text === APPROVE_LINE, untracked.map((l) => l.text).join(' | '));
  const unlimited = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(TM, MAX_UINT256), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('an UNLIMITED approval to the pinned spender keeps its warning beside the spender line',
    unlimited.some((l) => l.type === 'unlimited-approval' && l.tone === 'warning') && unlimited.some((l) => l.text === APPROVE_LINE), unlimited.map((l) => `${l.type}: ${l.text}`).join(' | '));
  check('pinnedSpenderApprovalTarget: only exactly approve(pinned spender, x)',
    pinnedSpenderApprovalTarget(ARB_USDC, approveTo(TM), ARB, []) !== null &&
      pinnedSpenderApprovalTarget(ARB_USDC, approveTo(TM) + '00', ARB, []) === null &&
      pinnedSpenderApprovalTarget(ARB_USDC, '0xa9059cbb' + approveTo(TM).slice(10), ARB, []) === null &&
      pinnedSpenderApprovalTarget(ARB_USDC, approveTo(TM), MAINNET, []) === null);
  // Controls: anything but the exact pinned spender on this chain keeps the generic lines.
  const lookAlikeSpender = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(tmLookAlike), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: approve to a LOOK-ALIKE spender keeps the generic lines and no pinned line',
    generic(lookAlikeSpender, ARB_USDC) && !lookAlikeSpender.some((l) => /pinned by this wallet/.test(l.text)), lookAlikeSpender.map((l) => l.text).join(' | '));
  const otherToken = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: OTHER_TOKEN, data: approveTo(TM), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: approve(TokenMessengerV2) on an unknown token keeps the generic lines', generic(otherToken, OTHER_TOKEN) && !otherToken.some((l) => /pinned by this wallet/.test(l.text)));
  node.chainId = '0x1';
  const onMainnet = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: TM, data: burnData, chainCaip2: MAINNET, trackedTokens: [], loadOwnMultisigs: null }));
  check('control: the same address on mainnet keeps the generic lines', generic(onMainnet, TM) && !onMainnet.some((l) => /pinned by this wallet/.test(l.text)));
  node.chainId = '0x66eee';
  delete node.codes[ARB_USDC.toLowerCase()];
  const noCode = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(TM), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: the token WITHOUT code keeps the no-code warning and no spender line',
    noCode.some((l) => l.type === 'no-code-recipient-with-calldata' && l.tone === 'warning') && !noCode.some((l) => /pinned by this wallet/.test(l.text)));
  node.codes[ARB_USDC.toLowerCase()] = '0x6080604052';

  // Mutation checks on a rewritten copy of risk.ts.
  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-approvals-bridge-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let n = 0;
  const importRiskMutant = async (from, to) => {
    const relPath = 'src/wallet/risk.ts';
    const original = readFileSync(join(HERE, '..', relPath), 'utf8');
    if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    const originalDir = dirname(join(HERE, '..', relPath));
    const rewritten = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    n += 1;
    const file = join(MUTANT_DIR, `m${n}-risk.ts`);
    writeFileSync(file, rewritten);
    return import(pathToFileURL(file).href);
  };
  const mSpender = await importRiskMutant("    if (bridgeApprovalRef && toClass.kind === 'contract') {", '    if (false) {');
  const mSpenderLines = mSpender.computeRiskLines(await mSpender.gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(TM), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('MUTANT (the approval card generic again, about the USDC contract) is caught', generic(mSpenderLines, ARB_USDC) && !mSpenderLines.some((l) => l.text === APPROVE_LINE));
  const mChain = await importRiskMutant(
    'return pinnedBridgeContracts().find((c) => c.chain === chainCaip2 && c.address.toLowerCase() === lower) ?? null;',
    'return pinnedBridgeContracts().find((c) => c.address.toLowerCase() === lower) ?? null;',
  );
  check('MUTANT (chain not compared for a bridge contract) is caught', mChain.bridgeContractAt(MAINNET, TM) !== null && bridgeContractAt(MAINNET, TM) === null);
  const mNoMt = await importRiskMutant(
    "    { chain: `eip155:${id}`, address: CCTP_V2_TESTNET.messageTransmitterV2, operator: 'Circle' as const, name: 'MessageTransmitterV2' },\n",
    '',
  );
  const mNoMtLines = mNoMt.computeRiskLines(await mNoMt.gatherRiskFacts({ transport, url: RPC, wallet: ME, to: MT, data: mintData, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('MUTANT (MessageTransmitterV2 not pinned) is caught: the mint card is generic again', generic(mNoMtLines, MT) && !mNoMtLines.some((l) => l.text === MINT_LINE));
  const mAnySpender = await importRiskMutant(
    "  const spender: PinnedSpender | null = (bridge?.name === 'TokenMessengerV2' ? bridge : null) ?? (ens?.name === 'ETHRegistrar' ? ens : null);",
    "  const spender: PinnedSpender | null = bridge ?? (ens?.name === 'ETHRegistrar' ? ens : null);",
  );
  check('MUTANT (any pinned bridge contract accepted as a spender) is caught: approve(MessageTransmitterV2) would get a spender line',
    mAnySpender.pinnedSpenderApprovalTarget(ARB_USDC, approveTo(MT), ARB, []) !== null);
}

console.log('pinned ENS contracts on the risk card (pass p23-handle finding 5):');
{
  const REG = ENS_V2_SEPOLIA.ethRegistrar;
  const FACTORY = ENS_V2_SEPOLIA.verifiableFactory;
  const REVERSE = ENS_V2_SEPOLIA.v1ReverseRegistrar;
  const SEP_USDC = ENS_V2_SEPOLIA_USDC.address;
  // Independent copies of the addresses (the engine comment, docs/WALLET_HANDLES.md section 3.2).
  check('the engine table holds ENS’s ETHRegistrar, VerifiableFactory and ENSv1 ReverseRegistrar on Sepolia, and Circle’s Sepolia USDC',
    REG === '0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3' && FACTORY === '0xDa70306C98E97eCe36F997a21368e53298572991' &&
      REVERSE === '0xA0a1AbcDAe1a2a4A2EF8e9113Ff0e02DD81DC0C6' && SEP_USDC === CCTP_V2_TESTNET_USDC[11155111]);
  const all = pinnedEnsContracts();
  // Phase 25 (pass p25-emu1): the ENSv2 .eth registry joins them — an NFT send of a name token goes to it.
  const NAMES = ENS_V2_SEPOLIA.ethRegistry;
  check('the engine table holds ENS’s ENSv2 .eth registry on Sepolia (an independent copy, docs/WALLET_HANDLES.md section 3.2)',
    NAMES === '0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4');
  check('four pinned ENS contracts, all on Ethereum Sepolia', all.length === 4 && all.every((c) => c.chain === SEPOLIA && c.operator === 'ENS') &&
    all.map((c) => c.name).join() === 'ETHRegistrar,VerifiableFactory,ReverseRegistrar (ENSv1),.eth registry');
  const lookAlike = (a) => (a.slice(0, -1) + (a.slice(-1).toLowerCase() === 'a' ? 'b' : 'a')).toLowerCase();
  check('ensContractAt: exact pair only (lower case matches; a look-alike, mainnet, Base Sepolia and a malformed address do not)',
    ensContractAt(SEPOLIA, REG)?.name === 'ETHRegistrar' && ensContractAt(SEPOLIA, REG.toLowerCase()) !== null && ensContractAt(SEPOLIA, lookAlike(REG)) === null &&
      ensContractAt(MAINNET, REG) === null && ensContractAt('eip155:84532', REG) === null && ensContractAt(SEPOLIA, REG + '00') === null);
  const OWNER = ME;
  const RESOLVER = predictVerifiableProxyAddress(OWNER, ensOwnedResolverSalt(OWNER));
  const other = ensContractAt(SEPOLIA, RESOLVER);
  check('the owner’s own resolver is named only with its owner, derived from ENS’s pinned factory (no owner, another owner, mainnet: not named)',
    other === null && ensContractAt(SEPOLIA, RESOLVER, OWNER)?.name === 'resolver' && ensContractAt(SEPOLIA, RESOLVER, OWNER)?.address === RESOLVER &&
      ensContractAt(SEPOLIA, RESOLVER, DRAINER) === null && ensContractAt(MAINNET, RESOLVER, OWNER) === null);
  const REG_LINE = `This transaction goes to ENS’s ETHRegistrar on Ethereum Sepolia (${REG}), pinned by this wallet from ENS’s published Sepolia deployments.`;
  const FACTORY_LINE = `This transaction goes to ENS’s VerifiableFactory on Ethereum Sepolia (${FACTORY}), pinned by this wallet from ENS’s published Sepolia deployments.`;
  const REVERSE_LINE = `This transaction goes to ENS’s ReverseRegistrar (ENSv1) on Ethereum Sepolia (${REVERSE}), pinned by this wallet from ENS’s published Sepolia deployments.`;
  const RESOLVER_LINE = `This transaction goes to your own ENS resolver on Ethereum Sepolia (${RESOLVER}): the address ENS’s pinned VerifiableFactory derives for the name’s owner ${OWNER}.`;
  check('the lines (exact): registrar, factory, reverse registrar, own resolver',
    ensContractText(ensContractAt(SEPOLIA, REG)) === REG_LINE && ensContractText(ensContractAt(SEPOLIA, FACTORY)) === FACTORY_LINE &&
      ensContractText(ensContractAt(SEPOLIA, REVERSE)) === REVERSE_LINE && ensContractText(ensContractAt(SEPOLIA, RESOLVER, OWNER)) === RESOLVER_LINE);

  node = defaultNode();
  node.chainId = '0xaa36a7';
  for (const a of [REG, FACTORY, REVERSE, RESOLVER, SEP_USDC, lookAlike(REG)]) {
    node.codes[a.toLowerCase()] = '0x6080604052';
    node.deployedAt[a.toLowerCase()] = HEAD - 150n;
  }
  const sepKnown = approvalTokensForChain([], SEPOLIA).map((t) => ({ address: t.address, symbol: t.symbol }));
  check('Sepolia USDC is among the known tokens the card is given', sepKnown.some((t) => t.address.toLowerCase() === SEP_USDC.toLowerCase()));
  const generic = (lines, address) => lines.some((l) => l.text === `This transaction goes to a contract (${address}).`) || lines.some((l) => l.type === 'new-contract' || l.type === 'contract-age-unknown' || /^first-interaction/.test(l.type));
  const card = async (to, data, extra = {}) => {
    calls = [];
    return computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: OWNER, to, data, chainCaip2: SEPOLIA, trackedTokens: sepKnown, loadOwnMultisigs: null, ...extra }));
  };
  const someCall = '0xf14fcbc8' + '11'.repeat(32);
  for (const [label, to, line] of [['the registrar (commit, register)', REG, REG_LINE], ['the factory (the resolver’s creation)', FACTORY, FACTORY_LINE], ['the ENSv1 reverse registrar (setName)', REVERSE, REVERSE_LINE]]) {
    const lines = await card(to, someCall);
    check(`${label}: exactly one line naming it, no "goes to a contract", no age line, no first-transfer search`,
      lines.length === 1 && lines[0].text === line && !generic(lines, to) && !calls.some((c) => c.method === 'eth_getLogs'), lines.map((l) => l.text).join(' | '));
  }
  const own = await card(RESOLVER, '0xb4436dde', { ensResolverOwner: OWNER });
  check('the owner’s own resolver (setAddress), with its owner passed: one line, no "first time sending to it" search',
    own.length === 1 && own[0].text === RESOLVER_LINE && !calls.some((c) => c.method === 'eth_getLogs'), own.map((l) => l.text).join(' | '));
  const noOwner = await card(RESOLVER, '0xb4436dde');
  check('control: the same resolver without its owner keeps the generic lines (it is not guessed)', generic(noOwner, RESOLVER) && !noOwner.some((l) => /ENS/.test(l.text)));
  const wrongOwner = await card(RESOLVER, '0xb4436dde', { ensResolverOwner: DRAINER });
  check('control: another owner keeps the generic lines', generic(wrongOwner, RESOLVER) && !wrongOwner.some((l) => /ENS/.test(l.text)));
  const lookCard = await card(lookAlike(REG), someCall);
  check('control: a LOOK-ALIKE registrar keeps every generic line and no pinned line', generic(lookCard, lookAlike(REG)) && !lookCard.some((l) => /pinned by this wallet/.test(l.text)));
  const approveTo = (spender, amount) => erc20Iface.encodeFunctionData('approve', [spender, amount]);
  const EXACT_LINE = `This approves ENS’s ETHRegistrar on Ethereum Sepolia (${REG}), pinned by this wallet from ENS’s published Sepolia deployments, to take USDC from this account through its token contract ${SEP_USDC}.`;
  const ZERO_LINE = `This sets to 0 what ENS’s ETHRegistrar on Ethereum Sepolia (${REG}), pinned by this wallet from ENS’s published Sepolia deployments, may take in USDC from this account through its token contract ${SEP_USDC}.`;
  const exact = await card(SEP_USDC, approveTo(REG, 613_701n));
  check('the exact approval for the registrar: the card describes the SPENDER (one line), never the USDC contract', exact.length === 1 && exact[0].text === EXACT_LINE, exact.map((l) => l.text).join(' | '));
  const zero = await card(SEP_USDC, approveTo(REG, 0n));
  check('the zero approval ("Remove the USDC approval"): one line saying it sets the registrar to 0, no "goes to a contract", no age line, no search',
    zero.length === 1 && zero[0].text === ZERO_LINE && !generic(zero, SEP_USDC) && !calls.some((c) => c.method === 'eth_getLogs'), zero.map((l) => l.text).join(' | '));
  check('pinnedSpenderApprovalTarget: the registrar is a spender (amount read from the calldata); the factory and the reverse registrar are not',
    pinnedSpenderApprovalTarget(SEP_USDC, approveTo(REG, 0n), SEPOLIA, [])?.amount === 0n && pinnedSpenderApprovalTarget(SEP_USDC, approveTo(REG, 7n), SEPOLIA, [])?.amount === 7n &&
      pinnedSpenderApprovalTarget(SEP_USDC, approveTo(FACTORY, 1n), SEPOLIA, []) === null && pinnedSpenderApprovalTarget(SEP_USDC, approveTo(REVERSE, 1n), SEPOLIA, []) === null &&
      pinnedSpenderApprovalTarget(SEP_USDC, approveTo(REG, 1n), MAINNET, []) === null);
  const lookSpender = await card(SEP_USDC, approveTo(lookAlike(REG), 0n));
  check('control: a zero approval to a LOOK-ALIKE registrar keeps the generic lines', generic(lookSpender, SEP_USDC) && !lookSpender.some((l) => /pinned by this wallet/.test(l.text)));
  check('the bridge approval line is unchanged for a non-zero amount (Circle wording)',
    bridgeApprovalText({ contract: SEP_USDC, symbol: 'USDC', spender: bridgeContractAt(SEPOLIA, CCTP_V2_TESTNET.tokenMessengerV2), amount: 5n }) ===
      `This approves Circle’s TokenMessengerV2 on Ethereum Sepolia (${CCTP_V2_TESTNET.tokenMessengerV2}), pinned by this wallet from Circle’s published test-network addresses, to take USDC from this account through its token contract ${SEP_USDC}.`);
  delete node.codes[REG.toLowerCase()];
  const noCode = await card(REG, someCall);
  check('control: the registrar address WITHOUT code keeps the no-code warning and no pinned line',
    noCode.some((l) => l.type === 'no-code-recipient-with-calldata' && l.tone === 'warning') && !noCode.some((l) => /pinned by this wallet/.test(l.text)));
  node.codes[REG.toLowerCase()] = '0x6080604052';

  // Phase 25 (pass p25-emu1): the NFT send of a name token (safeTransferFrom on the registry, the recipient as counterparty).
  const NAMES_LINE = `This transaction goes to ENS’s .eth registry on Ethereum Sepolia (${NAMES}), pinned by this wallet from ENS’s published Sepolia deployments.`;
  check('the .eth registry line (exact)', ensContractText(ensContractAt(SEPOLIA, NAMES)) === NAMES_LINE);
  check('ensContractAt: the .eth registry on Sepolia only (a look-alike and mainnet are not it)',
    ensContractAt(SEPOLIA, NAMES)?.name === '.eth registry' && ensContractAt(SEPOLIA, lookAlike(NAMES)) === null && ensContractAt(MAINNET, NAMES) === null);
  check('the .eth registry is not a pinned SPENDER (an approval naming it gets no spender line)',
    pinnedSpenderApprovalTarget(SEP_USDC, approveTo(NAMES, 1n), SEPOLIA, []) === null);
  const NAME_TOKEN = 107181001793261787019947468798099945113213622994001304673526358454509684916224n;
  const sendName = new Interface(['function safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes data)'])
    .encodeFunctionData('safeTransferFrom', [OWNER, DRAINER, NAME_TOKEN, 1n, '0x']);
  node.codes[NAMES.toLowerCase()] = '0x6080604052';
  node.deployedAt[NAMES.toLowerCase()] = HEAD - 150n;
  node.codes[lookAlike(NAMES).toLowerCase()] = '0x6080604052';
  node.deployedAt[lookAlike(NAMES).toLowerCase()] = HEAD - 150n;
  const nameCard = await card(NAMES, sendName, { counterparty: DRAINER });
  check('an NFT send of a name token: the card names ENS’s .eth registry, with no "goes to a contract" and no age line for it',
    nameCard.some((l) => l.text === NAMES_LINE) && !nameCard.some((l) => l.text === `This transaction goes to a contract (${NAMES}).`) &&
      !nameCard.some((l) => l.type === 'new-contract' || l.type === 'contract-age-unknown'), nameCard.map((l) => l.text).join(' | '));
  check('…and the recipient is still searched for a first transfer (the pinned registry does not stop that search)',
    calls.some((c) => c.method === 'eth_getLogs') && nameCard.some((l) => /^first-interaction/.test(l.type)), nameCard.map((l) => l.type).join(' | '));
  const lookName = await card(lookAlike(NAMES), sendName, { counterparty: DRAINER });
  check('control: the same send to a LOOK-ALIKE registry keeps the generic contract line and no pinned line',
    lookName.some((l) => l.text === `This transaction goes to a contract (${lookAlike(NAMES)}).`) && !lookName.some((l) => /pinned by this wallet/.test(l.text)),
    lookName.map((l) => l.text).join(' | '));

  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-approvals-ens-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let n = 0;
  const importRiskMutant = async (from, to) => {
    const relPath = 'src/wallet/risk.ts';
    const original = readFileSync(join(HERE, '..', relPath), 'utf8');
    if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    const originalDir = dirname(join(HERE, '..', relPath));
    const rewritten = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    n += 1;
    const file = join(MUTANT_DIR, `m${n}-risk.ts`);
    writeFileSync(file, rewritten);
    return import(pathToFileURL(file).href);
  };
  const mEns = await importRiskMutant("    if (ensRef && toClass.kind === 'contract') {", '    if (false) {');
  calls = [];
  const mEnsLines = mEns.computeRiskLines(await mEns.gatherRiskFacts({ transport, url: RPC, wallet: OWNER, to: REG, data: someCall, chainCaip2: SEPOLIA, trackedTokens: sepKnown, loadOwnMultisigs: null }));
  check('MUTANT (the registrar card generic again) is caught', generic(mEnsLines, REG) && !mEnsLines.some((l) => l.text === REG_LINE));
  const mChain = await importRiskMutant("  if (!ADDRESS.test(address) || chainCaip2 !== ENS_PINNED_CHAIN) return null;", '  if (!ADDRESS.test(address)) return null;');
  check('MUTANT (chain not compared for an ENS contract) is caught', mChain.ensContractAt(MAINNET, REG) !== null && ensContractAt(MAINNET, REG) === null);
  const mGuess = await importRiskMutant('  if (predicted.toLowerCase() !== lower) return null;', '');
  check('MUTANT (any address taken as the owner’s resolver) is caught', mGuess.ensContractAt(SEPOLIA, DRAINER, OWNER) !== null && ensContractAt(SEPOLIA, DRAINER, OWNER) === null);
  const mNames = await importRiskMutant(
    "    { chain: ENS_PINNED_CHAIN, address: ENS_V2_SEPOLIA.ethRegistry, operator: 'ENS', name: '.eth registry' },\n",
    '',
  );
  calls = [];
  const mNamesLines = mNames.computeRiskLines(await mNames.gatherRiskFacts({ transport, url: RPC, wallet: OWNER, to: NAMES, data: sendName, counterparty: DRAINER, chainCaip2: SEPOLIA, trackedTokens: sepKnown, loadOwnMultisigs: null }));
  check('MUTANT (the .eth registry not pinned) is caught: the name-token send gets the generic contract line',
    !mNamesLines.some((l) => l.text === NAMES_LINE) && mNamesLines.some((l) => l.text === `This transaction goes to a contract (${NAMES}).`));
  const mZero = await importRiskMutant('  if (approval.amount === 0n) {', '  if (false) {');
  calls = [];
  const mZeroLines = mZero.computeRiskLines(await mZero.gatherRiskFacts({ transport, url: RPC, wallet: OWNER, to: SEP_USDC, data: approveTo(REG, 0n), chainCaip2: SEPOLIA, trackedTokens: sepKnown, loadOwnMultisigs: null }));
  check('MUTANT (a zero approval described as taking USDC) is caught', mZeroLines.some((l) => l.text === EXACT_LINE) && !mZeroLines.some((l) => l.text === ZERO_LINE));
}

console.log('pinned lending contract on the risk card (phase 26 item 2: Aave v3’s Pool on Arbitrum Sepolia):');
{
  const ARB = 'eip155:421614';
  const D = LENDING_DEPLOYMENTS[ARB];
  // The addresses as bgd-labs/aave-address-book d4c2848e src/AaveV3ArbitrumSepolia.sol lines 12 and 79 list them, pinned here independently.
  const POOL = '0xBfC91D59fdAA134A4ED45f7B584cAf96D7792Eff';
  const ARB_USDC = '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d';
  check('the engine table holds Aave’s documented Arbitrum Sepolia Pool and Circle’s USDC as the reserve', D.pool === POOL && D.asset.address === ARB_USDC);
  const all = pinnedLendingContracts();
  check('one pinned lending contract: Aave v3’s Pool on Arbitrum Sepolia, none on mainnet or another network',
    all.length === 1 && all[0].chain === ARB && all[0].address === POOL && all[0].operator === 'Aave v3' && all[0].name === 'Pool');
  const poolLookAlike = (POOL.slice(0, -1) + (POOL.slice(-1).toLowerCase() === 'f' ? 'e' : 'f')).toLowerCase();
  check('lendingContractAt: exact pair only (lower case matches; a look-alike, mainnet, Sepolia and a malformed address do not)',
    lendingContractAt(ARB, POOL)?.name === 'Pool' && lendingContractAt(ARB, POOL.toLowerCase()) !== null && lendingContractAt(ARB, poolLookAlike) === null &&
      lendingContractAt(MAINNET, POOL) === null && lendingContractAt('eip155:11155111', POOL) === null && lendingContractAt(ARB, POOL + '00') === null);
  const POOL_LINE = `This transaction goes to Aave v3’s Pool on Arbitrum Sepolia (${POOL}), pinned by this wallet from Aave’s published address book.`;
  check('the supply / withdraw line (exact)', lendingContractText(lendingContractAt(ARB, POOL)) === POOL_LINE);
  const APPROVE_LINE = `This approves Aave v3’s Pool on Arbitrum Sepolia (${POOL}), pinned by this wallet from Aave’s published address book, to take USDC from this account through its token contract ${ARB_USDC}.`;
  check('the approval line (exact)', bridgeApprovalText({ contract: ARB_USDC, symbol: 'USDC', spender: lendingContractAt(ARB, POOL) }) === APPROVE_LINE);

  node = defaultNode();
  node.chainId = '0x66eee';
  for (const a of [POOL, poolLookAlike, ARB_USDC]) {
    node.codes[a.toLowerCase()] = '0x6080604052';
    node.deployedAt[a.toLowerCase()] = HEAD - 150n;
  }
  const arbKnown = approvalTokensForChain([], ARB).map((t) => ({ address: t.address, symbol: t.symbol }));
  const poolIface = new Interface(['function supply(address,uint256,address,uint16)', 'function withdraw(address,uint256,address)']);
  const supplyData = poolIface.encodeFunctionData('supply', [ARB_USDC, 100_000n, ME, 0]);
  const withdrawData = poolIface.encodeFunctionData('withdraw', [ARB_USDC, MAX_UINT256, ME]);
  const approveTo = (spender, amount = 100_000n) => erc20Iface.encodeFunctionData('approve', [spender, amount]);
  const generic = (lines, address) => lines.some((l) => l.text === `This transaction goes to a contract (${address}).`) || lines.some((l) => l.type === 'new-contract' || l.type === 'contract-age-unknown' || /^first-interaction/.test(l.type));
  for (const [what, data] of [['the supply', supplyData], ['the withdrawal', withdrawData]]) {
    calls = [];
    const lines = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: POOL, data, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
    check(`${what}: exactly one line naming Aave v3’s pinned Pool`, lines.length === 1 && lines[0].text === POOL_LINE && lines[0].tone === 'notice', lines.map((l) => l.text).join(' | '));
    check(`…${what}: no "goes to a contract", no age line, no first-interaction search`, !generic(lines, POOL) && !calls.some((c) => c.method === 'eth_getLogs'));
  }
  const lookAlike = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: poolLookAlike, data: supplyData, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: a supply to a Pool LOOK-ALIKE (one digit off) keeps the generic lines and no pinned line',
    generic(lookAlike, poolLookAlike) && !lookAlike.some((l) => /pinned by this wallet/.test(l.text)), lookAlike.map((l) => l.text).join(' | '));
  node.codes[POOL.toLowerCase()] = '0x';
  const noCode = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: POOL, data: supplyData, chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: the pinned Pool address WITHOUT code is not named (code at the target is required)', !noCode.some((l) => l.text === POOL_LINE), noCode.map((l) => l.text).join(' | '));
  node.codes[POOL.toLowerCase()] = '0x6080604052';
  calls = [];
  const approve = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(POOL), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('the exact approval: the card describes the SPENDER (Aave’s Pool, one line), never the USDC contract', approve.length === 1 && approve[0].text === APPROVE_LINE, approve.map((l) => l.text).join(' | '));
  check('…no first-transfer search about the token contract', !generic(approve, ARB_USDC) && !calls.some((c) => c.method === 'eth_getLogs'));
  const approveLookAlike = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(poolLookAlike), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('control: an approval naming a Pool LOOK-ALIKE as spender is not described by the spender', !approveLookAlike.some((l) => /pinned by this wallet/.test(l.text)) &&
    pinnedSpenderApprovalTarget(ARB_USDC, approveTo(poolLookAlike), ARB, []) === null);
  check('pinnedSpenderApprovalTarget: Aave’s Pool is a spender on Arbitrum Sepolia only, with the amount read from the calldata',
    pinnedSpenderApprovalTarget(ARB_USDC, approveTo(POOL, 7n), ARB, [])?.amount === 7n && pinnedSpenderApprovalTarget(ARB_USDC, approveTo(POOL), MAINNET, []) === null &&
      pinnedSpenderApprovalTarget(ARB_USDC, approveTo(POOL), 'eip155:11155111', []) === null);
  const unlimited = computeRiskLines(await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ARB_USDC, data: approveTo(POOL, MAX_UINT256), chainCaip2: ARB, trackedTokens: arbKnown, loadOwnMultisigs: null }));
  check('an UNLIMITED approval to Aave’s Pool keeps its warning beside the spender line',
    unlimited.some((l) => l.type === 'unlimited-approval' && l.tone === 'warning') && unlimited.some((l) => l.text === APPROVE_LINE));
  node.chainId = '0xaa36a7';

  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-approvals-lending-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let lm = 0;
  const importRiskMutant = async (from, to) => {
    const relPath = 'src/wallet/risk.ts';
    const original = readFileSync(join(HERE, '..', relPath), 'utf8');
    if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    const originalDir = dirname(join(HERE, '..', relPath));
    const rewritten = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    lm += 1;
    const file = join(MUTANT_DIR, `ml${lm}-risk.ts`);
    writeFileSync(file, rewritten);
    return import(pathToFileURL(file).href);
  };
  const mChain = await importRiskMutant(
    'return pinnedLendingContracts().find((c) => c.chain === chainCaip2 && c.address.toLowerCase() === lower) ?? null;',
    'return pinnedLendingContracts().find((c) => c.address.toLowerCase() === lower) ?? null;',
  );
  check('MUTANT (chain not compared for Aave’s Pool) is caught', mChain.lendingContractAt('eip155:11155111', POOL) !== null && lendingContractAt('eip155:11155111', POOL) === null);
  const mSpender = await importRiskMutant('  const named: PinnedSpender | null = spender ?? lending;', '  const named: PinnedSpender | null = spender;');
  check('MUTANT (Aave’s Pool not accepted as a spender) is caught', mSpender.pinnedSpenderApprovalTarget(ARB_USDC, approveTo(POOL), ARB, []) === null);
}

// Slice p32-1i (pass p32-1h finding 2): the first-interaction notice for a sender whose transfers travel in another
// party's transaction (a bundler's handleOps). The engine's isFirstInteraction confirms a Transfer only from a
// transaction whose own sender is the wallet, so for such a sender nothing sent through the bundler is ever confirmed,
// and "No earlier transfers from you to this address were found" was not true. The caller now says so
// (transfersSubmittedByOthers); nothing read from the chain changes the sentence.
{
  console.log('first interaction, transfers submitted by others (slice p32-1i):');
  const TRACKED = [{ address: USDC, symbol: 'USDC' }];
  const NEW_EN = en['risk.first.submittedByOthers'];
  const NO_INDEXER = '(Plain ETH transfers cannot be checked without a history indexer.)';
  // The notice as it read before this slice, byte for byte (the 72,000-block search on the fake node).
  const TODAY = 'No earlier transfers from you to this address were found. This may be your first time sending to it, so ' +
    'double-check every character of the address. Searched: USDC transfers in blocks 928001–1000000 (the last 72,000 ' +
    'blocks, about 10 days). ' + NO_INDEXER;
  const firstLine = (lines) => lines.find((l) => /^first-interaction/.test(l.type));
  const gather = (extra = {}, risk = { gatherRiskFacts, computeRiskLines }) =>
    risk.gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: MAINNET, trackedTokens: TRACKED, ...extra })
      .then((facts) => ({ facts, lines: risk.computeRiskLines(facts) }));
  // The candidate sets: none; one zero-value log; fifty zero-value logs; seven non-zero logs from transactions
  // someone else sent (five looked up, two beyond maxTxLookups).
  const sets = {
    none: () => [],
    oneZero: () => [transferLog(USDC, ME, DRAINER, 0n, HEAD - 3n, 300)],
    fiftyZero: () => Array.from({ length: 50 }, (_, i) => transferLog(USDC, ME, DRAINER, 0n, HEAD - 1n - BigInt(i), 310 + i)),
    sevenForeign: () => Array.from({ length: 7 }, (_, i) => transferLog(USDC, ME, DRAINER, 250_000n, HEAD - 100n - BigInt(i), 370 + i)),
  };
  const run = async (setName, extra, risk) => {
    node = defaultNode();
    node.logs = sets[setName]();
    for (let i = 0; i < 7; i++) node.txFrom[hash(370 + i)] = ROUTER; // a bundler's or an attacker's transaction
    return gather(extra, risk);
  };
  const outcomes = {};
  for (const name of Object.keys(sets)) outcomes[name] = await run(name, { transfersSubmittedByOthers: true });
  check('the four candidate sets give 0, 1, 50 and 7 rejected candidates and nothing confirmed',
    outcomes.none.facts.firstInteraction?.rejectedCandidates === 0 && outcomes.oneZero.facts.firstInteraction?.rejectedCandidates === 1 &&
      outcomes.fiftyZero.facts.firstInteraction?.rejectedCandidates === 50 && outcomes.sevenForeign.facts.firstInteraction?.rejectedCandidates === 7 &&
      Object.values(outcomes).every((o) => o.facts.firstInteraction?.known === false),
    Object.values(outcomes).map((o) => o.facts.firstInteraction?.rejectedCandidates).join(','));
  const line = firstLine(outcomes.none.lines);
  check('option set, token search ran, nothing confirmed: the new sentence replaces "none found" and the token scope; the ETH part stays',
    line?.type === 'first-interaction-unknown' && line.tone === 'notice' && line.text === `${NEW_EN} ${NO_INDEXER}`, line?.text);
  check('…the new sentence still says to double-check every character of the address, and never "No earlier transfers"',
    line.text.includes('double-check every character of the address') && !line.text.includes('No earlier transfers') && !line.text.includes('Searched: USDC'));
  const same = JSON.stringify(outcomes.none.lines);
  check('…the whole card is byte-for-byte the same with 0, 1 or 50 zero-value candidates and with 7 candidates from another sender',
    ['oneZero', 'fiftyZero', 'sevenForeign'].every((n) => JSON.stringify(outcomes[n].lines) === same));

  // Without the option, or with it false: exactly as before.
  const plain = {};
  for (const name of Object.keys(sets)) plain[name] = await run(name, {});
  const off = await run('sevenForeign', { transfersSubmittedByOthers: false });
  check('option omitted: the notice is exactly the sentence of before, for every candidate set',
    Object.values(plain).every((o) => firstLine(o.lines)?.type === 'first-interaction-unknown' && firstLine(o.lines).text === TODAY), firstLine(plain.none.lines)?.text);
  check('option false: the facts and the card equal the option omitted (no new key in the facts)',
    JSON.stringify(off.lines) === JSON.stringify(plain.sevenForeign.lines) && !('transfersSubmittedByOthers' in off.facts) && !('transfersSubmittedByOthers' in plain.none.facts) &&
      outcomes.none.facts.transfersSubmittedByOthers === true);
  check('option set: every line other than the first-interaction notice is the same as without it',
    JSON.stringify(outcomes.none.lines.filter((l) => !/^first-interaction/.test(l.type))) === JSON.stringify(plain.none.lines.filter((l) => !/^first-interaction/.test(l.type))));

  // A confirmed earlier transfer (an account that once sent from its own transaction, such as an EIP-7702 account
  // that sent as a regular account): known, no notice, with the option exactly as without it.
  const confirmed = async (extra) => {
    node = defaultNode();
    node.logs = [transferLog(USDC, ME, DRAINER, 0n, HEAD - 2n, 400), transferLog(USDC, ME, DRAINER, 9n, HEAD - 50n, 401)];
    node.txFrom[hash(401)] = ME;
    return gather(extra);
  };
  const cOn = await confirmed({ transfersSubmittedByOthers: true });
  const cOff = await confirmed({});
  check('a confirmed earlier transfer: known, no first-interaction line, the card the same with and without the option',
    cOn.facts.firstInteraction?.known === true && !firstLine(cOn.lines) && JSON.stringify(cOn.lines) === JSON.stringify(cOff.lines));

  // The token search did not run (no tokens on Base Sepolia, or every search refused): the option changes nothing.
  const indexerOf = (transfers) => async (method) => {
    if (method !== 'alchemy_getAssetTransfers') throw new Error('unexpected ' + method);
    return { transfers };
  };
  const elsewhere = { from: ME.toLowerCase(), to: ROUTER.toLowerCase(), category: 'internal' };
  const noTokens = async (extra) => {
    node = defaultNode();
    return gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: 'eip155:84532', trackedTokens: [], indexerTransport: indexerOf([elsewhere]), ...extra })
      .then((facts) => computeRiskLines(facts));
  };
  const ntOn = await noTokens({ transfersSubmittedByOthers: true });
  const ntOff = await noTokens({});
  check('no token search (no tokens), ETH searched: the option changes nothing ("none found" and the ETH scope as before)',
    JSON.stringify(ntOn) === JSON.stringify(ntOff) && firstLine(ntOn)?.text === `${en['risk.first.noneFound']} ${en['risk.first.nativeComplete']}`, firstLine(ntOn)?.text);
  const refused = async (extra) => {
    node = defaultNode();
    node.depth = 0n;
    return gather({ indexerTransport: indexerOf([elsewhere]), ...extra }).then((o) => o.lines);
  };
  const rfOn = await refused({ transfersSubmittedByOthers: true });
  const rfOff = await refused({});
  check('token search refused, ETH searched: the option changes nothing',
    JSON.stringify(rfOn) === JSON.stringify(rfOff) && firstLine(rfOn)?.text === `${en['risk.first.noneFound']} ${en['risk.first.tokensRefused']} ${en['risk.first.nativeComplete']}`, firstLine(rfOn)?.text);
  // Both searches ran, nothing found: the new sentence, then the ETH search's own scope.
  const both = await (async () => {
    node = defaultNode();
    return gather({ transfersSubmittedByOthers: true, indexerTransport: indexerOf([elsewhere]) });
  })();
  check('both searches ran, nothing found: the new sentence, then "Searched: every ETH transfer you sent…"',
    firstLine(both.lines)?.text === `${NEW_EN} ${en['risk.first.nativeComplete']}`, firstLine(both.lines)?.text);
  const nativeKnown = await (async () => {
    node = defaultNode();
    return gather({ transfersSubmittedByOthers: true, indexerTransport: indexerOf([{ from: ME.toLowerCase(), to: DRAINER.toLowerCase(), category: 'internal' }]) });
  })();
  check('an earlier ETH transfer listed by the indexer: no first-interaction line, option or not', nativeKnown.facts.nativeInteraction?.known === true && !firstLine(nativeKnown.lines));
  const selfSend = await gatherRiskFacts({ transport, url: RPC, wallet: ME, to: ME, chainCaip2: MAINNET, trackedTokens: TRACKED, transfersSubmittedByOthers: true });
  check('a send to the wallet itself: still no first-interaction line', !firstLine(computeRiskLines(selfSend)));

  // Spanish: the same line in the Spanish draft, with the ETH part in Spanish.
  setActiveLanguage('es');
  const esLine = firstLine(computeRiskLines(outcomes.none.facts));
  setActiveLanguage('en');
  check('Spanish: the new sentence in the Spanish draft, then the ETH part',
    esLine?.text === `${es['risk.first.submittedByOthers']} ${es['risk.first.nativeNeedsIndexer']}`, esLine?.text);

  // Every caller of RiskWarnings states the option, by how its screen sends (source check).
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const SEND_CALLER = 'screens/SendScreen.tsx';
  const EXPECTED_CALLERS = {
    [SEND_CALLER]: ['true', 'false', 'false', 'false'],
    'screens/SwapScreen.tsx': ['true', 'false', 'false'],
    'screens/StakingScreen.tsx': ['false', 'false', 'true'],
    'screens/BridgeScreen.tsx': ['false', 'false', 'true', 'false'],
    'screens/LendScreen.tsx': ['false', 'false', 'true'],
    'screens/HandleScreen.tsx': ['false', 'true', "rp.payerKind === 'smart'"],
    'screens/MultisigScreen.tsx': ['true'],
    'screens/ColdSignScreen.tsx': ['false'],
    'screens/ColdSignViews.tsx': ['true'],
    'components/WcApprovalSheet.tsx': ['false', 'true'],
    'components/PendingTransactions.tsx': ['false'],
  };
  const elementsOf = (src) => [...src.matchAll(/<RiskWarnings\b([\s\S]*?)\/>/g)].map((m) => m[1]);
  const callerProblems = (read) => {
    const p = [];
    for (const [file, want] of Object.entries(EXPECTED_CALLERS)) {
      const els = elementsOf(read(file));
      const got = els.map((e) => e.match(/transfersSubmittedByOthers=\{([^}]*)\}/)?.[1] ?? '(none)');
      // The Send screen is read over all its parts (scripts/screen-parts.mjs), whose order a split of the screen may
      // change, so its cards are compared as a set of values, each judged by its own value; every other file in order.
      const asSet = file === SEND_CALLER;
      const same = asSet ? JSON.stringify([...got].sort()) === JSON.stringify([...want].sort()) : JSON.stringify(got) === JSON.stringify(want);
      if (!same) p.push(`${file}: ${got.join(', ')} (expected ${want.join(', ')})`);
      // A true caller hands a bundler a quote's sender; a false one sends its own transaction.
      els.forEach((e, i) => {
        const wallet = e.match(/wallet=\{([^}]*)\}/)?.[1] ?? '';
        const value = asSet ? got[i] : want[i];
        if (value === 'true' && !/\bsender$/.test(wallet)) p.push(`${file} #${i + 1}: true for wallet ${wallet}`);
        if (value === 'false' && /\bsender$/.test(wallet)) p.push(`${file} #${i + 1}: false for wallet ${wallet}`);
      });
    }
    return p;
  };
  // The Send screen's row reads every part of the screen (the route file, a views file, a folder of its own), so the
  // risk cards stay checked when the screen is split; its parts are not counted again as files of their own.
  const SEND_PARTS = screenParts(appSource, 'Send').map((rel) => rel.replace(/^src\//, ''));
  // The approval sheet is read whole in the same way (its file and the files of its folder, wc-sheet-source.mjs).
  const SHEET_CALLER = 'components/WcApprovalSheet.tsx';
  const SHEET_PARTS = WC_SHEET_FILES.map((rel) => rel.replace(/^src\//, '')).filter((f) => f !== SHEET_CALLER);
  const readSrc = (file) => (file === SEND_CALLER ? partsText(appSource, screenParts(appSource, 'Send')) : file === SHEET_CALLER ? wcSheetText() : readFileSync(join(SRC, file), 'utf8'));
  const listed = Object.keys(EXPECTED_CALLERS);
  // Folders too: a screen split into parts keeps them in src/screens/<name>/.
  const allFiles = (dir) => readdirSync(join(SRC, dir), { recursive: true }).filter((f) => f.endsWith('.tsx')).sort().map((f) => `${dir}/${f}`);
  const rendering = [...allFiles('screens'), ...allFiles('components')].filter((f) => f !== 'components/RiskWarnings.tsx' && (f === SEND_CALLER || !SEND_PARTS.includes(f)) && !SHEET_PARTS.includes(f) && elementsOf(readSrc(f)).length > 0);
  check('every file that renders RiskWarnings is listed, 26 elements in all',
    JSON.stringify([...rendering].sort()) === JSON.stringify([...listed].sort()) && listed.reduce((n, f) => n + elementsOf(readSrc(f)).length, 0) === 26,
    rendering.filter((f) => !listed.includes(f)).join(', '));
  check('each caller passes the option its screen establishes (true where a bundler submits the quote’s sender)', callerProblems(readSrc).length === 0, callerProblems(readSrc).join(' | '));
  const rw = readSrc('components/RiskWarnings.tsx');
  const rwOk = (s) => /\n  transfersSubmittedByOthers: boolean;\n/.test(s) && /\n        transfersSubmittedByOthers,\n/.test(s) &&
    /\|\$\{transfersSubmittedByOthers \? 'others' : 'own'\}`;/.test(s);
  check('RiskWarnings requires the prop, passes it to gatherRiskFacts and keys the checks on it', rwOk(rw));

  // Mutants: risk.ts rewritten, and the sources above altered in memory; each must be caught.
  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-approvals-p32-1i-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let mn = 0;
  const importRiskMutant = async (from, to) => {
    const original = readFileSync(join(HERE, '..', 'src/wallet/risk.ts'), 'utf8');
    if (original.split(from).length !== 2) throw new Error(`mutation anchor not found once: ${from}`);
    const originalDir = join(HERE, '..', 'src/wallet');
    const rewritten = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    mn += 1;
    const file = join(MUTANT_DIR, `p32-1i-m${mn}-risk.ts`);
    writeFileSync(file, rewritten);
    return import(pathToFileURL(file).href);
  };
  const BRANCH = 'if (facts.transfersSubmittedByOthers === true && facts.firstInteraction) {';
  const GATHER = 'if (options.transfersSubmittedByOthers === true) facts.transfersSubmittedByOthers = true;';
  const m1 = await importRiskMutant(BRANCH, 'if (facts.firstInteraction) {');
  check('MUTANT (the option not required for the new sentence) is caught',
    firstLine((await run('none', {}, m1)).lines)?.text !== TODAY);
  const m2 = await importRiskMutant(BRANCH, 'if (facts.transfersSubmittedByOthers === true) {');
  check('MUTANT (the new sentence without a token search) is caught',
    JSON.stringify(await (async () => { node = defaultNode(); return m2.computeRiskLines(await m2.gatherRiskFacts({ transport, url: RPC, wallet: ME, to: DRAINER, chainCaip2: 'eip155:84532', trackedTokens: [], indexerTransport: indexerOf([elsewhere]), transfersSubmittedByOthers: true })); })()) !== JSON.stringify(ntOff));
  const m3 = await importRiskMutant(GATHER, '');
  check('MUTANT (gatherRiskFacts drops the option) is caught', firstLine((await run('none', { transfersSubmittedByOthers: true }, m3)).lines)?.text !== `${NEW_EN} ${NO_INDEXER}`);
  const m4 = await importRiskMutant(GATHER, 'if (options.transfersSubmittedByOthers !== undefined) facts.transfersSubmittedByOthers = true;');
  check('MUTANT (an explicit false taken as true) is caught', firstLine((await run('none', { transfersSubmittedByOthers: false }, m4)).lines)?.text !== TODAY);
  const m5 = await importRiskMutant(BRANCH, 'if (facts.transfersSubmittedByOthers === true && facts.firstInteraction && facts.firstInteraction.rejectedCandidates === 0) {');
  const m5a = await run('none', { transfersSubmittedByOthers: true }, m5);
  const m5b = await run('fiftyZero', { transfersSubmittedByOthers: true }, m5);
  check('MUTANT (the sentence depends on the rejected candidates) is caught', JSON.stringify(m5a.lines) !== JSON.stringify(m5b.lines));
  const m6 = await importRiskMutant("parts.push(t('risk.first.submittedByOthers'));", "parts.push(t('risk.first.submittedByOthers'));\n    parts.push(firstInteractionScope(facts.firstInteraction, facts.firstInteractionTokens ?? [], facts.chainCaip2));");
  check('MUTANT (the token scope kept beside the new sentence) is caught', firstLine((await run('none', { transfersSubmittedByOthers: true }, m6)).lines)?.text !== `${NEW_EN} ${NO_INDEXER}`);
  const swapped = (file, from, to) => (f) => (f === file ? readSrc(f).replace(from, to) : readSrc(f));
  check('MUTANT (the Send screen’s smart-account confirm passes false) is caught',
    callerProblems(swapped('screens/SendScreen.tsx', '{...aaRiskWarningTarget(quote)} transfersSubmittedByOthers={true}', '{...aaRiskWarningTarget(quote)} transfersSubmittedByOthers={false}')).length > 0);
  check('MUTANT (a regular-account confirm passes true) is caught',
    callerProblems(swapped('screens/LendScreen.tsx', 'transfersSubmittedByOthers={false}', 'transfersSubmittedByOthers={true}')).length > 0);
  check('MUTANT (the handle renewal passes true for every payer) is caught',
    callerProblems(swapped('screens/HandleScreen.tsx', "transfersSubmittedByOthers={rp.payerKind === 'smart'}", 'transfersSubmittedByOthers={true}')).length > 0);
  check('MUTANT (RiskWarnings does not pass the prop on) is caught', !rwOk(rw.replace('\n        transfersSubmittedByOthers,\n', '\n')));
  check('MUTANT (RiskWarnings leaves the prop out of its key) is caught', !rwOk(rw.replace("|${transfersSubmittedByOthers ? 'others' : 'own'}`;", '`;')));
}

// Slice p32-1j (pass p32-1h finding 2): the WalletConnect sheets passed the risk card only the call's `to` and data,
// so a dApp's token transfer was described as a call to the token contract and the "sent here before" searches
// looked for the token contract. They now spread dappCallRiskTarget: for exactly a transfer(recipient, amount) call
// with no ETH value, the recipient, used only when the card describes a listed token's transfer to it.
{
  console.log('dApp token transfers on the risk card (slice p32-1j):');
  const transferIface = new Interface([
    'function transfer(address to, uint256 value) returns (bool)',
    'function transferFrom(address from, address to, uint256 value) returns (bool)',
    'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  ]);
  const bytes = (hex) => Uint8Array.from(Buffer.from(hex.slice(2), 'hex'));
  const transferTo = (r, n = 5n) => bytes(transferIface.encodeFunctionData('transfer', [r, n]));
  const SEP_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const UNLISTED = COLL; // a contract outside the token list
  const OWN = '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA';
  const ownAccounts = [{ address: OWN, label: 'Account 2' }];
  const sepKnown = approvalTokensForChain([], SEPOLIA).map((t) => ({ address: t.address, symbol: t.symbol }));
  const fresh = () => {
    node = defaultNode();
    node.chainId = '0xaa36a7';
    for (const a of [SEP_USDC, UNLISTED, ROUTER]) node.codes[a.toLowerCase()] = '0x6080604052';
  };
  const topicTargets = () => calls.filter((c) => c.method === 'eth_getLogs').map((c) => c.params[0].topics?.[2]);
  // One card: the facts, the lines and the recipients the token search asked for.
  const cardOf = async (target, extra = {}, risk = { gatherRiskFacts, computeRiskLines }) => {
    calls = [];
    const facts = await risk.gatherRiskFacts({ transport, url: RPC, wallet: ME, chainCaip2: SEPOLIA, trackedTokens: sepKnown, ownAccounts, loadOwnMultisigs: null, transfersSubmittedByOthers: false, ...target, ...extra });
    return { facts, lines: risk.computeRiskLines(facts), searched: topicTargets() };
  };
  // Today's card: `to` and data only, exactly as both sheets passed them before this slice.
  const today = (call, extra) => cardOf({ to: call.to, ...(call.data !== undefined ? { data: call.data } : {}) }, extra);
  const viaSheet = (call, extra, risk) => cardOf(risk?.dappCallRiskTarget(call) ?? dappCallRiskTarget(call), extra, risk);
  const same = (a, b) => JSON.stringify(a.lines) === JSON.stringify(b.lines) && JSON.stringify(a.searched) === JSON.stringify(b.searched);
  // The card only: a listed address that turns out to have no code is gathered twice (see risk.ts gatherRiskFacts).
  const sameLines = (a, b) => JSON.stringify(a.lines) === JSON.stringify(b.lines);
  const text = (c) => c.lines.map((l) => l.text).join(' | ');

  // The pure function.
  const t1 = dappCallRiskTarget({ to: SEP_USDC, value: 0n, data: transferTo(DRAINER) });
  check('dappCallRiskTarget: transfer(recipient, amount) with no value -> the recipient (EIP-55), restricted to a token transfer',
    t1.to === SEP_USDC && t1.counterparty === DRAINER && t1.counterpartyOnlyForTokenTransfer === true && toHex(t1.data) === toHex(transferTo(DRAINER)), JSON.stringify({ ...t1, data: undefined }));
  const plain = (r) => r.counterparty === undefined && !('counterpartyOnlyForTokenTransfer' in r);
  const dirty = transferTo(DRAINER);
  dirty[4] = 1; // a non-zero byte in the address word's top 12 bytes
  const NON_CASES = {
    'a transfer with ETH value': { to: SEP_USDC, value: 1n, data: transferTo(DRAINER) },
    'a transfer with a trailing byte': { to: SEP_USDC, value: 0n, data: bytes(toHex(transferTo(DRAINER)) + '00') },
    'a transfer one byte short': { to: SEP_USDC, value: 0n, data: transferTo(DRAINER).slice(0, 67) },
    'a transfer with a dirty address word': { to: SEP_USDC, value: 0n, data: dirty },
    'transferFrom': { to: SEP_USDC, value: 0n, data: bytes(transferIface.encodeFunctionData('transferFrom', [ME, DRAINER, 5n])) },
    'approve': { to: SEP_USDC, value: 0n, data: bytes(erc20Iface.encodeFunctionData('approve', [DRAINER, 5n])) },
    'setApprovalForAll': { to: UNLISTED, value: 0n, data: bytes(nftIface.encodeFunctionData('setApprovalForAll', [MARKET, true])) },
    'permit': { to: SEP_USDC, value: 0n, data: bytes(transferIface.encodeFunctionData('permit', [ME, DRAINER, 5n, 9n, 27, '0x' + '11'.repeat(32), '0x' + '22'.repeat(32)])) },
    'a native send (no data)': { to: DRAINER, value: 7n },
    'a native send (empty data)': { to: DRAINER, value: 7n, data: new Uint8Array(0) },
    'another contract call': { to: ROUTER, value: 0n, data: bytes('0xd0e30db0') },
  };
  for (const [name, call] of Object.entries(NON_CASES)) {
    const r = dappCallRiskTarget(call);
    check(`dappCallRiskTarget: ${name} -> \`to\` and data only, as before`, plain(r) && r.to === call.to && (call.data === undefined ? !('data' in r) : r.data === call.data), JSON.stringify(Object.keys(r)));
  }

  // A listed token (Sepolia USDC, known) with code: the card is about the recipient, and so are the searches.
  fresh();
  const listedFresh = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(DRAINER) });
  check('listed token to a fresh address: the card opens with the transfer and names the recipient',
    listedFresh.lines[0]?.text === `This sends USDC through its token contract ${SEP_USDC} to a regular account with no contract code on this network (${DRAINER}).` &&
      !listedFresh.lines.some((l) => /goes to a contract/.test(l.text)), text(listedFresh));
  check('…the token search asks for transfers TO THE RECIPIENT, never to the token contract',
    listedFresh.searched.length > 0 && listedFresh.searched.every((t) => t === topicOf(DRAINER)), listedFresh.searched.join(','));
  const listedFreshToday = await today({ to: SEP_USDC, value: 0n, data: transferTo(DRAINER) });
  check('…(before this slice the same request described the token contract and searched for it)',
    listedFreshToday.lines[0]?.text === `This transaction goes to a contract (${SEP_USDC}).` && listedFreshToday.searched.every((t) => t === topicOf(SEP_USDC)), text(listedFreshToday));
  const listedContract = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(ROUTER) });
  check('listed token to a contract: "to a contract (recipient)", searched for the recipient',
    listedContract.lines.some((l) => l.text === `This sends USDC through its token contract ${SEP_USDC} to a contract (${ROUTER}).`) && listedContract.searched.every((t) => t === topicOf(ROUTER)), text(listedContract));
  const listedOwn = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(OWN) });
  check('listed token to one of the wallet’s own addresses: one own-account transfer line, no search',
    listedOwn.lines.length === 1 && listedOwn.lines[0].text === `This sends USDC through its token contract ${SEP_USDC} to one of your own accounts in this wallet: Account 2 (${OWN}).` && listedOwn.searched.length === 0, text(listedOwn));
  const listedBundler = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(DRAINER) }, { wallet: MARKET, transfersSubmittedByOthers: true });
  check('smart-account sheet (transfersSubmittedByOthers): the recipient card, with slice p32-1i’s sentence about the recipient',
    /^This sends USDC through its token contract/.test(listedBundler.lines[0]?.text ?? '') && listedBundler.lines.some((l) => l.text.startsWith(en['risk.first.submittedByOthers'])) &&
      listedBundler.searched.every((t) => t === topicOf(DRAINER)), text(listedBundler));

  // A contract outside the token list: exactly today's card, and its recipient is never searched for.
  for (const [name, r] of [['a fresh address', DRAINER], ['a contract', ROUTER], ['an own address', OWN]]) {
    const call = { to: UNLISTED, value: 0n, data: transferTo(r) };
    const after = await viaSheet(call);
    const before = await today(call);
    check(`unlisted contract, transfer to ${name}: exactly today’s card, the searches look for the contract as before`,
      same(after, before) && after.lines[0]?.text === `This transaction goes to a contract (${UNLISTED}).` && !after.searched.includes(topicOf(r)), `${text(after)} VS ${text(before)}`);
  }
  // A listed address whose code is missing or unreadable, a `to` that is the wallet's own, and a transfer to the
  // token contract itself: exactly today's card.
  fresh();
  delete node.codes[SEP_USDC.toLowerCase()];
  for (const r of [DRAINER, OWN]) {
    const call = { to: SEP_USDC, value: 0n, data: transferTo(r) };
    const after = await viaSheet(call);
    const before = await today(call);
    check(`listed token address WITHOUT code, recipient ${r === OWN ? 'own' : 'fresh'}: exactly today’s card (the no-code warning about the token address)`,
      sameLines(after, before) && after.lines.some((l) => l.type === 'no-code-recipient-with-calldata' && l.subject === SEP_USDC), text(after));
    check('…its first-interaction search, as today, looked for the token address (the last gathering)',
      before.searched.length > 0 && JSON.stringify(after.searched.slice(-before.searched.length)) === JSON.stringify(before.searched), after.searched.join(','));
  }
  fresh();
  const blind = { transport: async (method, params) => { if (method === 'eth_getCode' && params[0].toLowerCase() === SEP_USDC.toLowerCase()) throw new Error('down'); return transport(method, params); } };
  const blindAfter = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(OWN) }, blind);
  check('listed token whose code cannot be read, own recipient: exactly today’s card ("could not be checked" about the token address)',
    same(blindAfter, await today({ to: SEP_USDC, value: 0n, data: transferTo(OWN) }, blind)) && blindAfter.lines.some((l) => /could not be checked/.test(l.text) && l.subject === SEP_USDC), text(blindAfter));
  const ownTo = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(DRAINER) }, { ownAccounts: [{ address: SEP_USDC, label: 'Account 9' }] });
  check('a `to` that is the wallet’s own address: exactly today’s card', sameLines(ownTo, await today({ to: SEP_USDC, value: 0n, data: transferTo(DRAINER) }, { ownAccounts: [{ address: SEP_USDC, label: 'Account 9' }] })), text(ownTo));
  // A known liquid-staking token (withStakingTokens adds it inside gatherRiskFacts, not the caller's list).
  const SEP_STETH = LIDO_DEPLOYMENTS[SEPOLIA].stETH;
  node.codes[SEP_STETH.toLowerCase()] = '0x6080604052';
  const stethTransfer = await viaSheet({ to: SEP_STETH, value: 0n, data: transferTo(DRAINER) }, { trackedTokens: [] });
  check('a dApp transfer of Sepolia stETH with no tracked tokens: the recipient card',
    stethTransfer.lines[0]?.text === `This sends stETH through its token contract ${SEP_STETH} to a regular account with no contract code on this network (${DRAINER}).`, text(stethTransfer));
  // A listed token that is a NEW contract (a tracked token deployed 150 blocks ago, archive depth): its "new
  // contract" warning is the one warning about `to` the recipient card would leave out, so today's card is kept.
  fresh();
  node.deployedAt[UNLISTED.toLowerCase()] = HEAD - 150n;
  const youngTracked = [{ address: UNLISTED, symbol: 'NEWT' }];
  const youngCall = { to: UNLISTED, value: 0n, data: transferTo(DRAINER) };
  const youngAfter = await viaSheet(youngCall, { trackedTokens: youngTracked });
  check('a tracked token deployed 150 blocks ago: exactly today’s card, with its "new contract" warning about the token',
    sameLines(youngAfter, await today(youngCall, { trackedTokens: youngTracked })) && youngAfter.lines.some((l) => l.type === 'new-contract' && l.subject === UNLISTED), text(youngAfter));
  node.deployedAt[UNLISTED.toLowerCase()] = HEAD - 60_000n;
  const oldAfter = await viaSheet(youngCall, { trackedTokens: youngTracked });
  check('…the same token deployed 60,000 blocks ago (older than the 50,400-block threshold): the recipient card',
    oldAfter.lines[0]?.text === `This sends NEWT through its token contract ${UNLISTED} to a regular account with no contract code on this network (${DRAINER}).`, text(oldAfter));
  // A network without a new-contract threshold (eip155:999 is no built-in or added network): no age search for the
  // token, the recipient card as on any listed token.
  fresh();
  const noThreshold = await viaSheet(youngCall, { trackedTokens: youngTracked, chainCaip2: 'eip155:999' });
  check('a listed token on a network without a new-contract threshold: the recipient card, and no historical eth_getCode for the token',
    /^This sends NEWT through its token contract/.test(noThreshold.lines[0]?.text ?? '') &&
      !calls.some((c) => c.method === 'eth_getCode' && c.params[1] !== 'latest' && c.params[0].toLowerCase() === UNLISTED.toLowerCase()), text(noThreshold));
  fresh();
  const toItself = { to: SEP_USDC, value: 0n, data: transferTo(SEP_USDC) };
  check('a transfer to the token contract itself: exactly today’s card', same(await viaSheet(toItself), await today(toItself)));
  // Every non-case of the pure function gives exactly today's card.
  for (const [name, call] of Object.entries(NON_CASES)) {
    check(`${name}: exactly today’s card`, same(await viaSheet(call), await today(call)));
  }

  // The sources: both sheets spread the one function for the call the card checks.
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  // The approval sheet is read whole: its file and the files of its folder (wc-sheet-source.mjs).
  const sheet = wcSheetText();
  const EOA_TARGET = '{...dappCallRiskTarget({ to: txQuote.quote.to, value: txQuote.quote.amount, data: txQuote.quote.data })}';
  const AA_TARGET = '{...dappCallRiskTarget(ready.quote.calls[0]!)}';
  const sheetOk = (s) => {
    const els = [...s.matchAll(/<RiskWarnings\b([\s\S]*?)\/>/g)].map((m) => m[1]);
    return els.length === 2 && els[0].includes(EOA_TARGET) && els[1].includes(AA_TARGET) &&
      els.every((e) => !/\b(to|data|counterparty)=\{/.test(e)) &&
      // From the sheet's folder the module is one level further up.
      /import \{ dappCallRiskTarget \} from '\.\.\/(\.\.\/)?wallet\/risk';/.test(s);
  };
  check('WcApprovalSheet: both risk cards spread dappCallRiskTarget (the regular account’s quote, the smart account’s first call)', sheetOk(sheet));
  const rw = readFileSync(join(SRC, 'components/RiskWarnings.tsx'), 'utf8');
  const rwOk = (s) => s.includes("        ...(counterpartyOnlyForTokenTransfer ? { counterpartyOnlyForTokenTransfer: true } : {}),\n") &&
    s.includes("${counterparty ?? ''}${counterpartyOnlyForTokenTransfer ? '(token transfer only)' : ''}|");
  check('RiskWarnings passes counterpartyOnlyForTokenTransfer on and keys the checks on it', rwOk(rw));
  // The Send and multisig screens pass a counterparty without the option and must keep getting it used as given.
  check('RiskWarnings takes counterpartyOnlyForTokenTransfer as false unless a caller sets it', rw.includes('\n  counterpartyOnlyForTokenTransfer = false,\n'));

  // Mutants: each condition added by this slice, removed, must be caught.
  const HERE = dirname(fileURLToPath(import.meta.url));
  const MUTANT_DIR = join(HERE, `.mutants-approvals-p32-1j-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let mn = 0;
  const importRiskMutant = async (from, to) => {
    const original = readFileSync(join(HERE, '..', 'src/wallet/risk.ts'), 'utf8');
    if (original.split(from).length !== 2) throw new Error(`mutation anchor not found once: ${from}`);
    const originalDir = join(HERE, '..', 'src/wallet');
    const rewritten = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    mn += 1;
    const file = join(MUTANT_DIR, `p32-1j-m${mn}-risk.ts`);
    writeFileSync(file, rewritten);
    return import(pathToFileURL(file).href);
  };
  const VALUE = "const recipient = call.value === 0n ? erc20TransferRecipientFromCalldata(call.data) : null;";
  const m1 = await importRiskMutant(VALUE, 'const recipient = erc20TransferRecipientFromCalldata(call.data);');
  check('MUTANT M1 (ETH value not refused) is caught', !plain(m1.dappCallRiskTarget(NON_CASES['a transfer with ETH value'])));
  const m2 = await importRiskMutant('counterparty: recipient, counterpartyOnlyForTokenTransfer: true }', 'counterparty: recipient }');
  fresh();
  const m2Card = await viaSheet({ to: UNLISTED, value: 0n, data: transferTo(OWN) }, {}, m2);
  check('MUTANT M2 (the counterparty passed without the token-transfer restriction) is caught',
    !same(m2Card, await today({ to: UNLISTED, value: 0n, data: transferTo(OWN) })), text(m2Card));
  const GATE = 'if (options.counterpartyOnlyForTokenTransfer !== true) return gatherFacts(options);';
  const m3 = await importRiskMutant(GATE, 'return gatherFacts(options);');
  const m3Card = await viaSheet({ to: UNLISTED, value: 0n, data: transferTo(OWN) }, {}, m3);
  check('MUTANT M3 (gatherRiskFacts ignores the restriction) is caught', !same(m3Card, await today({ to: UNLISTED, value: 0n, data: transferTo(OWN) })), text(m3Card));
  const PRE = 'if (tokenTransferTarget(options.to, counterparty, options.data, tokens)) {';
  const m4 = await importRiskMutant(PRE, 'if (counterparty !== undefined) {');
  const m4Card = await viaSheet({ to: UNLISTED, value: 0n, data: transferTo(DRAINER) }, {}, m4);
  check('MUTANT M4 (no token-list check before gathering with the recipient) is caught: the recipient of an unlisted contract was searched for',
    m4Card.searched.includes(topicOf(DRAINER)), m4Card.searched.join(','));
  const m10 = await importRiskMutant('  const tokens = withStakingTokens(options.trackedTokens, options.chainCaip2);\n', '  const tokens = options.trackedTokens;\n');
  fresh();
  node.codes[LIDO_DEPLOYMENTS[SEPOLIA].stETH.toLowerCase()] = '0x6080604052';
  const m10Card = await viaSheet({ to: LIDO_DEPLOYMENTS[SEPOLIA].stETH, value: 0n, data: transferTo(DRAINER) }, { trackedTokens: [] }, m10);
  check('MUTANT M10 (the staking tokens left out of the token-list check) is caught', !/^This sends stETH/.test(m10Card.lines[0]?.text ?? ''), text(m10Card));
  const m11 = await importRiskMutant('    if (asTransfer.tokenTransfer && !toIsNew) return asTransfer;', '    if (asTransfer.tokenTransfer) return asTransfer;');
  fresh();
  node.deployedAt[UNLISTED.toLowerCase()] = HEAD - 150n;
  const m11Card = await viaSheet({ to: UNLISTED, value: 0n, data: transferTo(DRAINER) }, { trackedTokens: [{ address: UNLISTED, symbol: 'NEWT' }] }, m11);
  check('MUTANT M11 (a listed token’s "new contract" warning dropped for the recipient card) is caught', !m11Card.lines.some((l) => l.type === 'new-contract'), text(m11Card));
  const m5 = await importRiskMutant('    if (asTransfer.tokenTransfer && !toIsNew) return asTransfer;', '    if (!toIsNew) return asTransfer;');
  fresh();
  delete node.codes[SEP_USDC.toLowerCase()];
  const m5Card = await viaSheet({ to: SEP_USDC, value: 0n, data: transferTo(OWN) }, {}, m5);
  check('MUTANT M5 (the recipient kept when the card does not describe a token transfer) is caught',
    !same(m5Card, await today({ to: SEP_USDC, value: 0n, data: transferTo(OWN) })), text(m5Card));
  check('MUTANT M6 (the regular-account sheet passes `to` and data only, as before) is caught',
    !sheetOk(sheet.replace(EOA_TARGET, 'to={txQuote.quote.to} data={txQuote.quote.data}')));
  check('MUTANT M7 (the smart-account sheet passes the first call’s `to` and data only, as before) is caught',
    !sheetOk(sheet.replace(AA_TARGET, 'to={ready.quote.calls[0]!.to} data={ready.quote.calls[0]!.data}')));
  check('MUTANT M8 (RiskWarnings does not pass the restriction on) is caught',
    !rwOk(rw.replace("        ...(counterpartyOnlyForTokenTransfer ? { counterpartyOnlyForTokenTransfer: true } : {}),\n", '')));
  check('MUTANT M9 (RiskWarnings leaves the restriction out of its key) is caught',
    !rwOk(rw.replace("${counterpartyOnlyForTokenTransfer ? '(token transfer only)' : ''}", '')));
}

check('approximate durations', approxDuration(9000n) === 'about 30 hours' && approxDuration(72000n) === 'about 10 days' && approxDuration(1n) === 'about 1 minute' && approxDuration(64n) === 'about 13 minutes' && approxDuration(300n) === 'about 1 hour');
check('Base Sepolia durations use 2-second blocks', approxDuration(9000n, 'eip155:84532') === 'about 5 hours' && approxDuration(9000n, 'eip155:11155111') === 'about 30 hours');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

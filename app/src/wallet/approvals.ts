import type { DerivedAccount, FungibleAsset } from '@shiba-wallet/core';
import {
  MAX_UINT256,
  encodeErc20Revoke,
  encodeSetApprovalForAll,
  getErc20Approvals,
  getOperatorApprovals,
  isApprovedForAll,
  withCurrentAllowances,
  type AssetChange,
  type Erc20ApprovalRecord,
  type JsonRpcTransport,
  type OperatorApprovalRecord,
  type OwnedNft,
} from '@shiba-wallet/chains-evm';
// Explicit .ts extensions: this module is imported by
// scripts/check-approvals.mjs under Node's type stripping, which resolves
// relative specifiers literally.
import { formatUnits, groupThousands } from './balances.ts';
import { prepareEvmSend, sendEvm, type EvmSendQuote, type SendResult } from './send.ts';
import { erc20TransferReturnedFalse } from './send-erc20.ts';
import { groupNftsByCollection, pinnedCollectionTitle } from './nfts.ts';
import { simulationTransport } from './simulation.ts';
import { narrowedWindowFrom } from './token-history.ts';
import { approxDuration, type AddressTag } from './risk.ts';
import { findExactContact, type Contact } from './contacts.ts';
import { knownTokensForChain } from './tokens.ts';
import { maskAmount } from '../config/prefs.ts';
import { sanitizeEndpointMessage } from '../config/endpoint-probe.ts';
// The string accessor (phase 29 item 5, slice p29-M): the test-network note is shown on the Approvals screen only.
import { t } from '../i18n/index.ts';

/**
 * Token-approvals manager (phase 7, item 5, app half): lists the approvals
 * the ACTIVE account has granted on the ACTIVE EVM chain and prepares
 * revoke transactions. Built on the engine's approvals.ts over plain
 * JSON-RPC against the chain's configured endpoint.
 *
 * DISCOVERY (logs). For every TRACKED ERC-20 token on the active chain
 * (tokens are tracked per chain since phase 13 item 1), plus the tokens
 * the wallet KNOWS on a test network (tokens.ts KNOWN_TEST_NETWORK_TOKENS:
 * Sepolia USDC and EURC, Base Sepolia USDC and EURC — checked even after
 * the user stops tracking them), the engine reads
 * Approval(owner, spender, value) logs; for every NFT
 * collection in the NFT gallery's list (nfts.ts, loaded through the same
 * per-account cache) it reads ApprovalForAll(owner, operator, approved)
 * logs. Windows are 9,000 blocks (token-history.ts's size; the engine probe
 * found 10,000 accepted), scanned NEWEST FIRST, one engine call per window
 * so a refused older window never discards the newer ones. A step covers
 * up to 8 windows (72,000 blocks, about 10 days); "search older blocks"
 * extends by another step.
 *
 * ENDPOINT DEPTH (live probe 2026-10-01): https://ethereum.publicnode.com,
 * the app's working mainnet default, refuses eth_getLogs whose fromBlock is
 * more than about 10,000 blocks behind the head, with -32602 "Archive
 * requests require a personal token" (head-10,000 answered, head-10,100 was
 * refused). The Sepolia default served logs 50,000 blocks back. So on the
 * mainnet default only roughly the last 33 hours are searchable: the scan
 * stops at the first refused window, keeps what it found, and the screen
 * says plainly that older approvals are not shown and that an
 * archive-capable endpoint (Settings → Network endpoints) is needed for
 * them. Nothing is guessed about blocks that were not searched.
 *
 * WINDOW SIZE LIMITS (phase 25 polish; emulator pass p25-emu1). Some
 * endpoints refuse a window for its SIZE and state their own limit:
 * Sepolia's Pocket default answered "query block range exceeds server
 * limit, narrow your filter: 5000" to the 9,000-block window of "Search
 * older with another endpoint", so that search could never succeed there.
 * When every failing query of a window states such a limit
 * (token-history.ts logRangeLimitFrom reads only the recorded wordings,
 * never a guessed one) and it is smaller than the window, the SAME window's
 * range is asked once more with windows of that size, and the scan keeps
 * the smaller size for its later steps (ApprovalScan.windowBlocks). A step
 * still scans the same number of windows, so with smaller windows a step
 * covers fewer blocks; the range note states what was searched.
 *
 * STATE (always live). Logs are history, not state: OpenZeppelin v5 and
 * Tether spend allowances down without an Approval event (engine caveat).
 * Every discovered (token, spender) pair is therefore re-read with
 * allowance() through the engine's withCurrentAllowances, and every
 * (collection, operator) pair with isApprovedForAll, BEFORE anything is
 * shown as active. The live value is what the screen shows; a failed read
 * is shown as "could not confirm", never replaced by the logged value.
 *
 * NOT VISIBLE HERE: approvals on tokens the user does not track, on
 * collections the NFT indexer did not list, older than the searched range,
 * or held inside an intermediary allowance contract (Permit2-style
 * allowances do not emit the token's Approval event — engine design note).
 *
 * REVOKE. approve(spender, 0) (engine encodeErc20Revoke) or
 * setApprovalForAll(operator, false) (engine encodeSetApprovalForAll), sent
 * to the token/collection contract with value 0 and quoted through the
 * EXISTING prepareEvmSend (endpoint chain-id check against the active
 * chain, fee, nonce, eth_estimateGas, eth_call pre-flight) and signed and
 * broadcast through the EXISTING sendEvm: there is no second signing path.
 *
 * Free of React Native imports so scripts/check-approvals.mjs exercises
 * this exact code with a fake JSON-RPC node.
 */

// ---------------------------------------------------------------------------
// Constants and user-facing strings (asserted by scripts/check-approvals.mjs)
// ---------------------------------------------------------------------------

export const APPROVAL_WINDOW_BLOCKS = 9_000n;
export const APPROVAL_STEP_WINDOWS = 8;
/** Contracts scanned in parallel within one window (public-endpoint politeness). */
export const APPROVAL_SCAN_CONCURRENCY = 4;

/**
 * Tether USD on Ethereum mainnet, whose approve() refuses to change a
 * non-zero allowance to another non-zero value (verified Etherscan source,
 * quoted in packages/chains-evm/src/approvals.ts encodeErc20Revoke).
 */
export const USDT_MAINNET = '0xdAC17F958D2ee523a2206206994597C13D831ec7';

export const APPROVALS_EXPLAINER =
  'An approval lets a contract (or another address) move your tokens without asking you again — ' +
  'every later transfer it makes happens without a confirmation from you. Revoking an approval ' +
  'is an ordinary transaction and costs a normal network fee.';
export const APPROVALS_SCOPE_NOTE =
  'Only tokens you track (Manage tokens) and NFT collections in your NFT gallery are checked. ' +
  'Approvals held inside other contracts (for example Permit2-style allowance managers) do not ' +
  'appear here.';
/** The scope sentence on a test network, where the known test-network tokens are checked. */
export const TESTNET_APPROVALS_SCOPE_NOTE =
  'On a test network the wallet checks the tokens you track on it (Manage tokens), the ' +
  'test-network tokens it knows, and NFT collections in your NFT gallery. Approvals held inside ' +
  'other contracts (for example the allowances Permit2 keeps for each app) do not appear here; ' +
  'the approval that lets Permit2 itself spend a token does.';
export const NO_ENDPOINT_NOTE =
  'Approvals cannot be checked: no RPC endpoint is configured for this network.';
export const NFT_UNCONFIGURED_NOTE =
  'NFT collections are not checked: configure an NFT indexer in Settings → NFT indexer to include ' +
  'collection-wide (operator) approvals.';

/** The scope sentence for the active network. */
export function approvalsScopeNote(testnet: boolean): string {
  return testnet ? TESTNET_APPROVALS_SCOPE_NOTE : APPROVALS_SCOPE_NOTE;
}

/**
 * The test-network note naming exactly the known tokens that are checked
 * whether or not the user tracks them, or saying there are none on this
 * network. Never mentions NFT indexer setup (that is NFT_UNCONFIGURED_NOTE's
 * job, shown only when none is configured).
 */
export function testnetTokensNote(networkLabel: string, known: readonly ApprovalTokenRef[]): string {
  // Through the string table (slice p29-M; in English exactly the sentences built here before). The network name,
  // the token symbols and their contract addresses go in as they are.
  if (known.length === 0) {
    return t('approvals.note.noKnownTestTokens', { network: networkLabel });
  }
  return t('approvals.note.knownTestTokensChecked', {
    network: networkLabel,
    symbols: known.map((k) => k.symbol).join(', '),
    addresses: known.map((k) => k.address).join(', '),
  });
}

/**
 * The empty-state sentence when there is nothing to scan. It never tells
 * the user to configure an NFT indexer that is already configured. Every
 * network offers Manage tokens, because tokens are tracked per network
 * (phase 13 item 1); the `testnet` flag is kept for callers and only adds
 * that the wallet knows no test tokens here.
 */
export function nothingToCheckNote(options: { testnet: boolean; nftIndexerConfigured: boolean }): string {
  const { testnet, nftIndexerConfigured } = options;
  if (testnet) {
    return nftIndexerConfigured
      ? 'There is nothing to check yet: you track no tokens on this test network, the wallet knows ' +
          'none here, and your NFT gallery lists no collections. Add tokens in Manage tokens and the ' +
          'approvals you granted on them will be listed here.'
      : 'There is nothing to check yet: you track no tokens on this test network and the wallet ' +
          'knows none here. Add tokens in Manage tokens, or configure an NFT indexer (Settings → NFT ' +
          'indexer) to include NFT collections.';
  }
  return nftIndexerConfigured
    ? 'There is nothing to check yet: you track no tokens on this network and your NFT gallery ' +
        'lists no collections. Add tokens in Manage tokens and the approvals you granted on them ' +
        'will be listed here.'
    : 'There is nothing to check yet: add tokens in Manage tokens, or configure an NFT indexer ' +
        '(Settings → NFT indexer), and the approvals you granted on them will be listed here.';
}
export const ZERO_FIRST_NOTE =
  'Tether USD only lets an allowance change from one non-zero amount to another after it has ' +
  'been set to zero. Revoking sets it to zero, so it always works; to approve a different ' +
  'amount later, revoke first.';
export const REVOKE_ERC20_NOTE =
  'Revoking sets this allowance to zero with approve(spender, 0). That works even on tokens that ' +
  'require an allowance to be zeroed before it can be changed.';
export const REVOKE_OPERATOR_NOTE =
  'Revoking calls setApprovalForAll(operator, false): the operator can no longer move any item ' +
  'in this collection.';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface ApprovalTokenRef {
  /** ERC-20 contract, EIP-55. */
  address: string;
  symbol: string;
  decimals: number;
}

export interface ApprovalCollectionRef {
  /** ERC-721 / ERC-1155 contract, EIP-55. */
  address: string;
  title: string;
}

/** The tracked ERC-20 tokens that live on `chainCaip2` (exact CAIP-2 match). */
export function tokensForChain(tokens: FungibleAsset[], chainCaip2: string): ApprovalTokenRef[] {
  return tokens
    .filter((t) => t.assetId.chainId === chainCaip2 && t.assetId.namespace === 'erc20')
    .map((t) => ({ address: t.assetId.reference, symbol: t.symbol, decimals: t.decimals }));
}

/** The known test-network tokens on `chainCaip2` (tokens.ts), as scan inputs. */
export function knownTokenRefsForChain(chainCaip2: string): ApprovalTokenRef[] {
  return tokensForChain(knownTokensForChain(chainCaip2), chainCaip2);
}

/**
 * Every ERC-20 to scan on `chainCaip2`: the tracked tokens on that chain,
 * then the known test-network tokens not already tracked (deduplicated by
 * contract address, case-insensitively; the tracked entry wins).
 */
export function approvalTokensForChain(tracked: FungibleAsset[], chainCaip2: string): ApprovalTokenRef[] {
  const out = tokensForChain(tracked, chainCaip2);
  const seen = new Set(out.map((t) => t.address.toLowerCase()));
  for (const known of knownTokenRefsForChain(chainCaip2)) {
    if (seen.has(known.address.toLowerCase())) continue;
    seen.add(known.address.toLowerCase());
    out.push(known);
  }
  return out;
}

/**
 * Distinct collections from the NFT gallery's list. Collections the
 * indexer flags as spam are left out (and counted): they are not what a
 * user approves on purpose, and scanning them would multiply RPC calls.
 * `chainCaip2` (the gallery's network) titles a collection the wallet pins
 * as the gallery does (nfts.ts nftCollectionTitle); readLiveApprovals also
 * applies that title from the scan's own network, so a caller that passes
 * no network still shows it on the approval cards.
 */
export function collectionsFromNfts(nfts: OwnedNft[], chainCaip2?: string): {
  collections: ApprovalCollectionRef[];
  spamSkipped: number;
} {
  const groups = groupNftsByCollection(nfts, chainCaip2);
  return {
    collections: groups.filter((g) => !g.spam).map((g) => ({ address: g.contract, title: g.title })),
    spamSkipped: groups.filter((g) => g.spam).length,
  };
}

// ---------------------------------------------------------------------------
// Log scan (newest-first windows, merged)
// ---------------------------------------------------------------------------

export interface ApprovalScan {
  chainCaip2: string;
  owner: string;
  /** Head block when the scan started (upper end, inclusive). */
  headBlock: bigint;
  /**
   * Lowest block of the fully scanned range (inclusive). Equals
   * headBlock + 1 when not even the newest window could be scanned.
   */
  scannedFromBlock: bigint;
  tokens: ApprovalTokenRef[];
  collections: ApprovalCollectionRef[];
  /** Latest logged record per (token, spender), newest first. */
  erc20: Erc20ApprovalRecord[];
  /** Latest logged record per (collection, operator), newest first. */
  operators: OperatorApprovalRecord[];
  logsScanned: number;
  /** Logs of unexpected shape (engine skippedLogs), summed. */
  skippedLogs: number;
  /** The endpoint refused this window; older blocks are out of reach with it. */
  refused: { fromBlock: bigint; toBlock: bigint; message: string } | null;
  /** True when the scan reached block 0. */
  exhausted: boolean;
  /**
   * The window size, when an endpoint's own refusal narrowed it below the
   * configured window (see WINDOW SIZE LIMITS above); absent otherwise.
   */
  windowBlocks?: bigint;
}

interface Positioned {
  blockNumber: bigint;
  logIndex: number;
}

function isLater(a: Positioned, b: Positioned): boolean {
  return a.blockNumber === b.blockNumber ? a.logIndex > b.logIndex : a.blockNumber > b.blockNumber;
}

function mergeLatest<T extends Positioned>(
  existing: T[],
  incoming: T[],
  keyOf: (record: T) => string,
): T[] {
  const map = new Map<string, T>();
  for (const record of [...existing, ...incoming]) {
    const key = keyOf(record);
    const previous = map.get(key);
    if (!previous || isLater(record, previous)) map.set(key, record);
  }
  return [...map.values()].sort((a, b) => (isLater(a, b) ? -1 : isLater(b, a) ? 1 : 0));
}

const erc20Key = (r: Erc20ApprovalRecord) => `${r.token.toLowerCase()}|${r.spender.toLowerCase()}`;
const operatorKey = (r: OperatorApprovalRecord) =>
  `${r.collection.toLowerCase()}|${r.operator.toLowerCase()}`;

async function runLimited<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]!();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface ApprovalScanOptions {
  transport: JsonRpcTransport;
  windowBlocks?: bigint;
  windows?: number;
}

/**
 * Scans one step (up to `windows` windows) below scan.scannedFromBlock,
 * newest window first. A window counts as scanned only when every contract
 * query in it succeeded; the first refusal stops the step and is recorded
 * (records from the contracts that did answer are still merged — they are
 * real logs). Returns a new scan object.
 */
async function scanStep(scan: ApprovalScan, options: ApprovalScanOptions): Promise<ApprovalScan> {
  const configured = options.windowBlocks ?? APPROVAL_WINDOW_BLOCKS;
  let windowBlocks =
    scan.windowBlocks !== undefined && scan.windowBlocks > 0n && scan.windowBlocks < configured
      ? scan.windowBlocks
      : configured;
  const windows = options.windows ?? APPROVAL_STEP_WINDOWS;
  let next: ApprovalScan = { ...scan, refused: null };
  let retried = false;
  for (let i = 0; i < windows && next.scannedFromBlock > 0n; i++) {
    const toBlock = next.scannedFromBlock - 1n;
    const fromBlock = toBlock + 1n > windowBlocks ? toBlock + 1n - windowBlocks : 0n;
    // Kept so that a narrowed retry of this range starts from the same
    // records and counts (the contracts that did answer are asked again).
    const beforeWindow = next;
    const tasks: (() => Promise<{ error?: string }>)[] = [
      ...next.tokens.map((token) => async () => {
        try {
          const result = await getErc20Approvals(options.transport, {
            owner: next.owner,
            token: token.address,
            fromBlock,
            toBlock,
          });
          next = {
            ...next,
            erc20: mergeLatest(next.erc20, result.approvals, erc20Key),
            logsScanned: next.logsScanned + result.logsScanned,
            skippedLogs: next.skippedLogs + result.skippedLogs,
          };
          return {};
        } catch (error) {
          return { error: errorMessage(error) };
        }
      }),
      ...next.collections.map((collection) => async () => {
        try {
          const result = await getOperatorApprovals(options.transport, {
            owner: next.owner,
            collection: collection.address,
            fromBlock,
            toBlock,
          });
          next = {
            ...next,
            operators: mergeLatest(next.operators, result.approvals, operatorKey),
            logsScanned: next.logsScanned + result.logsScanned,
            skippedLogs: next.skippedLogs + result.skippedLogs,
          };
          return {};
        } catch (error) {
          return { error: errorMessage(error) };
        }
      }),
    ];
    const outcomes = await runLimited(tasks, APPROVAL_SCAN_CONCURRENCY);
    const failure = outcomes.find((o) => o.error !== undefined);
    // A refusal for the window's SIZE with the endpoint's own limit: the
    // same range is asked once more with windows of that size (one retry
    // per step; the smaller size is kept for the rest of the scan).
    const narrowed = failure && !retried
      ? narrowedWindowFrom(
          outcomes.flatMap((o) => (o.error !== undefined ? [o.error] : [])),
          toBlock - fromBlock + 1n,
        )
      : null;
    if (narrowed !== null) {
      retried = true;
      windowBlocks = narrowed;
      next = { ...beforeWindow, windowBlocks: narrowed };
      i -= 1;
      continue;
    }
    if (failure) {
      next = { ...next, refused: { fromBlock, toBlock, message: failure.error! } };
      break;
    }
    next = { ...next, scannedFromBlock: fromBlock, exhausted: fromBlock === 0n };
  }
  return next;
}

/**
 * First step of a scan from the current head. Throws only when the head
 * block itself cannot be read (the endpoint is unusable); window refusals
 * are recorded in the result instead.
 */
export async function startApprovalScan(
  options: ApprovalScanOptions & {
    owner: string;
    chainCaip2: string;
    tokens: ApprovalTokenRef[];
    collections: ApprovalCollectionRef[];
  },
): Promise<ApprovalScan> {
  const head = await options.transport('eth_blockNumber', []);
  if (typeof head !== 'string' || !/^0x[0-9a-fA-F]+$/.test(head)) {
    throw new Error('eth_blockNumber returned a malformed result');
  }
  const headBlock = BigInt(head);
  return scanStep(
    {
      chainCaip2: options.chainCaip2,
      owner: options.owner,
      headBlock,
      scannedFromBlock: headBlock + 1n,
      tokens: options.tokens,
      collections: options.collections,
      erc20: [],
      operators: [],
      logsScanned: 0,
      skippedLogs: 0,
      refused: null,
      exhausted: false,
    },
    options,
  );
}

/** One more step, below the range already scanned. */
export function extendApprovalScan(scan: ApprovalScan, options: ApprovalScanOptions): Promise<ApprovalScan> {
  return scanStep(scan, options);
}

/** Blocks fully scanned so far. */
export function scannedBlockCount(scan: ApprovalScan): bigint {
  return scan.headBlock + 1n - scan.scannedFromBlock;
}

/** "Searched blocks A–B (the last N blocks, about D days)." or the nothing-scanned sentence. */
export function scannedRangeNote(scan: ApprovalScan): string {
  const count = scannedBlockCount(scan);
  if (count <= 0n) return 'No blocks could be searched yet.';
  return (
    `Searched approval events in blocks ${scan.scannedFromBlock}–${scan.headBlock} ` +
    `(the last ${groupThousands(count.toString())} blocks, ${approxDuration(count, scan.chainCaip2)}).` +
    (scan.exhausted ? ' That is the whole history of this network.' : '')
  );
}

/**
 * The plain-language explanation of a refused window. The endpoint's own
 * text is shown only as its JSON-RPC code and first sentence, without links
 * or the provider's advertising (config/endpoint-probe.ts
 * sanitizeEndpointMessage). `alternateAvailable`: another built-in default
 * endpoint exists, so the screen offers "Search older with another
 * endpoint".
 */
export function refusedNote(scan: ApprovalScan, options: { alternateAvailable?: boolean } = {}): string | null {
  if (!scan.refused) return null;
  const reason = sanitizeEndpointMessage(scan.refused.message);
  return (
    `This RPC endpoint refused to search older blocks (${scan.refused.fromBlock}–` +
    `${scan.refused.toBlock})${reason ? ` (${reason.replace(/\.$/, '')})` : ''}. Approvals ` +
    'granted before the searched range are NOT shown. Free public endpoints keep only recent ' +
    'logs; ' +
    (options.alternateAvailable
      ? 'you can try the search with another built-in endpoint below, or set an archive-capable ' +
        'endpoint (Settings → Network endpoints) to search further back.'
      : 'an archive-capable endpoint (Settings → Network endpoints) can search further back.')
  );
}

/** Button title for the alternate-endpoint search. */
export const SEARCH_OLDER_ELSEWHERE_TITLE = 'Search older with another endpoint';

/** Note after the alternate endpoint answered (or refused) the older search. */
export function alternateSearchNote(host: string, refusedAgain: boolean): string {
  return refusedAgain
    ? `The other built-in endpoint (${host}) also refused to search further back.`
    : `Older blocks were searched through another built-in endpoint (${host}). Current allowances ` +
        'are still read live.';
}

// ---------------------------------------------------------------------------
// Live state (allowance() / isApprovedForAll re-read)
// ---------------------------------------------------------------------------

export type LiveState<T> = { status: 'ok'; value: T } | { status: 'error'; message: string };

interface ItemBase {
  /** Stable list key: "<contract>|<spender or operator>", lowercase. */
  key: string;
  chainCaip2: string;
  owner: string;
  /** Token or collection contract (EIP-55) — the revoke transaction's `to`. */
  contract: string;
  /** Block and transaction of the latest logged approval event. */
  loggedBlock: bigint;
  loggedTxHash: string;
}

export interface Erc20ApprovalItem extends ItemBase {
  kind: 'erc20';
  symbol: string;
  decimals: number;
  spender: string;
  /** Value set by the latest Approval log (history, not state). */
  loggedValue: bigint;
  /** allowance(owner, spender) right now. */
  live: LiveState<bigint>;
}

export interface OperatorApprovalItem extends ItemBase {
  kind: 'operator';
  title: string;
  operator: string;
  loggedApproved: boolean;
  /** isApprovedForAll(owner, operator) right now. */
  live: LiveState<boolean>;
}

export type ApprovalItem = Erc20ApprovalItem | OperatorApprovalItem;

/** The address that holds the approval (spender or operator). */
export function approvedAddress(item: ApprovalItem): string {
  return item.kind === 'erc20' ? item.spender : item.operator;
}

/**
 * Re-reads the current on-chain state of every discovered approval (the
 * engine's withCurrentAllowances for ERC-20, isApprovedForAll for operator
 * approvals), sequentially. A failed read is reported on that item only.
 */
export async function readLiveApprovals(
  transport: JsonRpcTransport,
  scan: ApprovalScan,
): Promise<ApprovalItem[]> {
  const tokenFor = (address: string) =>
    scan.tokens.find((t) => t.address.toLowerCase() === address.toLowerCase());
  const collectionFor = (address: string) =>
    scan.collections.find((c) => c.address.toLowerCase() === address.toLowerCase());

  const items: ApprovalItem[] = [];
  const current = await withCurrentAllowances(transport, scan.erc20);
  for (const record of current) {
    const token = tokenFor(record.token);
    if (!token) continue; // cannot happen: records only come from scanned tokens
    items.push({
      kind: 'erc20',
      key: erc20Key(record),
      chainCaip2: scan.chainCaip2,
      owner: record.owner,
      contract: record.token,
      symbol: token.symbol,
      decimals: token.decimals,
      spender: record.spender,
      loggedValue: record.value,
      loggedBlock: record.blockNumber,
      loggedTxHash: record.txHash,
      live: record.current.ok
        ? { status: 'ok', value: record.current.allowance }
        : { status: 'error', message: record.current.error },
    });
  }
  for (const record of scan.operators) {
    const collection = collectionFor(record.collection);
    if (!collection) continue;
    let live: LiveState<boolean>;
    try {
      live = {
        status: 'ok',
        value: await isApprovedForAll(transport, record.collection, record.owner, record.operator),
      };
    } catch (error) {
      live = { status: 'error', message: errorMessage(error) };
    }
    items.push({
      kind: 'operator',
      key: operatorKey(record),
      chainCaip2: scan.chainCaip2,
      owner: record.owner,
      contract: record.collection,
      // A collection the wallet pins (ENS's .eth registry on its network)
      // gets the gallery's title, not the indexer's "Unnamed collection"
      // (phase 25 polish; the honesty-half follow-up).
      title: pinnedCollectionTitle(scan.chainCaip2, record.collection) ?? collection.title,
      operator: record.operator,
      loggedApproved: record.approved,
      loggedBlock: record.blockNumber,
      loggedTxHash: record.txHash,
      live,
    });
  }
  return items;
}

/** True when the live state says the approval is in force right now. */
export function isActive(item: ApprovalItem): boolean {
  if (item.live.status !== 'ok') return false;
  return item.kind === 'erc20' ? (item.live.value as bigint) > 0n : item.live.value === true;
}

/** True when the LIVE allowance is exactly type(uint256).max. */
export function isUnlimitedNow(item: ApprovalItem): boolean {
  return item.kind === 'erc20' && item.live.status === 'ok' && item.live.value === MAX_UINT256;
}

export interface ApprovalPartition {
  /** Live state confirms the approval is in force. */
  active: ApprovalItem[];
  /** The live read failed: shown separately, never as active or revoked. */
  unconfirmed: ApprovalItem[];
  /** Live state is zero / false (revoked, or an allowance used up). */
  revoked: ApprovalItem[];
}

/**
 * Splits items by LIVE state only (the logged value never decides). Within
 * each group: by token/collection name, then contract, then spender.
 */
export function partitionApprovals(items: ApprovalItem[]): ApprovalPartition {
  const name = (i: ApprovalItem) => (i.kind === 'erc20' ? i.symbol : i.title);
  const sorted = [...items].sort(
    (a, b) =>
      name(a).localeCompare(name(b)) ||
      (a.contract.toLowerCase() < b.contract.toLowerCase() ? -1 : a.contract.toLowerCase() > b.contract.toLowerCase() ? 1 : 0) ||
      (approvedAddress(a).toLowerCase() < approvedAddress(b).toLowerCase() ? -1 : 1),
  );
  return {
    active: sorted.filter((i) => isActive(i)),
    unconfirmed: sorted.filter((i) => i.live.status === 'error'),
    revoked: sorted.filter((i) => i.live.status === 'ok' && !isActive(i)),
  };
}

/**
 * The allowance as shown: "Unlimited" exactly at type(uint256).max (the
 * engine's definition — no "effectively unlimited" threshold is applied
 * here), otherwise the exact amount in the token's decimals, never rounded.
 * With Hide amounts on, finite amounts are masked; "Unlimited" stays
 * visible because it is a risk marker, not a balance.
 */
export function formatAllowance(value: bigint, decimals: number, symbol: string, hidden: boolean): string {
  if (value === MAX_UINT256) return `Unlimited ${symbol}`;
  return `${maskAmount(groupThousands(formatUnits(value, decimals, decimals)), hidden)} ${symbol}`;
}

/** The amount/permission line of one item, from LIVE state. */
export function describeApprovalAmount(item: ApprovalItem, hidden: boolean): string {
  if (item.kind === 'operator') {
    if (item.live.status !== 'ok') return 'Current status could not be read';
    return item.live.value ? 'Can transfer ALL your items in this collection' : 'No longer approved';
  }
  if (item.live.status !== 'ok') {
    return (
      `Current allowance could not be read (last logged: ` +
      `${formatAllowance(item.loggedValue, item.decimals, item.symbol, hidden)})`
    );
  }
  return formatAllowance(item.live.value, item.decimals, item.symbol, hidden);
}

/** Why an item sits in the revoked section. */
export function revokedReason(item: ApprovalItem): string {
  if (item.kind === 'operator') return 'Revoked';
  return item.loggedValue === 0n
    ? 'Revoked'
    : 'Allowance used up or reduced to zero (tokens can lower an allowance without a new event)';
}

/** The Tether zero-first note, for Tether USD on mainnet only (the verified case). */
export function zeroFirstNoteFor(item: ApprovalItem): string | null {
  return item.kind === 'erc20' &&
    item.chainCaip2 === 'eip155:1' &&
    item.contract.toLowerCase() === USDT_MAINNET.toLowerCase()
    ? ZERO_FIRST_NOTE
    : null;
}

// ---------------------------------------------------------------------------
// Revoke
// ---------------------------------------------------------------------------

/** approve(spender, 0) or setApprovalForAll(operator, false) calldata (engine encoders). */
export function revokeCalldata(item: ApprovalItem): Uint8Array {
  return item.kind === 'erc20'
    ? encodeErc20Revoke(item.spender)
    : encodeSetApprovalForAll(item.operator, false);
}

/** The change a successful revoke makes, in the preview's AssetChange shape. */
export function revokeAssetChange(item: ApprovalItem): AssetChange {
  return item.kind === 'erc20'
    ? {
        type: 'erc20-approval',
        callIndex: 0,
        token: item.contract,
        owner: item.owner,
        spender: item.spender,
        amount: 0n,
        unlimited: false,
      }
    : {
        type: 'approval-for-all',
        callIndex: 0,
        token: item.contract,
        owner: item.owner,
        operator: item.operator,
        approved: false,
      };
}

export interface RevokeQuote {
  item: ApprovalItem;
  /** Ordinary EVM quote: to = contract, amount 0, data = revoke calldata. */
  quote: EvmSendQuote;
  /**
   * ERC-20 only: the eth_call pre-flight returned a zero word, i.e. approve()
   * returned false without reverting (send-erc20.ts erc20TransferReturnedFalse
   * rule; empty return data, as Tether's approve gives, passes). Blocks like
   * a revert, behind the same override switch.
   */
  returnedFalse: boolean;
}

/**
 * Quotes a revoke through the existing prepareEvmSend. `expectedCaip2` is
 * the ACTIVE chain; the item must belong to it and `from` must be the
 * account that granted the approval, else nothing is quoted.
 */
export async function prepareRevoke(request: {
  url: string;
  from: string;
  item: ApprovalItem;
  expectedCaip2: string;
}): Promise<RevokeQuote> {
  const { url, from, item, expectedCaip2 } = request;
  if (item.chainCaip2 !== expectedCaip2) {
    throw new Error(
      `This approval is on ${item.chainCaip2}, but the wallet is on ${expectedCaip2}. Reload the list.`,
    );
  }
  if (item.owner.toLowerCase() !== from.toLowerCase()) {
    throw new Error('This approval belongs to a different account. Reload the list.');
  }
  const data = revokeCalldata(item);
  const quote = await prepareEvmSend(url, from, item.contract, 0n, data, expectedCaip2);
  const returnedFalse =
    item.kind === 'erc20' && quote.simulation.ok && erc20TransferReturnedFalse(quote.simulation.returnData);
  return { item, quote, returnedFalse };
}

/** Signs and broadcasts through the existing sendEvm (the only EVM signing path). */
export function sendRevoke(
  url: string,
  signer: DerivedAccount,
  revoke: RevokeQuote,
  explorerTxBase: string | null,
): Promise<SendResult> {
  return sendEvm(url, signer, revoke.quote, explorerTxBase);
}

// ---------------------------------------------------------------------------
// Spender display (contacts: exact match only)
// ---------------------------------------------------------------------------

export interface SpenderDisplay {
  /** Contact name when the address EXACTLY matches a saved contact, else null. */
  name: string | null;
  /** Always the full address (never shortened, never replaced by the name). */
  address: string;
  /** Code-based tag, shown only when there is no contact match (null = unknown). */
  tag: AddressTag | null;
}

/**
 * How a spender/operator is shown: a saved contact's name TOGETHER with the
 * full address on an exact match (contacts.ts findExactContact — full
 * 20-byte comparison, no prefix/suffix matching), otherwise the full
 * address with its classifyRecipient tag. No look-alike logic here; that
 * warning belongs to the send flow.
 */
export function spenderDisplay(
  networkId: string,
  address: string,
  contacts: readonly Contact[],
  tags: Readonly<Record<string, AddressTag | null>>,
): SpenderDisplay {
  const contact = findExactContact(networkId, address, contacts);
  if (contact) return { name: contact.name, address, tag: null };
  return { name: null, address, tag: tags[address.toLowerCase()] ?? null };
}

/** Convenience for the screen: the JSON-RPC transport the scan and live reads use. */
export function approvalsTransport(url: string): JsonRpcTransport {
  // simulationTransport keeps the JSON-RPC error message even on non-2xx
  // HTTP answers, so an endpoint's refusal reason reaches the user verbatim.
  return simulationTransport(url);
}

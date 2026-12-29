import type { DerivedAccount, FungibleAsset, HistoryEntry } from '@shiba-wallet/core';
import {
  ENS_V2_SEPOLIA,
  ENTRYPOINT_V07,
  OFT_SEND_LAYOUT,
  OFT_SEND_SELECTOR,
  STAKING_SELECTORS,
  STARGATE_V2_TESTNET_NATIVE_POOLS,
  chainIdForLayerZeroEid,
  activitySentence,
  createSimpleAccountSpec,
  activityTokenContracts,
  decodeActivity,
  formatExactUnits,
  httpTransport,
  predictKernelAddress,
  resolveRocketPool,
  rocketPoolDeploymentFor,
  shortActivityAddress,
  decodeEnsNameRenewedLogs,
  encodeEnsRenew,
  toBytes,
  toHex,
} from '@shiba-wallet/chains-evm';
import type { ActivityDescription, ActivitySentenceContext, AssetChange, JsonRpcTransport } from '@shiba-wallet/chains-evm';
// Explicit .ts extensions: scripts/check-activity.mjs loads this module
// under Node's type stripping, which resolves relative specifiers literally.
import { getEndpoint, withEndpoint } from '../config/networks.ts';
import { findAlternateDefaultUrl } from '../config/endpoint-probe.ts';
import { maskAmount } from '../config/prefs.ts';
import { evmProfileByCaip2 } from '../config/evm-chain.ts';
import { findExactContact, type Contact } from './contacts.ts';
import { resolveTokenMeta, type TokenMetaMap } from './simulation.ts';
import type { Erc20Metadata } from './erc20.ts';
import { smartAccountSaltFor } from './account-ids.ts';
// A type-only import (erased at run time): risk.ts imports this module, so a
// value import back would be a require cycle, which Metro warns about. The
// lookup itself (risk.ts stakingContractAt) is passed in by the screen.
import type { PinnedStakingContract } from './risk.ts';
import { ethGetTransactionByHash, ethGetTransactionReceipt } from './node-reads.ts';

/**
 * Human-readable Activity rows (phase 11 item 4): app glue around the
 * engine's activity decoder (packages/chains-evm/src/activity-decode.ts),
 * which turns a transaction hash into a structured description and a plain
 * sentence built only from the transaction and its receipt.
 *
 * What this module adds:
 *  - Endpoint: every decode runs through config/networks.ts withEndpoint,
 *    i.e. the ACTIVE network's endpoint with the shared failover rule (a
 *    failing default endpoint is reported and the decode is repeated once
 *    on the next healthy candidate).
 *  - Bounds: at most `maxPerCall` new decodes per call (the screen calls
 *    once per page it shows), one at a time, so a long history never
 *    triggers a burst of requests against a public endpoint.
 *  - Cache: successful decodes are kept in memory (bounded, oldest out
 *    first) per network + wallet addresses + hash, so revisiting the
 *    screen costs nothing. Failures and "not available yet" answers are
 *    NOT cached; they are remembered per decoder so the same row is not
 *    retried on every render, and a pull-to-refresh (reset()) tries again.
 *  - Another endpoint for a missing answer (emulator pass of 2026-10-11,
 *    finding 3): an endpoint can answer null for a transaction or its
 *    receipt that is mined (ethereum-sepolia-rpc.publicnode.com balances
 *    a reth backend that answered null for the receipts of 1 October and
 *    a geth backend that served them). For a row the history LISTED as
 *    mined (so the transaction exists), such an answer is asked ONCE more
 *    on another of the network's built-in default endpoints, chosen by the
 *    same identity and freshness probe as the default choice
 *    (endpoint-probe.ts findAlternateDefaultUrl; never around a user
 *    override). Read-only and bounded: at most MAX_ALTERNATE_ASKS asks
 *    elsewhere per transaction (phase 19 item 4: the next healthy default
 *    each time while there is one, else again on one that answered — the
 *    alternate itself can be a load-balanced pool with the same gap), each
 *    alternate found once per decoder (a "none" answer found again after
 *    ALTERNATE_REFIND_AFTER_MS); a reverted transaction is an answer (no
 *    retry) and a malformed answer is a failure (no retry). A row still
 *    without an answer is remembered as "unavailable", with the reason
 *    (diagnostics()), until the next pull-to-refresh, not for the rest of
 *    the session; the row says so ('activity.row.unavailable') and the
 *    list's footer counts such rows (rowsWithoutDetailsFooter).
 *  - Failure policy: any failure leaves the row exactly as it was — no
 *    sentence, no error text. The sentence is an addition to the row, never
 *    a replacement for the amount/fee line.
 *  - Token metadata: the balance-change preview's own resolver
 *    (./simulation.ts resolveTokenMeta: tracked-token list for this exact
 *    network first, else on-chain symbol()/decimals(), capped, sanitized).
 *  - Rendering: contacts' EXACT-match names for counterparties
 *    (./contacts.ts findExactContact — never a prefix/suffix match), and
 *    Hide amounts through config/prefs.ts maskAmount. Rendering is separate
 *    from decoding, so toggling Hide amounts or editing a contact changes
 *    the sentence immediately without a new network request.
 *
 * Deliberately free of React Native imports so scripts/check-activity.mjs
 * runs the exact code the screen runs.
 */

/** New decodes per decodeEntries call (one Activity page). */
export const MAX_DECODES_PER_CALL = 8;
/** Successful decodes kept in memory across screen visits. */
export const ACTIVITY_CACHE_LIMIT = 300;

export interface DecodedActivity {
  description: ActivityDescription;
  /** Token metadata by lowercase contract address. */
  tokens: TokenMetaMap;
  /**
   * Rocket Pool's deposit pool as RocketStorage named it WHEN THIS
   * TRANSACTION WAS DECODED (rocketDepositPoolForDescription), set only when
   * that address is the target of a deposit() call with a value in the
   * transaction; absent otherwise. The pool is resolved, not pinned, so the
   * sentence names it only through this field (stakingCallPhrase).
   */
  rocketDepositPool?: string;
  /**
   * A bridge send this wallet builds (pass p21b, finding 5): the OFT send()
   * of one of Stargate's pinned native ETH pools on this transaction's
   * network, decoded from the transaction's own calldata at the decode
   * (bridgeSendForDescription). Absent for anything else.
   */
  bridgeSend?: BridgeSendFacts;
  /**
   * A renewal of a .eth name through ENS's pinned ETHRegistrar on Ethereum
   * Sepolia (pass p26-emu2 finding 4), read at the decode
   * (ensRenewalForDescription): the label and duration from the
   * transaction's own calldata for a renew() sent directly, or from the
   * registrar's NameRenewed log for a renew() inside a smart-account
   * operation (whose calldata the description does not keep). Absent for
   * anything else.
   */
  ensRenewal?: EnsRenewalFacts;
}

/** What a renew() of ENS's pinned registrar carried (DecodedActivity.ensRenewal). */
export interface EnsRenewalFacts {
  /** The pinned registrar the call went to (EIP-55, from the engine's ENS_V2_SEPOLIA table). */
  registrar: string;
  /** The name's label ("qzv7hk2wmt" for qzv7hk2wmt.eth), never guessed: decoded and re-encoded byte for byte, or the registrar's own log. */
  label: string;
  /** RenewData.duration, in seconds. */
  duration: bigint;
  /** Where the label and duration were read: the transaction's calldata, or the registrar's NameRenewed log. */
  source: 'calldata' | 'log';
}

/** What a Stargate native-pool send carried, read from its calldata. */
export interface BridgeSendFacts {
  /** The pinned pool the call went to (EIP-55, from the pinned table). */
  pool: string;
  /** The receiving network's name ("OP Sepolia"), from the LayerZero endpoint id. */
  destinationLabel: string;
  /** SendParam.amountLD: what was sent to bridge, in wei. */
  amount: bigint;
  /** The transaction's value minus amountLD: the LayerZero messaging fee paid, in wei. */
  fee: bigint;
  /** The value the call carried (amount + fee), so the phrase is used only for exactly this call. */
  value: bigint;
}

const cache = new Map<string, DecodedActivity>();

function remember(key: string, value: DecodedActivity): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > ACTIVITY_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Drops every cached decode (wallet wipe; tests). */
export function clearActivityCache(): void {
  cache.clear();
}

/** Number of cached decodes (tests). */
export function activityCacheSize(): number {
  return cache.size;
}

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

/**
 * Runs `operation` against an RPC URL. The default goes through
 * withEndpoint for `chainId`; checks inject a fixed URL.
 */
export type EndpointRunner = <T>(operation: (url: string) => Promise<T>) => Promise<T>;

export function activeEndpointRunner(chainId: string): EndpointRunner {
  return async (operation) => (await withEndpoint(chainId, (ep) => operation(ep.url))).value;
}

/**
 * Another endpoint for a read-only retry of a missing answer: given the URL
 * that answered null and the other URLs already asked for this transaction
 * (`exclude`), another built-in default URL of the network that is not
 * among them, or null when there is none (or the user set an override). A
 * finder that ignores `exclude` is tolerated: a URL it returns that was
 * already asked counts as "no new endpoint".
 */
export type AlternateEndpointFinder = (currentUrl: string, exclude: readonly string[]) => Promise<string | null>;

/**
 * The default finder: the active network's next healthy default
 * (findAlternateDefaultUrl), skipping the defaults already asked.
 */
export function activeAlternateEndpoint(chainId: string): AlternateEndpointFinder {
  return async (currentUrl, exclude) => {
    const endpoint = await getEndpoint(chainId);
    if (!endpoint) return null;
    // The defaults minus the ones already asked, in their configured order
    // (findAlternateDefaultUrl starts after `currentUrl`, which stays listed).
    const network = {
      ...endpoint.network,
      defaultUrls: endpoint.network.defaultUrls.filter((u) => u === currentUrl || !exclude.includes(u)),
    };
    return findAlternateDefaultUrl(network, currentUrl, endpoint.isOverride);
  };
}

/**
 * How many times one missing answer is asked elsewhere (each ask reads the
 * transaction and its receipt): the next healthy default each time while
 * there is a new one, else again on one that answered.
 *
 * Why more than one ask (phase 19 item 4, the follow-up of the 2026-10-11
 * history pass, where the five oldest rows stayed without a sentence after
 * the first full load): a read-only probe on 2026-10-11 found that the
 * alternate the wallet picks on Ethereum Sepolia
 * (eth-sepolia-testnet.api.pocket.network, the second default) ALSO
 * balances several backends — reth/v2.7.0 and erigon/3.7.1 answered a
 * null receipt for the 27 September Permit2 approval (0xa41da70a…) and a
 * swap leg (0x5ab4c38b…) in 5 of 8 batched reads while returning the
 * transaction, and served it in the other 3 — so a single ask there often
 * failed the same way the primary did. In the same probe 0xrpc.io/sep
 * (Geth) served both receipts in all 8 reads and public.1rpc.io in 6 of 7
 * answered reads (one erigon null, one timeout). The further asks cover
 * the network's other defaults (Sepolia has four) or a second read of a
 * load-balanced one.
 */
export const MAX_ALTERNATE_ASKS = 3;

/**
 * How long a finder answer of "no other endpoint" (every candidate failed
 * its probe, or the finder failed) is remembered before a later missing
 * answer probes again. Before phase 19 it was remembered for the decoder's
 * whole life, so one probe that timed out early left every later row
 * without details until a pull-to-refresh. A found endpoint is kept.
 */
export const ALTERNATE_REFIND_AFTER_MS = 60_000;

/** Why a listed row was left without details (ActivityDecoder.diagnostics). */
export type UnavailableReason =
  /** No other endpoint: an override, a single default, or every probe failed. */
  | 'no-alternate'
  /** The other endpoints asked answered too, but without the transaction or its receipt. */
  | 'alternate-missing'
  /** Every other endpoint asked failed to answer at all. */
  | 'alternate-failed';

/** Counts a tester can read (the Activity footer's technical line). */
export interface ActivityDecoderDiagnostics {
  /** Listed rows no endpoint answered for (tried again after reset()). */
  unavailable: number;
  noAlternate: number;
  alternateMissing: number;
  alternateFailed: number;
  /** Other failed decodes (transport, wrong chain, malformed, pending, not listed). */
  failed: number;
}

export interface ActivityDecoderOptions {
  /** CAIP-2 id of the active EVM network (e.g. 'eip155:11155111'). */
  chainCaip2: string;
  /** Its EIP-155 chain id. */
  evmChainId: bigint;
  /** The wallet's addresses on this network (EOA first; smart accounts if known). */
  wallet: string[];
  /** Tracked tokens (filtered to this network by the metadata resolver). */
  trackedTokens: FungibleAsset[];
  /** Where requests go; defaults to activeEndpointRunner(chainCaip2). */
  run?: EndpointRunner;
  /**
   * Where a missing answer for a listed transaction is asked once more.
   * Defaults to activeAlternateEndpoint(chainCaip2) when `run` is the
   * default too; with an injected `run` and no `alternate`, never.
   */
  alternate?: AlternateEndpointFinder;
  maxPerCall?: number;
  /** Metadata reader override (tests). */
  fetchMetadata?: (url: string, contract: string) => Promise<Erc20Metadata>;
  /** Clock for ALTERNATE_REFIND_AFTER_MS (tests). */
  now?: () => number;
}

export interface ActivityDecoder {
  /**
   * Decodes up to maxPerCall of `ids` (transaction hashes) that are not
   * cached and have not failed in this decoder, in the given order, then
   * returns every cached result for `ids`. Never throws. `listed` says
   * which ids a history listed as mined: only those get the one retry on
   * another endpoint when the first answers null (none by default).
   */
  decodeEntries(ids: string[], options?: { listed?: (id: string) => boolean }): Promise<Map<string, DecodedActivity>>;
  /** Cached results for `ids`, without any request. */
  cachedFor(ids: string[]): Map<string, DecodedActivity>;
  /** Forgets this decoder's failures and unavailable answers so they are tried again (pull-to-refresh). */
  reset(): void;
  /** Hashes that failed in this decoder (tests). */
  failedIds(): string[];
  /**
   * Listed hashes whose transaction or receipt no endpoint returned, even
   * after the one retry on another endpoint; tried again after reset().
   */
  unavailableIds(): string[];
  /** True when `id` is one of unavailableIds() (the row says why it has no details). */
  isUnavailable(id: string): boolean;
  /** Counts of unavailable rows by reason and of other failures (a tester's diagnostic). */
  diagnostics(): ActivityDecoderDiagnostics;
  /**
   * Changes whenever a decode finishes in any way (cached, failed or
   * unavailable) or reset() runs, so the screen re-renders a row that went
   * unavailable even when nothing new was cached.
   */
  revision(): number;
  /**
   * True when a decode of `id` could still give a sentence: a transaction
   * hash that is neither cached nor failed in this decoder. A row for such
   * an id says its details are loading.
   */
  mayDecode(id: string): boolean;
}

/**
 * A transport for one decode of `hash` that keeps the first non-null answer
 * to eth_getTransactionByHash and eth_getTransactionReceipt for exactly that
 * hash (case ignored) and answers a repeat of either from it; every other
 * call, and a null answer, goes to `inner` as before. The follow-up readers
 * (bridgeSendForDescription, ensRenewalForDescription) thus read the very
 * transaction and receipt the description was built from, with no second
 * request: on a load-balanced endpoint a second read can reach a backend
 * that answers null (pass p27-emu1 finding 1). Pure apart from `inner`.
 */
export function rememberingTransport(inner: JsonRpcTransport, hash: string): JsonRpcTransport {
  const kept = new Map<string, unknown>();
  const wanted = hash.toLowerCase();
  return async (method, params) => {
    const remembered =
      (method === 'eth_getTransactionByHash' || method === 'eth_getTransactionReceipt') &&
      Array.isArray(params) &&
      params.length === 1 &&
      typeof params[0] === 'string' &&
      params[0].toLowerCase() === wanted;
    if (remembered && kept.has(method)) return kept.get(method);
    const answer = await inner(method, params);
    if (remembered && answer !== null && answer !== undefined) kept.set(method, answer);
    return answer;
  };
}

export function createActivityDecoder(options: ActivityDecoderOptions): ActivityDecoder {
  const walletKey = options.wallet.map((a) => a.toLowerCase()).sort().join(',');
  const keyFor = (hash: string) => `${options.chainCaip2}|${walletKey}|${hash.toLowerCase()}`;
  const run = options.run ?? activeEndpointRunner(options.chainCaip2);
  const alternate = options.alternate ?? (options.run ? null : activeAlternateEndpoint(options.chainCaip2));
  const maxPerCall = options.maxPerCall ?? MAX_DECODES_PER_CALL;
  const now = options.now ?? (() => Date.now());
  const failed = new Set<string>();
  // Listed rows without an answer anywhere, with the reason (diagnostics()).
  const unavailable = new Map<string, UnavailableReason>();
  const inFlight = new Set<string>();
  let rev = 0;
  // The alternate for each (URL that answered null, URLs already asked),
  // found once per decoder (a probe costs requests); a "none" answer is
  // found again after ALTERNATE_REFIND_AFTER_MS; all forgotten on reset().
  type Found = { promise: Promise<string | null>; at: number; settled: string | null | undefined };
  const alternates = new Map<string, Found>();
  const alternateFor = (url: string, exclude: readonly string[]): Promise<string | null> => {
    if (!alternate) return Promise.resolve(null);
    const key = [url, ...exclude].join('|');
    const known = alternates.get(key);
    if (known && !(known.settled === null && now() - known.at >= ALTERNATE_REFIND_AFTER_MS)) return known.promise;
    const entry: Found = { promise: Promise.resolve(null), at: now(), settled: undefined };
    entry.promise = alternate(url, exclude)
      .then(
        (u) => (u && u !== url ? u : null),
        () => null,
      )
      .then((u) => {
        entry.settled = u;
        return u;
      });
    alternates.set(key, entry);
    return entry.promise;
  };

  const cachedFor = (ids: string[]) => {
    const out = new Map<string, DecodedActivity>();
    for (const id of ids) {
      const hit = cache.get(keyFor(id));
      if (hit) out.set(id, hit);
    }
    return out;
  };

  /** Token metadata for a description, read through `url` (the follow-up readers through `transport`, see attempt()). */
  async function withTokens(url: string, transport: JsonRpcTransport, description: ActivityDescription): Promise<DecodedActivity> {
    // The preview's resolver takes balance changes; present each contract
    // the sentence may name as a zero-amount change so the same tracked-
    // list matching, eth_call reads, cap and sanitizing apply.
    const contracts = activityTokenContracts(description);
    const asChanges: AssetChange[] = contracts.map((token) => ({
      type: 'erc20',
      callIndex: 0,
      direction: 'in',
      token,
      from: token,
      to: token,
      amount: 0n,
    }));
    const tokens = contracts.length
      ? await resolveTokenMeta(asChanges, {
          url,
          chainCaip2: options.chainCaip2,
          trackedTokens: options.trackedTokens,
          ...(options.fetchMetadata ? { fetchMetadata: options.fetchMetadata } : {}),
        })
      : {};
    const rocketDepositPool = await rocketDepositPoolForDescription(transport, options.chainCaip2, description);
    const bridgeSend = await bridgeSendForDescription(transport, options.chainCaip2, description);
    const ensRenewal = await ensRenewalForDescription(transport, options.chainCaip2, description);
    return {
      description,
      tokens,
      ...(rocketDepositPool ? { rocketDepositPool } : {}),
      ...(bridgeSend ? { bridgeSend } : {}),
      ...(ensRenewal ? { ensRenewal } : {}),
    };
  }

  type Attempt = { kind: 'ok'; value: DecodedActivity } | { kind: 'missing' | 'other'; url: string };

  /** One decode through `url`: a description, a missing answer (null transaction or receipt), or another outcome. */
  async function attempt(url: string, hash: string): Promise<Attempt> {
    // One transport for the whole decode: the transaction and receipt the
    // engine read are kept and handed to the follow-up readers (the bridge
    // and renewal facts), which otherwise asked the endpoint again. Pass
    // p27-emu1 finding 1: publicnode's Sepolia endpoint is load-balanced,
    // and its reth backend answers null for the receipt of the Kernel's
    // renewal bundle 0x874eceae… (6 of 8 batched reads on 2026-11-16) while
    // its geth backend serves it; the decode got its receipt from geth,
    // the second read hit reth, the renewal facts came back null and the
    // row was cached without them.
    const transport = rememberingTransport(httpTransport(url), hash);
    const outcome = await decodeActivity(transport, hash, {
      wallet: options.wallet,
      chainId: options.evmChainId,
    });
    if (outcome.status === 'ok') return { kind: 'ok', value: await withTokens(url, transport, outcome.description) };
    // 'not-found' and 'receipt-unavailable' are answers that leave out a
    // transaction known to exist (when the history listed it); 'pending'
    // is not retried elsewhere.
    return { kind: outcome.status === 'pending' ? 'other' : 'missing', url };
  }

  /**
   * A description, 'failed', or the reason it is unavailable. A missing
   * answer for a listed transaction is asked again on other default
   * endpoints, at most MAX_ALTERNATE_ASKS times: a new healthy default each
   * time while there is one, else again on one that answered (a
   * load-balanced endpoint can serve on its next read).
   */
  async function decodeOne(hash: string, listed: boolean): Promise<DecodedActivity | 'failed' | UnavailableReason> {
    const first = await run((url) => attempt(url, hash));
    if (first.kind === 'ok') return first.value;
    if (first.kind === 'other' || !listed) return 'failed';
    const asked: string[] = [];
    const answered: string[] = [];
    let again = 0;
    for (let ask = 0; ask < MAX_ALTERNATE_ASKS; ask += 1) {
      let next = await alternateFor(first.url, asked);
      if (next !== null && (next === first.url || asked.includes(next))) next = null;
      if (next === null) {
        if (answered.length === 0) break;
        next = answered[again % answered.length]!;
        again += 1;
      } else {
        asked.push(next);
      }
      try {
        const outcome = await attempt(next, hash);
        if (outcome.kind === 'ok') return outcome.value;
        if (!answered.includes(next)) answered.push(next);
      } catch {
        // No answer from this endpoint; another may still have one.
      }
    }
    if (asked.length === 0) return 'no-alternate';
    return answered.length > 0 ? 'alternate-missing' : 'alternate-failed';
  }

  return {
    cachedFor,
    reset() {
      failed.clear();
      unavailable.clear();
      alternates.clear();
      rev += 1;
    },
    failedIds() {
      return [...failed];
    },
    unavailableIds() {
      return [...unavailable.keys()];
    },
    isUnavailable(id) {
      return unavailable.has(id);
    },
    diagnostics() {
      const reasons = [...unavailable.values()];
      return {
        unavailable: reasons.length,
        noAlternate: reasons.filter((r) => r === 'no-alternate').length,
        alternateMissing: reasons.filter((r) => r === 'alternate-missing').length,
        alternateFailed: reasons.filter((r) => r === 'alternate-failed').length,
        failed: failed.size,
      };
    },
    revision() {
      return rev;
    },
    mayDecode(id) {
      return HASH_RE.test(id) && !cache.has(keyFor(id)) && !failed.has(id) && !unavailable.has(id);
    },
    async decodeEntries(ids, decodeOptions = {}) {
      const unique = [...new Set(ids)];
      const todo = unique
        .filter(
          (id) =>
            HASH_RE.test(id) && !cache.has(keyFor(id)) && !failed.has(id) && !unavailable.has(id) && !inFlight.has(id),
        )
        .slice(0, maxPerCall);
      for (const id of todo) {
        inFlight.add(id);
        try {
          const decoded = await decodeOne(id, decodeOptions.listed?.(id) === true);
          if (decoded === 'failed') failed.add(id);
          else if (typeof decoded === 'string') unavailable.set(id, decoded);
          else remember(keyFor(id), decoded);
        } catch {
          failed.add(id);
        } finally {
          inFlight.delete(id);
          rev += 1;
        }
      }
      return cachedFor(unique);
    },
  };
}

export interface SentenceRenderOptions {
  /** Native currency label of the active network ("ETH", "test ETH"). */
  nativeSymbol: string;
  /** Hide amounts. */
  hidden: boolean;
  /** Contacts of the active network (exact matches only are used). */
  contacts: readonly Contact[];
  /** The contacts network id (the active EVM network's CAIP-2 id). */
  networkId: string;
  /**
   * The wallet's own accounts on this network with the names every screen
   * shows (activityAccountLabels). An address the sentence names that is
   * not one of the decoded account's own addresses (those read "yourself")
   * is called by its account name — "Account 1", "Imported 1 (imported
   * key)", "Multisig 2 (2-of-3)" — instead of a short address. A contact's
   * name for the same address is still used first.
   */
  accountLabels?: readonly AccountLabel[];
  /**
   * risk.ts stakingContractAt bound to the active network: the pinned
   * staking contract at an address, or null. With it, a call to a pinned
   * staking contract whose selector is one the engine pins
   * (packages/chains-evm/src/staking.ts STAKING_SELECTORS) is described by
   * what it does (stakingCallPhrase), and the contract is named by its
   * label wherever the sentence mentions it (stakingContractLabel). Passed
   * in rather than imported because risk.ts imports this module.
   */
  stakingContractAt?: (address: string) => PinnedStakingContract | null;
  /**
   * The addresses that read "yourself" (activityAddressSets().self): the
   * account whose Activity this is — its own address and, for a regular
   * account, its own smart account. Every other wallet address in the
   * decode (another account's smart account, a multisig) is then named by
   * its label (accountLabels) instead. Absent, every wallet address reads
   * "yourself" (the engine's original rule).
   */
  selfAddresses?: readonly string[];
  /**
   * How a "yourself" address is named when a sentence mentions it as the
   * other party (activityAddressSets().selfNames): the viewing regular
   * account's own smart account reads "your smart account", so Account 1's
   * top-up of its Kernel account reads "Sent 0.0015 test ETH to your smart
   * account" (emulator pass of 2026-10-11, finding F1), not "to yourself".
   */
  selfNames?: readonly { address: string; name: string }[];
}

/** One of the wallet's own accounts, for the sentences (activityAccountLabels). */
export interface AccountLabel {
  address: string;
  label: string;
}

/**
 * The labels of the wallet's own accounts on one network: every account
 * the wallet holds a key for (recovery-phrase and imported accounts, by
 * their shown names) and the stored multi-signature accounts of that
 * network (multisig.ts ownMultisigAddresses, "Multisig 1 (2-of-3)").
 * Watch-only addresses are not the wallet's own and are not included.
 * Malformed addresses are skipped; an address listed twice keeps its first
 * label.
 *
 * With `aa` (the network's smart-account settings) and an account's
 * `index`, the account's smart-account addresses known without a network
 * request (walletAddressesFor: the Kernel counterfactual, a recovered
 * account) are labelled "<name>’s smart account" — the wording of risk.ts
 * ownWalletAddresses, which the risk card and the success screens use.
 * They follow all the accounts' own addresses, before the multisigs.
 * Without `aa` the result is exactly what it was before.
 *
 * `watched` (pass p23-coldaa finding 3, phase 24 item B): the watch-only
 * accounts. Their own addresses stay unlabelled (not the wallet's own), but
 * each one's smart account for the off-line signer (watchedOwnerSmartAccount)
 * is labelled "<name>’s smart account" after the multisigs, so an operation
 * that account sent reads like the other accounts' smart-account operations
 * instead of "…from other accounts". Without `watched` the result is
 * exactly what it was before.
 */
export function activityAccountLabels(
  accounts: readonly { name: string; evmAddress: string | null; index?: number }[],
  multisigs: readonly { address: string; label: string }[] = [],
  aa: AaAddressFacts | null = null,
  watched: readonly { name: string; evmAddress: string | null }[] = [],
): AccountLabel[] {
  const out: AccountLabel[] = [];
  const seen = new Set<string>();
  const add = (address: string | null, label: string) => {
    if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) return;
    const key = address.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ address, label });
  };
  for (const a of accounts) add(a.evmAddress, a.name);
  if (aa) {
    for (const a of accounts) {
      if (!a.evmAddress || a.index === undefined || !/^0x[0-9a-fA-F]{40}$/.test(a.evmAddress)) continue;
      for (const smart of walletAddressesFor(a.evmAddress, a.index, aa).slice(1)) add(smart, `${a.name}’s smart account`);
    }
  }
  for (const m of multisigs) add(m.address, m.label);
  for (const w of watched) add(w.evmAddress ? watchedOwnerSmartAccount(w.evmAddress) : null, `${w.name}’s smart account`);
  return out;
}

/**
 * The CREATE2 index of a watched owner's smart account on the off-line
 * signing path: cold-aa.ts coldAaAccountAddress predicts the pinned Kernel
 * v3.3 deployment at aa.ts COLD_AA_ACCOUNT_INDEX, which is 0. Kept here as
 * a literal rather than imported, because aa.ts and cold-aa.ts carry large
 * import graphs; scripts/check-activity.mjs pins it equal to
 * COLD_AA_ACCOUNT_INDEX and the address equal to coldAaAccountAddress.
 */
export const WATCHED_OWNER_KERNEL_INDEX = 0;

/**
 * A watched owner's smart account for the off-line signer: Kernel v3.3 at
 * WATCHED_OWNER_KERNEL_INDEX on the pinned deployment, computed locally
 * (CREATE2; no network request). Null for a malformed address.
 */
export function watchedOwnerSmartAccount(owner: string): string | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) return null;
  try {
    return predictKernelAddress(owner, { index: BigInt(WATCHED_OWNER_KERNEL_INDEX) });
  } catch {
    return null;
  }
}

/**
 * The address sets one account's Activity is decoded and worded with
 * (emulator re-check of 2026-10-11, findings 2 and 3):
 *
 *  - `self`: the addresses that read "yourself" — the account's own
 *    address and, for a regular account, its own smart account
 *    (walletAddressesFor without multisigs; a multisig or watch-only
 *    account has no smart account of its own, so only its address);
 *  - `wallet`: what the decoder treats as the wallet's own — `self`, then
 *    every other account's smart-account addresses and every stored
 *    multisig of the network. These are decoded as the wallet's (so a
 *    top-up from Account 1's smart account to the multisig is described
 *    with its amount instead of "from other accounts") but are NAMED in
 *    the sentence ("Multisig 2 (2-of-3)", "Account 1’s smart account")
 *    instead of "yourself". The other accounts' OWN addresses are not
 *    added: a transfer from Account 2 to this account is someone else's
 *    transaction ("Received … from Account 2"), not one this account sent;
 *  - `labels`: activityAccountLabels for every account, smart account and
 *    multisig.
 *
 * `watched` (pass p23-coldaa finding 3): each watch-only account's smart
 * account for the off-line signer (watchedOwnerSmartAccount) joins `wallet`
 * and `labels` like another account's smart account, so Account 2's view of
 * an operation that account sent reads "Smart-account operation by
 * <name>’s smart account: …". The watched address itself is not added.
 */
export function activityAddressSets(input: {
  /** The active account's address on this network (a multisig's own address when one is active). */
  eoa: string;
  /** The active account's id (its smart-account salt comes from it). */
  accountIndex: number;
  aa: AaAddressFacts | null;
  /** The accounts the wallet holds a key for (WalletContext accountList). */
  accounts: readonly { name: string; evmAddress: string | null; index: number }[];
  /** The network's stored multisigs (multisig.ts ownMultisigAddresses). */
  multisigs: readonly { address: string; label: string }[];
  /** The watch-only accounts (WalletContext watchOnlyAccounts); their off-line-signer smart accounts are named. */
  watched?: readonly { name: string; evmAddress: string | null }[];
}): { self: string[]; wallet: string[]; labels: AccountLabel[]; selfNames: { address: string; name: string }[] } {
  const self = walletAddressesFor(input.eoa, input.accountIndex, input.aa);
  const others: string[] = [];
  if (input.aa) {
    for (const a of input.accounts) {
      if (!a.evmAddress || !/^0x[0-9a-fA-F]{40}$/.test(a.evmAddress)) continue;
      others.push(...walletAddressesFor(a.evmAddress, a.index, input.aa).slice(1));
    }
  }
  for (const m of input.multisigs) {
    if (/^0x[0-9a-fA-F]{40}$/.test(m.address)) others.push(m.address);
  }
  const watched = input.watched ?? [];
  for (const w of watched) {
    const smart = w.evmAddress ? watchedOwnerSmartAccount(w.evmAddress) : null;
    if (smart) others.push(smart);
  }
  return {
    self,
    wallet: dedupe([...self, ...others]),
    labels: activityAccountLabels(input.accounts, input.multisigs, input.aa, watched),
    // Every "yourself" address after the account's own is its smart
    // account (walletAddressesFor: the Kernel counterfactual, a recovered
    // account); as the other party of a sentence it reads "your smart
    // account" (finding F1).
    selfNames: self.slice(1).map((address) => ({ address, name: YOUR_SMART_ACCOUNT })),
  };
}

/** How the viewing regular account's own smart account is named in its sentences. */
export const YOUR_SMART_ACCOUNT = 'your smart account';

/**
 * The row-level sentence for a native movement between the smart account
 * whose history the row is and the ERC-4337 EntryPoint v0.7
 * (0x0000000071727De22E5E9d8BAf0edAc6f37da032, the engine's ENTRYPOINT_V07),
 * or null for every other row (emulator pass of 2026-10-11, finding F4:
 * such rows read only "Sent, −0.000923 test ETH", and the staking bundle's
 * "−0.000747" top-up row carried the bundle's "staked 0.0001 test ETH"
 * sentence, so it could be read as an amount staked).
 *
 * Facts, from eth-infinitism/account-abstraction v0.7.0
 * (contracts/core/StakeManager.sol and EntryPoint.sol):
 *  - ETH sent to the EntryPoint (its receive function) is added to the
 *    SENDER's deposit (depositTo(msg.sender)); a smart account sends it
 *    while it validates an operation (missingAccountFunds) or a top-up, and
 *    the deposit pays that account's network fees first; the unused part
 *    of a prefund is credited back to the deposit (_incrementDeposit), not
 *    sent back;
 *  - ETH leaves the EntryPoint only through withdrawTo (from a deposit),
 *    withdrawStake (from a stake) or the fee payment to a bundle's
 *    beneficiary (_compensate), so ETH from the EntryPoint is "paid out by
 *    the EntryPoint", without guessing which.
 *
 * Only rows whose queried address is a smart account qualify:
 * `smartAccountRow` is true for a row of the smart account's history next
 * to a regular account (isSmartAccountEntry) and for every row of an active
 * multisig. The amount is exact (no rounding) and masked by Hide amounts.
 */
export function entryPointRowSentence(
  entry: HistoryEntry,
  options: { smartAccountRow: boolean; nativeSymbol: string; hidden: boolean },
): string | null {
  if (!options.smartAccountRow) return null;
  // A reverted transaction deposited and paid out nothing.
  if (entry.failed) return null;
  if (entry.assetSymbol !== undefined || entry.assetAmount !== undefined) return null;
  if (entry.amount === undefined || entry.amount <= 0n) return null;
  if (!entry.counterparty || entry.counterparty.toLowerCase() !== ENTRYPOINT_V07.toLowerCase()) return null;
  const amount = `${maskAmount(formatExactUnits(entry.amount, 18), options.hidden)} ${options.nativeSymbol}`;
  if (entry.direction === 'out') return `EntryPoint deposit: ${amount} set aside for this smart account’s network fees`;
  if (entry.direction === 'in') return `EntryPoint payout: ${amount} paid to this smart account by the EntryPoint`;
  return null;
}

/**
 * What one Activity row says (finding F5): the row-level EntryPoint
 * sentence when there is one (computed from the row itself, so it is there
 * on the first render); else the decoded transaction's sentence; else
 * nothing, with `loading` true while a decode may still bring one (the row
 * then tells a screen reader its details are loading).
 */
export function activityRowText(input: {
  entryPoint: string | null;
  sentence: string | null;
  mayDecode: boolean;
  /** True when the decoder left this row unavailable (ActivityDecoder.isUnavailable). */
  unavailable?: boolean;
}): { sentence: string | null; loading: boolean; unavailable: boolean } {
  if (input.entryPoint) return { sentence: input.entryPoint, loading: false, unavailable: false };
  if (input.sentence) return { sentence: input.sentence, loading: false, unavailable: false };
  const unavailable = input.unavailable === true;
  return { sentence: null, loading: !unavailable && input.mayDecode, unavailable };
}

// The muted line under a row whose transaction or receipt no endpoint
// returned, even after the asks elsewhere (phase 19 item 4: in the history
// pass of 2026-10-11 five rows stayed without a sentence and nothing on
// screen said why), and the end of the row's accessibility label: the string
// table's 'activity.row.unavailable'.

/** The Activity footer's count of such rows, or null when there are none. */
export function rowsWithoutDetailsFooter(count: number): string | null {
  if (!Number.isInteger(count) || count <= 0) return null;
  return `${count} ${count === 1 ? 'row' : 'rows'} without details — pull down to retry`;
}

/**
 * The footer's technical line: why the decoder left rows without details,
 * so a tester can tell "no other endpoint" from "the others had no answer
 * either" from "the others failed". Null when nothing is unavailable.
 */
export function unavailableDiagnosticDetail(d: ActivityDecoderDiagnostics): string | null {
  if (d.unavailable <= 0) return null;
  return (
    `No other endpoint to ask: ${d.noAlternate}; other endpoints answered without it: ${d.alternateMissing}; ` +
    `other endpoints did not answer: ${d.alternateFailed}; other failed decodes: ${d.failed}.`
  );
}

/**
 * The row's entry with the decoded receipt's status applied (emulator pass
 * of 2026-10-11, finding 2). A history indexer reports value movements, not
 * receipts, and can still list the transfer of a transaction that reverted
 * (Sepolia 0x8b7463c4…8871e, receipt status 0x0, was listed as a received
 * 0.003 ETH); a reverted transaction moved nothing, so every row of it is
 * marked failed once its receipt is decoded. Returns the same object when
 * nothing changes (no decode yet, a successful transaction, or a row
 * already marked failed).
 */
export function entryWithReceiptStatus(entry: HistoryEntry, decoded: DecodedActivity | undefined): HistoryEntry {
  if (!decoded || entry.failed || decoded.description.status !== 'failed') return entry;
  if (decoded.description.hash.toLowerCase() !== entry.id.toLowerCase()) return entry;
  return { ...entry, failed: true };
}

/**
 * True for a row that would say something was received but whose
 * transaction failed: nothing arrived, so it shows the title
 * 'activity.failedIncoming' and no amount, and the
 * export leaves its amount empty ("Received (failed)").
 */
export function isFailedIncoming(entry: Pick<HistoryEntry, 'failed' | 'direction'>): boolean {
  return entry.failed === true && entry.direction === 'in';
}

// The accessibility label of a row whose details are still loading (its
// prefix) is the string table's 'activity.row.loading'.

/**
 * The one smart-account address whose history the Activity screen lists
 * next to the account's own (smart-account-history.ts), known without a
 * network request: the recovered account attached to this owner if any
 * (the wallet's smart-account sends then use it), else the Kernel v3.3
 * counterfactual when Kernel is the network's account type with a factory.
 * Null without settings, for an owner upgraded with EIP-7702 (its smart
 * account is its own address, already listed), for a SimpleAccount (its
 * address needs a factory call), and for a multisig or watch-only id
 * (walletAddressesFor adds nothing for them).
 */
export function historySmartAccountFor(eoa: string, accountIndex: number, aa: AaAddressFacts | null): string | null {
  if (!aa) return null;
  const lower = eoa.toLowerCase();
  if ((aa.eip7702Owners ?? []).some((owner) => owner.toLowerCase() === lower)) return null;
  const recovered = aa.recoveredAccounts?.find((l) => l.owner.toLowerCase() === lower)?.account ?? null;
  if (recovered && /^0x[0-9a-fA-F]{40}$/.test(recovered)) return recovered;
  const addresses = walletAddressesFor(eoa, accountIndex, aa);
  return addresses.length > 1 ? addresses[1]! : null;
}

/**
 * The targets of every deposit() call (STAKING_SELECTORS.rocketDeposit, the
 * Rocket Pool deposit pool's payable entry point) with a value in a
 * description: the top-level call and each of the wallet's smart-account
 * operations' decoded calls.
 */
function depositCallTargets(description: ActivityDescription): string[] {
  const selector = STAKING_SELECTORS.rocketDeposit.toLowerCase();
  const out: string[] = [];
  const consider = (call: ActivityDescription['call']) => {
    if (call.kind === 'contract-call' && call.selector?.toLowerCase() === selector && call.value > 0n) out.push(call.to);
  };
  consider(description.call);
  for (const op of description.userOps) for (const inner of op.calls ?? []) consider(inner.decoded);
  return out;
}

/**
 * Rocket Pool's deposit pool for a decoded transaction: when the chain has a
 * Rocket Pool deployment and the transaction makes a deposit() call with a
 * value, RocketStorage is read NOW through `transport` (engine
 * resolveRocketPool, with its pinned-rETH and code checks) and the address
 * it names is returned if it is one of those call targets (finding 4 of the
 * phase 20 item 0 pass: the deposit read "Called 0x425E…3Fd8 with 0.01 test
 * ETH"). Null otherwise, and on any failed read — never a value resolved
 * earlier.
 */
export async function rocketDepositPoolForDescription(
  transport: JsonRpcTransport,
  chainCaip2: string,
  description: ActivityDescription,
): Promise<string | null> {
  const deployment = rocketPoolDeploymentFor(chainCaip2);
  if (!deployment) return null;
  const targets = depositCallTargets(description);
  if (targets.length === 0) return null;
  try {
    const { depositPool } = await resolveRocketPool(transport, deployment);
    return targets.some((t) => t.toLowerCase() === depositPool.toLowerCase()) ? depositPool : null;
  } catch {
    return null;
  }
}

/**
 * The phrase for a deposit() with a value to `pool` — the deposit pool
 * RocketStorage named when the transaction was decoded
 * (DecodedActivity.rocketDepositPool) — or null for anything else. "staked",
 * like the Lido rows, because the engine's sentence verbs
 * (ACTIVITY_CALL_VERBS) have no "deposited"; what the logs show (the rETH
 * received) follows after a colon.
 */
export function rocketDepositPhrase(
  pool: string | null | undefined,
  call: { to: string; selector: string | null; value: bigint },
  format: { native: (amount: bigint) => string },
): string | null {
  if (!pool || call.to.toLowerCase() !== pool.toLowerCase() || call.value <= 0n) return null;
  if (call.selector === null || call.selector.toLowerCase() !== STAKING_SELECTORS.rocketDeposit.toLowerCase()) return null;
  return `staked ${format.native(call.value)} with Rocket Pool (deposit pool ${shortActivityAddress(pool)}, resolved from RocketStorage)`;
}

/** Stargate's pinned native ETH pool on a network, from the engine's table (none for other networks). */
function stargateNativePoolOn(chainCaip2: string): string | null {
  const id = Number(chainCaip2.split(':')[1]);
  return STARGATE_V2_TESTNET_NATIVE_POOLS.find((d) => d.chainId === id && d.kind === 'stargate-pool-native')?.address ?? null;
}

/**
 * Decodes the calldata of an OFT send() to `pool` (pass p21b, finding 5):
 * the receiving network from SendParam.dstEid and SendParam.amountLD, read
 * at the fixed offsets of OFT_SEND_LAYOUT (relative to the arguments, after
 * the 4-byte selector), with the messaging fee = value − amountLD. Null
 * unless the selector is the OFT send (0xc7c7f5b3), the call is at least as
 * long as the fixed head, the pointer to SendParam is the canonical 0x80
 * the wallet writes, the endpoint id names a network the wallet knows and
 * the value covers the amount. Pure.
 */
export function decodeBridgeSendCall(
  chainCaip2: string,
  call: { to: string; input: string; value: bigint },
): BridgeSendFacts | null {
  const pool = stargateNativePoolOn(chainCaip2);
  if (!pool || call.to.toLowerCase() !== pool.toLowerCase()) return null;
  const hex = call.input.toLowerCase();
  if (!/^0x[0-9a-f]*$/.test(hex) || !hex.startsWith(OFT_SEND_SELECTOR.toLowerCase())) return null;
  const args = hex.slice(10);
  const wordAt = (offset: number): bigint | null => {
    const w = args.slice(offset * 2, offset * 2 + 64);
    return w.length === 64 ? BigInt(`0x${w}`) : null;
  };
  if (wordAt(OFT_SEND_LAYOUT.sendParamPointer) !== 0x80n) return null;
  const eid = wordAt(OFT_SEND_LAYOUT.dstEid);
  const amount = wordAt(OFT_SEND_LAYOUT.amountLD);
  if (eid === null || amount === null || eid > 0xffffffffn || amount <= 0n || call.value < amount) return null;
  const destinationChainId = chainIdForLayerZeroEid(Number(eid));
  const destinationLabel = destinationChainId === undefined ? undefined : evmProfileByCaip2(`eip155:${destinationChainId}`)?.label;
  if (!destinationLabel) return null;
  return { pool, destinationLabel, amount, fee: call.value - amount, value: call.value };
}

/**
 * The bridge send of a decoded transaction, or null: only when its
 * top-level call goes to Stargate's pinned native pool on this network with
 * the OFT send selector does it read the transaction once more
 * (eth_getTransactionByHash through `transport`) for its calldata — the
 * engine's description keeps the selector, not the arguments. A failed read
 * gives null (the generic sentence), never a guess. A send made from the
 * smart account sits inside the EntryPoint bundle's calldata and keeps the
 * generic operation sentence.
 */
export async function bridgeSendForDescription(
  transport: JsonRpcTransport,
  chainCaip2: string,
  description: ActivityDescription,
): Promise<BridgeSendFacts | null> {
  const call = description.call;
  if (call.kind !== 'contract-call' || call.selector?.toLowerCase() !== OFT_SEND_SELECTOR.toLowerCase()) return null;
  const pool = stargateNativePoolOn(chainCaip2);
  if (!pool || call.to.toLowerCase() !== pool.toLowerCase()) return null;
  try {
    const tx = await ethGetTransactionByHash<{ input?: unknown; to?: unknown; value?: unknown }>(transport, description.hash);
    if (!tx || typeof tx.input !== 'string' || typeof tx.to !== 'string' || typeof tx.value !== 'string') return null;
    if (tx.to.toLowerCase() !== pool.toLowerCase() || BigInt(tx.value) !== call.value) return null;
    return decodeBridgeSendCall(chainCaip2, { to: tx.to, input: tx.input, value: call.value });
  } catch {
    return null;
  }
}

/**
 * "bridged 0.0002 test ETH to OP Sepolia through LayerZero (Stargate's
 * native ETH pool 0x9Cc7…0706); messaging fee 0.000102050140082558 test
 * ETH" for exactly the call the facts were decoded from, else null. "bridged"
 * is one of the engine's ACTIVITY_CALL_VERBS, so a reverted send reads
 * "Failed: tried to bridge …". Arrival on the other network is not claimed:
 * the delivery is the executor's transaction there, not this one.
 */
export function bridgeSendPhrase(
  facts: BridgeSendFacts | null | undefined,
  call: { to: string; selector: string | null; value: bigint },
  format: { native: (amount: bigint) => string },
): string | null {
  if (!facts || call.to.toLowerCase() !== facts.pool.toLowerCase() || call.value !== facts.value) return null;
  if (call.selector === null || call.selector.toLowerCase() !== OFT_SEND_SELECTOR.toLowerCase()) return null;
  return (
    `bridged ${format.native(facts.amount)} to ${facts.destinationLabel} through LayerZero ` +
    `(Stargate’s native ETH pool ${shortActivityAddress(facts.pool)}); messaging fee ${format.native(facts.fee)}`
  );
}

/** The CAIP-2 id of the one network ENS's contracts are pinned on (Ethereum Sepolia, the engine's ENS_V2_SEPOLIA table). */
const ENS_ACTIVITY_CHAIN = `eip155:${ENS_V2_SEPOLIA.chainId.toString()}`;

/**
 * ETHRegistrar.renew((string,uint64,bytes32),address)'s selector
 * (AbstractETHRegistrar.sol 93–95 at contracts-v2 07e55a05; the engine's
 * encodeEnsRenew writes it — check-activity pins the two equal).
 */
export const ENS_RENEW_SELECTOR = '0x2d06649b';

/** "ENS’s registrar 0xf633…a3d3": how a sentence names ENS's pinned ETHRegistrar (pass p26-emu2 finding 4). */
export function ensRegistrarActivityLabel(registrar: string = ENS_V2_SEPOLIA.ethRegistrar): string {
  return `ENS’s registrar ${shortActivityAddress(registrar)}`;
}

/** "28 days" / "1 day" / "90061 seconds": a renewal's duration as the sentence says it. */
function renewDurationPhrase(seconds: bigint): string {
  if (seconds > 0n && seconds % 86_400n === 0n) {
    const days = seconds / 86_400n;
    return `${days.toString()} day${days === 1n ? '' : 's'}`;
  }
  return `${seconds.toString()} second${seconds === 1n ? '' : 's'}`;
}

/**
 * Decodes the calldata of ETHRegistrar.renew(RenewData{label, duration,
 * referrer}, paymentToken). Accepted only when the engine's own encoder
 * (encodeEnsRenew) rebuilds exactly the same bytes from what was read, so a
 * non-canonical encoding, a label the registrar flow does not use (the
 * engine refuses it) or trailing data gives null — never a guessed label.
 * Pure.
 */
export function decodeEnsRenewCalldata(input: string): { label: string; duration: bigint; paymentToken: string; referrer: string } | null {
  const hex = input.toLowerCase();
  if (!/^0x[0-9a-f]*$/.test(hex) || hex.length % 2 !== 0 || !hex.startsWith(ENS_RENEW_SELECTOR)) return null;
  const args = toBytes(hex).slice(4);
  const word = (offset: number): bigint | null =>
    offset + 32 <= args.length ? BigInt(toHex(args.slice(offset, offset + 32))) : null;
  // Head: the offset of the RenewData tuple (0x40 for this layout) and the payment token.
  if (word(0) !== 64n) return null;
  const tokenWord = word(32);
  if (tokenWord === null || tokenWord >> 160n !== 0n) return null;
  const paymentToken = `0x${tokenWord.toString(16).padStart(40, '0')}`;
  // The tuple at 0x40: the label's offset within the tuple (0x60), the duration, the referrer, then the label.
  if (word(64) !== 96n) return null;
  const duration = word(96);
  const length = word(160);
  if (duration === null || length === null || length > 255n) return null;
  const referrer = args.slice(128, 160);
  const labelBytes = args.slice(192, 192 + Number(length));
  if (labelBytes.length !== Number(length)) return null;
  let label: string;
  try {
    label = new TextDecoder('utf-8', { fatal: true }).decode(labelBytes);
    if (toHex(encodeEnsRenew(label, duration, paymentToken, referrer)).toLowerCase() !== hex) return null;
  } catch {
    return null;
  }
  return { label, duration, paymentToken, referrer: toHex(referrer) };
}

/** True for a renew() to ENS's pinned registrar with no value (the only renewal the wallet builds). */
function isEnsRenewCall(call: { kind: string; to?: string; selector?: string | null; value?: bigint }): boolean {
  return (
    call.kind === 'contract-call' &&
    call.to?.toLowerCase() === ENS_V2_SEPOLIA.ethRegistrar.toLowerCase() &&
    call.selector?.toLowerCase() === ENS_RENEW_SELECTOR &&
    call.value === 0n
  );
}

/**
 * The renewal in a decoded transaction, or null (pass p26-emu2 finding 4).
 * Only on Ethereum Sepolia, and only when a renew() of ENS's pinned
 * registrar is in it: a top-level call is read once more
 * (eth_getTransactionByHash) for its calldata (decodeEnsRenewCalldata); a
 * renew() inside a successful smart-account operation — exactly one — is
 * read from the receipt's NameRenewed log of that registrar
 * (eth_getTransactionReceipt, the engine's decodeEnsNameRenewedLogs; exactly
 * one log). A failed read or anything else gives null (the generic
 * sentence), never a guess. Other transactions cost no request.
 */
export async function ensRenewalForDescription(
  transport: JsonRpcTransport,
  chainCaip2: string,
  description: ActivityDescription,
): Promise<EnsRenewalFacts | null> {
  if (chainCaip2 !== ENS_ACTIVITY_CHAIN) return null;
  const registrar = ENS_V2_SEPOLIA.ethRegistrar;
  try {
    if (isEnsRenewCall(description.call)) {
      const tx = await ethGetTransactionByHash<{ input?: unknown; to?: unknown }>(transport, description.hash);
      if (!tx || typeof tx.input !== 'string' || typeof tx.to !== 'string' || tx.to.toLowerCase() !== registrar.toLowerCase()) return null;
      const decoded = decodeEnsRenewCalldata(tx.input);
      return decoded ? { registrar, label: decoded.label, duration: decoded.duration, source: 'calldata' } : null;
    }
    const inner = description.userOps.flatMap((op) => (op.success ? (op.calls ?? []) : [])).filter((c) => isEnsRenewCall(c.decoded));
    if (inner.length !== 1) return null;
    const receipt = await ethGetTransactionReceipt<{ logs?: unknown }>(transport, description.hash);
    if (!receipt || !Array.isArray(receipt.logs)) return null;
    const renewed = decodeEnsNameRenewedLogs(receipt.logs as { address: string; topics: string[]; data: string }[]);
    if (renewed.length !== 1) return null;
    return { registrar, label: renewed[0]!.label, duration: renewed[0]!.duration, source: 'log' };
  } catch {
    return null;
  }
}

/**
 * "renewed qzv7hk2wmt.eth for 28 days with ENS’s registrar 0xf633…a3d3"
 * for exactly the renew() the facts were read for, else null. "renewed" is
 * one of the engine's ACTIVITY_CALL_VERBS (activity-decode.ts PAST_TO_PRESENT,
 * added in phase 27 item 1; a phrase starting with an unlisted verb is
 * ignored by the engine's customPhrase); what the logs show (the USDC paid)
 * follows after a colon (added by the engine), and a reverted renewal reads
 * "tried to renew … with ENS’s registrar …".
 */
export function ensRenewPhrase(
  facts: EnsRenewalFacts | null | undefined,
  call: { to: string; selector: string | null; value: bigint },
): string | null {
  if (!facts || call.to.toLowerCase() !== facts.registrar.toLowerCase() || call.value !== 0n) return null;
  if (call.selector === null || call.selector.toLowerCase() !== ENS_RENEW_SELECTOR) return null;
  return `renewed ${facts.label}.eth for ${renewDurationPhrase(facts.duration)} with ${ensRegistrarActivityLabel(facts.registrar)}`;
}

/** "Lido wstETH contract 0xB823…067b": how a sentence names a pinned staking contract. */
export function stakingContractLabel(contract: PinnedStakingContract): string {
  return `${contract.protocol} ${contract.name} contract ${shortActivityAddress(contract.address)}`;
}

/**
 * The phrase for a call to a pinned staking contract, or null for the
 * generic wording ("Called 0x… with …"). Only the selectors the wallet
 * itself builds (STAKING_SELECTORS, each copied from the protocol's
 * source in staking.ts) are described, each only on the contract it
 * belongs to, and only with a value that call can carry (a payable stake
 * needs a value; every other call none). What the logs show the account
 * sent or received follows after a colon (added by the engine).
 *
 * A Rocket Pool deposit goes to the deposit pool, whose address the
 * wallet resolves from RocketStorage and does not pin, so it is not
 * described here but by rocketDepositPhrase, from the address RocketStorage
 * named when the transaction was decoded.
 */
export function stakingCallPhrase(
  contract: PinnedStakingContract | null,
  call: { to: string; selector: string | null; value: bigint },
  format: { native: (amount: bigint) => string; nativeSymbol: string },
): string | null {
  if (!contract) return null;
  const short = shortActivityAddress(contract.address);
  const selector = call.selector === null ? null : call.selector.toLowerCase();
  const is = (key: keyof typeof STAKING_SELECTORS) => selector === STAKING_SELECTORS[key].toLowerCase();
  if (contract.protocol === 'Lido' && contract.name === 'stETH') {
    if (is('lidoSubmit') && call.value > 0n) return `staked ${format.native(call.value)} with Lido (stETH contract ${short})`;
    return null;
  }
  if (contract.protocol === 'Lido' && contract.name === 'wstETH') {
    // Lido's wstETH contract stakes ETH sent to it and wraps the stETH in
    // one step (its receive function; the Staking screen's "Stake → wstETH").
    if (selector === null) {
      return call.value > 0n ? `staked ${format.native(call.value)} with Lido and wrapped it into wstETH (wstETH contract ${short})` : null;
    }
    if (call.value !== 0n) return null;
    if (is('wstethWrap')) return `wrapped stETH into wstETH with Lido (wstETH contract ${short})`;
    if (is('wstethUnwrap')) return `unwrapped wstETH into stETH with Lido (wstETH contract ${short})`;
    return null;
  }
  if (contract.protocol === 'Lido' && contract.name === 'withdrawal queue') {
    if (call.value !== 0n) return null;
    if (is('requestWithdrawals') || is('requestWithdrawalsWstETH')) {
      return `requested a withdrawal from Lido (withdrawal queue contract ${short})`;
    }
    if (is('claimWithdrawals') || is('claimWithdrawal')) {
      return `claimed withdrawn ${format.nativeSymbol} from Lido (withdrawal queue contract ${short})`;
    }
    return null;
  }
  if (contract.protocol === 'Rocket Pool' && contract.name === 'rETH') {
    if (call.value === 0n && is('rethBurn')) return `burned rETH for ${format.nativeSymbol} with Rocket Pool (rETH contract ${short})`;
    return null;
  }
  return null;
}

/** The sentence for one decoded transaction, rendered for the current preferences. */
export function renderActivitySentence(decoded: DecodedActivity, options: SentenceRenderOptions): string {
  const pinnedAt = options.stakingContractAt;
  const labels = options.accountLabels ?? [];
  const nameFor = (address: string): string | null => {
    const contact = findExactContact(options.networkId, address, options.contacts)?.name ?? null;
    if (contact) return contact;
    const lower = address.toLowerCase();
    const own = labels.find((l) => l.address.toLowerCase() === lower);
    if (own) return own.label;
    // ENS's pinned registrar on its network (pass p26-emu2 finding 4): "approved USDC for ENS’s registrar 0xf633…a3d3".
    if (options.networkId === ENS_ACTIVITY_CHAIN && lower === ENS_V2_SEPOLIA.ethRegistrar.toLowerCase()) return ensRegistrarActivityLabel();
    const pinned = pinnedAt ? pinnedAt(address) : null;
    return pinned ? stakingContractLabel(pinned) : null;
  };
  const pool = decoded.rocketDepositPool ?? null;
  const bridge = decoded.bridgeSend ?? null;
  const renewal = decoded.ensRenewal ?? null;
  const describeCall: ActivitySentenceContext['describeCall'] =
    pinnedAt || pool || bridge || renewal
      ? (call, format) =>
          (pinnedAt ? stakingCallPhrase(pinnedAt(call.to), call, format) : null) ??
          rocketDepositPhrase(pool, call, format) ??
          bridgeSendPhrase(bridge, call, format) ??
          ensRenewPhrase(renewal, call)
      : undefined;
  return activitySentence(decoded.description, {
    nativeSymbol: options.nativeSymbol,
    tokens: decoded.tokens,
    nameFor,
    maskAmount: (text) => maskAmount(text, options.hidden),
    ...(describeCall ? { describeCall } : {}),
    ...(options.selfAddresses ? { selfAddresses: options.selfAddresses } : {}),
    ...(options.selfNames ? { selfNames: options.selfNames } : {}),
    // Someone else's reverted transaction names its sender, never this
    // account, as the actor (emulator pass of 2026-10-11, finding 2).
    recipientSideFailures: true,
  });
}

/** The parts of an AA chain configuration (./aa.ts AaChainConfig) this module reads. */
export interface AaAddressFacts {
  accountType: string;
  factory: string | null;
  factoryImplementation: string | null;
  kernelValidator: string | null;
  recoveredAccounts?: { owner: string; account: string }[];
  /** Owners upgraded with EIP-7702 on this network (their smart account is their own address). */
  eip7702Owners?: string[];
}

/**
 * The wallet's addresses for decoding on one network: the account's EOA,
 * plus the smart-account addresses that are known WITHOUT a network
 * request — the Kernel v3.3 counterfactual address (engine
 * predictKernelAddress with the verified factory, the account's salt
 * (smartAccountSaltFor: the index, or 0 for an imported key), the
 * configured validator) when Kernel is the chain's account type,
 * and a recovered account attached to this owner. SimpleAccount addresses
 * need a factory call and are not included, so their operations read as
 * "from other accounts".
 *
 * `multisigs` (phase 18 item 3) are the wallet's own multi-signature
 * accounts on this network, as multisig.ts ownMultisigAddresses returns them
 * ({ address, label: "Multisig 1 (2-of-3)" }). Every one is added, so a
 * multisig's operations inside an EntryPoint bundle are described as the
 * wallet's operations with the multisig as their sender. Malformed
 * addresses are skipped. The Activity screen no longer passes them here: it
 * uses activityAddressSets, which adds them to the decode set but keeps
 * them out of the "yourself" set, so a send to a multisig reads "to
 * Multisig 2 (2-of-3)" (emulator re-check of 2026-10-11, finding 2).
 */
export function walletAddressesFor(
  eoa: string,
  accountIndex: number,
  aa: AaAddressFacts | null,
  multisigs: readonly { address: string; label: string }[] = [],
): string[] {
  const out = [eoa];
  for (const m of multisigs) {
    if (/^0x[0-9a-fA-F]{40}$/.test(m.address)) out.push(m.address);
  }
  if (!aa) return dedupe(out);
  if (aa.accountType === 'kernel-v3.3' && aa.factory) {
    try {
      out.push(
        predictKernelAddress(eoa, {
          // The account's CREATE2 salt: its derivation index, or 0 for an
          // imported key's account (account-ids.ts, ADR D9).
          index: BigInt(smartAccountSaltFor(accountIndex)),
          factory: aa.factory,
          ...(aa.factoryImplementation ? { implementation: aa.factoryImplementation } : {}),
          ...(aa.kernelValidator ? { ecdsaValidator: aa.kernelValidator } : {}),
        }),
      );
    } catch {
      // A malformed stored value adds nothing.
    }
  }
  const recovered = aa.recoveredAccounts?.find((l) => l.owner.toLowerCase() === eoa.toLowerCase());
  if (recovered) out.push(recovered.account);
  return dedupe(out);
}

/**
 * The smart accounts whose control the key of the regular account `eoa`
 * holds on one network, known WITHOUT a network request, for the refusal of
 * a connected app's call with call data from that account to one of them
 * (walletconnect.ts OWNED_SMART_ACCOUNT_WC_REFUSAL). By the repository's
 * reading of Kernel v3.3 the owner may call such an account's management
 * functions directly in a plain transaction (@shiba-wallet/chains-evm
 * kernel-spending.ts, header, reason 2), so one confirmed transaction could
 * change who controls the account or move what it holds.
 *
 * The list is:
 *  - the Kernel v3.3 account of the engine's pinned deployment (KERNEL_V3_3:
 *    factory, implementation and ECDSA validator) at the account's salt
 *    (smartAccountSaltFor: the derivation index, or 0 for an imported key),
 *    whatever account type this network is configured with: the factory is
 *    at the same address on every network it is deployed to, so the same
 *    account can exist on this network even when the wallet does not use it
 *    here;
 *  - the addresses walletAddressesFor derives from this network's AA
 *    configuration: the Kernel account of the configured factory, which can
 *    differ from the pinned one, and a recovered account linked to `eoa`.
 * The regular account itself is never listed: a call to it is the subject of
 * walletconnect.ts touchesOwnAccount. Not listed here, because their address
 * needs a network request or because the key does not control them alone: a
 * SimpleAccount (its address is read from the factory; ownedSmartAccountsOfOwner
 * adds it), a multi-signature account, and a recovered account linked on
 * another network only.
 *
 * Throws for an account id that can own no smart account (a watch-only or a
 * multi-signature id, smartAccountSaltFor), so a caller never takes such an
 * id for one whose list is empty.
 */
export function ownedSmartAccountsFor(eoa: string, accountIndex: number, aa: AaAddressFacts | null): string[] {
  const pinned = predictKernelAddress(eoa, { index: BigInt(smartAccountSaltFor(accountIndex)) });
  const own = eoa.toLowerCase();
  return dedupe([pinned, ...walletAddressesFor(eoa, accountIndex, aa)]).filter((a) => a.toLowerCase() !== own);
}

/** What ownedSmartAccountsOfOwner asks a SimpleAccountReader. */
export interface SimpleAccountQuestion {
  /** The CAIP-2 id of the network ('eip155:<decimal id>'). */
  chain: string;
  /** The SimpleAccountFactory stored for that network. */
  factory: string;
  /** The regular account whose key owns the SimpleAccount. */
  owner: string;
  /** The CREATE2 salt (account-ids.ts smartAccountSaltFor). */
  salt: bigint;
}

/** Reads the address of the SimpleAccount a SimpleAccountQuestion names (readSimpleAccountAddress in the app). */
export type SimpleAccountReader = (question: SimpleAccountQuestion) => Promise<string>;

/**
 * How long ownedSmartAccountsOfOwner waits for a SimpleAccount's address
 * before the list counts as not known (a connected app's call with call data
 * is then refused, a plain transfer still served).
 */
export const SIMPLE_ACCOUNT_READ_TIMEOUT_MS = 8_000;

/**
 * The list the WalletConnect provider hands the controller for the regular
 * account `owner` on `chain` (wc-controller.ts WcControllerContext
 * ownedSmartAccounts): ownedSmartAccountsFor for `owner`, with the index of
 * the wallet account whose address `owner` is (looked up with `accountFor`,
 * so never the index of the active account when another is asked about) and
 * with the AA configuration of `chain` as `readConfig` reads it. Rejects when
 * `owner` is not one of the wallet's accounts, or when `readConfig` rejects
 * (aa-config.ts getAaConfigOrThrow does for a store it cannot read), so that
 * the controller treats the list as not known and refuses every call with
 * call data. Kept apart from the provider so that checks can run it.
 *
 * When `chain` is configured with the account type 'simple' and a factory,
 * the owner's SimpleAccount is listed as well (slice 36-47). Its key controls
 * that account alone: in eth-infinitism account-abstraction v0.7.0
 * (contracts/samples/SimpleAccount.sol, as read for slice 36-47) execute and
 * executeBatch accept a call whose sender is the owner, and the upgrade is
 * guarded by onlyOwner. Its address is the
 * factory's answer, so it is read with `readSimpleAccount` (the same factory,
 * owner and salt as aa-client.ts createAaClient uses), waiting at most
 * `timeoutMs`. No reader, a rejected or late read, or an answer that is not
 * an address rejects, so the list is not known, never short of the
 * SimpleAccount. A network with no factory, or with a Kernel factory, is
 * answered without a read, exactly as before.
 */
export async function ownedSmartAccountsOfOwner(
  owner: string,
  chain: string,
  accountFor: (address: string) => { index: number } | null | undefined,
  readConfig: (chain: string) => Promise<AaAddressFacts | null>,
  readSimpleAccount?: SimpleAccountReader,
  timeoutMs: number = SIMPLE_ACCOUNT_READ_TIMEOUT_MS,
): Promise<string[]> {
  const account = accountFor(owner);
  if (!account) throw new Error('Not one of this wallet’s accounts.');
  const aa = await readConfig(chain);
  const listed = ownedSmartAccountsFor(owner, account.index, aa);
  if (aa?.accountType !== 'simple' || !aa.factory) return listed;
  if (!readSimpleAccount) throw new Error('The SimpleAccount of this account cannot be read here.');
  const simple = await withinTime(
    readSimpleAccount({ chain, factory: aa.factory, owner, salt: BigInt(smartAccountSaltFor(account.index)) }),
    timeoutMs,
  );
  if (typeof simple !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(simple)) {
    throw new Error('The SimpleAccount factory did not answer an address.');
  }
  const own = owner.toLowerCase();
  return dedupe([...listed, simple]).filter((a) => a.toLowerCase() !== own);
}

/**
 * The address of the SimpleAccount `question` names, read from the factory
 * through the node the wallet uses for `question.chain` (activeEndpointRunner:
 * the endpoint override, or the default choice with its failover), after
 * checking that the node serves that chain: eth_chainId, then the engine's
 * createSimpleAccountSpec getAddress (the factory's getAddress(owner, salt)
 * view), the call aa-client.ts makes for a send. Read-only; no key. Rejects on
 * any failure, a node of another chain included. `runnerFor` and
 * `transportFor` exist for the offline checks.
 */
export async function readSimpleAccountAddress(
  question: SimpleAccountQuestion,
  runnerFor: (chain: string) => EndpointRunner = activeEndpointRunner,
  transportFor: (url: string) => JsonRpcTransport = httpTransport,
): Promise<string> {
  const id = /^eip155:([1-9][0-9]*)$/.exec(question.chain);
  if (!id) throw new Error(`Not an EVM network: ${question.chain}.`);
  const expected = BigInt(id[1]!);
  return runnerFor(question.chain)(async (url) => {
    const node = transportFor(url);
    const answered = await node('eth_chainId', []);
    if (typeof answered !== 'string' || !/^0x[0-9a-fA-F]+$/.test(answered) || BigInt(answered) !== expected) {
      throw new Error(`The node for ${question.chain} answered chain id ${String(answered)}.`);
    }
    const spec = createSimpleAccountSpec({ factory: question.factory, node, salt: question.salt });
    return spec.getAddress({ address: question.owner } as DerivedAccount);
  });
}

/** `work`, or a rejection once `ms` milliseconds have passed without its answer. */
function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms.`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Addresses without repeats, compared over the 20 bytes (first spelling kept). */
function dedupe(addresses: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of addresses) {
    const key = a.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

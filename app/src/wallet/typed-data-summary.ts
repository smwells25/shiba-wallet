// Explicit .ts extensions: this module is imported by
// scripts/check-typed-data.mjs under Node's type stripping, which resolves
// relative specifiers literally.
import { toChecksumAddress } from '@shiba-wallet/core';
import { toBytes, type RecipientClass, type TypedDataDomain, type TypedDataTypes } from '@shiba-wallet/chains-evm';
import { formatUnits, groupThousands } from './balances.ts';
import { maskAmount } from '../config/prefs.ts';

/**
 * Plain-language summaries of EIP-712 typed-data requests for the
 * WalletConnect approval sheet (threat-model finding N-07: permit-style
 * signatures are the most likely route to a mainnet drain, and the sheet
 * used to show only raw JSON).
 *
 * INFORMATIONAL ONLY. The summary never decides anything: the request is
 * still parsed, domain-checked and hashed by walletconnect.ts
 * parseTypedDataV4 exactly as before, the raw message stays on screen below
 * the summary, and a request that cannot be summarised is shown with the
 * generic field list — never declined for that reason.
 *
 * A schema is recognised only when the request's OWN type definition for
 * the primary type (and its nested structs) matches the canonical one field
 * for field — names, types and order — because those definitions are what
 * the signed digest commits to. A look-alike type with an extra or renamed
 * field gets the generic list.
 *
 * Canonical sources (fetched 2026-10-02):
 *  - EIP-2612 (Final), ethereum/ERCs ERCS/erc-2612.md: typehash
 *    keccak256("Permit(address owner,address spender,uint256 value,uint256
 *    nonce,uint256 deadline)"); the token is the domain's verifyingContract;
 *    `deadline` bounds when the signature can be submitted ("can be set to
 *    uint(-1) to create Permits that effectively never expire"); the
 *    resulting allowance itself does not expire.
 *  - DAI-style permit, makerdao/dss src/dai.sol at fa4f6630: typehash of
 *    "Permit(address holder,address spender,uint256 nonce,uint256 expiry,
 *    bool allowed)"; `require(expiry == 0 || now <= expiry)` (expiry 0 never
 *    expires) and `uint wad = allowed ? uint(-1) : 0` (allowed = unlimited,
 *    not allowed = revoke).
 *  - Uniswap Permit2, Uniswap/permit2 at cc56ad0f: src/libraries/PermitHash.sol
 *    (PermitDetails(address token,uint160 amount,uint48 expiration,uint48
 *    nonce); PermitSingle(PermitDetails details,address spender,uint256
 *    sigDeadline); PermitBatch(PermitDetails[] details,address spender,
 *    uint256 sigDeadline); TokenPermissions(address token,uint256 amount);
 *    PermitTransferFrom(TokenPermissions permitted,address spender,uint256
 *    nonce,uint256 deadline); PermitBatchTransferFrom(TokenPermissions[]
 *    permitted,...); the Witness variants append one witness field);
 *    src/EIP712.sol (domain EIP712Domain(string name,uint256 chainId,address
 *    verifyingContract) with name "Permit2", no version);
 *    src/interfaces/IAllowanceTransfer.sol ("Setting amount to
 *    type(uint160).max sets an unlimited approval"); src/libraries/
 *    Allowance.sol (expiration 0 = BLOCK_TIMESTAMP_EXPIRATION, i.e. stored
 *    as the current block's timestamp); src/libraries/Permit2Lib.sol line 27
 *    and test/utils/DeployPermit2.sol: the canonical address
 *    0x000000000022D473030F116dDEE9F6B43aC78BA3 (eth_getCode returned the
 *    same 9,152 bytes on mainnet and Sepolia, 2026-10-02).
 *
 * Canonical sources for ERC-3009 (fetched 2026-12-19):
 *  - ERC-3009 "Transfer With Authorization" (status Draft), ethereum/ERCs
 *    ERCS/erc-3009.md at commit 7c9338fe (the latest commit to touch the
 *    file; identical to master on the fetch date), with its reference
 *    contract assets/erc-3009/ERC3009.sol at the same commit. Type strings,
 *    exactly as the standard gives them:
 *      "TransferWithAuthorization(address from,address to,uint256 value,
 *      uint256 validAfter,uint256 validBefore,bytes32 nonce)"
 *      "ReceiveWithAuthorization(address from,address to,uint256 value,
 *      uint256 validAfter,uint256 validBefore,bytes32 nonce)"
 *      "CancelAuthorization(address authorizer,bytes32 nonce)" (marked
 *      "Optional" in the standard)
 *    (written here across lines; each is one string with no spaces after
 *    the commas, and their keccak256 values equal the standard's
 *    TYPEHASH constants 0x7c7c6cdb…, 0xd099cc98… and 0x158b0a9e…).
 *    Field meanings from the standard: `from` is the payer (the
 *    authorizer), `to` the payee, `value` the amount to be transferred,
 *    `validAfter` "the time after which this is valid (unix time)",
 *    `validBefore` "the time before which this is valid (unix time)",
 *    `nonce` a unique, randomly generated 32-byte value per authorizer.
 *    The reference contract requires `now > validAfter` and
 *    `now < validBefore` (both strict), marks the nonce used, and then
 *    transfers; anyone may call transferWithAuthorization, while
 *    receiveWithAuthorization adds `require(to == msg.sender, "ERC3009:
 *    caller must be the payee")` (the standard: "an additional check to
 *    ensure that the payee's address matches the caller of this
 *    function"). cancelAuthorization marks an unused nonce as used, so
 *    the authorization with that nonce can no longer be used; it moves
 *    no tokens. The token is the domain's verifyingContract (the
 *    standard's example domain is USDC's: name "USD Coin", version "2").
 *  - Circle's FiatToken, circlefin/stablecoin-evm contracts/v2/EIP3009.sol
 *    at commit 574b947d: the same three typehashes, the same strict window
 *    checks and the same payee check ("FiatTokenV2: caller must be the
 *    payee"), and signatures checked with SignatureChecker
 *    .isValidSignatureNow, which accepts an ERC-1271 smart-account
 *    signature. The standard itself says it "does not apply to smart
 *    contract accounts"; USDC nevertheless accepts one, so a smart
 *    account's authorization moves its tokens too.
 */

export const PERMIT2_ADDRESS = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
export const MAX_UINT256 = (1n << 256n) - 1n;
export const MAX_UINT160 = (1n << 160n) - 1n;
export const MAX_UINT48 = (1n << 48n) - 1n;
/** Expiries further out than this get a warning line. */
export const FAR_FUTURE_SECONDS = 30 * 24 * 60 * 60;
/** Beyond year 9999 a timestamp is shown as "never". */
const LAST_DISPLAYABLE_SECOND = 253_402_300_799n;
const MAX_GENERIC_ROWS = 60;

export type TypedDataSummaryKind =
  | 'erc2612-permit'
  | 'dai-permit'
  | 'permit2-allowance'
  | 'permit2-transfer'
  | 'erc3009-transfer'
  | 'erc3009-receive'
  | 'erc3009-cancel'
  /** A summary from an additional summariser (registerTypedDataSummarizer below). */
  | 'additional'
  | 'generic';

/**
 * What the addresses in `spenders` are: accounts the signature gives
 * rights to (a permit's spender), or the payee of a fixed-amount transfer
 * (an ERC-3009 authorization's `to`). It only changes the wording of
 * spenderRiskWarnings.
 */
export type SpenderRole = 'spender' | 'recipient';

export interface SummaryRow {
  label: string;
  value: string;
  /** Monospace (addresses, hex). */
  mono?: boolean;
  /** Render as a warning-coloured value (e.g. "Unlimited"). */
  emphasis?: boolean;
}

export interface TypedDataSummary {
  kind: TypedDataSummaryKind;
  /** Short heading, e.g. "Token approval (EIP-2612 permit)". */
  title: string;
  /** One or two plain sentences on what signing allows. */
  explanation: string;
  rows: SummaryRow[];
  /**
   * Every address the signature gives rights to (spenders), or, for an
   * ERC-3009 transfer authorization, the recipient, in full. The sheet
   * shows each with the contacts exact-match rule and checks it with
   * classifyRecipient (spenderRiskWarnings, worded by `spenderRole`).
   */
  spenders: string[];
  /** Whether `spenders` holds spenders or a transfer's recipient. */
  spenderRole: SpenderRole;
  /** Warning lines known without any network lookup. */
  warnings: string[];
}

/** A tracked token as tokens.ts listTokens() returns it (only the fields used). */
export interface TrackedTokenRef {
  assetId: { chainId: string; namespace: string; reference: string };
  symbol: string;
  decimals: number;
}

export interface SummarizeOptions {
  /** The address that would sign (the session's bound EOA or smart account). */
  signer: string;
  /** Current time, seconds since the epoch. */
  nowSec: number;
  /** CAIP-2 id of the ACTIVE chain (tracked-token lookups match it exactly). */
  chainCaip2: string;
  trackedTokens: readonly TrackedTokenRef[];
  /** The Hide amounts preference: finite amounts are masked; "Unlimited" never is. */
  hidden: boolean;
}

export interface TypedDataInput {
  domain: TypedDataDomain;
  types: TypedDataTypes;
  primaryType: string;
  message: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------

function toBig(v: unknown): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === 'string' && /^(0x[0-9a-fA-F]+|[0-9]+)$/.test(v.trim())) return BigInt(v.trim());
  throw new Error('not an integer');
}

function toAddress(v: unknown): string {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error('not an address');
  return toChecksumAddress(toBytes(v));
}

/** A bytes32 value as 0x plus 64 hex digits, lower-cased. */
function toBytes32(v: unknown): string {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error('not a bytes32');
  return v.toLowerCase();
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1 || v === '1') return true;
  if (v === 'false' || v === 0 || v === '0') return false;
  throw new Error('not a bool');
}

function sameAddress(a: string | undefined, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
}

/** "0x1234…abcd" for prose; rows always carry the full address. */
export function shortAddr(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Absolute UTC time, e.g. "2026-11-01 14:05 UTC" (Intl-free, deterministic). */
export function formatUtc(seconds: bigint): string {
  const d = new Date(Number(seconds) * 1000);
  return (
    `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ` +
    `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`
  );
}

function relative(seconds: bigint, nowSec: number): string {
  const delta = Number(seconds) - nowSec;
  if (delta < 0) return 'already passed';
  if (delta < 3600) return `in ${Math.max(1, Math.round(delta / 60))} min`;
  if (delta < 86_400) return `in ${Math.round(delta / 3600)} h`;
  const days = Math.round(delta / 86_400);
  return days < 730 ? `in ${days} days` : `in about ${Math.round(days / 365)} years`;
}

interface TimeView {
  text: string;
  /** True when it never ends or ends more than FAR_FUTURE_SECONDS from now. */
  farFuture: boolean;
  never: boolean;
}

function timeView(seconds: bigint, nowSec: number): TimeView {
  if (seconds > LAST_DISPLAYABLE_SECOND) {
    return { text: `never (${seconds.toString()} is beyond any real date)`, farFuture: true, never: true };
  }
  return {
    text: `${formatUtc(seconds)} (${relative(seconds, nowSec)})`,
    farFuture: Number(seconds) - nowSec > FAR_FUTURE_SECONDS,
    never: false,
  };
}

/**
 * A time as the summaries show it: the UTC time and how far it is from
 * `nowSec` ("2026-11-01 14:05 UTC (in 9 min)", "… (already passed)"), or
 * "never (…)" beyond year 9999. Exported for additional summarisers, so that
 * their times read like the built-in ones.
 */
export function formatSummaryTime(seconds: bigint, nowSec: number): string {
  return timeView(seconds, nowSec).text;
}

/** The options an amount or a token name is shown with. */
type TokenViewOptions = Pick<SummarizeOptions, 'chainCaip2' | 'trackedTokens' | 'hidden'>;

function trackedToken(token: string, opts: TokenViewOptions): TrackedTokenRef | null {
  return (
    opts.trackedTokens.find(
      (t) =>
        t.assetId.chainId === opts.chainCaip2 &&
        t.assetId.namespace === 'erc20' &&
        t.assetId.reference.toLowerCase() === token.toLowerCase(),
    ) ?? null
  );
}

/** "USDC" for a tracked token, else "token 0x1234…abcd (untracked)". */
function tokenName(token: string, opts: SummarizeOptions): string {
  const t = trackedToken(token, opts);
  return t ? t.symbol : `token ${shortAddr(token)} (untracked)`;
}

interface AmountView {
  text: string;
  unlimited: boolean;
}

/**
 * Exact amount in the token's decimals when the token is tracked on the
 * ACTIVE chain, else raw base units labelled as such. "Unlimited" exactly at
 * `unlimitedAt` (never masked); finite amounts follow Hide amounts.
 */
function amountView(raw: bigint, token: string, unlimitedAt: bigint, opts: TokenViewOptions): AmountView {
  if (raw === unlimitedAt) return { text: 'Unlimited', unlimited: true };
  const t = trackedToken(token, opts);
  if (t) {
    return {
      text: `${maskAmount(groupThousands(formatUnits(raw, t.decimals, t.decimals)), opts.hidden)} ${t.symbol}`,
      unlimited: false,
    };
  }
  return {
    text: `${maskAmount(raw.toString(), opts.hidden)} base units (raw — this token is not tracked, so its decimals are unknown)`,
    unlimited: false,
  };
}

/**
 * A finite token amount as the summaries show it: "1,234.5 USDC" when the
 * token is tracked on `opts.chainCaip2`, otherwise the base units with the
 * untracked note; masked under Hide amounts. `tracked` says which. Exported
 * for additional summarisers and annotators (wc-extensions.ts), so that
 * their amounts read like the built-in ones.
 */
export function formatSummaryAmount(raw: bigint, token: string, opts: TokenViewOptions): { text: string; tracked: boolean } {
  // An amount is never "Unlimited" here: no uint256 equals -1.
  return { text: amountView(raw, token, -1n, opts).text, tracked: trackedToken(token, opts) !== null };
}

// ---------------------------------------------------------------------------
// Schema matching
// ---------------------------------------------------------------------------

type FieldSig = readonly (readonly [type: string, name: string])[];

function structIs(types: TypedDataTypes, name: string, sig: FieldSig): boolean {
  const fields = (types as Record<string, unknown>)[name];
  if (!Array.isArray(fields) || fields.length !== sig.length) return false;
  return sig.every(([type, fieldName], i) => {
    const f = fields[i] as { type?: unknown; name?: unknown } | undefined;
    return f?.type === type && f?.name === fieldName;
  });
}

const ERC2612_PERMIT: FieldSig = [
  ['address', 'owner'],
  ['address', 'spender'],
  ['uint256', 'value'],
  ['uint256', 'nonce'],
  ['uint256', 'deadline'],
];
const DAI_PERMIT: FieldSig = [
  ['address', 'holder'],
  ['address', 'spender'],
  ['uint256', 'nonce'],
  ['uint256', 'expiry'],
  ['bool', 'allowed'],
];
const PERMIT_DETAILS: FieldSig = [
  ['address', 'token'],
  ['uint160', 'amount'],
  ['uint48', 'expiration'],
  ['uint48', 'nonce'],
];
const PERMIT_SINGLE: FieldSig = [
  ['PermitDetails', 'details'],
  ['address', 'spender'],
  ['uint256', 'sigDeadline'],
];
const PERMIT_BATCH: FieldSig = [
  ['PermitDetails[]', 'details'],
  ['address', 'spender'],
  ['uint256', 'sigDeadline'],
];
const TOKEN_PERMISSIONS: FieldSig = [
  ['address', 'token'],
  ['uint256', 'amount'],
];
const PERMIT_TRANSFER_FROM: FieldSig = [
  ['TokenPermissions', 'permitted'],
  ['address', 'spender'],
  ['uint256', 'nonce'],
  ['uint256', 'deadline'],
];
const PERMIT_BATCH_TRANSFER_FROM: FieldSig = [
  ['TokenPermissions[]', 'permitted'],
  ['address', 'spender'],
  ['uint256', 'nonce'],
  ['uint256', 'deadline'],
];
/** ERC-3009 TransferWithAuthorization and ReceiveWithAuthorization (the same fields). */
const ERC3009_AUTHORIZATION: FieldSig = [
  ['address', 'from'],
  ['address', 'to'],
  ['uint256', 'value'],
  ['uint256', 'validAfter'],
  ['uint256', 'validBefore'],
  ['bytes32', 'nonce'],
];
/** ERC-3009 CancelAuthorization (optional in the standard). */
const ERC3009_CANCEL: FieldSig = [
  ['address', 'authorizer'],
  ['bytes32', 'nonce'],
];

/** The Witness variants: the four transfer fields plus exactly one witness field. */
function witnessStruct(types: TypedDataTypes, name: string, base: FieldSig): { type: string; name: string } | null {
  const fields = (types as Record<string, unknown>)[name];
  if (!Array.isArray(fields) || fields.length !== base.length + 1) return null;
  if (!structIs({ [name]: fields.slice(0, base.length) } as unknown as TypedDataTypes, name, base)) return null;
  const w = fields[base.length] as { type?: unknown; name?: unknown };
  return typeof w?.type === 'string' && typeof w?.name === 'string' ? { type: w.type, name: w.name } : null;
}

function permit2DomainProblem(domain: TypedDataDomain): string | null {
  if (domain.name === 'Permit2' && sameAddress(domain.verifyingContract, PERMIT2_ADDRESS)) return null;
  const vc = domain.verifyingContract ? domain.verifyingContract : 'none';
  return (
    `This message has the shape of a Uniswap Permit2 signature, but its domain is ` +
    `"${domain.name ?? '(no name)'}" at ${vc}, not the canonical Permit2 contract ` +
    `${PERMIT2_ADDRESS}. A genuine Permit2 request always names that contract. ` +
    'Treat this as a likely phishing attempt.'
  );
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

const UNLIMITED_WARNING = (token: string, spender: string): string =>
  `UNLIMITED: this lets ${shortAddr(spender)} take ALL of your ${token} — now and in the ` +
  'future — until the approval is revoked. Only sign this for an app you fully trust.';

function signerRows(
  owner: string,
  opts: SummarizeOptions,
  label: string,
  warnings: string[],
  what = 'A permit',
  noun = label.toLowerCase(),
): SummaryRow {
  if (!sameAddress(owner, opts.signer)) {
    warnings.push(
      `The message names ${owner} as the ${noun}, but the signing account is ` +
        `${opts.signer}. ${what} for someone else's account is unusual — check what this dApp is doing.`,
    );
  }
  return { label, value: owner, mono: true };
}

function summarizeErc2612(td: TypedDataInput, opts: SummarizeOptions): TypedDataSummary {
  const m = td.message;
  const owner = toAddress(m.owner);
  const spender = toAddress(m.spender);
  const value = toBig(m.value);
  const nonce = toBig(m.nonce);
  const deadline = toBig(m.deadline);
  const warnings: string[] = [];
  const rows: SummaryRow[] = [];
  const token = td.domain.verifyingContract ? toAddress(td.domain.verifyingContract) : null;
  if (!token) {
    warnings.push(
      'This permit names no token contract (the domain has no verifyingContract), so it is ' +
        'impossible to tell which token it approves.',
    );
  }
  const tokenLabel = token ? tokenName(token, opts) : 'an unnamed token';
  rows.push({ label: 'Token', value: token ?? 'not stated', mono: true });
  rows.push(signerRows(owner, opts, 'Owner', warnings));
  rows.push({ label: 'Spender', value: spender, mono: true });
  const amount = token ? amountView(value, token, MAX_UINT256, opts) : { text: value === MAX_UINT256 ? 'Unlimited' : value.toString(), unlimited: value === MAX_UINT256 };
  rows.push({ label: 'Amount', value: amount.text, emphasis: amount.unlimited });
  const dl = timeView(deadline, opts.nowSec);
  rows.push({ label: 'Signature usable until', value: dl.text });
  rows.push({ label: 'Nonce', value: nonce.toString() });
  if (amount.unlimited) warnings.push(UNLIMITED_WARNING(tokenLabel, spender));
  if (dl.farFuture) {
    warnings.push(
      dl.never
        ? 'This permit never expires: whoever holds the signature can submit it at any time.'
        : 'This permit can be submitted for more than 30 days: whoever holds the signature can use it until the date above.',
    );
  }
  return {
    kind: 'erc2612-permit',
    title: 'Token approval (EIP-2612 permit)',
    explanation:
      `Signing lets ${shortAddr(spender)} spend ${amount.unlimited ? 'an unlimited amount' : 'up to the amount below'} ` +
      `of ${tokenLabel} from your account. No transaction is needed: anyone holding this signature ` +
      'can submit it, and the approval then stays until it is used up or revoked.',
    rows,
    spenders: [spender],
    spenderRole: 'spender',
    warnings,
  };
}

function summarizeDai(td: TypedDataInput, opts: SummarizeOptions): TypedDataSummary {
  const m = td.message;
  const holder = toAddress(m.holder);
  const spender = toAddress(m.spender);
  const nonce = toBig(m.nonce);
  const expiry = toBig(m.expiry);
  const allowed = toBool(m.allowed);
  const warnings: string[] = [];
  const token = td.domain.verifyingContract ? toAddress(td.domain.verifyingContract) : null;
  const tokenLabel = token ? tokenName(token, opts) : 'an unnamed token';
  const rows: SummaryRow[] = [
    { label: 'Token', value: token ?? 'not stated', mono: true },
    signerRows(holder, opts, 'Holder', warnings),
    { label: 'Spender', value: spender, mono: true },
    allowed
      ? { label: 'Amount', value: 'Unlimited', emphasis: true }
      : { label: 'Amount', value: 'None — this REVOKES the spender’s allowance (sets it to 0)' },
  ];
  // dai.sol: require(expiry == 0 || now <= expiry) — 0 never expires.
  const ex = expiry === 0n ? { text: 'never (expiry 0)', farFuture: true, never: true } : timeView(expiry, opts.nowSec);
  rows.push({ label: 'Signature usable until', value: ex.text });
  rows.push({ label: 'Nonce', value: nonce.toString() });
  if (allowed) warnings.push(UNLIMITED_WARNING(tokenLabel, spender));
  if (allowed && ex.farFuture) {
    warnings.push(
      ex.never
        ? 'This permit never expires: whoever holds the signature can submit it at any time.'
        : 'This permit can be submitted for more than 30 days: whoever holds the signature can use it until the date above.',
    );
  }
  return {
    kind: 'dai-permit',
    title: allowed ? 'Token approval (DAI-style permit)' : 'Approval removal (DAI-style permit)',
    explanation: allowed
      ? `Signing lets ${shortAddr(spender)} spend an unlimited amount of ${tokenLabel} from your account ` +
        '(this permit format has no amount: it is all or nothing). No transaction is needed: anyone ' +
        'holding this signature can submit it.'
      : `Signing sets ${shortAddr(spender)}’s allowance for ${tokenLabel} to zero.`,
    rows,
    spenders: [spender],
    spenderRole: 'spender',
    warnings,
  };
}

interface Permit2Grant {
  token: string;
  amount: bigint;
  expiration: bigint;
  nonce: bigint;
}

function readDetails(v: unknown): Permit2Grant {
  const d = v as Record<string, unknown>;
  if (typeof d !== 'object' || d === null) throw new Error('details');
  const amount = toBig(d.amount);
  const expiration = toBig(d.expiration);
  const nonce = toBig(d.nonce);
  if (amount > MAX_UINT160 || expiration > MAX_UINT48 || nonce > MAX_UINT48) throw new Error('range');
  return { token: toAddress(d.token), amount, expiration, nonce };
}

function summarizePermit2Allowance(
  td: TypedDataInput,
  batch: boolean,
  opts: SummarizeOptions,
): TypedDataSummary {
  const m = td.message;
  const spender = toAddress(m.spender);
  const sigDeadline = toBig(m.sigDeadline);
  const grants: Permit2Grant[] = batch
    ? (Array.isArray(m.details) ? m.details : (() => { throw new Error('details'); })()).map(readDetails)
    : [readDetails(m.details)];
  const warnings: string[] = [];
  const domainProblem = permit2DomainProblem(td.domain);
  if (domainProblem) warnings.push(domainProblem);
  const rows: SummaryRow[] = [{ label: 'Spender', value: spender, mono: true }];
  let anyUnlimited = false;
  let anyLongAllowance = false;
  grants.forEach((g, i) => {
    const n = grants.length > 1 ? ` ${i + 1}` : '';
    const amount = amountView(g.amount, g.token, MAX_UINT160, opts);
    rows.push({ label: `Token${n}`, value: g.token, mono: true });
    rows.push({ label: `Amount${n}`, value: amount.text, emphasis: amount.unlimited });
    // Allowance.sol: expiration 0 is stored as the current block's timestamp.
    let exText: string;
    if (g.expiration === 0n) {
      exText = 'only in the block where it is used (expiration 0)';
    } else {
      const ex = timeView(g.expiration, opts.nowSec);
      exText = ex.text;
      if (ex.farFuture) anyLongAllowance = true;
    }
    rows.push({ label: `Allowance expires${n}`, value: exText });
    rows.push({ label: `Nonce${n}`, value: g.nonce.toString() });
    if (amount.unlimited) {
      anyUnlimited = true;
      warnings.push(UNLIMITED_WARNING(tokenName(g.token, opts), spender));
    }
  });
  const sd = timeView(sigDeadline, opts.nowSec);
  rows.push({ label: 'Signature usable until', value: sd.text });
  if (anyLongAllowance) {
    warnings.push(
      'The allowance lasts more than 30 days (or never ends): the spender can keep moving these ' +
        'tokens until then unless you revoke it.',
    );
  }
  if (sd.farFuture) {
    warnings.push(
      sd.never
        ? 'The signature itself never expires: whoever holds it can submit it at any time.'
        : 'The signature can be submitted for more than 30 days.',
    );
  }
  return {
    kind: 'permit2-allowance',
    title: batch ? 'Token approvals (Permit2 PermitBatch)' : 'Token approval (Permit2 PermitSingle)',
    explanation:
      `Signing lets ${shortAddr(spender)} move ${anyUnlimited ? 'unlimited amounts of ' : ''}the tokens listed below ` +
      `out of your account through Permit2 (${shortAddr(PERMIT2_ADDRESS)}), until each allowance expires. ` +
      'No transaction is needed: anyone holding this signature can submit it.',
    rows,
    spenders: [spender],
    spenderRole: 'spender',
    warnings,
  };
}

function summarizePermit2Transfer(
  td: TypedDataInput,
  batch: boolean,
  witness: { type: string; name: string } | null,
  opts: SummarizeOptions,
): TypedDataSummary {
  const m = td.message;
  const spender = toAddress(m.spender);
  const nonce = toBig(m.nonce);
  const deadline = toBig(m.deadline);
  const permittedRaw: unknown[] = batch
    ? Array.isArray(m.permitted)
      ? m.permitted
      : (() => {
          throw new Error('permitted');
        })()
    : [m.permitted];
  const permitted = permittedRaw.map((p) => {
    const o = p as Record<string, unknown>;
    if (typeof o !== 'object' || o === null) throw new Error('permitted');
    return { token: toAddress(o.token), amount: toBig(o.amount) };
  });
  const warnings: string[] = [];
  const domainProblem = permit2DomainProblem(td.domain);
  if (domainProblem) warnings.push(domainProblem);
  const rows: SummaryRow[] = [{ label: 'Spender', value: spender, mono: true }];
  permitted.forEach((p, i) => {
    const n = permitted.length > 1 ? ` ${i + 1}` : '';
    const amount = amountView(p.amount, p.token, MAX_UINT256, opts);
    rows.push({ label: `Token${n}`, value: p.token, mono: true });
    rows.push({ label: `Up to${n}`, value: amount.text, emphasis: amount.unlimited });
    if (amount.unlimited) warnings.push(UNLIMITED_WARNING(tokenName(p.token, opts), spender));
  });
  const dl = timeView(deadline, opts.nowSec);
  rows.push({ label: 'Signature usable until', value: dl.text });
  rows.push({ label: 'Nonce', value: nonce.toString() });
  if (witness) {
    rows.push({ label: 'Attached order', value: `${witness.name} (${witness.type}) — see the full message below` });
  }
  if (dl.farFuture) {
    warnings.push(
      dl.never
        ? 'This signature never expires: whoever holds it can use it at any time.'
        : 'This signature can be used for more than 30 days.',
    );
  }
  return {
    kind: 'permit2-transfer',
    title: batch ? 'One-time token transfers (Permit2)' : 'One-time token transfer (Permit2)',
    explanation:
      `Signing lets ${shortAddr(spender)} transfer, once, up to the amounts below out of your account ` +
      `through Permit2 (${shortAddr(PERMIT2_ADDRESS)}), before the deadline.` +
      (witness ? ' The transfer is tied to the attached order, which the dApp’s contract checks.' : ''),
    rows,
    spenders: [spender],
    spenderRole: 'spender',
    warnings,
  };
}

// ---------------------------------------------------------------------------
// ERC-3009 transfer authorizations
// ---------------------------------------------------------------------------

/** Always shown for a transfer or receive authorization. */
export const ERC3009_MOVES_TOKENS_WARNING =
  'This signature MOVES TOKENS out of your account: it is a payment, not a sign-in and ' +
  'not an approval of terms. Sign it only if you mean to send the amount above ' +
  'to the recipient above.';

/** The token of an ERC-3009 request: the domain's verifyingContract (null, with a warning, when absent). */
function erc3009Token(td: TypedDataInput, warnings: string[], what: string): string | null {
  const token = td.domain.verifyingContract ? toAddress(td.domain.verifyingContract) : null;
  if (!token) {
    warnings.push(
      `This ${what} names no token contract (the domain has no verifyingContract), so it is ` +
        'impossible to tell which token it is for.',
    );
  }
  return token;
}

function summarizeErc3009Transfer(td: TypedDataInput, receive: boolean, opts: SummarizeOptions): TypedDataSummary {
  const m = td.message;
  const from = toAddress(m.from);
  const to = toAddress(m.to);
  const value = toBig(m.value);
  const validAfter = toBig(m.validAfter);
  const validBefore = toBig(m.validBefore);
  const nonce = toBytes32(m.nonce);
  const warnings: string[] = [ERC3009_MOVES_TOKENS_WARNING];
  const token = erc3009Token(td, warnings, 'authorization');
  const tokenLabel = token ? tokenName(token, opts) : 'an unnamed token';
  const rows: SummaryRow[] = [{ label: 'Token', value: token ?? 'not stated', mono: true }];
  rows.push(signerRows(from, opts, 'From', warnings, 'A transfer authorization', 'account the tokens leave'));
  rows.push({ label: 'To (recipient)', value: to, mono: true });
  // ERC-3009 moves exactly `value`: there is no "Unlimited" (-1n never matches).
  const amount = token
    ? amountView(value, token, -1n, opts).text
    : `${maskAmount(value.toString(), opts.hidden)} base units (raw — no token contract is named)`;
  rows.push({ label: 'Amount', value: amount });
  // The reference contract and FiatToken: require(now > validAfter) and
  // require(now < validBefore), both strict.
  const now = BigInt(opts.nowSec);
  const start = validAfter === 0n ? null : timeView(validAfter, opts.nowSec);
  rows.push({ label: 'Usable after', value: start ? start.text : 'any time (validAfter 0)' });
  const end = timeView(validBefore, opts.nowSec);
  rows.push({ label: 'Usable before', value: end.text });
  rows.push({ label: 'Nonce', value: nonce, mono: true });

  const who = receive ? 'the recipient' : 'whoever holds the signature';
  const emptyWindow = validBefore - validAfter < 2n;
  if (validBefore <= now) {
    warnings.push(
      `The end of this window (${formatUtc(validBefore)}) has already passed: the token contract ` +
        'will refuse this signature. A request for an authorization that has already expired ' +
        'is unusual — check what this dApp is doing.',
    );
  } else if (emptyWindow) {
    warnings.push('The window ends before it starts, so this signature can never be used.');
  } else if (start?.never) {
    warnings.push('The start of this window is beyond any real date, so in practice this signature can never be used.');
  } else {
    if (end.farFuture) {
      warnings.push(
        end.never
          ? `This authorization never expires in practice: ${who} can submit it at any time.`
          : `This authorization can be submitted for more than 30 days: ${who} can use it ` +
              'until the date above.',
      );
    }
    // Usable only once the current time is strictly after validAfter.
    if (start && validAfter >= now) {
      warnings.push(
        `This authorization cannot be used until after ${start.text}; from then until the ` +
          `end of the window, ${who} can submit it.`,
      );
    }
  }

  const explanation = receive
    ? `Signing lets the recipient, ${shortAddr(to)}, move exactly the amount of ${tokenLabel} ` +
      `shown below from ${shortAddr(from)} to itself, once, at any time inside the window ` +
      'below, with no further confirmation from you. Only the recipient can submit it: ' +
      'ERC-3009 receiveWithAuthorization requires the caller to be the payee. The transfer ' +
      'cannot be undone.'
    : `Signing lets whoever holds this signature move exactly the amount of ${tokenLabel} ` +
      `shown below from ${shortAddr(from)} to ${shortAddr(to)}, once, at any time inside ` +
      'the window below, with no further confirmation from you. Anyone can submit it to ' +
      'the token contract (ERC-3009 transferWithAuthorization), and the transfer cannot ' +
      'be undone.';
  return {
    kind: receive ? 'erc3009-receive' : 'erc3009-transfer',
    title: receive
      ? 'Token transfer authorization, submitted by the recipient (ERC-3009)'
      : 'Token transfer authorization (ERC-3009)',
    explanation,
    rows,
    spenders: [to],
    spenderRole: 'recipient',
    warnings,
  };
}

function summarizeErc3009Cancel(td: TypedDataInput, opts: SummarizeOptions): TypedDataSummary {
  const m = td.message;
  const authorizer = toAddress(m.authorizer);
  const nonce = toBytes32(m.nonce);
  const warnings: string[] = [];
  const token = erc3009Token(td, warnings, 'cancellation');
  const tokenLabel = token ? tokenName(token, opts) : 'an unnamed token';
  const rows: SummaryRow[] = [
    { label: 'Token', value: token ?? 'not stated', mono: true },
    signerRows(authorizer, opts, 'Authorizer', warnings, 'A cancellation'),
    { label: 'Nonce', value: nonce, mono: true },
  ];
  return {
    kind: 'erc3009-cancel',
    title: 'Cancel a transfer authorization (ERC-3009)',
    explanation:
      `Signing cancels the ERC-3009 transfer authorization with the nonce below, given by ` +
      `${shortAddr(authorizer)} for ${tokenLabel}, if it has not been used yet: once anyone ` +
      'submits this cancellation, that authorization can no longer move tokens. This ' +
      'signature moves no tokens itself.',
    rows,
    spenders: [],
    spenderRole: 'spender',
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Generic fallback
// ---------------------------------------------------------------------------

function sanitizeText(s: string): string {
  const cleaned = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ');
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned;
}

function baseValue(type: string, v: unknown): SummaryRow['value'] {
  if (type === 'address') {
    try {
      return toAddress(v);
    } catch {
      return String(v);
    }
  }
  if (/^u?int[0-9]*$/.test(type)) {
    try {
      return toBig(v).toString();
    } catch {
      return String(v);
    }
  }
  if (type === 'bool') return String(v);
  if (type === 'string') return typeof v === 'string' ? sanitizeText(v) : String(v);
  if (/^bytes[0-9]*$/.test(type)) {
    const s = typeof v === 'string' ? v : String(v);
    return s.length > 66 ? `${s.slice(0, 66)}… (${Math.max(0, (s.length - 2) >> 1)} bytes)` : s;
  }
  return typeof v === 'string' ? sanitizeText(v) : sanitizeText(JSON.stringify(v) ?? String(v));
}

function flatten(
  types: TypedDataTypes,
  type: string,
  value: unknown,
  label: string,
  depth: number,
  out: SummaryRow[],
): void {
  if (out.length >= MAX_GENERIC_ROWS) return;
  const array = /^(.*)\[[0-9]*\]$/.exec(type);
  if (array) {
    const items = Array.isArray(value) ? value : [];
    if (items.length === 0) out.push({ label, value: '(empty list)' });
    items.forEach((item, i) => flatten(types, array[1]!, item, `${label}[${i}]`, depth + 1, out));
    return;
  }
  const struct = (types as Record<string, unknown>)[type];
  if (Array.isArray(struct) && depth < 5) {
    const obj = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    for (const f of struct as { name: string; type: string }[]) {
      flatten(types, f.type, obj[f.name], label ? `${label}.${f.name}` : f.name, depth + 1, out);
    }
    return;
  }
  out.push({ label, value: baseValue(type, value), mono: type === 'address' || type.startsWith('bytes') });
}

function summarizeGeneric(td: TypedDataInput): TypedDataSummary {
  const rows: SummaryRow[] = [
    { label: 'Message type', value: td.primaryType },
    { label: 'Domain', value: td.domain.name ?? '(no name)' },
    {
      label: 'Verifying contract',
      value: td.domain.verifyingContract ? baseValue('address', td.domain.verifyingContract) : 'none',
      mono: !!td.domain.verifyingContract,
    },
  ];
  const fields: SummaryRow[] = [];
  try {
    flatten(td.types, td.primaryType, td.message, '', 0, fields);
  } catch {
    // The raw message below is always shown.
  }
  rows.push(...fields);
  if (fields.length >= MAX_GENERIC_ROWS) {
    rows.push({ label: '…', value: 'More fields — see the full message below.' });
  }
  return {
    kind: 'generic',
    title: `Typed data: ${td.primaryType}`,
    explanation:
      'There is no specific summary for this kind of message. Read every field: typed-data ' +
      'signatures can authorize actions later (token permits, orders, logins).',
    rows,
    spenders: [],
    spenderRole: 'spender',
    warnings: [],
  };
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

type BuiltInSummarizer = (td: TypedDataInput, opts: SummarizeOptions) => TypedDataSummary;

/**
 * The built-in summary for the request's schema, or null when the schema is
 * not one of the built-in exact matches. Only the type definitions are
 * looked at here; the values are read by the summariser returned.
 */
function builtInSummarizer(td: TypedDataInput): BuiltInSummarizer | null {
  const { types, primaryType } = td;
  if (primaryType === 'TransferWithAuthorization' && structIs(types, primaryType, ERC3009_AUTHORIZATION)) {
    return (t, o) => summarizeErc3009Transfer(t, false, o);
  }
  if (primaryType === 'ReceiveWithAuthorization' && structIs(types, primaryType, ERC3009_AUTHORIZATION)) {
    return (t, o) => summarizeErc3009Transfer(t, true, o);
  }
  if (primaryType === 'CancelAuthorization' && structIs(types, primaryType, ERC3009_CANCEL)) {
    return summarizeErc3009Cancel;
  }
  if (primaryType === 'Permit' && structIs(types, 'Permit', ERC2612_PERMIT)) return summarizeErc2612;
  if (primaryType === 'Permit' && structIs(types, 'Permit', DAI_PERMIT)) return summarizeDai;
  if (structIs(types, 'PermitDetails', PERMIT_DETAILS)) {
    if (primaryType === 'PermitSingle' && structIs(types, 'PermitSingle', PERMIT_SINGLE)) {
      return (t, o) => summarizePermit2Allowance(t, false, o);
    }
    if (primaryType === 'PermitBatch' && structIs(types, 'PermitBatch', PERMIT_BATCH)) {
      return (t, o) => summarizePermit2Allowance(t, true, o);
    }
  }
  if (structIs(types, 'TokenPermissions', TOKEN_PERMISSIONS)) {
    if (primaryType === 'PermitTransferFrom' && structIs(types, primaryType, PERMIT_TRANSFER_FROM)) {
      return (t, o) => summarizePermit2Transfer(t, false, null, o);
    }
    if (primaryType === 'PermitBatchTransferFrom' && structIs(types, primaryType, PERMIT_BATCH_TRANSFER_FROM)) {
      return (t, o) => summarizePermit2Transfer(t, true, null, o);
    }
    if (primaryType === 'PermitWitnessTransferFrom') {
      const w = witnessStruct(types, primaryType, PERMIT_TRANSFER_FROM);
      if (w) return (t, o) => summarizePermit2Transfer(t, false, w, o);
    }
    if (primaryType === 'PermitBatchWitnessTransferFrom') {
      const w = witnessStruct(types, primaryType, PERMIT_BATCH_TRANSFER_FROM);
      if (w) return (t, o) => summarizePermit2Transfer(t, true, w, o);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Additional summarisers
// ---------------------------------------------------------------------------

/**
 * What an additional summariser returns. The kind is always "additional"
 * and is set here, not by the summariser.
 */
export interface AdditionalSummary {
  title: string;
  explanation: string;
  rows: SummaryRow[];
  spenders: string[];
  spenderRole: SpenderRole;
  warnings: string[];
}

/**
 * An additional summariser: a function that recognises a kind of typed-data
 * request the built-in summaries do not, and returns a summary for it, or
 * null when the request is not one it knows.
 *
 * It is given a copy of the request and a copy of the same options the
 * built-in summaries get, and nothing else. What it returns only changes the
 * summary card. It cannot change what is signed (the request was parsed and
 * hashed by walletconnect.ts parseTypedDataV4 before the sheet opened, and
 * the summary is never read when signing), it cannot hide the raw message
 * (the sheet always shows it below the card), and it is never asked about a
 * request a built-in summary recognises, so it cannot take that summary's
 * place or remove its warnings.
 */
export type AdditionalSummarizer = (td: TypedDataInput, opts: SummarizeOptions) => AdditionalSummary | null;

const additionalSummarizers: AdditionalSummarizer[] = [];

/**
 * Adds an additional summariser. Returns a function that removes it again.
 * Summarisers are asked in the order they were added.
 */
export function registerTypedDataSummarizer(summarizer: AdditionalSummarizer): () => void {
  additionalSummarizers.push(summarizer);
  return () => {
    const at = additionalSummarizers.indexOf(summarizer);
    if (at >= 0) additionalSummarizers.splice(at, 1);
  };
}

/** Limits on what an additional summary may hold; a summary beyond any of them is not used. */
export const ADDITIONAL_SUMMARY_LIMITS = {
  title: 120,
  explanation: 1200,
  rows: 30,
  label: 80,
  value: 400,
  spenders: 8,
  warnings: 12,
  warning: 600,
} as const;

/** Control characters and the characters that change text direction or are invisible. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

function cleanText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !UNSAFE_TEXT.test(value);
}

/**
 * A fresh, checked copy of an additional summary, or null when it breaks a
 * rule: every text present, short enough and free of control and
 * direction-changing characters; every spender a full 20-byte hex address;
 * the role one of the two known ones.
 */
function checkedAdditional(value: unknown): TypedDataSummary | null {
  if (typeof value !== 'object' || value === null) return null;
  const s = value as Partial<Record<keyof AdditionalSummary, unknown>>;
  const L = ADDITIONAL_SUMMARY_LIMITS;
  if (!cleanText(s.title, L.title) || !cleanText(s.explanation, L.explanation)) return null;
  if (!Array.isArray(s.rows) || s.rows.length > L.rows) return null;
  if (!Array.isArray(s.spenders) || s.spenders.length > L.spenders) return null;
  if (!Array.isArray(s.warnings) || s.warnings.length > L.warnings) return null;
  if (s.spenderRole !== 'spender' && s.spenderRole !== 'recipient') return null;
  const rows: SummaryRow[] = [];
  for (const row of s.rows as unknown[]) {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    if (!cleanText(r.label, L.label) || !cleanText(r.value, L.value)) return null;
    if (r.mono !== undefined && typeof r.mono !== 'boolean') return null;
    if (r.emphasis !== undefined && typeof r.emphasis !== 'boolean') return null;
    const copy: SummaryRow = { label: r.label, value: r.value };
    if (r.mono) copy.mono = true;
    if (r.emphasis) copy.emphasis = true;
    rows.push(copy);
  }
  const spenders: string[] = [];
  for (const spender of s.spenders as unknown[]) {
    if (typeof spender !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(spender)) return null;
    spenders.push(spender);
  }
  const warnings: string[] = [];
  for (const warning of s.warnings as unknown[]) {
    if (!cleanText(warning, L.warning)) return null;
    warnings.push(warning);
  }
  return {
    kind: 'additional',
    title: s.title,
    explanation: s.explanation,
    rows,
    spenders,
    spenderRole: s.spenderRole,
    warnings,
  };
}

/** A deep copy of plain data (objects, arrays, strings, numbers, bigints, booleans, null). */
function copyPlain<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => copyPlain(item)) as T;
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = copyPlain(item);
    return out as T;
  }
  return value;
}

/**
 * Asks every additional summariser about a request no built-in summary
 * recognises. Exactly one usable answer is used. None, or more than one
 * (two summarisers claiming the same request), gives null, and the generic
 * list is shown. A summariser that throws counts as answering null.
 */
function askAdditional(td: TypedDataInput, opts: SummarizeOptions): TypedDataSummary | null {
  let found: TypedDataSummary | null = null;
  for (const summarizer of [...additionalSummarizers]) {
    let answer: TypedDataSummary | null = null;
    try {
      answer = checkedAdditional(summarizer(copyPlain(td), copyPlain(opts)));
    } catch {
      answer = null;
    }
    if (answer === null) continue;
    if (found !== null) return null;
    found = answer;
  }
  return found;
}

/**
 * The summary for one typed-data request. Never throws: a recognised
 * schema whose values cannot be read falls back to the generic list.
 *
 * Order: the built-in exact matches first. A request whose schema a
 * built-in summary recognises gets that summary, or the generic list when
 * its values cannot be read, and is never shown to an additional summariser.
 * Only then are the additional summarisers asked, and when none answers,
 * the generic list is shown. With no additional summariser registered the
 * result is exactly what it was before they existed.
 */
export function summarizeTypedData(td: TypedDataInput, opts: SummarizeOptions): TypedDataSummary {
  let builtIn: BuiltInSummarizer | null = null;
  try {
    builtIn = builtInSummarizer(td);
  } catch {
    // A type definition that cannot even be inspected: the generic list.
    return summarizeGeneric(td);
  }
  if (builtIn !== null) {
    try {
      return builtIn(td, opts);
    } catch {
      // Unreadable values in a known schema: fall through to the generic list.
    }
    return summarizeGeneric(td);
  }
  if (additionalSummarizers.length > 0) {
    const additional = askAdditional(td, opts);
    if (additional !== null) return additional;
  }
  return summarizeGeneric(td);
}

/**
 * Warnings from on-chain facts about the spenders (classifyRecipient,
 * fetched by the sheet). A failed lookup (null) raises nothing — unknown is
 * never shown as a warning.
 *
 * For the recipient of an ERC-3009 transfer authorization (role
 * "recipient") the drain-pattern wording does not apply: an ordinary
 * account is a normal payee, and the recipient receives a fixed amount
 * rather than a right to move tokens. Its code class is stated plainly
 * instead, as the Send screen states a recipient's class.
 */
export function spenderRiskWarnings(
  spenders: readonly string[],
  classes: Readonly<Record<string, RecipientClass | null | undefined>>,
  role: SpenderRole = 'spender',
): string[] {
  const out: string[] = [];
  for (const spender of spenders) {
    const c = classes[spender.toLowerCase()];
    if (!c) continue;
    if (role === 'recipient') {
      if (c.kind === 'eoa') {
        out.push(`The recipient ${spender} is a regular account with no contract code on this network.`);
      } else if (c.kind === 'contract') {
        out.push(`The recipient ${spender} is a contract on this network.`);
      } else {
        out.push(
          `The recipient ${spender} is a regular account that runs delegated contract code ` +
            `(EIP-7702, delegate ${c.delegate}).`,
        );
      }
      continue;
    }
    if (c.kind === 'eoa') {
      out.push(
        `The spender ${spender} is an ordinary account with no contract code. Approvals are ` +
          'normally given to contracts (routers, Permit2); a signature that lets a personal ' +
          'account move your tokens is a common way wallets are drained.',
      );
    } else if (c.kind === 'delegated-eoa') {
      out.push(
        `The spender ${spender} is an account with delegated code (EIP-7702, delegate ` +
          `${c.delegate}): whoever holds its key can move the approved tokens directly.`,
      );
    }
  }
  return out;
}

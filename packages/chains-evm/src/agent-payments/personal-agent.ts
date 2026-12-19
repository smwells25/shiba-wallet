import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { checksumAddress } from '../bridge/util.js';
import { typedDataDigest, type TypedDataDomain, type TypedDataTypes } from '../eip712.js';
import { toBytes, toHex, toWord } from '../encoding.js';
import { encodeErc20Transfer } from '../erc20.js';
import { TRANSFER_TOPIC, addressTopic } from '../erc20-logs.js';
import { verifyErc6492Signature } from '../erc6492.js';
import type { Call } from '../smart-account.js';
import type {
  AgentHandBack,
  AgentPaymentEvidence,
  AgentPaymentProtocol,
  AgentPaymentReceipt,
  AgentPaymentVerification,
  AgentTypedData,
  AgentWalletRequest,
  MerchantAnswer,
  MerchantVerifyContext,
  PaymentMatchContext,
  PurchaseTerms,
  SigningRequestContext,
  WalletRequestContext,
} from './types.js';
import {
  AgentPaymentRefusal,
  address,
  base64Decode,
  base64Encode,
  decimalUint,
  domainChainId,
  eip155Chain,
  erc20AssetId,
  exactMembers,
  headerValue,
  hexBytes,
  isPlainObject,
  parseEip155Chain,
  plainText,
  positiveSafeInteger,
  printableAscii,
  readAddress,
  readSafeUint,
  readUint,
  refuse,
  sameAddress,
  termsTokenAddress,
  typedDataHasShape,
} from './util.js';

/**
 * The Personal Agent Protocol ("Poppy") as an agent-payment module, for the
 * phase 31 demonstration (docs/PERSONAL_AGENT_DEMO.md, section 5).
 *
 * What comes from the protocol (as quoted in docs/PERSONAL_AGENT_PROTOCOL.md
 * section 3, from version 1.0 of the specification and version 3 of its
 * Operations extension; sections 3 and 6 of the extension's own text,
 * content/versions/1.0/extensions/operations.mdx, and the kit's
 * operation.schema.json were read at commit b34f347f on 2026-12-19 for
 * the three points marked "read" below):
 *  - a Company that wants approval refuses the request with HTTP 403 whose
 *    `error` is `approval_required` and returns the operation (Operations 4);
 *  - an operation has `operation_id`, `revision`, an optional `summary`,
 *    `terms` "as a JSON object" whose keys the Company defines, and
 *    `expires_at`, "The last time an approval of this revision is accepted"
 *    (Operations 3);
 *  - at an API the approval travels in a `Poppy-Approval` header, an
 *    RFC 9651 Dictionary, on a repeat of the same request, and names
 *    `operation_id`, `revision` and `approver` (Operations 6); "Companies
 *    MUST ignore members of `Poppy-Approval` they don't recognize"
 *    (Operations 6).
 *
 * THIS PROJECT'S OWN EXTENSION, not part of the protocol (which has no
 * signed approval and no payment step; a signed user approval is on its
 * roadmap only, Operations 8.1):
 *  - the keys of `terms` (company, shop, item, quantity, payment,
 *    approval_signature) and the shape of `payment`;
 *  - the EIP-712 approval message below, signed by the user's account;
 *  - the canonical JSON form of `terms` and its hash, `termsDigest`;
 *  - three `Poppy-Approval` members that carry the signature, prefixed
 *    "shibawallet." (the phase 30 prototype's carrier (ii),
 *    scripts/prototypes/personal-agent/approval.mjs, signatureMembers);
 *  - the payment as one ERC-20 transfer sent by the user's account, and the
 *    hand-back of its transaction hash as a JSON member `transaction`.
 *
 * Read in the protocol's own text (Operations 3 and 6):
 *  - the header is a Dictionary "with `operation_id`, `revision`,
 *    `approver`, `input_type`, and `reference` as Strings, and
 *    `approved_at` as an Integer" (Operations 6). So `approver` is the
 *    String "user", not a Token, and is written and required as one here;
 *  - `expires_at` is an RFC 3339 time (Operations 3). The protocol's own
 *    example carries an offset ("2026-10-08T12:20:00-07:00") and the kit's
 *    schema allows a fraction of a second, so both are read here;
 *  - "The Personal Agent MUST include `approver`" and "SHOULD include
 *    `approved_at` and `input_type` with `user`" (Operations 6). This
 *    module writes `approved_at` when the caller gives a time and never
 *    writes `input_type` or `reference`: the agent cannot know how the
 *    user answered inside the wallet, and it keeps no ledger. A Company
 *    "MUST NOT reject or decline an approval because an optional member is
 *    missing".
 */

export const PERSONAL_AGENT_PROTOCOL_ID = 'personal-agent-protocol';
export const PERSONAL_AGENT_PROTOCOL_LABEL =
  'Personal Agent Protocol with a signed approval (Shiba Wallet extension, demonstration)';

/** The default and only chain of the demonstration: Ethereum Sepolia (docs/PERSONAL_AGENT_DEMO.md section 2). */
export const PERSONAL_AGENT_DEFAULT_CHAIN_ID = 11155111n;

/** HTTP status and error of the protocol's refusal that carries an operation (Operations 4). */
export const PERSONAL_AGENT_APPROVAL_REQUIRED_STATUS = 403;
export const PERSONAL_AGENT_APPROVAL_REQUIRED_ERROR = 'approval_required';

/** The approval header (Operations 6). */
export const POPPY_APPROVAL_HEADER = 'Poppy-Approval';

/** Prefix of this project's extension members inside Poppy-Approval (the phase 30 prototype's MEMBER_PREFIX). */
export const PERSONAL_AGENT_MEMBER_PREFIX = 'shibawallet.';

/** The approver this wallet's approval states, written as an RFC 9651 String (Operations 6). */
export const PERSONAL_AGENT_APPROVER = 'user';

/** The one signature kind this module writes and accepts: a smart account's ERC-1271 signature. */
export const PERSONAL_AGENT_SIGNATURE_KIND = 'erc1271';

// ---------------------------------------------------------------------------
// The approval message (docs/PERSONAL_AGENT_DEMO.md section 5.1), exactly
// ---------------------------------------------------------------------------

export const PERSONAL_AGENT_APPROVAL_DOMAIN_NAME = 'Shiba Wallet personal-agent approval';
export const PERSONAL_AGENT_APPROVAL_DOMAIN_VERSION = '0.2';
export const PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE = 'PersonalAgentApproval';

/** The fields of PersonalAgentApproval, in order, as [type, name]. */
export const PERSONAL_AGENT_APPROVAL_FIELDS = [
  ['string', 'company'],
  ['string', 'shop'],
  ['string', 'operationId'],
  ['string', 'revision'],
  ['string', 'item'],
  ['uint256', 'quantity'],
  ['address', 'token'],
  ['uint256', 'amount'],
  ['address', 'payee'],
  ['uint256', 'expiresAt'],
  ['bytes32', 'termsDigest'],
] as const;

export const PERSONAL_AGENT_APPROVAL_TYPES: TypedDataTypes = {
  [PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE]: PERSONAL_AGENT_APPROVAL_FIELDS.map(([type, name]) => ({ name, type })),
};

const APPROVAL_DOMAIN_FIELDS = ['name', 'version', 'chainId'] as const;

/** The approval's EIP-712 domain: a name, a version and the chain id; no verifyingContract (no contract is involved). */
export function personalAgentApprovalDomain(chainId: bigint): TypedDataDomain {
  return {
    name: PERSONAL_AGENT_APPROVAL_DOMAIN_NAME,
    version: PERSONAL_AGENT_APPROVAL_DOMAIN_VERSION,
    chainId,
  };
}

// ---------------------------------------------------------------------------
// Canonical JSON of the terms
// ---------------------------------------------------------------------------

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function canonicalString(text: string): string {
  if (hasLoneSurrogate(text)) refuse('The terms contain a string with an unpaired UTF-16 surrogate.');
  return JSON.stringify(text);
}

/**
 * The canonical JSON form of the terms (this project's definition; the
 * protocol defines none, docs/PERSONAL_AGENT_PROTOCOL.md section 3):
 *  - no whitespace anywhere outside strings;
 *  - an object's members are sorted by their names compared as sequences of
 *    UTF-16 code units (JavaScript's default sort), each name written as a
 *    JSON string;
 *  - strings are written as ECMAScript's JSON.stringify writes them (the
 *    escapes \" \\ \b \f \n \r \t and \u00XX for the other control
 *    characters; everything else as itself, in UTF-8); a string with an
 *    unpaired surrogate is refused;
 *  - numbers must be integers within ±(2^53 − 1) and are written in
 *    decimal with no exponent, fraction or plus sign (negative zero is
 *    written 0); any other number is refused. Amounts in base units are
 *    therefore carried as decimal STRINGS, which have no size limit, and
 *    small counts such as `quantity` as numbers;
 *  - true, false and null as themselves; arrays in their own order;
 *  - anything else (undefined, a function, a bigint) is refused.
 * The digest is keccak256 of the UTF-8 bytes of that text. These rules are
 * meant to coincide with RFC 8785 for the values they accept; that has not
 * been checked against the RFC's test vectors.
 */
export function canonicalTermsJson(value: unknown): string {
  if (value === null) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'string') return canonicalString(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) refuse('The terms may hold only whole numbers within 2^53 - 1; write amounts as decimal strings.');
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalTermsJson(item)).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => {
        if (value[key] === undefined) refuse(`The terms member "${key}" has no value.`);
        return `${canonicalString(key)}:${canonicalTermsJson(value[key])}`;
      })
      .join(',')}}`;
  }
  return refuse(`The terms cannot hold a value of type ${typeof value}.`);
}

/** keccak256 of the UTF-8 bytes of the canonical JSON of the terms. */
export function personalAgentTermsDigest(terms: unknown): Uint8Array {
  return keccak_256(utf8ToBytes(canonicalTermsJson(terms)));
}

// ---------------------------------------------------------------------------
// The merchant's operation
// ---------------------------------------------------------------------------

/** The terms of a purchase, as the shop writes them (this project's keys). */
export interface PersonalAgentTerms {
  company: string;
  shop: string;
  item: string;
  /** A positive whole number. */
  quantity: number;
  payment: {
    /** CAIP-2, for example "eip155:11155111". */
    chain: string;
    token: string;
    /** Base units as a decimal string. */
    amount: string;
    payee: string;
  };
  /** The shop's statement that it accepts only an approval signed by the user's account. */
  approval_signature: 'required';
}

/** The operation of a 403 approval_required answer, as the protocol names its members (Operations 3). */
export interface PersonalAgentOperationWire {
  operation_id: string;
  revision: string;
  summary?: string;
  terms: PersonalAgentTerms;
  /** An RFC 3339 time; an offset and a fraction of a second are allowed. */
  expires_at: string;
}

/** The body of the 403 answer (Operations 4). */
export interface PersonalAgentApprovalRequired {
  error: 'approval_required';
  operation: PersonalAgentOperationWire;
}

/** An operation after strict reading, with its values in engine types. */
export interface PersonalAgentOperation {
  operationId: string;
  revision: string;
  summary: string | null;
  /** The terms exactly as received (their canonical form is what termsDigest binds). */
  terms: PersonalAgentTerms;
  chainId: bigint;
  company: string;
  shop: string;
  item: string;
  quantity: bigint;
  token: string;
  amount: bigint;
  payee: string;
  /** expires_at in Unix seconds. */
  expiresAt: number;
}

/** The pattern of the protocol kit's operation.schema.json for expires_at, with capture groups. */
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/;

/**
 * Reads an RFC 3339 time as Unix seconds. An offset is applied. A fraction
 * of a second is dropped, which never makes the time later than written.
 * Refused: an impossible date such as 30 February, an hour above 23, a
 * minute above 59, a second above 59 (so a leap second is refused, the one
 * departure from RFC 3339 here, in the strict direction) and a time before
 * 1970.
 */
export function parseRfc3339(value: unknown, what: string): number {
  const m = typeof value === 'string' ? RFC3339.exec(value) : null;
  if (!m) refuse(`${what} must be an RFC 3339 time, such as 2026-12-19T12:00:00Z.`);
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const offsetHours = m[8] === undefined ? 0 : Number(m[8]);
  const offsetMinutes = m[9] === undefined ? 0 : Number(m[9]);
  if (hour > 23 || minute > 59 || second > 59 || offsetHours > 23 || offsetMinutes > 59) {
    refuse(`${what} is not a real calendar time.`);
  }
  const written = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (written.getUTCFullYear() !== year || written.getUTCMonth() !== month - 1 || written.getUTCDate() !== day) {
    refuse(`${what} is not a real calendar time.`);
  }
  const offsetSeconds = (m[7] === '-' ? -1 : 1) * (offsetHours * 3600 + offsetMinutes * 60);
  const seconds = written.getTime() / 1000 - offsetSeconds;
  if (seconds < 0) refuse(`${what} is before 1970.`);
  return seconds;
}

/** Writes Unix seconds as "YYYY-MM-DDTHH:MM:SSZ". */
export function formatRfc3339Utc(seconds: number): string {
  if (!Number.isSafeInteger(seconds) || seconds < 0) refuse('A time must be a whole number of seconds.');
  return new Date(seconds * 1000).toISOString().replace(/\.000Z$/, 'Z');
}

function parseTerms(value: unknown, chainId: bigint): PersonalAgentTerms {
  const terms = exactMembers(
    value,
    ['company', 'shop', 'item', 'quantity', 'payment', 'approval_signature'],
    [],
    'The operation terms',
  );
  plainText(terms.company, 'The company name');
  plainText(terms.shop, 'The shop name');
  plainText(terms.item, 'The item');
  positiveSafeInteger(terms.quantity, 'The quantity');
  if (terms.approval_signature !== 'required') refuse('The terms must state approval_signature "required".');
  const payment = exactMembers(terms.payment, ['chain', 'token', 'amount', 'payee'], [], 'The payment terms');
  const chain = parseEip155Chain(payment.chain, 'The payment chain');
  if (chain !== chainId) {
    refuse(`The payment is on ${String(payment.chain)}, but this module serves only ${eip155Chain(chainId)}.`);
  }
  address(payment.token, 'payment token');
  address(payment.payee, 'payment payee');
  if (decimalUint(payment.amount, 'The payment amount') === 0n) refuse('The payment amount must be more than zero.');
  return terms as unknown as PersonalAgentTerms;
}

/**
 * Reads the body of a 403 approval_required answer strictly. Refuses an
 * unknown or missing member, a non-decimal amount, a malformed address, a
 * chain other than `chainId`, and a malformed expiry.
 */
export function parsePersonalAgentApprovalRequired(body: unknown, chainId: bigint = PERSONAL_AGENT_DEFAULT_CHAIN_ID): PersonalAgentOperation {
  const outer = exactMembers(body, ['error', 'operation'], [], 'The approval_required answer');
  if (outer.error !== PERSONAL_AGENT_APPROVAL_REQUIRED_ERROR) {
    refuse(`The answer's error is ${JSON.stringify(outer.error)}, not "${PERSONAL_AGENT_APPROVAL_REQUIRED_ERROR}".`);
  }
  const op = exactMembers(outer.operation, ['operation_id', 'revision', 'terms', 'expires_at'], ['summary'], 'The operation');
  // Both travel back in an sf-string of Poppy-Approval, so they must be printable ASCII.
  const operationId = printableAscii(op.operation_id, 'The operation_id');
  const revision = printableAscii(op.revision, 'The revision');
  const summary = op.summary === undefined ? null : plainText(op.summary, 'The summary', 1000);
  const terms = parseTerms(op.terms, chainId);
  const expiresAt = parseRfc3339(op.expires_at, 'The expires_at');
  return {
    operationId,
    revision,
    summary,
    terms,
    chainId,
    company: terms.company,
    shop: terms.shop,
    item: terms.item,
    quantity: BigInt(terms.quantity),
    token: checksumAddress(terms.payment.token),
    amount: BigInt(terms.payment.amount),
    payee: checksumAddress(terms.payment.payee),
    expiresAt,
  };
}

function operationFromAnswer(answer: MerchantAnswer, chainId: bigint): PersonalAgentOperation {
  if (answer.status !== PERSONAL_AGENT_APPROVAL_REQUIRED_STATUS) {
    refuse(`The merchant answered HTTP ${answer.status}, not ${PERSONAL_AGENT_APPROVAL_REQUIRED_STATUS} with an operation.`);
  }
  return parsePersonalAgentApprovalRequired(answer.body, chainId);
}

/** The approval message for an operation, with uint values as bigints. */
export function personalAgentApprovalMessage(op: PersonalAgentOperation): Record<string, unknown> {
  return {
    company: op.company,
    shop: op.shop,
    operationId: op.operationId,
    revision: op.revision,
    item: op.item,
    quantity: op.quantity,
    token: op.token,
    amount: op.amount,
    payee: op.payee,
    expiresAt: BigInt(op.expiresAt),
    termsDigest: toHex(personalAgentTermsDigest(op.terms)),
  };
}

/** The 32-byte EIP-712 digest of the approval of an operation (what the account signs and ERC-1271 checks). */
export function personalAgentApprovalDigest(op: PersonalAgentOperation): Uint8Array {
  return typedDataDigest(
    personalAgentApprovalDomain(op.chainId),
    PERSONAL_AGENT_APPROVAL_TYPES,
    PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE,
    personalAgentApprovalMessage(op),
  );
}

/** The approval as typed data for eth_signTypedData_v4, uint values as decimal strings. */
export function personalAgentApprovalTypedData(op: PersonalAgentOperation): AgentTypedData {
  const message = personalAgentApprovalMessage(op);
  for (const key of ['quantity', 'amount', 'expiresAt']) message[key] = (message[key] as bigint).toString(10);
  return {
    domain: personalAgentApprovalDomain(op.chainId),
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
      ],
      ...PERSONAL_AGENT_APPROVAL_TYPES,
    },
    primaryType: PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE,
    message,
  };
}

function typedDataJson(typedData: AgentTypedData): string {
  const chainId = typedData.domain.chainId;
  return JSON.stringify({
    types: typedData.types,
    primaryType: typedData.primaryType,
    domain: { ...typedData.domain, chainId: chainId === undefined ? undefined : Number(chainId) },
    message: typedData.message,
  });
}

/** The payment: exactly one call, to the token, with no value, encoding transfer(payee, amount). */
export function personalAgentPaymentCall(op: PersonalAgentOperation): Call {
  return { to: op.token, value: 0n, data: encodeErc20Transfer(op.payee, op.amount) };
}

// ---------------------------------------------------------------------------
// Poppy-Approval: a strict reader and writer for exactly the members used
// ---------------------------------------------------------------------------

/**
 * The item types this reader understands, from RFC 9651 section 3.3: String,
 * Token, Byte Sequence, Integer and Boolean. Not supported, and refused when
 * met anywhere in the header: Decimals, Dates, Display Strings, Inner Lists
 * and Parameters. Other deliberate departures from RFC 9651, all in the
 * strict direction: a member name that appears twice is refused (the RFC
 * keeps the last value); a Byte Sequence must be padded base64 (the RFC
 * asks parsers to tolerate missing padding). This is not a general RFC 9651
 * implementation.
 */
export type SfItem =
  | { type: 'string'; value: string }
  | { type: 'token'; value: string }
  | { type: 'bytes'; value: Uint8Array }
  | { type: 'integer'; value: bigint }
  | { type: 'boolean'; value: boolean };

const SF_KEY = /^[a-z*][a-z0-9_\-.*]*/;
const SF_TOKEN = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*/;

export function serializeSfItem(item: SfItem): string {
  switch (item.type) {
    case 'string':
      if (!/^[\x20-\x7e]*$/.test(item.value)) refuse('An sf-string can hold printable ASCII only.');
      return `"${item.value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
    case 'token': {
      const m = SF_TOKEN.exec(item.value);
      if (!m || m[0] !== item.value) refuse(`${JSON.stringify(item.value)} is not an sf-token.`);
      return item.value;
    }
    case 'bytes':
      return `:${base64Encode(item.value)}:`;
    case 'integer':
      if (item.value > 999_999_999_999_999n || item.value < -999_999_999_999_999n) refuse('An sf-integer has at most 15 digits.');
      return item.value.toString(10);
    case 'boolean':
      return item.value ? '?1' : '?0';
  }
}

/** Serialises an ordered list of members as an RFC 9651 Dictionary ("key=value, key=value"). */
export function serializeSfDictionary(members: readonly (readonly [string, SfItem])[]): string {
  const seen = new Set<string>();
  return members
    .map(([key, item]) => {
      const m = SF_KEY.exec(key);
      if (!m || m[0] !== key) refuse(`${JSON.stringify(key)} is not an RFC 9651 member name.`);
      if (seen.has(key)) refuse(`The member ${key} appears twice.`);
      seen.add(key);
      // A Boolean true is written as the bare key (RFC 9651 section 4.1.2).
      return item.type === 'boolean' && item.value ? key : `${key}=${serializeSfItem(item)}`;
    })
    .join(', ');
}

/** Parses an RFC 9651 Dictionary of the item types above. Throws AgentPaymentRefusal on anything else. */
export function parseSfDictionary(text: string): Map<string, SfItem> {
  if (typeof text !== 'string') refuse('The header is not a string.');
  const s = text.replace(/^ +| +$/g, '');
  const members = new Map<string, SfItem>();
  let i = 0;
  const item = (): SfItem => {
    const c = s[i];
    if (c === '"') {
      i += 1;
      let value = '';
      for (;;) {
        if (i >= s.length) refuse('An sf-string is not terminated.');
        const ch = s[i++]!;
        if (ch === '\\') {
          const next = s[i++];
          if (next !== '"' && next !== '\\') refuse('An sf-string has a bad escape.');
          value += next;
        } else if (ch === '"') {
          return { type: 'string', value };
        } else if (ch < ' ' || ch > '~') {
          refuse('An sf-string holds a character outside printable ASCII.');
        } else {
          value += ch;
        }
      }
    }
    if (c === ':') {
      const end = s.indexOf(':', i + 1);
      if (end < 0) refuse('An sf-binary is not terminated.');
      const value = base64Decode(s.slice(i + 1, end), 'An sf-binary');
      i = end + 1;
      return { type: 'bytes', value };
    }
    if (c === '?') {
      const v = s[i + 1];
      i += 2;
      if (v === '1') return { type: 'boolean', value: true };
      if (v === '0') return { type: 'boolean', value: false };
      refuse('An sf-boolean must be ?0 or ?1.');
    }
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
      const m = /^-?[0-9]{1,15}/.exec(s.slice(i));
      if (!m) refuse('An sf-integer is malformed.');
      i += m[0].length;
      if (s[i] === '.') refuse('Decimals are not supported by this reader.');
      if (s[i] !== undefined && s[i]! >= '0' && s[i]! <= '9') refuse('An sf-integer has more than 15 digits.');
      return { type: 'integer', value: BigInt(m[0]) };
    }
    if (c === '(') refuse('Inner lists are not supported by this reader.');
    const token = SF_TOKEN.exec(s.slice(i));
    if (token) {
      i += token[0].length;
      return { type: 'token', value: token[0] };
    }
    return refuse(`The header has an unreadable value at position ${i}.`);
  };
  while (i < s.length) {
    const key = SF_KEY.exec(s.slice(i));
    if (!key) refuse(`The header has a bad member name at position ${i}.`);
    i += key[0].length;
    let value: SfItem = { type: 'boolean', value: true };
    if (s[i] === '=') {
      i += 1;
      value = item();
    }
    if (s[i] === ';') refuse('Parameters are not supported by this reader.');
    if (members.has(key[0])) refuse(`The member ${key[0]} appears twice.`);
    members.set(key[0], value);
    while (s[i] === ' ' || s[i] === '\t') i += 1;
    if (i >= s.length) break;
    if (s[i] !== ',') refuse(`The header expects a comma at position ${i}.`);
    i += 1;
    while (s[i] === ' ' || s[i] === '\t') i += 1;
    if (i >= s.length) refuse('The header ends with a comma.');
  }
  return members;
}

/** The members of a signed approval, in the order they are written. */
export interface PersonalAgentApprovalMembers {
  operationId: string;
  revision: string;
  /** The approving account as CAIP-10, for example "eip155:11155111:0x…". */
  account: string;
  signature: Uint8Array;
  /**
   * Unix seconds, written as the protocol's optional approved_at when
   * given. Only written: the reader below ignores the member, as it does
   * every member it does not use.
   */
  approvedAt?: number;
}

/**
 * Writes the Poppy-Approval value: the protocol's members operation_id,
 * revision and approver, its optional approved_at when a time is given,
 * and this project's three extension members (shibawallet.sig_kind,
 * shibawallet.sig_account, shibawallet.sig).
 */
export function encodePoppyApproval(members: PersonalAgentApprovalMembers): string {
  const p = PERSONAL_AGENT_MEMBER_PREFIX;
  const approvedAt: [string, SfItem][] = [];
  if (members.approvedAt !== undefined) {
    if (!Number.isSafeInteger(members.approvedAt) || members.approvedAt < 0) refuse('approved_at must be a whole number of seconds.');
    approvedAt.push(['approved_at', { type: 'integer', value: BigInt(members.approvedAt) }]);
  }
  return serializeSfDictionary([
    ['operation_id', { type: 'string', value: members.operationId }],
    ['revision', { type: 'string', value: members.revision }],
    ['approver', { type: 'string', value: PERSONAL_AGENT_APPROVER }],
    ...approvedAt,
    [`${p}sig_kind`, { type: 'string', value: PERSONAL_AGENT_SIGNATURE_KIND }],
    [`${p}sig_account`, { type: 'string', value: members.account }],
    [`${p}sig`, { type: 'bytes', value: members.signature }],
  ]);
}

function member<T extends SfItem['type']>(
  map: Map<string, SfItem>,
  key: string,
  type: T,
): Extract<SfItem, { type: T }> {
  const value = map.get(key);
  if (!value) refuse(`Poppy-Approval has no ${key} member.`);
  if (value.type !== type) refuse(`Poppy-Approval's ${key} member is not of type ${type}.`);
  return value as Extract<SfItem, { type: T }>;
}

/**
 * Reads a Poppy-Approval value strictly for the members this module uses.
 * Other members are ignored, as the protocol requires (Operations 6), but
 * they must still be well formed for the reader above.
 */
export function parsePoppyApproval(text: string): PersonalAgentApprovalMembers {
  const map = parseSfDictionary(text);
  const p = PERSONAL_AGENT_MEMBER_PREFIX;
  const approver = member(map, 'approver', 'string').value;
  if (approver !== PERSONAL_AGENT_APPROVER) refuse(`Poppy-Approval names the approver ${approver}, not ${PERSONAL_AGENT_APPROVER}.`);
  const kind = member(map, `${p}sig_kind`, 'string').value;
  if (kind !== PERSONAL_AGENT_SIGNATURE_KIND) refuse(`Poppy-Approval carries a signature of kind ${kind}, which is not accepted.`);
  return {
    operationId: member(map, 'operation_id', 'string').value,
    revision: member(map, 'revision', 'string').value,
    account: member(map, `${p}sig_account`, 'string').value,
    signature: member(map, `${p}sig`, 'bytes').value,
  };
}

/** Reads "eip155:<chain>:<address>" (CAIP-10) strictly. */
export function parseEip155Account(value: string, chainId: bigint): string {
  const m = /^eip155:([1-9][0-9]{0,30}):(0x[0-9a-fA-F]{40})$/.exec(value);
  if (!m) refuse('The approving account must be a CAIP-10 id of the form eip155:<chain>:<address>.');
  if (BigInt(m[1]!) !== chainId) refuse(`The approving account is on eip155:${m[1]}, not ${eip155Chain(chainId)}.`);
  return address(m[2], 'approving account');
}

// ---------------------------------------------------------------------------
// Merchant side
// ---------------------------------------------------------------------------

function termsOf(op: PersonalAgentOperation, payer: string): PurchaseTerms {
  return {
    protocol: PERSONAL_AGENT_PROTOCOL_ID,
    chain: eip155Chain(op.chainId),
    asset: erc20AssetId(op.chainId, op.token),
    amount: op.amount,
    payee: op.payee,
    payer,
    validAfter: null,
    expiresAt: op.expiresAt,
    merchant: { company: op.company, shop: op.shop },
    item: { description: op.item, quantity: op.quantity },
    reference: { id: op.operationId, revision: op.revision },
  };
}

/**
 * Verifies a signed approval against the merchant's OWN operation: the
 * message is rebuilt from `op`, never from anything the agent sent, and the
 * signature is checked against the account it names through ERC-1271, or
 * ERC-6492 when the account has no code yet (erc6492.ts). Refuses an
 * expired operation (expires_at is "The last time an approval of this
 * revision is accepted", Operations 3, so an approval at that very second
 * is still accepted). Transport failures propagate: they say nothing about
 * the signature.
 */
export async function verifyPersonalAgentApproval(
  op: PersonalAgentOperation,
  headerText: string,
  context: MerchantVerifyContext,
): Promise<AgentPaymentVerification> {
  try {
    if (context.now > op.expiresAt) refuse('The operation has expired; a new revision is needed.');
    const approval = parsePoppyApproval(headerText);
    if (approval.operationId !== op.operationId) refuse('The approval names another operation.');
    if (approval.revision !== op.revision) refuse('The approval is for another revision of the operation.');
    const account = parseEip155Account(approval.account, op.chainId);
    if (context.expectedPayer !== undefined && !sameAddress(account, context.expectedPayer)) {
      refuse('The approving account is not the account this order expects.');
    }
    const digest = personalAgentApprovalDigest(op);
    const check = await verifyErc6492Signature(context.transport, account, digest, approval.signature, {
      blockTag: context.blockTag ?? 'latest',
    });
    if (!check.valid) refuse(`The approval signature does not verify for ${account} (${check.path}: ${check.detail ?? 'invalid'}).`);
    return {
      valid: true,
      what: 'approval',
      payer: account,
      terms: termsOf(op, account),
      detail: `The account approved revision ${op.revision} of operation ${op.operationId} (${check.path}).`,
    };
  } catch (error) {
    if (error instanceof AgentPaymentRefusal) return { valid: false, reason: error.message };
    throw error;
  }
}

/**
 * Verifies a payment from a receipt the caller read: the transaction
 * succeeded and holds an ERC-20 Transfer log emitted by the token, from the
 * payer to the payee, of exactly the amount.
 *
 * What this does NOT bind (docs/PERSONAL_AGENT_DEMO.md section 5.3): the
 * transaction names no order, so the payment is tied to the order only by
 * the account, the token, the amount and the payee. Two orders of the same
 * amount from the same account cannot be told apart here. The merchant
 * itself must also check that the transaction was included after the
 * approval, and must accept each transaction hash once only; neither can
 * be checked from one receipt.
 */
export function verifyPersonalAgentPayment(
  op: PersonalAgentOperation,
  payer: string,
  receipt: AgentPaymentReceipt,
  expectedPayer?: string,
): AgentPaymentVerification {
  try {
    const from = address(payer, 'payer');
    if (expectedPayer !== undefined && !sameAddress(from, expectedPayer)) refuse('The payer is not the account this order expects.');
    hexBytes(receipt.transactionHash, 32, 'The transaction hash');
    if (receipt.status !== 'success') refuse('The payment transaction reverted.');
    const topics = [TRANSFER_TOPIC, addressTopic(from), addressTopic(op.payee)].map((t) => t.toLowerCase());
    const amountWord = toHex(toWord(op.amount));
    const found = receipt.logs.some(
      (log) =>
        typeof log.address === 'string' &&
        sameAddress(log.address, op.token) &&
        log.topics.length === 3 &&
        log.topics.every((t, i) => typeof t === 'string' && t.toLowerCase() === topics[i]) &&
        typeof log.data === 'string' &&
        log.data.toLowerCase() === amountWord,
    );
    if (!found) {
      refuse('The transaction holds no Transfer of exactly the amount, of the token, from the payer to the payee.');
    }
    return {
      valid: true,
      what: 'payment',
      payer: from,
      terms: termsOf(op, from),
      detail: `Transaction ${receipt.transactionHash.toLowerCase()} pays the operation's amount to its payee.`,
    };
  } catch (error) {
    if (error instanceof AgentPaymentRefusal) return { valid: false, reason: error.message };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// The module
// ---------------------------------------------------------------------------

/** Options of the module. Only the demonstration's chain is served; others are refused. */
export interface PersonalAgentProtocolOptions {
  chainId?: bigint;
}

export function createPersonalAgentProtocol(options: PersonalAgentProtocolOptions = {}): AgentPaymentProtocol {
  const chainId = options.chainId ?? PERSONAL_AGENT_DEFAULT_CHAIN_ID;

  return {
    id: PERSONAL_AGENT_PROTOCOL_ID,
    label: PERSONAL_AGENT_PROTOCOL_LABEL,

    /**
     * Terms only for a request whose type definition is the approval's,
     * field for field (names, types, order, nothing more), whose domain is
     * exactly this module's for this chain, and whose values can all be
     * read. The wallet cannot check that termsDigest matches the readable
     * fields (it does not have the terms); the merchant does, by rebuilding
     * the whole message from its own terms.
     */
    readSigningRequest(request: AgentTypedData, context: SigningRequestContext): PurchaseTerms | null {
      if (!typedDataHasShape(request, PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE, PERSONAL_AGENT_APPROVAL_FIELDS, APPROVAL_DOMAIN_FIELDS)) {
        return null;
      }
      const { domain, message } = request;
      if (domain.name !== PERSONAL_AGENT_APPROVAL_DOMAIN_NAME || domain.version !== PERSONAL_AGENT_APPROVAL_DOMAIN_VERSION) return null;
      if (domainChainId(domain) !== chainId) return null;
      const signer = readAddress(context.signer);
      const token = readAddress(message.token);
      const payee = readAddress(message.payee);
      const quantity = readUint(message.quantity);
      const amount = readUint(message.amount);
      const expiresAt = readSafeUint(message.expiresAt);
      const texts = ['company', 'shop', 'item'].map((key) => {
        try {
          return plainText(message[key], key);
        } catch {
          return null;
        }
      });
      const ids = ['operationId', 'revision'].map((key) => {
        try {
          return printableAscii(message[key], key);
        } catch {
          return null;
        }
      });
      const digestOk = typeof message.termsDigest === 'string' && /^0x[0-9a-fA-F]{64}$/.test(message.termsDigest);
      if (!signer || !token || !payee || quantity === null || quantity === 0n || amount === null || amount === 0n) return null;
      if (expiresAt === null || !digestOk || texts.includes(null) || ids.includes(null)) return null;
      const [company, shop, item] = texts as string[];
      const [operationId, revision] = ids as string[];
      return {
        protocol: PERSONAL_AGENT_PROTOCOL_ID,
        chain: eip155Chain(chainId),
        asset: erc20AssetId(chainId, token),
        amount,
        payee,
        payer: signer,
        validAfter: null,
        expiresAt,
        merchant: { company: company!, shop: shop! },
        item: { description: item!, quantity },
        reference: { id: operationId!, revision: revision! },
      };
    },

    /**
     * True only for exactly one call, to the approved token, with zero
     * value, whose data is exactly transfer(payee, amount), sent by the
     * approving account, at or before the expiry.
     */
    matchesPayment(terms: PurchaseTerms, calls: readonly Call[], context: PaymentMatchContext): boolean {
      if (terms.protocol !== PERSONAL_AGENT_PROTOCOL_ID || terms.chain !== eip155Chain(chainId)) return false;
      const token = termsTokenAddress(terms);
      if (!token || calls.length !== 1) return false;
      if (terms.expiresAt !== null && context.now > terms.expiresAt) return false;
      if (!sameAddress(context.sender, terms.payer)) return false;
      const call = calls[0]!;
      if (typeof call.to !== 'string' || !sameAddress(call.to, token) || call.value !== 0n) return false;
      let expected: Uint8Array;
      try {
        expected = encodeErc20Transfer(terms.payee, terms.amount);
      } catch {
        return false;
      }
      return call.data instanceof Uint8Array && toHex(call.data) === toHex(expected);
    },

    /** The approval to sign, then the payment to send, for a 403 approval_required answer. */
    buildWalletRequests(answer: MerchantAnswer, context: WalletRequestContext): AgentWalletRequest[] {
      const op = operationFromAnswer(answer, chainId);
      const payer = address(context.payer, 'payer');
      if (context.now > op.expiresAt) refuse('The operation has already expired.');
      const typedData = personalAgentApprovalTypedData(op);
      const call = personalAgentPaymentCall(op);
      return [
        { purpose: 'approve', method: 'eth_signTypedData_v4', typedData, params: [payer, typedDataJson(typedData)] },
        {
          purpose: 'pay',
          method: 'wallet_sendCalls',
          calls: [call],
          // ERC-5792 version 2.0.0, as app/src/wallet/walletconnect.ts parseSendCalls accepts it:
          // a hex chain id with no leading zero, the sender, atomicRequired, and calls with hex value.
          params: [
            {
              version: '2.0.0',
              chainId: `0x${chainId.toString(16)}`,
              from: payer,
              atomicRequired: true,
              calls: [{ to: call.to, data: toHex(call.data), value: '0x0' }],
            },
          ],
        },
      ];
    },

    /**
     * After the approval: the Poppy-Approval header with the signature;
     * its approved_at is the time the agent had the wallet's answer, which
     * is as close to the user's approval as the agent can know.
     * After the payment: the transaction hash as the JSON member
     * `transaction` (this project's extension; the merchant reads the
     * receipt itself and believes nothing else the agent says about it).
     */
    handBack(answer: MerchantAnswer, request: AgentWalletRequest, walletResult: string, context: WalletRequestContext): AgentHandBack {
      const op = operationFromAnswer(answer, chainId);
      if (request.purpose === 'approve' && request.method === 'eth_signTypedData_v4') {
        if (typeof walletResult !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(walletResult)) {
          refuse('The wallet answered with something that is not a 0x-hex signature.');
        }
        const payer = address(context.payer, 'payer');
        return {
          headers: {
            [POPPY_APPROVAL_HEADER]: encodePoppyApproval({
              operationId: op.operationId,
              revision: op.revision,
              account: `${eip155Chain(chainId)}:${payer}`,
              signature: toBytes(walletResult),
              approvedAt: context.now,
            }),
          },
        };
      }
      if (request.purpose === 'pay' && request.method === 'wallet_sendCalls') {
        return { headers: {}, json: { transaction: hexBytes(walletResult, 32, 'The transaction hash') } };
      }
      return refuse('This request is not one this module built.');
    },

    async verify(offer: MerchantAnswer, evidence: AgentPaymentEvidence, context: MerchantVerifyContext): Promise<AgentPaymentVerification> {
      let op: PersonalAgentOperation;
      try {
        op = operationFromAnswer(offer, chainId);
      } catch (error) {
        if (error instanceof AgentPaymentRefusal) return { valid: false, reason: `The merchant's own operation is unreadable: ${error.message}` };
        throw error;
      }
      if (evidence.kind === 'headers') {
        let header: string | null;
        try {
          header = headerValue(evidence.headers, POPPY_APPROVAL_HEADER);
        } catch (error) {
          if (error instanceof AgentPaymentRefusal) return { valid: false, reason: error.message };
          throw error;
        }
        if (header === null) return { valid: false, reason: 'The request carries no Poppy-Approval header.' };
        return verifyPersonalAgentApproval(op, header, context);
      }
      return verifyPersonalAgentPayment(op, evidence.payer, evidence.receipt, context.expectedPayer);
    },
  };
}

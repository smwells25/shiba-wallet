/**
 * Phase 30 prototype, first slice: shape A of docs/PERSONAL_AGENT_PROTOCOL.md
 * section 7, the wallet as the user's signer for an approval of a Personal
 * Agent Protocol ("Poppy") operation. Throwaway code for an evaluation; it is
 * not part of the app, the engine or `npm test`. See README.md in this folder
 * for the conditions under which it may be run.
 *
 * What it does, end to end, printing a numbered transcript:
 *   0. Checks the run conditions: the third-party client is at the pinned
 *      commit and its folder is unmodified; prints the mode.
 *   1. Builds a mock company in this process: the third-party client's own
 *      test company (MockCompany, with a working OAuth server) wrapped by a
 *      router of ours that answers one endpoint itself,
 *      POST https://api.example.com/v1/purchases, with an operation whose
 *      terms carry payment terms (Ethereum Sepolia, its USDC, an amount in
 *      base units, a payee). The wallet's smart account and a passkey-style
 *      P-256 key are registered with it beforehand, out of band, because the
 *      protocol defines no registration.
 *   2. The third-party client (the personal agent) signs in to the mock
 *      company and receives the operations.
 *   3. The "wallet" (functions in this script, using only the engine's built
 *      packages) shows a review and signs a project-defined EIP-712 approval
 *      (a) as the Kernel v3.3 smart account through ERC-1271, wrapped per
 *      ERC-6492 because the account is not deployed, and (b) with a software
 *      P-256 key as a WebAuthn-style assertion.
 *   4. The agent carries each signature back in two ways: (i) the client's
 *      own approval plus a separate header of ours, (ii) a hand-written
 *      Poppy-Approval header with extra members; (ii) is also sent to the
 *      unmodified third-party /v1/exchanges endpoint.
 *   5. The company verifies: (a) against the live Sepolia chain, read-only;
 *      (b) with the registered public key and no network.
 *   6. Negative controls, each of which must be refused.
 *   7. Threat PA-A2 as a read-only observation: an approval signature cannot
 *      be presented as an ERC-3009 TransferWithAuthorization, and what the
 *      app's typed-data summary shows for such a request.
 *   8. A read-only probe of Sepolia USDC for the `bytes` overload of
 *      transferWithAuthorization.
 *
 * Keys: only the PUBLIC BIP-39 test mnemonic that
 * scripts/testnet/signature-check.mjs uses, and keys generated in memory.
 * Network: in live mode, only the Sepolia JSON-RPC endpoint (NODE_URL,
 * default the public, keyless publicnode endpoint), and only the read-only
 * methods eth_chainId, eth_getCode, eth_call, eth_simulateV1 and
 * eth_getStorageAt. The process's global fetch is replaced by one that
 * throws, so neither the third-party client nor anything else can reach the
 * network except through the guarded RPC transport. Nothing is signed for
 * broadcast and nothing is sent.
 *
 * Run from the repository root after `npm run build`:
 *   node scripts/prototypes/personal-agent/approval.mjs
 *   node scripts/prototypes/personal-agent/approval.mjs --offline
 *   POPPY_AGENT_DIR=/absolute/path/to/poppy-agent node scripts/prototypes/personal-agent/approval.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { ChainRegistry, HdKeyring, evmKeyProvider, toChecksumAddress } from '../../../packages/core/dist/index.js';
import {
  KERNEL_V3_3,
  SimulationUnsupportedError,
  base64UrlEncode,
  checkWebAuthnAssertion,
  createKernelAccountSpec,
  decodeRevertReason,
  domainSeparator,
  ecrecoverMatches,
  encodeFunctionCall,
  httpTransport,
  kernelErc1271Digest,
  predictKernelAddress,
  selector,
  signHashForSmartAccount,
  toBytes,
  toHex,
  typeHash,
  typedDataDigest,
  unwrapErc6492Signature,
  verifyErc6492Signature,
  verifyWithDeploylessValidator,
  webAuthnMessageHash,
  wrapErc6492Signature,
} from '../../../packages/chains-evm/dist/index.js';

// ---------------------------------------------------------------------------
// Run configuration and conditions
// ---------------------------------------------------------------------------

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const MODE = process.argv.includes('--offline') ? 'offline' : 'live';
const NODE_URL = process.env.NODE_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
/** The third-party client, cloned at a pinned commit into the main checkout's git-ignored .local folder. */
const CLIENT_DIR = path.resolve(process.env.POPPY_AGENT_DIR ?? path.join(REPO_ROOT, '.local', 'p30', 'third-party', 'poppy-agent'));
const PINNED_COMMIT = '91b685682f37190755e04694a8317497c130fefa';

const PUBLIC_TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
/** The counterfactual Kernel v3.3 account (index 0) of the public test mnemonic, as signature-check.mjs pins it. */
const EXPECTED_ACCOUNT = '0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42';
const SEPOLIA = 11155111n;
const SEPOLIA_CAIP2 = 'eip155:11155111';
const READ_ONLY_METHODS = new Set(['eth_chainId', 'eth_getCode', 'eth_call', 'eth_simulateV1', 'eth_getStorageAt']);

/** The relying party of the software passkey. ".invalid" is reserved (RFC 2606): no real domain is implied. */
const PASSKEY_RP_ID = 'approval-prototype.invalid';
const PASSKEY_ORIGIN = `https://${PASSKEY_RP_ID}`;

// ---------------------------------------------------------------------------
// Transcript and results
// ---------------------------------------------------------------------------

const results = {
  prototype: 'personal-agent approval (shape A)',
  mode: MODE,
  startedAt: new Date().toISOString(),
  node: MODE === 'live' ? new URL(NODE_URL).host : null,
  client: { dir: null, commit: null },
  steps: [],
  checks: [],
  rpc: [],
  findings: [],
};
let failures = 0;
let currentStep = null;

function out(text = '') {
  console.log(text);
}
function step(number, title) {
  currentStep = { number, title, notes: [] };
  results.steps.push(currentStep);
  out('');
  out(`${number}. ${title}`);
  out('='.repeat(Math.min(100, `${number}. ${title}`.length)));
}
function sub(number, title) {
  out('');
  out(`${number} ${title}`);
}
function note(text, data) {
  out(`   ${text}`);
  currentStep?.notes.push(data === undefined ? text : { text, data });
}
function expect(id, description, ok, observed = '') {
  results.checks.push({ id, step: currentStep?.number, description, ok, observed });
  out(`   ${ok ? 'AS EXPECTED' : 'UNEXPECTED '}  [${id}] ${description}${observed ? ` -- ${observed}` : ''}`);
  if (!ok) failures += 1;
}
function ms(start) {
  return Math.round((performance.now() - start) * 10) / 10;
}
function short(text, max = 120) {
  const s = String(text);
  return s.length > max ? `${s.slice(0, max)}... (${s.length} characters)` : s;
}
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const hexOf = (bytes) => toHex(bytes);

// ---------------------------------------------------------------------------
// Network guard: nothing but read-only JSON-RPC to NODE_URL, and only in live mode
// ---------------------------------------------------------------------------

const platformFetch = globalThis.fetch;
globalThis.fetch = () => {
  throw new Error('The global fetch is disabled in this prototype; every component must be given its own fetch.');
};

async function rpcFetch(url, init) {
  if (MODE === 'offline') throw new Error('offline mode: no network request is allowed');
  if (String(url) !== NODE_URL) throw new Error(`refused: only the configured Sepolia node may be contacted, not ${url}`);
  const body = JSON.parse(String(init?.body ?? '{}'));
  if (!READ_ONLY_METHODS.has(body.method)) throw new Error(`refused: ${body.method} is not one of the read-only methods`);
  return platformFetch(url, init);
}

/** A JSON-RPC transport that records each call (who made it, the method, the time it took). */
function loggedTransport(who) {
  const inner = httpTransport(NODE_URL, rpcFetch);
  const transport = async (method, params) => {
    const start = performance.now();
    try {
      const value = await inner(method, params);
      results.rpc.push({ who, method, ms: ms(start), ok: true });
      transport.calls.push({ method, ms: ms(start), ok: true });
      return value;
    } catch (error) {
      results.rpc.push({ who, method, ms: ms(start), ok: false, error: error.message });
      transport.calls.push({ method, ms: ms(start), ok: false, error: error.message });
      throw error;
    }
  };
  transport.calls = [];
  return transport;
}

/** A raw JSON-RPC exchange that keeps the error object, for the probe of step 8 (revert data matters there). */
async function rawRpc(method, params) {
  const start = performance.now();
  const response = await rpcFetch(NODE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await response.json();
  results.rpc.push({ who: 'probe', method, ms: ms(start), ok: body.error === undefined });
  return body;
}

const offlineNode = async (method) => {
  throw new Error(`offline mode: ${method} was not sent`);
};

// ---------------------------------------------------------------------------
// Canonical form of the terms, and the approval schema (both invented here)
// ---------------------------------------------------------------------------

/**
 * Canonical JSON in the manner of RFC 8785 (JSON Canonicalization Scheme):
 * object members sorted by their names' UTF-16 code units (JavaScript's
 * default sort order), no whitespace, strings and finite numbers serialized
 * as ECMAScript's JSON.stringify does (which RFC 8785 adopts). Refuses what
 * JSON cannot carry. INVENTED for this prototype: the Operations extension
 * defines no canonical form of `terms`. Not checked against the RFC's test
 * vectors; lone surrogates in strings are not refused as RFC 8785 requires.
 */
function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('terms cannot hold a non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  throw new Error(`terms cannot hold a value of type ${typeof value}`);
}

const termsDigest = (terms) => keccak_256(utf8ToBytes(canonicalJson(terms ?? {})));
const summaryDigest = (summary) => keccak_256(utf8ToBytes(summary ?? ''));

/**
 * The approval schema, project-defined (no standard defines one). Its domain
 * has a name and version only: no chainId and no verifyingContract, so no
 * token, Permit2 or other contract computes this domain separator, and its
 * primary type is not one any token defines. It binds the company's domain,
 * the operation id, the revision, the expiry exactly as the company wrote it,
 * and digests of the terms and of the plain-language summary.
 */
const APPROVAL_DOMAIN = { name: 'Shiba Wallet personal agent approval (prototype)', version: '0.1' };
const APPROVAL_PRIMARY_TYPE = 'PersonalAgentApproval';
const APPROVAL_TYPES = {
  [APPROVAL_PRIMARY_TYPE]: [
    { name: 'company', type: 'string' },
    { name: 'operationId', type: 'string' },
    { name: 'revision', type: 'string' },
    { name: 'expiresAt', type: 'string' },
    { name: 'termsDigest', type: 'bytes32' },
    { name: 'summaryDigest', type: 'bytes32' },
  ],
};

function approvalMessage({ company, operationId, revision, expiresAt, terms, summary }) {
  return {
    company,
    operationId,
    revision,
    expiresAt,
    termsDigest: hexOf(termsDigest(terms)),
    summaryDigest: hexOf(summaryDigest(summary)),
  };
}
function approvalDigest(fields) {
  return typedDataDigest(APPROVAL_DOMAIN, APPROVAL_TYPES, APPROVAL_PRIMARY_TYPE, approvalMessage(fields));
}

// ---------------------------------------------------------------------------
// A narrow RFC 9651 Dictionary reader and writer (strings, integers, byte sequences, tokens, booleans)
// ---------------------------------------------------------------------------

function sfString(value) {
  if (!/^[\x20-\x7e]*$/.test(value)) throw new Error('a structured-field string holds printable ASCII only');
  return `"${value.replace(/([\\"])/g, '\\$1')}"`;
}
function sfMembers(pairs) {
  return pairs
    .map(([key, value]) => {
      if (typeof value === 'number') return `${key}=${value}`;
      if (value instanceof Uint8Array) return `${key}=:${b64(value)}:`;
      return `${key}=${sfString(value)}`;
    })
    .join(', ');
}
function parseSfDictionary(text) {
  const members = new Map();
  const s = text;
  let i = 0;
  const spaces = () => {
    while (s[i] === ' ' || s[i] === '\t') i += 1;
  };
  const item = () => {
    if (s[i] === '"') {
      i += 1;
      let value = '';
      for (;;) {
        if (i >= s.length) throw new Error('unterminated string');
        const ch = s[i++];
        if (ch === '\\') {
          const next = s[i++];
          if (next !== '"' && next !== '\\') throw new Error('bad escape in string');
          value += next;
        } else if (ch === '"') return value;
        else if (ch < ' ' || ch > '~') throw new Error('string holds a character outside printable ASCII');
        else value += ch;
      }
    }
    if (s[i] === ':') {
      const end = s.indexOf(':', i + 1);
      if (end < 0) throw new Error('unterminated byte sequence');
      const body = s.slice(i + 1, end);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body)) throw new Error('byte sequence is not base64');
      i = end + 1;
      return new Uint8Array(Buffer.from(body, 'base64'));
    }
    if (s[i] === '?') {
      const v = s[i + 1];
      i += 2;
      if (v === '1') return true;
      if (v === '0') return false;
      throw new Error('bad boolean');
    }
    const integer = /^-?\d{1,15}/.exec(s.slice(i));
    if (integer) {
      i += integer[0].length;
      if (s[i] === '.') throw new Error('decimals are not supported by this reader');
      return Number(integer[0]);
    }
    const token = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*/.exec(s.slice(i));
    if (token) {
      i += token[0].length;
      return { token: token[0] };
    }
    throw new Error(`unreadable value at position ${i}`);
  };
  spaces();
  while (i < s.length) {
    const key = /^[a-z*][a-z0-9_.*-]*/.exec(s.slice(i));
    if (!key) throw new Error(`bad member name at position ${i}`);
    i += key[0].length;
    let value = true;
    if (s[i] === '=') {
      i += 1;
      value = item();
    }
    if (s[i] === ';') throw new Error('parameters are not supported by this reader');
    members.set(key[0], value);
    spaces();
    if (i >= s.length) break;
    if (s[i] !== ',') throw new Error(`expected a comma at position ${i}`);
    i += 1;
    spaces();
    if (i >= s.length) throw new Error('trailing comma');
  }
  return members;
}

// ---------------------------------------------------------------------------
// Step 0: run conditions, then load the third-party client from its pinned folder
// ---------------------------------------------------------------------------

step(0, 'Run conditions');
note(`Mode: ${MODE === 'live' ? 'LIVE (read-only Sepolia JSON-RPC for steps 5, 7 and 8)' : 'OFFLINE (no network at all; chain checks replaced by local stand-ins)'}`);
if (MODE === 'live') note(`Sepolia node: ${new URL(NODE_URL).host} (path not printed)`);
note(`Node.js ${process.version}`);
note(`Third-party client folder: ${CLIENT_DIR}`);
if (!existsSync(path.join(CLIENT_DIR, 'src', 'index.ts'))) {
  out('   REFUSED: the client folder does not hold src/index.ts. Set POPPY_AGENT_DIR to the pinned clone.');
  process.exit(2);
}
const head = execFileSync('git', ['-C', CLIENT_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['-C', CLIENT_DIR, 'status', '--porcelain', '--ignored'], { encoding: 'utf8' });
results.client = { dir: CLIENT_DIR, commit: head, clean: dirty === '' };
note(`git rev-parse HEAD: ${head}`);
note(`git status --porcelain --ignored: ${dirty === '' ? '(empty)' : 'NOT EMPTY'}`);
if (head !== PINNED_COMMIT || dirty !== '') {
  out(`   REFUSED: the client must be at ${PINNED_COMMIT} with nothing modified, added or ignored in its folder.`);
  process.exit(2);
}
note('The client is at the pinned commit and its folder is unmodified; it is imported by absolute path, never installed.');

const client = await import(pathToFileURL(path.join(CLIENT_DIR, 'src', 'index.ts')).href);
const mockModule = await import(pathToFileURL(path.join(CLIENT_DIR, 'test', 'mock-company.ts')).href);
note(`Loaded src/index.ts (${Object.keys(client).length} exports) and test/mock-company.ts with Node's built-in type stripping.`);

// App modules used read-only: the wallet's own token list, the typed-data summary and the typed-data parser.
const { KNOWN_TEST_NETWORK_TOKENS } = await import(pathToFileURL(path.join(REPO_ROOT, 'app', 'src', 'wallet', 'tokens.ts')).href);
const { summarizeTypedData } = await import(pathToFileURL(path.join(REPO_ROOT, 'app', 'src', 'wallet', 'typed-data-summary.ts')).href);
const { parseTypedDataV4 } = await import(pathToFileURL(path.join(REPO_ROOT, 'app', 'src', 'wallet', 'walletconnect.ts')).href);

const SEPOLIA_TOKENS = KNOWN_TEST_NETWORK_TOKENS[SEPOLIA_CAIP2] ?? [];
const USDC = SEPOLIA_TOKENS.find((token) => token.symbol === 'USDC');
if (!USDC) {
  out('   REFUSED: the wallet token list (app/src/wallet/tokens.ts) has no USDC for Ethereum Sepolia.');
  process.exit(2);
}
const USDC_ADDRESS = USDC.assetId.reference;
note(`Token from the wallet's own list (app/src/wallet/tokens.ts, KNOWN_TEST_NETWORK_TOKENS): ${USDC.symbol} ${USDC_ADDRESS}, ${USDC.decimals} decimals`);

let walletNode = offlineNode;
let companyNode = offlineNode;
if (MODE === 'live') {
  walletNode = loggedTransport('wallet');
  companyNode = loggedTransport('company');
  const chainId = BigInt(await walletNode('eth_chainId', []));
  expect('0.node', 'the node is Ethereum Sepolia', chainId === SEPOLIA, `eth_chainId ${chainId}`);
}

// ---------------------------------------------------------------------------
// The wallet (shape A): owner key from the public test mnemonic; a software P-256 key
// ---------------------------------------------------------------------------

const registry = new ChainRegistry();
registry.register(evmKeyProvider);
const owner = HdKeyring.fromMnemonic(PUBLIC_TEST_MNEMONIC, registry).getAccount('eip155:1');
const kernelSpec = createKernelAccountSpec({ node: walletNode });

/** A software stand-in for a platform passkey: a P-256 key in memory and real-shaped WebAuthn assertions. */
function softwarePasskey() {
  const secret = p256.utils.randomSecretKey();
  const pub = p256.getPublicKey(secret, false);
  const publicKey = { x: BigInt(toHex(pub.slice(1, 33))), y: BigInt(toHex(pub.slice(33))) };
  const authenticatorData = new Uint8Array([...sha256(utf8ToBytes(PASSKEY_RP_ID)), 0x05, 0, 0, 0, 1]);
  return {
    keyId: 'pk_prototype_1',
    publicKey,
    publicKeySec1: pub,
    assert(challenge) {
      const clientDataJSON =
        `{"type":"webauthn.get","challenge":"${base64UrlEncode(challenge)}",` +
        `"origin":"${PASSKEY_ORIGIN}","crossOrigin":false}`;
      const der = p256
        .Signature.fromBytes(p256.sign(webAuthnMessageHash(authenticatorData, clientDataJSON), secret, { prehash: false }))
        .toBytes('der');
      return { authenticatorData, clientDataJSON, signature: der };
    },
  };
}

const wallet = {
  account: null,
  passkey: softwarePasskey(),

  async init() {
    const predicted = predictKernelAddress(owner.address);
    if (MODE === 'live') {
      const fromFactory = await kernelSpec.getAddress(owner);
      this.account = fromFactory;
      const code = await walletNode('eth_getCode', [fromFactory, 'latest']);
      this.deployed = code !== '0x';
    } else {
      this.account = predicted;
      this.deployed = false;
    }
    return { predicted };
  },

  /** Formats base units with the wallet's own token list; null when the token is not in the list. */
  describeAmount(chain, token, amount) {
    const known = (KNOWN_TEST_NETWORK_TOKENS[chain] ?? []).find(
      (entry) => entry.assetId.reference.toLowerCase() === String(token).toLowerCase(),
    );
    if (!known || !/^\d+$/.test(String(amount))) return null;
    const units = BigInt(amount);
    const scale = 10n ** BigInt(known.decimals);
    const fraction = (units % scale).toString().padStart(known.decimals, '0').replace(/0+$/, '');
    return { text: `${units / scale}${fraction ? `.${fraction}` : ''} ${known.symbol}`, token: known };
  },

  /**
   * The review the wallet would show before signing, as text. Each line says
   * where it comes from: "company" lines come from the company through the
   * agent and the wallet cannot check them; "wallet" lines are checked or
   * computed by the wallet itself.
   */
  review({ companyDomain, companyName, operation }, signer) {
    const lines = [];
    const add = (source, label, value) => lines.push({ source, label, value });
    const terms = operation.terms ?? {};
    const payment = terms.payment ?? {};
    add('company', 'Requested by', `${companyName} (${companyDomain})`);
    add('company', 'Operation', `${operation.operationId}, revision ${operation.revision}`);
    add('company', 'Summary', operation.summary === undefined ? '(none given)' : `"${operation.summary}"`);
    add('company', 'Item', `${terms.item ?? '(not stated)'}, quantity ${terms.quantity ?? '(not stated)'}`);
    const amount = this.describeAmount(payment.chain_id, payment.token, payment.amount);
    const chainKnown = payment.chain_id === SEPOLIA_CAIP2;
    add('wallet', 'Network', chainKnown ? 'Ethereum Sepolia (a test network this wallet knows)' : `UNKNOWN network ${payment.chain_id}`);
    add(
      'wallet',
      'Amount',
      amount ? `${amount.text} (token and decimals from the wallet's own token list)` : `UNKNOWN token ${payment.token}, ${payment.amount} base units`,
    );
    add('company', 'Pay to', `${payment.payee ?? '(not stated)'} (the wallet cannot tell whose address this is)`);
    const left = Math.round((operation.expiresAtMs - Date.now()) / 60000);
    add('wallet', 'Approval valid until', `${operation.expiresAt} (about ${left} minutes from now by this phone's clock)`);
    add(
      'wallet',
      'Signing as',
      signer === 'smart-account'
        ? `smart account ${this.account} on Ethereum Sepolia, with its owner key`
        : `passkey ${this.passkey.keyId} registered with this company (no account, no chain)`,
    );
    add(
      'wallet',
      'What signing does',
      'approves this one revision of this operation for this company. It moves no funds by itself: the ' +
        'message type and domain are this wallet\'s own approval schema, which no token or Permit2 contract accepts.',
    );
    return { lines, refusals: [!chainKnown && 'unknown network', !amount && 'unknown token or malformed amount'].filter(Boolean) };
  },

  printReview(review) {
    out('   +-- What the wallet would show --------------------------------------------------');
    for (const line of review.lines) {
      const tag = line.source === 'company' ? '[company, via agent, NOT checkable]' : '[checked or computed by wallet]  ';
      out(`   | ${tag} ${line.label}: ${line.value}`);
    }
    out('   +--------------------------------------------------------------------------------');
  },

  /** Builds the approval digest from what the agent handed over; refuses an expired operation. */
  prepare({ companyDomain, operation }) {
    if (operation.expiresAtMs < Date.now()) throw new Error('the wallet refuses: the operation has already expired by this phone\'s clock');
    const fields = {
      company: companyDomain,
      operationId: operation.operationId,
      revision: operation.revision,
      expiresAt: operation.expiresAt,
      terms: operation.terms,
      summary: operation.summary,
    };
    return { fields, message: approvalMessage(fields), digest: approvalDigest(fields) };
  },

  /** (a) The smart account's ERC-1271 signature, ERC-6492 wrapped while the account is undeployed. */
  async signAsAccount(digest, { chainId = SEPOLIA } = {}) {
    if (MODE === 'live' && chainId === SEPOLIA) {
      const signed = await signHashForSmartAccount(kernelSpec, owner, digest, { chainId, node: walletNode });
      return { kind: 'erc1271', account: `${SEPOLIA_CAIP2}:${signed.account}`, signature: signed.signature, erc6492: signed.erc6492 };
    }
    // Offline, or a deliberately wrong chain id (a negative control): sign the same way the engine does,
    // without the eth_getCode read, as signature-check.mjs does for its chain-id control.
    const inner = kernelSpec.signErc1271(owner, digest, { chainId, account: this.account });
    const { factory, factoryData } = await kernelSpec.getFactoryArgs(owner);
    return {
      kind: 'erc1271',
      account: `${SEPOLIA_CAIP2}:${this.account}`,
      signature: wrapErc6492Signature({ factory, factoryData, signature: inner }),
      erc6492: true,
    };
  },

  /** (b) A WebAuthn-style assertion by the software P-256 key, whose challenge is the approval digest itself. */
  signWithPasskey(digest) {
    const assertion = this.passkey.assert(digest);
    return {
      kind: 'webauthn-p256',
      keyId: this.passkey.keyId,
      authenticatorData: assertion.authenticatorData,
      clientDataJSON: assertion.clientDataJSON,
      signature: assertion.signature,
    };
  },
};

/** The signature as structured-field members: unprefixed for our own header, prefixed inside Poppy-Approval. */
function signatureMembers(sig, prefix = '') {
  const pairs =
    sig.kind === 'erc1271'
      ? [
          ['sig_kind', sig.kind],
          ['sig_account', sig.account],
          ['sig', sig.signature],
        ]
      : [
          ['sig_kind', sig.kind],
          ['sig_key', sig.keyId],
          ['sig_authenticator_data', sig.authenticatorData],
          ['sig_client_data', utf8ToBytes(sig.clientDataJSON)],
          ['sig', sig.signature],
        ];
  return pairs.map(([key, value]) => [`${prefix}${key}`, value]);
}
const OUR_SIGNATURE_HEADER = 'shiba-approval-signature';
const MEMBER_PREFIX = 'shibawallet.';

// ---------------------------------------------------------------------------
// Step 1: the mock company
// ---------------------------------------------------------------------------

step(1, 'The mock company (the third-party MockCompany, wrapped by our own router)');
const { MockCompany, API, CLIENT_ID } = mockModule;
const mock = await MockCompany.create({ version: '1.0' });
const PURCHASES = `${API}/v1/purchases`;
const EXCHANGES = `${API}/v1/exchanges`;
const PAYEE = toChecksumAddress(keccak_256(utf8ToBytes('Shiba Wallet prototype mock company payee')).slice(12));

class PurchaseCompany {
  domain = 'example.com';
  clockOffsetMs = 0;
  /** What the company registered for the user beforehand (out of band: the protocol defines no registration). */
  registered = { erc1271: null, passkeys: new Map() };
  /** Operations by the request's own reference. */
  operations = new Map();
  counter = 0;
  log = [];
  verifications = [];

  now() {
    return Date.now() + this.clockOffsetMs;
  }

  /** The fetch given to the personal agent: our endpoint, or the third-party company for everything else. */
  fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const entry = {
      method,
      url: `${url.origin}${url.pathname}`,
      headers: [...headers.keys()],
      approval: headers.get('poppy-approval'),
      signatureHeader: headers.get(OUR_SIGNATURE_HEADER),
    };
    this.log.push(entry);
    if (method === 'POST' && entry.url === PURCHASES) {
      const response = await this.purchase(headers, String(init.body ?? ''));
      entry.status = response.status;
      return response;
    }
    const response = await mock.fetch(input, init);
    entry.status = response.status;
    return response;
  };

  json(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }

  operationFor(ref, item, quantity) {
    let op = this.operations.get(ref);
    if (!op) {
      this.counter += 1;
      op = { operationId: `pur_${this.counter}`, revisions: [], performed: null };
      this.operations.set(ref, op);
    }
    const current = op.revisions.at(-1);
    if (current && current.item === item && current.quantity === quantity) return { op, current };
    const unitPrice = 1_500_000n; // 1.50 USDC in base units
    const amount = (unitPrice * BigInt(quantity)).toString();
    const expiresAtMs = Math.floor(this.now() / 1000) * 1000 + 15 * 60 * 1000;
    const revision = {
      revision: `r${op.revisions.length + 1}`,
      item,
      quantity,
      summary: `Buy ${quantity} x ${item} for ${Number(amount) / 1e6} USDC on Ethereum Sepolia.`,
      terms: {
        item,
        quantity,
        payment: { chain_id: SEPOLIA_CAIP2, token: USDC_ADDRESS, amount, payee: PAYEE },
      },
      expiresAt: new Date(expiresAtMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      expiresAtMs,
    };
    op.revisions.push(revision);
    return { op, current: revision };
  }

  decline(op, revision, reason) {
    return this.json(403, { error: 'approval_declined', operation_id: op.operationId, revision, reason });
  }

  async purchase(headers, bodyText) {
    // The Session header must be present; this endpoint does NOT verify it or the access token (README).
    if (!headers.has('poppy-session')) return this.json(400, { error: 'invalid_session' });
    let body;
    try {
      body = JSON.parse(bodyText || '{}');
    } catch {
      return this.json(400, { error: 'invalid_request' });
    }
    const { ref, item = 'Test item TI-1', quantity = 1 } = body;
    if (typeof ref !== 'string' || !/^[a-z0-9-]{1,32}$/.test(ref)) return this.json(400, { error: 'invalid_request' });
    const { op, current } = this.operationFor(ref, item, quantity);
    const approvalText = headers.get('poppy-approval');
    if (approvalText === null) {
      return this.json(403, {
        error: 'approval_required',
        operation: {
          operation_id: op.operationId,
          revision: current.revision,
          summary: current.summary,
          terms: current.terms,
          expires_at: current.expiresAt,
          // Draft 1.1's way to say what an approval must carry, sent here only to see what a 1.0 client does with it.
          requires: { 'shibawallet.signature': { kinds: ['erc1271', 'webauthn-p256'] } },
        },
      });
    }
    let approval;
    try {
      approval = parseSfDictionary(approvalText);
    } catch (error) {
      return this.json(400, { error: 'invalid_request', error_description: `Poppy-Approval: ${error.message}` });
    }
    const operationId = approval.get('operation_id');
    const revision = approval.get('revision');
    if (operationId !== op.operationId) return this.decline(op, revision, 'the approval names another operation');
    if (op.performed) {
      // At most once (Operations 7): a repeat of the performed revision gets the same answer, nothing more.
      if (op.performed.revision === revision) return this.json(201, { ...op.performed.result, repeated: true });
      return this.decline(op, revision, 'this operation was already performed');
    }
    if (revision !== current.revision) return this.decline(op, revision, 'the approval is not for the revision this request now has');
    if (current.expiresAtMs < this.now()) return this.decline(op, revision, 'the revision expired before the approval arrived');

    // Where the signature travels: inside Poppy-Approval (carrier ii) or in our own header (carrier i).
    let carrier = null;
    let sig = null;
    if (approval.has(`${MEMBER_PREFIX}sig`)) {
      carrier = 'poppy-approval members';
      sig = new Map([...approval].filter(([k]) => k.startsWith(MEMBER_PREFIX)).map(([k, v]) => [k.slice(MEMBER_PREFIX.length), v]));
    } else if (headers.has(OUR_SIGNATURE_HEADER)) {
      carrier = `${OUR_SIGNATURE_HEADER} header`;
      try {
        sig = parseSfDictionary(headers.get(OUR_SIGNATURE_HEADER));
      } catch (error) {
        return this.decline(op, revision, `unreadable signature header: ${error.message}`);
      }
    }
    if (!sig) return this.decline(op, revision, 'this company accepts only an approval signed on the user\'s device');

    // Recompute the digest from the terms THIS company issued, never from anything the agent sent.
    const digest = approvalDigest({
      company: this.domain,
      operationId: op.operationId,
      revision: current.revision,
      expiresAt: current.expiresAt,
      terms: current.terms,
      summary: current.summary,
    });
    const verification = await this.verify(sig, digest);
    verification.operationId = op.operationId;
    verification.revision = current.revision;
    verification.carrier = carrier;
    this.verifications.push(verification);
    if (!verification.valid) return this.decline(op, revision, `the signature does not verify (${verification.detail})`);
    const result = { purchased: true, operation_id: op.operationId, revision: current.revision, verified_with: verification.kind, carrier };
    op.performed = { revision: current.revision, result };
    return this.json(201, result);
  }

  async verify(sig, digest) {
    const kind = sig.get('sig_kind');
    const start = performance.now();
    if (kind === 'erc1271') {
      const reg = this.registered.erc1271;
      const account = sig.get('sig_account');
      if (!reg || account !== `${reg.chain}:${reg.account}`) {
        return { kind, valid: false, detail: `account ${account} is not the one registered`, ms: ms(start), requests: [] };
      }
      const signature = sig.get('sig');
      if (!(signature instanceof Uint8Array)) return { kind, valid: false, detail: 'no signature bytes', ms: ms(start), requests: [] };
      return verifyErc1271(reg, digest, signature, start);
    }
    if (kind === 'webauthn-p256') {
      const reg = this.registered.passkeys.get(sig.get('sig_key'));
      if (!reg) return { kind, valid: false, detail: 'unknown passkey', ms: ms(start), requests: [] };
      return verifyPasskey(reg, digest, sig, start);
    }
    return { kind, valid: false, detail: `unknown signature kind ${kind}`, ms: ms(start), requests: [] };
  }
}

/**
 * Names a custom error in a revert detail when its selector equals that of a
 * candidate signature (computed here, not looked up). Which contract raised it
 * is not established by this.
 */
const CANDIDATE_ERRORS = ['InvalidSignature()', 'InvalidValidator()'];
function nameCustomErrors(detail) {
  let text = detail;
  for (const candidate of CANDIDATE_ERRORS) {
    const sel = hexOf(selector(candidate));
    if (text.includes(sel)) text += ` (${sel} is the selector of ${candidate})`;
  }
  return text;
}

/** (a) ERC-1271 through ERC-6492, against the live chain; offline, a local stand-in. */
async function verifyErc1271(reg, digest, signature, start) {
  const base = { kind: 'erc1271' };
  if (MODE === 'offline') {
    // Stand-in for the chain: the company is given the OWNER address too (a real company would not have
    // it), checks that the registered account is that owner's counterfactual Kernel account, unwraps the
    // ERC-6492 envelope and Kernel's validator prefix, and recovers the owner over Kernel's wrapped digest.
    try {
      if (predictKernelAddress(reg.ownerForOfflineCheck) !== reg.account) {
        return { ...base, valid: false, route: 'offline stand-in', detail: 'registered account is not the owner\'s Kernel account', ms: ms(start), requests: [] };
      }
      const parts = unwrapErc6492Signature(signature);
      const inner = parts ? parts.signature : signature;
      if (inner[0] !== 0x01 || toHex(inner.slice(1, 21)).toLowerCase() !== KERNEL_V3_3.ecdsaValidator.toLowerCase()) {
        return { ...base, valid: false, route: 'offline stand-in', detail: 'not the ECDSA validator envelope', ms: ms(start), requests: [] };
      }
      const wrapped = kernelErc1271Digest(digest, { chainId: BigInt(reg.chain.split(':')[1]), account: reg.account });
      const check = ecrecoverMatches(reg.ownerForOfflineCheck, wrapped, inner.slice(21));
      return { ...base, valid: check.valid, route: 'offline stand-in (ecrecover over Kernel\'s wrapped digest)', detail: check.detail ?? 'recovers to the owner', ms: ms(start), requests: [] };
    } catch (error) {
      return { ...base, valid: false, route: 'offline stand-in', detail: error.message, ms: ms(start), requests: [] };
    }
  }
  const before = companyNode.calls.length;
  try {
    const outcome = await verifyErc6492Signature(companyNode, reg.account, digest, signature);
    return {
      ...base,
      valid: outcome.valid,
      route: `engine verifyErc6492Signature, path ${outcome.path} (eth_getCode, then eth_simulateV1 of [factory call, isValidSignature])`,
      detail: nameCustomErrors(outcome.detail ?? 'isValidSignature returned 0x1626ba7e'),
      ms: ms(start),
      requests: companyNode.calls.slice(before),
    };
  } catch (error) {
    if (!(error instanceof SimulationUnsupportedError)) throw error;
    // The node does not serve eth_simulateV1: the script's other route, the ERC's deployless validator.
    const ox = await import(pathToFileURL(path.join(REPO_ROOT, 'app', 'node_modules', 'ox', '_esm', 'erc6492', 'SignatureErc6492.js')).href);
    const outcome = await verifyWithDeploylessValidator(companyNode, toBytes(ox.universalSignatureValidatorBytecode), reg.account, digest, signature);
    return {
      ...base,
      valid: outcome.valid,
      route: `eth_simulateV1 NOT served (${error.message}); deployless validator from ox through eth_call`,
      detail: outcome.detail ?? 'validator returned 0x01',
      ms: ms(start),
      requests: companyNode.calls.slice(before),
    };
  }
}

/** (b) The registered P-256 key; no chain, no network. */
function verifyPasskey(reg, digest, sig, start) {
  const base = { kind: 'webauthn-p256', route: 'engine checkWebAuthnAssertion (noble P-256) plus relying-party and origin checks', requests: [] };
  try {
    const authenticatorData = sig.get('sig_authenticator_data');
    const clientDataBytes = sig.get('sig_client_data');
    const signature = sig.get('sig');
    if (![authenticatorData, clientDataBytes, signature].every((v) => v instanceof Uint8Array)) {
      return { ...base, valid: false, detail: 'missing assertion parts', ms: ms(start) };
    }
    const clientDataJSON = new TextDecoder().decode(clientDataBytes);
    // The engine's check covers the flags, the challenge (base64url of the digest) and the signature; it
    // does not check the relying party or the origin, because the on-chain validator does not. A company
    // must, so it does so here.
    checkWebAuthnAssertion({ authenticatorData, clientDataJSON, signature }, digest, { publicKey: reg.publicKey });
    if (hexOf(authenticatorData.slice(0, 32)) !== hexOf(sha256(utf8ToBytes(reg.rpId)))) {
      return { ...base, valid: false, detail: 'authenticator data is for another relying party', ms: ms(start) };
    }
    const clientData = JSON.parse(clientDataJSON);
    if (clientData.origin !== reg.origin) return { ...base, valid: false, detail: `origin ${clientData.origin} is not registered`, ms: ms(start) };
    return { ...base, valid: true, detail: 'assertion verifies against the registered public key', ms: ms(start) };
  } catch (error) {
    return { ...base, valid: false, detail: error.message, ms: ms(start) };
  }
}

const company = new PurchaseCompany();
note(`Third-party MockCompany, protocol version ${mock.version}, answers https://example.com, auth.example.com and api.example.com in memory.`);
note(`Our endpoint: POST ${PURCHASES} (under the OpenAPI server URL the mock's description lists, ${API}/v1).`);
note('It answers 403 approval_required with payment terms, then checks a signed approval on the retry.');
note(`Payee (a made-up address, keccak256 of a fixed sentence; no key is known for it, nothing is sent to it): ${PAYEE}`);
note('Limitation: our endpoint checks only that the Session header is present; it does not verify the Session JWT or the access token.');

sub('1.1', 'The wallet registers with the company beforehand (out of band; the protocol defines no registration)');
const { predicted } = await wallet.init();
expect('1.account', 'the wallet derives the counterfactual Kernel v3.3 account of the public test mnemonic', wallet.account === EXPECTED_ACCOUNT && predicted === EXPECTED_ACCOUNT, wallet.account);
if (MODE === 'live') expect('1.undeployed', 'the account is not deployed (the ERC-6492 case)', wallet.deployed === false, `eth_getCode ${wallet.deployed ? 'has code' : '0x'}`);
company.registered.erc1271 = { chain: SEPOLIA_CAIP2, account: wallet.account, ownerForOfflineCheck: owner.address };
company.registered.passkeys.set(wallet.passkey.keyId, { publicKey: wallet.passkey.publicKey, rpId: PASSKEY_RP_ID, origin: PASSKEY_ORIGIN });
note(`(a) registered: the smart account as a CAIP-10 account id, ${SEPOLIA_CAIP2}:${wallet.account}`);
note(`(b) registered: passkey "${wallet.passkey.keyId}", P-256 public key ${hexOf(wallet.passkey.publicKeySec1).slice(0, 26)}..., relying party ${PASSKEY_RP_ID}, origin ${PASSKEY_ORIGIN}`);
if (MODE === 'offline') note('Offline only: the company is also given the owner address, for the local stand-in of the chain check.');
results.registration = {
  erc1271: `${SEPOLIA_CAIP2}:${wallet.account}`,
  passkey: { keyId: wallet.passkey.keyId, publicKey: hexOf(wallet.passkey.publicKeySec1), rpId: PASSKEY_RP_ID, origin: PASSKEY_ORIGIN },
};

// ---------------------------------------------------------------------------
// Step 2: the personal agent
// ---------------------------------------------------------------------------

step(2, 'The personal agent (the third-party client) signs in and receives operations');
const agent = new client.PoppyAgent({
  clientId: CLIENT_ID,
  signingKey: { privateKey: mock.agentKey.privateKey, kid: 'k1' },
  fetch: company.fetch,
  store: new client.MemoryStore(),
  redirectUri: 'https://agent.example/callback',
  extensions: { operations: { version: '3' } },
});
const discovered = await agent.discover('example.com');
const user = await agent.user(discovered, 'prototype-user');
const signInStart = await user.startDirectSignIn({ scope: 'orders:write' });
await user.completeDirectSignIn(await mock.approve(signInStart.url));
const session = user.session();
note(`Discovered "${discovered.name}" (${discovered.domain}), protocol ${discovered.protocolVersion}; signed in with Direct Sign-In, scope orders:write.`);
note(`Operations extension version in use: ${session.operationsVersion}`);
note(`Requests the agent made so far, all answered in memory: ${company.log.length} (${[...new Set(company.log.map((e) => new URL(e.url).host))].join(', ')})`);

const exchangeBody = JSON.stringify({ item: 'itm_1' });
const purchaseBody = (ref, quantity = 1) => JSON.stringify({ ref, item: 'Test item TI-1', quantity });

/** The agent asks for a purchase; returns the operation the company refuses it with, and the raw body. */
async function requestOperation(url, body) {
  const response = await session.fetch(url, { method: 'POST', body });
  const raw = await response.clone().json();
  const operation = await client.operationFromResponse(response);
  return { status: response.status, raw, operation };
}

const refs = { 'a-i': null, 'a-ii': null, 'b-i': null, 'b-ii': null };
for (const ref of Object.keys(refs)) {
  refs[ref] = await requestOperation(PURCHASES, purchaseBody(ref));
}
const first = refs['a-i'];
expect('2.refused', 'the first purchase request is refused with 403 approval_required', first.status === 403 && first.raw.error === 'approval_required', `HTTP ${first.status}`);
expect('2.destination', 'the client accepted our endpoint as a destination under the OpenAPI server URL', first.status === 403);
note(`Operation as the company sent it: ${short(JSON.stringify(first.raw.operation), 400)}`);
note(`Operation as the client parsed it (parseOperation): ${short(JSON.stringify(first.operation), 400)}`);
const droppedKeys = Object.keys(first.raw.operation).filter((key) => !['operation_id', 'revision', 'summary', 'terms', 'expires_at'].includes(key));
expect(
  '2.dropped',
  'parseOperation keeps only the five defined members; the draft-1.1 "requires" member is dropped',
  !('requires' in first.operation) && droppedKeys.includes('requires'),
  `dropped: ${droppedKeys.join(', ')}`,
);
expect('2.terms', 'terms reach the agent as an opaque object, unchanged', canonicalJson(first.operation.terms) === canonicalJson(first.raw.operation.terms));
note(`Operations received: ${Object.entries(refs).map(([ref, r]) => `${ref} -> ${r.operation.operationId}/${r.operation.revision}`).join(', ')}`);

// ---------------------------------------------------------------------------
// Step 3: the wallet reviews and signs
// ---------------------------------------------------------------------------

step(3, 'The wallet (shape A): review, approval message, two signatures');
const handoff = (operation) => ({ companyDomain: discovered.domain, companyName: discovered.name, operation });

sub('3.1', 'The approval schema (project-defined; no standard defines one)');
note(`EIP-712 domain: ${JSON.stringify(APPROVAL_DOMAIN)} (no chainId, no verifyingContract)`);
note(`Primary type: ${APPROVAL_PRIMARY_TYPE}(string company,string operationId,string revision,string expiresAt,bytes32 termsDigest,bytes32 summaryDigest)`);
note('termsDigest = keccak256 of the canonical JSON of terms (RFC 8785 style, invented here); summaryDigest = keccak256 of the summary text.');
note(`Canonical terms of ${first.operation.operationId}: ${canonicalJson(first.operation.terms)}`);

sub('3.2', `The review for ${first.operation.operationId} (signing as the smart account)`);
const reviewA = wallet.review(handoff(first.operation), 'smart-account');
wallet.printReview(reviewA);
expect('3.review', 'the wallet found nothing to refuse in the terms (known network, known token, readable amount)', reviewA.refusals.length === 0, reviewA.refusals.join(', '));
results.review = reviewA.lines;

const prepared = wallet.prepare(handoff(first.operation));
note(`Approval message: ${JSON.stringify(prepared.message)}`);
note(`Approval digest (EIP-712): ${hexOf(prepared.digest)}`);

sub('3.3', 'What the app\'s present typed-data code makes of this approval (app/src/wallet)');
const approvalTypedDataJson = JSON.stringify({
  types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }], ...APPROVAL_TYPES },
  primaryType: APPROVAL_PRIMARY_TYPE,
  domain: APPROVAL_DOMAIN,
  message: prepared.message,
});
try {
  const parsed = parseTypedDataV4(approvalTypedDataJson, SEPOLIA_CAIP2);
  const digestMatches = hexOf(parsed.digest ?? new Uint8Array()) === hexOf(prepared.digest);
  note(`parseTypedDataV4 accepts it (a domain with no chain id is allowed); its digest ${digestMatches ? 'equals' : 'DIFFERS FROM'} ours.`);
} catch (error) {
  note(`parseTypedDataV4 refuses it: ${error.message}`);
}
const approvalSummary = summarizeTypedData(
  { domain: APPROVAL_DOMAIN, types: APPROVAL_TYPES, primaryType: APPROVAL_PRIMARY_TYPE, message: prepared.message },
  { signer: wallet.account, nowSec: Math.floor(Date.now() / 1000), chainCaip2: SEPOLIA_CAIP2, trackedTokens: SEPOLIA_TOKENS, hidden: false },
);
note(`summarizeTypedData: kind "${approvalSummary.kind}", title "${approvalSummary.title}"; rows: ${approvalSummary.rows.map((r) => `${r.label}=${short(r.value, 40)}`).join('; ')}`);
note('So today the app would show the approval as an unrecognised message of digests: the terms, amount and payee would not be on its card.');

sub('3.4', 'Signing');
const signed = {};
for (const ref of ['a-i', 'a-ii']) {
  const p = wallet.prepare(handoff(refs[ref].operation));
  const start = performance.now();
  signed[ref] = { prepared: p, sig: await wallet.signAsAccount(p.digest) };
  note(`(a) ${ref}: ERC-1271 signature for ${wallet.account}, ${signed[ref].sig.signature.length} bytes, ERC-6492 wrapped: ${signed[ref].sig.erc6492}, ${ms(start)} ms`);
}
for (const ref of ['b-i', 'b-ii']) {
  const p = wallet.prepare(handoff(refs[ref].operation));
  const start = performance.now();
  signed[ref] = { prepared: p, sig: wallet.signWithPasskey(p.digest) };
  const s = signed[ref].sig;
  note(
    `(b) ${ref}: WebAuthn-style assertion, authenticatorData ${s.authenticatorData.length} bytes, clientDataJSON ${s.clientDataJSON.length} bytes, ` +
      `DER signature ${s.signature.length} bytes, ${ms(start)} ms`,
  );
}
note(`(b) clientDataJSON: ${signed['b-i'].sig.clientDataJSON}`);
if (MODE === 'live') note(`Wallet-side network requests so far (chain check, account address, deployment check, one eth_getCode per signature): ${walletNode.calls.map((c) => c.method).join(', ')}`);

// ---------------------------------------------------------------------------
// Step 4: carrying the signature
// ---------------------------------------------------------------------------

step(4, 'Carrying the signature: the agent retries with the approval');
const approvalFor = (operation) => client.userApproval(operation, { inputType: 'tap', reference: client.newApprovalReference() });

async function retry(url, body, { approval, headers }) {
  const response = await session.fetch(url, { method: 'POST', body, ...(approval ? { approval } : {}), ...(headers ? { headers } : {}) });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed, wire: company.log.at(-1) };
}

const carried = {};
async function carrierOne(ref) {
  const { sig } = signed[ref];
  const header = sfMembers(signatureMembers(sig));
  const r = await retry(PURCHASES, purchaseBody(ref), { approval: approvalFor(refs[ref].operation), headers: { [OUR_SIGNATURE_HEADER]: header } });
  carried[ref] = r;
  return r;
}
async function carrierTwo(ref) {
  const { sig } = signed[ref];
  const base = client.approvalHeader(approvalFor(refs[ref].operation), session.operationsVersion);
  const handWritten = `${base}, ${sfMembers(signatureMembers(sig, MEMBER_PREFIX))}`;
  const r = await retry(PURCHASES, purchaseBody(ref), { headers: { 'poppy-approval': handWritten } });
  carried[ref] = r;
  return r;
}

sub('4.1', '(a) smart account, carrier (i): the client\'s own approval plus our header');
let r = await carrierOne('a-i');
note(`Poppy-Approval on the wire: ${r.wire.approval}`);
note(`${OUR_SIGNATURE_HEADER} on the wire: ${short(r.wire.signatureHeader, 140)}`);
note(`Headers the company received: ${r.wire.headers.join(', ')}`);
expect('4.a-i', 'accepted: HTTP 201', r.status === 201, `HTTP ${r.status} ${short(JSON.stringify(r.body), 200)}`);

sub('4.2', '(a) smart account, carrier (ii): a hand-written Poppy-Approval with extra members');
r = await carrierTwo('a-ii');
note(`Poppy-Approval on the wire: ${short(r.wire.approval, 300)}`);
expect('4.a-ii', 'accepted: HTTP 201', r.status === 201, `HTTP ${r.status} ${short(JSON.stringify(r.body), 200)}`);

sub('4.3', '(b) passkey, carrier (i)');
r = await carrierOne('b-i');
note(`${OUR_SIGNATURE_HEADER} on the wire: ${short(r.wire.signatureHeader, 140)}`);
expect('4.b-i', 'accepted: HTTP 201', r.status === 201, `HTTP ${r.status} ${short(JSON.stringify(r.body), 200)}`);

sub('4.4', '(b) passkey, carrier (ii)');
r = await carrierTwo('b-ii');
note(`Poppy-Approval header length on the wire: ${r.wire.approval.length} characters`);
expect('4.b-ii', 'accepted: HTTP 201', r.status === 201, `HTTP ${r.status} ${short(JSON.stringify(r.body), 200)}`);

sub('4.5', 'Carrier (ii) at the UNMODIFIED third-party endpoint /v1/exchanges (a company that knows nothing of the signature)');
const exchange = await requestOperation(EXCHANGES, exchangeBody);
expect('4.exc-refused', 'the third-party endpoint refuses first with approval_required', exchange.status === 403, `${exchange.operation?.operationId}/${exchange.operation?.revision}, terms ${JSON.stringify(exchange.operation?.terms)}`);
const exchangeFields = wallet.prepare(handoff(exchange.operation));
const exchangeSigA = await wallet.signAsAccount(exchangeFields.digest);
const exchangeSigB = wallet.signWithPasskey(exchangeFields.digest);
const exchangeHeader =
  `${client.approvalHeader(approvalFor(exchange.operation), session.operationsVersion)}, ` +
  `${sfMembers(signatureMembers(exchangeSigA, MEMBER_PREFIX))}, ` +
  `${sfMembers([[`${MEMBER_PREFIX}sig_note`, 'a string member, to see whether unknown strings are kept']])}`;
const approvalsBefore = mock.approvals.length;
r = await retry(EXCHANGES, exchangeBody, { headers: { 'poppy-approval': exchangeHeader } });
const seen = mock.approvals.slice(approvalsBefore).at(-1);
expect('4.exc-accepted', 'the third-party company performs the exchange (HTTP 201) despite the extra members', r.status === 201, `HTTP ${r.status} ${JSON.stringify(r.body)}`);
note(`What the third-party company parsed from Poppy-Approval: ${JSON.stringify(seen)}`);
const keptString = seen && `${MEMBER_PREFIX}sig_kind` in seen;
const keptBytes = seen && `${MEMBER_PREFIX}sig` in seen;
note(
  `Its reader kept the unknown STRING members (${keptString ? 'yes' : 'no'}) and silently skipped the BYTE SEQUENCE members ` +
    `(${keptBytes ? 'no, it kept them' : 'yes, skipped'}): it ignores what it does not know, as Operations 6 requires.`,
);
note(`(The passkey form was not sent here: one approval of exc_1 is performed at most once; its ${sfMembers(signatureMembers(exchangeSigB, MEMBER_PREFIX)).length}-character members would be read the same way.)`);

sub('4.6', 'Observation: the client\'s approval AND a hand-written Poppy-Approval in the same request');
const both = await requestOperation(PURCHASES, purchaseBody('both'));
const bothSig = await wallet.signAsAccount(wallet.prepare(handoff(both.operation)).digest);
const bothHand = `${client.approvalHeader(approvalFor(both.operation), session.operationsVersion)}, ${sfMembers(signatureMembers(bothSig, MEMBER_PREFIX))}`;
r = await retry(PURCHASES, purchaseBody('both'), { approval: approvalFor(both.operation), headers: { 'poppy-approval': bothHand } });
const overwritten = !r.wire.approval.includes(MEMBER_PREFIX);
expect('4.both', 'the client overwrites a hand-written Poppy-Approval when it is also given an approval (the signature members are lost)', overwritten && r.status === 403, `on the wire: ${r.wire.approval}; company: HTTP ${r.status} ${r.body.reason ?? ''}`);

// ---------------------------------------------------------------------------
// Step 5: what the company had to do
// ---------------------------------------------------------------------------

step(5, 'The company verifies: what it needed for each kind of signature');
for (const v of company.verifications.filter((x) => x.valid)) {
  note(`${v.operationId}/${v.revision} via ${v.carrier}: ${v.kind}, ${v.valid ? 'VALID' : 'INVALID'} in ${v.ms} ms`);
  note(`   route: ${v.route}`);
  if (v.requests.length) note(`   network requests: ${v.requests.map((c) => `${c.method} ${c.ms} ms${c.ok ? '' : ' (failed)'}`).join(', ')}`);
  else note('   network requests: none');
}
const validA = company.verifications.filter((v) => v.kind === 'erc1271' && v.valid);
const validB = company.verifications.filter((v) => v.kind === 'webauthn-p256' && v.valid);
const avg = (list) => (list.length ? Math.round((list.reduce((s, v) => s + v.ms, 0) / list.length) * 10) / 10 : null);
results.companyNeeds = {
  erc1271: {
    registeredBeforehand: 'the account as a CAIP-10 id (chain and address); nothing about Kernel, its validator or the owner key',
    network: MODE === 'live' ? [...new Set(validA.flatMap((v) => v.requests.map((c) => c.method)))] : ['none in offline mode (stand-in)'],
    software: 'an EIP-712 hasher, an ERC-6492 envelope reader and verifier (the engine), a Sepolia node serving eth_simulateV1, or else a compiled universal validator',
    contracts: 'the account\'s factory (from the envelope) and the account\'s own isValidSignature, both executed in simulation',
    averageMs: avg(validA),
  },
  passkey: {
    registeredBeforehand: 'the P-256 public key, the relying-party id and the origin',
    network: [],
    software: 'SHA-256, P-256 ECDSA (noble), base64url, a JSON reader for clientDataJSON',
    contracts: 'none',
    averageMs: avg(validB),
  },
};
note('');
note('(a) ERC-1271: registered beforehand only the account id (chain and address).');
note(`    Network: ${results.companyNeeds.erc1271.network.join(', ')}; average ${avg(validA)} ms per verification.`);
if (MODE === 'live') {
  note('    It executed, in simulation, the factory call carried in the ERC-6492 envelope and the account\'s isValidSignature.');
} else {
  note('    Offline, the chain was replaced by a local stand-in that also needed the owner address; see the live run for the real check.');
}
note('(b) Passkey: registered beforehand the public key, relying-party id and origin. No network, no chain;');
note(`    average ${avg(validB)} ms per verification.`);

// ---------------------------------------------------------------------------
// Step 6: negative controls
// ---------------------------------------------------------------------------

step(6, 'Negative controls (each must be refused)');

async function control(id, description, run) {
  const outcome = await run();
  const refused = outcome.status !== 201;
  expect(id, `${description}: refused`, refused, `HTTP ${outcome.status} ${outcome.body?.reason ?? JSON.stringify(outcome.body)}`);
  return outcome;
}
async function sendSigned(ref, sig, operation) {
  const header = sfMembers(signatureMembers(sig));
  return retry(PURCHASES, purchaseBody(ref), { approval: approvalFor(operation), headers: { [OUR_SIGNATURE_HEADER]: header } });
}

sub('6.0', 'No signature at all (a plain user approval, as any version 1.0 agent sends it)');
{
  const op = (await requestOperation(PURCHASES, purchaseBody('n0'))).operation;
  await control('6.0', 'plain approval without a signature', () => retry(PURCHASES, purchaseBody('n0'), { approval: approvalFor(op) }));
}

sub('6.1', 'The agent alters the amount between the company and the wallet');
for (const kind of ['a', 'b']) {
  const ref = `n1-${kind}`;
  const op = (await requestOperation(PURCHASES, purchaseBody(ref))).operation;
  const altered = structuredClone(op);
  altered.terms.payment.amount = '150000'; // the user is shown 0.15 USDC instead of 1.50
  const review = wallet.review(handoff(altered), kind === 'a' ? 'smart-account' : 'passkey');
  note(`(${kind}) the wallet shows: ${review.lines.find((l) => l.label === 'Amount').value}`);
  const digest = wallet.prepare(handoff(altered)).digest;
  const sig = kind === 'a' ? await wallet.signAsAccount(digest) : wallet.signWithPasskey(digest);
  await control(`6.1${kind}`, `(${kind}) signature over altered terms`, () => sendSigned(ref, sig, op));
}

sub('6.2', 'The agent replays a signature for revision r1 as an approval of revision r2');
for (const kind of ['a', 'b']) {
  const ref = `n2-${kind}`;
  const r1 = (await requestOperation(PURCHASES, purchaseBody(ref, 1))).operation;
  const digest = wallet.prepare(handoff(r1)).digest;
  const sig = kind === 'a' ? await wallet.signAsAccount(digest) : wallet.signWithPasskey(digest);
  const r2 = (await requestOperation(PURCHASES, purchaseBody(ref, 2))).operation;
  note(`(${kind}) the company issued ${r2.operationId}/${r2.revision} (quantity 2, amount ${r2.terms.payment.amount}) after ${r1.operationId}/${r1.revision}`);
  await control(`6.2${kind}`, `(${kind}) r1 signature presented as approval of r2`, () =>
    retry(PURCHASES, purchaseBody(ref, 2), { approval: approvalFor(r2), headers: { [OUR_SIGNATURE_HEADER]: sfMembers(signatureMembers(sig)) } }),
  );
}

sub('6.3', 'The approval is presented after expires_at');
for (const kind of ['a', 'b']) {
  const ref = `n3-${kind}`;
  const op = (await requestOperation(PURCHASES, purchaseBody(ref))).operation;
  const digest = wallet.prepare(handoff(op)).digest;
  const sig = kind === 'a' ? await wallet.signAsAccount(digest) : wallet.signWithPasskey(digest);
  company.clockOffsetMs = 16 * 60 * 1000; // the company's clock is now one minute past expires_at
  const before = company.verifications.length;
  await control(`6.3${kind}`, `(${kind}) valid signature, presented 16 minutes later`, () => sendSigned(ref, sig, op));
  note(`(${kind}) the company refused before verifying the signature: ${company.verifications.length === before ? 'yes' : 'no'}`);
  company.clockOffsetMs = 0;
}
{
  const late = { ...first.operation, expiresAtMs: Date.now() - 1000 };
  try {
    wallet.prepare(handoff(late));
    expect('6.3w', 'the wallet itself refuses to sign an operation that has expired', false);
  } catch (error) {
    expect('6.3w', 'the wallet itself refuses to sign an operation that has expired', true, error.message);
  }
}

sub('6.4', 'A signature made for another chain id');
{
  const op = (await requestOperation(PURCHASES, purchaseBody('n4-a'))).operation;
  const digest = wallet.prepare(handoff(op)).digest;
  const sig = await wallet.signAsAccount(digest, { chainId: 1n });
  note('(a) the owner signed Kernel\'s wrapper under chain id 1 (Ethereum main network) instead of 11155111');
  await control('6.4a', '(a) signature bound to chain id 1', () => sendSigned('n4-a', sig, op));
  note('(b) not applicable: the passkey approval carries no chain id at all. The payment chain is inside the terms digest,');
  note('    so an agent that changes terms.payment.chain_id is refused exactly as in 6.1.');
}

sub('6.5', 'A flipped signature byte');
for (const kind of ['a', 'b']) {
  const ref = `n5-${kind}`;
  const op = (await requestOperation(PURCHASES, purchaseBody(ref))).operation;
  const digest = wallet.prepare(handoff(op)).digest;
  let sig;
  if (kind === 'a') {
    sig = await wallet.signAsAccount(digest);
    const parts = unwrapErc6492Signature(sig.signature);
    const inner = parts.signature.slice();
    inner[30] ^= 0x01; // inside r of the owner's ECDSA signature, after Kernel's 21-byte validator prefix
    sig = { ...sig, signature: wrapErc6492Signature({ ...parts, signature: inner }) };
  } else {
    sig = wallet.signWithPasskey(digest);
    const der = sig.signature.slice();
    der[10] ^= 0x01; // inside r of the DER signature
    sig = { ...sig, signature: der };
  }
  await control(`6.5${kind}`, `(${kind}) one byte of the signature flipped`, () => sendSigned(ref, sig, op));
}
note('');
note('Refusal reasons as the company recorded them:');
for (const v of company.verifications.filter((x) => !x.valid)) note(`   ${v.operationId}/${v.revision} ${v.kind}: ${v.detail} (${v.ms} ms)`);

// ---------------------------------------------------------------------------
// Step 7: PA-A2, an approval cannot be presented as an ERC-3009 transfer authorization
// ---------------------------------------------------------------------------

step(7, 'Threat PA-A2 (read-only): approval versus ERC-3009 TransferWithAuthorization for Sepolia USDC');
const TWA_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};
let usdcName = USDC.name;
let usdcVersion = null;
let usdcDomainSeparatorOnChain = null;
if (MODE === 'live') {
  const readString = async (signature) => {
    const data = await companyNode('eth_call', [{ to: USDC_ADDRESS, data: hexOf(selector(signature)) }, 'latest']);
    const bytes = toBytes(data);
    const length = Number(BigInt(toHex(bytes.slice(32, 64))));
    return new TextDecoder().decode(bytes.slice(64, 64 + length));
  };
  usdcName = await readString('name()');
  usdcVersion = await readString('version()');
  usdcDomainSeparatorOnChain = await companyNode('eth_call', [{ to: USDC_ADDRESS, data: hexOf(selector('DOMAIN_SEPARATOR()')) }, 'latest']);
  note(`Read from the token: name() "${usdcName}", version() "${usdcVersion}", DOMAIN_SEPARATOR() ${usdcDomainSeparatorOnChain}`);
} else {
  usdcVersion = '2';
  note(`Offline: name "${usdcName}" from the wallet's token list; version "2" is ASSUMED for illustration only (not read).`);
}
const usdcDomain = { name: usdcName, version: usdcVersion, chainId: SEPOLIA, verifyingContract: USDC_ADDRESS };
const usdcSeparator = hexOf(domainSeparator(usdcDomain));
if (MODE === 'live') {
  expect('7.domain', 'our EIP-712 domain for USDC reproduces the token\'s own DOMAIN_SEPARATOR()', usdcSeparator === usdcDomainSeparatorOnChain, usdcSeparator);
}
const twaMessage = {
  from: wallet.account,
  to: PAYEE,
  value: '1500000',
  validAfter: '0',
  validBefore: String(Math.floor(Date.now() / 1000) + 3600),
  nonce: hexOf(keccak_256(utf8ToBytes('prototype nonce'))),
};
const twaDigest = typedDataDigest(usdcDomain, TWA_TYPES, 'TransferWithAuthorization', twaMessage);
const approvalSeparator = hexOf(domainSeparator(APPROVAL_DOMAIN));
const approvalTypeHash = hexOf(typeHash(APPROVAL_TYPES, APPROVAL_PRIMARY_TYPE));
const twaTypeHash = hexOf(typeHash(TWA_TYPES, 'TransferWithAuthorization'));
note(`Approval domain separator ${approvalSeparator}`);
note(`USDC domain separator     ${usdcSeparator}`);
note(`Approval type hash        ${approvalTypeHash}`);
note(`TWA type hash             ${twaTypeHash}`);
expect('7.separate', 'the domains and the type hashes differ, so the digests differ', approvalSeparator !== usdcSeparator && approvalTypeHash !== twaTypeHash && hexOf(twaDigest) !== hexOf(prepared.digest));

// The smart account's approval signature, asked as a signature over the TWA digest.
const approvalSigA = signed['a-i'].sig.signature;
if (MODE === 'live') {
  const check = await verifyErc6492Signature(companyNode, wallet.account, twaDigest, approvalSigA);
  expect('7.not-twa', 'the account\'s isValidSignature rejects the approval signature for the TWA digest', !check.valid, JSON.stringify(check));
} else {
  const inner = unwrapErc6492Signature(approvalSigA).signature;
  const check = ecrecoverMatches(owner.address, kernelErc1271Digest(twaDigest, { chainId: SEPOLIA, account: wallet.account }), inner.slice(21));
  expect('7.not-twa', 'offline stand-in: the approval signature does not recover to the owner over the TWA digest', !check.valid, check.detail);
}
note('ERC-3009\'s transferWithAuthorization recomputes its own digest from from, to, value, validAfter, validBefore and nonce;');
note('a signature over any other digest cannot satisfy it, short of a keccak256 collision.');

sub('7.1', 'What the app\'s present summary code would show if this arrived as eth_signTypedData_v4');
const twaJson = JSON.stringify({
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    ...TWA_TYPES,
  },
  primaryType: 'TransferWithAuthorization',
  domain: { ...usdcDomain, chainId: String(SEPOLIA) },
  message: twaMessage,
});
try {
  parseTypedDataV4(twaJson, SEPOLIA_CAIP2);
  note('parseTypedDataV4 (app/src/wallet/walletconnect.ts) ACCEPTS it: nothing in the parser refuses an ERC-3009 authorization.');
} catch (error) {
  note(`parseTypedDataV4 refuses it: ${error.message}`);
}
const twaSummary = summarizeTypedData(
  { domain: usdcDomain, types: TWA_TYPES, primaryType: 'TransferWithAuthorization', message: twaMessage },
  { signer: wallet.account, nowSec: Math.floor(Date.now() / 1000), chainCaip2: SEPOLIA_CAIP2, trackedTokens: SEPOLIA_TOKENS, hidden: false },
);
note(`summarizeTypedData kind: "${twaSummary.kind}"`);
note(`title: "${twaSummary.title}"`);
note(`explanation: "${twaSummary.explanation}"`);
for (const row of twaSummary.rows) note(`   row  ${row.label}: ${row.value}`);
note(`warnings: ${twaSummary.warnings.length ? twaSummary.warnings.join(' | ') : '(none)'}; spenders: ${twaSummary.spenders.length ? twaSummary.spenders.join(', ') : '(none)'}`);
// Phase 30 found the generic card with no warning here, and recorded it as
// expectation 7.generic. Phase 31 item 1 (commit fbd1b26) gave the review an
// ERC-3009 summary, so the expectation now states the corrected behaviour.
expect(
  '7.summary',
  'the summary recognises the ERC-3009 authorization and warns that the signature moves tokens',
  twaSummary.kind === 'erc3009-transfer' && twaSummary.warnings.some((w) => /MOVES TOKENS/.test(w)),
);
results.twaSummary = twaSummary;

// ---------------------------------------------------------------------------
// Step 8: does Sepolia USDC have transferWithAuthorization(..., bytes signature)?
// ---------------------------------------------------------------------------

step(8, 'Probe for the next slice: transferWithAuthorization with a bytes signature on Sepolia USDC');
const SIG_VRS = 'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)';
const SIG_BYTES = 'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)';
const SIG_UNKNOWN = 'prototypeProbeNoSuchFunction(uint256)';
const selVrs = hexOf(selector(SIG_VRS));
const selBytes = hexOf(selector(SIG_BYTES));
const selUnknown = hexOf(selector(SIG_UNKNOWN));
note(`${SIG_VRS} -> ${selVrs}`);
note(`${SIG_BYTES} -> ${selBytes}`);
note(`${SIG_UNKNOWN} (control, no such function) -> ${selUnknown}`);
results.probe = { selectors: { vrs: selVrs, bytes: selBytes, unknown: selUnknown } };
if (MODE === 'offline') {
  note('Offline: the eth_call and code probes are not run.');
} else {
  const common = [
    { kind: 'address', value: wallet.account },
    { kind: 'address', value: PAYEE },
    { kind: 'uint256', value: 1n },
    { kind: 'uint256', value: 0n },
    { kind: 'uint256', value: (1n << 255n) },
    { kind: 'fixedBytes', value: keccak_256(utf8ToBytes('probe nonce')) },
  ];
  // The same junk signature with an authorizer that HAS code (the Kernel factory, which implements no
  // isValidSignature): if the bytes form treats contract authorizers differently, the revert changes.
  const contractFrom = KERNEL_V3_3.factory;
  const contractFromCode = await companyNode('eth_getCode', [contractFrom, 'latest']);
  note(`Authorizer with code for the fourth call: ${contractFrom} (Kernel factory, ${(contractFromCode.length - 2) / 2} bytes of code)`);
  const withContractFrom = [{ kind: 'address', value: contractFrom }, ...common.slice(1)];
  const calls = {
    vrs: encodeFunctionCall(SIG_VRS, [...common, { kind: 'uint256', value: 27n }, { kind: 'fixedBytes', value: new Uint8Array(32).fill(1) }, { kind: 'fixedBytes', value: new Uint8Array(32).fill(1) }]),
    bytes: encodeFunctionCall(SIG_BYTES, [...common, { kind: 'bytes', value: new Uint8Array(65).fill(1) }]),
    bytesContract: encodeFunctionCall(SIG_BYTES, [...withContractFrom, { kind: 'bytes', value: new Uint8Array(65).fill(1) }]),
    unknown: encodeFunctionCall(SIG_UNKNOWN, [{ kind: 'uint256', value: 1n }]),
  };
  note('Arguments: from = the undeployed account (no code), to = the payee, value 1, validAfter 0, validBefore 2^255, a fixed nonce;');
  note('Signatures are junk, nothing is signed: v, r, s form v = 27 and r, s = 32 bytes of 0x01; bytes form 65 bytes of 0x01.');
  const answers = {};
  for (const [name, data] of Object.entries(calls)) {
    const answer = await rawRpc('eth_call', [{ to: USDC_ADDRESS, data: hexOf(data) }, 'latest']);
    const revertData = typeof answer.error?.data === 'string' ? answer.error.data : answer.error?.data?.data;
    answers[name] = {
      result: answer.result,
      errorCode: answer.error?.code,
      errorMessage: answer.error?.message,
      revertData: revertData ?? null,
      decoded: revertData !== undefined && revertData !== null ? decodeRevertReason(revertData) : null,
    };
    note(
      `eth_call ${name.padEnd(13)}: ${answer.error ? `error ${answer.error.code} "${answer.error.message}", revert data ${revertData ?? '(none)'}${revertData ? ` = ${decodeRevertReason(revertData)}` : ''}` : `result ${short(answer.result, 80)}`}`,
    );
  }
  results.probe.ethCall = answers;

  // The token is a proxy: read its implementation from the two slots a proxy of this kind may use.
  const eip1967Slot = hexOf(toBytes(`0x${(BigInt(hexOf(keccak_256(utf8ToBytes('eip1967.proxy.implementation')))) - 1n).toString(16).padStart(64, '0')}`));
  const zosSlot = hexOf(keccak_256(utf8ToBytes('org.zeppelinos.proxy.implementation')));
  const proxyCode = await companyNode('eth_getCode', [USDC_ADDRESS, 'latest']);
  const slots = {};
  for (const [name, slot] of [['EIP-1967', eip1967Slot], ['zeppelinos', zosSlot]]) {
    const value = (await rawRpc('eth_getStorageAt', [USDC_ADDRESS, slot, 'latest'])).result;
    slots[name] = { slot, value };
    note(`storage slot ${name} (${slot.slice(0, 12)}...): ${value}`);
  }
  const implWord = Object.values(slots).map((s) => s.value).find((v) => v && BigInt(v) !== 0n);
  note(`Proxy code: ${(proxyCode.length - 2) / 2} bytes; contains PUSH4 of the bytes selector: ${proxyCode.toLowerCase().includes(`63${selBytes.slice(2)}`)}`);
  if (implWord) {
    const implementation = toChecksumAddress(toBytes(implWord).slice(12));
    const implCode = (await companyNode('eth_getCode', [implementation, 'latest'])).toLowerCase();
    const has = (sel) => implCode.includes(`63${sel.slice(2)}`);
    const hasAnywhere = (sel) => implCode.includes(sel.slice(2));
    note(`Implementation ${implementation}: ${(implCode.length - 2) / 2} bytes of code`);
    note(`   PUSH4 ${selVrs} (v, r, s form): ${has(selVrs)}; the four bytes anywhere: ${hasAnywhere(selVrs)}`);
    note(`   PUSH4 ${selBytes} (bytes form): ${has(selBytes)}; the four bytes anywhere: ${hasAnywhere(selBytes)}`);
    note(`   PUSH4 ${selUnknown} (control): ${has(selUnknown)}`);
    results.probe.implementation = { address: implementation, codeBytes: (implCode.length - 2) / 2, pushVrs: has(selVrs), pushBytes: has(selBytes), pushUnknown: has(selUnknown) };
  } else {
    note('Neither slot holds an implementation address; the code probe is not run.');
  }
  results.probe.slots = slots;
}

// ---------------------------------------------------------------------------
// Summary of findings
// ---------------------------------------------------------------------------

step(9, 'Summary of findings');
const findings = [];
const f = (text) => {
  findings.push(text);
  out(`   - ${text}`);
};
f(`Mode ${MODE}. ${results.checks.filter((c) => c.ok).length} of ${results.checks.length} expectations met.`);
f('The third-party client loaded directly from its pinned folder under Node\'s type stripping and ran entirely on the fetch it was given.');
f(`It accepted our own endpoint because it lies under the OpenAPI server URL (${API}/v1); it does not consult the description's paths.`);
f('parseOperation drops every operation member beyond the five defined ones (here "requires"), so a version 1.0 agent cannot see that a signature is wanted, and the company cannot tell it.');
f('Carrier (i), a separate header, passes through the client untouched. Carrier (ii), a hand-written Poppy-Approval with extra members, also passes, but only when the client\'s own `approval` option is NOT used: given both, the client overwrites the header and the signature is lost (step 4.6).');
f('The unmodified third-party company performed the exchange with the extra members present; its reader kept unknown string members and skipped byte-sequence members without failing.');
if (MODE === 'live') {
  const route = validA[0]?.route ?? 'none';
  f(`(a) ERC-1271: the company registered only the account id. It needed a Sepolia node (${[...new Set(validA.flatMap((v) => v.requests.map((c) => c.method)))].join(' and ')}), an ERC-6492 verifier and an EIP-712 hasher; route: ${route}; average ${avg(validA)} ms.`);
} else {
  f('(a) ERC-1271: offline, a local stand-in replaced the chain; it needed the owner address, which a real company would not have. The live run is the evidence for (a).');
}
f(`(b) Passkey: the company registered the public key, relying-party id and origin; no network; average ${avg(validB)} ms. The engine's checkWebAuthnAssertion does not check the relying party or origin, so the company had to.`);
const passed = (prefix) => results.checks.filter((c) => c.id.startsWith(prefix)).every((c) => c.ok);
f(
  passed('6.')
    ? 'Every negative control was refused by the company; the altered amount was shown to the user by the wallet as the lower amount before signing, which only the company\'s check caught.'
    : 'NOT every negative control was refused: see the UNEXPECTED lines of step 6.',
);
f(
  passed('7.separate') && passed('7.not-twa')
    ? 'The approval schema cannot be presented as an ERC-3009 authorization: different domain separator, different type hash; the account\'s check rejects the approval signature for the TWA digest.'
    : 'The separation of the approval from an ERC-3009 authorization did NOT hold as expected: see step 7.',
);
f(
  passed('7.summary')
    ? 'The typed-data summary now recognises an ERC-3009 TransferWithAuthorization and warns that the signature moves tokens (phase 31 item 1; phase 30 found a generic card with no warning here, the "Missing" of PA-A2). parseTypedDataV4 still accepts the request, as it should.'
    : 'The typed-data summary did not show the ERC-3009 card and its warning: see step 7.1.',
);
if (MODE === 'live' && results.probe.ethCall) {
  const p = results.probe;
  f(`USDC probe: v, r, s form -> ${p.ethCall.vrs.decoded ?? p.ethCall.vrs.errorMessage}; bytes form, authorizer without code -> ${p.ethCall.bytes.decoded ?? p.ethCall.bytes.errorMessage}; bytes form, authorizer with code -> ${p.ethCall.bytesContract.decoded ?? p.ethCall.bytesContract.errorMessage}; unknown selector -> ${p.ethCall.unknown.decoded ?? p.ethCall.unknown.errorMessage}; implementation PUSH4 of the bytes selector: ${p.implementation?.pushBytes}.`);
}
results.findings = findings;
results.finishedAt = new Date().toISOString();
results.failures = failures;
results.companyLog = company.log.map(({ method, url, headers, status }) => ({ method, url, headers, status }));

const runsDir = path.join(HERE, 'runs');
mkdirSync(runsDir, { recursive: true });
const outFile = path.join(runsDir, `approval-${MODE}-${results.startedAt.replace(/[:.]/g, '-')}.json`);
writeFileSync(
  outFile,
  JSON.stringify(results, (key, value) => (typeof value === 'bigint' ? value.toString() : value instanceof Uint8Array ? hexOf(value) : value), 2),
);
out('');
out(`Results written to ${path.relative(REPO_ROOT, outFile)}`);
out(failures === 0 ? 'ALL EXPECTATIONS MET' : `${failures} EXPECTATION(S) NOT MET`);
process.exit(failures === 0 ? 0 : 1);

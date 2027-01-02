// Phase 8 item 3 (app half): the passkey signer, entirely OFFLINE. Exercises
// the exact app modules (src/wallet/passkeys.ts, aa.ts) under Node's type
// stripping against fakes:
//  - a FAKE NATIVE LAYER standing in for react-native-passkeys 0.4.2: a
//    synthetic P-256 authenticator built on Node's own crypto (OpenSSL, an
//    implementation independent of the engine's noble code) that returns
//    WebAuthn-JSON-shaped results (base64url fields; attestationObject in
//    CBOR with a COSE_Key; clientDataJSON in the WebAuthn L3 section 5.8.1.1
//    order: type, challenge, origin, crossOrigin; DER signatures), in both
//    the Android shape (publicKey = DER SubjectPublicKeyInfo) and the
//    library's iOS shape (publicKey = raw 64-byte x||y);
//  - the feature gate (Expo Go / missing native module, the rpId
//    placeholder, reserved names) and app.json ↔ config/passkey.ts agreement;
//    the lazy-import rule for the native package;
//  - decoding: strict base64url, CBOR, authenticatorData, COSE → SEC1 (incl.
//    the WebAuthn L3 section 6.5.1.1 example key), the platform-key
//    cross-check, every refusal;
//  - eligibility, install calldata equal to the engine's passkeyInstallCall
//    and to an independent ethers encoding, ROOT-signed by the owner;
//  - a passkey-signed operation: passkey nonce key, envelope decoded by
//    ethers, assertion verified by the engine's checkWebAuthnAssertion AND
//    by an independent noble p256 verify AND by Node crypto; the owner key
//    is never used on that path;
//  - wrong challenge / reordered clientDataJSON / foreign credential /
//    foreign rpId refused BEFORE anything reaches the bundler;
//  - the ERC-1271 passkey signature for dApps;
//  - removal calldata (engine and ethers) and forgetting the credential;
//  - slice p33-15b: "Send again" through the passkey signer held to the
//    earlier operation's own nonce key and nonce (a lane-0 operation is
//    refused, as is a moved nonce), at the quote, before the prompt and at
//    the signing.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-passkeys.mjs
//
// Nothing is signed against a live chain and nothing is broadcast.
//
// Fixture: scripts/fixtures/webauthn-validator-v0.0.3.runtime.hex is the
// deployed runtime code of WebAuthnValidator v0.0.3
// (0x7ab16Ff354AcB328452F1D445b3Ddee9a91e9e69), as recorded by Sourcify for
// Sepolia (runtime "match"); this script checks its keccak256 against the
// engine's pinned KERNEL_WEBAUTHN_VALIDATOR.runtimeCodeHash before using it,
// so the fake node serves exactly the code the engine verifies on-chain.

import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as nodeSign, verify as nodeVerify } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  KERNEL_WEBAUTHN_VALIDATOR,
  P256_VERIFY_PRECOMPILE,
  checkWebAuthnAssertion,
  getUserOpHash,
  kernelErc1271Digest,
  passkeyInstallCall,
  passkeyUninstallCalls,
  selector,
  toBytes,
  toHex,
  webAuthnAuthenticatorIdHash,
  webAuthnMessageHash,
  webAuthnNonceKey,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
// noble from the repository root (the version the engine uses), as an
// independent verifier next to Node's crypto.
import { p256 } from '../../node_modules/@noble/curves/nist.js';
import { keccak_256 } from '../../node_modules/@noble/hashes/sha3.js';
import { AA_DEPOSIT_TOPUP_VERIFICATION_GAS, AA_GAS_ESTIMATE_MARGIN_PERCENT, AA_GAS_GREW_TITLE, AA_MAX_PROBE_VALUE_WEI, describeAaError, AA_QUOTE_ALREADY_USED, AaFeeRoseError, aaPreCheckedEstimateFor, aaQuoteHasPrePromptEstimate, addAaOperationSentListener, checkAaQuoteBeforeApproval, createAaClient, isImpossibleGasEstimateError, sendAa } from '../src/wallet/aa.ts';
import { PASSKEY_RP_ID, PASSKEY_RP_ID_PLACEHOLDER } from '../src/config/passkey.ts';
import {
  PASSKEYS_KEY,
  PASSKEY_7702_REFUSAL,
  PASSKEY_CANCELLED,
  PASSKEY_GATE_NOTE_NO_RP_ID,
  PASSKEY_NOT_OWNER_REFUSAL,
  PASSKEY_ONE_PER_ACCOUNT_REFUSAL,
  PASSKEY_SIMPLE_REFUSAL,
  PASSKEY_UNDEPLOYED_REFUSAL,
  PASSKEY_GAS_PADDING,
  base64UrlDecode,
  buildAssertionRequest,
  buildRegistrationRequest,
  classifyPasskeyState,
  coseEs256ToSec1,
  createPasskeyBundle,
  decodeAssertionResponse,
  decodeCbor,
  decodeRegistrationResponse,
  finalizePasskeyInstall,
  finalizePasskeyRemove,
  forgetPasskey,
  installPasskey,
  isConfiguredRpId,
  loadPasskeys,
  makePasskeyAssert,
  maxPasskeySendDetails,
  passkeyGate,
  passkeyRecordForOwner,
  passkeyTestCalls,
  preparePasskeyCalls,
  preparePasskeyInstall,
  preparePasskeyRemove,
  readPasskeyStatus,
  reconcilePasskeyRecord,
  registerPasskey,
  removePasskey,
  resetPasskeys,
  resolvePasskeyAccount,
  savePasskeyRecord,
  sendPasskeyCalls,
  signHashWithPasskey,
} from '../src/wallet/passkeys.ts';
import { KERNEL_ACCOUNT_0, OWNER_0, TEST_MNEMONIC, decodeKernelExecute, fakeKernelNode, fromRpcOp, memoryStore } from './fakes-kernel.mjs';
import { check, failed, mutantLoader, passed, writeModuleCopies } from './harness.mjs';
import { appSource, packageLoadRows } from './source-query.mjs';
import { en as EN_TABLE } from '../src/i18n/en.ts';
import { partsText, screenParts } from './screen-parts.mjs';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const PASSKEY_GATE_NOTE = EN_TABLE['passkey.gate.expoGoNoModule'];
const PASSKEY_GATE_NOTE_NO_MODULE = EN_TABLE['passkey.gate.expoGoNoModule'];

async function caught(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const abi = ethers.AbiCoder.defaultAbiCoder();
const sel = (s) => toHex(selector(s));
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const pad32 = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
const ZERO = '0x0000000000000000000000000000000000000000';
const b64u = (bytes) => Buffer.from(bytes).toString('base64url'); // Node's encoder, not the engine's
const sha256 = (bytes) => new Uint8Array(createHash('sha256').update(bytes).digest());

const RP_ID = 'wallet.shiba-test-domain.com'; // a syntactically real domain for the fakes; never contacted
// Passkeys are 'testnet-only' in the mainnet readiness table
// (src/config/readiness.ts, phase 9 item 6), so every flow here runs on
// Sepolia; the mainnet refusals are checked at the end and in
// check-readiness.mjs.
const CHAIN = 'eip155:11155111';
const CHAIN_ID = 11155111n;
const ACCOUNT = KERNEL_ACCOUNT_0;
const VALIDATOR = KERNEL_WEBAUTHN_VALIDATOR.address;

const seed = mnemonicToSeed(TEST_MNEMONIC);
const ownerKey = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);
let ownerSignCount = 0;
const owner = { ...ownerKey, sign: (h) => { ownerSignCount += 1; return ownerKey.sign(h); } };

// ---------------------------------------------------------------------------
// Minimal CBOR ENCODER (test side, independent of the app's decoder)
// ---------------------------------------------------------------------------
function cborHead(major, n) {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
function cbor(value) {
  if (typeof value === 'number') return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  if (typeof value === 'string') {
    const b = [...Buffer.from(value, 'utf8')];
    return [...cborHead(3, b.length), ...b];
  }
  if (value instanceof Uint8Array) return [...cborHead(2, value.length), ...value];
  if (Array.isArray(value)) return [...cborHead(4, value.length), ...value.flatMap(cbor)];
  if (value instanceof Map) return [...cborHead(5, value.size), ...[...value].flatMap(([k, v]) => [...cbor(k), ...cbor(v)])];
  throw new Error('cbor: unsupported');
}

// ---------------------------------------------------------------------------
// Fake native layer: a synthetic platform authenticator on Node crypto
// ---------------------------------------------------------------------------
function fakeAuthenticator({ platform = 'android', rpId = RP_ID } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = new Uint8Array(Buffer.from(jwk.x, 'base64url'));
  const y = new Uint8Array(Buffer.from(jwk.y, 'base64url'));
  const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }));
  const credentialId = new Uint8Array(randomBytes(20));
  const auth = {
    x, y, spki, credentialId, privateKey, publicKeyObject: publicKey,
    calls: { create: 0, get: 0 },
    // Behaviour switches for refusal tests.
    mode: 'normal',
    lastAssertion: null,
    lastRequest: null,
    counter: 0,
    async create(request) {
      auth.calls.create += 1;
      auth.lastRequest = request;
      const flags = 0x45 | 0x08; // UP | UV | AT | BE
      const cose = new Map([[1, 2], [3, auth.mode === 'rs256' ? -257 : -7], [-1, 1], [-2, x], [-3, y]]);
      const authData = new Uint8Array([
        ...sha256(Buffer.from(auth.mode === 'wrong-rp' ? 'evil.example.com' : request.rp.id)),
        auth.mode === 'no-uv' ? 0x41 : flags,
        0, 0, 0, 0,
        ...new Uint8Array(16),
        credentialId.length >> 8, credentialId.length & 0xff,
        ...(auth.mode === 'id-mismatch' ? new Uint8Array(20).fill(7) : credentialId),
        ...cbor(cose),
      ]);
      const attestationObject = new Uint8Array(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])));
      const clientDataJSON =
        `{"type":"webauthn.create","challenge":"${auth.mode === 'reg-challenge' ? b64u(new Uint8Array(32)) : request.challenge}",` +
        `"origin":"${platform === 'android' ? 'android:apk-key-hash:AAAA' : `https://${request.rp.id}`}"}`;
      const platformKey =
        auth.mode === 'key-mismatch'
          ? b64u(new Uint8Array(publicKeyOther().spki))
          : platform === 'android'
            ? b64u(spki)
            : platform === 'ios'
              ? b64u(new Uint8Array([...x, ...y]))
              : null;
      return {
        id: b64u(credentialId),
        rawId: b64u(credentialId),
        type: 'public-key',
        response: {
          clientDataJSON: b64u(Buffer.from(clientDataJSON, 'utf8')),
          attestationObject: b64u(attestationObject),
          publicKey: platformKey,
          publicKeyAlgorithm: platform === 'android' ? -7 : undefined,
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },
    async get(request) {
      auth.calls.get += 1;
      auth.lastRequest = request;
      if (auth.mode === 'cancel') throw new Error('UserCancelled');
      if (auth.mode === 'null') return null;
      const challengeText = auth.mode === 'wrong-challenge' ? b64u(sha256(Buffer.from('another operation'))) : request.challenge;
      const clientDataJSON =
        auth.mode === 'reordered'
          ? `{"challenge":"${challengeText}","type":"webauthn.get","origin":"https://${rpId}","crossOrigin":false}`
          : `{"type":"webauthn.get","challenge":"${challengeText}","origin":"https://${rpId}","crossOrigin":false}`;
      auth.counter += 1;
      const authenticatorData = new Uint8Array([
        ...sha256(Buffer.from(auth.mode === 'wrong-rp' ? 'evil.example.com' : request.rpId)),
        0x05,
        0, 0, 0, auth.counter,
      ]);
      const signed = new Uint8Array([...authenticatorData, ...sha256(Buffer.from(clientDataJSON, 'utf8'))]);
      const der = new Uint8Array(nodeSign('sha256', signed, privateKey)); // ASN.1 DER by default
      const id = auth.mode === 'foreign-cred' ? new Uint8Array(20).fill(9) : credentialId;
      const result = {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        response: {
          authenticatorData: b64u(authenticatorData),
          clientDataJSON: b64u(Buffer.from(clientDataJSON, 'utf8')),
          signature: b64u(der),
          userHandle: b64u(new Uint8Array(16)),
        },
        clientExtensionResults: {},
      };
      auth.lastAssertion = { authenticatorData, clientDataJSON, der, signed };
      return result;
    },
  };
  return auth;
}
let otherKeyCache = null;
function publicKeyOther() {
  if (!otherKeyCache) {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    otherKeyCache = { spki: publicKey.export({ type: 'spki', format: 'der' }) };
  }
  return otherKeyCache;
}

// ---------------------------------------------------------------------------
// Fake node: Kernel v3.3 + WebAuthnValidator v0.0.3 + P256VERIFY + getNonce
// ---------------------------------------------------------------------------
const VALIDATOR_CODE = readFileSync(new URL('./fixtures/webauthn-validator-v0.0.3.runtime.hex', import.meta.url), 'utf8').trim();
check(
  'fixture: runtime code keccak256 equals the engine-pinned WebAuthnValidator v0.0.3 hash',
  toHex(keccak_256(toBytes(VALIDATOR_CODE))) === KERNEL_WEBAUTHN_VALIDATOR.runtimeCodeHash && toBytes(VALIDATOR_CODE).length === 4739,
);

function fakePasskeyNode({ deployed = true, rootOwner = OWNER_0, precompile = true, chainIdHex = '0xaa36a7', delegated7702 = false } = {}) {
  const codeAt = delegated7702 ? { [ACCOUNT.toLowerCase()]: true } : {};
  const base = fakeKernelNode({ chainIdHex, deployedAccounts: deployed ? new Set([ACCOUNT]) : new Set(), codeAt });
  // `sequences` (slice p33-15b): the EntryPoint sequence per nonce key (0 when unset); a function is asked at every read.
  const state = { validationNonce: 0, hook: ZERO, executeAllowed: false, validNonceFrom: 0, key: null, sequences: new Map() };
  const calls = [];
  const vId = ('0x01' + VALIDATOR.slice(2)).toLowerCase();
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_getCode' && same(params[0], VALIDATOR)) return VALIDATOR_CODE;
    if (method === 'eth_getCode' && delegated7702 && same(params[0], ACCOUNT)) return '0xef0100' + KERNEL_V3_3.implementation.slice(2).toLowerCase();
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      const body = '0x' + data.slice(10);
      if (same(to, P256_VERIFY_PRECOMPILE)) {
        if (!precompile) return '0x';
        const input = toBytes(data);
        if (input.length !== 160) return '0x';
        const ok = p256.verify(input.slice(32, 96), input.slice(0, 32), new Uint8Array([4, ...input.slice(96)]), { prehash: false, lowS: false });
        return ok ? word(1) : '0x';
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('rootValidator()'))) {
        return '0x01' + KERNEL_V3_3.ecdsaValidator.slice(2).toLowerCase() + '0'.repeat(22);
      }
      if (same(to, KERNEL_V3_3.ecdsaValidator) && data.startsWith(sel('ecdsaValidatorStorage(address)'))) return pad32(rootOwner);
      if (same(to, ACCOUNT) && data.startsWith(sel('validationConfig(bytes21)'))) {
        const [id] = abi.decode(['bytes21'], body);
        const mine = id.toLowerCase() === vId;
        return abi.encode(['uint32', 'address'], [mine ? state.validationNonce : 0, mine ? state.hook : ZERO]);
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('isAllowedSelector(bytes21,bytes4)'))) {
        const [id, s] = abi.decode(['bytes21', 'bytes4'], body);
        return word(id.toLowerCase() === vId && s === sel('execute(bytes32,bytes)') && state.executeAllowed ? 1 : 0);
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('validNonceFrom()'))) return word(state.validNonceFrom);
      if (same(to, VALIDATOR) && data.startsWith(sel('webAuthnValidatorStorage(address)'))) {
        return abi.encode(['uint256', 'uint256'], state.key ? [state.key.x, state.key.y] : [0, 0]);
      }
      if (same(to, VALIDATOR) && data.startsWith(sel('isModuleType(uint256)'))) return word(1);
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        const [, key] = abi.decode(['address', 'uint192'], body);
        const seq = state.sequences.get(BigInt(key)) ?? 0n;
        return word((BigInt(key) << 64n) | (typeof seq === 'function' ? seq() : seq));
      }
    }
    return base(method, params);
  };
  transport.calls = calls;
  transport.state = state;
  transport.install = (key) => {
    state.validationNonce = 1;
    state.hook = '0x0000000000000000000000000000000000000001';
    state.executeAllowed = true;
    state.key = key;
  };
  transport.uninstall = () => {
    state.hook = ZERO;
    state.executeAllowed = false;
    state.key = null;
  };
  return transport;
}

/** Fake bundler returning the REAL userOpHash of what it receives; records everything. */
function hashingBundler({ receipt = { success: true, receipt: { transactionHash: '0x' + 'cd'.repeat(32) } } } = {}) {
  const calls = [];
  const transport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_supportedEntryPoints') return [ENTRYPOINT_V07];
    if (method === 'eth_estimateUserOperationGas') {
      transport.lastEstimated = params[0];
      // Phase 28 item 1: a zero burst when a check sets one (ZeroDev's Arbitrum Sepolia answer shape).
      if (transport.estimateOverride) return transport.estimateOverride;
      return { callGasLimit: '0x10000', verificationGasLimit: '0x20000', preVerificationGas: '0x30000' };
    }
    if (method === 'eth_sendUserOperation') {
      transport.lastOp = params[0];
      // An error answer, only when a check sets one (the operation still reached the bundler).
      if (transport.sendError) throw new Error(transport.sendError);
      return toHex(getUserOpHash(fromRpcOp(params[0]), ENTRYPOINT_V07, CHAIN_ID));
    }
    if (method === 'eth_getUserOperationReceipt') return receipt;
    // The lookup by hash, only when a check sets its answer.
    if (method === 'eth_getUserOperationByHash' && transport.lookupAnswer !== undefined) {
      transport.lookups.push(params[0]);
      return transport.lookupAnswer;
    }
    // A Pimlico-style fee floor, only when a check sets one.
    if (method === 'pimlico_getUserOperationGasPrice' && transport.floor != null) {
      return { standard: { maxPriorityFeePerGas: '0x' + transport.floor.toString(16) } };
    }
    throw new Error(`fake bundler: unexpected method ${method}`);
  };
  transport.calls = calls;
  transport.floor = null;
  transport.estimateOverride = null;
  transport.sendError = null;
  transport.lookupAnswer = undefined;
  transport.lookups = [];
  transport.sends = () => calls.filter((c) => c.method === 'eth_sendUserOperation').length;
  return transport;
}

function kernelBundle(node, bundler, accountType = 'kernel-v3.3') {
  return createAaClient({
    nodeUrl: 'https://node.invalid',
    bundlerUrl: 'https://bundler.invalid',
    factory: accountType === 'simple' ? '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985' : KERNEL_V3_3.factory,
    chainId: CHAIN_ID,
    accountIndex: 0,
    accountType,
    transportFor: (url) => (url.includes('bundler') ? bundler : node),
  });
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: feature gate (Expo Go, rpId placeholder)');
// ---------------------------------------------------------------------------
{
  check('config: the shipped rpId is the .invalid placeholder', PASSKEY_RP_ID === PASSKEY_RP_ID_PLACEHOLDER && PASSKEY_RP_ID.endsWith('.invalid'));
  const appJson = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  check('app.json ios.associatedDomains carries exactly webcredentials:<the configured rpId>',
    JSON.stringify(appJson.expo.ios.associatedDomains) === JSON.stringify([`webcredentials:${PASSKEY_RP_ID}`]));
  const g1 = passkeyGate({ rpId: PASSKEY_RP_ID, nativePresent: false, platformSupported: null });
  check('Expo Go (native module missing) → refused with the development-build note', !g1.ok && g1.kind === 'native-missing' && g1.reason === PASSKEY_GATE_NOTE);
  const g2 = passkeyGate({ rpId: PASSKEY_RP_ID, nativePresent: true, platformSupported: true });
  check('development build but rpId placeholder → refused with its OWN note (module present, domain missing)', !g2.ok && g2.kind === 'rp-id-unset' && g2.reason === PASSKEY_GATE_NOTE_NO_RP_ID && g2.reason !== PASSKEY_GATE_NOTE);
  check('the notes say "development build" and "rpId"', /development build/.test(PASSKEY_GATE_NOTE) && /rpId/.test(PASSKEY_GATE_NOTE) && /rpId/.test(PASSKEY_GATE_NOTE_NO_RP_ID));
  check('the development-build note never claims the module is missing', !/does not contain the native/.test(PASSKEY_GATE_NOTE_NO_RP_ID) && /contains the native passkey module/.test(PASSKEY_GATE_NOTE_NO_RP_ID));
  check('the Expo Go note names Expo Go as the reason', /Expo Go/.test(PASSKEY_GATE_NOTE_NO_MODULE));
  const g3 = passkeyGate({ rpId: RP_ID, nativePresent: true, platformSupported: false });
  check('unsupported device → refused', !g3.ok && g3.kind === 'unsupported');
  const g4 = passkeyGate({ rpId: RP_ID, nativePresent: true, platformSupported: true });
  check('native module + configured rpId + supported → open', g4.ok && g4.rpId === RP_ID);
  check('reserved / malformed rpIds refused (.invalid, .example, .test, .localhost, localhost, bare label, URL, uppercase)',
    ['x.invalid', 'wallet.example', 'a.test', 'a.localhost', 'localhost', 'wallet', 'https://wallet.com', 'Wallet.com', ''].every((r) => !isConfiguredRpId(r)));
  check('ordinary domains accepted', ['wallet.com', 'id.wallet.co.uk', 'shiba-wallet.app'].every(isConfiguredRpId));

  // The native package must only be loaded lazily, from one file, after the
  // optional-module check (it throws at evaluation where it is missing).
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
    }
  };
  walk(new URL('../src', import.meta.url).pathname);
  files.push(new URL('../App.tsx', import.meta.url).pathname, new URL('../index.ts', import.meta.url).pathname);
  const importers = files.filter((f) => /['"]react-native-passkeys['"]/.test(readFileSync(f, 'utf8')));
  check('react-native-passkeys is referenced by exactly one file (wallet/passkey-native.ts)',
    importers.length === 1 && importers[0].endsWith('src/wallet/passkey-native.ts'), importers.join(', '));
  const nativeSrc = readFileSync(new URL('../src/wallet/passkey-native.ts', import.meta.url), 'utf8');
  check('…and only through a dynamic import(), after requireOptionalNativeModule',
    !/^import[^;]*['"]react-native-passkeys['"]/m.test(nativeSrc) &&
      /await import\('react-native-passkeys'\)/.test(nativeSrc) &&
      nativeSrc.indexOf('requireOptionalNativeModule(NATIVE_MODULE_NAME)') !== -1 &&
      nativeSrc.indexOf('if (!preGate.ok) return') < nativeSrc.indexOf("await import('react-native-passkeys')"));
  const screenSrc = readFileSync(new URL('../src/screens/PasskeyScreen.tsx', import.meta.url), 'utf8');
  check('Passkey screen renders the gate reason before any passkey action', /gate && !gate\.ok/.test(screenSrc) && /gate\.reason/.test(screenSrc));
  // Phase 21 item 4: the test operation (outside Send) is announced to the
  // pending-operation registry exactly once, only after the bundler accepted
  // it: the one notifyAaOperationSent sits after the awaited sendPasskeyCalls
  // and before the catch, so a refused submit (which throws) never reaches it.
  const announceOk = (src) => {
    // Phase 28 item 1: the handler takes the pre-prompt guard's step (the pin changed in place).
    const start = src.indexOf('const onTest = async (step: PrePromptStep) => {');
    const end = src.indexOf('const onRemoveQuote = async', start);
    if (start < 0 || end < 0) return false;
    const body = src.slice(start, end);
    const sendAt = body.indexOf('await sendPasskeyCalls(t.pbundle, t.quote, {');
    const notifyAt = body.indexOf('notifyAaOperationSent({');
    const catchAt = body.indexOf('} catch (e) {');
    const literal = body.slice(notifyAt, body.indexOf('});', notifyAt));
    return (
      (src.match(/notifyAaOperationSent\(/g) ?? []).length === 1 &&
      sendAt >= 0 && notifyAt > sendAt && catchAt > notifyAt &&
      literal.includes('chain: t.pbundle.passkey.record.chain,') && literal.includes('userOpHash,') &&
      literal.includes('sender: t.quote.sender,') && literal.includes('owner: t.pbundle.passkey.record.owner,') &&
      literal.includes('bundler: t.pbundle.bundler,') && literal.includes("kind: 'other',") && literal.includes('resend: null,')
    );
  };
  check('Passkey screen: the test operation is announced exactly once, after the bundler accepted it, kind "other" (source)', announceOk(screenSrc));
  // Phase 28 item 1: the test operation runs under the pre-prompt guard, and the bundler's fee floor and the passkey
  // quote's estimate are checked (checkAaQuoteBeforeApproval) BEFORE sendPasskeyCalls (whose signing raises the passkey
  // prompt); the busy line names the estimate only when the quote has one; Approve and Back are disabled while it runs.
  const testGuardOk = (src) => {
    const start = src.indexOf('const onTest = async (step: PrePromptStep) => {');
    const end = src.indexOf('const onRemoveQuote = async', start);
    if (start < 0 || end < 0) return false;
    const body = src.slice(start, end);
    const stepAt = body.indexOf("step(aaQuoteHasPrePromptEstimate(t.quote) ? 'bundler' : 'final');");
    const checkAt = body.indexOf('await checkAaQuoteBeforeApproval(t.pbundle.bundler, t.quote);');
    const finalAt = body.indexOf("step('final');");
    const sendAt = body.indexOf('await sendPasskeyCalls(t.pbundle, t.quote, {');
    return (
      src.includes('const onTestTap = () => void prePrompt.guard.run((step) => onTest(step));') &&
      stepAt >= 0 && checkAt > stepAt && finalAt > checkAt && sendAt > finalAt &&
      src.includes("<Button title=\"Sign with passkey and send\" onPress={onTestTap} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />") &&
      !src.includes('onPress={() => void onTest()}')
    );
  };
  check('phase 28 item 1: the passkey test runs under the guard, the fee floor and estimate checked before sendPasskeyCalls (the passkey prompt), with the busy line (source)', testGuardOk(screenSrc));
  check('phase 28 item 1 (mutant): the check removed from the passkey test is caught',
    !testGuardOk(screenSrc.replace('      await checkAaQuoteBeforeApproval(t.pbundle.bundler, t.quote);\n', '')));
  check('phase 28 item 1 (mutant): the "final" step removed (the line would still name the estimate during the passkey prompt) is caught',
    !testGuardOk(screenSrc.replace("    step('final');\n    // No app-level biometric gate here", '    // No app-level biometric gate here')));
  const notifyBlock = /\n\s*notifyAaOperationSent\(\{[\s\S]*?\n\s*\}\);/;
  const noAnnounce = screenSrc.replace(notifyBlock, '');
  check('…mutant caught: the announcement removed', noAnnounce !== screenSrc && !announceOk(noAnnounce));
  const block = screenSrc.match(notifyBlock)?.[0] ?? '';
  // Pass p28-emu2: the call also takes gasEstimateSource from the result (the pin changed in place).
  const beforeSubmit = noAnnounce.replace('      const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(t.pbundle, t.quote, {', block + '\n      const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(t.pbundle, t.quote, {');
  check('…mutant caught: the announcement moved before the submit (would fire for a refused one)', beforeSubmit !== noAnnounce && !announceOk(beforeSubmit));
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: base64url, CBOR, COSE');
// ---------------------------------------------------------------------------
{
  let rt = true;
  for (let n = 0; n < 70; n++) {
    const b = new Uint8Array(randomBytes(n));
    const d = base64UrlDecode(b64u(b));
    if (Buffer.compare(Buffer.from(d), Buffer.from(b)) !== 0) rt = false;
  }
  check('base64url decode round-trips Node\'s encoder for lengths 0..69', rt);
  const bad = ['AQ==', 'A+8', 'A/8', 'AQ ', 'A', 'AB', '_w=='];
  check('refuses padding, + and /, whitespace, bad length, non-canonical trailing bits', bad.every((t) => { try { base64UrlDecode(t); return false; } catch { return true; } }));

  // WebAuthn L3 section 6.5.1.1 example ES256 key, CTAP2 canonical CBOR.
  const specX = '65eda5a12577c2bae829437fe338701a10aaa375e1bb5b5de108de439c08551d';
  const specY = '1e52ed75701163f7f9e40ddf9f341b3dc9ba860af7e0ca7ca7e9eecd0084d19c';
  const specCose = toBytes('0xa50102032620012158 20'.replace(/ /g, '') + specX + '225820' + specY);
  const parsed = coseEs256ToSec1(specCose);
  check('WebAuthn spec example COSE_Key → SEC1 04||x||y with the spec\'s coordinates',
    toHex(parsed.sec1) === '0x04' + specX + specY && parsed.publicKey.x === BigInt('0x' + specX));
  const k = new Map([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(32).fill(1)], [-3, new Uint8Array(32).fill(2)]]);
  check('COSE off-curve point refused (engine on-curve check)', (() => { try { coseEs256ToSec1(new Uint8Array(cbor(k))); return false; } catch { return true; } })());
  const rs = new Map([[1, 3], [3, -257], [-1, new Uint8Array(256)], [-2, new Uint8Array(3)]]);
  check('COSE RSA (RS256) key refused', (() => { try { coseEs256ToSec1(new Uint8Array(cbor(rs))); return false; } catch (e) { return /unexpected parameter|kty/.test(e.message); } })());
  const p384 = new Map([[1, 2], [3, -35], [-1, 2], [-2, new Uint8Array(48)], [-3, new Uint8Array(48)]]);
  check('COSE ES384 / P-384 key refused', (() => { try { coseEs256ToSec1(new Uint8Array(cbor(p384))); return false; } catch (e) { return /ES256/.test(e.message); } })());
  const extra = new Map([[1, 2], [2, new Uint8Array(4)], [3, -7], [-1, 1], [-2, toBytes('0x' + specX)], [-3, toBytes('0x' + specY)]]);
  check('COSE key with an extra optional parameter (kid) refused per WebAuthn 6.5.1', (() => { try { coseEs256ToSec1(new Uint8Array(cbor(extra))); return false; } catch { return true; } })());
  check('CBOR: indefinite length, tags, floats and duplicate keys refused',
    [[0x5f], [0xc0, 0x00], [0xfb, 0, 0, 0, 0, 0, 0, 0, 0], [0xa2, 0x01, 0x00, 0x01, 0x00]].every((b) => { try { decodeCbor(new Uint8Array(b)); return false; } catch { return true; } }));
  const nested = decodeCbor(new Uint8Array(cbor(new Map([['a', [1, -2, 'x', new Uint8Array([7])]]]))));
  check('CBOR: map / array / ints / text / bytes decode', nested.value.get('a')[1] === -2 && nested.value.get('a')[2] === 'x' && nested.value.get('a')[3][0] === 7);
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: registration decoding (Android SPKI, iOS raw x||y, absent)');
// ---------------------------------------------------------------------------
{
  for (const platform of ['android', 'ios', 'none']) {
    const auth = fakeAuthenticator({ platform });
    const challenge = new Uint8Array(randomBytes(32));
    const reg = await registerPasskey(auth, { rpId: RP_ID, challenge, userId: new Uint8Array(16).fill(3), userName: 'Account 1 · 0xB67b…9a42 · Ethereum' });
    check(`${platform}: public key equals the authenticator's (Node JWK x, y)`,
      reg.publicKey.x === BigInt(toHex(auth.x)) && reg.publicKey.y === BigInt(toHex(auth.y)) && toHex(reg.sec1) === toHex(new Uint8Array([4, ...auth.x, ...auth.y])));
    check(`${platform}: credential id and cross-check format`,
      toHex(reg.credentialId) === toHex(auth.credentialId) &&
        reg.platformPublicKeyFormat === (platform === 'android' ? 'spki' : platform === 'ios' ? 'raw-xy' : 'absent') &&
        reg.attestationFormat === 'none' && reg.backupEligible);
  }
  const auth = fakeAuthenticator();
  const challenge = new Uint8Array(randomBytes(32));
  await registerPasskey(auth, { rpId: RP_ID, challenge, userId: new Uint8Array(16), userName: 'n' });
  const req = auth.lastRequest;
  check('registration request: ES256 only, platform, resident key, UV required, attestation none, rp.id = rpId',
    req.pubKeyCredParams.length === 1 && req.pubKeyCredParams[0].alg === -7 && req.authenticatorSelection.userVerification === 'required' &&
      req.authenticatorSelection.authenticatorAttachment === 'platform' && req.authenticatorSelection.residentKey === 'required' &&
      req.attestation === 'none' && req.rp.id === RP_ID && req.challenge === b64u(challenge));
  const refusals = [
    ['wrong-rp', /different relying party/],
    ['no-uv', /user-verification/],
    ['id-mismatch', /differs from rawId/],
    ['key-mismatch', /differs from the one in the attestation/],
    ['rs256', /ES256/],
    ['reg-challenge', /challenge does not match/],
  ];
  for (const [mode, pattern] of refusals) {
    const a = fakeAuthenticator();
    a.mode = mode;
    const e = await caught(() => registerPasskey(a, { rpId: RP_ID, challenge, userId: new Uint8Array(16), userName: 'n' }));
    check(`registration refused: ${mode}`, e && pattern.test(e.message), e?.message);
  }
  check('null registration result → cancelled', (await caught(async () => decodeRegistrationResponse(null, { rpId: RP_ID, challenge })))?.message === PASSKEY_CANCELLED);
  check('registration request refuses a short challenge', (() => { try { buildRegistrationRequest({ rpId: RP_ID, challenge: new Uint8Array(8), userId: new Uint8Array(4), userName: 'n' }); return false; } catch { return true; } })());
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: assertion decoding and the engine contract');
// ---------------------------------------------------------------------------
let shared;
{
  const auth = fakeAuthenticator({ platform: 'ios' });
  const reg = await registerPasskey(auth, { rpId: RP_ID, challenge: new Uint8Array(randomBytes(32)), userId: new Uint8Array(16), userName: 'n' });
  const cred = { credentialId: reg.credentialIdB64, rpId: RP_ID };
  const assert = makePasskeyAssert(auth, cred);
  const challenge = sha256(Buffer.from('a user operation hash'));
  const a = await assert(challenge);
  const req = auth.lastRequest;
  check('assertion request: raw 32-byte challenge as base64url, only the registered credential, UV required, rpId',
    req.challenge === b64u(challenge) && req.allowCredentials.length === 1 && req.allowCredentials[0].id === reg.credentialIdB64 &&
      req.userVerification === 'required' && req.rpId === RP_ID);
  check('decoded assertion: exact authenticatorData, clientDataJSON string, DER signature, credential id',
    toHex(a.authenticatorData) === toHex(auth.lastAssertion.authenticatorData) && a.clientDataJSON === auth.lastAssertion.clientDataJSON &&
      toHex(a.signature) === toHex(auth.lastAssertion.der) && toHex(a.credentialId) === toHex(auth.credentialId));
  const parts = checkWebAuthnAssertion(a, challenge, { publicKey: reg.publicKey });
  check('engine checkWebAuthnAssertion accepts it against the registered key (responseTypeLocation 1)', parts.responseTypeLocation === 1n);
  const msg = webAuthnMessageHash(a.authenticatorData, a.clientDataJSON);
  check('engine message hash = sha256(authData || sha256(clientDataJSON)) computed with Node', toHex(msg) === toHex(sha256(auth.lastAssertion.signed)));
  check('independent noble p256 verify of the (low-s) signature', p256.verify(new Uint8Array([...toBytes(word(parts.r)), ...toBytes(word(parts.s))]), msg, reg.sec1, { prehash: false }));
  check('Node crypto verifies the DER signature', nodeVerify('sha256', auth.lastAssertion.signed, auth.publicKeyObject, Buffer.from(a.signature)));
  check('a 31-byte challenge is refused before the prompt', (await caught(() => assert(new Uint8Array(31)))) !== null && auth.calls.get === 1);

  for (const [mode, pattern] of [
    ['wrong-challenge', /challenge does not equal/],
    ['reordered', /must begin with/],
  ]) {
    auth.mode = mode;
    const x = await assert(challenge);
    const e = await caught(async () => checkWebAuthnAssertion(x, challenge, { publicKey: reg.publicKey }));
    check(`engine refuses a ${mode} assertion`, e && pattern.test(e.message), e?.message);
  }
  auth.mode = 'foreign-cred';
  check('a different credential is refused by the bridge', /different passkey/.test((await caught(() => assert(challenge)))?.message ?? ''));
  auth.mode = 'wrong-rp';
  check('a different rpIdHash is refused by the bridge', /different relying party/.test((await caught(() => assert(challenge)))?.message ?? ''));
  auth.mode = 'cancel';
  check('UserCancelled → plain cancel message', (await caught(() => assert(challenge)))?.message === PASSKEY_CANCELLED);
  auth.mode = 'null';
  check('null result → plain cancel message', (await caught(() => assert(challenge)))?.message === PASSKEY_CANCELLED);
  auth.mode = 'normal';
  check('clientDataJSON with invalid UTF-8 refused', (() => {
    try {
      decodeAssertionResponse({ rawId: reg.credentialIdB64, response: { authenticatorData: b64u(new Uint8Array([...sha256(Buffer.from(RP_ID)), 5, 0, 0, 0, 1])), clientDataJSON: b64u(new Uint8Array([0x7b, 0xff, 0x7d])), signature: b64u(new Uint8Array(8)) } }, cred);
      return false;
    } catch (e) { return /UTF-8/.test(e.message); }
  })());
  check('buildAssertionRequest refuses non-32-byte challenges', (() => { try { buildAssertionRequest(new Uint8Array(33), cred); return false; } catch { return true; } })());
  shared = { auth, reg };
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: eligibility');
// ---------------------------------------------------------------------------
{
  const r = await resolvePasskeyAccount(kernelBundle(fakePasskeyNode(), hashingBundler()), OWNER_0);
  check('deployed Kernel v3.3 owned by the wallet → eligible (engine-predicted address, no passkey yet)', r.ok && r.account === ACCOUNT && !r.state.installed);
  const und = await resolvePasskeyAccount(kernelBundle(fakePasskeyNode({ deployed: false }), hashingBundler()), OWNER_0);
  check('undeployed → plain refusal', !und.ok && und.reason === PASSKEY_UNDEPLOYED_REFUSAL);
  const simple = await resolvePasskeyAccount(kernelBundle(fakePasskeyNode(), hashingBundler(), 'simple'), OWNER_0);
  check('SimpleAccount → plain refusal', !simple.ok && simple.reason === PASSKEY_SIMPLE_REFUSAL);
  const k7702 = await resolvePasskeyAccount(kernelBundle(fakePasskeyNode(), hashingBundler(), 'kernel-7702'), OWNER_0);
  check('EIP-7702 upgrade → plain refusal', !k7702.ok && k7702.reason === PASSKEY_7702_REFUSAL);
  const foreign = await resolvePasskeyAccount(kernelBundle(fakePasskeyNode({ rootOwner: '0x000000000000000000000000000000000000bEEF' }), hashingBundler()), OWNER_0);
  check('another current owner → plain refusal', !foreign.ok && foreign.reason === PASSKEY_NOT_OWNER_REFUSAL);
  const wrongChain = await resolvePasskeyAccount(kernelBundle(fakePasskeyNode({ chainIdHex: '0x1' }), hashingBundler()), OWNER_0);
  check('endpoint on another chain → refusal naming both chain ids', !wrongChain.ok && /11155111/.test(wrongChain.reason) && /\b1\b/.test(wrongChain.reason), wrongChain.reason);
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: install (root-signed) and the credential record');
// ---------------------------------------------------------------------------
const store = memoryStore();
let record;
const node = fakePasskeyNode();
const bundler = hashingBundler();
const bundle = kernelBundle(node, bundler);
{
  const { reg } = shared;
  const plan = await preparePasskeyInstall(bundle, OWNER_0, ACCOUNT, reg);
  const engineCall = passkeyInstallCall(ACCOUNT, reg.publicKey, webAuthnAuthenticatorIdHash(reg.credentialId));
  check('install quote = exactly the engine passkeyInstallCall (self-call, value 0)',
    plan.quote.calls.length === 1 && same(plan.quote.calls[0].to, ACCOUNT) && plan.quote.calls[0].value === 0n && toHex(plan.quote.calls[0].data) === toHex(engineCall.data));
  // Independent encoding: installModule(1, validator, address(0) || abi.encode(validatorData, 0x, execute selector)).
  const validatorData = abi.encode(['tuple(uint256,uint256)', 'bytes32'], [[reg.publicKey.x, reg.publicKey.y], ethers.keccak256(reg.credentialId)]);
  const initData = ethers.concat([ZERO, abi.encode(['bytes', 'bytes', 'bytes'], [validatorData, '0x', sel('execute(bytes32,bytes)')])]);
  const iface = new ethers.Interface(['function installModule(uint256 moduleType, address module, bytes initData)']);
  check('install calldata = ethers installModule(1, validator, 0x00…00 || abi.encode(validatorData, 0x, execute))',
    toHex(engineCall.data) === iface.encodeFunctionData('installModule', [1, VALIDATOR, initData]));
  check('precompile detected through the fake 0x100 (noble verify) → usePrecompiled', plan.usePrecompiled === true);
  const noPre = await preparePasskeyInstall(kernelBundle(fakePasskeyNode({ precompile: false }), hashingBundler()), OWNER_0, ACCOUNT, reg);
  check('no precompile → Daimo path (usePrecompiled false)', noPre.usePrecompiled === false);
  check('validator code verified (eth_getCode of the pinned validator was read)', node.calls.some((c) => c.method === 'eth_getCode' && same(c.params[0], VALIDATOR)));

  const signsBefore = ownerSignCount;
  const result = await installPasskey({
    plan,
    registration: reg,
    chain: CHAIN,
    account: ACCOUNT,
    owner: OWNER_0,
    accountIndex: 0,
    rpId: RP_ID,
    store,
    submit: async (q) => {
      check('credential record saved BEFORE submission (status installing)', (await loadPasskeys(store)).records[0]?.localStatus === 'installing');
      return sendAa(bundle, owner, q);
    },
  });
  record = result.record;
  const op = fromRpcOp(bundler.lastOp);
  const decoded = decodeKernelExecute(op.callData);
  check('submitted op executes exactly the install call (decoded by ethers)', decoded.calls.length === 1 && decoded.calls[0].data === toHex(engineCall.data) && same(decoded.calls[0].to, ACCOUNT));
  const hash = getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID);
  check('install op is ROOT-signed: ethers recovers the owner EOA; nonce key 0',
    same(ethers.recoverAddress(ethers.hashMessage(hash), toHex(op.signature)), OWNER_0) && op.nonce >> 64n === 0n && ownerSignCount === signsBefore + 1);
  const raw = store._map.get(PASSKEYS_KEY);
  const stored = JSON.parse(raw).records[`${CHAIN}|${ACCOUNT.toLowerCase()}`];
  check('record holds only public data (credential id, rpId, public key, validator, precompile flag, hashes)',
    Object.keys(stored).sort().join(',') ===
      'account,accountIndex,backupEligible,chain,createdAt,credentialId,installUserOpHash,localStatus,owner,publicKey,removeUserOpHash,rpId,usePrecompiled,validator' &&
      stored.credentialId === reg.credentialIdB64 && stored.rpId === RP_ID && stored.validator === VALIDATOR && stored.usePrecompiled === true);
  node.install(reg.publicKey);
  const fin = await finalizePasskeyInstall(bundle, record, store, { timeoutMs: 10, pollMs: 1 });
  record = fin.record;
  check('after inclusion + read-back the record is installed and the status active', record.localStatus === 'installed' && fin.status.kind === 'active');
  check('second install refused: one passkey per account', (await caught(() => preparePasskeyInstall(bundle, OWNER_0, ACCOUNT, reg)))?.message === PASSKEY_ONE_PER_ACCOUNT_REFUSAL);
  check('lookup by owner finds the record', (await passkeyRecordForOwner(CHAIN, OWNER_0, store))?.account === ACCOUNT);
  const stale = memoryStore();
  await savePasskeyRecord({ ...record, localStatus: 'installing' }, stale);
  const rec = await reconcilePasskeyRecord(node, { ...record, localStatus: 'installing' }, stale);
  check('reconcile: an "installing" record whose key the chain shows becomes installed',
    rec.record.localStatus === 'installed' && (await loadPasskeys(stale)).records[0].localStatus === 'installed');
  const other = await reconcilePasskeyRecord(fakePasskeyNode(), { ...record, localStatus: 'installing' }, stale);
  check('reconcile: nothing changes while the chain shows no passkey', other.record.localStatus === 'installing' && other.status.kind === 'none');
  check('a tampered quote is refused before submit', /not the passkey install/.test((await caught(() => installPasskey({
    plan: { ...plan, quote: { ...plan.quote, calls: [{ ...plan.quote.calls[0], to: '0x000000000000000000000000000000000000dEaD' }] } },
    registration: reg, chain: CHAIN, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, rpId: RP_ID, store: memoryStore(), submit: async () => ({ userOpHash: '0x' + '11'.repeat(32) }),
  })))?.message ?? ''));
  check('install refuses the placeholder rpId', (await caught(() => installPasskey({
    plan, registration: reg, chain: CHAIN, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, rpId: PASSKEY_RP_ID_PLACEHOLDER, store: memoryStore(), submit: async () => ({ userOpHash: '0x' + '11'.repeat(32) }),
  })))?.message === PASSKEY_GATE_NOTE);
  const failing = memoryStore();
  await caught(() => installPasskey({ plan, registration: reg, chain: CHAIN, account: ACCOUNT, owner: OWNER_0, accountIndex: 0, rpId: RP_ID, store: failing, submit: async () => { throw new Error('RPC error -32500: AA23'); } }));
  check('bundler refusal leaves a "failed" record (on-chain status decides)', (await loadPasskeys(failing)).records[0]?.localStatus === 'failed');
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: passkey-signed operation (the owner key is never used)');
// ---------------------------------------------------------------------------
{
  const { auth } = shared;
  auth.mode = 'normal';
  const signsBefore = ownerSignCount;
  const pbundle = createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
  const calls = passkeyTestCalls(record);
  check('test operation = one zero-value call to the owner EOA', calls.length === 1 && same(calls[0].to, OWNER_0) && calls[0].value === 0n && calls[0].data.length === 0);
  const sendsBefore = bundler.sends();
  const getsBefore = auth.calls.get;
  const quote = await preparePasskeyCalls(pbundle, calls);
  check('quote: same smart account, passkey flag, no prompt yet', quote.passkey === true && quote.sender === ACCOUNT && auth.calls.get === getsBefore);
  const est = fromRpcOp(bundler.lastEstimated);
  check('estimate used the passkey nonce key and the engine stub with usePrecompiled = true',
    est.nonce >> 64n === webAuthnNonceKey() && abi.decode(['bytes', 'string', 'uint256', 'uint256', 'uint256', 'bool'], toHex(est.signature))[5] === true);
  // The fake node answers the EntryPoint deposit read with a zero word, so
  // the deposit is below the prefund and the top-up headroom applies: the
  // quote is the padded estimate plus the headroom, in the engine's order.
  check('deposit top-up headroom applied to the quote (fake deposit below the prefund)',
    quote.depositTopUpHeadroom === AA_DEPOSIT_TOPUP_VERIFICATION_GAS);
  // Phase 29 item 1 (a): the padded limits total 65,536 + 184,179 + 226,099 =
  // 475,814 gas; the displayed fee adds the 1 % margin (4,758.14, rounded up
  // to 4,759) on top of the padding.
  const PK_TOTAL = 0x10000n + (0x20000n * 110n) / 100n + AA_DEPOSIT_TOPUP_VERIFICATION_GAS + (0x30000n * 115n) / 100n;
  check('gas padding applied to the quote (verification ×1.10 plus the headroom, preVerification ×1.15), and the fee = (padded limits + the 1 % margin) × max fee',
    quote.verificationGasLimit === (0x20000n * BigInt(PASSKEY_GAS_PADDING.verification)) / 100n + AA_DEPOSIT_TOPUP_VERIFICATION_GAS &&
      quote.preVerificationGas === (0x30000n * BigInt(PASSKEY_GAS_PADDING.preVerification)) / 100n &&
      PK_TOTAL === 475_814n && quote.gasMargin?.estimateGasTotal === PK_TOTAL && quote.gasMargin?.margin === 4_759n &&
      quote.gasMargin?.percent === AA_GAS_ESTIMATE_MARGIN_PERCENT &&
      quote.fee === (PK_TOTAL + 4_759n) * quote.maxFeePerGas && quote.total === quote.amount + quote.fee);
  check('sendAa (owner path) refuses a passkey quote', /passkey signer/.test((await caught(() => sendAa(bundle, owner, quote)))?.message ?? ''));

  // Phase 21 item 4: sendPasskeyCalls announces nothing itself (the Passkey
  // screen's test operation announces once after it returns; the Send
  // screen records its own). Counted here through the real listener API.
  const passkeyOpEvents = [];
  const offPasskeyOpEvents = addAaOperationSentListener((e) => passkeyOpEvents.push(e));
  const { userOpHash, signature } = await sendPasskeyCalls(pbundle, quote);
  check('sendPasskeyCalls itself announces nothing (the caller announces exactly once)', passkeyOpEvents.length === 0, String(passkeyOpEvents.length));
  const op = fromRpcOp(bundler.lastOp);
  const hash = getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID);
  check('one prompt, one submission, bundler hash = recomputed userOpHash', auth.calls.get === getsBefore + 1 && bundler.sends() === sendsBefore + 1 && userOpHash === toHex(hash));
  check('submitted op: sender = the smart account, nonce key = webAuthnNonceKey(validator), no factory',
    op.sender === ACCOUNT && op.nonce >> 64n === webAuthnNonceKey(VALIDATOR) && !op.factory);
  check('submitted gas = estimate padded the same way as the quote',
    op.verificationGasLimit === quote.verificationGasLimit && op.preVerificationGas === quote.preVerificationGas);
  const [authData, cdj, location, r, s, usePre] = abi.decode(['bytes', 'string', 'uint256', 'uint256', 'uint256', 'bool'], toHex(op.signature));
  check('envelope decoded by ethers: authData / clientDataJSON as signed, responseTypeLocation 1, usePrecompiled true',
    authData === toHex(auth.lastAssertion.authenticatorData) && cdj === auth.lastAssertion.clientDataJSON && location === 1n && usePre === true);
  check('clientDataJSON starts with {"type":"webauthn.get","challenge":"<base64url(userOpHash)>" (offset 23)',
    cdj.startsWith(`{"type":"webauthn.get","challenge":"${b64u(hash)}"`) && cdj.indexOf(b64u(hash)) === 36 && cdj.indexOf('"challenge"') === 23);
  check('engine checkWebAuthnAssertion accepts the submitted assertion for this userOpHash', (() => {
    try { checkWebAuthnAssertion({ authenticatorData: toBytes(authData), clientDataJSON: cdj, signature: auth.lastAssertion.der }, hash, { publicKey: { x: BigInt(record.publicKey.x), y: BigInt(record.publicKey.y) } }); return true; } catch { return false; }
  })());
  const msg = sha256(new Uint8Array([...toBytes(authData), ...sha256(Buffer.from(cdj, 'utf8'))]));
  const pub = new Uint8Array([4, ...toBytes(record.publicKey.x), ...toBytes(record.publicKey.y)]);
  check('independent noble p256 verify of the envelope (r, s) — low s as the validator requires',
    s <= p256.Point.Fn.ORDER / 2n && p256.verify(new Uint8Array([...toBytes(word(r)), ...toBytes(word(s))]), msg, pub, { prehash: false }));
  check('Node crypto verifies the authenticator\'s DER signature over the same data',
    nodeVerify('sha256', new Uint8Array([...toBytes(authData), ...sha256(Buffer.from(cdj, 'utf8'))]), createPublicKey({ key: Buffer.from(auth.spki), format: 'der', type: 'spki' }), Buffer.from(auth.lastAssertion.der)));
  check('sendPasskeyCalls returns the envelope that went on the wire (the client\'s signed userOp)', signature && toHex(signature) === toHex(op.signature));
  check('no transport routing: the passkey bundle uses the base node and bundler as they are',
    pbundle.node === bundle.node && pbundle.bundler === bundle.bundler);
  check('the bundle spec forwards the engine nonce key (getNonceKey = webAuthnNonceKey(validator))',
    typeof pbundle.spec.getNonceKey === 'function' && pbundle.spec.getNonceKey() === webAuthnNonceKey(VALIDATOR));
  {
    const getsNow = auth.calls.get;
    const e = await caught(() => pbundle.spec.signUserOpHash(pbundle.passkey.spec.signer, hash));
    check('the bundle spec refuses to sign a bare hash (no operation context), with no prompt',
      e && /bare hash/.test(e.message) && auth.calls.get === getsNow, e?.message);
    const e2 = await caught(() => pbundle.spec.signUserOpHash(pbundle.passkey.spec.signer, hash, {
      userOp: { ...op, factory: KERNEL_V3_3.factory, factoryData: new Uint8Array([1]) }, entryPoint: ENTRYPOINT_V07, chainId: CHAIN_ID,
    }));
    check('the bundle spec refuses an operation that would deploy the account, with no prompt',
      e2 && /cannot deploy/.test(e2.message) && auth.calls.get === getsNow, e2?.message);
  }
  check('the OWNER key was never used on the passkey path', ownerSignCount === signsBefore);
  const passkeysSrc = readFileSync(new URL('../src/wallet/passkeys.ts', import.meta.url), 'utf8');
  check('passkeys.ts has no route to the owner key (no signWith, mnemonic, storage or secure-store import)',
    !/signWith\s*\(|loadMnemonic|from '\.\/storage|expo-secure-store/.test(passkeysSrc));

  // Refusals BEFORE anything reaches the bundler.
  for (const [mode, pattern] of [
    ['wrong-challenge', /challenge does not equal/],
    ['reordered', /must begin with/],
    ['foreign-cred', /different passkey/],
    ['cancel', /cancelled/],
  ]) {
    auth.mode = mode;
    const before = bundler.sends();
    const q = await preparePasskeyCalls(pbundle, calls);
    const e = await caught(() => sendPasskeyCalls(pbundle, q));
    check(`${mode}: refused, nothing submitted`, e && pattern.test(e.message) && bundler.sends() === before, e?.message);
  }
  auth.mode = 'normal';
  // Send-time fee rules (aa.ts sendAa's, all before the passkey prompt).
  {
    const before = bundler.sends();
    const getsNow = auth.calls.get;
    const reused = await caught(() => sendPasskeyCalls(pbundle, quote));
    check('the already-submitted quote is refused, with no prompt and nothing submitted',
      reused?.message === AA_QUOTE_ALREADY_USED && auth.calls.get === getsNow && bundler.sends() === before, reused?.message);
    const q = await preparePasskeyCalls(pbundle, calls);
    bundler.floor = q.maxPriorityFeePerGas + 1n;
    const rose = await caught(() => sendPasskeyCalls(pbundle, q));
    bundler.floor = null;
    check('a bundler fee floor above the quoted priority fee: AaFeeRoseError BEFORE the passkey prompt, nothing submitted',
      rose instanceof AaFeeRoseError && auth.calls.get === getsNow && bundler.sends() === before, rose?.message);
  }
  check('no refused passkey submit announced anything (zero events across every refusal above)', passkeyOpEvents.length === 0, String(passkeyOpEvents.length));
  offPasskeyOpEvents();

  // Slice p29-G: the passkey signs on its own lane (the passkey validator's
  // nonce key); an earlier operation of this phone still waiting on that
  // lane refuses the next one before the passkey prompt, at the check before
  // approval (the lane carried to the passkey quote) and at sendPasskeyCalls.
  // A record on the root lane does not block the passkey's lane.
  {
    const aaMod = await import('../src/wallet/aa.ts');
    const pendingMod = await import('../src/wallet/pending-transactions.ts');
    const PKEY = 'shiba-wallet.pending-tx.v1';
    const seededOn = (key) => {
      const map = new Map([[PKEY, JSON.stringify({ version: 1, records: [{ kind: 'userop', chain: CHAIN, userOpHash: '0x' + 'e2'.repeat(32), sender: ACCOUNT.toLowerCase(), owner: OWNER_0.toLowerCase(), sentAt: Date.now() - 1000, resend: null, origin: 'send', nonceKey: key.toString(), nonce: ((key << 64n) | (1n << 62n)).toString() }] })]]);
      return { getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
    };
    const q = await preparePasskeyCalls(pbundle, calls);
    check('slice p29-G: the passkey quote carries the passkey\'s own lane (its nonce key)', aaMod.aaQuoteLane(q)?.key === webAuthnNonceKey() && same(aaMod.aaQuoteLane(q)?.sender ?? '', ACCOUNT));
    const offPk = aaMod.addAaBroadcastRecorder(pendingMod.pendingUserOpBroadcastRecorder(seededOn(webAuthnNonceKey())));
    const before = bundler.sends();
    const getsNow = auth.calls.get;
    const atCheck = await caught(() => aaMod.checkAaQuoteBeforeApproval(pbundle.bundler, q));
    const atSend = await caught(() => sendPasskeyCalls(pbundle, q));
    offPk();
    check('slice p29-G: an earlier operation waiting on the passkey lane refuses at the check before approval and at sendPasskeyCalls, no prompt, nothing submitted',
      aaMod.isAaLaneBusyError(atCheck) && aaMod.isAaLaneBusyError(atSend) && auth.calls.get === getsNow && bundler.sends() === before, `${atCheck?.message} / ${atSend?.message}`);
    const offRoot = aaMod.addAaBroadcastRecorder(pendingMod.pendingUserOpBroadcastRecorder(seededOn(0n)));
    const rootOnly = await caught(() => aaMod.checkAaQuoteBeforeApproval(pbundle.bundler, q));
    offRoot();
    check('slice p29-G: a record waiting on the root lane does not block the passkey\'s lane', !aaMod.isAaLaneBusyError(rootOnly), rootOnly?.message);
  }

  // The lane decision the funnel requires (aa.ts AaLaneDecision, submitWithPendingRecord) on the passkey path.
  // MUTANTS, each with a fresh copy of aa.ts (with the files it re-exports) and a copy of passkeys.ts importing it:
  //  - the guard removed from the funnel (assertAaLaneFree issues a decision whatever the verdict): the waiting
  //    operation above no longer refuses at the check before approval nor at sendPasskeyCalls;
  //  - sendPasskeyCalls without its guard, handing the funnel a decision of its own: with `listAs` the funnel
  //    refuses it even on a free lane; without `listAs` (no funnel) the waiting operation is no longer refused.
  // A mutant that cannot be built is one FAIL line naming it.
  {
    const pendingMod = await import('../src/wallet/pending-transactions.ts');
    const { en } = await import('../src/i18n/en.ts');
    const PKEY = 'shiba-wallet.pending-tx.v1';
    const seededOn = (key) => {
      const map = new Map([[PKEY, JSON.stringify({ version: 1, records: [{ kind: 'userop', chain: CHAIN, userOpHash: '0x' + 'e2'.repeat(32), sender: ACCOUNT.toLowerCase(), owner: OWNER_0.toLowerCase(), sentAt: Date.now() - 1000, resend: null, origin: 'send', nonceKey: key.toString(), nonce: ((key << 64n) | (1n << 62n)).toString() }] })]]);
      return { getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
    };
    const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const LDIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-passkeys-lane-${process.pid}`);
    process.on('exit', () => rmSync(LDIR, { recursive: true, force: true }));
    let made = 0;
    const copies = async (aaPairs, pkPairs) => {
      made += 1;
      const aaUrl = writeModuleCopies({ root: ROOT, dir: LDIR, prefix: `l${made}`, rel: 'src/wallet/aa.ts', pairs: aaPairs }).url;
      const pkUrl = writeModuleCopies({ root: ROOT, dir: LDIR, prefix: `l${made}`, rel: 'src/wallet/passkeys.ts', pairs: pkPairs, links: { './aa.ts': aaUrl } }).url;
      return { mAa: await import(aaUrl), mPk: await import(pkUrl) };
    };
    const block = async (name, run) => {
      try {
        await run();
      } catch (e) {
        check(`${name}: the mutant could be built and its checks run`, false, String(e && e.message));
      }
    };
    /** The waiting-operation scenario of slice p29-G on the copies: the answers at the check before approval and at sendPasskeyCalls (without listAs). */
    const waiting = async ({ mAa, mPk }) => {
      const mb = mPk.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
      const mq = await mPk.preparePasskeyCalls(mb, calls);
      const off = mAa.addAaBroadcastRecorder(pendingMod.pendingUserOpBroadcastRecorder(seededOn(webAuthnNonceKey())));
      const before = bundler.sends();
      try {
        const atCheck = await caught(() => mAa.checkAaQuoteBeforeApproval(mb.bundler, mq));
        const atSend = await caught(() => mPk.sendPasskeyCalls(mb, mq));
        return { atCheck, atSend, busyAtCheck: mAa.isAaLaneBusyError(atCheck), busyAtSend: mAa.isAaLaneBusyError(atSend), sent: bundler.sends() - before };
      } finally {
        off();
      }
    };
    /** A free passkey lane, sendPasskeyCalls with `listAs` (through the funnel): its answer and what reached the bundler. */
    const freeWithListAs = async ({ mPk }) => {
      const listAs = { chain: CHAIN, sender: ACCOUNT, owner: OWNER_0, bundler, kind: 'other', resend: null };
      const mb = mPk.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
      const mq = await mPk.preparePasskeyCalls(mb, calls);
      const before = bundler.sends();
      const getsNow = auth.calls.get;
      const e = await caught(() => mPk.sendPasskeyCalls(mb, mq, listAs));
      return { e, sent: bundler.sends() - before, prompts: auth.calls.get - getsNow };
    };
    const GUARD_VERDICT = "  if (verdict.kind !== 'free') {\n";
    const PK_GUARD = '  const laneDecision = await assertAaLaneFree(aaLaneOf(bundle, bundle.passkey.spec.signer, quote.sender));\n';
    const PK_FORGED = '  const laneDecision = { chain: eip155Caip2(bundle.chainId), sender: quote.sender, key: aaLaneOf(bundle, bundle.passkey.spec.signer, quote.sender).key, droppedOnLane: [] };\n';
    await block('the passkey scenarios on unchanged copies', async () => {
      const control = await copies([], []);
      const w = await waiting(control);
      check('(the passkey scenarios on unchanged copies of aa.ts and passkeys.ts: the waiting operation refuses at both points, nothing sent)',
        w.busyAtCheck && w.busyAtSend && w.sent === 0, `${w.atCheck?.message} / ${w.atSend?.message}`);
      const f = await freeWithListAs(control);
      check('(…and on a free lane, sendPasskeyCalls with listAs goes through the funnel: sent once)', f.e === null && f.sent === 1, f.e?.message);
    });
    await block('MUTANT (the guard removed from the funnel) on the passkey path', async () => {
      const w = await waiting(await copies([[GUARD_VERDICT, '  if (false) {\n']], []));
      check('MUTANT (the guard removed from the funnel) is caught on the passkey path: "slice p29-G: an earlier operation waiting on the passkey lane refuses at the check before approval and at sendPasskeyCalls" fails (neither point refuses)',
        !w.busyAtCheck && !w.busyAtSend && w.atCheck === null, `${w.atCheck?.message} / ${w.atSend?.message}`);
    });
    await block('MUTANT (sendPasskeyCalls without its guard, a decision of its own)', async () => {
      const m = await copies([], [[PK_GUARD, PK_FORGED]]);
      const f = await freeWithListAs(m);
      check('MUTANT (sendPasskeyCalls without its guard, handing the funnel a decision of its own) is caught with listAs: the funnel refuses it on a free lane (aa.lanes.wrongPlace) before the passkey prompt, nothing sent',
        f.e?.message === en['aa.lanes.wrongPlace'] && f.sent === 0 && f.prompts === 0, f.e?.message);
      const w = await waiting(m);
      check('MUTANT (sendPasskeyCalls without its guard) is caught without listAs: "slice p29-G: … refuses … at sendPasskeyCalls" fails (the operation goes out while the earlier one waits)',
        w.busyAtCheck && !w.busyAtSend && w.sent === 1, `${w.atCheck?.message} / ${w.atSend?.message}`);
    });
  }

  // Phase 28 item 1: the passkey quote carries the pre-prompt estimate of its
  // own stub operation (passkeys.ts preparePasskeyCalls → aa.ts
  // carryPrePromptEstimate), so checkAaQuoteBeforeApproval refuses a zero
  // burst before the passkey prompt, and sendPasskeyCalls hands the passing
  // estimate to the engine as the stand-in for an impossible send-time answer.
  {
    const ZERO_EST = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0xdae9' };
    const estimatesNow = () => bundler.calls.filter((c) => c.method === 'eth_estimateUserOperationGas').length;
    const q = await preparePasskeyCalls(pbundle, calls);
    check('phase 28 item 1: the passkey quote carries a pre-prompt estimate (the busy line may name it)', aaQuoteHasPrePromptEstimate(q) === true);
    const getsNow = auth.calls.get;
    const at = estimatesNow();
    await checkAaQuoteBeforeApproval(pbundle.bundler, q);
    const kept = aaPreCheckedEstimateFor(q);
    check('phase 28 item 1: the pre-prompt check asks the bundler once, with NO passkey prompt, for the passkey stub operation (its nonce key, the engine stub)',
      estimatesNow() === at + 1 && auth.calls.get === getsNow && kept !== undefined && kept.op.nonce >> 64n === webAuthnNonceKey(VALIDATOR) &&
        abi.decode(['bytes', 'string', 'uint256', 'uint256', 'uint256', 'bool'], toHex(kept.op.signature))[5] === true);
    // A zero burst that starts after the check: the stand-in is used, one prompt, sent with the quote's limits.
    bundler.estimateOverride = ZERO_EST;
    const before = bundler.sends();
    const sent = await caught(() => sendPasskeyCalls(pbundle, q));
    bundler.estimateOverride = null;
    const op = fromRpcOp(bundler.lastOp);
    check('phase 28 item 1: zeros at send time after a passing check → sent once with ONE passkey prompt, the limits of the passkey quote, never above its fee',
      sent === null && bundler.sends() === before + 1 && auth.calls.get === getsNow + 1 &&
        op.verificationGasLimit === q.verificationGasLimit && op.preVerificationGas === q.preVerificationGas && op.callGasLimit === q.callGasLimit &&
        (op.callGasLimit + op.verificationGasLimit + op.preVerificationGas) * op.maxFeePerGas <= q.fee,
      sent?.message);
    // A zero burst AT the check: refused there, with no prompt and nothing sent (a short retry policy for the check).
    const quick = { ...pbundle, estimateRetries: { attempts: 2, delayMs: 0 } };
    const q2 = await preparePasskeyCalls(quick, calls);
    bundler.estimateOverride = ZERO_EST;
    const sendsBefore = bundler.sends();
    const getsBefore = auth.calls.get;
    const refused = await caught(() => checkAaQuoteBeforeApproval(quick.bundler, q2));
    bundler.estimateOverride = null;
    check('phase 28 item 1: a zero burst at the pre-prompt check → the engine\'s ImpossibleGasEstimateError before the passkey prompt; nothing signed or sent, no estimate kept',
      isImpossibleGasEstimateError(refused) && auth.calls.get === getsBefore && bundler.sends() === sendsBefore && aaPreCheckedEstimateFor(q2) === undefined, refused?.message);

    // MUTANTS on passkeys.ts: the carry removed; the hand-over removed.
    const PK_MUTANT_DIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-passkeys-p28-${process.pid}`);
    process.on('exit', () => rmSync(PK_MUTANT_DIR, { recursive: true, force: true }));
    const pkPath = new URL('../src/wallet/passkeys.ts', import.meta.url);
    const pkSource = readFileSync(pkPath, 'utf8');
    const pkDir = dirname(fileURLToPath(pkPath));
    let pkCount = 0;
    const pkMutant = async (pairs) => {
      let src = pkSource;
      for (const [from, to] of pairs) {
        if (!src.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
        src = src.replace(from, to);
      }
      src = src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(pkDir, spec)).href}'`);
      mkdirSync(PK_MUTANT_DIR, { recursive: true });
      pkCount += 1;
      const file = join(PK_MUTANT_DIR, `m${pkCount}-passkeys.ts`);
      writeFileSync(file, src);
      return import(pathToFileURL(file).href);
    };
    {
      const m = await pkMutant([['  carryPrePromptEstimate(base, quote);\n', '']]);
      const mb = m.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
      const mq = await m.preparePasskeyCalls(mb, calls);
      bundler.estimateOverride = ZERO_EST;
      const e = await caught(() => checkAaQuoteBeforeApproval(mb.bundler, mq));
      bundler.estimateOverride = null;
      check('MUTANT (the carry removed) is caught: the passkey quote has no pre-prompt estimate and a zero burst passes the check to the prompt',
        aaQuoteHasPrePromptEstimate(mq) === false && e === null);
    }
    {
      const m = await pkMutant([
        ['      ...(aaPreCheckedEstimateFor(quote) ? { preCheckedEstimate: aaPreCheckedEstimateFor(quote) } : {}),\n', ''],
        // The bundle's send-time policy without waits, so the mutant fails fast.
        ['    estimateRetries: aaEstimateRetriesFor(base.chainId),\n', '    estimateRetries: { attempts: 2, delayMs: 0 },\n'],
      ]);
      const mb = m.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
      const mq = await m.preparePasskeyCalls(mb, calls);
      await checkAaQuoteBeforeApproval(mb.bundler, mq);
      bundler.estimateOverride = ZERO_EST;
      const sendsB = bundler.sends();
      const e = await caught(() => m.sendPasskeyCalls(mb, mq));
      bundler.estimateOverride = null;
      check('MUTANT (the hand-over removed) is caught: the send-time zero burst refuses after the check passed (the stand-in check above would fail)',
        isImpossibleGasEstimateError(e) && bundler.sends() === sendsB, e?.message);
    }
  }
  // sendPasskeyCalls' reading of how the bundler accepted the operation when it is recorded first (`listAs`, aa.ts
  // submitWithPendingRecord's AaSubmission). Accepted: the bundler's userOpHash, the envelope that went on the wire,
  // and the engine's gasEstimateSource. After an error answer to eth_sendUserOperation, found by the bundler's lookup
  // of the device's userOpHash: that hash, the envelope of the signed operation the hook received (the same one that
  // went on the wire), and gasEstimateSource undefined (no engine result says which estimate was used). Each choice
  // has a mutant of passkeys.ts that fails the check named for it.
  {
    const listAs = { chain: CHAIN, sender: ACCOUNT, owner: OWNER_0, bundler, kind: 'other', resend: null };
    const run = async (mod, mode) => {
      const out = { result: null, lookups: [], wire: null };
      bundler.lookups = [];
      if (mode === 'found') {
        bundler.sendError = 'RPC error -32602: AA25 invalid account nonce (eth_sendUserOperation)';
        bundler.lookupAnswer = { userOperation: { sender: ACCOUNT }, entryPoint: ENTRYPOINT_V07 };
      }
      try {
        const mb = mod.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
        const mq = await mod.preparePasskeyCalls(mb, calls);
        out.result = await mod.sendPasskeyCalls(mb, mq, listAs).then((x) => x, (e) => ({ error: e }));
        out.wire = bundler.lastOp;
      } catch (e) {
        out.result = { error: e };
      } finally {
        bundler.sendError = null;
        bundler.lookupAnswer = undefined;
        out.lookups = bundler.lookups;
      }
      return out;
    };
    const keysOk = (r) => JSON.stringify(Object.keys(r.result ?? {})) === '["userOpHash","signature","gasEstimateSource"]';
    const wireSignatureOk = (r) => r.result?.signature instanceof Uint8Array && r.wire !== null && toHex(r.result.signature) === r.wire.signature.toLowerCase();
    const answerOk = (r) =>
      r.lookups.length === 0 && r.result?.userOpHash === toHex(getUserOpHash(fromRpcOp(r.wire), ENTRYPOINT_V07, CHAIN_ID)) &&
      wireSignatureOk(r) && r.result.gasEstimateSource === 'send-time' && keysOk(r);
    const foundOk = (r) =>
      r.lookups.length === 1 && r.result?.userOpHash === r.lookups[0] && wireSignatureOk(r) && r.result.gasEstimateSource === undefined && keysOk(r);
    const detail = (r) => `${r.result?.error?.message ?? 'no error'} lookups=${r.lookups.length} gasEstimateSource=${r.result?.gasEstimateSource}`;
    const NAME_ANSWER = 'sendPasskeyCalls with listAs, accepted: the bundler\'s userOpHash, the envelope that went on the wire, gasEstimateSource "send-time"';
    const NAME_FOUND = 'sendPasskeyCalls with listAs, found after an error answer: the device userOpHash, the envelope of the signed operation, gasEstimateSource undefined';
    const realPk = { createPasskeyBundle, preparePasskeyCalls, sendPasskeyCalls };
    const answered = await run(realPk, 'answer');
    check(NAME_ANSWER, answerOk(answered), detail(answered));
    const found = await run(realPk, 'found');
    check(NAME_FOUND, foundOk(found), detail(found));
    const pkMutants = mutantLoader({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), tag: 'passkeys-submission' });
    const caughtBy = async (name, pairs, mode, ok) => {
      let r;
      try {
        r = await run(await pkMutants.mutate('src/wallet/passkeys.ts', pairs), mode);
      } catch (e) {
        check(name, false, `the mutant could not be run: ${e?.message ?? e}`);
        return;
      }
      check(name, !ok(r), detail(r));
    };
    await caughtBy(`MUTANT (the pre-checked stand-in claimed for an operation found after an error answer) is caught: "${NAME_FOUND}" fails`,
      [["  const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;\n",
        "  const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : 'pre-checked';\n"]],
      'found', foundOk);
    await caughtBy(`MUTANT (an operation found after an error answer treated as refused) is caught: "${NAME_FOUND}" fails`,
      [["  const userOpHash = submitted.accepted === 'answer' ? submitted.result.userOpHash : submitted.userOpHash;\n",
        "  if (submitted.accepted !== 'answer') throw new Error('refused');\n  const userOpHash = submitted.result.userOpHash;\n"]],
      'found', foundOk);
    await caughtBy(`MUTANT (no envelope for an operation found after an error answer) is caught: "${NAME_FOUND}" fails`,
      [["  const userOp = submitted.accepted === 'answer' ? submitted.result.userOp : submitted.userOp;\n",
        "  const userOp = submitted.accepted === 'answer' ? submitted.result.userOp : { signature: new Uint8Array(0) };\n"]],
      'found', foundOk);
    await caughtBy(`MUTANT (the engine's gasEstimateSource dropped for an accepted operation) is caught: "${NAME_ANSWER}" fails`,
      [["  const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;\n",
        "  const gasEstimateSource = undefined;\n"]],
      'answer', answerOk);
  }

  // Phase 29 item 1 (a): the pre-prompt comparison counts the passkey client's
  // padding. A fresh estimate whose preVerificationGas grew by 4,759 (the
  // margin) is inside the margin unpadded but, padded ×1.15, 5,473 gas above
  // the quote's: refused before the passkey prompt. A growth of 4,000 (4,600
  // padded) still fits and passes.
  {
    const grownPvg = (g) => ({ callGasLimit: '0x10000', verificationGasLimit: '0x20000', preVerificationGas: '0x' + (0x30000n + g).toString(16) });
    const q = await preparePasskeyCalls(pbundle, calls);
    const getsNow = auth.calls.get;
    const sendsNow = bundler.sends();
    bundler.estimateOverride = grownPvg(4_000n);
    const fits = await caught(() => checkAaQuoteBeforeApproval(pbundle.bundler, q));
    bundler.estimateOverride = null;
    const q2 = await preparePasskeyCalls(pbundle, calls);
    bundler.estimateOverride = grownPvg(4_759n);
    const over = await caught(() => checkAaQuoteBeforeApproval(pbundle.bundler, q2));
    bundler.estimateOverride = null;
    check('phase 29 item 1 (a): a passkey estimate grown inside the margin after its padding passes the pre-prompt check',
      fits === null && aaPreCheckedEstimateFor(q) !== undefined, fits?.message);
    check('phase 29 item 1 (a): a passkey estimate that exceeds the fee only after its preVerificationGas padding is refused BEFORE the passkey prompt (reason gas), nothing signed or sent, no estimate kept',
      q2.fee === (PK_TOTAL + 4_759n) * q2.maxFeePerGas && over instanceof AaFeeRoseError && over.reason === 'gas' && describeAaError(over, { accountType: 'kernel-v3.3', deployed: true })?.title === AA_GAS_GREW_TITLE &&
        over.message.includes(`makes the worst-case fee ${(0x10000n + (0x20000n * 110n) / 100n + AA_DEPOSIT_TOPUP_VERIFICATION_GAS + ((0x30000n + 4_759n) * 115n) / 100n) * q2.maxFeePerGas} wei, above the ${q2.fee} wei you reviewed`) &&
        auth.calls.get === getsNow && bundler.sends() === sendsNow && aaPreCheckedEstimateFor(q2) === undefined,
      over?.message);
    // MUTANTS: aa.ts with the padding ignored in the comparison (the passkey
    // path reaches it through a passkeys.ts copy importing that aa.ts); and
    // passkeys.ts with a fee recomputed without the margin.
    const MDIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-passkeys-p29-${process.pid}`);
    process.on('exit', () => rmSync(MDIR, { recursive: true, force: true }));
    mkdirSync(MDIR, { recursive: true });
    const rewrite = (src, dir) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(dir, spec)).href}'`);
    const walletDir = dirname(fileURLToPath(new URL('../src/wallet/passkeys.ts', import.meta.url)));
    const pkSrc = readFileSync(new URL('../src/wallet/passkeys.ts', import.meta.url), 'utf8');
    // A mutant that cannot be built (its anchor gone from aa.ts and the files it re-exports) is one FAIL line.
    try {
      const aaAnchor = '      const wouldSign = await entry.signingClient.gasLimitsForEstimate(passed.op, passed.estimate);';
      // The copy of aa.ts comes with a fresh copy of each file it re-exports
      // values from (aa-submit.ts and the other modules split out of aa.ts), so
      // that it has state and imports of its own.
      const aaFile = fileURLToPath(writeModuleCopies({
        root: resolve(walletDir, '..', '..'), dir: MDIR, prefix: 'm1', rel: 'src/wallet/aa.ts',
        pairs: [[aaAnchor, '      const wouldSign = { ...(await entry.signingClient.gasLimitsForEstimate(passed.op, passed.estimate)), preVerificationGas: passed.estimate.preVerificationGas };']],
      }).url);
      const pkFile = join(MDIR, 'm1-passkeys.ts');
      writeFileSync(pkFile, rewrite(pkSrc, walletDir).replace(`'${pathToFileURL(resolve(walletDir, './aa.ts')).href}'`, `'${pathToFileURL(aaFile).href}'`));
      const mAa = await import(pathToFileURL(aaFile).href);
      const mPk = await import(pathToFileURL(pkFile).href);
      const mb = mPk.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record));
      const mq = await mPk.preparePasskeyCalls(mb, calls);
      bundler.estimateOverride = grownPvg(4_759n);
      const missed = await caught(() => mAa.checkAaQuoteBeforeApproval(mb.bundler, mq));
      bundler.estimateOverride = null;
      check('MUTANT (the padding ignored in the pre-prompt comparison) is caught: the same estimate passes the check and would reach the passkey prompt',
        mq.fee === q2.fee && missed === null, missed?.message);
    } catch (e) {
      bundler.estimateOverride = null;
      check('MUTANT (the padding ignored in the pre-prompt comparison): the mutant could be built and its checks run', false, String(e && e.message));
    }
    const feeAnchor = '  const quote: AaSendQuote = { ...base, passkey: true };';
    if (!pkSrc.includes(feeAnchor)) throw new Error('mutation anchor not found: the passkey quote');
    const pkFile2 = join(MDIR, 'm2-passkeys.ts');
    writeFileSync(pkFile2, rewrite(pkSrc.replace(feeAnchor, '  const quote: AaSendQuote = { ...base, fee: (base.callGasLimit + base.verificationGasLimit + base.preVerificationGas) * base.maxFeePerGas, passkey: true };'), walletDir));
    const mPk2 = await import(pathToFileURL(pkFile2).href);
    const mq2 = await mPk2.preparePasskeyCalls(mPk2.createPasskeyBundle(bundle, record, makePasskeyAssert(auth, record)), calls);
    check('MUTANT (the passkey quote without the margin) is caught: its fee is the bare padded worst case (the fee pin above would fail)',
      mq2.fee === PK_TOTAL * mq2.maxFeePerGas && mq2.fee !== (PK_TOTAL + 4_759n) * mq2.maxFeePerGas);
  }
  check('self-call refused (the engine\'s client-side D1 guard)', /may not call the account itself/.test((await caught(() => preparePasskeyCalls(pbundle, [{ to: ACCOUNT, value: 0n, data: new Uint8Array(0) }])))?.message ?? ''));
  check('the passkey bundle refuses to quote for another address', /own smart account/.test((await caught(() => pbundle.client.getAddress({ ...owner })))?.message ?? ''));
  check('an owner-signed quote cannot be sent through the passkey path', /not prepared for the passkey/.test((await caught(() => sendPasskeyCalls(pbundle, { ...quote, passkey: undefined })))?.message ?? ''));
  check('createPasskeyBundle refuses a record from another chain', /another network/.test((() => { try { createPasskeyBundle({ ...bundle, chainId: 1n }, record, async () => null); return ''; } catch (e) { return e.message; } })()));
  check('createPasskeyBundle refuses a record that is not installed', /not installed/.test((() => { try { createPasskeyBundle(bundle, { ...record, localStatus: 'failed' }, async () => null); return ''; } catch (e) { return e.message; } })()));
  // Slice p33-15b: "Send again" through the passkey signer. The passkey signs on its own nonce key, so a lane-0
  // operation sent again this way would go out on another lane, and both could be included (the payment made twice):
  // refused at the quote. A passkey operation sent again this way is held to exactly its own nonce.
  {
    const aaMod = await import('../src/wallet/aa.ts');
    const pkMod = await import('../src/wallet/passkeys.ts');
    const { en } = await import('../src/i18n/en.ts');
    const PK = webAuthnNonceKey(VALIDATOR);
    const estimatesNow = () => bundler.calls.filter((c) => c.method === 'eth_estimateUserOperationGas').length;
    const mark = () => ({ e: estimatesNow(), g: auth.calls.get, s: bundler.sends() });
    const untouched = (m) => estimatesNow() === m.e && auth.calls.get === m.g && bundler.sends() === m.s;
    const refused = (e, reason) => aaMod.isAaLaneRefusalError(e) && e.reason === reason && e.message === en[reason === 'resend-moved' ? 'aa.lanes.resendMoved' : 'aa.lanes.resendSameWay'];
    const laneZeroPin = { sender: ACCOUNT, nonceKey: 0n, nonce: 7n };
    const pkPin = (seq) => ({ sender: ACCOUNT, nonceKey: PK, nonce: (PK << 64n) | seq });
    auth.mode = 'normal';
    let m = mark();
    const lane0 = await caught(() => preparePasskeyCalls(pbundle, calls, { resendOf: laneZeroPin }));
    const lane0Key = estimatesNow() > m.e ? fromRpcOp(bundler.lastEstimated).nonce >> 64n : null;
    check('THE DEFECT, FIXED: a lane-0 "Send again" through the passkey signer is refused \'resend-same-way\' (exact English) before any estimate, with no prompt and nothing sent',
      refused(lane0, 'resend-same-way') && untouched(m), lane0 ? String(lane0.message) : `quoted, estimated on key ${lane0Key} (the pin's is 0)`);
    m = mark();
    const lane2 = await caught(() => preparePasskeyCalls(pbundle, calls, { resendOf: { sender: ACCOUNT, nonceKey: 2n, nonce: (2n << 64n) | 3n } }));
    check('…a lane-2 "Send again" through the passkey signer: refused the same way, before any estimate', refused(lane2, 'resend-same-way') && untouched(m), String(lane2?.message));
    m = mark();
    const other = await caught(() => preparePasskeyCalls(pbundle, calls, { resendOf: { ...laneZeroPin, sender: OWNER_0 } }));
    check('…a pin for another account is ignored (quoted, no pin on the quote)', other === null && estimatesNow() === m.e + 1, String(other?.message));
    // The passkey's own operation sent again through the passkey: its key, its nonce.
    m = mark();
    const pinned = await preparePasskeyCalls(pbundle, calls, { resendOf: pkPin(0n) });
    check('a passkey operation sent again through the passkey, its key\'s nonce still the pin\'s: quoted and held to exactly that key and nonce',
      pinned.resendPin?.nonceKey === PK && pinned.resendPin.nonce === (PK << 64n) && (fromRpcOp(bundler.lastEstimated).nonce === (PK << 64n)));
    const pre = await caught(() => aaMod.checkAaQuoteBeforeApproval(pbundle.bundler, pinned));
    await sendPasskeyCalls(pbundle, pinned);
    const sentOp = fromRpcOp(bundler.lastOp);
    check('…checked before the prompt, then signed (one prompt) and sent for exactly the pin\'s nonce on the passkey\'s key',
      pre === null && auth.calls.get === m.g + 1 && bundler.sends() === m.s + 1 && sentOp.nonce === (PK << 64n), String(pre?.message));
    node.state.sequences.set(PK, 1n);
    m = mark();
    const moved = await caught(() => preparePasskeyCalls(pbundle, calls, { resendOf: pkPin(0n) }));
    check('…its key\'s nonce moved on: refused \'resend-moved\' (exact English) before any estimate, no prompt', refused(moved, 'resend-moved') && untouched(m), String(moved?.message));
    // Quoted under the pin, then the nonce moves before Approve: refused before the prompt and by sendPasskeyCalls itself.
    node.state.sequences.set(PK, 0n);
    const late = await preparePasskeyCalls(pbundle, calls, { resendOf: pkPin(0n) });
    node.state.sequences.set(PK, 1n);
    m = mark();
    const latePre = await caught(() => aaMod.checkAaQuoteBeforeApproval(pbundle.bundler, late));
    const lateSend = await caught(() => sendPasskeyCalls(pbundle, late));
    check('quoted under the pin, then the passkey key\'s nonce moves: refused \'resend-moved\' before the prompt, and by sendPasskeyCalls (a caller that skipped that check), no prompt, nothing sent',
      refused(latePre, 'resend-moved') && refused(lateSend, 'resend-moved') && untouched(m), `${latePre?.message} / ${lateSend?.message}`);
    // The nonce moves between sendPasskeyCalls' own read and the operation the engine builds: the signing guard refuses
    // it before the passkey prompt (beforeSign runs before signUserOpHash).
    node.state.sequences.set(PK, 0n);
    const race = await preparePasskeyCalls(pbundle, calls, { resendOf: pkPin(0n) });
    let reads = 0;
    node.state.sequences.set(PK, () => (reads++ === 0 ? 0n : 1n));
    m = mark();
    const raceSend = await caught(() => sendPasskeyCalls(pbundle, race));
    node.state.sequences.delete(PK);
    check('the passkey key\'s nonce moves after sendPasskeyCalls\' read: the signing guard refuses \'resend-moved\' before the prompt, nothing sent',
      refused(raceSend, 'resend-moved') && reads >= 2 && auth.calls.get === m.g && bundler.sends() === m.s, `${raceSend?.message} after ${reads} reads`);
    // A quote carrying a pin on another key (assembled any other way): refused before the prompt.
    const plain = await preparePasskeyCalls(pbundle, calls);
    m = mark();
    const forged = await caught(() => sendPasskeyCalls(pbundle, { ...plain, resendPin: { nonceKey: 0n, nonce: 7n } }));
    check('a passkey quote whose pin names lane 0: sendPasskeyCalls refuses \'resend-same-way\', no prompt, nothing sent', refused(forged, 'resend-same-way') && untouched(m), String(forged?.message));
    // The Send screen's earliest refusal, with the passkey's own key.
    const key = typeof pkMod.passkeyLaneKey === 'function' ? pkMod.passkeyLaneKey(pbundle) : null;
    check('the Send screen\'s check with the passkey\'s key (passkeyLaneKey): a lane-0 pin refused, the passkey\'s own pin let through',
      key === PK && aaMod.aaResendNeedsSameWay(laneZeroPin, key)?.reason === 'resend-same-way' && aaMod.aaResendNeedsSameWay(pkPin(0n), key) === null);
    // No pin: the passkey quote is made exactly as at f66a560 (requests and quote recorded on the sources of f66a560).
    const nodeAt = node.calls.length;
    const bundlerAt = bundler.calls.length;
    const noPin = await preparePasskeyCalls(pbundle, calls);
    const reqs = [
      ...node.calls.slice(nodeAt).map((c) => (c.method === 'eth_call' ? `node:eth_call:${c.params[0].data.slice(0, 10)}` : `node:${c.method}`)),
      ...bundler.calls.slice(bundlerAt).map((c) => `bundler:${c.method}`),
    ].join(',');
    const json = JSON.stringify(noPin, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? toHex(v) : v));
    if (process.env.P15_RECORD === '1') console.log(`P15_NO_PIN_RECORD ${JSON.stringify({ reqs, json })}`);
    const AT_F66A560 = {
      reqs: "node:eth_chainId,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_call:0x70a08231,node:eth_getCode,node:eth_call:0x35567e1a,node:eth_maxPriorityFeePerGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas",
      json: "{\"kind\":\"aa\",\"calls\":[{\"to\":\"0x9858EfFD232B4033E47d90003D41EC34EcaEda94\",\"value\":\"0n\",\"data\":\"0x\"}],\"to\":\"0x9858EfFD232B4033E47d90003D41EC34EcaEda94\",\"amount\":\"0n\",\"sender\":\"0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42\",\"senderBalance\":\"1000000000000000000n\",\"deployed\":true,\"callGasLimit\":\"65536n\",\"verificationGasLimit\":\"184179n\",\"depositTopUpHeadroom\":\"40000n\",\"preVerificationGas\":\"226099n\",\"maxFeePerGas\":\"3000000000n\",\"maxPriorityFeePerGas\":\"1000000000n\",\"fee\":\"1441719000000000n\",\"gasMargin\":{\"estimateGasTotal\":\"475814n\",\"margin\":\"4759n\",\"percent\":\"1n\"},\"total\":\"1441719000000000n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\",\"deposit\":\"0n\",\"passkey\":true}",
    };
    check('no pin: the passkey quote makes the same requests in the same order and is the same quote as at f66a560',
      !('resendPin' in noPin) && reqs === AT_F66A560.reqs && json === AT_F66A560.json, `${reqs}\n${json}`);
  }
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: the passkey Max probes with a non-zero value');
// ---------------------------------------------------------------------------
// Phase 24 follow-up (the leftover of the Max-estimate slices b7bd8df and
// b2819c9): the Send screen's passkey Max now goes through
// maxPasskeySendDetails, which prices a 1-wei transfer to the real
// recipient (aa.ts AA_MAX_PROBE_VALUE_WEI) and falls back to value 0 only
// when that fails. The Kernel account moves the amount with an inner CALL
// that costs more with a value (CALL_VALUE: 9,000 before Glamsterdam, 11,300
// after; the sources are with AA_MAX_PROBE_VALUE_WEI in aa.ts). This fake
// bundler does the same: callGasLimit is 11,300 lower when the call's value
// is 0. The value word is read back from Kernel execute(bytes32,bytes)
// (0xe9ae5c53) calldata at bytes 120–152 (selector, mode, offset, length,
// the 20-byte target), as check-aa's value-aware bundler does. The passkey
// quote has NO Max trim (preparePasskeyCalls takes no fromMax), so a probe
// that reserved too little made the Max amount fail preparePasskeyCalls'
// own balance check at Review.
{
  const { auth } = shared;
  auth.mode = 'normal';
  const CALL_VALUE_GAS = 11_300n;
  const EST = { cgl: 100_000n, vgl: 200_000n, pvg: 50_000n };
  const MAX_TO = '0x000000000000000000000000000000000000dEaD';
  const valueOfKernelExecute = (hex) => {
    if (!hex.startsWith('0xe9ae5c53')) throw new Error(`value-aware bundler: unexpected callData ${hex.slice(0, 10)}`);
    return BigInt('0x' + hex.slice(2 + 2 * 120, 2 + 2 * 152));
  };
  const estimates = [];
  // refuseValue: the bundler refuses to estimate a non-zero value (the
  // fallback case); everything except the estimate is the hashing bundler's.
  const valueAwareBundler = ({ refuseValue = false } = {}) => {
    const base = hashingBundler();
    return async (method, params) => {
      if (method !== 'eth_estimateUserOperationGas') return base(method, params);
      const value = valueOfKernelExecute(params[0].callData);
      estimates.push(value);
      if (refuseValue && value !== 0n) throw new Error('RPC error -32500: estimate refused for a value (test bundler)');
      const cgl = value === 0n ? EST.cgl - CALL_VALUE_GAS : EST.cgl;
      return { callGasLimit: '0x' + cgl.toString(16), verificationGasLimit: '0x' + EST.vgl.toString(16), preVerificationGas: '0x' + EST.pvg.toString(16) };
    };
  };
  const withBalance = (balance) => async (method, params) =>
    method === 'eth_getBalance' ? '0x' + balance.toString(16) : node(method, params);
  const passkeyBundleWith = (balance, bundlerOpts) =>
    createPasskeyBundle(kernelBundle(withBalance(balance), valueAwareBundler(bundlerOpts)), record, makePasskeyAssert(auth, record));
  const transfer = (value) => [{ to: MAX_TO, value, data: new Uint8Array(0) }];

  const BAL = 10n ** 16n;
  // The fees the passkey quote reserves for a 1-wei and a zero-value
  // transfer, read from preparePasskeyCalls itself (padding and the deposit
  // top-up headroom included); they differ by exactly the CALL value charge.
  estimates.length = 0;
  const nonZeroQuote = await preparePasskeyCalls(passkeyBundleWith(BAL), transfer(1n));
  const zeroQuote = await preparePasskeyCalls(passkeyBundleWith(BAL), transfer(0n));
  const nonZeroFee = nonZeroQuote.fee;
  const zeroFee = zeroQuote.fee;
  // Phase 29 item 1 (a): each fee is its own padded gas total plus that total's 1 % margin, so the fees differ by the CALL
  // value charge and the difference of the two margins.
  const gasOf = (q) => q.callGasLimit + q.verificationGasLimit + q.preVerificationGas;
  check('fixture: the value-aware bundler prices a 1-wei transfer 11,300 call gas above a zero-value one, at one max fee per gas; each fee carries its own 1 % margin',
    nonZeroQuote.maxFeePerGas === zeroQuote.maxFeePerGas && gasOf(nonZeroQuote) - gasOf(zeroQuote) === CALL_VALUE_GAS &&
      nonZeroFee === (gasOf(nonZeroQuote) + (gasOf(nonZeroQuote) + 99n) / 100n) * nonZeroQuote.maxFeePerGas &&
      zeroFee === (gasOf(zeroQuote) + (gasOf(zeroQuote) + 99n) / 100n) * zeroQuote.maxFeePerGas &&
      nonZeroQuote.callGasLimit - zeroQuote.callGasLimit === CALL_VALUE_GAS && estimates.join(',') === '1,0',
    `${nonZeroFee} / ${zeroFee}`);

  estimates.length = 0;
  const details = await maxPasskeySendDetails(passkeyBundleWith(BAL), MAX_TO);
  check('the passkey Max asks the bundler once, for a 1-wei transfer (AA_MAX_PROBE_VALUE_WEI)',
    AA_MAX_PROBE_VALUE_WEI === 1n && estimates.length === 1 && estimates[0] === 1n, estimates.join(','));
  check('…and reserves the NON-ZERO fee: reserved.fee = the 1-wei passkey quote\'s displayed fee = (gasTotal + its 1 % margin) × maxFeePerGas',
    details.reserved.fee === nonZeroFee && details.reserved.maxFeePerGas === nonZeroQuote.maxFeePerGas &&
      details.reserved.gasTotal === nonZeroQuote.callGasLimit + nonZeroQuote.verificationGasLimit + nonZeroQuote.preVerificationGas &&
      details.reserved.fee === (details.reserved.gasTotal + nonZeroQuote.gasMargin.margin) * details.reserved.maxFeePerGas,
    `${details.reserved.fee} vs ${nonZeroFee}`);
  check('…so Max = balance − the non-zero fee', details.amount === BAL - nonZeroFee, `${details.amount}`);
  const review = await preparePasskeyCalls(passkeyBundleWith(BAL), transfer(details.amount)).catch((e) => e);
  check('at Review the Max amount passes preparePasskeyCalls\' balance check and fills the balance exactly (amount + fee = balance)',
    !(review instanceof Error) && review.amount === details.amount && review.fee === nonZeroFee && review.total === BAL, review instanceof Error ? review.message : `${review.total}`);

  // The fallback: the bundler refuses the 1-wei estimate, so the zero-value
  // probe prices the Max, exactly as before.
  estimates.length = 0;
  const fallback = await maxPasskeySendDetails(passkeyBundleWith(BAL, { refuseValue: true }), MAX_TO).catch((e) => e);
  check('fallback: when the 1-wei estimate fails, the zero-value probe is asked next (two estimates: 1, then 0) and prices the Max',
    !(fallback instanceof Error) && estimates.join(',') === '1,0' && fallback.amount === BAL - zeroFee && fallback.reserved.fee === zeroFee,
    fallback instanceof Error ? fallback.message : `${estimates.join(',')} / ${fallback.amount}`);

  // No ETH beyond the fee: a balance equal to the zero-value fee cannot move
  // 1 wei beside the 1-wei fee, so the probe falls back and Max is 0 (the
  // screen then says the balance cannot cover the network fee).
  estimates.length = 0;
  const atFee = await maxPasskeySendDetails(passkeyBundleWith(zeroFee), MAX_TO).catch((e) => e);
  check('a balance equal to the zero-value fee: the 1-wei probe is refused, the fallback runs, and Max is 0',
    !(atFee instanceof Error) && atFee.amount === 0n && estimates.join(',') === '1,0',
    atFee instanceof Error ? atFee.message : `${atFee.amount} / ${estimates.join(',')}`);
  // 0 ETH: no positive Max either way; the refusal is the one the old
  // zero-value probe gave (prepareAaCalls' funding check, before any
  // bundler call).
  estimates.length = 0;
  const emptyMax = await caught(() => maxPasskeySendDetails(passkeyBundleWith(0n), MAX_TO));
  const emptyOld = await caught(() => preparePasskeyCalls(passkeyBundleWith(0n), transfer(0n)));
  check('0 ETH: Max gives no amount, with the same refusal as the old zero-value probe, and the bundler is never asked',
    emptyMax && emptyOld && emptyMax.message === emptyOld.message && estimates.length === 0, `${emptyMax?.message} / ${estimates.join(',')}`);

  // MUTANT (the old zero-value probe restored in passkeys.ts): Max reserves
  // 11,300 gas too little, and with no trim on the passkey path the Max
  // amount is refused at Review.
  const MUTANT_DIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-passkeys-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  const passkeysPath = new URL('../src/wallet/passkeys.ts', import.meta.url);
  const passkeysSource = readFileSync(passkeysPath, 'utf8');
  const probeAnchor = '    probe = await preparePasskeyCalls(bundle, transfer(AA_MAX_PROBE_VALUE_WEI));';
  if (!passkeysSource.includes(probeAnchor)) throw new Error('mutation anchor not found: the passkey Max probe');
  const originalDir = dirname(fileURLToPath(passkeysPath));
  const mutantSource = passkeysSource
    .replace(probeAnchor, '    probe = await preparePasskeyCalls(bundle, transfer(0n));')
    .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  const mutantFile = join(MUTANT_DIR, 'm1-passkeys.ts');
  writeFileSync(mutantFile, mutantSource);
  const zeroProbe = await import(pathToFileURL(mutantFile).href);
  estimates.length = 0;
  const oldDetails = await zeroProbe.maxPasskeySendDetails(passkeyBundleWith(BAL), MAX_TO);
  const oldReview = await caught(() => preparePasskeyCalls(passkeyBundleWith(BAL), transfer(oldDetails.amount)));
  check('MUTANT (the zero-value passkey Max probe) is caught: it reserves the zero-value fee, and the Max amount is then refused at Review for insufficient funds',
    estimates[0] === 0n && oldDetails.reserved.fee === zeroFee && oldDetails.amount === BAL - zeroFee && /Insufficient funds/.test(oldReview?.message ?? ''),
    `${oldDetails.amount} / ${oldReview?.message}`);

  // SendScreen wiring (source): the passkey Max goes through
  // maxPasskeySendDetails; the zero-value passkey probe is gone.
  const sendSrc = partsText(appSource, screenParts(appSource, 'Send'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SendScreen: the passkey Max calls maxPasskeySendDetails(pbundle, validation.normalized) and no zero-value preparePasskeyCalls probe remains',
    sendSrc.includes('max = (await maxPasskeySendDetails(pbundle, validation.normalized)).amount;') &&
      !/preparePasskeyCalls\(pbundle, \[\s*\{ to: validation\.normalized, value: 0n/.test(sendSrc));
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: ERC-1271 signature for dApps (smart-account sessions)');
// ---------------------------------------------------------------------------
{
  const { auth } = shared;
  auth.mode = 'normal';
  const hash = toBytes(ethers.hashMessage('Sign in to example dApp'));
  const sig = await signHashWithPasskey({ record, assert: makePasskeyAssert(auth, record), hash, chainId: CHAIN_ID, expectedAccount: ACCOUNT });
  check('layout: 0x01 || WebAuthn validator || envelope', sig[0] === 0x01 && same(toHex(sig.slice(1, 21)), VALIDATOR));
  const [ad, cdj, , r, s] = abi.decode(['bytes', 'string', 'uint256', 'uint256', 'uint256', 'bool'], toHex(sig.slice(21)));
  const digest = kernelErc1271Digest(hash, { chainId: CHAIN_ID, account: ACCOUNT });
  check('challenge = Kernel\'s EIP-712 wrapper of the hash for this account', cdj.includes(`"challenge":"${b64u(digest)}"`));
  check('noble verifies the ERC-1271 envelope', p256.verify(new Uint8Array([...toBytes(word(r)), ...toBytes(word(s))]), sha256(new Uint8Array([...toBytes(ad), ...sha256(Buffer.from(cdj, 'utf8'))])), new Uint8Array([4, ...toBytes(record.publicKey.x), ...toBytes(record.publicKey.y)]), { prehash: false }));
  check('refused for a session bound to another account', /Nothing was signed/.test((await caught(() => signHashWithPasskey({ record, assert: makePasskeyAssert(auth, record), hash, chainId: CHAIN_ID, expectedAccount: OWNER_0 })))?.message ?? ''));
  check('refused on another chain (mainnet: the readiness gate refuses first)', /only on test networks/.test((await caught(() => signHashWithPasskey({ record, assert: makePasskeyAssert(auth, record), hash, chainId: 1n, expectedAccount: ACCOUNT })))?.message ?? ''));
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: status, removal and forgetting');
// ---------------------------------------------------------------------------
{
  check('status: active with the record\'s key', (await readPasskeyStatus(node, ACCOUNT, record)).kind === 'active');
  check('status: "other" when this device knows no record', (await readPasskeyStatus(node, ACCOUNT, null)).kind === 'other');
  check('forget refused while installed on-chain', /still installed/.test((await caught(() => forgetPasskey({ node, chain: CHAIN, account: ACCOUNT, store })))?.message ?? ''));
  const quote = await preparePasskeyRemove(bundle, OWNER_0, ACCOUNT);
  const engineCalls = passkeyUninstallCalls(ACCOUNT);
  const iface = new ethers.Interface(['function uninstallValidation(bytes21 vId, bytes deinitData, bytes hookDeinitData)', 'function grantAccess(bytes21 vId, bytes4 selector, bool allow)']);
  const vId = '0x01' + VALIDATOR.slice(2).toLowerCase();
  check('removal quote = engine passkeyUninstallCalls = ethers [uninstallValidation(vId, 0x, 0x), grantAccess(vId, execute, false)]',
    quote.calls.length === 2 && quote.calls.every((c, i) => toHex(c.data) === toHex(engineCalls[i].data) && same(c.to, ACCOUNT)) &&
      toHex(engineCalls[0].data) === iface.encodeFunctionData('uninstallValidation', [vId, '0x', '0x']) &&
      toHex(engineCalls[1].data) === iface.encodeFunctionData('grantAccess', [vId, sel('execute(bytes32,bytes)'), false]));
  const signsBefore = ownerSignCount;
  const { userOpHash, record: removing } = await removePasskey({ chain: CHAIN, account: ACCOUNT, quote, store, submit: (q) => sendAa(bundle, owner, q) });
  const op = fromRpcOp(bundler.lastOp);
  check('removal is ROOT-signed by the owner (ethers recover)', same(ethers.recoverAddress(ethers.hashMessage(getUserOpHash(op, ENTRYPOINT_V07, CHAIN_ID)), toHex(op.signature)), OWNER_0) && ownerSignCount === signsBefore + 1);
  check('record marked removing with the userOpHash', removing?.localStatus === 'removing' && removing.removeUserOpHash === userOpHash);
  const early = await finalizePasskeyRemove(bundle, CHAIN, ACCOUNT, userOpHash, store, { timeoutMs: 10, pollMs: 1 });
  check('not forgotten while the chain still shows the key', !early.forgotten && (await loadPasskeys(store)).records.length === 1);
  node.uninstall();
  const done = await finalizePasskeyRemove(bundle, CHAIN, ACCOUNT, userOpHash, store, { timeoutMs: 10, pollMs: 1 });
  check('after inclusion: status none, credential details forgotten', done.forgotten && done.status.kind === 'none' && (await loadPasskeys(store)).records.length === 0);
  check('tampered removal quote refused', /not this account’s passkey removal/.test((await caught(() => removePasskey({ chain: CHAIN, account: ACCOUNT, quote: { ...quote, calls: quote.calls.slice(0, 1) }, store, submit: async () => ({ userOpHash: '0x' }) })))?.message ?? ''));
  check('classify: half-removed state is "partial"', classifyPasskeyState({ validationNonce: 1, hook: '0x0000000000000000000000000000000000000001', executeAllowed: true, validNonceFrom: 0, publicKey: null, installed: false }, null).kind === 'partial');
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: store discipline');
// ---------------------------------------------------------------------------
{
  const s = memoryStore();
  await s.setItem(PASSKEYS_KEY, '{not json');
  const load = await loadPasskeys(s);
  check('corrupt JSON → empty + unreadable', load.records.length === 0 && load.unreadable);
  check('writes refused while unreadable', /could not be read/.test((await caught(() => savePasskeyRecord(record, s)))?.message ?? ''));
  await resetPasskeys(s);
  check('reset makes it writable again', (await caught(() => savePasskeyRecord(record, s))) === null && (await loadPasskeys(s)).records.length === 1);
  const raw = JSON.parse(s._map.get(PASSKEYS_KEY));
  const key = Object.keys(raw.records)[0];
  raw.records[key] = { ...raw.records[key], publicKey: { x: word(1), y: word(2) } };
  await s.setItem(PASSKEYS_KEY, JSON.stringify(raw));
  const dropped = await loadPasskeys(s);
  check('a record with an off-curve key is dropped (corrupt flag)', dropped.records.length === 0 && dropped.corrupt && !dropped.unreadable);
  raw.records[key] = { ...record, rpId: PASSKEY_RP_ID_PLACEHOLDER };
  await s.setItem(PASSKEYS_KEY, JSON.stringify(raw));
  check('a record with the placeholder rpId is dropped', (await loadPasskeys(s)).records.length === 0);
  raw.records[key] = { ...record, validator: '0xbA45a2BFb8De3D24cA9D7F1B551E14dFF5d690Fd' };
  await s.setItem(PASSKEYS_KEY, JSON.stringify(raw));
  check('a record naming another validator (e.g. the unpatched v0.0.2) is dropped', (await loadPasskeys(s)).records.length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-passkeys: mainnet readiness gate (phase 9 item 6)');
// ---------------------------------------------------------------------------
{
  const node = fakePasskeyNode({ chainIdHex: '0x1' });
  const bundler = hashingBundler();
  const mainnet = createAaClient({
    nodeUrl: 'https://node.invalid',
    bundlerUrl: 'https://bundler.invalid',
    factory: KERNEL_V3_3.factory,
    chainId: 1n,
    accountIndex: 0,
    accountType: 'kernel-v3.3',
    transportFor: (url) => (url.includes('bundler') ? bundler : node),
  });
  const reg = { publicKey: { x: 1n, y: 2n }, credentialId: new Uint8Array([1, 2, 3]), backupEligible: false };
  const e1 = await caught(() => preparePasskeyInstall(mainnet, OWNER_0, ACCOUNT, reg));
  check('mainnet preparePasskeyInstall refused with the readiness reason and zero network calls', /only on test networks/.test(e1?.message ?? '') && node.calls.length === 0, e1?.message);
  const store = memoryStore();
  let submitted = false;
  const e2 = await caught(() => installPasskey({ plan: { quote: { calls: [] }, call: null, usePrecompiled: true }, registration: reg, chain: 'eip155:1', account: ACCOUNT, owner: OWNER_0, accountIndex: 0, rpId: RP_ID, store, submit: async () => { submitted = true; return { userOpHash: '0x' }; } }));
  check('mainnet installPasskey refused before storing or submitting', /only on test networks/.test(e2?.message ?? '') && !submitted && (await store.getItem(PASSKEYS_KEY)) === null);
  const fakePasskeyBundle = { ...mainnet, passkey: { record: { account: ACCOUNT }, spec: {} } };
  const e3 = await caught(() => preparePasskeyCalls(fakePasskeyBundle, [{ to: OWNER_0, value: 0n, data: new Uint8Array(0) }]));
  const e4 = await caught(() => sendPasskeyCalls(fakePasskeyBundle, { passkey: true, sender: ACCOUNT, calls: [] }));
  check('mainnet passkey-signed quote and send refused with zero network calls', /only on test networks/.test(e3?.message ?? '') && /only on test networks/.test(e4?.message ?? '') && node.calls.length === 0 && bundler.calls.length === 0);
}

// ---------------------------------------------------------------------------
// Phase 27 item 2 (rollout): the passkey add and remove confirms run the smart-account approval under the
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
  const guardScreen0 = readGuardSrc(new URL("../src/screens/PasskeyScreen.tsx", import.meta.url), 'utf8');
  check("phase 27 item 2: Passkey \u2014 onInstall runs under the guard: the bundler check, then \"final\", then the device prompt",
    guardScreen0.includes('const prePrompt = usePrePromptGuard();') && guardScreen0.includes("const onInstallTap = () => void prePrompt.guard.run((step) => onInstall(step));") &&
      guardOrder(guardScreen0, "const onInstall = async (step: PrePromptStep) => {", "await checkAaQuoteBeforeApproval(bundle.bundler, p.plan.quote);", "requireLocalAuth(t('prompt.passkey.add'))"));
  check("phase 27 item 2: Passkey \u2014 onRemove runs under the guard: the bundler check, then \"final\", then the device prompt",
    guardScreen0.includes('const prePrompt = usePrePromptGuard();') && guardScreen0.includes("const onRemoveTap = () => void prePrompt.guard.run((step) => onRemove(step));") &&
      guardOrder(guardScreen0, "const onRemove = async (step: PrePromptStep) => {", "await checkAaQuoteBeforeApproval(bundle.bundler, quote);", "requireLocalAuth(t('prompt.passkey.remove'))"));
  check("phase 27 item 2: Passkey \u2014 Add passkey and Cancel disabled while the guard runs, the busy line under it", guardScreen0.includes("<Button title=\"Add passkey\" onPress={onInstallTap} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />\n            <Button\n              title=\"Cancel\"\n              variant=\"secondary\"\n              disabled={prePrompt.stage !== 'idle'}"));
  check("phase 27 item 2: Passkey \u2014 Remove passkey and Back disabled while the guard runs, the busy line under it", guardScreen0.includes("<Button title=\"Remove passkey\" variant=\"destructive\" onPress={onRemoveTap} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />\n            <Button\n              title=\"Back\"\n              variant=\"secondary\"\n              disabled={prePrompt.stage !== 'idle'}"));
  check("phase 27 item 2: Passkey \u2014 no confirm button still calls the handler outside the guard",
    ["onPress={() => void onInstall()}", "onPress={() => void onRemove()}"].every((old) => !guardScreen0.includes(old)));
}
// The native passkey module (it creates and uses passkeys, behind the device's own check) is loaded at run time by its
// wrapper passkey-native.ts alone, by import(). A scan of every source file, which also sees re-exports, `import =`,
// static imports and require(), with the mutants it must catch.
console.log('check-passkeys: which files load react-native-passkeys');
for (const [name, ok, detail] of packageLoadRows(appSource, { label: 'react-native-passkeys', pkg: 'react-native-passkeys',
  expected: ['src/wallet/passkey-native.ts'] })) check(name, ok, detail);
console.log(`\ncheck-passkeys: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

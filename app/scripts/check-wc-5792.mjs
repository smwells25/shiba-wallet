// Phase 7 items 2 and 3 (app half), WalletConnect side, entirely OFFLINE
// (fake WalletKit client, fake node/bundler, no relay, nothing broadcast):
//  - ERC-5792 wallet_sendCalls parsing and every refusal (fields and error
//    codes from EIP-5792, Final, ethereum/EIPs EIPS/eip-5792.md at commit
//    5b0c8dce4bc67d34082eff7950d44be928641207), wallet_getCapabilities and
//    wallet_getCallsStatus response shapes, batch-id records;
//  - namespaces for smart-account connections (5792 methods only there);
//  - WcController routing for smart-account-bound sessions: from checks
//    against the smart account, owner-account binding, SimpleAccount
//    signing refusal, automatic 5792 answers, duplicate ids, persistence;
//  - the provider's approval paths re-enacted with the exact app modules:
//    personal_sign / eth_signTypedData_v4 signed through the smart account
//    (ERC-1271 / ERC-6492) and validated by the engine's verifier against a
//    fake eth_simulateV1; wallet_sendCalls -> one UserOperation whose
//    callData (decoded by ethers) is exactly the dApp's calls.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wc-5792.mjs

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  KERNEL_OWN_ACCOUNT_MODULES,
  KERNEL_PERMISSION_MODULES,
  KERNEL_RECOVERY_MODULES,
  KERNEL_V3_3,
  KERNEL_WEBAUTHN_VALIDATOR,
  encodeFunctionCall,
  ownerRotationCalls,
  predictKernelAddress,
  toBytes,
  toHex,
  verifyErc6492Signature,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import {
  ERC5792_ERRORS,
  ERC5792_VERSION,
  GUARDIAN_WC_REFUSAL,
  MAX_BATCH_CALLS,
  OWN_ACCOUNT_MODULES,
  OWN_ACCOUNT_WC_REFUSAL,
  OWNED_SMART_ACCOUNT_WC_REFUSAL,
  OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL,
  SIMPLE_ACCOUNT_SIGNING_REFUSAL,
  WC_5792_METHODS,
  WC_SMART_ACCOUNT_METHODS,
  WC_ERRORS,
  WC_SUPPORTED_METHODS,
  WcRequestRejection,
  approveProposal,
  callsOwnedSmartAccount,
  callsStatusFromReceipt,
  decideGetCapabilities,
  decideProposal,
  findCallsRecord,
  generateCallsId,
  hexChainIdOf,
  loadSmartBindings,
  parseSendCalls,
  parseWcRequest,
  respondApproved,
  saveCallsRecord,
  touchesOwnAccount,
} from '../src/wallet/walletconnect.ts';
import { WcController } from '../src/wallet/wc-controller.ts';
import { createAaClientFromConfig, getAaConfig, getAaConfigOrThrow, prepareAaCalls, sendAa, signHashAsSmartAccount } from '../src/wallet/aa.ts';
import { ownedSmartAccountsFor, ownedSmartAccountsOfOwner } from '../src/wallet/activity-sentences.ts';
import { importedAccountId, multisigAccountId, watchOnlyAccountId } from '../src/wallet/account-ids.ts';
import { PRIMARY_STORE_PROFILE, setActiveStoreProfile } from '../src/wallet/store-keys.ts';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KERNEL_ACCOUNT_0,
  OWNER_0,
  TEST_MNEMONIC,
  USEROP_HASH,
  decodeKernelExecute,
  fakeBundler,
  fakeKernelNode,
  memoryStore,
} from './fakes-kernel.mjs';
import { check, failed, mutantLoader, passed } from './harness.mjs';

function rejection(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof WcRequestRejection ? { code: e.code, message: e.message } : { code: 'other', message: String(e) };
  }
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

const M = 'eip155:1';
const S = 'eip155:11155111';
const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
const other = evmKeyProvider.deriveAccount(seed, 0, 1);
seed.fill(0);
const SMART = KERNEL_ACCOUNT_0;
const TARGET = '0x1111111111111111111111111111111111111111';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

const sendCallsParams = (overrides = {}) => [
  {
    version: '2.0.0',
    from: SMART,
    chainId: '0x1',
    atomicRequired: true,
    calls: [
      { to: TARGET, value: '0x9184e72a', data: '0x' },
      { to: USDC, data: '0xa9059cbb' + '00'.repeat(64) },
    ],
    ...overrides,
  },
];

// ---------------------------------------------------------------------------
console.log('check-wc-5792: wallet_sendCalls parsing (ERC-5792 2.0.0)');
// ---------------------------------------------------------------------------
{
  check('implemented version is the ERC example version 2.0.0', ERC5792_VERSION === '2.0.0');
  const batch = parseSendCalls(sendCallsParams(), SMART, M);
  check('valid request parses: 2 calls in order, from + atomicRequired kept', batch.calls.length === 2 && batch.calls[0].valueWei === 0x9184e72an && batch.calls[1].data.length === 68 && batch.atomicRequired === true && batch.from === SMART && batch.id === null);
  check('missing value/data default to 0 / empty', batch.calls[1].valueWei === 0n && batch.calls[0].data.length === 0);
  check('atomicRequired false is also served (always atomic anyway)', parseSendCalls(sendCallsParams({ atomicRequired: false }), SMART, M).atomicRequired === false);
  check('from may be omitted', parseSendCalls(sendCallsParams({ from: undefined }), SMART, M).from === null);
  check('app id kept verbatim', parseSendCalls(sendCallsParams({ id: '0xabc' }), SMART, M).id === '0xabc');
  const opt = parseSendCalls(sendCallsParams({ capabilities: { paymasterService: { url: 'https://pm', optional: true } } }), SMART, M);
  check('optional unsupported capability is ignored and reported', opt.ignoredCapabilities.includes('paymasterService'));

  const cases = [
    ['version other than 2.0.0 → -32602', sendCallsParams({ version: '1.0' }), -32602],
    ['chainId with a leading zero ("0x01") → -32602', sendCallsParams({ chainId: '0x01' }), -32602],
    ['chainId without 0x → -32602', sendCallsParams({ chainId: '1' }), -32602],
    ['other chain → 5710', sendCallsParams({ chainId: '0xaa36a7' }), 5710],
    ['from is the owner EOA, not the bound smart account → 4100', sendCallsParams({ from: OWNER_0 }), 4100],
    ['atomicRequired missing → -32602', sendCallsParams({ atomicRequired: undefined }), -32602],
    ['non-optional top-level capability → 5700', sendCallsParams({ capabilities: { paymasterService: { url: 'https://pm' } } }), 5700],
    ['non-optional call-level capability → 5700', sendCallsParams({ calls: [{ to: TARGET, capabilities: { auxiliaryFunds: { optional: false } } }] }), 5700],
    [`more than ${MAX_BATCH_CALLS} calls → 5740`, sendCallsParams({ calls: Array.from({ length: MAX_BATCH_CALLS + 1 }, () => ({ to: TARGET })) }), 5740],
    ['call without to (contract creation) → -32602', sendCallsParams({ calls: [{ data: '0x6000' }] }), -32602],
    ['decimal value → -32602', sendCallsParams({ calls: [{ to: TARGET, value: 5 }] }), -32602],
    ['non-hex data → -32602', sendCallsParams({ calls: [{ to: TARGET, data: '0xzz' }] }), -32602],
    ['empty calls → -32602', sendCallsParams({ calls: [] }), -32602],
    ['id longer than 8194 characters → -32602', sendCallsParams({ id: '0x' + 'a'.repeat(8193) }), -32602],
    ['bad EIP-55 checksum in a call → -32602', sendCallsParams({ calls: [{ to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eb48' }] }), -32602],
  ];
  for (const [name, params, code] of cases) {
    const r = rejection(() => parseSendCalls(params, SMART, M));
    check(name, r?.code === code, JSON.stringify(r));
  }
  check('Sepolia mode accepts chainId 0xaa36a7', parseSendCalls(sendCallsParams({ chainId: '0xaa36a7' }), SMART, S).calls.length === 2);
  check('hexChainIdOf has no leading zeros', hexChainIdOf(M) === '0x1' && hexChainIdOf(S) === '0xaa36a7');

  const ev = (method, params, chainId = M) => ({ id: 1, topic: 'T', params: { chainId, request: { method, params } } });
  const smartKernel = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const smartSimple = { smartAccount: { accountType: 'simple', signsMessages: false } };
  const parsed = parseWcRequest(ev('wallet_sendCalls', sendCallsParams()), SMART, M, smartKernel);
  check('parseWcRequest routes wallet_sendCalls on a smart session', parsed.kind === 'calls' && parsed.batch.calls.length === 2);
  check('wallet_sendCalls on an EOA session → 5101', rejection(() => parseWcRequest(ev('wallet_sendCalls', sendCallsParams({ from: OWNER_0 })), OWNER_0, M))?.code === 5101);
  const simpleSign = rejection(() => parseWcRequest(ev('personal_sign', ['0x68656c6c6f', SMART]), SMART, M, smartSimple));
  check('SimpleAccount session: personal_sign refused 5101 with the plain explanation', simpleSign?.code === 5101 && simpleSign.message === SIMPLE_ACCOUNT_SIGNING_REFUSAL);
  check('SimpleAccount session: typed data refused too', rejection(() => parseWcRequest(ev('eth_signTypedData_v4', [SMART, '{}']), SMART, M, smartSimple))?.code === 5101);
  const kSign = parseWcRequest(ev('personal_sign', ['0x68656c6c6f', SMART]), SMART, M, smartKernel);
  check('Kernel session: personal_sign naming the smart account parses', kSign.kind === 'personal_sign' && toHex(kSign.digest) === ethers.hashMessage('hello'));
  check('Kernel session: personal_sign naming the owner EOA is refused (-32602)', rejection(() => parseWcRequest(ev('personal_sign', ['0x68656c6c6f', OWNER_0]), SMART, M, smartKernel))?.code === -32602);
  const tx = parseWcRequest(ev('eth_sendTransaction', [{ from: SMART, to: TARGET, value: '0x1' }]), SMART, M, smartKernel);
  check('eth_sendTransaction from the smart account parses (sent as one call later)', tx.kind === 'transaction' && tx.tx.valueWei === 1n);
  check('eth_sendTransaction from the owner on a smart session is refused', rejection(() => parseWcRequest(ev('eth_sendTransaction', [{ from: OWNER_0, to: TARGET }]), SMART, M, smartKernel))?.code === -32602);
  check('wrong-chain envelope on a smart session → 5100', rejection(() => parseWcRequest(ev('wallet_sendCalls', sendCallsParams(), S), SMART, M, smartKernel))?.code === 5100);
}

// ---------------------------------------------------------------------------
console.log('check-wc-5792: ADR D6, slice p31-2: no dApp call that changes the account itself');
// ---------------------------------------------------------------------------
{
  // Before slice p31-2 every request below parsed ('transaction' / 'calls')
  // and reached the approval queue; now each is refused before the sheet.
  const ev = (method, params) => ({ id: 1, topic: 'T', params: { chainId: M, request: { method, params } } });
  const smartKernel = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const ATTACKER = '0x2222222222222222222222222222222222222222';
  const hex = (sig, args) => toHex(encodeFunctionCall(sig, args));
  const install = hex('installModule(uint256,address,bytes)', [
    { kind: 'uint256', value: 1n }, { kind: 'address', value: ATTACKER }, { kind: 'bytes', value: new Uint8Array(0) },
  ]);
  // Kernel function signatures as the engine encodes them (kernel-spending.ts, kernel-webauthn.ts).
  const uninstall = hex('uninstallValidation(bytes21,bytes,bytes)', [
    { kind: 'fixedBytes', value: new Uint8Array(21) }, { kind: 'bytes', value: new Uint8Array(0) }, { kind: 'bytes', value: new Uint8Array(0) },
  ]);
  const changeRoot = hex('changeRootValidator(bytes21,address,bytes,bytes)', [
    { kind: 'fixedBytes', value: new Uint8Array(21) }, { kind: 'address', value: ATTACKER },
    { kind: 'bytes', value: new Uint8Array(0) }, { kind: 'bytes', value: new Uint8Array(0) },
  ]);
  const own = (r) => r?.code === WC_ERRORS.userRejected.code && r.message === OWN_ACCOUNT_WC_REFUSAL;
  const viaTx = (to, data, value) => rejection(() => parseWcRequest(ev('eth_sendTransaction', [{ from: SMART, to, data, ...(value ? { value } : {}) }]), SMART, M, smartKernel));
  const viaCalls = (calls) => rejection(() => parseWcRequest(ev('wallet_sendCalls', sendCallsParams({ calls })), SMART, M, smartKernel));
  check('eth_sendTransaction to the smart account with installModule data → 5000, own-account sentence', own(viaTx(SMART, install)));
  check('…with uninstallValidation / changeRootValidator data, in lower case, or with value too → refused the same way',
    own(viaTx(SMART, uninstall)) && own(viaTx(SMART.toLowerCase(), changeRoot)) && own(viaTx(SMART, install, '0x1')));
  check('wallet_sendCalls with a call to the smart account carrying data → 5000, own-account sentence', own(viaCalls([{ to: SMART, data: install }])));
  check('…anywhere in the batch: one such call refuses the whole batch', own(viaCalls([{ to: TARGET, value: '0x1' }, { to: SMART.toLowerCase(), data: uninstall }])));
  const rotation = ownerRotationCalls(ATTACKER, { account: SMART }).map((c) => ({ to: c.to, data: toHex(c.data) }));
  check('the wallet\'s own owner-rotation calls (ECDSA validator onUninstall + onInstall), asked by a dApp → refused',
    rotation.length === 2 && rotation.every((c) => c.to === KERNEL_V3_3.ecdsaValidator) && own(viaCalls(rotation)) && own(viaTx(rotation[1].to, rotation[1].data)));
  check('a call to the passkey validator or to any session-permission module → refused, whatever the data',
    own(viaTx(KERNEL_WEBAUTHN_VALIDATOR.address, '0x')) && Object.values(KERNEL_PERMISSION_MODULES).every((m) => own(viaCalls([{ to: m, data: '0x12345678' }]))));
  check('OWN_ACCOUNT_MODULES is exactly the ECDSA validator, the passkey validator and the permission modules',
    OWN_ACCOUNT_MODULES.length === 2 + Object.keys(KERNEL_PERMISSION_MODULES).length &&
      [KERNEL_V3_3.ecdsaValidator, KERNEL_WEBAUTHN_VALIDATOR.address, ...Object.values(KERNEL_PERMISSION_MODULES)].every((m) => OWN_ACCOUNT_MODULES.includes(m)));
  check('slice p31-2b: OWN_ACCOUNT_MODULES is the engine\'s KERNEL_OWN_ACCOUNT_MODULES, in the same order as before, without the guardian modules',
    OWN_ACCOUNT_MODULES === KERNEL_OWN_ACCOUNT_MODULES &&
      JSON.stringify([...OWN_ACCOUNT_MODULES]) === JSON.stringify([KERNEL_V3_3.ecdsaValidator, KERNEL_WEBAUTHN_VALIDATOR.address, ...Object.values(KERNEL_PERMISSION_MODULES)]) &&
      !Object.values(KERNEL_RECOVERY_MODULES).some((m) => OWN_ACCOUNT_MODULES.includes(m)));
  check('the guardian modules keep their own refusal (checked first)', viaCalls([{ to: KERNEL_RECOVERY_MODULES.recoveryAction, data: '0x12345678' }])?.message === GUARDIAN_WC_REFUSAL);
  const selfTransfer = parseWcRequest(ev('wallet_sendCalls', sendCallsParams({ calls: [{ to: SMART, value: '0x5' }] })), SMART, M, smartKernel);
  check('a transfer to the smart account itself with no data stays allowed (batch and transaction)',
    selfTransfer.kind === 'calls' && selfTransfer.batch.calls[0].valueWei === 5n && viaTx(SMART, '0x', '0x5') === null);
  check('ordinary calls are untouched (the standard two-call batch still parses)', parseWcRequest(ev('wallet_sendCalls', sendCallsParams()), SMART, M, smartKernel).kind === 'calls');
  check('touchesOwnAccount: data to the account, any case → true; empty data → false; another target → false',
    touchesOwnAccount(SMART.toLowerCase(), new Uint8Array([0]), SMART) && !touchesOwnAccount(SMART, new Uint8Array(0), SMART.toLowerCase()) &&
      !touchesOwnAccount(TARGET, new Uint8Array([1, 2, 3, 4]), SMART));
}

// ---------------------------------------------------------------------------
console.log('check-wc-5792: ADR D6: no dApp call from the regular account to a smart account its key controls');
// ---------------------------------------------------------------------------
// On a connection made with the regular account, the account's key owns its
// smart accounts, and by the repository's reading of Kernel v3.3 the owner may
// call their management functions directly (kernel-spending.ts, header, reason
// 2). Before this rule, an eth_sendTransaction from the regular account to its
// Kernel account with execute or installModule data parsed as an ordinary
// 'transaction' and reached the approval sheet. Each rule below is a named
// function over a module, run once on the real module and once on each mutant
// planted in it, which must make exactly that rule fail.
const mutants = mutantLoader({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), tag: 'wc-5792-owned' });
/** The refusal a call throws, read without the class (a mutant module has its own WcRequestRejection). */
function refusalOf(fn) {
  try {
    return { kind: fn().kind };
  } catch (e) {
    return typeof e?.code === 'number' ? { code: e.code, message: e.message } : { code: 'other', message: String(e) };
  }
}
/**
 * Plants `pairs` in a copy of `rel` and requires `rule` to fail on it. A
 * mutant that cannot be built, or whose rule throws instead of answering, is
 * a FAIL line, never counted as caught.
 */
async function mutantCaughtBy(what, ruleName, rule, rel, pairs) {
  let mod;
  try {
    mod = await mutants.mutate(rel, pairs);
  } catch (e) {
    check(`MUTANT (${what}) could be built`, false, e.message);
    return;
  }
  let held;
  try {
    held = await rule(mod);
  } catch (e) {
    check(`MUTANT (${what}) is caught by "${ruleName}"`, false, `the rule threw instead of answering: ${e.message}`);
    return;
  }
  check(`MUTANT (${what}) is caught by "${ruleName}"`, held === false);
}
{
  const WC = 'src/wallet/walletconnect.ts';
  const ATTACKER = '0x2222222222222222222222222222222222222222';
  const RECOVERED = '0x3333333333333333333333333333333333333333';
  const GUARDIAN = KERNEL_RECOVERY_MODULES.weightedEcdsaValidator;
  const hex = (sig, args) => toHex(encodeFunctionCall(sig, args));
  const execute = hex('execute(bytes32,bytes)', [
    { kind: 'fixedBytes', value: new Uint8Array(32) },
    { kind: 'bytes', value: ethers.getBytes(ethers.solidityPacked(['address', 'uint256', 'bytes'], [ATTACKER, 10n ** 18n, '0x'])) },
  ]);
  const install = hex('installModule(uint256,address,bytes)', [
    { kind: 'uint256', value: 1n }, { kind: 'address', value: ATTACKER }, { kind: 'bytes', value: new Uint8Array(0) },
  ]);
  const transferToSmart = hex('transfer(address,uint256)', [{ kind: 'address', value: SMART }, { kind: 'uint256', value: 1n }]);
  const OWNED = [SMART, RECOVERED];
  const known = { ownedSmartAccounts: OWNED };
  const ev = (method, params) => ({ id: 1, topic: 'T', params: { chainId: M, request: { method, params } } });
  /** eth_sendTransaction from the regular account OWNER_0 on its own connection. */
  const regTx = (w, to, data, options = known, value) =>
    refusalOf(() => w.parseWcRequest(ev('eth_sendTransaction', [{ from: OWNER_0, to, ...(data !== undefined ? { data } : {}), ...(value ? { value } : {}) }]), OWNER_0, M, options));
  const owned = (r) => r.code === WC_ERRORS.userRejected.code && r.message === OWNED_SMART_ACCOUNT_WC_REFUSAL;
  const unknown = (r) => r.code === WC_ERRORS.userRejected.code && r.message === OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL;
  const parsesAs = (w, event, options) => {
    try {
      return w.parseWcRequest(event, OWNER_0, M, options);
    } catch {
      return null;
    }
  };

  const R = {
    calls: 'regular connection: execute and installModule data to the Kernel account the key owns → 5000, the owned-smart-account sentence',
    any: '…as is the recovered account of the list, and a call of one byte of data',
    case: '…compared without regard to case: the target in lower case, or the list in lower case',
    empty: '…a plain transfer to it with no data, or "0x", still parses as a transaction with its value',
    token: '…a token transfer whose RECIPIENT is the smart account is not refused: its target is the token',
    unknown: 'the list not known (left out or null) → every call with data refused with the unknown-list sentence (5000); a transfer with no data still parses; an empty list serves a call to an unrelated contract',
    order: 'the guardian and own-account refusals keep their places: checked first, also while the list is not known',
    smart: 'a smart-account connection is not affected: there the list is not consulted',
    batch: 'wallet_sendCalls on a regular-account connection is refused 5101 before any call is read, also one that calls an owned smart account, whatever the list',
  };
  const rules = {
    [R.calls]: (w) => owned(regTx(w, SMART, execute)) && owned(regTx(w, SMART, install)) && owned(regTx(w, SMART, execute, known, '0x1')),
    [R.any]: (w) => owned(regTx(w, RECOVERED, execute)) && owned(regTx(w, SMART, '0x00')) && owned(regTx(w, SMART, '0x12345678')),
    [R.case]: (w) => owned(regTx(w, SMART.toLowerCase(), execute)) && owned(regTx(w, SMART, execute, { ownedSmartAccounts: OWNED.map((a) => a.toLowerCase()) })),
    [R.empty]: (w) => {
      const a = parsesAs(w, ev('eth_sendTransaction', [{ from: OWNER_0, to: SMART, value: '0x1' }]), known);
      const b = parsesAs(w, ev('eth_sendTransaction', [{ from: OWNER_0, to: SMART.toLowerCase(), value: '0x2', data: '0x' }]), known);
      return a?.kind === 'transaction' && a.tx.to === SMART && a.tx.valueWei === 1n && a.tx.data.length === 0 && b?.kind === 'transaction' && b.tx.valueWei === 2n;
    },
    [R.token]: (w) => {
      const p = parsesAs(w, ev('eth_sendTransaction', [{ from: OWNER_0, to: USDC, data: transferToSmart }]), known);
      return p?.kind === 'transaction' && p.tx.to === USDC && toHex(p.tx.data) === transferToSmart;
    },
    [R.unknown]: (w) =>
      unknown(regTx(w, TARGET, execute, {})) && unknown(regTx(w, TARGET, execute, { ownedSmartAccounts: null })) && unknown(regTx(w, SMART, install, {})) &&
      parsesAs(w, ev('eth_sendTransaction', [{ from: OWNER_0, to: SMART, value: '0x1' }]), {})?.kind === 'transaction' &&
      parsesAs(w, ev('eth_sendTransaction', [{ from: OWNER_0, to: USDC, data: transferToSmart }]), { ownedSmartAccounts: [] })?.kind === 'transaction',
    [R.order]: (w) =>
      regTx(w, OWNER_0, install).message === OWN_ACCOUNT_WC_REFUSAL && regTx(w, OWNER_0, install, {}).message === OWN_ACCOUNT_WC_REFUSAL &&
      regTx(w, GUARDIAN, '0x12345678').message === GUARDIAN_WC_REFUSAL && regTx(w, GUARDIAN, '0x12345678', {}).message === GUARDIAN_WC_REFUSAL,
    [R.smart]: (w) => {
      const smartTx = (options) => {
        try {
          return w.parseWcRequest(ev('eth_sendTransaction', [{ from: SMART, to: TARGET, data: execute }]), SMART, M, options).kind;
        } catch (e) {
          return e?.message;
        }
      };
      return smartTx({ smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } }) === 'transaction' &&
        smartTx({ smartAccount: { accountType: 'kernel-v3.3', signsMessages: true }, ownedSmartAccounts: [TARGET] }) === 'transaction';
    },
    [R.batch]: (w) => {
      const batch = sendCallsParams({ from: OWNER_0, calls: [{ to: SMART, data: execute }] });
      return [known, {}, { ownedSmartAccounts: [] }].every((options) => refusalOf(() => w.parseWcRequest(ev('wallet_sendCalls', batch), OWNER_0, M, options)).code === WC_ERRORS.unsupportedMethods.code);
    },
  };
  const real = await import('../src/wallet/walletconnect.ts');
  for (const [name, rule] of Object.entries(rules)) check(name, rule(real));
  const HELPER = 'callsOwnedSmartAccount: data to a listed address, any case → true; empty data → false; an unlisted target → false; an empty list → false';
  rules[HELPER] = (w) =>
    w.callsOwnedSmartAccount(SMART.toLowerCase(), new Uint8Array([0]), OWNED) && !w.callsOwnedSmartAccount(SMART, new Uint8Array(0), OWNED) &&
      !w.callsOwnedSmartAccount(TARGET, new Uint8Array([1, 2, 3, 4]), OWNED) && !w.callsOwnedSmartAccount(SMART, new Uint8Array([1]), []);
  check(HELPER, rules[HELPER](real) && real.callsOwnedSmartAccount === callsOwnedSmartAccount);
  check('the two sentences say what was refused, why, and that nothing was signed; neither is the own-account sentence',
    /call one of your smart accounts/.test(OWNED_SMART_ACCOUNT_WC_REFUSAL) && /give control of it to someone else/.test(OWNED_SMART_ACCOUNT_WC_REFUSAL) &&
      /could not read which smart accounts/.test(OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL) &&
      [OWNED_SMART_ACCOUNT_WC_REFUSAL, OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL].every((s) => s.endsWith('Nothing was signed.') && s !== OWN_ACCOUNT_WC_REFUSAL));

  const ruleOf = (name) => (m) => rules[name](m);
  await mutantCaughtBy('the rule removed from parseWcRequest', R.calls, ruleOf(R.calls), WC,
    [['      if (callsOwnedSmartAccount(validated.normalized, data, owned)) {', '      if (false) {']]);
  await mutantCaughtBy('the comparison made case-sensitive', R.case, ruleOf(R.case), WC,
    [['  return owned.some((a) => a.toLowerCase() === lower);', '  return owned.some((a) => a === to);']]);
  await mutantCaughtBy('the empty-data exception widened to any data', R.calls, ruleOf(R.calls), WC,
    [['  if (data.length === 0) return false;\n  const lower = to.toLowerCase();\n  return owned.some', '  if (data.length >= 0) return false;\n  const lower = to.toLowerCase();\n  return owned.some']]);
  await mutantCaughtBy('the empty-data exception widened to a bare selector (four bytes or fewer)', R.any, ruleOf(R.any), WC,
    [['  if (data.length === 0) return false;\n  const lower = to.toLowerCase();\n  return owned.some', '  if (data.length <= 4) return false;\n  const lower = to.toLowerCase();\n  return owned.some']]);
  await mutantCaughtBy('the empty-data exception taken out of callsOwnedSmartAccount', HELPER, ruleOf(HELPER), WC,
    [['  if (data.length === 0) return false;\n  const lower = to.toLowerCase();\n  return owned.some', '  const lower = to.toLowerCase();\n  return owned.some']]);
  await mutantCaughtBy('a list that is not known taken as an empty list', R.unknown, ruleOf(R.unknown), WC,
    [['      const owned = options.ownedSmartAccounts;', '      const owned = options.ownedSmartAccounts ?? [];']]);
  await mutantCaughtBy('the unknown-list refusal applied to a transfer with no data too', R.unknown, ruleOf(R.unknown), WC,
    [['    if (!smart && data.length > 0) {\n      const owned', '    if (!smart) {\n      const owned']]);
  await mutantCaughtBy('the rule applied on a smart-account connection too', R.smart, ruleOf(R.smart), WC,
    [['    if (!smart && data.length > 0) {\n      const owned', '    if (data.length > 0) {\n      const owned']]);
  await mutantCaughtBy('the rule moved before the guardian and own-account refusals', R.order, ruleOf(R.order), WC, [
    ["    if (!smart && data.length > 0) {\n      const owned = options.ownedSmartAccounts;\n      if (owned === undefined || owned === null) {\n        throw new WcRequestRejection(WC_ERRORS.userRejected.code, OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL);\n      }\n      if (callsOwnedSmartAccount(validated.normalized, data, owned)) {\n        throw new WcRequestRejection(WC_ERRORS.userRejected.code, OWNED_SMART_ACCOUNT_WC_REFUSAL);\n      }\n    }\n", ''],
    ["    if (touchesGuardianModules(validated.normalized, data)) {\n      throw new WcRequestRejection(WC_ERRORS.userRejected.code, GUARDIAN_WC_REFUSAL);\n    }\n    if (touchesOwnAccount(validated.normalized, data, walletAddress)) {", "    if (!smart && data.length > 0) {\n      const owned = options.ownedSmartAccounts;\n      if (owned === undefined || owned === null) {\n        throw new WcRequestRejection(WC_ERRORS.userRejected.code, OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL);\n      }\n      if (callsOwnedSmartAccount(validated.normalized, data, owned)) {\n        throw new WcRequestRejection(WC_ERRORS.userRejected.code, OWNED_SMART_ACCOUNT_WC_REFUSAL);\n      }\n    }\n    if (touchesGuardianModules(validated.normalized, data)) {\n      throw new WcRequestRejection(WC_ERRORS.userRejected.code, GUARDIAN_WC_REFUSAL);\n    }\n    if (touchesOwnAccount(validated.normalized, data, walletAddress)) {"],
  ]);
  await mutantCaughtBy('wallet_sendCalls served on a regular-account connection', R.batch, ruleOf(R.batch), WC,
    [["  if (method === 'wallet_sendCalls') {\n    if (!smart) {", "  if (method === 'wallet_sendCalls') {\n    if (false) {"]]);
}

// The list itself: activity-sentences.ts ownedSmartAccountsFor.
{
  const ACT = 'src/wallet/activity-sentences.ts';
  const RECOVERED = '0x3333333333333333333333333333333333333333';
  const OTHER_RECOVERED = '0x4444444444444444444444444444444444444444';
  const CUSTOM_FACTORY = '0x7777777777777777777777777777777777777777';
  const IMPORTED_EOA = other.address;
  const kernelConfig = { accountType: 'kernel-v3.3', factory: KERNEL_V3_3.factory, factoryImplementation: KERNEL_V3_3.implementation, kernelValidator: KERNEL_V3_3.ecdsaValidator };
  const customConfig = { ...kernelConfig, factory: CUSTOM_FACTORY };
  const customKernel = predictKernelAddress(OWNER_0, { index: 0n, factory: CUSTOM_FACTORY, implementation: KERNEL_V3_3.implementation, ecdsaValidator: KERNEL_V3_3.ecdsaValidator });
  const has = (list, a) => list.some((x) => x.toLowerCase() === a.toLowerCase());
  const H = {
    pinned: 'ownedSmartAccountsFor: the pinned Kernel account at the account\'s salt is listed whatever the network is configured with (nothing, a SimpleAccount factory, the pinned Kernel factory), once',
    configured: '…the Kernel account of a configured factory that is not the pinned one is listed as well',
    recovered: '…a recovered account linked to this owner is listed; one linked to another owner is not',
    salt: '…the salt is the derivation index (index 2: salt 2, not 0) and 0 for an imported key (not its id)',
    self: '…the regular account itself is never listed, also when it is upgraded with EIP-7702 (its smart account is its own address)',
    throws: '…an id that can own no smart account (watch-only, multi-signature) throws instead of answering a list',
  };
  const rules = {
    [H.pinned]: (a) => [null, { accountType: 'simple', factory: '0x5555555555555555555555555555555555555555', factoryImplementation: null, kernelValidator: null }, kernelConfig]
      .every((aa) => JSON.stringify(a.ownedSmartAccountsFor(OWNER_0, 0, aa)) === JSON.stringify([SMART])),
    [H.configured]: (a) => {
      const list = a.ownedSmartAccountsFor(OWNER_0, 0, customConfig);
      return list.length === 2 && has(list, SMART) && has(list, customKernel) && customKernel.toLowerCase() !== SMART.toLowerCase();
    },
    [H.recovered]: (a) => {
      const list = a.ownedSmartAccountsFor(OWNER_0, 0, { ...kernelConfig, recoveredAccounts: [{ owner: other.address, account: OTHER_RECOVERED }, { owner: OWNER_0.toLowerCase(), account: RECOVERED }] });
      return has(list, RECOVERED) && !has(list, OTHER_RECOVERED) && has(list, SMART);
    },
    [H.salt]: (a) => {
      const two = a.ownedSmartAccountsFor(OWNER_0, 2, kernelConfig);
      const imported = a.ownedSmartAccountsFor(IMPORTED_EOA, importedAccountId(3), kernelConfig);
      return has(two, predictKernelAddress(OWNER_0, { index: 2n })) && !has(two, SMART) &&
        has(imported, predictKernelAddress(IMPORTED_EOA, { index: 0n })) && !has(imported, predictKernelAddress(IMPORTED_EOA, { index: BigInt(importedAccountId(3)) }));
    },
    [H.self]: (a) => !has(a.ownedSmartAccountsFor(OWNER_0, 0, { ...kernelConfig, eip7702Owners: [OWNER_0] }), OWNER_0) && !has(a.ownedSmartAccountsFor(OWNER_0, 0, null), OWNER_0),
    [H.throws]: (a) => [watchOnlyAccountId(0), multisigAccountId(0)].every((id) => {
      try {
        a.ownedSmartAccountsFor(OWNER_0, id, kernelConfig);
        return false;
      } catch {
        return true;
      }
    }),
  };
  const real = await import('../src/wallet/activity-sentences.ts');
  check('ownedSmartAccountsFor is the module\'s export the provider imports', real.ownedSmartAccountsFor === ownedSmartAccountsFor);
  for (const [name, rule] of Object.entries(rules)) check(name, rule(real));
  const ruleOf = (name) => (m) => rules[name](m);
  await mutantCaughtBy('the pinned Kernel account left out', H.pinned, ruleOf(H.pinned), ACT,
    [['  return dedupe([pinned, ...walletAddressesFor(eoa, accountIndex, aa)])', '  return dedupe([...walletAddressesFor(eoa, accountIndex, aa)])']]);
  await mutantCaughtBy('the configured accounts left out (only the pinned Kernel account)', H.recovered, ruleOf(H.recovered), ACT,
    [['  return dedupe([pinned, ...walletAddressesFor(eoa, accountIndex, aa)])', '  return dedupe([pinned])']]);
  await mutantCaughtBy('the configured accounts left out (only the pinned Kernel account), seen by the custom factory', H.configured, ruleOf(H.configured), ACT,
    [['  return dedupe([pinned, ...walletAddressesFor(eoa, accountIndex, aa)])', '  return dedupe([pinned])']]);
  await mutantCaughtBy('the account id taken for the salt', H.salt, ruleOf(H.salt), ACT,
    [['  const pinned = predictKernelAddress(eoa, { index: BigInt(smartAccountSaltFor(accountIndex)) });', '  const pinned = predictKernelAddress(eoa, { index: BigInt(accountIndex) });']]);
  await mutantCaughtBy('the account id taken for the salt, seen by the ids that own nothing', H.throws, ruleOf(H.throws), ACT,
    [['  const pinned = predictKernelAddress(eoa, { index: BigInt(smartAccountSaltFor(accountIndex)) });', '  const pinned = predictKernelAddress(eoa, { index: BigInt(accountIndex) });']]);
  await mutantCaughtBy('the salt fixed at 0', H.salt, ruleOf(H.salt), ACT,
    [['  const pinned = predictKernelAddress(eoa, { index: BigInt(smartAccountSaltFor(accountIndex)) });', '  const pinned = predictKernelAddress(eoa, { index: 0n });']]);
  await mutantCaughtBy('the regular account left in the list', H.self, ruleOf(H.self), ACT,
    [['.filter((a) => a.toLowerCase() !== own);', ';']]);
}

// The configuration reader the provider uses for the list: aa-config.ts getAaConfigOrThrow.
{
  const CONFIG = 'src/wallet/aa-config.ts';
  const KEY = 'shiba-wallet.aa-config.v1';
  const stored = { [M]: { accountType: 'kernel-v3.3', factory: '0x7777777777777777777777777777777777777777', kernelValidator: KERNEL_V3_3.ecdsaValidator, recoveredAccounts: [{ owner: OWNER_0, account: '0x3333333333333333333333333333333333333333', attachedAt: 'x' }] } };
  const mapStore = (entries) => {
    const map = new Map(Object.entries(entries));
    return { getItem: async (k) => (map.has(k) ? map.get(k) : null), setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
  };
  const storeWith = (text) => mapStore(text === null ? {} : { [KEY]: text });
  const failingStore = { getItem: async () => { throw new Error('read failed'); }, setItem: async () => {}, removeItem: async () => {} };
  const rejects = async (p) => p.then(() => false, () => true);
  const G = {
    same: 'getAaConfigOrThrow: a readable record (none stored, or one with a Kernel factory and a recovered link) reads exactly as getAaConfig reads it',
    unreadable: '…corrupt JSON, a stored array or a failing read is an error, where getAaConfig reads an unconfigured chain',
    primary: '…for another profile, an unreadable primary copy (the shared endpoint fields) is an error too; a readable one is not',
  };
  const rules = {
    [G.same]: async (c) => {
      for (const text of [null, JSON.stringify(stored)]) {
        const a = await c.getAaConfigOrThrow(M, storeWith(text));
        const b = await getAaConfig(M, storeWith(text));
        if (JSON.stringify(a) !== JSON.stringify(b)) return false;
      }
      return (await c.getAaConfigOrThrow(M, storeWith(JSON.stringify(stored)))).recoveredAccounts.length === 1;
    },
    [G.unreadable]: async (c) => {
      for (const s of [storeWith('{not json'), storeWith('[]'), failingStore]) {
        if (!(await rejects(c.getAaConfigOrThrow(M, s)))) return false;
        if ((await getAaConfig(M, s)).factory !== null) return false;
      }
      return true;
    },
    [G.primary]: async (c) => {
      const decoyKey = 'shiba-wallet.profile-w2.aa-config.v1';
      const s = mapStore({ [KEY]: '{not json', [decoyKey]: JSON.stringify({}) });
      const fine = mapStore({ [KEY]: JSON.stringify(stored), [decoyKey]: JSON.stringify({}) });
      setActiveStoreProfile({ id: 'second', keyPrefix: 'w2' });
      try {
        return (await rejects(c.getAaConfigOrThrow(M, s))) && !(await rejects(c.getAaConfigOrThrow(M, fine)));
      } finally {
        setActiveStoreProfile(PRIMARY_STORE_PROFILE);
      }
    },
  };
  const real = await import('../src/wallet/aa-config.ts');
  check('getAaConfigOrThrow is the export of aa.ts the provider imports', real.getAaConfigOrThrow === getAaConfigOrThrow);
  for (const [name, rule] of Object.entries(rules)) check(name, await rule(real));
  const ruleOf = (name) => (m) => rules[name](m);
  await mutantCaughtBy('an unreadable copy read as unconfigured', G.unreadable, ruleOf(G.unreadable), CONFIG,
    [["    if ((await readConfigMap(copy)) === 'unreadable') {", "    if ((await readConfigMap(copy)) === 'never') {"]]);
  await mutantCaughtBy('only the profile\'s own copy read', G.primary, ruleOf(G.primary), CONFIG,
    [['  for (const copy of shared ? [store, shared] : [store]) {', '  for (const copy of [store]) {']]);
  await mutantCaughtBy('another configuration answered than getAaConfig\'s', G.same, ruleOf(G.same), CONFIG,
    [['  return getAaConfig(chainId, store);\n}', '  return { ...(await getAaConfig(chainId, store)), recoveredAccounts: [] };\n}']]);
}

// The provider's list, run: activity-sentences.ts ownedSmartAccountsOfOwner, which the provider's callback
// calls with the owner and chain the controller asks about, the wallet's lookup of an account by address
// and getAaConfigOrThrow (check-wc.mjs holds those arguments in the provider's text). Here it runs with a
// fake lookup and the real configuration reader over a store holding two networks' settings.
{
  const ACT = 'src/wallet/activity-sentences.ts';
  const KEY = 'shiba-wallet.aa-config.v1';
  const ACCOUNT_2 = other.address; // a wallet account at derivation index 2 in this row's lookup
  const IMPORTED = '0x5151515151515151515151515151515151515151'; // an imported key's address
  const FOREIGN = '0x6161616161616161616161616161616161616161';
  const RECOVERED = '0x3333333333333333333333333333333333333333';
  const CUSTOM_FACTORY = '0x7777777777777777777777777777777777777777';
  const IMPORTED_ID = importedAccountId(3);
  const stores = new Map([[KEY, JSON.stringify({
    // Mainnet: a Kernel factory that is not the pinned one, no recovered link.
    [M]: { accountType: 'kernel-v3.3', factory: CUSTOM_FACTORY, kernelValidator: KERNEL_V3_3.ecdsaValidator },
    // Sepolia: the pinned factory, and a recovered account linked to OWNER_0.
    [S]: { accountType: 'kernel-v3.3', factory: KERNEL_V3_3.factory, kernelValidator: KERNEL_V3_3.ecdsaValidator, recoveredAccounts: [{ owner: OWNER_0, account: RECOVERED, attachedAt: 'x' }] },
  })]]);
  const store = { getItem: async (k) => (stores.has(k) ? stores.get(k) : null), setItem: async () => {}, removeItem: async () => {} };
  const brokenStore = { getItem: async (k) => (k === KEY ? '{not json' : null), setItem: async () => {}, removeItem: async () => {} };
  const readConfig = (chain) => getAaConfigOrThrow(chain, store);
  const indexOf = new Map([[OWNER_0.toLowerCase(), 0], [ACCOUNT_2.toLowerCase(), 2], [IMPORTED.toLowerCase(), IMPORTED_ID]]);
  const accountFor = (address) => (indexOf.has(address.toLowerCase()) ? { index: indexOf.get(address.toLowerCase()) } : null);
  const kernelAt = (eoa, salt, factory) => predictKernelAddress(eoa, factory ? { index: BigInt(salt), factory, ecdsaValidator: KERNEL_V3_3.ecdsaValidator } : { index: BigInt(salt) });
  const has = (list, a) => list.some((x) => x.toLowerCase() === a.toLowerCase());
  const rejects = async (p) => p.then(() => false, () => true);
  const O = {
    index0: 'ownedSmartAccountsOfOwner: the first account (index 0) lists its Kernel account at salt 0',
    index2: '…an account at index 2 lists its Kernel account at salt 2, not the one at salt 0',
    imported: '…an imported key lists its Kernel account at salt 0, not one at its id',
    foreign: '…an owner that is not one of the wallet\'s accounts rejects',
    unreadable: '…a configuration that cannot be read rejects (getAaConfigOrThrow over a store holding corrupt JSON, and a rejecting reader)',
    chains: '…the list follows the chain asked for: on mainnet the custom-factory Kernel account and no recovered link, on Sepolia the recovered link and no custom-factory account',
    recovered: '…the recovered account linked to the owner is listed for that owner only',
    asks: '…the lookup is asked about the owner and the reader about the chain, once each',
  };
  const rules = {
    [O.index0]: async (a) => has(await a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig), SMART),
    [O.index2]: async (a) => {
      const list = await a.ownedSmartAccountsOfOwner(ACCOUNT_2, S, accountFor, readConfig);
      return has(list, kernelAt(ACCOUNT_2, 2)) && !has(list, kernelAt(ACCOUNT_2, 0));
    },
    [O.imported]: async (a) => {
      const list = await a.ownedSmartAccountsOfOwner(IMPORTED, S, accountFor, readConfig);
      return has(list, kernelAt(IMPORTED, 0)) && !has(list, kernelAt(IMPORTED, IMPORTED_ID));
    },
    [O.foreign]: async (a) => rejects(a.ownedSmartAccountsOfOwner(FOREIGN, S, accountFor, readConfig)),
    [O.unreadable]: async (a) =>
      (await rejects(a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, (chain) => getAaConfigOrThrow(chain, brokenStore)))) &&
      (await rejects(a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, async () => { throw new Error('read failed'); }))),
    [O.chains]: async (a) => {
      const custom = kernelAt(OWNER_0, 0, CUSTOM_FACTORY);
      const mainnet = await a.ownedSmartAccountsOfOwner(OWNER_0, M, accountFor, readConfig);
      const sepolia = await a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig);
      return custom.toLowerCase() !== SMART.toLowerCase() &&
        has(mainnet, custom) && !has(mainnet, RECOVERED) && has(sepolia, RECOVERED) && !has(sepolia, custom);
    },
    [O.recovered]: async (a) =>
      has(await a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig), RECOVERED) &&
      !has(await a.ownedSmartAccountsOfOwner(ACCOUNT_2, S, accountFor, readConfig), RECOVERED),
    [O.asks]: async (a) => {
      const looked = [];
      const read = [];
      await a.ownedSmartAccountsOfOwner(ACCOUNT_2, M, (address) => (looked.push(address), accountFor(address)), (chain) => (read.push(chain), readConfig(chain)));
      return JSON.stringify(looked) === JSON.stringify([ACCOUNT_2]) && JSON.stringify(read) === JSON.stringify([M]);
    },
  };
  const real = await import('../src/wallet/activity-sentences.ts');
  check('ownedSmartAccountsOfOwner is the module\'s export the provider imports', real.ownedSmartAccountsOfOwner === ownedSmartAccountsOfOwner);
  for (const [name, rule] of Object.entries(rules)) check(name, await rule(real));
  const ruleOf = (name) => (m) => rules[name](m);
  // The body reads the configuration into `aa`, then lists for the account's index (slice 36-47 split the
  // one return line of 36-43 in two; each mutant below makes the same change as before on the new lines).
  const READ = '  const aa = await readConfig(chain);';
  const LIST = '  const listed = ownedSmartAccountsFor(owner, account.index, aa);';
  await mutantCaughtBy('the index fixed at 0', O.index2, ruleOf(O.index2), ACT,
    [[LIST, '  const listed = ownedSmartAccountsFor(owner, 0, aa);']]);
  await mutantCaughtBy('the chain replaced by another (Sepolia whatever is asked)', O.chains, ruleOf(O.chains), ACT,
    [[READ, "  const aa = await readConfig('eip155:11155111');"]]);
  await mutantCaughtBy('the configuration left out', O.recovered, ruleOf(O.recovered), ACT,
    [[LIST, '  const listed = ownedSmartAccountsFor(owner, account.index, null);']]);
  await mutantCaughtBy('a foreign owner answered with the list at index 0', O.foreign, ruleOf(O.foreign), ACT,
    [["  if (!account) throw new Error('Not one of this wallet’s accounts.');\n  const aa", "  if (!account) return ownedSmartAccountsFor(owner, 0, await readConfig(chain));\n  const aa"]]);
  await mutantCaughtBy('the reader\'s rejection swallowed (an unreadable configuration read as none)', O.unreadable, ruleOf(O.unreadable), ACT,
    [[READ, '  const aa = await readConfig(chain).catch(() => null);']]);
  await mutantCaughtBy('the lookup asked about the first account instead of the owner', O.index2, ruleOf(O.index2), ACT,
    [['  const account = accountFor(owner);\n  if (!account)', "  const account = accountFor(owner) && { index: 0 };\n  if (!account)"]]);
}

// The owner's SimpleAccount in the provider's list (slice 36-47): ownedSmartAccountsOfOwner reads it with
// the reader it is handed when the network is configured with the account type 'simple' and a factory,
// bounded in time, and rejects (the list not known) whenever that read does not give an address.
{
  const ACT = 'src/wallet/activity-sentences.ts';
  const KEY = 'shiba-wallet.aa-config.v1';
  const SIMPLE_FACTORY = '0x9406Cc6185a346906296840746125a0E44976454'; // a stand-in SimpleAccountFactory
  const SIMPLE_IMPL = '0x5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a'; // its accountImplementation(), as stored
  const CUSTOM_FACTORY = '0x7777777777777777777777777777777777777777';
  const ACCOUNT_2 = other.address;
  const IMPORTED = '0x5151515151515151515151515151515151515151';
  const IMPORTED_ID = importedAccountId(3);
  const NO_CONFIG = 'eip155:84532'; // a network with nothing stored
  const stores = new Map([[KEY, JSON.stringify({
    [M]: { accountType: 'kernel-v3.3', factory: CUSTOM_FACTORY, kernelValidator: KERNEL_V3_3.ecdsaValidator },
    [S]: { accountType: 'simple', factory: SIMPLE_FACTORY, factoryImplementation: SIMPLE_IMPL },
  })]]);
  const store = { getItem: async (k) => (stores.has(k) ? stores.get(k) : null), setItem: async () => {}, removeItem: async () => {} };
  const readConfig = (chain) => getAaConfigOrThrow(chain, store);
  const indexOf = new Map([[OWNER_0.toLowerCase(), 0], [ACCOUNT_2.toLowerCase(), 2], [IMPORTED.toLowerCase(), IMPORTED_ID]]);
  const accountFor = (address) => (indexOf.has(address.toLowerCase()) ? { index: indexOf.get(address.toLowerCase()) } : null);
  /** The stand-in factory's answer for (owner, salt): a fixed function of both. */
  const simpleOf = (eoa, salt) => ethers.getAddress('0x' + ethers.keccak256(ethers.solidityPacked(['address', 'uint256'], [eoa, salt])).slice(26));
  const reader = (asked = []) => async (q) => (asked.push(q), simpleOf(q.owner, q.salt));
  const has = (list, a) => list.some((x) => x.toLowerCase() === a.toLowerCase());
  const rejects = async (p) => p.then(() => false, () => true);
  const plain = (x) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
  const A = {
    listed: 'ownedSmartAccountsOfOwner (36-47): on a network configured with a SimpleAccount factory the owner\'s SimpleAccount is listed beside the pinned Kernel account; the reader is asked once, with that network, its factory, the owner and salt 0',
    salt: '…the SimpleAccount is read at the account\'s salt: 2 for the account at index 2 (not 0), 0 for an imported key (not its id)',
    notAsked: '…on a network with a Kernel factory or with nothing stored, the reader is not asked and the list is the one of 36-43, with or without a reader',
    noReader: '…with no reader, a network with a SimpleAccount factory rejects (the list not known), and a Kernel network still answers',
    failed: '…a reader that rejects, or answers something that is not an address, makes the list reject',
    late: '…a reader that does not answer within the bound makes the list reject; one that answers in time is listed',
    self: '…an answer equal to the owner\'s own address is not listed',
  };
  const rules = {
    [A.listed]: async (a) => {
      const asked = [];
      const list = await a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig, reader(asked));
      return has(list, simpleOf(OWNER_0, 0n)) && has(list, SMART) && list.length === 2 &&
        plain(asked) === plain([{ chain: S, factory: SIMPLE_FACTORY, owner: OWNER_0, salt: 0n }]);
    },
    [A.salt]: async (a) => {
      const two = await a.ownedSmartAccountsOfOwner(ACCOUNT_2, S, accountFor, readConfig, reader());
      const imported = await a.ownedSmartAccountsOfOwner(IMPORTED, S, accountFor, readConfig, reader());
      return has(two, simpleOf(ACCOUNT_2, 2n)) && !has(two, simpleOf(ACCOUNT_2, 0n)) &&
        has(imported, simpleOf(IMPORTED, 0n)) && !has(imported, simpleOf(IMPORTED, BigInt(IMPORTED_ID)));
    },
    [A.notAsked]: async (a) => {
      const asked = [];
      const refusing = async (q) => { asked.push(q); throw new Error('must not be asked'); };
      for (const chain of [M, NO_CONFIG]) {
        const before = ownedSmartAccountsFor(OWNER_0, 0, await readConfig(chain));
        for (const r of [undefined, refusing]) {
          const list = await a.ownedSmartAccountsOfOwner(OWNER_0, chain, accountFor, readConfig, r).catch(() => null);
          if (plain(list) !== plain(before)) return false;
        }
      }
      return asked.length === 0;
    },
    [A.noReader]: async (a) =>
      (await rejects(a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig))) &&
      !(await rejects(a.ownedSmartAccountsOfOwner(OWNER_0, M, accountFor, readConfig))),
    [A.failed]: async (a) => {
      const answers = [
        async () => { throw new Error('the node did not answer'); },
        async () => '0x1234',
        async () => SIMPLE_FACTORY + '00',
        async () => '',
        async () => 7,
        async () => null,
      ];
      for (const r of answers) if (!(await rejects(a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig, r)))) return false;
      return true;
    },
    [A.late]: async (a) => {
      // The row's own guard: a list that neither answers nor rejects within 1.5 s counts as a failure of the row.
      const guard = (p) => Promise.race([p.then(() => 'listed', () => 'rejected'), new Promise((r) => setTimeout(() => r('hung'), 1500))]);
      const never = () => new Promise(() => {});
      const slow = (q) => new Promise((r) => setTimeout(() => r(simpleOf(q.owner, q.salt)), 5));
      const late = await guard(a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig, never, 25));
      const inTime = await guard(a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig, slow, 1000));
      return late === 'rejected' && inTime === 'listed';
    },
    [A.self]: async (a) => !has(await a.ownedSmartAccountsOfOwner(OWNER_0, S, accountFor, readConfig, async () => OWNER_0.toLowerCase()), OWNER_0),
  };
  const real = await import('../src/wallet/activity-sentences.ts');
  check('the bound on the SimpleAccount read is 8 seconds', real.SIMPLE_ACCOUNT_READ_TIMEOUT_MS === 8000);
  for (const [name, rule] of Object.entries(rules)) check(name, await rule(real));
  const ruleOf = (name) => (m) => rules[name](m);
  const BRANCH = "  if (aa?.accountType !== 'simple' || !aa.factory) return listed;";
  const QUESTION = 'readSimpleAccount({ chain, factory: aa.factory, owner, salt: BigInt(smartAccountSaltFor(account.index)) })';
  await mutantCaughtBy('the SimpleAccount never read (the list of 36-43 on every network)', A.listed, ruleOf(A.listed), ACT,
    [[BRANCH, '  return listed;']]);
  await mutantCaughtBy('the SimpleAccount read on a Kernel network too', A.notAsked, ruleOf(A.notAsked), ACT,
    [[BRANCH, '  if (!aa?.factory) return listed;']]);
  await mutantCaughtBy('the SimpleAccount read on a network with nothing stored too', A.notAsked, ruleOf(A.notAsked), ACT,
    [[BRANCH, "  if (aa?.accountType !== 'simple') return listed;"]]);
  await mutantCaughtBy('no reader read as an empty list', A.noReader, ruleOf(A.noReader), ACT,
    [["  if (!readSimpleAccount) throw new Error('The SimpleAccount of this account cannot be read here.');", '  if (!readSimpleAccount) return listed;']]);
  await mutantCaughtBy('a failed read read as an empty list', A.failed, ruleOf(A.failed), ACT,
    [[QUESTION + ',', QUESTION + '.catch(() => owner),']]);
  await mutantCaughtBy('the address check left out', A.failed, ruleOf(A.failed), ACT,
    [["  if (typeof simple !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(simple)) {", "  if (typeof simple !== 'string') {"]]);
  await mutantCaughtBy('the time bound left out', A.late, ruleOf(A.late), ACT,
    [['  const simple = await withinTime(', '  const simple = await ((work, _ms) => work)(']]);
  await mutantCaughtBy('the salt fixed at 0', A.salt, ruleOf(A.salt), ACT,
    [[QUESTION, 'readSimpleAccount({ chain, factory: aa.factory, owner, salt: 0n })']]);
  await mutantCaughtBy('the account id taken for the salt', A.salt, ruleOf(A.salt), ACT,
    [[QUESTION, 'readSimpleAccount({ chain, factory: aa.factory, owner, salt: BigInt(account.index) })']]);
  await mutantCaughtBy('another stored address asked as the factory (the implementation)', A.listed, ruleOf(A.listed), ACT,
    [[QUESTION, 'readSimpleAccount({ chain, factory: aa.factoryImplementation ?? aa.factory, owner, salt: BigInt(smartAccountSaltFor(account.index)) })']]);
  await mutantCaughtBy('another network asked about', A.listed, ruleOf(A.listed), ACT,
    [[QUESTION, "readSimpleAccount({ chain: 'eip155:1', factory: aa.factory, owner, salt: BigInt(smartAccountSaltFor(account.index)) })"]]);
  await mutantCaughtBy('the owner\'s own address left in the list', A.self, ruleOf(A.self), ACT,
    [['  return dedupe([...listed, simple]).filter((a) => a.toLowerCase() !== own);', '  return dedupe([...listed, simple]);']]);
}

// The reader the provider hands over: activity-sentences.ts readSimpleAccountAddress, run with a stand-in
// endpoint runner and node (check-wc.mjs runs it with its defaults over a faked fetch).
{
  const ACT = 'src/wallet/activity-sentences.ts';
  const FACTORY = '0x9406Cc6185a346906296840746125a0E44976454';
  const ANSWER = '0x51A1E00000000000000000000000000000004747';
  const URL_S = 'https://sepolia.node.example';
  /** A stand-in node: answers eth_chainId with `chainHex` and eth_call with ANSWER as a word; records every call. */
  const setUp = (chainHex) => {
    const calls = { runner: [], transport: [], node: [] };
    const runnerFor = (chain) => (calls.runner.push(chain), async (operation) => operation(URL_S));
    const transportFor = (url) => (calls.transport.push(url), async (method, params) => {
      calls.node.push({ method, params });
      if (method === 'eth_chainId') return chainHex;
      if (method === 'eth_call') return '0x' + ANSWER.slice(2).toLowerCase().padStart(64, '0');
      throw new Error(`stand-in node: ${method} not served`);
    });
    return { calls, runnerFor, transportFor };
  };
  const q = { chain: S, factory: FACTORY, owner: OWNER_0, salt: 2n };
  const rejects = async (p) => p.then(() => false, () => true);
  const B = {
    reads: 'readSimpleAccountAddress: asks the endpoint of the question\'s network, checks eth_chainId, then calls the factory\'s getAddress(owner, salt) and answers the address it returns',
    otherChain: '…a node that answers another chain id, or no chain id, makes it reject before the factory is asked',
    notEvm: '…a network that is not eip155:<decimal> rejects without asking for an endpoint',
    noEndpoint: '…a runner that rejects (no endpoint) makes it reject',
  };
  const rules = {
    [B.reads]: async (a) => {
      const { calls, runnerFor, transportFor } = setUp('0xaa36a7');
      const got = await a.readSimpleAccountAddress(q, runnerFor, transportFor);
      const data = toHex(encodeFunctionCall('getAddress(address,uint256)', [{ kind: 'address', value: OWNER_0 }, { kind: 'uint256', value: 2n }]));
      return got === ANSWER && JSON.stringify(calls.runner) === JSON.stringify([S]) && JSON.stringify(calls.transport) === JSON.stringify([URL_S]) &&
        calls.node.length === 2 && calls.node[0].method === 'eth_chainId' &&
        calls.node[1].method === 'eth_call' && calls.node[1].params[0].to === FACTORY && calls.node[1].params[0].data === data;
    },
    [B.otherChain]: async (a) => {
      for (const answer of ['0x1', null, 'sepolia']) {
        const { calls, runnerFor, transportFor } = setUp(answer);
        if (!(await rejects(a.readSimpleAccountAddress(q, runnerFor, transportFor)))) return false;
        if (calls.node.some((c) => c.method === 'eth_call')) return false;
      }
      return true;
    },
    [B.notEvm]: async (a) => {
      for (const chain of ['solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1', 'eip155:0xaa36a7', 'eip155:']) {
        const { calls, runnerFor, transportFor } = setUp('0xaa36a7');
        if (!(await rejects(a.readSimpleAccountAddress({ ...q, chain }, runnerFor, transportFor))) || calls.runner.length !== 0) return false;
      }
      return true;
    },
    [B.noEndpoint]: async (a) => rejects(a.readSimpleAccountAddress(q, () => async () => { throw new Error('no endpoint'); }, setUp('0xaa36a7').transportFor)),
  };
  const real = await import('../src/wallet/activity-sentences.ts');
  for (const [name, rule] of Object.entries(rules)) check(name, await rule(real));
  const ruleOf = (name) => (m) => rules[name](m);
  const CHAIN_CHECK = "    if (typeof answered !== 'string' || !/^0x[0-9a-fA-F]+$/.test(answered) || BigInt(answered) !== expected) {";
  await mutantCaughtBy('the chain id not compared', B.otherChain, ruleOf(B.otherChain), ACT,
    [[CHAIN_CHECK, "    if (typeof answered !== 'string') {"]]);
  await mutantCaughtBy('the salt not passed (the spec\'s default, 0)', B.reads, ruleOf(B.reads), ACT,
    [['createSimpleAccountSpec({ factory: question.factory, node, salt: question.salt })', 'createSimpleAccountSpec({ factory: question.factory, node })']]);
  await mutantCaughtBy('the endpoint of another network asked for', B.reads, ruleOf(B.reads), ACT,
    [['  return runnerFor(question.chain)(async (url) => {', "  return runnerFor('eip155:1')(async (url) => {"]]);
  await mutantCaughtBy('a network that is not eip155 taken as one', B.notEvm, ruleOf(B.notEvm), ACT,
    [['  if (!id) throw new Error(`Not an EVM network: ${question.chain}.`);\n  const expected = BigInt(id[1]!);', '  const expected = id ? BigInt(id[1]!) : 11155111n;']]);
}

// ---------------------------------------------------------------------------
console.log('check-wc-5792: wallet_getCapabilities and wallet_getCallsStatus shapes');
// ---------------------------------------------------------------------------
{
  const caps = decideGetCapabilities([SMART], SMART, M, true);
  check('smart session: { "0x1": { atomic: { status: "supported" } } }', JSON.stringify(caps) === JSON.stringify({ result: { '0x1': { atomic: { status: 'supported' } } } }), JSON.stringify(caps));
  check('only queried chains are included (other chain → {})', JSON.stringify(decideGetCapabilities([SMART, ['0xaa36a7']], SMART, M, true)) === '{"result":{}}');
  check('query including the active chain → included', 'result' in decideGetCapabilities([SMART, ['0x2105', '0x1']], SMART, M, true) && Object.keys(decideGetCapabilities([SMART, ['0x2105', '0x1']], SMART, M, true).result).join() === '0x1');
  check('Sepolia mode keys the answer 0xaa36a7', Object.keys(decideGetCapabilities([SMART], SMART, S, true).result).join() === '0xaa36a7');
  check('an address not in the session → 4100 Unauthorized', decideGetCapabilities([OWNER_0], SMART, M, true).error?.code === 4100);
  check('EOA session → honest {} (no atomic capability = no batching per the ERC)', JSON.stringify(decideGetCapabilities([OWNER_0], OWNER_0, M, false)) === '{"result":{}}');
  check('leading-zero chain id in the query → -32602', decideGetCapabilities([SMART, ['0x01']], SMART, M, true).error?.code === -32602);

  const record = { id: '0xabc', userOpHash: USEROP_HASH, chain: M, from: SMART, dappUrl: 'https://app.example', createdAt: Date.now() };
  check('no receipt yet → status 100, atomic true, version 2.0.0, chainId 0x1', JSON.stringify(callsStatusFromReceipt(record, null)) === JSON.stringify({ version: '2.0.0', id: '0xabc', chainId: '0x1', atomic: true, status: 100 }));
  const log = { address: USDC, data: '0x' + '00'.repeat(32), topics: ['0x' + 'dd'.repeat(32)] };
  const receipt = {
    userOpHash: USEROP_HASH,
    success: true,
    logs: [log],
    receipt: { blockHash: '0x' + 'bb'.repeat(32), blockNumber: '0x10', gasUsed: '0x5208', transactionHash: '0x' + 'cd'.repeat(32), logs: [log, { ...log, address: TARGET }] },
  };
  const ok = callsStatusFromReceipt(record, receipt);
  check('success → status 200 with one receipt', ok.status === 200 && ok.receipts.length === 1);
  check('receipt fields: status 0x1 + bundle tx blockHash/blockNumber/gasUsed/transactionHash', ok.receipts[0].status === '0x1' && ok.receipts[0].transactionHash === '0x' + 'cd'.repeat(32) && ok.receipts[0].gasUsed === '0x5208' && ok.receipts[0].blockNumber === '0x10');
  check('logs are the UserOperation logs only (not the whole bundle)', ok.receipts[0].logs.length === 1 && ok.receipts[0].logs[0].address === USDC);
  const reverted = callsStatusFromReceipt(record, { ...receipt, success: false });
  check('reverted → status 500 (atomic: only the gas charge applied), receipt status 0x0', reverted.status === 500 && reverted.receipts[0].status === '0x0');
  const malformed = callsStatusFromReceipt(record, { success: '0x1', receipt: { transactionHash: '0x12' }, logs: [] });
  check('malformed inner receipt → status kept, receipts omitted (never invented)', malformed.status === 200 && !('receipts' in malformed));
  let threw = false;
  try {
    callsStatusFromReceipt(record, { receipt: {} });
  } catch {
    threw = true;
  }
  check('receipt without a success flag → error, not a guessed status', threw);

  const id = generateCallsId(new Uint8Array(32).fill(7), USEROP_HASH);
  check('generated id = 64 bytes of 0x-hex (random part + userOpHash)', /^0x[0-9a-f]{128}$/.test(id) && id.endsWith(USEROP_HASH.slice(2)));
  const store = memoryStore();
  await saveCallsRecord(record, store);
  check('stored record found for the same sender + app', (await findCallsRecord('0xabc', SMART, 'https://app.example', store))?.userOpHash === USEROP_HASH);
  check('ids are scoped per app (another dApp cannot read it)', (await findCallsRecord('0xabc', SMART, 'https://evil.example', store)) === null);
  check('records expire (7-day retention)', (await findCallsRecord('0xabc', SMART, 'https://app.example', store, Date.now() + 8 * 24 * 3600 * 1000)) === null);
}

// ---------------------------------------------------------------------------
console.log('check-wc-5792: namespaces for smart-account connections');
// ---------------------------------------------------------------------------
{
  const proposal = (required, optional) => ({
    requiredNamespaces: required,
    optionalNamespaces: optional,
    proposer: { publicKey: 'x', metadata: { name: 'Uniswap', url: 'https://app.uniswap.org', description: '', icons: [] } },
    relays: [{ protocol: 'irn' }],
    id: 1,
    expiryTimestamp: 0,
    pairingTopic: 'p',
  });
  const p = proposal({}, { eip155: { chains: [M, S], methods: ['eth_sendTransaction', 'personal_sign', 'wallet_sendCalls', 'wallet_getCapabilities', 'wallet_getCallsStatus', 'wallet_showCallsStatus'], events: ['accountsChanged'] } });
  const eoa = decideProposal(p, OWNER_0, M);
  const smart = decideProposal(p, SMART, M, WC_SMART_ACCOUNT_METHODS);
  check('EOA connection never approves the 5792 methods', eoa.ok && !WC_5792_METHODS.some((m) => eoa.namespaces.eip155.methods.includes(m)));
  check('smart connection approves the 5792 trio the dApp asked for (not showCallsStatus)', smart.ok && WC_5792_METHODS.every((m) => smart.namespaces.eip155.methods.includes(m)) && !smart.namespaces.eip155.methods.includes('wallet_showCallsStatus'));
  check('smart connection exposes ONLY the smart-account address on the active chain', smart.ok && JSON.stringify(smart.namespaces.eip155.accounts) === JSON.stringify([`${M}:${SMART}`]));
  const required = proposal({ eip155: { chains: [M], methods: ['wallet_sendCalls'], events: [] } }, {});
  check('a dApp REQUIRING wallet_sendCalls is refused for the EOA (5101)…', decideProposal(required, OWNER_0, M).ok === false && decideProposal(required, OWNER_0, M).error.code === 5101);
  check('…and served for the smart account', decideProposal(required, SMART, M, WC_SMART_ACCOUNT_METHODS).ok === true);
  check('EOA supported methods unchanged', JSON.stringify(WC_SUPPORTED_METHODS) === JSON.stringify(['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction', 'wallet_switchEthereumChain']));
  const calls = [];
  const client = { approveSession: async (a) => void calls.push(a), rejectSession: async () => {} };
  const outcome = await approveProposal(client, { id: 9, params: p }, SMART, M, WC_SMART_ACCOUNT_METHODS);
  check('approveProposal sends the smart namespaces to the SDK', outcome.approved && calls[0].namespaces.eip155.accounts[0] === `${M}:${SMART}`);
}

// ---------------------------------------------------------------------------
console.log('check-wc-5792: controller routing for smart-account sessions');
// ---------------------------------------------------------------------------
function fakeKit(sessions = {}) {
  const handlers = new Map();
  const calls = { approve: [], reject: [], respond: [], disconnect: [], pair: [] };
  return {
    calls,
    sessions,
    pair: async (a) => void calls.pair.push(a),
    approveSession: async (a) => void calls.approve.push(a),
    rejectSession: async (a) => void calls.reject.push(a),
    respondSessionRequest: async (a) => void calls.respond.push(a),
    disconnectSession: async (a) => void calls.disconnect.push(a),
    getActiveSessions() {
      return this.sessions;
    },
    on(ev, fn) {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev).add(fn);
    },
    off(ev, fn) {
      handlers.get(ev)?.delete(fn);
    },
    async fire(ev, payload) {
      for (const fn of handlers.get(ev) ?? []) await fn(payload);
    },
  };
}
const session = (topic, chain, address, name = 'Uniswap') => ({
  [topic]: {
    topic,
    peer: { metadata: { name, url: 'https://app.uniswap.org' } },
    namespaces: { eip155: { accounts: [`${chain}:${address}`], methods: WC_SMART_ACCOUNT_METHODS } },
  },
});
const req = (id, method, params, chainId = M, topic = 'T1') => ({ id, topic, params: { chainId, request: { method, params } } });
const kernelBinding = { chain: M, address: SMART, owner: OWNER_0, accountIndex: 0, accountType: 'kernel-v3.3', factory: KERNEL_V3_3.factory };
const last = (kit) => kit.calls.respond[kit.calls.respond.length - 1]?.response;

{
  const store = memoryStore();
  const kit = fakeKit(session('T1', M, SMART));
  const known = new Set();
  const ctx = {
    address: OWNER_0,
    activeChain: M,
    labelFor: (a) => (same(a, OWNER_0) ? 'Account 1 (0x9858…Da94)' : null),
    lookupCallsStatus: async ({ id, from, dappUrl }) =>
      id === '0xknown' && same(from, SMART) && dappUrl === 'https://app.uniswap.org'
        ? { result: { version: '2.0.0', id, chainId: '0x1', status: 100, atomic: true } }
        : { error: { code: ERC5792_ERRORS.unknownBundle, message: 'This bundle id is unknown.' } },
    callsIdKnown: async ({ id }) => known.has(id),
  };
  const ctl = new WcController(kit, () => ctx, { bindingStore: store });
  ctl.attach();
  await ctl.rememberSmartBinding(kernelBinding);
  check('binding persisted before approval (reloadable)', (await loadSmartBindings(store)).some((b) => b.address === SMART && b.owner === OWNER_0));
  check('snapshot exposes the binding for session labels', ctl.getSnapshot().smartBindings.length === 1);

  await kit.fire('session_request', req(1, 'wallet_getCapabilities', [SMART, ['0x1']]));
  check('wallet_getCapabilities answered automatically with atomic supported', JSON.stringify(last(kit).result) === JSON.stringify({ '0x1': { atomic: { status: 'supported' } } }) && ctl.getSnapshot().queue.length === 0);
  await kit.fire('session_request', req(2, 'wallet_getCapabilities', [OWNER_0]));
  check('getCapabilities for the owner EOA on a smart session → 4100', last(kit).error?.code === 4100);
  await kit.fire('session_request', req(3, 'wallet_getCallsStatus', ['0xknown']));
  check('wallet_getCallsStatus answered from the lookup (status 100)', last(kit).result?.status === 100 && last(kit).id === 3);
  await kit.fire('session_request', req(4, 'wallet_getCallsStatus', ['0xnope']));
  check('unknown batch id → 5730', last(kit).error?.code === 5730);

  await kit.fire('session_request', req(5, 'wallet_sendCalls', sendCallsParams({ id: '0xapp-1' })));
  let snap = ctl.getSnapshot();
  check('wallet_sendCalls queued for approval with the smart binding', snap.queue.length === 1 && snap.queue[0].parsed.kind === 'calls' && snap.queue[0].smart?.address === SMART && snap.queue[0].address === SMART);
  known.add('0xdup');
  await kit.fire('session_request', req(6, 'wallet_sendCalls', sendCallsParams({ id: '0xdup' })));
  check('duplicate app-provided id → 5720, not queued', last(kit).error?.code === 5720 && ctl.getSnapshot().queue.length === 1);
  await kit.fire('session_request', req(7, 'personal_sign', [toHex(new TextEncoder().encode('login')), SMART]));
  check('personal_sign naming the smart account queued (Kernel signs via ERC-1271)', ctl.getSnapshot().queue.length === 2);
  await kit.fire('session_request', req(8, 'personal_sign', [toHex(new TextEncoder().encode('login')), OWNER_0]));
  check('personal_sign naming the owner EOA on a smart session → -32602', last(kit).error?.code === -32602);
  await kit.fire('session_request', req(9, 'wallet_sendCalls', sendCallsParams(), S));
  check('wrong-chain request on a smart session → 5100', last(kit).error?.code === 5100);

  // Account switch: requests on the smart session are declined.
  const item = ctl.begin('r:5');
  check('same owner at approval → no stale error', ctl.staleAccountError(item) === null && ctl.staleChainError(item) === null);
  ctx.address = other.address;
  const stale = ctl.staleAccountError(item);
  check('owner account switched while queued → stale 5103 naming the smart account', stale?.code === 5103 && stale.message.includes(SMART));
  ctl.release('r:5');
  await kit.fire('session_request', req(10, 'personal_sign', [toHex(new TextEncoder().encode('x')), SMART]));
  check('new request while another account is active → 5103 decline', last(kit).error?.code === 5103 && last(kit).error.message.includes('Account 1'));
  ctx.address = OWNER_0;

  // A new controller with the same store reloads the binding.
  const ctl2 = new WcController(kit, () => ctx, { bindingStore: store });
  ctl2.attach();
  await ctl2.bindingsReady;
  await kit.fire('session_request', req(11, 'wallet_getCapabilities', [SMART]));
  check('bindings survive a restart (reloaded from storage)', last(kit).result?.['0x1']?.atomic?.status === 'supported');
}

{
  // ADR D6, slice p31-2: through the controller on a Kernel session, a
  // transaction or batch calling the smart account itself is declined
  // automatically and never queued (before the slice both were queued).
  const kit = fakeKit(session('T1', M, SMART));
  const ctl = new WcController(kit, () => ({ address: OWNER_0, activeChain: M }), { bindingStore: memoryStore() });
  ctl.attach();
  await ctl.rememberSmartBinding(kernelBinding);
  const upgrade = toHex(encodeFunctionCall('uninstallModule(uint256,address,bytes)', [
    { kind: 'uint256', value: 1n }, { kind: 'address', value: KERNEL_V3_3.ecdsaValidator }, { kind: 'bytes', value: new Uint8Array(0) },
  ]));
  await kit.fire('session_request', req(60, 'eth_sendTransaction', [{ from: SMART, to: SMART, data: upgrade }]));
  const a = last(kit);
  await kit.fire('session_request', req(61, 'wallet_sendCalls', sendCallsParams({ calls: [{ to: TARGET, value: '0x1' }, { to: SMART, data: upgrade }] })));
  const b = last(kit);
  check('p31-2: controller: a smart-session transaction and a batch calling the account itself → 5000, nothing queued',
    a?.error?.code === 5000 && a.error.message === OWN_ACCOUNT_WC_REFUSAL && b?.error?.code === 5000 && b.error.message === OWN_ACCOUNT_WC_REFUSAL &&
      ctl.getSnapshot().queue.length === 0);
}

{
  // SimpleAccount binding: signing refused with the explanation.
  const kit = fakeKit(session('T1', M, SMART));
  const ctx = { address: OWNER_0, activeChain: M };
  const ctl = new WcController(kit, () => ctx, { bindingStore: memoryStore() });
  ctl.attach();
  await ctl.rememberSmartBinding({ ...kernelBinding, accountType: 'simple' });
  await kit.fire('session_request', req(20, 'personal_sign', [toHex(new TextEncoder().encode('login')), SMART]));
  check('SimpleAccount session: personal_sign declined 5101 with the plain explanation', last(kit).error?.code === 5101 && last(kit).error.message === SIMPLE_ACCOUNT_SIGNING_REFUSAL && ctl.getSnapshot().queue.length === 0);
  check('  … and the user gets a notice', (ctl.getSnapshot().notices[0]?.text ?? '').includes('SimpleAccount'));
  await kit.fire('session_request', req(21, 'wallet_sendCalls', sendCallsParams()));
  check('SimpleAccount session: batches still allowed (executeBatch is atomic)', ctl.getSnapshot().queue.length === 1);
}

{
  // Fail closed: a session whose address is neither the EOA nor a known smart account.
  const kit = fakeKit(session('T1', M, SMART));
  const ctl = new WcController(kit, () => ({ address: OWNER_0, activeChain: M }), { bindingStore: memoryStore() });
  ctl.attach();
  await kit.fire('session_request', req(30, 'wallet_sendCalls', sendCallsParams()));
  check('unknown smart-account session (no binding) → declined 5103, never served', last(kit).error?.code === 5103 && ctl.getSnapshot().queue.length === 0);
  // EOA sessions keep today's behavior, and get an honest {} for capabilities.
  kit.sessions = session('T2', M, OWNER_0);
  await kit.fire('session_request', req(31, 'wallet_getCapabilities', [OWNER_0], M, 'T2'));
  check('EOA session: getCapabilities → {}', JSON.stringify(last(kit).result) === '{}');
  await kit.fire('session_request', req(32, 'wallet_getCallsStatus', ['0x1'], M, 'T2'));
  check('EOA session: getCallsStatus → 5730 (no batches ever sent)', last(kit).error?.code === 5730);
  await kit.fire('session_request', req(33, 'personal_sign', [toHex(new TextEncoder().encode('hi')), OWNER_0], M, 'T2'));
  check('EOA session: personal_sign queued exactly as before', ctl.getSnapshot().queue.length === 1 && ctl.getSnapshot().queue[0].smart === null);
}

{
  // A wallet_sendCalls with an app-provided id waits for the lookup of that id
  // (callsIdKnown, a storage read) before it is queued or refused as a
  // duplicate. A connection that ends, or a request that expires, during that
  // wait: the request is neither queued nor answered, and nothing is left
  // behind (WcController.arriving). The lookup is held open by a promise the
  // row resolves by hand; the controls show the same request queued, or
  // refused as a duplicate, when nothing leaves.
  const held = () => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
  };
  async function heldCalls(Ctl, id, { known, during = null }) {
    const kit = fakeKit(session('T1', M, SMART));
    const holds = [];
    const ctx = { address: OWNER_0, activeChain: M, callsIdKnown: () => { const h = held(); holds.push(h); return h.promise; } };
    const ctl = new Ctl(kit, () => ctx);
    ctl.attach();
    await ctl.rememberSmartBinding(kernelBinding);
    const firing = kit.fire('session_request', req(id, 'wallet_sendCalls', sendCallsParams({ id: `0xheld-${id}` })));
    await new Promise((r) => setTimeout(r, 0));
    const waiting = holds.length === 1 && ctl.arriving.has(`r:${id}`);
    if (during === 'delete') {
      kit.sessions = {};
      await kit.fire('session_delete', { id: 1, topic: 'T1' });
    } else if (during === 'expire') {
      await kit.fire('session_request_expire', { id });
    }
    for (const h of holds) h.resolve(known);
    await firing;
    await new Promise((r) => setTimeout(r, 0));
    return {
      waiting,
      queued: ctl.getSnapshot().queue.filter((i) => i.key === `r:${id}`).length,
      answered: kit.calls.respond.filter((r) => r.response?.id === id).length,
      code: kit.calls.respond.find((r) => r.response?.id === id)?.response?.error?.code ?? null,
      arrivingLeft: ctl.arriving.size,
    };
  }
  const CALLS_ROW = 'arriving: a wallet_sendCalls whose connection ends, or which expires, while its batch id is looked up (callsIdKnown) is neither queued nor answered (also as a duplicate id), and nothing is left behind (controls: queued; refused 5720)';
  const callsRow = async (Ctl) => {
    const control = await heldCalls(Ctl, 41, { known: false });
    const controlDup = await heldCalls(Ctl, 42, { known: true });
    const deleted = await heldCalls(Ctl, 43, { known: false, during: 'delete' });
    const deletedDup = await heldCalls(Ctl, 44, { known: true, during: 'delete' });
    const expired = await heldCalls(Ctl, 45, { known: false, during: 'expire' });
    const ok = control.waiting && control.queued === 1 && controlDup.answered === 1 && controlDup.code === 5720 && controlDup.queued === 0 &&
      [deleted, deletedDup, expired].every((r) => r.waiting && r.queued === 0 && r.answered === 0 && r.arrivingLeft === 0);
    return { ok, detail: { control, controlDup, deleted, deletedDup, expired } };
  };
  const r = await callsRow(WcController);
  check(CALLS_ROW, r.ok, JSON.stringify(r.detail));
  try {
    const m = await mutants.mutate('src/wallet/wc-controller.ts', [[
      '        .catch(() => false);\n      if (!this.stillArriving(key)) return; // redelivered, or left while waiting\n',
      '        .catch(() => false);\n',
    ]]);
    check(`arriving: MUTANT (no check after the batch-id lookup) is caught by "${CALLS_ROW}"`, !(await callsRow(m.WcController)).ok);
  } catch (e) {
    check('arriving: MUTANT (no check after the batch-id lookup) could be built and run', false, e instanceof Error ? e.message : String(e));
  }
}

// ---------------------------------------------------------------------------
console.log('check-wc-5792: approval paths (provider logic with the exact app modules)');
// ---------------------------------------------------------------------------
const kernelConfig = {
  bundlerUrl: 'https://bundler.example',
  bundlerVerifiedAt: 'x',
  accountType: 'kernel-v3.3',
  factory: KERNEL_V3_3.factory,
  factoryImplementation: KERNEL_V3_3.implementation,
  kernelMetaFactory: KERNEL_V3_3.metaFactory,
  kernelValidator: KERNEL_V3_3.ecdsaValidator,
  kernelAccountId: KERNEL_V3_3.accountId,
  factoryVerifiedAt: 'x',
  paymasterUrl: null,
  paymasterContext: null,
  paymasterVerifiedAt: null,
};
{
  const node = fakeKernelNode();
  const bundler = fakeBundler();
  const bundle = createAaClientFromConfig(kernelConfig, {
    nodeUrl: 'https://node.example',
    chainId: 1n,
    accountIndex: 0,
    transportFor: (u) => (u === 'https://node.example' ? node : bundler),
  });
  const kit = fakeKit(session('T1', M, SMART));
  const ctl = new WcController(kit, () => ({ address: OWNER_0, activeChain: M }), { bindingStore: memoryStore() });
  ctl.attach();
  await ctl.rememberSmartBinding(kernelBinding);

  // personal_sign: sign through the smart account, answer the dApp, verify.
  const text = 'app.uniswap.org wants you to sign in with your Ethereum account';
  await kit.fire('session_request', req(40, 'personal_sign', [toHex(new TextEncoder().encode(text)), SMART]));
  let item = ctl.begin('r:40');
  const sig = await signHashAsSmartAccount(bundle, owner, item.parsed.digest, item.smart.address);
  await respondApproved(kit, item.event.topic, item.event.id, toHex(sig.signature));
  ctl.complete('r:40');
  const answered = toBytes(last(kit).result);
  const verdict = await verifyErc6492Signature(node, SMART, toBytes(ethers.hashMessage(text)), answered);
  check('personal_sign answer validates for the SMART ACCOUNT via ERC-6492 (engine verifier, fake simulateV1)', verdict.valid && verdict.path === 'erc6492-counterfactual', JSON.stringify(verdict));
  check(
    'the answer is not a plain owner-EOA signature (ERC-6492 envelope, longer than 65 bytes)',
    answered.length > 65 && toHex(answered.slice(-32)) === '0x' + '6492'.repeat(16),
  );

  // eth_signTypedData_v4 (Permit2-style shape) through the smart account.
  const typed = {
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
      Permit: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }],
    },
    primaryType: 'Permit',
    domain: { name: 'Permit2', chainId: 1, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
    message: { spender: TARGET, amount: '1000' },
  };
  await kit.fire('session_request', req(41, 'eth_signTypedData_v4', [SMART, JSON.stringify(typed)]));
  item = ctl.begin('r:41');
  const { EIP712Domain, ...types } = typed.types;
  check('typed-data digest equals ethers TypedDataEncoder', toHex(item.parsed.typedData.digest) === ethers.TypedDataEncoder.hash(typed.domain, types, typed.message));
  const tsig = await signHashAsSmartAccount(bundle, owner, item.parsed.typedData.digest, item.smart.address);
  await respondApproved(kit, item.event.topic, item.event.id, toHex(tsig.signature));
  ctl.complete('r:41');
  check('typed-data answer validates for the smart account', (await verifyErc6492Signature(node, SMART, item.parsed.typedData.digest, toBytes(last(kit).result))).valid);

  // wallet_sendCalls → ONE UserOperation with exactly the dApp's calls.
  await kit.fire('session_request', req(42, 'wallet_sendCalls', sendCallsParams()));
  item = ctl.begin('r:42');
  const quote = await prepareAaCalls(
    bundle,
    item.smart.owner,
    item.parsed.batch.calls.map((t) => ({ to: t.to, value: t.valueWei, data: t.data })),
  );
  check('batch quoted from the bound smart account', quote.sender === SMART && quote.calls.length === 2 && quote.amount === 0x9184e72an);
  const { userOpHash } = await sendAa(bundle, owner, quote);
  const decoded = decodeKernelExecute(bundler.lastOp.callData);
  check('submitted callData = Kernel batch of the dApp calls, in order (ethers decode)', decoded.callType === 1 && decoded.calls.length === 2 && same(decoded.calls[0].to, TARGET) && decoded.calls[0].value === 0x9184e72an && same(decoded.calls[1].to, USDC) && decoded.calls[1].data === '0xa9059cbb' + '00'.repeat(64));
  const store = memoryStore();
  const id = generateCallsId(new Uint8Array(32).fill(1), userOpHash);
  await saveCallsRecord({ id, userOpHash, chain: M, from: SMART, dappUrl: ctl.dappUrl('T1'), createdAt: Date.now() }, store);
  await respondApproved(kit, item.event.topic, item.event.id, { id });
  ctl.complete('r:42');
  check('wallet_sendCalls result is { id } per the ERC', JSON.stringify(last(kit).result) === JSON.stringify({ id }));
  const rec = await findCallsRecord(id, SMART, 'https://app.uniswap.org', store);
  check('batch record kept for wallet_getCallsStatus (scoped to the dApp URL)', rec?.userOpHash === USEROP_HASH);
  check('the owner signed the UserOperation (expectAddress = owner EOA)', bundler.lastOp.signature.length === 132);
}

console.log('');
console.log(`check-wc-5792: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

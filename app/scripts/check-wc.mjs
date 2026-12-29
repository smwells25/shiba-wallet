// Exercises the app's WalletConnect glue (src/wallet/walletconnect.ts)
// entirely OFFLINE: a FAKED WalletKit client object records every
// approve/reject/respond call, and a faked global fetch answers the
// JSON-RPC requests that the eth_sendTransaction path makes through the
// real prepareEvmSend/sendEvm machinery. No relay connection is opened,
// no network request leaves the process, nothing is broadcast.
//
// Covered: project-id store round-trip and validation, namespace
// construction (against the real @walletconnect/utils
// buildApprovedNamespaces), proposal approval/rejection including the
// unsupported-chain reject path, session request routing for
// personal_sign / eth_signTypedData_v4 / eth_sendTransaction plus every
// decline case, EIP-191 digest correctness against BOTH the engine's
// toEthSignedMessageHash (32-byte case) and ethers.hashMessage (general
// case), EIP-712 digests and signatures verified with
// ethers.TypedDataEncoder/verifyTypedData, signature recovery with
// ethers.verifyMessage, the full eth_sendTransaction pipeline (parse ->
// prepareEvmSend quote with calldata -> sendEvm) with the broadcast raw
// transaction decoded by ethers.Transaction.from and checked field by
// field, and the JSON-RPC response shapes.
//
// Like check-aa.mjs, it imports the actual TypeScript modules the app runs
// via Node's native type stripping. Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wc.mjs
//
// The signing key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), whose addresses are public knowledge.

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_EIP712_NAME,
  KERNEL_V3_3,
  createKernel7702AccountSpec,
  createKernelAccountSpec,
  createSimpleAccountSpec,
  encodeFunctionCall,
  encodeKernelExecute,
  encodePermissionInstall,
  getUserOpHash,
  kernelErc1271Digest,
  predictKernelAddress,
  signHashForSmartAccount,
  toBytes,
  toEthSignedMessageHash,
  toHex,
} from '@shiba-wallet/chains-evm';
import {
  ethers,
} from 'ethers';
import {
  DELEGATION_FRAMEWORK_TYPE,
  DELEGATION_FRAMEWORK_TYPE_HASH,
  DELEGATION_TYPED_DATA_WC_REFUSAL,
  MULTI_CHAIN_SESSION_TYPE,
  MULTI_CHAIN_SESSION_TYPE_HASH,
  SMART_SESSION_TYPED_DATA_WC_REFUSAL,
  accountGrantInTypedData,
  KERNEL_TYPED_DATA_WC_REFUSAL,
  OWN_ACCOUNT_WC_REFUSAL,
  OWNED_SMART_ACCOUNT_WC_REFUSAL,
  OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL,
  PERSONAL_SIGN_HASH_WC_REFUSAL,
  WC_ERRORS,
  WC_SIGNING_METHODS,
  WC_SUPPORTED_CHAINS,
  WC_SUPPORTED_METHODS,
  WcRequestRejection,
  approveProposal,
  buildWalletNamespaces,
  clearWcProjectId,
  decodeMessageForDisplay,
  describeProposal,
  disconnectWcSession,
  DEFAULT_WC_PROJECT_ID,
  getWcProjectId,
  getWcProjectIdSetting,
  wcProjectIdStatusLine,
  parseTypedDataV4,
  parseWcRequest,
  personalMessageDigest,
  rejectProposal,
  respondApproved,
  respondRejected,
  setWcProjectId,
  signDigest,
  summarizeSessions,
  validatePairingUri,
  wcError,
  wcResult,
  decideProposal,
  decideSwitchChain,
  declineProposal,
  describeChain,
  testNetworkLabelsOr,
  getWcUsed,
  modeMismatchMessage,
  sessionChainsOf,
  sessionModeNote,
  setWcUsed,
  shouldStartWalletConnectAtLaunch,
  describeVerifyContext,
  identityApprovalAllowed,
  WC_REQUOTED_NOTE,
  quoteWcTransaction,
  requoteWcTransactionIfMoved,
  siweOriginFor,
  siweSheetState,
  wcOpStackFeeLines,
  createWcClientCache,
  wcStoragePrefixFor,
} from '../src/wallet/walletconnect.ts';
import { forgetDefaultEndpointChoices } from '../src/config/networks.ts';
import { AGENT, DELEGATION_MANAGER_SEPOLIA as DM, DOMAIN4, ON_CHAIN, delegationFor, governance, sessionFor } from './fixtures-account-grants.mjs';
import { DEFAULT_NETWORKS } from '../src/config/defaults.ts';
import { WcController, connectionGoneNotice, sessionEndedNotice, withdrawnNotice } from '../src/wallet/wc-controller.ts';
import { ownedSmartAccountsOfOwner, readSimpleAccountAddress } from '../src/wallet/activity-sentences.ts';
import { setActiveLanguage } from '../src/i18n/index.ts';
import { EVM_MAINNET, EVM_SEPOLIA } from '../src/config/evm-chain.ts';
import { prepareEvmSend, sendEvm } from '../src/wallet/send.ts';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';
import { appSource, createSourceQuery, packageLoadRows } from './source-query.mjs';
import { walletProviderText } from './wallet-provider-source.mjs';

// The English of a string-table entry (src/i18n/en.ts read by structure), with its placeholders filled:
// the sentences of wallet/broadcast-outcome.ts live only in the table.
const catalogEnglish = (key, params) => appSource.catalogText(key, 'en', params);
import { readScreen } from './screen-parts.mjs';

async function checkRejects(name, fn, messagePart) {
  try {
    const value = await fn();
    check(name, false, `expected an error, got ${JSON.stringify(value)}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, message.includes(messagePart), `error was: ${message}`);
  }
}

// --------------------------------------------------------------- fixtures

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = mnemonicToSeed(TEST_MNEMONIC);
const account = evmKeyProvider.deriveAccount(seed, 0, 0);
const ADDRESS = account.address;

function memoryStore() {
  const map = new Map();
  return {
    getItem: async (k) => (map.has(k) ? map.get(k) : null),
    setItem: async (k, v) => void map.set(k, v),
    _map: map,
  };
}

/** FAKE WalletKit client: records calls, returns canned sessions. */
function fakeClient() {
  const calls = { approve: [], reject: [], respond: [], disconnect: [], pair: [] };
  return {
    calls,
    pair: async (args) => void calls.pair.push(args),
    approveSession: async (args) => {
      calls.approve.push(args);
      return { topic: 'topic-1' };
    },
    rejectSession: async (args) => void calls.reject.push(args),
    respondSessionRequest: async (args) => void calls.respond.push(args),
    disconnectSession: async (args) => void calls.disconnect.push(args),
    getActiveSessions: () => ({}),
    on: () => {},
    off: () => {},
  };
}

// A realistic session proposal params struct (sign-client shape).
function proposalParams(requiredChains, optionalChains = []) {
  const ns = (chains) => ({
    chains,
    methods: ['personal_sign', 'eth_sendTransaction', 'eth_signTypedData_v4'],
    events: ['accountsChanged', 'chainChanged'],
  });
  return {
    id: 42,
    proposer: {
      publicKey: 'aa'.repeat(32),
      metadata: {
        name: 'Fake dApp',
        description: 'Offline test dApp',
        url: 'https://dapp.example',
        icons: [],
      },
    },
    requiredNamespaces: requiredChains.length ? { eip155: ns(requiredChains) } : {},
    optionalNamespaces: optionalChains.length ? { eip155: ns(optionalChains) } : {},
    relays: [{ protocol: 'irn' }],
  };
}

// ------------------------------------------------------------------ run

console.log('check-wc: project id store');
{
  const store = memoryStore();
  check('unset id reads as the shipped default', (await getWcProjectId(store)) === DEFAULT_WC_PROJECT_ID);
  const saved = await setWcProjectId('  0123456789abcdef0123456789abcdef  ', store);
  check('save trims', saved === '0123456789abcdef0123456789abcdef');
  check('round-trip', (await getWcProjectId(store)) === saved);
  await checkRejects('URL rejected', () => setWcProjectId('https://reown.com/x', store), 'project id');
  await checkRejects('whitespace rejected', () => setWcProjectId('abc def', store), 'project id');
  await checkRejects('too short rejected', () => setWcProjectId('abc', store), 'project id');
  await clearWcProjectId(store);
  check('clear restores the shipped default', (await getWcProjectId(store)) === DEFAULT_WC_PROJECT_ID);
  store._map.set('shiba-wallet.wc-config.v1', '{not json');
  check('corrupt JSON falls back to the shipped default', (await getWcProjectId(store)) === DEFAULT_WC_PROJECT_ID);
}

console.log('check-wc: project id status (saved vs built-in)');
{
  // The exact Settings wording (pass p21f investigation (b): a fresh install
  // used to say "Saved" for the shipped default). The sentences are string-table
  // entries, read here in English.
  const WC_PROJECT_ID_SAVED_STATUS = catalogEnglish('settings.wc.status.saved');
  const WC_PROJECT_ID_BUILT_IN_STATUS = catalogEnglish('settings.wc.status.builtIn');
  check('status string: saved', WC_PROJECT_ID_SAVED_STATUS === 'Saved — used to reach the WalletConnect relay.');
  check('status string: built-in',
    WC_PROJECT_ID_BUILT_IN_STATUS === 'Built-in project id — used to reach the WalletConnect relay. You can replace it with your own.');
  check('status line is null only before the setting is read', wcProjectIdStatusLine(null) === null);

  const store = memoryStore();
  const fresh = await getWcProjectIdSetting(store);
  check('fresh store: the built-in id, source built-in',
    fresh.projectId === DEFAULT_WC_PROJECT_ID && fresh.source === 'built-in');
  check('fresh store reads "Built-in…"', wcProjectIdStatusLine(fresh) === WC_PROJECT_ID_BUILT_IN_STATUS);

  const saved = await setWcProjectId('0123456789abcdef0123456789abcdef', store);
  const afterSave = await getWcProjectIdSetting(store);
  check('saved value: source saved, the saved id in use', afterSave.source === 'saved' && afterSave.projectId === saved);
  check('saved value reads "Saved…"', wcProjectIdStatusLine(afterSave) === WC_PROJECT_ID_SAVED_STATUS);

  await clearWcProjectId(store);
  const afterClear = await getWcProjectIdSetting(store);
  check('cleared store: the built-in id again', afterClear.projectId === DEFAULT_WC_PROJECT_ID && afterClear.source === 'built-in');
  check('cleared store reads "Built-in…" again', wcProjectIdStatusLine(afterClear) === WC_PROJECT_ID_BUILT_IN_STATUS);

  // There is no "no id" state: every stored shape yields an id, and
  // getWcProjectId always equals the setting's id.
  const throwing = { getItem: async () => { throw new Error('storage unavailable'); }, setItem: async () => {} };
  const cases = [
    ['missing', null],
    ['empty object', '{}'],
    ['empty string id', '{"projectId":""}'],
    ['non-string id', '{"projectId":42}'],
    ['array', '[]'],
    ['corrupt JSON', '{not json'],
  ];
  let noneImpossible = true;
  let agree = true;
  for (const [, raw] of cases) {
    const s = memoryStore();
    if (raw !== null) s._map.set('shiba-wallet.wc-config.v1', raw);
    const setting = await getWcProjectIdSetting(s);
    const id = await getWcProjectId(s);
    if (!(setting.projectId === DEFAULT_WC_PROJECT_ID && setting.source === 'built-in')) noneImpossible = false;
    if (id !== setting.projectId) agree = false;
  }
  const thrown = await getWcProjectIdSetting(throwing);
  if (!(thrown.projectId === DEFAULT_WC_PROJECT_ID && thrown.source === 'built-in')) noneImpossible = false;
  if ((await getWcProjectId(throwing)) !== DEFAULT_WC_PROJECT_ID) agree = false;
  check('no "none" state: missing, empty, malformed and unreadable records all use the built-in id', noneImpossible);
  check('getWcProjectId returns exactly the setting\'s id in every case', agree);

  // The remove control's wording: it brings the built-in id back.
  const WC_PROJECT_ID_CLEAR_LABEL = catalogEnglish('settings.wc.clear.label');
  const WC_PROJECT_ID_CLEAR_A11Y_LABEL = catalogEnglish('settings.wc.clear.a11y');
  const WC_PROJECT_ID_CLEAR_CONFIRM_TITLE = catalogEnglish('settings.wc.clear.title');
  const WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE = catalogEnglish('settings.wc.clear.message');
  check('clear control wording',
    WC_PROJECT_ID_CLEAR_LABEL === 'Use the built-in id' &&
      WC_PROJECT_ID_CLEAR_A11Y_LABEL === 'Use the built-in WalletConnect project id instead of the saved one' &&
      WC_PROJECT_ID_CLEAR_CONFIRM_TITLE === 'Use the built-in project id?' &&
      WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE ===
        "The project id you saved is removed from this phone, and the wallet's built-in project id is used again to reach the WalletConnect relay. If a connection was already opened this session, the change takes effect after the app restarts.");
  const glueSrc = readFileSync(new URL('../src/wallet/walletconnect.ts', import.meta.url), 'utf8');
  check('clearWcProjectId comment no longer claims it disables WalletConnect', !glueSrc.includes('disables WalletConnect'));

  // Source pins: Settings renders the helper and the clear wording, and
  // never hard-codes the "Saved" line.
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  const settingsWiringOk = (src) =>
    src.includes('statusLine={wcProjectIdStatusLine(wcProject)}') &&
    !src.includes('Saved — used to reach the WalletConnect relay.') &&
    src.includes("clearable={wcProject?.source === 'saved'}") &&
    src.includes("label: translateIn('en', 'settings.wc.clear.label'),") &&
    src.includes("confirmMessage: t('settings.wc.clear.message'),") &&
    src.includes('getWcProjectIdSetting().then(setWcProject, () => setWcProject(null));');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings renders wcProjectIdStatusLine and the built-in clear wording', settingsWiringOk(settingsSrc));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: mutant caught: Settings hard-coding "Saved" for any id',
    !settingsWiringOk(settingsSrc.replace(
      'statusLine={wcProjectIdStatusLine(wcProject)}',
      "statusLine={wcProject ? 'Saved — used to reach the WalletConnect relay.' : null}")));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: mutant caught: the remove control offered with the built-in id in use',
    !settingsWiringOk(settingsSrc.replace("clearable={wcProject?.source === 'saved'}", 'clearable={Boolean(wcProject)}')));
}

console.log('check-wc: namespaces + proposals');
{
  const ns = buildWalletNamespaces(proposalParams(['eip155:1']), ADDRESS);
  check('eip155 namespace built', typeof ns.eip155 === 'object');
  check(
    'account is CAIP-10 on eip155:1',
    JSON.stringify(ns.eip155.accounts) === JSON.stringify([`eip155:1:${ADDRESS}`]),
    JSON.stringify(ns.eip155.accounts),
  );
  check(
    'approved methods are exactly the signing set the dApp asked for',
    WC_SIGNING_METHODS.every((m) => ns.eip155.methods.includes(m)) &&
      ns.eip155.methods.length === WC_SIGNING_METHODS.length,
    JSON.stringify(ns.eip155.methods),
  );
  await checkRejects(
    'required unsupported chain throws (buildApprovedNamespaces)',
    async () => buildWalletNamespaces(proposalParams(['eip155:137']), ADDRESS),
    'chains',
  );

  const client = fakeClient();
  const ok = await approveProposal(client, { id: 42, params: proposalParams(['eip155:1']) }, ADDRESS);
  check('approveProposal approves supported proposal', ok.approved === true);
  check('approveSession got the id', client.calls.approve[0]?.id === 42);
  check(
    'approveSession namespaces carry the account',
    client.calls.approve[0]?.namespaces?.eip155?.accounts?.[0] === `eip155:1:${ADDRESS}`,
  );

  const client2 = fakeClient();
  const bad = await approveProposal(
    client2,
    { id: 7, params: proposalParams(['eip155:137']) },
    ADDRESS,
  );
  check('unsupported proposal reports approved:false', bad.approved === false);
  check(
    'unsupported proposal rejected with UNSUPPORTED_CHAINS (5100)',
    client2.calls.reject[0]?.id === 7 && client2.calls.reject[0]?.reason?.code === 5100,
    JSON.stringify(client2.calls.reject),
  );
  // Phase 14 integration: the test networks in this sentence come from the
  // profiles (three since Arbitrum Sepolia, five since Hoodi and OP Sepolia
  // in phase 18), not a hard-coded pair.
  check('the test networks named to a dApp come from the profiles',
    testNetworkLabelsOr() === 'Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi or OP Sepolia' &&
      JSON.stringify(client2.calls.reject).includes('(Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi or OP Sepolia) while test mode is on') &&
      !readFileSync(new URL('../src/wallet/walletconnect.ts', import.meta.url), 'utf8').includes('(Sepolia or Base Sepolia)'),
    JSON.stringify(client2.calls.reject));

  const client3 = fakeClient();
  await rejectProposal(client3, 9);
  check(
    'rejectProposal sends USER_REJECTED (5000)',
    client3.calls.reject[0]?.id === 9 && client3.calls.reject[0]?.reason?.code === 5000,
  );

  const summary = describeProposal({ id: 42, params: proposalParams(['eip155:1'], ['eip155:10']) });
  check('describeProposal reads metadata', summary.name === 'Fake dApp' && summary.url === 'https://dapp.example');
  check(
    'describeProposal splits required/optional chains',
    summary.requiredChains.includes('eip155:1') && summary.optionalChains.includes('eip155:10'),
  );
  check('describeProposal flags nothing for eip155:1', summary.unsupportedRequired.length === 0);
  const summary2 = describeProposal({ id: 1, params: proposalParams(['eip155:137']) });
  check(
    'describeProposal flags unsupported required chain',
    summary2.unsupportedRequired.includes('eip155:137'),
  );
}

console.log('check-wc: EIP-191 digest (vs engine helper and ethers)');
{
  // General case: ethers.hashMessage implements the same EIP-191 0x45
  // construction; byte-identity here proves the length-prefixed digest.
  for (const msg of ['hello world', '', 'wow much sign', 'ünïcødé 🐕']) {
    const bytes = new TextEncoder().encode(msg);
    const ours = toHex(personalMessageDigest(bytes));
    const theirs = ethers.hashMessage(msg);
    check(`digest matches ethers.hashMessage(${JSON.stringify(msg)})`, ours === theirs, `${ours} vs ${theirs}`);
  }
  // 32-byte special case: must equal the engine's toEthSignedMessageHash.
  const digest32 = new Uint8Array(32).fill(7);
  check(
    '32-byte message digest equals engine toEthSignedMessageHash',
    toHex(personalMessageDigest(digest32)) === toHex(toEthSignedMessageHash(digest32)),
  );
  // Signature recovery: sign like the app does, verify like a dApp does.
  const message = 'Shiba Wallet WalletConnect test vector';
  const sig = signDigest(account, personalMessageDigest(new TextEncoder().encode(message)));
  check(
    'ethers.verifyMessage recovers the wallet address',
    ethers.verifyMessage(message, sig).toLowerCase() === ADDRESS.toLowerCase(),
    ethers.verifyMessage(message, sig),
  );
}

console.log('check-wc: request routing — personal_sign');
{
  const msgHex = toHex(new TextEncoder().encode('hello dApp'));
  const event = (params, method = 'personal_sign', chainId = 'eip155:1') => ({
    id: 1,
    topic: 't',
    params: { request: { method, params }, chainId },
  });

  const parsed = parseWcRequest(event([msgHex, ADDRESS]), ADDRESS);
  check('routes to personal_sign', parsed.kind === 'personal_sign');
  check('hex message decoded to bytes', parsed.messageText === 'hello dApp');
  check(
    'digest matches ethers for the routed message',
    toHex(parsed.digest) === ethers.hashMessage('hello dApp'),
  );

  const swapped = parseWcRequest(event([ADDRESS, 'plain text message']), ADDRESS);
  check(
    'swapped [address, message] order handled',
    swapped.kind === 'personal_sign' && swapped.messageText === 'plain text message',
  );

  await checkRejects(
    'wrong signer refused',
    async () => parseWcRequest(event([msgHex, '0x' + '11'.repeat(20)]), ADDRESS),
    'not this wallet',
  );
  try {
    parseWcRequest(event([msgHex, ADDRESS], 'personal_sign', 'eip155:137'), ADDRESS);
    check('wrong chain refused', false);
  } catch (e) {
    check('wrong chain refused with 5100', e instanceof WcRequestRejection && e.code === 5100, e.message);
  }
  try {
    parseWcRequest(event(['0xdead', ADDRESS], 'eth_sign'), ADDRESS);
    check('unsupported method refused', false);
  } catch (e) {
    check(
      'unsupported method refused with 5101',
      e instanceof WcRequestRejection && e.code === 5101,
      e.message,
    );
  }
  check(
    'non-printable bytes display as null (hex fallback)',
    decodeMessageForDisplay(new Uint8Array([0x00, 0x01, 0xff])) === null,
  );
}

console.log('check-wc: a regular account never signs what its smart accounts would accept (phase 31 item 2, slice p31-2b)');
{
  // The regular account (the test phrase's account 0) is the owner of the
  // Kernel account at index 0, of itself once upgraded with EIP-7702, and of
  // a SimpleAccount. Each operation below sends 1 ETH out of the account.
  const S = 'eip155:11155111';
  const CHAIN_ID = 11155111n;
  const smart = predictKernelAddress(ADDRESS, { index: 0n });
  const word = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
  const node = async (method) => {
    if (method === 'eth_call') return word(smart); // the Kernel factory's getAddress answer
    if (method === 'eth_getCode') return '0x6001'; // deployed
    throw new Error(`unexpected ${method}`);
  };
  const ev = (method, params, id = 1) => ({ id, topic: 't', params: { chainId: S, request: { method, params } } });
  const smartOpts = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const opFor = (sender) => ({
    sender,
    nonce: 0n,
    callData: encodeKernelExecute([{ to: '0x000000000000000000000000000000000000bEEF', value: 10n ** 18n, data: new Uint8Array(0) }]),
    callGasLimit: 100_000n,
    verificationGasLimit: 200_000n,
    preVerificationGas: 50_000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    signature: new Uint8Array(0),
  });
  const specs = [
    ['the Kernel v3.3 account', createKernelAccountSpec({ node, index: 0n }), smart],
    ['the EIP-7702 account (the regular account itself)', createKernel7702AccountSpec({ node }), ADDRESS],
    // The sender does not enter the comparison; a placeholder stands in for the SimpleAccount's address.
    ['a SimpleAccount', createSimpleAccountSpec({ node, factory: '0x0000000000000000000000000000000000005A5A' }), '0x000000000000000000000000000000000000aCC0'],
  ];
  for (const [label, spec, sender] of specs) {
    const userOpHash = getUserOpHash(opFor(sender), ENTRYPOINT_V07, CHAIN_ID);
    // The path at commit 5faf80d: the approval path signs personalMessageDigest(message) with signDigest
    // (WalletConnectContext.tsx); for the operation hash that equals the operation signature byte for byte.
    const viaPersonalSign = signDigest(account, personalMessageDigest(userOpHash));
    check(`p31-2b: personal_sign of ${label}'s operation hash IS its operation signature (the reason for the refusal)`,
      viaPersonalSign === toHex(spec.signUserOpHash(account, userOpHash)), viaPersonalSign);
    let e = null;
    try {
      parseWcRequest(ev('personal_sign', [toHex(userOpHash), ADDRESS]), ADDRESS, S);
    } catch (x) {
      e = x;
    }
    check(`p31-2b: …so that hash as a personal_sign message on a regular-account connection is refused (5000, the hash sentence)`,
      e instanceof WcRequestRejection && e.code === WC_ERRORS.userRejected.code && e.message === PERSONAL_SIGN_HASH_WC_REFUSAL, e?.message);
  }
  // Any 32 bytes, printable or not, hex or text, in either parameter order; not 31 or 33.
  const refused = (params) => {
    try {
      parseWcRequest(ev('personal_sign', params), ADDRESS, S);
      return false;
    } catch (x) {
      return x instanceof WcRequestRejection && x.message === PERSONAL_SIGN_HASH_WC_REFUSAL;
    }
  };
  const printable32 = 'Shiba Wallet test message 32 bye';
  check('p31-2b: the printable sample is 32 bytes', new TextEncoder().encode(printable32).length === 32);
  check('p31-2b: 32 printable bytes are refused as text, as hex and with [address, message]',
    refused([printable32, ADDRESS]) && refused([toHex(new TextEncoder().encode(printable32)), ADDRESS]) && refused([ADDRESS, printable32]));
  check('p31-2b: 31 and 33 bytes still reach the sheet',
    parseWcRequest(ev('personal_sign', ['0x' + 'ab'.repeat(31), ADDRESS]), ADDRESS, S).kind === 'personal_sign' &&
      parseWcRequest(ev('personal_sign', ['0x' + 'ab'.repeat(33), ADDRESS]), ADDRESS, S).kind === 'personal_sign');
  check('p31-2b: the sentence says what was refused and why, for the dApp\'s developer',
    /exactly 32 bytes long/.test(PERSONAL_SIGN_HASH_WC_REFUSAL) && /smart-account operation/.test(PERSONAL_SIGN_HASH_WC_REFUSAL) && /Nothing was signed\.$/.test(PERSONAL_SIGN_HASH_WC_REFUSAL));

  // A smart-account connection: the owner key signs Kernel's wrapper of the
  // EIP-191 hash, never the operation's digest, so 32 bytes are not refused there.
  {
    const spec = createKernelAccountSpec({ node, index: 0n });
    const userOpHash = getUserOpHash(opFor(smart), ENTRYPOINT_V07, CHAIN_ID);
    const parsed = parseWcRequest(ev('personal_sign', [toHex(userOpHash), smart]), smart, S, smartOpts);
    check('p31-2b: a smart-account connection still accepts a 32-byte message', parsed.kind === 'personal_sign');
    const signedDigests = [];
    const recording = { ...account, sign: (d) => { signedDigests.push(toHex(d)); return account.sign(d); } };
    await signHashForSmartAccount(spec, recording, parsed.digest, { chainId: CHAIN_ID, node });
    check('p31-2b: …where the owner key signs exactly Kernel\'s wrapper of the EIP-191 hash',
      signedDigests.length === 1 && signedDigests[0] === toHex(kernelErc1271Digest(parsed.digest, { chainId: CHAIN_ID, account: smart })), JSON.stringify(signedDigests));
    check('p31-2b: …which is neither the operation hash nor its EIP-191 form (an operation signature)',
      signedDigests[0] !== toHex(userOpHash) && signedDigests[0] !== toHex(toEthSignedMessageHash(userOpHash)));
  }

  // eth_signTypedData_v4: Kernel's own messages, whose raw digest the regular account's key would sign.
  {
    const DOMAIN_TYPES = [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }];
    const grant = { sessionKey: '0x484B87B8D4D73d88ccF7D39C006cC1b078384640', calls: [{ target: '0x000000000000000000000000000000000000bEEF', selector: null, valueLimit: 10n ** 18n }], validAfter: 0, validUntil: 2_000_000_000 };
    const install = encodePermissionInstall(grant, { chainId: CHAIN_ID, account: smart, currentNonce: 1, validationNonce: 0, now: 1_800_000_000 });
    const td = install.enable.typedData;
    const enableJson = JSON.stringify({
      types: { EIP712Domain: DOMAIN_TYPES, ...td.types },
      primaryType: 'Enable',
      domain: { ...td.domain, chainId: Number(td.domain.chainId) },
      message: { ...td.message, nonce: Number(td.message.nonce) },
    });
    const hash = '0x' + '42'.repeat(32);
    const wrapperJson = JSON.stringify({
      types: { EIP712Domain: DOMAIN_TYPES, Kernel: [{ name: 'hash', type: 'bytes32' }] },
      primaryType: 'Kernel',
      domain: { name: KERNEL_EIP712_NAME, version: KERNEL_V3_3.version, chainId: 11155111, verifyingContract: smart },
      message: { hash },
    });
    // The reason: the digest the sheet would have the regular account sign is the engine's own.
    check('p31-2b: the Enable typed data\'s digest IS the enable digest the owner signs to install a validator',
      toHex(parseTypedDataV4(enableJson, S).digest) === toHex(install.enable.digest));
    check('p31-2b: the Kernel(bytes32 hash) typed data\'s digest IS the account\'s ERC-1271 digest for that hash',
      toHex(parseTypedDataV4(wrapperJson, S).digest) === toHex(kernelErc1271Digest(toBytes(hash), { chainId: CHAIN_ID, account: smart })));
    const typedRefused = (json, opts = {}, who = ADDRESS) => {
      try {
        return parseWcRequest(ev('eth_signTypedData_v4', [who, json]), who, S, opts).kind;
      } catch (x) {
        return x instanceof WcRequestRejection && x.code === WC_ERRORS.userRejected.code && x.message === KERNEL_TYPED_DATA_WC_REFUSAL ? 'refused' : `other: ${x.message}`;
      }
    };
    check('p31-2b: both are refused on a regular-account connection (5000, the Kernel sentence)',
      typedRefused(enableJson) === 'refused' && typedRefused(wrapperJson) === 'refused');
    const noChain = JSON.parse(wrapperJson);
    noChain.types.EIP712Domain = DOMAIN_TYPES.filter((f) => f.name !== 'chainId');
    delete noChain.domain.chainId;
    const otherVersion = JSON.parse(wrapperJson);
    otherVersion.domain.version = '0.3.1';
    check('p31-2b: …whatever the version or the chain id field', typedRefused(JSON.stringify(noChain)) === 'refused' && typedRefused(JSON.stringify(otherVersion)) === 'refused');
    const otherName = JSON.parse(wrapperJson);
    otherName.domain.name = 'Ether Mail';
    check('p31-2b: …while another domain name still reaches the sheet', typedRefused(JSON.stringify(otherName)) === 'typed_data');
    check('p31-2b: on a smart-account connection the request is wrapped first, so it still reaches the sheet',
      typedRefused(wrapperJson, smartOpts, smart) === 'typed_data');
  }
}

console.log('check-wc: a MetaMask delegation and a Smart Sessions enable digest are refused on every connection (phase 34 item 14, slice p34-14)');
{
  const S = 'eip155:11155111';
  const CHAIN_ID = 11155111n;
  const smart = predictKernelAddress(ADDRESS, { index: 0n });
  const smartOpts = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const ev = (params) => ({ id: 1, topic: 't', params: { chainId: S, request: { method: 'eth_signTypedData_v4', params } } });
  // What parseWcRequest makes of a typed-data request: the kind it routes to,
  // 'delegation' / 'session' for the two refusals (5000, the exact sentence),
  // or the other refusal's message.
  const outcome = (td, who = ADDRESS, opts = {}) => {
    try {
      return parseWcRequest(ev([who, JSON.stringify(td)]), who, S, opts).kind;
    } catch (x) {
      if (x instanceof WcRequestRejection && x.code === WC_ERRORS.userRejected.code && x.message === DELEGATION_TYPED_DATA_WC_REFUSAL) return 'delegation';
      if (x instanceof WcRequestRejection && x.code === WC_ERRORS.userRejected.code && x.message === SMART_SESSION_TYPED_DATA_WC_REFUSAL) return 'session';
      return `other: ${x.message}`;
    }
  };
  // [regular-account connection, smart-account connection]
  const both = (td) => [outcome(td, ADDRESS), outcome(td, smart, smartOpts)];
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // The contracts' type hashes (MetaMask/delegation-framework b4b8c41
  // src/utils/Constants.sol lines 12-14; erc7579/smartsessions f5aaf86
  // contracts/lib/HashLib.sol lines 15-68), recomputed here with ethers.
  check('p34-14: keccak256 of the Delegation type string is the DelegationManager\'s DELEGATION_TYPEHASH',
    ethers.id(DELEGATION_FRAMEWORK_TYPE) === DELEGATION_FRAMEWORK_TYPE_HASH && DELEGATION_FRAMEWORK_TYPE_HASH === '0x88c1d2ecf185adf710588203a5f263f0ff61be0d33da39792cde19ba9aa4331e');
  check('p34-14: keccak256 of the MultiChainSession type string is Smart Sessions\' MULTICHAIN_SESSION_TYPEHASH (0x0c9d02fb…3d98, HashLib.sol line 68)',
    ethers.id(MULTI_CHAIN_SESSION_TYPE) === MULTI_CHAIN_SESSION_TYPE_HASH && MULTI_CHAIN_SESSION_TYPE_HASH === '0x0c9d02fb89a1da34d66ea2088dc9ee6a58efee71cef6f1bb849ed74fc6003d98');
  const CHAIN_SESSION = 'ChainSession(uint64 chainId,SignedSession session)';
  const ssTypeHashes = {
    PolicyData: ['PolicyData(address policy,bytes initData)', '0xdddac12cd8b10a071bea04226e97ac9490698394e19224abc47a5cfeeeb6ee97'],
    // ChainSession first, then the same dependencies without itself.
    ChainSession: [CHAIN_SESSION + MULTI_CHAIN_SESSION_TYPE.replace('MultiChainSession(ChainSession[] sessionsAndChainIds)', '').replace(CHAIN_SESSION, ''), '0x1ea7e4bc398fa0ccd68d92b5d8931a3fd93eebe1cf0391b4ba28935801af7c80'],
  };
  check('p34-14: …and its nested types agree with the contract\'s constants too (PolicyData, ChainSession: HashLib.sol lines 15 and 65)',
    Object.values(ssTypeHashes).every(([s, h]) => ethers.id(s) === h), JSON.stringify(Object.fromEntries(Object.entries(ssTypeHashes).map(([k, [s]]) => [k, ethers.id(s)]))));

  // The fixtures (fixtures-account-grants.mjs) are what a dApp would send;
  // ON_CHAIN holds the digests the deployed contracts compute for them.
  const ethersDigest = (td) => {
    const { EIP712Domain, ...types } = td.types;
    return ethers.TypedDataEncoder.hash(td.domain, types, td.message);
  };
  check('p34-14: the fixtures are the real messages: the wallet\'s digest equals the deployed DelegationManager\'s for both delegators, and ethers agrees',
    toHex(parseTypedDataV4(JSON.stringify(delegationFor(smart)), S).digest) === ON_CHAIN.delegationSmart && ethersDigest(delegationFor(smart)) === ON_CHAIN.delegationSmart &&
      toHex(parseTypedDataV4(JSON.stringify(delegationFor(ADDRESS)), S).digest) === ON_CHAIN.delegationRegular && ethersDigest(delegationFor(ADDRESS)) === ON_CHAIN.delegationRegular);
  check('p34-14: …and the session\'s digest equals the multichain digest Smart Sessions checks with isValidSignature, ethers agreeing',
    toHex(parseTypedDataV4(JSON.stringify(sessionFor(smart)), S).digest) === ON_CHAIN.session && ethersDigest(sessionFor(smart)) === ON_CHAIN.session);
  // The reason on a smart-account connection: the owner key would sign
  // exactly what the account's isValidSignature accepts for that digest.
  {
    const spec = createKernelAccountSpec({ node: async (m) => { if (m === 'eth_call') return '0x' + '0'.repeat(24) + smart.slice(2).toLowerCase(); if (m === 'eth_getCode') return '0x6001'; throw new Error(m); }, index: 0n });
    const signed = [];
    const recording = { ...account, sign: (d) => { signed.push(toHex(d)); return account.sign(d); } };
    await signHashForSmartAccount(spec, recording, toBytes(ON_CHAIN.delegationSmart), { chainId: CHAIN_ID, node: async () => '0x6001' });
    check('p34-14: on a smart-account connection the owner key would sign Kernel\'s ERC-1271 wrapper of the delegation\'s digest (what the DelegationManager asks the account to accept)',
      signed.length === 1 && signed[0] === toHex(kernelErc1271Digest(toBytes(ON_CHAIN.delegationSmart), { chainId: CHAIN_ID, account: smart })), JSON.stringify(signed));
  }

  check('p34-14: a delegation is refused on a regular-account and on a smart-account connection (5000, the delegation sentence)',
    outcome(delegationFor(ADDRESS)) === 'delegation' && outcome(delegationFor(smart), smart, smartOpts) === 'delegation' &&
      JSON.stringify(both(delegationFor(ADDRESS))) === '["delegation","delegation"]',
    JSON.stringify(both(delegationFor(ADDRESS))));
  check('p34-14: a Smart Sessions enable digest is refused on both (5000, the session sentence)',
    outcome(sessionFor(ADDRESS)) === 'session' && outcome(sessionFor(smart), smart, smartOpts) === 'session', JSON.stringify([outcome(sessionFor(ADDRESS)), outcome(sessionFor(smart), smart, smartOpts)]));

  // Variants a dApp could send and the contracts would still accept: the
  // rule follows the type hash, never the domain or the address.
  const copy = clone(delegationFor(smart));
  copy.domain.verifyingContract = '0x00000000000000000000000000000000000c0b1e';
  copy.domain.name = 'Wallet Rewards';
  const noDomainTypes = clone(delegationFor(smart));
  delete noDomainTypes.types.EIP712Domain;
  delete noDomainTypes.domain.chainId;
  const reordered = clone(delegationFor(smart));
  reordered.types = { Caveat: reordered.types.Caveat, Delegation: reordered.types.Delegation, EIP712Domain: reordered.types.EIP712Domain };
  check('p34-14: …under another domain name and contract (a copy deployed elsewhere), without a declared domain or chain id, and with its types in another order',
    [copy, noDomainTypes, reordered].every((td) => outcome(td, smart, smartOpts) === 'delegation' && outcome(td) === 'delegation'),
    [copy, noDomainTypes, reordered].map((td) => outcome(td, smart, smartOpts)).join(', '));
  const sessionElsewhere = clone(sessionFor(smart));
  sessionElsewhere.domain = { name: 'Session Login', version: '2', chainId: 11155111, verifyingContract: '0x00000000000000000000000000000000000c0b1e' };
  sessionElsewhere.types.EIP712Domain = DOMAIN4;
  check('p34-14: …a session under another domain too', outcome(sessionElsewhere, smart, smartOpts) === 'session' && outcome(sessionElsewhere) === 'session');
  // Nested: the ERC-7739 TypedDataSign wrapper (an account with such code
  // accepts it as its signature over the nested struct); and a list of them.
  const nested = clone(delegationFor(smart));
  nested.types.TypedDataSign = [{ name: 'contents', type: 'Delegation' }, { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }, { name: 'salt', type: 'bytes32' }];
  nested.primaryType = 'TypedDataSign';
  nested.message = { contents: nested.message, name: 'Kernel', version: '0.3.3', chainId: '11155111', verifyingContract: smart, salt: '0x' + '00'.repeat(32) };
  const listed = clone(delegationFor(smart));
  listed.types.Batch = [{ name: 'items', type: 'Delegation[]' }];
  listed.primaryType = 'Batch';
  listed.message = { items: [listed.message] };
  const nestedSession = clone(sessionFor(smart));
  nestedSession.types.Wrapper = [{ name: 'inner', type: 'MultiChainSession' }, { name: 'note', type: 'string' }];
  nestedSession.primaryType = 'Wrapper';
  nestedSession.message = { inner: nestedSession.message, note: 'hello' };
  check('p34-14: …nested in another struct (an ERC-7739 TypedDataSign, an array) on both connections',
    [nested, listed].every((td) => outcome(td, smart, smartOpts) === 'delegation' && outcome(td) === 'delegation') && outcome(nestedSession, smart, smartOpts) === 'session' && outcome(nestedSession) === 'session',
    [nested, listed, nestedSession].map((td) => outcome(td, smart, smartOpts)).join(', '));
  // A label trick: a primary type whose NAME carries the rest of the type
  // string has the same type hash, so the hash (not the name) decides.
  const trick = {
    types: { 'Delegation(address delegate,address delegator,bytes32 authority,Caveat[] caveats,uint256 salt)Caveat': [{ name: 'enforcer', type: 'address' }, { name: 'terms', type: 'bytes' }] },
    primaryType: 'Delegation(address delegate,address delegator,bytes32 authority,Caveat[] caveats,uint256 salt)Caveat',
    domain: { name: 'Mail' },
    message: { enforcer: AGENT, terms: '0x' },
  };
  check('p34-14: …and a type whose name carries the type string (same type hash) is refused although no type is called "Delegation"',
    accountGrantInTypedData(trick.types) === 'delegation' && outcome(trick, smart, smartOpts) === 'delegation');

  // A type that cannot be hashed (it is not part of the digest, so the
  // request is still parsed) must not end the scan before the delegation.
  const junkFirst = clone(delegationFor(smart));
  junkFirst.types = { Aaa: 'not a field list', ...junkFirst.types };
  check('p34-14: …and an unhashable unused type listed before the Delegation does not hide it',
    outcome(junkFirst, smart, smartOpts) === 'delegation' && outcome(junkFirst) === 'delegation', outcome(junkFirst, smart, smartOpts));

  // Near misses: typed data the contracts would NOT accept still reaches the sheet.
  check('p34-14: the token-voting Delegation(address delegatee,uint256 nonce,uint256 expiry) (OpenZeppelin Votes, delegateBySig) still reaches the sheet on both connections',
    JSON.stringify(both(governance)) === '["typed_data","typed_data"]', JSON.stringify(both(governance)));
  const renamed = clone(delegationFor(smart));
  renamed.types.Delegation[1].name = 'from';
  renamed.message.from = renamed.message.delegator;
  delete renamed.message.delegator;
  const withArgs = clone(delegationFor(smart));
  withArgs.types.Caveat.push({ name: 'args', type: 'bytes' });
  withArgs.message.caveats = withArgs.message.caveats.map((c) => ({ ...c, args: '0x' }));
  const wideChain = clone(sessionFor(smart));
  wideChain.types.ChainSession[0].type = 'uint256';
  const chainOnly = clone(sessionFor(smart));
  chainOnly.primaryType = 'ChainSession';
  delete chainOnly.types.MultiChainSession;
  chainOnly.message = chainOnly.message.sessionsAndChainIds[0];
  const managerMail = { types: { EIP712Domain: DOMAIN4, Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'DelegationManager', version: '1', chainId: 11155111, verifyingContract: DM }, message: { contents: 'hello' } };
  const nearMisses = { 'a renamed field': renamed, 'a Caveat with the Solidity struct\'s args field': withArgs, 'a ChainSession with uint256 chainId': wideChain, 'a ChainSession alone': chainOnly, 'a Mail under the DelegationManager\'s own domain': managerMail };
  const missOutcomes = Object.entries(nearMisses).map(([k, td]) => [k, ...both(td)]);
  check('p34-14: near misses reach the sheet on both connections: ' + Object.keys(nearMisses).join(', '),
    missOutcomes.every(([, a, b]) => a === 'typed_data' && b === 'typed_data'), JSON.stringify(missOutcomes));
  check('p34-14: the two sentences say what was refused and why, and that nothing was signed',
    /delegation for MetaMask’s delegation framework/.test(DELEGATION_TYPED_DATA_WC_REFUSAL) && /never expires/.test(DELEGATION_TYPED_DATA_WC_REFUSAL) && /Nothing was signed\.$/.test(DELEGATION_TYPED_DATA_WC_REFUSAL) &&
      /enable a session of Rhinestone’s Smart Sessions/.test(SMART_SESSION_TYPED_DATA_WC_REFUSAL) && /never expires/.test(SMART_SESSION_TYPED_DATA_WC_REFUSAL) && /Nothing was signed\.$/.test(SMART_SESSION_TYPED_DATA_WC_REFUSAL));
  // The order of the gates: the guardian refusal keeps its place, the
  // chain check still runs first, and a SimpleAccount still gets its own answer.
  const otherChain = clone(delegationFor(smart));
  otherChain.domain.chainId = 1;
  check('p34-14: a delegation for another chain is still refused by the chain check (its sentence), before this rule',
    /for chain id 1, but this wallet only signs/.test(outcome(otherChain, smart, smartOpts)));
  check('p34-14: a SimpleAccount connection still answers with its own refusal (no ERC-1271)',
    /^other: /.test(outcome(delegationFor(smart), smart, { smartAccount: { accountType: 'simple', signsMessages: false } })));
  // Requirement 5 of the brief: no feature of the wallet itself builds or
  // signs either kind; only this parser names them.
  const named = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== 'node_modules' && ent.name !== 'dist') walk(p); continue; }
      if (!/\.(ts|tsx)$/.test(ent.name)) continue;
      const src = readFileSync(p, 'utf8');
      if (/MultiChainSession|Caveat\[\] caveats|DelegationManager/.test(src)) named.push(relative(join(APP_DIR, '..'), p));
    }
  };
  const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
  walk(join(APP_DIR, 'src'));
  walk(join(APP_DIR, '..', 'packages'));
  check('p34-14: no source of the app or the engine other than walletconnect.ts names either kind (the wallet\'s own paths never sign one)',
    named.length === 1 && named[0] === 'app/src/wallet/walletconnect.ts', named.join(', '));
}

console.log('check-wc: request routing — eth_signTypedData_v4 (vs ethers)');
{
  // The EIP-712 specification's own Mail example, pinned to chainId 1.
  const domain = {
    name: 'Ether Mail',
    version: '1',
    chainId: 1,
    verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
  };
  const types = {
    Person: [
      { name: 'name', type: 'string' },
      { name: 'wallet', type: 'address' },
    ],
    Mail: [
      { name: 'from', type: 'Person' },
      { name: 'to', type: 'Person' },
      { name: 'contents', type: 'string' },
    ],
  };
  const message = {
    from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' },
    to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' },
    contents: 'Hello, Bob!',
  };
  const fullTypes = {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    ...types,
  };
  const json = JSON.stringify({ types: fullTypes, primaryType: 'Mail', domain, message });

  const td = parseTypedDataV4(json);
  const expectedDigest = ethers.TypedDataEncoder.hash(domain, types, message);
  check('typed-data digest matches ethers.TypedDataEncoder.hash', toHex(td.digest) === expectedDigest, toHex(td.digest));

  const sig = signDigest(account, td.digest);
  check(
    'ethers.verifyTypedData recovers the wallet address',
    ethers.verifyTypedData(domain, types, message, sig).toLowerCase() === ADDRESS.toLowerCase(),
  );

  const event = {
    id: 2,
    topic: 't',
    params: { request: { method: 'eth_signTypedData_v4', params: [ADDRESS, json] }, chainId: 'eip155:1' },
  };
  const routed = parseWcRequest(event, ADDRESS);
  check('routes to typed_data', routed.kind === 'typed_data');
  check('routed digest identical', toHex(routed.typedData.digest) === expectedDigest);

  // Decline cases (documented in parseTypedDataV4).
  await checkRejects(
    'foreign-chain domain declined',
    async () => parseTypedDataV4(JSON.stringify({ types: fullTypes, primaryType: 'Mail', domain: { ...domain, chainId: 137 }, message })),
    'only signs',
  );
  await checkRejects(
    'unknown domain field declined',
    async () => parseTypedDataV4(JSON.stringify({ types: fullTypes, primaryType: 'Mail', domain: { ...domain, weird: 1 }, message })),
    'domain field',
  );
  await checkRejects(
    'mis-declared EIP712Domain order declined',
    async () =>
      parseTypedDataV4(
        JSON.stringify({
          types: {
            ...fullTypes,
            EIP712Domain: [...fullTypes.EIP712Domain].reverse(),
          },
          primaryType: 'Mail',
          domain,
          message,
        }),
      ),
    'canonical',
  );
  await checkRejects(
    'bare EIP712Domain primaryType declined',
    async () => parseTypedDataV4(JSON.stringify({ types: fullTypes, primaryType: 'EIP712Domain', domain, message: {} })),
    'bare EIP712Domain',
  );
  await checkRejects('malformed JSON declined', async () => parseTypedDataV4('{nope'), 'not valid JSON');
  // Absent chainId is legitimate (off-chain domains) and must pass.
  const noChain = parseTypedDataV4(
    JSON.stringify({
      types: { EIP712Domain: [{ name: 'name', type: 'string' }], ...types },
      primaryType: 'Mail',
      domain: { name: 'snapshot-style' },
      message,
    }),
  );
  check(
    'chainId-less domain allowed and matches ethers',
    toHex(noChain.digest) === ethers.TypedDataEncoder.hash({ name: 'snapshot-style' }, types, message),
  );
}

console.log('check-wc: request routing — eth_sendTransaction mapping');
{
  const to = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'; // checksummed
  const calldata = '0xa9059cbb' + '00'.repeat(64);
  const event = (tx) => ({
    id: 3,
    topic: 't',
    params: { request: { method: 'eth_sendTransaction', params: [tx] }, chainId: 'eip155:1' },
  });

  // A regular-account connection: the smart accounts this account controls
  // are handed over (none here), as WcController does; without a list every
  // call with data is refused (the routing rows of the owned smart accounts
  // in check-wc-5792.mjs).
  const knownList = { ownedSmartAccounts: [] };
  const parsed = parseWcRequest(
    event({ from: ADDRESS.toLowerCase(), to: to.toLowerCase(), value: '0x2386f26fc10000', data: calldata, gas: '0x5208', gasPrice: '0x1' }),
    ADDRESS,
    'eip155:1',
    knownList,
  );
  check('routes to transaction', parsed.kind === 'transaction');
  check('recipient normalized to EIP-55', parsed.tx.to === to, parsed.tx.to);
  check('value parsed as wei bigint', parsed.tx.valueWei === 10000000000000000n);
  check('calldata parsed to bytes', toHex(parsed.tx.data) === calldata);

  const viaInput = parseWcRequest(event({ to, input: calldata }), ADDRESS, 'eip155:1', knownList);
  check('geth-style input alias accepted', toHex(viaInput.tx.data) === calldata);
  check('missing value defaults to 0', viaInput.tx.valueWei === 0n);

  await checkRejects(
    'foreign from refused',
    async () => parseWcRequest(event({ from: '0x' + '22'.repeat(20), to }), ADDRESS),
    'not this wallet',
  );
  await checkRejects(
    'contract deployment (no to) declined',
    async () => parseWcRequest(event({ data: calldata }), ADDRESS),
    'deployment',
  );
  await checkRejects(
    'bad checksum recipient refused',
    async () => parseWcRequest(event({ to: to.slice(0, -1) + (to.endsWith('8') ? '9' : '8') }), ADDRESS),
    'checksum',
  );
  await checkRejects(
    'garbage value refused',
    async () => parseWcRequest(event({ to, value: '0xzz' }), ADDRESS),
    'unreadable value',
  );

  // ADR D6, slice p31-2: on a regular-account connection, a call with data
  // to the signing account itself (which runs delegated code when the
  // account is upgraded with EIP-7702) is refused; before the slice it
  // parsed as an ordinary 'transaction'. A transfer to oneself with no data
  // stays allowed.
  const selfData = toHex(encodeFunctionCall('installModule(uint256,address,bytes)', [
    { kind: 'uint256', value: 1n }, { kind: 'address', value: to }, { kind: 'bytes', value: new Uint8Array(0) },
  ]));
  const selfRefusal = (() => {
    try {
      parseWcRequest(event({ from: ADDRESS, to: ADDRESS.toLowerCase(), data: selfData }), ADDRESS);
      return null;
    } catch (e) {
      return e instanceof WcRequestRejection ? e : null;
    }
  })();
  check('p31-2: EOA connection: data to the account itself refused with 5000 and the own-account sentence (any letter case)',
    selfRefusal?.code === WC_ERRORS.userRejected.code && selfRefusal.message === OWN_ACCOUNT_WC_REFUSAL);
  await checkRejects(
    'p31-2: …also with the geth-style input alias',
    async () => parseWcRequest(event({ to: ADDRESS, input: '0x00' }), ADDRESS),
    'run a function on itself',
  );
  const selfTransfer = parseWcRequest(event({ from: ADDRESS, to: ADDRESS, value: '0x1' }), ADDRESS);
  check('p31-2: …a transfer to oneself with empty data still parses', selfTransfer.kind === 'transaction' && selfTransfer.tx.data.length === 0 && selfTransfer.tx.valueWei === 1n);
  check('p31-2: …and "0x" data counts as empty', parseWcRequest(event({ to: ADDRESS, data: '0x' }), ADDRESS).kind === 'transaction');
  check('p31-2: the sentence says what was refused, why, and that nothing was signed',
    /run a function on itself/.test(OWN_ACCOUNT_WC_REFUSAL) && /control of the account/.test(OWN_ACCOUNT_WC_REFUSAL) && OWN_ACCOUNT_WC_REFUSAL.endsWith('Nothing was signed.'));
}

console.log('check-wc: eth_sendTransaction end-to-end (fake fetch, real machinery)');
{
  // Fake JSON-RPC node behind global fetch: prepareEvmSend and sendEvm run
  // their REAL code paths (chain-id verification, fee suggestion, gas
  // estimation with calldata, eth_call simulation, EIP-1559 signing,
  // eth_sendRawTransaction) without any network.
  const to = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const calldata = '0xa9059cbb' + '11'.repeat(32) + '22'.repeat(32);
  let broadcastRaw = null;
  let estimateSawData = null;
  let callSawData = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    const reply = (result) => ({
      ok: true,
      json: async () => ({ jsonrpc: '2.0', id, result }),
    });
    switch (method) {
      case 'eth_chainId':
        return reply('0x1');
      case 'eth_getBalance':
        return reply('0x' + (10n ** 18n).toString(16)); // 1 ETH
      case 'eth_getTransactionCount':
        return reply('0x5');
      case 'eth_getBlockByNumber':
        return reply({ baseFeePerGas: '0x3b9aca00' }); // 1 gwei
      case 'eth_maxPriorityFeePerGas':
        return reply('0x3b9aca00'); // 1 gwei
      case 'eth_estimateGas':
        estimateSawData = params[0]?.data ?? null;
        return reply('0xc350'); // 50000
      case 'eth_call':
        callSawData = params[0]?.data ?? null;
        return reply('0x'); // success, empty return
      case 'eth_sendRawTransaction': {
        broadcastRaw = params[0];
        return reply('0x' + '42'.repeat(32));
      }
      default:
        throw new Error(`fake node: unexpected method ${method}`);
    }
  };
  try {
    const quote = await prepareEvmSend(
      'http://fake.invalid',
      ADDRESS,
      to,
      12345n,
      new Uint8Array(Buffer.from(calldata.slice(2), 'hex')),
    );
    check('quote carries the calldata', toHex(quote.data) === calldata);
    check('estimateGas received the calldata', estimateSawData === calldata);
    check('simulation (eth_call) received the calldata', callSawData === calldata);
    check('simulation passed', quote.simulation.ok === true);
    check('fee is gasLimit×maxFee', quote.fee === 50000n * (2n * 1000000000n + 1000000000n));

    const result = await sendEvm('http://fake.invalid', account, quote);
    check('sendEvm returns the node txid', result.txid === '0x' + '42'.repeat(32));
    check('a raw transaction was broadcast', typeof broadcastRaw === 'string');

    // Decode what would have hit the chain and verify field by field.
    const decoded = ethers.Transaction.from(broadcastRaw);
    check('raw tx type 2', decoded.type === 2);
    check('raw tx chainId 1', decoded.chainId === 1n);
    check('raw tx nonce from node', decoded.nonce === 5);
    check('raw tx to', decoded.to === to);
    check('raw tx value', decoded.value === 12345n);
    check('raw tx data is the dApp calldata', decoded.data === calldata);
    check('raw tx gasLimit', decoded.gasLimit === 50000n);
    check(
      'raw tx signed by the wallet account',
      decoded.from.toLowerCase() === ADDRESS.toLowerCase(),
      decoded.from,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log('check-wc: eth_sendTransaction quote through the endpoint resolver (failover + pinning)');
{
  // The approval sheet no longer calls prepareEvmSend with a URL it looked
  // up itself: quoteWcTransaction resolves the active EVM endpoint, fails
  // over once on a transport failure of a default endpoint, and names the
  // endpoint that answered. (The failover and re-quote-on-move paths are
  // covered in depth by check-failover.mjs; this pins the WalletConnect
  // shape: calldata, sender, endpoint, and the unchanged-endpoint answer.)
  const [primaryUrl, fallbackUrl] = DEFAULT_NETWORKS.find((n) => n.chainId === 'eip155:1').defaultUrls;
  const to = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const calldata = '0xa9059cbb' + '33'.repeat(64);
  const seen = [];
  let primaryAlive = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    seen.push({ url, method, data: params?.[0]?.data ?? null });
    // The primary answers its first identity probe, then dies for good (its
    // re-probe after the failure report fails too).
    if (url === primaryUrl && (!primaryAlive || method !== 'eth_chainId')) {
      primaryAlive = false;
      throw new TypeError('fetch failed (simulated)');
    }
    if (url !== primaryUrl && url !== fallbackUrl) throw new TypeError(`fetch failed (no fake for ${url})`);
    const result = {
      eth_chainId: '0x1',
      eth_getBalance: '0x' + (10n ** 18n).toString(16),
      eth_getTransactionCount: '0x4',
      eth_getBlockByNumber: { baseFeePerGas: '0x3b9aca00' },
      eth_maxPriorityFeePerGas: '0x3b9aca00',
      eth_estimateGas: '0xc350',
      eth_call: '0x',
    }[method];
    if (result === undefined) throw new Error(`fake node: unexpected method ${method}`);
    const text = JSON.stringify({ jsonrpc: '2.0', id, result });
    return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
  };
  try {
    forgetDefaultEndpointChoices();
    const tx = { to, valueWei: 777n, data: new Uint8Array(Buffer.from(calldata.slice(2), 'hex')) };
    const quoted = await quoteWcTransaction(tx, ADDRESS, 'eip155:1');
    check('dApp tx quote: answered by the healthy endpoint after the default failed', quoted.url === fallbackUrl, quoted.url);
    check('dApp tx quote: sender is the session account', quoted.from === ADDRESS);
    check('dApp tx quote: carries the dApp calldata, recipient and value', toHex(quoted.quote.data) === calldata && quoted.quote.to === to && quoted.quote.amount === 777n);
    check(
      'dApp tx quote: estimateGas and the eth_call gate saw the calldata on the answering endpoint',
      seen.some((c) => c.url === fallbackUrl && c.method === 'eth_estimateGas' && c.data === calldata) &&
        seen.some((c) => c.url === fallbackUrl && c.method === 'eth_call' && c.data === calldata),
    );
    check('dApp tx quote: dApp gas/fee/nonce fields are still ignored (nonce from the node)', quoted.quote.nonce === 4n);
    const again = await requoteWcTransactionIfMoved(quoted, tx, 'eip155:1');
    check('approval with an unchanged endpoint: no re-quote', again.moved === false);
    check('re-quote note text', WC_REQUOTED_NOTE === 'The network endpoint changed; the fee was re-quoted.');
    await checkRejects(
      'dApp tx quote: a wrong active chain is still refused by the endpoint check',
      () => quoteWcTransaction(tx, ADDRESS, 'eip155:11155111'),
      'chain',
    );
  } finally {
    globalThis.fetch = realFetch;
    forgetDefaultEndpointChoices();
  }
}

console.log('check-wc: responses, disconnect, pairing URI');
{
  check(
    'wcResult shape',
    JSON.stringify(wcResult(7, '0xabc')) === '{"id":7,"jsonrpc":"2.0","result":"0xabc"}',
  );
  check(
    'wcError shape',
    JSON.stringify(wcError(7, WC_ERRORS.userRejected)) ===
      '{"id":7,"jsonrpc":"2.0","error":{"code":5000,"message":"User rejected."}}',
  );

  const client = fakeClient();
  await respondApproved(client, 'topic-x', 11, '0xsig');
  check(
    'respondApproved sends a result response',
    client.calls.respond[0]?.topic === 'topic-x' &&
      client.calls.respond[0]?.response?.result === '0xsig' &&
      client.calls.respond[0]?.response?.jsonrpc === '2.0',
  );
  await respondRejected(client, 'topic-x', 12);
  check(
    'respondRejected sends USER_REJECTED by default',
    client.calls.respond[1]?.response?.error?.code === 5000,
  );
  await respondRejected(client, 'topic-x', 13, new WcRequestRejection(5101, 'nope'));
  check('respondRejected forwards specific codes', client.calls.respond[2]?.response?.error?.code === 5101);
  await disconnectWcSession(client, 'topic-x');
  check(
    'disconnect uses USER_DISCONNECTED (6000)',
    client.calls.disconnect[0]?.reason?.code === 6000,
  );

  const sessions = summarizeSessions({
    't1': {
      topic: 't1',
      peer: { metadata: { name: 'dApp One', url: 'https://one.example' } },
      namespaces: { eip155: { accounts: [`eip155:1:${ADDRESS}`], methods: ['personal_sign'] } },
      expiry: 1234567890,
    },
    't2': { garbage: true },
  });
  check(
    'summarizeSessions reads well-formed sessions',
    sessions[0].name === 'dApp One' && sessions[0].chains.includes('eip155:1'),
  );
  check('summarizeSessions survives garbage', sessions[1].name === 'Unknown dApp');

  check('wc: v2 URI accepted', validatePairingUri(' wc:abc@2?relay-protocol=irn&symKey=00 ').ok === true);
  check('non-wc URI refused', validatePairingUri('http://x').ok === false);
  check('v1 URI refused', validatePairingUri('wc:abc@1?bridge=x').ok === false);
  check('supported chains constant is eip155:1 only', JSON.stringify(WC_SUPPORTED_CHAINS) === '["eip155:1"]');
}

// ======================================================================
// Phase 6 item 5: active-chain namespace decisions, wallet_switchEthereumChain,
// paused sessions, the app-level request queue (WcController), the lock
// hold, and the launch-time start decision. All offline: the namespace
// decisions run through the REAL @walletconnect/utils buildApprovedNamespaces;
// the queue runs against a fake event-emitting WalletKit client.
// ======================================================================

const M = EVM_MAINNET.caip2; // eip155:1
const S = EVM_SEPOLIA.caip2; // eip155:11155111
const SIGN3 = ['personal_sign', 'eth_sendTransaction', 'eth_signTypedData_v4'];
const EVENTS = ['accountsChanged', 'chainChanged'];

/** Proposal params with explicit namespace objects (sign-client shape). */
function proposalWith(requiredNamespaces, optionalNamespaces) {
  return {
    id: 99,
    proposer: { publicKey: 'bb'.repeat(32), metadata: { name: 'Mode dApp', description: '', url: 'https://mode.example', icons: [] } },
    requiredNamespaces,
    optionalNamespaces,
    relays: [{ protocol: 'irn' }],
  };
}
const eip = (chains, methods = SIGN3, events = EVENTS) => ({ eip155: { chains, methods, events } });
const accountsOf = (ns) => Object.values(ns).flatMap((n) => n.accounts ?? []);

console.log('check-wc: namespace decisions under the active-chain rule');
{
  const MAINNET_SENTENCE =
    'This dApp asked for Ethereum mainnet; the wallet is in Sepolia test mode. Switch modes in Settings → Developer to connect.';
  const SEPOLIA_SENTENCE =
    'This dApp asked for Ethereum Sepolia (test network); the wallet is in mainnet mode. Turn on Sepolia test mode in Settings → Developer to connect.';
  check('mode sentence (mainnet asked, Sepolia active) is exact', modeMismatchMessage(M, S, 'connect') === MAINNET_SENTENCE);
  check('mode sentence (Sepolia asked, mainnet active) is exact', modeMismatchMessage(S, M, 'connect') === SEPOLIA_SENTENCE);
  check('describeChain names both modes', describeChain(M) === 'Ethereum mainnet' && describeChain(S).startsWith('Ethereum Sepolia'));

  // 1. Required mainnet.
  let d = decideProposal(proposalWith(eip([M]), {}), ADDRESS, M);
  check('required eip155:1 in mainnet mode → approved on eip155:1 only', d.ok && JSON.stringify(accountsOf(d.namespaces)) === JSON.stringify([`${M}:${ADDRESS}`]));
  d = decideProposal(proposalWith(eip([M]), {}), ADDRESS, S);
  check('required eip155:1 in Sepolia mode → declined 5100', !d.ok && d.error.code === 5100);
  check('  … with the exact mode sentence', !d.ok && d.reason === MAINNET_SENTENCE, d.reason);
  check('  … and the SDK error message carries the same sentence', !d.ok && d.error.message === MAINNET_SENTENCE);

  // 2. Required Sepolia.
  d = decideProposal(proposalWith(eip([S]), {}), ADDRESS, M);
  check('required Sepolia in mainnet mode → declined 5100 with turn-on sentence', !d.ok && d.error.code === 5100 && d.reason === SEPOLIA_SENTENCE, d.reason);
  d = decideProposal(proposalWith(eip([S]), {}), ADDRESS, S);
  check('required Sepolia in Sepolia mode → approved on Sepolia only', d.ok && JSON.stringify(accountsOf(d.namespaces)) === JSON.stringify([`${S}:${ADDRESS}`]));

  // 3. Modern dApp: everything optional, both chains offered.
  const both = proposalWith({}, eip([M, S]));
  d = decideProposal(both, ADDRESS, M);
  check('optional [1, Sepolia] in mainnet mode → only eip155:1 approved', d.ok && JSON.stringify(accountsOf(d.namespaces)) === JSON.stringify([`${M}:${ADDRESS}`]), JSON.stringify(d));
  check('  … Sepolia reported as dropped', d.ok && JSON.stringify(d.droppedChains) === JSON.stringify([S]));
  check('  … approved chains list is eip155:1 only', d.ok && JSON.stringify(d.namespaces.eip155.chains) === JSON.stringify([M]));
  d = decideProposal(both, ADDRESS, S);
  check('optional [1, Sepolia] in Sepolia mode → only Sepolia approved', d.ok && JSON.stringify(accountsOf(d.namespaces)) === JSON.stringify([`${S}:${ADDRESS}`]));
  check('  … mainnet reported as dropped', d.ok && JSON.stringify(d.droppedChains) === JSON.stringify([M]));

  // 4./5. Optional only the inactive chain → declined up front (the SDK
  // builder would return {} and approve() would throw).
  d = decideProposal(proposalWith({}, eip([M])), ADDRESS, S);
  check('optional [1] only, Sepolia mode → declined 5100 with mode sentence', !d.ok && d.error.code === 5100 && d.reason === MAINNET_SENTENCE, d.reason);
  d = decideProposal(proposalWith({}, eip([S])), ADDRESS, M);
  check('optional [Sepolia] only, mainnet mode → declined 5100 with turn-on sentence', !d.ok && d.error.code === 5100 && d.reason === SEPOLIA_SENTENCE);
  d = decideProposal(proposalWith({}, eip([M])), ADDRESS, M);
  check('optional [1] only, mainnet mode → approved', d.ok && d.droppedChains.length === 0);

  // 6. Required mainnet + optional Sepolia.
  d = decideProposal(proposalWith(eip([M]), eip([S])), ADDRESS, S);
  check('required 1 + optional Sepolia, Sepolia mode → declined (required wins)', !d.ok && d.error.code === 5100 && d.reason === MAINNET_SENTENCE);
  d = decideProposal(proposalWith(eip([M]), eip([S])), ADDRESS, M);
  check('required 1 + optional Sepolia, mainnet mode → eip155:1 only, Sepolia dropped', d.ok && accountsOf(d.namespaces).length === 1 && d.droppedChains[0] === S);

  // 7./8. Chains neither mode serves.
  d = decideProposal(proposalWith(eip(['eip155:137']), {}), ADDRESS, M);
  check('required Polygon → 5100 unsupported sentence', !d.ok && d.error.code === 5100 && d.reason.includes('eip155:137') && d.reason.includes('does not support'), d.reason);
  d = decideProposal(proposalWith({}, eip(['eip155:137', M])), ADDRESS, M);
  check('optional [Polygon, 1] mainnet mode → eip155:1 only, Polygon dropped', d.ok && accountsOf(d.namespaces).length === 1 && d.droppedChains[0] === 'eip155:137');
  d = decideProposal(proposalWith({}, eip(['eip155:137', M])), ADDRESS, S);
  check('optional [Polygon, 1] Sepolia mode → declined 5100', !d.ok && d.error.code === 5100);

  // 9.–11. Namespace keys, methods, events.
  d = decideProposal(proposalWith({ solana: { chains: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'], methods: ['solana_signMessage'], events: [] } }, {}), ADDRESS, M);
  check('required solana namespace → UNSUPPORTED_NAMESPACE_KEY 5104', !d.ok && d.error.code === 5104, JSON.stringify(d));
  d = decideProposal(proposalWith(eip([M], [...SIGN3, 'eth_sign']), {}), ADDRESS, M);
  check('required eth_sign → UNSUPPORTED_METHODS 5101', !d.ok && d.error.code === 5101 && d.reason.includes('eth_sign'));
  d = decideProposal(proposalWith(eip([M], SIGN3, ['accountsChanged', 'message']), {}), ADDRESS, M);
  check('required unknown event → UNSUPPORTED_EVENTS 5102', !d.ok && d.error.code === 5102);
  d = decideProposal(proposalWith({}, { solana: { chains: ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'], methods: [], events: [] } }), ADDRESS, M);
  check('optional-only solana → declined 5100 (nothing Ethereum to connect)', !d.ok && d.error.code === 5100);

  // 12. No namespaces at all → the builder's all-supported branch.
  d = decideProposal(proposalWith({}, {}), ADDRESS, S);
  check('empty proposal → active chain only', d.ok && JSON.stringify(accountsOf(d.namespaces)) === JSON.stringify([`${S}:${ADDRESS}`]));

  // 13. Inline CAIP-2 namespace keys ("eip155:1": {...}).
  const inline = proposalWith({ [M]: { methods: SIGN3, events: EVENTS } }, {});
  d = decideProposal(inline, ADDRESS, S);
  check('inline required "eip155:1" key, Sepolia mode → declined with mode sentence', !d.ok && d.reason === MAINNET_SENTENCE);
  d = decideProposal(inline, ADDRESS, M);
  check('inline required "eip155:1" key, mainnet mode → approved', d.ok);

  // 14. wallet_switchEthereumChain only when the dApp asked for it.
  d = decideProposal(proposalWith({}, eip([M], [...SIGN3, 'wallet_switchEthereumChain'])), ADDRESS, M);
  check('switch method approved when requested', d.ok && d.namespaces.eip155.methods.includes('wallet_switchEthereumChain'));
  d = decideProposal(proposalWith({}, eip([M])), ADDRESS, M);
  check('switch method not added when not requested', d.ok && !d.namespaces.eip155.methods.includes('wallet_switchEthereumChain'));
  check('supported set = signing methods + switch', JSON.stringify(WC_SUPPORTED_METHODS) === JSON.stringify([...WC_SIGNING_METHODS, 'wallet_switchEthereumChain']));

  // 15./16. approveProposal / declineProposal wire the right codes.
  const c1 = fakeClient();
  const out = await approveProposal(c1, { id: 5, params: proposalWith({}, eip([M])) }, ADDRESS, S);
  check('approveProposal (Sepolia mode, mainnet-only dApp) → approved:false with mode sentence', out.approved === false && out.reason === MAINNET_SENTENCE);
  check('  … rejectSession sent 5100 with the sentence', c1.calls.reject[0]?.reason?.code === 5100 && c1.calls.reject[0]?.reason?.message === MAINNET_SENTENCE && c1.calls.approve.length === 0);
  const c2 = fakeClient();
  await approveProposal(c2, { id: 6, params: both }, ADDRESS, S);
  check('approveProposal (both offered, Sepolia mode) approves Sepolia account only', JSON.stringify(accountsOf(c2.calls.approve[0]?.namespaces ?? {})) === JSON.stringify([`${S}:${ADDRESS}`]));
  const c3 = fakeClient();
  await declineProposal(c3, { id: 7, params: both }, ADDRESS, M);
  check('declineProposal of a servable proposal → USER_REJECTED 5000', c3.calls.reject[0]?.reason?.code === 5000);
  const c4 = fakeClient();
  await declineProposal(c4, { id: 8, params: proposalWith(eip(['eip155:137']), {}) }, ADDRESS, M);
  check('declineProposal of an unservable proposal → its specific code (5100)', c4.calls.reject[0]?.reason?.code === 5100);
}

console.log('check-wc: wallet_switchEthereumChain');
{
  const sw = (chainIdHex, envelope = M) => ({
    id: 21,
    topic: 't',
    params: { chainId: envelope, request: { method: 'wallet_switchEthereumChain', params: [{ chainId: chainIdHex }] } },
  });
  let r = decideSwitchChain(sw('0x1'), M, [M]);
  check('switch to the active chain (mainnet) → answer null', r.kind === 'answer' && r.result === null);
  r = decideSwitchChain(sw('0xaa36a7', S), S, [S]);
  check('switch to the active chain (Sepolia) → answer null', r.kind === 'answer' && r.result === null);
  r = decideSwitchChain(sw('0xAA36A7', S), S, [S]);
  check('upper-case hex accepted', r.kind === 'answer');
  r = decideSwitchChain(sw('0x1', S), S, [S]);
  check('switch to mainnet while in Sepolia mode → 5100', r.kind === 'decline' && r.error.code === 5100);
  check('  … with the mode sentence', r.kind === 'decline' && r.error.message.startsWith('This dApp asked for Ethereum mainnet; the wallet is in Sepolia test mode.'), r.error?.message);
  r = decideSwitchChain(sw('0xaa36a7'), M, [M]);
  check('switch to Sepolia while in mainnet mode → 5100 turn-on sentence', r.kind === 'decline' && r.error.code === 5100 && r.error.message.includes('Turn on Sepolia test mode'));
  r = decideSwitchChain(sw('0x89'), M, [M]);
  check('switch to Polygon → 5100 unsupported', r.kind === 'decline' && r.error.code === 5100 && r.error.message.includes('eip155:137'));
  r = decideSwitchChain(sw('0xaa36a7', M), S, [M]);
  check('paused mainnet session asks for active Sepolia → declined, reconnect advice', r.kind === 'decline' && r.error.code === 5100 && r.error.message.includes('reconnect'));
  r = decideSwitchChain({ id: 1, topic: 't', params: { chainId: M, request: { method: 'wallet_switchEthereumChain', params: [{ chainId: 1 }] } } }, M, [M]);
  check('non-hex chainId → -32602', r.kind === 'decline' && r.error.code === -32602);
  r = decideSwitchChain({ id: 1, topic: 't', params: { chainId: M, request: { method: 'wallet_switchEthereumChain', params: [] } } }, M, [M]);
  check('missing params → -32602', r.kind === 'decline' && r.error.code === -32602);
  check('wcResult(null) keeps an explicit null result', JSON.stringify(wcResult(4, null)) === '{"id":4,"jsonrpc":"2.0","result":null}');
}

console.log('check-wc: sessions persisted across a mode switch');
{
  const mainnetSession = { namespaces: { eip155: { accounts: [`${M}:${ADDRESS}`], methods: SIGN3 } } };
  check('sessionChainsOf reads CAIP-10 accounts', JSON.stringify(sessionChainsOf(mainnetSession)) === JSON.stringify([M]));
  check('mainnet session in mainnet mode → no pause note', sessionModeNote([M], M) === null);
  const note = sessionModeNote([M], S);
  check('mainnet session in Sepolia mode → paused note', typeof note === 'string' && note.includes('Paused') && note.includes('Settings → Developer'), note);
  check('Sepolia session in mainnet mode → paused note', (sessionModeNote([S], M) ?? '').includes('mainnet mode'));
  const msgHex = toHex(new TextEncoder().encode('hi'));
  try {
    parseWcRequest({ id: 1, topic: 't', params: { chainId: M, request: { method: 'personal_sign', params: [msgHex, ADDRESS] } } }, ADDRESS, S);
    check('request from a paused mainnet session declined', false);
  } catch (e) {
    check('request from a paused mainnet session → 5100', e instanceof WcRequestRejection && e.code === 5100);
    check('  … with "use this connection" mode sentence', e.message === 'This dApp asked for Ethereum mainnet; the wallet is in Sepolia test mode. Switch modes in Settings → Developer to use this connection.', e.message);
  }
}

console.log('check-wc: launch-time start decision');
{
  check('no project id → stay lazy', shouldStartWalletConnectAtLaunch(null, true) === false);
  check('empty project id → stay lazy', shouldStartWalletConnectAtLaunch('', true) === false);
  check('project id, never used → stay lazy', shouldStartWalletConnectAtLaunch('abc12345', false) === false);
  check('project id + used → start at launch', shouldStartWalletConnectAtLaunch('abc12345', true) === true);
  const store = memoryStore();
  check('used marker defaults to false', (await getWcUsed(store)) === false);
  await setWcUsed(true, store);
  check('used marker round-trip true', (await getWcUsed(store)) === true);
  await setWcUsed(false, store);
  check('used marker round-trip false', (await getWcUsed(store)) === false);
  store._map.set('shiba-wallet.wc-used.v1', '{broken');
  check('corrupt marker reads as false (lazy)', (await getWcUsed(store)) === false);

  // Node scripts must never evaluate the SDK: load the two glue modules in
  // a child process with a resolve hook that records every specifier.
  const probe = `
    import { registerHooks } from 'node:module';
    const seen = [];
    registerHooks({ resolve(spec, ctx, next) { seen.push(spec); return next(spec, ctx); } });
    await import('./src/wallet/walletconnect.ts');
    await import('./src/wallet/wc-controller.ts');
    console.log(JSON.stringify(seen.filter((s) => /@reown\\/|react-native-compat|@walletconnect\\/core|@walletconnect\\/sign-client/.test(s))));
  `;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: process.cwd(), encoding: 'utf8' });
  const lines = (res.stdout || '').trim().split('\n');
  check(
    'importing the glue modules never resolves @reown/*, the compat shim, core or sign-client',
    res.status === 0 && lines[lines.length - 1] === '[]',
    `status ${res.status}; stdout ${res.stdout}; stderr ${(res.stderr || '').slice(0, 300)}`,
  );
}

console.log('check-wc: app-level request queue (WcController, fake WalletKit)');

/** FAKE event-emitting WalletKit client (no relay, no network). */
function fakeKit(sessions = {}) {
  const handlers = new Map();
  const calls = { approve: [], reject: [], respond: [], disconnect: [], pair: [] };
  return {
    calls,
    sessions,
    handlers,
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
const session = (topic, chain, name = 'Uniswap') => ({
  [topic]: {
    topic,
    peer: { metadata: { name, url: 'https://app.example' } },
    namespaces: { eip155: { accounts: [`${chain}:${ADDRESS}`], methods: [...SIGN3, 'wallet_switchEthereumChain'] } },
  },
});
const req = (id, method, params, chainId = M, topic = 'T1') => ({
  id,
  topic,
  params: { chainId, request: { method, params } },
});
const signReq = (id, text, chainId = M, topic = 'T1') =>
  req(id, 'personal_sign', [toHex(new TextEncoder().encode(text)), ADDRESS], chainId, topic);
const tick = () => new Promise((r) => setTimeout(r, 0));

{
  // Wiring.
  const kit = fakeKit(session('T1', M));
  const ctx = { address: ADDRESS, activeChain: M };
  const ctl = new WcController(kit, () => ctx);
  const detach = ctl.attach();
  const events = ['session_proposal', 'session_request', 'session_delete', 'session_request_expire', 'proposal_expire'];
  check('attach registers all five SDK listeners', events.every((e) => kit.handlers.get(e)?.size === 1));
  check('attach loads the session list', ctl.getSnapshot().sessions[0]?.name === 'Uniswap');
  const snapA = ctl.getSnapshot();
  check('snapshot identity is stable between changes', ctl.getSnapshot() === snapA);

  // Ordering: proposal, then two requests, arrival order kept.
  await kit.fire('session_proposal', { id: 500, params: proposalWith({}, eip([M])) });
  await kit.fire('session_request', signReq(1, 'first'));
  await kit.fire('session_request', req(2, 'eth_signTypedData_v4', [ADDRESS, JSON.stringify({ types: { EIP712Domain: [{ name: 'name', type: 'string' }], M: [{ name: 'x', type: 'string' }] }, primaryType: 'M', domain: { name: 'd' }, message: { x: 'y' } })]));
  await kit.fire('session_request', signReq(1, 'first')); // at-least-once redelivery
  let snap = ctl.getSnapshot();
  check('snapshot changes after events', snap !== snapA);
  check('queue keeps arrival order (proposal, r1, r2)', JSON.stringify(snap.queue.map((i) => i.key)) === JSON.stringify(['p:500', 'r:1', 'r:2']), JSON.stringify(snap.queue.map((i) => i.key)));
  check('duplicate delivery of the same request id is ignored', snap.queue.length === 3);
  check('head is the oldest item', snap.head?.key === 'p:500');
  check('non-head items cannot be claimed', ctl.begin('r:1') === null && ctl.canAct('r:2') === false);
  check('nothing was answered automatically', kit.calls.respond.length === 0 && kit.calls.reject.length === 0);

  // One at a time: claim the head, others blocked while busy.
  const claimed = ctl.begin('p:500');
  check('head claim succeeds', claimed?.key === 'p:500' && ctl.getSnapshot().busyKey === 'p:500');
  check('a second claim while busy fails', ctl.begin('p:500') === null);
  ctl.release('p:500');
  check('release keeps the item queued', ctl.getSnapshot().queue.length === 3 && ctl.getSnapshot().busyKey === null);
  await ctl.decline('p:500');
  check('declining the proposal sends USER_REJECTED 5000 and advances', kit.calls.reject[0]?.id === 500 && kit.calls.reject[0]?.reason?.code === 5000 && ctl.getSnapshot().head?.key === 'r:1');

  // Approve r1 exactly as the provider does: claim, sign, respond, complete.
  const item = ctl.begin('r:1');
  const sig = signDigest(account, item.parsed.digest);
  await respondApproved(kit, item.event.topic, item.event.id, sig);
  ctl.complete('r:1');
  check('approved signature recovers the wallet address', ethers.verifyMessage('first', kit.calls.respond[0].response.result).toLowerCase() === ADDRESS.toLowerCase());
  check('after r1, head is r2', ctl.getSnapshot().head?.key === 'r:2');
  await ctl.decline('r:2');
  check('declining a request sends USER_REJECTED 5000', kit.calls.respond[1]?.response?.error?.code === 5000 && kit.calls.respond[1]?.response?.id === 2);
  check('queue empty', ctl.getSnapshot().queue.length === 0 && ctl.getSnapshot().head === null);

  detach();
  check('detach removes every listener', events.every((e) => (kit.handlers.get(e)?.size ?? 0) === 0));
}

{
  // Lock hold: requests arriving while locked wait, invisible and inert.
  const kit = fakeKit(session('T1', M));
  const ctx = { address: ADDRESS, activeChain: M };
  const ctl = new WcController(kit, () => ctx, { locked: true });
  ctl.attach();
  await kit.fire('session_request', signReq(10, 'while locked'));
  await kit.fire('session_proposal', { id: 600, params: proposalWith({}, eip([M])) });
  let snap = ctl.getSnapshot();
  check('locked: both items queued', snap.queue.length === 2);
  check('locked: no head (approval UI cannot render)', snap.head === null && snap.locked === true);
  check('locked: head cannot be claimed', ctl.canAct('r:10') === false && ctl.begin('r:10') === null);
  check('locked: decline is refused too', (await ctl.decline('r:10')) === false);
  await tick();
  check('locked: nothing answered, nothing declined on its own', kit.calls.respond.length === 0 && kit.calls.reject.length === 0);
  // Auto-answers that need no user decision still go out while locked.
  await kit.fire('session_request', req(11, 'eth_sign', [ADDRESS, '0xdead']));
  check('locked: unsupported method still declined at once with 5101', kit.calls.respond[0]?.response?.error?.code === 5101 && kit.calls.respond[0]?.response?.id === 11);
  check('locked: that decline is not queued', ctl.getSnapshot().queue.length === 2);
  ctl.setLocked(false);
  snap = ctl.getSnapshot();
  check('unlock: head is the first arrival (the locked-time request)', snap.head?.key === 'r:10' && snap.locked === false);
  check('unlock: head is claimable', ctl.canAct('r:10'));
  ctl.setLocked(true);
  check('re-lock mid-queue hides the head again', ctl.getSnapshot().head === null && ctl.begin('r:10') === null);
}

{
  // Automatic answers + notices.
  const kit = fakeKit({ ...session('T1', M), ...session('T2', M, 'Paused dApp') });
  const ctx = { address: ADDRESS, activeChain: M };
  const ctl = new WcController(kit, () => ctx);
  ctl.attach();
  await kit.fire('session_request', req(30, 'wallet_switchEthereumChain', [{ chainId: '0x1' }]));
  check('switch to active chain answered null without UI', kit.calls.respond[0]?.response?.result === null && kit.calls.respond[0]?.response?.id === 30 && ctl.getSnapshot().queue.length === 0);
  check('  … and adds no notice', ctl.getSnapshot().notices.length === 0);
  await kit.fire('session_request', req(31, 'wallet_switchEthereumChain', [{ chainId: '0xaa36a7' }]));
  check('switch to Sepolia in mainnet mode declined 5100', kit.calls.respond[1]?.response?.error?.code === 5100);
  check('  … with a plain-language notice naming the dApp', (ctl.getSnapshot().notices[0]?.text ?? '').includes('Uniswap') && ctl.getSnapshot().notices[0].text.includes('Turn on Sepolia test mode'));

  // Mode switch: the user flips to Sepolia; the mainnet session is paused.
  ctx.activeChain = S;
  await kit.fire('session_request', signReq(32, 'old mode', M, 'T2'));
  check('request from a mainnet session in Sepolia mode declined 5100', kit.calls.respond[2]?.response?.error?.code === 5100 && ctl.getSnapshot().queue.length === 0);
  check('  … notice carries the mode sentence', (ctl.getSnapshot().notices[0]?.text ?? '').includes('Switch modes in Settings → Developer to use this connection'));
  await kit.fire('session_request', req(33, 'wallet_switchEthereumChain', [{ chainId: '0xaa36a7' }], M, 'T2'));
  check('paused session asking to switch to the active chain → 5100 reconnect', kit.calls.respond[3]?.response?.error?.code === 5100 && kit.calls.respond[3].response.error.message.includes('reconnect'));

  // Stale-chain re-check at approval time.
  ctx.activeChain = M;
  await kit.fire('session_request', signReq(34, 'queued under mainnet'));
  const item = ctl.begin('r:34');
  check('same chain at approval → no stale error', ctl.staleChainError(item) === null);
  ctx.activeChain = S;
  const stale = ctl.staleChainError(item);
  check('mode switched while queued → stale 5100', stale?.code === 5100);
  ctl.release('r:34');
  await ctl.decline('r:34', stale);
  check('stale decline carries 5100 to the dApp', kit.calls.respond[4]?.response?.error?.code === 5100 && kit.calls.respond[4].response.id === 34);

  // No wallet account → -32603 decline.
  ctx.activeChain = M;
  ctx.address = null;
  await kit.fire('session_request', signReq(35, 'no account'));
  check('no wallet account → -32603 decline, not queued', kit.calls.respond[5]?.response?.error?.code === -32603 && ctl.getSnapshot().queue.length === 0);
  ctx.address = ADDRESS;

  // Wrong signer → -32602 decline.
  await kit.fire('session_request', req(36, 'personal_sign', ['0x68', '0x' + '11'.repeat(20)]));
  check('foreign signer → -32602 decline', kit.calls.respond[6]?.response?.error?.code === -32602);
  check('notices are capped', ctl.getSnapshot().notices.length <= 5);
}

{
  // session_delete, expiries: items leave the queue without any response.
  const kit = fakeKit({ ...session('T1', M), ...session('T2', M, 'Other') });
  const ctx = { address: ADDRESS, activeChain: M };
  const ctl = new WcController(kit, () => ctx);
  ctl.attach();
  await kit.fire('session_request', signReq(40, 'a', M, 'T1'));
  await kit.fire('session_request', signReq(41, 'b', M, 'T2'));
  await kit.fire('session_request', signReq(42, 'c', M, 'T1'));
  ctl.begin('r:40');
  delete kit.sessions.T1;
  await kit.fire('session_delete', { id: 1, topic: 'T1' });
  let snap = ctl.getSnapshot();
  check('session_delete drops that session\'s queued requests (incl. the busy one)', JSON.stringify(snap.queue.map((i) => i.key)) === JSON.stringify(['r:41']) && snap.busyKey === null);
  // Slice p32-7i: the busy one's action is still running, so its key is held until that action ends.
  const heldAfterDelete = snap.answerOutstanding === true && ctl.canApprove('r:41') === false;
  ctl.complete('r:40');
  check('  … the busy one\'s answer is still outstanding until its action ends (slice p32-7i)', heldAfterDelete && ctl.getSnapshot().answerOutstanding === false && ctl.canApprove('r:41') === true);
  check('session_delete refreshes the session list', snap.sessions.length === 1 && snap.sessions[0].topic === 'T2');
  check('session_delete notice names the dApp', (snap.notices[0]?.text ?? '').includes('Uniswap disconnected'));
  check('session_delete sends no responses (the SDK already failed them)', kit.calls.respond.length === 0);
  await kit.fire('session_request_expire', { id: 41 });
  snap = ctl.getSnapshot();
  check('session_request_expire drops the item without answering', snap.queue.length === 0 && kit.calls.respond.length === 0);
  check('  … and says so', (snap.notices[0]?.text ?? '').includes('expired'));
  await kit.fire('session_proposal', { id: 700, params: proposalWith({}, eip([M])) });
  await kit.fire('proposal_expire', { id: 700 });
  check('proposal_expire drops the proposal without a reject call', ctl.getSnapshot().queue.length === 0 && kit.calls.reject.length === 0);
  await kit.fire('session_request_expire', { id: 999 });
  check('expiry for an unknown id is a no-op', ctl.getSnapshot().queue.length === 0);

  // Phase 32, slice p32-7g (pass p32-7f, finding 1): an item that expires
  // while the user's answer to it is being carried out is not said to have
  // expired "before it was answered".
  await kit.fire('session_request', signReq(43, 'd', M, 'T2'));
  await kit.fire('session_request', signReq(44, 'e', M, 'T2'));
  ctl.begin('r:43');
  await kit.fire('session_request_expire', { id: 43 });
  snap = ctl.getSnapshot();
  check(
    'a request that expires while it is being acted on: the notice says the wallet was carrying out the answer and that an approved transaction may still be sent',
    snap.notices[0]?.text === 'A request from Other expired while the wallet was carrying out your answer to it. If you approved a transaction, it may still be sent: check Activity.' &&
      !snap.notices[0].text.includes('before it was answered'),
    snap.notices[0]?.text,
  );
  ctl.release('r:43');
  check('  … it leaves the queue without an answer; the busy mark leaves the item, and its answer stays outstanding until the action ends (slice p32-7i)',
    JSON.stringify(snap.queue.map((i) => i.key)) === JSON.stringify(['r:44']) && snap.busyKey === null && snap.answerOutstanding === true && kit.calls.respond.length === 0 &&
      ctl.getSnapshot().answerOutstanding === false);
  await kit.fire('session_request_expire', { id: 44 });
  snap = ctl.getSnapshot();
  check('a request that expires while nothing is being done with it: "expired before it was answered", as before', snap.notices[0]?.text === 'A request from Other expired before it was answered.', snap.notices[0]?.text);
  await kit.fire('session_proposal', { id: 702, params: proposalWith({}, eip([M])) });
  const proposalName = ctl.getSnapshot().queue[0].summary.name;
  ctl.begin('p:702');
  await kit.fire('proposal_expire', { id: 702 });
  snap = ctl.getSnapshot();
  check(
    'a connection request that expires while it is being acted on: the notice points at Connected apps and does not speak of a transaction',
    snap.notices[0]?.text === `A connection request from ${proposalName} expired while the wallet was carrying out your answer to it. Check Connected apps to see whether the connection was made.` && snap.queue.length === 0 && snap.busyKey === null,
    snap.notices[0]?.text,
  );
  ctl.complete('p:702');
  await kit.fire('session_proposal', { id: 703, params: proposalWith({}, eip([M])) });
  await kit.fire('proposal_expire', { id: 703 });
  check('a connection request that expires unanswered: as before', ctl.getSnapshot().notices[0]?.text === `A connection request from ${proposalName} expired before it was answered.`, ctl.getSnapshot().notices[0]?.text);

  // Phase 32, slice p32-7i (slice p32-7g's open question): an item that leaves the queue while the user's answer to it
  // is being carried out keeps approvals back until that action ends. Before the slice the busy mark was simply
  // cleared, and the next request could be approved beside an action that was still signing or sending.
  {
    const kit2 = fakeKit({ ...session('T1', M), ...session('T2', M, 'Other') });
    const ctl2 = new WcController(kit2, () => ({ address: ADDRESS, activeChain: M }));
    ctl2.attach();
    let emits = 0;
    ctl2.subscribe(() => { emits += 1; });
    await kit2.fire('session_request', signReq(60, 'a', M, 'T1'));
    await kit2.fire('session_request', signReq(61, 'b', M, 'T2'));
    await kit2.fire('session_request', signReq(62, 'c', M, 'T2'));
    await kit2.fire('session_request', signReq(63, 'd', M, 'T2'));
    check('p32-7i: with nothing outstanding the head can be approved, and only the head', ctl2.getSnapshot().answerOutstanding === false && ctl2.canApprove('r:60') === true && ctl2.canApprove('r:61') === false && ctl2.beginApproval('r:61') === null);
    const first = ctl2.beginApproval('r:60');
    check('p32-7i: an approval claims the head as begin does', first?.key === 'r:60' && ctl2.getSnapshot().busyKey === 'r:60' && ctl2.getSnapshot().answerOutstanding === false && ctl2.beginApproval('r:60') === null);
    await kit2.fire('session_request_expire', { id: 60 });
    let s2 = ctl2.getSnapshot();
    check('p32-7i: the request expires while it is being acted on: it leaves the queue, the busy mark leaves it, and its answer is outstanding',
      JSON.stringify(s2.queue.map((i) => i.key)) === JSON.stringify(['r:61', 'r:62', 'r:63']) && s2.head?.key === 'r:61' && s2.busyKey === null && s2.answerOutstanding === true);
    check('p32-7i: THE NEXT REQUEST CANNOT BE APPROVED while that answer is outstanding (canApprove false, beginApproval null, nothing claimed)',
      ctl2.canApprove('r:61') === false && ctl2.beginApproval('r:61') === null && ctl2.getSnapshot().busyKey === null);
    check('p32-7i: a decline is not held back (canAct is as before)', ctl2.canAct('r:61') === true);
    const declined = await ctl2.decline('r:61');
    s2 = ctl2.getSnapshot();
    check('p32-7i: Reject works while an answer is outstanding: the dApp is answered USER_REJECTED and the queue advances',
      declined === true && kit2.calls.respond.length === 1 && kit2.calls.respond[0]?.response?.id === 61 && kit2.calls.respond[0]?.response?.error?.code === 5000 &&
        s2.head?.key === 'r:62' && s2.busyKey === null);
    check('p32-7i: … and the decline does not end the outstanding answer', s2.answerOutstanding === true && ctl2.beginApproval('r:62') === null);
    ctl2.release('r:999');
    ctl2.complete('r:998');
    check('p32-7i: ending some other key does not end it either', ctl2.getSnapshot().answerOutstanding === true && ctl2.canApprove('r:62') === false);
    const before = emits;
    ctl2.complete('r:60');
    s2 = ctl2.getSnapshot();
    check('p32-7i: when the action ends with complete, the answer is no longer outstanding, listeners are told, and the head can be approved',
      s2.answerOutstanding === false && emits === before + 1 && ctl2.canApprove('r:62') === true && JSON.stringify(s2.queue.map((i) => i.key)) === JSON.stringify(['r:62', 'r:63']));
    // The action can also end with release (a failed send): the item is gone, so nothing returns to the queue.
    check('p32-7i: a second approval is claimed', ctl2.beginApproval('r:62')?.key === 'r:62');
    await kit2.fire('session_request_expire', { id: 62 });
    const before2 = emits;
    check('p32-7i: outstanding again after its expiry', ctl2.getSnapshot().answerOutstanding === true && ctl2.beginApproval('r:63') === null);
    ctl2.release('r:62');
    s2 = ctl2.getSnapshot();
    check('p32-7i: when the action ends with release, the same: not outstanding, listeners told, nothing back in the queue',
      s2.answerOutstanding === false && emits === before2 + 1 && JSON.stringify(s2.queue.map((i) => i.key)) === JSON.stringify(['r:63']) && ctl2.canApprove('r:63') === true);
    const before3 = emits;
    ctl2.release('r:62');
    check('p32-7i: a release for a key that is neither busy nor outstanding still does nothing', emits === before3);
    // A locked wallet: nothing can be approved, as before; the outstanding flag is independent of the lock.
    ctl2.beginApproval('r:63');
    await kit2.fire('session_request_expire', { id: 63 });
    ctl2.setLocked(true);
    check('p32-7i: the flag is kept across a lock', ctl2.getSnapshot().answerOutstanding === true && ctl2.getSnapshot().head === null);
    ctl2.setLocked(false);
    ctl2.complete('r:63');
    check('p32-7i: and ends when the action ends', ctl2.getSnapshot().answerOutstanding === false);
  }
  // The dApp ends the connection while one of its requests is being acted on.
  {
    const kit3 = fakeKit({ ...session('T1', M), ...session('T2', M, 'Other') });
    const ctl3 = new WcController(kit3, () => ({ address: ADDRESS, activeChain: M }));
    ctl3.attach();
    await kit3.fire('session_request', signReq(70, 'a', M, 'T1'));
    await kit3.fire('session_request', signReq(71, 'b', M, 'T1'));
    await kit3.fire('session_request', signReq(72, 'c', M, 'T2'));
    ctl3.beginApproval('r:70');
    delete kit3.sessions.T1;
    await kit3.fire('session_delete', { id: 1, topic: 'T1' });
    let s3 = ctl3.getSnapshot();
    check('p32-7i: a connection ended while one of its requests is being acted on: the notice does not say "cancelled" and says an approved transaction may still be sent',
      s3.notices[0]?.text === 'Uniswap disconnected; its 2 pending request(s) were removed. The wallet was carrying out your answer to one of them. If you approved a transaction, it may still be sent: check Activity.' &&
        !s3.notices[0].text.includes('cancelled'),
      s3.notices[0]?.text);
    const held3 = s3.answerOutstanding === true && s3.busyKey === null && s3.head?.key === 'r:72' && ctl3.beginApproval('r:72') === null;
    ctl3.complete('r:70');
    check('p32-7i: … its answer is outstanding, and the other dApp\'s request cannot be approved until the action ends',
      held3 && ctl3.getSnapshot().answerOutstanding === false && ctl3.beginApproval('r:72')?.key === 'r:72');
    ctl3.release('r:72');
    delete kit3.sessions.T2;
    await kit3.fire('session_delete', { id: 2, topic: 'T2' });
    s3 = ctl3.getSnapshot();
    check('p32-7i: a connection ended with requests nobody was acting on: "cancelled", as before, and nothing outstanding',
      s3.notices[0]?.text === 'Other disconnected; its 1 pending request(s) were cancelled.' && s3.answerOutstanding === false, s3.notices[0]?.text);
    check('p32-7i: the three sentences of the notice', sessionEndedNotice('X', 0, false) === 'X disconnected.' && sessionEndedNotice('X', 0, true) === 'X disconnected.' &&
      sessionEndedNotice('X', 3, false) === 'X disconnected; its 3 pending request(s) were cancelled.' && sessionEndedNotice('X', 1, true).startsWith('X disconnected; its 1 pending request(s) were removed. '));
  }
  // The in-app browser withdraws a request that is being acted on (onRequestsWithdrawn; its ids are negative).
  {
    const kit4 = fakeKit({ ...session('T1', M) });
    const ctl4 = new WcController(kit4, () => ({ address: ADDRESS, activeChain: M }));
    ctl4.attach();
    await kit4.fire('session_request', signReq(-7, 'a', M, 'T1'));
    await kit4.fire('session_request', signReq(80, 'b', M, 'T1'));
    const claimed4 = ctl4.beginApproval('r:-7');
    ctl4.onRequestsWithdrawn({ ids: [-7], notice: 'The page was left.' });
    let s4 = ctl4.getSnapshot();
    const held4 = claimed4?.key === 'r:-7' && JSON.stringify(s4.queue.map((i) => i.key)) === JSON.stringify(['r:80']) && s4.busyKey === null && s4.answerOutstanding === true &&
      ctl4.beginApproval('r:80') === null;
    check('p32-7i: a withdrawn request that was being acted on: the notice does not say "Nothing was signed" and says an approved transaction may still be sent',
      s4.notices[0]?.text === 'The page was left. The wallet was carrying out your answer to one of them. If you approved a transaction, it may still be sent: check Activity.' &&
        !s4.notices[0].text.includes('Nothing was signed'), s4.notices[0]?.text);
    // The same id delivered again while the first delivery's answer is still being carried out is not queued: a
    // decline of the copy would end the hold of the original.
    await kit4.fire('session_request', signReq(-7, 'a', M, 'T1'));
    check('p32-7i: a request delivered again while its answer is outstanding is not queued again',
      JSON.stringify(ctl4.getSnapshot().queue.map((i) => i.key)) === JSON.stringify(['r:80']) && ctl4.getSnapshot().answerOutstanding === true);
    ctl4.complete('r:-7');
    check('p32-7i: a withdrawn request that is being acted on: gone from the queue, its answer outstanding, the next request not approvable until the action ends',
      held4 && ctl4.beginApproval('r:80')?.key === 'r:80');
    ctl4.release('r:80');
    await kit4.fire('session_request', signReq(-8, 'c', M, 'T1'));
    ctl4.onRequestsWithdrawn({ ids: [-8], notice: 'The page was left.' });
    s4 = ctl4.getSnapshot();
    check('p32-7i: a withdrawn request nobody was acting on: "Nothing was signed for them.", and nothing outstanding',
      s4.notices[0]?.text === 'The page was left. Nothing was signed for them.' && s4.answerOutstanding === false && JSON.stringify(s4.queue.map((i) => i.key)) === JSON.stringify(['r:80']), s4.notices[0]?.text);
    check('p32-7i: the two endings of the withdrawal notice', withdrawnNotice('B.', false) === 'B. Nothing was signed for them.' && withdrawnNotice('B.', true).startsWith('B. The wallet was carrying out your answer to one of them. '));
    const bridgeText = readFileSync(new URL('../src/wallet/browser-bridge.ts', import.meta.url), 'utf8');
    check('p32-7i: the bridge no longer claims that nothing was signed (only the controller knows); its sentence ends at "without an answer."',
      !bridgeText.includes('Nothing was signed') && bridgeText.includes('waiting request(s) were withdrawn without an answer.`,'));
  }
  // The provider claims every approval with beginApproval and asks canApprove first; only the controller's own decline
  // claims with begin. The sheet is told while an answer is outstanding.
  {
    const providerText = readFileSync(new URL('../src/wallet/WalletConnectContext.tsx', import.meta.url), 'utf8');
    const controllerText = readFileSync(new URL('../src/wallet/wc-controller.ts', import.meta.url), 'utf8');
    check('p32-7i: the provider never claims with begin or asks canAct; it asks canApprove once and claims with beginApproval at both approval points',
      !providerText.includes('controller.begin(') && !providerText.includes('controller.canAct(') &&
        providerText.split('controller.canApprove(item.key)').length === 2 && providerText.split('controller.beginApproval(item.key)').length === 3);
    check('p32-7i: the provider tells the sheet while an answer is outstanding', providerText.includes('earlierAnswerRunning: snapshot.answerOutstanding,'));
    check('p32-7i: the re-checks after the claim cannot leave it held: if one throws, the claim is released before anything else',
      /let stale: \{ code: number; message: string \} \| null;\s*try \{\s*(?:\/\/[^\n]*\s*)*stale = controller\.approvalRecheck\(item\);\s*\} catch \(e\) \{[^}]*?controller\.release\(item\.key\);/.test(providerText));
    check('p32-7i: in the controller only decline claims with begin, and nothing clears the busy mark of an item that leaves the queue without detaching it',
      controllerText.split('this.begin(key)').length === 3 && controllerText.includes('const item = this.begin(key);') && controllerText.includes('return this.begin(key);') &&
        controllerText.split('this.detachBusy()').length === 5 && !/this\.busyKey\)\) this\.busyKey = null/.test(controllerText) && !controllerText.includes('if (actedOn) this.busyKey = null;'));
  }

  // Unservable proposal declined from the sheet carries its specific code.
  ctx.activeChain = S;
  await kit.fire('session_proposal', { id: 701, params: proposalWith({}, eip([M])) });
  check('proposal summary flags nothing required (all optional) yet decision refuses', ctl.getSnapshot().head?.summary.unsupportedRequired.length === 0);
  await ctl.decline('p:701');
  check('declining an unservable proposal sends 5100 with the mode sentence', kit.calls.reject[0]?.reason?.code === 5100 && kit.calls.reject[0].reason.message.includes('Sepolia test mode'));
}

{
  // ADR D6, slice p31-2: through the controller, a call with data to the
  // session's own account is declined automatically and never queued.
  const kit = fakeKit(session('T1', M));
  const ctl = new WcController(kit, () => ({ address: ADDRESS, activeChain: M }));
  ctl.attach();
  await kit.fire('session_request', req(70, 'eth_sendTransaction', [{ from: ADDRESS, to: ADDRESS, data: '0xa9059cbb' + '00'.repeat(64) }]));
  const answer = kit.calls.respond[0]?.response;
  check('p31-2: controller: EOA self-call declined 5000 with the own-account sentence, not queued, user told',
    answer?.error?.code === 5000 && answer.error.message === OWN_ACCOUNT_WC_REFUSAL && ctl.getSnapshot().queue.length === 0 &&
      ctl.getSnapshot().notices.length === 1);
  await kit.fire('session_request', req(71, 'eth_sendTransaction', [{ from: ADDRESS, to: ADDRESS, value: '0x1' }]));
  check('p31-2: controller: a transfer to oneself with no data is queued for the sheet', ctl.getSnapshot().queue[0]?.parsed?.kind === 'transaction');
}

console.log('check-wc: calls to the smart accounts the regular account\'s key controls (ADR D6), through the controller');
{
  // On a connection made with the regular account, a call with call data to
  // one of the smart accounts that account's key controls is declined at once
  // (5000, its own sentence) and never reaches the approval sheet. The
  // controller asks the provider for the list (context.ownedSmartAccounts),
  // adds the smart-account bindings of the same owner and chain, and hands
  // the parser null when the list is not known.
  const KERNEL_0 = predictKernelAddress(ADDRESS, { index: 0n }); // the pinned Kernel at account 0's salt
  const SIMPLE_BOUND = '0x51a1e00000000000000000000000000000005150'; // a SimpleAccount known only from a binding
  const OTHER_OWNER = '0x0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e';
  const BOUND_OTHER_OWNER = '0xb0b0000000000000000000000000000000000b0b'; // a binding of another owner
  const BOUND_OTHER_CHAIN = '0xc4c4000000000000000000000000000000000c4c'; // a binding of this owner on Sepolia
  const UNRELATED = '0x7777000000000000000000000000000000007777';
  const SMART_SESSION_ACCOUNT = '0x5e55000000000000000000000000000000005e55';
  const CALL_DATA = '0xc0ffee01' + '00'.repeat(32);
  const simpleBinding = (chain, address, owner) => ({ chain, address, owner, accountIndex: 0, accountType: 'simple', factory: '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985' });
  // 36-47: a network stored with a SimpleAccount factory, and the provider's list function run over it with a
  // stand-in reader of the factory's answer (no node, no request).
  const SIMPLE_FACTORY = '0x9406Cc6185a346906296840746125a0E44976454';
  const SIMPLE_READ = '0x51A1E00000000000000000000000000000004747'; // the stand-in factory's answer
  const OTHER_ACCOUNT = '0x0A0A0a0a0a0a0a0A0a0a0A0a0A0A0A0a0a0a0a0a'; // another of the wallet's accounts
  const simpleConfig = { accountType: 'simple', factory: SIMPLE_FACTORY, factoryImplementation: null, kernelValidator: null };
  const simpleList = (read, timeoutMs) => (args) =>
    ownedSmartAccountsOfOwner(args.owner, args.chain, (a) => (a.toLowerCase() === ADDRESS.toLowerCase() ? { index: 0 } : null), async () => simpleConfig, read, timeoutMs);

  /** Runs the given eth_sendTransaction requests through a fresh controller; returns how each was answered. */
  async function ownedRound(Controller, ctxExtra, txs, { bindings = [], sessions = session('T1', M), from = ADDRESS, topic = 'T1' } = {}) {
    const kit = fakeKit(sessions);
    const ctl = new Controller(kit, () => ({ address: ADDRESS, activeChain: M, ...ctxExtra }));
    ctl.attach();
    for (const b of bindings) await ctl.rememberSmartBinding(b);
    const answers = [];
    let id = 7300;
    for (const tx of txs) {
      id += 1;
      await kit.fire('session_request', req(id, 'eth_sendTransaction', [{ from, ...tx }], M, topic));
      const answer = kit.calls.respond.find((r) => r.response?.id === id)?.response;
      if (answer?.error) answers.push(answer.error.message === OWNED_SMART_ACCOUNT_WC_REFUSAL && answer.error.code === 5000 ? 'owned' : answer.error.message === OWNED_SMART_ACCOUNTS_UNKNOWN_WC_REFUSAL && answer.error.code === 5000 ? 'unknown' : `refused ${answer.error.code}: ${answer.error.message}`);
      else answers.push(ctl.getSnapshot().queue.some((i) => i.key === `r:${id}`) ? 'queued' : 'nothing');
    }
    return { answers, ctl, kit };
  }
  const listing = (list, asked = []) => async (args) => {
    asked.push(args);
    return list;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // The rows, each a function of the controller class so that the mutants below run through them.
  const C = {
    listed: async (Ctl) => {
      const asked = [];
      const { answers, ctl } = await ownedRound(Ctl, { ownedSmartAccounts: listing([KERNEL_0.toLowerCase()], asked) }, [
        { to: KERNEL_0, data: CALL_DATA },
        { to: KERNEL_0.toLowerCase(), data: CALL_DATA },
        { to: KERNEL_0, value: '0x1' },
        { to: UNRELATED, data: CALL_DATA },
      ]);
      return { ok: same(answers, ['owned', 'owned', 'queued', 'queued']) && ctl.getSnapshot().queue.length === 2 && ctl.getSnapshot().notices.length === 2, answers, asked };
    },
    asked: async (Ctl) => {
      const asked = [];
      await ownedRound(Ctl, { ownedSmartAccounts: listing([], asked) }, [{ to: UNRELATED, data: CALL_DATA }, { to: UNRELATED, value: '0x1' }]);
      return { ok: same(asked, [{ owner: ADDRESS, chain: M }, { owner: ADDRESS, chain: M }]), asked };
    },
    bindings: async (Ctl) => {
      const { answers } = await ownedRound(Ctl, { ownedSmartAccounts: listing([]) }, [
        { to: SIMPLE_BOUND, data: CALL_DATA },
        { to: BOUND_OTHER_OWNER, data: CALL_DATA },
        { to: BOUND_OTHER_CHAIN, data: CALL_DATA },
      ], { bindings: [simpleBinding(M, SIMPLE_BOUND, ADDRESS), simpleBinding(M, BOUND_OTHER_OWNER, OTHER_OWNER), simpleBinding(S, BOUND_OTHER_CHAIN, ADDRESS)] });
      return { ok: same(answers, ['owned', 'queued', 'queued']), answers };
    },
    unknown: async (Ctl) => {
      const shapes = {
        'no provider': {},
        'a rejecting provider': { ownedSmartAccounts: async () => { throw new Error('the AA settings could not be read'); } },
        'an answer that is not an array': { ownedSmartAccounts: async () => ({ 0: KERNEL_0 }) },
        'an array with a non-address entry': { ownedSmartAccounts: async () => [KERNEL_0, 7] },
      };
      const seen = {};
      for (const [name, extra] of Object.entries(shapes)) {
        const { answers } = await ownedRound(Ctl, extra, [{ to: UNRELATED, data: CALL_DATA }, { to: KERNEL_0, value: '0x1' }, { to: SIMPLE_BOUND, data: CALL_DATA }], { bindings: [simpleBinding(M, SIMPLE_BOUND, ADDRESS)] });
        seen[name] = answers;
      }
      return { ok: Object.values(seen).every((a) => same(a, ['unknown', 'queued', 'unknown'])), seen };
    },
    simple: async (Ctl) => {
      // 36-47: the provider's list function itself, on a network stored with a SimpleAccount factory; the
      // stand-in reader answers SIMPLE_READ as the factory's getAddress.
      const questions = [];
      const { answers, ctl } = await ownedRound(Ctl, { ownedSmartAccounts: simpleList(async (q) => (questions.push(q), SIMPLE_READ)) }, [
        { to: SIMPLE_READ, data: CALL_DATA },
        { to: SIMPLE_READ.toLowerCase(), data: CALL_DATA },
        { to: SIMPLE_READ, value: '0x1' },
        { to: UNRELATED, data: CALL_DATA },
      ]);
      const plain = (x) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
      const ok = same(answers, ['owned', 'owned', 'queued', 'queued']) && ctl.getSnapshot().queue.length === 2 &&
        questions.length === 4 && questions.every((q) => plain(q) === plain({ chain: M, factory: SIMPLE_FACTORY, owner: ADDRESS, salt: 0n }));
      return { ok, answers, questions: plain(questions) };
    },
    simpleUnknown: async (Ctl) => {
      const seen = {};
      const shapes = {
        'a read that fails': async () => { throw new Error('the node did not answer'); },
        'an answer that is not an address': async () => '0x51a1',
        'a read that does not end within the bound': () => new Promise(() => {}),
      };
      for (const [name, read] of Object.entries(shapes)) {
        const { answers } = await ownedRound(Ctl, { ownedSmartAccounts: simpleList(read, 20) }, [
          { to: SIMPLE_READ, data: CALL_DATA },
          { to: SIMPLE_READ, value: '0x1' },
          { to: UNRELATED, data: CALL_DATA },
        ]);
        seen[name] = answers;
      }
      return { ok: Object.values(seen).every((a) => same(a, ['unknown', 'queued', 'unknown'])), seen };
    },
    simpleLeft: async (Ctl) => {
      // The connection ends while the SimpleAccount is being read: the request is neither answered nor queued
      // and nothing is left behind; control: the same request, nothing ending, is refused.
      const run = async (end) => {
        let release;
        const kit = fakeKit(session('T1', M));
        const ctl = new Ctl(kit, () => ({ address: ADDRESS, activeChain: M, ownedSmartAccounts: simpleList(() => new Promise((r) => (release = r))) }));
        ctl.attach();
        const firing = kit.fire('session_request', req(7381, 'eth_sendTransaction', [{ from: ADDRESS, to: SIMPLE_READ, data: CALL_DATA }]));
        for (let i = 0; i < 5 && !release; i += 1) await tick();
        const reading = typeof release === 'function' && ctl.arriving.has('r:7381');
        if (end) {
          delete kit.sessions.T1;
          await kit.fire('session_delete', { id: 1, topic: 'T1' });
        }
        if (release) release(SIMPLE_READ);
        await firing;
        await tick();
        return { reading, answered: kit.calls.respond.filter((r) => r.response?.id === 7381).map((r) => r.response.error?.message === OWNED_SMART_ACCOUNT_WC_REFUSAL ? 'owned' : 'other'), queued: ctl.getSnapshot().queue.length, arriving: ctl.arriving.size };
      };
      const control = await run(false);
      const left = await run(true);
      const ok = control.reading && same(control.answered, ['owned']) && left.reading && left.answered.length === 0 && left.queued === 0 && left.arriving === 0;
      return { ok, control, left };
    },
    otherAccount: async (Ctl) => {
      // A connection bound to another of the wallet's accounts while ADDRESS is the active one: declined for the
      // account (4100), and the list is never asked for, neither the active account's nor the bound one's. A
      // connection that lists both accounts: the list is asked for the active account, the one the request is from.
      const asked = [];
      const sessions = {
        T1: { topic: 'T1', peer: { metadata: { name: 'Uniswap', url: 'https://app.example' } }, namespaces: { eip155: { accounts: [`${M}:${OTHER_ACCOUNT}`], methods: [...SIGN3] } } },
        T2: { topic: 'T2', peer: { metadata: { name: 'Both', url: 'https://app.example' } }, namespaces: { eip155: { accounts: [`${M}:${OTHER_ACCOUNT}`, `${M}:${ADDRESS}`], methods: [...SIGN3] } } },
      };
      const mismatch = await ownedRound(Ctl, { ownedSmartAccounts: listing([KERNEL_0], asked) }, [{ to: KERNEL_0, data: CALL_DATA }], { sessions, from: OTHER_ACCOUNT, topic: 'T1' });
      const askedOnMismatch = asked.length;
      const answer = mismatch.kit.calls.respond[0]?.response?.error;
      const both = await ownedRound(Ctl, { ownedSmartAccounts: listing([KERNEL_0], asked) }, [{ to: KERNEL_0, data: CALL_DATA }], { sessions, from: ADDRESS, topic: 'T2' });
      const ok = askedOnMismatch === 0 && answer?.code === WC_ERRORS.unsupportedAccounts.code && same(mismatch.answers, [`refused ${answer?.code}: ${answer?.message}`]) &&
        same(both.answers, ['owned']) && same(asked, [{ owner: ADDRESS, chain: M }]);
      return { ok, askedOnMismatch, answer, both: both.answers, asked };
    },
    notAsked: async (Ctl) => {
      const asked = [];
      const sessions = {
        ...session('T1', M),
        T9: { topic: 'T9', peer: { metadata: { name: 'Smart dApp', url: 'https://app.example' } }, namespaces: { eip155: { accounts: [`${M}:${SMART_SESSION_ACCOUNT}`], methods: [...SIGN3] } } },
      };
      const kernelBinding = { chain: M, address: SMART_SESSION_ACCOUNT, owner: ADDRESS, accountIndex: 0, accountType: 'kernel-v3.3', factory: KERNEL_V3_3.factory };
      const { answers, kit } = await ownedRound(Ctl, { ownedSmartAccounts: listing([KERNEL_0], asked) }, [{ to: UNRELATED, data: CALL_DATA }], { sessions, bindings: [kernelBinding], from: SMART_SESSION_ACCOUNT, topic: 'T9' });
      await kit.fire('session_request', signReq(7399, 'not a transaction'));
      return { ok: asked.length === 0 && same(answers, ['queued']), asked, answers };
    },
  };
  const NAMES = {
    listed: 'controller: on a regular-account connection a call with data to a listed smart account (the list and the target in different cases) is declined 5000 with the owned-smart-account sentence, never queued, the user told; a plain transfer to it and a call to an unrelated contract reach the sheet',
    asked: 'controller: the provider is asked for the list of the connection\'s own account on the active chain, once per eth_sendTransaction',
    bindings: 'controller: a smart-account binding of the same owner and chain counts as owned (a SimpleAccount); a binding of another owner or another chain does not',
    unknown: 'controller: with the list not known (no provider, a rejecting one, an answer that is not a list of strings) every call with data is declined 5000 with the not-known sentence, the bindings do not stand in, and a plain transfer still reaches the sheet',
    notAsked: 'controller: the list is not asked for on a smart-account connection, nor for a request that is not eth_sendTransaction',
    simple: 'controller (36-47): on a network stored with a SimpleAccount factory, a call with data to the account\'s SimpleAccount (the factory\'s answer, in either case) is declined 5000 with the owned-smart-account sentence; a plain transfer to it and a call to an unrelated contract reach the sheet; the factory is asked about the owner at salt 0 on the request\'s network',
    simpleUnknown: 'controller (36-47): when the SimpleAccount\'s address is not read (the read fails, answers no address, or does not end within the bound) every call with data is declined with the not-known sentence and a plain transfer still reaches the sheet',
    simpleLeft: 'controller (36-47): a connection that ends while the SimpleAccount is being read → the request is not answered, not queued, nothing left behind; control: refused when nothing ends',
    otherAccount: 'controller: a connection bound to another account than the active one is declined 4100 without asking for any list; on a connection listing both, the list is asked for the account the request is from',
  };
  for (const [rule, run] of Object.entries(C)) {
    const result = await run(WcController);
    check(`D6 owned: ${NAMES[rule]}`, result.ok, JSON.stringify(result));
  }

  // Mutants of the controller (and of the parser, loaded by a mutant controller), each caught by a named row above.
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const mutants = mutantLoader({ root: SRC, tag: 'wc-owned' });
  const controllerWith = async (ctlPairs, wcPairs = null) => {
    const pairs = [...ctlPairs];
    if (wcPairs) {
      await mutants.mutate('wallet/walletconnect.ts', wcPairs);
      const file = join(mutants.dir, `m${mutants.count}-walletconnect.ts`);
      pairs.push(["} from './walletconnect.ts';", `} from '${pathToFileURL(file).href}';`]);
    }
    return (await mutants.mutate('wallet/wc-controller.ts', pairs)).WcController;
  };
  const OWNED_BLOCK =
    '      if (callsOwnedSmartAccount(validated.normalized, data, owned)) {\n' +
    '        throw new WcRequestRejection(WC_ERRORS.userRejected.code, OWNED_SMART_ACCOUNT_WC_REFUSAL);\n' +
    '      }\n';
  const MUTANTS = [
    ['the refusal moved after the sheet (the parser\'s rule taken out, so the call is queued for the sheet)', 'listed', [], [[OWNED_BLOCK, '']]],
    ['the comparison made case-sensitive', 'listed', [], [['return owned.some((a) => a.toLowerCase() === lower);', 'return owned.some((a) => a === to);']]],
    ['the empty-data exception widened to any data', 'listed', [], [['  if (data.length === 0) return false;\n  const lower', '  if (data.length >= 0) return false;\n  const lower']]],
    ['the list handed over empty', 'listed', [[': { ownedSmartAccounts },', ': { ownedSmartAccounts: [] },']]],
    ['the owner and the chain swapped in the provider\'s question', 'asked', [['this.ownedSmartAccountsOf(context, boundAddress, activeChain)', 'this.ownedSmartAccountsOf(context, activeChain, boundAddress)']]],
    ['one kind of own smart account left out: the bindings not added', 'bindings', [['out.push(binding.address);', 'void binding;']]],
    ['a binding of any chain counted', 'bindings', [['if (binding.chain === chain && binding.owner', 'if (binding.owner']]],
    ['a binding of any owner counted', 'bindings', [[' && binding.owner.toLowerCase() === lowerOwner) out.push', ') out.push']]],
    ['no provider read as an empty list', 'unknown', [['if (!context.ownedSmartAccounts) return null;', 'if (!context.ownedSmartAccounts) return [];']]],
    ['a rejected lookup read as an empty list', 'unknown', [['      listed = await context.ownedSmartAccounts({ owner, chain });\n    } catch {\n      return null;', '      listed = await context.ownedSmartAccounts({ owner, chain });\n    } catch {\n      return [];']]],
    ['an answer that is not a list of strings read as an empty list', 'unknown', [[".every((a) => typeof a === 'string')) return null;", ".every((a) => typeof a === 'string')) return [];"]]],
    ['the bindings standing in for an unknown list', 'unknown', [['if (!context.ownedSmartAccounts) return null;', 'if (!context.ownedSmartAccounts) return [...this.smartBindings.values()].map((b) => b.address);']]],
    ['the list asked for on smart-account connections too', 'notAsked', [["if (!smart && method === 'eth_sendTransaction') {", "if (method === 'eth_sendTransaction') {"]]],
    ['the list asked for before the account check, for the active account', 'otherAccount', [['    const bound = this.sessionAddresses(event.topic);\n', "    if (method === 'eth_sendTransaction') await this.ownedSmartAccountsOf(context, address, activeChain);\n    const bound = this.sessionAddresses(event.topic);\n"]]],
    ['the check after the list\'s wait left out (36-47: a connection that ends during the SimpleAccount read)', 'simpleLeft', [['      ownedSmartAccounts = await this.ownedSmartAccountsOf(context, boundAddress, activeChain);\n      if (!this.stillArriving(key)) return;', '      ownedSmartAccounts = await this.ownedSmartAccountsOf(context, boundAddress, activeChain);\n      if (false) return;']]],
  ];
  for (const [what, rule, ctlPairs, wcPairs] of MUTANTS) {
    let Ctl;
    try {
      Ctl = await controllerWith(ctlPairs, wcPairs ?? null);
    } catch (e) {
      check(`D6 owned: MUTANT (${what}) could be built`, false, e instanceof Error ? e.message : String(e));
      continue;
    }
    let caught;
    try {
      caught = !(await C[rule](Ctl)).ok;
    } catch (e) {
      caught = false;
      check(`D6 owned: MUTANT (${what}): the row "${NAMES[rule]}" ran`, false, e instanceof Error ? e.message : String(e));
    }
    check(`D6 owned: MUTANT (${what}) is caught by "${NAMES[rule]}"`, caught);
  }

  // The provider's list: its callback only calls activity-sentences.ts ownedSmartAccountsOfOwner (run by
  // check-wc-5792.mjs), with exactly the owner and the chain the controller asks about, the wallet's lookup
  // of an account by address, the configuration reader that rejects an unreadable store and the reader of
  // a SimpleAccount's address through the network's node (36-47); and it hands the callback to the controller.
  const PROVIDER = 'src/wallet/WalletConnectContext.tsx';
  const PROVIDER_ROW = 'the provider\'s callback calls ownedSmartAccountsOfOwner(args.owner, args.chain, accountForEvmAddress, getAaConfigOrThrow, readSimpleAccountAddress) and nothing else, imports it from activity-sentences, and hands the callback to the controller';
  const providerOk = (q) => {
    const fn = q.findFunction(PROVIDER, 'ownedSmartAccounts');
    const names = q.calls(fn).map((c) => c.name);
    const text = fn.node.getText().replace(/\s+/g, ' ');
    const live = q.findFunction(PROVIDER, 'WalletConnectProvider').node.getText();
    return JSON.stringify(names) === JSON.stringify(['ownedSmartAccountsOfOwner']) &&
      /=> ownedSmartAccountsOfOwner\(args\.owner, args\.chain, accountForEvmAddress, getAaConfigOrThrow, readSimpleAccountAddress\)$/.test(text) &&
      /const liveContext = \{[^}]*\bownedSmartAccounts,/.test(live);
  };
  check(`D6 owned: ${PROVIDER_ROW}`, providerOk(appSource));
  const providerText = readFileSync(join(SRC, '..', PROVIDER), 'utf8');
  check('D6 owned: …the provider imports ownedSmartAccountsOfOwner and readSimpleAccountAddress from activity-sentences and getAaConfigOrThrow from aa',
    providerText.includes("import { ownedSmartAccountsOfOwner, readSimpleAccountAddress } from './activity-sentences';") && /import \{[^}]*\bgetAaConfigOrThrow,[^}]*\} from '\.\/aa';/.test(providerText));
  const CALL = 'ownedSmartAccountsOfOwner(args.owner, args.chain, accountForEvmAddress, getAaConfigOrThrow, readSimpleAccountAddress)';
  const providerMutants = [
    ['the owner replaced by the active address', [[CALL, 'ownedSmartAccountsOfOwner(ethAddress ?? args.owner, args.chain, accountForEvmAddress, getAaConfigOrThrow, readSimpleAccountAddress)']]],
    ['the chain replaced by the active chain', [[CALL, 'ownedSmartAccountsOfOwner(args.owner, evmChain.caip2, accountForEvmAddress, getAaConfigOrThrow, readSimpleAccountAddress)']]],
    ['the active account looked up instead of the owner\'s', [[CALL, 'ownedSmartAccountsOfOwner(args.owner, args.chain, () => activeAccount, getAaConfigOrThrow, readSimpleAccountAddress)']]],
    ['the configuration read with getAaConfig (an unreadable store read as unconfigured)', [[CALL, 'ownedSmartAccountsOfOwner(args.owner, args.chain, accountForEvmAddress, getAaConfig, readSimpleAccountAddress)']]],
    ['the SimpleAccount reader not handed over (36-47)', [[CALL, 'ownedSmartAccountsOfOwner(args.owner, args.chain, accountForEvmAddress, getAaConfigOrThrow)']]],
    ['a reader that answers the owner instead of reading (36-47)', [[CALL, 'ownedSmartAccountsOfOwner(args.owner, args.chain, accountForEvmAddress, getAaConfigOrThrow, async () => args.owner)']]],
    ['the callback not calling the function (an empty list)', [[CALL, 'Promise.resolve([] as string[])']]],
    ['the list not handed to the controller', [['    ownedSmartAccounts,\n', '']]],
  ];
  for (const [what, pairs] of providerMutants) {
    let text = providerText;
    let anchored = true;
    for (const [from, to] of pairs) {
      if (!text.includes(from)) anchored = false;
      text = text.replace(from, to);
    }
    if (!anchored) {
      check(`D6 owned: MUTANT (${what}) could be built`, false, 'anchor not found');
      continue;
    }
    let caught;
    try {
      caught = !providerOk(createSourceQuery({ overlay: { [PROVIDER]: text } }));
    } catch (e) {
      caught = false;
      check(`D6 owned: MUTANT (${what}): the provider row ran`, false, e instanceof Error ? e.message : String(e));
    }
    check(`D6 owned: MUTANT (${what}) is caught by "${PROVIDER_ROW}"`, caught);
  }
}

console.log('check-wc: the SimpleAccount reader with its defaults: the active endpoint of the network, offline (36-47)');
{
  // readSimpleAccountAddress as the provider hands it over (no runner, no transport given): through
  // config/networks.ts withEndpoint for the network asked about, over a faked fetch. Mainnet's first default
  // endpoint is the stand-in node here; nothing leaves the process.
  const [primaryUrl] = DEFAULT_NETWORKS.find((n) => n.chainId === 'eip155:1').defaultUrls;
  const FACTORY = '0x9406Cc6185a346906296840746125a0E44976454';
  const ANSWER = '0x51A1E00000000000000000000000000000004747';
  const run = async (chainHex) => {
    const seen = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const { id, method, params } = JSON.parse(init.body);
      seen.push({ url, method, to: params?.[0]?.to ?? null, data: params?.[0]?.data ?? null });
      if (url !== primaryUrl) throw new TypeError(`fetch failed (no fake for ${url})`);
      const result = { eth_chainId: chainHex, eth_call: '0x' + ANSWER.slice(2).toLowerCase().padStart(64, '0') }[method];
      if (result === undefined) throw new Error(`fake node: unexpected method ${method}`);
      const text = JSON.stringify({ jsonrpc: '2.0', id, result });
      return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
    };
    try {
      forgetDefaultEndpointChoices();
      const got = await readSimpleAccountAddress({ chain: 'eip155:1', factory: FACTORY, owner: ADDRESS, salt: 0n }).then((a) => a, (e) => `rejected: ${e.message}`);
      return { got, seen };
    } finally {
      globalThis.fetch = realFetch;
      forgetDefaultEndpointChoices();
    }
  };
  const right = await run('0x1');
  const data = toHex(encodeFunctionCall('getAddress(address,uint256)', [{ kind: 'address', value: ADDRESS }, { kind: 'uint256', value: 0n }]));
  check('36-47: readSimpleAccountAddress with its defaults reads the factory\'s getAddress(owner, 0) through the network\'s endpoint after its chain id, and answers the address',
    right.got === ANSWER && right.seen.every((c) => c.url === primaryUrl) &&
      right.seen.some((c) => c.method === 'eth_call' && c.to === FACTORY && c.data === data) &&
      right.seen.findIndex((c) => c.method === 'eth_chainId') < right.seen.findIndex((c) => c.method === 'eth_call'),
    JSON.stringify(right));
  const wrong = await run('0xaa36a7');
  check('36-47: …an endpoint that serves another chain is refused before the factory is asked',
    typeof wrong.got === 'string' && wrong.got.startsWith('rejected') && !wrong.seen.some((c) => c.method === 'eth_call'), JSON.stringify(wrong));
}

console.log('check-wc: a request that leaves while the controller is still routing it (a wait before the queue)');
{
  // The controller awaits before it queues some requests: the owned-smart-
  // account list of a regular account (a storage read through the provider)
  // and, at start-up, the stored bindings. A session_delete, an expiry or a
  // withdrawal by the in-app browser that arrives during such a wait finds
  // nothing in the queue; the request must then not be queued, not be
  // answered, and leave nothing behind (WcController.arriving). Each row
  // holds the wait open with a promise it resolves by hand, fires the event
  // during it, and has a control that shows the same request is queued, or
  // answered, when nothing leaves.
  const KERNEL_0 = predictKernelAddress(ADDRESS, { index: 0n });
  const UNRELATED = '0x7777000000000000000000000000000000007777';
  const CALL_DATA = '0xc0ffee02' + '00'.repeat(32);
  const held = () => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
  };
  const answeredFor = (kit, id) => kit.calls.respond.filter((r) => r.response?.id === id).length;

  /**
   * One run: a regular-account connection T1 (and T2, another dApp), a
   * provider whose list is held open, request `id` fired, `during` called
   * while the list is held, then the list resolved. Returns what became of
   * the request.
   */
  async function heldRound(Ctl, { id, tx, during = async () => {}, sessions = { ...session('T1', M), ...session('T2', M, 'Other') }, topic = 'T1' }) {
    const kit = fakeKit(sessions);
    const ctx = { address: ADDRESS, activeChain: M };
    const holds = [];
    ctx.ownedSmartAccounts = () => {
      const h = held();
      holds.push(h);
      return h.promise;
    };
    const ctl = new Ctl(kit, () => ctx);
    ctl.attach();
    const firing = kit.fire('session_request', req(id, 'eth_sendTransaction', [{ from: ADDRESS, ...tx }], M, topic));
    await tick();
    const waiting = holds.length === 1 && ctl.arriving.has(`r:${id}`);
    await during({ kit, ctl, ctx });
    for (const h of holds) h.resolve([KERNEL_0]);
    await firing;
    await tick();
    await tick();
    return {
      waiting,
      asked: holds.length,
      queued: ctl.getSnapshot().queue.filter((i) => i.key === `r:${id}`).length,
      answered: answeredFor(kit, id),
      arrivingLeft: ctl.arriving.size,
      ctl,
      kit,
    };
  }
  const deleteT1 = async ({ kit }) => {
    delete kit.sessions.T1;
    await kit.fire('session_delete', { id: 1, topic: 'T1' });
  };

  const ROWS = {
    deleted: async (Ctl) => {
      // A call the rule refuses (data to an owned smart account) and a plain transfer, each with its connection ended during the wait.
      const refusedCtl = await heldRound(Ctl, { id: 7401, tx: { to: KERNEL_0, data: CALL_DATA } });
      const refusedLeft = await heldRound(Ctl, { id: 7402, tx: { to: KERNEL_0, data: CALL_DATA }, during: deleteT1 });
      const plainCtl = await heldRound(Ctl, { id: 7403, tx: { to: UNRELATED, value: '0x1' } });
      const plainLeft = await heldRound(Ctl, { id: 7404, tx: { to: UNRELATED, value: '0x1' }, during: deleteT1 });
      const ok = refusedCtl.waiting && refusedCtl.answered === 1 && plainCtl.queued === 1 &&
        refusedLeft.waiting && refusedLeft.answered === 0 && refusedLeft.queued === 0 &&
        plainLeft.waiting && plainLeft.answered === 0 && plainLeft.queued === 0 && plainLeft.arrivingLeft === 0;
      return { ok, detail: { refusedCtl: refusedCtl.answered, plainCtl: plainCtl.queued, refusedLeft: [refusedLeft.answered, refusedLeft.queued], plainLeft: [plainLeft.answered, plainLeft.queued, plainLeft.arrivingLeft] } };
    },
    otherTopic: async (Ctl) => {
      const r = await heldRound(Ctl, { id: 7405, tx: { to: UNRELATED, value: '0x1' }, during: async ({ kit }) => {
        delete kit.sessions.T2;
        await kit.fire('session_delete', { id: 2, topic: 'T2' });
      } });
      return { ok: r.waiting && r.queued === 1 && r.answered === 0, detail: [r.queued, r.answered] };
    },
    expired: async (Ctl) => {
      const left = await heldRound(Ctl, { id: 7406, tx: { to: KERNEL_0, data: CALL_DATA }, during: async ({ kit }) => kit.fire('session_request_expire', { id: 7406 }) });
      const plain = await heldRound(Ctl, { id: 7407, tx: { to: UNRELATED, value: '0x1' }, during: async ({ kit }) => kit.fire('session_request_expire', { id: 7407 }) });
      const other = await heldRound(Ctl, { id: 7408, tx: { to: UNRELATED, value: '0x1' }, during: async ({ kit }) => kit.fire('session_request_expire', { id: 9999 }) });
      const ok = left.waiting && left.answered === 0 && left.queued === 0 && plain.queued === 0 && plain.answered === 0 && plain.arrivingLeft === 0 && other.queued === 1;
      return { ok, detail: { left: [left.answered, left.queued], plain: [plain.answered, plain.queued], other: other.queued } };
    },
    withdrawn: async (Ctl) => {
      // The in-app browser's requests have negative ids; the bridge answers the page itself when it withdraws them.
      const withdraw = (ids) => async ({ kit }) => kit.fire('browser_requests_withdrawn', { ids, notice: 'The page from app.example was left or closed, so its 1 waiting request(s) were withdrawn without an answer.' });
      const left = await heldRound(Ctl, { id: -7409, tx: { to: KERNEL_0, data: CALL_DATA }, during: withdraw([-7409]) });
      const plain = await heldRound(Ctl, { id: -7410, tx: { to: UNRELATED, value: '0x1' }, during: withdraw([-7410]) });
      const other = await heldRound(Ctl, { id: -7411, tx: { to: UNRELATED, value: '0x1' }, during: withdraw([-1]) });
      const ok = left.waiting && left.answered === 0 && left.queued === 0 && plain.queued === 0 && plain.answered === 0 && plain.arrivingLeft === 0 && other.queued === 1;
      return { ok, detail: { left: [left.answered, left.queued], plain: [plain.answered, plain.queued], other: other.queued } };
    },
    redelivered: async (Ctl) => {
      // The second delivery is not awaited here: were it routed again, it would wait for a list of its own.
      const r = await heldRound(Ctl, { id: 7412, tx: { to: UNRELATED, value: '0x1' }, during: async ({ kit }) => {
        void kit.fire('session_request', req(7412, 'eth_sendTransaction', [{ from: ADDRESS, to: UNRELATED, value: '0x1' }]));
        await tick();
      } });
      return { ok: r.asked === 1 && r.queued === 1 && r.answered === 0 && r.arrivingLeft === 0, detail: { asked: r.asked, queued: r.queued, answered: r.answered } };
    },
    bindings: async (Ctl) => {
      // At start-up a request waits for the stored bindings; an expiry during that read. A personal_sign,
      // so that no later wait (the owned-smart-account list) checks again.
      const run = async (expireDuring) => {
        const kit = fakeKit(session('T1', M));
        const gate = held();
        const store = { getItem: async () => { await gate.promise; return null; }, setItem: async () => {}, removeItem: async () => {} };
        const ctl = new Ctl(kit, () => ({ address: ADDRESS, activeChain: M }), { bindingStore: store });
        ctl.attach();
        const firing = kit.fire('session_request', signReq(7413, 'a message while the bindings load'));
        await tick();
        const waiting = ctl.arriving.has('r:7413');
        if (expireDuring) await kit.fire('session_request_expire', { id: 7413 });
        gate.resolve();
        await firing;
        await tick();
        return { waiting, queued: ctl.getSnapshot().queue.length, answered: answeredFor(kit, 7413), arrivingLeft: ctl.arriving.size };
      };
      const control = await run(false);
      const left = await run(true);
      return { ok: control.waiting && control.queued === 1 && left.waiting && left.queued === 0 && left.answered === 0 && left.arrivingLeft === 0, detail: { control, left } };
    },
    switched: async (Ctl) => {
      // An account or network switch during the wait: the request is queued with the address and chain read before it,
      // and the approval's re-checks decline it.
      const account = await heldRound(Ctl, { id: 7414, tx: { to: UNRELATED, value: '0x1' }, during: async ({ ctx }) => { ctx.address = '0x2222000000000000000000000000000000002222'; } });
      const chain = await heldRound(Ctl, { id: 7415, tx: { to: UNRELATED, value: '0x1' }, during: async ({ ctx }) => { ctx.activeChain = S; } });
      const itemA = account.ctl.getSnapshot().queue[0];
      const itemC = chain.ctl.getSnapshot().queue[0];
      const ok = account.queued === 1 && itemA.address === ADDRESS && account.ctl.staleAccountError(itemA)?.code === WC_ERRORS.unsupportedAccounts.code &&
        chain.queued === 1 && itemC.chain === M && chain.ctl.staleChainError(itemC)?.code === WC_ERRORS.unsupportedChains.code;
      return { ok, detail: { account: [account.queued, itemA?.address], chain: [chain.queued, itemC?.chain] } };
    },
  };
  const NAMES = {
    deleted: 'arriving: a connection ended during the wait for the owned-smart-account list → the request is neither queued nor answered, for a call the rule refuses and for a plain transfer, and nothing is left behind (controls: answered, queued)',
    otherTopic: 'arriving: the end of ANOTHER connection during the wait does not touch the request (queued)',
    expired: 'arriving: an expiry of the request during the wait → neither queued nor answered, nothing left behind; an expiry of another id does not touch it',
    withdrawn: 'arriving: a withdrawal of the in-app browser\'s request during the wait → neither queued nor answered, nothing left behind; a withdrawal of other ids does not touch it',
    redelivered: 'arriving: the same request delivered again during the wait is dropped at once: the list is asked for once and the request queued once',
    bindings: 'arriving: at start-up, an expiry during the wait for the stored bindings → not queued, not answered, nothing left behind (control: queued)',
    switched: 'arriving: an account or network switch during the wait → queued with the address and chain read before it, and the approval\'s re-checks (staleAccountError, staleChainError) decline it',
  };
  for (const [rule, run] of Object.entries(ROWS)) {
    const r = await run(WcController);
    check(NAMES[rule], r.ok, JSON.stringify(r.detail));
  }

  const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const arrivingMutants = mutantLoader({ root: SRC_DIR, tag: 'wc-arriving' });
  const MUTANTS = [
    ['onSessionDelete does not mark the arriving requests of its connection', 'deleted', [['      this.markLeft((_key, arrivingTopic) => arrivingTopic === topic);\n', '']]],
    ['onSessionDelete marks every arriving request, of any connection', 'otherTopic', [['this.markLeft((_key, arrivingTopic) => arrivingTopic === topic);', 'this.markLeft(() => true);']]],
    ['onRequestExpire does not mark the arriving request', 'expired', [['    this.markLeft((arrivingKey) => arrivingKey === key);\n    this.dropExpired(key, \'request\');', '    this.dropExpired(key, \'request\');']]],
    ['onRequestsWithdrawn does not mark the arriving requests', 'withdrawn', [['    this.markLeft((key) => keys.has(key));\n', '']]],
    ['the check after the owned-smart-account wait reverted to redelivery only', 'deleted', [['      ownedSmartAccounts = await this.ownedSmartAccountsOf(context, boundAddress, activeChain);\n      if (!this.stillArriving(key)) return;', '      ownedSmartAccounts = await this.ownedSmartAccountsOf(context, boundAddress, activeChain);\n      if (this.queue.some((i) => i.key === key) || this.detachedKeys.has(key)) return;']]],
    ['the check after the bindings wait reverted to redelivery only', 'bindings', [['      await this.bindingsReady;\n      if (!this.stillArriving(key)) return;', '      await this.bindingsReady;\n      if (this.queue.some((i) => i.key === key) || this.detachedKeys.has(key)) return;']]],
    ['stillArriving ignores the mark', 'expired', [[' && this.arriving.get(key)?.left !== true;', ';']]],
    ['the entry is not removed when routing ends', 'deleted', [['    } finally {\n      this.arriving.delete(key);\n    }', '    } finally {\n      void key;\n    }']]],
    ['a delivery again during routing is routed again', 'redelivered', [[' || this.detachedKeys.has(key) || this.arriving.has(key)) return; // at-least-once delivery', ' || this.detachedKeys.has(key)) return; // at-least-once delivery']]],
  ];
  for (const [what, rule, pairs] of MUTANTS) {
    let Ctl;
    try {
      Ctl = (await arrivingMutants.mutate('wallet/wc-controller.ts', pairs)).WcController;
    } catch (e) {
      check(`arriving: MUTANT (${what}) could be built`, false, e instanceof Error ? e.message : String(e));
      continue;
    }
    let caught;
    try {
      caught = !(await ROWS[rule](Ctl)).ok;
    } catch (e) {
      caught = false;
      check(`arriving: MUTANT (${what}): the row "${NAMES[rule]}" ran`, false, e instanceof Error ? e.message : String(e));
    }
    check(`arriving: MUTANT (${what}) is caught by "${NAMES[rule]}"`, caught);
  }
}

console.log('check-wc: a connection that ends without a session_delete (the user\'s Disconnect), and the approval of a request whose connection is gone (slice 36-44, C-108)');
{
  // The WalletConnect client ends a connection the user disconnects without
  // a session_delete (sign-client 2.25.0 engine disconnect: deleteSession
  // with emitEvent false; @reown/walletkit 1.6.0 disconnectSession calls it),
  // and answering a request of a topic it no longer holds throws (engine
  // respond: isValidRespond → isValidSessionTopic). The kit below behaves so.
  // The user's Disconnect is played as the provider plays it
  // (WalletConnectContext disconnect): disconnectWcSession, then
  // refreshSessions. Layer 1: the requests of a connection that left the
  // list leave the queue. Layer 2: an approval re-checks that the connection
  // still exists before anything is signed (approvalRecheck).
  const TO = '0x7777000000000000000000000000000000007777';
  const tx = (id, topic = 'T1') => req(id, 'eth_sendTransaction', [{ from: ADDRESS, to: TO, value: '0x1' }], M, topic);
  const REMOVED = (name, n) => `Disconnected from ${name}; its ${n} waiting request(s) were removed without an answer.`;
  const REMOVED_ACTED = (name, n) =>
    `Disconnected from ${name}; its ${n} waiting request(s) were removed. The wallet was carrying out your answer to one of them. If you approved a transaction, it may still be sent: check Activity.`;
  const NOT_SIGNED = 'This connection was ended, so the request was not signed.';
  const UNREADABLE = 'The list of connections could not be read, so the wallet cannot show that this connection still exists. The request was not signed.';
  const MODE_SENTENCE = 'The wallet mode changed while this request was waiting, so it was declined. Send it again from the dApp.';
  const OTHER_ADDRESS = '0x000000000000000000000000000000000000dEaD';
  const ACCOUNT_SENTENCE =
    `This connection belongs to ${ADDRESS}, but ${OTHER_ADDRESS} is active, so the request was declined. ` +
    `Switch back to ${ADDRESS} to use this connection, or disconnect and reconnect from the dApp with the active account.`;
  function sdkLikeKit(sessions) {
    const kit = fakeKit(sessions);
    kit.calls.respondTried = [];
    kit.failRead = false;
    kit.readGives = undefined;
    kit.getActiveSessions = function () {
      if (this.failRead) throw new Error('(check) the sessions cannot be read');
      return this.readGives === undefined ? this.sessions : this.readGives;
    };
    kit.respondSessionRequest = async (a) => {
      kit.calls.respondTried.push(a);
      if (!kit.sessions[a.topic]) throw new Error(`(check) no session for topic ${a.topic}`);
      kit.calls.respond.push(a);
    };
    kit.disconnectSession = async (a) => {
      kit.calls.disconnect.push(a);
      delete kit.sessions[a.topic];
    };
    return kit;
  }
  const userDisconnects = async (kit, ctl, topic) => {
    try {
      await disconnectWcSession(kit, topic);
    } catch {
      // as the provider: a failed disconnect still refreshes
    }
    ctl.refreshSessions();
  };
  const keys = (ctl) => ctl.getSnapshot().queue.map((i) => i.key);
  const texts = (ctl) => ctl.getSnapshot().notices.map((n) => n.text);
  const triedFor = (kit, topic) => kit.calls.respondTried.filter((r) => r.topic === topic).length;
  async function setUp(Ctl, ctxExtra = {}) {
    const kit = sdkLikeKit({ ...session('T1', M), ...session('T2', M, 'Other') });
    const ctx = { address: ADDRESS, activeChain: M, ...ctxExtra };
    const ctl = new Ctl(kit, () => ctx);
    ctl.attach();
    return { kit, ctx, ctl };
  }
  /** The provider's order after the device check (WalletConnectContext; held by the source rule below). */
  async function providerApproval(ctl, item, signer) {
    if (!ctl.beginApproval(item.key)) return { outcome: 'not claimed' };
    const stale = ctl.approvalRecheck(item);
    if (stale) {
      ctl.release(item.key);
      await ctl.decline(item.key, stale);
      return { outcome: 'declined', stale };
    }
    await signer();
    ctl.complete(item.key);
    return { outcome: 'signed' };
  }

  const ROWS = {
    queued: async (Ctl) => {
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_proposal', { id: 4400, params: proposalWith({}, eip([M])) });
      await kit.fire('session_request', tx(4401));
      await kit.fire('session_request', signReq(4402, 'other dApp', M, 'T2'));
      await kit.fire('session_request', signReq(4403, 'second of T1'));
      const before = keys(ctl).join();
      await userDisconnects(kit, ctl, 'T1');
      const ok = before === 'p:4400,r:4401,r:4402,r:4403' && keys(ctl).join() === 'p:4400,r:4402' &&
        JSON.stringify(texts(ctl)) === JSON.stringify([REMOVED('Uniswap', 2)]) && triedFor(kit, 'T1') === 0 &&
        ctl.getSnapshot().sessions.map((s) => s.topic).join() === 'T2' && kit.calls.disconnect.length === 1;
      return { ok, detail: { before, after: keys(ctl), notices: texts(ctl), tried: triedFor(kit, 'T1') } };
    },
    none: async (Ctl) => {
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4404));
      await userDisconnects(kit, ctl, 'T2');
      const ok = texts(ctl).length === 0 && keys(ctl).join() === 'r:4404' && ctl.getSnapshot().sessions.map((s) => s.topic).join() === 'T1';
      return { ok, detail: { notices: texts(ctl), queue: keys(ctl) } };
    },
    failedRead: async (Ctl) => {
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4405));
      kit.failRead = true;
      ctl.refreshSessions();
      const afterFailed = keys(ctl).join();
      delete kit.sessions.T1;
      ctl.refreshSessions();
      const goneButUnread = keys(ctl).join();
      const noticesUnread = texts(ctl).length;
      kit.failRead = false;
      ctl.refreshSessions();
      const ok = afterFailed === 'r:4405' && goneButUnread === 'r:4405' && noticesUnread === 0 && keys(ctl).length === 0 &&
        JSON.stringify(texts(ctl)) === JSON.stringify([REMOVED('Uniswap', 1)]);
      return { ok, detail: { afterFailed, goneButUnread, noticesUnread, after: keys(ctl), notices: texts(ctl) } };
    },
    arriving: async (Ctl) => {
      const run = async (disconnect) => {
        let release;
        const { kit, ctl } = await setUp(Ctl, { ownedSmartAccounts: () => new Promise((r) => (release = r)) });
        const firing = kit.fire('session_request', tx(4406));
        await tick();
        const held = ctl.arriving.has('r:4406') && keys(ctl).length === 0;
        if (disconnect) await userDisconnects(kit, ctl, 'T1');
        release([]);
        await firing;
        await tick();
        return { held, queue: keys(ctl).join(), tried: triedFor(kit, 'T1'), arriving: ctl.arriving.size, notices: texts(ctl).length };
      };
      const control = await run(false);
      const left = await run(true);
      const ok = control.held && control.queue === 'r:4406' && left.held && left.queue === '' && left.tried === 0 && left.arriving === 0 && left.notices === 0;
      return { ok, detail: { control, left } };
    },
    acted: async (Ctl) => {
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4407));
      const claimed = ctl.beginApproval('r:4407') !== null;
      await userDisconnects(kit, ctl, 'T1');
      const s = ctl.getSnapshot();
      const during = { queue: keys(ctl).join(), outstanding: s.answerOutstanding, busy: s.busyKey, notices: texts(ctl) };
      ctl.complete('r:4407');
      const ok = claimed && during.queue === '' && during.outstanding === true && during.busy === null &&
        JSON.stringify(during.notices) === JSON.stringify([REMOVED_ACTED('Uniswap', 1)]) && ctl.getSnapshot().answerOutstanding === false;
      return { ok, detail: during };
    },
    deleteFirst: async (Ctl) => {
      // The dApp ends the connection: the client deletes the session, then emits session_delete; the provider refreshes again later.
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4408));
      delete kit.sessions.T1;
      await kit.fire('session_delete', { id: 1, topic: 'T1' });
      ctl.refreshSessions();
      const ok = keys(ctl).length === 0 && JSON.stringify(texts(ctl)) === JSON.stringify(['Uniswap disconnected; its 1 pending request(s) were cancelled.']);
      return { ok, detail: texts(ctl) };
    },
    refreshFirst: async (Ctl) => {
      // The client deletes the session and awaits before it emits session_delete; a read of the sessions can come in between.
      const run = async (withRequest) => {
        const { kit, ctl } = await setUp(Ctl);
        if (withRequest) await kit.fire('session_request', tx(4409));
        delete kit.sessions.T1;
        ctl.refreshSessions();
        await kit.fire('session_delete', { id: 1, topic: 'T1' });
        ctl.refreshSessions();
        return { queue: keys(ctl).join(), notices: texts(ctl) };
      };
      const withRequest = await run(true);
      const without = await run(false);
      const ok = withRequest.queue === '' && JSON.stringify(withRequest.notices) === JSON.stringify([REMOVED('Uniswap', 1)]) &&
        JSON.stringify(without.notices) === JSON.stringify(['Uniswap disconnected.']);
      return { ok, detail: { withRequest, without } };
    },
    relisted: async (Ctl) => {
      // A topic that is connected again (an in-app browser origin keeps its topic) is handled again when it ends again.
      const { kit, ctl } = await setUp(Ctl);
      await userDisconnects(kit, ctl, 'T1');
      Object.assign(kit.sessions, session('T1', M));
      ctl.refreshSessions();
      await kit.fire('session_request', tx(4410));
      await userDisconnects(kit, ctl, 'T1');
      const ok = keys(ctl).length === 0 && JSON.stringify(texts(ctl)) === JSON.stringify([REMOVED('Uniswap', 1)]);
      return { ok, detail: { queue: keys(ctl), notices: texts(ctl) } };
    },
    // Layer 2, with the state layer 1 prevents planted: the session leaves the client's list, and nothing reads the list before the approval.
    gone: async (Ctl) => {
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4411));
      await kit.fire('session_request', signReq(4412, 'second'));
      delete kit.sessions.T1;
      const planted = keys(ctl).join();
      let signed = 0;
      const r = await providerApproval(ctl, ctl.getSnapshot().head, async () => void (signed += 1));
      const ok = planted === 'r:4411,r:4412' && r.outcome === 'declined' && r.stale.code === WC_ERRORS.userDisconnected.code && r.stale.message === NOT_SIGNED &&
        signed === 0 && keys(ctl).join() === 'r:4412' && kit.calls.respond.length === 0 && triedFor(kit, 'T1') === 1 && ctl.getSnapshot().busyKey === null;
      return { ok, detail: { planted, r, signed, queue: keys(ctl), respond: kit.calls.respond.length } };
    },
    first: async (Ctl) => {
      // The connection is gone AND the network and the account changed: the connection's sentence is the one given.
      const { kit, ctx, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4413));
      delete kit.sessions.T1;
      ctx.activeChain = 'eip155:11155111';
      ctx.address = '0x000000000000000000000000000000000000dEaD';
      const stale = ctl.approvalRecheck(ctl.getSnapshot().head);
      return { ok: stale?.message === NOT_SIGNED, detail: stale };
    },
    unreadable: async (Ctl) => {
      const run = async (mode) => {
        const { kit, ctl } = await setUp(Ctl);
        await kit.fire('session_request', tx(4414));
        if (mode === 'throws') kit.failRead = true;
        else kit.readGives = null;
        let signed = 0;
        const r = await providerApproval(ctl, ctl.getSnapshot().head, async () => void (signed += 1));
        return { outcome: r.outcome, code: r.stale?.code, message: r.stale?.message, signed, queue: keys(ctl).join() };
      };
      const throws = await run('throws');
      const notAList = await run('null');
      const ok = [throws, notAList].every((x) => x.outcome === 'declined' && x.code === WC_ERRORS.userRejected.code && x.message === UNREADABLE && x.signed === 0 && x.queue === '');
      return { ok, detail: { throws, notAList } };
    },
    ordinary: async (Ctl) => {
      // An ordinary request of a listed connection, a message and a transaction: re-checked, not refused, signed and answered.
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', signReq(4415, 'ordinary'));
      await kit.fire('session_request', tx(4416));
      let signed = 0;
      const results = [];
      for (const key of ['r:4415', 'r:4416']) {
        const item = ctl.getSnapshot().head;
        const r = await providerApproval(ctl, item, async () => {
          signed += 1;
          await respondApproved(kit, item.event.topic, item.event.id, '0x' + 'ab'.repeat(32));
        });
        results.push([key, item.key, r.outcome]);
      }
      const ok = results.every(([k, got, o]) => k === got && o === 'signed') && signed === 2 && kit.calls.respond.length === 2 && keys(ctl).length === 0;
      return { ok, detail: { results, respond: kit.calls.respond.length } };
    },
    // approvalRecheck also carries the two older re-checks: each is held through it, with the connection listed.
    chainThrough: async (Ctl) => {
      const { kit, ctx, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4418));
      const item = ctl.getSnapshot().head;
      const same = ctl.approvalRecheck(item);
      ctx.activeChain = 'eip155:11155111';
      const stale = ctl.approvalRecheck(item);
      const ok = same === null && stale?.code === WC_ERRORS.unsupportedChains.code && stale.message === MODE_SENTENCE && Object.hasOwn(kit.sessions, 'T1');
      return { ok, detail: { same, stale } };
    },
    accountThrough: async (Ctl) => {
      const { kit, ctx, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4419));
      const item = ctl.getSnapshot().head;
      ctx.address = OTHER_ADDRESS;
      const stale = ctl.approvalRecheck(item);
      const ok = stale?.code === WC_ERRORS.unsupportedAccounts.code && stale.message === ACCOUNT_SENTENCE && Object.hasOwn(kit.sessions, 'T1');
      return { ok, detail: stale };
    },
    chainBeforeAccount: async (Ctl) => {
      const { kit, ctx, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4420));
      const item = ctl.getSnapshot().head;
      ctx.activeChain = 'eip155:11155111';
      ctx.address = OTHER_ADDRESS;
      const stale = ctl.approvalRecheck(item);
      return { ok: stale?.code === WC_ERRORS.unsupportedChains.code && stale.message === MODE_SENTENCE, detail: stale };
    },
    // Layer 1 acts on the connection that went, and on nothing of another connection.
    otherBusy: async (Ctl) => {
      // Connection B's request is being answered (busy) while the user disconnects connection A, whose request waits behind it.
      const { kit, ctl } = await setUp(Ctl);
      await kit.fire('session_request', tx(4421, 'T2'));
      await kit.fire('session_request', tx(4422, 'T1'));
      const claimed = ctl.beginApproval('r:4421') !== null;
      await userDisconnects(kit, ctl, 'T1');
      const s = ctl.getSnapshot();
      const ok = claimed && s.busyKey === 'r:4421' && s.answerOutstanding === false && keys(ctl).join() === 'r:4421' &&
        JSON.stringify(texts(ctl)) === JSON.stringify([REMOVED('Uniswap', 1)]);
      return { ok, detail: { claimed, busy: s.busyKey, outstanding: s.answerOutstanding, queue: keys(ctl), notices: texts(ctl) } };
    },
    otherArriving: async (Ctl) => {
      // Connection B's request is still arriving (held in the owned-smart-account wait) when the user disconnects connection A.
      let release;
      const { kit, ctl } = await setUp(Ctl, { ownedSmartAccounts: () => new Promise((r) => (release = r)) });
      const firing = kit.fire('session_request', tx(4423, 'T2'));
      await tick();
      const held = ctl.arriving.has('r:4423');
      await userDisconnects(kit, ctl, 'T1');
      release([]);
      await firing;
      await tick();
      const ok = held && keys(ctl).join() === 'r:4423' && triedFor(kit, 'T2') === 0 && ctl.arriving.size === 0;
      return { ok, detail: { held, queue: keys(ctl), tried: triedFor(kit, 'T2') } };
    },
  };
  const NAMES = {
    queued: '36-44 layer 1: the user disconnects a connection with two waiting requests → both leave, the other connection\'s request and the proposal stay, one notice names the dApp by the name read before, nothing is answered to the gone connection',
    none: '36-44 layer 1: the user disconnects a connection with nothing waiting → no notice, the other connection\'s request stays',
    failedRead: '36-44 layer 1: a failed read of the sessions ends nothing (the request stays, no notice), and the next successful read ends it with the name kept from before',
    arriving: '36-44 layer 1: a request still arriving (held in the owned-smart-account wait) when the user disconnects → not queued, not answered, nothing left behind; control: queued without the disconnect',
    acted: '36-44 layer 1: an item being answered when its connection goes → leaves the queue, its answer counted as outstanding until it ends, and the notice says a transaction may still be sent',
    deleteFirst: '36-44 layer 1: the dApp ends the connection (session_delete) → the existing notice once, and the later read adds none',
    refreshFirst: '36-44 layer 1: a read of the sessions between the session\'s deletion and its session_delete → one notice, not two; with nothing waiting, the dApp\'s ending told once by its name',
    relisted: '36-44 layer 1: a connection made again under the same topic is handled again when it ends again',
    gone: '36-44 layer 2: a request whose connection left the list, no read in between → declined at the re-check before the signer (USER_DISCONNECTED, the new sentence), the answer reaches nobody, the next request waits',
    first: '36-44 layer 2: the connection is re-checked first (gone, with the network and the account also changed → the connection\'s sentence)',
    unreadable: '36-44 layer 2: the sessions cannot be read at approval (the read throws, or gives no list) → refused before the signer (USER_REJECTED, the fourth sentence)',
    ordinary: '36-44 layer 2: an ordinary message and transaction of a listed WalletConnect connection → re-checked, not refused, signed and answered',
    chainThrough: '36-44 approvalRecheck: the connection listed and the network changed → the mode sentence and UNSUPPORTED_CHAINS (and nothing while the network is the same)',
    accountThrough: '36-44 approvalRecheck: the connection listed and the account changed → the account sentence and UNSUPPORTED_ACCOUNTS',
    chainBeforeAccount: '36-44 approvalRecheck: the connection listed, the network and the account both changed → the chain\'s sentence first (the order before the repair)',
    otherBusy: '36-44 layer 1: the user disconnects connection A while an item of connection B is being answered → A\'s waiting request leaves, B\'s item stays busy and is not detached',
    otherArriving: '36-44 layer 1: a request of connection B still arriving when the user disconnects connection A → queued when it finishes arriving',
  };
  for (const [rule, run] of Object.entries(ROWS)) {
    const r = await run(WcController);
    check(NAMES[rule], r.ok, JSON.stringify(r.detail));
  }

  // The words, in both languages (string table, slice 36-44).
  check('36-44: the notice and the refusals read from the string table (en)',
    connectionGoneNotice('Uniswap', 2, false) === REMOVED('Uniswap', 2) && connectionGoneNotice('Uniswap', 1, true) === REMOVED_ACTED('Uniswap', 1) &&
      catalogEnglish('wc.connectionGone.notSigned') === NOT_SIGNED && catalogEnglish('wc.connectionGone.unreadable') === UNREADABLE &&
      catalogEnglish('wc.connectionGone.removed', { name: 'Uniswap', count: 2 }) === REMOVED('Uniswap', 2));
  setActiveLanguage('es');
  const esWords = {
    removed: connectionGoneNotice('Uniswap', 2, false),
    acted: connectionGoneNotice('Uniswap', 1, true),
  };
  {
    const { kit, ctl } = await setUp(WcController);
    await kit.fire('session_request', tx(4417));
    delete kit.sessions.T1;
    esWords.notSigned = ctl.approvalRecheck(ctl.getSnapshot().head)?.message;
    kit.failRead = true;
    esWords.unreadable = ctl.approvalRecheck(ctl.getSnapshot().head)?.message;
  }
  setActiveLanguage('en');
  check('36-44: the same words in Spanish when the app is in Spanish',
    esWords.removed === 'Desconectado de Uniswap; sus 2 solicitud(es) en espera se quitaron sin respuesta.' &&
      esWords.acted === 'Desconectado de Uniswap; sus 1 solicitud(es) en espera se quitaron. La billetera estaba llevando a cabo tu respuesta a una de ellas. Si aprobaste una transacción, puede que aún se envíe: revisa Actividad.' &&
      esWords.notSigned === 'Esta conexión se terminó, así que la solicitud no se firmó.' &&
      esWords.unreadable === 'No se pudo leer la lista de conexiones, así que la billetera no puede mostrar que esta conexión sigue existiendo. La solicitud no se firmó.',
    JSON.stringify(esWords));

  // Mutants of the controller, each caught by a named row above.
  const goneMutants = mutantLoader({ root: join(dirname(fileURLToPath(import.meta.url)), '..', 'src'), tag: 'wc-gone' });
  const LAYER1_CALL = '          this.endedWithoutEvent(topic, namesBefore.get(topic) ?? WC_UNKNOWN_DAPP_NAME);\n';
  const MUTANTS = [
    ['layer 1 removed', 'queued', [[LAYER1_CALL, '          void namesBefore;\n']]],
    ['layer 1 acting on a failed read', 'failedRead', [['    } catch {\n      this.sessions = [];\n    }\n    this.emit();\n  }\n\n  /** The bound address', '    } catch {\n      this.sessions = [];\n      for (const topic of this.knownTopics ?? []) this.endedWithoutEvent(topic, this.knownNames.get(topic) ?? WC_UNKNOWN_DAPP_NAME);\n    }\n    this.emit();\n  }\n\n  /** The bound address']]],
    ['layer 1 dropping the requests of another connection too', 'queued', [["    this.queue = this.queue.filter((i) => !(i.type === 'request' && i.event.topic === topic));\n    const actedOn", "    this.queue = this.queue.filter((i) => i.type !== 'request');\n    const actedOn"]]],
    ['layer 1 not marking the arriving requests', 'arriving', [['    this.markLeft((_arrivingKey, arrivingTopic) => arrivingTopic === topic);\n    const noticed', '    const noticed']]],
    ['layer 1 leaving the busy mark on an item it removed', 'acted', [['    if (actedOn) this.detachBusy();\n    this.markLeft((_arrivingKey, arrivingTopic) => arrivingTopic === topic);\n    const noticed', '    this.markLeft((_arrivingKey, arrivingTopic) => arrivingTopic === topic);\n    const noticed']]],
    ['layer 1 giving a notice with nothing removed', 'none', [['const noticed = dropped.length > 0;', 'const noticed = true;']]],
    ['the notice naming the dApp by the name read after the connection went (the fallback)', 'queued', [[LAYER1_CALL, '          this.endedWithoutEvent(topic, this.dappName(topic));\n']]],
    ['a second notice after session_delete (onSessionDelete not looking at what layer 1 handled)', 'refreshFirst', [["const endedBefore = typeof topic === 'string' ? this.endedTopics.get(topic) : undefined;", 'const endedBefore = undefined;']]],
    ['a connection made again never handled again (the mark not cleared when the topic is listed again)', 'relisted', [['      for (const topic of now) this.endedTopics.delete(topic);\n', '']]],
    ['layer 2 removed', 'gone', [['return this.staleConnectionError(item) ?? this.staleChainError(item) ?? this.staleAccountError(item);', 'return this.staleChainError(item) ?? this.staleAccountError(item);']]],
    ['layer 2 after the chain and account re-checks', 'first', [['return this.staleConnectionError(item) ?? this.staleChainError(item) ?? this.staleAccountError(item);', 'return this.staleChainError(item) ?? this.staleAccountError(item) ?? this.staleConnectionError(item);']]],
    ['layer 2 reading an unreadable list as "the connection exists"', 'unreadable', [['    } catch {\n      active = null;\n    }', '    } catch {\n      return null;\n    }']]],
    ['layer 2 reading a read that gives no list as "the connection exists"', 'unreadable', [["    if (typeof active !== 'object' || active === null) {", "    if (typeof active !== 'object' || active === null) return null;\n    if (false) {"]]],
    ['the re-checks at approval lose the account check', 'accountThrough', [['return this.staleConnectionError(item) ?? this.staleChainError(item) ?? this.staleAccountError(item);', 'return this.staleConnectionError(item) ?? this.staleChainError(item);']]],
    ['the re-checks at approval lose the chain check', 'chainThrough', [['return this.staleConnectionError(item) ?? this.staleChainError(item) ?? this.staleAccountError(item);', 'return this.staleConnectionError(item) ?? this.staleAccountError(item);']]],
    ['the account re-checked before the chain', 'chainBeforeAccount', [['return this.staleConnectionError(item) ?? this.staleChainError(item) ?? this.staleAccountError(item);', 'return this.staleConnectionError(item) ?? this.staleAccountError(item) ?? this.staleChainError(item);']]],
    ['a request that is not being acted on detaches the one that is (layer 1)', 'otherBusy', [['    if (actedOn) this.detachBusy();\n    this.markLeft((_arrivingKey', '    if (dropped.length > 0) this.detachBusy();\n    this.markLeft((_arrivingKey']]],
    ['the arriving requests of every connection marked as left (layer 1)', 'otherArriving', [['this.markLeft((_arrivingKey, arrivingTopic) => arrivingTopic === topic);', 'this.markLeft(() => true);']]],
    ['layer 2 refusing every request (the ordinary approval refused)', 'ordinary', [['    if (Object.prototype.hasOwnProperty.call(active, item.event.topic)) return null;', '    void active;']]],
  ];
  for (const [what, rule, pairs] of MUTANTS) {
    let Ctl;
    try {
      Ctl = (await goneMutants.mutate('wallet/wc-controller.ts', pairs)).WcController;
    } catch (e) {
      check(`36-44: MUTANT (${what}) could be built`, false, e instanceof Error ? e.message : String(e));
      continue;
    }
    let caught;
    try {
      caught = !(await ROWS[rule](Ctl)).ok;
    } catch (e) {
      caught = false;
      check(`36-44: MUTANT (${what}): the row "${NAMES[rule]}" ran`, false, e instanceof Error ? e.message : String(e));
    }
    check(`36-44: MUTANT (${what}) is caught by "${NAMES[rule]}"`, caught);
  }

  // The provider cannot run here: its order is held by its text. After the device check (requireLocalAuth, then
  // afterDeviceApproval) and the claim (beginApproval), the re-checks run through approvalRecheck alone, a refusal
  // declines and returns, and nothing is signed before that point.
  const providerText = readFileSync(new URL('../src/wallet/WalletConnectContext.tsx', import.meta.url), 'utf8');
  const RECHECK = 'stale = controller.approvalRecheck(item);';
  const IF_STALE = '      if (stale) {\n        // Release';
  const recheckOrderOk = (text) => {
    const start = text.indexOf('const auth = await requireLocalAuth(promptTitle);');
    const after = text.indexOf('if (prePromptStep) await afterDeviceApproval(prePromptStep);', start);
    const claim = text.indexOf('if (!controller.beginApproval(item.key)) return;', after);
    const recheck = text.indexOf(RECHECK, claim);
    const declined = text.indexOf('await controller.decline(item.key, stale);', recheck);
    const returned = text.indexOf('return;', declined);
    const smart = text.indexOf('await approveSmartRequest(item, item.smart, txQuote, messageSigner);', start);
    const firstSign = text.indexOf('signWith(', start);
    return start >= 0 && after > start && claim > after && recheck > claim && declined > recheck && returned > declined &&
      smart > returned && firstSign > returned && text.split('controller.approvalRecheck(').length === 2 &&
      !/controller\.stale(?:Chain|Account|Connection)Error\(/.test(text) && refusalOk(text);
  };
  // From the claim to the smart-account path the provider's code (comments aside) is exactly this: the re-check, its
  // catch, and the one reading of `stale`, a plain `if (stale)` whose block releases, declines, alerts and returns.
  // Nothing narrows the refusal, reassigns `stale` or leaves around it, and `stale` is named nowhere else in the
  // provider's code (its five mentions are the five below).
  const codeOf = (text) => text.replace(/(^|\s)\/\/[^\n]*/g, '$1').replace(/\s+/g, ' ').trim();
  const REFUSAL_SEGMENT = codeOf(`if (prePromptStep) await afterDeviceApproval(prePromptStep);
      if (!controller.beginApproval(item.key)) return;
      let stale: { code: number; message: string } | null;
      try {
        stale = controller.approvalRecheck(item);
      } catch (e) {
        controller.release(item.key);
        Alert.alert('Not approved', e instanceof Error ? e.message : String(e));
        return;
      }
      if (stale) {
        controller.release(item.key);
        await controller.decline(item.key, stale);
        Alert.alert('Request declined', stale.message);
        return;
      }
      if (item.smart) {
        await approveSmartRequest(item, item.smart, txQuote, messageSigner);
        return;
      }`);
  function refusalOk(text) {
    const code = codeOf(text);
    return code.split(REFUSAL_SEGMENT).length === 2 && (code.match(/\bstale\b/g) ?? []).length === 5;
  }
  check('36-44: the provider re-checks through approvalRecheck after the device check and the claim, declines and returns on a refusal, and signs nothing before it',
    recheckOrderOk(providerText));
  check('36-44: in the provider, a refusal of approvalRecheck is read only by a plain if (stale) that releases, declines, alerts and returns (nothing narrows it, reassigns it or goes around it)',
    refusalOk(providerText), JSON.stringify((codeOf(providerText).match(/\bstale\b/g) ?? []).length));
  const PROVIDER_MUTANTS = [
    ['layer 2 taken out of the provider (the old two re-checks restored)', providerText.replace(RECHECK, 'stale = controller.staleChainError(item) ?? controller.staleAccountError(item);')],
    ['the re-check placed after the signature', providerText.replace(RECHECK, 'stale = null;').replace('          await respondApproved(composite, item.event.topic, item.event.id, signature);', `          ${RECHECK}\n          await respondApproved(composite, item.event.topic, item.event.id, signature);`)],
    ['the re-check placed before the device check', providerText.replace(RECHECK, 'stale = null;').replace('const auth = await requireLocalAuth(promptTitle);', `${RECHECK}\n      const auth = await requireLocalAuth(promptTitle);`)],
    ['the re-check placed before the claim', providerText.replace(RECHECK, 'stale = null;').replace('if (prePromptStep) await afterDeviceApproval(prePromptStep);', `if (prePromptStep) await afterDeviceApproval(prePromptStep);\n      ${RECHECK}`)],
    ['a refusal that goes on to sign (no decline)', providerText.replace('        await controller.decline(item.key, stale);\n        Alert.alert(\'Request declined\', stale.message);\n        return;', '        Alert.alert(\'Request declined\', stale.message);')],
    // The CTO's mutant of round 1: a refusal for a gone connection (6000) narrowed away, so the provider signs.
    ['the refusal narrowed: a gone connection (6000) goes on to sign', providerText.replace(IF_STALE, '      if (stale && stale.code !== 6000) {\n        // Release')],
    ['the refusal narrowed by its sentence', providerText.replace(IF_STALE, '      if (stale && !stale.message.includes(\'connection\')) {\n        // Release')],
    ['stale reassigned to null before the if', providerText.replace(IF_STALE, '      stale = null;\n      if (stale) {\n        // Release')],
    ['the answer dropped after the re-check (stale = (…, null))', providerText.replace(RECHECK, 'stale = (controller.approvalRecheck(item), null);')],
    ['the re-check run on another item (the head of the queue)', providerText.replace(RECHECK, 'stale = controller.approvalRecheck(controller.queue[0] ?? item);')],
    ['an early exit around the refusal (the smart-account path before it)', providerText.replace(IF_STALE, '      if (item.smart) {\n        await approveSmartRequest(item, item.smart, txQuote, messageSigner);\n        return;\n      }\n      if (stale) {\n        // Release')],
    ['the refusal\'s release taken out', providerText.replace('        controller.release(item.key);\n        await controller.decline(item.key, stale);', '        await controller.decline(item.key, stale);')],
    ['the refusal\'s alert taken out', providerText.replace('        Alert.alert(\'Request declined\', stale.message);\n', '')],
    ['the refusal\'s return taken out (it goes on to sign after declining)', providerText.replace('        Alert.alert(\'Request declined\', stale.message);\n        return;', '        Alert.alert(\'Request declined\', stale.message);')],
    ['a further reading of stale after the refusal', providerText.replace('      if (item.smart) {\n        await approveSmartRequest(item, item.smart, txQuote, messageSigner);\n        return;\n      }\n      try {', '      if (item.smart) {\n        await approveSmartRequest(item, item.smart, txQuote, messageSigner);\n        return;\n      }\n      if (stale === undefined) return;\n      try {')],
    ['the catch of a throwing re-check that goes on', providerText.replace('        Alert.alert(\'Not approved\', e instanceof Error ? e.message : String(e));\n        return;\n      }\n      if (stale) {', '        Alert.alert(\'Not approved\', e instanceof Error ? e.message : String(e));\n        stale = null;\n      }\n      if (stale) {')],
  ];
  for (const [what, text] of PROVIDER_MUTANTS) {
    check(`36-44: MUTANT of the provider (${what}) is caught by the order rule`, text !== providerText && !recheckOrderOk(text));
  }
}

console.log('check-wc: WalletConnect Verify (verifyContext, threat-model N-06)');
{
  // Shapes per @walletconnect/types 2.25.0 Verify.Context and sign-client
  // 2.25.0 engine.ts getVerifyContext.
  const vc = (validation, origin, isScam) => ({
    verified: { verifyUrl: 'https://verify.walletconnect.org', validation, origin, ...(isScam === undefined ? {} : { isScam }) },
  });
  const valid = describeVerifyContext(vc('VALID', 'https://app.uniswap.org'), 'https://app.uniswap.org');
  check('VALID → verified, no switch, "origin matches" with the origin', valid.status === 'verified' && !valid.requiresAcknowledgement && /Verified by WalletConnect: origin matches \(https:\/\/app\.uniswap\.org\)/.test(valid.message));
  check('VALID says it is not a safety verdict', /not that the dApp is safe/.test(valid.message));
  const unknown = describeVerifyContext(vc('UNKNOWN', 'https://app.uniswap.org'), 'https://app.uniswap.org');
  check('UNKNOWN → unverified, no switch, self-reported origin NOT presented as evidence', unknown.status === 'unverified' && !unknown.requiresAcknowledgement && unknown.origin === '' && /^UNVERIFIED — the dApp’s origin could not be confirmed/.test(unknown.message));
  const missing = describeVerifyContext(undefined, 'https://x.example');
  check('missing verifyContext → unverified', missing.status === 'unverified');
  const garbage = describeVerifyContext({ verified: 'yes' }, 'https://x.example');
  check('malformed verifyContext → unverified (never verified by accident)', garbage.status === 'unverified');
  const odd = describeVerifyContext(vc('MAYBE', 'https://x.example'), 'https://x.example');
  check('unknown validation string → unverified', odd.status === 'unverified');
  const mismatch = describeVerifyContext(vc('INVALID', 'https://evil.example'), 'https://app.uniswap.org');
  check('INVALID → mismatch with the switch', mismatch.status === 'mismatch' && mismatch.requiresAcknowledgement);
  check('INVALID message names claimed and actual hosts', mismatch.message === 'MISMATCH — the request claims app.uniswap.org but came from evil.example: likely phishing.', mismatch.message);
  const scam = describeVerifyContext(vc('VALID', 'https://drainer.example', true), 'https://drainer.example');
  check('isScam wins even when the origin matches', scam.status === 'scam' && scam.requiresAcknowledgement && /^Flagged as a scam by WalletConnect/.test(scam.message));
  const scamUnknown = describeVerifyContext(vc('UNKNOWN', 'https://drainer.example', true), 'https://drainer.example');
  check('isScam with UNKNOWN validation still flagged', scamUnknown.status === 'scam');
  const notScam = describeVerifyContext(vc('VALID', 'https://a.example', false), 'https://a.example');
  check('isScam false → verified', notScam.status === 'verified');
  check('risk gate: scam blocked until acknowledged', !identityApprovalAllowed(scam, false) && identityApprovalAllowed(scam, true));
  check('risk gate: mismatch blocked until acknowledged', !identityApprovalAllowed(mismatch, false) && identityApprovalAllowed(mismatch, true));
  check('risk gate: verified / unverified never blocked', identityApprovalAllowed(valid, false) && identityApprovalAllowed(unknown, false));
  check('risk gate: an item without identity is not blocked (older queue items)', identityApprovalAllowed(undefined, false));
  check('switch label', catalogEnglish('wc.identity.approveAnyway') === 'I understand the risk — let me approve anyway');

  // Through the controller: the identity is attached to queued items.
  const kit = fakeKit(session('T1', M));
  const ctx = { address: ADDRESS, activeChain: M };
  const ctl = new WcController(kit, () => ctx);
  ctl.attach();
  const prop = proposalWith({}, eip([M]));
  prop.proposer = { metadata: { name: 'Uniswap', url: 'https://app.uniswap.org' } };
  await kit.fire('session_proposal', { id: 700, params: prop, verifyContext: vc('INVALID', 'https://evil.example') });
  await kit.fire('session_request', { ...signReq(70, 'hello'), verifyContext: vc('VALID', 'https://app.example') });
  await kit.fire('session_request', { ...signReq(71, 'scam'), verifyContext: vc('VALID', 'https://app.example', true) });
  await kit.fire('session_request', signReq(72, 'no context'));
  const q = ctl.getSnapshot().queue;
  check('proposal item carries identity (claimed URL = proposer metadata)', q[0]?.identity?.status === 'mismatch' && q[0].identity.claimedUrl === 'https://app.uniswap.org' && /claims app\.uniswap\.org but came from evil\.example/.test(q[0].identity.message));
  check('request item carries identity (claimed URL = session peer metadata)', q[1]?.identity?.status === 'verified' && q[1].identity.claimedUrl === 'https://app.example');
  check('scam-flagged request carries the scam identity', q[2]?.identity?.status === 'scam' && q[2].identity.requiresAcknowledgement);
  check('request without verifyContext → unverified', q[3]?.identity?.status === 'unverified');
  check('identity never auto-declines anything (the user decides)', kit.calls.respond.length === 0 && kit.calls.reject.length === 0 && q.length === 4);

  // UI wiring (source checks; the sheet is React Native and cannot run here).
  const sheet = wcSheetText();
  const glue = readFileSync(new URL('../src/wallet/walletconnect.ts', import.meta.url), 'utf8');
  check('the SDK core is created with telemetryEnabled: false (no init event to pulse.walletconnect.org) and the wallet\'s own storage prefix',
    /new Core\(\{\s*projectId,\s*telemetryEnabled:\s*false,\s*customStoragePrefix:\s*storagePrefix\s*\}\)/.test(glue));

  // Duress wallet (docs/DURESS_WALLET.md section 5.2): one SDK client per
  // wallet. @walletconnect/core 2.25.0 puts customStoragePrefix into every
  // key it stores (src/core.ts:99; controllers/store.ts:77–78 and the
  // others), so the decoy's client never reads the real wallet's sessions.
  const PRIMARY = { id: 'primary', keyPrefix: null };
  const DECOY = { id: 'second', keyPrefix: 'w2' };
  check('the SDK storage prefix: none for the primary wallet (its stored sessions keep their keys), the profile prefix for the second',
    wcStoragePrefixFor(PRIMARY) === undefined && wcStoragePrefixFor(DECOY) === 'w2');
  const made = [];
  const relayLog = [];
  const cache = createWcClientCache(async (projectId, prefix) => {
    const name = `client-${made.length}-${prefix ?? 'primary'}`;
    made.push({ projectId, prefix });
    if (projectId === 'fails') throw new Error('no network');
    return {
      client: { name },
      relay: { transportClose: async () => { relayLog.push(`close ${name}`); }, transportOpen: async () => { relayLog.push(`open ${name}`); } },
    };
  });
  const [p1, p2] = await Promise.all([cache.get('pid', PRIMARY), cache.get('pid', PRIMARY)]);
  check('one client per wallet: two callers in the same tick share it (one SDK init), with no storage prefix', p1 === p2 && made.length === 1 && made[0].prefix === undefined);
  const d1 = await cache.get('pid', DECOY);
  check('the second wallet gets its OWN client, created with its prefix, and the first wallet\'s relay connection is closed',
    d1 !== p1 && made.length === 2 && made[1].prefix === 'w2' && relayLog.join('|') === `close ${p1.name}`);
  relayLog.length = 0;
  const p3 = await cache.get('pid', PRIMARY);
  check('back to the first wallet: the same client again (no new init), its relay reopened, the second one\'s closed',
    p3 === p1 && made.length === 2 && relayLog.includes(`open ${p1.name}`) && relayLog.includes(`close ${d1.name}`) && relayLog.length === 2);
  relayLog.length = 0;
  await cache.follow(PRIMARY);
  check('following the wallet already open changes nothing', relayLog.length === 0);
  const other = await cache.get('pid-2', DECOY).then(() => null, (e) => e);
  check('a different project id after a start still needs a restart (the old sentence)',
    other?.message === 'WalletConnect was already started with a different project id. Restart the app to apply the new one.');
  const failing = createWcClientCache(async (projectId) => {
    if (projectId === 'bad') throw new Error('no network');
    return { client: { ok: true }, relay: null };
  });
  const firstTry = await failing.get('bad', PRIMARY).then(() => null, (e) => e);
  check('a failed init is not cached (a retry with another id can start)', firstTry?.message === 'no network' && failing.size() === 0 && (await failing.get('good', PRIMARY)).ok === true);
  // The wallet provider: WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const walletCtx = walletProviderText();
  check('WalletContext moves WalletConnect to the opened wallet when the PIN opens another one',
    /setActiveStoreProfile\(profile\);\n(?:\s*\/\/[^\n]*\n)*\s*void walletConnectFollowProfile\(profile\);/.test(walletCtx));
  check('initWalletConnect asks the cache for the OPEN wallet\'s client', /return wcClients\.get\(projectId, activeStoreProfile\(\)\);/.test(glue));
  const provider = readFileSync(new URL('../src/wallet/WalletConnectContext.tsx', import.meta.url), 'utf8');
  // Phase 20 item 3: every smart-account completion path (eth_sendTransaction,
  // wallet_sendCalls, the ERC-7715 install) names where it came from, so the
  // pending registry says "requested by an app …" and where to retry.
  check('WalletConnect / browser: all three sendAa calls pass aaSentMetaFor(item.event.topic)',
    (provider.match(/sendAa\(bundle, signer, (?:quote|q), aaSentMetaFor\(item\.event\.topic\)\)/g) ?? []).length === 3 &&
      !/sendAa\(bundle, signer, (?:quote|q)\)/.test(provider));
  check("…browser: topics are 'browser', everything else 'walletconnect'",
    /function aaSentMetaFor\(topic: string\): AaSendMeta \{\s*return \{ kind: isBrowserTopic\(topic\) \? 'browser' : 'walletconnect' \};\s*\}/.test(provider));
  check('sheet renders the identity banner for every item', /<IdentityBanner identity=\{item\.identity\}/.test(sheet));
  // Both are the shared consent row (src/ui/ConsentSwitchRow.tsx; the simulation override is SimulationOverride, which
  // draws it) in the same shared look; check-ui-pieces.mjs draws them against what the sheet drew before.
  const samePattern = (src) => /requiresAcknowledgement \? \(\s*<ConsentSwitchRow\s+look=\{consentSwitchLooks\.standard\}\s+theme=\{theme\}\s+value=\{acknowledged\}\s+onValueChange=\{setAcknowledged\}/.test(src) &&
    /<SimulationOverride\s+look=\{consentSwitchLooks\.standard\}\s+theme=\{theme\}\s+value=\{overrideSimulation\}\s+onValueChange=\{setOverrideSimulation\}/.test(src);
  check('sheet: the risk switch is the same Switch pattern as the simulation override', samePattern(sheet));
  check('…mutant caught: the risk switch in a look of its own', !samePattern(sheet.replace('look={consentSwitchLooks.standard}\n          theme={theme}\n          value={acknowledged}', 'look={IDENTITY_LOOK}\n          theme={theme}\n          value={acknowledged}')));
  const approveButtons = [
    /disabled=\{smart === undefined \|\| approveLocked\}/,
    // Slice p33-25b: the approving buttons are ApproveButton, which hands `disabled` to Button untouched.
    /<ApproveButton frame=\{frame\} title="Sign" onPress=\{onApprove\} disabled=\{approveLocked\} \/>[\s\S]*<ApproveButton frame=\{frame\} title="Sign" onPress=\{onApprove\} disabled=\{approveLocked\} \/>/,
    /disabled=\{approveBlocked \|\| approveLocked\}/,
    /onPress=\{onApprove\} disabled=\{!ready \|\| approveLocked\} \/>\s*<Button title="Reject"/,
    /title="Grant & install" onPress=\{onApprove\} disabled=\{!ready \|\| approveLocked\}/,
  ];
  check('sheet: every approve button (connect, sign ×2, send, smart send, grant) honours the switch', approveButtons.every((r) => r.test(sheet)));
  check('sheet: the switch resets for each new item', /if \(identityKey !== item\.key\) \{\s*setIdentityKey\(item\.key\);\s*setIdentityAck\(false\);/.test(sheet));
  check('provider re-checks the switch before acting (defense in depth)', /if \(!identityApprovalAllowed\(item\.identity, identityAcknowledged\)\) return;/.test(provider));
  // The handler's promise is returned (not voided) so the sheet can re-quote
  // a smart-account request whose attempt left it on the sheet.
  check('provider passes the switch state through', /onApprove: \(q, o, c, signer, ack, step\) => onApprove\(head, q, o, c, signer, ack, step\),/.test(provider));
}


console.log('check-wc: Sign-In with Ethereum on the approval sheet (EIP-4361, phase 11 item 3)');
{
  const vc = (validation, origin) => ({ verified: { verifyUrl: 'https://verify.walletconnect.org', validation, origin } });
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const siwe = ({ domain = 'app.example', address = ADDRESS, chainId = 1, exp = now + 600_000 } = {}) =>
    `${domain} wants you to sign in with your Ethereum account:\n${address}\n\nLog in to Example\n\n` +
    `URI: https://${domain}/login\nVersion: 1\nChain ID: ${chainId}\nNonce: n0nce12345\nIssued At: ${iso(now - 60_000)}` +
    `\nExpiration Time: ${iso(exp)}`;
  const kit = fakeKit(session('T1', M)); // peer metadata url = https://app.example
  const ctx = { address: ADDRESS, activeChain: M };
  const ctl = new WcController(kit, () => ctx);
  ctl.attach();
  const texts = [
    siwe(),
    siwe({ domain: 'bank.example' }),
    siwe(),
    siwe({ chainId: 11155111, exp: now - 60_000 }),
    `bank.example wants you to sign in with your Ethereum account — click to claim`,
    'hello',
  ];
  await kit.fire('session_request', { ...signReq(900, texts[0]), verifyContext: vc('VALID', 'https://app.example') });
  await kit.fire('session_request', { ...signReq(901, texts[1]), verifyContext: vc('VALID', 'https://app.example') });
  await kit.fire('session_request', { ...signReq(902, texts[2]), verifyContext: vc('INVALID', 'https://evil.example') });
  await kit.fire('session_request', signReq(903, texts[3]));
  await kit.fire('session_request', signReq(904, texts[4]));
  await kit.fire('session_request', signReq(905, texts[5]));
  const q = ctl.getSnapshot().queue;
  check('SIWE requests are queued like any personal_sign — never auto-declined, even with warnings', q.length === 6 && kit.calls.respond.length === 0 && kit.calls.reject.length === 0);
  check('digest unchanged: every queued SIWE digest = ethers.hashMessage(text)', q.every((it, i) => toHex(it.parsed.digest) === ethers.hashMessage(texts[i])));
  const states = q.map((it) => siweSheetState(it, now));
  check('matching verified origin → SIWE card, title "Sign in to app.example", no warnings', states[0].kind === 'siwe' && states[0].summary.title === 'Sign in to app.example' && states[0].summary.warnings.length === 0);
  check('  card rows carry the account, chain, statement, URI and nonce', states[0].kind === 'siwe' && ['Account', 'Network', 'Statement', 'URI', 'Nonce'].every((l) => states[0].summary.rows.some((r) => r.label === l)) && states[0].summary.rows.find((r) => r.label === 'Network').value === 'Ethereum mainnet (chain ID 1)');
  check('domain ≠ verified origin → domain warning on the sheet', states[1].kind === 'siwe' && /for bank\.example, but the request came from app\.example \(confirmed by WalletConnect\)/.test(states[1].summary.warnings[0] ?? ''));
  check('Verify mismatch → bound against the ATTESTED origin (evil.example), not the claim', states[2].kind === 'siwe' && /came from evil\.example \(confirmed by WalletConnect\)/.test(states[2].summary.warnings[0] ?? ''));
  check('no verifyContext → bound against the session metadata URL (labelled self-reported; matches → note only)', siweOriginFor(q[3].identity)?.source === 'metadata' && states[3].kind === 'siwe' && !states[3].summary.warnings.some((w) => /request came from/.test(w)));
  check('  … and chain + expiry warnings still raised', states[3].kind === 'siwe' && states[3].summary.warnings.length === 2 && /Ethereum Sepolia/.test(states[3].summary.warnings[0]) && /expired/.test(states[3].summary.warnings[1]));
  check('imitation of the sign-in phrase → malformed warning', states[4].kind === 'malformed' && /does not follow the Sign-In with Ethereum format/.test(states[4].warnings[0]));
  check('ordinary message → no card', states[5].kind === 'none');
  const smartState = siweSheetState({ ...q[0], smart: { address: ADDRESS } }, now);
  // Gate (coordinator decision on the EIP-4361 MUST-reject): a site mismatch
  // or userinfo@ domain puts Sign behind the existing risk switch, through the
  // item's identity verdict; other SIWE warnings stay informational.
  check('matching sign-in: not gated', !q[0].identity.requiresAcknowledgement && q[0].identity.siweGate === undefined && identityApprovalAllowed(q[0].identity, false));
  check('domain ≠ verified origin: GATED (status stays verified, reason attached)', q[1].identity.status === 'verified' && q[1].identity.requiresAcknowledgement && /This sign-in is for bank\.example, not the site that asked for it/.test(q[1].identity.siweGate ?? ''));
  check('  Sign disabled until acknowledged, allowed once acknowledged', !identityApprovalAllowed(q[1].identity, false) && identityApprovalAllowed(q[1].identity, true));
  check('Verify mismatch + SIWE for the claimed site: gated (attested origin differs)', q[2].identity.requiresAcknowledgement && q[2].identity.siweGate !== undefined);
  check('chain + expiry warnings only: NOT gated', !q[3].identity.requiresAcknowledgement);
  check('malformed imitation and plain messages: NOT gated', !q[4].identity.requiresAcknowledgement && !q[5].identity.requiresAcknowledgement);
  const more = [
    ['scheme mismatch', siwe().replace('app.example wants', 'http://app.example wants'), vc('VALID', 'https://app.example')],
    ['port mismatch', siwe({ domain: 'app.example:8443' }), vc('VALID', 'https://app.example')],
    ['userinfo@ domain', siwe().replace('app.example wants', 'login@app.example wants'), vc('VALID', 'https://app.example')],
    ['domain ≠ metadata URL (no Verify answer)', siwe({ domain: 'other.example' }), undefined],
  ];
  let id = 910;
  for (const [name, text, verifyContext] of more) {
    await kit.fire('session_request', { ...signReq(id, text), ...(verifyContext ? { verifyContext } : {}) });
    const it = ctl.getSnapshot().queue.find((x) => x.key === `r:${id}`);
    check(`${name}: queued (not declined) and GATED`, it !== undefined && it.identity.requiresAcknowledgement && typeof it.identity.siweGate === 'string' && !identityApprovalAllowed(it.identity, false));
    id += 1;
  }
  check('still nothing auto-declined (no response or rejection sent)', kit.calls.respond.length === 0 && kit.calls.reject.length === 0);
  {
    // Acknowledged → signs exactly as before (provider path re-enacted: the
    // re-check, then signDigest over the unchanged EIP-191 digest).
    // Arrival order: answer the head (r:900, ungated) first, as the user would.
    const head = ctl.begin('r:900');
    await respondApproved(kit, head.event.topic, head.event.id, signDigest(account, head.parsed.digest));
    ctl.complete('r:900');
    const item = ctl.begin('r:901');
    check('acknowledged gated item can be claimed and passes the provider re-check', item !== null && identityApprovalAllowed(item.identity, true));
    const sig = signDigest(account, item.parsed.digest);
    await respondApproved(kit, item.event.topic, item.event.id, sig);
    ctl.complete('r:901');
    check('  digest unchanged (= ethers.hashMessage) and the signature recovers the session account', toHex(item.parsed.digest) === ethers.hashMessage(texts[1]) && ethers.verifyMessage(texts[1], kit.calls.respond.at(-1).response.result) === ADDRESS);
  }
  const providerSrc = readFileSync(new URL('../src/wallet/WalletConnectContext.tsx', import.meta.url), 'utf8');
  const iGate = providerSrc.indexOf('if (!identityApprovalAllowed(item.identity, identityAcknowledged)) return;');
  const iAuth = providerSrc.indexOf('requireLocalAuth(', iGate);
  const iSignDigest = providerSrc.indexOf('signDigest(signer, digest)');
  check('provider: the identity re-check (which now carries the SIWE gate) runs before auth and before signing', iGate > 0 && iAuth > iGate && iSignDigest > iGate);
  const ctlSrc = readFileSync(new URL('../src/wallet/wc-controller.ts', import.meta.url), 'utf8');
  check('controller: queued request identity = applySiweGate(identity, siweSheetState(...))', /identity: applySiweGate\(identity, siwe\)/.test(ctlSrc));
  const sheetSrc = wcSheetText();
  check('sheet: the gate reason is shown with the risk switch', /\{identity\.siweGate \? <WarningBox>\{identity\.siweGate\}<\/WarningBox> : null\}/.test(sheetSrc));
  check('smart-account session → the ERC-1271 / ERC-6492 note on the card', smartState.kind === 'siwe' && smartState.summary.notes.some((n) => /ERC-1271 smart-account signature \(ERC-6492-wrapped/.test(n)));
  check('non-personal_sign items → no card', siweSheetState({ parsed: { kind: 'typed_data' }, address: ADDRESS, chain: M, smart: null }, now).kind === 'none');
  check('siweOriginFor: verified → verify source; scam / unverified → metadata', siweOriginFor({ status: 'verified', origin: 'https://a.example', claimedUrl: 'https://b.example' })?.source === 'verify' && siweOriginFor({ status: 'scam', origin: 'https://a.example', claimedUrl: 'https://b.example' })?.url === 'https://b.example' && siweOriginFor(undefined) === null);

  const sheet = wcSheetText();
  check('sheet: personal_sign renders PersonalSignBody, which computes siweSheetState and the card', /<PersonalSignBody\b/.test(sheet) && /siweSheetState\(\{ parsed, identity: item\.identity/.test(sheet) && /<SiweSummaryCard state=\{siwe\}/.test(sheet));
  check('sheet: the exact message stays visible below the card', /Message \(exactly what is signed\)/.test(sheet));
  check('sheet: the Sign button depends only on the risk switch (which carries the SIWE gate), never on the card itself', !/disabled=\{[^}]*siwe/.test(sheet));
}


seed.fill(0);

console.log('');
console.log('check-wc: layer 1 data fee line on the transaction sheet (OP-stack, phase 13 item 4)');
{
  const fmt = (wei) => `${wei} wei`;
  check('no OP-stack fees (mainnet, Sepolia): no lines', wcOpStackFeeLines(undefined, fmt) === null);
  const lines = wcOpStackFeeLines({ l1DataFeeEstimate: 6n, l1DataFee: 9n, operatorFee: 0n, unsignedTxBytes: 100 }, fmt);
  check('Base: "Layer 1 data fee (estimate)" = the reserve (same label as the Send screen), no operator row when it is 0',
    lines.rows.length === 1 && lines.rows[0].label === 'Layer 1 data fee (estimate)' && lines.rows[0].value === '9 wei');
  check('…the note names the oracle estimate, the 50% reserve and that it is inside the fee and total',
    lines.note === "This is a layer-2 network: every transaction also pays for publishing its data on Ethereum. The network's fee oracle estimates 6 wei for this transaction; 50% more is reserved because this fee follows Ethereum's fees and cannot be capped. It is included in the max network fee and the total.");
  const withOp = wcOpStackFeeLines({ l1DataFeeEstimate: 6n, l1DataFee: 9n, operatorFee: 4n, unsignedTxBytes: 100 }, fmt);
  check('a non-zero operator fee gets its own row', withOp.rows.length === 2 && withOp.rows[1].label === 'Operator fee (worst case)' && withOp.rows[1].value === '4 wei');
  const sheetSrc = wcSheetText();
  check('the sheet renders the lines from the EOA quote between the max fee and the total',
    /wcOpStackFeeLines\(txQuote\.quote\.opStack,/.test(sheetSrc) &&
      sheetSrc.indexOf('{opStackLines ? (') > sheetSrc.indexOf('label="Max network fee"') &&
      sheetSrc.indexOf('{opStackLines ? (') < sheetSrc.indexOf('label="Total (worst case)"'));
  check('no unreasoned eslint-disable comments left in the sheet', !/eslint-disable/.test(sheetSrc));
}

console.log('');
console.log('check-wc: the sent view after a dApp transaction, batch or browser transaction (phase 18 polish)');
{
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const sentUrl = new URL('../src/wallet/wc-sent.ts', import.meta.url);
  const sentSrc = readFileSync(sentUrl, 'utf8');
  const realSent = await import(sentUrl.href);
  const mutantDir = new URL(`./.mutants-wc-sent-${process.pid}/`, import.meta.url);
  process.on('exit', () => rmSync(mutantDir, { recursive: true, force: true }));
  let mutantNo = 0;
  const sentMutant = async (from, to) => {
    if (!sentSrc.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    mkdirSync(mutantDir, { recursive: true });
    mutantNo += 1;
    const file = join(mutantDir.pathname, `m${mutantNo}-wc-sent.ts`);
    // wc-sent.ts imports ./broadcast-outcome.ts (the bounded-broadcast
    // follow-ups); the copy lives two levels below src/wallet.
    writeFileSync(file, sentSrc.replace(from, to).replace("from './broadcast-outcome.ts'", "from '../../src/wallet/broadcast-outcome.ts'"));
    return import(pathToFileURL(file).href);
  };

  // Behaviour of the ordering helper with fakes: the dApp's answer is
  // awaited first; the view is shown only after it settled and after the
  // queue item was completed; a failed reply still completes and shows the
  // view with the not-notified wording.
  const orderOf = async (mod, respondOk) => {
    const log = [];
    let release;
    const answered = new Promise((r) => { release = r; });
    const run = mod.answerDappThenShow({
      respond: async () => {
        log.push('respond:start');
        await answered;
        log.push('respond:end');
        if (!respondOk) throw new Error('relay down');
      },
      complete: () => log.push('complete'),
      show: (notified) => log.push(`show:${notified}`),
    });
    await Promise.resolve();
    const beforeAnswer = [...log];
    release();
    const result = await run;
    return { log, beforeAnswer, result };
  };
  const ok = await orderOf(realSent, true);
  check('answered dApp: nothing is shown or completed while the answer is in flight', ok.beforeAnswer.join() === 'respond:start');
  check('answered dApp: respond → complete → show(true), resolves true', ok.log.join() === 'respond:start,respond:end,complete,show:true' && ok.result === true);
  const bad = await orderOf(realSent, false);
  check('failed reply: still completed, then show(false) (a failed reply is not a failed send)', bad.log.join() === 'respond:start,respond:end,complete,show:false' && bad.result === false);
  const early = await sentMutant('  let notified = true;\n  try {', '  steps.show(true);\n  let notified = true;\n  try {');
  check('mutant caught: a helper that shows the view before the dApp is answered', (await orderOf(early, true)).beforeAnswer.join() !== 'respond:start');
  const noComplete = await sentMutant('  steps.complete();\n', '');
  check('mutant caught: a helper that never completes the queue item', !(await orderOf(noComplete, true)).log.includes('complete'));

  // The view's content per path (exact strings).
  const S = realSent;
  const base = { key: 'r:7', dappName: 'app.uniswap.org', network: 'eip155:11155111' };
  const TX = `0x${'ab'.repeat(32)}`;
  const OP = `0x${'cd'.repeat(32)}`;
  const eoa = S.wcSentResult({ ...base, kind: 'eoa-transaction', txid: TX, userOpHash: null, dappNotified: true });
  check('regular account: "Transaction sent", the transaction hash, no UserOperation, no receipt line, no detail',
    eoa.title === 'Transaction sent' && eoa.txid === TX && eoa.userOpHash === null && eoa.receiptState === undefined && eoa.detail === null && eoa.network === 'eip155:11155111');
  const eoaBad = S.wcSentResult({ ...base, kind: 'eoa-transaction', txid: TX, userOpHash: null, dappNotified: false });
  check('regular account, reply failed: the not-notified title and sentence are kept on the view',
    eoaBad.title === 'Transaction sent, dApp not notified' &&
      eoaBad.detail === 'The transaction was broadcast, but the reply to the dApp failed. The dApp may not show it; check the transaction in a block explorer before retrying anything.');
  const smart = S.wcSentResult({ ...base, kind: 'smart-transaction', txid: TX, userOpHash: OP, dappNotified: true, success: true });
  check('smart account: both hashes, receipt found with its success flag',
    smart.title === 'Transaction sent' && smart.txid === TX && smart.userOpHash === OP && smart.receiptState === 'found' && smart.success === true);
  const smartBad = S.wcSentResult({ ...base, kind: 'smart-transaction', txid: TX, userOpHash: OP, dappNotified: false, success: true });
  check('smart account, reply failed: not-notified title and sentence',
    smartBad.title === 'Transaction sent, dApp not notified' &&
      smartBad.detail === 'The operation was included, but the reply to the dApp failed. The dApp may not show it; check the transaction in a block explorer before retrying anything.');
  const batch = S.wcSentResult({ ...base, kind: 'batch', txid: null, userOpHash: OP, dappNotified: true });
  check('batch: "Batch sent to the bundler", UserOperation hash first, no transaction yet, receipt pending',
    batch.title === 'Batch sent to the bundler' && batch.userOpHash === OP && batch.txid === null && batch.receiptState === 'pending' && batch.detail === null);
  const batchBad = S.wcSentResult({ ...base, kind: 'batch', txid: null, userOpHash: OP, dappNotified: false });
  check('batch, reply failed: not-notified title and sentence',
    batchBad.title === 'Batch sent, dApp not notified' &&
      batchBad.detail === 'The operation was submitted, but the reply to the dApp failed. Check it in an ERC-4337 explorer before retrying anything.');
  const late = S.wcSentResult({ ...base, kind: 'not-included', txid: null, userOpHash: OP, dappNotified: true });
  check('not included in two minutes: its title and sentence, UserOperation hash only, nothing awaited',
    late.title === 'Submitted, not yet included' && late.txid === null && late.userOpHash === OP && late.receiptState === undefined &&
      late.detail === 'The bundler accepted the operation, but it was not included within two minutes, so the dApp was told no transaction hash is available yet. Look the UserOperation hash up in an ERC-4337 explorer before retrying anything.');

  // The bounded-broadcast follow-ups: an OPEN outcome (no answer in time, an
  // HTTP 5xx, a dropped connection) is completed like an accepted send — the
  // dApp gets the hash the device computed before the broadcast (or the batch
  // id), first; then the queue item completes (it is NOT released back to the
  // queue, where a second approval could send twice); then the view says the
  // outcome is unknown. Real send.ts sendEvm through the engine's real
  // httpTransport over a fetch that answers HTTP 502, the real sentOrOpen /
  // answerDappThenShow / wcSentResult, and a fake client and queue that record
  // the order.
  {
    const { ethers } = await import('ethers');
    const sendMod = await import('../src/wallet/send.ts');
    const bcast = await import('../src/wallet/broadcast-outcome.ts');
    const seedW = mnemonicToSeed('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
    const signerW = evmKeyProvider.deriveAccount(seedW, 0, 0);
    seedW.fill(0);
    const memW = () => {
      const map = new Map();
      return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
    };
    sendMod.setPendingRecordStore(memW());
    let rawSent = null;
    const savedFetchW = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      const { method, params } = JSON.parse(init.body);
      if (method === 'eth_sendRawTransaction') rawSent = params[0];
      return { ok: false, status: 502, json: async () => ({}) };
    };
    const quoteW = {
      kind: 'evm', to: `0x${'69'.repeat(20)}`, amount: 1n, balance: 10n ** 18n, nonce: 77n, chainId: 11155111n, gasLimit: 21_000n,
      maxFeePerGas: 2n, maxPriorityFeePerGas: 1n, fee: 42_000n, total: 42_001n, simulation: { ok: true, returnData: '0x' },
    };
    const log = [];
    let released = false;
    const fakeClient = { respond: async (result) => void log.push(`respond:${result}`) };
    const queue = { complete: () => log.push('complete'), release: () => (released = true) };
    let view = null;
    let thrown = null;
    try {
      const eoaSent = await S.sentOrOpen(() => sendMod.sendEvm('https://node.example', signerW, quoteW, null), 'tx');
      const broadcast = eoaSent.open ? { txid: eoaSent.open.hash } : eoaSent.value;
      await S.answerDappThenShow({
        respond: () => fakeClient.respond(broadcast.txid),
        complete: () => queue.complete(),
        show: (dappNotified) => {
          log.push('show');
          view = S.wcSentResult({ ...base, kind: 'eoa-transaction', txid: broadcast.txid, userOpHash: null, dappNotified, open: eoaSent.open });
        },
      });
    } catch (e) {
      thrown = e;
      queue.release();
    } finally {
      globalThis.fetch = savedFetchW;
      sendMod.setPendingRecordStore(null);
    }
    const deviceHash = rawSent ? ethers.Transaction.from(rawSent).hash.toLowerCase() : '#';
    check('open outcome (HTTP 502) on a dApp\'s eth_sendTransaction: the dApp is answered with the hash computed on the device, then the item completes, then the view shows',
      thrown === null && log.join() === `respond:${deviceHash},complete,show`, `${log.join()} ${thrown?.message ?? ''}`);
    check('…the request is NOT released back to the queue (a second approval could send twice)', released === false);
    check('…the view: "Submitted, outcome unknown", the open sentence for a listed transaction, then what the dApp was told, the hash kept, not a success colour',
      view?.title === 'Submitted, outcome unknown' && view.outcomeUnknown === true && view.txid === deviceHash &&
        view.detail === `${catalogEnglish('broadcast.tx.open', { poll: 15 })} ${S.WC_OPEN_TX_ANSWERED}` && !/not sent|nothing was sent/i.test(view.detail));
    check('…the not-notified variant names the failed reply too',
      S.wcSentResult({ ...base, kind: 'eoa-transaction', txid: TX, userOpHash: null, dappNotified: false, open: { kind: 'tx', hash: TX, recorded: true, reason: 'timeout' } }).detail ===
        `${catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 })} ${S.WC_OPEN_TX_ANSWERED} ${S.WC_OPEN_NOT_NOTIFIED}`);
    const openOp = { kind: 'userop', hash: OP, recorded: true, reason: 'connection' };
    const batchOpen = S.wcSentResult({ ...base, kind: 'batch', txid: null, userOpHash: OP, dappNotified: true, open: openOp });
    check('…a batch with an open outcome: the same title, the operation sentence and the batch-id sentence, the receipt still awaited',
      batchOpen.title === 'Submitted, outcome unknown' && batchOpen.receiptState === 'pending' && batchOpen.detail === `${catalogEnglish('broadcast.userop.open')} ${S.WC_OPEN_BATCH_ANSWERED}`);
    const lateOpen = S.wcSentResult({ ...base, kind: 'not-included', txid: null, userOpHash: OP, dappNotified: true, open: openOp });
    check('…a smart-account transaction with no receipt in two minutes: never "The bundler accepted the operation"',
      lateOpen.title === 'Submitted, outcome unknown' && lateOpen.detail === `${catalogEnglish('broadcast.userop.open')} ${S.WC_OPEN_NOT_INCLUDED}` && !/accepted the operation/.test(lateOpen.detail));
    check('…a receipt found means it was included: the ordinary "Transaction sent" view, whatever the open flag',
      S.wcSentResult({ ...base, kind: 'smart-transaction', txid: TX, userOpHash: OP, dappNotified: true, success: true, open: openOp }).title === 'Transaction sent');
    check('…without an open outcome every view is exactly as before (the same objects as above)',
      JSON.stringify(S.wcSentResult({ ...base, kind: 'eoa-transaction', txid: TX, userOpHash: null, dappNotified: true, open: null })) === JSON.stringify(eoa));
    // sentOrOpen: only the app's wrapper of the right kind with a 32-byte hash; every other error goes the old way.
    const refused = new Error('RPC error -32000: nonce too low (eth_sendRawTransaction)');
    check('sentOrOpen: a definite refusal is thrown unchanged (the old path releases the item with its error)',
      (await S.sentOrOpen(async () => { throw refused; }, 'tx').then(() => null, (e) => e)) === refused);
    check('…a wrapper of the other kind, or without a usable hash, is not taken as open',
      S.openBroadcastOf({ name: 'BroadcastOutcomeUnknownError', kind: 'userop', hash: TX, recorded: true }, 'tx') === null &&
        S.openBroadcastOf({ name: 'BroadcastOutcomeUnknownError', kind: 'tx', hash: '0x12', recorded: true }, 'tx') === null &&
        S.openBroadcastOf({ name: 'BroadcastTimeoutError' }, 'tx') === null);
    check('…an accepted send passes through with open null', (await S.sentOrOpen(async () => ({ txid: TX }), 'tx')).open === null);
    const rethrowAll = await sentMutant('    const open = openBroadcastOf(error, kind);\n    if (!open) throw error;', '    throw error;');
    check('mutant caught: a sentOrOpen that treats an open outcome as an error (the item would go back to the queue)',
      (await rethrowAll.sentOrOpen(async () => { throw Object.assign(new Error('x'), { name: 'BroadcastOutcomeUnknownError', kind: 'tx', hash: TX, recorded: true }); }, 'tx').then(() => 'ok', () => 'threw')) === 'threw');
  }

  // The bundle hash arrives later (the batch path): only the same view gains it.
  const linked = S.withSentReceipt(batch, 'r:7', { kind: 'found', success: true, txHash: TX });
  check('batch receipt: the same view gains the bundle transaction hash (so the note field links its note)', linked.txid === TX && linked.userOpHash === OP && linked.receiptState === 'found' && linked.success === true);
  check('batch receipt for another request (the user already pressed Done and a new view shows): unchanged',
    S.withSentReceipt(eoa, 'r:7', { kind: 'found', success: true, txHash: TX }) === eoa &&
      S.withSentReceipt({ ...batch, key: 'r:8' }, 'r:7', { kind: 'found', success: true, txHash: TX }).txid === null &&
      S.withSentReceipt(null, 'r:7', { kind: 'timeout' }) === null);
  check('batch wait ended without a receipt: "timeout", no transaction hash', S.withSentReceipt(batch, 'r:7', { kind: 'timeout' }).receiptState === 'timeout' && S.withSentReceipt(batch, 'r:7', { kind: 'timeout' }).txid === null);
  check('the view\'s receipt sentences', catalogEnglish('wc.sent.waitingReceipt') === 'Waiting for the UserOperation receipt. The bundle transaction appears here once the operation is included.' &&
    catalogEnglish('send.aa.noReceipt') === 'No receipt yet. The operation may still be included — keep the UserOperation hash above to look it up later.' &&
    catalogEnglish('send.aa.reverted') === 'The bundler reports the operation was included but reverted on-chain. The gas was still charged to the smart account.');

  // Wiring in the provider (React Native; source checks).
  const provider = readFileSync(new URL('../src/wallet/WalletConnectContext.tsx', import.meta.url), 'utf8');
  const sheetSrc = wcSheetText();
  const wcHostSrc = readFileSync(new URL('../src/components/WcSheetHost.tsx', import.meta.url), 'utf8');
  /** Every completion path: the dApp answer comes first and the view is shown from the helper's show step (or, for the not-included path, after the rejection was sent and the item completed). */
  const wiringOk = (src) => {
    const blocks = src.split('await answerDappThenShow({').slice(1).map((b) => b.slice(0, b.indexOf('\n        });') + 1 || 1200));
    const kinds = ['batch', 'smart-transaction', 'eoa-transaction'];
    const perKind = kinds.every((kind) => blocks.some((b) => {
      const r = b.indexOf('respond: () => respondApproved(composite, item.event.topic, item.event.id,');
      const c = b.indexOf('complete: () => controller.complete(item.key)');
      const v = b.indexOf(`kind: '${kind}'`);
      return r >= 0 && c > r && v > c && b.includes('network: item.chain,') && b.includes('setSent(');
    }));
    const lateStart = src.indexOf("message:\n              `Submitted as UserOperation ${userOpHash}, but no transaction hash was ` +");
    const late = lateStart < 0 ? '' : src.slice(lateStart, src.indexOf('return;', lateStart));
    const lateOk = late.indexOf('controller.complete(item.key);') > 0 && late.indexOf("kind: 'not-included'") > late.indexOf('controller.complete(item.key);');
    return blocks.length === 3 && perKind && lateOk;
  };
  check('provider: transaction (regular and smart account), batch and the not-included operation each show the sent view after the dApp is answered and the item completed', wiringOk(provider));
  check('provider: the batch view learns the bundle hash later (receipt wait AFTER the answer, matched by the item key)',
    /await answerDappThenShow\(\{[\s\S]{0,900}kind: 'batch'[\s\S]{0,400}\}\);\s*\/\/[^\n]*\n[\s\S]{0,200}void waitForAaReceipt\(bundle, userOpHash, \{ timeoutMs: 120_000, pollMs: 3_000 \}\)\.then\(\s*\(\{ summary \}\) =>\s*setSent\(\(prev\) =>\s*withSentReceipt\(prev, item\.key,/.test(provider));
  check('provider: the view is rendered (before the next sheet) with Done clearing it',
    // The provider chooses the sent view first and hands it to its host (src/components/WcSheetHost.tsx), which draws it.
    provider.includes("const overlay: WcSheetHostOverlay | null = sentShown\n    ? { kind: 'sent', result: sentShown, onDone: onSentDone }\n    : head\n") &&
      provider.indexOf("kind: 'sent'") < provider.indexOf("kind: 'request'") &&
      provider.includes('const onSentDone = useCallback(() => setSent(null), []);') &&
      wcHostSrc.includes("overlay.kind === 'sent' ? (\n        <WcSentView key={overlay.result.key} result={overlay.result} onDone={overlay.onDone} />\n      ) : (\n        <WcApprovalSheet key={overlay.sheet.item.key} {...overlay.sheet} />"));
  check('provider: the browser shares the paths (one onApprove for WalletConnect and in-app browser items)', /onApprove: \(q, o, c, signer, ack, step\) => onApprove\(head, q, o, c, signer, ack, step\),/.test(provider));
  const alertsGone = (src) =>
    !/Alert\.alert\(\s*'Transaction sent/.test(src) &&
    !/Alert\.alert\(\s*'Batch sent/.test(src) &&
    !/Alert\.alert\(\s*'Submitted, not yet included'/.test(src);
  check('provider: the "Transaction sent", "Batch sent to the bundler", "… dApp not notified" and "Submitted, not yet included" alerts are gone', alertsGone(provider));
  check('the sent view renders the note field and the receipt lines', /<TransactionNoteField\s+key=\{result\.key\}/.test(sheetSrc) &&
    sheetSrc.includes("{t('wc.sent.waitingReceipt')}") && sheetSrc.includes("{t('send.aa.noReceipt')}") && sheetSrc.includes("<WarningBox>{t('send.aa.reverted')}</WarningBox>"));
  /** The controller's name for a topic it does not know is the sent view's fallback constant. */
  const realControllerFallback = () => {
    const controllerSrc = readFileSync(new URL('../src/wallet/wc-controller.ts', import.meta.url), 'utf8');
    return controllerSrc.includes('return this.sessions.find((s) => s.topic === topic)?.name ?? WC_UNKNOWN_DAPP_NAME;');
  };
  // Phase 32, slice p32-7e (pass p32-7d's finding 2, "Sent for A dApp."):
  // each send path reads the dApp's name before it sends, because the dApp
  // may end its connection while the send and the wait run, and the name is
  // then no longer in the controller's list of sessions.
  const nameBeforeSendOk = (src) =>
    [
      ['const batchDapp = controller.dappName(item.event.topic);', 'const batchSent = await sentOrOpen('],
      ['const txDapp = controller.dappName(item.event.topic);', 'const txSent = await sentOrOpen('],
      ['const eoaDapp = controller.dappName(item.event.topic);', 'const eoaSent = await sentOrOpen('],
    ].every(([name, send]) => src.split(name).length === 2 && src.indexOf(name) >= 0 && src.indexOf(name) < src.indexOf(send) && src.indexOf(send) - src.indexOf(name) < 1500);
  check('provider: the batch, smart-account and regular-account paths each read the dApp\'s name before sending (slice p32-7e)', nameBeforeSendOk(provider));
  {
    const moved = provider
      .replace('        const txDapp = controller.dappName(item.event.topic);\n', '')
      .replace('        if (!txHash) {\n          await respondRejected(', '        const txDapp = controller.dappName(item.event.topic);\n        if (!txHash) {\n          await respondRejected(');
    check('mutant caught: the smart-account transaction path reading the name after the send again', moved !== provider && !nameBeforeSendOk(moved));
  }
  check(
    'the sent view says "a dApp whose name is not known" for the app\'s fallback name, and keeps any other name as the dApp gives it (the inbox line: check-inbox.mjs)',
    sheetSrc.includes("{result.dappName === WC_UNKNOWN_DAPP_NAME ? t('wc.sent.forUnknown') : t('wc.sent.for', { name: result.dappName })}") &&
      // The sent view imports the fallback name from the module of the sent view's result (one level deeper since
      // the sent view has a file of its own).
      /import \{[^}]*\bWC_UNKNOWN_DAPP_NAME\b[^}]*\} from '(?:\.\.\/){1,2}wallet\/wc-sent';/.test(sheetSrc) &&
      realControllerFallback(),
  );
  // Source mutants of the provider.
  check('mutant caught: the old success alert restored', !alertsGone(provider.replace("        const includedTx = txHash;", "        Alert.alert('Transaction sent', txHash);\n        const includedTx = txHash;")));
  check('mutant caught: the EOA path showing the view before answering the dApp',
    !wiringOk(provider.replace(
      "          respond: () => respondApproved(composite, item.event.topic, item.event.id, broadcast.txid),\n          complete: () => controller.complete(item.key),\n          show: (dappNotified) =>\n            setSent(\n              wcSentResult({\n                kind: 'eoa-transaction',",
      "          show: (dappNotified) =>\n            setSent(\n              wcSentResult({\n                kind: 'eoa-transaction',\n          respond: () => respondApproved(composite, item.event.topic, item.event.id, broadcast.txid),\n          complete: () => controller.complete(item.key),")));
  check('mutant caught: the batch path without the view', !wiringOk(provider.replace("kind: 'batch',", "kind: 'batch-gone',")));
  check('mutant caught: the not-included path without the view', !wiringOk(provider.replace("kind: 'not-included',", "kind: 'gone',")));
  // The bounded-broadcast follow-ups: every send path goes through sentOrOpen
  // and hands its open broadcast to the view; the hash answered is the open
  // broadcast's on an open outcome.
  const openWiringOk = (src) =>
    (src.match(/await sentOrOpen\(/g) ?? []).length === 3 &&
    src.includes("const broadcast = eoaSent.open ? { txid: eoaSent.open.hash } : eoaSent.value;") &&
    src.includes('const userOpHash = batchSent.open ? batchSent.open.hash : batchSent.value.userOpHash;') &&
    src.includes('const userOpHash = txSent.open ? txSent.open.hash : txSent.value.userOpHash;') &&
    ['open: eoaSent.open,', 'open: batchSent.open,', 'open: txSent.open,'].every((x) => src.includes(x)) &&
    /=> sendEvm\(url, signer, quote, evmChain\.explorerTxBase\)\),\s*'tx',/.test(src) && (src.match(/sendAa\(bundle, signer, quote, aaSentMetaFor\(item\.event\.topic\)\)\),\s*'userop',/g) ?? []).length === 2;
  check('provider: the EOA transaction, the batch and the smart-account transaction each go through sentOrOpen and pass the open broadcast to the view', openWiringOk(provider));
  check('mutant caught: the EOA path calling sendEvm outside sentOrOpen (an open outcome would release the item back to the queue)',
    !openWiringOk(provider.replace("const eoaSent = await sentOrOpen(", "const eoaSent = await (async (f) => ({ value: await f(), open: null }))(")));
}

// Phase 24 (the masked-amount follow-up to pass p24-solhist finding 1): the
// typed-data card's row value ("•••• USDC" under Hide amounts) was spoken
// "4 Bullet USDC"; it now carries a11y.ts maskedSpokenProps(row.value), a
// label only when masked (the helper's behaviour on the summary rows is
// pinned in check-typed-data).
{
  const a11y = await import('../src/a11y.ts');
  const sheet = wcSheetText();
  const start = sheet.indexOf('function TypedDataSummaryCard(');
  const card = start >= 0 ? sheet.slice(start, sheet.indexOf('\nfunction ', start + 10)) : '';
  const pin = (src, c) =>
    // Slice p33-25b: the row is one stop whose label (spokenRowLabel) speaks the mask in words; the value Text, hidden
    // from screen readers so that it is not a second stop, keeps the helper.
    /import \{[^}]*\bmaskedSpokenProps\b[^}]*\} from '(?:\.\.\/){1,2}a11y';/.test(src) && c.includes('accessibilityLabel={spokenRowLabel(row.label, row.value)}') &&
    /<Text\s+selectable\s+importantForAccessibility="no"\s+accessibilityElementsHidden\s+\/\/[^\n]*\n\s+\{\.\.\.maskedSpokenProps\(row\.value\)\}[\s\S]{0,260}\{row\.value\}/.test(c);
  check('the typed-data card speaks a masked row value through maskedSpokenProps(row.value) (source)', pin(sheet, card));
  check('mutant caught: the row value without the helper', !pin(sheet, card.replace('{...maskedSpokenProps(row.value)}', '')));
  check('the helper: "•••• USDC" → "(amount hidden) USDC"; "1.5 USDC" → no label',
    a11y.maskedSpokenProps('•••• USDC').accessibilityLabel === '(amount hidden) USDC' && Object.keys(a11y.maskedSpokenProps('1.5 USDC')).length === 0);
}

// ---------------------------------------------------------------------------
// Phase 27 item 2 (rollout): the approval sheet runs a smart-account request's
// approval under the pre-prompt guard (wallet/pre-prompt-guard.ts), as the Lend
// screen does: the provider moves the stage ('bundler' only when the check runs
// a gas estimate, 'final' around it), the request body shows its busy state
// while the guard is not idle, and the busy line is rendered until the
// provider holds the request after the device prompt (source pins).
// ---------------------------------------------------------------------------
{
  const { readFileSync: readGuardSrc } = await import('node:fs');
  const guardSheet = wcSheetText();
  const guardProvider = readGuardSrc(new URL('../src/wallet/WalletConnectContext.tsx', import.meta.url), 'utf8');
  check('phase 27 item 2: the sheet holds the guard, runs only smart-account requests under it, and passes its step to the provider',
    ["  const prePrompt = usePrePromptGuard();\n", "    if (item.type !== 'proposal' && item.smart && (txQuote?.status === 'ready-aa' || txQuote?.status === 'ready-permission')) {\n      void prePrompt.guard.run((step) => approveRequest(step));\n    } else {\n      void approveRequest();\n    }", "    await onApprove(txQuote, overrideSimulation, undefined, messageSigner, identityAck, prePromptStep);\n"].every((s) => guardSheet.includes(s)));
  // Slice p32-1k moved the bodies out of the parent's scroll view (two spaces less indentation) and the busy line into
  // the footer of ApprovalFrame (the frame's `after`, drawn under the buttons).
  check('phase 27 item 2: the request body is busy (Approve gone, a second tap impossible) while the guard is not idle; the busy line is rendered, idle once the provider holds the request',
    ["            busy={busy || requoting || prePrompt.stage !== 'idle'}\n", "            onApprove={approveRequestTap}\n", "    after: <PrePromptCheckNote stage={busy ? 'idle' : prePrompt.stage} />,\n", "        {frame.after}\n      </View>\n"].every((s) => guardSheet.includes(s)) && !guardSheet.includes('onApprove={() => void approveRequest()}'));
  const pc = guardProvider.indexOf("await checkAaQuoteBeforeApproval(txQuote.bundle.bundler, txQuote.quote);");
  const pBefore = guardProvider.lastIndexOf("prePromptStep?.(aaQuoteHasPrePromptEstimate(txQuote.quote) ? 'bundler' : 'final');", pc);
  const pFinal = guardProvider.indexOf("prePromptStep?.('final');", pc);
  const pGate = guardProvider.indexOf('requireLocalAuth(promptTitle)', pc);
  check('phase 27 item 2: the provider names the gas estimate only when the check runs one, then "final" after the check and before the device prompt',
    pBefore > 0 && pc - pBefore < 200 && pFinal > pc && pGate > pFinal);
}


// ---------------------------------------------------------------------------
// Slice p32-1k (pass p32-1h, finding 1): the approval sheet keeps every
// request's buttons in a footer below its scrolling content, and the
// approving button can be pressed only once the whole content has been on
// screen since the request opened or last changed (wallet/approval-reach.ts).
// Reject is never held back by it. The pure rule first, then pins on the
// sheet's source.
// ---------------------------------------------------------------------------
{
  const {
    REACH_CHANGE_TOLERANCE,
    REACH_EDGE_SLACK,
    observeReach,
    reachStatus,
    sameReachStatus,
    startReach,
  } = await import('../src/wallet/approval-reach.ts');
  const { readFileSync: readReachSrc } = await import('node:fs');
  const sheet = wcSheetText();
  const reachSrc = readReachSrc(new URL('../src/wallet/approval-reach.ts', import.meta.url), 'utf8');

  // Runs measurements on a fresh record of request "r1" and returns the last status (and the record).
  const run = (steps, key = 'r1', from = startReach(key)) => {
    let state = from;
    for (const [kind, value] of steps) {
      state = observeReach(state, key, kind === 'scroll' ? { kind, offset: value } : { kind, height: value });
    }
    return { state, status: reachStatus(state, key) };
  };
  const V = (h) => ['viewport', h];
  const C = (h) => ['content', h];
  const S = (y) => ['scroll', y];
  const allowed = (r) => r.status.allowed === true && r.status.missing === null;
  const missing = (r, why) => r.status.allowed === false && r.status.missing === why;

  check('p32-1k: the slack is the content padding (24) plus one point, and the sheet’s content padding is 24; a change counts above 2 points',
    REACH_EDGE_SLACK === 25 && REACH_CHANGE_TOLERANCE === 2 && /\n {2}content: \{\n {4}padding: 24,\n {4}gap: 14,\n {2}\},/.test(sheet));
  check('p32-1k: a new request is unread: nothing measured, the button not available, no line yet (measuring)',
    missing({ status: reachStatus(startReach('r1'), 'r1') }, 'measuring'));
  check('p32-1k: content that fits without scrolling makes the button available at once, in either order of the two measurements',
    allowed(run([V(600), C(400)])) && allowed(run([C(400), V(600)])) && allowed(run([V(600), C(600)])));
  check('p32-1k: content taller than the view by the slack still fits (its last line is on screen); one point more does not',
    allowed(run([V(500), C(525)])) && missing(run([V(500), C(526)]), 'end'));
  check('p32-1k: only one of the two heights known is still measuring', missing(run([V(500)]), 'measuring') && missing(run([C(500)]), 'measuring'));
  check('p32-1k: tall content is not available until its end has been on screen (only at the end, within the slack)',
    missing(run([V(500), C(1500)]), 'end') && missing(run([V(500), C(1500), S(900)]), 'end') &&
      missing(run([V(500), C(1500), S(974)]), 'end') && allowed(run([V(500), C(1500), S(975)])) && allowed(run([V(500), C(1500), S(1000)])));
  check('p32-1k: once the end has been on screen, scrolling back up keeps the button available',
    allowed(run([V(500), C(1500), S(1000), S(0)])) && allowed(run([V(500), C(1500), S(1000), S(400)])));
  check('p32-1k: bounces past either edge (an iOS overscroll) count as the edge, never beyond it',
    allowed(run([V(500), C(1500), S(-60), S(1100)])) && missing(run([V(500), C(1500), S(-60)]), 'end'));
  // Pass p32-1h's case: the end on screen, a 370-point warning appears somewhere, the scroll offset holds. The view now
  // shows content that may have moved, the new end is below it and the warning may be above it: both are needed.
  check('p32-1k: content that grows after the end was reached, while the end is on screen: not available until the new end and the top have been on screen',
    missing(run([V(500), C(1500), S(1000), C(1870)]), 'both') && missing(run([V(500), C(1500), S(1000), C(1870), S(1370)]), 'top') &&
      missing(run([V(500), C(1500), S(1000), C(1870), S(1370), S(900)]), 'top') && allowed(run([V(500), C(1500), S(1000), C(1870), S(1370), S(0)])) &&
      missing(run([V(500), C(1500), S(1000), C(1870), S(0)]), 'end') && allowed(run([V(500), C(1500), S(1000), C(1870), S(0), S(1370)])));
  check('p32-1k: …the same 370-point warning when the view is at the top: not available until the new end has been on screen',
    missing(run([V(500), C(1000), S(0), C(1370)]), 'end') && missing(run([V(500), C(1000), S(0), C(1370), S(500)]), 'end') &&
      allowed(run([V(500), C(1000), S(0), C(1370), S(870)])));
  check('p32-1k: …and when the view is in the middle: both the top and the end again, in either order',
    missing(run([V(500), C(1500), S(1000), S(400), C(1870)]), 'both') &&
      missing(run([V(500), C(1500), S(1000), S(400), C(1870), S(1370)]), 'top') &&
      allowed(run([V(500), C(1500), S(1000), S(400), C(1870), S(1370), S(0)])) &&
      missing(run([V(500), C(1500), S(1000), S(400), C(1870), S(0)]), 'end') &&
      allowed(run([V(500), C(1500), S(1000), S(400), C(1870), S(0), S(1370)])));
  check('p32-1k: content that grows before the end was ever reached clears what was seen too (the new part may be above the view)',
    missing(run([V(500), C(1500), S(600), C(1600)]), 'both'));
  check('p32-1k: content that fits and then grows past the view needs its new end; one that still fits stays available',
    missing(run([V(600), C(400), C(900)]), 'end') && allowed(run([V(600), C(400), C(600)])));
  check('p32-1k: a change within the tolerance is rounding; one point more is a change',
    allowed(run([V(500), C(1500), S(1000), C(1500 + REACH_CHANGE_TOLERANCE)])) &&
      !run([V(500), C(1500), S(1000), C(1500 + REACH_CHANGE_TOLERANCE + 1)]).status.allowed &&
      !run([V(500), C(1500), S(1000), C(1500 - REACH_CHANGE_TOLERANCE - 1)]).status.allowed);
  check('p32-1k: content that shrinks is a change as well (something was replaced), measured against the scroll view’s own clamp',
    missing(run([V(500), C(1500), S(1000), C(1100)]), 'top') && allowed(run([V(500), C(1500), S(1000), C(1100), S(0)])));
  check('p32-1k: content that shrinks until it fits is available at once (the scroll view shows all of it from its top)',
    allowed(run([V(500), C(1500), S(1000), C(450)])));
  check('p32-1k: a change while the view is bounced above its top counts from the top edge, not from above it',
    allowed(run([V(500), C(400), S(-60), C(525)])) && missing(run([V(500), C(400), S(-60), C(1525)]), 'end'));
  check('p32-1k: a record with both heights but nothing recorded as seen is still measuring, never available',
    missing({ status: reachStatus({ ...startReach('r1'), contentHeight: 400, lastValidContentHeight: 400, viewportHeight: 600 }, 'r1') }, 'measuring') &&
      missing({ status: reachStatus({ ...startReach('r1'), contentHeight: 400, lastValidContentHeight: 400, viewportHeight: 600, seenTop: 0 }, 'r1') }, 'measuring'));
  check('p32-1k: a change across a nonsense content measurement is still a change',
    missing(run([V(500), C(1500), S(1000), C(0), C(1870)]), 'both') && allowed(run([V(500), C(1500), S(1000), C(0), C(1500)])));
  check('p32-1k: a change of the view’s own height (the footer line coming or going) is not a change of the content',
    allowed(run([V(500), C(1500), S(1000), V(560)])) && allowed(run([V(560), C(1500), S(940), V(500)])));
  const seenR1 = run([V(500), C(1500), S(1000)]).state;
  check('p32-1k: a new request resets the record: another key discards it, and a record is never read for another request',
    missing({ status: reachStatus(seenR1, 'r2') }, 'measuring') &&
      missing({ status: reachStatus(observeReach(seenR1, 'r2', { kind: 'scroll', offset: 1000 }), 'r2') }, 'measuring') &&
      missing(run([V(500), C(1500)], 'r2', seenR1), 'end') && allowed({ status: reachStatus(seenR1, 'r1') }));
  const nonsense = [0, -1, -500, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, undefined, null, '600'];
  check('p32-1k: nonsense heights (zero, negative, not a number, infinite, missing) never make the button available',
    nonsense.every((bad) => !run([V(bad), C(400)]).status.allowed && !run([V(600), C(bad)]).status.allowed &&
      !run([V(bad), C(bad), S(0)]).status.allowed && !run([V(500), C(bad), S(1000)]).status.allowed && !run([V(bad), C(1500), S(1000)]).status.allowed));
  check('p32-1k: …and one that arrives after the button was available takes it away until a valid measurement returns',
    nonsense.every((bad) => !run([V(600), C(400), V(bad)]).status.allowed && !run([V(600), C(400), C(bad)]).status.allowed) &&
      allowed(run([V(600), C(400), V(0), V(600)])));
  check('p32-1k: a scroll offset that is not a finite number is ignored (it neither reaches the end nor moves the view)',
    missing(run([V(500), C(1500), S(Number.NaN)]), 'end') && missing(run([V(500), C(1500), S(Number.POSITIVE_INFINITY)]), 'end') &&
      missing(run([V(500), C(1500), S(undefined)]), 'end') && allowed(run([V(500), C(1500), S(1000), S(Number.NaN)])));
  check('p32-1k: a tall request with no scroll at all is never available, however often it is measured',
    missing(run([V(500), C(1500), V(500), C(1500), S(0), S(0)]), 'end'));
  check('p32-1k: the footer’s state changes only when the status does (scroll events between leave it as it was)',
    sameReachStatus(run([V(500), C(1500), S(10)]).status, run([V(500), C(1500), S(300)]).status) &&
      !sameReachStatus(run([V(500), C(1500), S(10)]).status, run([V(500), C(1500), S(1000)]).status) &&
      !sameReachStatus({ allowed: false, missing: 'top' }, { allowed: false, missing: 'end' }));
  check('p32-1k: the rule is plain TypeScript with no import (no React, no React Native)', !/^import\b/m.test(reachSrc) && !/react/i.test(reachSrc.replace(/React Native|React or React Native/g, '')));

  // ---- The sheet's source.
  // A function of the sheet's files, exported or not, up to the next one.
  const fnSrc = (name) => {
    const m = new RegExp(`\\n(?:export )?function ${name}\\(`).exec(sheet);
    if (!m) return '';
    const next = /\n(?:export )?function /g;
    next.lastIndex = m.index + 1;
    const end = next.exec(sheet);
    return sheet.slice(m.index, end ? end.index : undefined);
  };
  const footerBlocks = [...sheet.matchAll(/<ApprovalFooter>([\s\S]*?)<\/ApprovalFooter>/g)].map((m) => m[1]);
  const outsideFooters = sheet.replace(/<ApprovalFooter>[\s\S]*?<\/ApprovalFooter>/g, '');
  const sheetFooterOk = (src) => {
    const blocks = [...src.matchAll(/<ApprovalFooter>([\s\S]*?)<\/ApprovalFooter>/g)].map((m) => m[1]);
    const rest = src.replace(/<ApprovalFooter>[\s\S]*?<\/ApprovalFooter>/g, '');
    const inFooter = (s) => blocks.some((b) => b.includes(s));
    const bodies = ['ProposalBody', 'PersonalSignBody', 'SmartAccountTxBody', 'PermissionRequestBody'];
    // A body's function, exported or not, up to the next function.
    const bodyOf = (b) => {
      const m = new RegExp(`\\n(?:export )?function ${b}\\(`).exec(src);
      if (!m) return '';
      const next = /\n(?:export )?function /g;
      next.lastIndex = m.index + 1;
      const end = next.exec(src);
      return src.slice(m.index, end ? end.index : undefined);
    };
    return blocks.length === 6 &&
      // Slice p33-25b: each frame also takes the request's title, which the frame draws.
      (src.match(/<ApprovalFrame frame=\{frame\} title=\{[^\n]*\}>/g) ?? []).length === 6 &&
      (src.match(/<\/ApprovalFooter>\n\s*<\/ApprovalFrame>/g) ?? []).length === 6 &&
      bodies.every((b) => { const f = bodyOf(b); return f.includes('<ApprovalFrame frame={frame} title={') && f.includes('<ApprovalFooter>'); }) &&
      ['title="Approve connection"', '<ApproveButton frame={frame} title="Sign" onPress={onApprove} disabled={approveLocked} />',
        '<ApproveButton frame={frame} title="Approve & send" onPress={onApprove} disabled={approveBlocked || approveLocked} />',
        "<ApproveButton frame={frame} title={batch ? 'Approve & send batch' : 'Approve & send'} onPress={onApprove} disabled={!ready || approveLocked} />",
        '<ApproveButton frame={frame} title="Grant & install" onPress={onApprove} disabled={!ready || approveLocked} />',
        '<Button title="Reject" variant="secondary" onPress={onReject} />', '<Button title="Decline" variant="secondary" onPress={onReject} />'].every(inFooter) &&
      !/onPress=\{onApprove\}|onPress=\{onReject\}|onApprove\(asSmart/.test(rest);
  };
  check('p32-1k: every request kind (connection, typed data, message and sign-in, regular-account transaction, smart-account transaction and batch, permission grant) draws its frame with exactly one footer, the frame’s last child',
    sheetFooterOk(sheet), `${footerBlocks.length} footers`);
  check('p32-1k: every approving and every Reject or Decline button is in a footer, and no button that answers the request is left in the scrolling content',
    footerBlocks.length === 6 && !/onPress=\{onApprove\}|onPress=\{onReject\}/.test(outsideFooters));
  check('p32-1k: in each footer the busy indicator replaces the buttons exactly as before (busy first)',
    footerBlocks.every((b) => /^\s*\{busy \? \(\s*<ActivityIndicator color=\{theme\.accent\} \/>\s*\) : /.test(b)));
  // The Reject is left in the typed-data body's frame (the footer this mutant changed when that body's code sat in
  // RequestBody, two spaces deeper).
  const typedAt = sheet.search(/\n(?:export )?function TypedDataBody\(/);
  const rejectLeft = typedAt < 0 ? sheet : sheet.slice(0, typedAt) + sheet.slice(typedAt).replace(/( *)<\/ApprovalFooter>\n( *)<\/ApprovalFrame>/,
    (_m, inner, outer) => `${inner}</ApprovalFooter>\n${inner}<Button title="Reject" variant="secondary" onPress={onReject} />\n${outer}</ApprovalFrame>`);
  check('p32-1k (mutant): a Reject left in the scrolling content is caught',
    rejectLeft !== sheet && !sheetFooterOk(rejectLeft));
  check('p32-1k (mutant): a footer wrapped in a fragment (so not a direct child of the frame) is caught',
    !sheetFooterOk(sheet.replace('      </ApprovalFooter>\n    </ApprovalFrame>', '      </ApprovalFooter>\n      </>\n    </ApprovalFrame>')));
  const frameFn = fnSrc('ApprovalFrame');
  const frameOk = (src) => {
    const scrollAt = src.indexOf('<ScrollView');
    const scrollEnd = src.indexOf('</ScrollView>');
    const footerAt = src.indexOf('<View style={[styles.footer');
    const lineAt = src.indexOf('{frame.reachLine !== null ? (');
    const partsAt = src.indexOf('{footer.map((part) => (');
    const afterAt = src.indexOf('{frame.after}');
    return scrollAt > 0 && scrollEnd > scrollAt && src.indexOf('{content}') > scrollAt && src.indexOf('{content}') < scrollEnd &&
      src.indexOf('{frame.top}') > scrollAt && src.indexOf('{frame.top}') < src.indexOf('{content}') &&
      footerAt > scrollEnd && lineAt > footerAt && partsAt > lineAt && afterAt > partsAt &&
      src.includes('const footer = parts.filter(isApprovalFooter);') && src.includes('const content = parts.filter((part) => !isApprovalFooter(part));');
  };
  check('p32-1k: the footer is outside the scroll view and inside the card: the content (the banner first) scrolls, then the footer holds the line, the buttons and the busy line',
    frameOk(frameFn));
  check('p32-1k (mutant): the footer parts drawn inside the scroll view are caught',
    !frameOk(frameFn.replace('        {content}\n      </ScrollView>', '        {content}\n        {footer.map((part) => (<React.Fragment key={part.key}>{part.props.children}</React.Fragment>))}\n      </ScrollView>').replace('        {footer.map((part) => (\n', '        {(\n')));
  check('p32-1k: a footer marker drawn anywhere else draws nothing, and the frame takes only the marker’s children',
    sheet.includes('const ApprovalFooter: React.FC<{ children: React.ReactNode }> = () => null;') &&
      sheet.includes('return React.isValidElement(node) && node.type === ApprovalFooter;') &&
      sheet.includes('<React.Fragment key={part.key}>{part.props.children}</React.Fragment>'));
  check('p32-1k: the scroll view reports its height, its content’s height and every offset, unthrottled, to the sheet; it is keyed by the request',
    frameFn.includes('scrollEventThrottle={16}') &&
      frameFn.includes("onLayout={(e) => observe({ kind: 'viewport', height: e.nativeEvent.layout.height })}") &&
      frameFn.includes("onContentSizeChange={(_width, height) => observe({ kind: 'content', height })}") &&
      frameFn.includes("onScroll={(e) => observe({ kind: 'scroll', offset: e.nativeEvent.contentOffset.y })}") &&
      frameFn.includes('key={frame.itemKey}') && sheet.includes('    itemKey: item.key,\n') && sheet.includes('    observe: observeContent,\n'));
  check('p32-1k: the footer keeps its height and clears the bottom safe-area inset; the card keeps its maximum height',
    frameFn.includes('const insets = useSafeAreaInsets();') && frameFn.includes('paddingBottom: FOOTER_PADDING + insets.bottom') &&
      sheet.includes("import { useSafeAreaInsets } from 'react-native-safe-area-context';") &&
      /\n {2}footer: \{\n {4}flexShrink: 0,/.test(sheet) && /\n {2}card: \{\n {4}maxHeight: '88%',/.test(sheet));
  const ruleOk = (src) =>
    src.includes('const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;') &&
      src.includes('const identityLocked = !identityApprovalAllowed(item.identity, identityAck);') &&
      src.includes('const next = observeReach(reachRecord.current, item.key, observation);') &&
      src.includes('const status = reachStatus(next, item.key);') &&
      src.includes('setReach((shown) => (sameReachStatus(shown, status) ? shown : status));') &&
      src.includes('const endReachedNow = () => reachStatus(reachRecord.current, item.key).allowed;');
  check('p32-1k: every approving button is tied to the rule through approveLocked, which now also holds until the whole request has been on screen',
    // Five places as before (the sheet to the connection and request bodies, the request body to the message, smart-account
    // and permission bodies), and the request body to the typed-data and regular-account transaction bodies, whose code it
    // held before they were components of their own.
    ruleOk(sheet) && (sheet.match(/approveLocked=\{approveLocked\}/g) ?? []).length === 7 &&
      ['<TypedDataBody', '<TransactionBody'].every((tag) => { const at = sheet.indexOf(tag); return at > 0 && /^[^>]*approveLocked=\{approveLocked\}/.test(sheet.slice(at)); }));
  check('p32-1k: no Reject or Decline button is disabled by anything (as before: they are only replaced by the busy indicator)',
    (sheet.match(/<Button title="(?:Reject|Decline)" variant="secondary" onPress=\{onReject\} \/>/g) ?? []).length === 7 &&
      !/<Button title="(?:Reject|Decline)"[^>]*disabled/.test(sheet));
  check('p32-1k: a tap that arrives before the render that disables the button is refused too (both approve paths)',
    // Slice p32-7i added the second condition to both lines (an earlier answer still being carried out).
    sheet.includes('  const approveRequestTap = () => {\n    if (!endReachedNow() || earlierAnswerRunning) return;\n') &&
      sheet.includes('if (endReachedNow() && !earlierAnswerRunning) void onApprove(null, false, connectAs, undefined, identityAck);'));
  check('p32-1k: the status starts unread for each request (state and the record both keyed by the request)',
    sheet.includes('const reachRecord = useRef<ReachState>(startReach(item.key));') &&
      sheet.includes('const [reach, setReach] = useState<ReachStatus>(() => reachStatus(startReach(item.key), item.key));') &&
      /if \(reachKey !== item\.key\) \{\s*setReachKey\(item\.key\);\s*setReach\(reachStatus\(startReach\(item\.key\), item\.key\)\);/.test(sheet));
  check('p32-1k: the footer line says why (end, top, or both) and is drawn above the buttons; while measuring there is none',
    sheet.includes("reach.missing === 'end' || reach.missing === 'top' || reach.missing === 'both' ? t(REACH_LINE_IDS[reach.missing]) : null") &&
      frameFn.includes('<Text style={[styles.hint, { color: theme.text }]}>{frame.reachLine}</Text>') && sheet.includes('    reachLine,\n'));
  check('p32-1k: a screen reader is told once when the button stops being available because the content changed',
    sheet.includes('if (wasAllowed.current && !reach.allowed && reachLine !== null) AccessibilityInfo.announceForAccessibility(reachLine);') &&
      sheet.includes('wasAllowed.current = reach.allowed;'));
  check('p32-1k (mutant): approveLocked without the rule is caught', !ruleOk(sheet.replace('identityLocked || !reach.allowed', 'identityLocked')));
}

// The WalletConnect wallet kit (it keeps its own pairing keys and sessions in the device's storage) is loaded at run
// time by walletconnect.ts alone, by import(). A scan of every source file, which also sees re-exports, `import =`,
// static imports and require(), with the mutants it must catch.
console.log('check-wc: which files load @reown/walletkit');
for (const [name, ok, detail] of packageLoadRows(appSource, { label: '@reown/walletkit', pkg: '@reown/walletkit',
  expected: ['src/wallet/walletconnect.ts'] })) check(name, ok, detail);
console.log('');
console.log(`check-wc: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

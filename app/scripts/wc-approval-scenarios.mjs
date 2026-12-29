// A helper for check-wc-approval.mjs (not a suite): the scenarios that
// wc-approval-trace.mjs plays on the WalletConnect provider, its host and the
// approval sheet. Each scenario is a world (the request or requests in the
// queue, the active account, the network, the answers of the stand-ins) and
// steps (the sheet measured, a button pressed, a switch turned, a deferred
// answer given, the clock moved, the world changed).
//
// The requests are built with the app's own parser (walletconnect.ts
// parseWcRequest, describeProposal, describeVerifyContext, applySiweGate), so
// each one is a request as the queue holds it. The scenarios cover every
// kind of request on the sheet (a connection proposal, a personal_sign and a
// sign-in, typed data, a regular account's transaction, a smart account's
// transaction and batch, a permission request), in English and in Spanish,
// and every refusal of the sheet and of the provider's approve handler that
// can be reached from the sheet; the name of each scenario says which.

import { Buffer } from 'node:buffer';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { grantToErc7715Request, serializeSessionKeyGrant } from '@shiba-wallet/chains-evm';
import { NOW_MS, NOW_S } from './wc-approval-trace.mjs';

const OWNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
const OTHER = '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0';
const SMART = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const OTHER_SMART = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const FACTORY = '0x2577507b78c2008Ff367261CB6285d44ba5eF2E9';
const RECIPIENT = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const TOKEN = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const DAPP_KEY = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB';
const TOPIC = 'topic-a';
const BROWSER_TOPIC = 'browser:https://shop.example';

const app = (appRoot, rel) => import(pathToFileURL(join(appRoot, rel)).href);

/** The scenarios, built against the app at `appRoot`. */
export async function approvalScenarios(appRoot) {
  const wc = await app(appRoot, 'src/wallet/walletconnect.ts');
  const { EVM_SEPOLIA, EVM_MAINNET } = await app(appRoot, 'src/config/evm-chain.ts');
  const CHAIN = EVM_SEPOLIA.caip2;
  const MAINNET = EVM_MAINNET.caip2;

  // -- identities ------------------------------------------------------------
  const verified = () => wc.describeVerifyContext({ verified: { validation: 'VALID', origin: 'https://app.example' } }, 'https://app.example');
  const unverified = () => wc.describeVerifyContext(undefined, 'https://app.example');
  const scam = () => wc.describeVerifyContext({ verified: { validation: 'VALID', origin: 'https://app.example', isScam: true } }, 'https://app.example');
  const mismatch = () => wc.describeVerifyContext({ verified: { validation: 'INVALID', origin: 'https://evil.example' } }, 'https://app.example');
  const browser = () => wc.describeBrowserIdentity('https://shop.example');

  // -- requests --------------------------------------------------------------
  const event = (id, method, params, { chainId = CHAIN, topic = TOPIC } = {}) => ({ id, topic, params: { chainId, request: { method, params } } });
  const kernel = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
  const simple = { smartAccount: { accountType: 'simple', signsMessages: false } };
  const binding = (over = {}) => ({ chain: CHAIN, address: SMART, owner: OWNER, accountIndex: 0, accountType: 'kernel-v3.3', factory: FACTORY, ...over });
  const request = (key, ev, { smart = null, identity = verified(), chain = CHAIN, options } = {}) => {
    const address = smart ? smart.address : OWNER;
    const parsed = wc.parseWcRequest(ev, address, chain, options ?? (smart ? (smart.accountType === 'kernel-v3.3' ? kernel : simple) : { ownedSmartAccounts: [] }));
    const item = { type: 'request', key, event: ev, parsed, chain, address, smart, identity };
    return item;
  };
  const withSiweGate = (item) => ({ ...item, identity: wc.applySiweGate(item.identity, wc.siweSheetState(item, NOW_MS)) });
  const hexOf = (text) => `0x${Buffer.from(text, 'utf8').toString('hex')}`;
  const personalSign = (key, { text = 'Hello from the example dApp', smart = null, identity, id = 11 } = {}) =>
    request(key, event(id, 'personal_sign', [hexOf(text), smart ? smart.address : OWNER]), { smart, identity });
  const siweText = (address, { domain = 'app.example', chainId = 11155111, expires = null } = {}) =>
    [
      `${domain} wants you to sign in with your Ethereum account:`,
      address,
      '',
      'Sign in to the example dApp.',
      '',
      `URI: https://${domain}/login`,
      'Version: 1',
      `Chain ID: ${chainId}`,
      'Nonce: k8Jf2mQ9xLp3',
      `Issued At: ${new Date(NOW_MS - 60_000).toISOString()}`,
      ...(expires ? [`Expiration Time: ${new Date(expires).toISOString()}`] : []),
    ].join('\n');
  const typedPayload = (verifyingContract = TOKEN, chainId = 11155111) => JSON.stringify({
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    domain: { name: 'USD Coin', version: '2', chainId, verifyingContract },
    message: { owner: OWNER, spender: RECIPIENT, value: '1000000', nonce: '0', deadline: String(NOW_S + 3600) },
  });
  const typedData = (key, { smart = null, identity, id = 21 } = {}) =>
    request(key, event(id, 'eth_signTypedData_v4', [smart ? smart.address : OWNER, typedPayload()]), { smart, identity });
  const txParams = (from, over = {}) => ({ from, to: RECIPIENT, value: '0x2386f26fc10000', ...over });
  const transaction = (key, { smart = null, identity, id = 31, over = {} } = {}) =>
    request(key, event(id, 'eth_sendTransaction', [txParams(smart ? smart.address : OWNER, over)]), { smart, identity });
  const batch = (key, { smart = binding(), identity, id = 41, callsId = null, calls = 2, options } = {}) =>
    request(key, event(id, 'wallet_sendCalls', [{
      version: '2.0.0',
      chainId: '0xaa36a7',
      from: smart ? smart.address : OWNER,
      atomicRequired: true,
      ...(callsId ? { id: callsId } : {}),
      calls: [
        { to: RECIPIENT, value: '0x2386f26fc10000' },
        { to: TOKEN, value: '0x0', data: '0xa9059cbb000000000000000000000000fb6916095ca1df60bb79ce92ce3ea74c37c5d35900000000000000000000000000000000000000000000000000000000000f4240' },
      ].slice(0, calls),
      capabilities: { paymasterService: { optional: true, url: 'https://pm.example' } },
    }]), { smart, identity, options });
  const dappGrant = (validUntil = NOW_S + 7 * 86400) => ({
    sessionKey: DAPP_KEY,
    calls: [
      { target: RECIPIENT, selector: null, valueLimit: 10n ** 14n },
      // A token transfer needs a rule: this one fixes its recipient and caps its amount.
      {
        target: TOKEN,
        selector: '0xa9059cbb',
        valueLimit: 0n,
        rules: [
          { condition: 'equal', offset: 0, params: [`0x${RECIPIENT.slice(2).toLowerCase().padStart(64, '0')}`] },
          { condition: 'lessThanOrEqual', offset: 32, params: [`0x${(1_000_000n).toString(16).padStart(64, '0')}`] },
        ],
      },
    ],
    validAfter: 0,
    validUntil,
    gasBudgetWei: 10n ** 16n,
  });
  const permissions = (key, { smart = binding(), adjust = true, identity, id = 51, chain = CHAIN, options } = {}) =>
    request(key, event(id, 'wallet_requestExecutionPermissions', [grantToErc7715Request(dappGrant(), { chainId: BigInt(chain === CHAIN ? 11155111 : 1), account: smart ? smart.address : OWNER, isAdjustmentAllowed: adjust })], { chainId: chain }), { smart, identity, chain, options: options ?? kernel });
  const proposalParams = (chains = [CHAIN], methods = ['personal_sign', 'eth_sendTransaction', 'eth_signTypedData_v4']) => ({
    id: 1,
    proposer: { metadata: { name: 'Example dApp', url: 'https://app.example', description: 'An example dApp.' } },
    requiredNamespaces: {},
    optionalNamespaces: { eip155: { chains, methods, events: ['chainChanged', 'accountsChanged'] } },
  });
  const proposal = (key, { identity = verified(), params = proposalParams(), id = 1 } = {}) => {
    const ev = { id, params };
    return { type: 'proposal', key, event: ev, summary: wc.describeProposal(ev, [CHAIN]), identity };
  };

  // -- what the stand-ins answer ------------------------------------------------
  const kernelBundle = (over = {}) => ({ __tag: 'kernel bundle', accountType: 'kernel-v3.3', factory: FACTORY, chainId: 11155111n, bundler: { __tag: 'bundler' }, ...over });
  const simpleBundle = () => kernelBundle({ __tag: 'simple bundle', accountType: 'simple' });
  const aaQuote = (over = {}) => ({
    sender: SMART,
    accountType: 'kernel-v3.3',
    deployed: true,
    sponsored: false,
    fee: 420_000_000_000_000n,
    total: 10_420_000_000_000_000n,
    senderBalance: 50_000_000_000_000_000n,
    deposit: 0n,
    maxFeePerGas: 2_000_000_000n,
    calls: [{ to: RECIPIENT, value: 10_000_000_000_000_000n, data: new Uint8Array() }],
    ...over,
  });
  const eoaQuote = (over = {}) => ({
    kind: 'evm',
    to: RECIPIENT,
    amount: 10_000_000_000_000_000n,
    balance: 90_000_000_000_000_000n,
    nonce: 3n,
    chainId: 11155111n,
    gasLimit: 21_000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    fee: 42_000_000_000_000n,
    total: 10_042_000_000_000_000n,
    simulation: { ok: true },
    ...over,
  });
  const ready = (over = {}) => ({ quote: eoaQuote(over), url: 'https://node.example', from: OWNER });
  const smartAnswers = (over = {}) => ({
    'aa.getAaConfig': { __tag: 'aa config' },
    'aa.createAaClientFromConfig': kernelBundle(),
    'aa.resolveAaSender': SMART,
    'aa.prepareAaCalls': aaQuote(),
    ...over,
  });
  const permissionId = new Uint8Array([0x5e, 0x55, 0x10, 0x4a]);
  const installRecord = (localStatus = 'installed') => ({
    chain: CHAIN,
    account: SMART,
    accountIndex: 0,
    accountKind: 'kernel-v3.3',
    permissionId: '0x5e55104a',
    grant: serializeSessionKeyGrant(dappGrant()),
    installUserOpHash: `0x${'1a'.repeat(32)}`,
    localStatus,
  });

  // -- worlds ----------------------------------------------------------------
  const account = { index: 0, name: 'Account 1', evmAddress: OWNER, watchOnly: false, imported: false };
  const world = (queue, over = {}) => () => ({
    evmChain: EVM_SEPOLIA,
    active: account,
    accounts: [account, { index: 1, name: 'Account 2', evmAddress: OTHER, watchOnly: false, imported: false }],
    queue: typeof queue === 'function' ? queue() : queue,
    dappNames: { [TOPIC]: 'Example dApp', [BROWSER_TOPIC]: 'Example shop' },
    dappUrls: { [TOPIC]: 'https://app.example', [BROWSER_TOPIC]: 'https://shop.example' },
    ...over,
    answers: { ...(over.answers ?? {}) },
  });

  // -- steps -----------------------------------------------------------------
  const FIT = ['fit'];
  const press = (title) => ['press', { el: 'Button', title }];
  const consent = (value = true) => ['prop', { el: 'ConsentSwitchRow' }, 'onValueChange', value];
  const override = (value = true) => ['prop', { el: 'SimulationOverride' }, 'onValueChange', value];
  const set = (label, fn) => ['world', fn, label];

  const S = [];
  const add = (name, w, steps) => S.push({ name, world: w, steps });

  // ===== Connection proposals ===================================================
  add('proposal: no smart account offered; approved with the regular account after the device prompt',
    world(() => [proposal('p1')], { answers: { 'aa.isAaConfigured': false } }),
    [press('Approve connection'), FIT, press('Approve connection'), ['timers']]);
  add('proposal: still checking for a smart account (Approve held), then the answer arrives',
    world(() => [proposal('p1')], { answers: { 'aa.getAaConfig': { defer: 'config' } } }),
    [FIT, press('Approve connection'), ['resolve', 'config', { __tag: 'aa config' }], press('Reject')]);
  add('proposal: a Kernel smart account offered and chosen, then approved as the smart account',
    world(() => [proposal('p1')], { answers: smartAnswers() }),
    [FIT, ['press', { el: 'Button', titleHas: 'Smart account (Kernel' }], FIT, press('Approve connection')]);
  add('proposal: a SimpleAccount offered and chosen (its warning), then the regular account chosen again',
    world(() => [proposal('p1')], { answers: smartAnswers({ 'aa.createAaClientFromConfig': simpleBundle() }) }),
    [FIT, ['press', { el: 'Button', titleHas: 'Smart account (Simple' }], FIT, ['press', { el: 'Button', titleHas: 'Regular account' }], FIT, press('Approve connection')]);
  add('proposal: the smart account could not be read (its error shown); the regular account still offered',
    world(() => [proposal('p1')], { answers: { 'aa.getAaConfig': { throws: 'The configuration could not be read.' } } }),
    [FIT, press('Approve connection')]);
  add('proposal refused by decideProposal (no chain this wallet serves): Decline only',
    world(() => [proposal('p1', { params: proposalParams([MAINNET]) })], { answers: { 'aa.isAaConfigured': false } }),
    [FIT, press('Approve connection'), press('Decline')]);
  add('proposal refused: a watch-only account is active ("Not connected", before any device prompt)',
    world(() => [proposal('p1')], { active: { ...account, watchOnly: true }, answers: { 'aa.isAaConfigured': false } }),
    [FIT, press('Approve connection')]);
  add('proposal refused: the device prompt refused ("Not connected")',
    world(() => [proposal('p1')], { answers: { 'aa.isAaConfigured': false, 'biometric.requireLocalAuth': { ok: false, message: 'Authentication was cancelled.' } } }),
    [FIT, press('Approve connection')]);
  add('proposal refused: no verified smart-account configuration any more when approving as the smart account ("Connection failed")',
    world(() => [proposal('p1')], { answers: smartAnswers({ 'aa.isAaConfigured': [true, false] }) }),
    [FIT, ['press', { el: 'Button', titleHas: 'Smart account (Kernel' }], FIT, press('Approve connection')]);
  add('proposal refused by approveProposal ("Connection rejected")',
    world(() => [proposal('p1')], { answers: { 'aa.isAaConfigured': false, 'walletconnect.approveProposal': { approved: false, reason: 'The dApp asked for a chain this wallet does not serve.' } } }),
    [FIT, press('Approve connection')]);
  add('proposal: the claim refused after the device prompt (nothing approved)',
    world(() => [proposal('p1')], { answers: { 'aa.isAaConfigured': false, 'controller.beginApproval': false } }),
    [FIT, press('Approve connection')]);
  add('proposal: rejected',
    world(() => [proposal('p1')], { answers: { 'aa.isAaConfigured': false } }),
    [FIT, press('Reject')]);
  add('proposal: busy while the device prompt is open, then approved',
    world(() => [proposal('p1')], { answers: { 'aa.isAaConfigured': false, 'walletconnect.approveProposal': { defer: 'approve' } } }),
    [FIT, press('Approve connection'), press('Reject'), ['resolve', 'approve', { approved: true }]]);
  add('proposal from a dApp flagged as a scam: held until the identity acknowledgement, then approved',
    world(() => [proposal('p1', { identity: scam() })], { answers: { 'aa.isAaConfigured': false } }),
    [FIT, press('Approve connection'), consent(true), consent(false), press('Approve connection'), consent(true), press('Approve connection')]);
  add('proposal from an origin mismatch: the identity acknowledgement, in Spanish',
    world(() => [proposal('p1', { identity: mismatch() })], { language: 'es', answers: { 'aa.isAaConfigured': false } }),
    [FIT, press('Approve connection'), consent(true), press('Approve connection')]);
  add('proposal, unverified origin, in Spanish, with a Kernel smart account offered',
    world(() => [proposal('p1', { identity: unverified() })], { language: 'es', answers: smartAnswers() }),
    [FIT, ['press', { el: 'Button', titleHas: '(Kernel' }], FIT, press('Reject')]);

  // ===== personal_sign ==========================================================
  add('personal_sign, regular account: held until the whole request was on screen, then signed',
    world(() => [personalSign('r1')]),
    [press('Sign'), ['measure', 600, 1200], press('Sign'), ['scroll', 600], ['measure', 600, 1600], press('Sign'), ['scroll', 1000], ['timers'], press('Sign')]);
  add('personal_sign, regular account, in Spanish, from the in-app browser',
    world(() => [personalSign('r1', { identity: browser() })], { language: 'es' }),
    [FIT, press('Sign')]);
  add('personal_sign: rejected',
    world(() => [personalSign('r1')]),
    [FIT, press('Reject')]);
  add('personal_sign refused: an earlier answer is still running (Approve held, Reject works)',
    world(() => [personalSign('r1')], { answerOutstanding: true }),
    [FIT, press('Sign'), set('the earlier answer ends', (w) => { w.answerOutstanding = false; }), press('Sign')]);
  add('personal_sign refused: canApprove says no (nothing happens)',
    world(() => [personalSign('r1')], { answers: { 'controller.canApprove': false } }),
    [FIT, press('Sign')]);
  add('personal_sign refused: the device prompt refused ("Not approved")',
    world(() => [personalSign('r1')], { answers: { 'biometric.requireLocalAuth': { ok: false, message: 'Authentication was cancelled.' } } }),
    [FIT, press('Sign')]);
  add('personal_sign refused: the claim refused after the device prompt',
    world(() => [personalSign('r1')], { answers: { 'controller.beginApproval': false } }),
    [FIT, press('Sign')]);
  add('personal_sign refused: the recheck throws ("Not approved")',
    world(() => [personalSign('r1')], { answers: { 'controller.approvalRecheck': { throws: 'The connections could not be read.' } } }),
    [FIT, press('Sign')]);
  add('personal_sign refused: stale after the device prompt (the account changed: "Request declined")',
    world(() => [personalSign('r1')], { answers: { 'controller.approvalRecheck': { code: 5100, message: 'The active account changed since this request arrived.' } } }),
    [FIT, press('Sign')]);
  add('personal_sign refused: the signing key refused (signWith)',
    world(() => [personalSign('r1')], { answers: { 'wallet.signWith': 'The active account does not control this address.' } }),
    [FIT, press('Sign')]);
  add('personal_sign from an imported key, with no account label known',
    world(() => [personalSign('r1')], { active: { ...account, imported: true }, accounts: [] }),
    [FIT, press('Sign')]);
  add('sign-in with Ethereum, the domain matching: its card; the clock moves past its expiry',
    world(() => [withSiweGate(personalSign('r1', { text: siweText(OWNER, { expires: NOW_MS + 120_000 }) }))]),
    [FIT, ['tick', 60], ['tick', 120], press('Sign')]);
  add('sign-in with Ethereum for another domain: the domain gate holds Sign until the acknowledgement',
    world(() => [withSiweGate(personalSign('r1', { text: siweText(OWNER, { domain: 'evil.example' }) }))]),
    [FIT, press('Sign'), consent(true), press('Sign')]);
  add('a message that only imitates sign-in with Ethereum, in Spanish',
    world(() => [personalSign('r1', { text: 'app.example wants you to sign in with your Ethereum account:\nnot an address' })], { language: 'es' }),
    [FIT, press('Reject')]);
  add('personal_sign, Kernel smart account: signed by the owner as the smart account',
    world(() => [personalSign('r1', { smart: binding() })], { answers: smartAnswers() }),
    [FIT, press('Sign')]);
  add('personal_sign, smart account refused: the settings changed ("…cannot sign. Reconnect the dApp.")',
    world(() => [personalSign('r1', { smart: binding() })], { answers: smartAnswers({ 'aa.createAaClientFromConfig': kernelBundle({ factory: OTHER }) }) }),
    [FIT, press('Sign')]);
  add('personal_sign, Kernel smart account with a passkey installed: the passkey chosen and signing',
    world(() => [personalSign('r1', { smart: binding() })], { answers: smartAnswers({
      'passkey-native.passkeyGateNow': { ok: true },
      'passkeys.passkeyRecordForAccount': { __tag: 'passkey record', localStatus: 'installed' },
      'passkey-native.loadPasskeyNative': { gate: { ok: true }, native: { __tag: 'passkey native' } },
    }) }),
    [FIT, press('This phone’s passkey'), FIT, press('Sign')]);
  add('personal_sign, passkey refused: no passkey installed on the connected smart account any more',
    world(() => [personalSign('r1', { smart: binding() })], { answers: smartAnswers({
      'passkey-native.passkeyGateNow': { ok: true },
      'passkeys.passkeyRecordForAccount': [{ __tag: 'passkey record', localStatus: 'installed' }, null],
    }) }),
    [FIT, press('This phone’s passkey'), FIT, press('Sign')]);
  add('personal_sign, passkey refused: the passkey gate closed',
    world(() => [personalSign('r1', { smart: binding() })], { answers: smartAnswers({
      'passkey-native.passkeyGateNow': { ok: true },
      'passkeys.passkeyRecordForAccount': { __tag: 'passkey record', localStatus: 'installed' },
      'passkey-native.loadPasskeyNative': { gate: { ok: false, reason: 'Passkeys need a screen lock.' }, native: null },
    }) }),
    [FIT, press('This phone’s passkey'), FIT, press('Sign')]);
  add('personal_sign, passkey refused: the passkey module is not available',
    world(() => [personalSign('r1', { smart: binding() })], { answers: smartAnswers({
      'passkey-native.passkeyGateNow': { ok: true },
      'passkeys.passkeyRecordForAccount': { __tag: 'passkey record', localStatus: 'installed' },
      'passkey-native.loadPasskeyNative': { gate: { ok: true }, native: null },
    }) }),
    [FIT, press('This phone’s passkey'), press('Account key (default)'), press('This phone’s passkey'), FIT, press('Sign')]);

  // ===== typed data =============================================================
  add('typed data, regular account: its summary card, then signed',
    world(() => [typedData('r2')], { answers: { 'tokens.listTokens': [{ caip19: `${CHAIN}/erc20:${TOKEN}`, symbol: 'USDC', decimals: 6, address: TOKEN }] } }),
    [FIT, press('Sign')]);
  add('typed data, regular account, in Spanish, the sheet drawn again with the same request',
    world(() => [typedData('r2')], { language: 'es' }),
    [FIT, ['redraw', 'the same queue'], ['tick', 30], ['redraw', 'again'], press('Sign')]);
  add('typed data from a dApp flagged as a scam: held until the identity acknowledgement',
    world(() => [typedData('r2', { identity: scam() })]),
    [FIT, press('Sign'), consent(true), press('Sign')]);
  add('typed data, Kernel smart account: signed by the owner as the smart account',
    world(() => [typedData('r2', { smart: binding() })], { answers: smartAnswers() }),
    [FIT, press('Sign')]);
  add('typed data, smart account refused: no configuration when signing ("…cannot sign. Reconnect the dApp.")',
    world(() => [typedData('r2', { smart: binding() })], { answers: smartAnswers({ 'aa.isAaConfigured': false }) }),
    [FIT, press('Sign')]);

  // ===== a regular account's transaction ============================================
  add('transaction, regular account: loading, then ready, then approved and sent; the sent view, then Done',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': { defer: 'quote' } } }),
    [FIT, press('Approve & send'), ['resolve', 'quote', ready()], FIT, press('Approve & send'), ['timers'], press('Done')]);
  add('transaction, regular account, in Spanish, the sheet drawn again with the same request; the sent view closed with back',
    world(() => [transaction('r3')], { language: 'es', answers: { 'walletconnect.quoteWcTransaction': ready() } }),
    [FIT, ['redraw', 'the same queue'], press('Approve & send'), ['back']]);
  add('transaction refused: the quote failed (describeSendError)',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': { throws: 'insufficient funds for gas * price + value' } } }),
    [FIT, press('Approve & send'), press('Reject')]);
  add('transaction refused: the simulation failed, held until the override switch; the switch turned off again',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready({ simulation: { ok: false, reason: 'execution reverted: TRANSFER_FAILED' } }) } }),
    [FIT, press('Approve & send'), override(true), FIT, override(false), press('Approve & send'), override(true), press('Approve & send')]);
  add('transaction on an OP-stack network: the layer 1 fee lines between the fee and the total',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready({ opStack: { l1DataFeeEstimate: 5_000_000_000_000n, l1DataFee: 7_000_000_000_000n, operatorFee: 1_000_000_000_000n, unsignedTxBytes: 112 } }) } }),
    [FIT, press('Reject')]);
  add('transaction: the endpoint moved before the device prompt, re-quoted (its note; the override cleared)',
    world(() => [transaction('r3')], { answers: {
      'walletconnect.quoteWcTransaction': ready({ simulation: { ok: false, reason: 'execution reverted' } }),
      'walletconnect.requoteWcTransactionIfMoved': [{ moved: true, next: { quote: eoaQuote({ fee: 63_000_000_000_000n }), url: 'https://other.example', from: OWNER } }, { moved: false }],
      'networks.getEndpoint': { url: 'https://other.example' },
    } }),
    [FIT, override(true), FIT, press('Approve & send'), FIT, press('Approve & send')]);
  add('transaction refused: the re-quote failed (wc.requote.failed)',
    world(() => [transaction('r3')], { answers: {
      'walletconnect.quoteWcTransaction': ready(),
      'walletconnect.requoteWcTransactionIfMoved': { throws: 'nonce too low' },
    } }),
    [FIT, press('Approve & send'), press('Approve & send')]);
  add('transaction: busy while re-quoting (the buttons give way), then approved',
    world(() => [transaction('r3')], { answers: {
      'walletconnect.quoteWcTransaction': ready(),
      'walletconnect.requoteWcTransactionIfMoved': { defer: 'requote' },
    } }),
    [FIT, press('Approve & send'), press('Reject'), ['resolve', 'requote', { moved: false }]]);
  add('transaction refused: the spending limit refused (before the device prompt)',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready(), 'spending.spendingGateForQuote': false } }),
    [FIT, press('Approve & send')]);
  add('transaction refused: the device prompt refused ("Not approved")',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready(), 'biometric.requireLocalAuth': { ok: false, message: 'Authentication was cancelled.' } } }),
    [FIT, press('Approve & send')]);
  add('transaction refused: the endpoint changed after the device prompt (QUOTE_ENDPOINT_CHANGED_TITLE)',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready(), 'networks.getEndpoint': { url: 'https://other.example' } } }),
    [FIT, press('Approve & send')]);
  add('transaction refused: the quote is from another account (released)',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': { quote: eoaQuote(), url: 'https://node.example', from: OTHER } } }),
    [FIT, press('Approve & send')]);
  add('transaction: the send failed (describeSendError, released)',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready(), 'send.sendEvm': { throws: 'replacement transaction underpriced' } } }),
    [FIT, press('Approve & send')]);
  add('transaction: the dApp could not be told; the sent view says so',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready(), 'walletconnect.respondApproved': { throws: 'The relay is not connected.' } } }),
    [FIT, press('Approve & send'), press('Done')]);
  // The parser refuses wallet_sendCalls on a connection made with the regular account, so the queue never holds
  // such an item; this one is parsed as on a Kernel connection and then given no smart account, to reach the
  // sheet's own refusal and the provider's release behind it.
  add('a batch on a regular account refused ("Batches are only served on smart-account connections.")',
    world(() => [batch('r4', { smart: null, options: kernel })]),
    [FIT, press('Approve & send batch'), press('Reject')]);
  add('a permission request on a regular account refused ("Permission requests are served only on Kernel smart-account connections.")',
    world(() => [permissions('r5', { smart: null })]),
    [FIT, press('Grant & install'), press('Decline')]);

  // ===== a smart account's transaction ===============================================
  add('transaction, Kernel smart account: the bundler estimate, then approved; included; the sent view',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.prepareAaCalls': { defer: 'estimate' } }) }),
    [FIT, press('Approve & send'), ['resolve', 'estimate', aaQuote({ deployed: false })], FIT, press('Approve & send'), press('Done')]);
  add('transaction, smart account, sponsored, in Spanish',
    world(() => [transaction('r6', { smart: binding() })], { language: 'es', answers: smartAnswers({ 'aa.prepareAaCalls': aaQuote({ sponsored: true, fee: 0n }) }) }),
    [FIT, press('Reject')]);
  add('transaction, smart account: busy under the pre-prompt guard while the fee floor is re-read',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.checkAaQuoteBeforeApproval': { defer: 'floor' } }) }),
    [FIT, press('Approve & send'), press('Reject'), ['resolve', 'floor', undefined]]);
  add('transaction, smart account refused: no verified configuration any more',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.isAaConfigured': false }) }),
    [FIT, press('Approve & send'), press('Reject')]);
  add('transaction, smart account refused: the settings changed since the connection',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.createAaClientFromConfig': simpleBundle() }) }),
    [FIT, press('Approve & send')]);
  add('transaction, smart account refused: the configured smart account is another one (the sender mismatch)',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.prepareAaCalls': aaQuote({ sender: OTHER_SMART }) }) }),
    [FIT, press('Approve & send')]);
  add('transaction, smart account refused: the bundler estimate failed (wc.error.bundlerEstimate)',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.prepareAaCalls': { throws: 'The bundler did not answer.' } }) }),
    [FIT, press('Approve & send')]);
  add('transaction, smart account refused: the fee rose before the device prompt, then quoted again and approved',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.checkAaQuoteBeforeApproval': [{ throws: 'The bundler now asks for a higher fee.' }, undefined] }) }),
    [FIT, press('Approve & send'), FIT, press('Approve & send')]);
  add('transaction, smart account refused: the spending limit refused, then quoted again',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'spending.spendingGateForQuote': [false, true] }) }),
    [FIT, press('Approve & send'), FIT, press('Approve & send')]);
  add('transaction, smart account refused: the device prompt refused ("Not approved"), then quoted again',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'biometric.requireLocalAuth': [{ ok: false, message: 'Authentication was cancelled.' }, { ok: true }] }) }),
    [FIT, press('Approve & send'), FIT, press('Approve & send')]);
  add('transaction, smart account: not included within the wait (the not-included view)',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.waitForAaReceipt': { throws: 'timeout' } }) }),
    [FIT, press('Approve & send'), press('Done')]);
  add('transaction, smart account: the send refused by the bundler (describeAaError)',
    world(() => [transaction('r6', { smart: binding() })], { answers: smartAnswers({ 'aa.sendAa': { throws: 'AA21 didn\'t pay prefund' } }) }),
    [FIT, press('Approve & send')]);

  // ===== a smart account's batch =====================================================
  add('batch, Kernel smart account: approved, the dApp answered with the id, the receipt arrives in the sent view',
    world(() => [batch('r7')], { answers: smartAnswers({ 'aa.prepareAaCalls': aaQuote({ calls: [{ to: RECIPIENT, value: 10_000_000_000_000_000n, data: new Uint8Array() }, { to: TOKEN, value: 0n, data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]) }] }), 'aa.waitForAaReceipt': { defer: 'receipt' } }) }),
    [FIT, press('Approve & send batch'), ['resolve', 'receipt', { summary: { txHash: `0x${'7b'.repeat(32)}`, success: true } }], press('Done')]);
  add('batch of one call, in Spanish; the receipt not found in time',
    world(() => [batch('r7', { calls: 1 })], { language: 'es', answers: smartAnswers({ 'aa.waitForAaReceipt': { throws: 'timeout' } }) }),
    [FIT, press('Approve & send batch'), press('Done')]);
  add('batch refused: a batch with this id was already submitted',
    world(() => [batch('r7', { callsId: '0x1234' })], { answers: smartAnswers({ 'walletconnect.findCallsRecord': { __tag: 'calls record' } }) }),
    [FIT, press('Approve & send batch')]);
  add('batch refused: the spending limit refused',
    world(() => [batch('r7')], { answers: smartAnswers({ 'spending.spendingGateForQuote': false }) }),
    [FIT, press('Approve & send batch')]);

  // ===== permission requests =======================================================
  const permissionAnswers = (over = {}) => smartAnswers({
    'sessions.prepareSessionInstall': { install: { __tag: 'install', permissionId }, quote: aaQuote({ calls: [{ to: SMART, value: 0n, data: new Uint8Array([1, 2]) }] }) },
    // The install sends through the wallet's key: its submit is called with the quote, as installSession does.
    'sessions.installSession': async (args) => {
      await args.submit(args.quote);
      return { record: { __tag: 'pending record' }, userOpHash: `0x${'1a'.repeat(32)}` };
    },
    'sessions.finalizeSessionInstall': { record: installRecord(), receipt: { txHash: `0x${'2b'.repeat(32)}`, success: true }, status: { kind: 'installed' } },
    ...over,
  });
  add('permission request: narrowed (a call dropped, a shorter expiry), re-quoted each time, then declined',
    world(() => [permissions('r8')], { answers: permissionAnswers() }),
    [FIT, ['press', { el: 'Button', titleHas: 'call 2' }], FIT, ['press', { el: 'Button', titleHas: '10 minutes' }], FIT, ['press', { el: 'Button', titleHas: 'Expiry as requested' }], FIT, press('Decline')]);
  add('permission request: narrowing refused (the last call kept: narrowGrant\'s error shown)',
    world(() => [permissions('r8')], { answers: permissionAnswers() }),
    [FIT, ['press', { el: 'Button', titleHas: 'call 2' }], FIT, ['press', { el: 'Button', titleHas: 'call 1' }], FIT, press('Decline')]);
  add('permission request that does not allow changes, in Spanish',
    world(() => [permissions('r8', { adjust: false })], { language: 'es', answers: permissionAnswers() }),
    [FIT, press('Decline')]);
  add('permission request refused: the account is not Kernel (settings changed)',
    world(() => [permissions('r8')], { answers: permissionAnswers({ 'aa.createAaClientFromConfig': simpleBundle() }) }),
    [FIT, press('Grant & install'), press('Decline')]);
  add('permission request refused: no verified configuration any more',
    world(() => [permissions('r8')], { answers: permissionAnswers({ 'aa.isAaConfigured': false }) }),
    [FIT, press('Grant & install')]);
  add('permission request: granted and installed; the dApp answered',
    world(() => [permissions('r8')], { answers: permissionAnswers() }),
    [FIT, press('Grant & install')]);
  add('permission request: the install not confirmed (reverted)',
    world(() => [permissions('r8')], { answers: permissionAnswers({ 'sessions.finalizeSessionInstall': { record: installRecord('failed'), receipt: { txHash: `0x${'2b'.repeat(32)}`, success: false }, status: { kind: 'reverted' } } }) }),
    [FIT, press('Grant & install')]);
  add('permission request: the install not included within two minutes',
    world(() => [permissions('r8')], { answers: permissionAnswers({ 'sessions.finalizeSessionInstall': { throws: 'timeout' } }) }),
    [FIT, press('Grant & install')]);
  add('permission request: installed, but the dApp could not be told',
    world(() => [permissions('r8')], { answers: permissionAnswers({ 'walletconnect.respondApproved': { throws: 'The relay is not connected.' } }) }),
    [FIT, press('Grant & install')]);
  add('permission request refused: the fee rose before the device prompt',
    world(() => [permissions('r8')], { answers: permissionAnswers({ 'aa.checkAaQuoteBeforeApproval': { throws: 'The bundler now asks for a higher fee.' } }) }),
    [FIT, press('Grant & install')]);
  add('permission request on the main network: the audit warning',
    world(() => [permissions('r8', { chain: MAINNET, smart: binding({ chain: MAINNET }) })], { evmChain: EVM_MAINNET, answers: permissionAnswers() }),
    [FIT, press('Decline')]);

  // ===== the queue, the lock and the provider ============================================
  add('two requests in the queue: the first answered, the second shown at its top on a sheet of its own',
    world(() => [personalSign('r1'), typedData('r2')]),
    [FIT, press('Sign'), press('Sign'), FIT, press('Reject')]);
  add('locked: nothing is shown and nothing can be pressed; unlocked: the request is shown',
    world(() => [personalSign('r1')], { locked: true }),
    [FIT, press('Sign'), set('unlocked', (w) => { w.locked = false; }), FIT, press('Sign')]);
  add('locked while the request is shown: the sheet goes away; unlocked: a new sheet at the top',
    world(() => [transaction('r3')], { answers: { 'walletconnect.quoteWcTransaction': ready() } }),
    [FIT, set('locked', (w) => { w.locked = true; }), press('Approve & send'), set('unlocked', (w) => { w.locked = false; }), press('Approve & send'), FIT, press('Approve & send')]);
  add('no wallet ready: approvals held',
    world(() => [personalSign('r1')], { status: 'loading' }),
    [FIT, press('Sign')]);

  return S;
}

/**
 * The record of every scenario on the app at `appRoot` (with `overlay` texts in place of files): each scenario's
 * name, number of lines and the SHA-256 of its lines, the same for the whole record, and the lines themselves.
 * fixtures/wc-approval-record.json holds { scenarios, whole } as taken on the tree before the sheet was split.
 */
export async function approvalRecord(appRoot, overlay = {}) {
  const { createHash } = await import('node:crypto');
  const { runScenario, traceLines } = await import('./wc-approval-trace.mjs');
  const digest = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex');
  const scenarios = [];
  const all = [];
  for (const sc of await approvalScenarios(appRoot)) {
    const lines = traceLines(sc.name, await runScenario(appRoot, sc, overlay));
    all.push(...lines);
    scenarios.push([sc.name, lines.length, digest(lines)]);
  }
  return { scenarios, whole: [all.length, digest(all)], lines: all };
}

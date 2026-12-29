// Exercises multi-account support (phase 6 item 3) fully offline:
//  - the account store in src/wallet/accounts.ts (add, rename, hide, show,
//    index never reused, corrupt / tampered storage), against an in-memory
//    KeyValueStore standing in for AsyncStorage;
//  - a stored record this version cannot read (a newer version, not JSON,
//    no array of accounts, a failed read) is never written over by any of
//    the eleven functions that save the list, with a mutant per function;
//  - the way out of that state: the warning and "Reset account list" in
//    Settings → Accounts only while the list cannot be read, the
//    confirmation's Cancel changing nothing, the reset removing the record
//    and the list loaded again as launch loads it, and importing or removing
//    a key while the record cannot be read (left as they are), with mutants;
//  - the ONE derivation mapping (derivationArgsFor) for all four chains,
//    cross-checked against independent implementations: ethers
//    HDNodeWallet (its own BIP-32) for EVM, and for Bitcoin/Dogecoin the
//    ethers-derived public key encoded by bitcoinjs-lib; ed25519-hd-key
//    (its own SLIP-0010) + @solana/web3.js Keypair for Solana;
//  - the account-0 invariant (byte-identical to the pre-multi-account
//    (0, 0) derivation, plus pinned literals);
//  - the signing half of WalletContext.signWith (deriveSignerFor): the
//    active account's key signs, signatures recover to its address, and a
//    signer/address mismatch refuses before signing;
//  - the ERC-4337 counterfactual per account (salt = account index), with
//    account 0 identical to the pre-change spec construction;
//  - WalletConnect session-address binding in WcController.
//
// Every key comes from the standard BIP-39 test mnemonic ("abandon ...
// about", public knowledge). Nothing touches the network.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-accounts.mjs

import {
  bitcoinKeyProvider,
  dogecoinKeyProvider,
  evmKeyProvider,
  mnemonicToSeed,
  solanaKeyProvider,
} from '@shiba-wallet/core';
import { createSimpleAccountSpec, toHex } from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import * as bitcoin from 'bitcoinjs-lib';
import { derivePath as ed25519DerivePath } from 'ed25519-hd-key';
import { Keypair, PublicKey } from '@solana/web3.js';
import { createPublicKey, verify as nodeVerify } from 'node:crypto';
import {
  ACCOUNT_CHANGED_MESSAGE,
  BIP32_HARDENED_OFFSET,
  MAX_ACCOUNTS,
  accountLabel,
  addAccount,
  defaultAccountsState,
  deriveChainAccounts,
  deriveForAccount,
  deriveSignerFor,
  derivationArgsFor,
  hideAccount,
  loadAccounts,
  renameAccount,
  resetAccounts,
  sameAccountAddress,
  sanitizeAccountName,
  setActiveAccount,
  unhideAccount,
  visibleAccounts,
} from '../src/wallet/accounts.ts';
import { createAaClient } from '../src/wallet/aa.ts';
import {
  WC_ERRORS,
  accountMismatchMessage,
  sessionAccountNote,
  sessionAddressesOf,
  summarizeSessions,
} from '../src/wallet/walletconnect.ts';
import { WcController } from '../src/wallet/wc-controller.ts';
import { check, failed, passed } from './harness.mjs';

async function checkRejects(name, fn, messagePart) {
  try {
    const value = await fn();
    check(name, false, `expected an error, got ${JSON.stringify(value)}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, message.includes(messagePart), `error was: ${message}`);
  }
}

function checkThrows(name, fn, messagePart) {
  try {
    const value = fn();
    check(name, false, `expected an error, got ${JSON.stringify(value)}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    check(name, message.includes(messagePart), `error was: ${message}`);
  }
}

const ACCOUNTS_KEY = 'shiba-wallet.accounts.v1';

function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
  };
}

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = mnemonicToSeed(TEST_MNEMONIC);

const EVM = evmKeyProvider.chainId;
const BTC = bitcoinKeyProvider.chainId;
const DOGE = dogecoinKeyProvider.chainId;
const SOL = solanaKeyProvider.chainId;

// ------------------------------------------------------------- store

console.log('check-accounts: account store');
{
  const store = memoryStore();
  let state = await loadAccounts(store);
  check('empty storage → default list', JSON.stringify(state) === JSON.stringify(defaultAccountsState()));
  check('default is [Account 1 = index 0], active 0, next 1',
    state.accounts.length === 1 && state.accounts[0].index === 0 && state.accounts[0].name === 'Account 1' &&
      state.activeIndex === 0 && state.nextIndex === 1);

  let r = await addAccount(null, store);
  check('add → index 1 named "Account 2"', r.account.index === 1 && r.account.name === 'Account 2');
  check('add does not switch', r.state.activeIndex === 0);
  r = await addAccount('  Savings‮  ', store);
  check('add with a name → index 2, sanitized (bidi override stripped, trimmed)', r.account.index === 2 && r.account.name === 'Savings');
  await checkRejects('add with an over-long name is refused', () => addAccount('x'.repeat(33), store), 'at most 32');
  state = await loadAccounts(store);
  check('refused add persisted nothing (nextIndex still 3)', state.nextIndex === 3 && state.accounts.length === 3);
  check('whitespace-only name falls back to the default', (await addAccount('   ', store)).account.name === 'Account 4');

  state = await renameAccount(1, 'Trading​ desk', store);
  check('rename sanitizes (zero-width space stripped)', state.accounts.find((a) => a.index === 1).name === 'Trading desk');
  await checkRejects('rename to empty is refused', () => renameAccount(1, ' ​ ', store), 'Enter a name for this account');
  await checkRejects('rename of an unknown index is refused', () => renameAccount(99, 'X', store), 'no account with index 99');
  check('sanitizeAccountName shares the contacts rules', sanitizeAccountName('a\u0000b').ok && sanitizeAccountName('a\u0000b').name === 'ab');

  await checkRejects('account 0 cannot be hidden', () => hideAccount(0, store), 'cannot be hidden');
  await setActiveAccount(2, store);
  await checkRejects('the active account cannot be hidden', () => hideAccount(2, store), 'active account');
  await setActiveAccount(0, store);
  state = await hideAccount(2, store);
  check('hide keeps the entry and its index', state.accounts.some((a) => a.index === 2 && a.hidden));
  check('hidden account is not listed as visible', !visibleAccounts(state).some((a) => a.index === 2));
  await checkRejects('a hidden account cannot be made active', () => setActiveAccount(2, store), 'hidden');
  r = await addAccount(null, store);
  check('INDEX NEVER REUSED: add after hide takes index 4, not 2', r.account.index === 4);
  state = await unhideAccount(2, store);
  check('show again restores the same index and name', state.accounts.some((a) => a.index === 2 && !a.hidden && a.name === 'Savings'));
  await checkRejects('switching to an unknown index is refused', () => setActiveAccount(42, store), 'no account with index 42');
  state = await setActiveAccount(4, store);
  check('active index persists', (await loadAccounts(store)).activeIndex === 4);

  // Round-trip: stored JSON is versioned.
  const stored = JSON.parse(store.map.get(ACCOUNTS_KEY));
  check('stored under a versioned key with version 1', stored.version === 1 && Array.isArray(stored.accounts));

  state = await resetAccounts(store);
  check('reset restores the default list', JSON.stringify(state) === JSON.stringify(defaultAccountsState()) &&
    JSON.stringify(await loadAccounts(store)) === JSON.stringify(defaultAccountsState()));
}

console.log('check-accounts: corrupt / tampered storage');
{
  // A record this version cannot read is read as the default list marked unreadable (every save is then
  // refused; see "an account record this version cannot read" below).
  const def = JSON.stringify({ ...defaultAccountsState(), unreadable: true });
  check('corrupt JSON → default, marked unreadable', JSON.stringify(await loadAccounts(memoryStore({ [ACCOUNTS_KEY]: '{not json' }))) === def);
  check('wrong version → default, marked unreadable', JSON.stringify(await loadAccounts(memoryStore({ [ACCOUNTS_KEY]: JSON.stringify({ version: 2, accounts: [] }) }))) === def);
  check('non-object → default, marked unreadable', JSON.stringify(await loadAccounts(memoryStore({ [ACCOUNTS_KEY]: '42' }))) === def);
  const throwing = { getItem: async () => { throw new Error('disk'); }, setItem: async () => {} };
  check('unreadable storage → default, marked unreadable (never throws)', JSON.stringify(await loadAccounts(throwing)) === def);
  check('nothing stored → the default list, not marked', JSON.stringify(await loadAccounts(memoryStore())) === JSON.stringify(defaultAccountsState()));

  const tampered = {
    version: 1,
    accounts: [
      { index: 3, name: 'Three', hidden: false },
      { index: 3, name: 'Duplicate three', hidden: false },
      { index: -1, name: 'Negative' },
      { index: 1.5, name: 'Fraction' },
      { index: BIP32_HARDENED_OFFSET, name: 'Too big' },
      { index: 5, name: 'bad‮name', hidden: true },
      'garbage',
      null,
    ],
    activeIndex: 5,
    nextIndex: 2,
  };
  const s = await loadAccounts(memoryStore({ [ACCOUNTS_KEY]: JSON.stringify(tampered) }));
  check('duplicate / negative / fractional / >= 2^31 / garbage entries dropped',
    JSON.stringify(s.accounts.map((a) => a.index)) === JSON.stringify([0, 3, 5]), JSON.stringify(s.accounts));
  check('first duplicate kept', s.accounts.find((a) => a.index === 3).name === 'Three');
  check('missing account 0 re-inserted', s.accounts[0].index === 0 && s.accounts[0].name === 'Account 1' && !s.accounts[0].hidden);
  check('unsanitized stored name replaced by the default (account kept)', s.accounts.find((a) => a.index === 5).name === 'Account 6');
  check('hidden active index falls back to 0', s.activeIndex === 0);
  check('nextIndex never below max index + 1', s.nextIndex === 6);
  const s2 = await loadAccounts(memoryStore({ [ACCOUNTS_KEY]: JSON.stringify({ version: 1, accounts: [{ index: 0, name: 'Main', hidden: true }], activeIndex: 9, nextIndex: 1 }) }));
  check('account 0 can never be stored hidden', s2.accounts[0].hidden === false && s2.accounts[0].name === 'Main');
  check('unknown active index falls back to 0', s2.activeIndex === 0);

  const full = memoryStore();
  for (let i = 1; i < MAX_ACCOUNTS; i += 1) await addAccount(null, full);
  await checkRejects(`the ${MAX_ACCOUNTS}-account cap is enforced`, () => addAccount(null, full), `maximum of ${MAX_ACCOUNTS}`);
}

// ------------------------------------------------------- derivation mapping

console.log('check-accounts: derivation mapping (derivationArgsFor)');
{
  check('EVM account N → (account 0, addressIndex N)', JSON.stringify(derivationArgsFor(EVM, 7)) === JSON.stringify({ account: 0, addressIndex: 7 }));
  check('Sepolia (any eip155) uses the same EVM mapping', JSON.stringify(derivationArgsFor('eip155:11155111', 7)) === JSON.stringify({ account: 0, addressIndex: 7 }));
  for (const [name, id] of [['Bitcoin', BTC], ['Dogecoin', DOGE], ['Solana', SOL]]) {
    check(`${name} account N → (account N, addressIndex 0)`, JSON.stringify(derivationArgsFor(id, 7)) === JSON.stringify({ account: 7, addressIndex: 0 }));
  }
  checkThrows('unknown chain family throws (no silent default)', () => derivationArgsFor('cosmos:cosmoshub-4', 1), 'No account derivation mapping');
  checkThrows('negative index throws', () => derivationArgsFor(EVM, -1), 'Invalid account index');
  checkThrows('index >= 2^31 throws', () => derivationArgsFor(BTC, BIP32_HARDENED_OFFSET), 'Invalid account index');
  checkThrows('fractional index throws', () => derivationArgsFor(SOL, 0.5), 'Invalid account index');

  const expectPaths = (n) => ({
    [EVM]: `m/44'/60'/0'/0/${n}`,
    [BTC]: `m/84'/0'/${n}'/0/0`,
    [DOGE]: `m/44'/3'/${n}'/0/0`,
    [SOL]: `m/44'/501'/${n}'/0'`,
  });
  for (const n of [0, 1, 2]) {
    const set = deriveChainAccounts(seed, n);
    const want = expectPaths(n);
    check(`account ${n}: paths are exactly the ADR D8 table`, set.every((c) => c.path === want[c.chainId]),
      JSON.stringify(set.map((c) => c.path)));
  }
}

console.log('check-accounts: independent cross-checks');
const ethRoot = ethers.HDNodeWallet.fromPhrase(TEST_MNEMONIC, '', 'm');
const vectors = {};
{
  // EVM accounts 0–2 vs ethers HDNodeWallet at m/44'/60'/0'/0/N.
  for (const n of [0, 1, 2]) {
    const ours = deriveForAccount(evmKeyProvider, seed, n).address;
    const theirs = ethRoot.derivePath(`m/44'/60'/0'/0/${n}`).address;
    vectors[`evm${n}`] = ours;
    check(`EVM account ${n} == ethers m/44'/60'/0'/0/${n} (${theirs})`, ours === theirs, ours);
  }
  check('EVM account 1 != ethers m/44\'/60\'/1\'/0/0 (the layout NOT used)',
    deriveForAccount(evmKeyProvider, seed, 1).address !== ethRoot.derivePath("m/44'/60'/1'/0/0").address);

  // Bitcoin accounts 0–1: ethers derives the key (independent BIP-32),
  // bitcoinjs-lib encodes the P2WPKH address (independent bech32 + hash160).
  for (const n of [0, 1]) {
    const pub = Buffer.from(ethers.getBytes(ethRoot.derivePath(`m/84'/0'/${n}'/0/0`).publicKey));
    const theirs = bitcoin.payments.p2wpkh({ pubkey: pub }).address;
    const ours = deriveForAccount(bitcoinKeyProvider, seed, n).address;
    vectors[`btc${n}`] = ours;
    check(`Bitcoin account ${n} == ethers+bitcoinjs m/84'/0'/${n}'/0/0 (${theirs})`, ours === theirs, ours);
  }
  // BIP-84's published test vector (same mnemonic): m/84'/0'/0'/0/0.
  check('Bitcoin account 0 == BIP-84 official vector bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    vectors.btc0 === 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');

  // Dogecoin accounts 0–1: ethers key, bitcoinjs P2PKH with Dogecoin's
  // pubKeyHash version 0x1e (dogecoin/dogecoin chainparams.cpp).
  const dogeNet = { ...bitcoin.networks.bitcoin, pubKeyHash: 0x1e, scriptHash: 0x16, wif: 0x9e };
  for (const n of [0, 1]) {
    const pub = Buffer.from(ethers.getBytes(ethRoot.derivePath(`m/44'/3'/${n}'/0/0`).publicKey));
    const theirs = bitcoin.payments.p2pkh({ pubkey: pub, network: dogeNet }).address;
    const ours = deriveForAccount(dogecoinKeyProvider, seed, n).address;
    vectors[`doge${n}`] = ours;
    check(`Dogecoin account ${n} == ethers+bitcoinjs m/44'/3'/${n}'/0/0 (${theirs})`, ours === theirs, ours);
  }

  // Solana accounts 0–1: ed25519-hd-key (independent SLIP-0010) + web3.js.
  const seedHex = Buffer.from(seed).toString('hex');
  for (const n of [0, 1]) {
    const { key } = ed25519DerivePath(`m/44'/501'/${n}'/0'`, seedHex);
    const theirs = Keypair.fromSeed(key).publicKey.toBase58();
    const ours = deriveForAccount(solanaKeyProvider, seed, n).address;
    vectors[`sol${n}`] = ours;
    check(`Solana account ${n} == ed25519-hd-key+web3.js m/44'/501'/${n}'/0' (${theirs})`, ours === theirs, ours);
  }
}

console.log('check-accounts: account-0 invariant');
{
  // The pre-multi-account app derived every chain with (account 0, index 0).
  const before = [evmKeyProvider, bitcoinKeyProvider, dogecoinKeyProvider, solanaKeyProvider].map((p) => {
    const a = p.deriveAccount(seed, 0, 0);
    return { chainId: p.chainId, address: a.address, path: a.path, pub: toHex(a.publicKey) };
  });
  const after = deriveChainAccounts(seed, 0);
  for (const b of before) {
    const a = after.find((x) => x.chainId === b.chainId);
    const pubAfter = toHex(deriveForAccount(
      [evmKeyProvider, bitcoinKeyProvider, dogecoinKeyProvider, solanaKeyProvider].find((p) => p.chainId === b.chainId), seed, 0).publicKey);
    check(`${b.chainId}: account 0 address, path and public key byte-identical to (0, 0)`,
      a && a.address === b.address && a.path === b.path && pubAfter === b.pub);
  }
  // Pinned literals (standard test mnemonic), so a mapping change cannot
  // slip through by changing both sides of the comparison above.
  const pinned = {
    [EVM]: ['0x9858EfFD232B4033E47d90003D41EC34EcaEda94', "m/44'/60'/0'/0/0"],
    [BTC]: ['bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', "m/84'/0'/0'/0/0"],
    [DOGE]: ['DBus3bamQjgJULBJtYXpEzDWQRwF5iwxgC', "m/44'/3'/0'/0/0"],
    [SOL]: ['HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk', "m/44'/501'/0'/0'"],
  };
  for (const a of after) {
    check(`${a.chainId}: account 0 pinned ${pinned[a.chainId][0]}`, a.address === pinned[a.chainId][0] && a.path === pinned[a.chainId][1]);
  }
  const pinned1 = {
    [EVM]: '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0',
    [BTC]: 'bc1qku0qh0mc00y8tk0n65x2tqw4trlspak0fnjmfz',
    [DOGE]: 'DEiUcV7xvCRdpQmsW3i8T9EVsb7zeiUQRt',
    [SOL]: 'Hh8QwFUA6MtVu1qAoq12ucvFHNwCcVTV7hpWjeY1Hztb',
  };
  for (const a of deriveChainAccounts(seed, 1)) {
    check(`${a.chainId}: account 1 pinned ${pinned1[a.chainId]}`, a.address === pinned1[a.chainId]);
  }
  check('EVM account 2 pinned 0xb6716976A3ebe8D39aCEB04372f22Ff8e6802D7A',
    deriveChainAccounts(seed, 2).find((a) => a.chainId === EVM).address === '0xb6716976A3ebe8D39aCEB04372f22Ff8e6802D7A');
}

// ------------------------------------------------------------- signing

console.log('check-accounts: signWith-equivalent signing (deriveSignerFor)');
{
  const digest = ethers.getBytes(ethers.keccak256(ethers.toUtf8Bytes('multi-account signing check')));
  for (const n of [0, 1, 2]) {
    const expected = vectors[`evm${n}`];
    const signer = deriveSignerFor(evmKeyProvider, seed, n, expected);
    const sig = signer.sign(digest); // r || s || recid (65 bytes)
    const recovered = ethers.recoverAddress(digest, {
      r: ethers.hexlify(sig.slice(0, 32)),
      s: ethers.hexlify(sig.slice(32, 64)),
      v: 27 + sig[64],
    });
    check(`EVM active account ${n}: signature recovers to ${expected}`, recovered === expected, recovered);
  }
  check('EVM expected-address match is case-insensitive',
    deriveSignerFor(evmKeyProvider, seed, 1, vectors.evm1.toLowerCase()).address === vectors.evm1);
  checkThrows('active account 1 but prepared for account 0 → refused before signing',
    () => deriveSignerFor(evmKeyProvider, seed, 1, vectors.evm0), ACCOUNT_CHANGED_MESSAGE);
  checkThrows('empty expected address → refused', () => deriveSignerFor(evmKeyProvider, seed, 0, ''), ACCOUNT_CHANGED_MESSAGE);
  checkThrows('Bitcoin: prepared for account 0, active 1 → refused', () => deriveSignerFor(bitcoinKeyProvider, seed, 1, vectors.btc0), ACCOUNT_CHANGED_MESSAGE);
  check('Bitcoin active account 1: signer public key hashes to account 1 address',
    bitcoin.payments.p2wpkh({ pubkey: Buffer.from(deriveSignerFor(bitcoinKeyProvider, seed, 1, vectors.btc1).publicKey) }).address === vectors.btc1);
  const solSigner = deriveSignerFor(solanaKeyProvider, seed, 1, vectors.sol1);
  const msg = new TextEncoder().encode('solana message');
  // Verified with Node's built-in (OpenSSL) Ed25519, independent of noble.
  const solKey = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(new PublicKey(vectors.sol1).toBytes()).toString('base64url') },
    format: 'jwk',
  });
  check('Solana active account 1: signature verifies under account 1 public key (node:crypto Ed25519)',
    nodeVerify(null, Buffer.from(msg), solKey, Buffer.from(solSigner.sign(msg))));
  checkThrows('Solana: prepared for account 1, active 0 → refused', () => deriveSignerFor(solanaKeyProvider, seed, 0, vectors.sol1), ACCOUNT_CHANGED_MESSAGE);
  check('non-EVM comparison is exact', !sameAccountAddress(SOL, vectors.sol1, vectors.sol1.toLowerCase()));
}

// ------------------------------------------------------------------ AA

console.log('check-accounts: ERC-4337 counterfactual per account (salt = account index)');
{
  const FACTORY = '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985';
  const GET_ADDRESS = ethers.id('getAddress(address,uint256)').slice(0, 10);
  const CREATE_ACCOUNT = ethers.id('createAccount(address,uint256)').slice(0, 10);
  const coder = ethers.AbiCoder.defaultAbiCoder();
  // FAKE factory: answers getAddress(owner, salt) with a real CREATE2
  // computation (ethers.getCreate2Address) over a stand-in init-code hash
  // that commits to the owner — the same shape as SimpleAccountFactory,
  // where the owner is inside the proxy's init code and salt is bytes32(salt).
  const calls = [];
  const fakeNode = async (method, params) => {
    if (method !== 'eth_call') throw new Error(`unexpected ${method}`);
    const { to, data } = params[0];
    calls.push(data);
    if (to.toLowerCase() !== FACTORY.toLowerCase() || !data.startsWith(GET_ADDRESS)) throw new Error('unexpected call');
    const [owner, salt] = coder.decode(['address', 'uint256'], '0x' + data.slice(10));
    const address = ethers.getCreate2Address(
      FACTORY,
      ethers.zeroPadValue(ethers.toBeHex(salt), 32),
      ethers.keccak256(coder.encode(['address'], [owner])),
    );
    return ethers.zeroPadValue(address, 32);
  };
  const bundleFor = (accountIndex) =>
    createAaClient({
      nodeUrl: 'https://node.example',
      bundlerUrl: 'https://bundler.example',
      factory: FACTORY,
      transportFor: () => fakeNode,
      ...(accountIndex === undefined ? {} : { accountIndex }),
    });
  const ownerOf = (address) => ({ address });

  // Account 0: before (the pre-change construction — spec with no salt)
  // vs after (createAaClient with and without accountIndex 0).
  const beforeSpec = createSimpleAccountSpec({ factory: FACTORY, node: fakeNode });
  calls.length = 0;
  const before = await beforeSpec.getAddress(ownerOf(vectors.evm0));
  const beforeCall = calls[0];
  calls.length = 0;
  const afterDefault = await bundleFor(undefined).spec.getAddress(ownerOf(vectors.evm0));
  const afterDefaultCall = calls[0];
  calls.length = 0;
  const after0 = await bundleFor(0).spec.getAddress(ownerOf(vectors.evm0));
  const after0Call = calls[0];
  check('account 0: counterfactual unchanged (before == after, accountIndex omitted)', before === afterDefault, `${before} vs ${afterDefault}`);
  check('account 0: counterfactual unchanged (before == after, accountIndex 0)', before === after0, `${before} vs ${after0}`);
  check('account 0: getAddress calldata byte-identical before/after', beforeCall === afterDefaultCall && beforeCall === after0Call);
  const handBuilt = GET_ADDRESS + coder.encode(['address', 'uint256'], [vectors.evm0, 0n]).slice(2);
  check('account 0: calldata == hand-built getAddress(owner0, 0)', after0Call.toLowerCase() === handBuilt.toLowerCase());

  calls.length = 0;
  const b1 = bundleFor(1);
  const sa1 = await b1.spec.getAddress(ownerOf(vectors.evm1));
  const [owner1, salt1] = coder.decode(['address', 'uint256'], '0x' + calls[0].slice(10));
  check('account 1: getAddress carries owner = account 1 EOA and salt = 1', owner1 === vectors.evm1 && salt1 === 1n);
  check('account 1: smart account differs from account 0', sa1 !== after0);
  const fa1 = await b1.spec.getFactoryArgs(ownerOf(vectors.evm1));
  const [fOwner, fSalt] = coder.decode(['address', 'uint256'], '0x' + toHex(fa1.factoryData).slice(10));
  check('account 1: deployment factoryData = createAccount(owner1, 1)',
    toHex(fa1.factoryData).startsWith(CREATE_ACCOUNT) && fOwner === vectors.evm1 && fSalt === 1n && fa1.factory === FACTORY);
  const fa0 = await bundleFor(0).spec.getFactoryArgs(ownerOf(vectors.evm0));
  const fa0Before = await beforeSpec.getFactoryArgs(ownerOf(vectors.evm0));
  check('account 0: deployment factoryData byte-identical before/after', toHex(fa0.factoryData) === toHex(fa0Before.factoryData));
  calls.length = 0;
  await bundleFor(2).spec.getAddress(ownerOf(vectors.evm2));
  check('account 2: salt = 2', coder.decode(['address', 'uint256'], '0x' + calls[0].slice(10))[1] === 2n);
  checkThrows('negative account index refused by createAaClient', () => bundleFor(-1), 'Invalid account index');
}

// -------------------------------------------------------- WalletConnect

console.log('check-accounts: WalletConnect session binding');
{
  const M = 'eip155:1';
  const A0 = vectors.evm0;
  const A1 = vectors.evm1;
  const labels = { [A0.toLowerCase()]: accountLabel('Account 1', A0), [A1.toLowerCase()]: accountLabel('Account 2', A1) };
  const labelFor = (address) => labels[address.toLowerCase()] ?? null;

  function fakeKit(sessions) {
    const handlers = new Map();
    const calls = { respond: [], reject: [] };
    return {
      calls,
      sessions,
      approveSession: async () => {},
      rejectSession: async (a) => void calls.reject.push(a),
      respondSessionRequest: async (a) => void calls.respond.push(a),
      disconnectSession: async () => {},
      pair: async () => {},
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
  const session = (topic, address) => ({
    [topic]: {
      topic,
      peer: { metadata: { name: 'Uniswap', url: 'https://app.example' } },
      namespaces: { eip155: { accounts: [`${M}:${address}`], methods: ['personal_sign', 'eth_sendTransaction'] } },
    },
  });
  const sign = (id, address, topic = 'T0') => ({
    id,
    topic,
    params: { chainId: M, request: { method: 'personal_sign', params: ['0x68656c6c6f', address] } },
  });
  const sendTx = (id, topic = 'T0') => ({
    id,
    topic,
    // No `from`: previously accepted as "the wallet's account", so it
    // must now be bound through the session, not the active account.
    params: { chainId: M, request: { method: 'eth_sendTransaction', params: [{ to: A0, value: '0x1' }] } },
  });

  check('sessionAddressesOf reads the bound address', JSON.stringify(sessionAddressesOf(session('T0', A0).T0)) === JSON.stringify([A0]));
  check('sessionAddressesOf dedupes case-insensitively and ignores junk',
    JSON.stringify(sessionAddressesOf({ namespaces: { eip155: { accounts: [`${M}:${A0}`, `eip155:11155111:${A0.toLowerCase()}`, 'eip155:1:nope', 42] } } })) === JSON.stringify([A0]));
  check('summarizeSessions exposes the bound address', summarizeSessions(session('T0', A0))[0].addresses[0] === A0);

  const kit = fakeKit({ ...session('T0', A0), ...session('T1', A1) });
  const ctx = { address: A0, activeChain: M, labelFor };
  const ctl = new WcController(kit, () => ctx);
  ctl.attach();

  await kit.fire('session_request', sign(1, A0, 'T0'));
  check('bound account active → request queued', ctl.getSnapshot().queue.some((i) => i.key === 'r:1'));
  check('queued request records the bound address', ctl.getSnapshot().queue.find((i) => i.key === 'r:1').address === A0);

  await kit.fire('session_request', sign(2, A1, 'T1'));
  const r2 = kit.calls.respond.find((c) => c.response.id === 2);
  check('session bound to Account 2 while Account 1 active → declined 5103', r2?.response?.error?.code === WC_ERRORS.unsupportedAccounts.code && r2.response.error.code === 5103);
  check('  … message names the bound account ("This connection belongs to Account 2")',
    (r2?.response?.error?.message ?? '').includes('This connection belongs to Account 2 (0x6Fac…b9C0)'), r2?.response?.error?.message);
  check('  … and the notice says so too', (ctl.getSnapshot().notices[0]?.text ?? '').includes('belongs to Account 2'));
  check('  … not queued', !ctl.getSnapshot().queue.some((i) => i.key === 'r:2'));

  // Switch to Account 2 (index 1).
  ctx.address = A1;
  await kit.fire('session_request', sendTx(3, 'T0'));
  const r3 = kit.calls.respond.find((c) => c.response.id === 3);
  check('eth_sendTransaction without `from` on an Account 1 session while Account 2 active → declined 5103 (never signed by Account 2)',
    r3?.response?.error?.code === 5103 && !ctl.getSnapshot().queue.some((i) => i.key === 'r:3'));
  await kit.fire('session_request', sign(4, A1, 'T1'));
  check('Account 2 session served once Account 2 is active', ctl.getSnapshot().queue.some((i) => i.key === 'r:4' && i.address === A1));

  // Stale-account re-check at approval: r:1 arrived under Account 1.
  const head = ctl.begin('r:1');
  const stale = ctl.staleAccountError(head);
  check('switched after arrival → staleAccountError 5103 naming the bound account',
    stale?.code === 5103 && stale.message.includes('belongs to Account 1'), JSON.stringify(stale));
  ctl.release('r:1');
  ctx.address = A0;
  check('switched back → no stale-account error', ctl.staleAccountError(head) === null);
  check('staleAccountError is null for proposals', ctl.staleAccountError({ type: 'proposal' }) === null);

  // Unknown / accountless session → fail closed.
  await kit.fire('session_request', sign(5, A0, 'T-unknown'));
  const r5 = kit.calls.respond.find((c) => c.response.id === 5);
  check('request for a session with no known account → declined', r5?.response?.error?.code === 5103 && r5.response.error.message.includes('could not be determined'));

  check('sessionAccountNote: bound to the active account → null', sessionAccountNote([A0], A0, labelFor) === null);
  check('sessionAccountNote: bound elsewhere → paused note naming it', (sessionAccountNote([A1], A0, labelFor) ?? '').includes('belongs to Account 2'));
  check('accountMismatchMessage falls back to the raw address for unknown accounts',
    accountMismatchMessage(['0x' + '11'.repeat(20)], A0, labelFor).includes('0x' + '11'.repeat(20)));
}

seed.fill(0);

// ------------------------------------------------------------- multisig accounts (phase 18 item 3)

console.log('check-accounts: multi-signature accounts in the list');
{
  const acc = await import('../src/wallet/accounts.ts');
  const { multisigAccountId, MULTISIG_NO_DERIVATION } = await import('../src/wallet/account-ids.ts');
  const M0 = multisigAccountId(0);
  const M1 = multisigAccountId(1);
  const A = ethers.getAddress('0x' + '12'.repeat(20));
  const B = ethers.getAddress('0x' + '34'.repeat(20));
  const store = memoryStore();
  await acc.addAccount(null, store);
  const plain = store.map.get('shiba-wallet.accounts.v1');
  await acc.reconcileStoredMultisigAccounts([], store);
  check('a list without multisigs is stored byte-identically after a reconcile with none', store.map.get('shiba-wallet.accounts.v1') === plain);
  await acc.reconcileStoredMultisigAccounts(null, store);
  check('an unreadable multisig store (null) changes nothing', store.map.get('shiba-wallet.accounts.v1') === plain);
  const listed = await acc.reconcileStoredMultisigAccounts(
    [
      { id: M1, address: B, name: 'Treasury' },
      { id: M0, address: A, name: 'Multisig 1' },
    ],
    store,
  );
  check('every stored multisig becomes an account, ascending by id, after the phrase accounts',
    JSON.stringify(listed.accounts.map((a) => a.index)) === JSON.stringify([0, 1, M0, M1]) && listed.accounts.filter((a) => a.multisig).every((a) => a.hidden === false));
  check('…named from the record and carrying its address', listed.accounts.find((a) => a.index === M1)?.name === 'Treasury' && listed.accounts.find((a) => a.index === M1)?.address === B);
  const renamed = await acc.reconcileStoredMultisigAccounts(
    [
      { id: M1, address: B, name: 'Payroll' },
      { id: M0, address: A, name: 'Multisig 1' },
    ],
    store,
  );
  check('a rename on the Multisig screen reaches the list', renamed.accounts.find((a) => a.index === M1)?.name === 'Payroll');
  check('"Add account" is unaffected (index 2, multisigs not counted)', (await acc.addAccount(null, store)).account.index === 2);
  const active = await acc.setActiveAccount(M0, store);
  check('a multisig can be the active account', active.activeIndex === M0);
  const removed = await acc.reconcileStoredMultisigAccounts([{ id: M1, address: B, name: 'Payroll' }], store);
  check('removing the active multisig\'s record hands over to Account 1', removed.activeIndex === 0 && !removed.accounts.some((a) => a.index === M0));
  checkThrows('a multisig id is never derived from the phrase', () => acc.deriveChainAccounts(seed, M1), MULTISIG_NO_DERIVATION);
  await checkRejects('a multisig cannot be hidden', () => acc.hideAccount(M1, store), 'cannot be hidden');
}

// ------------------------------------------------------------- a record this version cannot read

console.log('check-accounts: an account record this version cannot read is never written over');
{
  // A record written by a newer build (after a downgrade or from a restored backup), a record that is not JSON, and
  // one whose accounts are not an array: the list reads as the default one marked unreadable, every function that
  // saves the list refuses, and the stored text stays byte for byte as it was. A change the user asked for fails
  // with the table's sentence; the two reconcile functions that run at launch refuse silently (nobody asked for a
  // change) and return the list reconciled in memory. An empty store (first run) behaves as before.
  const { importedAccountId, watchOnlyAccountId, multisigAccountId } = await import('../src/wallet/account-ids.ts');
  const { en } = await import('../src/i18n/en.ts');
  const SENTENCE = en['accounts.listUnreadable'];
  const ADDRESS = ethers.getAddress('0x' + '56'.repeat(20));
  const MULTISIG = ethers.getAddress('0x' + '78'.repeat(20));
  const RECORDS = {
    'a record of version 2': JSON.stringify({
      version: 2,
      accounts: [
        { index: 0, name: 'Main', hidden: false },
        { index: 1, name: 'Savings', hidden: true },
        { index: importedAccountId(0), name: 'Ledger copy', hidden: false, imported: true },
        { index: watchOnlyAccountId(0), name: 'Cold', hidden: false, watchOnly: true, address: ADDRESS },
        { index: 2, name: 'Spending', hidden: false, tags: ['a field this version does not know'] },
      ],
      activeIndex: 2,
      nextIndex: 3,
      nextWatchSlot: 1,
    }),
    'a record that is not JSON': '{"version":1,"accounts":[{"index":0,"name":"Main","hidden":false}',
    'a record whose accounts are not an array': JSON.stringify({ version: 1, accounts: { 0: { index: 0, name: 'Main', hidden: false } }, activeIndex: 0, nextIndex: 1 }),
  };
  // Every function that saves the list, each called as its screen or WalletContext calls it. `asked` marks a change
  // the user asked for (it must fail with the sentence); the other two run at launch and must not throw.
  const SAVE_PATHS = [
    { name: 'addAccount', asked: true, call: (m, st) => m.addAccount('New', st) },
    { name: 'renameAccount', asked: true, call: (m, st) => m.renameAccount(0, 'Renamed', st) },
    { name: 'hideAccount', asked: true, call: (m, st) => m.hideAccount(1, st) },
    { name: 'unhideAccount', asked: true, call: (m, st) => m.unhideAccount(0, st) },
    { name: 'addImportedAccountEntry', asked: true, call: (m, st) => m.addImportedAccountEntry(1, null, st) },
    { name: 'removeImportedAccountEntry', asked: true, call: (m, st) => m.removeImportedAccountEntry(importedAccountId(0), st) },
    { name: 'addWatchOnlyAccountEntry', asked: true, call: (m, st) => m.addWatchOnlyAccountEntry(ethers.getAddress('0x' + '9a'.repeat(20)), null, st) },
    { name: 'removeWatchOnlyAccountEntry', asked: true, call: (m, st) => m.removeWatchOnlyAccountEntry(watchOnlyAccountId(0), st) },
    { name: 'setActiveAccount', asked: true, call: (m, st) => m.setActiveAccount(0, st) },
    { name: 'reconcileStoredImportedAccounts', asked: false, call: (m, st) => m.reconcileStoredImportedAccounts([1], st) },
    { name: 'reconcileStoredMultisigAccounts', asked: false, call: (m, st) => m.reconcileStoredMultisigAccounts([{ id: multisigAccountId(0), address: MULTISIG, name: 'Treasury' }], st) },
  ];
  // One run of one save path against one stored text: what it returned or threw, and the stored text afterwards.
  const runOn = async (mod, path, text) => {
    const st = memoryStore(text === null ? {} : { [ACCOUNTS_KEY]: text });
    let writes = 0;
    const setItem = st.setItem.bind(st);
    st.setItem = async (key, value) => {
      writes += 1;
      return setItem(key, value);
    };
    const out = await path.call(mod, st).then((v) => ({ v }), (e) => ({ e }));
    return { ...out, after: st.map.has(ACCOUNTS_KEY) ? st.map.get(ACCOUNTS_KEY) : null, writes };
  };
  // Whether a save path keeps an unreadable record: the stored text unchanged and nothing written; a change the
  // user asked for refused with the sentence; a reconcile does not throw and returns the list marked unreadable.
  const keeps = (path, text, r) => {
    if (r.after !== text || r.writes !== 0) return false;
    if (path.asked) return r.e?.message === SENTENCE;
    return r.e === undefined && r.v?.unreadable === true;
  };
  const accounts = await import('../src/wallet/accounts.ts');
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { readFileSync } = await import('node:fs');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const source = readFileSync(resolve(root, 'src/wallet/accounts.ts'), 'utf8');
  // Every function of accounts.ts whose body calls saveAccounts, from the source: the list above must name each one
  // (resetAccounts apart, which writes the default list on purpose when a wallet is wiped, created or imported).
  const savers = source
    .split(/\n(?=(?:export )?(?:async )?function )/)
    .filter((chunk) => chunk.includes('saveAccounts('))
    .map((chunk) => /function (\w+)/.exec(chunk)?.[1])
    .filter((name) => name !== 'saveAccounts' && name !== 'resetAccounts')
    .sort();
  check(`the save paths, counted from the source: ${savers.length} functions call saveAccounts besides resetAccounts, and the list checked here names exactly those (nine changes a user asks for and the two reconcile functions of launch)`,
    savers.length === 11 && JSON.stringify(savers) === JSON.stringify(SAVE_PATHS.map((p) => p.name).sort()), savers.join(', '));
  for (const [label, text] of Object.entries(RECORDS)) {
    const read = await accounts.loadAccounts(memoryStore({ [ACCOUNTS_KEY]: text }));
    check(`${label}: read as the default list, marked unreadable`, JSON.stringify(read) === JSON.stringify({ ...accounts.defaultAccountsState(), unreadable: true }), JSON.stringify(read));
    for (const path of SAVE_PATHS) {
      const r = await runOn(accounts, path, text);
      check(`${label}: ${path.name} ${path.asked ? 'fails with the sentence' : 'does not throw'} and the stored text is byte for byte the same`,
        keeps(path, text, r), `${r.e?.message ?? JSON.stringify(r.v)} / writes ${r.writes}`);
    }
  }
  check('the sentence, exact English', SENTENCE === 'The account list saved on this phone cannot be read by this version of the app, so it was left as it is and nothing was changed. Settings → Accounts and backup says what can be done.' &&
    accounts.accountsUnreadableMessage() === SENTENCE);
  {
    // A storage read that fails is treated the same way: nothing is written at all.
    let writes = 0;
    const failing = { getItem: async () => { throw new Error('disk'); }, setItem: async () => { writes += 1; } };
    const outcomes = [];
    for (const path of SAVE_PATHS) outcomes.push(await path.call(accounts, failing).then((v) => ({ v }), (e) => ({ e })));
    check('a storage read that fails: no save path writes; each change asked for fails with the sentence; the reconcile functions do not throw',
      writes === 0 && SAVE_PATHS.every((p, i) => (p.asked ? outcomes[i].e?.message === SENTENCE : outcomes[i].v?.unreadable === true)), `writes ${writes}`);
  }
  {
    // Launch, as WalletContext runs it: the imported keys reconciled and stored, then the multisigs reconciled in
    // memory and stored. Neither throws; the list shown carries the vault's and the multisig store's rows; the
    // stored record is untouched; the mark survives the pure reconcile WalletContext applies in memory.
    const text = RECORDS['a record of version 2'];
    const st = memoryStore({ [ACCOUNTS_KEY]: text });
    const out = await (async () => {
      const withImported = await accounts.reconcileStoredImportedAccounts([0], st);
      const entries = [{ id: multisigAccountId(0), address: MULTISIG, name: 'Treasury' }];
      const next = accounts.reconcileMultisigAccounts(withImported, entries);
      if (next.changed) await accounts.reconcileStoredMultisigAccounts(entries, st);
      return next.state;
    })().then((v) => ({ v }), (e) => ({ e }));
    check('launch with a record of version 2: no throw; the list shows Account 1, the vault\'s imported key and the stored multisig, marked unreadable; the stored text is byte for byte the same',
      out.e === undefined && out.v.unreadable === true &&
        JSON.stringify(out.v.accounts.map((a) => a.index)) === JSON.stringify([0, importedAccountId(0), multisigAccountId(0)]) && st.map.get(ACCOUNTS_KEY) === text,
      out.e?.message ?? JSON.stringify(out.v));
  }
  {
    // An empty store (first run) is not unreadable: every save path behaves as before and writes a version 1 record
    // where it changed something; a refusal that has nothing to do with the record keeps its own sentence.
    const results = [];
    for (const path of SAVE_PATHS) results.push(await runOn(accounts, path, null));
    const wrote = (i) => results[i].after !== null && JSON.parse(results[i].after).version === 1;
    const byName = (n) => SAVE_PATHS.findIndex((p) => p.name === n);
    check('an empty store: add, rename, show, add imported, add watch-only, switch and both reconciles succeed and write a version 1 record',
      ['addAccount', 'renameAccount', 'unhideAccount', 'addImportedAccountEntry', 'addWatchOnlyAccountEntry', 'setActiveAccount', 'reconcileStoredImportedAccounts', 'reconcileStoredMultisigAccounts']
        .every((n) => results[byName(n)].e === undefined && wrote(byName(n))),
      JSON.stringify(results.map((r, i) => `${SAVE_PATHS[i].name}: ${r.e?.message ?? 'ok'}`)));
    check('an empty store: hide and the two removals refuse for their own reasons (no such account), never with the unreadable sentence, and write nothing',
      ['hideAccount', 'removeImportedAccountEntry', 'removeWatchOnlyAccountEntry'].every((n) => /no account with index/.test(results[byName(n)].e?.message ?? '') && results[byName(n)].writes === 0));
    check('an empty store: nothing returned is marked unreadable', results.every((r) => r.v === undefined || (r.v.unreadable === undefined && r.v.state?.unreadable === undefined)));
  }
  {
    // Mutants: the refusal removed from each save path in turn (the nine changes load the list without the check,
    // the two reconciles save as before), and the check removed from the shared loader of the nine. Each must be
    // caught by the checks above on a record of version 2.
    const { mutantLoader } = await import('./harness.mjs');
    const mutants = mutantLoader({ root, tag: 'accounts-unreadable' });
    const text = RECORDS['a record of version 2'];
    const withinFunction = (name, from, to) => {
      const start = source.indexOf(`export async function ${name}(`);
      const at = start < 0 ? -1 : source.indexOf(from, start);
      const next = source.indexOf('\nexport ', start + 1);
      if (start < 0 || at < 0 || (next >= 0 && at > next)) return null;
      return source.slice(0, at) + to + source.slice(at + from.length);
    };
    for (const path of SAVE_PATHS) {
      const mutated = path.asked
        ? withinFunction(path.name, 'await loadForChange(store)', 'await loadAccounts(store)')
        : withinFunction(path.name, '  if (current.unreadable) return state;\n', '');
      if (mutated === null) {
        check(`mutant of ${path.name}: its refusal is found in accounts.ts`, false);
        continue;
      }
      const m = await mutants.mutate('src/wallet/accounts.ts', [[source, mutated]]);
      const r = await runOn(m, path, text);
      check(`mutant caught: ${path.name} without its refusal no longer keeps a record of version 2 (${r.after !== text ? 'the record was written over' : 'no sentence'})`, !keeps(path, text, r));
    }
    const shared = source.replace('  if (state.unreadable) throw new Error(accountsUnreadableMessage());\n', '');
    if (shared === source) check('mutant of the shared loader: its refusal is found in accounts.ts', false);
    else {
      const m = await mutants.mutate('src/wallet/accounts.ts', [[source, shared]]);
      const caughtBy = [];
      for (const path of SAVE_PATHS.filter((p) => p.asked)) if (!keeps(path, text, await runOn(m, path, text))) caughtBy.push(path.name);
      check(`mutant caught: the shared loader without its refusal → all nine changes asked for lose the record or the sentence (${caughtBy.length} of 9)`, caughtBy.length === 9, caughtBy.join(', '));
    }
  }
}

// ------------------------------------------------------------- the way out: "Reset account list"

console.log('check-accounts: the way out of an account record this version cannot read (Settings → Accounts, "Reset account list")');
{
  // What a user whose record cannot be read is offered: a warning and one destructive button in Settings → Accounts,
  // shown only while the list carries the `unreadable` mark; one confirmation whose Cancel changes nothing; the reset
  // removes the stored record (accounts.ts resetUnreadableAccounts, through resetAccounts) and the list is loaded again
  // as launch loads it (WalletContext loadAccountsWithImported: the imported keys, then the multisigs, reconciled in
  // and saved). Also pinned here, as they are today: importing a key and removing an imported key while the record
  // cannot be read (neither is refused; the vault changes and the stored text does not).
  const ts = (await import('typescript')).default;
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { readFileSync } = await import('node:fs');
  const { importedAccountId, multisigAccountId, defaultImportedName } = await import('../src/wallet/account-ids.ts');
  const { createKeyVault } = await import('../src/wallet/storage.ts');
  const { t, tx } = await import('../src/i18n/index.ts');
  const { en } = await import('../src/i18n/en.ts');
  const { createSourceQuery } = await import('./source-query.mjs');
  const { mutantLoader } = await import('./harness.mjs');
  const accounts = await import('../src/wallet/accounts.ts');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const accountsSource = readFileSync(resolve(root, 'src/wallet/accounts.ts'), 'utf8');
  const SECTION = 'src/components/AccountsSection.tsx';
  const CONTEXT = 'src/wallet/WalletContext.tsx';
  // The provider's account actions and its launch loader live in hooks of their own (src/wallet/wallet-provider/).
  const ACTIONS = 'src/wallet/wallet-provider/useAccountActions.ts';
  const LAUNCH = 'src/wallet/wallet-provider/useLaunchLoader.ts';

  const ADDRESS = ethers.getAddress('0x' + '56'.repeat(20));
  const MULTISIG = ethers.getAddress('0x' + '78'.repeat(20));
  const UNREADABLE = {
    'a record of version 2': JSON.stringify({
      version: 2,
      accounts: [
        { index: 0, name: 'Main', hidden: false },
        { index: 1, name: 'Savings', hidden: true },
        { index: importedAccountId(0), name: 'Ledger copy', hidden: false, imported: true },
        { index: 0xa0000000, name: 'Cold', hidden: false, watchOnly: true, address: ADDRESS },
      ],
      activeIndex: 1,
      nextIndex: 2,
      nextWatchSlot: 1,
    }),
    'a record that is not JSON': '{"version":1,"accounts":[{"index":0,"name":"Main","hidden":false}',
    'a record whose accounts are not an array': JSON.stringify({ version: 1, accounts: { 0: { index: 0 } }, activeIndex: 0, nextIndex: 1 }),
  };
  const READABLE = JSON.stringify({
    version: 1,
    accounts: [{ index: 0, name: 'Main', hidden: false }, { index: 1, name: 'Savings', hidden: false }],
    activeIndex: 1,
    nextIndex: 2,
  });
  const SLOTS = [0, 2];
  const ENTRIES = [{ id: multisigAccountId(0), address: MULTISIG, name: 'Treasury' }];
  // A store that counts writes and removals; `removable` gives it removeItem, as AsyncStorage has.
  const countingStore = (text, { removable = true } = {}) => {
    const st = memoryStore(text === null ? {} : { [ACCOUNTS_KEY]: text });
    st.writes = 0;
    st.removals = 0;
    const setItem = st.setItem.bind(st);
    st.setItem = async (key, value) => {
      st.writes += 1;
      return setItem(key, value);
    };
    if (removable) {
      st.removeItem = async (key) => {
        st.removals += 1;
        st.map.delete(key);
      };
    }
    return st;
  };
  const stored = (st) => (st.map.has(ACCOUNTS_KEY) ? st.map.get(ACCOUNTS_KEY) : null);
  // The list as WalletContext's launch loads it (loadAccountsWithImported, withStoredMultisigs), with the vault's slots
  // and the multisig store's entries given.
  const launchLoad = async (mod, st, slots = SLOTS, entries = ENTRIES) => {
    const withImported = await mod.reconcileStoredImportedAccounts(slots, st).catch(async () => mod.reconcileImportedAccounts(await mod.loadAccounts(st), slots).state);
    const next = mod.reconcileMultisigAccounts(withImported, entries);
    if (next.changed) await mod.reconcileStoredMultisigAccounts(entries, st).catch(() => undefined);
    return next.state;
  };
  const WANT_INDICES = JSON.stringify([0, importedAccountId(0), importedAccountId(2), multisigAccountId(0)]);
  // A reset followed by the launch load: the record removed (or, for a store that cannot remove, the default list
  // written), the list a plain default one with the imported keys and the multisig reconciled in, no mark, Account 1
  // active, and that list saved as a version 1 record.
  const resetThenLoad = async (mod, text, options) => {
    const st = countingStore(text, options);
    const removed = await mod.resetUnreadableAccounts(st).then((v) => ({ v }), (e) => ({ e }));
    const afterReset = stored(st);
    const removals = st.removals;
    const state = await launchLoad(mod, st);
    return { removed, afterReset, removals, state, saved: stored(st) };
  };
  const plainList = (r) => {
    const saved = r.saved === null ? null : JSON.parse(r.saved);
    return r.removed.v === true && r.state.unreadable === undefined && JSON.stringify(r.state.accounts.map((a) => a.index)) === WANT_INDICES &&
      r.state.activeIndex === 0 && r.state.accounts[0].name === 'Account 1' &&
      r.state.accounts[1].name === defaultImportedName(0) && r.state.accounts[2].name === defaultImportedName(2) &&
      saved !== null && saved.version === 1 && JSON.stringify(saved.accounts) === JSON.stringify(r.state.accounts) && saved.activeIndex === 0;
  };
  for (const [label, text] of Object.entries(UNREADABLE)) {
    const r = await resetThenLoad(accounts, text);
    check(`${label}: the reset removes the stored record; the next load is the default list with the two imported keys and the multisig reconciled in, saved as version 1, no mark, Account 1 active`,
      r.afterReset === null && r.removals === 1 && plainList(r), `${JSON.stringify(r.removed)} / ${JSON.stringify(r.state)} / ${r.saved}`);
  }
  {
    const r = await resetThenLoad(accounts, UNREADABLE['a record of version 2'], { removable: false });
    check('a store without removal (some test fakes): the reset writes the default list in its place, and the next load is the same plain list',
      r.afterReset !== null && JSON.parse(r.afterReset).accounts.length === 1 && plainList(r), `${r.afterReset} / ${r.saved}`);
  }
  {
    // A storage read that fails says nothing about the record, which may be intact: the reset is refused with a
    // sentence for the screen, and nothing is removed or written.
    let removals = 0;
    let writes = 0;
    const failing = { getItem: async () => { throw new Error('disk'); }, setItem: async () => { writes += 1; }, removeItem: async () => { removals += 1; } };
    const out = await accounts.resetUnreadableAccounts(failing).then((v) => ({ v }), (e) => ({ e }));
    check('a storage read that fails: the reset is refused with the sentence for the screen, and nothing is removed or written',
      out.e instanceof Error && out.e.message === accounts.accountsReadFailedMessage() && out.e.message === en['accounts.storageReadFailed'] && removals === 0 && writes === 0, String(out.e?.message ?? out.v));
    check('a storage read that fails still marks the loaded list unreadable, so nothing is saved over the record', (await accounts.loadAccounts(failing)).unreadable === true);
  }
  {
    const st = countingStore(READABLE);
    const r = await accounts.resetUnreadableAccounts(st);
    check('a record that can be read is never reset: false, nothing removed or written, the stored text byte for byte the same', r === false && st.removals === 0 && st.writes === 0 && stored(st) === READABLE);
    const empty = countingStore(null);
    check('an empty store (first run): false, nothing removed or written', (await accounts.resetUnreadableAccounts(empty)) === false && empty.removals === 0 && empty.writes === 0 && stored(empty) === null);
  }
  {
    const mutants = mutantLoader({ root, tag: 'accounts-reset' });
    const guard = "  if (read.state !== 'unreadable') return false;\n";
    const removal = '  await resetAccounts(store);\n  return true;\n';
    const noGuard = accountsSource.replace(guard, '');
    const noRemoval = accountsSource.replace(removal, '  return true;\n');
    const readFailedGuard = '  if (read.readFailed) throw new Error(accountsReadFailedMessage());\n';
    const noReadFailedGuard = accountsSource.replace(readFailedGuard, '');
    if (noReadFailedGuard === accountsSource) check('mutant of resetUnreadableAccounts: its refusal after a failed read is found in accounts.ts', false);
    else {
      const m0 = await mutants.mutate('src/wallet/accounts.ts', [[accountsSource, noReadFailedGuard]]);
      let removals = 0;
      const failing = { getItem: async () => { throw new Error('disk'); }, setItem: async () => undefined, removeItem: async () => { removals += 1; } };
      const out = await m0.resetUnreadableAccounts(failing).then((v) => ({ v }), (e) => ({ e }));
      check('mutant caught: without the refusal, a record that storage could not read is removed', out.v === true && removals === 1);
    }
    if (noGuard === accountsSource || noRemoval === accountsSource) check('mutants of resetUnreadableAccounts: its guard and its removal are found in accounts.ts', false);
    else {
      const m1 = await mutants.mutate('src/wallet/accounts.ts', [[accountsSource, noGuard]]);
      const st = countingStore(READABLE);
      await m1.resetUnreadableAccounts(st);
      check('mutant caught: without the guard, a record that can be read is removed', stored(st) !== READABLE);
      const m2 = await mutants.mutate('src/wallet/accounts.ts', [[accountsSource, noRemoval]]);
      const r = await resetThenLoad(m2, UNREADABLE['a record of version 2']);
      check('mutant caught: without the removal, the record stays and the next load is still marked unreadable', !plainList(r) && r.afterReset === UNREADABLE['a record of version 2'] && r.state.unreadable === true);
    }
  }

  // ---- the screen: the notice and the button only inside the `unreadable` condition
  const base = createSourceQuery();
  // The conditions an element sits under, innermost first, up to the enclosing function: `cond ? <here> : …`,
  // `cond ? … : <here>` and `cond && <here>`.
  const guardsOf = (q, rec) => {
    const out = [];
    let child = rec.element;
    for (let p = child.parent; p && !ts.isFunctionLike(p); child = p, p = p.parent) {
      if (ts.isConditionalExpression(p) && child !== p.condition) out.push({ cond: q.normalized(p.condition), branch: child === p.whenTrue });
      else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === p.right) out.push({ cond: q.normalized(p.left), branch: true });
    }
    return out;
  };
  const screenFacts = (q) => {
    const buttons = q.jsxElements(SECTION, 'Button').filter((b) => b.text('title') === 'Reset account list');
    const boxes = q.jsxElements(SECTION, 'WarningBox').filter((b) => q.normalized(b.element).includes("t('accounts.unreadable.notice')"));
    const inside = (rec) => {
      const g = guardsOf(q, rec);
      return g.length > 0 && g[0].cond === 'accountListUnreadable' && g[0].branch === true;
    };
    return {
      buttons: buttons.length,
      boxes: boxes.length,
      buttonInside: buttons.length === 1 && inside(buttons[0]),
      boxInside: boxes.length === 1 && inside(boxes[0]),
      buttonPress: buttons[0]?.text('onPress') ?? null,
      buttonVariant: buttons[0]?.text('variant') ?? null,
      boxSaysAll: boxes.length === 1 && q.normalized(boxes[0].element).includes("t('accounts.unreadable.resetEffect')"),
    };
  };
  const facts = screenFacts(base);
  check('Settings → Accounts: one "Reset account list" button (destructive, opening the confirmation) and one warning, each directly under `accountListUnreadable ? …`',
    facts.buttons === 1 && facts.boxes === 1 && facts.buttonInside && facts.boxInside && facts.buttonPress === 'onResetList' && facts.buttonVariant === 'destructive', JSON.stringify(facts));
  check('the warning says both parts: what happened and is shown, and what a reset loses and keeps', facts.boxSaysAll);
  const sectionSource = base.text(SECTION);
  const BLOCK_BUTTON = '          <Button title="Reset account list" variant="destructive" onPress={onResetList} disabled={busy} />\n';
  const BLOCK_END = '        </>\n      ) : null}\n';
  const screenMutants = {
    'the button moved after the condition': sectionSource.replace(BLOCK_BUTTON, '').replace(BLOCK_END, BLOCK_END + BLOCK_BUTTON.slice(4)),
    'the warning moved after the condition': (() => {
      const box = /\n( {10}<WarningBox>\{`\$\{t\('accounts\.unreadable\.notice'\)\}[^\n]*\n)/.exec(sectionSource)?.[1] ?? '';
      return box === '' ? sectionSource : sectionSource.replace(box, '').replace(BLOCK_END, BLOCK_END + box.slice(4));
    })(),
    'the condition negated': sectionSource.replace('{accountListUnreadable ? (', '{!accountListUnreadable ? ('),
    'the condition always true': sectionSource.replace('{accountListUnreadable ? (', '{accountListUnreadable || true ? ('),
  };
  for (const [name, text] of Object.entries(screenMutants)) {
    if (text === sectionSource) {
      check(`screen mutant "${name}": its anchor is found`, false);
      continue;
    }
    const f = screenFacts(createSourceQuery({ base, overlay: { [SECTION]: text } }));
    check(`mutant caught: ${name}`, !(f.buttonInside && f.boxInside), JSON.stringify(f));
  }

  // ---- the mark reaches the screen as a field of the wallet's state, and the reset reloads as launch does
  const ctx = base.text(CONTEXT);
  const actions = base.text(ACTIONS);
  const resetCalls = base.callsInOrder(base.findFunction(ACTIONS, 'resetAccountList'));
  const at = (name) => resetCalls.indexOf(name);
  const contextFacts = {
    field: ctx.includes('const accountListUnreadable = accountsState?.unreadable === true;'),
    typed: /\n {2}accountListUnreadable: boolean;\n/.test(ctx) && /\n {2}resetAccountList: \(\) => Promise<boolean>;\n/.test(ctx),
    inValue: (ctx.match(/\n {6}accountListUnreadable,\n {6}resetAccountList,\n/g) ?? []).length === 2,
    order: at('resetUnreadableAccounts') >= 0 && at('resetUnreadableAccounts') < at('loadAccountsWithImported') && at('loadAccountsWithImported') < at('commitAccounts'),
    noOtherRemoval: !resetCalls.includes('resetAccounts'),
    launch: base.callsInOrder(base.findFunction(LAUNCH, 'loadListAtLaunch')).includes('loadAccountsWithImported') && (base.text(LAUNCH).match(/await loadListAtLaunch\(\)/g) ?? []).length === 2,
    screen: /\n {4}accountListUnreadable,\n {4}resetAccountList,\n[^}]*\} = useWallet\(\);/.test(sectionSource),
  };
  check('WalletContext: `accountListUnreadable` is the list\'s mark (typed, in the value object and its dependencies) and AccountsSection reads it from useWallet',
    contextFacts.field && contextFacts.typed && contextFacts.inValue && contextFacts.screen, JSON.stringify(contextFacts));
  check('WalletContext resetAccountList: resetUnreadableAccounts, then the launch loader loadAccountsWithImported (also what launch calls, twice), then commitAccounts; never resetAccounts directly',
    contextFacts.order && contextFacts.noOtherRemoval && contextFacts.launch, `${resetCalls.join(' → ')} / ${JSON.stringify(contextFacts)}`);
  {
    const fnText = base.findFunction(ACTIONS, 'resetAccountList').node.getText();
    const variants = {
      'resetAccounts in place of resetUnreadableAccounts': fnText.replace('await resetUnreadableAccounts()', 'await resetAccounts().then(() => true)'),
      'loadAccounts in place of the launch loader': fnText.replace('await loadAccountsWithImported()', 'await loadAccounts().then((state) => ({ state, imported: {}, entries: null }))'),
    };
    for (const [name, text] of Object.entries(variants)) {
      const mq = createSourceQuery({ base, overlay: { [ACTIONS]: actions.replace(fnText, text) } });
      const calls = mq.callsInOrder(mq.findFunction(ACTIONS, 'resetAccountList'));
      const ok = calls.indexOf('resetUnreadableAccounts') >= 0 && calls.indexOf('resetUnreadableAccounts') < calls.indexOf('loadAccountsWithImported') && !calls.includes('resetAccounts');
      check(`mutant caught: ${name}`, text !== fnText && !ok, calls.join(' → '));
    }
  }

  // ---- two statements of WalletContext that nothing here runs (it is a React provider), pinned as written
  // While the stored list cannot be read it is never saved, so the imported keys that launch reconciled into the list
  // exist only in memory: a refresh after a change to the multisig store starts from the list in memory then. And the
  // reset replaces the rows of imported, watch-only and multisig accounts by the reloaded ones, keeping only the rows
  // of recovery-phrase accounts.
  {
    const facts = (q) => {
      const refresh = q.findFunction(ACTIONS, 'refreshMultisigAccounts').node.getText();
      const reset = q.findFunction(ACTIONS, 'resetAccountList').node.getText();
      return {
        refreshFromMemory: refresh.includes('const stored = await loadAccounts();') &&
          refresh.includes('const from = stored.unreadable && accountsRef.current?.unreadable ? accountsRef.current : stored;') &&
          refresh.includes('await withStoredMultisigs(from)') && !refresh.includes('withStoredMultisigs(stored)') && !refresh.includes('withStoredMultisigs(await loadAccounts())'),
        resetReplacesRows: reset.includes('setDerived((prev) => ({ ...phraseRowsOf(prev), ...rows }));') &&
          reset.includes('derivedRef.current = { ...phraseRowsOf(derivedRef.current), ...rows };') &&
          reset.includes('if (!isImportedAccountId(index) && !isWatchOnlyAccountId(index) && !isMultisigAccountId(index)) kept[index] = value;'),
      };
    };
    const f = facts(base);
    check('WalletContext refreshMultisigAccounts: while both the stored list and the list in memory are marked unreadable, it starts from the list in memory',
      f.refreshFromMemory, JSON.stringify(f));
    check('WalletContext resetAccountList: the rows of imported, watch-only and multisig accounts are replaced by the reloaded ones, in the state and in its ref',
      f.resetReplacesRows, JSON.stringify(f));
    const variants = {
      'the refresh starts from the stored list': ['refreshFromMemory', actions.replace('const from = stored.unreadable && accountsRef.current?.unreadable ? accountsRef.current : stored;', 'const from = stored;')],
      'the refresh passes the stored list on': ['refreshFromMemory', actions.replace('await withStoredMultisigs(from)', 'await withStoredMultisigs(stored)')],
      'the reset keeps the old rows in the state': ['resetReplacesRows', actions.replace('setDerived((prev) => ({ ...phraseRowsOf(prev), ...rows }));', 'setDerived((prev) => ({ ...prev, ...rows }));')],
      'the reset keeps the old rows in the ref': ['resetReplacesRows', actions.replace('derivedRef.current = { ...phraseRowsOf(derivedRef.current), ...rows };', 'derivedRef.current = { ...derivedRef.current, ...rows };')],
    };
    for (const [name, [fact, text]] of Object.entries(variants)) {
      if (text === actions) {
        check(`context mutant "${name}": its anchor is found`, false);
        continue;
      }
      check(`mutant caught: ${name}`, facts(createSourceQuery({ base, overlay: { [ACTIONS]: text } }))[fact] === false);
    }
  }

  // ---- the confirmation, run as written: Cancel changes nothing; Reset resets and is announced
  // onResetList is taken from AccountsSection.tsx, compiled, and run with the dialog, the table and the screen's `run`
  // stood in for; resetAccountList stands for WalletContext's (the reset, then the launch load) on a store in memory.
  const handlerFrom = (q) => {
    const node = q.findFunction(SECTION, 'onResetList').node;
    const js = ts.transpileModule(`const __handler = ${node.getText()};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    return new Function('Alert', 't', 'tx', 'run', 'resetAccountList', `${js}\nreturn __handler;`);
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const pressing = async (make, text, which, mod = accounts, { slots = SLOTS, entries = ENTRIES } = {}) => {
    const st = countingStore(text);
    const dialogs = [];
    const failures = [];
    const Alert = { alert: (...args) => dialogs.push(args) };
    const run = async (title, task) => {
      try {
        await task();
        return true;
      } catch (e) {
        failures.push([title, e.message]);
        return false;
      }
    };
    const resetAccountList = async () => {
      const removed = await mod.resetUnreadableAccounts(st);
      await launchLoad(mod, st, slots, entries);
      return removed;
    };
    make(Alert, t, tx, run, resetAccountList)();
    const [title, body, buttons] = dialogs[0] ?? [];
    const button = (buttons ?? []).find((b) => b.style === which);
    if (button?.onPress) button.onPress();
    for (let i = 0; i < 5; i++) await settle();
    return { st, title, body, buttons: buttons ?? [], button, after: dialogs.slice(1), failures };
  };
  const handler = handlerFrom(base);
  const v2 = UNREADABLE['a record of version 2'];
  {
    const r = await pressing(handler, v2, 'cancel');
    check('the confirmation: title and body from the table (what a reset loses and keeps, and that it cannot be undone), Cancel first, Reset destructive',
      r.title === en['accounts.reset.title'] && r.body === `${en['accounts.unreadable.resetEffect']} This cannot be undone.` &&
        r.buttons.length === 2 && r.buttons[0].style === 'cancel' && r.buttons[0].text === 'Cancel' && r.buttons[1].style === 'destructive' && r.buttons[1].text === 'Reset',
      JSON.stringify([r.title, r.body, r.buttons.map((b) => [b.text, b.style])]));
    check('Cancel: the stored text byte for byte the same, nothing written or removed, nothing announced',
      stored(r.st) === v2 && r.st.writes === 0 && r.st.removals === 0 && r.after.length === 0 && r.failures.length === 0);
  }
  {
    const r = await pressing(handler, v2, 'destructive');
    const state = await accounts.loadAccounts(r.st);
    check('Reset: the record removed and the list loaded again as launch does (saved, no mark); announced with the table\'s title and sentence',
      state.unreadable === undefined && JSON.stringify(state.accounts.map((a) => a.index)) === WANT_INDICES && r.st.removals === 1 &&
        r.after.length === 1 && r.after[0][0] === en['accounts.reset.done.title'] && r.after[0][1] === en['accounts.reset.done.body'] && r.failures.length === 0,
      JSON.stringify([state, r.after, r.failures]));
  }
  {
    // Nothing for the reload to reconcile (a readable record was already reconciled at launch).
    const r = await pressing(handler, READABLE, 'destructive', accounts, { slots: [], entries: [] });
    check('Reset on a record that has become readable: nothing removed, the stored text the same after the reload, and the table\'s sentence says it was not reset',
      stored(r.st) === READABLE && r.st.removals === 0 && r.after.length === 1 && r.after[0][0] === en['accounts.reset.notNeeded'] && r.after[0][1] === undefined);
  }
  {
    const st = countingStore(v2);
    st.removeItem = async () => { throw new Error('the store refused'); };
    const dialogs = [];
    const failures = [];
    const Alert = { alert: (...args) => dialogs.push(args) };
    const run = async (title, task) => { try { await task(); return true; } catch (e) { failures.push([title, e.message]); return false; } };
    handler(Alert, t, tx, run, async () => accounts.resetUnreadableAccounts(st))();
    dialogs[0][2].find((b) => b.style === 'destructive').onPress();
    for (let i = 0; i < 5; i++) await settle();
    check('Reset that the store refuses: reported under the table\'s title "Could not reset account list" with the store\'s message, nothing announced as done, the record kept',
      failures.length === 1 && failures[0][0] === 'Could not reset account list' && en['accounts.error.reset'] === failures[0][0] && failures[0][1] === 'the store refused' && dialogs.length === 1 && stored(st) === v2);
  }
  {
    const fn = base.findFunction(SECTION, 'onResetList').node.getText();
    const handlerMutants = {
      'Cancel also resets': fn.replace("{ text: tx('Cancel'), style: 'cancel' },", "{ text: tx('Cancel'), style: 'cancel', onPress: () => void resetAccountList() },"),
      'the reset runs before the dialog': fn.replace('Alert.alert(\n', 'void resetAccountList();\n    Alert.alert(\n'),
      'Reset no longer resets': fn.replace('out.removed = await resetAccountList();', 'out.removed = true;'),
    };
    for (const [name, text] of Object.entries(handlerMutants)) {
      if (text === fn) {
        check(`handler mutant "${name}": its anchor is found`, false);
        continue;
      }
      const make = handlerFrom(createSourceQuery({ base, overlay: { [SECTION]: sectionSource.replace(fn, text) } }));
      const cancel = await pressing(make, v2, 'cancel');
      const reset = await pressing(make, v2, 'destructive');
      const caught = stored(cancel.st) !== v2 || stored(reset.st) !== null && (await accounts.loadAccounts(reset.st)).unreadable === true;
      check(`mutant caught: ${name}`, caught);
    }
  }

  // ---- left as they are (the Chairperson decides any refusal): importing and removing a key while unreadable
  // WalletContext's chains, run here with the real key vault (storage.ts createKeyVault over a store in memory) and the
  // real account store; the chains themselves are pinned in WalletContext's source below.
  const vaultOver = () => {
    const items = new Map();
    const id = (k, o) => `${o?.keychainService ?? 'default'}|${k}`;
    return createKeyVault({
      platform: 'android',
      whenUnlockedThisDeviceOnly: 5,
      getItemAsync: async (k, o) => items.get(id(k, o)) ?? null,
      setItemAsync: async (k, v, o) => void items.set(id(k, o), v),
      deleteItemAsync: async (k, o) => void items.delete(id(k, o)),
      canUseBiometricAuthentication: () => false,
    });
  };
  const KEY = '0x' + '4f'.repeat(32);
  const KEY_ADDRESS = new ethers.Wallet(KEY).address;
  const importWhileUnreadable = async (mod, text) => {
    const st = countingStore(text);
    const vault = vaultOver();
    const list = await vault.importedKeys.list();
    const saved = await vault.importedKeys.save(KEY, KEY_ADDRESS);
    // As WalletContext.importPrivateKey: the named entry, else the reconcile from the vault, else in memory.
    const nextState = await mod.addImportedAccountEntry(saved.info.slot, 'Named', st)
      .then((r) => r.state)
      .catch(async () => mod.reconcileStoredImportedAccounts((await vault.importedKeys.list()).keys.map((k) => k.slot), st))
      .catch(async () => mod.reconcileImportedAccounts(await mod.loadAccounts(st), [...list.keys.map((k) => k.slot), saved.info.slot]).state);
    return { st, vault, slot: saved.info.slot, nextState };
  };
  const removeWhileUnreadable = async (mod, text) => {
    const st = countingStore(text);
    const vault = vaultOver();
    const saved = await vault.importedKeys.save(KEY, KEY_ADDRESS);
    const index = importedAccountId(saved.info.slot);
    // As WalletContext.removeImportedAccount: the key first, then the entry, else the reconcile from the vault.
    await vault.importedKeys.remove(saved.info.slot);
    const next = await mod.removeImportedAccountEntry(index, st).catch(async () => mod.reconcileStoredImportedAccounts((await vault.importedKeys.list()).keys.map((k) => k.slot), st));
    return { st, vault, index, next };
  };
  const importKept = async (r, text) => {
    const keys = (await r.vault.importedKeys.list()).keys;
    const row = r.nextState.accounts.find((a) => a.index === importedAccountId(r.slot));
    return keys.length === 1 && keys[0].address === KEY_ADDRESS && row?.name === defaultImportedName(r.slot) && r.nextState.unreadable === true &&
      stored(r.st) === text && r.st.writes === 0;
  };
  const removalKept = async (r, text) =>
    (await r.vault.importedKeys.list()).keys.length === 0 && !r.next.accounts.some((a) => a.index === r.index) && r.next.unreadable === true &&
    stored(r.st) === text && r.st.writes === 0 && text.includes('"Ledger copy"');
  {
    const r = await importWhileUnreadable(accounts, v2);
    check('importing a key while the record cannot be read (as today): the key is in the vault, listed in memory as "Imported 1" (not the name given), the stored text byte for byte the same',
      await importKept(r, v2), `${JSON.stringify(r.nextState)} / ${stored(r.st) === v2}`);
    const d = await removeWhileUnreadable(accounts, v2);
    check('removing an imported key while the record cannot be read (as today): the key is gone from the vault and from the list in memory, the stale row stays in the stored text, byte for byte the same',
      await removalKept(d, v2), `${JSON.stringify(d.next)} / ${stored(d.st) === v2}`);
  }
  {
    const slice = (from, to) => actions.slice(actions.indexOf(from), actions.indexOf(to, actions.indexOf(from)));
    const imp = slice('const importPrivateKey = useCallback(', 'const remainingEvmAddresses');
    const rem = slice('const removeImportedAccount = useCallback(', 'const addWatchOnly = useCallback(');
    const flat = (s) => s.replace(/\s+/g, ' ');
    check('WalletContext.importPrivateKey runs the chain modelled above: the vault save, then the named entry, else the reconcile from the vault, else in memory',
      flat(imp).includes('const saved = await importedKeyVault.save(parsed.hex, parsed.address); ') &&
        flat(imp).includes('const nextState = await addImportedAccountEntry(saved.info.slot, cleanName) .then((r) => r.state) .catch(async () => reconcileStoredImportedAccounts((await importedKeyVault.list()).keys.map((k) => k.slot))) .catch(async () => reconcileImportedAccounts(await loadAccounts(), [...list.keys.map((k) => k.slot), saved.info.slot]).state);'));
    check('WalletContext.removeImportedAccount runs the chain modelled above: the key removed first, then the entry, else the reconcile from the vault',
      flat(rem).indexOf('await importedKeyVault.remove(slot);') >= 0 &&
        flat(rem).indexOf('await importedKeyVault.remove(slot);') < flat(rem).indexOf('const next = await removeImportedAccountEntry(index).catch(async () => reconcileStoredImportedAccounts((await importedKeyVault.list()).keys.map((k) => k.slot)), );'));
    // Mutant: the reconcile of launch saving the list it read whenever the record cannot be read; both pins see the
    // record written over.
    const mutants = mutantLoader({ root, tag: 'accounts-unreadable-keys' });
    const saving = accountsSource.replace(
      '  const { state, changed } = reconcileImportedAccounts(current, vaultSlots);\n  if (current.unreadable) return state;\n  if (changed) await saveAccounts(state, store);\n',
      '  const { state, changed } = reconcileImportedAccounts(current, vaultSlots);\n  if (current.unreadable || changed) await saveAccounts(state, store);\n',
    );
    if (saving === accountsSource) check('mutant of reconcileStoredImportedAccounts: its refusal is found', false);
    else {
      const m = await mutants.mutate('src/wallet/accounts.ts', [[accountsSource, saving]]);
      check('mutant caught: a reconcile that saves while the record cannot be read writes over it on an import and on a removal',
        !(await importKept(await importWhileUnreadable(m, v2), v2)) && !(await removalKept(await removeWhileUnreadable(m, v2), v2)));
    }
  }
}

console.log('');
console.log('Verification vectors (standard test mnemonic):');
for (const [k, v] of Object.entries(vectors)) console.log(`  ${k.padEnd(6)} ${v}`);
console.log('');
console.log(`check-accounts: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

// Proof of address ownership (phase 11 item 3, feature 85), entirely OFFLINE:
// the challenge screen (what may and may not be signed), EOA proofs verified
// independently with ethers.verifyMessage, and Kernel smart-account proofs
// verified with the engine's verifiers against the fake Kernel node — the
// ERC-6492 path through a fake eth_simulateV1 while the account is not
// deployed, and plain ERC-1271 isValidSignature once it is (the pattern of
// check-wc-5792.mjs, sharing fakes-kernel.mjs). Nothing touches a network.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-proof.mjs

import { readFileSync } from 'node:fs';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  createKernel7702AccountSpec,
  createKernelAccountSpec,
  encodeKernelExecute,
  getUserOpHash,
  kernelErc1271Digest,
  toBytes,
  toEthSignedMessageHash,
  toHex,
  verifyContractSignature,
  verifyErc6492Signature,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import {
  PROOF_MAX_CHARS,
  formatProofText,
  makeEoaProof,
  makeSmartAccountProof,
  normalizeTypedSite,
  proofVerifyNote,
  screenProofChallenge,
  suggestedChallenge,
} from '../src/wallet/proof.ts';
import { createAaClientFromConfig } from '../src/wallet/aa.ts';
import { personalMessageDigest } from '../src/wallet/walletconnect.ts';
import { en } from '../src/i18n/en.ts';
import { KERNEL_ACCOUNT_0, OWNER_0, TEST_MNEMONIC, fakeBundler, fakeKernelNode } from './fakes-kernel.mjs';
import { check, failed, passed } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { readScreen } from './screen-parts.mjs';

const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
const SMART = KERNEL_ACCOUNT_0;
const NETWORK = { caip2: 'eip155:1', chainId: '1', name: 'Ethereum' };
const screen = (text, opts = {}) => screenProofChallenge(text, { signer: OWNER_0, ...opts });
const siwe = (domain, address = OWNER_0) =>
  `${domain} wants you to sign in with your Ethereum account:\n${address}\n\nProve it\n\n` +
  `URI: https://${domain}/verify\nVersion: 1\nChain ID: 1\nNonce: abcdef123456\nIssued At: 2026-10-03T12:00:00Z`;

console.log('check-proof: the challenge screen');
{
  check('the derived owner is the standard test address', owner.address === OWNER_0);
  const accepted = [
    ['a plain challenge', 'Verification code 829-114 for support ticket 5521'],
    ['a multi-line statement', 'I control this address.\nDate: 2026-10-03'],
    ['the suggested challenge', suggestedChallenge(OWNER_0, new Date('2026-10-03T12:34:56Z'))],
    ['harmless JSON', '{"challenge":"k2j3h4","service":"example"}'],
    ['a bare hex nonce (no 0x)', 'a3f9c2'.repeat(11)],
    ['text with emoji and accents', 'Café proof ✅ 👍'],
    ['text that starts with a bracket but is not JSON', '[ticket 42] please sign'],
    ['exactly the length limit', 'x'.repeat(PROOF_MAX_CHARS)],
  ];
  for (const [name, text] of accepted) {
    const r = screen(text);
    check(`accepted: ${name}`, r.ok && r.text === text && r.siweSite === null, r.reason);
  }
  check('suggested challenge names the address and time', suggestedChallenge(OWNER_0, new Date('2026-10-03T12:34:56Z')) === `I control the address ${OWNER_0}. Signed on 2026-10-03 12:34 UTC.`);
  const typed = {
    types: { EIP712Domain: [{ name: 'name', type: 'string' }], Permit: [{ name: 'spender', type: 'address' }] },
    primaryType: 'Permit',
    domain: { name: 'Permit2' },
    message: { spender: OWNER_0 },
  };
  const refused = [
    ['empty', '   ', /Type or paste/],
    ['too long', 'x'.repeat(PROOF_MAX_CHARS + 1), /longer than 2000/],
    ['a control character', 'code\u0007123', /control characters/],
    ['a NUL byte', 'code\u0000123', /control characters/],
    ['a right-to-left override', 'pay ‮evil', /invisible characters/],
    ['a zero-width space', 'pro​of', /invisible characters/],
    ['a lone surrogate', 'bad \uD800 text', /control characters/],
    ['0x hex data (a transaction, hash or tuple)', '0x02f86c0180843b9aca00', /hex data/],
    ['a 32-byte 0x hash', '0x' + 'ab'.repeat(32), /hex data/],
    ['EIP-712 typed data (JSON)', JSON.stringify(typed), /EIP-712/],
    ['EIP-712 in eth_signTypedData params form', JSON.stringify([OWNER_0, JSON.stringify(typed)]), /EIP-712/],
    ['text naming EIP712Domain', 'please sign {EIP712Domain ...}', /EIP-712/],
    ['a transaction object', JSON.stringify({ to: OWNER_0, value: '0x1', data: '0x', gas: '0x5208' }), /transaction/],
    ['an EIP-7702 authorization tuple', JSON.stringify({ chainId: 1, address: OWNER_0, nonce: 0 }), /EIP-7702/],
    ['a transaction with an authorizationList', JSON.stringify({ to: OWNER_0, authorizationList: [] }), /EIP-7702/],
    ['a signed tuple', JSON.stringify({ address: OWNER_0, yParity: 0, r: '0x1', s: '0x2' }), /EIP-7702/],
    ['a website sign-in without a typed site', siwe('app.example'), /sign-in message for app\.example/],
    ['a website sign-in for a different typed site', siwe('app.example'), /type its domain/, { typedSite: 'other.example' }],
    ['a sign-in disguised with a user-name part', siwe('app.example@evil.example'), /sign-in message for evil\.example/, { typedSite: 'evil.example' }],
    ['a sign-in naming another account', siwe('app.example', '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'), /names the account 0xC02a/, { typedSite: 'app.example' }],
    ['a malformed sign-in', 'evil.example wants you to sign in with your Ethereum account: click', /does not follow the Sign-In with Ethereum format/],
  ];
  for (const [name, text, reason, opts] of refused) {
    const r = screen(text, opts ?? {});
    check(`refused: ${name}`, !r.ok && reason.test(r.reason), r.ok ? 'ACCEPTED' : r.reason);
  }
  const typedOk = screen(siwe('app.example'), { typedSite: 'https://App.Example/login' });
  check('a sign-in for the site the user typed (URL pasted, any case) is allowed', typedOk.ok && typedOk.siweSite === 'app.example');
  const portOk = screen(siwe('app.example:8443'), { typedSite: 'app.example:8443' });
  check('  … including an explicit port, which must match too', portOk.ok && !screen(siwe('app.example:8443'), { typedSite: 'app.example' }).ok);
  check('normalizeTypedSite', normalizeTypedSite('https://Example.COM/x?y') === 'example.com' && normalizeTypedSite(' example.com:3388 ') === 'example.com:3388' && normalizeTypedSite('user@example.com') === null && normalizeTypedSite('') === null);
  const smartSigner = screenProofChallenge(siwe('app.example', SMART), { signer: SMART, typedSite: 'app.example' });
  check('a sign-in naming the smart account is allowed when proving the smart account', smartSigner.ok);
}

console.log('check-proof: a challenge of exactly 32 bytes is refused (phase 31 item 2, slice p31-2b)');
{
  const bytesOf = (s) => new TextEncoder().encode(s).length;
  const ascii32 = 'Shiba Wallet test message 32 bye';
  // Multi-byte text: "ñ" and "ú" are two bytes each, "✅" three and "🐕" four, so these are fewer characters than bytes.
  const multi31 = 'Proof code: ñandú ✅ 🐕 42';
  const multi32 = 'Proof code: ñandú ✅ 🐕 421';
  const multi33 = 'Proof code: ñandú ✅ 🐕 4210';
  check('p31-2b: the samples have the byte lengths the checks below rely on',
    bytesOf(ascii32) === 32 && ascii32.length === 32 && bytesOf(multi31) === 31 && bytesOf(multi32) === 32 && bytesOf(multi33) === 33 &&
      [...multi32].length === 25 && multi32.length < 32);
  const refusedHash = (text, signer = OWNER_0) => {
    const r = screenProofChallenge(text, { signer });
    return !r.ok && r.reason === en['proof.refuse.hashLength'];
  };
  check('p31-2b: refused: 32 ASCII bytes (32 characters)', refusedHash(ascii32));
  check('p31-2b: refused: 32 bytes of multi-byte text (25 characters)', refusedHash(multi32));
  check('p31-2b: refused for the smart account as the signer too (one rule whichever account signs)', refusedHash(ascii32, SMART) && refusedHash(multi32, SMART));
  for (const [name, text] of [['31 ASCII bytes', 'x'.repeat(31)], ['33 ASCII bytes', 'x'.repeat(33)], ['31 bytes of multi-byte text', multi31], ['33 bytes of multi-byte text', multi33]]) {
    const r = screen(text);
    check(`p31-2b: accepted: ${name}`, r.ok && r.bytes.length === bytesOf(text), r.reason);
  }
  check('p31-2b: a more specific refusal keeps its own sentence (a 32-byte 0x hex string is refused as hex data)',
    (() => { const r = screen('0x' + 'ab'.repeat(15)); return bytesOf('0x' + 'ab'.repeat(15)) === 32 && !r.ok && /hex data/.test(r.reason); })());
  check('p31-2b: the sentence says 32 bytes, the length of a hash, a smart-account operation, and what to do instead',
    /exactly 32 bytes long/.test(en['proof.refuse.hashLength']) && /length of a hash/.test(en['proof.refuse.hashLength']) &&
      /smart account/.test(en['proof.refuse.hashLength']) && /longer one/.test(en['proof.refuse.hashLength']) && /agrees to check the changed text/.test(en['proof.refuse.hashLength']));
  // The suggested challenge: its fixed words alone (with an empty address) are already longer than 32 bytes, and the
  // address only adds bytes, so no address can bring it to 32. The ISO date part is always 16 characters for years
  // 0000 to 9999. Checked for the empty address and a spread of real ones and dates.
  const dates = [new Date('2026-10-03T12:34:56Z'), new Date('1970-01-01T00:00:00Z'), new Date('9999-12-31T23:59:59Z')];
  const addresses = ['', OWNER_0, SMART, '0x0000000000000000000000000000000000000000', '0x' + 'f'.repeat(40), OWNER_0.toLowerCase()];
  check('p31-2b: the suggested challenge is never 32 bytes (fixed words alone are longer) and is always accepted for a real address',
    dates.every((d) => bytesOf(suggestedChallenge('', d)) > 32 &&
      addresses.every((a) => bytesOf(suggestedChallenge(a, d)) > 32 && (a === '' || screen(suggestedChallenge(a, d)).ok))),
    String(bytesOf(suggestedChallenge('', dates[0]))));
}

console.log('check-proof: EOA proofs (EIP-191), verified independently with ethers');
{
  const texts = ['Verification code 829-114', 'Line one\nLine two', 'Café proof ✅ 👍'];
  for (const text of texts) {
    const screened = screen(text);
    const proof = makeEoaProof(owner, screened, NETWORK, new Date('2026-10-03T12:00:00Z'));
    check(`"${text.replace('\n', '\\n')}": ethers.verifyMessage recovers the address`, ethers.verifyMessage(text, proof.signature) === OWNER_0);
    check('  messageHash = ethers.hashMessage, kind eoa, 65-byte signature, v 27/28', proof.messageHash === ethers.hashMessage(text) && proof.kind === 'eoa' && toBytes(proof.signature).length === 65 && [27, 28].includes(toBytes(proof.signature)[64]));
  }
  const proof = makeEoaProof(owner, screen('Verification code 829-114'), NETWORK, new Date('2026-10-03T12:00:00Z'));
  check('a changed message no longer verifies', ethers.verifyMessage('Verification code 829-115', proof.signature) !== OWNER_0);
  const text = formatProofText(proof);
  check('shareable text: message, address, network, signature, hash and how to verify', text.includes('Verification code 829-114') && text.includes(OWNER_0) && text.includes('Ethereum (chain ID 1)') && text.includes(proof.signature) && text.includes(proof.messageHash) && text.includes('EIP-191 personal_sign (externally owned account)') && text.includes(proofVerifyNote(proof)));
  check('EOA verify note: EIP-191 hash + recover', /EIP-191 personal-message hash/.test(proofVerifyNote(proof)) && /recover the signer/.test(proofVerifyNote(proof)));
  check('createdAt recorded (informational)', proof.createdAt === '2026-10-03T12:00:00.000Z');
}

console.log('check-proof: smart-account proofs (ERC-1271 / ERC-6492) through the engine verifiers');
const kernelConfig = {
  chain: 'eip155:1',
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
const bundleWith = (node, config = kernelConfig) =>
  createAaClientFromConfig(config, {
    nodeUrl: 'https://node.example',
    chainId: 1n,
    accountIndex: 0,
    transportFor: (u) => (u === 'https://node.example' ? node : fakeBundler()),
  });
{
  // Undeployed: ERC-6492 envelope, validated through a fake eth_simulateV1.
  const node = fakeKernelNode();
  const bundle = bundleWith(node);
  const challenge = screenProofChallenge('Smart account proof 7781', { signer: SMART });
  const proof = await makeSmartAccountProof(bundle, owner, challenge, SMART, NETWORK);
  check('undeployed: proof is for the smart account, kind smart-account, ERC-6492 wrapped', proof.address === SMART && proof.kind === 'smart-account' && proof.erc6492 === true && proof.deployed === false && proof.accountType === 'kernel-v3.3');
  const sig = toBytes(proof.signature);
  check('  signature ends with the ERC-6492 magic suffix', ethers.hexlify(sig.slice(-32)) === '0x' + '6492'.repeat(16));
  const verdict = await verifyErc6492Signature(node, SMART, toBytes(ethers.hashMessage('Smart account proof 7781')), sig);
  check('  verifyErc6492Signature (engine, fake eth_simulateV1) → valid via the counterfactual path', verdict.valid && verdict.path === 'erc6492-counterfactual', JSON.stringify(verdict));
  const wrong = await verifyErc6492Signature(node, SMART, toBytes(ethers.hashMessage('Smart account proof 7782')), sig);
  check('  a different message → invalid', !wrong.valid);
  const plain = await verifyContractSignature(node, SMART, toBytes(ethers.hashMessage('Smart account proof 7781')), sig);
  check('  plain ERC-1271 cannot check it before deployment (no code) — why the note says ERC-6492', !plain.valid && plain.reason === 'no-code');
  check('  verify note names the ERC-6492 universal validator and the network', /ERC-6492 universal signature validator/.test(proofVerifyNote(proof)) && /Ethereum \(chain ID 1\)/.test(proofVerifyNote(proof)) && /0x1626ba7e/.test(proofVerifyNote(proof)));
  check('  shareable text labels the ERC-6492 wrapping', formatProofText(proof).includes('ERC-1271 smart-account signature, ERC-6492-wrapped (account not yet deployed)'));
  check('  not a plain owner signature (ethers.verifyMessage does not yield the owner)', (() => {
    try {
      return ethers.verifyMessage('Smart account proof 7781', proof.signature) !== OWNER_0;
    } catch {
      return true;
    }
  })());
}
{
  // Deployed: plain ERC-1271 envelope, validated by isValidSignature.
  const node = fakeKernelNode({ deployedAccounts: new Set([SMART]), owners: { [SMART.toLowerCase()]: OWNER_0 } });
  const bundle = bundleWith(node);
  const challenge = screenProofChallenge('Deployed proof 31', { signer: SMART });
  const proof = await makeSmartAccountProof(bundle, owner, challenge, SMART, NETWORK);
  check('deployed: not wrapped, deployed = true', proof.erc6492 === false && proof.deployed === true);
  const verdict = await verifyContractSignature(node, SMART, toBytes(ethers.hashMessage('Deployed proof 31')), toBytes(proof.signature));
  check('  verifyContractSignature (engine ERC-1271 isValidSignature) → valid', verdict.valid, JSON.stringify(verdict));
  const universal = await verifyErc6492Signature(node, SMART, toBytes(ethers.hashMessage('Deployed proof 31')), toBytes(proof.signature));
  check('  an ERC-6492-aware verifier accepts it too', universal.valid);
  const bad = await verifyContractSignature(node, SMART, toBytes(ethers.hashMessage('Deployed proof 32')), toBytes(proof.signature));
  check('  a different message → rejected', !bad.valid);
  check('  verify note: isValidSignature on the address', /call isValidSignature\(hash, signature\) \(ERC-1271\) on the address/.test(proofVerifyNote(proof)));
}
{
  // Refusals.
  const node = fakeKernelNode();
  const challenge = screenProofChallenge('x proof', { signer: SMART });
  let refusedOther = null;
  try {
    await makeSmartAccountProof(bundleWith(node), owner, challenge, '0x' + '11'.repeat(20), NETWORK);
  } catch (e) {
    refusedOther = e.message;
  }
  check('a smart account other than the owner\'s → refused, nothing signed', refusedOther !== null && /Nothing was signed/.test(refusedOther), refusedOther);
  let refusedSimple = null;
  try {
    await makeSmartAccountProof(bundleWith(node, { ...kernelConfig, accountType: 'simple', factory: '0x' + '22'.repeat(20) }), owner, challenge, SMART, NETWORK);
  } catch (e) {
    refusedSimple = e.message;
  }
  check('SimpleAccount (no ERC-1271) → refused', refusedSimple !== null && /no ERC-1271 support/.test(refusedSimple), refusedSimple);
}

console.log('check-proof: the hole the 32-byte refusal closes (phase 31 item 2, slice p31-2b)');
{
  // What this shows: when a challenge's bytes equal the hash of a user operation, the regular-account proof's signature
  // IS, byte for byte, the operation signature the account's Kernel v3.3 smart account and its EIP-7702 form accept.
  // A real operation hash is almost never printable text, so the challenge is built by hand from the hash's raw bytes
  // and handed to makeEoaProof directly, past the screen. What this does not show: that anyone can find an operation
  // whose hash is printable text the screen would have accepted (the estimate in the slice's record, about 2^46 tries
  // for printable ASCII, is arithmetic, not a measurement), or that the deployed contracts accept the signature (the
  // spec's signUserOpHash is the engine's reading of Kernel; nothing here runs on a network).
  const CHAIN_ID = 11155111n;
  const node = fakeKernelNode({ chainIdHex: '0xaa36a7' });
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
  const handBuilt = (bytes) => ({ ok: true, text: '(the raw bytes of an operation hash)', bytes, siweSite: null });
  for (const [label, spec, sender] of [
    ['the Kernel v3.3 account', createKernelAccountSpec({ node, index: 0n }), SMART],
    ['the EIP-7702 account (the regular account itself)', createKernel7702AccountSpec({ node }), OWNER_0],
  ]) {
    const userOpHash = getUserOpHash(opFor(sender), ENTRYPOINT_V07, CHAIN_ID);
    const proof = makeEoaProof(owner, handBuilt(userOpHash), NETWORK);
    check(`p31-2b: a regular-account proof over the 32 bytes of ${label}'s operation hash IS that operation's signature`,
      proof.signature === toHex(spec.signUserOpHash(owner, userOpHash)), proof.signature);
  }
  // The same identity for a printable challenge the screen accepted at commit 5faf80d and now refuses: its proof is the
  // operation signature for any operation whose hash is those 32 bytes.
  const printable = new TextEncoder().encode('Shiba Wallet test message 32 bye');
  check('p31-2b: …and for the 32 bytes of a printable challenge (the signature an operation with that hash would carry)',
    makeEoaProof(owner, handBuilt(printable), NETWORK).signature === toHex(createKernelAccountSpec({ node, index: 0n }).signUserOpHash(owner, printable)));
  // The smart-account proof does not need the refusal: the owner key signs Kernel's ERC-1271 wrapper of the EIP-191
  // hash, never the operation's own digest. Pinned on the deployed path with a recording owner.
  {
    const deployed = fakeKernelNode({ deployedAccounts: new Set([SMART]), owners: { [SMART.toLowerCase()]: OWNER_0 } });
    const userOpHash = getUserOpHash(opFor(SMART), ENTRYPOINT_V07, CHAIN_ID);
    const signed = [];
    const recording = { ...owner, sign: (d) => { signed.push(toHex(d)); return owner.sign(d); } };
    const proof = await makeSmartAccountProof(bundleWith(deployed), recording, handBuilt(userOpHash), SMART, NETWORK);
    const kernelSpec = createKernelAccountSpec({ node, index: 0n });
    check('p31-2b: a smart-account proof over the same 32 bytes: the owner key signs exactly Kernel\'s wrapper of the EIP-191 hash',
      signed.length === 1 && signed[0] === toHex(kernelErc1271Digest(personalMessageDigest(userOpHash), { chainId: 1n, account: SMART })), JSON.stringify(signed));
    check('p31-2b: …which is neither the operation hash nor its EIP-191 form, so the proof does not contain the operation signature',
      signed[0] !== toHex(userOpHash) && signed[0] !== toHex(toEthSignedMessageHash(userOpHash)) &&
        !proof.signature.toLowerCase().includes(toHex(kernelSpec.signUserOpHash(owner, userOpHash)).slice(2).toLowerCase()));
  }
}

console.log('check-proof: screen wiring (source checks; the screen is React Native)');
{
  const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const screenSrc = src('../src/screens/ProveOwnershipScreen.tsx');
  const iScreen = screenSrc.indexOf('screenProofChallenge(challenge');
  const iAuth = screenSrc.indexOf("requireLocalAuth('Sign an ownership proof')");
  const iSign = screenSrc.indexOf('signWith(EVM_CHAIN_ID, eoa');
  check('screen: challenge screened, then the biometric gate, then signWith', iScreen > 0 && iAuth > iScreen && iSign > iAuth);
  check('screen: signs only via signWith(expectAddress = the active EOA) — no other key path', !/mnemonic|revealMnemonic|deriveAccount/.test(screenSrc));
  check('screen: smart-account proofs via makeSmartAccountProof (signHashAsSmartAccount)', /makeSmartAccountProof\(bundle, owner, screened, smart\.address, network\)/.test(screenSrc));
  check('route registered (navigation.ts + App.tsx)', /ProveOwnership: undefined;/.test(src('../src/navigation.ts')) && /<Stack\.Screen name="ProveOwnership" component=\{ProveOwnershipScreen\}/.test(src('../App.tsx')));
  // Phase 14 integration: not offered for a watch-only account (no key).
  // noKey = watchOnly || multisig (phase 18 item 3: never for a multisig account either).
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: linked from Receive (EVM only, never for a watch-only account) and Settings', /account\.chainId === EVM_CHAIN_ID && !noKey \? \(\s*<Button\s*title="Prove you own this address"/.test(src('../src/screens/ReceiveScreen.tsx')) && /navigate\('ProveOwnership'\)/.test(readScreen(appSource, 'Settings', 'ScrollView')));
}

seed.fill(0);
console.log('');
console.log(`check-proof: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

// Phase 9 item 6: the mainnet readiness switchboard, entirely OFFLINE.
// Checks the readiness table in src/config/readiness.ts against
// docs/THREAT_MODEL.md (every evidence id must exist there, and no feature
// may be 'mainnet-ok' while one of its checklist items is not Met), the
// helpers, and the gates the table drives in the exact app modules
// (src/wallet/aa.ts, delegation.ts, sessions.ts, passkeys.ts, recovery.ts)
// under Node's type stripping, with fake transports that count every
// request: on mainnet each gated entry point refuses with the table's
// reason before any request and persists nothing; on Sepolia the same
// configuration paths still work.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-readiness.mjs
//
// Nothing is signed against a live chain and nothing is broadcast.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { KERNEL_V3_3 } from '@shiba-wallet/chains-evm';
import {
  FEATURE_READINESS,
  FeatureNotAllowedError,
  READINESS_INTRO,
  READINESS_STATUS_LABEL,
  READINESS_TESTNET_HINT,
  TEST_NETWORK_CHAINS,
  assertFeatureAllowed,
  eip155Caip2,
  featureReadiness,
  isFeatureAllowed,
  isTestNetwork,
  readinessGate,
  readinessReason,
  readinessRefusal,
} from '../src/config/readiness.ts';
import {
  readinessDisplayReason,
  readinessEvidenceLine,
} from '../src/config/readiness.ts';
import { EVM_BASE_SEPOLIA, EVM_MAINNET, EVM_SEPOLIA, EVM_TEST_PROFILES } from '../src/config/evm-chain.ts';
import { DURESS_READINESS_REASON } from '../src/wallet/duress.ts';
import {
  KERNEL_PREFILL,
  aaReadinessBlock,
  aaTypeFeatures,
  createAaClient,
  getAaConfig,
  hasCompleteAaSettings,
  isAaConfigured,
  setAaBundlerUrl,
  setAaFactory,
  setAaKernelFactory,
  setAaPaymaster,
  setAccountEip7702,
} from '../src/wallet/aa.ts';
import { prepareSetCodeTx, sendSetCodeTx } from '../src/wallet/delegation.ts';
import { installSession, prepareSessionInstall, sendSessionCalls } from '../src/wallet/sessions.ts';
import { installPasskey, preparePasskeyCalls, preparePasskeyInstall, sendPasskeyCalls, signHashWithPasskey } from '../src/wallet/passkeys.ts';
import {
  prepareGuardianInstallQuote,
  prepareOwnerRotationQuote,
  prepareRecoveryStart,
  reviewRecoveryRequest,
  submitOwnerRotation,
} from '../src/wallet/recovery.ts';
import { KERNEL_ACCOUNT_0, OWNER_0, TEST_MNEMONIC, fakeBundler, fakeKernelNode, memoryStore } from './fakes-kernel.mjs';
import { valueReexportSpecifiers } from './harness.mjs';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const PLAIN_BLOCKERS = EN_TABLE['readiness.blockers'];
const PLAIN_BLOCKERS_PROTECTED = EN_TABLE['readiness.blockers.protected'];
const PLAIN_BLOCKERS_UNPROTECTED = EN_TABLE['readiness.blockers.unprotected'];

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
  }
}
async function caught(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const MAINNET = EVM_MAINNET.caip2;
const SEPOLIA = EVM_SEPOLIA.caip2;
const BASE_SEPOLIA = EVM_BASE_SEPOLIA.caip2;
const isRefusal = (e) => e instanceof Error && e.name === 'FeatureNotAllowedError' && e.message.endsWith(READINESS_TESTNET_HINT);

// ---------------------------------------------------------------------------
console.log('check-readiness: table integrity');
// ---------------------------------------------------------------------------
const EXPECTED_IDS = [
  'eoa-send', 'tokens', 'nft', 'swap', 'walletconnect', 'dogecoin-send', 'simple-account',
  'kernel-smart-account', 'eip7702-upgrade', 'session-keys', 'passkeys', 'guardians',
  'owner-rotation', 'paymaster', 'token-gas', 'imported-key', 'inheritance', 'dapp-browser', 'multisig',
  // Phase 18 item 2: staking on test networks (gate in wallet/staking.ts).
  'staking',
  // Phase 19 item 2: recurring swaps (gate in wallet/sessions.ts and wallet/dca.ts).
  'dca',
  // Phase 21 item 1: bridging between test networks (gate in wallet/bridge.ts).
  'bridge',
  // Phase 21 item 2, Stage 2: the duress PIN (advisory, every network).
  'duress-pin',
  // Phase 23 item 5: off-line signing for a watched owner's smart account (gate in wallet/aa.ts).
  'cold-aa',
  // Phase 23 item 6: a wallet handle on Ethereum Sepolia (gate in wallet/handle.ts).
  'wallet-handle',
  // Phase 24 item 1: Solana token sends on Solana devnet (gate in wallet/spl-tokens.ts).
  'spl-tokens',
  // Phase 26 item 2: lending (Aave v3 supply and withdraw) on Arbitrum Sepolia (gate in wallet/lending.ts).
  'lending',
  // demo:agent-purchase begin
  // Phase 31 step 7: the personal-agent demonstration (gate in src/demo/agent-purchase/gate.ts).
  'agent-purchase-demo',
  // demo:agent-purchase end
];
const ids = FEATURE_READINESS.map((f) => f.id);
check('every expected feature id is present exactly once', EXPECTED_IDS.every((id) => ids.filter((x) => x === id).length === 1) && ids.length === EXPECTED_IDS.length, ids.join());
for (const f of FEATURE_READINESS) {
  const sentences = f.reason.split(/(?<=\.)\s+/).filter(Boolean);
  check(
    `${f.id}: status, title, a one-to-three sentence reason, evidence`,
    ['mainnet-ok', 'testnet-only', 'blocked'].includes(f.status) &&
      typeof f.title === 'string' && f.title.length > 0 &&
      typeof f.reason === 'string' && f.reason.endsWith('.') && sentences.length >= 1 && sentences.length <= 3 &&
      Array.isArray(f.evidence) && f.evidence.length > 0 && typeof f.enforced === 'boolean',
    `${sentences.length} sentences`,
  );
}
check('no reason calls a setup "safe"', FEATURE_READINESS.every((f) => !/\bsafe\b/i.test(f.reason)));
check('every testnet-only feature is enforced', FEATURE_READINESS.filter((f) => f.status === 'testnet-only').every((f) => f.enforced));
check('status labels exist for all three statuses', Object.keys(READINESS_STATUS_LABEL).sort().join() === 'blocked,mainnet-ok,testnet-only');

// ---------------------------------------------------------------------------
console.log('check-readiness: statuses derived from docs/THREAT_MODEL.md section 5');
// ---------------------------------------------------------------------------
const doc = readFileSync(join(REPO, 'docs', 'THREAT_MODEL.md'), 'utf8');
// Every table row whose first cell is an id: | C1 | ... | Status | ... |
const docIds = new Map();
for (const line of doc.split('\n')) {
  const m = /^\|\s*((?:C|W)\d+|[FNT]-\d+)\s*\|(.*)$/.exec(line);
  if (!m) continue;
  const cells = m[2].split('|').map((c) => c.trim());
  docIds.set(m[1], { status: /^(?:C|W)\d+$/.test(m[1]) ? cells[1] ?? '' : null });
}
check('the threat model lists C1–C3 and W1–W20', ['C1', 'C2', 'C3'].every((i) => docIds.has(i)) && Array.from({ length: 20 }, (_, i) => `W${i + 1}`).every((i) => docIds.has(i)));
for (const f of FEATURE_READINESS) {
  const missing = f.evidence.filter((id) => !docIds.has(id));
  check(`${f.id}: every evidence id exists in docs/THREAT_MODEL.md`, missing.length === 0, missing.join());
}
const metStatus = (id) => /^\**Met\**$/.test(docIds.get(id)?.status ?? '');
for (const f of FEATURE_READINESS) {
  const checklist = f.evidence.filter((id) => /^(?:C|W)\d+$/.test(id));
  const unmet = checklist.filter((id) => !metStatus(id));
  if (f.status === 'mainnet-ok') {
    check(`${f.id}: 'mainnet-ok' only with every checklist item Met`, unmet.length === 0, unmet.join());
  } else {
    check(`${f.id}: '${f.status}' names at least one checklist item that is not Met`, unmet.length > 0, checklist.join());
  }
}
const cUnmet = ['C1', 'C2', 'C3'].filter((id) => !metStatus(id));
check('while any of C1–C3 is not Met, no feature citing them is mainnet-ok', cUnmet.length === 0 || FEATURE_READINESS.filter((f) => f.evidence.some((id) => /^C\d$/.test(id))).every((f) => f.status !== 'mainnet-ok'), cUnmet.join());
for (const id of ['kernel-smart-account', 'eip7702-upgrade', 'session-keys', 'passkeys', 'guardians', 'owner-rotation', 'paymaster', 'simple-account', 'token-gas']) {
  check(`${id} is testnet-only (leadership summary conclusion 2)`, featureReadiness(id).status === 'testnet-only');
}
for (const id of ['eoa-send', 'tokens', 'nft', 'swap', 'walletconnect', 'dogecoin-send']) {
  check(`${id} is a mainnet candidate that is not yet cleared (conclusion 1)`, featureReadiness(id).status === 'blocked');
}
// Feature 12 (the Chairperson's decision of 2026-10-04): imported private
// keys are a plain-account feature, advisory like the others, and the reason
// must say the recovery phrase does not back them up.
{
  const f = featureReadiness('imported-key');
  check('imported-key is advisory (blocked, not enforced) and cites T-67 and the device conditions',
    f.status === 'blocked' && f.enforced === false && ['T-67', 'W1', 'W2', 'W3', 'W19'].every((i) => f.evidence.includes(i)), JSON.stringify(f.evidence));
  check('imported-key reason says the recovery phrase does not back up an imported key',
    /recovery phrase does not back up an imported key/.test(f.reason) && f.reason.includes(PLAIN_BLOCKERS), f.reason);
  // Finding 8 of the 2026-10-04 private-key run: the reason ran two clauses
  // together ("…unless you kept the key yourself, and biometric protection
  // …"); it is now two sentences, with the shared blockers clause where the
  // other plain-feature reasons have it.
  check('imported-key reason is two plain sentences (exact text)',
    f.reason ===
      'Importing an Ethereum private key works on mainnet in this build, but it is not yet cleared for real funds: ' +
        `${PLAIN_BLOCKERS}. The recovery phrase does not back up an imported key, so this phone’s secure storage ` +
        'holds its only copy unless you kept the key yourself.',
    f.reason);
  check('…and the protected-phrase substitution keeps it two sentences',
    readinessDisplayReason(f, 'protected').split('. ').length === 2 && !readinessDisplayReason(f, 'protected').includes(', and your recovery phrase'));
}
// Phase 21 item 1 (feature 35): bridging is testnet-only and enforced, and
// its reason names the single verifier, the public pause key and Circle's
// attesters (the honesty points of docs/BRIDGE_PROVIDERS.md).
{
  const f = featureReadiness('bridge');
  check('bridge is testnet-only, enforced, cites C1 and W9',
    f.status === 'testnet-only' && f.enforced === true && ['C1', 'W9'].every((i) => f.evidence.includes(i)), JSON.stringify(f));
  check('bridge reason: a single verifier (LayerZero Labs), the public pause key, Circle’s two attesters and its roles, CCTP transfers sent by script (phase 23 item 4) and through the Bridge screen — the burn and its mint from the regular account (pass p23-mint)',
    /single verifier operated by LayerZero Labs/.test(f.reason) && /paused by a key whose private part is public/.test(f.reason) &&
      /Circle’s\s+own\s+two attesters/.test(f.reason) && /pause them, refuse addresses and replace the contracts/.test(f.reason) &&
      /has\s+sent Circle CCTP Standard Transfers on the test networks both by script \(Base Sepolia to Arbitrum Sepolia, and\s+Ethereum Sepolia to Base Sepolia\) and through its own Bridge screen \(Arbitrum Sepolia to Base Sepolia: the burn\s+on 2026-10-26 and its mint on 2026-10-27, each sent from the regular account\)\./.test(f.reason) &&
      !/has not yet sent one/.test(f.reason) && !/sent two Circle CCTP Standard Transfers on the test networks, by script/.test(f.reason), f.reason);
  check('bridge is refused on mainnet and allowed on every built-in test network',
    !isFeatureAllowed('bridge', MAINNET) && TEST_NETWORK_CHAINS.every((c) => isFeatureAllowed('bridge', c)));
}
// Phase 21 item 2, Stage 2 (the Stage 2 entry's deviation, added by the
// bridge slice): the duress PIN is advisory and allowed everywhere — a
// lock-screen feature that moves no funds — and its reason is the narrow
// honest claim exported by wallet/duress.ts, verbatim.
{
  const f = featureReadiness('duress-pin');
  check('duress-pin is mainnet-ok, NOT enforced, evidence exactly T-78 and F-77',
    f.status === 'mainnet-ok' && f.enforced === false && f.evidence.join() === 'T-78,F-77', JSON.stringify(f));
  check('duress-pin reason is DURESS_READINESS_REASON verbatim (three sentences, the file-copy and on-chain caveats)',
    f.reason === DURESS_READINESS_REASON && /can tell that two wallets exist/.test(f.reason) && /links them on-chain/.test(f.reason), f.reason);
  check('duress-pin is allowed on mainnet and on a test network (advisory, no gate)', isFeatureAllowed('duress-pin', MAINNET) && isFeatureAllowed('duress-pin', SEPOLIA));
  check('duress-pin is the only mainnet-ok row', FEATURE_READINESS.filter((x) => x.status === 'mainnet-ok').map((x) => x.id).join() === 'duress-pin');
}
// Phase 23 item 5 (feature 11, the smart-account half): off-line signing for
// a watched owner's smart account is testnet-only and enforced, cites the
// unaudited Kernel account (C1–C3), the switchboard (W9) and the cold-signing
// threat (T-89), and its reason names the fixed fees and the wallet's own format.
{
  const f = featureReadiness('cold-aa');
  check('cold-aa is testnet-only, enforced, evidence C1 C2 C3 W9 T-89',
    f.status === 'testnet-only' && f.enforced === true && f.evidence.join() === 'C1,C2,C3,W9,T-89', JSON.stringify(f));
  check('cold-aa reason: no published audit, the wallet’s own format, the signature fixes the fees, test networks only',
    /no published audit/.test(f.reason) && /this wallet’s own format/.test(f.reason) && /fixes the network fees/.test(f.reason) &&
      /only on test networks/.test(f.reason), f.reason);
  check('cold-aa is refused on mainnet and allowed on every built-in test network',
    !isFeatureAllowed('cold-aa', MAINNET) && TEST_NETWORK_CHAINS.every((c) => isFeatureAllowed('cold-aa', c)));
}
// Phase 23 item 6 (feature 75): a wallet handle (an ENS name on Ethereum
// Sepolia's ENSv2 test contracts) is testnet-only and enforced, and its
// reason names the redeploy risk, the single keys, mainnet's ENSv1 and USDC.
{
  const f = featureReadiness('wallet-handle');
  check('wallet-handle is testnet-only, enforced, evidence C1 W1 W2 W9 W13',
    f.status === 'testnet-only' && f.enforced === true && f.evidence.join() === 'C1,W1,W2,W9,W13', JSON.stringify(f));
  check('wallet-handle reason: the ENSv2 test contracts redeployed before, single keys, not launched on mainnet, Sepolia only, test USDC',
    /redeployed before/.test(f.reason) && /single keys can change there/.test(f.reason) && /has not launched on Ethereum mainnet/.test(f.reason) &&
      /only on Ethereum Sepolia, paid in test USDC\.$/.test(f.reason), f.reason);
  check('wallet-handle is refused on mainnet and allowed by readiness on every built-in test network (the screen allows only Sepolia)',
    !isFeatureAllowed('wallet-handle', MAINNET) && TEST_NETWORK_CHAINS.every((c) => isFeatureAllowed('wallet-handle', c)));
}
// Phase 26 item 2 (feature 61): lending (supply and withdraw USDC on Aave
// v3's Arbitrum Sepolia test market) is testnet-only and enforced; its
// reason names the one key that administers the test market, the audit
// coverage not established, supply and withdrawal only to the sending
// account, and Arbitrum Sepolia only; its evidence names the threat-model
// row T-96.
{
  const f = featureReadiness('lending');
  check('lending is testnet-only, enforced, evidence W1 W2 W9 W13 T-96',
    f.status === 'testnet-only' && f.enforced === true && f.evidence.join() === 'W1,W2,W9,W13,T-96', JSON.stringify(f));
  check('lending: the reviewer line names the lending threat-model row T-96', readinessEvidenceLine(f) === 'Checklist and findings: W1, W2, W9, W13, T-96.');
  check('lending reason: one key administers the test market, audits not established, supply and withdrawal only to the sending account, Arbitrum Sepolia only',
    /Aave v3’s Arbitrum Sepolia test market, which one key administers and can pause, change or replace/.test(f.reason) &&
      /audits cover the code deployed there has not been established/.test(f.reason) && /no borrowing/.test(f.reason) &&
      /credited to and paid back to the sending account itself/.test(f.reason) && /only on Arbitrum Sepolia, where the USDC has no value\.$/.test(f.reason), f.reason);
  check('lending is refused on mainnet and allowed by readiness on every built-in test network (the screen allows only Arbitrum Sepolia)',
    !isFeatureAllowed('lending', MAINNET) && TEST_NETWORK_CHAINS.every((c) => isFeatureAllowed('lending', c)));
}
// Phase 24 item 1 (feature 43): Solana token sends are testnet-only and
// enforced, allowed on Solana devnet only (SOLANA_TEST_NETWORK_CHAINS) and on
// no Solana main network; the reason says no transfer has been sent through
// the layer yet and that Token-2022 extensions are refused by class.
{
  const f = featureReadiness('spl-tokens');
  check('spl-tokens is testnet-only, enforced, evidence W1 W2 W9 W13 T-93',
    f.status === 'testnet-only' && f.enforced === true && f.evidence.join() === 'W1,W2,W9,W13,T-93', JSON.stringify(f));
  check('spl-tokens: the reviewer line names the Solana tokens threat-model row T-93',
    readinessEvidenceLine(f) === 'Checklist and findings: W1, W2, W9, W13, T-93.', readinessEvidenceLine(f));
  check('spl-tokens: allowed on Solana devnet only, refused on Solana mainnet and Ethereum mainnet',
    isFeatureAllowed('spl-tokens', 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1') && !isFeatureAllowed('spl-tokens', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') &&
      !isFeatureAllowed('spl-tokens', MAINNET) && isTestNetwork('solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1') && !isTestNetwork('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'));
  // Reworded on 2026-11-08 after the live devnet sends of passes p24-unblock
  // and p24-solfix2: the reason names what was sent (devnet only) and what was
  // not (no Token-2022 token, no non-zero transfer fee), never "any network".
  // Phase 25 polish: without a count or a single date ("three transfers … on
  // 2026-11-08" went stale with the fourth send on 2026-11-09).
  check('spl-tokens reason: sent only on Solana devnet (USDC and EURC, from a date, no count); no Token-2022 or fee-bearing token sent; Token-2022 extensions refused by class; Solana devnet only',
    /have been sent only on Solana devnet \(USDC and EURC transfers between two accounts of this wallet, from 2026-11-08 UTC, two of them creating the recipient’s token account\), never on Solana mainnet;/.test(f.reason) &&
      !/\b(one|two|three|four|five) transfers? of\b/.test(f.reason) && !/ on 2026-11-08 UTC/.test(f.reason) &&
      /never on Solana mainnet; no Token-2022 token and no token with a non-zero transfer fee has been sent\./.test(f.reason) &&
      !/any network yet/.test(f.reason) && /refused by class/.test(f.reason) && /only on Solana devnet\.$/.test(f.reason), f.reason);
}
check('dogecoin-send names W6 (the one real broadcast)', featureReadiness('dogecoin-send').evidence.includes('W6'));
check('swap names W7 (a live 0x quote)', featureReadiness('swap').evidence.includes('W7'));
check('paymaster names W8 (live sponsorship)', featureReadiness('paymaster').evidence.includes('W8'));
check('walletconnect names W11 and W12 (permit decoding, dApp identity)', ['W11', 'W12'].every((i) => featureReadiness('walletconnect').evidence.includes(i)));
// Emulator-run finding 6 (phase 13): identity verification and the
// Permit/Permit2 summaries shipped in commit 3194031 (built, tested
// offline, not yet exercised live), so the reason must not say they are
// missing, and must say what is still untested.
{
  const wc = featureReadiness('walletconnect').reason;
  check('walletconnect reason: says identity checks and permit summaries exist, tested offline, not yet live',
    !/cannot yet confirm|does not yet decode/.test(wc) && /verification service/.test(wc) && /Permit and Permit2/.test(wc) &&
      /tested offline/.test(wc) && /live app over the WalletConnect relay/.test(wc) && /not yet cleared for real funds/.test(wc), wc);
}
// Every enforced feature has a gate in the app modules (static check).
const gateFiles = ['aa.ts', 'delegation.ts', 'sessions.ts', 'passkeys.ts', 'recovery.ts', 'token-gas.ts', 'inheritance.ts', 'browser-bridge.ts', 'multisig.ts', 'staking.ts', 'bridge.ts', 'handle.ts', 'spl-tokens.ts', 'lending.ts']
  .map((f) => join('src', 'wallet', f));
// The modules aa.ts re-exports values from are part of the module it offers.
gateFiles.push(...valueReexportSpecifiers(readFileSync(join(HERE, '..', 'src', 'wallet', 'aa.ts'), 'utf8')).map((spec) => join('src', 'wallet', spec)));
// demo:agent-purchase begin
gateFiles.push(join('src', 'demo', 'agent-purchase', 'gate.ts'));
// demo:agent-purchase end
const gateSources = gateFiles.map((f) => readFileSync(join(HERE, '..', f), 'utf8')).join('\n');
for (const f of FEATURE_READINESS.filter((x) => x.enforced)) {
  check(`${f.id}: a gate in the app modules names it`, gateSources.includes(`'${f.id}'`));
}

// ---------------------------------------------------------------------------
console.log('check-readiness: helpers');
// ---------------------------------------------------------------------------
check('exactly Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi and OP Sepolia are test networks (Arbitrum One and OP Mainnet are not)',
  TEST_NETWORK_CHAINS.join() === 'eip155:11155111,eip155:84532,eip155:421614,eip155:560048,eip155:11155420' &&
    isTestNetwork(SEPOLIA) && isTestNetwork(BASE_SEPOLIA) && isTestNetwork('eip155:421614') && isTestNetwork('eip155:560048') && isTestNetwork('eip155:11155420') &&
    !isTestNetwork('eip155:42161') && !isTestNetwork('eip155:10') && !isTestNetwork('eip155:17000') && !isTestNetwork(MAINNET), TEST_NETWORK_CHAINS.join());
// Phase 18 item 1: the switchboard is about the network's FUNDS, so on Hoodi
// every testnet-only row is allowed exactly as on the other test networks.
// Hoodi has no Kernel v3.3 deployment; the smart-account features are
// stopped there by the deployment checks (aaKernelPrefillFor null, the
// on-chain verification on save, the delegate code read, the multisig
// network check), not by readiness. Pinned so neither layer is mistaken for
// the other.
check('Hoodi and OP Sepolia: every feature is allowed (test networks), the gate is clear',
  FEATURE_READINESS.every((f) => isFeatureAllowed(f.id, 'eip155:560048') && isFeatureAllowed(f.id, 'eip155:11155420')) &&
    readinessGate('kernel-smart-account', 'eip155:560048') === null && aaReadinessBlock('eip155:560048', 'kernel-v3.3') === null &&
    aaReadinessBlock('eip155:11155420', 'kernel-7702') === null);
check('Base Sepolia is eip155:84532', BASE_SEPOLIA === 'eip155:84532');
check('the test-network list is exactly the test profiles in evm-chain.ts', TEST_NETWORK_CHAINS.join() === EVM_TEST_PROFILES.map((p) => p.caip2).join());
check('every test profile is flagged testnet (and mainnet is not)', EVM_TEST_PROFILES.every((p) => p.testnet === true) && EVM_MAINNET.testnet === false);
check('Base MAINNET (eip155:8453) is not a test network', !isTestNetwork('eip155:8453'));
check('isFeatureAllowed: testnet-only features allowed on Base Sepolia', ['guardians', 'session-keys', 'passkeys', 'kernel-smart-account', 'eip7702-upgrade', 'paymaster'].every((f) => isFeatureAllowed(f, BASE_SEPOLIA)));
check('readinessGate / aaReadinessBlock clear on Base Sepolia', readinessGate('guardians', BASE_SEPOLIA) === null && aaReadinessBlock(BASE_SEPOLIA, 'kernel-v3.3') === null && aaReadinessBlock(BASE_SEPOLIA, 'kernel-7702') === null);
check('eip155Caip2(84532) is Base Sepolia', eip155Caip2(84532n) === BASE_SEPOLIA);
check('unknown or malformed chain ids count as main networks (fail closed)', !isTestNetwork('eip155:8453') && !isTestNetwork('') && !isTestNetwork('bip122:1a91e3dace36e2be3bf030a65679fe82'));
check('isFeatureAllowed: testnet-only feature allowed on Sepolia, refused on mainnet', isFeatureAllowed('guardians', SEPOLIA) && !isFeatureAllowed('guardians', MAINNET));
check('isFeatureAllowed: blocked feature allowed on Sepolia, not cleared on mainnet', isFeatureAllowed('eoa-send', SEPOLIA) && !isFeatureAllowed('eoa-send', MAINNET));
check('isFeatureAllowed accepts a testnet flag', isFeatureAllowed('passkeys', true) && !isFeatureAllowed('passkeys', false));
check('readinessReason returns the table text', readinessReason('session-keys') === featureReadiness('session-keys').reason);
check('readinessRefusal = reason + the test-mode hint', readinessRefusal('passkeys') === `${featureReadiness('passkeys').reason} ${READINESS_TESTNET_HINT}`);
check('the hint points at Settings → Developer, naming every test profile and a test network the user added', READINESS_TESTNET_HINT === 'Turn on a test network (Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi or OP Sepolia), or a test network you added, in Settings → Networks to use this feature.', READINESS_TESTNET_HINT);
check('the hint names Base Sepolia as well', READINESS_TESTNET_HINT.includes('Base Sepolia'));
check('the Settings intro names the built-in test networks and any test network the user added (exact clause)',
  READINESS_INTRO.includes('switched off outside the test networks (Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi and OP Sepolia, and any test network you added) and cannot be switched on.'), READINESS_INTRO);
const thrown = await caught(() => assertFeatureAllowed('kernel-smart-account', MAINNET));
check('assertFeatureAllowed throws FeatureNotAllowedError with the feature id', thrown instanceof FeatureNotAllowedError && thrown.featureId === 'kernel-smart-account' && isRefusal(thrown));
check('assertFeatureAllowed is silent where allowed', (await caught(() => assertFeatureAllowed('kernel-smart-account', SEPOLIA))) === null);
check('readinessGate: null where allowed, entry + hint where not', readinessGate('guardians', SEPOLIA) === null && readinessGate('guardians', MAINNET)?.feature.id === 'guardians' && readinessGate('guardians', MAINNET)?.hint === READINESS_TESTNET_HINT);
check('eip155Caip2 formats bigints and numbers', eip155Caip2(11155111n) === SEPOLIA && eip155Caip2(1) === MAINNET);
check('featureReadiness rejects an unknown id', (await caught(() => featureReadiness('nope'))) instanceof Error);
check('no developer override exists in the module', !/override/i.test(Object.keys(await import('../src/config/readiness.ts')).join()));
check('aaTypeFeatures maps every smart-account type', aaTypeFeatures('simple').join() === 'simple-account' && aaTypeFeatures('kernel-v3.3').join() === 'kernel-smart-account' && aaTypeFeatures('kernel-7702').join() === 'kernel-smart-account,eip7702-upgrade' && aaTypeFeatures('kernel-multisig').join() === 'multisig,kernel-smart-account');
// Phase 17 item 1: multi-signature accounts are a Kernel feature on the
// unaudited weighted module, enforced test-networks-only, citing the
// message-signature finding (F-62) and the co-signer threat (T-70).
{
  const f = featureReadiness('multisig');
  check('multisig is testnet-only, enforced, and cites C1, F-62 and T-70', f.status === 'testnet-only' && f.enforced === true && ['C1', 'F-62', 'T-70'].every((i) => f.evidence.includes(i)), JSON.stringify(f.evidence));
  check('multisig reason says it never signs messages and is test-networks-only', /never signs messages/.test(f.reason) && /only on test networks/.test(f.reason), f.reason);
  check('multisig: refused on mainnet, allowed on Sepolia', !isFeatureAllowed('multisig', MAINNET) && isFeatureAllowed('multisig', SEPOLIA));
}
check('aaReadinessBlock: mainnet blocked, Sepolia clear, null chain blocked', aaReadinessBlock(MAINNET, 'kernel-v3.3') === 'kernel-smart-account' && aaReadinessBlock(SEPOLIA, 'kernel-7702') === null && aaReadinessBlock(null, 'simple') === 'simple-account');

// ---------------------------------------------------------------------------
console.log('check-readiness: aa.ts configuration gate');
// ---------------------------------------------------------------------------
function countingTransports() {
  const counter = { n: 0 };
  return { counter, transportFor: () => async () => { counter.n += 1; throw new Error('no request expected'); } };
}
{
  const store = memoryStore();
  const { counter, transportFor } = countingTransports();
  const refusals = [
    await caught(() => setAaBundlerUrl(MAINNET, 'https://bundler.example', { store, transportFor })),
    await caught(() => setAaFactory(MAINNET, '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985', 'https://node.example', { store, transportFor })),
    await caught(() => setAaKernelFactory(MAINNET, KERNEL_PREFILL.factory, 'https://node.example', { store, transportFor })),
    await caught(() => setAaPaymaster(MAINNET, 'https://pm.example', '', { store, transportFor })),
    await caught(() => setAccountEip7702(MAINNET, OWNER_0, true, store)),
  ];
  check('mainnet bundler / SimpleAccount factory / Kernel factory / paymaster / 7702 record all refused with the readiness text', refusals.every(isRefusal), refusals.map((e) => e?.message).join(' | '));
  check('…the Kernel refusal carries the Kernel reason', refusals[2]?.message === readinessRefusal('kernel-smart-account'));
  check('…the paymaster refusal carries the paymaster reason', refusals[3]?.message === readinessRefusal('paymaster'));
  check('…zero requests and nothing persisted', counter.n === 0 && store._map.size === 0);

  // Sepolia still works through the same functions.
  const sep = memoryStore();
  await setAaBundlerUrl(SEPOLIA, 'https://bundler.example', { store: sep, transportFor: () => fakeBundler() });
  await setAaKernelFactory(SEPOLIA, KERNEL_PREFILL.factory, 'https://node.example', { store: sep, transportFor: () => fakeKernelNode({ chainIdHex: '0xaa36a7' }) });
  const cfg = await getAaConfig(SEPOLIA, sep);
  check('Sepolia: bundler + Kernel factory save and the smart account is available', cfg.chain === SEPOLIA && isAaConfigured(cfg) && cfg.accountType === 'kernel-v3.3');
  const upgraded = await setAccountEip7702(SEPOLIA, OWNER_0, true, sep);
  check('Sepolia: the 7702 upgrade record saves and the upgraded owner is available', isAaConfigured(upgraded, OWNER_0));

  // The same complete configuration under the mainnet key (as if stored
  // before this build) reads as unavailable, so the send / swap screens
  // hide their toggles and WalletConnect offers no smart-account connection.
  // Base Sepolia: the same functions, keyed under eip155:84532, with a
  // fake node answering Base Sepolia's chain id; the Sepolia entry is not
  // touched, and a Base Sepolia save through a Sepolia node is refused.
  await setAaBundlerUrl(BASE_SEPOLIA, 'https://bundler-base.example', { store: sep, transportFor: () => fakeBundler({ chainIdHex: '0x14a34' }) });
  await setAaKernelFactory(BASE_SEPOLIA, KERNEL_PREFILL.factory, 'https://node.example', { store: sep, transportFor: () => fakeKernelNode({ chainIdHex: '0x14a34' }) });
  const baseCfg = await getAaConfig(BASE_SEPOLIA, sep);
  check('Base Sepolia: bundler + Kernel factory save and the smart account is available', baseCfg.chain === BASE_SEPOLIA && isAaConfigured(baseCfg) && baseCfg.accountType === 'kernel-v3.3' && baseCfg.bundlerUrl === 'https://bundler-base.example');
  const sepAfter = await getAaConfig(SEPOLIA, sep);
  check('…the Sepolia entry is unchanged by the Base Sepolia saves', sepAfter.bundlerUrl === 'https://bundler.example' && sepAfter.accountType === 'kernel-v3.3');
  const crossed = await caught(() => setAaKernelFactory(BASE_SEPOLIA, KERNEL_PREFILL.factory, 'https://node.example', { store: sep, transportFor: () => fakeKernelNode({ chainIdHex: '0xaa36a7' }) }));
  check('…a Base Sepolia Kernel save through a Sepolia node is refused (chain id check)', crossed instanceof Error && !isRefusal(crossed) && /expected 84532/.test(crossed.message), crossed?.message);
  const baseUpgraded = await setAccountEip7702(BASE_SEPOLIA, OWNER_0, true, sep);
  check('Base Sepolia: the 7702 upgrade record saves (test network)', isAaConfigured(baseUpgraded, OWNER_0));
  await setAccountEip7702(BASE_SEPOLIA, OWNER_0, false, sep);

  const raw = JSON.parse(await sep.getItem('shiba-wallet.aa-config.v1'));
  const legacy = memoryStore();
  await legacy.setItem('shiba-wallet.aa-config.v1', JSON.stringify({ [MAINNET]: raw[SEPOLIA] }));
  const legacyCfg = await getAaConfig(MAINNET, legacy);
  check('a complete mainnet configuration reads as unavailable (screens hide the smart-account options)', hasCompleteAaSettings(legacyCfg) && !isAaConfigured(legacyCfg) && !isAaConfigured(legacyCfg, OWNER_0));
  check('removing a mainnet 7702 record is never refused', (await setAccountEip7702(MAINNET, OWNER_0, false, legacy)).eip7702Owners.length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-readiness: module gates refuse on mainnet with zero network calls');
// ---------------------------------------------------------------------------
{
  const seed = mnemonicToSeed(TEST_MNEMONIC);
  const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
  seed.fill(0);
  const node = fakeKernelNode({ chainIdHex: '0x1' });
  const nodeCalls = { n: 0 };
  const countedNode = async (method, params) => {
    nodeCalls.n += 1;
    return node(method, params);
  };
  const bundler = fakeBundler();
  const mainnetBundle = createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: KERNEL_V3_3.factory,
    chainId: 1n,
    accountIndex: 0,
    accountType: 'kernel-v3.3',
    transportFor: (url) => (url.includes('bundler') ? bundler : countedNode),
  });
  const store = memoryStore();
  let submitted = false;
  const submit = async () => {
    submitted = true;
    return { userOpHash: '0x' };
  };
  const vault = { loads: 0, save: async () => { throw new Error('no vault write expected'); }, load: async () => { vault.loads += 1; return null; }, remove: async () => {} };
  const quote = { kind: 'set-code', action: 'upgrade', from: OWNER_0, chainId: 1n, nonce: 0n, authorizationNonce: 1n, delegate: KERNEL_V3_3.implementation };
  const cases = [
    ['delegation.prepareSetCodeTx (upgrade)', 'eip7702-upgrade', () => prepareSetCodeTx({ url: 'https://node.example', from: OWNER_0, action: 'upgrade', expectedChainId: 1n, transportFor: () => countedNode })],
    ['delegation.sendSetCodeTx (upgrade)', 'eip7702-upgrade', () => sendSetCodeTx('https://node.example', owner, quote, null, { transportFor: () => countedNode })],
    ['sessions.prepareSessionInstall', 'session-keys', () => prepareSessionInstall(mainnetBundle, OWNER_0, KERNEL_ACCOUNT_0, {})],
    ['sessions.installSession', 'session-keys', () => installSession({ quote: { calls: [] }, install: { installCalls: [] }, grant: {}, chain: MAINNET, account: KERNEL_ACCOUNT_0, owner: OWNER_0, accountIndex: 0, accountKind: 'kernel-v3.3', label: 'x', source: 'manual', sessionPrivateKey: null, store, vault, submit })],
    ['sessions.sendSessionCalls', 'session-keys', () => sendSessionCalls({ bundle: mainnetBundle, record: { chain: MAINNET, grant: '{}', keyHeld: true, localStatus: 'installed' }, calls: [], vault })],
    ['passkeys.preparePasskeyInstall', 'passkeys', () => preparePasskeyInstall(mainnetBundle, OWNER_0, KERNEL_ACCOUNT_0, { publicKey: { x: 1n, y: 2n }, credentialId: new Uint8Array([1]) })],
    ['passkeys.installPasskey', 'passkeys', () => installPasskey({ plan: { quote: { calls: [] }, call: null, usePrecompiled: true }, registration: { publicKey: { x: 1n, y: 2n }, credentialId: new Uint8Array([1]), backupEligible: false }, chain: MAINNET, account: KERNEL_ACCOUNT_0, owner: OWNER_0, accountIndex: 0, rpId: 'example.com', store, submit })],
    ['passkeys.preparePasskeyCalls', 'passkeys', () => preparePasskeyCalls({ ...mainnetBundle, passkey: { record: { account: KERNEL_ACCOUNT_0 }, spec: {} } }, [])],
    ['passkeys.sendPasskeyCalls', 'passkeys', () => sendPasskeyCalls({ ...mainnetBundle, passkey: { record: { account: KERNEL_ACCOUNT_0 }, spec: {} } }, { passkey: true, sender: KERNEL_ACCOUNT_0, calls: [] })],
    ['passkeys.signHashWithPasskey', 'passkeys', () => signHashWithPasskey({ record: { account: KERNEL_ACCOUNT_0, chain: MAINNET }, assert: async () => { throw new Error('no prompt expected'); }, hash: new Uint8Array(32), chainId: 1n, expectedAccount: KERNEL_ACCOUNT_0 })],
    ['recovery.prepareGuardianInstallQuote', 'guardians', () => prepareGuardianInstallQuote(mainnetBundle, OWNER_0, KERNEL_ACCOUNT_0, {}, {})],
    ['recovery.prepareRecoveryStart', 'guardians', () => prepareRecoveryStart(countedNode, { chainId: 1n, account: KERNEL_ACCOUNT_0, newOwner: OWNER_0 })],
    ['recovery.reviewRecoveryRequest', 'guardians', () => reviewRecoveryRequest(countedNode, { text: '{}', activeChainId: 1n, guardianAddress: OWNER_0 })],
    ['recovery.prepareOwnerRotationQuote', 'owner-rotation', () => prepareOwnerRotationQuote(mainnetBundle, { ownerAddress: OWNER_0, ownerIndex: 0, ownerPath: null, newOwner: { address: OWNER_0, index: 1, path: null }, walletOwners: [], removeGuardians: false, chain: MAINNET, config: {}, store })],
    ['recovery.submitOwnerRotation', 'owner-rotation', () => submitOwnerRotation({ rotation: { calls: [], quote: { calls: [] } }, chain: MAINNET, store, submit })],
  ];
  for (const [name, feature, fn] of cases) {
    const e = await caught(fn);
    check(`${name}: refused on mainnet with the '${feature}' reason`, isRefusal(e) && e.featureId === feature && e.message === readinessRefusal(feature), e?.message);
  }
  check('none of them made a node or bundler request, read the vault, stored or submitted anything', nodeCalls.n === 0 && bundler.calls.length === 0 && vault.loads === 0 && store._map.size === 0 && !submitted, `${nodeCalls.n}/${bundler.calls.length}/${vault.loads}/${store._map.size}`);
  const revoke = await caught(() => prepareSetCodeTx({ url: 'https://node.example', from: OWNER_0, action: 'revoke', expectedChainId: 1n, transportFor: () => countedNode }));
  check('a mainnet 7702 REVOCATION quote is not refused by the gate (undo always available)', !isRefusal(revoke), revoke?.message);
}

// F6 (phase 11 item 6): the plain-feature reasons follow THIS phone's phrase
// storage, and the checklist ids live in a reviewer line, not the reason.
{
  const plainIds = ['eoa-send', 'tokens', 'nft', 'swap', 'dogecoin-send'];
  for (const id of plainIds) {
    const f = featureReadiness(id);
    const prot = readinessDisplayReason(f, 'protected');
    const unprot = readinessDisplayReason(f, 'unprotected');
    check(`${id}: the table reason uses the neutral phrase clause`, f.reason.includes(PLAIN_BLOCKERS));
    check(`${id}: protected phone -> never says the phrase is unprotected or untied`,
      prot.includes(PLAIN_BLOCKERS_PROTECTED) && !/not yet tied|not protected by biometrics|opt-in rather than/.test(prot), prot);
    check(`${id}: unprotected phone -> says so and points at the protection section`,
      unprot.includes(PLAIN_BLOCKERS_UNPROTECTED) && /Settings → Accounts and backup → Recovery phrase protection/.test(unprot), unprot);
    check(`${id}: unknown -> the table text unchanged`, readinessDisplayReason(f, 'unknown') === f.reason);
    check(`${id}: display reasons keep one to three sentences`,
      [prot, unprot].every((r) => r.endsWith('.') && r.split(/(?<=\.)\s+/).filter(Boolean).length <= 3));
  }
  check('no reason anywhere carries the old "not yet tied to biometric" wording',
    FEATURE_READINESS.every((f) => !/not yet tied to biometric/.test(f.reason)));
  check('features without the phrase clause are unchanged by the substitution',
    readinessDisplayReason(featureReadiness('walletconnect'), 'protected') === featureReadiness('walletconnect').reason);
  check('no reason shows checklist ids to the user (W1, N-01, C1 …)',
    FEATURE_READINESS.every((f) => !/\b(?:C[1-3]|W\d{1,2}|[NF]-\d{2})\b/.test(readinessDisplayReason(f, 'protected'))));
  check('the reviewer line carries the ids', readinessEvidenceLine(featureReadiness('eoa-send')) === 'Checklist and findings: W1, W2, W3, W4, W13, W17, W18, W19, W20, N-01.');
}

console.log(`\ncheck-readiness: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

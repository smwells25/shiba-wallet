import { AsyncStorage, readStoreItem, removeStoreItem, writeStoreItem, STORE_KEYS } from './store-keys.ts';
import { encodeEnvelope, readEnvelope, type EnvelopeFormat } from './stored-envelope.ts';
import type { RemovableKeyValueStore } from './store-keys.ts';
// keccak256 for approval ids: @noble/hashes, an audited dependency the app
// already uses directly in delegation.ts and walletconnect.ts.
import { keccak_256 } from '@noble/hashes/sha3.js';
import type { DerivedAccount } from '@shiba-wallet/core';
import { toChecksumAddress } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_MULTISIG_VALIDATOR,
  KERNEL_RECOVERY_MODULES,
  KERNEL_V3_3,
  MULTISIG_ERC1271_REFUSAL,
  NodeClient,
  approveMultisigRequest,
  buildMultisigSigningRequest,
  encodeFunctionCall,
  encodeKernelExecute,
  guardianApprovalTypedData,
  kernelValidatorId,
  multisigExposure,
  parseMultisigApproval,
  parseMultisigSigningRequest,
  predictKernelMultisigAddress,
  recoverSignerAddress,
  toBytes,
  toHex,
  validateMultisigConfig,
  verifyKernelDeployment,
  verifyMultisigApproval,
  type Call,
  type JsonRpcTransport,
  type MultisigApproval,
  type MultisigConfig,
  type MultisigSigningRequest,
} from '@shiba-wallet/chains-evm';
// Explicit .ts extensions: this module is imported by scripts/check-multisig.mjs
// under Node's type stripping, which resolves relative specifiers literally.
import type { KeyValueStore } from './tokens.ts';
import { EVM_CHAIN_ID, validateRecipient } from './send.ts';
import { formatUnits } from './balances.ts';
import {
  MAX_MULTISIG_SLOT,
  defaultMultisigName,
  isMultisigAccountId,
  multisigAccountId,
} from './account-ids.ts';
import { sanitizeAccountName, shortAccountAddress } from './accounts.ts';
import { QR_MAX_BYTES, extractFirstJsonObject, utf8Length } from './recovery.ts';
import {
  AA_DEPOSIT_ROW_LABEL,
  AaFeeRoseError,
  AaFundingError,
  MULTISIG_CONFIG_BUNDLE_REFUSAL,
  checkAaQuoteBeforeApproval,
  createMultisigAaClient,
  describeAaError,
  isPrefundError,
  prepareAaCalls,
  sendAa,
  type AaClientBundle,
  type AaSendQuote,
  type TransportFactory,
} from './aa.ts';
import { forgetPendingRecordsOfSender, type ForgetSenderOutcome, type PendingStore } from './pending-transactions.ts';
import { assertFeatureAllowed, eip155Caip2 } from '../config/readiness.ts';
import { evmProfileByCaip2 } from '../config/evm-chain.ts';
// The sentences the Multisig screen shows go through the string table (phase
// 23 item 8, the third localisation pass); in English each is exactly the
// sentence built before (scripts/check-i18n.mjs). NOT through the table, on
// purpose: the share texts and the exported record (texts for someone else,
// built in English), the account names and shape labels ("Multisig 1
// (2-of-3)", part of those texts), the call descriptions (stored in each
// operation's summary and shared with the co-signers), the device prompt
// titles, and the engine's own sentences.
import { localize, t } from '../i18n/index.ts';

/**
 * Multi-signature accounts in the app (feature 24, phase 17 item 1), built
 * exactly per docs/MULTISIG.md section 11 on the engine groundwork of phase
 * 15 item 2 (packages/chains-evm/src/kernel-multisig.ts). Pure functions,
 * the multisig store and the screen copy, kept free of React Native so
 * scripts/check-multisig.mjs runs this exact file under Node.
 *
 * WHAT A MULTISIG IS HERE. A Kernel v3.3 account whose ROOT validator is
 * ZeroDev's deployed WeightedECDSAValidator (0xeD89…eEEE), so every
 * operation needs signer weight of at least the threshold. The signer set is
 * this wallet's ACTIVE recovery-phrase account plus 1 to 9 co-signer
 * addresses with weights. It is a TRANSACTION-ONLY multisig:
 *  - The deployed validator's ERC-1271 path checks the threshold before the
 *    signer order, so a message can be signed by fewer signers than an
 *    operation needs (docs/MULTISIG.md section 4 proves no weights fix it).
 *    The engine spec has no signErc1271; aa.ts signHashAsSmartAccount and
 *    createAaClientFromConfig refuse a multisig; nothing offers it to
 *    WalletConnect or the in-app browser.
 *  - Co-signers sign Approve(keccak(sender, callData, nonce)): the calls and
 *    the nonce, NOT the gas limits, fees, paymaster or validity window,
 *    which only the submitter's final signature covers (docs/MULTISIG.md
 *    section 5).
 *
 * DEPLOYED FRESH, NEVER CONVERTED. A multisig is always a new counterfactual
 * account. Converting an existing Kernel account with changeRootValidator
 * leaves its old single-key validator installed and usable through its own
 * nonce lane (engine multisigChangeRootValidatorCall's warning), i.e. a
 * backdoor around the co-signers. The first operation of the account carries
 * its deployment (factory + initialize with the signer set) through the
 * ordinary SmartAccountClient / sendAa path.
 *
 * CREATE2 INDEX (the "salt"; a decision, documented here and on screen). The
 * account address is a pure function of the signer set, the threshold, the
 * delay (always 0 here) and a CREATE2 index (engine
 * predictKernelMultisigAddress: salt = keccak256(initData || bytes32(index))).
 * The wallet uses index 0 unless this phone already holds a multisig with
 * the same signers and threshold on the same network, in which case it takes
 * the lowest unused index (chooseMultisigIndex). Index 0 means anyone who
 * knows the signer set and threshold can recompute the address without the
 * record; the index is in the exported record for the other cases. The
 * order in which signers are entered does not matter (the install data sorts
 * them), and the same set on another network gives the same address.
 *
 * ACCOUNT IDS. Each multisig has an id in the multi-signature range of
 * ./account-ids.ts (0xD0000000 + slot), refused by every derivation, salt,
 * vault and signing helper, so no code path can ever derive or sign with a
 * "key" for it. The store keeps a high-water mark so slots are never reused.
 *
 * STORAGE. Records are public data (addresses, weights, the index, the
 * deployment facts and the operation history with request and approval
 * ids); there is no secret anywhere in a record. Co-signer approvals of an
 * operation still being collected are kept so the user can come back later;
 * they are signatures over a public digest and become public on-chain
 * anyway when the operation is submitted.
 *
 * TEST NETWORKS ONLY. Every entry point that starts something (create,
 * import, build a request, approve as a co-signer, submit) calls
 * assertFeatureAllowed('multisig', chain) before any request (readiness row
 * 'multisig', docs/THREAT_MODEL.md F-62 / T-70 and C1).
 */

// ---------------------------------------------------------------------------
// Screen copy (pinned by scripts/check-multisig.mjs)
// ---------------------------------------------------------------------------

export const MULTISIG_TITLE = 'Multi-signature accounts';

/** The Settings section's sentence above its "Multi-signature accounts" button (for the CTO's Settings link). */
export const MULTISIG_SETTINGS_BLURB =
  'Accounts that need several signers for every operation: this wallet’s account plus co-signers on other phones. ' +
  'Transactions only: a multi-signature account never signs messages, logins or token permits. Test networks only; ' +
  'the signer module has no published audit.';

/** Settings → Accounts: the heading of the read-only list of multi-signature accounts. */
export const MULTISIG_ACCOUNTS_HEADING = 'Multi-signature accounts';

/** Settings → Accounts: the sentence under that heading. */
export const MULTISIG_ACCOUNTS_LIST_HINT =
  'Listed here for reference only. They are managed on the Multisig screen (Settings → Multi-signature ' +
  'accounts) and cannot be hidden here.';

/**
 * One line of the Settings → Accounts list of multi-signature accounts:
 * shape label, short address and network, for example
 * "Multisig 2 (2-of-3) · 0x944c…0d38 · Ethereum Sepolia". The network label
 * comes from the profile table (a network no longer known shows its CAIP-2
 * id); a record whose address is not known yet says so.
 */
export function multisigAccountListLine(account: {
  name: string;
  evmAddress: string | null;
  multisigInfo: { chain: string; label: string } | null;
}): string {
  const label = account.multisigInfo?.label ?? account.name;
  const address = account.evmAddress ? shortAccountAddress(account.evmAddress) : 'address not known yet';
  return `${label} · ${address} · ${multisigNetworkName(account.multisigInfo)}`;
}

/**
 * The network a multisig record belongs to, from the profile table; a
 * network no longer known shows its CAIP-2 id.
 */
export function multisigNetworkName(info: { chain: string } | null): string {
  const chain = info?.chain ?? null;
  return chain ? (evmProfileByCaip2(chain)?.label ?? chain) : 'network unknown';
}

/**
 * The account switcher's network line under a multisig row (pass p20b
 * finding 9): the same signer set gives the same CREATE2 address on every
 * network, so two multisigs on two networks showed the same address and
 * looked like duplicates. "On Ethereum Sepolia".
 */
export function multisigSwitcherNetworkLine(info: { chain: string } | null): string {
  // Through the string table (slice p29-K); in English exactly the line this function built before.
  return t('multisig.switcher.onNetwork', { network: multisigNetworkName(info) });
}

/** The switcher row's accessibility label for a multisig, naming its network. */
export function multisigSwitcherA11yLabel(account: {
  name: string;
  evmAddress: string | null;
  multisigInfo: { chain: string } | null;
}): string {
  // Pass p20c finding 5: the row's visible line ("operations need
  // co-signers; Ethereum networks only") is spoken too, and the address in
  // the short form the row shows (TalkBack read all 42 characters).
  // Through the string table (slice p29-Q; the device pass p29-emu3 heard it in English with Spanish active). In
  // English exactly the label built here before: the entry's English holds the visible line MULTISIG_SWITCHER_LINE
  // without its "Multisig — " lead, which check-i18n and check-multisig prove. The account switcher is the only
  // caller and the label is only spoken. The account's name (multisigDisplayName, a shared text) and the network
  // name go in as they are.
  return t('multisig.switcher.spokenRowLabel', {
    name: account.name,
    network: multisigNetworkName(account.multisigInfo),
    address: account.evmAddress ? shortAccountAddress(account.evmAddress) : t('accounts.unknownAddress'),
  });
}

/** Why a multisig is deployed fresh (shown on the create form and the overview). */
export const MULTISIG_FRESH_DEPLOY_NOTE =
  'A multi-signature account is always a new account, deployed fresh with its signer set. This wallet never ' +
  'converts an existing account: Kernel keeps the old single-key validator installed when the root signer ' +
  'changes, so a converted account would still obey one key, a backdoor around the co-signers.';

/** What co-signers approve, and what they do not. */
export const MULTISIG_FEES_LINE =
  'Co-signers approve the calls and the nonce, not the network fee or paymaster, which the submitter sets.';

/** The audit status, shown on every multisig screen. */
export const MULTISIG_UNAUDITED_NOTE =
  'The weighted signer module and the Kernel v3.3 account it runs on have no published audit for their deployed ' +
  'versions, so this wallet offers multi-signature accounts on test networks only.';

/** Re-exported: the engine's plain reason a multisig never signs messages. */
export { MULTISIG_ERC1271_REFUSAL, MULTISIG_CONFIG_BUNDLE_REFUSAL };

/** How the account's first operation deploys it. */
export const MULTISIG_DEPLOY_NOTE =
  'Not deployed yet. The first operation deploys the account; it needs the co-signers’ approvals like every ' +
  'operation, and the account pays the network fee from its own balance, so fund the address first.';

/**
 * Appended to a FUNDING refusal only (an AaFundingError, or a bundler AA21
 * "didn't pay prefund"), never to a fee-rose or any other refusal, where
 * funding is not the remedy (finding 3 of the 2026-10-10 emulator pass).
 */
export const MULTISIG_FUND_AND_RETRY =
  'The co-signer approvals stay valid while you fund the multisig, as long as no other operation uses this ' +
  'nonce: fund it, then review and submit again without collecting them again.';

/** Refusal when the active account is not a recovery-phrase account. */
export const MULTISIG_PHRASE_SIGNER_ONLY =
  'A multi-signature account is created with this wallet’s active recovery-phrase account as one of its signers. ' +
  'Switch to an account from your recovery phrase first (imported keys and watch-only addresses cannot be the ' +
  'wallet’s signer).';

/** App policy: at least two signers for every operation. */
export const MULTISIG_SINGLE_SIGNER_REFUSAL =
  'With these weights and this threshold one signer alone could send operations, which is not a multi-signature ' +
  'account. Raise the threshold or lower the heaviest weight so every operation needs at least two signers.';

/** Refusal when the wallet's own signer's approval is pasted on the submitting side. */
export const MULTISIG_SUBMITTER_APPROVAL_REFUSAL =
  'This approval is from this wallet’s own signer, which submits the operation and signs it last. The signer ' +
  'module counts each signer once, so it cannot also be a co-signer approval.';

/** The fewest signers of `signers` whose weights reach `threshold` (heaviest first), or null when all of them together do not. */
function fewestSignersFor(signers: readonly { weight: number }[], threshold: number): number | null {
  const weights = signers.map((s) => s.weight).sort((a, b) => b - a);
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i]!;
    if (sum >= threshold) return i + 1;
  }
  return null;
}

/**
 * The exposure line: operations versus messages (multisigExposure). It
 * counts SIGNERS, never "co-signers", for the operation minimum (the old
 * "Any 2 co-signers together" counted this wallet's own signer as a
 * co-signer; finding 9 of the 2026-10-10 emulator pass). When `localSigner`
 * (this phone's signer in the set) is given, it also says whether the OTHER
 * signers can send an operation without this phone: they can when their
 * combined weight reaches the threshold; otherwise this phone's signer is
 * always needed.
 */
export function multisigExposureLine(config: MultisigConfig, localSigner: string | null = null): string {
  const e = multisigExposure(config);
  const n = config.signers.length;
  const equal = config.signers.every((s) => s.weight === config.signers[0]!.weight);
  const ops = e.operationMinimumSigners;
  const msgs = e.messageMinimumSigners;
  const local = localSigner ? config.signers.find((s) => sameAddress(s.address, localSigner)) : undefined;
  // Assembled from table entries in the same order as before, so the English
  // is byte for byte the earlier sentence (scripts/check-i18n.mjs).
  let lead: string;
  if (equal && ops === n) {
    lead = n === 2 ? t('multisig.exposure.allBoth') : t('multisig.exposure.all', { n });
    if (local) lead += t('multisig.exposure.alwaysLocal');
  } else {
    lead = equal
      ? t('multisig.exposure.anyOf', { ops, n })
      : t('multisig.exposure.weighted', { threshold: config.threshold, ops });
    if (local) {
      const others = config.signers.filter((s) => s !== local);
      const otherWeight = others.reduce((sum, s) => sum + s.weight, 0);
      const fewest = fewestSignersFor(others, config.threshold);
      if (fewest !== null) {
        const who =
          fewest === others.length
            ? others.length === 1
              ? t('multisig.exposure.whoAllOne', { count: others.length })
              : t('multisig.exposure.whoAll', { count: others.length })
            : t('multisig.exposure.whoAny', { fewest, count: others.length });
        lead += equal
          ? t('multisig.exposure.including', { who })
          : fewest === others.length
            ? t('multisig.exposure.includingAll', { count: others.length })
            : t('multisig.exposure.includingSome', { fewest, count: others.length });
      } else {
        lead += t('multisig.exposure.localAlways', { weight: otherWeight, threshold: config.threshold });
      }
    }
  }
  return t('multisig.exposure.messages', { lead, msgs });
}

/** The features a multisig is refused, each with its plain reason. */
export type MultisigRefusedFeature =
  | 'guardians'
  | 'inheritance'
  | 'passkeys'
  | 'session-keys'
  | 'eip7702'
  | 'owner-rotation'
  | 'walletconnect'
  | 'browser'
  | 'message-signing';

/**
 * Which features are refused for a multisig, and why. Two kinds:
 *  - COLLISION (guardians, inheritance): impossible on a weighted root. The
 *    guardian recovery is built on the SAME WeightedECDSAValidator, and
 *    Kernel keys a validation by the module's address (validation id
 *    0x01 || validator), so the root signer set and a guardian set would be
 *    one validation id and one storage slot (docs/MULTISIG.md section 6).
 *  - NOT OFFERED (passkeys, session keys): docs/MULTISIG.md section 6 reasons
 *    they would install alongside (different validation ids) but this was
 *    never exercised, and each would let ONE key or passkey act for the
 *    account without the co-signers.
 *  - NOT APPLICABLE (EIP-7702, owner change): a multisig has no owner key.
 *  - REFUSED BY DESIGN (WalletConnect, the browser, message signing):
 *    MULTISIG_ERC1271_REFUSAL.
 */
export function multisigFeatureRefusal(feature: MultisigRefusedFeature): string {
  switch (feature) {
    case 'guardians':
      return t('multisig.refused.guardians');
    case 'inheritance':
      return t('multisig.refused.inheritance');
    case 'passkeys':
      return t('multisig.refused.passkeys');
    case 'session-keys':
      return t('multisig.refused.sessionKeys');
    case 'eip7702':
      return t('multisig.refused.eip7702');
    case 'owner-rotation':
      return t('multisig.refused.ownerRotation');
    // The engine's refusal sentence (MULTISIG_ERC1271_REFUSAL) through its own table entry (slice p29-N): in
    // English exactly the engine's text, so these lines are unchanged there. The engine's constant itself, which
    // signHashAsSmartAccount throws, is not changed.
    case 'walletconnect':
      return t('multisig.refused.walletconnect', { refusal: t('multisig.refusal.messageSigningOff') });
    case 'browser':
      return t('multisig.refused.browser', { refusal: t('multisig.refusal.messageSigningOff') });
    case 'message-signing':
      return t('multisig.refusal.messageSigningOff');
  }
}

// ---------------------------------------------------------------------------
// Signer set: the create form's rules
// ---------------------------------------------------------------------------

/** Co-signers besides this wallet's own signer (the engine allows 32 signers; the form keeps it small). */
export const MAX_MULTISIG_COSIGNERS = 9;
/** Largest weight the form accepts (a judgement for a readable form; the module allows up to 2^24 - 1). */
export const MAX_MULTISIG_FORM_WEIGHT = 100;

export interface MultisigCosignerDraft {
  address: string;
  weight: string;
}

export interface MultisigDraft {
  /** This wallet's signer: the active recovery-phrase account's EVM address. */
  localSigner: string;
  localWeight: string;
  cosigners: MultisigCosignerDraft[];
  threshold: string;
}

/** An account of this wallet, public data only (for the "this phone holds two keys" warning). */
export interface OwnAccount {
  name: string;
  address: string;
  /** Only recovery-phrase accounts can be a multisig's local signer. */
  kind: 'phrase' | 'imported';
}

export type MultisigConfigCheck =
  | { ok: true; config: MultisigConfig; warnings: string[] }
  | { ok: false; error: string };

function parseWeight(raw: string, where: string): number | string {
  const text = raw.trim();
  if (!/^[0-9]{1,4}$/.test(text)) return t('multisig.config.weight', { where, max: MAX_MULTISIG_FORM_WEIGHT });
  const n = Number(text);
  if (n < 1 || n > MAX_MULTISIG_FORM_WEIGHT) {
    return t('multisig.config.weight', { where, max: MAX_MULTISIG_FORM_WEIGHT });
  }
  return n;
}

/**
 * Builds and checks the signer set from the create form. Every address goes
 * through the send flow's validateRecipient (EIP-55: a wrong checksum is
 * refused); the engine's validateMultisigConfig then applies the module's
 * rules; the app adds its own policy that every operation needs at least
 * two signers (MULTISIG_SINGLE_SIGNER_REFUSAL). A co-signer that is another
 * account of this wallet is allowed but warned about.
 */
export function buildMultisigConfig(draft: MultisigDraft, ownAccounts: readonly OwnAccount[] = []): MultisigConfigCheck {
  const local = validateRecipient(EVM_CHAIN_ID, draft.localSigner);
  if (!local.ok) return { ok: false, error: t('multisig.config.localSigner', { error: local.error }) };
  if (draft.cosigners.length < 1) return { ok: false, error: t('multisig.config.addCosigner') };
  if (draft.cosigners.length > MAX_MULTISIG_COSIGNERS) {
    return { ok: false, error: t('multisig.config.atMost', { max: MAX_MULTISIG_COSIGNERS }) };
  }
  const localWeight = parseWeight(draft.localWeight, t('multisig.signer.local'));
  if (typeof localWeight === 'string') return { ok: false, error: localWeight };
  const signers = [{ address: local.normalized, weight: localWeight }];
  const warnings: string[] = [];
  const seen = new Set([local.normalized.toLowerCase()]);
  for (let i = 0; i < draft.cosigners.length; i++) {
    const where = t('multisig.cosigner.heading', { n: i + 1 });
    const c = draft.cosigners[i]!;
    if (c.address.trim() === '') return { ok: false, error: t('multisig.config.enterAddress', { where }) };
    const v = validateRecipient(EVM_CHAIN_ID, c.address);
    if (!v.ok) return { ok: false, error: t('multisig.config.addressError', { where, error: v.error }) };
    const lower = v.normalized.toLowerCase();
    if (lower === local.normalized.toLowerCase()) {
      return { ok: false, error: t('multisig.config.isLocal', { where }) };
    }
    if (seen.has(lower)) return { ok: false, error: t('multisig.config.repeats', { where }) };
    seen.add(lower);
    const w = parseWeight(c.weight, where);
    if (typeof w === 'string') return { ok: false, error: w };
    signers.push({ address: v.normalized, weight: w });
    const own = ownAccounts.find((a) => a.address.toLowerCase() === lower);
    if (own) {
      warnings.push(t('multisig.config.ownAccount', { where, name: own.name }));
    }
  }
  const thresholdText = draft.threshold.trim();
  if (!/^[0-9]{1,5}$/.test(thresholdText) || Number(thresholdText) < 1) return { ok: false, error: t('multisig.config.threshold') };
  const config: MultisigConfig = { signers, threshold: Number(thresholdText), delaySeconds: 0 };
  try {
    validateMultisigConfig(config);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (multisigExposure(config).operationMinimumSigners < 2) return { ok: false, error: t('multisig.config.singleSigner') };
  return { ok: true, config, warnings };
}

/** "2-of-3" for equal weights, "weight 3 of 4, 3 signers" otherwise. */
export function multisigShapeLabel(config: Pick<MultisigConfig, 'signers' | 'threshold'>): string {
  const w0 = config.signers[0]?.weight;
  if (w0 !== undefined && config.signers.every((s) => s.weight === w0)) {
    // Equal weights: the threshold in signers is ceil(threshold / weight).
    return `${Math.ceil(config.threshold / w0)}-of-${config.signers.length}`;
  }
  const total = config.signers.reduce((s, x) => s + x.weight, 0);
  return `weight ${config.threshold} of ${total}, ${config.signers.length} signers`;
}

/** "Multisig 1 (2-of-3)": how every screen names a multisig. */
export function multisigDisplayName(record: Pick<MultisigRecord, 'name' | 'signers' | 'threshold'>): string {
  return `${record.name} (${multisigShapeLabel(record)})`;
}

// ---------------------------------------------------------------------------
// Deployment facts and the counterfactual address
// ---------------------------------------------------------------------------

/** The deployment addresses every multisig of this wallet uses (the engine's pinned values). */
export interface MultisigDeployment {
  factory: string;
  implementation: string;
  metaFactory: string | null;
  weightedValidator: string;
}

export const MULTISIG_DEPLOYMENT: MultisigDeployment = {
  factory: KERNEL_V3_3.factory,
  implementation: KERNEL_V3_3.implementation,
  metaFactory: KERNEL_V3_3.metaFactory,
  weightedValidator: KERNEL_MULTISIG_VALIDATOR,
};

function sameAddress(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && a.toLowerCase() === b.toLowerCase();
}

function isPinnedDeployment(d: MultisigDeployment): boolean {
  return (
    sameAddress(d.factory, MULTISIG_DEPLOYMENT.factory) &&
    sameAddress(d.implementation, MULTISIG_DEPLOYMENT.implementation) &&
    (d.metaFactory === null ? MULTISIG_DEPLOYMENT.metaFactory === null : sameAddress(d.metaFactory, MULTISIG_DEPLOYMENT.metaFactory)) &&
    sameAddress(d.weightedValidator, MULTISIG_DEPLOYMENT.weightedValidator)
  );
}

/** The counterfactual address of a signer set at an index (engine predictKernelMultisigAddress). */
export function multisigAddressFor(config: MultisigConfig, index: bigint, deployment: MultisigDeployment = MULTISIG_DEPLOYMENT): string {
  return predictKernelMultisigAddress(config, {
    index,
    factory: deployment.factory,
    implementation: deployment.implementation,
    metaFactory: deployment.metaFactory,
    weightedValidator: deployment.weightedValidator,
  });
}

/** Most indices chooseMultisigIndex tries before giving up (a phone never holds that many copies of one set). */
const MAX_INDEX_TRIES = 64;

/**
 * The CREATE2 index for a new multisig (see the file comment): 0, unless a
 * record on this phone already has the resulting address on the same
 * network, then the lowest index whose address is not taken here.
 */
export function chooseMultisigIndex(config: MultisigConfig, chain: string, records: readonly MultisigRecord[]): bigint {
  const taken = new Set(records.filter((r) => r.chain === chain).map((r) => r.address.toLowerCase()));
  for (let i = 0n; i < BigInt(MAX_INDEX_TRIES); i++) {
    if (!taken.has(multisigAddressFor(config, i).toLowerCase())) return i;
  }
  throw new Error('This phone already holds too many multisig accounts with this exact signer set on this network.');
}

// ---------------------------------------------------------------------------
// Records (AsyncStorage, secret-free)
// ---------------------------------------------------------------------------

const MULTISIG_STORE_KEY = STORE_KEYS.multisig.name;
/** Upper bound on multisig accounts listed at once. */
export const MAX_MULTISIG_ACCOUNTS = 20;
/** Operations kept per account (oldest finished ones are dropped first). */
export const MAX_MULTISIG_HISTORY = 50;

export type MultisigOperationStatus = 'collecting' | 'submitted' | 'succeeded' | 'failed' | 'abandoned';

export interface MultisigCallJson {
  to: string;
  /** Wei, decimal string. */
  value: string;
  /** Lowercase 0x hex. */
  data: string;
}

/** One operation of a multisig: its signing request, approvals and outcome. */
export interface MultisigOperationRecord {
  /** The request id: callDataAndNonceHash (what every approval is bound to). */
  requestId: string;
  nonce: string;
  createdAt: number;
  /** Plain description made by this wallet from the calls (never from a payload). */
  summary: string;
  request: MultisigSigningRequest;
  calls: MultisigCallJson[];
  /** Co-signer approvals collected so far (signatures over the public digest; no secrets). */
  approvals: MultisigApproval[];
  /** keccak256 of each approval signature, kept after the signatures are dropped. */
  approvalIds: { signer: string; approvalId: string }[];
  status: MultisigOperationStatus;
  /** True when this operation carried the account's deployment. */
  deploys: boolean;
  userOpHash?: string;
  txHash?: string;
}

export interface MultisigRecord {
  /** Account id in the multi-signature range (local to this phone; not exported). */
  id: number;
  name: string;
  /** CAIP-2 network of the record. */
  chain: string;
  /** EIP-55 multisig account address. */
  address: string;
  signers: { address: string; weight: number }[];
  threshold: number;
  delaySeconds: 0;
  /** CREATE2 index, decimal string. */
  index: string;
  deployment: MultisigDeployment;
  /** This wallet's signer (a recovery-phrase account's EVM address; one of `signers`). */
  localSigner: string;
  origin: 'created' | 'imported';
  createdAt: number;
  /** What the wallet last saw on-chain. */
  deployed: { deployed: boolean; userOpHash?: string; txHash?: string };
  operations: MultisigOperationRecord[];
}

/**
 * What this phone did as a CO-SIGNER of someone else's request (phase 20
 * item 3): it approved the request with one of its accounts. Secret-free —
 * the approval signature itself is not kept (it went to the submitter) —
 * and it makes no on-chain claim: whether the operation was ever submitted
 * or included is the submitter's, and this phone does not know it.
 */
export interface MultisigCosignedEntry {
  kind: 'approved-as-cosigner';
  /** CAIP-2 network of the request. */
  chain: string;
  /** EIP-55 address of the multisig account. */
  account: string;
  /** The request id (callDataAndNonceHash), lowercase 0x + 64 hex. */
  requestId: string;
  /** The EntryPoint nonce the request is bound to, decimal. */
  nonce: string;
  /** Plain description made by this wallet from the request's calls. */
  summary: string;
  /** EIP-55 address of this wallet's account that approved. */
  signer: string;
  /** Unix milliseconds. */
  approvedAt: number;
}

/** Co-signer approvals kept on this phone (newest first; the oldest are dropped). */
export const MAX_MULTISIG_COSIGNED_HISTORY = 50;

interface StoreState {
  records: MultisigRecord[];
  nextSlot: number;
  /** Requests this phone approved as a co-signer (any account, in this wallet or not). */
  cosigned: MultisigCosignedEntry[];
}

export function multisigConfigOf(record: Pick<MultisigRecord, 'signers' | 'threshold'>): MultisigConfig {
  return { signers: record.signers.map((s) => ({ ...s })), threshold: record.threshold, delaySeconds: 0 };
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x[0-9a-f]*$/;
const HASH = /^0x[0-9a-f]{64}$/;

function checksum(address: string): string {
  return toChecksumAddress(toBytes(address.toLowerCase()));
}

function reviveCall(v: unknown): MultisigCallJson | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (typeof c.to !== 'string' || !ADDRESS.test(c.to)) return null;
  if (typeof c.value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(c.value)) return null;
  if (typeof c.data !== 'string' || !HEX.test(c.data) || c.data.length % 2 !== 0) return null;
  return { to: checksum(c.to), value: c.value, data: c.data };
}

function callsOf(json: readonly MultisigCallJson[]): Call[] {
  return json.map((c) => ({ to: c.to, value: BigInt(c.value), data: toBytes(c.data) }));
}

function callsJson(calls: readonly Call[]): MultisigCallJson[] {
  return calls.map((c) => ({ to: checksum(c.to), value: c.value.toString(), data: toHex(c.data).toLowerCase() }));
}

function reviveOperation(v: unknown, record: Pick<MultisigRecord, 'address' | 'chain'>): MultisigOperationRecord | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  try {
    const request = parseMultisigSigningRequest(o.request);
    if (!sameAddress(request.account, record.address) || eip155Caip2(BigInt(request.chainId)) !== record.chain) return null;
    if (!Array.isArray(o.calls)) return null;
    const calls = o.calls.map(reviveCall);
    if (calls.some((c) => c === null)) return null;
    if (toHex(encodeKernelExecute(callsOf(calls as MultisigCallJson[]))).toLowerCase() !== request.callData) return null;
    const approvals = Array.isArray(o.approvals) ? o.approvals.map((a) => parseMultisigApproval(a)) : [];
    const approvalIds = Array.isArray(o.approvalIds)
      ? o.approvalIds.filter(
          (a): a is { signer: string; approvalId: string } =>
            typeof a === 'object' && a !== null && typeof (a as { signer?: unknown }).signer === 'string' &&
            ADDRESS.test((a as { signer: string }).signer) && typeof (a as { approvalId?: unknown }).approvalId === 'string' &&
            HASH.test((a as { approvalId: string }).approvalId),
        )
      : [];
    const statuses: MultisigOperationStatus[] = ['collecting', 'submitted', 'succeeded', 'failed', 'abandoned'];
    if (!statuses.includes(o.status as MultisigOperationStatus)) return null;
    return {
      requestId: request.callDataAndNonceHash,
      nonce: request.nonce,
      createdAt: typeof o.createdAt === 'number' && Number.isFinite(o.createdAt) ? o.createdAt : 0,
      summary: typeof o.summary === 'string' ? o.summary.slice(0, 500) : '',
      request,
      calls: calls as MultisigCallJson[],
      approvals,
      approvalIds,
      status: o.status as MultisigOperationStatus,
      deploys: o.deploys === true,
      ...(typeof o.userOpHash === 'string' && HASH.test(o.userOpHash) ? { userOpHash: o.userOpHash } : {}),
      ...(typeof o.txHash === 'string' && HASH.test(o.txHash) ? { txHash: o.txHash } : {}),
    };
  } catch {
    return null;
  }
}

const COSIGNED_KEYS = ['kind', 'chain', 'account', 'requestId', 'nonce', 'summary', 'signer', 'approvedAt'];

/**
 * One stored co-signer entry, strictly: exactly these keys, each in its
 * format; anything else is null (and dropped, like a damaged record).
 */
export function reviveCosignedEntry(v: unknown): MultisigCosignedEntry | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const e = v as Record<string, unknown>;
  if (Object.keys(e).length !== COSIGNED_KEYS.length || !COSIGNED_KEYS.every((k) => k in e)) return null;
  if (e.kind !== 'approved-as-cosigner') return null;
  if (typeof e.chain !== 'string' || !/^eip155:[1-9][0-9]*$/.test(e.chain)) return null;
  if (typeof e.account !== 'string' || !ADDRESS.test(e.account)) return null;
  if (typeof e.requestId !== 'string' || !HASH.test(e.requestId)) return null;
  if (typeof e.nonce !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(e.nonce)) return null;
  if (typeof e.summary !== 'string' || e.summary.length > 500) return null;
  if (typeof e.signer !== 'string' || !ADDRESS.test(e.signer)) return null;
  if (typeof e.approvedAt !== 'number' || !Number.isSafeInteger(e.approvedAt) || e.approvedAt <= 0) return null;
  return {
    kind: 'approved-as-cosigner',
    chain: e.chain,
    account: checksum(e.account),
    requestId: e.requestId,
    nonce: e.nonce,
    summary: e.summary,
    signer: checksum(e.signer),
    approvedAt: e.approvedAt,
  };
}

/**
 * Rebuilds a record from stored data, or null. The address is RECOMPUTED
 * from the signer set, threshold, index and deployment facts and must equal
 * the stored one, so a tampered record can never make the wallet show or
 * use an address the signer set does not produce.
 */
function reviveRecord(v: unknown): MultisigRecord | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  try {
    if (typeof r.id !== 'number' || !isMultisigAccountId(r.id)) return null;
    if (typeof r.chain !== 'string' || !/^eip155:[1-9][0-9]*$/.test(r.chain)) return null;
    if (typeof r.address !== 'string' || !ADDRESS.test(r.address)) return null;
    if (!Array.isArray(r.signers)) return null;
    const signers = r.signers.map((s) => {
      const x = s as { address?: unknown; weight?: unknown };
      if (typeof x.address !== 'string' || !ADDRESS.test(x.address) || typeof x.weight !== 'number') throw new Error('bad signer');
      return { address: checksum(x.address), weight: x.weight };
    });
    if (typeof r.threshold !== 'number') return null;
    const config: MultisigConfig = { signers, threshold: r.threshold, delaySeconds: 0 };
    validateMultisigConfig(config);
    if (r.delaySeconds !== 0) return null;
    if (typeof r.index !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(r.index)) return null;
    const d = r.deployment as Record<string, unknown> | undefined;
    if (!d || typeof d.factory !== 'string' || typeof d.implementation !== 'string' || typeof d.weightedValidator !== 'string') return null;
    if (d.metaFactory !== null && typeof d.metaFactory !== 'string') return null;
    const deployment: MultisigDeployment = {
      factory: d.factory,
      implementation: d.implementation,
      metaFactory: d.metaFactory as string | null,
      weightedValidator: d.weightedValidator,
    };
    if (!isPinnedDeployment(deployment)) return null;
    const address = multisigAddressFor(config, BigInt(r.index), deployment);
    if (address.toLowerCase() !== r.address.toLowerCase()) return null;
    if (typeof r.localSigner !== 'string' || !signers.some((s) => sameAddress(s.address, r.localSigner as string))) return null;
    const name = typeof r.name === 'string' ? sanitizeAccountName(r.name) : null;
    const dep = (r.deployed ?? {}) as Record<string, unknown>;
    const record: MultisigRecord = {
      id: r.id,
      name: name && name.ok ? name.name : defaultMultisigName(r.id - multisigAccountId(0)),
      chain: r.chain,
      address,
      signers,
      threshold: r.threshold,
      delaySeconds: 0,
      index: r.index,
      deployment,
      localSigner: checksum(r.localSigner),
      origin: r.origin === 'imported' ? 'imported' : 'created',
      createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : 0,
      deployed: {
        deployed: dep.deployed === true,
        ...(typeof dep.userOpHash === 'string' && HASH.test(dep.userOpHash) ? { userOpHash: dep.userOpHash } : {}),
        ...(typeof dep.txHash === 'string' && HASH.test(dep.txHash) ? { txHash: dep.txHash } : {}),
      },
      operations: [],
    };
    const ops = Array.isArray(r.operations) ? r.operations : [];
    record.operations = ops.map((o) => reviveOperation(o, record)).filter((o): o is MultisigOperationRecord => o !== null);
    return record;
  } catch {
    return null;
  }
}

/** Thrown by every write when the stored list exists but cannot be read (nothing is overwritten). */
export const MULTISIG_STORE_DAMAGED =
  'The list of multi-signature accounts on this phone could not be read, so nothing was changed. The accounts ' +
  'themselves are on-chain; import their records again if the list stays unreadable.';

/**
 * The stored list: { version: 1, nextSlot, records: [record, …], cosigned:
 * [entry, …] }. A record that cannot be read is dropped; a list whose shape
 * is wrong, or whose reading throws anywhere, cannot be read at all.
 */
const MULTISIG_FORMAT: EnvelopeFormat<StoreState> = { versionField: 'version', version: 1, clean: cleanStore };

function cleanStore(envelope: Record<string, unknown>): StoreState | null {
  try {
    const parsed = envelope as { records?: unknown; nextSlot?: unknown; cosigned?: unknown };
    if (!Array.isArray(parsed.records)) return null;
    // Absent in stores written before phase 20; when present it must be a list.
    if (parsed.cosigned !== undefined && !Array.isArray(parsed.cosigned)) return null;
    const cosigned = ((parsed.cosigned as unknown[] | undefined) ?? [])
      .map(reviveCosignedEntry)
      .filter((e): e is MultisigCosignedEntry => e !== null)
      .slice(0, MAX_MULTISIG_COSIGNED_HISTORY);
    const records: MultisigRecord[] = [];
    const ids = new Set<number>();
    for (const v of parsed.records) {
      const rec = reviveRecord(v);
      if (!rec || ids.has(rec.id)) continue;
      ids.add(rec.id);
      records.push(rec);
    }
    const maxSlot = records.reduce((m, r) => Math.max(m, r.id - multisigAccountId(0) + 1), 0);
    const storedNext =
      typeof parsed.nextSlot === 'number' && Number.isSafeInteger(parsed.nextSlot) && parsed.nextSlot >= 0
        ? Math.min(parsed.nextSlot, MAX_MULTISIG_SLOT + 1)
        : 0;
    return { records, nextSlot: Math.max(storedNext, maxSlot), cosigned };
  } catch {
    return null;
  }
}

async function readStore(store: KeyValueStore): Promise<{ state: StoreState; damaged: boolean }> {
  // A failed read, text that is not JSON, another version and a list of the
  // wrong shape are all damaged: nothing is written over such a list.
  const read = await readEnvelope(() => readStoreItem(store, MULTISIG_STORE_KEY), MULTISIG_FORMAT);
  if (read.state === 'read') return { state: read.body, damaged: false };
  return { state: { records: [], nextSlot: 0, cosigned: [] }, damaged: read.state === 'unreadable' };
}

async function writeStore(state: StoreState, store: KeyValueStore): Promise<void> {
  await writeStoreItem(
    store,
    MULTISIG_STORE_KEY,
    encodeEnvelope(MULTISIG_FORMAT, { nextSlot: state.nextSlot, records: state.records, cosigned: state.cosigned }),
  );
  notifyMultisigStoreChanged();
}

// The account switcher lists every stored multisig as an account
// (WalletContext reconciles the account list with this store at launch and
// whenever the store is written: a create, an import, a rename, a removal or
// an operation's progress). Listeners get no data; they re-read the list.
// The wallet wipe (resetMultisigRecords) does not notify: the wipe resets the
// account list itself.
const storeListeners = new Set<() => void>();

/** Calls `listener` after every write of the multisig store; returns the unsubscribe function. */
export function addMultisigStoreListener(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function notifyMultisigStoreChanged(): void {
  for (const listener of [...storeListeners]) {
    try {
      listener();
    } catch {
      // A listener's failure never fails the write that already happened.
    }
  }
}

async function mutate<T>(store: KeyValueStore, fn: (state: StoreState) => T): Promise<T> {
  const { state, damaged } = await readStore(store);
  if (damaged) throw new Error(MULTISIG_STORE_DAMAGED);
  const out = fn(state);
  await writeStore(state, store);
  return out;
}

/** Every multisig record (optionally of one network). Never throws: an unreadable list reads as empty. */
export async function listMultisigRecords(chain?: string, store: KeyValueStore = AsyncStorage): Promise<MultisigRecord[]> {
  const { state } = await readStore(store);
  return chain ? state.records.filter((r) => r.chain === chain) : state.records;
}

/** One record by account id, or null. */
export async function getMultisigRecord(id: number, store: KeyValueStore = AsyncStorage): Promise<MultisigRecord | null> {
  const { state } = await readStore(store);
  return state.records.find((r) => r.id === id) ?? null;
}

/**
 * The requests this phone approved as a co-signer (newest first), optionally
 * of one network and one account. Never throws: an unreadable store reads as
 * empty.
 */
export async function listMultisigCosignerApprovals(
  filter: { chain?: string; account?: string } = {},
  store: KeyValueStore = AsyncStorage,
): Promise<MultisigCosignedEntry[]> {
  const { state } = await readStore(store);
  return state.cosigned.filter(
    (e) => (!filter.chain || e.chain === filter.chain) && (!filter.account || sameAddress(e.account, filter.account)),
  );
}

/**
 * Stores that this phone approved `review`'s request (after the signature
 * was made). A second approval of the same request by the same account
 * replaces the first entry (newest time); the list keeps the newest
 * MAX_MULTISIG_COSIGNED_HISTORY. Throws MULTISIG_STORE_DAMAGED when the
 * stored list cannot be read (cosignWithGate treats that as best effort).
 */
export async function recordMultisigCosignerApproval(
  review: Pick<MultisigCosignReview, 'chain' | 'request' | 'described' | 'signer'>,
  approvedAt: number,
  store: KeyValueStore = AsyncStorage,
): Promise<MultisigCosignedEntry> {
  const entry = reviveCosignedEntry({
    kind: 'approved-as-cosigner',
    chain: review.chain,
    account: review.request.account,
    requestId: review.request.callDataAndNonceHash.toLowerCase(),
    nonce: review.request.nonce,
    summary: review.described.join(' ').slice(0, 500),
    signer: review.signer.address,
    approvedAt,
  });
  if (!entry) throw new Error('The co-signer approval could not be recorded (malformed fields).');
  await mutate(store, (state) => {
    state.cosigned = [
      entry,
      ...state.cosigned.filter(
        (e) =>
          !(e.chain === entry.chain && sameAddress(e.account, entry.account) && e.requestId === entry.requestId && sameAddress(e.signer, entry.signer)),
      ),
    ].slice(0, MAX_MULTISIG_COSIGNED_HISTORY);
  });
  return entry;
}

/** The History line for a co-signer approval: "Approved as co-signer: <summary> (request 0x12345678…)". */
export function multisigCosignedHistoryLine(entry: Pick<MultisigCosignedEntry, 'summary' | 'requestId'>): string {
  return t('multisig.history.cosigned', { summary: entry.summary, request: entry.requestId.slice(0, 10) });
}

/** The detail under it: the nonce, the approving account and the time; no claim about inclusion. */
export function multisigCosignedHistoryDetail(entry: Pick<MultisigCosignedEntry, 'nonce' | 'signer' | 'approvedAt'>): string {
  return t('multisig.history.cosignedDetail', {
    nonce: entry.nonce,
    signer: entry.signer,
    time: new Date(entry.approvedAt).toISOString().slice(0, 16).replace('T', ' '),
  });
}

/** One stored multisig as the account list and the account switcher need it (public data only). */
export interface MultisigAccountEntry {
  /** The account id (multisig range). */
  id: number;
  /** EIP-55 address of the multisig account. */
  address: string;
  /** The record's name ("Multisig 2"). */
  name: string;
  /** How every screen names it: multisigDisplayName, e.g. "Multisig 2 (2-of-3)". */
  label: string;
  /** CAIP-2 network the record belongs to (the Multisig screen builds its operations only there). */
  chain: string;
  /** This wallet's signer for it (a recovery-phrase account's EVM address). */
  localSigner: string;
}

/**
 * For accounts.ts reconcileMultisigAccounts and the account switcher
 * (WalletContext). null when the stored list cannot be read, so the account
 * list is left as it is rather than emptied.
 */
export async function multisigListEntries(store: KeyValueStore = AsyncStorage): Promise<MultisigAccountEntry[] | null> {
  const { state, damaged } = await readStore(store);
  if (damaged) return null;
  return state.records.map((r) => ({
    id: r.id,
    address: r.address,
    name: r.name,
    label: multisigDisplayName(r),
    chain: r.chain,
    localSigner: r.localSigner,
  }));
}

/**
 * Removes every record (wallet wipe). Nothing on-chain changes.
 * The wipe REMOVES the key (pass p23-devbuild-recheck follow-up 1: an empty
 * document was left behind) when the store can delete keys, as AsyncStorage
 * can; a store without removeItem (some test fakes) gets the empty document
 * as before. The reader treats an absent key as nothing stored (readStore returns
 * an empty, undamaged state with nextSlot 0 for a null read — the same
 * nextSlot the empty document held).
 */
export async function resetMultisigRecords(store: RemovableKeyValueStore = AsyncStorage): Promise<void> {
  if (store.removeItem) await removeStoreItem(store, MULTISIG_STORE_KEY);
  else await writeStoreItem(store, MULTISIG_STORE_KEY, encodeEnvelope(MULTISIG_FORMAT, { nextSlot: 0, records: [] }));
}

function duplicateRecordError(existing: MultisigRecord): string {
  return `This multisig is already in this wallet as ${multisigDisplayName(existing)} (${existing.address}).`;
}

/**
 * Network checks before a multisig is created or imported, all read-only:
 * the node answers the expected chain id, the weighted signer module has
 * code there, and the pinned Kernel v3.3 deployment verifies (engine
 * verifyKernelDeployment). Returns a list of problems (empty = fine).
 */
export async function checkMultisigNetwork(node: JsonRpcTransport, chain: string): Promise<string[]> {
  assertFeatureAllowed('multisig', chain);
  const problems: string[] = [];
  const expected = BigInt(chain.split(':')[1]!);
  const actual = await new NodeClient(node).chainId();
  if (actual !== expected) {
    return [`The network endpoint answers chain id ${actual}, not ${expected}. Check the RPC endpoint in Settings.`];
  }
  const code = (await node('eth_getCode', [MULTISIG_DEPLOYMENT.weightedValidator, 'latest'])) as string;
  if (typeof code !== 'string' || code === '0x' || code === '0x0') {
    problems.push(`The weighted signer module ${MULTISIG_DEPLOYMENT.weightedValidator} has no code on this network.`);
  }
  try {
    // Throws with a specific message on the first failed check.
    await verifyKernelDeployment(node, {
      factory: MULTISIG_DEPLOYMENT.factory,
      implementation: MULTISIG_DEPLOYMENT.implementation,
      metaFactory: MULTISIG_DEPLOYMENT.metaFactory,
    });
  } catch (e) {
    // asSentence adds the full stop the engine's verifyKernelDeployment
    // message does not carry (e.g. "… has no code on this chain"), so the
    // "Check this network" sentence ends properly (finding 5).
    problems.push(asSentence(`The Kernel v3.3 deployment did not verify on this network: ${e instanceof Error ? e.message : String(e)}`));
  }
  return problems;
}

/**
 * Creates the record of a NEW multisig (nothing is sent; the first
 * operation deploys it). Refused outside the test networks, for a
 * localSigner that is not one of the signers, and for an address already
 * held on this network.
 */
export async function createMultisigRecord(
  params: { chain: string; config: MultisigConfig; localSigner: string; name?: string | null; now?: number },
  store: KeyValueStore = AsyncStorage,
): Promise<MultisigRecord> {
  assertFeatureAllowed('multisig', params.chain);
  assertFeatureAllowed('kernel-smart-account', params.chain);
  validateMultisigConfig(params.config);
  if ((params.config.delaySeconds ?? 0) !== 0) throw new Error('This wallet creates multisig accounts without a delay.');
  if (multisigExposure(params.config).operationMinimumSigners < 2) throw new Error(MULTISIG_SINGLE_SIGNER_REFUSAL);
  if (!params.config.signers.some((s) => sameAddress(s.address, params.localSigner))) {
    throw new Error('This wallet’s signer must be one of the multisig’s signers.');
  }
  return mutate(store, (state) => {
    if (state.records.length >= MAX_MULTISIG_ACCOUNTS) {
      throw new Error(`This wallet already holds the maximum of ${MAX_MULTISIG_ACCOUNTS} multi-signature accounts.`);
    }
    if (state.nextSlot > MAX_MULTISIG_SLOT) throw new Error('No multisig slot is left in this wallet.');
    const index = chooseMultisigIndex(params.config, params.chain, state.records);
    const address = multisigAddressFor(params.config, index);
    const slot = state.nextSlot;
    let name = defaultMultisigName(slot);
    if (params.name && params.name.trim() !== '') {
      const v = sanitizeAccountName(params.name);
      if (!v.ok) throw new Error(v.error);
      name = v.name;
    }
    const record: MultisigRecord = {
      id: multisigAccountId(slot),
      name,
      chain: params.chain,
      address,
      signers: params.config.signers.map((s) => ({ address: checksum(s.address), weight: s.weight })),
      threshold: params.config.threshold,
      delaySeconds: 0,
      index: index.toString(),
      deployment: { ...MULTISIG_DEPLOYMENT },
      localSigner: checksum(params.localSigner),
      origin: 'created',
      createdAt: params.now ?? Date.now(),
      deployed: { deployed: false },
      operations: [],
    };
    state.records.push(record);
    state.nextSlot = slot + 1;
    return record;
  });
}

/**
 * Removes a record from this phone. Nothing secret exists for it and nothing
 * on-chain changes. Since phase 26 item 4 its entries in the pending list
 * (pending-transactions.ts: operations it sent, on every network) are
 * forgotten in the same step — except on a network where another record of
 * this wallet has the same address (the same signer set and threshold gives
 * the same CREATE2 address on every chain). That step is best effort and
 * never undoes the removal: its outcome is returned for the screen to name a
 * failure. `pendingStore` defaults to the multisig store (AsyncStorage holds
 * both keys).
 */
export async function removeMultisigRecord(
  id: number,
  store: KeyValueStore = AsyncStorage,
  pendingStore: PendingStore = store,
): Promise<ForgetSenderOutcome> {
  const { removed, sameAddressChains } = await mutate(store, (state) => {
    const i = state.records.findIndex((r) => r.id === id);
    if (i < 0) throw new Error('This multisig is not in this wallet.');
    const [gone] = state.records.splice(i, 1);
    const others = state.records.filter((r) => r.address.toLowerCase() === gone.address.toLowerCase()).map((r) => r.chain);
    return { removed: gone, sameAddressChains: others };
  });
  return forgetPendingRecordsOfSender(pendingStore, removed.address, { exceptChains: sameAddressChains });
}

export async function renameMultisigRecord(id: number, rawName: string, store: KeyValueStore = AsyncStorage): Promise<MultisigRecord> {
  const v = sanitizeAccountName(rawName);
  if (!v.ok) throw new Error(v.error);
  return mutate(store, (state) => {
    const r = state.records.find((x) => x.id === id);
    if (!r) throw new Error('This multisig is not in this wallet.');
    r.name = v.name;
    return r;
  });
}

export const REMOVE_MULTISIG_TITLE = 'Remove this multisig from this wallet?';

export function removeMultisigMessage(record: MultisigRecord): string {
  return t('multisig.remove.body', { name: multisigDisplayName(record), address: record.address });
}

// ---------------------------------------------------------------------------
// Export / import of the account record (co-signers on other phones)
// ---------------------------------------------------------------------------

export const MULTISIG_ACCOUNT_PAYLOAD = 'shiba-wallet/multisig-account';
export const MULTISIG_REQUEST_PAYLOAD = 'shiba-wallet/multisig-signing-request';
export const MULTISIG_APPROVAL_PAYLOAD = 'shiba-wallet/multisig-approval';

/** The account facts exchanged with co-signers (no local id, name or history). */
export interface MultisigAccountFacts {
  chainId: string;
  account: string;
  signers: { address: string; weight: number }[];
  threshold: number;
  delaySeconds: 0;
  index: string;
  factory: string;
  implementation: string;
  metaFactory: string | null;
  weightedValidator: string;
}

function accountFacts(record: MultisigRecord): MultisigAccountFacts {
  return {
    chainId: record.chain.split(':')[1]!,
    account: record.address,
    signers: record.signers.map((s) => ({ ...s })),
    threshold: record.threshold,
    delaySeconds: 0,
    index: record.index,
    factory: record.deployment.factory,
    implementation: record.deployment.implementation,
    metaFactory: record.deployment.metaFactory,
    weightedValidator: record.deployment.weightedValidator,
  };
}

/**
 * Strictly checks untrusted account facts: the signer set passes the
 * engine's rules and the app's two-signer policy, the deployment addresses
 * are exactly the engine's pinned ones, and the account address is the
 * counterfactual address those facts produce. Returns the parsed facts.
 */
export function parseMultisigAccountFacts(value: unknown): { facts: MultisigAccountFacts; config: MultisigConfig; chain: string } {
  if (typeof value !== 'object' || value === null) throw new Error('The multisig account details are missing.');
  const v = value as Record<string, unknown>;
  if (typeof v.chainId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(v.chainId)) throw new Error('The multisig record has no valid chain id.');
  if (typeof v.account !== 'string' || !ADDRESS.test(v.account)) throw new Error('The multisig record has no valid account address.');
  if (!Array.isArray(v.signers) || v.signers.length === 0) throw new Error('The multisig record lists no signers.');
  const signers = v.signers.map((s, i) => {
    const x = s as { address?: unknown; weight?: unknown };
    if (typeof x.address !== 'string' || !ADDRESS.test(x.address)) throw new Error(`Signer ${i + 1} is not an address.`);
    if (typeof x.weight !== 'number' || !Number.isInteger(x.weight)) throw new Error(`Signer ${i + 1} has no whole-number weight.`);
    return { address: checksum(x.address), weight: x.weight };
  });
  if (typeof v.threshold !== 'number' || !Number.isInteger(v.threshold)) throw new Error('The multisig record has no valid threshold.');
  if (v.delaySeconds !== 0) throw new Error('This wallet supports multisig accounts without a delay only.');
  if (typeof v.index !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(v.index)) throw new Error('The multisig record has no valid index.');
  const deployment: MultisigDeployment = {
    factory: String(v.factory ?? ''),
    implementation: String(v.implementation ?? ''),
    metaFactory: v.metaFactory === null ? null : String(v.metaFactory ?? ''),
    weightedValidator: String(v.weightedValidator ?? ''),
  };
  if (!isPinnedDeployment(deployment)) {
    throw new Error('This multisig uses deployment addresses this wallet does not use (factory, implementation or signer module).');
  }
  const config: MultisigConfig = { signers, threshold: v.threshold, delaySeconds: 0 };
  validateMultisigConfig(config);
  if (multisigExposure(config).operationMinimumSigners < 2) throw new Error(MULTISIG_SINGLE_SIGNER_REFUSAL);
  const predicted = multisigAddressFor(config, BigInt(v.index), deployment);
  if (predicted.toLowerCase() !== v.account.toLowerCase()) {
    throw new Error(`The account address ${v.account} is not the address of this signer set (${predicted}). Nothing was added.`);
  }
  const chain = `eip155:${v.chainId}`;
  return {
    facts: {
      chainId: v.chainId,
      account: predicted,
      signers,
      threshold: v.threshold,
      delaySeconds: 0,
      index: v.index,
      ...deployment,
    },
    config,
    chain,
  };
}

export interface MultisigAccountExport {
  json: string;
  qrValue: string | null;
  shareText: string;
}

/** The account record for co-signers on other phones: JSON, QR payload and share text. */
export function exportMultisigAccount(record: MultisigRecord): MultisigAccountExport {
  const json = JSON.stringify({ type: MULTISIG_ACCOUNT_PAYLOAD, version: 1, ...accountFacts(record) });
  const network = evmProfileByCaip2(record.chain)?.label ?? record.chain;
  return {
    json,
    qrValue: utf8Length(json) <= QR_MAX_BYTES ? json : null,
    shareText:
      'Shiba Wallet multi-signature account (contains no secrets)\n' +
      `Account: ${record.address}\nNetwork: ${network}\nSigners: ${multisigShapeLabel(record)}\n` +
      'A co-signer adds it in Shiba Wallet: Multisig → Add a multisig from a record, then pastes everything below.\n\n' +
      json,
  };
}

/** Reads an account record from pasted, scanned or file text. */
export function parseMultisigAccountImport(text: string): { facts: MultisigAccountFacts; config: MultisigConfig; chain: string } {
  refusePastedQrPart(text);
  const json = extractFirstJsonObject(text);
  if (json === null) throw new Error('No multisig record found in the text.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('The multisig record is not valid JSON.');
  }
  const v = parsed as { type?: unknown; version?: unknown };
  if (v?.type === MULTISIG_REQUEST_PAYLOAD) throw new Error('This is a signing request, not an account record. Open it under “Approve a request”.');
  if (v?.type === MULTISIG_APPROVAL_PAYLOAD) throw new Error('This is a co-signer’s approval, not an account record.');
  if (v?.type !== MULTISIG_ACCOUNT_PAYLOAD) throw new Error('This is not a Shiba Wallet multisig record.');
  if (v.version !== 1) throw new Error('Unsupported multisig record version.');
  return parseMultisigAccountFacts(parsed);
}

/**
 * Adds a multisig from another phone's record. This wallet must hold one of
 * its signers as a recovery-phrase account (that account becomes the local
 * signer); the network must allow multisigs; the address must not already
 * be held here on that network.
 */
export async function importMultisigRecord(
  parsed: { facts: MultisigAccountFacts; config: MultisigConfig; chain: string },
  ownAccounts: readonly OwnAccount[],
  store: KeyValueStore = AsyncStorage,
  now: number = Date.now(),
): Promise<MultisigRecord> {
  assertFeatureAllowed('multisig', parsed.chain);
  assertFeatureAllowed('kernel-smart-account', parsed.chain);
  const local = ownAccounts.find(
    (a) => a.kind === 'phrase' && parsed.config.signers.some((s) => sameAddress(s.address, a.address)),
  );
  if (!local) {
    throw new Error(t('multisig.import.noOwnSigner'));
  }
  return mutate(store, (state) => {
    const existing = state.records.find((r) => r.chain === parsed.chain && sameAddress(r.address, parsed.facts.account));
    if (existing) throw new Error(duplicateRecordError(existing));
    if (state.records.length >= MAX_MULTISIG_ACCOUNTS) {
      throw new Error(`This wallet already holds the maximum of ${MAX_MULTISIG_ACCOUNTS} multi-signature accounts.`);
    }
    if (state.nextSlot > MAX_MULTISIG_SLOT) throw new Error('No multisig slot is left in this wallet.');
    const slot = state.nextSlot;
    const record: MultisigRecord = {
      id: multisigAccountId(slot),
      name: defaultMultisigName(slot),
      chain: parsed.chain,
      address: parsed.facts.account,
      signers: parsed.config.signers.map((s) => ({ ...s })),
      threshold: parsed.config.threshold,
      delaySeconds: 0,
      index: parsed.facts.index,
      deployment: {
        factory: parsed.facts.factory,
        implementation: parsed.facts.implementation,
        metaFactory: parsed.facts.metaFactory,
        weightedValidator: parsed.facts.weightedValidator,
      },
      localSigner: checksum(local.address),
      origin: 'imported',
      createdAt: now,
      deployed: { deployed: false },
      operations: [],
    };
    state.records.push(record);
    state.nextSlot = slot + 1;
    return record;
  });
}

// ---------------------------------------------------------------------------
// Reading the account on-chain
// ---------------------------------------------------------------------------

async function ethCallBytes(node: JsonRpcTransport, to: string, data: Uint8Array): Promise<Uint8Array> {
  const result = (await node('eth_call', [{ to, data: toHex(data) }, 'latest'])) as string;
  if (typeof result !== 'string' || !/^0x[0-9a-fA-F]*$/.test(result)) throw new Error('eth_call returned no data');
  return toBytes(result);
}

function wordAt(bytes: Uint8Array, i: number): bigint {
  let v = 0n;
  for (const b of bytes.slice(i * 32, i * 32 + 32)) v = (v << 8n) | BigInt(b);
  return v;
}

function addressAt(bytes: Uint8Array, i: number): string {
  return toChecksumAddress(bytes.slice(i * 32 + 12, i * 32 + 32));
}

const SIGNER_LIST_END = '0xffffffffffffffffffffffffffffffffffffffff';

export interface MultisigChainState {
  deployed: boolean;
  /** Present when deployed: problems found comparing the chain with the record (empty = matches). */
  problems: string[];
}

/**
 * What the chain says about a multisig: whether it is deployed, and when it
 * is, whether its root validator is the weighted module (Kernel
 * rootValidator()) and the module's stored signer set for the account
 * (weightedStorage(account) and the guardian(signer, account) list, the
 * reads of engine readGuardianState) equal the record's.
 */
/** True when an eth_getCode answer shows contract code (the deployment rule of readMultisigOnChain). */
function hasAccountCode(code: unknown): boolean {
  return typeof code === 'string' && code !== '0x' && code !== '0x0';
}

export async function readMultisigOnChain(node: JsonRpcTransport, record: MultisigRecord): Promise<MultisigChainState> {
  const code = (await node('eth_getCode', [record.address, 'latest'])) as string;
  const deployed = hasAccountCode(code);
  if (!deployed) return { deployed: false, problems: [] };
  const problems: string[] = [];
  const root = await ethCallBytes(node, record.address, encodeFunctionCall('rootValidator()', []));
  const expectedRoot = toHex(kernelValidatorId(record.deployment.weightedValidator)).toLowerCase();
  if (root.length !== 32 || toHex(root.slice(0, 21)).toLowerCase() !== expectedRoot) {
    problems.push('Its root validator is not the weighted signer module.');
    return { deployed, problems };
  }
  const storage = await ethCallBytes(
    node,
    record.deployment.weightedValidator,
    encodeFunctionCall('weightedStorage(address)', [{ kind: 'address', value: record.address }]),
  );
  if (storage.length !== 128) {
    problems.push('The signer module returned an unexpected answer.');
    return { deployed, problems };
  }
  const threshold = Number(wordAt(storage, 1));
  const delay = Number(wordAt(storage, 2));
  const onChain: { address: string; weight: number }[] = [];
  let current = addressAt(storage, 3);
  for (let i = 0; current.toLowerCase() !== SIGNER_LIST_END; i++) {
    if (i > record.signers.length) {
      problems.push('The signer module lists more signers than the record.');
      return { deployed, problems };
    }
    const g = await ethCallBytes(
      node,
      record.deployment.weightedValidator,
      encodeFunctionCall('guardian(address,address)', [
        { kind: 'address', value: current },
        { kind: 'address', value: record.address },
      ]),
    );
    if (g.length !== 64) {
      problems.push('The signer module returned an unexpected answer.');
      return { deployed, problems };
    }
    onChain.push({ address: current, weight: Number(wordAt(g, 0)) });
    current = addressAt(g, 1);
  }
  const same =
    onChain.length === record.signers.length &&
    onChain.every((s) => record.signers.some((r) => sameAddress(r.address, s.address) && r.weight === s.weight));
  if (!same) problems.push('Its signers or weights on-chain differ from this wallet’s record.');
  if (threshold !== record.threshold) problems.push(`Its threshold on-chain is ${threshold}, not ${record.threshold}.`);
  if (delay !== 0) problems.push('It has a delay on-chain, which this wallet does not support.');
  return { deployed, problems };
}

/** Records that the account is deployed (after a successful deploying operation or an on-chain read). */
export async function markMultisigDeployed(
  id: number,
  facts: { userOpHash?: string; txHash?: string },
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  await mutate(store, (state) => {
    const r = state.records.find((x) => x.id === id);
    if (!r) return;
    r.deployed = {
      deployed: true,
      ...(facts.userOpHash ? { userOpHash: facts.userOpHash } : r.deployed.userOpHash ? { userOpHash: r.deployed.userOpHash } : {}),
      ...(facts.txHash ? { txHash: facts.txHash } : r.deployed.txHash ? { txHash: r.deployed.txHash } : {}),
    };
  });
}

/** The detail view's line when the record and the chain agree (kept verbatim from the first slice). */
export const MULTISIG_DEPLOYED_MATCH_NOTE = 'Deployed; its signer set and threshold on-chain match this record.';

/** When the receipt said deployed but the node does not show the code yet (an endpoint a few blocks behind). */
export const MULTISIG_DEPLOYED_NOT_VISIBLE_NOTE =
  'Deployed by its first operation (the bundler’s receipt confirmed it), but the network endpoint does not show ' +
  'the account’s code yet, so its signer set could not be compared on-chain. Open the multisig again in a moment.';

/** The detail view's deployment line for what the chain and the record say. */
export function multisigChainNote(record: Pick<MultisigRecord, 'deployed'>, state: MultisigChainState): string {
  if (state.deployed) {
    return state.problems.length > 0 ? t('multisig.chain.check', { problems: state.problems.join(' ') }) : t('multisig.chain.match');
  }
  return record.deployed.deployed ? t('multisig.chain.notVisible') : t('multisig.deployNote');
}

/**
 * Reads the account on-chain, records it as deployed when the chain shows
 * code the record did not know about yet (a failed write is ignored: the
 * on-chain read is the fact shown), and returns the stored record with the
 * line to show. Used when the detail view opens and after an operation's
 * receipt, so "Back to the multisig" after a deploying operation never shows
 * the stale "Not deployed yet" (finding 5 of the 2026-10-10 emulator pass).
 */
export async function refreshMultisigDeployment(
  node: JsonRpcTransport,
  record: MultisigRecord,
  store: KeyValueStore = AsyncStorage,
): Promise<{ record: MultisigRecord; state: MultisigChainState; note: string }> {
  const state = await readMultisigOnChain(node, record);
  if (state.deployed && !record.deployed.deployed) {
    await markMultisigDeployed(record.id, {}, store).catch(() => undefined);
  }
  const stored = (await getMultisigRecord(record.id, store).catch(() => null)) ?? record;
  const fresh = state.deployed && !stored.deployed.deployed ? { ...stored, deployed: { ...stored.deployed, deployed: true } } : stored;
  return { record: fresh, state, note: multisigChainNote(fresh, state) };
}

/**
 * The list view's deployment refresh (phase 18 item 3 emulator finding 3:
 * the list said "not deployed yet" for a deployed multisig until its detail
 * was opened). For every record stored as NOT deployed, one eth_getCode
 * read; a record whose address now holds code is stored as deployed
 * (markMultisigDeployed, as refreshMultisigDeployment does for the detail
 * view). Records already stored as deployed are not read, because nothing
 * ever marks a record undeployed again. A failed read leaves that record's
 * stored facts as they are; this never throws. Returns the ids newly
 * stored as deployed (the screen re-reads the list when there are any).
 */
export async function refreshMultisigListDeployments(
  node: JsonRpcTransport,
  records: readonly MultisigRecord[],
  store: KeyValueStore = AsyncStorage,
): Promise<number[]> {
  const changed: number[] = [];
  for (const record of records) {
    if (record.deployed.deployed) continue;
    try {
      const code = await node('eth_getCode', [record.address, 'latest']);
      if (!hasAccountCode(code)) continue;
      await markMultisigDeployed(record.id, {}, store);
      changed.push(record.id);
    } catch {
      // Unreadable now: the stored facts stay; the detail view reads again.
    }
  }
  return changed;
}

/** The multisig's EntryPoint deposit row label (aa.ts AA_DEPOSIT_ROW_LABEL, as on every smart-account confirm). */
export const MULTISIG_DEPOSIT_ROW_LABEL = AA_DEPOSIT_ROW_LABEL;

/** Under the deposit row: aa.ts AA_DEPOSIT_NOTE in the multisig's words (no Max button on this screen). */
export const MULTISIG_DEPOSIT_NOTE =
  'The EntryPoint holds this deposit for the multisig and takes network fees from it first. It cannot be sent as ' +
  'an amount, and this wallet does not offer a way to withdraw it; later operations use it for their fees.';

/** What a multisig holds: its balance and its EntryPoint deposit, each null when it could not be read. */
export interface MultisigFunds {
  balance: bigint | null;
  deposit: bigint | null;
}

/**
 * The multisig's balance (eth_getBalance) and EntryPoint v0.7 deposit
 * (balanceOf(account) on the EntryPoint, the same read as the engine's
 * SmartAccountClient.getEntryPointDeposit). Never throws.
 */
export async function readMultisigFunds(node: JsonRpcTransport, address: string): Promise<MultisigFunds> {
  const client = new NodeClient(node);
  const [balance, deposit] = await Promise.all([
    client.getBalance(address).catch(() => null),
    ethCallBytes(node, ENTRYPOINT_V07, encodeFunctionCall('balanceOf(address)', [{ kind: 'address', value: address }])).then(
      (out) => (out.length === 32 ? wordAt(out, 0) : null),
      () => null,
    ),
  ]);
  return { balance, deposit };
}

/** "0.0005 test ETH · EntryPoint deposit (pays fees first): 0.000697 test ETH" for the list row. */
export function multisigFundsLine(funds: MultisigFunds | undefined, format: (wei: bigint) => string): string {
  if (!funds) return t('multisig.funds.loading');
  const balance = funds.balance === null ? t('multisig.funds.unknown') : format(funds.balance);
  const deposit = funds.deposit === null ? t('home.deposit.unreadable') : format(funds.deposit);
  return t('multisig.funds.line', { balance, label: localize(MULTISIG_DEPOSIT_ROW_LABEL), deposit });
}

/**
 * The wallet's own multisig addresses on `chain`, named as every screen names
 * them ("Multisig 1 (2-of-3)"), for the risk card's and the success screen's
 * own-address set (risk.ts gatherRiskFacts, useOwnAddresses.ts): a send to
 * the wallet's own multisig, deployed or not, is "one of your own accounts",
 * never a first-time or unknown counterparty (finding 8 of the 2026-10-10
 * emulator pass). Never throws: an unreadable list gives none.
 */
export async function ownMultisigAddresses(
  chain: string,
  store: KeyValueStore = AsyncStorage,
): Promise<{ address: string; label: string }[]> {
  try {
    const records = await listMultisigRecords(chain, store);
    return records.map((r) => ({ address: r.address, label: multisigDisplayName(r) }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Submit errors: which advice goes with which refusal
// ---------------------------------------------------------------------------

/**
 * Figures from this wallet's recorded live run (AGENTS.md, phase 17 item 1,
 * "MULTI-SIGNATURE ACCOUNTS PROVEN LIVE IN-APP", 2026-10-10, Ethereum
 * Sepolia, a 2-of-3 with weights 1): the deploying first operation was quoted
 * at a worst case of 0.0066 ETH (2.31 gwei) and later 0.00369334246196974 ETH
 * total for a 0.0001 ETH send, i.e. a worst-case fee of about 0.0036 ETH, and
 * cost 0.002042 ETH; the second operation (nonce 1, no deployment) estimated
 * 1,001,071 gas, a worst case of about 0.0023 ETH at 2.31 gwei and
 * 0.001306547839675704 ETH at the 652 Mwei level it was sent at, and cost
 * 0.000765397384254224 ETH. Shown ONLY on Ethereum Sepolia, only when no
 * estimate of this operation is known, and always as a recorded figure, not a
 * quote.
 */
export const MULTISIG_RECORDED_DEPLOY_COST_NOTE =
  'For scale only: in this wallet’s recorded test run on Ethereum Sepolia (2026-10-10), the first operation of ' +
  'a 2-of-3 multisig, which also deployed it, was quoted at a worst-case network fee of about 0.0036 to 0.0066 ' +
  'test ETH at different fee levels and actually cost about 0.0020 test ETH. That is a recorded range, not a quote ' +
  'for this operation; fees change.';

export const MULTISIG_RECORDED_LATER_COST_NOTE =
  'For scale only: in this wallet’s recorded test run on Ethereum Sepolia (2026-10-10), a later operation of a ' +
  '2-of-3 multisig was quoted at a worst-case network fee of about 0.0013 to 0.0023 test ETH at different fee ' +
  'levels and actually cost about 0.0008 test ETH. That is a recorded range, not a quote for this operation; fees ' +
  'change.';

/** The last accepted quote of an operation, kept by the screen for the funding figure. */
export interface MultisigLastQuote {
  requestId: string;
  /** The quote's worst-case network fee, wei. */
  fee: bigint;
  /** The native amount the operation sends, wei. */
  amount: bigint;
}

/**
 * The figure for an AA21 refusal of the bundler's ESTIMATE (finding 3 of the
 * 2026-10-10 emulator pass, where the shortfall was three times the balance
 * and no amount was named). The exact fee cannot be known, because the
 * bundler refused the estimate itself. With the last accepted quote of the
 * same operation, the worst case is computed from it (the deposit pays the
 * fee first and only the fee, EntryPoint v0.7 _validateAccountPrepayment;
 * see aa.ts aaFeeFromBalance); without one, the recorded figures are named
 * on Ethereum Sepolia only.
 */
export function multisigFundingFigure(p: {
  chain: string;
  deploys: boolean;
  lastQuote: Pick<MultisigLastQuote, 'fee' | 'amount'> | null;
  funds: MultisigFunds | null;
  symbol: string;
}): string {
  const fmt = (wei: bigint) => `${formatUnits(wei, 18, 18)} ${p.symbol}`;
  if (p.lastQuote) {
    const { fee, amount } = p.lastQuote;
    const deposit = p.funds?.deposit ?? 0n;
    const fromBalance = amount + (fee > deposit ? fee - deposit : 0n);
    // Assembled from table entries in the same order as before (English byte for byte).
    let text = t('multisig.funding.lastQuote', { fee: fmt(fee) });
    const what =
      amount > 0n
        ? deposit > 0n
          ? t('multisig.funding.whatRest', { amount: fmt(amount) })
          : t('multisig.funding.what', { amount: fmt(amount) })
        : '';
    text +=
      deposit > 0n
        ? ` ${t('multisig.funding.depositFirst', { deposit: fmt(deposit), need: fmt(fromBalance), what })}`
        : ` ${t('multisig.funding.mustHold', { need: fmt(fromBalance), what })}`;
    const balance = p.funds?.balance ?? null;
    if (balance === null) return `${text} ${t('multisig.funding.balanceUnread')}`;
    if (fromBalance > balance) {
      return `${text} ${t('multisig.funding.short', { balance: fmt(balance), shortfall: fmt(fromBalance - balance) })}`;
    }
    return `${text} ${t('multisig.funding.covered', { balance: fmt(balance) })}`;
  }
  const unknown = t('multisig.funding.unknown');
  if (p.chain !== 'eip155:11155111') return unknown;
  return `${unknown} ${p.deploys ? t('multisig.funding.recordedDeploy') : t('multisig.funding.recordedLater')}`;
}

/**
 * The text the Multisig screen shows for a failed quote or submit:
 * describeAaError's title and detail (the multisig's own funding wording
 * comes from aa.ts), then — ONLY for a funding refusal (an AaFundingError, or
 * a bundler AA21 "didn't pay prefund") — the funding figure when the
 * bundler's estimate itself was refused, and MULTISIG_FUND_AND_RETRY. A
 * fee-rose refusal (AaFeeRoseError) or any other error never gets the funding
 * advice (finding 3 of the 2026-10-10 emulator pass).
 */
export function multisigSubmitErrorText(
  error: unknown,
  ctx: {
    record: Pick<MultisigRecord, 'address' | 'chain'>;
    deploys: boolean;
    symbol: string;
    lastQuote?: Pick<MultisigLastQuote, 'fee' | 'amount'> | null;
    funds?: MultisigFunds | null;
  },
): string {
  const message = error instanceof Error ? error.message : String(error);
  const described = describeAaError(error, { accountType: 'kernel-multisig', deployed: !ctx.deploys, sender: ctx.record.address });
  const base = described ? `${described.title}\n\n${described.detail}` : message;
  if (error instanceof AaFeeRoseError) return base;
  const funding = error instanceof AaFundingError || isPrefundError(message);
  if (!funding) return base;
  // An AA21 from the bundler (at the quote's estimate, or the re-estimate when
  // the operation is signed) means the estimate itself was refused.
  const estimateRefused = isPrefundError(message);
  const figure = estimateRefused
    ? `\n\n${multisigFundingFigure({
        chain: ctx.record.chain,
        deploys: ctx.deploys,
        lastQuote: ctx.lastQuote ?? null,
        funds: ctx.funds ?? null,
        symbol: ctx.symbol,
      })}`
    : '';
  return `${base}${figure}\n\n${t('multisig.fundAndRetry')}`;
}

// ---------------------------------------------------------------------------
// Describing calls (both sides show the calls in full)
// ---------------------------------------------------------------------------

/** A token the describer knows (the active network's tracked tokens). */
export interface KnownToken {
  contract: string;
  symbol: string;
  decimals: number;
}

const TRANSFER_SELECTOR = '0xa9059cbb';

/**
 * A plain sentence for one call, made by THIS wallet from the call itself
 * (never from text inside a request): a native transfer, an ERC-20
 * transfer(address,uint256) on a known or unknown token, or a contract call
 * with its selector. The screens also show the raw to, value and data.
 */
export function describeMultisigCall(call: Call, nativeSymbol: string, tokens: readonly KnownToken[] = []): string {
  const data = toHex(call.data).toLowerCase();
  // All 18 decimals and the wei figure: a tiny value must never read as "0".
  const valueText = `${formatUnits(call.value, 18, 18)} ${nativeSymbol} (${call.value.toString()} wei)`;
  if (data === '0x') return `Send ${valueText} to ${checksum(call.to)}.`;
  if (data.startsWith(TRANSFER_SELECTOR) && data.length === 2 + 8 + 128 && call.value === 0n) {
    const recipient = checksum('0x' + data.slice(10 + 24, 10 + 64));
    const amount = BigInt('0x' + data.slice(10 + 64));
    const token = tokens.find((t) => sameAddress(t.contract, call.to));
    return token
      ? `Transfer ${formatUnits(amount, token.decimals, token.decimals)} ${token.symbol} (${amount} base units) to ${recipient}, through the token contract ${checksum(call.to)}.`
      : `Transfer ${amount} base units of the token at ${checksum(call.to)} (not a token this wallet tracks on this network) to ${recipient}.`;
  }
  return (
    `Call the contract ${checksum(call.to)} with ${valueText} and ${(data.length - 2) / 2} bytes of data ` +
    `(function selector ${data.slice(0, 10)}).`
  );
}

// ---------------------------------------------------------------------------
// The submitting side: build a request, collect approvals, submit
// ---------------------------------------------------------------------------

async function readEntryPointNonce(node: JsonRpcTransport, account: string): Promise<bigint> {
  // EntryPoint.getNonce(sender, key 0): the weighted validator is the ROOT,
  // so the account uses nonce key 0 (engine buildMultisigSigningRequest).
  const out = await ethCallBytes(
    node,
    ENTRYPOINT_V07,
    encodeFunctionCall('getNonce(address,uint192)', [
      { kind: 'address', value: account },
      { kind: 'uint256', value: 0n },
    ]),
  );
  if (out.length !== 32) throw new Error('EntryPoint.getNonce returned an unexpected answer.');
  return wordAt(out, 0);
}

/**
 * Builds the signing request for `calls` from the multisig at its current
 * nonce and stores it as the account's operation being collected (an
 * earlier one still collecting is marked abandoned: only one operation at a
 * time can use a nonce). No key is read and nothing is sent. A deployed
 * account must match its record on-chain.
 */
export async function prepareMultisigRequest(
  params: { record: MultisigRecord; calls: Call[]; node: JsonRpcTransport; nativeSymbol: string; tokens?: readonly KnownToken[]; now?: number },
  store: KeyValueStore = AsyncStorage,
): Promise<MultisigOperationRecord> {
  const { record, calls, node } = params;
  assertFeatureAllowed('multisig', record.chain);
  if (calls.length === 0) throw new Error('Nothing to send: the operation has no calls.');
  const expected = BigInt(record.chain.split(':')[1]!);
  const actual = await new NodeClient(node).chainId();
  if (actual !== expected) throw new Error(`The network endpoint answers chain id ${actual}, not ${expected}. Check the RPC endpoint in Settings.`);
  const chainState = await readMultisigOnChain(node, record);
  if (chainState.problems.length > 0) {
    throw new Error(`The account on-chain does not match this wallet’s record: ${chainState.problems.join(' ')} Nothing was prepared.`);
  }
  const nonce = await readEntryPointNonce(node, record.address);
  const request = buildMultisigSigningRequest({
    chainId: expected,
    account: record.address,
    calls,
    nonce,
    weightedValidator: record.deployment.weightedValidator,
  });
  const op: MultisigOperationRecord = {
    requestId: request.callDataAndNonceHash,
    nonce: request.nonce,
    createdAt: params.now ?? Date.now(),
    summary: calls.map((c) => describeMultisigCall(c, params.nativeSymbol, params.tokens ?? [])).join(' '),
    request,
    calls: callsJson(calls),
    approvals: [],
    approvalIds: [],
    status: 'collecting',
    deploys: !chainState.deployed,
  };
  await mutate(store, (state) => {
    const r = state.records.find((x) => x.id === record.id);
    if (!r) throw new Error('This multisig is not in this wallet any more.');
    for (const o of r.operations) if (o.status === 'collecting') o.status = 'abandoned';
    // Finding 2: never keep a second record for the same request id (same
    // call data and nonce). Rebuilding an identical request — after
    // abandoning one, or after a pre-submission failure — would otherwise
    // leave two operations sharing one id in History, shown as e.g. both
    // "succeeded" and "abandoned". The new operation is the live one, so any
    // earlier record of the same id is replaced. A request id whose nonce was
    // actually consumed on-chain can never recur, so no distinct completed
    // operation is lost.
    r.operations = r.operations.filter((o) => o.requestId.toLowerCase() !== op.requestId.toLowerCase());
    r.operations.unshift(op);
    trimHistory(r);
    if (chainState.deployed) r.deployed = { ...r.deployed, deployed: true };
  });
  return op;
}

function trimHistory(r: MultisigRecord): void {
  while (r.operations.length > MAX_MULTISIG_HISTORY) {
    const i = r.operations.map((o) => o.status).lastIndexOf('abandoned');
    r.operations.splice(i >= 0 ? i : r.operations.length - 1, 1);
  }
}

/** The calls of an operation record. */
export function multisigOperationCalls(op: Pick<MultisigOperationRecord, 'calls'>): Call[] {
  return callsOf(op.calls);
}

/** The signing request as a payload for co-signers (QR / file / copy). */
export function encodeMultisigRequestPayload(record: MultisigRecord, op: MultisigOperationRecord): string {
  return JSON.stringify({
    type: MULTISIG_REQUEST_PAYLOAD,
    version: 1,
    request: op.request,
    account: accountFacts(record),
    calls: op.calls,
  });
}

/**
 * The EIP-712 typed data a co-signer using ANOTHER wallet signs with
 * eth_signTypedData_v4: the weighted validator's Approve(bytes32
 * callDataAndNonceHash) in its domain ("WeightedECDSAValidator", "0.0.3",
 * the chain id, the validator address). Hashing it gives exactly
 * request.approvalDigest (scripts/check-multisig.mjs signs it with ethers
 * and feeds the bare signature back through addMultisigApproval). The share
 * text carries it as JSON.
 */
export function multisigApprovalTypedData(request: MultisigSigningRequest): {
  types: {
    EIP712Domain: { name: string; type: string }[];
    Approve: { name: string; type: string }[];
  };
  primaryType: string;
  domain: { name: string; version: string; chainId: number; verifyingContract: string };
  message: { callDataAndNonceHash: string };
} {
  const t = guardianApprovalTypedData(BigInt(request.chainId), request.callDataAndNonceHash, {
    weightedEcdsaValidator: request.weightedValidator,
    recoveryAction: KERNEL_RECOVERY_MODULES.recoveryAction,
  });
  return {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Approve: [{ name: 'callDataAndNonceHash', type: 'bytes32' }],
    },
    primaryType: t.primaryType,
    domain: { name: t.domain.name, version: t.domain.version, chainId: Number(t.domain.chainId), verifyingContract: t.domain.verifyingContract },
    message: t.message,
  };
}

/** Share text for co-signers: what is asked, the payload, and the typed data for other wallets. */
export function multisigRequestShareText(record: MultisigRecord, op: MultisigOperationRecord): string {
  const typed = JSON.stringify(multisigApprovalTypedData(op.request));
  return (
    'MULTISIG SIGNING REQUEST — Shiba Wallet\n' +
    `Account: ${record.address}\nNetwork: ${evmProfileByCaip2(record.chain)?.label ?? record.chain}\n` +
    `Nonce: ${op.nonce}\nRequest id: ${op.requestId}\n${op.summary}\n\n` +
    `${MULTISIG_FEES_LINE} Check the calls with the requester before you approve.\n\n` +
    'Shiba Wallet: Multisig → Approve a request (as a co-signer), then paste everything below.\n\n' +
    encodeMultisigRequestPayload(record, op) +
    '\n\nOther wallets: sign this EIP-712 typed data (eth_signTypedData_v4) with the co-signer address and send ' +
    'back the signature:\n' +
    typed
  );
}

/** A co-signer's approval as a payload for the submitting phone. */
export function encodeMultisigApprovalPayload(request: MultisigSigningRequest, approval: MultisigApproval): string {
  const a = parseMultisigApproval(approval);
  return JSON.stringify({
    type: MULTISIG_APPROVAL_PAYLOAD,
    version: 1,
    chainId: request.chainId,
    account: request.account,
    requestId: request.callDataAndNonceHash,
    signer: a.signer,
    signature: a.signature,
  });
}

/** keccak256 of an approval signature: the approval id kept in the history. */
export function multisigApprovalId(signature: string): string {
  return toHex(keccakBytes(toBytes(signature)));
}

function keccakBytes(data: Uint8Array): Uint8Array {
  return keccak_256(data);
}

/**
 * Reads one approval for `op` from pasted, scanned or file text: this
 * wallet's approval payload (its chain, account and request id must match
 * the operation), the engine's bare {signer, signature} JSON, or a bare
 * 65-byte signature from another wallet (its signer is recovered from the
 * request's digest). Then verifyMultisigApproval recovers the signer from
 * the request's approval digest and checks it against the signer set.
 * Refuses the wallet's own signer (it submits) and a signer already added.
 * Returns the operation with the approval added (nothing is stored here).
 */
export function addMultisigApproval(
  record: MultisigRecord,
  op: MultisigOperationRecord,
  text: string,
): { op: MultisigOperationRecord; added: { address: string; weight: number } } {
  try {
    return addApprovalChecked(record, op, text);
  } catch (e) {
    // The engine's refusals ("0x… is not a signer of this multisig", the
    // signature checks) carry no final period; the screen shows them as
    // sentences, so one is added here without changing the engine's words
    // (finding 6 of the 2026-10-10 emulator pass).
    throw new Error(asSentence(e instanceof Error ? e.message : String(e)));
  }
}

/**
 * A bare approval signature as another wallet returns it from
 * eth_signTypedData_v4 over multisigApprovalTypedData: "0x" + 130 hex digits
 * (r ‖ s ‖ v), upper or lower case, optionally wrapped in one pair of double
 * quotes (a JSON-RPC result copied as is). Returns it in lowercase with v as
 * 27 or 28, or null when the text is not shaped like a bare signature (it is
 * then read as JSON).
 *
 * v: the deployed WeightedECDSAValidator recovers each approval with Solady's
 * ECDSA.recover (kernel v3.3 cd697c7e, src/validator/WeightedECDSAValidator.sol
 * 215–220, Solady at the submodule pin 3f2f5345 src/utils/ECDSA.sol 50–77),
 * which hands the v byte to the ecrecover precompile unchanged; the precompile
 * accepts only 27 and 28. Some signers (hardware wallets through some
 * libraries) return the recovery id as 0 or 1 instead; that is the same
 * signature, so it is rewritten to 27 / 28 here — otherwise the operation
 * would be refused on-chain after the approvals were collected. Any other v is
 * refused. r and s are not changed (no malleability rewrite: the contract does
 * not check s either, and the approval id is the keccak of the stored bytes).
 */
export function externalApprovalSignature(text: string): string | null {
  const trimmed = text.trim();
  const unquoted = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1).trim() : trimmed;
  if (!/^0x[0-9a-fA-F]{130}$/.test(unquoted)) return null;
  const hex = unquoted.toLowerCase();
  const v = parseInt(hex.slice(130, 132), 16);
  if (v === 27 || v === 28) return hex;
  if (v === 0 || v === 1) return hex.slice(0, 130) + (v + 27).toString(16);
  throw new Error(t('multisig.approval.badV', { v }));
}

/** `message` ending in a full stop (unchanged when it already ends a sentence). */
export function asSentence(message: string): string {
  const t = message.trim();
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

function addApprovalChecked(
  record: MultisigRecord,
  op: MultisigOperationRecord,
  text: string,
): { op: MultisigOperationRecord; added: { address: string; weight: number } } {
  if (op.status !== 'collecting') throw new Error('This operation is no longer collecting approvals.');
  refusePastedQrPart(text);
  const trimmed = text.trim();
  let approval: MultisigApproval;
  const bareSignature = externalApprovalSignature(trimmed);
  if (bareSignature !== null) {
    const signer = recoverSignerAddress(toBytes(op.request.approvalDigest), toBytes(bareSignature));
    approval = { signer, signature: bareSignature };
  } else {
    const json = extractFirstJsonObject(trimmed);
    if (json === null) throw new Error('No approval found in the text.');
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error('The approval is not valid JSON.');
    }
    const v = parsed as Record<string, unknown>;
    if (v?.type === MULTISIG_REQUEST_PAYLOAD) throw new Error('This is a signing request, not an approval.');
    if (v?.type === MULTISIG_ACCOUNT_PAYLOAD) throw new Error('This is an account record, not an approval.');
    if (v?.type === MULTISIG_APPROVAL_PAYLOAD) {
      if (v.version !== 1) throw new Error('Unsupported approval version.');
      if (v.chainId !== op.request.chainId) throw new Error('This approval is for another network.');
      if (typeof v.account !== 'string' || !sameAddress(v.account, op.request.account)) throw new Error('This approval is for another account.');
      if (typeof v.requestId !== 'string' || v.requestId.toLowerCase() !== op.requestId.toLowerCase()) {
        throw new Error('This approval is for another request (a different call or nonce).');
      }
    }
    approval = parseMultisigApproval({ signer: v.signer, signature: typeof v.signature === 'string' ? v.signature.toLowerCase() : v.signature });
  }
  const added = verifyMultisigApproval(op.request, approval, multisigConfigOf(record));
  if (sameAddress(added.address, record.localSigner)) throw new Error(MULTISIG_SUBMITTER_APPROVAL_REFUSAL);
  if (op.approvals.some((a) => sameAddress(a.signer, added.address))) {
    throw new Error(t('multisig.approval.duplicate', { address: added.address }));

  }
  const normalized = { signer: checksum(added.address), signature: approval.signature };
  return {
    op: {
      ...op,
      approvals: [...op.approvals, normalized],
      approvalIds: [...op.approvalIds, { signer: normalized.signer, approvalId: multisigApprovalId(normalized.signature) }],
    },
    added,
  };
}

/** Persists the collected approvals of an operation. */
export async function saveMultisigOperation(id: number, op: MultisigOperationRecord, store: KeyValueStore = AsyncStorage): Promise<void> {
  await mutate(store, (state) => {
    const r = state.records.find((x) => x.id === id);
    if (!r) throw new Error('This multisig is not in this wallet any more.');
    const i = r.operations.findIndex((o) => o.requestId === op.requestId);
    if (i < 0) r.operations.unshift(op);
    else r.operations[i] = op;
  });
}

export interface MultisigWeightProgress {
  /** Approvals' weight plus this wallet's signer's weight (what the operation carries when submitted). */
  weight: number;
  threshold: number;
  localWeight: number;
  approvers: { address: string; weight: number }[];
  /** The co-signer approvals' weight collected so far. */
  cosignerWeight: number;
  /** The co-signer weight the operation needs: the threshold minus this wallet's weight (at least 0). */
  cosignerNeeded: number;
  /** True when the co-signer approvals alone already meet the threshold (this wallet's signature is not needed to reach it). */
  cosignersAlone: boolean;
  ready: boolean;
}

/**
 * The weight bar's figures. DECISION (CTO, finding 2 of the 2026-10-10
 * emulator pass): this wallet's own signer still COUNTS towards the
 * threshold before it has signed, because it is the submitter and its
 * signature is certain at submission; but the screen shows the CO-SIGNER
 * weight collected against the co-signer weight still needed
 * (multisigCosignerBarLabel) and says separately that this wallet signs the
 * remaining weight when you submit (multisigLocalSignsLine), so the bar never
 * reads as if this wallet had already approved.
 */
export function multisigWeightProgress(record: MultisigRecord, op: Pick<MultisigOperationRecord, 'approvals'>): MultisigWeightProgress {
  const local = record.signers.find((s) => sameAddress(s.address, record.localSigner));
  const localWeight = local?.weight ?? 0;
  const approvers = op.approvals
    .map((a) => record.signers.find((s) => sameAddress(s.address, a.signer)))
    .filter((s): s is { address: string; weight: number } => s !== undefined);
  const cosignerWeight = approvers.reduce((sum, s) => sum + s.weight, 0);
  const weight = localWeight + cosignerWeight;
  const cosignerNeeded = Math.max(0, record.threshold - localWeight);
  return {
    weight,
    threshold: record.threshold,
    localWeight,
    approvers,
    cosignerWeight,
    cosignerNeeded,
    cosignersAlone: cosignerWeight >= record.threshold,
    ready: weight >= record.threshold,
  };
}

/**
 * The weight bar's label: co-signer weight collected versus needed, "ready"
 * once enough. When the co-signers alone already meet the threshold (so this
 * wallet's own weight is not needed to reach it) the label says so instead of
 * the misleading "weight 2 of 1 needed" (finding 4).
 */
export function multisigCosignerBarLabel(p: MultisigWeightProgress): string {
  if (p.cosignersAlone) {
    return t('multisig.bar.alone', { weight: p.cosignerWeight, threshold: p.threshold });
  }
  if (p.ready) return t('multisig.bar.ready', { weight: p.cosignerWeight, needed: p.cosignerNeeded });
  return t('multisig.bar.short', { weight: p.cosignerWeight, needed: p.cosignerNeeded, missing: p.cosignerNeeded - p.cosignerWeight });
}

/**
 * The separate line for this wallet's own signer, which signs only at
 * submission. The view omits it when the co-signers alone meet the threshold
 * (finding 4): in that case this wallet still signs as the submitter, but it
 * is not "the remaining weight" the threshold needs.
 */
export function multisigLocalSignsLine(p: MultisigWeightProgress): string {
  return t('multisig.bar.localSigns', { weight: p.localWeight });
}

/** Under the submit button while the co-signer weight is short. */
export function multisigNotReadyHint(p: MultisigWeightProgress): string {
  return t('multisig.bar.notReady', { needed: p.cosignerNeeded, weight: p.cosignerWeight });
}

/** The confirm screen's approvals sentence. */
export function multisigSubmitApprovalsLine(p: MultisigWeightProgress): string {
  return t('multisig.bar.submitLine', { weight: p.cosignerWeight, needed: p.cosignerNeeded, local: p.localWeight, total: p.weight, threshold: p.threshold });
}

export function multisigThresholdNotReached(weight: number, threshold: number): string {
  return t('multisig.bar.thresholdNotReached', { weight, threshold });
}

/**
 * The multisig confirm's balance-change preview (phase 20 item 3): the
 * operation's calls simulated with eth_simulateV1 as direct calls from the
 * multisig account (BalanceChangePreview, as the Send screen does for a
 * smart account). A multisig that is not deployed yet is simulated the same
 * way — calls from an address with no code — and the note says the
 * deployment itself is not part of the simulation.
 */
export const MULTISIG_PREVIEW_NOTE =
  'Simulated as direct calls from the multisig account. The network fee the multisig pays through the ' +
  'EntryPoint is shown separately above and is not part of this list.';

export const MULTISIG_PREVIEW_UNDEPLOYED_NOTE =
  'The multisig is not deployed yet: this operation deploys it first, which the simulation leaves out ' +
  '(deploying it moves no funds apart from the network fee).';

export function multisigPreviewNote(deployed: boolean): string {
  return deployed ? t('multisig.preview.note') : `${t('multisig.preview.note')} ${t('multisig.preview.undeployed')}`;
}

/**
 * What the multisig confirm's risk card checks: the first call's target and
 * calldata, and — when that call is exactly an ERC-20 transfer(recipient,
 * amount) — the recipient as the counterparty, as the Send screen passes it
 * for a token send (risk.ts then describes the recipient only if the target
 * is a tracked token with code; otherwise every generic warning stays).
 */
export function multisigRiskTarget(calls: readonly Call[]): { to: string; data: Uint8Array; counterparty?: string } {
  const first = calls[0];
  if (!first) throw new Error('The operation has no calls.');
  const data = first.data;
  const isTransfer =
    data.length === 68 &&
    toHex(data.slice(0, 4)).toLowerCase() === TRANSFER_SELECTOR &&
    data.slice(4, 16).every((b) => b === 0);
  if (!isTransfer || first.value !== 0n) return { to: first.to, data };
  return { to: first.to, data, counterparty: checksum(toHex(data.slice(16, 36))) };
}

/**
 * Quotes the operation for submission: re-checks the threshold locally
 * (the spec checks again when it signs), builds the multisig bundle with
 * this wallet's signer as the submitter and the collected approvals, and
 * runs the ordinary smart-account quote (prepareAaCalls: funding checks,
 * fee floor + headroom, bundler estimate with the approvals in the stub
 * signature). The quoted calls and sender must be exactly the request's.
 */
export async function prepareMultisigSubmission(params: {
  record: MultisigRecord;
  op: MultisigOperationRecord;
  nodeUrl: string;
  bundlerUrl: string;
  transportFor?: TransportFactory;
  estimateRetries?: { attempts: number; delayMs: number };
}): Promise<{ bundle: AaClientBundle; quote: AaSendQuote }> {
  const { record, op } = params;
  assertFeatureAllowed('multisig', record.chain);
  if (op.status !== 'collecting') throw new Error('This operation was already submitted or replaced. Nothing was signed.');
  const progress = multisigWeightProgress(record, op);
  if (!progress.ready) throw new Error(multisigThresholdNotReached(progress.weight, progress.threshold));
  const bundle = createMultisigAaClient({
    nodeUrl: params.nodeUrl,
    bundlerUrl: params.bundlerUrl,
    chainId: BigInt(record.chain.split(':')[1]!),
    accountId: record.id,
    account: record.address,
    config: multisigConfigOf(record),
    index: BigInt(record.index),
    submitter: record.localSigner,
    approvals: op.approvals,
    kernel: record.deployment,
    ...(params.transportFor ? { transportFor: params.transportFor } : {}),
    ...(params.estimateRetries ? { estimateRetries: params.estimateRetries } : {}),
  });
  const quote = await prepareAaCalls(bundle, record.localSigner, multisigOperationCalls(op));
  if (!sameAddress(quote.sender, record.address)) {
    throw new Error(`The quote is for ${quote.sender}, not this multisig ${record.address}. Nothing was signed.`);
  }
  if (toHex(bundle.spec.encodeCalls(quote.calls)).toLowerCase() !== op.request.callData) {
    throw new Error('The quoted calls differ from the ones the co-signers approved. Nothing was signed.');
  }
  return { bundle, quote };
}

/** What the screen's device check and signWith look like (injected so the check script can watch the order). */
export type RequireAuth = (prompt: string) => Promise<{ ok: true } | { ok: false; message: string }>;
export type SignWith = <T>(chainId: string, expectAddress: string, fn: (account: DerivedAccount) => Promise<T>) => Promise<T>;

/** Thrown when the device check is cancelled; nothing was signed. */
export class MultisigAuthCancelledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MultisigAuthCancelledError';
  }
}

/**
 * Submits a quoted multisig operation in the order every smart-account
 * confirm uses: the network checks of the quote first
 * (checkAaQuoteBeforeApproval: already used, fee floor), then the device
 * check (requireAuth), and only then signWith with this wallet's signer as
 * the expected address — the key exists only inside signWith — and sendAa,
 * whose spec re-verifies every approval against the final operation.
 * Marks the operation submitted with its userOpHash.
 */
export async function submitMultisigWithGate(params: {
  record: MultisigRecord;
  op: MultisigOperationRecord;
  bundle: AaClientBundle;
  quote: AaSendQuote;
  requireAuth: RequireAuth;
  signWith: SignWith;
  store?: KeyValueStore;
}): Promise<{ userOpHash: string }> {
  const { record, op, bundle, quote } = params;
  assertFeatureAllowed('multisig', record.chain);
  await checkAaQuoteBeforeApproval(bundle.bundler, quote);
  const auth = await params.requireAuth(
    `Approve submitting this multisig operation (${multisigWeightProgress(record, op).weight} of weight ${record.threshold})`,
  );
  if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);
  const { userOpHash } = await params.signWith(EVM_CHAIN_ID, record.localSigner, (signer) => sendAa(bundle, signer, quote, { kind: 'multisig' }));
  await mutate(params.store ?? AsyncStorage, (state) => {
    const r = state.records.find((x) => x.id === record.id);
    const o = r?.operations.find((x) => x.requestId === op.requestId);
    if (o) {
      o.status = 'submitted';
      o.userOpHash = userOpHash;
      o.deploys = quote.deployed === false;
    }
  });
  return { userOpHash };
}

/**
 * Records an operation's outcome from its receipt; a successful deploying
 * operation also marks the account deployed. The collected signatures are
 * dropped once the operation is final (their ids stay in the history).
 */
export async function recordMultisigOutcome(
  id: number,
  requestId: string,
  outcome: { success: boolean | null; txHash: string | null },
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  await mutate(store, (state) => {
    const r = state.records.find((x) => x.id === id);
    const o = r?.operations.find((x) => x.requestId === requestId);
    if (!r || !o) return;
    if (outcome.success === null) return;
    o.status = outcome.success ? 'succeeded' : 'failed';
    if (outcome.txHash) o.txHash = outcome.txHash;
    o.approvals = [];
    if (outcome.success && o.deploys) {
      r.deployed = {
        deployed: true,
        ...(o.userOpHash ? { userOpHash: o.userOpHash } : {}),
        ...(outcome.txHash ? { txHash: outcome.txHash } : {}),
      };
    }
  });
}

// ---------------------------------------------------------------------------
// The mirror: this wallet as a co-signer of someone else's request
// ---------------------------------------------------------------------------

export interface ParsedMultisigRequest {
  request: MultisigSigningRequest;
  facts: MultisigAccountFacts;
  config: MultisigConfig;
  chain: string;
  calls: Call[];
}

/**
 * Reads a signing request from pasted, scanned or file text and verifies
 * everything it can locally: the engine re-derives the request's hashes
 * (parseMultisigSigningRequest), the account facts produce exactly the
 * request's account address with the pinned deployment and validator, and
 * the listed calls re-encode to exactly the request's callData — so the
 * calls a co-signer is shown are the calls the signature commits to.
 */
export function parseMultisigRequestPayload(text: string): ParsedMultisigRequest {
  refusePastedQrPart(text);
  const json = extractFirstJsonObject(text);
  if (json === null) throw new Error('No multisig signing request found in the text.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('The signing request is not valid JSON.');
  }
  const v = parsed as Record<string, unknown>;
  if (v?.type === MULTISIG_APPROVAL_PAYLOAD) throw new Error('This is a co-signer’s approval, not a signing request. Add it on the submitting phone.');
  if (v?.type === MULTISIG_ACCOUNT_PAYLOAD) throw new Error('This is an account record, not a signing request.');
  if (v?.type !== MULTISIG_REQUEST_PAYLOAD) throw new Error('This is not a Shiba Wallet multisig signing request.');
  if (v.version !== 1) throw new Error('Unsupported signing request version.');
  const request = parseMultisigSigningRequest(v.request);
  const { facts, config, chain } = parseMultisigAccountFacts(v.account);
  if (facts.chainId !== request.chainId) throw new Error('The request and its account are on different networks.');
  if (!sameAddress(facts.account, request.account)) throw new Error('The request is for a different account than its account details.');
  if (!sameAddress(facts.weightedValidator, request.weightedValidator)) throw new Error('The request names a different signer module than its account.');
  if (!Array.isArray(v.calls) || v.calls.length === 0) throw new Error('The request lists no calls.');
  const callJson = v.calls.map(reviveCall);
  if (callJson.some((c) => c === null)) throw new Error('A call in the request is malformed.');
  const calls = callsOf(callJson as MultisigCallJson[]);
  if (toHex(encodeKernelExecute(calls)).toLowerCase() !== request.callData) {
    throw new Error('The listed calls do not match the request’s call data. Nothing can be approved.');
  }
  return { request, facts, config, chain, calls };
}

export interface MultisigCosignReview extends ParsedMultisigRequest {
  /** This wallet's signer (the active account) and its weight. */
  signer: { address: string; weight: number };
  networkLabel: string;
  /** Plain sentences for each call, made by this wallet from the calls. */
  described: string[];
  exposureLine: string;
  /** The record on this phone for the same account, if any. */
  knownRecord: MultisigRecord | null;
  warnings: string[];
}

/**
 * Prepares the co-signer review of a request for the ACTIVE account. Refuses
 * a request for another network than the active one, a network where
 * multisigs are not allowed, and an active account that is not a signer
 * (naming the account of this wallet that is, if any). Never reads a key.
 */
export function reviewMultisigRequestAsCosigner(
  text: string,
  ctx: {
    activeChain: string;
    activeAddress: string | null;
    ownAccounts: readonly OwnAccount[];
    records: readonly MultisigRecord[];
    nativeSymbol: string;
    tokens?: readonly KnownToken[];
  },
): MultisigCosignReview {
  const parsed = parseMultisigRequestPayload(text);
  const network = evmProfileByCaip2(parsed.chain)?.label ?? parsed.chain;
  if (parsed.chain !== ctx.activeChain) {
    const active = evmProfileByCaip2(ctx.activeChain)?.label ?? ctx.activeChain;
    throw new Error(t('multisig.cosign.otherNetwork', { network, active }));
  }
  assertFeatureAllowed('multisig', parsed.chain);
  const signerEntry = ctx.activeAddress ? parsed.config.signers.find((s) => sameAddress(s.address, ctx.activeAddress)) : undefined;
  if (!signerEntry) {
    const other = ctx.ownAccounts.find((a) => parsed.config.signers.some((s) => sameAddress(s.address, a.address)));
    throw new Error(
      other
        ? t('multisig.cosign.otherAccount', { name: other.name, address: other.address })
        : t('multisig.cosign.noSigner'),
    );
  }
  const knownRecord = ctx.records.find((r) => r.chain === parsed.chain && sameAddress(r.address, parsed.request.account)) ?? null;
  const warnings: string[] = [];
  if (knownRecord) {
    const same =
      knownRecord.threshold === parsed.config.threshold &&
      knownRecord.signers.length === parsed.config.signers.length &&
      knownRecord.signers.every((s) => parsed.config.signers.some((p) => sameAddress(p.address, s.address) && p.weight === s.weight));
    if (!same) warnings.push(t('multisig.cosign.setDiffers'));
  } else {
    warnings.push(t('multisig.cosign.notInWallet'));
  }
  return {
    ...parsed,
    signer: { address: checksum(signerEntry.address), weight: signerEntry.weight },
    networkLabel: network,
    described: parsed.calls.map((c) => describeMultisigCall(c, ctx.nativeSymbol, ctx.tokens ?? [])),
    exposureLine: multisigExposureLine(parsed.config, signerEntry.address),
    knownRecord,
    warnings,
  };
}

/** The approval signature for a reviewed request, made with the signer signWith hands in. */
export function approveMultisigAsCosigner(review: MultisigCosignReview, signer: DerivedAccount): { approval: MultisigApproval; payload: string } {
  if (!sameAddress(signer.address, review.signer.address)) {
    throw new Error(`This approval must come from ${review.signer.address}; refusing ${signer.address}. Nothing was signed.`);
  }
  const approval = approveMultisigRequest(review.request, signer);
  // Self-check: the signature recovers to this signer and is valid for the set.
  const verified = verifyMultisigApproval(review.request, approval, review.config);
  if (!sameAddress(verified.address, review.signer.address)) throw new Error('The approval did not verify. Nothing was shared.');
  return { approval, payload: encodeMultisigApprovalPayload(review.request, approval) };
}

/**
 * The co-signer approval in the order the guardian side uses: the device
 * check first (requireAuth), then signWith with the active account as the
 * expected address — the key exists only inside signWith. A cancelled check
 * signs nothing.
 */
export async function cosignWithGate(params: {
  review: MultisigCosignReview;
  requireAuth: RequireAuth;
  signWith: SignWith;
  store?: KeyValueStore;
  now?: () => number;
}): Promise<{ approval: MultisigApproval; payload: string; recorded: boolean }> {
  assertFeatureAllowed('multisig', params.review.chain);
  const auth = await params.requireAuth('Approve this multisig operation as a co-signer');
  if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);
  const out = await params.signWith(EVM_CHAIN_ID, params.review.signer.address, async (signer) =>
    approveMultisigAsCosigner(params.review, signer),
  );
  // This phone's History records the approval (phase 20 item 3), only after
  // the signature exists. Best effort: a damaged store never withholds an
  // approval that was already made.
  let recorded = false;
  try {
    await recordMultisigCosignerApproval(params.review, (params.now ?? Date.now)(), params.store ?? AsyncStorage);
    recorded = true;
  } catch {
    recorded = false;
  }
  return { ...out, recorded };
}

/** The approval payload's QR value, or null when it would not fit one code. */
export function multisigQrValue(payload: string): string | null {
  return utf8Length(payload) <= QR_MAX_BYTES ? payload : null;
}

// ---------------------------------------------------------------------------
// QR codes in parts (phase 19 item 1)
// ---------------------------------------------------------------------------

/**
 * Largest QR code the multisig screens show as ONE code, in UTF-8 bytes:
 * the byte-mode capacity of a version-20 QR code (97 × 97 modules) at
 * error-correction level L, which the screens use (PayloadQr, ecl "L"), from
 * the capacity table of the `qrcode` 1.5.4 encoder that
 * react-native-qrcode-svg 6.3.26 renders with (qrcode/lib/core/version.js
 * getCapacity(20, L, BYTE) = 858; version 25 holds 1,273, version 30 1,732,
 * version 40 2,953). A real signing request is 1,447 to 2,173 bytes
 * (2-of-3 to 10 signers, native or token transfer), which needs versions 26
 * to 32: at the screens' 300-point code that is about 2.3 to 2.5 points per
 * module, read by another phone's camera from a screen. Version 20 gives
 * about 3.1 points per module. The limit is a JUDGEMENT for reliable
 * phone-to-phone scanning, not a figure from a standard; larger payloads are
 * shown as several codes (splitMultisigQrParts).
 */
export const MULTISIG_QR_PART_MAX_BYTES = 858;

/** The prefix of one part of a multi-part multisig QR code: "SW-MS:<n>/<total>:<chunk>". */
export const MULTISIG_QR_PART_PREFIX = 'SW-MS:';

/**
 * Most parts one payload is split into. 20 parts hold about 16 KiB, far
 * above any request the screens build; anything larger is offered as a file
 * or text only.
 */
export const MULTISIG_QR_MAX_PARTS = 20;

const QR_PART = /^SW-MS:([1-9][0-9]?)\/([1-9][0-9]?):([\s\S]+)$/;

/**
 * The QR codes for a payload: the payload itself as ONE code when it fits
 * MULTISIG_QR_PART_MAX_BYTES (unchanged, so a single code is still plain
 * JSON or a bare signature), otherwise 2 to MULTISIG_QR_MAX_PARTS codes
 * "SW-MS:<n>/<total>:<chunk>" whose chunks, joined in order, are exactly the
 * payload. Chunks are cut between code points (never inside a character) and
 * are as even as possible; every part, prefix included, fits
 * MULTISIG_QR_PART_MAX_BYTES. Returns null for an empty payload or one that
 * needs more than MULTISIG_QR_MAX_PARTS parts.
 */
export function splitMultisigQrParts(payload: string): string[] | null {
  if (payload.length === 0) return null;
  const bytes = utf8Length(payload);
  if (bytes <= MULTISIG_QR_PART_MAX_BYTES) return [payload];
  // The longest prefix is "SW-MS:20/20:" (12 bytes); every chunk gets the room left by it.
  const budget = MULTISIG_QR_PART_MAX_BYTES - utf8Length(`${MULTISIG_QR_PART_PREFIX}${MULTISIG_QR_MAX_PARTS}/${MULTISIG_QR_MAX_PARTS}:`);
  const total = Math.ceil(bytes / budget);
  if (total > MULTISIG_QR_MAX_PARTS) return null;
  const chunks = cutByBytes(payload, Math.ceil(bytes / total));
  // Multi-byte characters can leave a remainder after `total` even chunks; fall back to full chunks.
  const finalChunks = chunks.length === total ? chunks : cutByBytes(payload, budget);
  if (finalChunks.length > MULTISIG_QR_MAX_PARTS) return null;
  const parts = finalChunks.map((c, i) => `${MULTISIG_QR_PART_PREFIX}${i + 1}/${finalChunks.length}:${c}`);
  if (parts.some((part) => utf8Length(part) > MULTISIG_QR_PART_MAX_BYTES)) return null;
  return parts;
}

/** Cuts `text` into chunks of at most `maxBytes` UTF-8 bytes, between code points. */
function cutByBytes(text: string, maxBytes: number): string[] {
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of text) {
    const n = utf8Length(ch);
    if (size + n > maxBytes && current !== '') {
      out.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  if (current !== '') out.push(current);
  return out;
}

/** The parts read so far of a multi-part code (index n − 1 holds part n). */
export interface MultisigQrScan {
  total: number;
  parts: (string | null)[];
}

export type MultisigQrScanResult =
  | { kind: 'complete'; text: string }
  | { kind: 'partial'; scan: MultisigQrScan; received: number; total: number; repeated: boolean };

/**
 * Takes one scanned QR text. A code that is not a part ("SW-MS:…") is a
 * whole payload and is returned as complete — but only when no multi-part
 * code is being read. A part is checked (part number 1 to total, total 2 to
 * MULTISIG_QR_MAX_PARTS, a non-empty chunk), must have the same total as
 * the parts read before it, and must not contradict a part already read
 * (the same part scanned twice is fine). When every part is in, the joined
 * text is returned as complete.
 *
 * Nothing here trusts the content: the caller hands a complete text to the
 * same parser as pasted text (parseMultisigRequestPayload /
 * addMultisigApproval / parseMultisigAccountImport), which re-derives the
 * request's hashes, the account address and the call data, and verifies an
 * approval's signer. Parts of two different codes that happen to share a
 * total and fill each other's gaps join into text those checks refuse.
 */
export function acceptMultisigQrScan(scan: MultisigQrScan | null, data: string): MultisigQrScanResult {
  const text = data.trim();
  const received = scan ? scan.parts.filter((x) => x !== null).length : 0;
  if (!text.startsWith(MULTISIG_QR_PART_PREFIX)) {
    if (scan && received > 0) {
      throw new Error(t('multisig.qr.otherCode', { received, total: scan.total }));
    }
    if (text === '') throw new Error('The QR code was empty.');
    return { kind: 'complete', text };
  }
  const m = QR_PART.exec(text);
  const n = m ? Number(m[1]) : NaN;
  const total = m ? Number(m[2]) : NaN;
  if (!m || total < 2 || total > MULTISIG_QR_MAX_PARTS || n > total) {
    throw new Error('This QR code looks like part of a Shiba Wallet multisig code, but it is damaged. Scan it again.');
  }
  const chunk = m[3]!;
  if (scan && received > 0 && scan.total !== total) {
    throw new Error(t('multisig.qr.otherTotal', { total, current: scan.total }));
  }
  const parts = scan && received > 0 ? [...scan.parts] : new Array<string | null>(total).fill(null);
  const previous = parts[n - 1];
  if (previous !== null && previous !== undefined && previous !== chunk) {
    throw new Error(t('multisig.qr.partDiffers', { n }));
  }
  const repeated = previous === chunk;
  parts[n - 1] = chunk;
  const have = parts.filter((x) => x !== null).length;
  if (have === total) return { kind: 'complete', text: parts.join('') };
  return { kind: 'partial', scan: { total, parts }, received: have, total, repeated };
}

/** The scanner's progress line between parts. */
export function multisigQrProgressLine(received: number, total: number, repeated = false): string {
  const missing = total - received;
  const line = missing === 1 ? t('multisig.qr.progressOne', { received, total, missing }) : t('multisig.qr.progress', { received, total, missing });
  return repeated ? `${t('multisig.qr.alreadyRead')} ${line}` : line;
}

/** The caption under one code of a multi-part QR. */
export function multisigQrPartCaption(caption: string, index: number, total: number): string {
  return total > 1 ? t('multisig.qr.partCaption', { caption, n: index + 1, total }) : caption;
}

/** The sentence above a multi-part QR code. */
export function multisigQrPagedNote(total: number): string {
  return t('multisig.qr.paged', { total });
}

/** Shown when a payload is too large even for the parts (never for the payloads the screens build). */
export const MULTISIG_QR_TOO_LARGE = 'Too large for QR codes — use Share, Copy or Save as file instead.';

/**
 * Refuses one part of a multi-part QR code pasted (or read by a scanner that
 * does not join parts) where a whole payload is expected.
 */
function refusePastedQrPart(text: string): void {
  const m = QR_PART.exec(text.trim());
  if (m) {
    throw new Error(t('multisig.qr.pastedPart', { n: m[1]!, total: m[2]! }));
  }
}

/** Scan button titles and the sentences next to them (Multisig screen). */
export const MULTISIG_SCAN_REQUEST_TITLE = 'Scan a request';
export const MULTISIG_SCAN_APPROVAL_TITLE = 'Scan an approval';
export const MULTISIG_SCAN_RECORD_TITLE = 'Scan a record';
export const MULTISIG_SCAN_NEXT_TITLE = 'Scan the next part';
export const MULTISIG_SCAN_START_OVER_TITLE = 'Start over';
export const MULTISIG_SCAN_REQUEST_RATIONALE =
  'Point the camera at the signing request QR code on the submitter’s phone. A request in several parts is read one part at a time.';
export const MULTISIG_SCAN_APPROVAL_RATIONALE =
  'Point the camera at the approval QR code on the co-signer’s phone, or at a signature QR code from another wallet.';
export const MULTISIG_SCAN_RECORD_RATIONALE =
  'Point the camera at the multisig record QR code on the other signer’s phone. A record in several parts is read one part at a time.';
/** Under the request scan button (co-signer side). */
export const MULTISIG_SCAN_REQUEST_NOTE =
  'A scanned request is checked exactly like pasted text: the wallet recomputes the account address, the call data ' +
  'and the request id from what it read, and you still see every call in full before anything is signed.';
/** Under the record scan button (adding a multisig from another signer's record). */
export const MULTISIG_SCAN_RECORD_NOTE =
  'A scanned record is checked exactly like pasted text: the account address must follow from its signer set, ' +
  'and one of your recovery-phrase accounts must be a signer.';
/** Under the approval scan button (submitting side). */
export const MULTISIG_SCAN_APPROVAL_NOTE =
  'A scanned approval is checked exactly like pasted text: its signature must recover to a signer of this multisig ' +
  'for this exact request (these calls at this nonce), or it is refused.';

// ---------------------------------------------------------------------------
// Files (export through the share sheet, import through the document picker)
// ---------------------------------------------------------------------------

/** Sub-directory of the app's cache directory that holds multisig export files while they are shared. */
export const MULTISIG_EXPORT_DIRECTORY = 'multisig-export';
/** Largest multisig file the import accepts (records and requests are a few kilobytes). */
export const MULTISIG_FILE_MAX_BYTES = 64 * 1024;

const FILE_CHAIN_LABELS: Readonly<Record<string, string>> = {
  'eip155:1': 'ethereum',
  'eip155:11155111': 'sepolia',
  'eip155:84532': 'base-sepolia',
  'eip155:421614': 'arbitrum-sepolia',
  'eip155:560048': 'hoodi',
  'eip155:11155420': 'op-sepolia',
};

export const MULTISIG_FILE_NAME_PATTERN =
  /^shiba-multisig-(account|request|approval)_[a-z0-9-]+_0x[0-9a-fA-F]{4}-[0-9a-fA-F]{4}_[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$/;

/**
 * "shiba-multisig-request_sepolia_0xD927-8c57_2026-10-10.json": kind,
 * network, the account's short form and the UTC date, the same rule as the
 * recovery-record files (recovery.ts recordExportFileName).
 */
export function multisigExportFileName(
  kind: 'account' | 'request' | 'approval',
  chain: string,
  account: string,
  date: Date = new Date(),
): string {
  const label = FILE_CHAIN_LABELS[chain] ?? chain.replace(':', '-');
  const a = checksum(account);
  const name = `shiba-multisig-${kind}_${label}_${a.slice(0, 6)}-${a.slice(-4)}_${date.toISOString().slice(0, 10)}.json`;
  if (!MULTISIG_FILE_NAME_PATTERN.test(name)) throw new Error(`Unexpected export file name ${name}`);
  return name;
}

/**
 * Checks a picked file before its text goes to the strict parsers: a .json
 * name or the application/json type, at most MULTISIG_FILE_MAX_BYTES, and
 * exactly one JSON object (an optional byte-order mark and surrounding
 * whitespace allowed). Returns the text.
 */
export function multisigFileText(
  text: string,
  info: { name?: string | null; size?: number | null; mimeType?: string | null } = {},
): string {
  const named = typeof info.name === 'string' && info.name.toLowerCase().endsWith('.json');
  const typed = typeof info.mimeType === 'string' && info.mimeType.toLowerCase().split(';')[0]!.trim() === 'application/json';
  if (!named && !typed) throw new Error('Choose a .json file exported by Shiba Wallet.');
  if ((typeof info.size === 'number' && info.size > MULTISIG_FILE_MAX_BYTES) || utf8Length(text) > MULTISIG_FILE_MAX_BYTES) {
    throw new Error(t('multisig.file.tooLarge', { kib: MULTISIG_FILE_MAX_BYTES / 1024 }));
  }
  const body = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim();
  if (body === '' || extractFirstJsonObject(body) !== body) {
    throw new Error('This file must contain exactly one JSON object and nothing else.');
  }
  return body;
}

/** The MIME type and Apple uniform type of a multisig file (the same as the recovery record's). */
export const MULTISIG_FILE_MIME_TYPE = 'application/json';
export const MULTISIG_FILE_UTI = 'public.json';

/**
 * The exact text "Save as file (.json)" writes: the payload itself,
 * unchanged, after checking that it is one JSON object of a multisig type
 * (an account record, a signing request or an approval). The open path
 * (multisigFileText, then the kind's parser) reads this text back byte for
 * byte (scripts/check-multisig.mjs writes it to a real file and reads it
 * back).
 */
export function multisigFileContents(payload: string): string {
  const json = extractFirstJsonObject(payload);
  if (json === null || json !== payload) throw new Error('Only a multisig record, request or approval can be saved as a file.');
  let type: unknown;
  try {
    type = (JSON.parse(json) as { type?: unknown }).type;
  } catch {
    throw new Error('Only a multisig record, request or approval can be saved as a file.');
  }
  if (type !== MULTISIG_ACCOUNT_PAYLOAD && type !== MULTISIG_REQUEST_PAYLOAD && type !== MULTISIG_APPROVAL_PAYLOAD) {
    throw new Error('Only a multisig record, request or approval can be saved as a file.');
  }
  return payload;
}

/**
 * The sentence for a picked file that was refused (by multisigFileText or by
 * the kind's parser): "This file was not accepted. <reason>." — the reason is
 * the checker's own words as a sentence; nothing from the file is echoed.
 */
export function multisigFileRefusal(e: unknown): string {
  const reason = e instanceof Error ? e.message : String(e);
  // A reason that is a table entry (the file checks' fixed sentences) is shown in the chosen language.
  return t('multisig.file.refused', { reason: localize(asSentence(reason)) });
}

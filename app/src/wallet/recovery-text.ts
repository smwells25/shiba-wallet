/**
 * The guardian flows' sentences that are shown on screen only (phase 29 item 5, slice p29-M): the MANDATORY
 * exposure warning, the status line of a recovery proposal, and formatDuration, which both use. They are built
 * through the string table, so a Spanish screen shows them in Spanish; in English each is exactly the text
 * wallet/recovery.ts built before (scripts/check-i18n.mjs replays the cases of
 * scripts/fixtures/i18n-p29m-golden.json, recorded from commit 2598fe4).
 *
 * They live apart from ./recovery.ts so that module does not import the accessor at all: what it shares or stores
 * (the recovery request and approval payloads, their share texts, the recovery record) stays English in every
 * language. ./recovery.ts re-exports everything here, so callers import from it as before.
 *
 * Pure: no React, no react-native import; explicit .ts extensions for Node's type stripping (the check suites).
 */
import {
  guardianSignatureExposure,
  type GuardianSignatureExposure,
  type KernelGuardian,
  type KernelGuardianSet,
  type RecoveryProposalState,
} from '@shiba-wallet/chains-evm';
import { t } from '../i18n/index.ts';

/** Durations up to 72 hours in hours and minutes ("48 h", "1 h 5 min"), longer ones in days ("7 d", "3 d 4 h"). */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 s';
  const s = Math.floor(seconds);
  if (s > 72 * 3_600) {
    const d = Math.floor(s / 86_400);
    const h = Math.floor((s % 86_400) / 3_600);
    return h > 0 ? `${d} d ${h} h` : `${d} d`;
  }
  const h = Math.floor(s / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

export interface GuardianExposureText {
  exposure: GuardianSignatureExposure;
  /** The mandatory warning (design note wording, with the computed number). */
  signing: string;
  /** Guardians who can sign messages alone (weight at least half the threshold). */
  soloSigners: KernelGuardian[];
  /** Extra sentence when signing needs fewer guardians than recovery. */
  weaker: string | null;
  /** What recovery itself needs, and the delay / veto. */
  recovery: string;
}

/**
 * The MANDATORY exposure warning, from the engine's guardianSignatureExposure
 * (finding 3). Wording per the engine's app design note: "N guardians
 * together — or one, if a guardian holds at least half the threshold weight
 * — can sign messages as this account immediately, with no delay and no
 * veto".
 */
export function describeGuardianExposure(
  set: KernelGuardianSet,
  labelFor?: (address: string) => string | null,
): GuardianExposureText {
  const exposure = guardianSignatureExposure(set);
  const n = exposure.signatureMinimumGuardians;
  const r = exposure.recoveryMinimumGuardians;
  const total = set.guardians.reduce((sum, g) => sum + g.weight, 0);
  const soloSigners = set.guardians.filter((g) => 2 * g.weight >= set.threshold);
  const name = (g: KernelGuardian) => {
    const label = labelFor?.(g.address) ?? null;
    return label ? `${label} (${g.address})` : g.address;
  };
  // Through the string table (phase 29 item 5, slice p29-M; in English exactly the sentences built here before).
  // The names (a label the user typed and the full address), the counts, the weights and the delay go in as they are.
  const signing =
    n === 1
      ? t('recovery.exposure.signingOneGuardian', { names: soloSigners.map(name).join(', ') })
      : t('recovery.exposure.signingGuardiansTogether', { count: n });
  // Signing needs fewer guardians than recovery here (n < r, and n is at least 1), so r is at least 2 and the
  // sentence is always plural.
  const weaker = exposure.weakerThanThreshold ? t('recovery.exposure.weakerThanRecovery', { count: r }) : null;
  const needs = t(r === 1 ? 'recovery.exposure.needsOneGuardian' : 'recovery.exposure.needsGuardians', {
    count: r,
    threshold: set.threshold,
    total,
  });
  const recovery = `${needs} ${
    set.delaySeconds > 0
      ? t('recovery.exposure.delayThenVeto', { delay: formatDuration(set.delaySeconds) })
      : t('recovery.exposure.noDelayNoVeto')
  }`;
  return { exposure, signing, soloSigners, weaker, recovery };
}

/** Plain status of one proposal; `now` in unix seconds. */
export function proposalStatusText(state: RecoveryProposalState, threshold: number | null, now: number): string {
  // Through the string table (slice p29-M; in English exactly the lines built here before). Shown on screen only.
  switch (state.status) {
    case 'ongoing':
      return threshold !== null
        ? t('recovery.proposal.pendingOfThreshold', { weight: state.approvedWeight, threshold })
        : t('recovery.proposal.pendingWeightOnly', { weight: state.approvedWeight });
    case 'approved':
      return state.validAfter > now
        ? t('recovery.proposal.approvedDelayRunning', { delay: formatDuration(state.validAfter - now), validAfter: state.validAfter })
        : t('recovery.proposal.approvedDelayPassed');
    case 'rejected':
      return t('recovery.proposal.vetoedNeverExecutes');
    case 'executed':
      return t('recovery.proposal.executedFinished');
  }
}

/** The status line of a proposal whose state could not be read; the error's own text goes in as it is. */
export function proposalStatusUnknownText(error: string): string {
  return t('upgrade.statusUnknown', { error });
}

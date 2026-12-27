/**
 * The last step of "Wipe wallet from this device" (Settings → Danger zone):
 * the owner's device check, then the wipe.
 *
 * Settings shows two confirmations first (the dialog that names what the
 * wipe deletes, then "Are you absolutely sure?"). Every way through those
 * dialogs ends here, and this is the only caller of the wallet's wipe in
 * Settings. The wipe runs only after the device check passed; a cancelled
 * or failed check calls nothing but `refused`, so nothing stored is removed
 * or written and the user stays where they were.
 *
 * Plain TypeScript with no React or React Native import, so the check
 * scripts load it under Node's type stripping and run it with stand-ins for
 * the device check and the wipe (scripts/check-wipe-check.mjs).
 */
import type { ApprovalTarget } from '../../wallet/storage.ts';

/**
 * The target handed to the device check (wallet/biometric.ts
 * requireLocalAuth). 'none' opens no secret: the key vault returns at once
 * without reading or writing anything, and the check is the device's own
 * prompt (biometrics, with the device passcode after failed attempts). With
 * the default target the vault would open the recovery phrase, or the
 * active imported key, and could first move a phrase into protected storage
 * (a write) on the way; none of that has a use when everything is about to
 * be deleted, and the wipe must stay possible when the protected copy can
 * no longer be opened. It also makes the prompt the same in either wallet
 * of the duress design (docs/DURESS_WALLET.md, section 1.2, rules 1 and 5).
 */
export const WIPE_CHECK_TARGET: ApprovalTarget = Object.freeze({ kind: 'none' });

/** What the device check answers (the shape of wallet/biometric.ts LocalAuthOutcome). */
export type WipeCheckOutcome = { ok: true; gated: boolean } | { ok: false; message: string };

/** The effects of the last step, passed in by Settings. */
export interface WipeSteps {
  /** The owner's device check, asked with the wipe's own reason sentence. */
  requireAuth: (reason: string) => Promise<WipeCheckOutcome>;
  /** The wipe itself (the wallet context's wipe). Called only after a passed check. */
  wipe: () => Promise<void>;
  /** Tells the user that the check did not pass and nothing was removed. */
  refused: (message: string) => void;
}

export type WipeStepResult = 'wiped' | 'refused';

/**
 * Asks the device check with `reason`, then wipes only when it passed. A
 * check that is cancelled or fails calls `refused` with its message and
 * returns 'refused' without calling `wipe`. A check that throws rejects,
 * and `wipe` is not called either.
 *
 * On a device where requireLocalAuth shows no prompt (no biometric hardware,
 * or none enrolled) it answers { ok: true, gated: false }, and the wipe
 * goes ahead, as a send does there: the wipe must stay possible for a user
 * whose device offers no check.
 */
export async function wipeAfterDeviceCheck(reason: string, steps: WipeSteps): Promise<WipeStepResult> {
  const auth = await steps.requireAuth(reason);
  if (!auth.ok) {
    steps.refused(auth.message);
    return 'refused';
  }
  await steps.wipe();
  return 'wiped';
}

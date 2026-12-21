// Two small pieces of slice p32-6e (see README.md in this folder) that the
// runner uses and the offline check tests. Plain Node, no third-party code, no
// demonstration import.
//
//  - compareWalletRequests: what the wallet was asked to sign when the
//    community agent carried a purchase, against what it was asked when Scout
//    carried the same purchase, compared byte for byte.
//  - checkClone: whether the community agent's clone is at the pinned commit
//    with a clean tree, read with git (no network).

import { execFileSync } from 'node:child_process';

/** The commit of the community agent this slice runs (the commit phase 30 pinned). */
export const PINNED_COMMIT = '91b685682f37190755e04694a8317497c130fefa';

/**
 * One wallet request as it is recorded for the comparison: the JSON-RPC method
 * and the params exactly as they were handed to the wallet, as JSON text.
 */
export function recordOf({ method, params }) {
  return { method, params: JSON.stringify(params) };
}

/**
 * Compares the wallet requests of two runs of the same order, purpose by
 * purpose ("approve": the typed data to sign; "pay": the calls to send).
 * Answers { same, rows }, one row per purpose, with `same` true only when
 * both runs asked exactly one request of that purpose and the method and the
 * params' JSON text are equal to the byte. A purpose missing from either run,
 * asked twice, or with any difference, makes `same` false.
 *
 * @param {Record<string, { method: string, params: string }[]>} scout requests by purpose, from Scout's run
 * @param {Record<string, { method: string, params: string }[]>} community requests by purpose, from the community agent's run
 * @param {string[]} purposes the purposes that must be compared
 */
export function compareWalletRequests(scout, community, purposes = ['approve', 'pay']) {
  const rows = purposes.map((purpose) => {
    const a = scout?.[purpose] ?? [];
    const b = community?.[purpose] ?? [];
    if (a.length !== 1 || b.length !== 1) {
      return { purpose, same: false, why: `Scout's run asked ${a.length} and the community agent's run ${b.length} request(s) of this purpose; one each was expected.` };
    }
    if (a[0].method !== b[0].method) return { purpose, same: false, why: `the methods differ: ${a[0].method} and ${b[0].method}` };
    const left = Buffer.from(a[0].params, 'utf8');
    const right = Buffer.from(b[0].params, 'utf8');
    if (!left.equals(right)) {
      let at = 0;
      while (at < left.length && at < right.length && left[at] === right[at]) at += 1;
      return { purpose, same: false, why: `the params differ from byte ${at} (${left.length} and ${right.length} bytes)`, scout: a[0], community: b[0] };
    }
    return { purpose, same: true, method: a[0].method, bytes: left.length };
  });
  return { same: rows.every((r) => r.same), rows };
}

/**
 * Reads the clone's commit and whether its tree is clean, including ignored
 * files (`git status --porcelain --ignored` prints nothing). Answers
 * { ok, head, clean, reason, readAt }; ok only when the commit is the pinned
 * one and the tree is clean. readAt is process.hrtime.bigint() taken after git
 * answered, so that a caller can show that a reading was made after some
 * event (the runner: after the agent's process ended).
 */
export function checkClone(dir, pinned = PINNED_COMMIT) {
  let head;
  let status;
  try {
    head = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    status = execFileSync('git', ['-C', dir, 'status', '--porcelain', '--ignored'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    return { ok: false, head: null, clean: false, reason: `git could not read ${dir}: ${String(error.message).split('\n')[0]}`, readAt: process.hrtime.bigint() };
  }
  const readAt = process.hrtime.bigint();
  const clean = status === '';
  if (head !== pinned) return { ok: false, head, clean, reason: `the clone is at ${head}, not at the pinned commit ${pinned}`, readAt };
  if (!clean) return { ok: false, head, clean, reason: `the clone's tree is not clean (${status.split('\n').filter(Boolean).length} line(s) from git status --porcelain --ignored)`, readAt };
  return { ok: true, head, clean, reason: null, readAt };
}

import { t } from '../../i18n/index';
import { HANDLE_DURATION_DAYS, formatUsdc } from '../../wallet/handle';
import { sourcePhrase, type PayingSource } from '../../wallet/source-phrase';
import type { Job } from './handle-flow';

/**
 * The summary sentence of a Wallet handle confirm, in the app's language, one
 * template per kind of step:
 *
 *   prepare        a regular account's transaction "{index} of {count}", or a
 *                  smart account's one operation (no position)
 *   register       the name, the days and the exact USDC the registrar takes
 *                  (the stored record's total, as the call line writes it)
 *   renewApprove   the exact USDC the registrar may take for the renewal
 *   renew          the name, the days and the exact USDC of the renewal
 *   reverse, subname, targetReverse, revoke   what the record or the
 *                  approval becomes
 *
 * Amounts are written by formatUsdc, with all six decimal places of USDC.
 * Pure: it reads only the job, the paying account it is given and the string
 * table. It throws for a register step without its record and a renewal step
 * without its plan, which the hook never builds.
 */
export function handleSummary({ job, source }: { job: Pick<Job, 'kind' | 'name' | 'position' | 'record' | 'renewal'>; source: PayingSource }): string {
  const from = sourcePhrase(source);
  switch (job.kind) {
    case 'prepare':
      return job.position
        ? t('confirm.summary.handle.prepare', { name: job.name, index: job.position.index, count: job.position.count, source: from })
        : t('confirm.summary.handle.prepareSmart', { name: job.name, source: from });
    case 'register':
      if (!job.record) throw new Error('A Wallet handle register step without its record');
      return t('confirm.summary.handle.register', { name: job.record.name, days: HANDLE_DURATION_DAYS, amount: formatUsdc(BigInt(job.record.total)), source: from });
    case 'renewApprove':
      if (!job.renewal) throw new Error('A Wallet handle renewal step without its plan');
      return t('confirm.summary.handle.renewApprove', { amount: formatUsdc(job.renewal.plan.total), source: from });
    case 'renew':
      if (!job.renewal) throw new Error('A Wallet handle renewal step without its plan');
      return t('confirm.summary.handle.renew', { name: job.renewal.plan.name, days: HANDLE_DURATION_DAYS, amount: formatUsdc(job.renewal.plan.total), source: from });
    case 'reverse':
      return t('confirm.summary.handle.reverse', { name: job.name });
    case 'subname':
      return t('confirm.summary.handle.subname', { name: job.name });
    case 'targetReverse':
      return t('confirm.summary.handle.targetReverse', { name: job.name });
    case 'revoke':
      return t('confirm.summary.handle.revoke');
  }
}

/**
 * The indexes, in `job.lines`, of the call lines that give the ENS registrar
 * an allowance of USDC: the approval of a regular account's second prepare
 * transaction; the second call of a smart account's prepare operation (the
 * order of handleCallLines in wallet/handle.ts: the resolver, the approval,
 * the commitment); the renewal's approval, alone on a regular account's first
 * renewal step and first in a smart account's renewal batch. A revoke sets the
 * allowance to zero and gives none.
 */
export function approvalLineIndexes(job: Pick<Job, 'kind' | 'path' | 'prepareIndex'>): number[] {
  if (job.kind === 'prepare') return job.path === 'eoa' ? (job.prepareIndex === 1 ? [0] : []) : [1];
  if (job.kind === 'renewApprove') return [0];
  if (job.kind === 'renew' && job.path === 'aa') return [0];
  return [];
}

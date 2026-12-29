import { t } from '../../i18n/index';
import { formatLending, type LendingPlan } from '../../wallet/lending';
import { sourcePhrase, type PayingSource } from '../../wallet/source-phrase';

/**
 * The summary sentence of a Lend confirm, in the app's language: what the
 * press does, with the exact amount, the network and the account the funds
 * leave or go to. The amount is written as the confirm's amount row writes it
 * (formatLending, every decimal place of the asset, with its symbol), never
 * shortened.
 *
 *   approve   the exact approval of the asset for Aave's Pool (step 1 of 2)
 *   confirm   the supply, the withdrawal, or the withdrawal of everything
 *
 * Pure: it reads only what it is given and the string table. `network` is the
 * label of the network badge; `source` is the paying account.
 */
export function lendSummary({
  step,
  plan,
  network,
  source,
}: {
  step: 'approve' | 'confirm';
  plan: Pick<LendingPlan, 'action' | 'quote' | 'approval' | 'deployment'>;
  network: string;
  source: PayingSource;
}): string {
  const from = sourcePhrase(source);
  const d = plan.deployment;
  if (step === 'approve') {
    const approval = plan.approval;
    if (!approval) throw new Error('A Lend approval step without an approval');
    return t('confirm.summary.lend.approve', { amount: formatLending(approval.amount, d), symbol: approval.symbol, source: from, network });
  }
  const amount = `${formatLending(plan.quote.amount, d)} ${d.asset.symbol}`;
  if (plan.action.kind === 'supply') return t('confirm.summary.lend.supply', { amount, network, source: from });
  if (plan.quote.all) return t('confirm.summary.lend.withdrawAll', { symbol: d.asset.symbol, amount, network, source: from });
  return t('confirm.summary.lend.withdraw', { amount, network, source: from });
}

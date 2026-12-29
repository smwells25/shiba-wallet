import { localize, t } from '../../i18n/index';
import { formatUnits } from '../../wallet/balances';
import { stakingActionLabel, type StakingPlan } from '../../wallet/staking';
import { sourcePhrase, type PayingSource } from '../../wallet/source-phrase';

/**
 * The summary sentence of a Staking confirm, in the app's language.
 *
 *   approve   the exact token approval for the staking contract (step 1 of 2):
 *             the contract by its label as the screen shows it, the amount
 *             with every decimal place (as the screen's exact18 writes it)
 *   action    the action as its button and the device prompt name it
 *             (stakingActionLabel, whose amounts are written in full), on the
 *             network, from the paying account
 *
 * Pure: it reads only what it is given and the string table. `network` is the
 * label of the network badge; `nativeSymbol` the network's symbol as the
 * screen shows it; `source` is the paying account.
 */
export function stakingSummary({
  step,
  plan,
  network,
  nativeSymbol,
  source,
}: {
  step: 'approve' | 'action';
  plan: Pick<StakingPlan, 'action' | 'approval' | 'contractLabel'>;
  network: string;
  nativeSymbol: string;
  source: PayingSource;
}): string {
  const from = sourcePhrase(source);
  if (step === 'approve') {
    const approval = plan.approval;
    if (!approval) throw new Error('A Staking approval step without an approval');
    return t('confirm.summary.staking.approve', {
      contract: localize(plan.contractLabel),
      amount: formatUnits(approval.amount, 18, 18),
      symbol: approval.symbol,
      source: from,
      network,
    });
  }
  return t('confirm.summary.staking.action', { action: stakingActionLabel(plan.action, nativeSymbol), network, source: from });
}

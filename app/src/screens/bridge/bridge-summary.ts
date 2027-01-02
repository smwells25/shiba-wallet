import { t } from '../../i18n/index';
import { formatUnits } from '../../wallet/balances';
import { bridgeAssetDecimals, bridgeAssetLabel, type BridgePlan } from '../../wallet/bridge';
import { sourcePhrase, type PayingSource } from '../../wallet/source-phrase';

/**
 * The summary sentence of a Bridge confirm, in the app's language.
 *
 *   approve   the exact USDC approval for Circle's TokenMessengerV2 (the
 *             regular account's step 1 of 2): the amount approved, from the
 *             paying account, on the sending network
 *   send      the transfer itself (test ETH through Stargate, or the USDC burn
 *             through Circle CCTP, from either account): the amount sent, from
 *             the paying account, on the sending network, to the receiving
 *             network, through the provider as the plan names it
 *
 * Amounts are written with every decimal place of their asset (formatUnits
 * with the asset's decimals, as the device prompt and the "You send" line
 * write them), then the asset's name. Pure: it reads only what it is given
 * and the string table. The sending network is the plan's source network,
 * where its calls are signed, as the route's header names it; it is the
 * network of the badge except on a confirm left open while the active
 * network changed in Settings, where the badge already names the new network.
 * `source` is the paying account. It throws for an approval step whose plan
 * has no approval, which the screen never draws.
 */
export function bridgeSummary({
  step,
  plan,
  source,
}: {
  step: 'approve' | 'send';
  plan: Pick<BridgePlan, 'quote' | 'asset' | 'nativeSymbol' | 'sourceLabel' | 'destinationLabel' | 'providerLabel' | 'approval'>;
  source: PayingSource;
}): string {
  const from = sourcePhrase(source);
  const network = plan.sourceLabel;
  const decimals = bridgeAssetDecimals(plan.asset);
  const written = (amount: bigint) => `${formatUnits(amount, decimals, decimals)} ${bridgeAssetLabel(plan.asset, plan.nativeSymbol)}`;
  if (step === 'approve') {
    if (!plan.approval) throw new Error('A Bridge approval step without an approval');
    return t('confirm.summary.bridge.approve', { amount: written(plan.approval.amount), source: from, network });
  }
  return t('confirm.summary.bridge.send', {
    amount: written(plan.quote.amountIn),
    source: from,
    network,
    destination: plan.destinationLabel,
    provider: plan.providerLabel,
  });
}

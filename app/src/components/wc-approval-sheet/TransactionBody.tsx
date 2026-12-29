// A transaction request (eth_sendTransaction) of a connection made with the
// regular account, on the connected-app approval sheet.

import { ActivityIndicator, Text, View } from 'react-native';
import { Button, WarningBox } from '../../components';
import { BalanceChangePreview } from '../BalanceChangePreview';
import { RiskWarnings } from '../RiskWarnings';
import { SpendingPolicyNotice } from '../SpendingPolicyViews';
import type { EvmChainProfile } from '../../config/evm-chain';
import type { Theme } from '../../theme';
import { formatUnits } from '../../wallet/balances';
import { dappCallRiskTarget } from '../../wallet/risk';
import { wcOpStackFeeLines, type ParsedWcRequest } from '../../wallet/walletconnect';
import { t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { NetworkBadge } from '../../ui/NetworkBadge';
import { networkBadgeLooks } from '../../ui/network-badge-looks';
import { SimulationOverride } from '../../ui/SimulationOverride';
import { consentSwitchLooks } from '../../ui/consent-switch-looks';
import { styles } from './styles';
import { Field, TxFields } from './parts';
import { ApprovalFooter, ApprovalFrame, ApproveButton, type ApprovalFrameSlots } from './frame';
import type { TxQuoteState } from '../../wallet/wc-approval';

/** Transaction request (EOA session) — the same confirm presentation as the Send screen. */
export function TransactionBody({
  frame,
  parsed,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  txQuote,
  overrideSimulation,
  setOverrideSimulation,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  parsed: ParsedWcRequest;
  dappName: string;
  /** The account that would sign ("Account 2 (0x6Fac…b9C0)"). */
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  /** Active EVM chain profile (badge, amount labels, testnet state). */
  evmChain: EvmChainProfile;
  txQuote: TxQuoteState | null;
  overrideSimulation: boolean;
  setOverrideSimulation: (v: boolean) => void;
  /**
   * True while the WalletConnect Verify risk switch is required and off, or while the whole request has
   * not been on screen since it opened or last changed (wallet/approval-reach.ts).
   */
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const quoteReady = txQuote?.status === 'ready';
  const simulationFailed = quoteReady && !txQuote.quote.simulation.ok;
  const approveBlocked = !quoteReady || (simulationFailed && !overrideSimulation);
  // OP-stack networks: the layer 1 data fee reserve inside fee/total, shown
  // as its own line like the Send screen does.
  const opStackLines = quoteReady
    ? wcOpStackFeeLines(txQuote.quote.opStack, (wei) => `${formatUnits(wei, 18, 18)} ${evmChain.displaySymbol}`)
    : null;
  return (
    <ApprovalFrame frame={frame} title={tx('Transaction request')}>
      <NetworkBadge look={networkBadgeLooks.banner} label={evmChain.testnet ? evmChain.label : 'Ethereum'} testnet={evmChain.testnet} theme={theme} />
      <Field label="From dApp" value={dappName} theme={theme} />
      {accountLabel ? <Field label="Sending account" value={accountLabel} theme={theme} /> : null}
      {parsed.kind === 'transaction' ? (
        <TxFields tx={parsed.tx} evmChain={evmChain} theme={theme} />
      ) : null}
      {txQuote?.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Fetching fee quote and simulating…</T>
          </Text>
        </View>
      ) : null}
      {txQuote?.status === 'error' ? <WarningBox>{txQuote.message}</WarningBox> : null}
      {quoteReady ? (
        <>
          {txQuote.note ? (
            <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.textMuted }]}>
              {txQuote.note}
            </Text>
          ) : null}
          <Field
            label="Max network fee"
            value={`${formatUnits(txQuote.quote.fee, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          {opStackLines ? (
            <>
              {opStackLines.rows.map((row) => (
                <Field key={row.label} label={row.label} value={row.value} theme={theme} />
              ))}
              <Text style={[styles.hint, { color: theme.textMuted }]}>{opStackLines.note}</Text>
            </>
          ) : null}
          <Field
            label="Total (worst case)"
            value={`${formatUnits(txQuote.quote.total, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          <BalanceChangePreview
            url={txQuote.url}
            request={{
              from: txQuote.from,
              to: txQuote.quote.to,
              value: txQuote.quote.amount,
              ...(txQuote.quote.data ? { data: txQuote.quote.data } : {}),
            }}
          />
          {/* Slice p32-1j: for a plain transfer(recipient, amount) call, the recipient too (dappCallRiskTarget). */}
          <RiskWarnings
            url={txQuote.url}
            wallet={txQuote.from}
            {...dappCallRiskTarget({ to: txQuote.quote.to, value: txQuote.quote.amount, data: txQuote.quote.data })}
            transfersSubmittedByOthers={false}
          />
          <SpendingPolicyNotice owner={txQuote.from} quote={txQuote.quote} from={txQuote.from} />
          {txQuote.quote.simulation.ok ? (
            <Text style={[styles.simulationOk, { color: theme.success }]}>
              <T>Pre-flight simulation passed (eth_call).</T>
            </Text>
          ) : (
            <>
              <WarningBox>
                {t('wc.tx.simFailed', { reason: txQuote.quote.simulation.ok === false ? txQuote.quote.simulation.reason : '' })}
              </WarningBox>
              <SimulationOverride
                look={consentSwitchLooks.standard}
                theme={theme}
                value={overrideSimulation}
                onValueChange={setOverrideSimulation}
                accessibilityLabel={t('send.anyway')}
              />
            </>
          )}
        </>
      ) : null}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title="Approve & send" onPress={onApprove} disabled={approveBlocked || approveLocked} />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

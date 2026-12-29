// A transaction or a batch (ERC-5792 wallet_sendCalls) of a smart-account
// connection on the connected-app approval sheet, quoted as one
// UserOperation.

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Button, WarningBox } from '../../components';
import { BalanceChangePreview } from '../BalanceChangePreview';
import { AaDepositNote } from '../AaDepositNote';
import { RiskWarnings } from '../RiskWarnings';
import { SpendingPolicyNotice } from '../SpendingPolicyViews';
import type { EvmChainProfile } from '../../config/evm-chain';
import type { Theme } from '../../theme';
import { formatUnits } from '../../wallet/balances';
import { usePrefs } from '../../wallet/PrefsContext';
import { listTokens } from '../../wallet/tokens';
import { startApprovalClock } from '../../wallet/approval-clock';
import type { TrackedTokenRef } from '../../wallet/typed-data-summary';
import {
  annotateSendCalls,
  hasSendCallsAnnotators,
  type SendCallsAnnotation,
  type WcConnectionRef,
} from '../../wallet/wc-extensions';
import { dappCallRiskTarget } from '../../wallet/risk';
import type { ParsedWcRequest, WcSmartBinding, WcTxParams } from '../../wallet/walletconnect';
import { t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { NetworkBadge } from '../../ui/NetworkBadge';
import { networkBadgeLooks } from '../../ui/network-badge-looks';
import { styles } from './styles';
import { Field, TxFields } from './parts';
import { ApprovalFooter, ApprovalFrame, ApproveButton, type ApprovalFrameSlots } from './frame';
import type { TxQuoteState } from '../../wallet/wc-approval';

/**
 * The lines of the wallet_sendCalls annotators (wallet/wc-extensions.ts),
 * nothing when none is registered or none has anything to say.
 *
 * Where: directly under the account rows, above the calls, the fee, the
 * simulation and the risk warnings. The sheet's scroll view is keyed by the
 * request, so every request opens scrolled to the top and the line is on
 * screen when the sheet opens. The buttons stay in the footer below the
 * scrolling content (slice p32-1k), and Approve can be pressed only once the
 * whole content, this line included, has been on screen since the request
 * opened or last changed (wallet/approval-reach.ts).
 *
 * Informational only: what an annotator returns is shown as text and read
 * by nothing else. The time is read again every five seconds
 * (wallet/approval-clock.ts), so a line about an expiry changes while the
 * sheet is open.
 */
function SendCallsAnnotations({
  calls,
  topic,
  chain,
  account,
  owner,
  evmChain,
  theme,
}: {
  calls: readonly WcTxParams[];
  topic: string;
  chain: string;
  account: string;
  owner: string | null;
  evmChain: EvmChainProfile;
  theme: Theme;
}) {
  const { hideAmounts } = usePrefs();
  const active = hasSendCallsAnnotators();
  const [tracked, setTracked] = useState<TrackedTokenRef[]>([]);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    listTokens(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setTracked(list);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [active, evmChain.caip2]);

  useEffect(() => {
    if (!active) return;
    return startApprovalClock((ms) => setNowSec(Math.floor(ms / 1000)));
  }, [active]);

  const lines: SendCallsAnnotation[] = useMemo(
    () =>
      active
        ? annotateSendCalls({
            calls: [...calls],
            connection: { topic, chain, account, owner },
            nowSec,
            trackedTokens: tracked,
            hidden: hideAmounts,
          })
        : [],
    [active, calls, topic, chain, account, owner, nowSec, tracked, hideAmounts],
  );
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((line, i) =>
        line.tone === 'warning' ? (
          <WarningBox key={`${i}-${line.text}`}>{line.text}</WarningBox>
        ) : (
          <View key={`${i}-${line.text}`} style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.hint, { color: theme.text }]}>{line.text}</Text>
          </View>
        ),
      )}
    </>
  );
}

/**
 * Smart-account transaction / ERC-5792 batch approval: every call listed,
 * the bundler-estimated fee, deployment state, the batch simulated as the
 * smart account in the balance-change preview. The bundler estimate is the
 * gate: approval is possible only once it succeeded.
 */
export function SmartAccountTxBody({
  frame,
  parsed,
  smart,
  connection,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  txQuote,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  parsed: ParsedWcRequest;
  smart: WcSmartBinding | null;
  /** The request's connection, for the wallet_sendCalls annotators. */
  connection: WcConnectionRef;
  dappName: string;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  evmChain: EvmChainProfile;
  txQuote: TxQuoteState | null;
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  useI18n();
  const txs: WcTxParams[] =
    parsed.kind === 'calls' ? parsed.batch.calls : parsed.kind === 'transaction' ? [parsed.tx] : [];
  const batch = parsed.kind === 'calls';
  const ready = txQuote?.status === 'ready-aa' ? txQuote : null;
  return (
    <ApprovalFrame frame={frame} title={batch ? t(txs.length === 1 ? 'wc.batch.titleOne' : 'wc.batch.titleMany', { count: txs.length }) : tx('Transaction request')}>
      <NetworkBadge look={networkBadgeLooks.banner} label={evmChain.testnet ? evmChain.label : 'Ethereum'} testnet={evmChain.testnet} theme={theme} />
      <Field label="From dApp" value={dappName} theme={theme} />
      {smart ? (
        <>
          <Field label="Sending smart account" value={smart.address} monoValue theme={theme} />
          {accountLabel ? <Field label="Owner (signs)" value={accountLabel} theme={theme} /> : null}
        </>
      ) : null}
      {parsed.kind === 'calls' ? (
        <SendCallsAnnotations
          calls={parsed.batch.calls}
          topic={connection.topic}
          chain={connection.chain}
          account={connection.account}
          owner={connection.owner}
          evmChain={evmChain}
          theme={theme}
        />
      ) : null}
      {batch ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t(txs.length === 1 ? 'wc.batch.askedOne' : 'wc.batch.askedMany', {
            count: txs.length,
            atomic: parsed.kind === 'calls' && parsed.batch.atomicRequired ? t('wc.batch.atomic') : '',
            ignored:
              parsed.kind === 'calls' && parsed.batch.ignoredCapabilities.length > 0
                ? t('wc.batch.ignoredCaps', { caps: parsed.batch.ignoredCapabilities.join(', ') })
                : '',
          })}
        </Text>
      ) : null}
      {txs.map((tx, i) => (
        <TxFields
          key={`${i}-${tx.to}`}
          tx={tx}
          evmChain={evmChain}
          theme={theme}
          {...(batch ? { index: { n: i + 1, of: txs.length } } : {})}
        />
      ))}
      {txQuote?.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Asking the bundler to estimate the operation…</T>
          </Text>
        </View>
      ) : null}
      {txQuote?.status === 'error' ? <WarningBox>{txQuote.message}</WarningBox> : null}
      {ready ? (
        <>
          <Field
            label="Deployment"
            value={ready.quote.deployed ? tx('Already deployed') : tx('Will deploy with this operation')}
            theme={theme}
          />
          {!ready.quote.deployed && ready.quote.accountType === 'kernel-v3.3' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('aa.kernelNote.alchemy')}</Text>
          ) : null}
          <Field
            label={ready.quote.sponsored ? tx('Network fee') : tx('Max network fee (bundler estimate)')}
            value={
              ready.quote.sponsored
                ? tx('Sponsored — the smart account pays 0')
                : `${formatUnits(ready.quote.fee, 18, 18)} ${evmChain.displaySymbol}`
            }
            theme={theme}
          />
          <Field
            label="Total from the smart account (worst case)"
            value={`${formatUnits(ready.quote.total, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          <Field
            label="Smart account balance"
            value={`${formatUnits(ready.quote.senderBalance, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          <AaDepositNote
            fee={ready.quote.fee}
            deposit={ready.quote.deposit}
            sponsored={ready.quote.sponsored}
            symbol={evmChain.displaySymbol}
          />
          <BalanceChangePreview
            url={ready.url}
            request={{
              from: ready.quote.sender,
              to: ready.quote.calls[0]!.to,
              value: ready.quote.calls[0]!.value,
              data: ready.quote.calls[0]!.data,
            }}
            batch={ready.quote.calls.map((c) => ({
              from: ready.quote.sender,
              to: c.to,
              value: c.value,
              data: c.data,
            }))}
            note={ready.quote.calls.length > 1 ? t('preview.aaBatch.note') : t('preview.aaNote')}
          />
          <RiskWarnings
            url={ready.url}
            wallet={ready.quote.sender}
            {...dappCallRiskTarget(ready.quote.calls[0]!)}
            transfersSubmittedByOthers={true}
          />
          <SpendingPolicyNotice owner={ready.owner} quote={ready.quote} from={ready.owner} />
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).</T>
          </Text>
          {!batch ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>The dApp expects a transaction hash, so after approving the wallet waits (up to
              two minutes) for the bundler to include the operation.</T>
            </Text>
          ) : null}
        </>
      ) : null}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title={batch ? 'Approve & send batch' : 'Approve & send'} onPress={onApprove} disabled={!ready || approveLocked} />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

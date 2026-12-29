// A connection request (a WalletConnect proposal) on the connected-app
// approval sheet.

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { Button, WarningBox } from '../../components';
import type { Theme } from '../../theme';
import { aaAccountTypeLabel } from '../../wallet/aa';
import {
  WC_SUPPORTED_METHODS,
  decideProposal,
  smartAccountMethodsFor,
  describeChain,
  type WcProposalSummary,
} from '../../wallet/walletconnect';
import { t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { styles } from './styles';
import { Field } from './parts';
import { ApprovalFooter, ApprovalFrame, ApproveButton, type ApprovalFrameSlots } from './frame';
import type { SmartAccountOption, ConnectAs } from '../../wallet/wc-approval';

export function ProposalBody({
  frame,
  event,
  summary,
  address,
  accountLabel,
  theme,
  busy,
  activeChain,
  smartOption,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  event: { id: number; params: unknown };
  summary: WcProposalSummary;
  address: string | null;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  /** CAIP-2 id of the active EVM chain (mainnet or Sepolia test mode). */
  activeChain: string;
  smartOption: () => Promise<SmartAccountOption | null>;
  /**
   * True while the WalletConnect Verify risk switch is required and off, or while the whole request has
   * not been on screen since it opened or last changed (slice p32-1k, wallet/approval-reach.ts).
   */
  approveLocked: boolean;
  onApprove: (connectAs: ConnectAs) => void;
  onReject: () => void;
}) {
  // Smart-account choice (phase 7 item 3): offered only when a verified AA
  // configuration exists for the active chain. undefined = still resolving.
  const [smart, setSmart] = useState<SmartAccountOption | null | undefined>(undefined);
  const [smartError, setSmartError] = useState<string | null>(null);
  const [connectAs, setConnectAs] = useState<ConnectAs>('eoa');
  useEffect(() => {
    let cancelled = false;
    smartOption().then(
      (option) => {
        if (!cancelled) setSmart(option);
      },
      (e) => {
        if (!cancelled) {
          setSmart(null);
          setSmartError(e instanceof Error ? e.message : String(e));
        }
      },
    );
    return () => {
      cancelled = true;
    };
    // smartOption is a useCallback in WalletConnectContext over the active
    // account and chain, so it changes exactly when the smart-account answer
    // can change; event.id, activeChain and address re-resolve it for a new
    // proposal or a switch while the sheet is open.
  }, [event.id, activeChain, address, smartOption]);
  const asSmart = connectAs === 'smart' && smart;
  // Recomputed against the CURRENT active chain, so the sheet always shows
  // what approving would actually do right now.
  const decision = useMemo(
    () =>
      asSmart
        ? decideProposal(event.params, smart.address, activeChain, smartAccountMethodsFor(smart.accountType))
        : decideProposal(event.params, address ?? '', activeChain, WC_SUPPORTED_METHODS),
    [event, address, activeChain, asSmart, smart],
  );
  return (
    <ApprovalFrame frame={frame} title={tx('Connection request')}>
      <Field label="dApp" value={summary.name} theme={theme} />
      {summary.url ? <Field label="URL" value={summary.url} theme={theme} /> : null}
      {summary.description ? (
        <Field label="Description" value={summary.description} theme={theme} />
      ) : null}
      <Field
        label="Requested chains"
        value={
          [...summary.requiredChains, ...summary.optionalChains].join(', ') || tx('none specified')
        }
        theme={theme}
      />
      <Field
        label="Requested methods"
        value={summary.methods.join(', ') || tx('none specified')}
        theme={theme}
      />
      {smart === undefined ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>Checking for a smart account…</T></Text>
      ) : smart ? (
        <>
          <Text accessibilityLabel={tx('Connect as')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Connect as</T></Text>
          <Button
            title={connectAs === 'eoa' ? '✓ Regular account (EOA)' : 'Regular account (EOA)'}
            variant={connectAs === 'eoa' ? 'primary' : 'secondary'}
            onPress={() => setConnectAs('eoa')}
            disabled={busy}
          />
          <Button
            title={
              connectAs === 'smart'
                ? `✓ ${t('wc.proposal.smartChoice', { type: aaAccountTypeLabel(smart.accountType) })}`
                : t('wc.proposal.smartChoice', { type: aaAccountTypeLabel(smart.accountType) })
            }
            variant={connectAs === 'smart' ? 'primary' : 'secondary'}
            onPress={() => setConnectAs('smart')}
            disabled={busy}
          />
          {connectAs === 'smart' ? (
            <>
              <Field label="Smart account address" value={smart.address} monoValue theme={theme} />
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                <T>The dApp sees the smart account (it may not be deployed yet — that is fine; it deploys with its first transaction). Transactions and batches (ERC-5792) run as UserOperations paid from the smart account.</T>{' '}
                {smart.signsMessages
                  ? tx('Messages and logins are signed with ERC-1271 by the smart account (ERC-6492-wrapped while it is not deployed); dApps that only accept plain account signatures will reject them.')
                  : ''}
              </Text>
              {!smart.signsMessages ? (
                <WarningBox>
                  This smart account type (SimpleAccount) cannot sign messages: it has no
                  ERC-1271 support. Logins (sign-in with Ethereum) and every message or
                  typed-data signature request from this dApp will be refused. Connect with
                  the regular account if the dApp needs signatures.
                </WarningBox>
              ) : null}
            </>
          ) : null}
        </>
      ) : smartError ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('wc.proposal.smartUnavailable', { error: smartError })}
        </Text>
      ) : null}
      {decision.ok ? (
        <>
          <Field label="Will connect on" value={describeChain(activeChain)} theme={theme} />
          {asSmart ? (
            <Field
              label="Will connect"
              value={accountLabel ? t('wc.proposal.willConnectSmartOwner', { address: smart.address, owner: accountLabel }) : t('wc.proposal.willConnectSmart', { address: smart.address })}
              theme={theme}
            />
          ) : accountLabel ? (
            <Field label="Will connect account" value={accountLabel} theme={theme} />
          ) : null}
          {decision.droppedChains.length > 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {t('wc.proposal.alsoOffered', { chains: decision.droppedChains.map(describeChain).join(', ') })}
            </Text>
          ) : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Approving shares this account&apos;s Ethereum address with this dApp and
            lets it send signature and transaction requests. The connection
            stays bound to this account: while another account is active, its
            requests are declined. Every request still needs your explicit
            approval here — nothing is ever signed automatically.</T>
          </Text>
        </>
      ) : (
        <WarningBox>{decision.reason}</WarningBox>
      )}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : decision.ok ? (
          <>
            <ApproveButton
              frame={frame}
              title="Approve connection"
              onPress={() => onApprove(asSmart ? 'smart' : 'eoa')}
              disabled={smart === undefined || approveLocked}
            />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        ) : (
          <Button title="Decline" variant="secondary" onPress={onReject} />
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

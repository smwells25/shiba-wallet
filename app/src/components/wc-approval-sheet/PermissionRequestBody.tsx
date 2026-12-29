// A permission request (ERC-7715 wallet_requestExecutionPermissions) of a
// Kernel smart-account connection on the connected-app approval sheet.

import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import type { SessionKeyGrant } from '@shiba-wallet/chains-evm';
import { Button, WarningBox } from '../../components';
import { AaDepositNote } from '../AaDepositNote';
import { GrantReview } from '../SessionGrantViews';
import type { EvmChainProfile } from '../../config/evm-chain';
import type { Theme } from '../../theme';
import { formatUnits } from '../../wallet/balances';
import { SESSION_EXPIRY_PRESETS, erc7715ReviewWarnings, narrowGrant } from '../../wallet/sessions';
import type { ParsedWcRequest, WcSmartBinding } from '../../wallet/walletconnect';
import { localize, t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { NetworkBadge } from '../../ui/NetworkBadge';
import { networkBadgeLooks } from '../../ui/network-badge-looks';
import { styles } from './styles';
import { Field } from './parts';
import { ApprovalFooter, ApprovalFrame, ApproveButton, type ApprovalFrameSlots } from './frame';
import type { TxQuoteState } from '../../wallet/wc-approval';

/**
 * ERC-7715 wallet_requestExecutionPermissions approval (phase 8 item 2): the
 * SAME plain-language grant review as the Sessions screen, the dApp's name,
 * the honest ERC-7710 limitation, narrowing only when the dApp set
 * isAdjustmentAllowed (otherwise: grant exactly as shown, or decline), and
 * the explicit install quoted through the bundler like any smart-account
 * operation.
 */
export function PermissionRequestBody({
  frame,
  parsed,
  smart,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  txQuote,
  grant,
  setGrant,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  parsed: Extract<ParsedWcRequest, { kind: 'permissions' }>;
  smart: WcSmartBinding | null;
  dappName: string;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  evmChain: EvmChainProfile;
  txQuote: TxQuoteState | null;
  grant: SessionKeyGrant;
  setGrant: (grant: SessionKeyGrant) => void;
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  useI18n();
  const requested = parsed.grant;
  const [keep, setKeep] = useState<boolean[]>(() => requested.calls.map(() => true));
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const ready = txQuote?.status === 'ready-permission' ? txQuote : null;
  // Read once per sheet (lazy initializer keeps render pure).
  const [nowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const shorter = SESSION_EXPIRY_PRESETS.filter((p) => nowSeconds + p.seconds < requested.validUntil);
  const apply = (next: { keep?: boolean[]; validUntil?: number }) => {
    try {
      const k = next.keep ?? keep;
      const narrowed = narrowGrant(requested, { keep: k, validUntil: next.validUntil ?? grant.validUntil });
      setKeep(k);
      setAdjustError(null);
      setGrant(narrowed);
    } catch (e) {
      setAdjustError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <ApprovalFrame frame={frame} title={tx('Session permission request')}>
      <NetworkBadge look={networkBadgeLooks.banner} label={evmChain.testnet ? evmChain.label : 'Ethereum'} testnet={evmChain.testnet} theme={theme} />
      <Field label="From dApp" value={dappName} theme={theme} />
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {t('wc.perm.asks', { dapp: dappName, key: grant.sessionKey })}
      </Text>
      {smart ? <Field label="Smart account" value={smart.address} monoValue theme={theme} /> : null}
      {accountLabel ? <Field label="Owner (signs the install)" value={accountLabel} theme={theme} /> : null}
      <WarningBox>{t('wc.perm.erc7715Note')}</WarningBox>
      <GrantReview
        grant={grant}
        account={smart?.address ?? ''}
        symbol={evmChain.displaySymbol}
        sessionKeyHolder={dappName}
        permissionId={ready ? `0x${[...ready.install.permissionId].map((b) => b.toString(16).padStart(2, '0')).join('')}` : null}
      />
      {/* Slice p31-2: what a dApp's grant does not limit (always the total
          amount), recomputed for the narrowed grant; the fee-budget line
          needs the install's quoted fee per gas. */}
      {erc7715ReviewWarnings(grant, {
        symbol: evmChain.displaySymbol,
        maxFeePerGas: ready ? ready.quote.maxFeePerGas : null,
      }).map((line) => (
        <WarningBox key={line}>{line}</WarningBox>
      ))}
      {parsed.isAdjustmentAllowed ? (
        <>
          <Text accessibilityLabel={tx('Narrow this grant (optional)')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Narrow this grant (optional)</T></Text>
          {requested.calls.map((c, i) => (
            <Button
              key={`k${i}`}
              title={t(keep[i] ? 'wc.perm.keepCall' : 'wc.perm.dropCall', { n: i + 1, target: `${c.target.slice(0, 6)}…${c.target.slice(-4)}` })}
              variant={keep[i] ? 'primary' : 'secondary'}
              onPress={() => apply({ keep: keep.map((v, j) => (j === i ? !v : v)) })}
              disabled={busy}
            />
          ))}
          <Button
            title={grant.validUntil === requested.validUntil ? '✓ Expiry as requested' : 'Expiry as requested'}
            variant={grant.validUntil === requested.validUntil ? 'primary' : 'secondary'}
            onPress={() => apply({ validUntil: requested.validUntil })}
            disabled={busy}
          />
          {shorter.map((p) => (
            <Button
              key={p.seconds}
              title={t('wc.perm.expireIn', { period: localize(p.label) })}
              variant="secondary"
              onPress={() => apply({ validUntil: Math.floor(Date.now() / 1000) + p.seconds })}
              disabled={busy}
            />
          ))}
          {adjustError ? <WarningBox>{adjustError}</WarningBox> : null}
        </>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The dApp does not allow changes (isAdjustmentAllowed is false): grant exactly what is shown,
          or decline.</T>
        </Text>
      )}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('sessions.installMode')}</Text>
      {!evmChain.testnet ? <WarningBox>{t('sessions.audit')}</WarningBox> : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>You can revoke this session at any time in Settings → Session keys. The wallet answers the dApp
        only after the install is included on-chain (up to two minutes).</T>
      </Text>
      {txQuote?.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the account and asking the bundler…</T></Text>
        </View>
      ) : null}
      {txQuote?.status === 'error' ? <WarningBox>{txQuote.message}</WarningBox> : null}
      {ready ? (
        <>
          <Field
            label={ready.quote.sponsored ? tx('Network fee') : tx('Max network fee (bundler estimate)')}
            value={
              ready.quote.sponsored
                ? tx('Sponsored — the smart account pays 0')
                : `${formatUnits(ready.quote.fee, 18, 18)} ${evmChain.displaySymbol}`
            }
            theme={theme}
          />
          <AaDepositNote
            fee={ready.quote.fee}
            deposit={ready.quote.deposit}
            sponsored={ready.quote.sponsored}
            symbol={evmChain.displaySymbol}
          />
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the install).</T>
          </Text>
        </>
      ) : null}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title="Grant & install" onPress={onApprove} disabled={!ready || approveLocked} />
            <Button title="Decline" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

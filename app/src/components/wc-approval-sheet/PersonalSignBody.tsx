// A personal_sign request (EIP-191), and the summary card of a sign-in with
// Ethereum (EIP-4361), on the connected-app approval sheet.

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Button, WarningBox } from '../../components';
import type { Theme } from '../../theme';
import { spokenRowLabel } from '../../a11y';
import { startApprovalClock } from '../../wallet/approval-clock';
import {
  siweSheetState,
  type SiweSheetState,
  type ParsedWcRequest,
  type WcSmartBinding,
  type WcDappIdentity,
} from '../../wallet/walletconnect';
import { t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { typeScale } from '../../theme-tokens';
import { styles, mono } from './styles';
import { Field, SigningAccountRows, SmartSigningNote, PasskeySignerChoice } from './parts';
import { ApprovalFooter, ApprovalFrame, ApproveButton, type ApprovalFrameSlots } from './frame';
import type { MessageSigner } from '../../wallet/wc-approval';

/**
 * personal_sign approval (EIP-191). When the message is a Sign-In with
 * Ethereum (EIP-4361) request, a summary card with the site, account,
 * chain, statement, URI, nonce, times and resources comes first, with
 * warnings for a domain that does not match the requesting origin, a
 * different account or chain, an expired or not-yet-valid sign-in, and a
 * message that only imitates the format (logic in wallet/siwe.ts and
 * walletconnect.ts siweSheetState). Informational only: the exact message
 * stays below, the digest and the signing path are unchanged, and the Sign
 * button is never disabled by the card.
 */
export function PersonalSignBody({
  frame,
  item,
  parsed,
  smart,
  dappName,
  accountLabel,
  theme,
  busy,
  messageSigner,
  setMessageSigner,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  item: { address: string; chain: string; identity?: WcDappIdentity };
  parsed: Extract<ParsedWcRequest, { kind: 'personal_sign' }>;
  smart: WcSmartBinding | null;
  dappName: string;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  messageSigner: MessageSigner;
  setMessageSigner: (signer: MessageSigner) => void;
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  // The time is read again while the request is shown (wallet/approval-clock.ts),
  // so the relative times and the expired and not-yet-valid warnings stay true.
  // It changes only what the card shows: the identity gate that can lock the
  // Sign button comes from item.identity, computed when the request was queued.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => startApprovalClock(setNowMs), []);
  const siwe: SiweSheetState = useMemo(
    () => siweSheetState({ parsed, identity: item.identity, address: item.address, chain: item.chain, smart }, nowMs),
    [parsed, item.identity, item.address, item.chain, smart, nowMs],
  );
  return (
    <ApprovalFrame frame={frame} title={siwe.kind === 'siwe' ? siwe.summary.title : tx('Sign message')}>
      <Field label="From dApp" value={dappName} theme={theme} />
      <SigningAccountRows smart={smart} accountLabel={accountLabel} messageSigner={messageSigner} theme={theme} />
      {siwe.kind === 'siwe' ? <SiweSummaryCard state={siwe} theme={theme} /> : null}
      {siwe.kind === 'malformed' ? siwe.warnings.map((w) => <WarningBox key={w}>{w}</WarningBox>) : null}
      <Text accessibilityRole="header" accessibilityLabel={parsed.messageText !== null ? tx('Message (exactly what is signed)') : tx('Message (hex — not printable text)')} style={[styles.fieldLabel, { color: theme.textMuted }]}>
        {parsed.messageText !== null ? tx('Message (exactly what is signed)') : tx('Message (hex — not printable text)')}
      </Text>
      <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text selectable style={[styles.monoText, { color: theme.text }]}>
          {parsed.messageText ?? parsed.messageHex}
        </Text>
      </View>
      {smart ? <SmartSigningNote smart={smart} theme={theme} /> : null}
      {smart ? (
        <PasskeySignerChoice smart={smart} theme={theme} signer={messageSigner} setSigner={setMessageSigner} />
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Signing proves account ownership to the dApp (EIP-191). It costs
        nothing and moves no funds, but only sign messages from dApps you
        trust.</T>
      </Text>
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title="Sign" onPress={onApprove} disabled={approveLocked} />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

/** The Sign-In with Ethereum card (EIP-4361): every field, then warnings and notes. */
function SiweSummaryCard({
  state,
  theme,
}: {
  state: Extract<SiweSheetState, { kind: 'siwe' }>;
  theme: Theme;
}) {
  const { summary } = state;
  return (
    <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
      <Text accessibilityRole="header" style={[styles.summaryTitle, { color: theme.text }]}><T>Sign-In with Ethereum (EIP-4361)</T></Text>
      {summary.rows.map((row) => (
        // One stop, the label and the whole value (as Field).
        <View key={row.label} accessible accessibilityLabel={spokenRowLabel(row.label, row.value)} style={[styles.fieldRow, { borderColor: theme.border }]}>
          <Text accessibilityLabel={row.label} style={[styles.fieldLabel, { color: theme.textMuted }]}>{row.label}</Text>
          <Text
            selectable
            importantForAccessibility="no"
            accessibilityElementsHidden
            style={[styles.fieldValue, { color: theme.text }, row.mono ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null]}
          >
            {row.value}
          </Text>
        </View>
      ))}
      {summary.resources.length > 0 ? (
        <View style={[styles.fieldRow, { borderColor: theme.border }]}>
          <Text accessibilityLabel={t('wc.siwe.resources', { count: summary.resources.length })} style={[styles.fieldLabel, { color: theme.textMuted }]}>
            {t('wc.siwe.resources', { count: summary.resources.length })}
          </Text>
          {summary.resources.map((r, i) => (
            <Text key={`${i}-${r}`} selectable style={[styles.monoText, { color: theme.text }]}>
              • {r}
            </Text>
          ))}
        </View>
      ) : null}
      {summary.warnings.map((w) => (
        <WarningBox key={w}>{w}</WarningBox>
      ))}
      {summary.notes.map((n) => (
        <Text key={n} style={[styles.hint, { color: theme.textMuted }]}>
          {n}
        </Text>
      ))}
    </View>
  );
}

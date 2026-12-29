// A typed-data request (eth_signTypedData_v4, EIP-712) on the connected-app
// approval sheet, with the decoded summary of what it would authorize.

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { classifyRecipient, type RecipientClass } from '@shiba-wallet/chains-evm';
import { Button, WarningBox } from '../../components';
import { getEndpoint } from '../../config/networks';
import type { EvmChainProfile } from '../../config/evm-chain';
import type { Theme } from '../../theme';
import { maskedSpokenProps, spokenRowLabel } from '../../a11y';
import { usePrefs } from '../../wallet/PrefsContext';
import { listTokens } from '../../wallet/tokens';
import { listContacts, matchRecipient, type Contact } from '../../wallet/contacts';
import { startApprovalClock } from '../../wallet/approval-clock';
import { spenderRiskWarnings, summarizeTypedData, type TrackedTokenRef, type TypedDataSummary } from '../../wallet/typed-data-summary';
import { RecipientContactNotice } from '../Contacts';
import { EVM_CHAIN_ID } from '../../wallet/send';
import { simulationTransport } from '../../wallet/simulation';
import type { ParsedWcRequest, WcSmartBinding, WcTypedData } from '../../wallet/walletconnect';
import { tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { typeScale } from '../../theme-tokens';
import { styles, mono } from './styles';
import { Field, SigningAccountRows, SmartSigningNote, PasskeySignerChoice } from './parts';
import { ApprovalFooter, ApprovalFrame, ApproveButton, type ApprovalFrameSlots } from './frame';
import type { MessageSigner } from '../../wallet/wc-approval';

/** A typed-data request (eth_signTypedData_v4, EIP-712) on the connected-app approval sheet. */
export function TypedDataBody({
  frame,
  item,
  parsed,
  smart,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  messageSigner,
  setMessageSigner,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  item: { address: string };
  parsed: Extract<ParsedWcRequest, { kind: 'typed_data' }>;
  /** Set for a smart-account session. */
  smart: WcSmartBinding | null;
  dappName: string;
  /** The account that would sign ("Account 2 (0x6Fac…b9C0)"). */
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  /** Active EVM chain profile (badge, amount labels, testnet state). */
  evmChain: EvmChainProfile;
  /** Message requests on Kernel smart-account sessions: owner key (default) or passkey. */
  messageSigner: MessageSigner;
  setMessageSigner: (signer: MessageSigner) => void;
  /**
   * True while the WalletConnect Verify risk switch is required and off, or while the whole request has
   * not been on screen since it opened or last changed (wallet/approval-reach.ts).
   */
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { typedData } = parsed;
  return (
    <ApprovalFrame frame={frame} title={tx('Sign typed data')}>
      <Field label="From dApp" value={dappName} theme={theme} />
      <SigningAccountRows smart={smart} accountLabel={accountLabel} messageSigner={messageSigner} theme={theme} />
      <TypedDataSummaryCard typedData={typedData} signer={item.address} evmChain={evmChain} theme={theme} />
      <Text accessibilityRole="header" accessibilityLabel={tx('Exactly what is signed')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Exactly what is signed</T></Text>
      {typedData.domain.name ? (
        <Field label="Signing domain" value={typedData.domain.name} theme={theme} />
      ) : null}
      {typedData.domain.verifyingContract ? (
        <Field
          label="Verifying contract"
          value={typedData.domain.verifyingContract}
          monoValue
          theme={theme}
        />
      ) : null}
      <Field label="Type" value={typedData.primaryType} theme={theme} />
      <Text accessibilityLabel={tx('Message')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Message</T></Text>
      <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text selectable style={[styles.monoText, { color: theme.text }]}>
          {JSON.stringify(typedData.message, null, 2)}
        </Text>
      </View>
      {smart ? <SmartSigningNote smart={smart} theme={theme} /> : null}
      {smart ? (
        <PasskeySignerChoice smart={smart} theme={theme} signer={messageSigner} setSigner={setMessageSigner} />
      ) : null}
      <WarningBox>
        Typed-data signatures can authorize on-chain actions later (token
        permits, orders). Only approve if you understand what this dApp
        does with it.
      </WarningBox>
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

/**
 * Decoded summary of an EIP-712 request (threat-model N-07; logic in
 * wallet/typed-data-summary.ts). Informational only: it never blocks or
 * unblocks signing, and the full raw message stays below it. Spenders (and
 * the recipient of an ERC-3009 transfer authorization) are shown with the
 * contacts exact-match rule (RecipientContactNotice: name plus full address
 * for an exact match, the look-alike warning otherwise) and checked with
 * the engine's classifyRecipient on the active chain's endpoint; a failed
 * lookup raises nothing. Additional summaries (the personal-agent
 * demonstration's purchase card) are shown here too, with the same clock.
 */
function TypedDataSummaryCard({
  typedData,
  signer,
  evmChain,
  theme,
}: {
  typedData: WcTypedData;
  signer: string;
  evmChain: EvmChainProfile;
  theme: Theme;
}) {
  const { hideAmounts } = usePrefs();
  const [tracked, setTracked] = useState<TrackedTokenRef[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [classes, setClasses] = useState<Record<string, RecipientClass | null>>({});
  // The time is read again while the card is shown (wallet/approval-clock.ts,
  // slice p32-1g), so "(in 5 min)", "(already passed)" and the warnings about
  // a window that has passed or not yet started stay true while the sheet is
  // open. A tick recomputes only the summary below: the token and contact
  // lists are read once per chain and the recipient lookups once per set of
  // addresses (the two effects), neither of which depends on the time.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => startApprovalClock(setNowMs), []);
  const nowSec = Math.floor(nowMs / 1000);

  useEffect(() => {
    let cancelled = false;
    // The sheet's own chain, named explicitly (tokens are tracked per chain).
    listTokens(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setTracked(list);
      },
      () => undefined,
    );
    listContacts(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setContacts(list);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2]);

  const summary: TypedDataSummary = useMemo(
    () =>
      summarizeTypedData(typedData, {
        signer,
        nowSec,
        chainCaip2: evmChain.caip2,
        trackedTokens: tracked,
        hidden: hideAmounts,
      }),
    [typedData, signer, nowSec, evmChain.caip2, tracked, hideAmounts],
  );

  const spenderKey = summary.spenders.join(',');
  useEffect(() => {
    if (!spenderKey) return;
    let cancelled = false;
    (async () => {
      const endpoint = await getEndpoint(EVM_CHAIN_ID);
      const out: Record<string, RecipientClass | null> = {};
      if (!endpoint?.url) return out;
      const transport = simulationTransport(endpoint.url);
      for (const spender of spenderKey.split(',')) {
        try {
          out[spender.toLowerCase()] = await classifyRecipient(transport, spender);
        } catch {
          out[spender.toLowerCase()] = null;
        }
      }
      return out;
    })().then(
      (result) => {
        if (!cancelled) setClasses(result);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [spenderKey, evmChain.caip2]);

  // An ERC-3009 summary lists its recipient here, worded as a recipient.
  const networkWarnings = spenderRiskWarnings(summary.spenders, classes, summary.spenderRole);
  return (
    <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
      <Text accessibilityRole="header" style={[styles.summaryTitle, { color: theme.text }]}>{summary.title}</Text>
      <Text style={[styles.hint, { color: theme.text }]}>{summary.explanation}</Text>
      {summary.rows.map((row, i) => (
        // One stop, the label and the whole value (as Field; spokenRowLabel speaks a mask in words).
        <View
          key={`${i}-${row.label}`}
          accessible
          accessibilityLabel={spokenRowLabel(row.label, row.value)}
          style={[styles.fieldRow, { borderColor: theme.border }]}
        >
          <Text accessibilityLabel={row.label} style={[styles.fieldLabel, { color: theme.textMuted }]}>{row.label}</Text>
          <Text
            selectable
            importantForAccessibility="no"
            accessibilityElementsHidden
            // A masked amount ("•••• USDC") is spoken "(amount hidden) USDC".
            {...maskedSpokenProps(row.value)}
            style={[
              styles.fieldValue,
              { color: row.emphasis ? theme.danger : theme.text },
              row.mono ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null,
            ]}
          >
            {row.value}
          </Text>
        </View>
      ))}
      {summary.spenders.map((spender) => (
        <RecipientContactNotice
          key={spender}
          match={matchRecipient(evmChain.caip2, spender, contacts)}
          address={spender}
        />
      ))}
      {[...summary.warnings, ...networkWarnings].map((w) => (
        <WarningBox key={w}>{w}</WarningBox>
      ))}
    </View>
  );
}

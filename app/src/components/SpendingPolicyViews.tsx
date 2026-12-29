import React, { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useTheme } from '../theme';
import { radius, space, typeScale } from '../theme-tokens';
import { maskedSpokenProps, spokenMaskedText } from '../a11y';
import { usePrefs } from '../wallet/PrefsContext';
import {
  evaluateBeforeSigning,
  evaluateSolanaTokenSend,
  overLimitPreviewLines,
  policySummary,
  spendingInputForQuote,
  spendingReadouts,
  spentReadoutText,
  type Outflow,
  type SpendingCheck,
  type SpendingReadout,
} from '../wallet/spending-policy';
import type { EvmSendQuote } from '../wallet/send';
import type { Erc20SendQuote } from '../wallet/send-erc20';
import type { NftSendQuote } from '../wallet/send-nft';
import type { AaSendQuote } from '../wallet/aa';
import { splSpendingFeeNote, splSpendingUncoveredNote } from '../wallet/spl-tokens';
import { useI18n } from '../i18n/useI18n';
import { t } from '../i18n/index';
import { T } from '../i18n/T';
import { Card } from '../ui/Card';
import type { CardLayout } from '../ui/card-style';

export { confirmSpendingCheck, spendingGateForQuote } from '../wallet/spending-gate';

/**
 * The review line on confirm screens: this account's limits on the active
 * network with what is already spent in each window (masked under Hide
 * amounts), and the honesty sentence. Renders nothing when there is no
 * limit. The decision itself happens when the user confirms.
 *
 * With `quote` and `from` it also looks ahead (finding 12 of the rehearsal):
 * when the quote's own amounts already go over a limit, a warning line says
 * so BEFORE the user taps Send. The look-ahead runs the same evaluation as
 * the gate but without the preview simulation and without staging anything
 * for the recorder; the gate on tap is unchanged.
 */
export function SpendingPolicyNotice({
  owner,
  quote,
  from,
  quoteOutflows,
}: {
  owner: string | null;
  quote?: EvmSendQuote | Erc20SendQuote | NftSendQuote | AaSendQuote | null;
  from?: string | null;
  /** Outflows the gate also counts beyond the calls (the swap's sell amount). */
  quoteOutflows?: Outflow[];
}) {
  const theme = useTheme();
  useI18n();
  const { evmChain, hideAmounts } = usePrefs();
  const [readouts, setReadouts] = useState<SpendingReadout[] | null>(null);
  const [damaged, setDamaged] = useState(false);
  const [lookAhead, setLookAhead] = useState<SpendingCheck | null>(null);
  // Callers pass quoteOutflows inline; a string key keeps the effect from
  // re-running on every render.
  const outflowsKey = quoteOutflows ? quoteOutflows.map((o) => `${o.token}:${o.amount}`).join(',') : '';

  useEffect(() => {
    let cancelled = false;
    if (!owner || !quote || !from) return;
    const extra: Outflow[] = outflowsKey
      ? outflowsKey.split(',').map((part) => {
          const [token, amount] = part.split(':');
          return { token: token!, amount: BigInt(amount!) };
        })
      : [];
    const input = spendingInputForQuote(quote, from);
    evaluateBeforeSigning({
      scope: { chain: evmChain.caip2, owner },
      spender: input.spender,
      calls: input.calls,
      fee: input.fee,
      url: null,
      quoteOutflows: extra,
      stage: false,
    }).then(
      (check) => {
        if (!cancelled) setLookAhead(check);
      },
      () => {
        if (!cancelled) setLookAhead(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [owner, quote, from, outflowsKey, evmChain.caip2]);

  useEffect(() => {
    let cancelled = false;
    if (!owner) return;
    spendingReadouts({ chain: evmChain.caip2, owner }).then(
      (r) => {
        if (cancelled) return;
        setReadouts(r.readouts);
        setDamaged(r.damaged);
      },
      () => {
        if (!cancelled) setDamaged(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [owner, evmChain.caip2]);

  if (!owner || (!damaged && (!readouts || readouts.length === 0))) return null;
  return (
    <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('settings.section.spending')}</Text>
      {damaged ? (
        <Text style={[styles.line, { color: theme.danger }]}>
          <T>Your spending limits could not be read; this send will not be signed until they are reset in Settings.</T>
        </Text>
      ) : (
        readouts!.map((r) => (
          <Text
            key={r.policy.id}
            {...maskedSpokenProps(`${policySummary(r.policy, hideAmounts)}. ${spentReadoutText(r, hideAmounts)}.`)}
            style={[styles.line, { color: theme.text }]}
          >
            {policySummary(r.policy, hideAmounts)}. {spentReadoutText(r, hideAmounts)}.
          </Text>
        ))
      )}
      {lookAhead
        ? overLimitPreviewLines(lookAhead, hideAmounts).map((line) => (
            <Text
              key={line}
              accessibilityLabel={spokenMaskedText(t('spoken.warning', { text: line }))}
              style={[styles.warning, { color: theme.warningText, backgroundColor: theme.warningSurface, borderColor: theme.warningBorder }]}
            >
              {line}
            </Text>
          ))
        : null}
      <Text style={[styles.muted, { color: theme.textMuted }]}>
        {t('limits.reviewChecked')} {t('settings.spending.honesty')}
      </Text>
    </Card>
  );
}

/**
 * The Solana token send's confirm card (phase 26 item 3b): this account's
 * limits on THIS token on the Solana network in use, with what is already
 * spent in each window (masked under Hide amounts), a look-ahead warning
 * when the quoted amount alone already goes over one (no staging; the
 * check on tap, wallet/spl-tokens.ts runSplSend, decides), and the sentence
 * that the fee and rent, paid in SOL, are never counted against a token
 * limit. With no limit on this token it says the send is not counted
 * against any limit (splSpendingUncoveredNote) — the one sentence the
 * confirm showed before, now true per token.
 */
export function SolanaSpendingPolicyNotice({
  chain,
  owner,
  mint,
  amount,
  symbol,
}: {
  chain: string;
  owner: string;
  mint: string;
  amount: bigint;
  symbol: string;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { hideAmounts } = usePrefs();
  const [readouts, setReadouts] = useState<SpendingReadout[] | null>(null);
  const [damaged, setDamaged] = useState(false);
  const [lookAhead, setLookAhead] = useState<SpendingCheck | null>(null);

  useEffect(() => {
    let cancelled = false;
    const scope = { chain, owner };
    Promise.all([spendingReadouts(scope), evaluateSolanaTokenSend({ chain, owner, mint, amount })]).then(
      ([r, check]) => {
        if (cancelled) return;
        setReadouts(r.readouts.filter((x) => x.policy.token === mint));
        setDamaged(r.damaged || check.status === 'unreadable');
        setLookAhead(check);
      },
      () => {
        if (!cancelled) setDamaged(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [chain, owner, mint, amount]);

  if (readouts === null && !damaged) return null;
  if (!damaged && readouts !== null && readouts.length === 0) {
    return <Text style={[styles.muted, { color: theme.textMuted }]}>{splSpendingUncoveredNote(symbol, chain)}</Text>;
  }
  return (
    <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('settings.section.spending')}</Text>
      {damaged ? (
        <Text style={[styles.line, { color: theme.danger }]}>{t('spendingSol.confirm.unreadable')}</Text>
      ) : (
        readouts!.map((r) => (
          <Text
            key={r.policy.id}
            {...maskedSpokenProps(`${policySummary(r.policy, hideAmounts)}. ${spentReadoutText(r, hideAmounts)}.`)}
            style={[styles.line, { color: theme.text }]}
          >
            {policySummary(r.policy, hideAmounts)}. {spentReadoutText(r, hideAmounts)}.
          </Text>
        ))
      )}
      {lookAhead
        ? overLimitPreviewLines(lookAhead, hideAmounts).map((line) => (
            <Text
              key={line}
              accessibilityLabel={spokenMaskedText(t('spoken.warning', { text: line }))}
              style={[styles.warning, { color: theme.warningText, backgroundColor: theme.warningSurface, borderColor: theme.warningBorder }]}
            >
              {line}
            </Text>
          ))
        : null}
      <Text style={[styles.muted, { color: theme.textMuted }]}>{splSpendingFeeNote(chain)}</Text>
      <Text style={[styles.muted, { color: theme.textMuted }]}>
        {t('limits.reviewChecked')} {t('settings.spending.honesty')}
      </Text>
    </Card>
  );
}

const CARD: CardLayout = { borderRadius: radius.md, padding: space.md, gap: 6 };

const styles = StyleSheet.create({
  title: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  line: {
    fontSize: typeScale.callout.fontSize,
    lineHeight: 20,
  },
  muted: {
    fontSize: typeScale.caption.fontSize,
    lineHeight: 17,
  },
  warning: {
    fontSize: typeScale.callout.fontSize,
    lineHeight: 20,
    fontWeight: '700',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
});

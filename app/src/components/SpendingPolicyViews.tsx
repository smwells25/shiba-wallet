import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';
import { useTheme } from '../theme';
import { radius, space, typeScale } from '../theme-tokens';
import { maskedSpokenProps, spokenMaskedText } from '../a11y';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import {
  SPENDING_HONESTY_SENTENCE,
  SPENDING_REVIEW_CHECKED_NOTE,
  SPENDING_SECTION_TITLE,
  SPENDING_UNREADABLE_TITLE,
  evaluateBeforeSigning,
  evaluateSolanaTokenSend,
  overLimitPreviewLines,
  policySummary,
  spendingBlockAlertText,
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
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { Card } from '../ui/Card';
import type { CardLayout } from '../ui/card-style';

/**
 * Screen side of the app-enforced spending policy (wallet/spending-policy.ts).
 *
 * spendingGateForQuote is the one call every EVM confirm step makes AFTER
 * its eth_call (or bundler-estimate) gate and BEFORE its biometric gate. It
 * resolves true when the send may go on to that biometric gate:
 *  - no limit for this account and network, or the send fits: true;
 *  - over a limit: an alert naming the token, the cap, the window and what
 *    is already spent; "Send anyway" is offered only when every exceeded
 *    limit was set up with "allow override" (default off), and the send then
 *    still passes the screen's own biometric gate. On the passkey path,
 *    which has no app-level gate of its own, `authenticateOverride` makes the
 *    override itself ask for the device check;
 *  - stored limits unreadable: an alert and false (fail closed).
 */
export async function spendingGateForQuote(args: {
  chain: string;
  /** The account's own EOA (signer / smart-account owner). */
  owner: string;
  /** The EOA the quote was prepared for (ignored for smart-account quotes). */
  from: string;
  quote: EvmSendQuote | Erc20SendQuote | NftSendQuote | AaSendQuote;
  /** The quote's endpoint, used for the preview simulation. */
  url: string | null;
  /** Outflows the caller knows beyond the calls (the swap's sell amount). */
  quoteOutflows?: Outflow[];
  authenticateOverride?: boolean;
}): Promise<boolean> {
  let check: SpendingCheck;
  try {
    const input = spendingInputForQuote(args.quote, args.from);
    check = await evaluateBeforeSigning({
      scope: { chain: args.chain, owner: args.owner },
      spender: input.spender,
      calls: input.calls,
      fee: input.fee,
      url: args.url,
      ...(args.quoteOutflows ? { quoteOutflows: args.quoteOutflows } : {}),
    });
  } catch (e) {
    Alert.alert(localize(SPENDING_UNREADABLE_TITLE), t('limits.checkFailed', { reason: e instanceof Error ? e.message : String(e) }));
    return false;
  }
  return confirmSpendingCheck(check, { authenticateOverride: args.authenticateOverride === true });
}

/** The alert half of the gate (exported for screens that build the check themselves). */
export function confirmSpendingCheck(
  check: SpendingCheck,
  options: { authenticateOverride?: boolean } = {},
): Promise<boolean> {
  if (check.status === 'no-policy' || check.status === 'allowed') return Promise.resolve(true);
  if (check.status === 'unreadable') {
    Alert.alert(localize(check.title), localize(check.message));
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress: () => void }[] = [
      { text: check.overrideAllowed ? tx('Cancel') : tx('OK'), style: 'cancel', onPress: () => resolve(false) },
    ];
    if (check.overrideAllowed) {
      buttons.push({
        text: tx('Send anyway'),
        style: 'destructive',
        onPress: () => {
          if (!options.authenticateOverride) {
            resolve(true);
            return;
          }
          void requireLocalAuth('Send over your spending limit').then((auth) => {
            if (!auth.ok) Alert.alert(tx('Not sent'), auth.message);
            resolve(auth.ok);
          });
        },
      });
    }
    // Pass p28-emu1 finding 5: a hard refusal closes "Nothing was signed." like the Solana one (spending-policy.ts).
    const alert = spendingBlockAlertText(check);
    Alert.alert(alert.title, alert.message, buttons, {
      cancelable: true,
      onDismiss: () => resolve(false),
    });
  });
}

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
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{localize(SPENDING_SECTION_TITLE)}</Text>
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
        {localize(SPENDING_REVIEW_CHECKED_NOTE)} {localize(SPENDING_HONESTY_SENTENCE)}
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
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{localize(SPENDING_SECTION_TITLE)}</Text>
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
        {localize(SPENDING_REVIEW_CHECKED_NOTE)} {localize(SPENDING_HONESTY_SENTENCE)}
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

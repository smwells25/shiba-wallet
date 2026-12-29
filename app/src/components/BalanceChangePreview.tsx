import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { toHex } from '@shiba-wallet/chains-evm';
import { useTheme, type Theme } from '../theme';
import { radius, space, typeScale } from '../theme-tokens';
import { maskedSpokenProps, spokenWarningText } from '../a11y';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { usePrefs } from '../wallet/PrefsContext';
import { listTokens } from '../wallet/tokens';
import { reportEndpointFailure } from '../config/networks';
import {
  describeAssetChanges,
  errorNote,
  revertedNote,
  runBalancePreview,
  skippedLogsNote,
  type PreviewState,
  type PreviewTone,
} from '../wallet/simulation';
import { Card } from '../ui/Card';
import type { CardLayout } from '../ui/card-style';

export interface PreviewRequest {
  /** The simulated sender: the wallet EOA, or the smart account on the AA path. */
  from: string;
  to: string;
  value: bigint;
  data?: Uint8Array;
}

/**
 * The "Balance changes (preview)" card on EVM confirm screens. Purely
 * informational and additive: it never blocks or unblocks a send — the
 * eth_call revert gate next to it stays the only gate. Runs once per
 * distinct request against `url` (the same endpoint the quote used) and
 * degrades to a muted note when no endpoint is configured or the endpoint
 * does not serve eth_simulateV1. Amounts respect the Hide amounts
 * preference; toggling it re-renders without re-simulating.
 *
 * Endpoint failures (phase 9 item 5): the preview never moves to another
 * endpoint on its own — it must describe the quote's endpoint. A transport
 * failure is reported (config/networks.ts reportEndpointFailure), the card
 * says so calmly and offers "Try again" against the same URL, and the send
 * screen refuses to sign if the wallet has meanwhile moved to another
 * endpoint (send.ts quoteEndpointChange).
 */
export function BalanceChangePreview({
  url,
  request,
  batch,
  note,
  rowNotes = true,
}: {
  url: string | null;
  request: PreviewRequest;
  /**
   * Optional: the full list of calls of a smart-account batch, all from
   * `request.from` (phase 7 item 2). When given it replaces the single
   * request; the engine simulates the calls in order in one block
   * (eth_simulateV1), each seeing the previous call's state.
   */
  batch?: PreviewRequest[];
  /** Optional extra context line (e.g. the smart-account note). */
  note?: string;
  /**
   * False when the screen already shows a fuller rebasing note (the
   * Staking confirm, phase 19 item 4): token rows then carry no
   * REBASING_TOKEN_NOTE. Default true, so every other screen keeps it.
   */
  rowNotes?: boolean;
}) {
  const theme = useTheme();
  useI18n();
  const { hideAmounts, evmChain } = usePrefs();
  const [state, setState] = useState<PreviewState | null>(null);
  // Bumped by "Try again"; part of the key so the effect runs again.
  const [attempt, setAttempt] = useState(0);

  const requests = batch && batch.length > 0 ? batch : [request];
  const key =
    `${attempt}|${url ?? ''}|${evmChain.caip2}|${request.from}|` +
    requests
      .map((r) => `${r.from}>${r.to}:${r.value}:${r.data && r.data.length > 0 ? toHex(r.data) : '0x'}`)
      .join(',');

  // A new simulation input clears the shown result while rendering (React's
  // "adjust state when a prop changes" pattern), so the card goes back to
  // its loading state before the effect below starts the new simulation.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setState(null);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let trackedTokens: Awaited<ReturnType<typeof listTokens>> = [];
      try {
        trackedTokens = await listTokens(evmChain.caip2);
      } catch {
        trackedTokens = [];
      }
      return runBalancePreview({
        url,
        wallet: request.from,
        calls: requests.map((r) => ({
          from: r.from,
          to: r.to,
          value: r.value,
          ...(r.data && r.data.length > 0 ? { data: r.data } : {}),
        })),
        chainCaip2: evmChain.caip2,
        trackedTokens,
        onEndpointFailure: (failedUrl) => reportEndpointFailure(evmChain.caip2, failedUrl),
      });
    })().then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` serializes every input of the simulation (attempt, url, chain, sender and each request's to/value/data). Callers pass `request` and `batch` as inline objects, new on every render, so listing them would re-simulate without any input having changed.
  }, [key]);

  const lines = useMemo(
    () =>
      state?.status === 'ok'
        ? describeAssetChanges(state.changes, state.meta, {
            nativeSymbol: evmChain.displaySymbol,
            hidden: hideAmounts,
            // The chain the simulation ran on: a rebasing token's row (stETH)
            // carries its note.
            chainCaip2: evmChain.caip2,
            rowNotes,
          })
        : [],
    [state, evmChain.displaySymbol, evmChain.caip2, hideAmounts, rowNotes],
  );

  if (state?.status === 'unavailable') {
    return <Text style={[styles.muted, { color: theme.textMuted }]}>{localize(state.note)}</Text>;
  }

  return (
    <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('preview.title')}</Text>
      {state === null ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.muted, { color: theme.textMuted }]}><T>Simulating…</T></Text>
        </View>
      ) : null}
      {state?.status === 'error' ? (
        <>
          <Text style={[styles.line, { color: state.unreachable ? theme.text : theme.danger }]}>
            {state.unreachable ? t('preview.unreachable') : errorNote(state.message)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tx('Try the balance-change preview again')}
            onPress={() => setAttempt((n) => n + 1)}
            hitSlop={8}
          >
            <Text style={[styles.retry, { color: theme.accent }]}><T>Try again</T></Text>
          </Pressable>
        </>
      ) : null}
      {state?.status === 'reverted' ? (
        <Text style={[styles.line, { color: theme.danger }]}>{revertedNote(state.reason)}</Text>
      ) : null}
      {state?.status === 'ok' && lines.length === 0 ? (
        <Text style={[styles.line, { color: theme.text }]}>{t('preview.noChanges')}</Text>
      ) : null}
      {lines.map((line, i) => (
        <React.Fragment key={`${i}-${line.text}`}>
          <PreviewLineView text={line.text} tone={line.tone} theme={theme} />
          {line.note ? <Text style={[styles.muted, { color: theme.textMuted }]}>{line.note}</Text> : null}
        </React.Fragment>
      ))}
      {state?.status === 'ok' && state.skippedLogs > 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>{skippedLogsNote(state.skippedLogs)}</Text>
      ) : null}
      {note ? <Text style={[styles.muted, { color: theme.textMuted }]}>{localize(note)}</Text> : null}
      <Text style={[styles.muted, { color: theme.textMuted }]}>{t('preview.footnote')}</Text>
    </Card>
  );
}

function PreviewLineView({ text, tone, theme }: { text: string; tone: PreviewTone; theme: Theme }) {
  if (tone === 'warning') {
    // Unlimited / collection-wide approvals: the visible warning style.
    return (
      <View
        style={[styles.warning, { backgroundColor: theme.warningSurface, borderColor: theme.warningBorder }]}
      >
        {/* Spoken "Warning: …" instead of the glyph's name, as RiskWarnings does (Hide amounts' mask in words). */}
        <Text accessibilityLabel={spokenWarningText(text)} style={[styles.line, styles.bold, { color: theme.warningText }]}>⚠ {text}</Text>
      </View>
    );
  }
  const color =
    tone === 'out' ? theme.danger : tone === 'in' ? theme.success : tone === 'approval' ? theme.accent : theme.text;
  // Under Hide amounts a line such as "You send •••• USDC" is spoken
  // "You send (amount hidden) USDC", not "4 Bullet" (a11y.ts).
  return <Text {...maskedSpokenProps(text)} style={[styles.line, { color }]}>{text}</Text>;
}

const CARD: CardLayout = { borderRadius: radius.md, padding: space.md, gap: 6 };

const styles = StyleSheet.create({
  title: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  line: {
    fontSize: typeScale.body.fontSize,
    lineHeight: 21,
  },
  bold: {
    fontWeight: '700',
  },
  retry: {
    fontSize: typeScale.callout.fontSize,
    fontWeight: '600',
  },
  muted: {
    fontSize: typeScale.caption.fontSize,
    lineHeight: 17,
  },
  warning: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
});

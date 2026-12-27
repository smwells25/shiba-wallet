import React, { useState } from 'react';
import { Platform, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as Clipboard from 'expo-clipboard';
// react-native-qrcode-svg 6.3.26 (see ReceiveScreen for the Expo Go
// verification). Recovery payloads are long, so they are rendered at
// error-correction level L ("ecl" prop, typed in the package's index.d.ts)
// and capped at recovery.ts QR_MAX_BYTES, which scripts/check-recovery.mjs
// round-trips through an independent decoder.
import QRCode from 'react-native-qrcode-svg';
import type { KernelGuardianSet } from '@shiba-wallet/chains-evm';
import { Button, WarningBox, useFieldLabels } from '../components';
import { payloadQrSpokenLabel } from '../a11y';
import { useTheme } from '../theme';
import { layout, radius, space, typeScale } from '../theme-tokens';
import { localize as localizeText, t } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { QrScanner } from './QrScanner';
import {
  GUARDIANS_TRADE_OFF,
  GUARDIANS_TRUST_LINES,
  describeGuardianExposure,
  formatDuration,
} from '../wallet/recovery';
import { Card } from '../ui/Card';
import type { ScreenLayout } from '../ui/screen-style';
import type { CardLayout } from '../ui/card-style';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** The network badge used on every recovery confirm screen. */
export function RecoveryNetworkBadge({ label, testnet }: { label: string; testnet: boolean }) {
  const theme = useTheme();
  if (testnet) {
    return (
      <View style={[styles.badge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
        <Text style={[styles.badgeText, { color: theme.onTestnetFill }]}>{t('send.badge.testnet', { label })}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.badge, { backgroundColor: theme.dangerSurface, borderColor: theme.danger }]}>
      <Text style={[styles.badgeText, { color: theme.danger }]}>{t('send.badge.mainnet', { label })}</Text>
    </View>
  );
}

/**
 * Label / value row; values are selectable and shown in full.
 *
 * `spokenValue` (pass p20d finding 7): what a screen reader says for the
 * value when it differs from the text, e.g. a signer's address as
 * "0x944c…0d38" while the full 42 characters stay on screen. Left out on
 * confirm screens, where a contract's address is read in full on purpose.
 */
export function InfoRow({
  label,
  value,
  sub = null,
  monoValue = false,
  spokenValue,
}: {
  label: string;
  value: string;
  sub?: string | null;
  monoValue?: boolean;
  spokenValue?: string;
}) {
  const theme = useTheme();
  // The label is translated when it is exactly an English table entry; the value and the sub line are shown as given.
  const shownLabel = localizeText(label);
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <Text style={[styles.rowLabel, { color: theme.textMuted }]}>{shownLabel}</Text>
      <Text
        selectable
        {...(spokenValue !== undefined ? { accessibilityLabel: spokenValue } : {})}
        style={[styles.rowValue, { color: theme.text }, monoValue ? styles.mono : null]}
      >
        {value}
      </Text>
      {sub ? (
        <Text selectable style={[styles.rowSub, { color: theme.textMuted }]}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The MANDATORY guardian exposure warning (engine finding 3, computed by
 * recovery.ts describeGuardianExposure) plus findings 1 and 2 and the
 * trade-off sentence. Shown on the setup form, the confirm screen and the
 * status screen; never collapsed, never phrased as "safe".
 */
export function GuardianExposureWarning({
  set,
  labelFor,
}: {
  set: KernelGuardianSet;
  labelFor?: (address: string) => string | null;
}) {
  const theme = useTheme();
  let text: ReturnType<typeof describeGuardianExposure> | null = null;
  try {
    text = describeGuardianExposure(set, labelFor);
  } catch {
    text = null;
  }
  return (
    <View style={styles.stack}>
      {text ? (
        <WarningBox>
          {text.signing}
          {text.weaker ? `\n\n${text.weaker}` : ''}
        </WarningBox>
      ) : null}
      {text ? <Text style={[styles.hint, { color: theme.text }]}>{text.recovery}</Text> : null}
      {GUARDIANS_TRUST_LINES.map((line) => (
        <Text key={line} style={[styles.hint, { color: theme.textMuted }]}>
          • {localizeText(line)}
        </Text>
      ))}
      <Text style={[styles.hint, { color: theme.textMuted }]}><T>{GUARDIANS_TRADE_OFF}</T></Text>
    </View>
  );
}

/** A guardian set as a list: label (record or exact contact match), full address, weight. */
export function GuardianSetView({
  set,
  labelFor,
  title = 'Guardians',
  memberNoun = 'Guardian',
}: {
  set: KernelGuardianSet;
  labelFor?: (address: string) => string | null;
  title?: string;
  /** What an unlabelled member is called ('Heir' on the Inheritance screen). */
  memberNoun?: string;
}) {
  const theme = useTheme();
  const total = set.guardians.reduce((s, g) => s + g.weight, 0);
  return (
    <Card layout={recoveryCard} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{localizeText(title)}</Text>
      {set.guardians.map((g) => {
        const label = labelFor?.(g.address) ?? null;
        return (
          <View key={g.address} style={styles.guardianRow}>
            <Text style={[styles.guardianName, { color: theme.text }]}>
              {t('recovery.set.member', { name: label ?? localizeText(memberNoun), weight: g.weight })}
            </Text>
            <Text selectable style={[styles.mono, { color: theme.textMuted }]}>
              {g.address}
            </Text>
          </View>
        );
      })}
      <Text style={[styles.hint, { color: theme.text }]}>
        {set.delaySeconds > 0
          ? t('recovery.set.thresholdDelay', { threshold: set.threshold, total, delay: formatDuration(set.delaySeconds) })
          : t('recovery.set.thresholdNoDelay', { threshold: set.threshold, total })}
      </Text>
    </Card>
  );
}

/**
 * A payload as a QR code (white quiet zone kept white in dark mode), or a
 * note when it is too large for one code (the share text still works).
 */
export function PayloadQr({ value, caption: englishCaption, label }: { value: string | null; caption: string; label?: string }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [failed, setFailed] = useState(false);
  // The caption is translated when it is exactly an English table entry (a cold-signing part caption is not).
  const caption = localizeText(englishCaption);
  const size = Math.min(Math.round(width - 48 * 2), 300);
  if (!value || failed) {
    return (
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Too large for a single QR code — use Share or Copy below instead.</T>
      </Text>
    );
  }
  return (
    <View style={styles.stack}>
      {/* A labelled image for screen readers (pass p20c finding 9: the
          multisig codes could not be reached at all). Without a separate
          label the caption is the code's name and is not read twice. */}
      <View
        style={styles.qrBox}
        accessible
        accessibilityRole="image"
        accessibilityLabel={payloadQrSpokenLabel(caption, label)}
      >
        <QRCode
          value={value}
          size={size}
          ecl="L"
          backgroundColor="#ffffff"
          color="#000000"
          onError={() => setFailed(true)}
        />
      </View>
      <Text
        {...(label === undefined ? { importantForAccessibility: 'no' as const, accessibilityElementsHidden: true } : {})}
        style={[styles.hint, { color: theme.textMuted }]}
      >
        {caption}
      </Text>
    </View>
  );
}

/** Share sheet + copy for a payload text. The clipboard note mirrors ReceiveScreen's. */
export function ShareActions({ text, shareTitle, onShared }: { text: string; shareTitle: string; onShared?: () => void }) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.stack}>
      <Button
        title="Share…"
        variant="secondary"
        onPress={() => {
          // React Native's built-in Share (text): save it to a notes app or
          // cloud drive, or send it on a channel you trust.
          Share.share({ message: text, title: shareTitle }).then(
            () => onShared?.(),
            () => undefined,
          );
        }}
      />
      <Button
        title={copied ? 'Copied ✓' : 'Copy'}
        variant="secondary"
        onPress={() => {
          void Clipboard.setStringAsync(text).then(() => {
            setCopied(true);
            onShared?.();
          });
        }}
      />
      {copied ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Copied — note that the clipboard can be read by other apps. This text contains no secrets.</T>
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Multi-line paste box with a Scan button (the shared QR scanner modal).
 * `label` is the field's visible caption (and its name for screen readers);
 * `placeholder` is a short hint that must not repeat the caption, or a
 * screen reader says the field's name twice (phase 22).
 *
 * `scanLabel` (optional) is what the Scan button names in its spoken label,
 * "Scan QR code: <scanLabel>", when the caption alone is ambiguous: the
 * multisig co-signer cards all caption their field "Ethereum address", so
 * each passes "Co-signer N, Ethereum address" and a screen reader hears
 * which co-signer the button scans for (the item-8c follow-up). Without it
 * the spoken label names the caption, as before.
 */
export function PasteOrScan({
  value,
  onChange,
  label: englishLabel,
  placeholder: englishPlaceholder,
  rationale: englishRationale,
  scanLabel,
}: {
  value: string;
  onChange: (text: string) => void;
  label: string;
  placeholder: string;
  rationale: string;
  scanLabel?: string;
}) {
  const theme = useTheme();
  // The Scan button's title and spoken label in the chosen language when they
  // are table entries (phase 23 item 8, third pass); the caption is localized
  // by useFieldLabels.
  const { localize } = useI18n();
  const fieldLabel = useFieldLabels();
  // The caption, the placeholder and the camera rationale are translated when they are exactly English table
  // entries. useFieldLabels and the Scan button's spoken label localize the caption again, which leaves it unchanged.
  const label = localize(englishLabel);
  const placeholder = localize(englishPlaceholder);
  const rationale = localize(englishRationale);
  const [scanning, setScanning] = useState(false);
  return (
    <View style={styles.stack}>
      <Text {...fieldLabel('paste', label).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('paste', label).text}</Text>
      <TextInput
        {...fieldLabel('paste', label).input}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
      />
      <Button
        title="Scan QR code"
        accessibilityLabel={`${localize('Scan QR code')}: ${localize(scanLabel ?? label)}`}


        variant="secondary"
        onPress={() => setScanning(true)}
      />
      <QrScanner
        visible={scanning}
        rationale={rationale}
        onScanned={(data) => {
          setScanning(false);
          onChange(data);
        }}
        onClose={() => setScanning(false)}
      />
    </View>
  );
}

/** Weight progress: "weight 1 of 2" with a bar. */
export function WeightProgress({ weight, threshold }: { weight: number; threshold: number }) {
  const theme = useTheme();
  const pct = Math.max(0, Math.min(1, threshold > 0 ? weight / threshold : 0));
  return (
    <View style={styles.stack}>
      <Text style={[styles.hint, { color: theme.text }]}>
        {t('recovery.weightProgress', { weight, threshold })}
      </Text>
      <View style={[styles.barTrack, { backgroundColor: theme.border }]}>
        <View style={[styles.barFill, { width: `${Math.round(pct * 100)}%`, backgroundColor: theme.accent }]} />
      </View>
    </View>
  );
}

export const recoveryContent: ScreenLayout = { padding: layout.gutterForm, gap: 14 };
export const recoveryCard: CardLayout = { borderRadius: radius.lg, padding: space.md, gap: layout.cardGap };

export const recoveryLayout = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  title: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },
  sectionTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight, marginTop: 8 },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  ok: { fontSize: typeScale.body.fontSize, fontWeight: '600' },
  error: { fontSize: typeScale.callout.fontSize, lineHeight: 20 },
  mono: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },
  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: typeScale.body.fontSize },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  toggleLabel: { flex: 1, fontSize: typeScale.callout.fontSize, lineHeight: 20 },
});

const styles = StyleSheet.create({
  stack: { gap: 8 },
  badge: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  badgeText: { fontSize: typeScale.footnote.fontSize, fontWeight: '700', textAlign: 'center' },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 8, gap: 2 },
  rowLabel: { fontSize: typeScale.caption.fontSize, fontWeight: '600' },
  rowValue: { fontSize: typeScale.body.fontSize },
  rowSub: { fontSize: typeScale.caption.fontSize, lineHeight: 17 },
  mono: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  guardianRow: { gap: 2 },
  guardianName: { fontSize: typeScale.callout.fontSize, fontWeight: '600' },
  qrBox: { alignSelf: 'center', backgroundColor: '#ffffff', padding: 16, borderRadius: 12 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: typeScale.body.fontSize, minHeight: 90, textAlignVertical: 'top' },
  barTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8 },
});

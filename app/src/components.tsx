import { StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { useTheme } from './theme';
import { READINESS_TESTNET_HINT, type FeatureReadiness } from './config/readiness';
import { IMPORTED_KEY_NOT_BACKED_UP, WATCH_ONLY_NOTICE } from './wallet/account-ids';
import { useI18n } from './i18n/useI18n.ts';
import { readinessCardTitleText, readinessHintText, readinessReasonText } from './i18n/readiness-text.ts';
import { WarningBox } from './ui/WarningBox';
import { typeScale } from './theme-tokens';

// The shared pieces of the user interface live in src/ui. They are exported
// from here as well, so that every import of '../components' keeps working.
export { Button } from './ui/Button';
export { WarningBox, WarningSpeechContext } from './ui/WarningBox';
export { fieldA11y, HiddenFieldLabel, useFieldLabels } from './ui/field-labels';
export type { FieldA11y, FieldLabel } from './ui/field-labels';
export { switchColors } from './ui/switch-colors';
export { screenStyle } from './ui/screen-style';
export { Text } from './ui/Text';
export type { TextVariant } from './ui/Text';

/**
 * The Chairperson's condition for imported private keys (ADR D9), in one
 * place: every screen that shows or uses an imported account renders this
 * warning (Home, Receive, every confirm's "From account", the WalletConnect
 * sheet, Settings → Accounts and the backup and reveal views). Renders
 * nothing when `show` is false, so callers can pass the account's flag.
 */
export function ImportedKeyNotice({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return <WarningBox>{IMPORTED_KEY_NOT_BACKED_UP}</WarningBox>;
}

/**
 * Watch-only accounts (feature 10): the notice every screen that shows a
 * watch-only account renders (Home under the switcher, the account lists,
 * the route gate's refusal). Renders nothing when `show` is false, so
 * callers can pass the account's flag.
 */
export function WatchOnlyNotice({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return <WarningBox>{WATCH_ONLY_NOTICE}</WarningBox>;
}

/**
 * The "test networks only" card shown by the smart-account feature screens
 * (guardians, recovery, owner change, session keys, passkeys, the EIP-7702
 * upgrade) when the mainnet readiness table (config/readiness.ts) does not
 * allow the feature on the active network: the feature's title, the plain
 * reason, and the hint pointing at Settings → Developer.
 *
 * The screens had grown their own copies with slightly different
 * typography. The optional style props let each screen keep its existing
 * look exactly; without them the card uses the session-key and passkey
 * screens' look.
 */
export function TestNetworksOnlyCard({
  feature,
  hint,
  style,
  titleStyle,
  bodyStyle,
  hintStyle,
}: {
  feature: FeatureReadiness;
  hint: string;
  style?: ViewStyle;
  titleStyle?: TextStyle;
  bodyStyle?: TextStyle;
  hintStyle?: TextStyle;
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
    <View
      style={[
        style ?? styles.readinessCard,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
    >
      <Text accessibilityRole="header" style={[titleStyle ?? styles.readinessTitle, { color: theme.text }]}>
        {readinessCardTitleText(feature)}
      </Text>
      <Text style={[bodyStyle ?? styles.readinessBody, { color: theme.text }]}>{readinessReasonText(feature, 'unknown')}</Text>
      <Text style={[hintStyle ?? styles.readinessHint, { color: theme.textMuted }]}>{hint === READINESS_TESTNET_HINT ? readinessHintText() : localize(hint)}</Text>
    </View>
  );
}

/** Numbered two-column grid of mnemonic words. */
export function WordGrid({ words }: { words: string[] }) {
  const theme = useTheme();
  return (
    <View style={styles.grid}>
      {words.map((word, i) => (
        <View
          key={`${i}-${word}`}
          style={[styles.wordChip, { backgroundColor: theme.card, borderColor: theme.border }]}
        >
          <Text style={[styles.wordIndex, { color: theme.textMuted }]}>{i + 1}</Text>
          <Text style={[styles.word, { color: theme.text }]}>{word}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  readinessCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  readinessTitle: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '700',
  },
  readinessBody: {
    fontSize: typeScale.callout.fontSize,
    lineHeight: 20,
  },
  readinessHint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  wordChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    width: '48%',
    gap: 8,
  },
  wordIndex: {
    fontSize: typeScale.caption.fontSize,
    width: 18,
    textAlign: 'right',
  },
  word: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '500',
  },
});

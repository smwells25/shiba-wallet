import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import {
  readinessEnforcementText,
  readinessEvidenceText,
  readinessHintText,
  readinessIntroText,
  readinessReasonText,
  readinessRowNoteText,
  readinessSolanaDevnetText,
  readinessStatusText,
  readinessTitleText,
} from '../../i18n/readiness-text';
import {
  FEATURE_READINESS,
  type FeatureReadiness,
  type PhraseProtectionState,
} from '../../config/readiness';
import { useTheme, type Theme } from '../../theme';
import { styles } from './styles';

/**
 * One feature of the mainnet readiness table (config/readiness.ts): its
 * status chip, the plain reason, the checklist ids behind it, and whether
 * this build enforces the status.
 */
function ReadinessRow({
  feature,
  phrase,
  theme,
}: {
  feature: FeatureReadiness;
  /** This phone's phrase storage, so the reason never contradicts the protection section. */
  phrase: PhraseProtectionState;
  theme: Theme;
}) {
  // The checklist ids are for reviewers: collapsed behind one line.
  const [showDetails, setShowDetails] = useState(false);
  const { t } = useI18n();
  const chip =
    feature.status === 'mainnet-ok'
      ? { color: theme.success, border: theme.success, background: theme.card }
      : feature.status === 'testnet-only'
        ? { color: theme.onTestnetFill, border: theme.testnetFill, background: theme.testnetFill }
        : { color: theme.warningText, border: theme.warningBorder, background: theme.warningSurface };
  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, styles.readinessTitle, { color: theme.text }]}>{readinessTitleText(feature)}</Text>
        <View style={[styles.readinessChip, { borderColor: chip.border, backgroundColor: chip.background }]}>
          <Text style={[styles.readinessChipText, { color: chip.color }]}>{readinessStatusText(feature.status)}</Text>
        </View>
      </View>
      {/* Through the string table (phase 22 item 6): in English each line is
          exactly what readinessDisplayReason, READINESS_STATUS_LABEL and
          readinessEvidenceLine give (scripts/check-i18n.mjs). */}
      <Text style={[styles.hint, { color: theme.text }]}>{readinessReasonText(feature, phrase)}</Text>
      <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{readinessEnforcementText(feature)}</Text>
      {readinessRowNoteText(feature) !== null ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{readinessRowNoteText(feature)}</Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showDetails }}
        accessibilityLabel={t('readiness.details')}
        onPress={() => setShowDetails((v) => !v)}
        hitSlop={8}
      >
        <Text style={[styles.endpointNote, { color: theme.accent }]}>
          {showDetails ? t('readiness.details.hide') : t('readiness.details.show')}
        </Text>
      </Pressable>
      {showDetails ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>{readinessEvidenceText(feature)}</Text>
      ) : null}
    </View>
  );
}

/**
 * Settings → Mainnet readiness: one row per feature. `phraseState` is this
 * phone's phrase storage, so no reason contradicts the protection section.
 */
export function ReadinessSection({
  phraseState,
}: {
  phraseState: PhraseProtectionState;
}) {
  const theme = useTheme();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Mainnet readiness</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{readinessIntroText()}</Text>
        {FEATURE_READINESS.map((f) => (
          <ReadinessRow key={f.id} feature={f} phrase={phraseState} theme={theme} />
        ))}
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          The ids under “Details for reviewers” (C1–C3, W1–W20 and the finding numbers) refer to the
          project&apos;s threat model: its mainnet-readiness checklist and its list of findings.
          </T>{' '}
          {readinessHintText()} {readinessSolanaDevnetText()}
        </Text>
      </View>
  );
}

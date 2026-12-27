/**
 * The editable fields several Settings sections share: a stored value
 * verified before it is saved (AaField), the question asked before a stored
 * value is removed (confirmClear), and the status line of a stored URL that
 * fails the https rule (ignoredUrlStatus).
 */
import { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { Button, useFieldLabels } from '../../components';
import { T } from '../../i18n/T';
import { localize, t, tx } from '../../i18n/index';
import { useTheme } from '../../theme';
import { maskUrlForDisplay } from '../../wallet/aa';
import { styles } from './styles';

/**
 * Status line for a stored endpoint URL that fails the https rule on read
 * (saved before the rule existed): the app does not use it, and the user
 * removes it explicitly. `reason` is the stored value's refusal message
 * from config/endpoint-url.ts.
 */
export function ignoredUrlStatus(reason: string, removeHint: string): string {
  return t('settings.ignoredUrl', { reason: localize(reason), hint: removeHint });
}

/**
 * Asks before a stored endpoint, key or address is removed (phase 11 item 6
 * finding F10): Clear is one tap away from Edit, and getting a verified
 * value back means pasting and verifying it again.
 */
export function confirmClear(what: string, onConfirm: () => void) {
  Alert.alert(
    t('settings.clear.title', { what }),
    tx('It is removed from this phone. To use it again you will need to paste it and verify it again.'),
    [
      { text: tx('Cancel'), style: 'cancel' },
      { text: tx('Clear'), style: 'destructive', onPress: onConfirm },
    ],
  );
}

/**
 * One editable AA field (bundler URL or factory address) with mandatory
 * save-time verification: the save button runs the checks and the value is
 * only persisted when they pass (../wallet/aa.ts refuses otherwise), so a
 * displayed value is always a verified one.
 */
export function AaField({
  label,
  placeholder,
  value,
  statusLine,
  ignoredReason = null,
  prefill = null,
  prefillNote = null,
  onSave,
  onClear,
  saveLabel = 'Verify & save',
  locked = false,
  clearable,
  clearControl,
}: {
  label: string;
  placeholder: string;
  value: string | null;
  /** Verification status for the stored value (shown when configured). */
  statusLine: string | null;
  /**
   * Set when a URL is stored but fails the https rule on read, so `value`
   * is null: the refusal reason, shown as a warning status line with the
   * Clear button (the only way the stored value is removed).
   */
  ignoredReason?: string | null;
  /**
   * Pinned default the editor starts from when no value is stored yet
   * (phase 4 item 6: the verified Sepolia factory). Saving still runs the
   * full verification — a prefill is a convenience, never a bypass.
   */
  prefill?: string | null;
  /** Explanatory line shown under the editor when the prefill was used. */
  prefillNote?: string | null;
  /** Verifies and persists; throws with a plain message on any failure. */
  onSave: (draft: string) => Promise<void>;
  onClear: () => Promise<void>;
  /** Button label; override when onSave does no network verification. */
  saveLabel?: string;
  /**
   * True when the mainnet readiness table does not allow this setting on
   * this network: Edit is switched off (Clear still works). The setters
   * refuse too, so this is presentation only.
   */
  locked?: boolean;
  /**
   * Whether the remove button is offered. Defaults to "a value or an
   * ignored value is stored"; set it when the shown value can be a
   * built-in default that there is nothing to remove for.
   */
  clearable?: boolean;
  /**
   * Wording of the remove button and its confirmation, for a field whose
   * removal brings back a built-in default rather than leaving nothing.
   * Defaults to "Clear" and the shared confirmClear text.
   */
  clearControl?: {
    label: string;
    accessibilityLabel: string;
    confirmTitle: string;
    confirmMessage: string;
  };
}) {
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [verifying, setVerifying] = useState(false);

  const save = async () => {
    setVerifying(true);
    try {
      await onSave(draft);
      setEditing(false);
    } catch (e) {
      Alert.alert(
        tx('Not saved — verification failed'),
        e instanceof Error ? localize(e.message) : tx('Verification failed.'),
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <View style={styles.aaField}>
      <Text accessibilityLabel={localize(label)} {...fieldLabel('aa', label).label} style={[styles.aaFieldLabel, { color: theme.textMuted }]}>{localize(label)}</Text>
      {editing ? (
        <View style={styles.endpointEditor}>
          <TextInput
            {...fieldLabel('aa', label).input}
            value={draft}
            onChangeText={setDraft}
            placeholder={localize(placeholder)}
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.endpointInput,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
            ]}
          />
          {prefill && draft === prefill && prefillNote ? (
            <Text style={[styles.aaVerified, { color: theme.textMuted }]}>{localize(prefillNote)}</Text>
          ) : null}
          {verifying ? (
            <Text style={[styles.aaStatus, { color: theme.textMuted }]}>
              <T>Verifying before saving…</T>
            </Text>
          ) : (
            <View style={styles.endpointButtons}>
              <Button title={saveLabel} onPress={() => void save()} style={styles.endpointButton} />
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => setEditing(false)}
                style={styles.endpointButton}
              />
            </View>
          )}
        </View>
      ) : (
        <View style={styles.endpointEditor}>
          <Text style={[styles.endpointUrl, { color: theme.textMuted }]} numberOfLines={2}>
            {value ? maskUrlForDisplay(value) : tx('Not configured')}
          </Text>
          {value && statusLine ? (
            <Text style={[styles.aaVerified, { color: theme.success }]}>{localize(statusLine)}</Text>
          ) : null}
          {!value && ignoredReason ? (
            <Text style={[styles.aaVerified, { color: theme.warningText }]}>
              {ignoredUrlStatus(ignoredReason, tx('Clear removes it.'))}
            </Text>
          ) : null}
          <View style={styles.endpointButtons}>
            <Button
              title="Edit"
              variant="secondary"
              // "Edit the 0x API key", not a bare "Edit" (pass p20c finding 11).
              accessibilityLabel={t('settings.field.editLabel', { what: localize(label) })}
              disabled={locked}
              onPress={() => {
                // Start from the stored value, else the pinned prefill
                // (the verified Sepolia defaults in test mode).
                setDraft(value ?? prefill ?? '');
                setEditing(true);
              }}
              style={styles.endpointButton}
            />
            {(clearable ?? Boolean(value || ignoredReason)) ? (
              <Button
                title={clearControl?.label ?? 'Clear'}
                variant="secondary"
                accessibilityLabel={clearControl?.accessibilityLabel ?? t('settings.field.clearLabel', { what: localize(label) })}
                onPress={() =>
                  clearControl
                    ? Alert.alert(localize(clearControl.confirmTitle), localize(clearControl.confirmMessage), [
                        { text: tx('Cancel'), style: 'cancel' },
                        { text: clearControl.label, onPress: () => void onClear() },
                      ])
                    : confirmClear(localize(label), () => void onClear())
                }
                style={styles.endpointButton}
              />
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
}

import { Switch, Text, View } from 'react-native';
import { Button, switchColors } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { AUTO_LOCK_CHOICES } from '../../config/prefs';
import { useTheme } from '../../theme';
import { AUTO_LOCK_HINT_WITH_PASSPHRASE, AUTO_LOCK_HINT_WITH_PIN } from '../../wallet/lock';
import type { LockKind } from '../../wallet/pin';
import { AUTO_LOCK_WITH_PASSPHRASE_NOTE, AUTO_LOCK_WITH_PIN_NOTE } from '../../wallet/duress';
import { styles } from './styles';

/**
 * Settings → Privacy & security: Hide amounts and the auto-lock choices,
 * with the hint that fits the app lock (on or off, PIN or passphrase).
 */
export function PrivacySection({
  hideAmounts,
  setHideAmounts,
  authAvailable,
  appPinOn,
  autoLockMs,
  setAutoLockMs,
  settingsLockKind,
}: {
  hideAmounts: boolean;
  setHideAmounts: (on: boolean) => Promise<void>;
  authAvailable: boolean | null;
  appPinOn: boolean;
  autoLockMs: number | null;
  setAutoLockMs: (ms: number | null) => Promise<void>;
  settingsLockKind: LockKind;
}) {
  const theme = useTheme();
  const { tx } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Privacy & security</T></Text>
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}><T>Hide amounts</T></Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={tx('Hide amounts')}
            accessibilityRole="switch"
            accessibilityState={{ checked: hideAmounts }}
            value={hideAmounts}
            onValueChange={(v) => void setHideAmounts(v)}
          />
        </View>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
            Masks every balance and activity amount as •••• (also toggleable
            with the eye on the Home screen). Addresses stay visible.
          </T>
        </Text>
        {authAvailable || appPinOn ? (
          <>
            <Text style={[styles.toggleLabel, { color: theme.text }]}>
              <T>Auto-lock</T>
            </Text>
            <View style={styles.endpointButtons}>
              {AUTO_LOCK_CHOICES.map((choice) =>
                // With an app PIN, "Off" is not offered (docs/DURESS_WALLET.md 2.3 item 7).
                appPinOn && choice.ms === null ? null : (
                  <Button
                    key={choice.label}
                    title={autoLockMs === choice.ms ? `✓ ${choice.label}` : choice.label}
                    variant={autoLockMs === choice.ms ? 'primary' : 'secondary'}
                    selected={autoLockMs === choice.ms}
                    onPress={() => void setAutoLockMs(choice.ms)}
                    style={styles.endpointButton}
                  />
                ),
              )}
            </View>
            {/* With the app PIN on, the lock is the PIN pad, not the device
                prompt (pass p21f finding 5); without it, the sentence below. */}
            {appPinOn ? (
              <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? AUTO_LOCK_HINT_WITH_PASSPHRASE : AUTO_LOCK_HINT_WITH_PIN}</T></Text>
            ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>
              When the app has been in the background at least this long, it
              locks behind the same biometric prompt as sending. While your
              recovery phrase (or the active account&apos;s imported key) is
              protected by biometrics, that prompt accepts only biometrics;
              otherwise your device passcode is offered as a fallback.
              While auto-lock is on, the wallet also starts locked every time
              it is opened afresh (after it was closed, swiped away or stopped
              by the system).
              Screen state is kept — locking never discards what you were
              doing.
              </T>
            </Text>
            )}
            {appPinOn ? <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? AUTO_LOCK_WITH_PASSPHRASE_NOTE : AUTO_LOCK_WITH_PIN_NOTE}</T></Text> : null}
          </>
        ) : authAvailable === false ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>
            Auto-lock with the device prompt is unavailable on this device:
            no biometric hardware or enrollment was found, so the unlock
            prompt could not appear. Set up a device passcode and biometrics
            to enable it, or turn on the app PIN below (it works without
            biometrics, but it is weaker than your device&apos;s own lock
            screen, which already protects the secure storage holding your
            recovery phrase).
            </T>
          </Text>
        ) : null}
      </View>
  );
}

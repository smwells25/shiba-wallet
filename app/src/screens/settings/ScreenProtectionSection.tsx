import { Switch, Text, View } from 'react-native';
import { Button, switchColors } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { NotificationSettingsSection } from '../../components/NotificationScheduler';
import { useTheme } from '../../theme';
import {
  SCREEN_PROTECTION_TITLE,
  describeScreenProtectionStatus,
  type ScreenProtectionStatus,
} from '../../wallet/screen-protection';
import { NOTIFICATIONS_SECTION_TITLE } from '../../wallet/notifications';
import type { LockKind } from '../../wallet/pin';
import {
  NOTIFICATIONS_OFF_WITH_PASSPHRASE,
  NOTIFICATIONS_OFF_WITH_PIN,
  SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE,
  SCREEN_PROTECTION_WITH_PIN_NOTE,
} from '../../wallet/duress';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → the app-wide screen protection, the notifications (or why
 * there are none while an app lock is on), and the links to the inbox and
 * the insights.
 *
 * The always-on note ('settings.screenProtection.always') names the screens
 * that keep their own protection whatever this setting: BackupScreen
 * (usePreventScreenCapture), Settings → Show recovery phrase ('seed-reveal'),
 * the private-key import and reveal screens, the subscription key hand-over,
 * the phrase import screen ('import-phrase') and the backup quiz
 * ('backup-quiz'), which is why the sentence says "show or take in".
 */
export function ScreenProtectionSection({
  appPinOn,
  screenProtection,
  setScreenProtection,
  settingsLockKind,
  screenProtectionStatus,
  navigation,
}: {
  appPinOn: boolean;
  screenProtection: boolean;
  setScreenProtection: (on: boolean) => Promise<void>;
  settingsLockKind: LockKind;
  screenProtectionStatus: ScreenProtectionStatus;
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  const { t, localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>{SCREEN_PROTECTION_TITLE}</T></Text>
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}>
            {t('settings.screenProtection.switch')}
          </Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={t('settings.screenProtection.switch')}
            accessibilityRole="switch"
            accessibilityState={{ checked: screenProtection, disabled: appPinOn }}
            value={screenProtection}
            disabled={appPinOn}
            onValueChange={(v) => void setScreenProtection(v)}
          />
        </View>
        {appPinOn ? <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE : SCREEN_PROTECTION_WITH_PIN_NOTE}</T></Text> : null}
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.screenProtection.platform')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.screenProtection.always')}</Text>
        <Text
          style={[
            styles.hint,
            { color: screenProtectionStatus.state === 'failed' ? theme.danger : theme.textMuted },
          ]}
        >
          {localize(describeScreenProtectionStatus(screenProtectionStatus))}
        </Text>
        {/* Privacy → Notifications (phase 17 item 2): local reminders, off by default.
            While an app PIN is on, no notification is posted at all and the
            section says why in one sentence (docs/DURESS_WALLET.md 7.4). */}
        {appPinOn ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}><T>{NOTIFICATIONS_SECTION_TITLE}</T></Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>{settingsLockKind === 'phr' ? NOTIFICATIONS_OFF_WITH_PASSPHRASE : NOTIFICATIONS_OFF_WITH_PIN}</T></Text>
          </View>
        ) : (
          <NotificationSettingsSection />
        )}
        <Button title="Open the inbox" variant="secondary" accessibilityHint="Lists what the wallet has told you: reminders, alerts, requests from connected apps that it sent, and speed-ups and cancellations" onPress={() => navigation.navigate('Inbox')} />
        <Button title={t('insights.open')} variant="secondary" accessibilityHint={t('insights.open.hint')} onPress={() => navigation.navigate('Insights')} />
      </View>
  );
}

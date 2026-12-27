import { useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { Button } from '../../components';
import { useI18n } from '../../i18n/useI18n';
import { LANGUAGE_CHOICES, type LanguageChoice, type StringId } from '../../i18n/index';
import { appLanguage } from '../../i18n/app-language';
import { useTheme } from '../../theme';
import { TechnicalDetail } from '../../wallet/connectivity';
import { styles } from './styles';

/**
 * Settings → Language (phase 22 item 6): System, English or Español. The
 * choice is stored device-wide through the storage seam
 * (i18n/language-store.ts), so every wallet profile opens in the same
 * language; it is saved first and applied only after the write succeeded.
 */
const LANGUAGE_LABEL_ID: Readonly<Record<LanguageChoice, StringId>> = {
  system: 'settings.language.system',
  en: 'settings.language.en',
  es: 'settings.language.es',
};

export function LanguageSection() {
  const theme = useTheme();
  const { language, t } = useI18n();
  const controller = appLanguage();
  const choice = useSyncExternalStore(controller.subscribe, controller.choice, controller.choice);
  // The store's own error text when the last save failed (pass p22b: the
  // device answered the failure sentence with no way to read its cause).
  const [failed, setFailed] = useState<string | null>(null);
  const choose = (next: LanguageChoice) => {
    setFailed(null);
    controller.choose(next).catch((e: unknown) => setFailed(e instanceof Error ? e.message || e.name : String(e)));
  };
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('settings.language.title')}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.intro')}</Text>
      <View style={styles.endpointButtons}>
        {LANGUAGE_CHOICES.map((c) => {
          const label = t(LANGUAGE_LABEL_ID[c]);
          return (
            <Button
              key={c}
              title={choice === c ? `✓ ${label}` : label}
              variant={choice === c ? 'primary' : 'secondary'}
              selected={choice === c}
              accessibilityHint={t('settings.language.choose.hint')}
              onPress={() => choose(c)}
              style={styles.endpointButton}
            />
          );
        })}
      </View>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {t('settings.language.inUse', { language: t(LANGUAGE_LABEL_ID[language]) })}
      </Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.draft')}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.amounts')}</Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('settings.language.shared')}</Text>
      {failed !== null ? (
        <>
          <Text style={[styles.hint, { color: theme.danger }]}>{t('settings.language.saveFailed')}</Text>
          <TechnicalDetail text={failed} />
        </>
      ) : null}
    </View>
  );
}

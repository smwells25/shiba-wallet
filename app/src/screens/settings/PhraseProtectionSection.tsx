import { Text, View } from 'react-native';
import { Button, WarningBox } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { t } from '../../i18n/index';
import { useTheme } from '../../theme';
import { type ProtectionStatusView } from '../../wallet/phrase-protection-copy';
import { styles } from './styles';

/**
 * Settings → Recovery phrase protection: where the phrase is kept, and
 * "Protect with biometrics", shown only while the status has a text. The
 * status and the protect step stay the screen's, because the reveal and the
 * readiness reasons read the same status.
 */
export function PhraseProtectionSection({
  protectionView,
  protecting,
  onProtect,
}: {
  protectionView: ProtectionStatusView | null;
  protecting: boolean;
  onProtect: () => void;
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
      protectionView?.text ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Recovery phrase protection</T></Text>
          {protectionView.warning ? (
            <WarningBox>{protectionView.text}</WarningBox>
          ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(protectionView.text)}</Text>
          )}
          {protectionView.note ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(protectionView.note)}</Text>
          ) : null}
          {protectionView.importedNote ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(protectionView.importedNote)}</Text>
          ) : null}
          {protectionView.showProtectButton ? (
            <Button
              title={protecting ? 'Protecting…' : t('settings.protect.titleButton')}
              variant="secondary"
              disabled={protecting}
              onPress={onProtect}
            />
          ) : null}
        </View>
      ) : null
  );
}

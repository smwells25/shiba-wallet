import { ScrollView } from '../../components/ScrollView';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { LanguageSection } from './LanguageSection';
import { styles } from './styles';

/**
 * Settings → Language: System, English or Español.
 */
export function SettingsLanguageScreen() {
  const theme = useTheme();

  return (
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
      <LanguageSection />
    </ScrollView>
  );
}

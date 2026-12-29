import { useCallback, useState } from 'react';
import { ScrollView } from '../../components/ScrollView';
import { useFocusEffect } from '@react-navigation/native';
import { screenStyle } from '../../components';
import { type PhraseProtectionState } from '../../config/readiness';
import { useTheme } from '../../theme';
import { storageProtection, type StorageProtection } from '../../wallet/storage';
import { ReadinessSection } from './ReadinessSection';
import { styles } from './styles';

/**
 * Settings → Mainnet readiness: what is ready for a main network and what
 * is not, with this phone's phrase storage read again on focus.
 */
export function SettingsReadinessScreen() {
  const theme = useTheme();
  // Where the recovery phrase is kept (wallet/storage.ts), re-read on focus:
  // a biometric change elsewhere on the phone can change it at any time.
  const [protection, setProtection] = useState<StorageProtection | null>(null);
  const reloadProtection = useCallback(() => {
    storageProtection().then(setProtection, () => setProtection(null));
  }, []);
  useFocusEffect(reloadProtection);
  // The readiness reasons name this phone's phrase storage (F6).
  const phraseState: PhraseProtectionState =
    protection?.phrase === 'protected'
      ? 'protected'
      : protection?.phrase === 'standard' || protection?.phrase === 'unreadable'
        ? 'unprotected'
        : 'unknown';

  return (
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
      <ReadinessSection phraseState={phraseState} />
    </ScrollView>
  );
}

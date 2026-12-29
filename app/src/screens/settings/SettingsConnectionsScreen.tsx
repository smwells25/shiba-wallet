import { useCallback, useEffect, useState } from 'react';
import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { getWcProjectIdSetting, type WcProjectIdSetting } from '../../wallet/walletconnect';
import { WalletConnectSection } from './WalletConnectSection';
import { AppsSection } from './AppsSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsConnections'>;

/**
 * Settings → Connections: WalletConnect (its project id and the connected
 * apps) and the in-app browser.
 */
export function SettingsConnectionsScreen({ navigation }: Props) {
  const theme = useTheme();
  const [wcProject, setWcProject] = useState<WcProjectIdSetting | null>(null);

  const reloadWcProjectId = useCallback(() => {
    getWcProjectIdSetting().then(setWcProject, () => setWcProject(null));
  }, []);

  useEffect(reloadWcProjectId, [reloadWcProjectId]);

  return (
    <ScrollView
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // iOS: a focused field is scrolled above the keyboard and the button
      // under it is one drag away (see ImportKeyScreen.tsx). Android ignores
      // the prop.
      automaticallyAdjustKeyboardInsets
    >
      <WalletConnectSection
        wcProject={wcProject}
        reloadWcProjectId={reloadWcProjectId}
        navigation={navigation}
      />

      <AppsSection navigation={navigation} />
    </ScrollView>
  );
}

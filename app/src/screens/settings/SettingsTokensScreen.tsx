import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { usePrefs } from '../../wallet/PrefsContext';
import { TokensSection } from './TokensSection';
import { TokenApprovalsSection } from './TokenApprovalsSection';
import { ContactsSection } from './ContactsSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsTokens'>;

/**
 * Settings → Tokens and contacts: the tracked tokens, the token approvals
 * and the contacts.
 */
export function SettingsTokensScreen({ navigation }: Props) {
  const theme = useTheme();
  const { evmChain } = usePrefs();

  return (
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
      <TokensSection
        evmChain={evmChain}
        navigation={navigation}
      />

      <TokenApprovalsSection navigation={navigation} />

      <ContactsSection navigation={navigation} />
    </ScrollView>
  );
}

import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import type { EvmChainProfile } from '../../config/evm-chain';
import { useTheme } from '../../theme';
import { settingsTokensFeeSentence } from '../../wallet/token-gas';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → Tokens: the link to Manage tokens, with the active network.
 */
export function TokensSection({
  evmChain,
  navigation,
}: {
  evmChain: EvmChainProfile;
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  const { t, localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Tokens</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Track ERC-20 tokens on the Home screen: balances, and sending them.</T>{' '}
          {localize(settingsTokensFeeSentence())}{' '}
          {t('settings.tokens.perNetwork', { network: evmChain.label })}
        </Text>
        <Button
          title="Manage tokens"
          variant="secondary"
          onPress={() => navigation.navigate('Tokens')}
        />
      </View>
  );
}

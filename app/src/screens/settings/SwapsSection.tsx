import { Text, View } from 'react-native';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { localDateLabel } from '../../config/dates';
import { useTheme } from '../../theme';
import type { ChainAccount } from '../../wallet/WalletContext';
import { clearSwapApiKey, setSwapApiKey, type SwapConfig } from '../../wallet/swap';
import { EVM_CHAIN_ID } from '../../wallet/send';
import { AaField } from './fields';
import { styles } from './styles';

/**
 * Settings → Swaps: the 0x API key, verified with the wallet's Ethereum address.
 */
export function SwapsSection({
  swapConfig,
  accounts,
  reloadSwapConfig,
}: {
  swapConfig: SwapConfig | null;
  accounts: readonly ChainAccount[];
  reloadSwapConfig: () => void;
}) {
  const theme = useTheme();
  const { t, tx } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Swaps</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Swapping (the Swap link on the Home screen) is priced by the 0x
          aggregator and needs your own API key — create one for free at
          dashboard.0x.org. The key is stored only on this device and sent
          only to api.0x.org with quote requests; it is never bundled or
          committed anywhere. Saving verifies the key first with one live
          quote request (nothing is traded), and a rejected key is not
          saved. The feature stays off until a key is saved here.</T>
        </Text>
        <AaField
          label="0x API key"
          placeholder={tx('API key from dashboard.0x.org')}
          value={swapConfig?.apiKey ?? null}
          statusLine={
            swapConfig?.apiKey
              ? t('settings.swaps.keyVerified', { date: localDateLabel(swapConfig.verifiedAt) })
              : null
          }
          onSave={async (draft) => {
            const taker = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address;
            if (!taker) {
              throw new Error(tx('No Ethereum address is available to verify the key with.'));
            }
            await setSwapApiKey(draft, taker);
            reloadSwapConfig();
          }}
          onClear={async () => {
            await clearSwapApiKey();
            reloadSwapConfig();
          }}
        />
      </View>
  );
}

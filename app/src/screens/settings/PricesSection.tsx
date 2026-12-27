import { Switch, Text, View } from 'react-native';
import { switchColors } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { localDateLabel } from '../../config/dates';
import { useTheme } from '../../theme';
import { clearPriceDemoKey, setPriceDemoKey, type PriceConfig } from '../../wallet/prices';
import { AaField } from './fields';
import { styles } from './styles';

/**
 * Settings → Prices: the fiat switch and the optional CoinGecko Demo key.
 */
export function PricesSection({
  showFiat,
  setShowFiat,
  priceConfig,
  reloadPriceConfig,
}: {
  showFiat: boolean;
  setShowFiat: (on: boolean) => Promise<void>;
  priceConfig: PriceConfig | null;
  reloadPriceConfig: () => void;
}) {
  const theme = useTheme();
  const { t, tx } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Prices</T></Text>
        <View style={styles.toggleRow}>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={[styles.toggleLabel, { color: theme.text }]}><T>Show fiat values (USD)</T></Text>
          <Switch {...switchColors(theme)}
            accessibilityLabel={tx('Show fiat values (USD)')}
            accessibilityRole="switch"
            accessibilityState={{ checked: showFiat }}
            value={showFiat}
            onValueChange={(v) => void setShowFiat(v)}
          />
        </View>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>Shows an approximate US-dollar value next to balances and on the
          send and swap confirmation screens. Prices are fetched from
          CoinGecko (api.coingecko.com), which sees your IP address and
          which assets are being priced — never your addresses or balances.
          Turning this off stops all price requests. Prices are indicative
          only; the exact crypto amount is always the one that counts, and
          test-network assets are never priced.</T>
        </Text>
        {showFiat ? (
          <>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Optional: a free CoinGecko Demo API key (from your CoinGecko
              developer dashboard) gives a higher rate limit than keyless
              requests. It is stored only on this device and sent only to
              api.coingecko.com. Saving runs one live price request with the
              key first, and nothing is saved if it fails. CoinGecko does not
              offer a way to confirm a Demo key is genuine, so a pass means
              the request with the key worked.</T>
            </Text>
            <AaField
              label="CoinGecko Demo API key (optional)"
              placeholder={tx('Demo API key from CoinGecko')}
              value={priceConfig?.demoApiKey ?? null}
              statusLine={
                priceConfig?.demoApiKey
                  ? t('settings.prices.keyChecked', { date: localDateLabel(priceConfig.verifiedAt) })
                  : null
              }
              onSave={async (draft) => {
                await setPriceDemoKey(draft);
                reloadPriceConfig();
              }}
              onClear={async () => {
                await clearPriceDemoKey();
                reloadPriceConfig();
              }}
            />
          </>
        ) : null}
      </View>
  );
}

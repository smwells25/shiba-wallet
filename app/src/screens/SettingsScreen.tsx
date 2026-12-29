import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ScrollView } from '../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation';
import { screenStyle } from '../components';
import { ListRow } from '../ui/ListRow';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { appLanguage } from '../i18n/app-language';
import { useTheme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { appScreenProtection } from '../wallet/screen-protection';
import { localAuthAvailable } from '../wallet/biometric';
import { getSwapConfig, type SwapConfig } from '../wallet/swap';
import { appLockKind } from '../wallet/duress';
import { styles } from './settings/styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

/**
 * Settings: an index of the settings' groups. Each row opens a sub-screen of
 * its own (src/screens/settings/Settings*Screen.tsx) that draws the group's
 * sections; a row's value under its title states what the screen already
 * knows (the active account, the lock, the network, what is off, the
 * language), read from stored settings and never from a node or the key
 * vault. The everyday groups come first, then reference, developer tools and
 * the Danger zone.
 */
export function SettingsScreen({ navigation }: Props) {
  const theme = useTheme();
  // Localisation (phase 22 item 6): the screen re-renders when the language
  // changes; its title follows it (in English the route name it showed before).
  const { language, t } = useI18n();
  React.useLayoutEffect(() => {
    navigation.setOptions({ title: t('settings.title') });
  }, [navigation, language, t]);
  const { activeAccount, accountListUnreadable } = useWallet();
  const { evmChain, autoLockMs, showFiat, appPinOn } = usePrefs();
  // The app lock's kind (a device fact read at launch): the lock's value says
  // "PIN" or "passphrase" accordingly.
  const settingsLockKind = React.useSyncExternalStore(appLockKind.subscribe, appLockKind.get);
  // A failed attempt is also retried whenever Settings comes into view.
  useFocusEffect(
    useCallback(() => {
      void appScreenProtection().retryIfFailed();
    }, []),
  );
  // Whether a local-auth prompt would actually appear: auto-lock is offered
  // only then, so without the app PIN the lock's value waits for this read.
  const [authAvailable, setAuthAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    localAuthAvailable().then(
      (ok) => {
        if (!cancelled) setAuthAvailable(ok);
      },
      () => {
        if (!cancelled) setAuthAvailable(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  // The stored 0x key, read again whenever the index comes into view: the
  // Prices and swaps sub-screen may have saved or cleared it.
  const [swapConfig, setSwapConfigState] = useState<SwapConfig | null>(null);
  const reloadSwapConfig = useCallback(() => {
    getSwapConfig().then(setSwapConfigState, () => setSwapConfigState(null));
  }, []);
  useFocusEffect(reloadSwapConfig);
  const languageChoice = React.useSyncExternalStore(appLanguage().subscribe, appLanguage().choice, appLanguage().choice);

  const accountsValue = accountListUnreadable ? t('settings.index.accounts.unreadable') : (activeAccount?.name ?? null);
  // The auto-lock time in words, from the table's entries for the two times the setting offers.
  const autoLockTime =
    autoLockMs === 60_000 ? t('settings.autoLock.1min') : autoLockMs === 300_000 ? t('settings.autoLock.5min') : null;
  const lockValue = appPinOn
    ? t(settingsLockKind === 'phr' ? 'settings.index.lock.passphrase' : 'settings.index.lock.pin')
    : authAvailable !== true
      ? null
      : autoLockTime !== null
        ? t('settings.index.lock.auto', { time: autoLockTime })
        : t('settings.index.lock.off');
  const pricesValue = [
    showFiat ? null : t('settings.index.prices.fiatOff'),
    swapConfig !== null && !swapConfig.apiKey ? t('settings.index.prices.swapsOff') : null,
  ].filter((part) => part !== null).join(' · ');
  const languageValue =
    languageChoice === 'system'
      ? t('settings.index.language.system', { language: t(language === 'es' ? 'settings.language.es' : 'settings.language.en') })
      : t(languageChoice === 'es' ? 'settings.language.es' : 'settings.language.en');

  return (
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
      <View style={styles.section}>
        <ListRow title={t('settings.group.accounts')} value={accountsValue} onPress={() => navigation.navigate('SettingsAccounts')} />
        <ListRow title={t('settings.section.privacySecurity')} value={lockValue} onPress={() => navigation.navigate('SettingsPrivacy')} />
        <ListRow title={t('settings.group.networks')} value={evmChain.label} onPress={() => navigation.navigate('SettingsNetworks')} />
        <ListRow title={t('receive.smart.label')} onPress={() => navigation.navigate('SettingsSmartAccount')} />
        <ListRow title={t('settings.group.connections')} onPress={() => navigation.navigate('SettingsConnections')} />
        <ListRow title={t('settings.group.tokens')} onPress={() => navigation.navigate('SettingsTokens')} />
        <ListRow title={t('settings.group.prices')} value={pricesValue} onPress={() => navigation.navigate('SettingsPrices')} />
        <ListRow title={t('settings.language.title')} value={languageValue} onPress={() => navigation.navigate('SettingsLanguage')} />
      </View>

      <View style={styles.section}>
        <ListRow title={t('settings.section.readiness')} onPress={() => navigation.navigate('SettingsReadiness')} />
        <ListRow title={t('settings.section.developer')} onPress={() => navigation.navigate('SettingsDeveloper')} />
        <ListRow title={t('settings.section.danger')} danger onPress={() => navigation.navigate('SettingsDanger')} />
      </View>

      <Text style={[styles.about, { color: theme.textMuted }]}>
        <T>Shiba Wallet is non-custodial: keys are generated, stored and used
        only on this device.</T>
      </Text>
    </ScrollView>
  );
}

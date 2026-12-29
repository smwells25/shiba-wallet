import React from 'react';
import { ScrollView } from '../../components/ScrollView';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { usePrefs } from '../../wallet/PrefsContext';
import { minimumFeeRehearsalArmed, subscribeMinimumFeeRehearsal } from '../../wallet/send';
import {
  navigationBarOutcomeLine,
  navigationBarStyleOutcome,
  subscribeNavigationBarStyleOutcome,
} from '../../wallet/navigation-bar';
import { DeveloperSection } from './DeveloperSection';
import { styles } from './styles';

/**
 * Settings → Developer: the minimum-fee rehearsal and the PIN hashing
 * measurement (test networks only), and the navigation bar's last style
 * attempt (Android only).
 */
export function SettingsDeveloperScreen() {
  const theme = useTheme();
  const { evmChain } = usePrefs();
  const navigationBarOutcome = React.useSyncExternalStore(subscribeNavigationBarStyleOutcome, navigationBarStyleOutcome);
  const navigationBarLine = navigationBarOutcomeLine(navigationBarOutcome);
  // The one-shot minimum-fee rehearsal, offered on test networks only
  // (send.ts; memory only).
  const minimumFeeArmed = React.useSyncExternalStore(subscribeMinimumFeeRehearsal, () =>
    minimumFeeRehearsalArmed(evmChain.caip2),
  );

  return (
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
      <DeveloperSection
        evmChain={evmChain}
        minimumFeeArmed={minimumFeeArmed}
        navigationBarLine={navigationBarLine}
      />
    </ScrollView>
  );
}

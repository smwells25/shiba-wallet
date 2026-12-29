import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RootStackParamList } from '../../navigation';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { usePrefs } from '../../wallet/PrefsContext';
import { appScreenProtection } from '../../wallet/screen-protection';
import { localAuthAvailable } from '../../wallet/biometric';
import { appLockKind } from '../../wallet/duress';
import { PrivacySection } from './PrivacySection';
import { ScreenProtectionSection } from './ScreenProtectionSection';
import { AppPinSection } from './AppPinSection';
import { SpendingLimitsSection } from './SpendingLimitsSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsPrivacy'>;

/**
 * Settings → Privacy & security: hiding amounts and auto-lock, the
 * app-wide screen protection and notifications, the app PIN, and the
 * app-enforced spending limits.
 */
export function SettingsPrivacyScreen({ navigation }: Props) {
  const theme = useTheme();
  // The app lock's section scrolls this sub-screen to its form (scrollTo).
  const scrollRef = useRef<ScrollView>(null);
  const scrollToSection = useCallback((y: number) => {
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  }, []);
  const { hideAmounts, setHideAmounts, autoLockMs, setAutoLockMs, appPinOn } = usePrefs();
  // The app lock's kind (a device fact read at launch): the notes below that
  // name the lock say "PIN" or "passphrase" accordingly (phase 22 polish).
  const settingsLockKind = React.useSyncExternalStore(appLockKind.subscribe, appLockKind.get);
  // The app-wide screen protection.
  const { screenProtection, setScreenProtection } = usePrefs();
  const screenProtectionStatus = React.useSyncExternalStore(
    appScreenProtection().subscribe,
    appScreenProtection().status,
  );
  // A failed attempt is also retried whenever this sub-screen comes into view
  // (and whenever the index does).
  useFocusEffect(
    useCallback(() => {
      void appScreenProtection().retryIfFailed();
    }, []),
  );
  // Auto-lock is only offered when a local-auth prompt would actually
  // appear; see the note in the Privacy & security section below.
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

  return (
    <ScrollView
      ref={scrollRef}
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // iOS: a focused field is scrolled above the keyboard and the button
      // under it is one drag away (see ImportKeyScreen.tsx). Android ignores
      // the prop.
      automaticallyAdjustKeyboardInsets
    >
      <PrivacySection
        hideAmounts={hideAmounts}
        setHideAmounts={setHideAmounts}
        authAvailable={authAvailable}
        appPinOn={appPinOn}
        autoLockMs={autoLockMs}
        setAutoLockMs={setAutoLockMs}
        settingsLockKind={settingsLockKind}
      />

      <ScreenProtectionSection
        appPinOn={appPinOn}
        screenProtection={screenProtection}
        setScreenProtection={setScreenProtection}
        settingsLockKind={settingsLockKind}
        screenProtectionStatus={screenProtectionStatus}
        navigation={navigation}
      />

      <AppPinSection scrollTo={scrollToSection} />

      <SpendingLimitsSection navigation={navigation} />
    </ScrollView>
  );
}

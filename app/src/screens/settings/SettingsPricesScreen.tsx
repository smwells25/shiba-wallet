import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList, SettingsSectionId } from '../../navigation';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { useWallet } from '../../wallet/WalletContext';
import { usePrefs } from '../../wallet/PrefsContext';
import { getSwapConfig, type SwapConfig } from '../../wallet/swap';
import { getPriceConfig, type PriceConfig } from '../../wallet/prices';
import { PricesSection } from './PricesSection';
import { SwapsSection } from './SwapsSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsPrices'>;

/**
 * Settings → Prices and swaps: fiat values and the price source, and the 0x
 * API key of swaps. The Swap screen opens this sub-screen at Swaps
 * (`section: 'swaps'`), which comes below Prices' notes.
 */
export function SettingsPricesScreen({ route }: Props) {
  const theme = useTheme();
  // Section anchors (F7): a screen can open Settings at a section
  // (route param `section`). Each anchored section reports its y offset in
  // the scroll content; while a section is pending, every layout pass of
  // that section scrolls to it again, because sections above it (endpoint
  // lists, status lines) finish loading after the first pass and push it
  // down. The user's first drag ends the pending state.
  const scrollRef = useRef<ScrollView>(null);
  const pendingSection = useRef<SettingsSectionId | null>(route.params?.section ?? null);
  const requestedSection = route.params?.section ?? null;
  const sectionOffsets = useRef<Partial<Record<SettingsSectionId, number>>>({});
  const scrollToSection = useCallback((y: number) => {
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  }, []);
  useEffect(() => {
    pendingSection.current = requestedSection;
    // Already laid out (Settings was open and got new params): scroll now.
    const known = requestedSection ? sectionOffsets.current[requestedSection] : undefined;
    if (known !== undefined) scrollToSection(known);
  }, [requestedSection, scrollToSection]);
  const onSectionLayout = useCallback(
    (id: SettingsSectionId, y: number) => {
      sectionOffsets.current[id] = y;
      if (pendingSection.current === id) scrollToSection(y);
    },
    [scrollToSection],
  );
  const { accounts } = useWallet();
  const { showFiat, setShowFiat } = usePrefs();
  const [swapConfig, setSwapConfigState] = useState<SwapConfig | null>(null);
  const reloadSwapConfig = useCallback(() => {
    getSwapConfig().then(setSwapConfigState, () => setSwapConfigState(null));
  }, []);

  useEffect(reloadSwapConfig, [reloadSwapConfig]);

  const [priceConfig, setPriceConfigState] = useState<PriceConfig | null>(null);
  const reloadPriceConfig = useCallback(() => {
    getPriceConfig().then(setPriceConfigState, () => setPriceConfigState(null));
  }, []);

  useEffect(reloadPriceConfig, [reloadPriceConfig]);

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
      onScrollBeginDrag={() => {
        pendingSection.current = null;
      }}
    >
      <PricesSection
        showFiat={showFiat}
        setShowFiat={setShowFiat}
        priceConfig={priceConfig}
        reloadPriceConfig={reloadPriceConfig}
      />

      {/* The anchor of the Swaps section: an empty view whose top is the end
          of Prices. Its negative margin takes back the scroll's gap above it,
          so Swaps stands where it would without it, one gap below. */}
      <View
        style={{ marginTop: -styles.content.gap }}
        onLayout={(e) => onSectionLayout('swaps', e.nativeEvent.layout.y + styles.content.gap)}
      />

      <SwapsSection
        swapConfig={swapConfig}
        accounts={accounts}
        reloadSwapConfig={reloadSwapConfig}
      />
    </ScrollView>
  );
}

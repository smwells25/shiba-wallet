import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Share, Text } from 'react-native';
import { ScrollView } from '../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RootStackParamList, SettingsSectionId } from '../navigation';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import { screenStyle } from '../components';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { AccountsSection } from '../components/AccountsSection';
import { RecordsBackupSection } from './RecordsBackupSection';
import { NetworkEndpoint, getAllEndpoints } from '../config/networks';
import { type PhraseProtectionState } from '../config/readiness';
import { useTheme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { appScreenProtection } from '../wallet/screen-protection';
import { localAuthAvailable, requireLocalAuth } from '../wallet/biometric';
import { WIPE_CHECK_TARGET, wipeAfterDeviceCheck } from './settings/wipe-flow';
import { storageProtection, upgradePhraseProtection, type StorageProtection } from '../wallet/storage';
import {
  protectConfirmMessage,
  PROTECT_CONFIRM_TITLE,
  describeProtectionStatus,
  describeRevealFailure,
  describeUpgradeOutcome,
} from '../wallet/phrase-protection-copy';
import { getWcProjectIdSetting, type WcProjectIdSetting } from '../wallet/walletconnect';
import { getSwapConfig, type SwapConfig } from '../wallet/swap';
import { getPriceConfig, type PriceConfig } from '../wallet/prices';
import { minimumFeeRehearsalArmed, subscribeMinimumFeeRehearsal } from '../wallet/send';
import { exportAllRecordsText, loadRecoveryRecords } from '../wallet/recovery';
import {
  navigationBarOutcomeLine,
  navigationBarStyleOutcome,
  subscribeNavigationBarStyleOutcome,
} from '../wallet/navigation-bar';
import { appLockKind, wipeWithLockNote } from '../wallet/duress';
import { BackupSection } from './settings/BackupSection';
import { PhraseProtectionSection } from './settings/PhraseProtectionSection';
import { PrivacySection } from './settings/PrivacySection';
import { ScreenProtectionSection } from './settings/ScreenProtectionSection';
import { PricesSection } from './settings/PricesSection';
import { NetworkEndpointsSection } from './settings/NetworkEndpointsSection';
import { HistoryIndexerSection } from './settings/HistoryIndexerSection';
import { NftIndexerSection } from './settings/NftIndexerSection';
import { ReadinessSection } from './settings/ReadinessSection';
import { AccountAbstractionSection } from './settings/AccountAbstractionSection';
import { UpgradeAccountSection } from './settings/UpgradeAccountSection';
import { SessionKeysSection } from './settings/SessionKeysSection';
import { GuardiansSection } from './settings/GuardiansSection';
import { PasskeySection } from './settings/PasskeySection';
import { WalletConnectSection } from './settings/WalletConnectSection';
import { AppsSection } from './settings/AppsSection';
import { MultisigSection } from './settings/MultisigSection';
import { ContactsSection } from './settings/ContactsSection';
import { ProveOwnershipSection } from './settings/ProveOwnershipSection';
import { TokensSection } from './settings/TokensSection';
import { SpendingLimitsSection } from './settings/SpendingLimitsSection';
import { TokenApprovalsSection } from './settings/TokenApprovalsSection';
import { SwapsSection } from './settings/SwapsSection';
import { DeveloperSection } from './settings/DeveloperSection';
import { DangerZoneSection } from './settings/DangerZoneSection';
import { AppPinSection } from './settings/AppPinSection';
import { LanguageSection } from './settings/LanguageSection';
import { styles } from './settings/styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

/**
 * Settings: RPC endpoint configuration per chain, token management entry
 * point, reveal the seed phrase behind a confirmation gate, and wipe the
 * wallet behind a double confirmation.
 */

/**
 * Settings → Developer: the Solana devnet switch (phase 24 item 1). Its label
 * and the two notes are table entries since phase 28 item 5
 * (settings.solanaDevnet.*), English unchanged.
 */
export function SettingsScreen({ navigation, route }: Props) {
  const theme = useTheme();
  // Localisation (phase 22 item 6): the screen re-renders when the language
  // changes; its title follows it (in English the route name it showed before).
  const { language, t, tx, localize } = useI18n();
  React.useLayoutEffect(() => {
    navigation.setOptions({ title: t('settings.title') });
  }, [navigation, language, t]);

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
  const { revealMnemonic, wipe, accounts, accountList, watchOnlyAccounts, multisigAccounts } = useWallet();
  // Imported accounts (feature 12, ADR D9): the phrase does not back them up,
  // so the backup, reveal and wipe texts name them.
  const importedAccounts = accountList.filter((a) => a.imported);
  // Accounts the list above shows that have no key of their own.
  const keylessListed = watchOnlyAccounts.length > 0 || multisigAccounts.length > 0;
  const importedNames = importedAccounts.map((a) => a.name).join(', ');
  const {
    testNetwork,
    setTestNetwork,
    customNetworks,
    evmChain,
    hideAmounts,
    setHideAmounts,
    autoLockMs,
    setAutoLockMs,
    showFiat,
    setShowFiat,
    appPinOn,
  } = usePrefs();
  // The app lock's kind (a device fact read at launch): the notes below that
  // name the lock say "PIN" or "passphrase" accordingly (phase 22 polish).
  const settingsLockKind = React.useSyncExternalStore(appLockKind.subscribe, appLockKind.get);
  const navigationBarOutcome = React.useSyncExternalStore(subscribeNavigationBarStyleOutcome, navigationBarStyleOutcome);
  const navigationBarLine = navigationBarOutcomeLine(navigationBarOutcome);
  // Settings → Privacy (phase 17 item 0): the app-wide screen protection.
  const { screenProtection, setScreenProtection } = usePrefs();
  // Settings → Developer (phase 24 item 1): the Solana slot on devnet.
  const { solanaDevnet, setSolanaDevnet } = usePrefs();
  // Settings → Developer (phase 28 item 2): the Bitcoin slot on signet.
  const { bitcoinSignet, setBitcoinSignet } = usePrefs();
  const screenProtectionStatus = React.useSyncExternalStore(
    appScreenProtection().subscribe,
    appScreenProtection().status,
  );
  // Settings → Developer (phase 21 item 3): the one-shot minimum-fee
  // rehearsal, offered on test networks only (send.ts; memory only).
  const minimumFeeArmed = React.useSyncExternalStore(subscribeMinimumFeeRehearsal, () =>
    minimumFeeRehearsalArmed(evmChain.caip2),
  );
  // A failed attempt is also retried whenever Settings comes into view.
  useFocusEffect(
    useCallback(() => {
      void appScreenProtection().retryIfFailed();
    }, []),
  );
  const [revealed, setRevealed] = useState<string | null>(null);

  // Block screenshots while the revealed recovery phrase is on screen
  // (and re-allow when it is hidden or the screen unmounts). Uses a
  // dedicated key so other screens' guards are unaffected.
  useEffect(() => {
    if (revealed) {
      preventScreenCaptureAsync('seed-reveal').catch(() => {});
      return () => {
        allowScreenCaptureAsync('seed-reveal').catch(() => {});
      };
    }
    return undefined;
  }, [revealed]);
  const [endpoints, setEndpoints] = useState<NetworkEndpoint[]>([]);
  const [wcProject, setWcProject] = useState<WcProjectIdSetting | null>(null);
  // Auto-lock is only offered when a local-auth prompt would actually
  // appear; see the note in the Privacy & security section below.
  const [authAvailable, setAuthAvailable] = useState<boolean | null>(null);

  const reloadEndpoints = useCallback(() => {
    getAllEndpoints().then(setEndpoints, () => setEndpoints([]));
  }, []);

  // testNetwork is a deliberate trigger here even though the effect body does
  // not read it: changing the developer test-network choice (including
  // Sepolia ↔ Base Sepolia, where the on/off `sepolia` flag stays true) must
  // reload the endpoint list at once so the EVM row (and the AA and indexer
  // sections keyed off it) swap to the active network immediately.
  useEffect(() => {
    reloadEndpoints();
  }, [reloadEndpoints, testNetwork]);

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

  // The EVM-dependent sections (history indexer, Account Abstraction) are
  // keyed by the ACTIVE EVM network so their configuration lands under the
  // active chain id — 'eip155:11155111' in Sepolia test mode. forChainId
  // (the stable slot id) still links each row to its wallet account.
  const evmEndpoints = endpoints.filter((e) => e.network.kind === 'evm-jsonrpc');

  const reloadWcProjectId = useCallback(() => {
    getWcProjectIdSetting().then(setWcProject, () => setWcProject(null));
  }, []);

  useEffect(reloadWcProjectId, [reloadWcProjectId]);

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

  // Where the recovery phrase is kept (wallet/storage.ts). Re-read on
  // focus, after "Protect with biometrics" and after a reveal, because a
  // biometric change elsewhere on the phone can change it at any time.
  const [protection, setProtection] = useState<StorageProtection | null>(null);
  const [protecting, setProtecting] = useState(false);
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

  const onProtect = () => {
    // PROTECT_CONFIRM_MESSAGE, extended when imported keys move too.
    Alert.alert(localize(PROTECT_CONFIRM_TITLE), localize(protectConfirmMessage(protection)), [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: tx('Protect'),
        onPress: async () => {
          setProtecting(true);
          try {
            const result = await upgradePhraseProtection().catch((e: unknown) => ({
              outcome: 'failed' as const,
              detail: e instanceof Error ? e.message : null,
            }));
            const { title, message } = describeUpgradeOutcome(result);
            Alert.alert(localize(title), localize(message));
          } finally {
            setProtecting(false);
            reloadProtection();
          }
        },
      },
    ]);
  };

  const onReveal = () => {
    Alert.alert(
      tx('Show recovery phrase?'),
      tx('Make sure no one can see your screen. Anyone who sees these words can steal the funds of every account in this wallet.'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Show it'),
          style: 'destructive',
          onPress: async () => {
            // Biometric gate (task 7): revealing the seed requires local
            // authentication whenever the device has enrolled biometrics;
            // devices without biometrics proceed (see wallet/biometric.ts
            // for the full behavior matrix).
            // The gate opens the PHRASE even while an imported account is
            // active, so the one prompt opens what is actually shown.
            const auth = await requireLocalAuth('Reveal recovery phrase', { kind: 'phrase' });
            if (!auth.ok) {
              Alert.alert(tx('Not revealed'), auth.message);
              return;
            }
            const mnemonic = await revealMnemonic();
            if (mnemonic) {
              setRevealed(mnemonic);
              reloadProtection();
            } else {
              // Explain why from a fresh status read (e.g. a biometric
              // change made the protected copy unreadable).
              const status = await storageProtection();
              setProtection(status);
              const { title, message } = describeRevealFailure(status);
              Alert.alert(localize(title), localize(message));
            }
          },
        },
      ],
    );
  };

  const protectionView = protection ? describeProtectionStatus(protection) : null;

  const onWipe = () => {
    // Recovery records (phase 8 item 4) are the only way a restored wallet
    // finds an account whose owner changed, and they live only on this
    // device: offer the export first. Wiping removes nothing on-chain.
    loadRecoveryRecords().then(
      ({ entries }) => {
        const text = exportAllRecordsText(entries);
        if (!text) {
          confirmWipe();
          return;
        }
        Alert.alert(
          tx('Export your recovery records first?'),
          t('settings.wipe.exportBody', { count: entries.length }),
          [
            { text: tx('Cancel'), style: 'cancel' },
            {
              text: tx('Export'),
              onPress: () => {
                Share.share({ message: text, title: 'Recovery records' }).then(
                  () => confirmWipe(),
                  () => confirmWipe(),
                );
              },
            },
            { text: tx('Continue without exporting'), style: 'destructive', onPress: confirmWipe },
          ],
        );
      },
      () => confirmWipe(),
    );
  };

  // The three effects of the wipe's last step (./settings/wipe-flow.ts
  // wipeAfterDeviceCheck). The device check opens no secret
  // (WIPE_CHECK_TARGET); the revealed phrase is hidden only when the wipe
  // really goes ahead; a refused check says that nothing was removed.
  const wipeDeviceCheck = (reason: string) => requireLocalAuth(reason, WIPE_CHECK_TARGET);
  const wipeNow = async () => {
    setRevealed(null);
    await wipe();
  };
  const onWipeRefused = (message: string) => {
    Alert.alert(t('settings.wipe.notWiped.title'), t('settings.wipe.notWiped.body', { reason: message }));
  };

  const confirmWipe = () => {
    // Double confirmation: wiping is irreversible without the paper backup.
    Alert.alert(
      tx('Wipe wallet?'),
      (importedAccounts.length > 0 ? `${t('settings.wipe.imported', { names: importedNames })} ` : '') +
        t('settings.wipe.body') +
        // Pass p23-build finding 1: name the other records the wipe deletes
        // (contacts were kept before the fix) and what it keeps.
        ` ${t('settings.wipe.records')}` +
        (appPinOn ? ` ${localize(wipeWithLockNote(settingsLockKind))}` : ''),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Continue'),
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              tx('Are you absolutely sure?'),
              tx('Without your written recovery phrase, the funds controlled by this wallet will be unrecoverable by anyone, forever.'),
              [
                { text: tx('Keep my wallet'), style: 'cancel' },
                {
                  text: tx('Wipe wallet'),
                  style: 'destructive',
                  // The owner's device check stands between this last
                  // confirmation and the wipe (./settings/wipe-flow.ts): a
                  // cancelled or failed check removes nothing.
                  onPress: () =>
                    void wipeAfterDeviceCheck(t('settings.wipe.checkReason'), {
                      requireAuth: wipeDeviceCheck,
                      wipe: wipeNow,
                      refused: onWipeRefused,
                    }),
                },
              ],
            );
          },
        },
      ],
    );
  };

  return (
    <ScrollView
      ref={scrollRef}
      style={screenStyle(theme)}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // iOS: a focused field is scrolled above the keyboard and the button
      // under it is one drag away (see ImportKeyScreen.tsx; seen in the iOS
      // Simulator for the new-account name and the backup-word fields, pass
      // p29-B). Android ignores the prop.
      automaticallyAdjustKeyboardInsets
      onScrollBeginDrag={() => {
        pendingSection.current = null;
      }}
    >
      <AccountsSection onImportKey={() => navigation.navigate('ImportKey')} />

      <BackupSection
        importedAccounts={importedAccounts}
        keylessListed={keylessListed}
        watchOnlyAccounts={watchOnlyAccounts}
        multisigAccounts={multisigAccounts}
        importedNames={importedNames}
        revealed={revealed}
        setRevealed={setRevealed}
        onReveal={onReveal}
      />

      <RecordsBackupSection />

      <PhraseProtectionSection
        protectionView={protectionView}
        protecting={protecting}
        onProtect={onProtect}
      />

      <LanguageSection />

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

      <PricesSection
        showFiat={showFiat}
        setShowFiat={setShowFiat}
        priceConfig={priceConfig}
        reloadPriceConfig={reloadPriceConfig}
      />

      <NetworkEndpointsSection
        onSectionLayout={onSectionLayout}
        endpoints={endpoints}
        accounts={accounts}
        reloadEndpoints={reloadEndpoints}
      />

      <HistoryIndexerSection
        onSectionLayout={onSectionLayout}
        evmEndpoints={evmEndpoints}
        accounts={accounts}
      />

      <NftIndexerSection
        onSectionLayout={onSectionLayout}
        evmEndpoints={evmEndpoints}
        accounts={accounts}
      />

      <ReadinessSection phraseState={phraseState} />

      <AccountAbstractionSection evmEndpoints={evmEndpoints} />

      <UpgradeAccountSection navigation={navigation} />

      <SessionKeysSection navigation={navigation} />

      <GuardiansSection navigation={navigation} />

      <PasskeySection navigation={navigation} />

      <WalletConnectSection
        wcProject={wcProject}
        reloadWcProjectId={reloadWcProjectId}
        navigation={navigation}
      />

      <AppsSection navigation={navigation} />

      <MultisigSection navigation={navigation} />

      <ContactsSection navigation={navigation} />

      <ProveOwnershipSection navigation={navigation} />

      <TokensSection
        evmChain={evmChain}
        navigation={navigation}
      />

      <SpendingLimitsSection navigation={navigation} />

      <TokenApprovalsSection navigation={navigation} />

      <SwapsSection
        swapConfig={swapConfig}
        accounts={accounts}
        reloadSwapConfig={reloadSwapConfig}
      />

      <DeveloperSection
        testNetwork={testNetwork}
        setTestNetwork={setTestNetwork}
        evmChain={evmChain}
        minimumFeeArmed={minimumFeeArmed}
        navigationBarLine={navigationBarLine}
        solanaDevnet={solanaDevnet}
        setSolanaDevnet={setSolanaDevnet}
        bitcoinSignet={bitcoinSignet}
        setBitcoinSignet={setBitcoinSignet}
        customNetworks={customNetworks}
      />

      <DangerZoneSection onWipe={onWipe} />

      <Text style={[styles.about, { color: theme.textMuted }]}>
        <T>Shiba Wallet is non-custodial: keys are generated, stored and used
        only on this device.</T>
      </Text>
    </ScrollView>
  );
}

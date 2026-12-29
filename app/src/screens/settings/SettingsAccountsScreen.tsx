import React, { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { ScrollView } from '../../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RootStackParamList } from '../../navigation';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import { screenStyle } from '../../components';
import { useI18n } from '../../i18n/useI18n';
import { AccountsSection } from '../../components/AccountsSection';
import { RecordsBackupSection } from '../RecordsBackupSection';
import { useTheme } from '../../theme';
import { useWallet } from '../../wallet/WalletContext';
import { requireLocalAuth } from '../../wallet/biometric';
import { storageProtection, upgradePhraseProtection, type StorageProtection } from '../../wallet/storage';
import {
  protectConfirmMessage,
  describeProtectionStatus,
  describeRevealFailure,
  describeUpgradeOutcome,
} from '../../wallet/phrase-protection-copy';
import { BackupSection } from './BackupSection';
import { PhraseProtectionSection } from './PhraseProtectionSection';
import { ProveOwnershipSection } from './ProveOwnershipSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, 'SettingsAccounts'>;

/**
 * Settings → Accounts and backup: the account list, the backup and the
 * reveal of the recovery phrase, the records backup, where the phrase is
 * kept, and the proof of address ownership.
 *
 * The revealed phrase is this sub-screen's own state, and the screen-capture
 * block lasts while it holds a phrase. Going back to the index unmounts this
 * sub-screen, so the phrase is hidden and capture allowed again; the Danger
 * zone's sub-screen is opened only from the index, never from here.
 */
export function SettingsAccountsScreen({ navigation }: Props) {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  const { revealMnemonic, accountList, watchOnlyAccounts, multisigAccounts } = useWallet();
  // Imported accounts (feature 12, ADR D9): the phrase does not back them up,
  // so the backup, reveal and wipe texts name them.
  const importedAccounts = accountList.filter((a) => a.imported);
  // Accounts the list above shows that have no key of their own.
  const keylessListed = watchOnlyAccounts.length > 0 || multisigAccounts.length > 0;
  const importedNames = importedAccounts.map((a) => a.name).join(', ');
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

  // Where the recovery phrase is kept (wallet/storage.ts). Re-read on
  // focus, after "Protect with biometrics" and after a reveal, because a
  // biometric change elsewhere on the phone can change it at any time.
  const [protection, setProtection] = useState<StorageProtection | null>(null);
  const [protecting, setProtecting] = useState(false);
  const reloadProtection = useCallback(() => {
    storageProtection().then(setProtection, () => setProtection(null));
  }, []);
  useFocusEffect(reloadProtection);

  const onProtect = () => {
    // The protect message, extended when imported keys move too.
    Alert.alert(t('settings.protect.title'), localize(protectConfirmMessage(protection)), [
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
            const auth = await requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' });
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

      <ProveOwnershipSection navigation={navigation} />
    </ScrollView>
  );
}

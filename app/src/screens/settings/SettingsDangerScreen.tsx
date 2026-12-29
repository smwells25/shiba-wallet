import React from 'react';
import { Alert, Share } from 'react-native';
import { ScrollView } from '../../components/ScrollView';
import { screenStyle } from '../../components';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
import { useWallet } from '../../wallet/WalletContext';
import { usePrefs } from '../../wallet/PrefsContext';
import { requireLocalAuth } from '../../wallet/biometric';
import { WIPE_CHECK_TARGET, wipeAfterDeviceCheck } from './wipe-flow';
import { exportAllRecordsText, loadRecoveryRecords } from '../../wallet/recovery';
import { appLockKind, wipeWithLockNote } from '../../wallet/duress';
import { DangerZoneSection } from './DangerZoneSection';
import { styles } from './styles';

/**
 * Settings → Danger zone: wiping the wallet from this device, behind the
 * offer to export the recovery records, two confirmations and the owner's
 * device check (./wipe-flow.ts).
 *
 * This sub-screen holds no recovery phrase of its own: the reveal's state
 * belongs to the Accounts and backup sub-screen, which is unmounted when the
 * user goes back from it to the index, and this sub-screen is opened only
 * from the index. Every screen of the wallet is unmounted when the wipe
 * completes (App.tsx draws the onboarding screens alone once no wallet
 * exists).
 */
export function SettingsDangerScreen() {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  const { wipe, accountList } = useWallet();
  // Imported accounts (feature 12, ADR D9): the phrase does not back them up,
  // so the wipe's texts name them.
  const importedAccounts = accountList.filter((a) => a.imported);
  const importedNames = importedAccounts.map((a) => a.name).join(', ');
  const { appPinOn } = usePrefs();
  // The app lock's kind (a device fact read at launch): the notes below that
  // name the lock say "PIN" or "passphrase" accordingly (phase 22 polish).
  const settingsLockKind = React.useSyncExternalStore(appLockKind.subscribe, appLockKind.get);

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

  // The three effects of the wipe's last step (./wipe-flow.ts
  // wipeAfterDeviceCheck). The device check opens no secret
  // (WIPE_CHECK_TARGET); a refused check says that nothing was removed. The
  // wipe step only calls the wallet's wipe: no recovery phrase can be shown
  // on this sub-screen (see the comment above the function).
  const wipeDeviceCheck = (reason: string) => requireLocalAuth(reason, WIPE_CHECK_TARGET);
  const wipeNow = async () => {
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
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
      <DangerZoneSection onWipe={onWipe} />
    </ScrollView>
  );
}

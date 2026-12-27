import { Text, View } from 'react-native';
import { Button, WarningBox, WordGrid } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
import type { AccountView } from '../../wallet/WalletContext';
import { MULTISIG_LIST_HINT } from '../../wallet/watch-only';
import { styles } from './styles';

/**
 * Settings → Backup: what the recovery phrase backs up, and the phrase itself
 * behind "Show recovery phrase". The phrase on screen (`revealed`) is the
 * screen's state, because the wipe hides it too; revealing it (`onReveal`)
 * is the screen's step, because it also re-reads the phrase's protection.
 */
export function BackupSection({
  importedAccounts,
  keylessListed,
  watchOnlyAccounts,
  multisigAccounts,
  importedNames,
  revealed,
  setRevealed,
  onReveal,
}: {
  importedAccounts: readonly AccountView[];
  keylessListed: boolean;
  watchOnlyAccounts: readonly AccountView[];
  multisigAccounts: readonly AccountView[];
  importedNames: string;
  revealed: string | null;
  setRevealed: (phrase: string | null) => void;
  onReveal: () => void;
}) {
  const theme = useTheme();
  const { t, tx, localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Backup</T></Text>
        {importedAccounts.length === 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {/* "ALL" only while the list above holds nothing but phrase
                accounts: watch-only addresses and multi-signature accounts
                (listed read-only since phase 18) have no key of their own
                (2026-10-11 re-check, finding 7). */}
            {!keylessListed
              ? tx('One recovery phrase backs up ALL of your accounts — every account in the list above, including hidden ones, on every chain.')
              : tx('One recovery phrase backs up every account in the list above that this wallet holds a key for, including hidden ones, on every chain.')}
          </Text>
        ) : (
          <>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>One recovery phrase backs up every account in the list above
              that comes from it, including hidden ones, on every chain.</T>
            </Text>
            <WarningBox>
              {t('settings.backup.importedNotBackedUp', { names: importedNames })}
            </WarningBox>
          </>
        )}
        {watchOnlyAccounts.length > 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Watch-only addresses have no key in this wallet, so the recovery phrase does not back them up and
            is not needed for them: to watch one again on another phone, add its address again.</T>
          </Text>
        ) : null}
        {multisigAccounts.length > 0 ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MULTISIG_LIST_HINT)}</Text>
        ) : null}
        {revealed ? (
          <View style={styles.revealBlock}>
            <WarningBox>
              {importedAccounts.length === 0
                ? t('settings.reveal.warning')
                : t('settings.reveal.warningImported', { names: importedNames })}
            </WarningBox>
            <WordGrid words={revealed.split(' ')} />
            {/*
              CLIPBOARD HYGIENE (phase 4, item 5.3): there is deliberately
              NO copy button here. The system clipboard is readable by
              other apps (and, on some platforms, synced across devices or
              kept in a clipboard history), and expo-clipboard exposes no
              sensitive-content flag, history exclusion, or expiry
              (verified against docs.expo.dev/versions/v57.0.0/sdk/clipboard
              and the installed 57.0.2 type definitions: SetStringOptions
              has only inputFormat). Writing it down on paper is the
              recovery model; the seed phrase never belongs on the
              clipboard.
            */}
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>These words are shown only — there is deliberately no copy
              button, because anything on the clipboard can be read by
              other apps. Write them down on paper.</T>
            </Text>
            <Button title="Hide recovery phrase" variant="secondary" onPress={() => setRevealed(null)} />
          </View>
        ) : (
          <Button title="Show recovery phrase" variant="secondary" onPress={onReveal} />
        )}
      </View>
  );
}

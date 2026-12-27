import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Button, WarningBox, WatchOnlyNotice, useFieldLabels } from '../components';
import { useTheme } from '../theme';
import { MAX_ACCOUNT_NAME_LENGTH, shortAccountAddress } from '../wallet/accounts';
import { importedSlotOf } from '../wallet/account-ids';
import { requireLocalAuth } from '../wallet/biometric';
import {
  accountsBackupHint,
  PHRASE_ACCOUNT_WAS_IMPORTED_TITLE,
  phraseAccountSameAsImportedNote,
  REMOVE_IMPORTED_CONFIRM_MESSAGE,
  REMOVE_IMPORTED_CONFIRM_TITLE,
  REMOVE_IMPORTED_TITLE,
  REVEAL_IMPORTED_MESSAGE,
  REVEAL_IMPORTED_TITLE,
  importedRemovalStrandedSentence,
  removeImportedMessage,
} from '../wallet/imported-keys';
import { PROMPTS, dropPhraseTicket } from '../wallet/storage';
import { getEndpoint } from '../config/networks';
import { usePrefs } from '../wallet/PrefsContext';
import { getAaConfig, readOwnerSmartAccountHoldings } from '../wallet/aa';
import { formatUnits } from '../wallet/balances';
import { EVM_CHAIN_ID } from '../wallet/send';
import { removalPendingFailure, removalPendingSentence, type ForgetSenderOutcome } from '../wallet/pending-transactions';
import { useWallet, type AccountView } from '../wallet/WalletContext';
import { ImportedKeyReveal } from './ImportedKeyReveal';
import { MULTISIG_ACCOUNTS_HEADING, MULTISIG_ACCOUNTS_LIST_HINT, multisigAccountListLine } from '../wallet/multisig';
import { QrScanner } from './QrScanner';
import {
  PHRASE_ACCOUNT_WAS_WATCHED_TITLE,
  REMOVE_WATCH_ONLY_TITLE,
  WATCH_ADDRESS_BUTTON_HINT,
  WATCH_ADDRESS_INTRO,
  WATCH_ADDRESS_PRIVACY_NOTE,
  WATCH_ONLY_ACCOUNTS_ROW_NOTE,
  WATCH_ONLY_LIST_HINT,
  phraseAccountSameAsWatchedNote,
  removeWatchOnlyMessage,
  watchAddressFromScan,
} from '../wallet/watch-only';
import { T } from '../i18n/T';
import { localize, t, tx } from '../i18n/index';
import { typeScale } from '../theme-tokens';

/**
 * Settings → Accounts (phase 6 item 3): list, add, rename, hide and show
 * again. Every account derives from the one recovery phrase (ADR D8 in
 * docs/ARCHITECTURE.md); hiding never deletes anything and never frees the
 * index, so a later "Add account" can never land on a key that was
 * already used under another name.
 *
 * Imported accounts (feature 12, ADR D9) are listed with the others but
 * labelled as NOT backed up by the recovery phrase; they cannot be hidden,
 * only removed, which deletes their key after two confirmations that state
 * the consequence. "Show private key" uses the same confirmation, biometric
 * gate and screenshot block as the recovery-phrase reveal.
 *
 * Watch-only accounts (feature 10) are listed in their own group with the
 * watch-only notice. "Watch an address" adds one (paste, type or scan; the
 * address is validated like a send recipient and refused when it is
 * already one of this wallet's accounts). Removing one asks once and needs
 * no device check, because no secret exists for it.
 *
 * When the saved account list cannot be read by this version of the app,
 * a warning says what is shown, what a reset loses and keeps, and that an
 * update of the app is the other way out; "Reset account list" (one
 * confirmation) removes the saved list and loads it again as launch does.
 */
export function AccountsSection({ onImportKey }: { onImportKey: () => void }) {
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { evmChain } = usePrefs();
  const {
    activeAccount,
    accountList,
    addAccount,
    renameAccount,
    hideAccount,
    unhideAccount,
    switchAccount,
    removeImportedAccount,
    revealImportedKey,
    watchOnlyAccounts,
    addWatchOnly,
    removeWatchOnly,
    accountListUnreadable,
    resetAccountList,
    multisigAccounts,
  } = useWallet();
  const [revealed, setRevealed] = useState<{ name: string; address: string; key: string } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [newName, setNewName] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [watchOpen, setWatchOpen] = useState(false);
  const [watchAddress, setWatchAddress] = useState('');
  const [watchName, setWatchName] = useState('');
  const [watchScanning, setWatchScanning] = useState(false);

  const visible = accountList.filter((a) => !a.hidden);
  const hidden = accountList.filter((a) => a.hidden);
  const importedCount = accountList.filter((a) => a.imported).length;

  const run = async (title: string, task: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await task();
      return true;
    } catch (e) {
      // The titles below are English table entries, shown in the chosen language.
      Alert.alert(localize(title), e instanceof Error ? localize(e.message) : tx('Unknown error.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const onAdd = async () => {
    const out: { created: AccountView | null } = { created: null };
    const ok = await run('Could not add account', async () => {
      out.created = await addAccount(newName.trim() || null);
    });
    if (ok) setNewName('');
    const sameKey = out.created ? phraseAccountSameAsImportedNote(out.created, accountList) : null;
    if (sameKey) Alert.alert(localize(PHRASE_ACCOUNT_WAS_IMPORTED_TITLE), sameKey);
    const watched = out.created ? phraseAccountSameAsWatchedNote(out.created, watchOnlyAccounts) : null;
    if (watched) Alert.alert(localize(PHRASE_ACCOUNT_WAS_WATCHED_TITLE), watched);
  };

  const onWatch = async () => {
    const ok = await run('Could not watch this address', () => addWatchOnly(watchAddress, watchName.trim() || null));
    if (ok) {
      setWatchAddress('');
      setWatchName('');
      setWatchOpen(false);
    }
  };

  const onPasteWatchAddress = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      setWatchAddress(text.trim());
    } catch {
      Alert.alert(tx('Nothing pasted'), tx('The clipboard could not be read. Type the address instead.'));
    }
  };

  // Phase 26 item 4: after a removal, a pending-list step that did not
  // complete is named (the removal itself stands).
  const notePendingOutcome = (outcome: ForgetSenderOutcome) => {
    const failure = removalPendingFailure(outcome);
    if (failure) Alert.alert(failure.title, failure.body);
  };

  // No device check: a watch-only account has no secret to delete. One
  // confirmation that says exactly that, and that its pending-list entries go
  // with it (phase 26 item 4).
  const onRemoveWatchOnly = (account: AccountView) => {
    Alert.alert(
      localize(REMOVE_WATCH_ONLY_TITLE),
      `${removeWatchOnlyMessage(account.name, account.evmAddress ?? tx('unknown address'))} ${removalPendingSentence()}`,
      [
        { text: tx('Keep it'), style: 'cancel' },
        {
          text: tx('Stop watching'),
          style: 'destructive',
          onPress: () => void run('Could not remove account', async () => notePendingOutcome(await removeWatchOnly(account.index))),
        },
      ],
    );
  };

  const onRename = async (account: AccountView) => {
    const ok = await run('Could not rename account', () => renameAccount(account.index, draft));
    if (ok) setEditing(null);
  };

  const onHide = (account: AccountView) => {
    Alert.alert(
      t('accounts.hide.title', { name: account.name }),
      t('accounts.hide.body'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Hide'),
          onPress: () => void run('Could not hide account', () => hideAccount(account.index)),
        },
      ],
    );
  };

  const onRemoveImported = async (account: AccountView) => {
    // What else this key controls on the network in use (its smart account
    // and EntryPoint deposit), best effort and bounded in time: a failed or
    // slow read is named as such in the dialog and never blocks it.
    setBusy(true);
    let stranded: string | null = null;
    try {
      stranded = await removalStrandedSentence(account, evmChain);
    } finally {
      setBusy(false);
    }
    Alert.alert(
      localize(REMOVE_IMPORTED_TITLE),
      `${removeImportedMessage(account.name, account.evmAddress ?? tx('unknown address'), stranded)} ${removalPendingSentence()}`,
      [
        { text: tx('Keep it'), style: 'cancel' },
        {
          text: tx('Continue'),
          style: 'destructive',
          onPress: () =>
            Alert.alert(localize(REMOVE_IMPORTED_CONFIRM_TITLE), localize(REMOVE_IMPORTED_CONFIRM_MESSAGE), [
              { text: tx('Keep it'), style: 'cancel' },
              {
                text: tx('Delete the key'),
                style: 'destructive',
                onPress: async () => {
                  // Deleting the only copy of a key needs the device check
                  // (finding 4 of the 2026-10-04 private-key run), after both
                  // dialogs; a cancel leaves everything untouched. The prompt
                  // targets THIS key, so a protected key is opened by its own
                  // system prompt; the held copy is dropped right after.
                  const auth = await requireLocalAuth(PROMPTS.importedKeyRemove, {
                    kind: 'imported',
                    slot: importedSlotOf(account.index),
                  });
                  if (!auth.ok) {
                    Alert.alert(tx('Not removed'), `${auth.message} ${tx('Nothing was deleted.')}`);
                    return;
                  }
                  void run('Could not remove account', async () => {
                    try {
                      notePendingOutcome(await removeImportedAccount(account.index));
                    } finally {
                      dropPhraseTicket();
                    }
                  });
                },
              },
            ]),
        },
      ],
    );
  };

  const onRevealImported = (account: AccountView) => {
    Alert.alert(localize(REVEAL_IMPORTED_TITLE), localize(REVEAL_IMPORTED_MESSAGE), [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: tx('Show it'),
        style: 'destructive',
        onPress: async () => {
          // The same gate as the phrase reveal, opening THIS key (one prompt
          // when it is protected).
          const auth = await requireLocalAuth(PROMPTS.importedKeyReveal, {
            kind: 'imported',
            slot: importedSlotOf(account.index),
          });
          if (!auth.ok) {
            Alert.alert(tx('Not revealed'), auth.message);
            return;
          }
          try {
            const key = await revealImportedKey(account.index);
            setRevealed({ name: account.name, address: account.evmAddress ?? '', key });
          } catch (e) {
            Alert.alert(tx('Not revealed'), e instanceof Error ? localize(e.message) : tx('The key could not be opened.'));
          }
        },
      },
    ]);
  };

  // A saved list that this version cannot read (wallet/accounts.ts
  // `unreadable`): one confirmation that says what a reset loses and keeps.
  // No device check, as for the other saved lists that offer a reset
  // (contacts, sessions, recovery records): no key is touched. The cancel
  // button does nothing, so the saved list stays exactly as it is.
  const onResetList = () => {
    Alert.alert(
      t('accounts.reset.title'),
      t('accounts.reset.body', { effect: t('accounts.unreadable.resetEffect') }),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Reset'),
          style: 'destructive',
          onPress: () =>
            void (async () => {
              const out = { removed: false };
              const ok = await run('Could not reset account list', async () => {
                out.removed = await resetAccountList();
              });
              if (!ok) return;
              if (out.removed) Alert.alert(t('accounts.reset.done.title'), t('accounts.reset.done.body'));
              else Alert.alert(t('accounts.reset.notNeeded'));
            })(),
        },
      ],
    );
  };

  const renderRow = (account: AccountView) => {
    const active = account.index === activeAccount?.index;
    const isEditing = editing === account.index;
    return (
      <View
        key={account.index}
        style={[
          styles.row,
          { backgroundColor: theme.card, borderColor: active ? theme.accent : theme.border },
        ]}
      >
        <View style={styles.rowHeader}>
          <Text style={[styles.rowName, { color: theme.text }]} numberOfLines={1}>
            {account.name}
          </Text>
          <Text style={[styles.tag, { color: active ? theme.accent : theme.textMuted }]}>
            {active
              ? tx('Active')
              : account.hidden
                ? tx('Hidden')
                : account.imported
                  ? tx('Imported')
                  : account.watchOnly
                    ? tx('Watch-only')
                    : `#${account.index}`}
          </Text>
        </View>
        {account.watchOnly ? (
          <Text style={[styles.address, { color: theme.warningText }]}>
            {account.evmAddress ?? tx('unknown address')} · {localize(WATCH_ONLY_ACCOUNTS_ROW_NOTE)}
          </Text>
        ) : account.imported ? (
          <Text style={[styles.address, { color: theme.warningText }]}>
            {account.evmAddress ? `${shortAccountAddress(account.evmAddress)} · ` : `${tx('Key record unreadable')} · `}
            <T>imported private key, Ethereum only — NOT backed up by your recovery phrase</T>
          </Text>
        ) : account.evmAddress ? (
          <Text style={[styles.address, { color: theme.textMuted }]}>
            {t('accounts.row.derivation', { address: shortAccountAddress(account.evmAddress), index: account.index })}
          </Text>
        ) : null}
        {isEditing ? (
          <View style={styles.editor}>
            <Text {...fieldLabel(`account-name-${account.index}`, 'Account name').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel(`account-name-${account.index}`, 'Account name').text}</Text>
            <TextInput
              {...fieldLabel(`account-name-${account.index}`, 'Account name').input}
              value={draft}
              onChangeText={setDraft}
              autoFocus
              maxLength={MAX_ACCOUNT_NAME_LENGTH * 2}
              placeholder={tx('For example Savings')}
              placeholderTextColor={theme.textMuted}
              style={[
                styles.input,
                { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background },
              ]}
            />
            <View style={styles.buttons}>
              <Button
                title="Save"
                onPress={() => void onRename(account)}
                disabled={busy}
                style={styles.flex}
              />
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => setEditing(null)}
                style={styles.flex}
              />
            </View>
          </View>
        ) : account.hidden ? (
          <Button
            title="Show again"
            variant="secondary"
            disabled={busy}
            onPress={() => void run('Could not show account', () => unhideAccount(account.index))}
          />
        ) : (
          <View style={styles.links}>
            {!active ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() =>
                  void run('Could not switch account', () => switchAccount(account.index))
                }
                hitSlop={8}
              >
                <Text style={[styles.link, { color: theme.accent }]}><T>Use</T></Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDraft(account.storedName);
                setEditing(account.index);
              }}
              hitSlop={8}
            >
              <Text style={[styles.link, { color: theme.accent }]}><T>Rename</T></Text>
            </Pressable>
            {account.imported ? (
              <Pressable accessibilityRole="button" onPress={() => onRevealImported(account)} hitSlop={8}>
                <Text style={[styles.link, { color: theme.accent }]}><T>Show private key</T></Text>
              </Pressable>
            ) : null}
            {account.imported && !active ? (
              <Pressable accessibilityRole="button" onPress={() => void onRemoveImported(account)} hitSlop={8}>
                <Text style={[styles.link, { color: theme.danger }]}><T>Remove</T></Text>
              </Pressable>
            ) : null}
            {account.watchOnly && !active ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('accounts.stopWatching.label', { name: account.name })}
                onPress={() => onRemoveWatchOnly(account)}
                hitSlop={8}
              >
                <Text style={[styles.link, { color: theme.danger }]}><T>Remove</T></Text>
              </Pressable>
            ) : null}
            {!account.imported && !account.watchOnly && account.index !== 0 && !active ? (
              <Pressable accessibilityRole="button" onPress={() => onHide(account)} hitSlop={8}>
                <Text style={[styles.link, { color: theme.accent }]}><T>Hide</T></Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Accounts</T></Text>
      {/* The saved list cannot be read: what is shown, what a reset loses and
          keeps, and the reset. Never offered while the list can be read. */}
      {accountListUnreadable ? (
        <>
          <WarningBox>{`${t('accounts.unreadable.notice')} ${t('accounts.unreadable.resetEffect')}`}</WarningBox>
          <Button title="Reset account list" variant="destructive" onPress={onResetList} disabled={busy} />
        </>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {localize(accountsBackupHint(importedCount > 0, { watchOnly: watchOnlyAccounts.length > 0, multisig: multisigAccounts.length > 0 }))}{' '}
        <T>
        Account addresses from the
        phrase follow the common conventions: Ethereum m/44&apos;/60&apos;/0&apos;/0/N (as
        MetaMask), Solana m/44&apos;/501&apos;/N&apos;/0&apos; (as Phantom), Bitcoin
        m/84&apos;/0&apos;/N&apos;/0/0 and Dogecoin m/44&apos;/3&apos;/N&apos;/0/0. After restoring the
        phrase on a new device, add accounts again in the same order to get the
        same addresses back.
        </T>
        {importedCount > 0 ? ` ${tx('Restoring the phrase does not bring imported accounts back.')}` : ''}
      </Text>
      {visible.map(renderRow)}
      <View style={styles.editor}>
        <Text {...fieldLabel('new-account-name', 'New account name (optional)').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('new-account-name', 'New account name (optional)').text}</Text>
        <TextInput
          {...fieldLabel('new-account-name', 'New account name (optional)').input}
          value={newName}
          onChangeText={setNewName}
          maxLength={MAX_ACCOUNT_NAME_LENGTH * 2}
          placeholder={tx('For example Savings')}
          placeholderTextColor={theme.textMuted}
          style={[
            styles.input,
            { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
          ]}
        />
        <Button title="Add account" onPress={() => void onAdd()} disabled={busy} />
        <Button
          title="Import a private key (Ethereum only)"
          variant="secondary"
          onPress={onImportKey}
          disabled={busy}
          accessibilityHint="Adds an account from a single Ethereum private key. It is not backed up by your recovery phrase."
        />
      </View>
      {watchOnlyAccounts.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}><T>Watch-only accounts</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(WATCH_ONLY_LIST_HINT)}</Text>
          <WatchOnlyNotice />
          {watchOnlyAccounts.map(renderRow)}
        </>
      ) : null}
      {/* Multi-signature accounts (feature 24): read-only here — one line
          each, no actions; they are managed on the Multisig screen. Nothing
          is shown when there are none. */}
      {multisigAccounts.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}>{localize(MULTISIG_ACCOUNTS_HEADING)}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(MULTISIG_ACCOUNTS_LIST_HINT)}</Text>
          {multisigAccounts.map((account) => (
            <Text key={account.index} style={[styles.address, { color: theme.textMuted }]}>
              {multisigAccountListLine(account)}
            </Text>
          ))}
        </>
      ) : null}
      {watchOpen ? (
        <View style={styles.editor}>
          <Text accessibilityRole="header" style={[styles.subTitle, { color: theme.text }]}><T>Watch an address</T></Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(WATCH_ADDRESS_INTRO)}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(WATCH_ADDRESS_PRIVACY_NOTE)}</Text>
          <Text {...fieldLabel('watch-address', 'Ethereum address to watch').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('watch-address', 'Ethereum address to watch').text}</Text>
          <TextInput
            {...fieldLabel('watch-address', 'Ethereum address to watch').input}
            value={watchAddress}
            onChangeText={setWatchAddress}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            placeholder={tx('Ethereum address (0x…)')}
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
            ]}
          />
          <View style={styles.buttons}>
            <Button title="Paste" variant="secondary" onPress={() => void onPasteWatchAddress()} style={styles.flex} />
            <Button title="Scan QR" variant="secondary" onPress={() => setWatchScanning(true)} style={styles.flex} />
          </View>
          <Text {...fieldLabel('watch-name', 'Name for the watched address').label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel('watch-name', 'Name for the watched address').text}</Text>
          <TextInput
            {...fieldLabel('watch-name', 'Name for the watched address').input}
            value={watchName}
            onChangeText={setWatchName}
            maxLength={MAX_ACCOUNT_NAME_LENGTH * 2}
            placeholder={tx('Name (optional)')}
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
            ]}
          />
          <Button
            title="Watch this address"
            onPress={() => void onWatch()}
            disabled={busy || watchAddress.trim() === ''}
          />
          <Button
            title="Cancel"
            variant="secondary"
            onPress={() => {
              setWatchOpen(false);
              setWatchAddress('');
              setWatchName('');
            }}
          />
        </View>
      ) : (
        <Button
          title="Watch an address"
          variant="secondary"
          onPress={() => setWatchOpen(true)}
          disabled={busy}
          accessibilityHint={WATCH_ADDRESS_BUTTON_HINT}
        />
      )}
      <QrScanner
        visible={watchScanning}
        rationale={tx('Point the camera at a QR code of an Ethereum address. The camera is only used to read the code, and the address is checked exactly like a typed one.')}
        onScanned={(data) => {
          setWatchScanning(false);
          setWatchAddress(watchAddressFromScan(data));
        }}
        onClose={() => setWatchScanning(false)}
      />
      {hidden.length > 0 ? (
        <>
          <Pressable accessibilityRole="button" onPress={() => setShowHidden((v) => !v)} hitSlop={8}>
            <Text style={[styles.link, { color: theme.accent }]}>
              {showHidden ? tx('Hide hidden accounts') : t('accounts.showHidden', { count: hidden.length })}
            </Text>
          </Pressable>
          {showHidden ? hidden.map(renderRow) : null}
        </>
      ) : null}
      {revealed ? (
        <ImportedKeyReveal
          accountName={revealed.name}
          address={revealed.address}
          privateKey={revealed.key}
          onClose={() => setRevealed(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: typeScale.title3.fontWeight,
  },
  subTitle: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '700',
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  row: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rowName: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
    flex: 1,
  },
  tag: {
    fontSize: typeScale.caption.fontSize,
    fontWeight: '600',
  },
  address: {
    fontSize: typeScale.footnote.fontSize,
    fontVariant: ['tabular-nums'],
  },
  links: {
    flexDirection: 'row',
    gap: 20,
  },
  link: {
    fontSize: typeScale.callout.fontSize,
    fontWeight: '600',
  },
  editor: {
    gap: 10,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: typeScale.body.fontSize,
  },
  buttons: {
    flexDirection: 'row',
    gap: 10,
  },
  flex: {
    flex: 1,
  },
});

/** How long the removal dialog waits for the smart-account read before naming it as unchecked. */
const REMOVAL_READ_TIMEOUT_MS = 6_000;

/**
 * The removal dialog's sentence about the key's smart account on the
 * network in use (wallet/imported-keys.ts importedRemovalStrandedSentence),
 * read through aa.ts readOwnerSmartAccountHoldings. Never throws; a read
 * that fails or takes longer than REMOVAL_READ_TIMEOUT_MS is reported as
 * "could not be checked" when smart-account settings exist, and nothing is
 * said when they do not.
 */
async function removalStrandedSentence(
  account: AccountView,
  evmChain: { chainIdDecimal: string; displaySymbol: string; label: string },
): Promise<string | null> {
  const owner = account.evmAddress;
  if (!owner) return null;
  try {
    const endpoint = await getEndpoint(EVM_CHAIN_ID);
    if (!endpoint?.url || endpoint.network.kind !== 'evm-jsonrpc') return null;
    const config = await getAaConfig(endpoint.network.chainId);
    const chainId = BigInt(evmChain.chainIdDecimal);
    const read = readOwnerSmartAccountHoldings(config, {
      nodeUrl: endpoint.url,
      chainId,
      accountIndex: account.index,
      ownerAddress: owner,
    });
    const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), REMOVAL_READ_TIMEOUT_MS));
    const holdings = await Promise.race([read, timeout]);
    const format = (wei: bigint) => `${formatUnits(wei, 18, 18)} ${evmChain.displaySymbol}`;
    if (holdings === 'timeout') {
      // readOwnerSmartAccountHoldings returns 'none' quickly when there are no
      // settings, so a timeout means settings exist and the read was slow.
      return importedRemovalStrandedSentence({ kind: 'unknown', network: evmChain.label }, format);
    }
    return importedRemovalStrandedSentence(holdings, format);
  } catch {
    return null;
  }
}

import React, { useState } from 'react';
import { usePreventScreenCapture } from 'expo-screen-capture';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { isValidMnemonic } from '@shiba-wallet/core';
import { Button, WarningBox, screenStyle, useFieldLabels } from '../components';
import { useTheme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { recoveryPhraseWords } from '../wallet/phrase-input';
import { t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { layout, space, typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';

const VALID_WORD_COUNTS = [12, 15, 18, 21, 24];

/** Import an existing wallet from a BIP-39 mnemonic, with validation. */
export function ImportScreen() {
  useI18n();
  // The phrase (or words of it) is on screen here, so this screen holds its
  // own capture key like the Backup screen, independent of the app-wide
  // Privacy setting (expo-screen-capture keeps a set of keys; see
  // screen-protection.ts).
  usePreventScreenCapture('import-phrase');
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { importExisting } = useWallet();
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The shared rule for a typed phrase (../wallet/phrase-input.ts): words
  // separated by whitespace, or by the full stop and space the iOS keyboard
  // makes of a double space; lower-cased.
  const normalized = recoveryPhraseWords(input);

  const onImport = async () => {
    setError(null);
    if (!VALID_WORD_COUNTS.includes(normalized.length)) {
      setError(
        t('import.wordCount', { count: normalized.length }),
      );
      return;
    }
    const mnemonic = normalized.join(' ');
    if (!isValidMnemonic(mnemonic)) {
      setError(
        tx('That is not a valid BIP-39 phrase. Check for a mistyped word — the last word also acts as a checksum over the others.'),
      );
      return;
    }
    setBusy(true);
    try {
      // Saves to secure storage and derives addresses; the app switches to
      // the main screens automatically.
      await importExisting(mnemonic);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <KeyboardAvoidingView
      style={screenStyle(theme)}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen layout={CONTENT} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>Import a wallet</T></Text>
        <WarningBox>
          Only enter a recovery phrase on a device you trust. Shiba Wallet
          stores it in the device keychain and never sends it anywhere.
        </WarningBox>
        <Text {...fieldLabel('phrase', 'Recovery phrase').label} style={[styles.count, { color: theme.textMuted }]}>{fieldLabel('phrase', 'Recovery phrase').text}</Text>
        <TextInput
          {...fieldLabel('phrase', 'Recovery phrase', 'Enter your 12 to 24 word recovery phrase, separated by spaces.').input}
          style={[
            styles.input,
            { backgroundColor: theme.card, borderColor: theme.controlBorder, color: theme.text },
          ]}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          // Pass p29-B, iOS 26.5 Simulator: with autoCorrect off but
          // spellCheck unset (UITextSpellCheckingTypeDefault,
          // RCTTextInputUtils.mm 87-91) the keyboard still offered word
          // completions above the keys for a typed phrase word; with
          // spellCheck={false} (TextInput.d.ts 211; iOS only) it offered
          // none. Not checked on a real iPhone.
          spellCheck={false}
          placeholder={tx('Enter your 12–24 word recovery phrase, separated by spaces')}
          placeholderTextColor={theme.textMuted}
          value={input}
          onChangeText={(text) => {
            setInput(text);
            setError(null);
          }}
        />
        <Text style={[styles.count, { color: theme.textMuted }]}>
          {normalized.length === 1 ? t('import.words.one', { count: normalized.length }) : t('import.words.many', { count: normalized.length })}
        </Text>
        {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
        <Button
          title={busy ? 'Importing…' : 'Import wallet'}
          disabled={busy || normalized.length === 0}
          onPress={onImport}
        />
      </Screen>
    </KeyboardAvoidingView>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: space.lg };

const styles = StyleSheet.create({
  heading: {
    fontSize: typeScale.title1.fontSize,
    fontWeight: typeScale.title1.fontWeight,
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 120,
    padding: 14,
    fontSize: typeScale.body.fontSize,
    textAlignVertical: 'top',
  },
  count: {
    fontSize: typeScale.footnote.fontSize,
  },
  error: {
    fontSize: typeScale.callout.fontSize,
    lineHeight: 20,
  },
});

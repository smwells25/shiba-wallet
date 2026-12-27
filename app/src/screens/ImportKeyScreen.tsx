import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import type { RootStackParamList } from '../navigation';
import { Button, ImportedKeyNotice, WarningBox, screenStyle, useFieldLabels } from '../components';
import { QrScanner } from '../components/QrScanner';
import { useTheme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { MAX_ACCOUNT_NAME_LENGTH } from '../wallet/accounts';
import {
  IMPORT_KEY_CLIPBOARD_WARNING,
  IMPORT_KEY_INTRO,
  IMPORT_KEY_SAVED_TITLE,
  IMPORT_KEY_TRUST_WARNING,
  importKeySavedMessage,
  parsePrivateKeyInput,
} from '../wallet/imported-keys';
import { t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { layout, radius, typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import type { ScreenLayout } from '../ui/screen-style';
import type { CardLayout } from '../ui/card-style';

type Props = NativeStackScreenProps<RootStackParamList, 'ImportKey'>;

/** Screen-capture guard key, distinct from the other screens' guards. */
const CAPTURE_KEY = 'import-private-key';

/**
 * Import a single Ethereum private key as an additional account (Tier 1
 * feature 12; ADR D9 in docs/ARCHITECTURE.md).
 *
 * Input hygiene: the field is a password field (secureTextEntry) with
 * autocorrect, autocomplete, autofill and spell-check off, so keyboards do
 * not learn or suggest the key; screenshots are blocked while the field
 * holds anything (expo-screen-capture, the same mechanism as the phrase
 * screens); the key leaves this screen's state as soon as it is saved, and
 * the user is told the clipboard may still hold it, with a button that
 * empties it. A QR code is read only through the shared scanner and goes
 * through exactly the same validation as typed or pasted text. Keys are
 * never accepted from WalletConnect or any other app.
 */
export function ImportKeyScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { importPrivateKey } = useWallet();
  const [input, setInput] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasText = input.length > 0;
  useEffect(() => {
    if (!hasText) return undefined;
    preventScreenCaptureAsync(CAPTURE_KEY).catch(() => {});
    return () => {
      allowScreenCaptureAsync(CAPTURE_KEY).catch(() => {});
    };
  }, [hasText]);

  // Engine-backed validation on every change: the full address is shown
  // before anything is saved.
  const parsed = useMemo(() => (hasText ? parsePrivateKeyInput(input) : null), [hasText, input]);

  const clearClipboard = () => {
    Clipboard.setStringAsync('').then(
      () => Alert.alert(tx('Clipboard emptied'), tx('The wallet overwrote the clipboard with nothing.')),
      () => Alert.alert(tx('Clipboard not emptied'), tx('The clipboard could not be overwritten. Copy something else to replace it.')),
    );
  };

  const onPaste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      setInput(text.trim());
      setError(null);
    } catch {
      setError(tx('The clipboard could not be read.'));
    }
  };

  const doImport = async () => {
    if (!parsed?.ok) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importPrivateKey(input, name.trim() === '' ? null : name);
      // The key leaves this screen's state at once.
      setInput('');
      setName('');
      Alert.alert(
        IMPORT_KEY_SAVED_TITLE,
        importKeySavedMessage(result.account.name, result.account.evmAddress ?? '', result.protectionDetail),
        [
          { text: tx('Clear clipboard'), onPress: clearClipboard },
          { text: tx('Done'), onPress: () => navigation.goBack() },
        ],
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onImport = () => {
    if (!parsed?.ok) return;
    Alert.alert(
      tx('Import this key?'),
      t('importKey.confirm.body', { address: parsed.address }),
      [
        { text: tx('Cancel'), style: 'cancel' },
        { text: tx('Import'), onPress: () => void doImport() },
      ],
    );
  };

  return (
    <KeyboardAvoidingView style={screenStyle(theme)} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Pass p28-ios3: in the iOS 26.5 Simulator the focused field stayed
          under the keyboard although this KeyboardAvoidingView pads on iOS
          (most likely because its padding is worked out from its onLayout
          frame, which is relative to its parent and leaves out the navigation
          header above it: KeyboardAvoidingView.js _relativeKeyboardHeight).
          automaticallyAdjustKeyboardInsets
          (iOS; React Native 0.86.3 ScrollView.d.ts 360, "adjust its
          contentInset and scrollViewInsets when the Keyboard changes its
          size") makes the native scroll view measure the keyboard in window
          coordinates, add that much bottom inset and scroll the focused field
          above the keyboard (RCTScrollViewComponentView.mm 187-236), so the
          rest of the form can be dragged up with the keyboard still open.
          Seen working in the Simulator in pass p29-B. Android ignores the
          prop (it is not among the Android view config's attributes,
          ScrollViewNativeComponent.js) and the KeyboardAvoidingView has no
          behavior there, so Android is unchanged. */}
      <Screen layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>Import a private key</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{IMPORT_KEY_INTRO}</T></Text>
        <ImportedKeyNotice />
        <WarningBox>{IMPORT_KEY_TRUST_WARNING}</WarningBox>

        <Text {...fieldLabel('name', 'Account name (optional)').label} style={[styles.label, { color: theme.text }]}><T>Account name (optional)</T></Text>
        {/* Keeping this form out of iOS Password AutoFill. Pass p24-ioskey
            found iOS's "Passwords" bar above this field (iOS 26.5 Simulator),
            and pass p28-ios3 found it still there after the field was tagged
            UITextContentType.nickname (commit cfb9f39), over this field and
            over the key field below. Apple's "Enabling Password AutoFill on a
            text input view" says the heuristics "assume the user name and
            password inputs are on the same page", and "About the Password
            AutoFill workflow": "If you haven't tagged the input field, the
            system uses heuristics to identify the view's type". A plain text
            field above a secure one is read as a login form, and a nickname
            tag does not take the field out of it. Tagged
            UITextContentType.oneTimeCode (RCTTextInputUtils.mm 216, as on the
            key field and the backup-word and passphrase fields), the bar was
            gone from BOTH fields in the iOS 26.5 Simulator (pass p29-B). An
            account name is not a one-time code; the tag is used only to keep
            a password manager away from this form. Seen in the Simulator only:
            on a real iPhone iOS could still offer a security code from an SMS
            above this field (Apple: the QuickType bar shows such a code "for
            up to three minutes after it has been received"). iOS only; Android
            ignores textContentType. */}
        <TextInput
          {...fieldLabel('name', 'Account name (optional)').input}
          value={name}
          onChangeText={setName}
          textContentType="oneTimeCode"
          maxLength={MAX_ACCOUNT_NAME_LENGTH * 2}
          placeholder={tx('Imported N')}
          placeholderTextColor={theme.textMuted}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
        />

        <Text {...fieldLabel('key', 'Ethereum private key').label} style={[styles.label, { color: theme.text }]}><T>Ethereum private key</T></Text>
        {/* Keeping this field out of iOS Password AutoFill (the follow-up of
            pass p24-iosfix2, commit 84deacd; seen in the iOS 26.5 Simulator
            only, not on a real iPhone). React Native 0.86.3 maps
            textContentType "none" to an EMPTY content type, i.e. an
            untagged field (React/Fabric/Mounting/ComponentViews/TextInput/
            RCTTextInputUtils.mm 188–189), and Apple's "About the Password
            AutoFill workflow" says: "If you haven't tagged the input field,
            the system uses heuristics to identify the view's type" — so
            with "none" iOS may treat this secure field as a password and
            offer its Passwords bar or a strong-password sheet, inviting a
            saved copy of a private key in a password manager. A private
            key is NOT a one-time code: the field is tagged
            UITextContentType.oneTimeCode (mapped at RCTTextInputUtils.mm
            216) only because that tag takes it out of the password
            heuristics, as it did for the backup-word and passphrase fields
            (SettingsScreen.tsx, LockGate.tsx). Secure entry stays, so the
            key is still masked; the only suggestion iOS could still offer
            above the keyboard is a security code from an SMS. */}
        <TextInput
          {...fieldLabel('key', 'Ethereum private key').input}
          value={input}
          onChangeText={(text) => {
            setInput(text);
            setError(null);
          }}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          spellCheck={false}
          textContentType="oneTimeCode"
          placeholder={tx('64 hexadecimal characters, with or without 0x')}
          placeholderTextColor={theme.textMuted}
          accessibilityHint={tx('Hidden while typing. Paste or scan the key; the address it controls appears below.')}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }]}
        />
        <View style={styles.row}>
          <Button title="Paste" variant="secondary" onPress={() => void onPaste()} style={styles.flex} />
          <Button title="Scan QR code" variant="secondary" onPress={() => setScanning(true)} style={styles.flex} />
          <Button
            title="Clear"
            variant="secondary"
            disabled={!hasText}
            onPress={() => {
              setInput('');
              setError(null);
            }}
            style={styles.flex}
          />
        </View>

        {parsed?.ok ? (
          <Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>
            <Text style={[styles.label, { color: theme.text }]}><T>This key controls the Ethereum address</T></Text>
            <Text selectable style={[styles.address, { color: theme.text }]}>
              {parsed.address}
            </Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Check that this is the address you expect before importing.</T>
            </Text>
          </Card>
        ) : parsed && !parsed.ok ? (
          <Text style={[styles.error, { color: theme.danger }]}>{parsed.error}</Text>
        ) : null}
        {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

        <Button title={busy ? 'Importing…' : 'Import key'} disabled={busy || !parsed?.ok} onPress={onImport} />
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{IMPORT_KEY_CLIPBOARD_WARNING}</T></Text>
        <Button title="Clear clipboard" variant="secondary" onPress={clearClipboard} />
      </Screen>
      <QrScanner
        visible={scanning}
        rationale={tx('Point the camera at a QR code of an Ethereum private key. The camera is only used to read the code, and the key is checked exactly like a pasted one.')}
        onScanned={(data) => {
          setScanning(false);
          setInput(data.trim());
          setError(null);
        }}
        onClose={() => setScanning(false)}
      />
    </KeyboardAvoidingView>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };
const CARD: CardLayout = { borderRadius: radius.lg, padding: 14, gap: 6 };

const styles = StyleSheet.create({
  heading: {
    fontSize: typeScale.title1.fontSize,
    fontWeight: typeScale.title1.fontWeight,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  label: {
    fontSize: typeScale.callout.fontSize,
    fontWeight: '600',
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: typeScale.body.fontSize,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  flex: {
    flex: 1,
  },
  address: {
    fontSize: typeScale.callout.fontSize,
    fontVariant: ['tabular-nums'],
  },
  error: {
    fontSize: typeScale.callout.fontSize,
    lineHeight: 20,
  },
});
